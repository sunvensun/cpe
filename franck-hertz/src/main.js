/**
 * 夫兰克—赫兹实验 —— 主控制器
 * 串联：物理引擎（core/fh.js）→ 3D 装置（scene/bench.js）→ 数据表 / 曲线 / 判据
 *
 * 三个子实验（教材 实验 5.5【实验内容】）
 *   01 预热与波形：通电预热 → 调 UH/UG1K/UG2A → 自动扫 U_G2K，示波器上看 6 个峰
 *   02 逐点测量：U_G2K 每 1 V 记一次电流 → 峰谷 → 逐差法求 U0
 *   03 参数影响：改 UH / U_G2A，对照峰位、峰高、谷深
 */
import {
  INSTR, currentAt, sweep, findExtrema, successiveDiff, exprOf,
  meterRead, rangeText, readMeter, clamp, fmt, mean,
} from './core/fh.js';
import { FHBench } from './scene/bench.js';
import { MiniChart } from './ui/chart.js';
import { applyTokens, savedTheme, saveTheme } from './ui/theme.js';

// ═══════════════════════════════════════════ 状态
const state = {
  exp: 'warmup',
  on: true,
  warm: 0,
  UH: INSTR.UHdef,
  UG1K: INSTR.UG1K,
  UG2A: INSTR.UG2Adef,
  U: 12,
  range: INSTR.rangeDef,
  auto: false,
  fast: false,
  meter: 'UG2K',
  U2: 0,
  varKey: 'UH',
  varVal: 5.5,
};

const EXP_META = {
  warmup: { title: '实验 01 · 预热与波形', ctrl: '预热与调参', view: 'iso' },
  measure: { title: '实验 02 · 逐点测量', ctrl: '逐点测量操作台', view: 'panel' },
  effect: { title: '实验 03 · 参数影响', ctrl: '参数对比台', view: 'scope' },
};

const METERS = ['UH', 'UG1K', 'UG2A', 'UG2K'];
const VAR_META = {
  UH: { name: '灯丝电压 U_H', min: 4, max: 6.3, step: 0.05, html: '灯丝电压 <em>U<sub>H</sub></em>' },
  UA: { name: '拒斥电压 U_G2A', min: 1.5, max: 9, step: 0.1, html: '拒斥电压 <em>U<sub>G2A</sub></em>' },
};

const rec = {
  rows: [],      // 02：[{ U, code, I }]
  curves: [],    // 03：[{ key, val, pts, peak, valley }]
};

// ═══════════════════════════════════════════ DOM
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const setT = (k, txt) => $$(`[data-t="${k}"]`).forEach((el) => { el.textContent = txt; });

const bench = new FHBench($('#stage'));
const chartIU = new MiniChart($('[data-chart="iu"]'), {
  // ★ 颜色给**令牌名**（'mint'），不要给 theme.chart.mint 的十六进制值：
  //   后者在构造时就被拷成字符串，切到浅色主题还是那条亮青，白底上几乎看不见。
  xLabel: 'UG2K / V', yLabel: 'IA / 10⁻⁷A', color: 'mint',
  xMin: 0, xMax: 90, yMin: 0, yMax: 10, xZero: true,
  xTickFormat: (v) => v.toFixed(0),
  yTickFormat: (v) => v.toFixed(1),
});

// ═══════════════════════════════════════════ 电流模型
/** 预热不足时发射能力按 0.55→1 线性补偿；断电则没有电流 */
const warmK = () => (state.on ? 0.55 + 0.45 * clamp(state.warm, 0, 1) : 0);

/** 当前电流（A） */
function Iof(U, opt = {}) {
  if (!state.on) return 0;
  return currentAt(U, { UH: opt.UH ?? state.UH, UA: opt.UA ?? state.UG2A }) * warmK();
}

/** 当前该扫到多少伏：03 要整条曲线做对比，02 固定 90，01 看自动/手动 */
function sweepSpan() {
  if (state.exp === 'effect') return INSTR.UmaxAuto;
  if (state.exp === 'measure') return 90;
  return state.auto ? INSTR.UmaxAuto : Math.max(6, state.U);
}

