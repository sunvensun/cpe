/**
 * 核磁共振 · 连续波 + 自旋回波 —— 主控制器
 * ════════════════════════════════════════════════════════════════
 * 三个子实验共用一套 state，靠 exp 切换面板与判据：
 *   01 tune   调谐：反馈 → 扫频找峰 → 相位 → 换样品
 *   02 gamma  测 γ：偏置取点 → 扫频率对峰 → 记录 → 拟合 + 标定
 *   03 echo   回波：改 τ → 记回波峰高 → ln A–2τ 拟合 T₂
 */
import { Bench } from './scene/bench.js';
import * as N from './core/nmr.js';
import { paintScope, paintLineShape, paintFit } from './ui/scope.js';
import { applyTokens, savedTheme, saveTheme, theme } from './ui/theme.js';

const { INSTR, NUC, SAMPLES } = N;

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/* ══════════════════════════════ 状态 */

const DEFAULTS = {
  exp: 'tune',
  sample: 'water',
  fb: 0.18,          // 反馈（起振阈值 0.30）
  phase: 45,         // 相敏检波相位
  rf: 20.6000,       // MHz
  sweep: 0.020,      // mT
  bias: 0,           // A
  tau: 0.20,         // s
};

const state = { ...DEFAULTS };

/** 02 的测量点：{I, nu, B(铭牌)} */
const rows = { water: [], fc: [] };
/** 03 的回波点：{tau, amp} */
const echoRows = { water: [], fc: [] };

const EXP = {
  tune: { tag: '实验 01 · 找信号', ctrl: '调谐操作台', judge: '' },
  gamma: { tag: '实验 02 · 测 γ 与 g', ctrl: '测量操作台' },
  echo: { tag: '实验 03 · 自旋回波', ctrl: '回波操作台' },
};

let bench = null;
let derived = null;
let frame = 0;
let scan = null;
let autoFolded = new Set();

/* ══════════════════════════════ 换算 */

const sample = () => SAMPLES[state.sample];
const nucOf = () => NUC[sample().nucleus];

/** 滑杆中心的"理论共振频率"（用铭牌常数算，跟学生纸上算的一致） */
function rfCenter() {
  const Bnom = INSTR.B0 + state.bias * INSTR.biasK;
  return N.resFreq(nucOf().g, Bnom);
}

/** 真实共振频率（用实测常数） */
function rfTrue() {
  const B = INSTR.B0 + state.bias * INSTR.biasKReal;
  return N.resFreq(nucOf().g, B);
}

const RF_HALF = 0.35;      // 滑杆每侧 350 kHz

/* ══════════════════════════════ 派生量 */

function coreState() {
  return {
    rf: state.rf,
    phase: state.phase,
    fb: state.fb,
    sweep: state.sweep * 1e-3,
    bias: state.bias,
  };
}

function computeDerived() {
  const sm = sample();
  const s = coreState();
  const F = N.fieldsOf(s);
  const tick = Math.floor(performance.now() / 150);
  const xy = N.xyTrace(s, sm, { n: 320, tick });
  const tune = N.tuneState(s, sm);
  const osc = N.oscState(state.fb);
  const pc = N.peakCentered(s, sm);
  return { sm, s, F, xy, tune, osc, pc, nuc: NUC[sm.nucleus] };
}

/* ══════════════════════════════ 交互 */

function applyState(patch, opts = {}) {
  Object.assign(state, patch);
  const c = rfCenter();
  if (!opts.freeRf) state.rf = clamp(state.rf, c - RF_HALF, c + RF_HALF);
  state.bias = clamp(state.bias, 0, INSTR.biasMax);
  state.sweep = clamp(state.sweep, 0, INSTR.sweepMax * 1e3);
  syncInputs();
  derived = computeDerived();
  render();
}

function syncInputs() {
  const c = rfCenter();
  const lo = c - RF_HALF, hi = c + RF_HALF;

  for (const el of $$('[data-slider="rf"]')) {
    if (Math.abs(parseFloat(el.min) - lo) > 1e-6) el.min = lo.toFixed(4);
    if (Math.abs(parseFloat(el.max) - hi) > 1e-6) el.max = hi.toFixed(4);
    el.value = String(state.rf);
  }
  setSlider('fb', state.fb);
  setSlider('phase', state.phase);
  setSlider('sweep', state.sweep);
  setSlider('bias', state.bias);
  setSlider('tau', state.tau);

  setVal('rf', state.rf.toFixed(4));
  setVal('fb', state.fb.toFixed(2));
  setVal('phase', `${Math.round(state.phase)}°`);
  setVal('sweep', state.sweep.toFixed(3));
  setVal('bias', state.bias.toFixed(3));
  setVal('tau', state.tau.toFixed(3));
}

