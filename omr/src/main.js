/**
 * 光磁共振 · 主控
 * ════════════════════════════════════════════════════════════════
 * 状态机 + 三个子实验的判据 + 两块屏（示波器 / 扫频谱）的刷新。
 *
 *   state  —— 唯一的真值源（滑块只改这里，再由 recompute 往场景与界面推）
 *   derive —— 每次改动算一遍：场、波形、正反扫场差、射频谱、凹陷深度
 *   render —— 把 derive 的结果写进 DOM / Canvas（不在这里重算物理）
 */

import { OMRBench } from './scene/bench.js';
import { paintScope, paintSpectrum, paintMetric } from './ui/scope.js';
import { theme, applyTokens, savedTheme, saveTheme } from './ui/theme.js';
import { enhanceRange } from './ui/finetune.js';
import * as O from './core/omr.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const fmt = (v, n = 2) => (Number.isFinite(v) ? v.toFixed(n) : '—');
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/* ═══════════════════════════════════════════ 状态 */

const state = {
  exp: 'pump',
  tab: 'data',
  lampOn: true,
  temp: 30,
  current: 0,
  compH: 0,
  compV: 0,
  sweep: 0,
  sweepSign: 1,
  rfOn: false,
  rfAmp: 0.6,
  rf: 3.50,
  polAngle: 0,
  showBeam: true,
  showField: true,
  iso: 'Rb87',
};

/** 03 的测量记录：{ iso, I, B, f } */
let rows = [];
const seen = { r87: false, r85: false };   // 两条共振线"找到过"就锁存（判据用当前值，步骤用锁存值）
let scanTimer = 0;
let bench = null;
let derived = null;
let raf = 0;

/* ═══════════════════════════════════════════ 计算 */

function computeDerived() {
  const F = O.fieldsOf(state);
  const cmp = O.sweepCompare(state, { periods: 2, n: 780 });
  const sp = O.rfSpectrum(F.Bax, { rfAmp: state.rfAmp });
  const dip = O.dipAt(state.rf, F.Bax, { rfAmp: state.rfAmp });
  const f87 = O.resFreq(0.5, F.Bax);
  const f85 = O.resFreq(1 / 3, F.Bax);
  // 垂直分量补到 0 时的"满幅"幅度 —— 幅度条的分母（同一温度/扫场下比较才有意义）
  const ampMax = O.pumpTrace(
    { ...state, compV: O.INSTR.earthV / O.INSTR.compK, compH: O.INSTR.earthH / O.INSTR.compK },
    { periods: 1, n: 400 },
  ).amp;
  return { F, cmp, sp, dip, f87, f85, ampMax };
}

/* ═══════════════════════════════════════════ 判据 */

function judges() {
  const d = derived, F = d.F;
  const pumpOn = state.lampOn && state.temp >= 45 && state.sweep >= 0.25 && d.cmp.up.amp > 0.02;
  const hOk = Math.abs(F.BhRes) <= 0.010;
  const vOk = Math.abs(F.BvRes) <= 0.012;
  const bOk = d.F.B0 >= 1.6;
  const swOk = state.sweep >= 0.30;
  const r87 = state.rfOn && Math.abs(state.rf - d.f87) < 0.05 && d.dip.depth > 0.10;
  const r85 = state.rfOn && Math.abs(state.rf - d.f85) < 0.05 && d.dip.depth > 0.06;
  if (r87) seen.r87 = true;
  if (r85) seen.r85 = true;
  const fit = fitOf(state.iso);
  return { pumpOn, hOk, vOk, bOk, swOk, r87, r85, fit };
}

function fitOf(isoKey) {
  const rs = rows.filter((r) => r.iso === isoKey);
  if (rs.length < 2) return { n: rs.length, ok: false, slope: 0, intercept: 0, r2: 0, gF: 0, I: 0, earth: 0 };
  const f = O.fitLine(rs.map((r) => r.B), rs.map((r) => r.f));
  const gF = O.gFFromSlope(f.slope);
  const iso = O.ISO.find((i) => i.key === isoKey);
  const I = O.nuclearSpinFrom(gF, iso.F);
  const earth = f.slope !== 0 ? f.intercept / f.slope : 0;
  return { n: rs.length, ok: true, ...f, gF, I, earth };
}

