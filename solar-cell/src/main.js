/**
 * 太阳能电池特性实验 —— 状态机与界面
 *
 * 三个子实验（对应教材【实验内容与步骤】1 / 2 / 3）：
 *   01 暗伏安特性  —— 扣遮光罩，电压源 0→3 V、再反向 → −7 V，每 0.3 V 一点
 *   02 光强关系    —— 光源预热 → 光强探头逐点测 I(d) → 换电池测 V_oc(d) / I_sc(d)
 *   03 输出特性    —— 固定距离，变负载电阻，V / I / P 逐点记录 → F·F、η_s
 */

import { CELLS, INSTR, sweep, loadPoint, openCircuit, shortCircuit, darkCurrent, irradianceAtDistance, meterRead, pickRange, fmt, fitLine, VT } from './core/solar.js';
import { Bench, VIEWS } from './scene/bench.js';
import { theme, applyTokens, savedTheme, saveTheme } from './ui/theme.js';
import { MiniChart } from './ui/chart.js';
import { mountWiring, showWiring } from './ui/wiring.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* ══════════════════════════════════════════ 状态 */

const state = {
  exp: 'dark',              // dark | irr | out
  tab: 'data',              // data | curve | theory
  cell: 'mono',
  lampOn: false,            // 光源开关（含预热）
  warm: 0,                  // 预热计时 s
  hooded: false,            // 遮光罩是否扣着（**默认没有遮光罩**）

  mode: 'volt',             // 主机「测量转换」：volt | irr
  irrWiring: 'voc',         // 02 页接线：voc（开路，接电压表）| isc（短路，接电流表）
  // 暗伏安页回路里串的是 50 Ω 保护电阻（教材图的固定电阻）；输出特性页是可变电阻箱
  protR: 50,
  irrDone: { voc: false, isc: false },  // 本次距离下两类读数是否都测过
  Vs: 0,                    // 电压源输出 0~8 V（连续可调）
  irIdx: 0,                 // 光强量程下标（0 = 2000 W/m²：15~25 cm 处会超过 200 档）
  crIdx: 0,                 // 电流量程下标（0 = 2 A 档，1 = 200 mA 档）
  vrIdx: 0,                 // 电压量程下标（0 = 20 V 档；组件 Voc 有 2.6 V，2 V 档会溢出）

  dist: 30,                 // 电池板到灯的距离 cm
  Rbox: 10,                 // 电阻箱阻值 Ω

  step: 0,                  // 03 的取点序号
  darkRows: [],             // [{V, I}]   I 单位 A
  irrRows: [],              // [{d, I, Voc, Isc}]
  outRows: [],              // [{R, V, I, P}]
  // 接线开关：四个键一组（电源正极侧 / 电流表侧 / 电压表并到电池板 / 电压表另一端）
  wireOn: { dark1: true, dark2: true, dark3: true, dark4: true, out1: true, out2: true, out3: true, out4: true },
  seed: 12345,
};

/** 可复现的伪随机（测读数噪声用） */
function rnd() {
  state.seed = (state.seed * 1103515245 + 12345) & 0x7fffffff;
  return state.seed / 0x7fffffff;
}

/* ══════════════════════════════════════════ 物理接口 */

const cell = () => CELLS[state.cell];

/** 当前实际照到电池板上的光强（扣遮光罩 → 0） */
function irradiance() {
  if (state.hooded) return 0;
  if (!state.lampOn || state.warm < INSTR.WarmSec) return 0;
  return irradianceAtDistance(state.dist);
}

/** 预热是否完成 */
const warmDone = () => state.warm >= INSTR.WarmSec;

/** 电池端实测值（含噪声、量化） */
function measureLoad() {
  const I = irradiance();
  const p = loadPoint(cell(), Math.max(I, 1e-6), state.Rbox);
  return { V: p.V, I: Math.abs(p.I), P: p.P };
}

/** 暗特性电路：电压源 Vs 经 50 Ω 保护电阻加在电池上 */
function measureDark() {
  const V = state.Vs;
  const I = darkCurrent(cell(), V);
  // 电流表读的是回路电流；实际电流由电池方程给出
  return { V, I };
}

/** 02 页：开路电压 / 短路电流 */
function measureIrr() {
  const I = irradiance();
  if (I <= 0) return { Voc: 0, Isc: 0 };
  return { Voc: openCircuit(cell(), I), Isc: shortCircuit(cell(), I) };
}

/* ══════════════════════════════════════════ 表头读数 */

