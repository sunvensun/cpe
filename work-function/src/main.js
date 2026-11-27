/**
 * 金属钨的逸出功 —— 主控制器
 * 物理引擎（core/workfunc.js）→ 3D 装置（scene/bench.js）→ 数据表 / 曲线 / 判据
 *
 * 三个子实验（教材：里查逊直线法）
 *   01 预热与测量：电源 → 灯丝电流 → 预热 → 5 个温度 × 6 个阳极电压（表 1，30 个点）
 *   02 理查逊直线：lg I_a–√U_a 外推到 U_a=0 得零场电流 I（表 2）
 *   03 逸出功：lg(I/T²)–1/T 的斜率 → φ、W 与 4.540 eV 比较
 */
import {
  INSTR, TofIf, Izero, Ianull, readIa, fitLine, phiFromSlope, relErr,
  mean, sci, fmt, clamp, lg, Sarea,
} from './core/workfunc.js';
import { WorkBench } from './scene/bench.js';
import { MiniChart } from './ui/chart.js';
import { theme, applyTokens, savedTheme, saveTheme } from './ui/theme.js';

const IFS = [0.6, 0.625, 0.65, 0.675, 0.7];
const HEAT_SEC = 4;              // 预热动画 4 s（真实要 3~5 min）
const COLORS = ['cyan', 'mint', 'amber', 'rose', 'violet'];

// ═══════════════════════════════════════════ 状态
const state = {
  exp: 'setup',
  If: INSTR.IfDef,
  Ua: INSTR.UaDef,
  Ia: 0,                        // A
  warm: 0,
  heating: false,
  heatT0: 0,
  hasRead: false,
  on: false,        // ★ 默认断电：主机、数码屏、灯丝全都不亮
};

/** data[If][Ua] = I_a（A）；没测过的键不存在 */
const rec = { data: {} };
for (const If of IFS) rec.data[If] = {};

const EXP_META = {
  setup: { title: '实验 01 · 预热与测量', ctrl: '电源与测量', view: 'iso' },
  richard: { title: '实验 02 · 理查逊直线', ctrl: '数据处理（一）', view: 'console' },
  work: { title: '实验 03 · 逸出功', ctrl: '数据处理（二）', view: 'iso' },
};

// ═══════════════════════════════════════════ DOM
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const setT = (k, txt) => $$(`[data-t="${k}"]`).forEach((el) => { el.textContent = txt; });
const setH = (k, html) => $$(`[data-t="${k}"]`).forEach((el) => { el.innerHTML = html; });

const bench = new WorkBench($('#stage'));
const chart = new MiniChart($('[data-chart="main"]'), {
  xLabel: 'U_a / V', yLabel: 'I_a / µA', color: 'cyan',
  autoScale: true, xZero: false,
  xTickFormat: (v) => v.toFixed(0),
  yTickFormat: (v) => v.toFixed(1),
});

// ═══════════════════════════════════════════ 派生：拟合
const safeLg = (v) => (Number.isFinite(v) && v > 0 ? Math.log10(v) : NaN);

/** 灯丝电流只取教材那五档（滑块 step 也是 0.025） */
const snapIf = (v) => IFS.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a), IFS[0]);

/** 某灯丝电流下已经测了几个点 */
function countOf(If) {
  const row = rec.data[If] || {};
  return INSTR.UaList.filter((U) => Number.isFinite(row[U]) && row[U] > 0).length;
}

/** lg I_a – √U_a 直线（每个灯丝电流一条） */
function richard() {
  const out = [];
  for (const If of IFS) {
    const U = INSTR.UaList.filter((u) => rec.data[If][u] > 0);
    if (U.length < 2) { out.push({ If, n: U.length, slope: NaN, intercept: NaN, r2: NaN, I0: NaN }); continue; }
    const xs = U.map((u) => Math.sqrt(u));
    const ys = U.map((u) => safeLg(rec.data[If][u] * 1e6));   // lg(I_a / µA)
    const f = fitLine(xs, ys);
    out.push({ If, n: U.length, ...f, I0: 10 ** f.intercept });  // µA
  }
  return out;
}