/* ═══════════════════════════════════════════ 渲染 */

function render() {
  const d = derived, F = d.F, J = judges();

  /* ── 左栏读数 ── */
  setVal('lamp', state.lampOn ? '开' : '关');
  setVal('temp', `${state.temp.toFixed(0)} ℃`);
  setVal('current', `${state.current.toFixed(3)} A`);
  setVal('compH', `${(state.compH * 1000).toFixed(0)} mA`);
  setVal('compV', `${(state.compV * 1000).toFixed(0)} mA`);
  setVal('sweep', `${state.sweep.toFixed(2)} G`);
  setVal('rf', `${state.rf.toFixed(3)} MHz`);
  setVal('rfAmp', `${Math.round(state.rfAmp * 100)} %`);
  setVal('polAngle', `${state.polAngle.toFixed(0)}°`);

  /* ── 01 ── */
  setT('p-amp', fmt(d.cmp.up.amp * 62, 1));
  // 幅度条：调 I_V 时盯这一条（100% = 横向剩余场补干净）
  const ampPct = d.ampMax > 1e-6 ? clamp(d.cmp.up.amp / d.ampMax, 0, 1) : 0;
  const fillEl = $('[data-amp-fill]');
  if (fillEl) fillEl.style.width = `${(ampPct * 100).toFixed(0)}%`;
  const numEl = $('[data-amp-num]');
  if (numEl) numEl.textContent = `${(ampPct * 100).toFixed(0)}%`;
  setT('p-i', fmt(112 * (0.55 + d.cmp.up.amp * 1.2), 0));
  setT('p-bh', (F.BhRes * 1000).toFixed(0));
  setT('p-bv', (F.BvRes * 1000).toFixed(0));
  setT('p-diff', (d.cmp.diff * 100).toFixed(1));
  setT('p-eta', (O.hanle(F.BvRes) * 100).toFixed(0));
  stepDone('pump-1', J.pumpOn);
  stepDone('pump-2', J.hOk);
  stepDone('pump-3', J.vOk);
  judge('pump',
    !J.pumpOn ? '还没有光抽运信号 —— 先把灯打开、泡子升到 45 ℃ 以上、加一点扫场'
      : !J.hOk ? `地磁水平分量还差 ${Math.abs(F.BhRes * 1000).toFixed(0)} mG —— 正反扫场波形不对称`
        : !J.vOk ? `垂直分量还差 ${Math.abs(F.BvRes * 1000).toFixed(0)} mG —— 继续调 I_V，把信号幅度条顶到最高`
          : '地磁已补偿 ✓ 光抽运信号最饱满',
    J.pumpOn && J.hOk && J.vOk);

  /* ── 02 ── */
  setT('r-B', fmt(F.Bax, 2));
  setT('r-B0', fmt(F.B0, 2));
  setT('r-f87', fmt(d.f87, 3));
  setT('r-f85', fmt(d.f85, 3));
  setT('r-dip', fmt(d.dip.depth / 0.42 * 100, 0));
  setT('r-lw', fmt(O.lineWidthAt(state.temp), 3));
  setT('r-badge', J.r87 && J.r85 ? '两条线' : J.r87 ? '⁸⁷Rb' : J.r85 ? '⁸⁵Rb' : '未共振');
  setT('r-badge', J.r87 && J.r85 ? '两条线' : J.r87 ? '⁸⁷Rb' : J.r85 ? '⁸⁵Rb' : '未共振');
  stepDone('res-1', J.bOk);
  stepDone('res-2', J.swOk);
  stepDone('res-3', seen.r87);
  stepDone('res-4', seen.r85);
  judge('res',
    !J.bOk ? '先把主磁场加上（≥ 0.10 A）'
      : !J.swOk ? '扫场太小 —— 场扫不过共振点，看不到凹陷'
        : seen.r87 && seen.r85 ? '两条共振线都找到了 ✓ 87 与 85 的频率比 = 3 : 2'
          : !seen.r87 ? `还差 ⁸⁷Rb：把频率调到 ${fmt(d.f87, 2)} MHz 附近`
            : `还差 ⁸⁵Rb：把频率调到 ${fmt(d.f85, 2)} MHz 附近`,
    seen.r87 && seen.r85);

  /* ── 03 ── */
  const fit = J.fit;
  renderRows();
  setT('m-n', String(fit.n));
  setT('m-slope', fit.ok ? fmt(fit.slope, 4) : '—');
  setT('m-r2', fit.ok ? fmt(fit.r2, 5) : '—');
  setT('m-earth', fit.ok ? fmt(fit.earth * 1000, 0) : '—');
  setT('m-ifit', fit.ok ? fmt(fit.I, 2) : '—');
  const iso = O.ISO.find((i) => i.key === state.iso);
  setT('m-ith', iso.I.toFixed(1));
  setResult('GF', fit.ok ? fmt(fit.gF, 4) : '—');
  setResult('GF-sub', fit.ok ? `理论值 ${O.gFTheory(iso.I, iso.F).toFixed(4)}（F = ${iso.F}）` : '至少记录 2 组数据');
  setResult('SPIN', fit.ok ? fmt(fit.I, 2) : '—');
  setResult('SPIN-sub', fit.ok ? `理论值 I = ${iso.I}（${iso.tag}）` : '由 g_F 反解核自旋');
  judge('measure',
    fit.n < 2 ? '至少测两组（同一同位素）才能拟合'
      : fit.r2 < 0.999 ? `拟合 r² = ${fmt(fit.r2, 5)} —— 频率没对准共振点`
        : `g_F = ${fmt(fit.gF, 4)} ✓ 核自旋 I ≈ ${fmt(fit.I, 2)}`,
    fit.ok && fit.r2 > 0.999);

  /* ── HUD ── */
  const tag = $('[data-hud-tag]');
  const st = $('[data-hud-state]');
  if (tag) tag.textContent = { pump: '实验 01 · 光抽运与地磁补偿', res: '实验 02 · 光磁共振', measure: '实验 03 · 测 g_F 与核自旋' }[state.exp];
  if (st) {
    st.textContent = !state.lampOn ? '灯已关'
      : state.exp === 'pump' ? (J.pumpOn ? `信号 ${(d.cmp.up.amp * 62).toFixed(1)} µA` : '等待信号')
        : state.exp === 'res' ? (state.rfOn ? `B = ${F.Bax.toFixed(2)} G · f = ${state.rf.toFixed(2)} MHz` : '射频关')
          : `记录 ${rows.length} 组`;
  }
  const chip = $('[data-status-text]');
  if (chip) chip.textContent = !state.lampOn ? '光源关闭' : state.exp === 'res' && (J.r87 || J.r85) ? '共振中' : '系统就绪';

  draw();
}