function setSlider(key, v) {
  for (const el of $$(`[data-slider="${key}"]`)) el.value = String(v);
}

function setVal(key, text) {
  for (const el of $$(`[data-val="${key}"]`)) el.textContent = text;
}

function setText(key, text) {
  for (const el of $$(`[data-t="${key}"]`)) el.textContent = text;
}

/* ══════════════════════════════ 渲染 */

function render() {
  if (!derived) derived = computeDerived();
  const { F, xy, tune, osc, pc, sm, nuc } = derived;

  // 顶栏状态
  const st = $('[data-status-text]');
  if (st) st.textContent = osc.on ? (tune.sweepOk ? '振荡器已起振' : '起振 · 扫场偏小') : '振荡器未起振';
  $('[data-status]')?.classList.toggle('is-off', !osc.on);

  // 三维
  bench?.setState(state, { oscOn: osc.on });

  // HUD
  const hudTag = $('[data-hud-tag]');
  if (hudTag) hudTag.textContent = EXP[state.exp].tag;
  const hudState = $('[data-hud-state]');
  if (hudState) {
    hudState.textContent = `B = ${F.B.toFixed(4)} T · ν = ${state.rf.toFixed(3)} MHz`;
  }

  paintScopeHead();

  paintPanel();
  paintSteps();
  paintJudge();
  drawScope();
  drawPlot();
}

/** 示波器浮窗的标题与徽标（扫频时也要单独刷，不然会一直停在"峰在窗口外"） */
function paintScopeHead() {
  const { xy, osc, sm } = derived;
  const badge = $('[data-scope-badge]');
  if (badge) {
    badge.textContent = state.exp === 'echo'
      ? `回波 ${(N.echoAmplitude(sm, state.tau) * 100).toFixed(0)}%`
      : (!osc.on ? '未起振' : xy.inWin ? '有信号' : '峰在窗口外');
  }
  const scopeTitle = $('[data-scope-title]');
  if (scopeTitle) {
    scopeTitle.textContent = state.exp === 'echo'
      ? '示波器 · Y-T 回波包络'
      : '示波器 · X-Y 扫场 / 吸收信号';
  }
}

/* ══════════════════════════════ 步骤点亮 */
/**
 * 每一步的完成判据。三条子实验的推进顺序都写在左栏 step-list 里，
 * 这里只回答"这一步做到了没有"——界面负责把它点成 ✓ / 高亮。
 */
function stepStates() {
  if (state.exp === 'tune') {
    const { osc, tune, xy } = derived;
    const amp = osc.on && tune.depth > 0.15;   // 起振且峰有深度
    const peak = amp && xy.inWin;              // 峰确实进了扫场窗口
    const ph = peak && Math.abs(state.phase - 90) <= 12;
    const fc = state.sample === 'fc' && peak;
    return { t1: osc.on, t2: peak, t3: ph, t4: fc };
  }
  if (state.exp === 'gamma') {
    const w = rows.water.length, f = rows.fc.length;
    return { g1: w >= 6, g2: f >= 6, g3: w >= 6 && f >= 6 };
  }
  const w = echoRows.water.length, f = echoRows.fc.length;
  return { e1: w + f >= 1, e2: w >= 4 || f >= 4, e3: w >= 4 && f >= 4 };
}

function paintSteps() {
  const list = $$(`[data-exp-pane="${state.exp}"] .step`);
  if (!list.length) return;
  const ok = stepStates();
  let firstOpen = true;
  for (const el of list) {
    const done = !!ok[el.dataset.step];
    const active = !done && firstOpen;
    if (!done) firstOpen = false;

    const idx = el.querySelector('.idx');
    if (idx) {
      if (!idx.dataset.n) idx.dataset.n = idx.textContent.trim();
      idx.textContent = done ? '✓' : idx.dataset.n;
    }
    el.classList.toggle('is-done', done);
    el.classList.toggle('is-active', active);
  }
}

