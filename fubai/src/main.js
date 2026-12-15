/**
 * 复摆的研究 —— 主控制器
 *
 * 三个子实验：
 *   01 测周期   选孔（h）→ 释放摆杆 → 光电计时 → 记录 (h, T)
 *   02 拟合求 g  T²h–h² 直线拟合 → g、R_G
 *   03 共轭性   在 T–h 曲线上取 T → 共轭点 → L → g
 *
 * ★ 时间用**墙钟**驱动（performance.now），每帧算"模拟时间前进了多少"。
 * ★ 记录的是**读数**（毫秒计量化后的 T），分析用记录值，显示用真值。
 */
import { FubaiBench } from './scene/bench.js';
import { MiniChart } from './ui/chart.js';
import { theme, applyTokens, savedTheme, saveTheme } from './ui/theme.js';
import {
  INSTR, TAU, deg, rad, fmt, clamp, holes, periodOf, equivLength, Rg, Rg2,
  thetaAt, measure, quantTime, linfit, fitT2h, gByConjugate, reference,
  stats, relErr,
} from './core/fubai.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

// ═══════════════════════════════════════ 状态
const state = {
  exp: 'measure',       // measure | fit | conj
  h: 4,                 // 当前孔位（cm，带符号）
  n: 10,                // 测量周期数（1 / 10 / 30）
  Tcut: 1.40,           // 03 共轭性用的水平线周期（s）
  gateX: 0,             // 光电门左右偏移（mm）
  gateY: 0,             // 光电门上下偏移（mm，相对挡光针）
  gateZ: 0,             // 光电门前后偏移（mm，相对摆杆平面）
  // 运行时
  mode: 'idle',         // idle | running
  t0: 0,                // 动作起始墙钟
  simT: 0,              // 动作内已过的模拟时间（s）
  theta: 0,             // 当前摆角（rad）
  pass: 0,              // 经过光电门的次数
  total: 0,             // 计时总时间（s，量化后）
  T: NaN,               // 上次测得的平均周期
  Traw: NaN,
};

/** 记录的数据 */
const rec = { list: [] };   // [{ h, T, h2, T2h }]
let conjRes = null;         // 03 的结果缓存
let fitRes = null;          // 02 的拟合缓存

// ═══════════════════════════════════════ 画布与三维
const bench = new FubaiBench($('#stage'));
window.__fubai = { state, rec, bench, INSTR };

const mkChart = (sel, opts) => new MiniChart($(sel), opts);
const chart1 = mkChart('[data-chart="c1"]', { xLabel: 'h / m', yLabel: 'T / s', color: 'cyan', autoScale: false });
const chart2 = mkChart('[data-chart="c2"]', { xLabel: 'h² / m²', yLabel: 'T²·h / s²·m', color: 'mint', autoScale: false });

// ═══════════════════════════════════════ 小工具
function setT(key, val) {
  for (const el of $$(`[data-t="${key}"]`)) el.textContent = val;
}
function toast(msg) {
  const el = $('[data-toast]');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('is-on');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('is-on'), 2600);
}
const expName = (k) => ({ measure: '测周期', fit: '拟合求 g', conj: '共轭性' }[k] || '');

/** 当前 h（带符号，单位 m） */
function hM() { return state.h / 100; }
/** 当前 |h|（m） */
function hAbs() { return Math.abs(state.h) / 100; }

