/**
 * 核磁共振 · 扫场法（教材版）—— 主控制器
 * ════════════════════════════════════════════════════════════════
 * 三个子实验对应讲义的两项内容：
 *   01 tune   找信号：起振 → 扫频找到两峰 → 间隔 10.0 ms → 探头位置 / 尾波观察
 *   02 field  校准磁场：减小扫场记 ν_H → 峰顶/谷底记 ν₁ν₂ → B′、ΔB、B = 值 ± 误差
 *   03 gf     测 g：换聚四氟乙烯 → 重调 10.0 ms 记 ν_F → g ± Δg
 */
import { Bench } from './scene/bench.js';
import * as N from './core/nmr.js';
import { paintScope, paintLineShape, paintSweepDiagram, paintBars } from './ui/scope.js';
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
  rf: 20.6000,       // MHz
  sweep: 3,          // 扫场刻度（格）
  probeX: 0,         // 探头横向位置 mm
};

const state = { ...DEFAULTS };

/** 02 / 03 的记录点（同一台仪器、同一个磁场，所以只有一组） */
const rec = {
  nuH: null,     // 两峰 10 ms 时的 ¹H 共振频率
  nuHi: null,    // 峰顶 ν₁
  nuLo: null,    // 谷底 ν₂
  nuF: null,     // ¹⁹F 共振频率
  sweepH: null,  // 记 ν_H 时的扫场格数（测 B′ 要保持不变）
};

/** 01 第 4 步：探头有没有真的移出去过 */
let probeMoved = 0;

const EXP = {
  tune: { tag: '实验 01 · 找信号', ctrl: '调谐操作台' },
  field: { tag: '实验 02 · 校准磁场', ctrl: '测量操作台' },
  gf: { tag: '实验 03 · 测 g 因子', ctrl: '测量操作台' },
};

let bench = null;
let derived = null;
let frame = 0;
let scan = null;
let autoFolded = new Set();

/* ══════════════════════════════ 换算 */

const sample = () => SAMPLES[state.sample];
const nucOf = () => NUC[sample().nucleus];

/** 当前探头位置下的共振频率（用真实场算，滑杆中心） */
function rfTrue() {
  return N.resFreq(nucOf().gamma, N.b0At(state.probeX));
}

/** 滑杆中心：理论共振频率 */
const rfCenter = rfTrue;
const RF_HALF = INSTR.rfHalf;

/* ══════════════════════════════ 派生量 */

function coreState() {
  return { rf: state.rf, fb: state.fb, sweep: state.sweep, probeX: state.probeX };
}

function computeDerived() {
  const sm = sample();
  const s = coreState();
  const tick = Math.floor(performance.now() / 150);
  const yt = N.ytTrace(s, sm, { n: 1200, tick });
  const tune = N.tuneState(s, sm);
  return { sm, s, yt, tune, nuc: NUC[sm.nucleus], B0: N.b0At(state.probeX) };
}

/* ══════════════════════════════ 交互 */

function applyState(patch, opts = {}) {
  Object.assign(state, patch);
  const c = rfCenter();
  if (!opts.freeRf) state.rf = clamp(state.rf, c - RF_HALF, c + RF_HALF);
  state.sweep = clamp(state.sweep, 0, INSTR.sweepDivMax);
  state.probeX = clamp(state.probeX, -INSTR.probeMax, INSTR.probeMax);
  if (Math.abs(state.probeX) > probeMoved + 0.01) probeMoved = Math.abs(state.probeX);
  syncInputs();
  derived = computeDerived();
  render();
}

/** 样品芯片高亮 + 说明文字（applyState 换样品也要跟上，不能只在 click 里改） */
function syncSample() {
  for (const x of $$('[data-sample]')) x.classList.toggle('is-active', x.dataset.sample === state.sample);
  const note = $('[data-sample-note]');
  if (note) {
    note.textContent = state.sample === 'water'
      ? '¹H 试样 · T₂ = 0.30 s：扫场"太快"，峰后拖一串尾波。'
      : '¹⁹F 试样 · T₂ ≈ 0.12 ms：固体，吸收线干净但宽 13 倍。';
  }
}