/** 电流表：量程 200 mA / 2 mA，表头按 mA 报数（3½ 位） */
function curMeter(amps) {
  const rangeMA = INSTR.curRange[state.crIdx] * 1000;
  return meterRead(amps * 1000, rangeMA, rnd, 0.008);
}

/** 当前两个表头该显示什么 */
function meterState() {
  const empty = { text: '---.-', value: 0, over: false };
  let curShow = empty;
  let volShow = empty;
  let volUnit = 'V';
  let curRangeTxt = state.crIdx === 0 ? '200 mA' : '2 mA';
  let volRangeTxt = state.vrIdx === 0 ? '20 V' : '2 V';

  if (state.exp === 'dark') {
    // 暗特性：串了 50 Ω 保护电阻，电压表测电池端电压，电流表测回路电流
    const m = measureDark();
    volShow = meterRead(m.V, INSTR.volRange[state.vrIdx], rnd, 0.0015);
    curShow = curMeter(m.I);
  } else if (state.exp === 'irr') {
    if (state.mode === 'irr') {
      volUnit = 'W/m²';
      volRangeTxt = state.irIdx === 0 ? '2000' : '200';
      volShow = meterRead(irradiance(), INSTR.irrRange[state.irIdx], rnd, 0.006);
      curShow = empty;
    } else {
      // 电压表档：开路电压 / 短路电流（按接线切换，见 02 页按钮）
      const m = measureIrr();
      if (state.irrWiring === 'voc') {
        volShow = meterRead(m.Voc, INSTR.volRange[state.vrIdx], rnd, 0.0015);
        curShow = empty;
      } else {
        volShow = empty;
        curShow = curMeter(m.Isc);
      }
    }
  } else {
    const m = measureLoad();
    volShow = meterRead(m.V, INSTR.volRange[state.vrIdx], rnd, 0.0025);
    curShow = curMeter(m.I);
  }

  // 光强表（独立一台）：始终显示入射光强
  const irrShow = meterRead(irradiance(), INSTR.irrRange[state.irIdx], rnd, 0.006);
  // 直流源：显示输出电压（0~8 V，一位小数）
  const srcShow = { text: state.Vs.toFixed(1), value: state.Vs, over: false };

  return {
    exp: state.exp,
    wireOn: state.wireOn,
    curShow, volShow, volUnit, curRangeTxt, volRangeTxt, irrShow, srcShow,
    curUnit: 'mA',
    crIdx: state.crIdx,
    vrIdx: state.vrIdx,
    mode: state.mode,
    crTxt: state.crIdx === 0 ? '◀ 200mA' : '◀ 2mA',
    vrTxt: state.vrIdx === 0 ? '◀ 20V' : '◀ 2V',
    lampOn: state.lampOn,
    lampP: state.lampOn ? Math.min(1, state.warm / INSTR.WarmSec) : 0,
    hooded: state.hooded,
    dist: state.dist,
    cell: state.cell,
    Vs: state.Vs,
    irIdx: state.irIdx,
    Rbox: state.Rbox,
  };
}

/* ══════════════════════════════════════════ 界面刷新 */

function setText(sel, txt) {
  $$(sel).forEach((el) => { el.textContent = txt; });
}

function flash(msg, kind = 'ok', ms = 2600) {
  const el = $('[data-status-text]');
  const chip = $('[data-status]');
  if (!el) return;
  el.textContent = msg;
  chip?.classList.remove('is-ok', 'is-warn', 'is-bad');
  chip?.classList.add(kind === 'ok' ? 'is-ok' : kind === 'warn' ? 'is-warn' : 'is-bad');
  clearTimeout(flash._t);
  flash._t = setTimeout(() => {
    el.textContent = '系统就绪';
    chip?.classList.remove('is-ok', 'is-warn', 'is-bad');
  }, ms);
}

function renderAll() {
  renderHead();
  renderPanes();
  renderTables();
  renderCharts();
  bench.render(meterState());
}