function paintPanel() {
  const { F, tune, xy, sm, nuc } = derived;

  if (state.exp === 'tune') {
    setText('t-badge', tune.oscOn ? (N.isTuned(tune) ? '已调好' : '调节中') : '未起振');
    setText('t-amp', tune.oscAmp.toFixed(2));
    setText('t-depth', tune.depth.toFixed(2));
    setText('t-depth-max', (INSTR.depthMax * (sm.sens ?? 1)).toFixed(2));
    setText('t-win', (xy.span * N.gammaOf(nuc.g) * 1e6 / 1000).toFixed(2));
    setText('t-off', (tune.offHz / 1000).toFixed(1));
    // ★ 相位偏差就是 |φ − 90°|。原来写 90 − |90 − φ|，在 φ = 90° 时反而显示 90°，
    //   而 φ = 180° 时显示 0° —— 和判据正好反着，学生一看就懵。
    setText('t-phase', Math.abs(state.phase - 90).toFixed(0));
    setText('t-nuc', nuc.tag);
    setText('t-f0', N.resFreq(nuc.g, F.B).toFixed(4));
    setText('t-B', F.B.toFixed(4));
    setText('t-fwhm', N.lineFWHM(sm).toFixed(1));
    setText('t-nat', (1 / (Math.PI * sm.t2)).toFixed(3));
    setText('t-inh', (INSTR.Binh * 1e6).toFixed(2));
  }

  if (state.exp === 'gamma') {
    paintTable();
    const fH = N.fitGamma(rows.water.map((r) => ({ B: r.B, nu: r.nu })));
    const fF = N.fitGamma(rows.fc.map((r) => ({ B: r.B, nu: r.nu })));
    const cal = N.calibrateBias(rows.water.map((r) => ({ I: r.I, nu: r.nu })));
    const ptsF2 = rows.fc.map((r) => ({ nu: r.nu, B: INSTR.B0 + r.I * cal.k }));
    const fF2 = N.fitGamma(ptsF2);

    setText('g-gh', fH.gamma ? fH.gamma.toFixed(3) : '—');
    setText('g-gH', fH.g ? fH.g.toFixed(4) : '—');
    setText('g-gf', fF.gamma ? fF.gamma.toFixed(3) : '—');
    setText('g-gF', fF.g ? fF.g.toFixed(4) : '—');
    setText('g-gF2', fF2.g ? fF2.g.toFixed(4) : '—');
    setText('g-k', cal.k ? (cal.k * 1000).toFixed(2) : '—');
    setText('g-err', fF2.g ? (((fF2.g - NUC.F.g) / NUC.F.g) * 100).toFixed(2) : '—');
  }

  if (state.exp === 'echo') {
    paintEchoTable();
    const pts = echoRows[state.sample];
    const f = N.fitT2(pts);
    setText('e-samp', sample().tag);
    setText('e-t2', f.t2 ? f.t2.toFixed(3) : '—');
    setText('e-slope', f.slope ? f.slope.toFixed(4) : '—');
    setText('e-a0', f.a0 ? f.a0.toFixed(3) : '—');
    setText('e-r2', f.r2 ? f.r2.toFixed(5) : '—');
    setText('e-n', String(pts.length));
  }
}

function paintTable() {
  for (const key of ['water', 'fc']) {
    const tb = $(`[data-tb="${key}"]`);
    if (!tb) continue;
    const list = rows[key];
    tb.innerHTML = list.length
      ? list.map((r) => `<tr><td>${r.I.toFixed(3)}</td><td>${r.nu.toFixed(4)}</td><td>${r.B.toFixed(4)}</td></tr>`).join('')
      : '<tr><td colspan="3" style="color:var(--txt-2);text-align:center">还没有记录点</td></tr>';
    const bg = $(`[data-tb-badge="${key}"]`);
    if (bg) bg.textContent = `${list.length} / 6 点`;
  }
}

function paintEchoTable() {
  const tb = $('[data-tb="echo"]');
  if (!tb) return;
  const list = echoRows[state.sample];
  tb.innerHTML = list.length
    ? list.map((r) => `<tr><td>${r.tau.toFixed(2)}</td><td>${(2 * r.tau).toFixed(2)}</td><td>${r.amp.toFixed(3)}</td></tr>`).join('')
    : '<tr><td colspan="3" style="color:var(--txt-2)">还没有记录点</td></tr>';
}