function syncInputs() {
  syncSample();
  const c = rfCenter();
  const lo = c - RF_HALF, hi = c + RF_HALF;

  for (const el of $$('[data-slider="rf"]')) {
    if (Math.abs(parseFloat(el.min) - lo) > 1e-6) el.min = lo.toFixed(4);
    if (Math.abs(parseFloat(el.max) - hi) > 1e-6) el.max = hi.toFixed(4);
    el.value = String(state.rf);
  }
  setSlider('fb', state.fb);
  setSlider('sweep', state.sweep);
  setSlider('probeX', state.probeX);

  setVal('rf', state.rf.toFixed(4));
  setVal('fb', state.fb.toFixed(2));
  setVal('sweep', state.sweep.toFixed(1));
  setVal('probe', state.probeX.toFixed(1));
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

/** 载入记录（清空 / 恢复默认时用） */
function resetRec() {
  rec.nuH = rec.nuHi = rec.nuLo = rec.nuF = rec.sweepH = null;
  probeMoved = 0;
}

/* ══════════════════════════════ 渲染 */

function render() {
  if (!derived) derived = computeDerived();
  const { yt, tune, nuc } = derived;

  const st = $('[data-status-text]');
  if (st) {
    st.textContent = !yt.on ? '振荡器未起振'
      : yt.peaks.length === 2 ? '振荡器已起振 · 有共振信号' : '起振 · 扫场内无共振';
  }
  $('[data-status]')?.classList.toggle('is-off', !yt.on);

  bench?.setState(state, { oscOn: yt.on });

  const hudTag = $('[data-hud-tag]');
  if (hudTag) hudTag.textContent = EXP[state.exp].tag;
  const hudState = $('[data-hud-state]');
  if (hudState) hudState.textContent = `B = ${(derived.B0 * 1000).toFixed(1)} mT · ν = ${state.rf.toFixed(3)} MHz`;

  paintScopeHead();
  paintPanel();
  paintSteps();
  paintJudge();
  drawScope();
  drawPlot();
}

function paintScopeHead() {
  const { yt } = derived;
  const badge = $('[data-scope-badge]');
  if (badge) {
    badge.textContent = !yt.on ? '未起振'
      : yt.peaks.length === 2
        ? (yt.interval * 1e3 < 0.2 ? '两峰并拢' : `${(yt.interval * 1e3).toFixed(1)} ms`)
        : yt.apex ? '两峰并拢' : '无共振';
  }
  const title = $('[data-scope-title]');
  if (title) title.textContent = '示波器 · Y-T 扫场波形（2 ms/div · EXT）';
}

/* ══════════════════════════════ 步骤点亮 */

function stepStates() {
  const { yt, tune } = derived;
  if (state.exp === 'tune') {
    return {
      t1: yt.on,
      t2: yt.peaks.length === 2,
      t3: tune.uniform,
      t4: probeMoved >= 5 && Math.abs(state.probeX) <= 2,
    };
  }
  if (state.exp === 'field') {
    return {
      g1: tune.uniform,
      g2: rec.nuH != null,
      g3: rec.nuHi != null && rec.nuLo != null,
      g4: rec.nuH != null && rec.nuHi != null && rec.nuLo != null,
    };
  }
  return {
    e1: state.sample === 'ptfe' && yt.peaks.length === 2,
    e2: rec.nuF != null,
    e3: rec.nuF != null && rec.nuH != null,
  };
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

/* ══════════════════════════════ 读数面板 */

function paintPanel() {
  const { yt, tune, sm, nuc, B0 } = derived;

  if (state.exp === 'tune') {
    setText('t-badge', !yt.on ? '未起振' : (N.isTuned(tune) ? '已调好' : '调节中'));
    setText('t-amp', (N.oscState(state.fb).amp).toFixed(2));
    setText('t-depth', yt.depth.toFixed(2));
    // 并拢后只剩一个峰，但间隔确实到了 0 —— 写 0.00，别写 "—"（学生会以为读不出数）
    setText('t-int', yt.peaks.length === 2 ? (yt.interval * 1e3).toFixed(2)
      : (yt.apex ? '0.00' : '—'));
    setText('t-cyc', yt.cycles.toFixed(1));
    setText('t-probe', state.probeX.toFixed(1));
    setText('t-nuc', nuc.tag);
    setText('t-f0', N.resFreq(nuc.gamma, B0).toFixed(4));
    setText('t-B', B0.toFixed(4));
    setText('t-fwhm', yt.wid.obs.toFixed(1));
    setText('t-nat', yt.wid.nat.toFixed(2));
    setText('t-inh', (N.binhAt(state.probeX) * 1e6).toFixed(2));
    setText('t-t2s', (yt.T2s * 1e3).toFixed(2));
  }

  if (state.exp === 'field') {
    paintFieldTable();
    const b0T = rec.nuH != null ? rec.nuH / NUC.H.gamma : null;
    const bpT = (rec.nuHi != null && rec.nuLo != null)
      ? N.sweepFromPeaks(rec.nuHi, rec.nuLo) : null;
    const dbT = (rec.nuHi != null && rec.nuLo != null)
      ? N.fieldError(rec.nuHi, rec.nuLo) : null;

    setText('f-bp', bpT ? (bpT * 1e3).toFixed(4) : '—');
    setText('f-bpn', rec.sweepH != null ? (N.sweepNominal({ sweep: rec.sweepH }) * 1e3).toFixed(4) : '—');
    setText('f-b0', b0T ? (b0T * 1e3).toFixed(2) : '—');
    setText('f-db', dbT ? (dbT * 1e3).toFixed(4) : '—');
    setText('f-res', (b0T && dbT)
      ? N.withError(b0T * 1e3, dbT * 1e3).text.replace(/±/, '±') + ' mT'
      : '—');
  }

  if (state.exp === 'gf') {
    const b0T = rec.nuH != null ? rec.nuH / NUC.H.gamma : null;
    const dbT = (rec.nuHi != null && rec.nuLo != null)
      ? N.fieldError(rec.nuHi, rec.nuLo) : null;
    setText('e-badge', sm.tag);
    setText('e-nu', rec.nuF != null ? rec.nuF.toFixed(4) : '—');
    setText('e-b0', b0T ? b0T.toFixed(6) : '—');

    if (rec.nuF != null && b0T) {
      const g = N.gFromNu(rec.nuF, b0T);
      // Δg 里的两项：频率计末位 Δν，和 02 给的 ΔB。缺 ΔB 就只显示 g，不硬凑一个误差
      const rel = dbT ? N.gRelError(rec.nuF, INSTR.rfStep, b0T, dbT) : null;
      const ge = rel ? N.withError(g, g * rel) : null;
      setText('e-g', g.toFixed(5));
      setText('e-err', rel ? (rel * 100).toFixed(3) : '—');
      setText('e-res', ge ? ge.text : '—');
      setText('e-dev', (((g - NUC.F.gLit) / NUC.F.gLit) * 100).toFixed(3));
      setText('e-ratio', rec.nuH ? (rec.nuF / rec.nuH).toFixed(5) : '—');
    } else {
      setText('e-g', '—'); setText('e-err', '—'); setText('e-res', '—');
      setText('e-dev', '—'); setText('e-ratio', '—');
    }
  }
}

function paintFieldTable() {
  const tb = $('[data-tb="field"]');
  if (!tb) return;
  const rows = [
    ['ν_H（10.0 ms）', rec.nuH, rec.nuH != null ? `${rec.sweepH.toFixed(1)} 格` : '待记录'],
    ['ν₁（峰顶）', rec.nuHi, rec.nuHi != null ? 'B₀+B′' : '待记录'],
    ['ν₂（谷底）', rec.nuLo, rec.nuLo != null ? 'B₀−B′' : '待记录'],
  ];
  tb.innerHTML = rows.map(([k, v, c]) => v == null
    ? `<tr><td style="color:var(--txt-2)">${k}</td><td class="mono" style="color:var(--txt-2)">—</td><td style="color:var(--txt-2)">${c}</td></tr>`
    : `<tr><td>${k}</td><td class="mono"><b>${v.toFixed(4)}</b></td><td>${c}</td></tr>`).join('');
  const n = [rec.nuH, rec.nuHi, rec.nuLo].filter((v) => v != null).length;
  setText('f-badge', `${n} / 3`);
}

/* ══════════════════════════════ 底部提示 */

function paintJudge() {
  const el = $('[data-judge]');
  if (!el) return;
  const { yt, tune } = derived;

  if (state.exp === 'tune') {
    el.textContent = N.tuneHint(tune, state);
    return;
  }

  if (state.exp === 'field') {
    if (!yt.on) { el.textContent = '振荡器没起振 —— 先到 01 把反馈调上去'; return; }
    if (rec.nuH == null) {
      if (!tune.uniform) { el.textContent = N.tuneHint(tune, state); return; }
      el.textContent = state.sweep > 2.5
        ? '两峰已经均匀了，但扫场还太大 —— 减到 1~2 格再记 ν_H（B′ 越小，ΔB 越小）'
        : '扫场已经够小、间隔也均匀了 —— 点「记 ν_H」';
      return;
    }
    // ν_H 已记：接下来把峰推到"相切"（两峰并拢、间隔到 0）读 ν₁、ν₂
    if (rec.nuHi == null || rec.nuLo == null) {
      const atPeak = yt.u >= 0;
      if (yt.tangent) {
        const over = (Math.abs(yt.u) - 1) * 100;
        const ms = yt.interval * 1e3;
        const where = atPeak ? '峰顶' : '谷底';
        const which = atPeak ? 'ν₁' : 'ν₂';
        el.textContent = ms > 0.05
          ? `两峰已贴到正弦${where}（间隔 ${ms.toFixed(1)} ms）—— 可以记 ${which}，但再并拢些会更准`
          : `两峰已并拢在正弦${where}（间隔 0）—— 点「记 ${which}」`;
        if (over > 0.2) el.textContent += `（越过${where} ${over.toFixed(0)} %，越贴近相切 B′ 越准）`;
        return;
      }
      if (Math.abs(yt.u) > 1.05) {
        el.textContent = `峰已经越过正弦${atPeak ? '峰顶' : '谷底'} —— 把频率退回来，让峰重新露头`;
        return;
      }
      el.textContent = atPeak
        ? '频率往上调，让两峰向正弦峰顶靠拢，并拢（间隔 → 0）时记 ν₁'
        : '频率往下调，让两峰向正弦谷底靠拢，并拢（间隔 → 0）时记 ν₂';
      return;
    }
    el.textContent = '三个数都齐了 —— 右栏给出 B = 测量值 ± 估计误差';
    return;
  }

  // 03
  if (state.sample !== 'ptfe') { el.textContent = '先换上聚四氟乙烯（左上「样品」）'; return; }
  if (!yt.on) { el.textContent = '振荡器没起振 —— 先把反馈调上去'; return; }
  if (yt.peaks.length !== 2) { el.textContent = '扫场范围内没有 ¹⁹F 的共振点 —— 按住扫频找，或把扫场调大'; return; }
  if (!tune.uniform) { el.textContent = `两峰间隔 ${(yt.interval * 1e3).toFixed(1)} ms（应 10.0）—— 微调频率`; return; }
  if (rec.nuH == null) { el.textContent = '还没做 02 —— 没有 B₀ 就算不出 g'; return; }
  if (rec.nuF == null) { el.textContent = '调好了 —— 点「记 ν_F」'; return; }
  if (rec.nuHi == null || rec.nuLo == null) {
    el.textContent = 'g 算出来了，但 Δg 还缺 ΔB —— 回 02 记下 ν₁、ν₂（B′、ΔB 在那里测）';
    return;
  }
  el.textContent = '看右栏：g ± Δg，并与标称值 5.2577 比较';
}

/* ══════════════════════════════ 画布 */

function fitCanvas(cv) {
  const r = cv.getBoundingClientRect();
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.round(r.width * dpr));
  const h = Math.max(1, Math.round(r.height * dpr));
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w: r.width, h: r.height };
}