/** 表 2：I_f、T、I（零场电流）、1/T、lg(I/T²)（I 用 A） */
function table2() {
  return richard().filter((r) => Number.isFinite(r.I0) && r.I0 > 0).map((r) => {
    const T = TofIf(r.If);
    const I0A = r.I0 * 1e-6;
    return { If: r.If, T, I0: r.I0, invT: 1e4 / T, lgIT2: safeLg(I0A / (T * T)) };
  });
}

/** lg(I/T²) – 1/T 的直线 */
function workFit() {
  const rows = table2();
  if (rows.length < 2) return { rows, slope: NaN, intercept: NaN, r2: NaN, phi: NaN, W: NaN, err: NaN };
  const f = fitLine(rows.map((r) => 1 / r.T), rows.map((r) => r.lgIT2));
  const phi = phiFromSlope(f.slope);
  return { rows, ...f, phi, W: phi, err: relErr(phi, INSTR.Wtrue) };
}

// ═══════════════════════════════════════════ 渲染
function renderAll() {
  renderReadout();
  renderParams();
  renderTables();
  renderResults();
  renderJudges();
  renderChart();
  renderControls();
}

function renderReadout() {
  setT('rd-If', state.If.toFixed(3));
  setT('rd-Ua', String(state.Ua));
  setT('rd-Ia', state.Ia > 0 ? (state.Ia * 1e6).toFixed(2) : '——');
  setT('rd-T', TofIf(state.If).toFixed(0));
  setT('rd-warm', `${Math.round(state.warm * 100)} %`);
  setT('rd-st', !state.on ? '断电' : state.heating ? '预热中' : (state.warm >= 1 ? '就绪' : '未预热'));
  setT('rd-ready', !state.on ? '—' : (state.warm >= 1 ? '已到温' : (state.heating ? '升温中' : '冷态')));
}

function renderParams() {
  const g = (v, d = 1) => v.toFixed(d);
  setT('par-r1', g(INSTR.r1 * 1e3, 2));
  setT('par-r2', g(INSTR.r2 * 1e3, 1));
  setT('par-L', g(INSTR.Lc * 1e3, 0));
  setT('par-S', (Sarea() * 1e6).toFixed(2));
  setT('par-A', sci(INSTR.A, 1));
}