function setVal(key, txt) {
  // ★ 同一个 key 在三张操作台里各有一个读数（current / rf / sweep 都有），
  //   只写第一个的话，03 里的读数永远停在 HTML 里的初始值。
  for (const el of $$(`[data-val="${key}"]`)) el.textContent = txt;
}
function setT(key, txt) {
  const el = $(`[data-t="${key}"]`);
  if (el) el.textContent = txt;
}
function setResult(key, txt) {
  const el = $(`[data-result="${key}"]`);
  if (el) el.textContent = txt;
}
function stepDone(key, ok) {
  const el = $(`[data-step="${key}"]`);
  if (el) el.classList.toggle('is-done', !!ok);
}
function judge(key, text, ok) {
  const el = $(`[data-judge="${key}"]`);
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('ok', !!ok);
}

function renderRows() {
  const tb = $('[data-rows]');
  if (!tb) return;
  const rs = rows.filter((r) => r.iso === state.iso);
  if (!rs.length) {
    tb.innerHTML = '<tr><td colspan="4" style="text-align:center;color:var(--txt-2)">还没有数据 —— 03 里对准共振点后点「记录」</td></tr>';
    return;
  }
  const iso = O.ISO.find((i) => i.key === state.iso);
  tb.innerHTML = rs.map((r, i) => `<tr>
    <td>${i + 1}</td>
    <td class="mono">${r.I.toFixed(3)}</td>
    <td class="mono">${r.B.toFixed(2)}</td>
    <td class="mono"><b>${r.f.toFixed(3)}</b> <small>MHz</small></td>
  </tr>`).join('');
}