function paintJudge() {
  const el = $('[data-judge]');
  if (!el) return;
  let txt = '';
  if (state.exp === 'tune') {
    txt = N.tuneHint(derived.tune, derived.s);
  } else if (state.exp === 'gamma') {
    const nw = rows.water.length, nf = rows.fc.length;
    if (nw < 6) txt = `水样 ${nw}/6 点 —— 改偏置、扫频率把峰找回来再记录`;
    else if (nf < 6) txt = `氟碳油 ${nf}/6 点 —— 它的共振频率比水低 6 %`;
    else txt = '两张表都满了 —— 看右栏拟合结果';
  } else {
    const n = echoRows[state.sample].length;
    txt = n < 4 ? `已记 ${n} 点 —— 至少 4 个 τ 才看得出直线` : `已记 ${n} 点 —— 看右下 ln A–2τ 图`;
  }
  el.textContent = txt;
}

/* ══════════════════════════════ 画布 */

function fitCanvas(cv) {
  const r = cv.getBoundingClientRect();
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.round(r.width * dpr));
  const h = Math.max(1, Math.round(r.height * dpr));
  if (cv.width !== w || cv.height !== h) {
    cv.width = w;
    cv.height = h;
  }
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w: r.width, h: r.height };
}

function scopeOptions() {
  if (state.exp === 'echo') {
    const tr = N.echoTrace(sample(), state.tau);
    return {
      mode: 'echo', tau: state.tau, tMax: tr.tMax, echoH: tr.echoH, echoT: tr.echoT,
      shape: tr.shape, fwhm: tr.echoFwhm, t2s: tr.fidTau,
    };
  }
  const xy = derived.xy;
  return {
    mode: 'xy', B: xy.B, v: xy.v, Bc: xy.Bc, span: xy.span,
    Bres: xy.Bres, on: xy.on, peak: xy.peak,
  };
}

function drawScope() {
  const cv = $('[data-scope]');
  if (!cv || !cv.clientWidth) return;
  const { ctx, w, h } = fitCanvas(cv);
  paintScope(ctx, w, h, scopeOptions());
}

