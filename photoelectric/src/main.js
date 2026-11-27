/**
 * 光电效应法测量普朗克常量 —— 主控制器
 *
 * 物理引擎（core/photoelec.js）→ 3D 装置（scene/bench.js）→ 数据表 / 曲线 / 判据
 *
 * 四个子实验（教材 实验 5.1）
 *   01 预热与调零：合电源 → 预热 → 量程 10⁻¹³ → 调零到 000.0
 *   02 截止电压与 h：五片滤色片，−2~0 V 细调找拐点 → 表 1 → U_S–ν 直线 → h = eK
 *   03 伏安特性：三条谱线 × 37 个电压点 → 三条 I–U 曲线
 */
import {
  INSTR, filterOf, lamLabel, UsOf, nuOf, photocurrent, readCurrent, formatCurrent,
  fitLine, hFromSlope, relErr, lambda0, clamp, sci, H_PLANCK, HC_EV_NM, C_LIGHT,
} from './core/photoelec.js';
import { PhotoBench } from './scene/bench.js';
import { MiniChart } from './ui/chart.js';
import { theme, applyTokens, savedTheme, saveTheme } from './ui/theme.js';

const HEAT_SEC = 4;                       // 预热动画 4 s（真实 20~25 min）
const COLORS = ['cyan', 'mint', 'amber', 'rose', 'violet'];
const NM_CUT = [365, 404.7, 435.8, 546.1, 577];
const NM_IV = [365, 404.7, 546.1];

// ═══════════════════════════════════════════ 状态
const state = {
  exp: 'setup',
  U: -1.50,            // 阳极电压（V）
  nm: null,            // 操作者选中的滤光片（null = 取下）
  nmActive: null,      // 真正扣到位、开始起作用的那片（动画完成后才追上 nm）
  coverOpen: false,     // 暗盒通光筒的遮光盖：手动开合，默认盖着
  rangeExp: 13,        // 电流量程指数（10⁻¹³）
  zero: 0,             // 调零偏移（pA）
  warm: 0,
  heating: false,
  heatT0: 0,
  on: false,           // 默认断电
  I: 0,                // 当前读数（A）
};

/** 记录：截止电压 + 伏安特性 */
const rec = { Us: {}, iv: {} };
for (const nm of NM_CUT) rec.Us[nm] = null;
for (const nm of NM_IV) rec.iv[nm] = {};

const EXP_META = {
  setup: { title: '实验 01 · 预热与调零', ctrl: '预热与调零', view: 'iso' },
  cutoff: { title: '实验 02 · 截止电压与 h', ctrl: '截止电压测量', view: 'bench' },
  iv: { title: '实验 03 · 伏安特性', ctrl: '伏安特性曲线', view: 'bench' },
};

// ═══════════════════════════════════════════ DOM
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const setT = (k, txt) => $$(`[data-t="${k}"]`).forEach((el) => { el.textContent = txt; });
const setH = (k, html) => $$(`[data-t="${k}"]`).forEach((el) => { el.innerHTML = html; });

const bench = new PhotoBench($('#stage'));
const chart = new MiniChart($('[data-chart="main"]'), {
  xLabel: 'U_AK / V', yLabel: 'I / pA', color: 'cyan',
  autoScale: true, xZero: false,
  xTickFormat: (v) => v.toFixed(1),
  yTickFormat: (v) => v.toFixed(0),
});
// 第二张图（U_S–ν）：与 I–U 同屏显示，不再靠按钮切换
const chart2 = new MiniChart($('[data-chart="planck"]'), {
  xLabel: 'ν  (×10¹⁴ Hz)', yLabel: 'U_S / V', color: 'amber',
  autoScale: true, xZero: false,
  xTickFormat: (v) => v.toFixed(1),
  yTickFormat: (v) => v.toFixed(1),
});

// ═══════════════════════════════════════════ 派生
const rangeNow = () => 10 ** -state.rangeExp;
const rangeLabel = () => `10${String(-state.rangeExp).replace(/-/g, '⁻').replace(/[0-9]/g, (c) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[+c])}`;

/** 真值电流（A）：只有**打开遮光盖**时光才照到光电管，否则只剩暗电流 */
function trueCurrent(U = state.U, nm = state.nmActive) {
  return photocurrent(U, nm, { zero: state.zero * 1e-12, lit: state.coverOpen });
}

/** 仪表读数（A）：加噪声 + 按量程量化 */
function meterReading(U = state.U, nm = state.nmActive) {
  return readCurrent(trueCurrent(U, nm), rangeNow());
}

/** 表 1：已记录的点 */
function cutoffRows() {
  return NM_CUT.map((nm) => {
    const r = rec.Us[nm];
    return { nm, nu: nuOf(nm) / 1e14, Us: r ? r.Us : NaN, I: r ? r.I : NaN };
  });
}