function renderHead() {
  showWiring(state.exp);

  $$('[data-exp-switch] .exp-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.exp === state.exp));
  $$('[data-exp-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.expPane === state.exp));
  const titles = { dark: '暗伏安特性', irr: '光强关系', out: '输出特性' };
  setText('[data-ctrl-title]', titles[state.exp]);
  const tags = { dark: '无光照', irr: '碘钨灯', out: '定光强' };
  setText('[data-panel-tag]', tags[state.exp]);

  // 光源 / 遮光罩 / 距离 状态条
  const warmTxt = state.lampOn
    ? (warmDone() ? '已稳定' : `预热 ${Math.floor(state.warm / 60)}:${String(Math.floor(state.warm % 60)).padStart(2, '0')}`)
    : '关闭';
  setText('[data-t="lamp"]', warmTxt);
  setText('[data-t="hood"]', state.hooded ? '已扣上' : '已取下');
  setText('[data-t="dist"]', `${state.dist} cm`);
  setText('[data-t="irr"]', irradiance() > 0 ? `${irradiance().toFixed(0)} W/m²` : '—');
  setText('[data-t="cell"]', cell().name);
  $$('[data-cell]').forEach((b) => b.classList.toggle('is-on', b.dataset.cell === state.cell));

  // 仪表读数（用同一份 meterState，保证屏幕数字与面板一致）
  const m = meterState();
  setText('[data-t="cur"]', m.curShow.text);
  // 顶栏芯片给的是"主机现在读数"，电流统一用 mA
  setText('[data-t="vol"]', m.volShow.text);
  setText('[data-t="vol-unit"]', m.volUnit);
  setText('[data-t="cur-range"]', m.curRangeTxt);
  setText('[data-t="vol-range"]', m.volRangeTxt);
}

function renderPanes() {
  // 01 暗特性
  setText('[data-t="Vs"]', state.Vs.toFixed(2));
  setText('[data-t="wiring"]', state.Vs < -0.005 ? '反向（红黑互换）' : '正向（红接 +）');
  const sv = $('[data-slider="Vs"]');
  if (sv) sv.value = state.Vs;
  const md = measureDark();
  setText('[data-t="dark-cur"]', (md.I * 1000).toFixed(md.I > 1e-3 ? 2 : 4));
  const jd = $('[data-judge="dark"]');
  if (jd) {
    if (state.hooded === false) {
      jd.textContent = '先扣上遮光罩：暗特性要求无光照';
      jd.className = 'judge is-bad';
    } else if (state.darkRows.length >= 10) {
      jd.textContent = `已记录 ${state.darkRows.length} 点，可以去 03 页看曲线`;
      jd.className = 'judge is-ok';
    } else {
      jd.textContent = `已记录 ${state.darkRows.length} 点（正反向各约 10 点）`;
      jd.className = 'judge';
    }
  }

  // 02 光强关系
  setText('[data-t="irr-now"]', irradiance() > 0 ? irradiance().toFixed(0) : '—');
  const mi = measureIrr();
  setText('[data-t="voc"]', mi.Voc > 0 ? mi.Voc.toFixed(4) : '—');
  setText('[data-t="isc"]', mi.Isc > 0 ? (mi.Isc * 1000).toFixed(2) : '—');
  setText('[data-t="irr-rows"]', String(state.irrRows.length));
  $$('[data-wire]').forEach((b) => b.classList.toggle('is-on', b.dataset.wire === state.irrWiring));

  // 03 输出特性
  setText('[data-t="Rbox"]', String(state.Rbox));
  const rb = $('[data-slider="Rbox"]');
  if (rb) rb.value = String(Math.round(SLIDER_FROM_R(state.Rbox)));
  const ml = measureLoad();
  setText('[data-t="out-v"]', ml.V.toFixed(4));
  setText('[data-t="out-i"]', (ml.I * 1000).toFixed(2));
  setText('[data-t="out-p"]', (ml.P * 1000).toFixed(3));
  setText('[data-t="out-rows"]', String(state.outRows.length));
  const jo = $('[data-judge="out"]');
  if (jo) {
    if (irradiance() <= 0) {
      jo.textContent = '当前无光照：先开光源（预热 25 s）并取下遮光罩，才能继续测';
      jo.className = 'judge is-bad';
    } else if (state.outRows.length >= 12) {
      jo.textContent = `已记录 ${state.outRows.length} 点，可以算 F·F 与 η`;
      jo.className = 'judge is-ok';
    } else {
      jo.textContent = `已记录 ${state.outRows.length} 点（建议 12~15 点，含短路附近与开路附近）`;
      jo.className = 'judge';
    }
  }
}

function renderTables() {
  // 按当前子实验显示对应的表
  const showTbl = { dark: 'dark', irr: 'irr', out: 'out' }[state.exp];
  ['dark', 'irr', 'out'].forEach((k) => {
    const t = $(`[data-rows="${k}"]`);
    if (t) t.hidden = k !== showTbl;
  });
  const rb = $('[data-result]');
  if (rb) rb.hidden = state.exp !== 'out';
  const sb = $('[data-summary="irr"]');
  if (sb) sb.hidden = state.exp !== 'irr';
  const titles = {
    dark: '表 4-15　暗伏安特性',
    irr: '表 4-16　开路电压与短路电流随光强变化',
    out: '表 4-17　输出特性（变负载）',
  };
  setText('[data-t="tbl-title"]', titles[state.exp]);
  const nRows = state.exp === 'dark' ? state.darkRows.length
    : state.exp === 'irr' ? state.irrRows.length : state.outRows.length;
  setText('[data-t="n-rows"]', String(nRows));

  // 01
  const t1 = $('[data-rows="dark"]');
  if (t1) {
    t1.innerHTML = state.darkRows.map((r, i) => `<tr>
      <td class="mono">${i + 1}</td>
      <td class="mono">${r.V.toFixed(2)}</td>
      <td class="mono">${(r.I * 1000).toFixed(Math.abs(r.I) > 1e-3 ? 2 : 4)}</td>
      <td class="mono">${r.V > 0 ? '正向' : r.V < 0 ? '反向' : '—'}</td>
    </tr>`).join('') || '<tr><td colspan="4" class="empty">还没有数据</td></tr>';
  }
  // 02
  const t2 = $('[data-rows="irr"]');
  if (t2) {
    t2.innerHTML = state.irrRows.map((r, i) => `<tr>
      <td class="mono">${i + 1}</td>
      <td class="mono">${r.d}</td>
      <td class="mono">${r.I.toFixed(0)}</td>
      <td class="mono">${r.Voc.toFixed(4)}</td>
      <td class="mono">${(r.Isc * 1000).toFixed(2)}</td>
    </tr>`).join('') || '<tr><td colspan="5" class="empty">还没有数据</td></tr>';
  }
  // 03
  const t3 = $('[data-rows="out"]');
  if (t3) {
    t3.innerHTML = state.outRows.map((r, i) => `<tr>
      <td class="mono">${i + 1}</td>
      <td class="mono">${r.R}</td>
      <td class="mono">${r.V.toFixed(4)}</td>
      <td class="mono">${(r.I * 1000).toFixed(2)}</td>
      <td class="mono">${(r.P * 1000).toFixed(3)}</td>
    </tr>`).join('') || '<tr><td colspan="5" class="empty">还没有数据</td></tr>';
  }
  // 03 结果
  const res = outResult();
  setText('[data-t="res-voc"]', res ? res.voc.toFixed(4) : '—');
  setText('[data-t="res-isc"]', res ? (res.isc * 1000).toFixed(2) : '—');
  setText('[data-t="res-pm"]', res ? (res.pmax * 1000).toFixed(2) : '—');
  setText('[data-t="res-ff"]', res ? res.ff.toFixed(3) : '—');
  setText('[data-t="res-eta"]', res ? (res.eta * 100).toFixed(2) : '—');
  setText('[data-t="res-rmp"]', res ? res.rmp.toFixed(1) : '—');
  setText('[data-t="res-pin"]', res ? (res.pin * 1000).toFixed(2) : '—');
}

/** 03 页结果：从记录里挑出 Pmax，再算 F·F / η */
function outResult() {
  const rows = state.outRows;
  if (rows.length < 3) return null;

  let best = rows[0];
  for (const r of rows) if (r.P > best.P) best = r;

  // ★ V_oc / I_sc 取「该光强下的真实极限值」，不取某条记录：
  //   记录点永远选不到真正的开路（R=∞）与短路（R=0），
  //   拿端点读数当 V_oc / I_sc 会让 F·F 偏出教材区间（0.75~0.8）。
  const I = best.Irr ?? (irradiance() || INSTR.Iref);
  const cellRec = CELLS[best.cell] || cell();
  const voc = openCircuit(cellRec, I);
  const isc = shortCircuit(cellRec, I);
  const pin = I * cellRec.area;
  return { irr: I,
    voc, isc, pmax: best.P, vmp: best.V, imp: best.I,
    rmp: best.V / Math.max(1e-9, best.I),
    ff: best.P / Math.max(1e-12, voc * isc),
    eta: best.P / pin, pin,
  };
}

/* ══════════════════════════════════════════ 图表 */

const charts = {};

function renderCharts() {
  const show = state.tab === 'curve';
  // ★ 只显示当前子实验相关的图：右栏只有 356 px 宽，五张图叠起来每张都看不清
  const belong = { dark: ['dark'], irr: ['irrD', 'irrV', 'irrI'], out: ['out'] };
  const keep = belong[state.exp] || [];
  $$('[data-chart]').forEach((c) => {
    const name = c.dataset.chart;
    c.closest('.chart-wrap').style.display = show && keep.includes(name) ? '' : 'none';
  });
  if (!show) return;

  // 01：I–V（双向）
  if (charts.dark) {
    const pts = state.darkRows.map((r) => ({ x: r.V, y: r.I * 1000 }));
    charts.dark.setPoints(pts);
    charts.dark.render();
  }
  // 02：两张图（I–d、Voc/Isc–I）
  if (charts.irrD) {
    charts.irrD.setPoints(state.irrRows.map((r) => ({ x: r.d, y: r.I })));
    charts.irrD.render();
  }
  if (charts.irrV) {
    charts.irrV.setPoints(state.irrRows.map((r) => ({ x: r.I, y: r.Voc })));
    charts.irrV.render();
  }
  if (charts.irrI) {
    charts.irrI.setPoints(state.irrRows.map((r) => ({ x: r.I, y: r.Isc * 1000 })));
    charts.irrI.render();
  }
  // 03：I–V + P–V（同一张图，两条 y 轴靠归一化）
  if (charts.out) {
    const pts = state.outRows.slice().sort((a, b) => a.V - b.V);
    const pmax = Math.max(1e-9, ...pts.map((r) => r.P));
    charts.out.setPoints(pts.map((r) => ({ x: r.V, y: r.I * 1000 })));
    charts.out.extraSeries = [{
      points: pts.map((r) => ({ x: r.V, y: (r.P / pmax) * Math.max(1e-9, Math.max(...pts.map((q) => q.I * 1000))) })),
      color: 'amber', dash: [5, 4], width: 1.6,
    }];
    charts.out.render();
  }
}

function initCharts() {
  const mk = (sel, opts) => {
    const cv = $(sel);
    if (!cv) return null;
    return new MiniChart(cv, opts);
  };
  charts.dark = mk('[data-chart="dark"]', {
    xLabel: 'U / V', yLabel: 'I / mA', color: 'cyan',
    xTickFormat: (v) => v.toFixed(0), yTickFormat: (v) => v.toFixed(2),
  });
  charts.irrD = mk('[data-chart="irrD"]', {
    xLabel: 'd / cm', yLabel: 'I / (W·m⁻²)', color: 'amber',
    xTickFormat: (v) => v.toFixed(0), yTickFormat: (v) => v.toFixed(0),
  });
  charts.irrV = mk('[data-chart="irrV"]', {
    xLabel: 'I / (W·m⁻²)', yLabel: 'V_oc / V', color: 'cyan',
    xTickFormat: (v) => v.toFixed(0), yTickFormat: (v) => v.toFixed(3),
  });
  charts.irrI = mk('[data-chart="irrI"]', {
    xLabel: 'I / (W·m⁻²)', yLabel: 'I_sc / mA', color: 'mint',
    xTickFormat: (v) => v.toFixed(0), yTickFormat: (v) => v.toFixed(2),
  });
  charts.out = mk('[data-chart="out"]', {
    xLabel: 'U / V', yLabel: 'I / mA', color: 'cyan',
    xTickFormat: (v) => v.toFixed(2), yTickFormat: (v) => v.toFixed(2),
  });
}

/* ══════════════════════════════════════════ 动作 */

function setExp(name) {
  state.exp = name;
  if (state.tab === 'curve') setTimeout(() => { Object.values(charts).forEach((c) => c?.refresh?.()); renderCharts(); }, 40);
  if (name === 'dark') { state.hooded = false; state.lampOn = false; state.warm = 0; }
  if (name === 'irr' || name === 'out') { state.hooded = false; }
  renderAll();
}

function setTab(name) {
  state.tab = name;
  $$('[data-tab]').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === name));
  $$('[data-tab-pane]').forEach((p) => { p.hidden = p.dataset.tabPane !== name; });
  if (name === 'curve') {
    setTimeout(() => {
      Object.values(charts).forEach((c) => c?.refresh?.());
      renderCharts();
    }, 40);
  }
  renderTables();
}