function scopeOptions() {
  const yt = derived?.yt;
  if (!yt) return { t: [], y: [], peaks: [], on: false };
  return {
    t: yt.t, y: yt.y, peaks: yt.peaks, peakMax: yt.peakMax,
    on: yt.on, solved: yt.solved, apex: yt.apex, sweepDiv: state.sweep,
    interval: yt.interval, u: yt.u,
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
    // 两条线按**场**对齐：水样 5 μT、聚四氟乙烯 67 μT —— 差 13 倍
    const xs = [], yw = [], yp = [];
    for (let i = 0; i <= 200; i++) {
      const u = (-90 + (180 * i) / 200) * 1e-6;
      xs.push(u * 1e6);
      yw.push(N.lorentz(u, N.lineWidths(SAMPLES.water, state.probeX).field));
      yp.push(N.lorentz(u, N.lineWidths(SAMPLES.ptfe, state.probeX).field));
    }
    paintLineShape(ctx, w, h, {
      xMax: 90,
      curves: [
        { x: xs, y: yw, color: theme.chart.cyan },
        { x: xs, y: yp, color: theme.chart.amber, dash: true },
      ],
    });
    if (title) title.textContent = '共振线型（按场对齐）';
    if (badge) {
      badge.textContent = `水 ${(N.lineWidths(SAMPLES.water, state.probeX).obs).toFixed(0)} / `
        + `PTFE ${(N.lineWidths(SAMPLES.ptfe, state.probeX).obs / 1000).toFixed(1)}k Hz`;
    }
    return;
  }

  if (state.exp === 'field') {
    const yt = derived.yt;
    paintSweepDiagram(ctx, w, h, {
      amp: yt.amp, d: yt.d, peaks: yt.peaks,
      t: yt.t, y: yt.y, peakMax: yt.peakMax,
    });
    if (title) title.textContent = 'B(t) 与共振时刻（讲义图 7-5）';
    if (badge) badge.textContent = `B′ = ${(yt.amp * 1e3).toFixed(3)} mT`;
    return;
  }

  // 03：g 因子对比
  const b0T = rec.nuH != null ? rec.nuH / NUC.H.gamma : null;
  const rows = [];
  if (rec.nuF != null && b0T) {
    rows.push({
      label: '实测 ¹⁹F', v: N.gFromNu(rec.nuF, b0T),
      color: theme.chart.mint, text: N.gFromNu(rec.nuF, b0T).toFixed(4),
    });
  }
  rows.push({ label: '标称 ¹⁹F', v: NUC.F.gLit, color: theme.chart.amber, text: NUC.F.gLit.toFixed(4) });
  rows.push({ label: '水样 ¹H', v: NUC.H.g, color: theme.chart.cyan, text: NUC.H.g.toFixed(4) });
  paintBars(ctx, w, h, { rows });
  if (title) title.textContent = 'g 因子对比';
  if (badge) badge.textContent = rows.length > 2 ? '实测 vs 标称' : '待测';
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
  const act = arguments[0];
  const { yt, tune } = derived;

  if (!yt.on) { flash('振荡器没起振 —— 先把反馈调到 0.30 以上'); return; }

  if (act === 'recH') {
    if (!tune.uniform) {
      flash(`两峰间隔 ${(yt.interval * 1e3).toFixed(1)} ms（应 10.0）—— 先调均匀`);
      return;
    }
    if (state.sweep > 2.5) {
      flash('扫场还太大 —— 讲义要求先减到最小（1~2 格）再记 ν_H');
      return;
    }
    if (Math.abs(state.probeX) > 2) {
      flash(`探头偏了 ${state.probeX.toFixed(0)} mm —— 移到刻度 0 再记（场才是中心的场）`);
      return;
    }
    rec.nuH = state.rf;
    rec.sweepH = state.sweep;
    applyState({});
    flash(`ν_H = ${state.rf.toFixed(4)} MHz → B₀ = ${(state.rf / NUC.H.gamma * 1000).toFixed(2)} mT`);
    return;
  }

  if (act === 'recHi' || act === 'recLo') {
    if (!yt.tangent) {
      flash(Math.abs(yt.u) > 1.05
        ? `峰已经越过正弦${yt.u > 0 ? '峰顶' : '谷底'} —— 把频率退回来一点`
        : '峰还没并到正弦的顶/谷 —— 继续调频率，两峰并拢（间隔到 0）再记');
      return;
    }
    if (act === 'recHi' && yt.u < 0) { flash('这是谷底那一侧 —— 往上调才到峰顶'); return; }
    if (act === 'recLo' && yt.u > 0) { flash('这是峰顶那一侧 —— 往下调才到谷底'); return; }
    if (rec.nuHi != null && rec.nuLo != null && act === 'recHi' && Math.abs(yt.u) < 0.92) return;
    rec[act === 'recHi' ? 'nuHi' : 'nuLo'] = state.rf;
    applyState({});
    flash(`${act === 'recHi' ? 'ν₁' : 'ν₂'} = ${state.rf.toFixed(4)} MHz`);
    return;
  }

  if (act === 'recF') {
    if (state.sample !== 'ptfe') { flash('先换上聚四氟乙烯'); return; }
    if (!tune.uniform) {
      flash(`两峰间隔 ${(yt.interval * 1e3).toFixed(1)} ms（应 10.0）—— 先调均匀`);
      return;
    }
    rec.nuF = state.rf;
    applyState({});
    flash(`ν_F = ${state.rf.toFixed(4)} MHz`);
  }
}