/** U_S–ν 拟合 */
function planckFit() {
  const rows = cutoffRows().filter((r) => Number.isFinite(r.Us));
  if (rows.length < 2) {
    return { rows, K: NaN, r2: NaN, h: NaN, err: NaN, lam0: NaN, b: NaN };
  }
  const f = fitLine(rows.map((r) => r.nu * 1e14), rows.map((r) => r.Us));
  const h = hFromSlope(f.slope);
  return {
    rows, K: f.slope, b: f.intercept, r2: f.r2, h,
    err: relErr(h, H_PLANCK),
    // 横轴截距 ν₀ = −b/K（Hz）→ λ₀ = c/ν₀
    lam0: (C_LIGHT / (-f.intercept / f.slope)) * 1e9,
  };
}

// ═══════════════════════════════════════════ 渲染
function renderAll() {
  renderReadout();
  renderControls();
  renderTables();
  renderResults();
  renderJudges();
  renderChart();
  bench.update({
    U: state.U, nm: state.nm, nmActive: state.nmActive, I: state.I, range: rangeNow(),
    warm: state.warm, heating: state.heating, on: state.on, zero: state.zero,
    cover: state.coverOpen,
  });
}

function renderReadout() {
  const IuA = state.I * 1e12;      // pA
  setT('rd-U', state.U.toFixed(2));
  setT('rd-U2', state.U.toFixed(1));
  setT('rd-I', state.on ? (IuA >= 0 ? '+' : '') + IuA.toFixed(1) + ' pA' : '——');
  setT('rd-range', rangeLabel());
  setT('rd-lam', lamLabel(state.nmActive));
  setT('rd-warm', `${Math.round(state.warm * 100)} %`);
  setT('rd-zero', state.zero.toFixed(1));
  setT('rd-st', !state.on ? '断电' : state.heating ? '预热中' : (state.warm >= 1 ? '就绪' : '未预热'));
  setT('rd-ready', !state.on ? '—' : (state.warm >= 1 ? '已到温' : (state.heating ? '升温中' : '冷态')));
  setT('par-lam0', lambda0().toFixed(1));
}