// ═══════════════════════════════════════ 动画主循环（墙钟驱动）
let lastFrame = performance.now();
function tick() {
  requestAnimationFrame(tick);

  if (state.mode === 'idle') {
    bench.update({ theta: state.theta, running: false, mode: 'idle' });
    return;
  }

  const now = performance.now();
  const simDt = Math.min(0.08, (now - lastFrame) / 1000);
  lastFrame = now;
  state.simT += simDt;

  const T = periodOf(hAbs());
  const th = thetaAt(state.simT, hAbs(), INSTR.ampDeg);
  state.theta = th;

  // ── 光电门：在摆杆**侧面**，开口朝摆杆，摆杆摆过来（到该侧最大位置）挡光 → 计数一次
  //    θ(t)=θ₀cos(ωt)：θ=−θ₀（该侧极限）在 t = T/2, 3T/2, 5T/2, … → 每**周期**一次
  //    数字毫秒计：**第 1 次触发不计**，从第 2 次触发开始计时，测 n 个周期
  //      → 计时区间长度 = n·T
  const tStart = T / 2 + T;              // 第 2 次触发（开始计时）
  const tEnd = tStart + state.n * T;     // 再过 n 个周期（停表）

  // 已过门次数（用于读数显示）：floor((simT − T/2)/T) + 1
  state.pass = state.simT < T / 2 ? 0 : Math.floor((state.simT - T / 2) / T) + 1;

  if (state.simT >= tEnd) {
    const total = tEnd - tStart;    // = n·T
    state.total = quantTime(total);
    state.Traw = total / state.n;
    state.T = state.total / state.n;
    state.pass = state.n + 1;   // 最终过门次数（第 n+1 次停表）
    finishRelease();
    return;
  }

  bench.update({ theta: th, running: true, mode: 'running' });
  renderLive();
}
lastFrame = performance.now();

function finishRelease() {
  state.mode = 'idle';
  state.theta = 0;
  state.simT = 0;
  bench.update({ theta: 0, running: false, mode: 'idle' });
  setT('tm-total', fmt(state.total, 3));
  setT('tm-T', fmt(state.T, 3));
  setT('cur-T', fmt(state.T, 3));
  setT('cur-L', fmt(equivLength(hAbs()), 3));
  setT('hud-T', fmt(state.T, 3));
  const jr = $('[data-t-judge="j-run"]');
  if (jr) jr.textContent = `测完：T = ${fmt(state.T, 3)} s（n = ${state.n} 个周期）`;
  setT('scope-tag', '测量完成');
  setT('scope-hint', `测完 ${state.n} 个周期，可点「记录当前数据」`);
  toast(`测完：T = ${fmt(state.T, 3)} s`);
  renderAll();
}


// ═══════════════════════════════════════ 动作
function startRelease() {
  if (state.mode !== 'idle') { toast('摆还在摆，等它停'); return; }
  state.mode = 'running';
  state.t0 = performance.now();
  state.simT = 0;
  state.theta = rad(INSTR.ampDeg);
  state.pass = 0;
  state.total = 0;
  state.T = NaN;
  const jr = $('[data-t-judge="j-run"]');
  if (jr) jr.textContent = '摆动中…';
  setT('tm-total', '—');
  setT('tm-T', '—');
  setT('scope-tag', '计时中');
  setT('scope-hint', `从第 2 次过门起计时，共 ${state.n} 个周期`);
  toast('摆杆已释放 —— 等它测完');
  renderAll();
}

function stopMotion() {
  state.mode = 'idle';
  state.simT = 0;
  state.theta = 0;
  state.pass = 0;
  bench.update({ theta: 0, running: false, mode: 'idle' });
  setT('scope-tag', '等待释放');
  setT('scope-hint', '释放摆杆后开始计数');
  renderAll();
}

// ═══════════════════════════════════════ 渲染
function renderAll() {
  renderLive();
  renderTables();
  renderCharts();
}

function renderLive() {
  setT('h-val', (state.h > 0 ? '+' : '') + fmt(state.h, 1));
  setT('gx-val', String(state.gateX));
  setT('gy-val', String(state.gateY));
  setT('gz-val', String(state.gateZ));
  const jg = $('[data-t="j-gate"]');
  if (jg) jg.textContent = `光电门位置：左右 ${state.gateX} mm · 上下 ${state.gateY} mm · 前后 ${state.gateZ} mm`;
  setT('rd-h', (state.h > 0 ? '+' : '') + fmt(state.h, 1));
  setT('cur-h', (state.h > 0 ? '+' : '') + fmt(state.h, 1));
  setT('n-val', String(state.n));
  setT('Tcut-val', fmt(state.Tcut, 2));
  setT('rd-th', fmt(deg(state.theta), 1));
  setT('rd-t', fmt(state.simT, 3));
  setT('rd-pass', String(state.pass));
  const jh = $('[data-t-judge="j-hole"]');
  if (jh) {
    const dir = state.h > 0 ? `重心 G 下方 ${fmt(Math.abs(state.h), 1)} cm` : `重心 G 上方 ${fmt(Math.abs(state.h), 1)} cm`;
    jh.textContent = `悬点 O 在${dir}（h = ${state.h > 0 ? '+' : ''}${fmt(state.h, 1)} cm）`;
  }
}