function setCell(key) {
  if (!CELLS[key]) return;
  if (key === state.cell) return;
  state.cell = key;
  // ★ 换了电池片，三张表的原始数据都作废（不同样品不能合在一个结果里）
  state.darkRows = [];
  state.irrRows = [];
  state.outRows = [];
  flash(`已换上${CELLS[key].full}（换电池后三张表清空）`, 'ok');
  renderAll();
}

function toggleLamp() {
  state.lampOn = !state.lampOn;
  state.warm = state.lampOn ? 0 : 0;
  flash(state.lampOn ? '碘钨灯已点亮，需要预热 25 s（实物 5 min）才稳定' : '光源已关闭', state.lampOn ? 'warn' : 'ok', 3200);
  renderAll();
}

function toggleHood() {
  state.hooded = !state.hooded;
  flash(state.hooded ? '已扣上遮光罩' : '已取下遮光罩', 'ok');
  renderAll();
}

function setDist(d) {
  const nd = clamp(Math.round(d), INSTR.dMin, INSTR.dMax);
  if (nd !== state.dist) state.irrDone = { voc: false, isc: false };   // 换距离 → 两类读数都要重测
  state.dist = nd;
  renderAll();
}

function record(type) {
  const I = irradiance();
  if (type === 'dark') {
    if (!state.hooded) { flash('暗特性要求无光照：先扣上遮光罩', 'bad'); return; }
    const m = measureDark();
    state.darkRows.push({ V: state.Vs, I: m.I });
    flash(`已记录 U = ${state.Vs.toFixed(2)} V，I = ${(m.I * 1000).toFixed(m.I > 1e-3 ? 2 : 4)} mA`, 'ok');
  } else if (type === 'irr') {
    if (I <= 0) { flash('没有光照：先开光源并等预热完成', 'bad'); return; }
    const m = measureIrr();
    // ★ 光强 2000 W/m² 档只有 2000 满量程：20 cm 处已到 2000，再近就溢出
    const imIrr = meterRead(I, INSTR.irrRange[state.irIdx], rnd, 0.006);
    if (imIrr.over) { flash(`光强超过 ${INSTR.irrRange[state.irIdx]} W/m² 量程，读数不可信`, 'bad', 3600); return; }
    // 电流表：短路电流可能超过量程
    if (Math.abs(m.Isc) > INSTR.curRange[state.crIdx] * 0.98) {
      flash(`短路电流 ${(m.Isc * 1000).toFixed(1)} mA 超出电流表 ${INSTR.curRange[state.crIdx] * 1000} mA 档：切到更大一档`, 'bad', 4000);
      return;
    }
    const iI = imIrr.value;
    const exists = state.irrRows.findIndex((r) => Math.abs(r.d - state.dist) < 0.6);
    // ★ 同一距离必须"开路电压 + 短路电流"都测过才算一条（教材表 4-16 一行两列）
    state.irrDone[state.irrWiring] = true;
    if (!state.irrDone.voc || !state.irrDone.isc) {
      const need = !state.irrDone.voc ? '开路电压' : '短路电流';
      flash(`同一距离要测两次：先测开路电压、再换线测短路电流。现在还缺「${need}」`, 'warn', 3600);
      return;
    }
    const row = { d: state.dist, I: iI, Voc: m.Voc, Isc: m.Isc, cell: state.cell };
    if (exists >= 0) state.irrRows[exists] = row; else state.irrRows.push(row);
    state.irrRows.sort((a, b) => a.d - b.d);
    state.irrDone = { voc: false, isc: false };
    flash(`d = ${state.dist} cm：I = ${iI.toFixed(0)} W/m²，V_oc = ${m.Voc.toFixed(4)} V，I_sc = ${(m.Isc * 1000).toFixed(2)} mA`, 'ok', 3600);
  } else {
    if (I <= 0) { flash('没有光照：先开光源并取下遮光罩', 'bad'); return; }
    const m = measureLoad();
    const vm = meterRead(m.V, INSTR.volRange[state.vrIdx], rnd, 0.0025);
    const im = curMeter(m.I);
    const imA = { ...im, value: im.value / 1000 };     // 换算回 A 供记录
    if (im.over) {
      flash(`电流 ${(m.I * 1000).toFixed(1)} mA 超出电流表量程，读数不可信：换到更大的电流档或加大负载电阻`, 'bad', 4000);
      return;
    }
    if (vm.over) {
      flash('电压超出量程：换 20 V 档', 'bad', 3000);
      return;
    }
    const v = vm.value;
    const i = imA.value;
    // 电流表读的是流出电池的电流，记录时统一取绝对值
    // ★ 把记录时的光强一起存下来：数据处理必须用「记录时的条件」，
    //   否则事后改了距离，V_oc / I_sc / P_in 都会被当前状态污染（F·F 算出 2.6 就是这么来的）。
    state.outRows.push({ R: state.Rbox, V: v, I: Math.abs(i), P: v * Math.abs(i), Irr: I, dist: state.dist, cell: state.cell });
    state.outRows.sort((a, b) => b.R - a.R);
    flash(`已记录 R = ${state.Rbox} Ω：U = ${v.toFixed(4)} V，I = ${(i * 1000).toFixed(2)} mA`, 'ok');
  }
  renderAll();
}