/* ═══════════════════════════════════════════ 两块屏 */

function draw() {
  if (!derived) return;
  drawScope();
  drawSpec();
}

function drawScope() {
  const cv = $('[data-scan]');
  // ★ 折叠后 canvas 隐藏（clientWidth = 0）：别按默认 300×178 去画一张隐藏的图；
  //   展开时由折叠按钮里重新 draw()，那时 clientWidth 已恢复。
  if (!cv || !cv.clientWidth) return;
  const d = derived;
  const w = cv.clientWidth || 300, h = cv.clientHeight || 178;
  const ctx = cv.getContext('2d');
  if (state.exp === 'pump') {
    // ★ 只画**当前扫场方向**的那一条：两条同时画的话，"扫场 ±"按钮按下去什么都不会变。
    //   真示波器也是一次只显示当前信号，"换向前后一不一样"要靠眼睛比较两次（或看右下差值）。
    const cur = state.sweepSign > 0 ? d.cmp.up : d.cmp.down;
    paintScope(ctx, w, h, {
      a: cur, tMax: cur.t[cur.t.length - 1],
      note: state.sweepSign > 0 ? '扫场 +' : '扫场 −',
      divY: '0.1 V/div',
      off: !state.lampOn || state.temp < 40,
    });
  } else {
    paintScope(ctx, w, h, {
      a: d.cmp.up, tMax: d.cmp.up.t[d.cmp.up.t.length - 1],
      note: state.rfOn ? `f = ${state.rf.toFixed(2)} MHz` : '射频关',
      divY: '0.1 V/div',
      off: !state.lampOn || state.temp < 40,
    });
  }
}

function drawSpec() {
  const cv = $('[data-spec]');
  if (!cv) return;
  // ★ 折叠后 canvas 隐藏：不画（否则退回默认 260×108）；标题栏读数照常更新
  const visible = cv.clientWidth > 0;
  const w = cv.clientWidth || 260, h = cv.clientHeight || 108;
  const ctx = cv.getContext('2d');
  const d = derived;
  const badge = $('[data-spec-badge]');

  if (state.exp === 'pump') {
    // 波形差 vs 水平补偿电流：最小处就是补偿点
    const xs = [], ys = [];
    for (let c = -0.05; c <= 0.0501; c += 0.0025) {
      const cmp = O.sweepCompare({ ...state, compH: c }, { periods: 1, n: 420 });
      xs.push(c);
      ys.push(Math.min(100, cmp.up.skew * 100));
    }
    const k = clamp(Math.round((state.compH + 0.05) / 0.0025), 0, xs.length - 1);
    if (visible) paintMetric(ctx, w, h, {
      xs, ys, mode: 'line', xLabel: 'I_H / A', yLabel: '间距偏差 %',
      marker: { x: state.compH, y: ys[k] },
      note: '两凹陷间距偏差',
    });
    if (badge) badge.textContent = `偏差 ${ys[k].toFixed(0)}%`;
  } else if (state.exp === 'measure' && rows.filter((r) => r.iso === state.iso).length >= 2) {
    // 03 有数据后：f–B 拟合图（散点 + 直线 + 当前点）
    const rs = rows.filter((r) => r.iso === state.iso);
    const fit = fitOf(state.iso);
    if (visible) paintMetric(ctx, w, h, {
      xs: rs.map((r) => r.B), ys: rs.map((r) => r.f),
      mode: 'scatter', xLabel: 'B / G', yLabel: 'f / MHz',
      line: fit.ok ? { slope: fit.slope, intercept: fit.intercept } : null,
      marker: { x: d.F.Bax, y: state.rf },
      note: fit.ok ? `r² = ${fit.r2.toFixed(5)}` : '',
    });
    if (badge) badge.textContent = fit.ok ? `g_F = ${fit.gF.toFixed(3)}` : '—';
  } else {
    const sp = d.sp;
    if (visible) paintSpectrum(ctx, w, h, {
      f: sp.f, depth: sp.depth, peaks: sp.peaks,
      fMin: O.INSTR.rfMin, fMax: O.INSTR.rfMax,
      dMax: Math.max(0.3, ...sp.depth),
      fMarker: state.rf,
      note: `B = ${d.F.Bax.toFixed(2)} G`,
    });
    if (badge) badge.textContent = `${sp.peaks.length} 条线`;
  }
}