function drawPlot() {
  const cv = $('[data-plot]');
  if (!cv || !cv.clientWidth) return;
  const { ctx, w, h } = fitCanvas(cv);
  const badge = $('[data-plot-badge]');
  const title = $('[data-plot-title]');

  if (state.exp === 'tune') {
    // 两条线按**场**对齐画，宽度几乎完全重合 —— 这就是"换样品线宽不变"的图形证据
    const xs = [];
    const curve = (sm) => {
      const wid = N.lineFieldWidth(sm);
      xs.length = 0;
      const ys = [];
      for (let i = 0; i <= 160; i++) {
        const u = (-12 + (24 * i) / 160) * 1e-6;     // μT → T
        xs.push(u * 1e6);
        ys.push(N.lorentz(u, wid));
      }
      return ys;
    };
    const yw = curve(SAMPLES.water);
    const yf = curve(SAMPLES.fc);
    paintLineShape(ctx, w, h, {
      xMax: 12,
      curves: [
        { x: xs.slice(), y: yw, color: theme.chart.cyan },
        { x: xs.slice(), y: yf, color: theme.chart.amber, dash: true },
      ],
    });
    if (title) title.textContent = '共振线型（按场对齐）';
    // ★ 两条线的图例写进徽标，不画在画布里 —— 峰顶正好在画布中上，图例会压住它
    if (badge) {
      badge.textContent = `¹H ${(N.lineFieldWidth(SAMPLES.water) * 1e6).toFixed(2)} / `
        + `¹⁹F ${(N.lineFieldWidth(SAMPLES.fc) * 1e6).toFixed(2)} μT`;
    }
    return;
  }

  if (state.exp === 'gamma') {
    const pw = rows.water.map((r) => ({ x: r.B, y: r.nu }));
    const pf = rows.fc.map((r) => ({ x: r.B, y: r.nu }));
    const series = [];
    if (pw.length >= 2) {
      const f = N.fitGamma(pw);
      series.push({ color: theme.chart.cyan, pts: pw, line: { a: f.intercept, b: f.gamma } });
    } else if (pw.length) {
      series.push({ color: theme.chart.cyan, pts: pw, line: null });
    }
    if (pf.length >= 2) {
      const f = N.fitGamma(pf);
      series.push({ color: theme.chart.amber, pts: pf, line: { a: f.intercept, b: f.gamma } });
    } else if (pf.length) {
      series.push({ color: theme.chart.amber, pts: pf, line: null });
    }
    // 坐标域跟数据走，别写死 —— 学生只测了几个点时图会空一大片
    const allB = [...pw, ...pf].map((p) => p.x);
    const allN = [...pw, ...pf].map((p) => p.y);
    const bLo = allB.length ? Math.min(...allB) : 0.49;
    const bHi = allB.length ? Math.max(...allB) : 0.515;
    const nLo = allN.length ? Math.min(...allN) : 19.6;
    const nHi = allN.length ? Math.max(...allN) : 21.9;
    const padB = Math.max(0.0012, (bHi - bLo) * 0.10);
    const padN = Math.max(0.10, (nHi - nLo) * 0.10);
    paintFit(ctx, w, h, {
      series,
      xRange: [bLo - padB, bHi + padB],
      yRange: [nLo - padN, nHi + padN],
      xFmt: (v) => v.toFixed(3),
      yFmt: (v) => v.toFixed(1),
      xLabel: 'B / T',
      yLabel: 'ν / MHz',
    });
    if (title) title.textContent = 'ν–B 直线 · 青 ¹H / 琥珀 ¹⁹F';
    if (badge) badge.textContent = `${pw.length}+${pf.length} 点`;
    return;
  }

  // 03：ln A – 2τ
  const pts = echoRows[state.sample];
  const xs = pts.map((r) => 2 * r.tau);
  const ys = pts.map((r) => Math.log(Math.max(1e-6, r.amp)));
  const f = N.fitT2(pts);
  // ★ 纵轴跟着数据走：回波记到 1 % 时 ln A = −4.6，写死 −4.2 会把点甩到框外
  const yLo = ys.length ? Math.min(...ys) : -3.0;
  const yHi = ys.length ? Math.max(...ys) : 0.0;
  const yMin = Math.min(-0.4, yLo - 0.35);
  const yMax = Math.max(0.25, yHi + 0.25);
  const series = pts.length
    ? [{
      color: theme.chart.mint,
      pts: xs.map((x, i) => ({ x, y: ys[i] })),
      line: f.slope ? { a: Math.log(f.a0), b: f.slope } : null,
    }]
    : [];
  paintFit(ctx, w, h, {
    series,
    xRange: [0, Math.max(0.5, ...xs) * 1.08 || 1],
    yRange: [yMin, yMax],
    xFmt: (v) => v.toFixed(1),
    yFmt: (v) => v.toFixed(1),
    xLabel: '2τ / s',
    yLabel: 'ln A',
  });
  if (title) title.textContent = 'ln A – 2τ（斜率 = −1/T₂）';
  if (badge) badge.textContent = f.t2 ? `T₂ = ${f.t2.toFixed(2)} s` : '—';
}

/* ══════════════════════════════ 记录 */

function flash(msg) {
  const el = $('[data-toast]');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('is-on');
  clearTimeout(flash._t);
  flash._t = setTimeout(() => el.classList.remove('is-on'), 2800);
}

function record() {
  if (state.exp === 'gamma') {
    if (!derived.osc.on) { flash('振荡器没起振 —— 先到 01 把反馈调上去'); return; }
    if (!derived.pc.ok) {
      flash(`峰不在窗口正中（偏 ${(derived.pc.offHz / 1000).toFixed(1)} kHz）—— 先把频率调准，否则读到的不是共振点`);
      return;
    }
    const F = derived.F;
    const I = state.bias;
    const B = INSTR.B0 + I * INSTR.biasK;      // 铭牌常数：学生纸上算的场
    const list = rows[state.sample];
    const idx = list.findIndex((r) => Math.abs(r.I - I) < 1e-6);
    const rec = { I, nu: state.rf, B };
    if (idx >= 0) list[idx] = rec;
    else list.push(rec);
    list.sort((a, b) => a.I - b.I);
    applyState({});
    flash(`已记录 ¹${nucOf().tag.slice(1)} · I = ${I.toFixed(3)} A · ν = ${state.rf.toFixed(4)} MHz`);
    return;
  }

  if (state.exp === 'echo') {
    const amp = N.echoAmplitude(sample(), state.tau);
    if (amp < 0.01) {
      flash('回波已经衰减到 1 % 以下，这个 τ 读不出数 —— 换小一点的 τ');
      return;
    }
    const list = echoRows[state.sample];
    const idx = list.findIndex((r) => Math.abs(r.tau - state.tau) < 0.005);
    const rec = { tau: state.tau, amp };
    if (idx >= 0) list[idx] = rec;
    else list.push(rec);
    list.sort((a, b) => a.tau - b.tau);
    applyState({});
    flash(`τ = ${state.tau.toFixed(3)} s → 回波 ${(amp * 100).toFixed(1)} %`);
  }
}