/** 曲线点（无噪声，给示波器/图表画） */
function traceFor(span) {
  // ★ 0.1 V 一采：0.25 V 时一个周期只有 50 点，圆顶被切出小棱角；
  //   0.1 V 后峰顶/谷底的曲率能完整画出来（屏宽 640 px，一个周期约 100 px）。
  const pts = sweep({ UH: state.UH, UA: state.UG2A }, span, 0.1);
  return pts.map((p) => ({ U: p.U, I: p.I * warmK() }));
}

/** 面板上的电流读数（A，带抖动） */
function readIA(U) {
  return Iof(U) * (1 + (Math.random() - 0.5) * 2 * INSTR.Ijitter);
}

// ═══════════════════════════════════════════ 渲染
function renderAll() {
  const span = sweepSpan();
  const Unow = state.exp === 'measure' ? state.U2 : state.U;
  const Inow = Iof(Unow);
  const trace = traceFor(span);

  bench.update({
    on: state.on, warm: state.warm,
    UH: state.UH, UG1K: state.UG1K, UG2A: state.UG2A, U: Unow,
    range: state.range, auto: state.auto, fast: state.fast, meter: state.meter,
    I: Inow, trace,
  });

  renderReadout(Unow, Inow);
  renderCharts(Unow);
  renderTables();
  renderJudges();
}

function renderReadout(U, I) {
  setT('rd-u', fmt(U, 1));
  setT('rd-i', fmt(I / 1e-7, 2));
  const code = meterRead(I, state.range);
  setT('rd-m', code > INSTR.meterFull ? '1.‥‥' : fmt(code, 1));

  // 01 的峰/谷速查：用 0.25 V 的细采样
  const span = sweepSpan();
  const pts = traceFor(span);
  const peaks = findExtrema(pts, 'max');
  const valleys = findExtrema(pts, 'min');
  setT('rd-pk', `${peaks.length} / ${valleys.length}`);

  setT('obs-peaks', String(peaks.length));
  const maxCode = Math.max(...pts.map((p) => meterRead(p.I, state.range)), 0);
  setT('obs-max', maxCode > INSTR.meterFull ? '溢出' : fmt(maxCode, 1));
  const amp = peaks.length && valleys.length
    ? ((peaks[0].I - valleys[0].I) / 1e-7).toFixed(2) : '—';
  setT('obs-amp', amp);
  const clip = maxCode > INSTR.meterFull;
  setT('obs-clip', clip ? '是（量程偏小）' : '否');
  const ion = state.on && state.U > INSTR.ionU;
  setT('obs-ion', ion ? '已电离' : '正常');
  setT('obs-badge', state.on ? `${peaks.length} 峰` : '断电');

  const tb = $('[data-peak-list]');
  if (tb) {
    tb.innerHTML = peaks.length
      ? peaks.slice(0, 8).map((e, i) => `<tr>
          <td>${i + 1}</td>
          <td class="mono"><b>${fmt(e.U, 2)}</b></td>
          <td class="mono">${fmt(e.I / 1e-7, 2)}</td>
        </tr>`).join('')
      : '<tr><td colspan="3" class="empty">把 U_G2K 扫起来才有曲线</td></tr>';
  }
}

function renderCharts(Unow) {
  if (state.exp === 'measure') {
    const pts = rec.rows.map((r) => ({ x: r.U, y: r.I / 1e-7 }));
    chartIU.opts.xMin = 0;
    chartIU.opts.xMax = 95;
    chartIU.setPoints(pts);
    const peaks = findExtrema(rec.rows.map((r) => ({ U: r.U, I: r.I })), 'max');
    chartIU.setVLines(peaks.map((e) => ({ x: e.U, color: 'amber', label: `${e.U.toFixed(0)}` })));
    chartIU.setExtraSeries([]);
    const note = $('[data-chart-note]');
    if (note) note.textContent = rec.rows.length
      ? `已记录 ${rec.rows.length} 点；竖线标出自动识别的 ${peaks.length} 个峰位。`
      : '先到「逐点测量」记录数据，或点「自动扫完」。';
    return;
  }

  const span = sweepSpan();
  const pts = traceFor(span).map((p) => ({ x: p.U, y: p.I / 1e-7 }));
  chartIU.opts.xMin = 0;
  chartIU.opts.xMax = Math.max(20, span);
  chartIU.setPoints(pts);
  chartIU.setVLines([]);

  if (state.exp === 'effect') {
    // ★ 只叠**当前变量**的曲线：改 U_H 与改 U_G2A 的曲线不能混在一张图里比，
    //   切变量时若把两种都画上，峰高差异会被误读成"同一变量的变化"。
    const cols = ['amber', 'cyan', 'violet'];
    const mine = curvesOfVar();
    chartIU.setExtraSeries(mine.map((c, i) => ({
      points: c.pts.map((p) => ({ x: p.U, y: p.I / 1e-7 })),
      color: cols[i % 3], dash: [5, 4], width: 1.6,
    })));
    const note = $('[data-chart-note]');
    if (note) note.textContent = mine.length
      ? `虚线是已记录的 ${mine.length} 组对比曲线（${state.varKey === 'UH' ? '改 U_H' : '改 U_G2A'}）。`
      : '记录 3 组后，虚线会叠在实线旁边做对比。';
  } else {
    chartIU.setExtraSeries([]);
  }
  void Unow;
}