/* ═══════════════════════════════════════════ 交互 */

function applyState(patch) {
  Object.assign(state, patch);
  syncSliders(patch);
  if (bench) bench.setState(patch);
  // ★ 同步重算：不靠 rAF —— 无头浏览器里 rAF 会被节流/挂起，
  //   探针读到的 derived 会是上一帧的旧值（这一坑在 zeeman 出图时踩过）。
  derived = computeDerived();
  render();
}

// ★ 程序改状态（寻峰/扫频/切实验/复位）必须同步回滑杆的 thumb，
//   否则滑块停在旧位置，下次一拖又会把旧值写回 state。
function syncSliders(patch) {
  for (const k of Object.keys(patch)) {
    if (typeof patch[k] !== 'number') continue;
    for (const el of $$(`input[data-slider="${k}"]`)) {
      if (Number(el.value) !== patch[k]) el.value = String(patch[k]);
    }
  }
}

function schedule() {
  derived = computeDerived();
  render();
}

function setExp(name) {
  state.exp = name;
  // 03 的滑杆量程是 current ≥ 0.05、sweep ≥ 0.15：从 01（0 / 0）切过来时
  // 状态会落在量程外，滑块贴在端点、读数却还是 0 —— 先抬到量程内。
  if (name === 'measure' || name === 'res') {
    const fix = {};
    // 02/03 里没有温度控件：恒温炉本来就是"已到工作温度"的状态，
    // 从 01 切过来时若还冷着（< 50 ℃），示波器会一片死寂，先替用户把炉子升上去。
    if (state.temp < 50) fix.temp = 55;
    if (name === 'measure' && state.current < 0.05) fix.current = 0.05;
    if (name === 'measure' && state.sweep < 0.15) fix.sweep = 0.15;
    if (Object.keys(fix).length) {
      Object.assign(state, fix);
      syncSliders(fix);
      bench?.setState(fix);
    }
  }
  $$('.exp-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.exp === name));
  $$('[data-exp-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.expPane === name));
  const titles = { pump: '光抽运操作台', res: '磁共振操作台', measure: '测量操作台' };
  const ct = $('[data-ctrl-title]');
  if (ct) ct.textContent = titles[name] || '操作台';
  schedule();
}

function setTab(name) {
  state.tab = name;
  $$('.tab').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === name));
  $$('.tab-pane').forEach((p) => p.classList.toggle('is-active', p.dataset.pane === name));
}

function applyTheme(name) {
  applyTokens(name);
  document.documentElement.dataset.theme = name;
  if (bench) bench.applyTheme();
  const btn = $('[data-toggle-theme]');
  if (btn) btn.textContent = name === 'light' ? '深色主题' : '浅色主题';
  saveTheme(name);
  draw();
}

/* ═══════════════════════════════════════════ 扫频 / 记录 */