function clearRows() {
  if (state.exp === 'gamma') rows[state.sample] = [];
  if (state.exp === 'echo') echoRows[state.sample] = [];
  applyState({});
  flash('已清空当前样品的数据');
}

/* ══════════════════════════════ 实验切换 */

function setExp(name, opts = {}) {
  if (!EXP[name]) name = 'tune';
  state.exp = name;
  scan = null;

  for (const b of $$('[data-exp]')) b.classList.toggle('is-active', b.dataset.exp === name);
  for (const p of $$('[data-exp-pane]')) p.classList.toggle('is-active', p.dataset.expPane === name);
  const title = $('[data-ctrl-title]');
  if (title) title.textContent = EXP[name].ctrl;

  if (name === 'gamma' || name === 'echo') {
    // 01 已经把振荡器调好了，02/03 沿用；射频对准当前样品
    const fix = {};
    if (state.fb < 0.4) fix.fb = INSTR.fbBest;
    if (Math.abs(state.phase - 90) > 8) fix.phase = 90;
    if (state.sweep < 0.04) fix.sweep = 0.05;
    fix.rf = rfTrue();
    applyState(fix, { freeRf: true });
  } else {
    applyState({});
  }

  if (name === 'echo') {
    flash('回波模式：改 τ，读回波峰高。纯水衰减慢、氟碳油衰减快');
  }
}

/* ══════════════════════════════ 扫频 */

function startScan() {
  // 按住就朝"共振大致方位"扫；远离时快、靠近时慢（见 stepScan 的指数逼近）
  const sm = sample();
  const fres = N.resFreq(NUC[sm.nucleus].g, N.fieldsOf(coreState()).B);
  scan = { last: performance.now(), dir: state.rf <= fres ? 1 : -1 };
}

/**
 * ★ 扫频速度是**指数逼近**：v = 0.5·|失谐| + 0.5 (kHz/s)。
 *   离开峰时每帧走得多（几十~几百 kHz/s，几秒就能从量程一端扫过来），
 *   到了峰跟前只剩 0.5 kHz/s —— 线宽 213 Hz，所以峰会在屏幕上**停住 2~4 秒**，
 *   肉眼能看清它滑进窗口、到正中、再慢慢出去。
 *   旧版是 2.4 s 匀速扫完 700 kHz（≈290 kHz/s），峰只露面 0.7 ms，等于看不见。
 */
function stepScan() {
  if (!scan) return false;
  const now = performance.now();
  const dt = Math.min(0.08, Math.max(0.001, (now - scan.last) / 1000));
  scan.last = now;

  const sm = sample();
  const F = N.fieldsOf(coreState());
  const fres = N.resFreq(NUC[sm.nucleus].g, F.B);
  const offKHz = Math.abs(fres - state.rf) * 1000;

  const vKHz = Math.min(400, 0.5 * offKHz + 0.5);         // kHz/s
  const c = rfCenter();
  let f = state.rf + scan.dir * vKHz * dt * 1e-3;         // MHz

  // 扫到量程边缘就折返，免得按久了卡在端头不动
  if (f <= c - RF_HALF || f >= c + RF_HALF) {
    scan.dir = -scan.dir;
    f = clamp(state.rf + scan.dir * vKHz * dt * 1e-3, c - RF_HALF, c + RF_HALF);
  }

  state.rf = f;
  for (const el of $$('[data-slider="rf"]')) el.value = String(f);
  setVal('rf', f.toFixed(4));

  derived = computeDerived();
  drawScope();
  // 波形每帧刷（要流畅），面板数字与徽标 10 Hz 刷就够了（02 的表格重建不便宜）
  if (frame % 6 === 0) { paintScopeHead(); paintPanel(); paintSteps(); paintJudge(); }
  return true;
}