/** 03：当前变量的对比曲线（切变量只看自己那几组） */
function curvesOfVar() {
  return rec.curves.filter((c) => c.key === state.varKey);
}

function renderTables() {
  // 02 逐点表
  const tb = $('[data-rows]');
  if (tb) {
    tb.innerHTML = rec.rows.length
      ? rec.rows.map((r) => `<tr>
          <td class="mono">${Number.isInteger(r.U) ? r.U.toFixed(0) : r.U.toFixed(1)}</td>
          <td class="mono">${r.code.toFixed(1)}</td>
          <td class="mono">${fmt(r.I / 1e-7, 2)}</td>
        </tr>`).join('')
      : '<tr><td colspan="3" class="empty">还没有记录</td></tr>';
  }
  setT('rec-badge', `${rec.rows.length} / 91`);

  // 峰谷表 + 逐差
  const pts = rec.rows.map((r) => ({ U: r.U, I: r.I }));
  const peaks = findExtrema(pts, 'max');
  const valleys = findExtrema(pts, 'min');
  const eTb = $('[data-extrema]');
  if (eTb) {
    const n = Math.max(peaks.length, valleys.length);
    eTb.innerHTML = n
      ? Array.from({ length: n }, (_, i) => `<tr>
          <td>${i + 1}</td>
          <td class="mono">${peaks[i] ? peaks[i].U.toFixed(0) : '—'}</td>
          <td class="mono">${valleys[i] ? valleys[i].U.toFixed(0) : '—'}</td>
        </tr>`).join('')
      : '<tr><td colspan="3" class="empty">记录够 4 个峰才会算</td></tr>';
  }

  const d = successiveDiff(peaks.map((e) => e.U));
  const dTb = $('[data-diff]');
  if (dTb) {
    dTb.innerHTML = d.ds.length
      ? d.ds.map((v, i) => `<tr>
          <td>(U<sub>${i + 1 + d.k}</sub> − U<sub>${i + 1}</sub>) / ${d.k}</td>
          <td class="mono"><b>${fmt(v, 2)}</b></td>
        </tr>`).join('')
      : '<tr><td colspan="2" class="empty">—</td></tr>';
  }

  const u0 = $('[data-result="u0"]');
  const sub = $('[data-result="u0-sub"]');
  if (u0) {
    u0.innerHTML = Number.isFinite(d.mean) ? `${fmt(d.mean, 2)}<small>V</small>` : '—';
  }
  if (sub) {
    sub.textContent = Number.isFinite(d.mean)
      ? `${exprOf(d.mean, d.sigma)}　（公认 13.1 V）`
      : '尚未逐差（需要 ≥ 4 个峰）';
  }

  // 03 对比表：只列**当前变量**的曲线，表头跟着变量换（原来写死 U_H/V，
  //   切到 U_G2A 之后表头还骗人）
  const etb = $('[data-eff-rows]');
  const mine = curvesOfVar();
  if (etb) {
    etb.innerHTML = mine.length
      ? mine.map((c) => `<tr>
          <td class="mono">${c.val.toFixed(2)}</td>
          <td class="mono">${c.peak ? c.peak.U.toFixed(2) : '—'}</td>
          <td class="mono">${c.peak ? (c.peak.I / 1e-7).toFixed(2) : '—'}</td>
          <td class="mono">${c.valley ? (c.valley.I / 1e-7).toFixed(2) : '—'}</td>
        </tr>`).join('')
      : '<tr><td colspan="4" class="empty">还没有对比曲线</td></tr>';
  }
  // 表头带下标，得写 innerHTML（setT 走的是 textContent，会把 <sub> 当字面量印出来）
  const eh = $('[data-t="eff-head"]');
  if (eh) eh.innerHTML = state.varKey === 'UH' ? 'U<sub>H</sub>/V' : 'U<sub>G2A</sub>/V';
  setT('eff-badge', `${mine.length} / 3`);
}