function clearRows() {
  if (state.exp === 'dark') state.darkRows = [];
  else if (state.exp === 'irr') state.irrRows = [];
  else state.outRows = [];
  flash('已清空本页数据', 'ok');
  renderAll();
}

/* 电阻箱：对数滑杆 */
// 滑杆 0~1000 → 1~9999 Ω（对数刻度，低阻段才有足够分辨率）
const R_FROM_SLIDER = (v) => Math.round(Math.pow(10, (v / 1000) * (Math.log10(9999) - Math.log10(1)))) ;
const SLIDER_FROM_R = (r) => ((Math.log10(Math.max(1, r)) - Math.log10(1)) / (Math.log10(9999) - Math.log10(1))) * 1000;

/** 电压源旋钮：拖拽/滚轮改 0~8 V */
function nudgeVs(delta) {
  state.Vs = clamp(Math.round((state.Vs + delta) * 100) / 100, -INSTR.VrevMax, INSTR.VsrcMax);
  renderAll();
}

/** 电阻箱：按档位跳（1,2,3,5,8,10,15,20,30,50,80,100,150,200,300,500,800,1000,2000,5000,10000） */
/**
 * 电阻箱是 **4 个十进旋钮**（千/百/十/个位，0~9999 Ω）。
 * 「上一档 / 下一档」按十进制的**下一个数**走：+1 Ω，跨 10 的整数倍时直接进位；
 * 最佳匹配负载只有几十欧（单晶 53 Ω），所以用「细档」按钮 ±1 Ω、「粗档」按钮 ±100 Ω。
 */