function autoPeak() {
  const d = derived;
  const target = state.iso === 'Rb85' ? d.f85 : d.f87;
  // 粗扫一遍，找窗口内深度最大的频率（像锁相放大器扫频找峰）
  let best = state.rf, bd = -1;
  for (let f = Math.max(O.INSTR.rfMin, target - 0.25); f <= target + 0.25; f += 0.005) {
    const dd = O.dipAt(f, d.F.Bax, { rfAmp: state.rfAmp }).depth;
    if (dd > bd) { bd = dd; best = f; }
  }
  // ★ 量化到滑杆的 step（0.005），否则 state=3.583、滑块被浏览器吸到 3.585，两边对不上
  applyState({ rf: Math.round(best / 0.005) * 0.005, rfOn: true });
  syncToggles();
}

function runScan() {
  if (scanTimer) { clearInterval(scanTimer); scanTimer = 0; }
  applyState({ rfOn: true });
  syncToggles();
  const t0 = performance.now();
  const dur = 2200;
  scanTimer = setInterval(() => {
    const k = clamp((performance.now() - t0) / dur, 0, 1);
    const f = O.INSTR.rfMin + (O.INSTR.rfMax - O.INSTR.rfMin) * k;
    applyState({ rf: +f.toFixed(3) });
    if (k >= 1) { clearInterval(scanTimer); scanTimer = 0; }
  }, 40);
}

function record() {
  const d = derived;
  const f = state.rf;
  // 只有落在共振线附近才算一次有效测量（容差 = 线宽）
  const near87 = Math.abs(f - d.f87) < O.INSTR.lineFWHM;
  const near85 = Math.abs(f - d.f85) < O.INSTR.lineFWHM;
  if (!near87 && !near85) {
    flash('频率没对准共振点，先把凹陷调到最深');
    return;
  }
  const key = near87 && Math.abs(f - d.f87) < Math.abs(f - d.f85) ? 'Rb87' : 'Rb85';
  rows.push({ iso: key, I: state.current, B: d.F.Bax, f });
  state.iso = key;
  syncIso();
  flash(`已记录 ${key === 'Rb87' ? '⁸⁷Rb' : '⁸⁵Rb'}：B = ${d.F.Bax.toFixed(2)} G，f = ${f.toFixed(3)} MHz`);
  schedule();
}

function flash(msg) {
  const el = $('[data-toast]');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('is-on');
  clearTimeout(flash._t);
  flash._t = setTimeout(() => el.classList.remove('is-on'), 2200);
}

function syncToggles() {
  // ★ 同上：02 与 03 各有一个「射频」按钮，必须全部同步
  for (const b of $$('[data-toggle="lamp"]')) {
    b.classList.toggle('is-on', state.lampOn); b.textContent = state.lampOn ? '灯 开' : '灯 关';
  }
  for (const b of $$('[data-toggle="rf"]')) {
    b.classList.toggle('is-on', state.rfOn); b.textContent = state.rfOn ? '射频 开' : '射频 关';
  }
  for (const b of $$('[data-toggle="sweepSign"]')) {
    b.classList.toggle('is-on', state.sweepSign < 0); b.textContent = state.sweepSign > 0 ? '扫场 +' : '扫场 −';
  }
  for (const b of $$('[data-toggle="beam"]')) b.classList.toggle('is-on', state.showBeam);
  for (const b of $$('[data-toggle="field"]')) b.classList.toggle('is-on', state.showField);
}

function syncIso() {
  $$('[data-iso]').forEach((b) => b.classList.toggle('is-active', b.dataset.iso === state.iso));
}

/* ═══════════════════════════════════════════ 启动 */