function renderControls() {
  $$('[data-slider="U"]').forEach((el) => { el.value = String(clamp(state.U, -2, 0)); });
  $$('[data-slider="U2"]').forEach((el) => { el.value = String(clamp(state.U, -2, INSTR.Umax)); });
  $$('[data-val="U"]').forEach((el) => { el.textContent = state.U.toFixed(2); });
  $$('[data-val="U2"]').forEach((el) => { el.textContent = state.U.toFixed(1); });
  $$('[data-slider="zero"]').forEach((el) => { el.value = String(state.zero); });
  $$('[data-val="zero"]').forEach((el) => { el.textContent = state.zero.toFixed(1); });

  $$('[data-range]').forEach((b) => {
    const on = Number(b.dataset.range) === state.rangeExp;
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  $$('[data-filter]').forEach((b) => {
    const on = Math.abs(Number(b.dataset.filter) - state.nm) < 1e-6;
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  $$('[data-action="heat"]').forEach((b) => {
    b.textContent = state.heating ? '预热中…' : '开始预热';
    b.classList.toggle('is-on', state.heating);
  });
  $$('[data-action="power"]').forEach((b) => {
    b.textContent = state.on ? '断开电源' : '合上电源';
    b.classList.toggle('is-on', state.on);
  });
  // 遮光盖：手动开合
  $$('[data-action="cover"]').forEach((b) => {
    b.textContent = state.coverOpen ? '盖上遮光盖' : '打开遮光盖';
    b.classList.toggle('is-on', state.coverOpen);
  });
  $$('[data-t="cover-state"]').forEach((el) => {
    el.textContent = state.coverOpen ? '已打开 · 有光' : '已盖上 · 遮光';
    el.classList.toggle('is-open', state.coverOpen);
  });
}

/** 遮光盖开合（手动件）：物理、光柱、电子流、判据全跟着它走 */
function setCover(open) {
  state.coverOpen = open;
  state.I = state.on && state.warm >= 1 ? meterReading() : 0;
  renderAll();
  flash(open ? '遮光盖已打开：光进入暗盒' : '遮光盖已盖上：只剩暗电流');
}

function renderTables() {
  const t1 = $('[data-rows="t1"]');
  if (t1) {
    t1.innerHTML = cutoffRows().map((r) => `<tr>
      <td class="mono">${r.nm < 400 ? r.nm.toFixed(0) : r.nm.toFixed(1)}</td>
      <td class="mono">${r.nu.toFixed(3)}</td>
      <td class="mono">${Number.isFinite(r.Us) ? r.Us.toFixed(2) : '—'}</td>
      <td class="mono">${Number.isFinite(r.I) ? (r.I * 1e12).toFixed(0) : '—'}</td>
    </tr>`).join('');
  }
  setT('t1-badge', `${cutoffRows().filter((r) => Number.isFinite(r.Us)).length} / 5`);

  const t2 = $('[data-rows="t2"]');
  if (t2) {
    t2.innerHTML = NM_IV.map((nm) => {
      const d = rec.iv[nm] || {};
      const us = Object.keys(d).map(Number).sort((a, b) => a - b);
      const n = us.length;
      let plat = NaN, sat = NaN;
      if (n) {
        const low = us.filter((u) => u <= -1).map((u) => d[u] * 1e12);
        plat = low.length ? low.reduce((a, b) => a + b, 0) / low.length : NaN;
        const top = us.filter((u) => u >= 20).map((u) => d[u] * 1e12);
        sat = top.length ? top.reduce((a, b) => a + b, 0) / top.length : NaN;
      }
      return `<tr>
        <td class="mono">${nm.toFixed(0)}</td>
        <td class="mono">${n} / ${INSTR.ivList.length}</td>
        <td class="mono">${Number.isFinite(plat) ? plat.toFixed(0) : '—'}</td>
        <td class="mono">${Number.isFinite(sat) ? sat.toFixed(0) : '—'}</td>
      </tr>`;
    }).join('');
  }
  setT('t2-badge', `${NM_IV.filter((nm) => Object.keys(rec.iv[nm] || {}).length >= INSTR.ivList.length).length} / 3`);

  // ── 表 3：全部测点（电压行 × 三个波长）
  const t3 = $('[data-rows="t3"]');
  if (t3) {
    // 行 = 教材取点 ∪ 手动读到的点（手动可能落在 0.1 V 的格子上）
    const set = new Set(INSTR.ivList);
    for (const nm of NM_IV) for (const u of Object.keys(rec.iv[nm] || {})) set.add(Number(u));
    const us = [...set].sort((a, b) => a - b);
    t3.innerHTML = us.map((u) => {
      const cells = NM_IV.map((nm) => {
        const v = rec.iv[nm] ? rec.iv[nm][u] : undefined;
        return `<td class="mono">${Number.isFinite(v) ? (v * 1e12).toFixed(1) : '—'}</td>`;
      }).join('');
      const cur = Math.abs(u - Math.round(state.U * 10) / 10) < 0.05 ? ' class="is-cur"' : '';
      return `<tr${cur}><td class="mono">${u.toFixed(1)}</td>${cells}</tr>`;
    }).join('');
  }
  const nTot = NM_IV.reduce((a, nm) => a + Object.keys(rec.iv[nm] || {}).length, 0);
  const nFull = NM_IV.filter((nm) => Object.keys(rec.iv[nm] || {}).length >= INSTR.ivList.length).length;
  setT('t3-badge', `${nTot} 点 · ${nFull} / 3 组`);
}

function renderResults() {
  const p = planckFit();
  setT('res-K', Number.isFinite(p.K) ? sci(p.K, 4) : '—');
  setT('res-r2', Number.isFinite(p.r2) ? p.r2.toFixed(6) : '—');
  setT('res-h', Number.isFinite(p.h) ? sci(p.h, 3) : '—');
  setT('res-err', Number.isFinite(p.err) ? p.err.toFixed(2) : '—');
  setT('res-lam0', Number.isFinite(p.lam0) ? p.lam0.toFixed(0) : '—');

  const con = $('[data-concl]');
  if (con) {
    con.innerHTML = Number.isFinite(p.h)
      ? `K = ${sci(p.K, 4)} V·s，<b>h = eK = ${sci(p.h, 3)} J·s</b>，
         与公认值 6.626×10⁻³⁴ J·s 相差 <b>${p.err.toFixed(2)} %</b>；
         红限波长 λ₀ = ${p.lam0.toFixed(0)} nm（${lambda0().toFixed(0)} nm 是这台管子的理论值）。`
      : '把 02 里 5 个波长的截止电压都测完，这里会自动算出斜率与 h。';
  }
}

function renderJudges() {
  // 电源 / 预热
  if (!state.on) setJudge('ready', '主机没通电：先合上电源');
  else if (state.heating) setJudge('ready', `正在预热…… ${Math.round(state.warm * 100)} %`);
  else if (state.warm >= 1) setJudge('ready', '已到温 ✓<span class="j-sub">可以开始测量了</span>', 'ok');
  else setJudge('ready', '还没预热：先点「开始预热」', 'bad');

  // 调零：显示值 = I / 量程，3½ 位最小位是 0.1 个量程单位
  if (state.coverOpen) {
    setJudge('zero', '遮光盖还开着<span class="j-sub">光电流会盖住暗电流，先把盖子合上</span>', 'bad');
  } else if (state.rangeExp !== 13) {
    setJudge('zero', '调零要把量程打到 <b>10⁻¹³ A</b> 档', 'bad');
  } else if (!state.on) {
    setJudge('zero', '主机没通电');
  } else if (state.warm < 1) {
    setJudge('zero', '先预热到温，暗电流才稳定');
  } else {
    const zI = meterReading(0, state.nm);
    const zv = zI / rangeNow();          // 单位：量程（1e-13 A）
    const zs = formatCurrent(zI, rangeNow());
    if (Math.abs(zv) < 0.06) {
      setJudge('zero', '已调零 ✓<span class="j-sub">显示 000.0</span>', 'ok');
    } else {
      const pA = zv * 0.1;               // 1 个量程单位 = 0.1 pA
      setJudge('zero',
        `显示 ${zs.text}<span class="j-sub">还差 ${pA > 0 ? '−' : '+'}${Math.abs(pA).toFixed(1)} pA，转旋钮压到 000.0</span>`,
        'bad');
    }
  }

  // 截止电压
  const nUs = cutoffRows().filter((r) => Number.isFinite(r.Us)).length;
  setJudge('cut', nUs >= 5
    ? '五个波长都测了 ✓<span class="j-sub">切到曲线页看 U<sub>S</sub>–ν 直线</span>'
    : `已记录 <b>${nUs}</b> / 5 个波长<span class="j-sub">还差 ${5 - nUs} 个</span>`,
    nUs >= 5 ? 'ok' : '');

  // 当前滤光片
  if (state.nm == null) {
    setJudge('lam', '还没装滤光片<span class="j-sub">五条谱线一起照，测不出单一波长的截止电压</span>', 'bad');
  } else if (!state.coverOpen) {
    setJudge('lam', `当前 ${lamLabel(state.nm)}<span class="j-sub">先打开遮光盖，才看得到光电流</span>`, 'bad');
  } else {
    setJudge('lam', `当前 ${lamLabel(state.nm)}<span class="j-sub">在 −2 ~ 0 V 之间细调，找电流开始上翘的位置</span>`);
  }
  if (state.nm == null) {
    setJudge('lam2', '还没装滤光片<span class="j-sub">先在上面选一片</span>', 'bad');
  } else {
    setJudge('lam2', `当前 ${lamLabel(state.nm)}`);
  }

  // 伏安特性
  const d = state.nm == null ? {} : (rec.iv[state.nm] || {});
  const ni = Object.keys(d).length;
  setJudge('iv', state.nm == null
    ? '还没装滤光片<span class="j-sub">先选一片再扫</span>'
    : !state.coverOpen
      ? '遮光盖盖着<span class="j-sub">打开盖子才有光电流</span>'
    : (ni >= INSTR.ivList.length
      ? `${lamLabel(state.nm)} 这一组测完了 ✓<span class="j-sub">换一片滤光片继续</span>`
      : `已测 <b>${ni}</b> / ${INSTR.ivList.length} 个点`),
    state.nm != null && ni >= INSTR.ivList.length ? 'ok' : (state.nm == null ? 'bad' : ''));
}

function setJudge(key, html, kind = '') {
  $$(`[data-judge="${key}"]`).forEach((el) => {
    el.innerHTML = html;
    el.classList.toggle('ok', kind === 'ok');
    el.classList.toggle('bad', kind === 'bad');
  });
}

// ═══════════════════════════════════════════ 曲线
function setLegend(items = []) {
  const el = $('[data-chart-legend]');
  if (!el) return;
  const list = items.filter(Boolean);
  if (list.length < 2) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  el.innerHTML = list.map((it) => {
    const c = theme.chart[it.color] || it.color;
    return `<span><i style="background:${c}"></i>${it.label}</span>`;
  }).join('');
}

function renderChart() {
  const note = $('[data-chart-note]');
  const title = $('[data-chart-title]');
  const howto = $('[data-chart-howto]');

  // 第二张图只在 02 页出现
  const card2 = $('[data-curve-card="planck"]');
  if (card2) card2.hidden = state.exp !== 'cutoff';
  const note2 = $('[data-chart-note2]');

  // ── 03：三条实测伏安特性
  if (state.exp === 'iv') {
    const groups = NM_IV.map((nm) => ({
      nm, color: COLORS[NM_IV.indexOf(nm)],
      pts: Object.keys(rec.iv[nm] || {}).map(Number).sort((a, b) => a - b)
        .map((u) => ({ x: u, y: rec.iv[nm][u] * 1e12 })),
    }));
    const first = groups.find((g) => g.pts.length) || groups[0];
    if (title) title.textContent = 'I – U_AK（三条伏安特性曲线）';
    chart.opts.xLabel = 'U_AK / V';
    chart.opts.yLabel = 'I / pA';
    chart.opts.xTickFormat = (v) => v.toFixed(0);
    chart.opts.yTickFormat = (v) => v.toFixed(0);
    chart.opts.xZero = false;            // ★ 数据从 −2 V 起，夹到 0 会把负压区裁掉
    chart.opts.xTicks = [-2, 0, 6, 12, 18, 24, 30];
    chart.opts.color = first.color;
    chart.setVLines([]);
    chart.setPoints(first.pts);
    chart.setExtraSeries(groups.filter((g) => g !== first && g.pts.length)
      .map((g) => ({ points: g.pts, color: g.color, width: 1.8 })));
    setLegend(groups.filter((g) => g.pts.length).map((g) => ({ label: filterOf(g.nm).label, color: g.color })));
    if (note) {
      const n = groups.filter((g) => g.pts.length).length;
      note.textContent = n
        ? `已经测了 ${n} 条：负压区都压在 −20 ~ −35 pA 的平台上下，正压区趋向各自的饱和电流。`
        : '还没有数据：选一片滤光片，点「自动扫完这一组」。';
    }
    if (howto) howto.innerHTML = '负压区那条几乎水平的线 = <b>阳极反向光电流 + 暗电流</b>；'
      + '曲线开始上翘的地方就是截止电压。正压区饱和电流的大小反映<b>光强 × 光谱灵敏度</b>。';
    return;
  }

  // ── 02：U_S–ν（第二张图，与 I–U 同屏）
  if (state.exp === 'cutoff') {
    const p = planckFit();
    chart2.opts.xTicks = [5, 6, 7, 8];
    chart2.setPoints(p.rows.map((r) => ({ x: r.nu, y: r.Us })));
    if (Number.isFinite(p.K) && p.rows.length >= 2) {
      const xs = p.rows.map((r) => r.nu);
      const x1 = Math.min(...xs) - 0.15, x2 = Math.max(...xs) + 0.15;
      chart2.setExtraSeries([{
        points: [
          { x: x1, y: p.b + p.K * x1 * 1e14 },
          { x: x2, y: p.b + p.K * x2 * 1e14 },
        ],
        color: 'cyan', dash: [8, 5], width: 2.2,
      }]);
    } else {
      chart2.setExtraSeries([]);
    }
    if (note2) {
      note2.innerHTML = Number.isFinite(p.K)
        ? `K = ${sci(p.K, 4)} V·s → h = eK = <b>${sci(p.h, 3)} J·s</b>，与公认值差 ${p.err.toFixed(2)} %。`
        : '把 5 个截止电压测完，这里就是那条直线（斜率 K = h/e）。';
    }
  }

  // ── 02：实时 I–U（−2 ~ 0 V）
  const nm = state.nmActive;
  const pts = [];
  // ★ 步长 0.006 V：w = 0.18 V 的台阶只跨 30 个采样点，用 0.02 会画成折线锯齿
  for (let i = 0; i <= 334; i++) {
    const U = -2 + i * 0.006;
    pts.push({ x: Math.round(U * 1000) / 1000, y: trueCurrent(U, nm) * 1e12 });
  }
  if (title) title.textContent = `I – U_AK（${lamLabel(nm)}）`;
  chart.opts.xLabel = 'U_AK / V';
  chart.opts.yLabel = 'I / pA';
  chart.opts.xTickFormat = (v) => v.toFixed(1);
  chart.opts.yTickFormat = (v) => v.toFixed(0);
  chart.opts.xZero = false;
  chart.opts.xTicks = null;
  chart.opts.color = 'mint';
  chart.setPoints(pts);
  chart.setExtraSeries([]);
  // 当前电压的竖直游标
  chart.setVLines([{ x: state.U, color: 'amber', label: `U = ${state.U.toFixed(2)} V` }]);
  setLegend([]);
  if (note) {
    note.innerHTML = (nm == null
      ? '这是<b>没装滤光片</b>的情形：五条谱线一起照，曲线的拐点被能量最高的 365 nm 卡住，'
        + '测出来还是 1.50 V —— 所以要换滤光片逐个波长测。'
      : '曲线从那条平台开始上翘的位置就是截止电压，把游标停在拐点上再按「记录截止电压」。')
      + `当前读数 <b>${(trueCurrent() * 1e12).toFixed(1)} pA</b>。`;
  }
  if (howto) howto.innerHTML = '负压区那条压在 −30 pA 左右的平线是<b>阳极反向光电流 + 暗电流</b>；'
    + '阴极光电流一越过截止电压就快速上升，所以<b>斜率突变处（拐点 B）</b>才是 U_S，'
    + '不是电流为零的那个点（A 点）。';
}

// ═══════════════════════════════════════════ 动作
function setExp(name) {
  if (!EXP_META[name]) return;
  state.exp = name;
  $$('.exp-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.exp === name));
  $$('[data-exp-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.expPane === name));
  const ct = $('[data-ctrl-title]');
  if (ct) ct.textContent = EXP_META[name].ctrl;
  const tag = $('[data-hud-tag]');
  if (tag) tag.textContent = EXP_META[name].title;
  setTab(name === 'iv' || name === 'cutoff' ? 'curve' : 'data');
  setView(EXP_META[name].view);
  // 01 页调零要把电压归零；02 页只到 0 V，切过去夹一下；03 页从 0 起扫
  if (name === 'setup' || name === 'iv') state.U = 0;
  else if (name === 'cutoff') state.U = clamp(state.U || -1.5, -2, 0);
  // ★ 量程跟着实验走：调零用 10⁻¹³（0.1 pA），测光电流用 10⁻¹¹（1 pA）——
  //   教材也是这么要求的；留在 10⁻¹³ 上测光电流会一路 1___ 超量程。
  state.rangeExp = name === 'setup' ? 13 : 11;
  state.I = state.on && state.warm >= 1 ? meterReading() : 0;
  renderAll();
}

function setTab(name) {
  $$('[data-tab]').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === name));
  $$('[data-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.pane === name));
  if (name === 'curve') { chart.refresh(); chart2.refresh(); }
}

function setView(name) {
  bench.setView(name);
  $$('[data-view]').forEach((b) => b.classList.toggle('is-active', b.dataset.view === name));
  // ★ 实时读数浮窗：默认展开（02/03 页正在读数，折起来等于没有）。
  //   只有切到「光电管」特写时自动折起（那里浮窗会压住管体）；
  //   用户自己折过之后，切视角不再强行展开。
  const inset = $('[data-inset]');
  if (inset) {
    if (name === 'tube') inset.classList.add('is-folded');
    else if (!insetFoldedByUser) inset.classList.remove('is-folded');
  }
  syncFoldIcons();
}

/** 把折/展箭头跟当前状态对齐 */
function syncFoldIcons() {
  $$('[data-fold]').forEach((b) => {
    const box = b.closest('.tp-inset');
    b.textContent = box?.classList.contains('is-folded') ? '▸' : '▾';
  });
}

/**
 * 选中一片滤色片。★ 盖子是"飞过去扣上"的，光柱颜色和电流都要等它扣到位才变 ——
 * 所以 nm（选中的）立刻改，nmActive（起作用的）延到动画结束再追上来。
 */
let capTimer = null;
/** 用户手动折过实时读数浮窗吗（折过就不再被切视角自动展开） */
let insetFoldedByUser = false;
function chooseFilter(nm) {
  state.nm = nm;
  if (nm != null && !rec.iv[nm]) rec.iv[nm] = {};
  renderAll();
  clearTimeout(capTimer);
  capTimer = setTimeout(() => {
    state.nmActive = nm;
    state.I = state.on && state.warm >= 1 ? meterReading() : 0;
    renderAll();
    flash(nm == null ? '已取下滤光片' : `已装上 ${lamLabel(nm)} 滤色片`);
  }, 520);
}

function setPower(on) {
  state.on = on;
  state.heating = false;
  state.warm = 0;
  state.I = 0;
  renderAll();
  flash(on ? '电源已接通：先预热，再调零' : '电源已断开', on ? 'ok' : 'off', 2400);
}

function startHeat() {
  if (!state.on) {
    flash('主机没通电：先合上电源', 'off');
    setJudge('ready', '先合上电源，再预热', 'bad');
    return;
  }
  if (state.heating) return;
  state.heating = true;
  state.heatT0 = performance.now();
  renderAll();
  flash('开始预热 —— 谱线强度与阴极发射都要稳定下来');
}

/** 记录截止电压：U_S 取 |U| */
function recordCutoff() {
  if (!state.on || state.warm < 1) { flash('先通电并预热到温', 'off'); return; }
  if (state.nmActive !== state.nm) { flash('滤色片还在装，稍等一下', 'off', 1500); return; }
  if (state.nmActive == null) {
    flash('没装滤光片：五条谱线一起照，测不出单一波长的截止电压', 'off', 3000);
    setJudge('lam', '还没装滤光片<span class="j-sub">先选一片再测</span>', 'bad');
    return;
  }
  if (!state.coverOpen) {
    flash('遮光盖还盖着：先打开盖子，光才照得到光电管', 'off', 2600);
    setJudge('lam', '遮光盖盖着<span class="j-sub">先打开它再找拐点</span>', 'bad');
    return;
  }
  if (state.U > -0.02) {
    flash('电压要往负方向调：截止电压是阳极相对阴极为负的地方', 'off');
    return;
  }
  const nm = state.nm;
  const Us = -state.U;
  const UsTrue = UsOf(nm);
  const d = Us - UsTrue;
  if (Math.abs(d) > 0.08) {
    flash(`这个位置偏离拐点 ${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(2)} V：${d > 0 ? '已经越过拐点' : '还在平台上'}`, 'off', 2800);
    return;
  }
  const I = meterReading();
  rec.Us[nm] = { Us, I };
  renderAll();
  flash(`${filterOf(nm).label}：U_S = ${Us.toFixed(2)} V ✓`);
}

/** 伏安特性：读一点 */
function readPoint(quiet = false) {
  if (!state.on || state.warm < 1) { flash('先通电并预热到温', 'off'); return false; }
  if (state.nmActive !== state.nm) { flash('滤色片还在装，稍等一下', 'off', 1500); return false; }
  if (state.nmActive == null) { flash('先装一片滤光片', 'off'); return false; }
  if (!state.coverOpen) { flash('遮光盖还盖着：先打开盖子', 'off', 2400); return false; }
  const nm = state.nm;
  const U = Math.round(state.U * 10) / 10;
  const I = meterReading(U, nm);
  if (!rec.iv[nm]) rec.iv[nm] = {};
  rec.iv[nm][U] = I;
  state.I = I;
  if (!quiet) flash(`U = ${U.toFixed(1)} V，I = ${(I * 1e12).toFixed(1)} pA`);
  renderAll();
  return true;
}

function clearAll() {
  for (const nm of NM_CUT) rec.Us[nm] = null;
  for (const nm of NM_IV) rec.iv[nm] = {};
  renderAll();
  flash('已清空全部数据');
}

function clearGroup() {
  rec.iv[state.nm] = {};
  renderAll();
  flash(`已清空 ${lamLabel(state.nm)} 这一组`);
}

// ═══════════════════════════════════════════ 提示条
let flashTimer = null;
function flash(msg, kind = 'ok', ms = 2200) {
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

// ═══════════════════════════════════════════ 主题
function applyTheme(name) {
  applyTokens(name);
  document.documentElement.dataset.theme = name;
  bench.applyTheme();
  renderAll();
  chart.refresh();
  chart2.refresh();
  const btn = $('[data-toggle-theme]');
  if (btn) btn.textContent = name === 'light' ? '深色主题' : '浅色主题';
  saveTheme(name);
}

// ═══════════════════════════════════════════ 绑定
function bindControls() {
  // 电压滑杆（两个页面共用一份 U）
  $$('[data-slider="U"], [data-slider="U2"]').forEach((el) => {
    el.addEventListener('input', () => {
      state.U = Math.round(parseFloat(el.value) * 100) / 100;
      state.I = state.on && state.warm >= 1 ? meterReading() : 0;
      renderAll();
    });
  });
  // ± 精调
  $$('[data-nudge]').forEach((b) => b.addEventListener('click', () => {
    state.U = clamp(Math.round((state.U + Number(b.dataset.nudge)) * 100) / 100, -2, INSTR.Umax);
    state.I = state.on && state.warm >= 1 ? meterReading() : 0;
    renderAll();
  }));
  // 调零 ± 精调（滑杆在 ±8 pA 上每像素 ~0.06 pA，够不着 0.05 的精度）
  $$('[data-znudge]').forEach((b) => b.addEventListener('click', () => {
    state.zero = Math.round((state.zero + Number(b.dataset.znudge)) * 100) / 100;
    state.zero = clamp(state.zero, -8, 8);
    state.I = state.on && state.warm >= 1 ? meterReading() : 0;
    renderAll();
  }));
  // 调零
  $$('[data-slider="zero"]').forEach((el) => el.addEventListener('input', () => {
    state.zero = Math.round(parseFloat(el.value) * 10) / 10;
    state.I = state.on && state.warm >= 1 ? meterReading() : 0;
    renderAll();
  }));
  // 量程
  $$('[data-range]').forEach((b) => b.addEventListener('click', () => {
    state.rangeExp = Number(b.dataset.range);
    state.I = state.on && state.warm >= 1 ? meterReading() : 0;
    renderAll();
  }));
  // 滤光片（两组 DOM）
  $$('[data-filter]').forEach((b) => b.addEventListener('click', () => {
    chooseFilter(Number(b.dataset.filter));
  }));

  $$('[data-action="unfilter"]').forEach((b) => b.addEventListener('click', () => chooseFilter(null)));
  // 02 页曲线页：I–U 局部曲线 / U_S–ν 直线

  // ★ 实时读数浮窗的折叠按钮原来只改了箭头、没有 click 逻辑 ——
  //   浮窗在 02/03 页被自动折起后就再也打不开了（按钮点了没反应）。
  $$('[data-fold]').forEach((b) => b.addEventListener('click', () => {
    const box = b.closest('.tp-inset');
    if (!box) return;
    const folded = box.classList.toggle('is-folded');
    insetFoldedByUser = folded;
    syncFoldIcons();
  }));

  $$('[data-action="cover"]').forEach((b) => b.addEventListener('click', () => setCover(!state.coverOpen)));
  // 3D 里点筒口的盖子，或点主机的电源钮
  bench.onPower = (id) => {
    if (id === 'cover') setCover(!state.coverOpen);
    else if (id === 'power') setPower(!state.on);
  };

  $$('[data-action="heat"]').forEach((b) => b.addEventListener('click', startHeat));
  $$('[data-action="power"]').forEach((b) => b.addEventListener('click', () => setPower(!state.on)));
  $$('[data-action="record"]').forEach((b) => b.addEventListener('click', recordCutoff));
  $$('[data-action="read"]').forEach((b) => b.addEventListener('click', () => readPoint()));
  $$('[data-action="scan"]').forEach((b) => b.addEventListener('click', scanGroup));
  $$('[data-action="clearall"]').forEach((b) => b.addEventListener('click', clearAll));
  $$('[data-action="cleargroup"]').forEach((b) => b.addEventListener('click', clearGroup));

  $$('[data-view]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
  $$('.exp-btn').forEach((b) => b.addEventListener('click', () => setExp(b.dataset.exp)));
  $$('[data-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  $('[data-toggle-theme]')?.addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
  });
}

/** 把当前滤光片的 37 个点一次测完 */
function scanGroup() {
  if (!state.on || state.warm < 1) { flash('先通电并预热到温', 'off'); return; }
  if (state.nmActive !== state.nm) { flash('滤色片还在装，稍等一下', 'off', 1500); return; }
  if (state.nmActive == null) { flash('先装一片滤光片', 'off'); return; }
  if (!state.coverOpen) { flash('遮光盖还盖着：先打开盖子', 'off', 2400); return; }
  const nm = state.nm;
  if (!rec.iv[nm]) rec.iv[nm] = {};
  for (const U of INSTR.ivList) {
    rec.iv[nm][U] = readCurrent(trueCurrent(U, nm), rangeNow());
  }
  state.U = 0;
  state.I = rec.iv[nm][0] || 0;
  renderAll();
  flash(`${filterOf(nm).label}：${INSTR.ivList.length} 个点一次测完`, 'ok', 2400);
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

// ═══════════════════════════════════════════ 主循环
let lastFrame = 0;
function loop(now) {
  requestAnimationFrame(loop);
  if (now - lastFrame < 12) return;
  lastFrame = now;

  if (state.heating) {
    state.warm = clamp((now - state.heatT0) / (HEAT_SEC * 1000), 0, 1);
    if (state.warm >= 1) {
      state.heating = false;
      state.warm = 1;
      flash('预热完成：可以开始测量了', 'ok', 2400);
    }
    if (state.on) state.I = meterReading();
    renderAll();
  }
}

function boot() {
  bindControls();
  const helpApi = bindHelp();
  applyTheme(savedTheme());
  renderAll();
  setExp('setup');
  if (!location.search.includes('skipintro')) setTimeout(() => helpApi.open(), 260);
  requestAnimationFrame(loop);
}

// 探针句柄
window.__pe = {
  get state() { return state; },
  get rec() { return rec; },
  get bench() { return bench; },
  recompute: renderAll,
  setExp, setTab, setView, applyTheme, setPower, startHeat, recordCutoff, setCover,
  readPoint, scanGroup, clearGroup, clearAll, planckFit, cutoffRows,
  INSTR, UsOf, nuOf, photocurrent, trueCurrent, meterReading, formatCurrent,
  /** 测试用：立刻到温 */
  warmUp() { state.warm = 1; state.heating = false; state.I = meterReading(); renderAll(); },
  /** 测试用：直接记录真值截止电压 */
  fillCutoff() {
    for (const nm of NM_CUT) rec.Us[nm] = { Us: UsOf(nm), I: photocurrent(-UsOf(nm), nm) };
    renderAll();
  },
};

boot();