/* ══════════════════════════════ 绑定 */

function bind() {
  // 三个顶层页签
  for (const b of $$('[data-exp]')) b.addEventListener('click', () => setExp(b.dataset.exp));

  // 样品
  for (const b of $$('[data-sample]')) {
    b.addEventListener('click', () => {
      for (const x of $$('[data-sample]')) x.classList.toggle('is-active', x === b);
      const key = b.dataset.sample;
      const note = $('[data-sample-note]');
      if (note) {
        note.textContent = key === 'water'
          ? '纯水 ¹H：T₂ = 2.40 s。换氟碳油后峰会矮 17 %、共振频率低 6 %，但线宽几乎不变——原因见 03。'
          : '氟碳油 ¹⁹F：T₂ = 0.35 s。频率比水低 6 %、峰也矮 17 %（γ 小），线宽却一样——213 Hz 几乎全是场不均匀。';
      }
      if (state.sample === key) return;
      // ★ 换样品**不自动对准**：探头调谐电容还是按上一个样品调的，留 8 kHz 残余失谐。
      //   于是示波器立刻变平线 —— 学生必须自己把频率调回来（01 的第 4 步就是这件事）。
      const smp = SAMPLES[key];
      const f0 = N.resFreq(NUC[smp.nucleus].g, INSTR.B0 + state.bias * INSTR.biasKReal);
      applyState({ sample: key, rf: f0 + N.SAMPLE_SHIFT }, { freeRf: true });
      flash(`已换 ${smp.tag}（${smp.sub}）：峰跑到窗口外了 —— 按住「扫频」把它找回来`);
    });
  }

  // 滑杆
  for (const el of $$('[data-slider]')) {
    const key = el.dataset.slider;
    const push = (free) => {
      const v = Number(el.value);
      applyState({ [key]: v }, { freeRf: free });
    };
    el.addEventListener('input', () => push(key === 'rf'));
    el.addEventListener('change', () => push(key === 'rf'));
    el.addEventListener('pointerdown', () => el.classList.add('is-dragging'));
    el.addEventListener('pointerup', () => el.classList.remove('is-dragging'));
  }

  // 微调 / 预设
  for (const b of $$('[data-nudge]')) {
    b.addEventListener('click', () => {
      const step = 0.0001;                   // 0.1 kHz
      applyState({ rf: state.rf + Number(b.dataset.dir) * step }, { freeRf: true });
    });
  }
  for (const b of $$('[data-preset]')) {
    b.addEventListener('click', () => {
      const key = b.dataset.preset;
      applyState({ [key]: Number(b.dataset.v) });
    });
  }

  // 按住扫频
  for (const b of $$('[data-hold="scan"]')) {
    const down = (e) => { e.preventDefault(); startScan(); };
    b.addEventListener('pointerdown', down);
    b.addEventListener('pointerup', () => { scan = null; });
    b.addEventListener('pointerleave', () => { scan = null; });
  }

  // 对准共振 / 记录 / 清空
  for (const b of $$('[data-act]')) {
    b.addEventListener('click', () => {
      const act = b.dataset.act;
      if (act === 'lock') {
        applyState({ rf: rfTrue() }, { freeRf: true });
        flash('射频已对准共振频率');
      } else if (act === 'record') record();
      else if (act === 'clear') clearRows();
    });
  }

  // 重置
  $('[data-reset]')?.addEventListener('click', () => {
    Object.assign(state, DEFAULTS);
    setExp('tune');
    flash('已恢复默认参数');
  });

  // 视角
  for (const b of $$('[data-view]')) {
    b.addEventListener('click', () => {
      for (const x of $$('[data-view]')) x.classList.toggle('is-active', x === b);
      const v = b.dataset.view;
      bench?.setView(v);
      // ★ 特写时自动折叠左下示波器，否则挡住处画面
      const fold = v === 'magnet' || v === 'probe';
      const ins = $('[data-inset="scope"]');
      if (ins) {
        if (fold && !ins.classList.contains('is-folded')) {
          ins.classList.add('is-folded');
          autoFolded.add('scope');
        } else if (!fold && autoFolded.has('scope')) {
          ins.classList.remove('is-folded');
          autoFolded.delete('scope');
        }
      }
    });
  }

  // 浮窗折叠
  for (const b of $$('[data-fold]')) {
    b.addEventListener('click', () => {
      const key = b.dataset.fold;
      const ins = $(`[data-inset="${key}"]`);
      if (!ins) return;
      ins.classList.toggle('is-folded');
      autoFolded.delete(key);
      setTimeout(() => { drawScope(); drawPlot(); }, 30);
    });
  }

  // 右栏页签
  for (const b of $$('[data-tab]')) {
    b.addEventListener('click', () => {
      for (const x of $$('[data-tab]')) x.classList.toggle('is-active', x === b);
      for (const p of $$('[data-pane]')) p.classList.toggle('is-active', p.dataset.pane === b.dataset.tab);
    });
  }

  // 主题
  $('[data-toggle-theme]')?.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    applyTokens(next);
    bench?.applyTheme();
    saveTheme(next);
    const btn = $('[data-toggle-theme]');
    if (btn) btn.textContent = next === 'light' ? '深色主题' : '浅色主题';
    drawScope();
    drawPlot();
  });

  // 说明
  $('[data-toggle-help]')?.addEventListener('click', () => {
    const m = $('.modal');
    if (m) m.hidden = false;
  });
  $('[data-close]')?.addEventListener('click', () => {
    const m = $('.modal');
    if (m) m.hidden = true;
  });

  // 键盘：← → 微调频率
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT') return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      applyState({ rf: state.rf + (e.key === 'ArrowRight' ? 1 : -1) * 0.0001 }, { freeRf: true });
    }
  });

  window.addEventListener('resize', () => {
    bench?.resize();
    drawScope();
    drawPlot();
  });
}