function boot() {
  bench = new OMRBench($('#stage'));
  bench.setState(state);

  // 滑块
  for (const el of $$('input[type="range"][data-slider]')) {
    const key = el.dataset.slider;
    el.value = String(state[key]);
    const push = () => applyState({ [key]: Number(el.value) });
    el.addEventListener('input', push);
    enhanceRange(el, { onStep: push });
  }

  // 开关
  $$('[data-toggle]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.toggle;
    if (k === 'sweepSign') {
      applyState({ sweepSign: -state.sweepSign });
      flash(`扫场已换向：${state.sweepSign > 0 ? '+' : '−'}（波形不变才说明地磁补掉了）`);
    }
    else if (k === 'lamp') applyState({ lampOn: !state.lampOn });
    else if (k === 'rf') applyState({ rfOn: !state.rfOn });
    else if (k === 'beam') applyState({ showBeam: !state.showBeam });
    else if (k === 'field') applyState({ showField: !state.showField });
    syncToggles();
  }));

  // 子实验 / 页签
  $$('.exp-btn').forEach((b) => b.addEventListener('click', () => setExp(b.dataset.exp)));
  $$('.tab').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));

  // 机位
  $$('[data-view]').forEach((b) => b.addEventListener('click', () => bench.setView(b.dataset.view)));

  // 浮窗折叠（示波器 / 扫频谱窗标题栏的 ▾ 按钮）：
  //   canvas 折叠后 display:none，展开后必须重画一次，否则画布还是折叠期间的空尺寸。
  $$('[data-fold]').forEach((b) => b.addEventListener('click', () => {
    const name = b.dataset.fold;
    const el = $(`[data-inset="${name}"]`);
    const on = !el?.classList.contains('is-folded');
    el?.classList.toggle('is-folded', on);
    $$(`[data-fold="${name}"]`).forEach((x) => { x.textContent = on ? '▸' : '▾'; });
    draw();
  }));

  // 扫频 / 寻峰 / 记录 —— ★ 这三个动作在 02、03 两个操作台里各有一套按钮，
  //   只绑第一个的话，03 里的「自动寻峰」「记录一组」按下去毫无反应。
  const onAll = (sel, fn) => $$(sel).forEach((b) => b.addEventListener('click', fn));
  onAll('[data-act="scan"]', runScan);
  onAll('[data-act="peak"]', autoPeak);
  onAll('[data-act="record"]', record);
  onAll('[data-act="clear"]', () => { rows = []; schedule(); flash('记录已清空'); });

  $$('[data-iso]').forEach((b) => b.addEventListener('click', () => {
    state.iso = b.dataset.iso;
    syncIso();
    schedule();
  }));

  // 主题 / 说明
  const tb = $('[data-toggle-theme]');
  if (tb) tb.addEventListener('click', () => applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light'));
  const hb = $('[data-toggle-help]');
  if (hb) hb.addEventListener('click', () => { const m = $('.modal'); if (m) m.hidden = false; });
  $$('[data-close]').forEach((b) => b.addEventListener('click', () => { const m = $('.modal'); if (m) m.hidden = true; }));

  // 复位
  $$('[data-act="reset"]').forEach((b) => b.addEventListener('click', () => {
    const keep = { exp: state.exp, tab: state.tab, iso: state.iso };
    Object.assign(state, {
      lampOn: true, temp: 30, current: 0, compH: 0, compV: 0, sweep: 0,
      sweepSign: 1, rfOn: false, rfAmp: 0.6, rf: 3.5, polAngle: 0,
    }, keep);
    $$('input[type="range"][data-slider]').forEach((el) => { el.value = String(state[el.dataset.slider]); });
    if (bench) bench.setState(state);
    syncToggles();
    schedule();
  }));

  // 窗口尺寸
  window.addEventListener('resize', () => {
    if (bench) bench.resize();
    clearTimeout(boot._r);
    boot._r = setTimeout(draw, 120);
  });

  // 主题
  applyTheme(savedTheme());
  syncToggles();
  syncIso();
  setExp('pump');
  derived = computeDerived();
  render();

  // 深度链接：?exp=res 必须在 setExp 之后
  const q = new URLSearchParams(location.search);
  if (q.get('exp')) setExp(q.get('exp'));
  if (q.get('skipintro')) { const m = $('.modal'); if (m) m.hidden = true; }
}

document.addEventListener('DOMContentLoaded', boot);

window.__om = {
  get state() { return state; },
  get bench() { return bench; },
  get derived() { return derived; },
  get rows() { return rows; },
  setExp, setTab, applyTheme, applyState,
  autoPeak, runScan, record, O,
  recompute: () => { derived = computeDerived(); render(); },
};