function renderJudges() {
  // 预热
  if (!state.on) {
    setJudge('warm', '电源已关：先通电再预热', 'bad');
  } else if (state.warm >= 1) {
    setJudge('warm', '已预热 5 min，灯丝发射稳定 ✓', 'ok');
  } else {
    setJudge('warm', `预热中 <b>${Math.round(state.warm * 100)}</b> %<span class="j-sub">点「预热 5 min」快进</span>`);
  }

  // 参数
  const okUH = state.UH >= 4.5 && state.UH <= 6.0;
  const okG1 = state.UG1K >= 2 && state.UG1K <= 4;
  const okA = state.UG2A >= 1.3 && state.UG2A <= 3.0;
  if (okUH && okG1 && okA) {
    setJudge('param', '参数在推荐范围 ✓', 'ok');
  } else {
    const bad = [];
    if (!okUH) bad.push('U<sub>H</sub>');
    if (!okG1) bad.push('U<sub>G1K</sub>');
    if (!okA) bad.push('U<sub>G2A</sub>');
    setJudge('param', `${bad.join('、')} 偏离推荐值<span class="j-sub">太低峰谷不明显，太高会切顶/电离</span>`, 'bad');
  }

  // 波形
  const span = sweepSpan();
  const pts = traceFor(span);
  const peaks = findExtrema(pts, 'max');
  const maxCode = Math.max(...pts.map((p) => meterRead(p.I, state.range)), 0);
  const clip = maxCode > INSTR.meterFull;
  if (!state.on) {
    setJudge('scope', '断电：示波器上没有波形', 'bad');
  } else if (clip) {
    setJudge('scope', '电流表已<b>切顶</b><span class="j-sub">换大一档量程（10⁻⁶），否则峰被削平</span>', 'bad');
  } else if (peaks.length >= 6) {
    setJudge('scope', `看到 <b>${peaks.length}</b> 个峰，幅度未切顶 ✓`, 'ok');
  } else if (!state.auto) {
    // 手动档还没扫上去：这是提示不是错误，别标红
    setJudge('scope', `手动档：目前到 <b>${state.U.toFixed(0)}</b> V，看到 ${peaks.length} 个峰<span class="j-sub">把 U<sub>G2K</sub> 扫到 85 V，或点「自动」</span>`);
  } else {
    setJudge('scope', `只看到 <b>${peaks.length}</b> 个峰<span class="j-sub">把 U<sub>G2K</sub> 扫到 85 V（打开「自动」）</span>`, 'bad');
  }

  // 电离
  if (state.on && state.U > INSTR.ionU) {
    setJudge('ion', '⚠️ 已电离：正离子轰击阴极，<b>立即把 U<sub>G2K</sub> 回零</b>', 'bad');
  } else {
    setJudge('ion', `U<sub>G2K</sub> < ${INSTR.ionU} V，未电离`, 'ok');
  }

  // 02
  setJudge('rec', rec.rows.length
    ? `已记录 <b>${rec.rows.length}</b> 点<span class="j-sub">峰谷自动识别，够 4 个峰就能逐差</span>`
    : '已记录 0 点（每 1 V 一点，共 91 点）');

  const pk = findExtrema(rec.rows.map((r) => ({ U: r.U, I: r.I })), 'max');
  const d = successiveDiff(pk.map((e) => e.U));
  setJudge('peak', pk.length
    ? `识别到 <b>${pk.length}</b> 个峰、${findExtrema(rec.rows.map((r) => ({ U: r.U, I: r.I })), 'min').length} 个谷`
    : '峰谷自动从记录里识别（要求 1 V 采样）', pk.length ? 'ok' : '');
  setJudge('diff', Number.isFinite(d.mean)
    ? `U₀ = <b>${fmt(d.mean, 2)}</b> V　（偏差 ${fmt(Math.abs(d.mean - INSTR.U0), 2)} V）`
    : '逐差法：至少 4 个峰', Number.isFinite(d.mean) ? 'ok' : '');

  // 03：按当前变量计数（改 U_H 记的 3 组不能当成改 U_G2A 已记 3 组）
  const nm = curvesOfVar().length;
  setJudge('effect', `已记录 <b>${nm}</b> / 3 组<span class="j-sub">当前变量：${state.varKey === 'UH' ? 'U_H' : 'U_G2A'}（切变量只看自己那几组）</span>${nm >= 3 ? '　→ 可以对比了' : ''}`,
    nm >= 3 ? 'ok' : '');
}