/* ══════════════════════════════ 启动 */

function boot() {
  // 主题
  const th = savedTheme();
  document.documentElement.dataset.theme = th;
  applyTokens(th);
  const btn = $('[data-toggle-theme]');
  if (btn) btn.textContent = th === 'light' ? '深色主题' : '浅色主题';

  // 三维
  const canvas = $('#stage');
  if (canvas) {
    bench = new Bench(canvas);
    bench.setScreen((g, w, h) => paintScope(g, w, h, scopeOptions()));
  }

  // URL 参数
  const q = new URLSearchParams(location.search);
  if (q.get('skipintro') === '1') {
    const m = $('.modal');
    if (m) m.hidden = true;
  }
  const exp = q.get('exp');
  const sampleKey = q.get('sample');

  bind();

  // ★ 深链接要在页签初始化之后再设，否则被顶回默认
  if (sampleKey && SAMPLES[sampleKey]) {
    state.sample = sampleKey;
    for (const x of $$('[data-sample]')) x.classList.toggle('is-active', x.dataset.sample === sampleKey);
  }
  setExp(exp && EXP[exp] ? exp : 'tune');
  if (q.get('tab') === 'theory') {
    const t = $('[data-tab="theory"]');
    t?.click();
  }

  // 示波器底色与噪声的刷新循环
  function loop() {
    requestAnimationFrame(loop);
    frame++;
    if (scan) { stepScan(); return; }
    if (frame % 3 === 0) {
      derived = computeDerived();
      drawScope();
    }
  }
  loop();

  // 调试门面（探针用）
  window.__nmr = {
    state,
    get derived() { return derived; },
    get rows() { return rows; },
    get echoRows() { return echoRows; },
    bench,
    setExp,
    applyState,
    record,
    clearRows,
    startScan,
    rfCenter,
    rfTrue,
    resFreq: N.resFreq,
    lineFWHM: N.lineFWHM,
    fitGamma: N.fitGamma,
    fitT2: N.fitT2,
    calibrateBias: N.calibrateBias,
    echoAmplitude: N.echoAmplitude,
    peakCentered: N.peakCentered,
    applyTheme: (name) => {
      document.documentElement.dataset.theme = name;
      applyTokens(name);
      bench?.applyTheme();
      drawScope();
      drawPlot();
    },
    redraw: () => { derived = computeDerived(); render(); },
  };
}

boot();