function renderTables() {
  const tb = $('[data-rows="main"]');
  if (!tb) return;
  setT('j-count', `${rec.list.length} 条`);
  if (!rec.list.length) {
    tb.innerHTML = '<tr><td class="empty" colspan="4">还没有数据</td></tr>';
    return;
  }
  tb.innerHTML = rec.list.map((r, i) => `<tr data-i="${i}">
    <td>${r.h > 0 ? '+' : ''}${fmt(r.h, 1)}</td>
    <td><b>${fmt(r.T, 3)}</b></td>
    <td>${fmt(r.T * r.T * Math.abs(r.h) / 100, 4)}</td>
    <td>${fmt((r.h / 100) ** 2, 4)}</td>
  </tr>`).join('');
}

function renderCharts() {
  // ── T–h 曲线（x = h/m，y = T/s）
  const pts = rec.list.map((r) => ({ x: r.h / 100, y: r.T }));
  chart1.opts.xLabel = 'h / m'; chart1.opts.yLabel = 'T / s';
  chart1.opts.autoScale = false;
  chart1.opts.xMin = -0.30; chart1.opts.xMax = 0.30;
  chart1.opts.yMin = 0.9; chart1.opts.yMax = 1.95;
  chart1.opts.xTickFormat = (v) => v.toFixed(2);
  chart1.opts.yTickFormat = (v) => v.toFixed(2);
  chart1.setPoints(pts);
  // 理论 T–h 曲线（左右两枝）
  chart1.setCurve((x) => {
    if (Math.abs(x) < 0.036) return NaN;
    const t = periodOf(Math.abs(x));
    return t > 1.95 ? NaN : t;
  }, 'amber', [5, 4]);
  chart1.render();

  // ── T²h–h² 直线
  const f2 = rec.list.length >= 2
    ? fitT2h(rec.list.map((r) => ({ h: r.h / 100, T: r.T })))
    : null;
  fitRes = f2;
  const pts2 = rec.list.map((r) => ({ x: (r.h / 100) ** 2, y: r.T * r.T * Math.abs(r.h) / 100 }));
  chart2.opts.xLabel = 'h² / m²'; chart2.opts.yLabel = 'T²·h / s²·m';
  chart2.opts.autoScale = false;
  chart2.opts.xMin = 0; chart2.opts.xMax = 0.09;
  chart2.opts.yMin = 0; chart2.opts.yMax = 0.5;
  chart2.opts.xTickFormat = (v) => v.toFixed(3);
  chart2.opts.yTickFormat = (v) => v.toFixed(2);
  chart2.setPoints(pts2);
  if (f2) chart2.setCurve((x) => f2.a + f2.b * x, 'rose', [5, 4]);
  else chart2.setCurve(null);
  chart2.render();

  $('[data-t="c1-empty"]').hidden = rec.list.length > 0;
  $('[data-t="c2-empty"]').hidden = rec.list.length >= 2;
}