function nudgeR(dir, step = 1) {
  state.Rbox = clamp(Math.round((state.Rbox + dir * step) / step) * step, 1, 9999);
  renderAll();
}

/* ══════════════════════════════════════════ 初始化 */

let bench = null;
let raf = 0;
let lastT = 0;

function initBench() {
  const mount = $('[data-stage]');
  bench = new Bench({
    mount,
    on: {
      chooseCell: (k) => setCell(k),
      railClick: () => flash('拖动支架或在左栏选距离', 'warn', 2000),
      hoodClick: () => toggleHood(),
      lampClick: () => toggleLamp(),
      rangeClick: (which) => {
        if (which === 'crange') state.crIdx = 1 - state.crIdx;
        else state.vrIdx = 1 - state.vrIdx;
        renderAll();
      },
      rdial: (which) => nudgeR(which === 'coarse' ? 1 : -1),
      knobDrag: (which, dx, dy) => {
        if (which === 'volt') nudgeVs(-dy * 0.012);
        else if (which === 'measure') { if (Math.abs(dy) > 12) state.mode = state.mode === 'irr' ? 'volt' : 'irr'; renderAll(); }
        else if (which === 'irange') { if (Math.abs(dy) > 12) state.irIdx = 1 - state.irIdx; renderAll(); }
      },
    },
  });
  window.__sc = { bench, state };
}