// ═══════════════════════════════════════════ 动作
function startWarm() {
  if (!state.on) { flash('先打开电源'); return; }
  if (state.warm >= 1) { flash('已经预热好了'); return; }
  state.warming = true;
  flash('预热中，约 5 秒后稳定');
}
function tickWarm() {
  if (!state.warming) return;
  state.warm = Math.min(1, state.warm + 0.03);
  renderAll();
  if (state.warm >= 1) {
    state.warming = false;
    flash('预热完成，可以开始调参了');
  }
}

function recordPoint() {
  const U = state.U2;
  if (!state.on) { flash('电源没开'); return; }
  if (rec.rows.some((r) => Math.abs(r.U - U) < 0.45)) {
    flash(`U_G2K = ${U.toFixed(0)} V 已经记过了`);
    return;
  }
  const I = readIA(U);
  rec.rows.push({ U, code: readMeter(I, state.range), I });
  rec.rows.sort((a, b) => a.U - b.U);
  renderAll();
  flash(`已记录 ${U.toFixed(0)} V`);
}

function sweepAll() {
  if (!state.on) { flash('电源没开'); return; }
  rec.rows = [];
  for (let U = 0; U <= 90; U += 1) {
    const I = readIA(U);
    rec.rows.push({ U, code: readMeter(I, state.range), I });
  }
  state.U2 = 90;
  const s = $('[data-slider="U2"]');
  if (s) s.value = '90';
  // ★ 左侧「加速电压」的读数节点是 [data-val]，只有 syncSliders 会写；
  //   原来只改了滑杆的 value → 拇指跳到 90、数字还停在旧值。
  syncSliders();
  renderAll();
  flash('已扫完 0~90 V，共 91 点');
}

function addCurve() {
  if (!state.on) { flash('电源没开'); return; }
  const key = state.varKey;
  const val = state.varVal;
  if (rec.curves.some((c) => c.key === key && Math.abs(c.val - val) < 1e-6)) {
    flash('这组参数已经记过了');
    return;
  }
  const opt = key === 'UH' ? { UH: val, UA: state.UG2A } : { UH: state.UH, UA: val };
  const pts = sweep(opt, INSTR.UmaxAuto, 0.1).map((p) => ({ U: p.U, I: p.I * warmK() }));
  const peaks = findExtrema(pts, 'max');
  const valleys = findExtrema(pts, 'min');
  rec.curves.push({ key, val, pts, peak: peaks[0] || null, valley: valleys[0] || null });
  renderAll();
  flash(`已记录 ${key === 'UH' ? 'U_H' : 'U_G2A'} = ${val.toFixed(2)} V`);
}

// ═══════════════════════════════════════════ 判据/提示
function setJudge(key, html, kind = '') {
  const el = $(`[data-judge="${key}"]`);
  if (!el) return;
  el.innerHTML = html;
  el.classList.toggle('ok', kind === 'ok');
  el.classList.toggle('bad', kind === 'bad');
}

let flashTimer = null;
function flash(msg, kind = 'ok', ms = 1600) {
  const el = $('[data-status-text]');
  const chip = $('[data-status]');
  if (!el) return;
  el.textContent = msg;
  if (chip) chip.className = `status-chip ${kind === 'off' ? 'is-warn' : 'is-ok'}`;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => {
    el.textContent = '系统就绪';
    if (chip) chip.className = 'status-chip';
  }, ms);
}