// ═══════════════════════════════════════ 动作绑定
function bind() {
  // 实验页签
  $$('[data-exp]').forEach((b) => b.addEventListener('click', () => setExp(b.dataset.exp)));

  // 滑杆：h
  const sl = (sel, key, after) => {
    const el = $(sel);
    if (!el) return;
    el.addEventListener('input', (e) => {
      const v = Number(e.target.value);
      state[key] = v;
      if (after) after(v);
      renderAll();
    });
  };
  sl('[data-slider="h"]', 'h', (v) => {
    // ★ h=0 无意义（重心在悬点，周期 → ∞）；若滑到 0 就弹到相邻的 ±2
    if (v === 0) {
      v = state.h >= 0 ? 2 : -2;
      state.h = v;
      const el = $('[data-slider="h"]'); if (el) el.value = String(v);
    }
    stopMotion();
    bench.setH(v / 100);
  });
  sl('[data-slider="n"]', 'n');
  sl('[data-slider="Tcut"]', 'Tcut');
  sl('[data-slider="gateX"]', 'gateX', (v) => { bench.setGate(v / 1000, undefined, undefined); });
  sl('[data-slider="gateY"]', 'gateY', (v) => { bench.setGate(undefined, v / 1000, undefined); });
  sl('[data-slider="gateZ"]', 'gateZ', (v) => { bench.setGate(undefined, undefined, v / 1000); });

  // h 步进 / 翻面
  const act = (name, fn) => $$(`[data-action="${name}"]`).forEach((b) => b.addEventListener('click', fn));
  const setH = (v) => {
    v = clamp(Math.round(v), -28, 28);
    if (v === 0) v = 2;
    state.h = v;
    const el = $('[data-slider="h"]'); if (el) el.value = String(v);
    stopMotion();
    bench.setH(v / 100);
    renderAll();
  };
  act('h-up', () => setH(state.h + 2));
  act('h-down', () => setH(state.h - 2));
  act('h-flip', () => setH(-state.h));

  // 释放 / 停止
  act('release', startRelease);
  act('stop', () => { stopMotion(); toast('已停止'); });
  act('gate-reset', () => {
    state.gateX = 0; state.gateY = 0; state.gateZ = 0;
    for (const [k, d] of [['gateX', 0], ['gateY', 0], ['gateZ', 0]]) {
      const el = $(`[data-slider="${k}"]`); if (el) el.value = String(d);
    }
    bench.setGate(0, 0, 0);
    toast('光电门已复位');
    renderAll();
  });

  // 记录
  act('record', () => {
    if (!isFinite(state.T) || state.T <= 0) { toast('还没测出周期 —— 先释放摆杆测一次'); return; }
    const h = state.h;
    // 若同一孔位（同 h）已记录，就更新
    const exist = rec.list.findIndex((r) => r.h === h);
    const row = { h, T: state.T };
    if (exist >= 0) rec.list[exist] = row; else rec.list.push(row);
    rec.list.sort((a, b) => a.h - b.h);
    toast(`已记录 h = ${h > 0 ? '+' : ''}${fmt(h, 1)} cm，T = ${fmt(state.T, 3)} s`);
    renderAll();
  });

  // 清空
  act('clear', () => {
    rec.list.length = 0;
    fitRes = null; conjRes = null;
    toast('数据已清空');
    renderAll();
  });

  // 02 拟合
  act('compute', () => {
    if (rec.list.length < 2) { toast('至少需要 2 个不同孔位的数据'); return; }
    fitRes = fitT2h(rec.list.map((r) => ({ h: r.h / 100, T: r.T })));
    if (!fitRes) { toast('拟合失败'); return; }
    setT('r-main', `${fmt(fitRes.g, 3)} m/s²`);
    setT('r-sub', `R_G = ${fmt(fitRes.Rg, 4)} m · 斜率 A = ${fmt(fitRes.A, 4)} · 截距 B = ${fmt(fitRes.B, 4)} · r² = ${fmt(fitRes.r2, 4)}`);
    toast(`拟合完成：g = ${fmt(fitRes.g, 3)} m/s²`);
    setTab('curve');
  });

  // 03 共轭性
  act('conj', () => {
    const T = state.Tcut;
    const res = gByConjugate(T, INSTR.g);
    if (!res) { toast('该周期 T 低于最小周期，请调大一点'); return; }
    conjRes = { T, ...res };
    setT('r-conj', `${fmt(res.g, 3)} m/s²`);
    setT('r-conj-sub', `L = ${fmt(res.L, 4)} m（h₁ + h₂）· T = ${fmt(T, 2)} s`);
    toast(`共轭性：L = ${fmt(res.L, 4)} m，g = ${fmt(res.g, 3)} m/s²`);
    // 在 T–h 图上画水平线
    if (typeof chart1.setHLines === 'function') {
      chart1.setHLines([{ y: T, color: 'rose', label: '' }]);
    }
    setTab('curve');
    renderCharts();
  });

  // 视角
  $$('[data-view]').forEach((b) => b.addEventListener('click', () => {
    $$('[data-view]').forEach((x) => x.classList.toggle('is-active', x === b));
    bench.setView(b.dataset.view);
  }));

  // 右栏页签
  $$('[data-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));

  // 主题
  const themeBtn = $('[data-toggle-theme]');
  if (themeBtn) themeBtn.addEventListener('click', () => {
    const next = theme.name === 'dark' ? 'light' : 'dark';
    applyTokens(next);
    document.documentElement.setAttribute('data-theme', next);
    saveTheme(next);
    bench.applyTheme();
    setT('theme-label', next === 'dark' ? '浅色主题' : '深色主题');
    renderAll();
  });

  // 说明弹窗
  $$('[data-toggle-help]').forEach((b) => b.addEventListener('click', () => { $('[data-help]').hidden = false; }));
  $$('[data-help-close]').forEach((b) => b.addEventListener('click', () => { $('[data-help]').hidden = true; }));

  // 浮窗折叠
  $$('[data-fold]').forEach((b) => b.addEventListener('click', () => {
    const host = b.closest('[data-inset]');
    host.classList.toggle('is-folded');
    b.textContent = host.classList.contains('is-folded') ? '▸' : '▾';
  }));
}

function setExp(name) {
  if (state.exp === name) return;
  stopMotion();
  state.exp = name;
  $$('[data-exp]').forEach((b) => b.classList.toggle('is-active', b.dataset.exp === name));
  $$('[data-exp-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.expPane === name));
  const titles = { measure: '测周期', fit: '拟合求 g', conj: '共轭性' };
  setT('ctrl-title', titles[name]);
  const tag = $('[data-hud-tag]');
  if (tag) tag.textContent = `实验 0${['measure', 'fit', 'conj'].indexOf(name) + 1} · ${titles[name]}`;
  renderAll();
}

function setTab(name) {
  $$('[data-tab]').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === name));
  $$('[data-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.pane === name));
  setTimeout(() => {
    for (const ch of [chart1, chart2]) ch.refresh();
    renderCharts();
  }, 60);
}

// ═══════════════════════════════════════ 初始化
function init() {
  applyTokens(savedTheme());
  document.documentElement.setAttribute('data-theme', theme.name);
  setT('theme-label', theme.name === 'dark' ? '浅色主题' : '深色主题');
  bench.applyTheme();

  const hEl = $('[data-slider="h"]'); if (hEl) hEl.value = String(state.h);
  const nEl = $('[data-slider="n"]'); if (nEl) nEl.value = String(state.n);
  const tEl = $('[data-slider="Tcut"]'); if (tEl) tEl.value = String(state.Tcut);

  bind();
  bench.setH(state.h / 100);
  renderAll();
  requestAnimationFrame(tick);

  // 开屏说明
  if (!/[?&]skipintro/.test(location.search)) {
    setTimeout(() => { const h = $('[data-help]'); if (h) h.hidden = false; }, 260);
  }

  // 截图/联调
  const qs = new URLSearchParams(location.search);
  if (qs.get('view')) bench.setView(qs.get('view'));
  if (qs.get('focus')) {
    const [p, t] = qs.get('focus').split(':');
    const f = (s) => s.split(',').map(Number);
    bench.camera.position.set(...f(p));
    bench.controls.target.set(...f(t));
    bench._camAnim = null;
  }
}
init();