function loop(t) {
  raf = requestAnimationFrame(loop);
  const dt = Math.min(0.05, (t - lastT) / 1000 || 0.016);
  lastT = t;
  // 预热
  if (state.lampOn && state.warm < INSTR.WarmSec) {
    state.warm = Math.min(INSTR.WarmSec, state.warm + dt);
    if (state.warm >= INSTR.WarmSec) flash('光源已稳定（预热完成，实物需 5 min，这里加速到 25 s）', 'ok', 3200);
    renderHead();
    renderPanes();
    bench.render(meterState());
  }
  bench.frame(dt);
}

function bind() {
  // 子实验切换
  $$('[data-exp-switch] .exp-btn').forEach((b) => b.addEventListener('click', () => setExp(b.dataset.exp)));

  // 页签
  $$('[data-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));

  // 电池选择
  $$('[data-cell]').forEach((b) => b.addEventListener('click', () => setCell(b.dataset.cell)));

  // 光源 / 遮光罩
  $$('[data-action="lamp"]').forEach((b) => b.addEventListener('click', toggleLamp));
  $$('[data-action="hood"]').forEach((b) => b.addEventListener('click', toggleHood));
  $$('[data-action="record"]').forEach((b) => b.addEventListener('click', () => record(state.exp)));
  $$('[data-action="clear"]').forEach((b) => b.addEventListener('click', clearRows));

  // 距离
  const ds = $('[data-slider="dist"]');
  if (ds) {
    ds.addEventListener('input', () => setDist(Number(ds.value)));
  }
  $$('[data-d]').forEach((b) => b.addEventListener('click', () => setDist(Number(b.dataset.d))));

  // 电压源
  const vs = $('[data-slider="Vs"]');
  if (vs) vs.addEventListener('input', () => { state.Vs = Number(vs.value); renderAll(); });
  $$('[data-vs]').forEach((b) => b.addEventListener('click', () => nudgeVs(Number(b.dataset.vs))));

  // 电阻箱
  const rb = $('[data-slider="Rbox"]');
  if (rb) {
    rb.addEventListener('input', () => { state.Rbox = R_FROM_SLIDER(Number(rb.value)); renderAll(); });
  }
  $$('[data-r]').forEach((b) => b.addEventListener('click', () => nudgeR(Math.sign(Number(b.dataset.r)), Math.abs(Number(b.dataset.r)))));

  // 主机：测量转换 / 量程
  $$('[data-mode]').forEach((b) => b.addEventListener('click', () => { state.mode = b.dataset.mode; renderAll(); }));
  $$('[data-irange]').forEach((b) => b.addEventListener('click', () => { state.irIdx = Number(b.dataset.irange); renderAll(); }));
  $$('[data-crange]').forEach((b) => b.addEventListener('click', () => { state.crIdx = Number(b.dataset.crange); renderAll(); }));
  $$('[data-vrange]').forEach((b) => b.addEventListener('click', () => { state.vrIdx = Number(b.dataset.vrange); renderAll(); }));
  // 接线（开路电压 / 短路电流）
  $$('[data-wire]').forEach((b) => b.addEventListener('click', () => { state.irrWiring = b.dataset.wire; renderAll(); }));

  // 电路图小窗：收起 / 展开
  $('[data-circuit-min]')?.addEventListener('click', (e) => {
    const pop = $('[data-circuit-pop]');
    pop?.classList.toggle('is-min');
    e.currentTarget.textContent = pop?.classList.contains('is-min') ? '+' : '–';
  });

  // 视图
  $$('[data-view]').forEach((b) => b.addEventListener('click', () => bench.setView(b.dataset.view)));

  // 主题
  const tb = $('[data-toggle-theme]');
  tb?.addEventListener('click', () => {
    const next = theme.name === 'dark' ? 'light' : 'dark';
    applyTheme(next);
  });

  // 帮助
  $('[data-toggle-help]')?.addEventListener('click', () => $('[data-help]')?.classList.toggle('is-open'));
  $('[data-help-close]')?.addEventListener('click', () => $('[data-help]')?.classList.remove('is-open'));
}

function applyTheme(name) {
  applyTokens(name);
  saveTheme(name);
  document.documentElement.dataset.theme = name;
  const tb = $('[data-toggle-theme]');
  if (tb) tb.textContent = name === 'dark' ? '浅色主题' : '深色主题';
  bench?.applyTheme(name);
  renderAll();
}

function main() {
  applyTokens(savedTheme());
  document.documentElement.dataset.theme = savedTheme();
  initBench();
  initCharts();
  const wroot = $('[data-circuit-body]');
  if (wroot) mountWiring(wroot);
  bind();
  setExp('dark');
  setTab('data');
  renderAll();
  lastT = performance.now();
  raf = requestAnimationFrame(loop);
  window.__sc = {
    bench, state, setExp, setTab, setCell, toggleLamp, toggleHood, setDist,
    record, clearRows, renderAll, applyTheme, meterState, outResult,
    setView: (v) => bench.setView(v),
    nudgeVs, nudgeR,
    setPowerLike: (o) => Object.assign(state, o),
    quick: fastForward,
  };
}

/** 调试用：跳过预热 */
function fastForward() {
  state.lampOn = true;
  state.warm = INSTR.WarmSec;
  state.hooded = false;
  renderAll();
}

main();