// ═══════════════════════════════════════════ 实验切换 / 视图
function setExp(name) {
  if (!EXP_META[name]) return;
  state.exp = name;
  $$('.exp-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.exp === name));
  $$('[data-exp-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.expPane === name));
  $('[data-ctrl-title]').textContent = EXP_META[name].ctrl;
  $('[data-hud-tag]').textContent = EXP_META[name].title;
  if (name === 'measure') {
    state.auto = false;
    state.fast = false;
    const s = $('[data-slider="U2"]');
    if (s) s.value = String(state.U2);
  }
  if (name === 'warmup') state.U = Math.max(12, state.U);
  // 03 是"看曲线怎么变"的实验，右侧默认就停在曲线页
  setTab(name === 'effect' ? 'curve' : 'data');
  setView(EXP_META[name].view);
  syncSliders();
  renderAll();
}

function setTab(name) {
  $$('[data-tab]').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === name));
  $$('[data-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.pane === name));
  if (name === 'curve') chartIU.refresh();
}

function setView(name) {
  bench.setView(name);
  $$('[data-view]').forEach((b) => b.classList.toggle('is-active', b.dataset.view === name));
  const inset = $('[data-inset]');
  if (inset) inset.classList.toggle('is-folded', name === 'panel' || name === 'scope');
  $$('[data-fold]').forEach((b) => {
    const box = b.closest('.fh-inset');
    b.textContent = box?.classList.contains('is-folded') ? '▸' : '▾';
  });
}

function syncSliders() {
  const put = (k, v) => { const el = $(`[data-slider="${k}"]`); if (el) el.value = String(v); };
  const val = (k, txt) => $$(`[data-val="${k}"]`).forEach((el) => { el.textContent = txt; });
  put('UH', state.UH); put('UG1K', state.UG1K); put('UG2A', state.UG2A);
  put('U', state.U); put('U2', state.U2);
  put('range', INSTR.ranges.indexOf(state.range));
  put('varVal', state.varVal);

  // ★ 滑杆右侧的读数节点是 [data-val]，不是 [data-t]。
  //   原来写 setT('UH', …) 找的是 [data-t="UH"]（不存在）→ 拖滑杆时数字纹丝不动。
  val('UH', fmt(state.UH, 2));
  val('UG1K', fmt(state.UG1K, 2));
  val('UG2A', fmt(state.UG2A, 2));
  val('U', fmt(state.U, 1));
  val('U2', fmt(state.U2, 1));
  val('range', rangeText(state.range));
  val('varVal', fmt(state.varVal, 2));
  syncMeterSeg();

  $$('[data-action="power"]').forEach((b) => {
    b.classList.toggle('is-on', state.on);
    b.textContent = state.on ? '电源 · 开' : '电源 · 关';
  });
  $$('[data-action="auto"]').forEach((b) => b.classList.toggle('is-on', state.auto));
  $$('[data-action="fast"]').forEach((b) => b.classList.toggle('is-on', state.fast));
  $$('[data-var]').forEach((b) => b.classList.toggle('is-on', b.dataset.var === state.varKey));
}

// ═══════════════════════════════════════════ 面板开关
const METER_TXT = { UH: 'U_H', UG1K: 'U_G1K', UG2A: 'U_G2A', UG2K: 'U_G2K' };

function toggleAuto() {
  state.auto = !state.auto;
  syncSliders();
  renderAll();
  flash(state.auto ? '自动扫描：0~85 V' : '手动扫描：由 U_G2K 旋钮决定');
}

function toggleFast() {
  state.fast = !state.fast;
  syncSliders();
  renderAll();
  flash(state.fast ? '快速扫描' : '慢速扫描');
}

function setMeter(name) {
  if (name === state.meter) return;
  state.meter = name;
  syncSliders();
  renderAll();
  flash(`电压表指示 → ${METER_TXT[state.meter]}`);
}

/** 电压表指示：轮换到下一档（面板上没有旋钮时的兜底入口） */
function cycleMeter() {
  const i = Math.max(0, METERS.indexOf(state.meter));
  setMeter(METERS[(i + 1) % METERS.length]);
}

function setRange(v) {
  if (v === state.range) return;
  state.range = v;
  syncSliders();
  renderAll();
  flash(`电流量程 → ${rangeText(v)} A`);
}

// ═══════════════════════════════════════════ 绑定
function bindSliders() {
  const map = {
    UH: (v) => { state.UH = v; },
    UG1K: (v) => { state.UG1K = v; },
    UG2A: (v) => { state.UG2A = v; },
    U: (v) => { state.U = v; },
    U2: (v) => { state.U2 = v; },
    range: (v) => { state.range = INSTR.ranges[clamp(Math.round(v), 0, 3)]; },
    varVal: (v) => { state.varVal = v; },
  };
  for (const [k, apply] of Object.entries(map)) {
    const el = $(`[data-slider="${k}"]`);
    if (!el) continue;
    el.addEventListener('input', () => {
      apply(parseFloat(el.value));
      syncSliders();
      renderAll();
    });
  }
}

/** 电压表指示：4 段色块，选中的那段填色；读数文字也染成同色 */
function syncMeterSeg() {
  const bar = $('[data-seg="meter"]');
  if (!bar) return;
  const i = Math.max(0, METERS.indexOf(state.meter));
  const segs = $$('.seg', bar);
  segs.forEach((b, k) => {
    const on = k === i;
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  const meterEl = $('[data-val="meter"]');
  if (meterEl && segs[i]) {
    meterEl.innerHTML = state.meter
      .replace('UG2K', 'U<sub>G2K</sub>').replace('UG1K', 'U<sub>G1K</sub>')
      .replace('UG2A', 'U<sub>G2A</sub>').replace('UH', 'U<sub>H</sub>');
    // 读数文字用当前那一段的颜色（主题切换后重取一次即可）
    meterEl.style.color = getComputedStyle(segs[i]).getPropertyValue('--seg').trim() || '';
  }
}

/** 4 段可拖动的电压表切换条 */
function bindMeterSeg() {
  const bar = $('[data-seg="meter"]');
  if (!bar) return;
  const segs = $$('.seg', bar);
  const pick = (clientX) => {
    const r = bar.getBoundingClientRect();
    return clamp(Math.floor(((clientX - r.left) / r.width) * segs.length), 0, segs.length - 1);
  };
  const set = (i) => {
    if (METERS[i] === state.meter) return;
    state.meter = METERS[i];
    syncSliders();
    renderAll();
  };
  let dragging = false;
  bar.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    dragging = true;
    bar.setPointerCapture(e.pointerId);
    set(pick(e.clientX));
  });
  bar.addEventListener('pointermove', (e) => { if (dragging) set(pick(e.clientX)); });
  // ★ 四段是 <button>：键盘 Tab + 回车、或脚本 .click() 走的是 click 事件，
  //   只绑 pointerdown 的话「点得动、但回车/A11y 点不动」，自动化也会误判成坏了。
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('.seg');
    if (!b) return;
    const i = segs.indexOf(b);
    if (i >= 0) set(i);
  });
  const stop = (e) => {
    dragging = false;
    try { bar.releasePointerCapture(e.pointerId); } catch { /* 已释放 */ }
  };
  bar.addEventListener('pointerup', stop);
  bar.addEventListener('pointercancel', stop);
  bar.addEventListener('keydown', (e) => {
    const i = Math.max(0, METERS.indexOf(state.meter));
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { set(clamp(i + 1, 0, 3)); e.preventDefault(); }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { set(clamp(i - 1, 0, 3)); e.preventDefault(); }
  });
}