function renderControls() {
  $$('[data-slider="If"]').forEach((el) => { el.value = String(state.If); });
  $$('[data-val="If"]').forEach((el) => { el.textContent = state.If.toFixed(3); });
  $$('[data-val="Ua"]').forEach((el) => { el.textContent = String(state.Ua); });
  $$('[data-ua]').forEach((b) => {
    const on = Math.abs(Number(b.dataset.ua) - state.Ua) < 1e-9;
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  $$('[data-action="heat"]').forEach((b) => {
    b.textContent = state.heating ? '预热中…' : '预热灯丝';
    b.classList.toggle('is-on', state.heating);
  });
  $$('[data-action="power"]').forEach((b) => {
    b.textContent = state.on ? '断开电源' : '合上电源';
    b.classList.toggle('is-on', state.on);
  });
}

function renderTables() {
  // 表 1：6 行（U_a）× 5 列（I_f）
  const tb = $('[data-rows="t1"]');
  if (tb) {
    tb.innerHTML = INSTR.UaList.map((U) => {
      const cells = IFS.map((If) => {
        const v = rec.data[If][U];
        return `<td class="mono">${Number.isFinite(v) && v > 0 ? (v * 1e6).toFixed(2) : '—'}</td>`;
      }).join('');
      return `<tr><td class="mono">${U}</td>${cells}</tr>`;
    }).join('');
  }
  const total = IFS.reduce((s, If) => s + countOf(If), 0);
  setT('t1-badge', `${total} / 30`);

  // 表 2
  const t2 = $('[data-rows="t2"]');
  const rows = table2();
  if (t2) {
    t2.innerHTML = IFS.map((If) => {
      const r = rows.find((q) => q.If === If);
      const T = TofIf(If);
      return `<tr>
        <td class="mono">${If.toFixed(3)}</td>
        <td class="mono">${T.toFixed(0)}</td>
        <td class="mono">${r ? r.I0.toFixed(2) : '—'}</td>
        <td class="mono">${r ? r.invT.toFixed(3) : '—'}</td>
        <td class="mono">${r ? r.lgIT2.toFixed(3) : '—'}</td>
      </tr>`;
    }).join('');
  }
  setT('t2-badge', `${rows.length} / 5`);

  // 每条直线的斜率/R²
  const tf = $('[data-rows="fits"]');
  const rr = richard();
  if (tf) {
    tf.innerHTML = rr.map((r) => `<tr>
      <td class="mono">${r.If.toFixed(3)}</td>
      <td class="mono">${r.n}</td>
      <td class="mono">${Number.isFinite(r.slope) ? r.slope.toFixed(4) : '—'}</td>
      <td class="mono">${Number.isFinite(r.r2) ? r.r2.toFixed(5) : '—'}</td>
      <td class="mono">${Number.isFinite(r.I0) ? r.I0.toFixed(2) : '—'}</td>
    </tr>`).join('');
  }
}

function renderResults() {
  const w = workFit();
  setT('res-slope', Number.isFinite(w.slope) ? w.slope.toFixed(1) : '—');
  setT('res-r2', Number.isFinite(w.r2) ? w.r2.toFixed(5) : '—');
  setT('res-phi', Number.isFinite(w.phi) ? w.phi.toFixed(3) : '—');
  setT('res-W', Number.isFinite(w.W) ? w.W.toFixed(3) : '—');
  setT('res-err', Number.isFinite(w.err) ? w.err.toFixed(2) : '—');
  const con = $('[data-concl]');
  if (con) {
    // 负号统一用 U+2212（正文里 ASCII "-" 和 "−" 混排会很显眼）
    const kStr = w.slope.toFixed(1).replace('-', '−');
    con.innerHTML = Number.isFinite(w.phi)
      ? `φ = −k/5.04×10³ = −(${kStr})/5.04×10³ = <b>${w.phi.toFixed(3)} V</b>，
         W = eφ = <b>${w.W.toFixed(3)} eV</b>，与公认值 4.540 eV 相差 ${w.err.toFixed(2)} %。`
      : '把 01 的 30 个数据点测完，这里会自动算出斜率、逸出电位与逸出功。';
  }
}

function setJudge(key, html, kind = '') {
  $$(`[data-judge="${key}"]`).forEach((el) => {
    el.innerHTML = html;
    el.classList.toggle('ok', kind === 'ok');
    el.classList.toggle('bad', kind === 'bad');
  });
}

function renderJudges() {
  // 预热
  if (!state.on) setJudge('ready', '主机没通电：先合上电源');
  else if (state.heating) setJudge('ready', `正在预热…… ${Math.round(state.warm * 100)} %`);
  else if (state.warm >= 1) setJudge('ready', '灯丝已到温 ✓<span class="j-sub">可以开始读数了</span>', 'ok');
  else setJudge('ready', '灯丝还是冷的：先点「预热灯丝」', 'bad');

  // 表 1 进度
  const total = IFS.reduce((s, If) => s + countOf(If), 0);
  setJudge('t1prog', total >= 30
    ? '30 个点都测完了 ✓<span class="j-sub">去 02 做理查逊直线</span>'
    : `已测 <b>${total}</b> / 30 个点<span class="j-sub">每个灯丝电流 6 个阳极电压</span>`,
    total >= 30 ? 'ok' : '');

  // 每个灯丝电流的进度
  const cur = countOf(state.If);
  setJudge('cur', `I_f = ${state.If.toFixed(3)} A（T ≈ ${TofIf(state.If).toFixed(0)} K）：
    这一组已测 <b>${cur}</b> / 6`, cur >= 6 ? 'ok' : '');

  // 表 2
  const rows = table2();
  setJudge('t2', rows.length >= 5
    ? '五条直线的截距都取到了 ✓'
    : `还差 ${5 - rows.length} 组（每组 6 个点才能拟合直线）`, rows.length >= 5 ? 'ok' : '');

  // 拟合质量
  const rr = richard().filter((r) => Number.isFinite(r.r2));
  if (rr.length) {
    const worst = rr.reduce((a, b) => (a.r2 < b.r2 ? a : b));
    setJudge('fit', `五条 lg I_a–√U_a 直线中 R² 最小的是 I_f = ${worst.If.toFixed(3)} A，R² = ${worst.r2.toFixed(5)}`,
      worst.r2 > 0.995 ? 'ok' : 'bad');
  } else {
    setJudge('fit', '还没有可拟合的直线');
  }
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
  const yFmt1 = (v) => v.toFixed(1);

  // ── 04：lg(I/T²) – 1/T
  if (state.exp === 'work') {
    setLegend([]);
    // 纵轴统一用教材的 I（就是外推得到的零场电流），别和 02 页的"零场电流 I"混成两个符号
    if (title) title.textContent = 'lg(I/T²) – 1/T（理查逊直线）';
    const w = workFit();
    chart.opts.xLabel = '1/T  (×10⁻⁴ K⁻¹)';
    chart.opts.yLabel = 'lg(I/T²)';
    chart.opts.xTickFormat = (v) => v.toFixed(2);
    chart.opts.yTickFormat = (v) => v.toFixed(2);
    chart.opts.xZero = false;
    chart.opts.xTicks = null;
    chart.opts.color = 'amber';
    chart.setPoints(w.rows.map((r) => ({ x: r.invT, y: r.lgIT2 })));
    if (Number.isFinite(w.slope) && w.rows.length >= 2) {
      const x1 = w.rows[0].invT, x2 = w.rows[w.rows.length - 1].invT;
      // 图上横轴是 1e4/T，拟合式里的自变量是 1/T → 除以 1e4 再代入
      chart.setExtraSeries([{
        points: [
          { x: x1, y: w.intercept + w.slope * (x1 / 1e4) },
          { x: x2, y: w.intercept + w.slope * (x2 / 1e4) },
        ],
        color: 'cyan', dash: [8, 5], width: 2.6,
      }]);
    } else {
      chart.setExtraSeries([]);
    }
    chart.setHLines([]);
    if (note) {
      note.innerHTML = Number.isFinite(w.slope)
        ? `斜率 k = ${w.slope.toFixed(1)} K，φ = −k/5.04×10³ = <b>${w.phi.toFixed(3)} V</b>，W = eφ = <b>${w.W.toFixed(3)} eV</b>。`
        : '把 01 的数据测完、02 的截距取到之后，这里就是最后一条直线。';
    }
    if (howto) howto.innerHTML = '横轴用 <b>1/T</b>（不是 T）：温度越高点越靠左。'
      + '直线斜率为负，斜率绝对值除以 5.04×10³ 就是逸出电位 φ（V）。'
      + '五个温度点应当落在一条直线上，R² 越接近 1 越可信。';
    return;
  }

  // ── 03：lg I_a – √U_a（五条）
  if (state.exp === 'richard') {
    const diffs = INSTR.UaList.map(Math.sqrt);
    if (title) title.textContent = 'lg I_a – √U_a（五条直线）';
    chart.opts.xLabel = '√U_a  (V^½)';
    chart.opts.yLabel = 'lg(I_a/µA)';
    chart.opts.xTickFormat = (v) => v.toFixed(0);
    chart.opts.yTickFormat = (v) => v.toFixed(2);
    chart.opts.xZero = true;
    chart.opts.xTicks = [0, 2, 4, 6, 8, 10];
    chart.opts.color = COLORS[0];

    const rr = richard();
    const first = rr[0];
    const pts = (r) => INSTR.UaList
      .filter((u) => rec.data[r.If][u] > 0)
      .map((u) => ({ x: Math.sqrt(u), y: safeLg(rec.data[r.If][u] * 1e6) }));

    chart.setPoints(pts(first));
    const extras = [];
    // 先画五条拟合延长线（虚线），再把其余四组点画上去
    for (const r of rr) {
      if (!Number.isFinite(r.slope)) continue;
      extras.push({
        points: [{ x: 0, y: r.intercept }, { x: 10.4, y: r.intercept + r.slope * 10.4 }],
        color: COLORS[rr.indexOf(r)], dash: [7, 5], width: 1.5,
      });
    }
    rr.slice(1).forEach((r, i) => {
      const p = pts(r);
      if (p.length) extras.push({ points: p, color: COLORS[i + 1], width: 1.8 });
    });
    chart.setExtraSeries(extras);
    chart.setHLines([]);
    setLegend(rr.map((r, i) => ({ label: `I_f = ${r.If.toFixed(3)} A`, color: COLORS[i] })));
    if (note) {
      note.innerHTML = '<b>虚线是拟合直线的延长线</b>：与 x = 0（即 U_a = 0）的交点就是截距 lg I，'
        + '取反对数得到该温度下的零场发射电流。'
        + (Number.isFinite(first.slope) ? ` 例如 I_f = 0.600 A：截距 ${first.intercept.toFixed(3)} → I = ${first.I0.toFixed(2)} µA。` : '');
    }
    if (howto) howto.innerHTML = '为什么不是直线上升？因为肖脱基效应只把势垒压低一点点 —— '
      + '6 个点的 lg I_a 只差 0.03~0.04。<b>外推</b>才是关键：把 U_a = 0 处的截距读出来，'
      + '才是真正的零场电流；直接用 U_a = 100 V 的读数值，逸出功会偏小约 0.6 %。';
    return;
  }

  // ── 01：I_a – U_a（原始数据）
  setLegend([]);
  if (title) title.textContent = 'I_a – U_a（已测各组的原始数据）';
  chart.opts.xLabel = 'U_a / V';
  chart.opts.yLabel = 'I_a / µA';
  chart.opts.xTickFormat = (v) => v.toFixed(0);
  chart.opts.yTickFormat = yFmt1;
  chart.opts.xZero = false;
  chart.opts.xTicks = null;
  chart.opts.color = COLORS[0];
  const groups = IFS.map((If, i) => ({
    color: COLORS[i],
    label: `I_f = ${If.toFixed(3)} A`,
    pts: INSTR.UaList.filter((u) => rec.data[If][u] > 0)
      .map((u) => ({ x: u, y: rec.data[If][u] * 1e6 })),
  }));
  chart.setPoints(groups[0].pts);
  chart.setExtraSeries(groups.slice(1).filter((g) => g.pts.length)
    .map((g) => ({ points: g.pts, color: g.color, width: 1.8 })));
  chart.setHLines([]);
  setLegend(groups.filter((g) => g.pts.length).map((g) => ({ label: g.label, color: g.color })));
  if (note) {
    const n = groups.filter((g) => g.pts.length).length;
    note.textContent = n
      ? `已经测了 ${n} 组：温度越高，同一条 U_a 下的电流越大（热电子更多）。`
      : '还没有数据：先在 01 里合上电源、预热并读数。';
  }
  if (howto) howto.innerHTML = '灯丝电流越大 → 温度越高 → 发射电流越大，而且<b>不是线性增长</b>：'
    + '从 0.600 A 到 0.700 A，电流涨了 10 倍左右，这正是 exp(−W/kT) 的指数味道。';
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
  setTab(name === 'richard' || name === 'work' ? 'curve' : 'data');
  setView(EXP_META[name].view);
  renderAll();
}

function setTab(name) {
  $$('[data-tab]').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === name));
  $$('[data-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.pane === name));
  if (name === 'curve') chart.refresh();
}

function setView(name) {
  bench.setView(name);
  $$('[data-view]').forEach((b) => b.classList.toggle('is-active', b.dataset.view === name));
  // 特写视角（电子管 / 主机）自动把左下浮窗收起来，免得压住装置
  const inset = $('[data-inset]');
  if (inset) inset.classList.toggle('is-folded', name === 'tube' || name === 'console');
  $$('[data-fold]').forEach((b) => {
    const box = b.closest('.tp-inset');
    b.textContent = box?.classList.contains('is-folded') ? '▸' : '▾';
  });
}

/** 预热：动画 4 s 到温 */
function startHeat() {
  if (!state.on) {
    flash('主机没通电：先合上电源', 'off');
    setJudge('ready', '先合上电源，再预热灯丝', 'bad');
    return;
  }
  if (state.heating) return;
  state.heating = true;
  state.heatT0 = performance.now();
  state.warm = Math.max(0, state.warm);
  renderAll();
  flash('灯丝通电，开始预热 —— 到温后发射才稳定');
}

/** 读一个点 */
function readPoint(quiet = false) {
  if (!state.on) { flash('主机没通电', 'off'); return false; }
  if (state.warm < 1) {
    flash('灯丝还没到温：先点「预热灯丝」', 'off');
    setJudge('ready', '先预热：冷灯丝的发射电流只有正常值的 45 %，测了也不能用', 'bad');
    return false;
  }
  const T = TofIf(state.If);
  const I = readIa(T, state.Ua, { warm: state.warm });
  if (!rec.data[state.If]) rec.data[state.If] = {};
  rec.data[state.If][state.Ua] = I;
  state.Ia = I;
  state.hasRead = true;
  const n = countOf(state.If);
  if (!quiet) flash(`I_a = ${(I * 1e6).toFixed(2)} µA（I_f = ${state.If.toFixed(3)} A，U_a = ${state.Ua} V）`);
  if (n >= 6 && !quiet) flash(`I_f = ${state.If.toFixed(3)} A 这一组 6 个点测完了`, 'ok', 2400);
  renderAll();
  return true;
}

/** 把当前灯丝电流下的 6 个阳极电压一次测完 */
function scanGroup() {
  if (!state.on) { flash('主机没通电：先合上电源', 'off'); return; }
  if (state.warm < 1) { flash('先预热灯丝：冷态读数不能用', 'off'); return; }
  if (!rec.data[state.If]) rec.data[state.If] = {};
  for (const U of INSTR.UaList) {
    const T = TofIf(state.If);
    rec.data[state.If][U] = readIa(T, U, { warm: state.warm });
  }
  state.Ia = rec.data[state.If][state.Ua] || 0;
  state.hasRead = true;
  renderAll();
  flash(`I_f = ${state.If.toFixed(3)} A：6 个点一次测完`, 'ok', 2200);
}

function clearGroup() {
  rec.data[state.If] = {};
  state.Ia = 0;
  state.hasRead = false;
  renderAll();
  flash(`已清空 I_f = ${state.If.toFixed(3)} A 这一组`);
}

function clearAll() {
  for (const If of IFS) rec.data[If] = {};
  state.Ia = 0;
  state.hasRead = false;
  renderAll();
  flash('已清空全部数据');
}

function setPower(on) {
  state.on = on;
  state.heating = false;
  state.warm = 0;          // ★ 断电 = 灯丝凉下来；再通电必须重新预热
  state.Ia = 0;
  state.hasRead = false;
  renderAll();
  flash(on ? '电源已接通：灯丝还是冷的，先点「预热灯丝」' : '电源已断开（灯丝熄灭、数码屏全黑）',
    on ? 'ok' : 'off', 2600);
}

// ═══════════════════════════════════════════ 提示条
let flashTimer = null;
function flash(msg, kind = 'ok', ms = 2000) {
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
  const btn = $('[data-toggle-theme]');
  if (btn) btn.textContent = name === 'light' ? '深色主题' : '浅色主题';
  saveTheme(name);
}

// ═══════════════════════════════════════════ 绑定
function bindControls() {
  $$('[data-slider="If"]').forEach((el) => {
    el.addEventListener('input', () => {
      state.If = snapIf(parseFloat(el.value));
      if (!rec.data[state.If]) rec.data[state.If] = {};
      state.Ia = 0;
      state.hasRead = false;
      // 换灯丝电流 → 温度变了，要重新预热（教材要求每个电流都预热到温）
      state.warm = 0;
      state.heating = false;
      renderAll();
    });
  });
  $$('[data-ua]').forEach((b) => b.addEventListener('click', () => {
    state.Ua = Number(b.dataset.ua);
    state.Ia = rec.data[state.If][state.Ua] || 0;
    renderAll();
  }));
  $$('[data-action="heat"]').forEach((b) => b.addEventListener('click', startHeat));
  $$('[data-action="read"]').forEach((b) => b.addEventListener('click', () => readPoint()));
  $$('[data-action="scan"]').forEach((b) => b.addEventListener('click', scanGroup));
  $$('[data-action="clear"]').forEach((b) => b.addEventListener('click', clearGroup));
  $$('[data-action="clearall"]').forEach((b) => b.addEventListener('click', clearAll));
  $$('[data-action="power"]').forEach((b) => {
    b.addEventListener('click', () => setPower(!state.on));
  });

  $$('[data-view]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
  $$('.exp-btn').forEach((b) => b.addEventListener('click', () => setExp(b.dataset.exp)));
  $$('[data-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  $('[data-toggle-theme]')?.addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
  });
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
let lastWarm = -1;
function loop(now) {
  requestAnimationFrame(loop);
  if (now - lastFrame < 12) return;
  lastFrame = now;

  if (state.heating) {
    state.warm = clamp((now - state.heatT0) / (HEAT_SEC * 1000), 0, 1);
    if (state.warm >= 1) {
      state.heating = false;
      flash('预热完成，灯丝已到温', 'ok', 2400);
      renderAll();
    } else {
      const pct = Math.round(state.warm * 100);
      if (pct !== lastWarm) {
        lastWarm = pct;
        setT('rd-warm', `${pct} %`);
        setT('rd-st', '预热中');
        setJudge('ready', `正在预热…… ${pct} %`);
      }
    }
  }

  bench.update({
    If: state.If, Ua: state.Ua, Ia: state.Ia,
    warm: state.warm, heating: state.heating, on: state.on,
  });
}
requestAnimationFrame(loop);

// ═══════════════════════════════════════════ 启动
function boot() {
  bindControls();
  const helpApi = bindHelp();
  bench.onSwitch = (key) => {
    if (key === 'heat') startHeat();
    else if (key === 'read') readPoint();
    else if (key === 'zero') clearGroup();
  };
  window.addEventListener('resize', () => bench.resize());
  applyTheme(savedTheme());
  renderAll();
  setExp('setup');
  if (!location.search.includes('skipintro')) setTimeout(() => helpApi.open(), 260);
}

// 探针句柄
window.__wf = {
  get state() { return state; },
  get rec() { return rec; },
  get bench() { return bench; },
  recompute: renderAll,
  setExp, setTab, setView, applyTheme, setPower,
  startHeat, readPoint, scanGroup, clearGroup, clearAll,
  richard, table2, workFit, IFS,
  /** 测试用：立刻到温 */
  warmUp() { state.warm = 1; state.heating = false; renderAll(); },
  /** 测试用：直接写入一组数据（噪声与真实读数同源） */
  fillGroup(If) {
    for (const U of INSTR.UaList) rec.data[If][U] = readIa(TofIf(If), U, { warm: 1 });
    renderAll();
  },
  INSTR, TofIf, Ianull, Izero, fitLine, phiFromSlope, Sarea,
};

boot();