function clearRows() {
  resetRec();
  applyState({});
  flash('已清空记录');
}

/* ══════════════════════════════ 实验切换 */

function setExp(name) {
  if (!EXP[name]) name = 'tune';
  state.exp = name;
  scan = null;

  for (const b of $$('[data-exp]')) b.classList.toggle('is-active', b.dataset.exp === name);
  for (const p of $$('[data-exp-pane]')) p.classList.toggle('is-active', p.dataset.expPane === name);
  // 底栏记录键跟着子实验走（只显示当前实验那组）
  for (const f of $$('[data-foot-act]')) f.classList.toggle('is-active', f.dataset.footAct === name);
  const title = $('[data-ctrl-title]');
  if (title) title.textContent = EXP[name].ctrl;

  const fix = {};
  if (state.fb < 0.4) fix.fb = INSTR.fbBest;
  if (name !== 'tune' && state.sweep < 3) fix.sweep = 3;
  applyState(fix);
}

/* ══════════════════════════════ 扫频 */

function startScan() {
  const sm = sample();
  const fres = N.resFreq(NUC[sm.nucleus].gamma, N.b0At(state.probeX));
  scan = { last: performance.now(), dir: state.rf <= fres ? 1 : -1 };
}

/**
 * ★ 扫频速度**正比于失谐**：v = 0.5·|失谐| + 0.5 (kHz/s)。
 *   离开峰时每帧走得多（几秒就能从量程一端扫过来），到了峰跟前只剩 0.5 kHz/s ——
 *   峰会在屏幕上**停住 2~4 秒**，肉眼能看清它滑进窗口、两峰分开、再慢慢合上。
 */