function bindActions() {
  $('[data-action="power"]')?.addEventListener('click', () => {
    state.on = !state.on;
    syncSliders();
    renderAll();
    flash(state.on ? '电源已接通' : '电源已关闭', state.on ? 'ok' : 'off');
  });

  $('[data-action="warm"]')?.addEventListener('click', startWarm);

  $('[data-action="auto"]')?.addEventListener('click', toggleAuto);
  $('[data-action="fast"]')?.addEventListener('click', toggleFast);

  $('[data-action="record"]')?.addEventListener('click', recordPoint);
  $('[data-action="sweep"]')?.addEventListener('click', sweepAll);
  $('[data-action="undo"]')?.addEventListener('click', () => {
    if (!rec.rows.length) return;
    rec.rows.pop();
    renderAll();
    flash('已撤销最后一点');
  });
  $('[data-action="clear"]')?.addEventListener('click', () => {
    rec.rows = [];
    state.U2 = 0;
    syncSliders(); renderAll();
    flash('已清空记录');
  });

  $$('[data-var]').forEach((b) => b.addEventListener('click', () => {
    state.varKey = b.dataset.var;
    const m = VAR_META[state.varKey];
    state.varVal = clamp(state.varVal, m.min, m.max);
    const el = $('[data-slider="varVal"]');
    if (el) { el.min = m.min; el.max = m.max; el.step = m.step; el.value = state.varVal; }
    const nm = $('[data-var-name]');
    if (nm) nm.innerHTML = m.html;
    syncSliders(); renderAll();
    flash(`现在改 ${m.name}`);
  }));

  $('[data-action="add-curve"]')?.addEventListener('click', addCurve);
  $('[data-action="clear-curves"]')?.addEventListener('click', () => {
    rec.curves = [];
    renderAll();
    flash('已清空对比曲线');
  });

  // 滑杆两端的 ◀ ▶：02 的加速电压一次 ±0.5 V（细调），走和滑杆 input 同一条路径
  $$('[data-step]').forEach((b) => {
    b.addEventListener('click', () => {
      const el = $(`[data-slider="${b.dataset.step}"]`);
      if (!el) return;
      const dir = Number(b.dataset.dir) || 0;
      const lo = parseFloat(el.min);
      const hi = parseFloat(el.max);
      const next = clamp((parseFloat(el.value) || 0) + dir * 0.5, lo, hi);
      el.value = String(next);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  });

  // 视图 chip
  $$('[data-view]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));

  // 浮窗折叠
  $$('[data-fold]').forEach((b) => b.addEventListener('click', () => {
    const box = b.closest('.fh-inset');
    box?.classList.toggle('is-folded');
    b.textContent = box?.classList.contains('is-folded') ? '▸' : '▾';
  }));
}

function bindTheme() {
  $('[data-toggle-theme]')?.addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
  });
}

function applyTheme(name) {
  applyTokens(name);
  document.documentElement.dataset.theme = name;
  bench.applyTheme();
  // ★ 不能只 refresh()：附加虚线是 renderCharts 里按当时的令牌色建好的对象，
  //   refresh 只是拿旧色重画 → 浅色主题下琥珀/青/紫仍是深色主题的亮色，白底上几乎看不见。
  renderAll();
  chartIU.refresh();
  // ★ 电压表指示的文字色取自那一段的 --seg（跟着主题变），切主题后要重新取一次
  syncSliders();
  const btn = $('[data-toggle-theme]');
  if (btn) btn.textContent = name === 'light' ? '深色主题' : '浅色主题';
  saveTheme(name);
}

function bindHelp() {
  const help = $('[data-help]');
  const open = () => { if (help) { help.hidden = false; $('[data-help-close]')?.focus(); } };
  const close = () => { if (help) help.hidden = true; };
  $('[data-toggle-help]')?.addEventListener('click', open);
  $('[data-help-close]')?.addEventListener('click', close);
  help?.addEventListener('click', (e) => { if (e.target === help) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && help && !help.hidden) close(); });
  return { open };
}