function stepScan() {
  if (!scan) return false;
  const now = performance.now();
  const dt = Math.min(0.08, Math.max(0.001, (now - scan.last) / 1000));
  scan.last = now;

  const sm = sample();
  const fres = N.resFreq(NUC[sm.nucleus].gamma, N.b0At(state.probeX));
  const offKHz = Math.abs(fres - state.rf) * 1000;

  const vKHz = Math.min(400, 0.5 * offKHz + 0.5);
  const c = rfCenter();
  let f = state.rf + scan.dir * vKHz * dt * 1e-3;

  if (f <= c - RF_HALF || f >= c + RF_HALF) {
    scan.dir = -scan.dir;
    f = clamp(state.rf + scan.dir * vKHz * dt * 1e-3, c - RF_HALF, c + RF_HALF);
  }

  state.rf = f;
  for (const el of $$('[data-slider="rf"]')) el.value = String(f);
  setVal('rf', f.toFixed(4));

  derived = computeDerived();
  drawScope();
  if (frame % 6 === 0) { paintScopeHead(); paintPanel(); paintSteps(); paintJudge(); drawPlot(); }
  return true;
}

/* ══════════════════════════════ 绑定 */

function bind() {
  for (const b of $$('[data-exp]')) b.addEventListener('click', () => setExp(b.dataset.exp));

  // 样品
  for (const b of $$('[data-sample]')) {
    b.addEventListener('click', () => {
      const key = b.dataset.sample;
      if (state.sample === key) { syncSample(); return; }
      const smp = SAMPLES[key];
      const f0 = N.resFreq(NUC[smp.nucleus].gamma, N.b0At(state.probeX));
      // 换样品不自动对准：探头调谐电容还是按上一个样品调的，留 6 kHz 残余失谐。
      // 聚四氟乙烯线宽 13 倍，扫场也要跟着加大。
      const sweep = key === 'ptfe' ? Math.max(state.sweep, 8) : state.sweep;
      applyState({ sample: key, rf: f0 + N.SAMPLE_SHIFT, sweep }, { freeRf: true });
      flash(`已换 ${smp.tag}（${smp.sub}）：峰跑到窗口外了 —— 按住「扫频」把它找回来`);
    });
  }

  // 滑杆
  for (const el of $$('[data-slider]')) {
    const key = el.dataset.slider;
    const push = () => applyState({ [key]: Number(el.value) }, { freeRf: key === 'rf' });
    el.addEventListener('input', push);
    el.addEventListener('change', push);
    el.addEventListener('pointerdown', () => el.classList.add('is-dragging'));
    el.addEventListener('pointerup', () => el.classList.remove('is-dragging'));
  }

  // 频率微调 / 扫场预设
  for (const b of $$('[data-nudge]')) {
    b.addEventListener('click', () => {
      applyState({ rf: state.rf + Number(b.dataset.dir) * INSTR.rfStep }, { freeRf: true });
    });
  }
  for (const b of $$('[data-preset]')) {
    b.addEventListener('click', () => applyState({ [b.dataset.preset]: Number(b.dataset.v) }));
  }

  // 按住扫频
  for (const b of $$('[data-hold="scan"]')) {
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); startScan(); });
    b.addEventListener('pointerup', () => { scan = null; });
    b.addEventListener('pointerleave', () => { scan = null; });
  }

  // 按钮
  for (const b of $$('[data-act]')) {
    b.addEventListener('click', () => {
      const act = b.dataset.act;
      if (act === 'probe0') { applyState({ probeX: 0 }); flash('探头已回到刻度 0'); }
      else if (act === 'clear') clearRows();
      else record(act);
    });
  }

  // 重置
  $('[data-reset]')?.addEventListener('click', () => {
    Object.assign(state, DEFAULTS);
    resetRec();
    setExp('tune');
    applyState({});
    flash('已恢复默认参数');
  });

  // 视角
  for (const b of $$('[data-view]')) {
    b.addEventListener('click', () => {
      for (const x of $$('[data-view]')) x.classList.toggle('is-active', x === b);
      const v = b.dataset.view;
      bench?.setView(v);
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
      applyState({ rf: state.rf + (e.key === 'ArrowRight' ? 1 : -1) * INSTR.rfStep }, { freeRf: true });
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
  const th = savedTheme();
  document.documentElement.dataset.theme = th;
  applyTokens(th);
  const btn = $('[data-toggle-theme]');
  if (btn) btn.textContent = th === 'light' ? '深色主题' : '浅色主题';

  const canvas = $('#stage');
  if (canvas) {
    bench = new Bench(canvas);
    bench.setScreen((g, w, h) => paintScope(g, w, h, scopeOptions()));
  }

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
  if (q.get('tab') === 'theory') $('[data-tab="theory"]')?.click();

  // 起始频率：故意偏 150 kHz（扫场窗口装不下），逼着学生自己扫
  applyState({ rf: rfTrue() + 0.15 }, { freeRf: true });

  function loop() {
    requestAnimationFrame(loop);
    frame++;
    if (scan) { stepScan(); return; }
    if (frame % 3 === 0) { derived = computeDerived(); drawScope(); }
  }
  loop();

  // 调试门面（探针用）
  window.__nmr = {
    state,
    get derived() { return derived; },
    get rec() { return rec; },
    bench,
    setExp,
    applyState,
    record,
    clearRows,
    startScan,
    rfTrue,
    b0At: N.b0At,
    lineWidths: N.lineWidths,
    ytTrace: (s, o) => N.ytTrace(s || coreState(), sample(), o),
    withError: N.withError,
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