// ═══════════════════════════════════════════ 启动
function boot() {
  bindSliders();
  bindMeterSeg();
  bindActions();

  // 3D 面板：两只拨钮 + 两只旋钮（电压指示、量程）
  // 拨钮点一下切换；旋钮按点击方向取档位（val = 0~3）
  bench.onSwitch = (key, val) => {
    if (key === 'auto') toggleAuto();
    else if (key === 'fast') toggleFast();
    else if (key === 'meter') setMeter(METERS[clamp(val ?? 0, 0, 3)]);
    else if (key === 'range') setRange(INSTR.ranges[clamp(val ?? 0, 0, 3)]);
  };
  bindTheme();
  const helpApi = bindHelp();

  $$('.exp-btn').forEach((b) => b.addEventListener('click', () => setExp(b.dataset.exp)));
  $$('[data-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  window.addEventListener('resize', () => bench.resize());

  applyTheme(savedTheme(), { persist: false });
  setExp('warmup');

  setInterval(tickWarm, 100);

  if (!location.search.includes('skipintro')) setTimeout(() => helpApi.open(), 260);
}

// 探针句柄
window.__fh = {
  get state() { return state; },
  get rec() { return rec; },
  get bench() { return bench; },
  recompute: renderAll,
  setExp, setTab, setView, applyTheme,
  recordPoint, sweepAll, addCurve, startWarm, tickWarm,
  toggleAuto, toggleFast, cycleMeter, setMeter, setRange,
  Iof, traceFor, readIA,
  INSTR, findExtrema, successiveDiff, meterRead, exprOf,
};

boot();
