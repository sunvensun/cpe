/**
 * 波尔共振的研究 —— 主控制器
 *
 * 四个子实验：
 *   01 自由振动   断电释放，测 A₀、10 周期时间、Aₙ → β₀
 *   02 阻尼振动   线圈通电，改电压测 β(I)
 *   03 受迫振动   PWM 扫频，测幅频与相频
 *   04 拍频与频谱 从静止起动看拍，FFT 看单峰/双峰
 *
 * ★ 时间用**墙钟**驱动（performance.now），一帧里算"模拟时间前进了多少"。
 *   无头环境只有 5~8 fps，逐帧累加 dt 会把 1.4 s 的周期拉成 5 s。
 * ★ 记录的是**读数**（量化后的 A₀/Aₙ/t），与真机一致；分析用记录值，显示用真值。
 */
import { BohrBench } from './scene/bench.js';
import { MiniChart } from './ui/chart.js';
import { theme, applyTokens, savedTheme, saveTheme } from './ui/theme.js';
import {
  INSTR, omega0, period0, betaOf, ampOfVolt, voltOfAmp, measureDamped, steadyState,
  omegaOfPwm, freqOfPwm, omegaRes, ampRes, thetaDamped, thetaForced, beatFreq,
  quantAngle, quantTime, quantPwm, stats, linfit, relErr, spectrum, peakFreq,
  deg, rad, fmt, clamp, reference,
} from './core/bohr.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const TAU = Math.PI * 2;
const SETTLE = 0.55;        // 受迫振动"等稳定"的时长（墙钟秒）—— 屏幕上要有过程感
const SWEEP_STEP_MS = 260;  // 自动扫频每一步的墙钟间隔

// ═══════════════════════════════════════ 状态
const state = {
  exp: 'free',
  a0: 30,              // 01 初始振幅（°）
  a0b: 90,             // 02 初始振幅（°）
  u: 0,                // 02 阻尼电压
  u2: 7,               // 03 阻尼电压
  pwm: 900,            // 03 PWM
  pwm2: 860,           // 04 PWM
  u3: 7,               // 04 阻尼电压
  power: false,      // ★ 初始在「01 自由振动」→ 不需要电源（进入其他实验时 setExp 会自动打开）
  // 运行时
  mode: 'idle',        // idle | releasing | forced | beat
  t0: 0,               // 当前动作起始墙钟
  simT: 0,             // 动作内已过的模拟时间（s）
  theta: 0,
  amp: NaN,
  driveAngle: 0,
  measuring: false,
  recordAt: 0,         // 该出读数的模拟时刻
};

/** 每个实验的记录 */
const rec = { free: [], damp: [], forced: [], beat: [] };

// ═══════════════════════════════════════ 画布与三维
const bench = new BohrBench($('#stage'));
window.__bohr = { state, rec, bench, INSTR };

// 示波窗（θ–t）
const scopeCv = $('#scope');
const scopeCtx = scopeCv.getContext('2d');
let scopeData = [];       // [{ t, th }]
let scopeRun = false;

// 曲线
const mkChart = (sel, opts) => new MiniChart($(sel), opts);
const chart1 = mkChart('[data-chart="c1"]', { xLabel: 'A₀ / °', yLabel: 'β / s⁻¹', color: 'cyan' });
const chart2 = mkChart('[data-chart="c2"]', { xLabel: 'I / A', yLabel: 'β / s⁻¹', color: 'mint' });
const chart3 = mkChart('[data-chart="c3"]', { xLabel: 'ω / ω₀', yLabel: 'A / °', color: 'cyan' });
const chart4 = mkChart('[data-chart="c4"]', { xLabel: 't / s', yLabel: 'θ / °', color: 'amber', yAllowNeg: true });
const chart5 = mkChart('[data-chart="c5"]', { xLabel: 'f / Hz', yLabel: '相对振幅', color: 'violet' });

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
const expName = (k) => ({ free: '自由振动', damp: '阻尼振动', forced: '受迫振动', beat: '拍频与频谱' }[k] || '');

// ═══════════════════════════════════════ 动画主循环
/** 墙钟驱动：每帧算出模拟时间前进了多少，再按解析解更新摆角 */
function tick() {
  requestAnimationFrame(tick);
  if (state.mode === 'idle') {
    // 静止：摆角归零（受迫振动时也归零，等下次起动）
    bench.update({
      theta: state.theta, running: false, mode: 'idle',
      pwm: state.exp === 'forced' ? state.pwm : state.pwm2,
      current: currentNow(), power: state.power, driveAngle: 0,
    });
    drawScope();
    return;
  }

  const now = performance.now();
  const simDt = Math.min(0.08, (now - lastFrame) / 1000);
  lastFrame = now;
  state.simT += simDt;

  const beta = betaNow();
  let th = 0;

  if (state.mode === 'releasing') {
    // 阻尼/自由振动：解析解 θ = A₀ e^{−βt} cos(ω_d t)
    th = thetaDamped(state.simT, rad(state.releaseA0), beta);
    // 够 n 个周期就停
    if (state.simT >= state.stopT) {
      finishRelease();
      return;
    }
  } else if (state.mode === 'forced' || state.mode === 'beat') {
    const pwm = state.mode === 'beat' ? state.pwm2 : state.pwm;
    th = thetaForced(state.simT, { pwm, beta, A0deg: 0 });
    state.driveAngle = TAU * freqOfPwm(pwm) * state.simT;

    // ★ 受迫振动：振幅**基本稳定**后给出提示（可手动记录数据）
    if (state.mode === 'forced' && !state.settled && state.simT >= (state.settleEnd || SETTLE)) {
      state.settled = true;
      setT('scope-hint', '振幅基本稳定 —— 可以手动记录数据了');
      const jf = $('[data-t-judge="j-force"]');
      if (jf) jf.textContent = '振幅基本稳定，可以记录数据';
    }
    // ★★ 拍频：采满 40 s 模拟时间后**自动停**（原来 stopT 设了但没人检查 → 永远不停）
    if (state.mode === 'beat' && state.stopT && state.simT >= state.stopT) {
      state.mode = 'idle';
      state.theta = 0;
      state.driveAngle = 0;
      scopeRun = false;
      setT('scope-hint', '采集完成 —— 点「对当前数据做 FFT」看频谱');
      const jbr = $('[data-t="j-beat-run"]');
      if (jbr) jbr.textContent = '采集完成（40 s）';
      bench.update({ theta: 0, running: false, mode: 'idle', pwm: state.pwm2, current: currentNow(), power: state.power, driveAngle: 0 });
      renderAll();
      drawScope();
      return;
    }
  }

  state.theta = th;

  // 示波窗采样（每 1/60 s 模拟时间一点，最多 900 点）
  if (scopeRun) {
    const last = scopeData[scopeData.length - 1];
    if (!last || state.simT - last.t >= 1 / 60) {
      scopeData.push({ t: state.simT, th: deg(th) });
      if (scopeData.length > 2400) scopeData.shift();   // 40 s 窗口：拍频的包络才看得完整
    }
  }

  bench.update({
    theta: th,
    running: true,
    mode: state.mode,
    pwm: state.mode === 'beat' ? state.pwm2 : state.pwm,
    current: currentNow(),
    power: state.power,
    driveAngle: state.driveAngle,
  });
  drawScope();
  renderLive();
}
let lastFrame = performance.now();

/** 当前阻尼系数：按当前页签取各自的电压 */
function currentNow() {
  if (state.exp === 'free') return 0;
  if (state.exp === 'damp') return ampOfVolt(state.u);
  if (state.exp === 'forced') return ampOfVolt(state.u2);
  return ampOfVolt(state.u3);
}
function betaNow() {
  if (state.exp === 'free') return INSTR.beta0;
  return betaOf(currentNow());
}

// ═══════════════════════════════════════ 01 自由振动 / 02 阻尼振动
function startRelease(a0deg) {
  // ★ 释放摆轮**不要求电源**：自由/阻尼振动都是靠蜗卷弹簧发力（线圈只提供阻尼，不是动力）。
  //   原来这里拦了 power → 自由振动（默认断电）根本放不了摆轮。
  //   阻尼振动仍需要通电（线圈要通电才有阻尼电流）。
  if (state.exp !== 'free' && !state.power) { toast('电源是关的 —— 先打开电源'); return; }
  if (state.mode !== 'idle') { toast('摆轮还在摆动，等它停下'); return; }
  const beta = betaNow();
  state.releaseA0 = a0deg;
  state.releaseBeta = beta;
  state.stopT = INSTR.nCycles * (TAU / Math.sqrt(Math.max(1e-9, omega0() ** 2 - beta * beta)));
  state.mode = 'releasing';
  state.simT = 0;
  state.relStart = performance.now();
  // ★ 起摆时振幅够大，示波窗自动开始记录
  //   先把 t=0、θ=A₀ 这一点压进去 —— 否则曲线会从 0 起、第一段是平的
  scopeData = [{ t: 0, th: a0deg }];
  scopeRun = true;
  setT('scope-tag', state.exp === 'damp' ? `阻尼振动 · U=${state.u} V` : '自由振动');
  setT('scope-hint', `A₀ = ${fmt(a0deg, 1)}°，数 10 个周期…`);
}

function finishRelease() {
  const a0 = state.releaseA0;
  const beta = state.releaseBeta;
  const m = measureDamped({ A0deg: a0, current: ampOfVolt(state.exp === 'damp' ? state.u : 0) });
  state.mode = 'idle';
  // ★ 摆轮停在最后那个位置，视觉上会"卡在某个角度" —— 让它停在平衡位置附近
  state.theta = 0;
  scopeRun = false;

  const row = state.exp === 'free'
    ? { kind: 'free', A0: a0, t: m.t, An: m.An, beta: m.betaMeas }
    : { kind: 'damp', U: state.u, I: ampOfVolt(state.u), t: m.t, An: m.An, beta: m.betaMeas };

  if (state.exp === 'free') {
    rec.free.push(row);
    toast(`测完：t = ${fmt(m.t, 2)} s，Aₙ = ${fmt(m.An, 1)}°，β = ${fmt(m.betaMeas, 4)} s⁻¹`);
  } else {
    rec.damp.push(row);
    toast(`U = ${state.u} V：Aₙ = ${fmt(m.An, 1)}°，β = ${fmt(m.betaMeas, 4)} s⁻¹`);
  }
  setT('scope-hint', `完成：t = ${fmt(m.t, 2)} s，Aₙ = ${fmt(m.An, 1)}°`);
  renderAll();
}

// ═══════════════════════════════════════ 03 受迫振动
function startForced(silent = false) {
  if (!state.power) { toast('电源是关的 —— 先打开电源'); return; }
  if (state.mode !== 'idle') return;
  state.mode = 'forced';
  state.simT = 0;
  state.driveAngle = 0;
  state.settled = false;
  state.settleEnd = SETTLE;
  if (!silent) {
    scopeData = [{ t: 0, th: 0 }];
    scopeRun = true;
    setT('scope-tag', `受迫振动 · PWM ${state.pwm}`);
    setT('scope-hint', '等振幅稳定…');
  }
}

/** 稳态读数（振幅取最后几个周期的峰值，相位查解析式） */
function readForced() {
  const pwm = state.pwm;
  const beta = betaOf(ampOfVolt(state.u2));
  const w = omegaOfPwm(pwm);
  const ss = steadyState(w, beta);
  // 周期读数（秒表 0.01 s）
  const Tread = quantTime(TAU / w);
  const wRead = TAU / Tread;
  const ratio = wRead / omega0();
  // 振幅读数（刻度盘 0.5°）
  const Aread = Math.round(ss.Adeg / INSTR.aRes) * INSTR.aRes;
  const phiRead = Math.round(ss.phiDeg) ;
  return { pwm, w: wRead, ratio, A: Aread, phi: phiRead, Atrue: ss.Adeg };
}

function measureForce() {
  if (state.mode !== 'forced') { startForced(); return; }
  const r = readForced();
  // 同一 PWM 只记一次
  const i = rec.forced.findIndex((x) => x.pwm === r.pwm);
  if (i >= 0) rec.forced[i] = { kind: 'forced', ...r };
  else rec.forced.push({ kind: 'forced', ...r });
  state.jForce = `PWM ${r.pwm}：A = ${fmt(r.A, 1)}°，φ = ${fmt(r.phi, 0)}°`;
  setT('scope-hint', `稳态：A = ${fmt(r.A, 1)}°，φ = ${fmt(r.phi, 0)}°`);
  toast(`PWM ${r.pwm}：A = ${fmt(r.A, 1)}°，ω/ω₀ = ${fmt(r.ratio, 4)}，φ = ${fmt(r.phi, 0)}°`);
  renderAll();
}

let sweepTimer = 0;
function autoSweep() {
  if (sweepTimer) { clearInterval(sweepTimer); sweepTimer = 0; toast('扫频已停止'); return; }
  if (!state.power) { toast('电源是关的'); return; }
  if (state.mode !== 'idle') { toast('先等摆轮停下'); return; }
  const list = [];
  for (let p = 800; p <= 1080; p += 20) list.push(p);
  let k = 0;
  toast('自动扫频开始：800 → 1080（20 Hz 步进）');
  const step = () => {
    if (k >= list.length) {
      clearInterval(sweepTimer); sweepTimer = 0;
      const f = rec.forced;
      let km = 0;
      for (let i = 1; i < f.length; i++) if (f[i].A > f[km].A) km = i;
      state.jForce = f.length ? `扫频完成 · 峰在 PWM ${f[km].pwm}（A = ${fmt(f[km].A, 1)}°）` : '扫频完成';
      toast('扫频完成 —— 到「曲线」看幅频/相频');
      renderAll();
      return;
    }
    const p = list[k++];
    state.pwm = p;
    const sl = $('[data-slider="pwm"]');
    if (sl) sl.value = String(p);
    setT('pwm-val', String(p));
    // 直接取稳态（扫频是"自动化采集"，不再等 SETTLE，否则 15 档要 8 s+）
    const r = readForced();
    const i = rec.forced.findIndex((x) => x.pwm === r.pwm);
    if (i >= 0) rec.forced[i] = { kind: 'forced', ...r };
    else rec.forced.push({ kind: 'forced', ...r });
    state.jForce = `扫频中 ${k}/${list.length} · PWM ${p}`;
    renderAll();
  };
  step();
  sweepTimer = setInterval(step, SWEEP_STEP_MS);
}

// ═══════════════════════════════════════ 04 拍频与频谱
function startBeat() {
  if (!state.power) { toast('电源是关的 —— 先打开电源'); return; }
  if (state.mode !== 'idle') { toast('摆轮还在摆动'); return; }
  state.mode = 'beat';
  state.simT = 0;
  state.driveAngle = 0;
  scopeData = [{ t: 0, th: 0 }];
  scopeRun = true;
  state.beatStart = performance.now();
  setT('scope-tag', `拍 · PWM ${state.pwm2}`);
  setT('scope-hint', '从静止起动，观察包络起伏…');
  // 40 s 模拟时间后自动停
  state.stopT = 40;
  const fb = beatFreq(state.pwm2, betaOf(ampOfVolt(state.u3)));
  setT('beat-val', fmt(fb, 4));
  setT('beatT-val', fmt(1 / fb, 2));
  rec.beat.push({ kind: 'beat', pwm: state.pwm2, beat: fb, beta: betaOf(ampOfVolt(state.u3)) });
  toast(`拍频 ${fmt(fb, 4)} Hz（周期 ${fmt(1 / fb, 2)} s）`);
  renderAll();
}

function doSpectrum() {
  if (scopeData.length < 200) { toast('数据太少 —— 先「采集 40 s」'); return; }
  // 用固定 0.02 s 重采样，保证 FFT 分辨率
  const t0 = scopeData[0].t;
  const dt = 0.02;
  const N = 2048;
  const ys = [];
  for (let i = 0; i < N; i++) {
    const t = t0 + i * dt;
    // 在原始采样里线性插值
    let j = 0;
    while (j < scopeData.length - 1 && scopeData[j + 1].t < t) j++;
    const a = scopeData[j], b = scopeData[Math.min(j + 1, scopeData.length - 1)];
    const w = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0;
    ys.push(rad(a.th + (b.th - a.th) * clamp(w, 0, 1)));
  }
  const sp = spectrum(ys, dt, { fMin: 0.3, fMax: 1.3, N });
  const fpk = peakFreq(sp);
  setT('j-spec', `峰值 ${fmt(fpk, 4)} Hz（固有 ${fmt(omega0() / TAU, 4)} Hz）`);
  // 双峰检测
  const peaks = [];
  for (let i = 1; i < sp.amp.length - 1; i++) {
    if (sp.amp[i] > sp.amp[i - 1] && sp.amp[i] > sp.amp[i + 1] && sp.amp[i] > 0.35) peaks.push(sp.f[i]);
  }
  chart5.setPoints(sp.f.map((f, i) => ({ x: f, y: sp.amp[i] })));
  chart5.opts.xMin = 0.3; chart5.opts.xMax = 1.3;
  chart5.opts.yMin = 0; chart5.opts.yMax = 1.05;
  chart5.opts.autoScale = false;
  chart5.render();
  $('[data-t="c5-empty"]').hidden = true;
  toast(peaks.length >= 2
    ? `双峰：${peaks.map((f) => fmt(f, 3)).join(' / ')} Hz`
    : `单峰：${fmt(fpk, 4)} Hz`);
  renderAll();
}

// ═══════════════════════════════════════ 渲染
function renderLive() {
  setT('rd-th', fmt(deg(state.theta), 1));
  setT('hud-th', fmt(Math.abs(deg(state.theta)), 1));
  setT('rd-i', fmt(currentNow(), 3));
  const f = state.exp === 'free' || state.exp === 'damp' ? NaN : freqOfPwm(state.exp === 'beat' ? state.pwm2 : state.pwm);
  setT('rd-f', Number.isFinite(f) ? fmt(f, 4) : '—');
  setT('hud-f', Number.isFinite(f) ? fmt(f, 4) : '—');
  // 当前振幅：用最近 1 个周期的峰值估计
  const amp = estimateAmp();
  setT('rd-amp', Number.isFinite(amp) ? fmt(amp, 1) : '—');
  if (state.exp === 'forced' && state.mode === 'forced') {
    state.jForce = `运行中 · PWM ${state.pwm} · 振幅约 ${fmt(amp, 1)}°`;
  }
  if (state.exp === 'beat') {
    setT('j-beat-run', state.mode === 'beat'
      ? `采集中 ${fmt(state.simT, 1)} s / 40 s`
      : (scopeData.length > 2 ? `已采集 ${fmt(state.simT, 1)} s` : '还没起动'));
  }
}

/** 用示波数据估当前振幅（一个周期内的极值） */
function estimateAmp() {
  if (scopeData.length < 10) return NaN;
  const w = state.exp === 'forced' ? omegaOfPwm(state.pwm) : omega0();
  const span = TAU / w;
  const tEnd = scopeData[scopeData.length - 1].t;
  let mx = 0;
  for (let i = scopeData.length - 1; i >= 0; i--) {
    if (tEnd - scopeData[i].t > span) break;
    mx = Math.max(mx, Math.abs(scopeData[i].th));
  }
  return mx;
}

function renderAll() {
  syncChartCards();
  syncEmptyHints();
  renderLive();
  renderTables();
  renderJudges();
  renderResults();
  renderCharts();
  renderLiveValues();
}

/** 空图提示：有数据就藏起来（各页签的图各自判断） */
/** 曲线卡按页签显隐（04 页只看 θ–t 与频谱） */
function syncChartCards() {
  for (const card of $$('[data-chart-card]')) {
    card.hidden = !card.dataset.chartCard.split(' ').includes(state.exp);
  }
}

function syncEmptyHints() {
  const e = state.exp;
  const has = {
    c1: { free: rec.free.length > 0, damp: rec.damp.length > 0, forced: rec.forced.length > 0, beat: false }[e],
    c2: { free: rec.free.length > 0, damp: rec.damp.length > 0, forced: rec.forced.length > 0, beat: false }[e],
    c3: e === 'forced' && rec.forced.length > 0,
    c4: scopeData.length > 2,
    c5: chart5.points.length > 0,
  };
  for (const k of ['c1', 'c2', 'c3', 'c4', 'c5']) {
    const el = $(`[data-t="${k}-empty"]`);
    if (el) el.hidden = !!has[k];
  }
}

function renderLiveValues() {
  setT('i-val', fmt(currentNow(), 3));
  setT('beta-val', fmt(betaNow(), 4));
  setT('u-val', fmt(state.u, 1));
  setT('i-val2', fmt(currentNow(), 3));
  setT('u-val2', fmt(state.u2, 1));
  setT('u-val3', fmt(state.u3, 1));
  setT('pwm-val', String(state.pwm));
  setT('pwm-val2', String(state.pwm2));
  setT('a0-val', fmt(state.a0, 1));
  setT('a0-val2', fmt(state.a0b, 1));
  setT('hud-exp', expName(state.exp));
  setT('j-count', `${rec[state.exp].length} 条`);
}

function renderTables() {
  const tb = $('[data-rows="main"]');
  if (!tb) return;
  for (const th of $$('[data-thead]')) th.hidden = th.dataset.thead !== state.exp;
  const rows = rec[state.exp];
  const note = {
    free: '每释放一次记一行。做满 10 组（30°~140°）后点「处理数据」。',
    damp: '电压 0~8 V 各测一次，作出 β–I 曲线。',
    forced: 'PWM 每档记一行；共振点附近建议 10 Hz 加密。',
    beat: '每起动一次记一行拍频。',
  }[state.exp];
  setT('table-note', note);

  if (!rows.length) {
    tb.innerHTML = '<tr><td class="empty" colspan="4">还没有数据</td></tr>';
    return;
  }
  tb.innerHTML = rows.map((r, i) => {
    if (state.exp === 'free') {
      return `<tr data-i="${i}"><td>${fmt(r.A0, 0)}</td><td>${fmt(r.t, 2)}</td><td>${fmt(r.An, 1)}</td><td><b>${fmt(r.beta, 4)}</b></td></tr>`;
    }
    if (state.exp === 'damp') {
      return `<tr data-i="${i}"><td>${fmt(r.U, 0)}</td><td>${fmt(r.I, 3)}</td><td>${fmt(r.An, 1)}</td><td><b>${fmt(r.beta, 4)}</b></td></tr>`;
    }
    if (state.exp === 'forced') {
      return `<tr data-i="${i}"><td>${r.pwm}</td><td>${fmt(r.ratio, 4)}</td><td><b>${fmt(r.A, 1)}</b></td><td>${fmt(r.phi, 0)}</td></tr>`;
    }
    return `<tr data-i="${i}"><td>${r.pwm}</td><td><b>${fmt(r.beat, 4)}</b></td><td>—</td><td>—</td></tr>`;
  }).join('');
}

function renderJudges() {
  const jf = $('[data-t-judge="j-free"]');
  if (jf) jf.textContent = state.power ? '线圈未通电 · 电机停转' : '电源已关闭';
  const jr = $('[data-t-judge="j-run"]');
  if (jr) jr.textContent = state.mode === 'releasing' ? `摆动中 · ${fmt(state.simT, 1)} s` : '等待释放';
  const jr2 = $('[data-t-judge="j-run2"]');
  if (jr2) jr2.textContent = state.mode === 'releasing' ? `摆动中 · ${fmt(state.simT, 1)} s` : '等待释放';
  const jf2 = $('[data-t-judge="j-force"]');
  if (jf2) jf2.textContent = state.jForce || '还没测';
}

function renderResults() {
  const box = $('[data-t="r-main"]');
  const label = $('[data-t="rb-label"]');
  const sub = $('[data-t="r-sub"]');
  if (state.exp === 'free') {
    label.textContent = '阻尼系数 β₀（平均）';
    if (!rec.free.length) { box.textContent = '—'; sub.textContent = '测完后点「处理数据」'; return; }
    const ss = stats(rec.free.map((r) => r.beta));
    box.textContent = `${fmt(ss.mean, 4)} s⁻¹`;
    sub.textContent = `${rec.free.length} 组 · 标准差 ${fmt(ss.sd, 4)} · 理论 ${fmt(INSTR.beta0, 4)}`;
    return;
  }
  if (state.exp === 'damp') {
    // ★★ 抛物线：β = β0 + kβ·I² → 对 **I²** 做线性拟合（x = I²），斜率就是 kβ
    label.textContent = '阻尼系数 k_β（β = β₀ + k_β·I²）';
    if (rec.damp.length < 2) { box.textContent = '—'; sub.textContent = '至少测 2 组电压'; return; }
    const f = linfit(rec.damp.map((r) => ({ x: r.I * r.I, y: r.beta })));
    box.textContent = f ? `${fmt(f.b, 4)} s⁻¹/A²` : '—';
    sub.textContent = f ? `截距 ${fmt(f.a, 4)}（≈β₀） · r² ${fmt(f.r2, 4)}` : '—';
    return;
  }
  if (state.exp === 'forced') {
    label.textContent = '共振频率（实测峰位）';
    if (rec.forced.length < 3) { box.textContent = '—'; sub.textContent = '至少测 3 个频率'; return; }
    let kmax = 0;
    for (let i = 1; i < rec.forced.length; i++) if (rec.forced[i].A > rec.forced[kmax].A) kmax = i;
    const pk = rec.forced[kmax];
    const th = reference();
    box.textContent = `ω/ω₀ = ${fmt(pk.ratio, 4)}`;
    sub.textContent = `A = ${fmt(pk.A, 1)}° （PWM ${pk.pwm}） · 理论 ${fmt(th.omegaRes / omega0(), 4)}`;
    return;
  }
  label.textContent = '拍频（|ω − ω_d| / 2π）';
  if (!rec.beat.length) { box.textContent = '—'; sub.textContent = '起动后自动给出'; return; }
  const b = rec.beat[rec.beat.length - 1];
  box.textContent = `${fmt(b.beat, 4)} Hz`;
  sub.textContent = `PWM ${b.pwm} · 拍周期 ${fmt(1 / b.beat, 2)} s`;
}

// ═══════════════════════════════════════ 曲线
function renderCharts() {
  const e = state.exp;

  // ★★ 图下的数据列表（U/I/β）**只在 02 阻尼振动显示**，别的项目一律清空
  //   （它挂在 c1 卡里，c1 卡在 free/damp/forced 都会显示 → 不清就会残留上一轮的数据）
  const dampList = $('[data-t="damp-list"]');
  if (dampList) {
    if (e === 'damp') {
      if (!rec.damp.length) {
        dampList.innerHTML = '<span class="mnote">还没有数据 —— 测完一组会在这里列出 U、I、β。</span>';
      } else {
        const rows = rec.damp.map((r) =>
          `<tr><td>${fmt(r.U, 1)}</td><td>${fmt(r.I, 3)}</td><td>${fmt(r.beta, 4)}</td></tr>`).join('');
        dampList.innerHTML = `<table class="dtable compact"><thead><tr><th>U/V</th><th>I/A</th><th>β/s⁻¹</th></tr></thead><tbody>${rows}</tbody></table>`;
      }
    } else {
      dampList.innerHTML = '';
    }
  }

  // ★ 轴标签随页签换（1 号图在三个页签里画的是三种不同的关系）
  const AX = {
    free:   { c1: ['A₀ / °', 'β / s⁻¹'], c2: ['A₀ / °', 'β / s⁻¹'] },
    damp:   { c1: ['I / A', 'β / s⁻¹'], c2: ['U / V', 'β / s⁻¹'] },
    forced: { c1: ['ω / ω₀', 'A / °'], c2: ['ω / ω₀', 'φ / °'] },
    beat:   { c1: ['A₀ / °', 'β / s⁻¹'], c2: ['I / A', 'β / s⁻¹'] },
  }[e] || {};
  if (AX.c1) { chart1.opts.xLabel = AX.c1[0]; chart1.opts.yLabel = AX.c1[1]; }
  if (AX.c2) { chart2.opts.xLabel = AX.c2[0]; chart2.opts.yLabel = AX.c2[1]; chart1.opts.yTickFormat = (v) => v.toFixed(3);
               chart2.opts.yTickFormat = (v) => v.toFixed(3); }
  chart1.opts.xTickFormat = (v) => v.toFixed(2);
  chart2.opts.xTickFormat = (v) => v.toFixed(2);

  // ── c1：β – A₀（自由振动）
  if (e === 'free') {
    setT('ch1-title', 'β – 初始振幅 A₀');
    setT('c1-note', '自由振动下 β 应与初始振幅无关 —— 若明显散开，说明阻尼不是线性模型能描述的。');
    setT('ch2-title', 'β – 初始振幅（同 c1）');
    setT('c2-note', '这一页只看 c1/c2 的 β 一致性。');
    chart1.setPoints(rec.free.map((r) => ({ x: r.A0, y: r.beta })));
    chart1.opts.xMin = 20; chart1.opts.xMax = 150; chart1.opts.autoScale = false;
    chart1.opts.yMin = 0; chart1.opts.yMax = Math.max(0.06, ...rec.free.map((r) => r.beta * 1.4));
    chart1.render();
    chart1.setCurve((x) => stats(rec.free.map((r) => r.beta)).mean, 'amber', [5, 4]);
    chart2.setPoints([]);
    chart2.setCurve(null);      // ★ 清掉上个实验残留的曲线（比如 forced 的相频曲线）
    chart2.render();
    $('[data-t="c1-empty"]').hidden = rec.free.length > 0;
    $('[data-t="c2-empty"]').hidden = true;
  }

  // ── c2：β – I（阻尼振动）★ 抛物线 β = β0 + kβ·I²
  if (e === 'damp') {
    setT('ch1-title', 'β – 阻尼电流 I（抛物线）');
    setT('c1-note', '点：实测；虚线：β = β₀ + k_β·I² 拟合。电磁阻尼 ∝ B² ∝ I²，所以是抛物线。');
    setT('ch2-title', 'β – 阻尼电压 U');
    setT('c2-note', 'U ∝ I（R ≈ 13.3 Ω），所以 β–U 也是抛物线。');
    const pts = rec.damp.map((r) => ({ x: r.I, y: r.beta }));
    chart1.setPoints(pts);
    // ★ 拟合：对 I² 做线性 → 得到 a（β₀）、b（kβ）；曲线画成 a + b·I²
    const f2 = pts.length >= 2 ? linfit(pts.map((p) => ({ x: p.x * p.x, y: p.y }))) : null;
    if (f2) chart1.setCurve((x) => f2.a + f2.b * x * x, 'amber', [5, 4]);
    else chart1.setCurve(null);
    chart1.opts.autoScale = true;
    chart1.render();
    chart2.setPoints(pts.map((r, i) => ({ x: rec.damp[i].U, y: r.y })));
    chart2.opts.autoScale = true;
    chart2.render();
    $('[data-t="c1-empty"]').hidden = rec.damp.length > 0;
    $('[data-t="c2-empty"]').hidden = rec.damp.length > 0;
  }

  // ── c3：幅频 / 相频（受迫振动）
  if (e === 'forced') {
    setT('ch1-title', '幅频特性');
    setT('c1-note', '横轴 ω/ω₀，纵轴振幅 A。峰值位置略小于 1（ω_res = √(ω₀²−2β²)）。');
    setT('ch2-title', '相频特性');
    setT('c2-note', 'ω/ω₀ = 1 时 φ 正好 90°，与阻尼大小无关。');
    const rows = [...rec.forced].sort((a, b) => a.ratio - b.ratio);
    // 理论曲线（用当前阻尼电压）
    const b = betaOf(ampOfVolt(state.u2));
    const w0 = omega0();
    const cur = rows.map((r) => ({ x: r.ratio, y: r.A }));
    chart1.setPoints(cur);
    chart1.opts.autoScale = false;
    chart1.opts.xMin = 0.68; chart1.opts.xMax = 1.10;
    chart1.opts.yMin = 0; chart1.opts.yMax = Math.max(30, ...cur.map((p) => p.y * 1.15));
    chart1.setCurve((x) => steadyState(x * w0, b).Adeg, 'amber', [5, 4]);
    chart1.render();

    chart2.setPoints(rows.map((r) => ({ x: r.ratio, y: r.phi })));
    chart2.opts.autoScale = false;
    chart2.opts.xMin = 0.68; chart2.opts.xMax = 1.10;
    chart2.opts.yMin = 0; chart2.opts.yMax = 180;
    chart2.setCurve((x) => deg(steadyState(x * w0, b).phiRad), 'violet', [5, 4]);
    chart2.render();

    // c3：把幅频与相频**归一化**叠在一张图上（A/A_max 与 φ/180），共用 0~1 纵轴
    const ratioArr = [];
    for (let i = 0; i <= 80; i++) ratioArr.push(0.68 + (1.10 - 0.68) * i / 80);
    const Amax = Math.max(1e-6, ampRes(b));
    chart3.setPoints([]);
    chart3.setCurve(null);
    chart3.setExtraSeries([
      { points: ratioArr.map((x) => ({ x, y: steadyState(x * w0, b).Adeg / Amax })), color: 'cyan', width: 2.0, dash: [] },
      { points: ratioArr.map((x) => ({ x, y: Math.abs(deg(steadyState(x * w0, b).phiRad)) / 180 })), color: 'violet', width: 1.8, dash: [5, 3] },
      // 实测点也归一化画上去，方便对照
      ...(cur.length ? [{ points: cur.map((p) => ({ x: p.x, y: p.y / Amax })), color: 'mint', line: false, dots: true, dotR: 2.8 }] : []),
    ]);
    chart3.opts.autoScale = false;
    chart3.opts.xMin = 0.68; chart3.opts.xMax = 1.10;
    chart3.opts.yMin = 0; chart3.opts.yMax = 1.08;
    chart3.opts.yLabel = '归一化';
    chart3.render();
    $('[data-t="c3-empty"]').hidden = true;
  }

  // ── c4：θ–t（04）
  if (e === 'beat') {
    // ★ 画**起动后头 14 s**这一段：拍最明显的地方就在这里（瞬态还没衰减完）。
    //   40 s 全塞进 300 px 会变成一根根竖条；画末尾则瞬态已消失、包络是平的。
    const win = 14;
    const pts = scopeData.filter((p) => p.t <= win).map((p) => ({ x: p.t, y: p.th }));
    chart4.setPoints(pts);
    chart4.opts.autoScale = false;
    chart4.opts.xMin = 0;
    chart4.opts.xMax = win;
    let amax = 10;
    for (const p of pts) amax = Math.max(amax, Math.abs(p.y));
    chart4.opts.yMin = -amax * 1.1;
    chart4.opts.yMax = amax * 1.1;
    // y 轴从负到正（振动曲线必须过零线）
    chart4.render();
    $('[data-t="c4-empty"]').hidden = pts.length > 0;
  }
}

// ═══════════════════════════════════════ 示波窗绘制
function drawScope() {
  const cv = scopeCv;
  if (!cv) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = cv.clientWidth || 300, h = cv.clientHeight || 128;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
  }
  const c = scopeCtx;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, w, h);

  const light = theme.name === 'light';
  const col = {
    grid: light ? 'rgba(10,127,163,0.12)' : 'rgba(53,214,255,0.10)',
    axis: light ? '#c2d2de' : '#1f3441',
    line: light ? '#a5691a' : '#ffd166',
    zero: light ? 'rgba(10,127,163,0.35)' : 'rgba(53,214,255,0.30)',
    txt: light ? '#5d7385' : '#6b8899',
  };

  const padT = 8, padB = 14, padL = 26, padR = 8;
  const iw = w - padL - padR, ih = h - padT - padB;
  const midY = padT + ih / 2;

  // 网格
  c.strokeStyle = col.grid;
  c.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = padT + (ih * i) / 4;
    c.beginPath(); c.moveTo(padL, y); c.lineTo(padL + iw, y); c.stroke();
  }
  for (let i = 0; i <= 4; i++) {
    const x = padL + (iw * i) / 4;
    c.beginPath(); c.moveTo(x, padT); c.lineTo(x, padT + ih); c.stroke();
  }
  // 零线
  c.strokeStyle = col.zero;
  c.setLineDash([3, 3]);
  c.beginPath(); c.moveTo(padL, midY); c.lineTo(padL + iw, midY); c.stroke();
  c.setLineDash([]);

  // 纵轴标尺：±A 范围
  let amax = 10;
  for (const p of scopeData) amax = Math.max(amax, Math.abs(p.th));
  amax = Math.ceil(amax / 10) * 10;
  c.fillStyle = col.txt;
  c.font = '9px "JetBrains Mono", Consolas, monospace';
  c.textAlign = 'right';
  c.textBaseline = 'middle';
  c.fillText(`${amax}°`, padL - 3, padT + 4);
  c.fillText('0', padL - 3, midY);
  c.fillText(`−${amax}`, padL - 3, padT + ih - 4);
  c.textAlign = 'left';

  if (scopeData.length < 2)  { return; }
  const t0 = scopeData[0].t, t1 = scopeData[scopeData.length - 1].t;
  const span = Math.max(2, t1 - t0);
  const X = (t) => padL + ((t - t0) / span) * iw;
  const Y = (v) => midY - (v / amax) * (ih / 2);

  // 时间标签
  c.fillStyle = col.txt;
  c.textAlign = 'right';
  c.fillText(`${span.toFixed(1)} s`, padL + iw, h - 3);
  c.textAlign = 'left';
  c.fillText('0', padL, h - 3);

  // 曲线
  c.strokeStyle = col.line;
  c.lineWidth = 1.5;
  c.beginPath();
  for (let i = 0; i < scopeData.length; i++) {
    const p = scopeData[i];
    const x = X(p.t), y = Y(p.th);
    if (i === 0) c.moveTo(x, y); else c.lineTo(x, y);
  }
  c.stroke();
}

// ═══════════════════════════════════════ 交互绑定
function bind() {
  // 页签
  $$('[data-exp]').forEach((b) => b.addEventListener('click', () => setExp(b.dataset.exp)));

  // 滑杆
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
  sl('[data-slider="a0"]', 'a0');
  sl('[data-slider="a0b"]', 'a0b');
  sl('[data-slider="u"]', 'u', () => { if (state.mode !== 'idle') stopMotion(); });
  sl('[data-slider="u2"]', 'u2', () => { if (state.mode === 'forced') { /* 稳态重算 */ } });
  sl('[data-slider="pwm"]', 'pwm', () => { if (state.mode === 'forced') restartForced(); });
  sl('[data-slider="pwm2"]', 'pwm2');
  sl('[data-slider="u3"]', 'u3');

  // 动作
  const act = (name, fn) => $$(`[data-action="${name}"]`).forEach((b) => b.addEventListener('click', fn));
  act('power', () => {
    state.power = !state.power;
    if (!state.power) stopMotion();
    for (const b of $$('[data-action="power"]')) b.textContent = state.power ? '关闭电源' : '打开电源';
    toast(state.power ? '电源已打开' : '电源已关闭');
    renderAll();
  });
  act('zero', () => {
    stopMotion();
    state.theta = 0;
    toast('摆轮已回到平衡位置');
    renderAll();
  });
  act('release', () => startRelease(state.a0));
  act('release2', () => startRelease(state.a0b));
  act('force', () => {
    if (state.mode === 'forced') measureForce();
    else { startForced(); toast('等待振幅稳定…'); }
  });
  act('sweep', autoSweep);
  act('beat', startBeat);
  // ★ 停止（受迫）：电机停转、摆轮归零、恢复初始状态
  act('stopForced', () => {
    stopMotion();
    state.theta = 0;
    state.settled = false;
    state.driveAngle = 0;
    scopeData = [];
    scopeRun = false;
    setT('scope-hint', '已停止 —— 电机停转，摆轮回到平衡位置');
    const jf = $('[data-t-judge="j-force"]');
    if (jf) jf.textContent = '已停止';
    bench.update({ theta: 0, running: false, mode: 'idle', pwm: state.pwm, current: currentNow(), power: state.power, driveAngle: 0 });
    renderAll();
    drawScope();
    toast('已停止 —— 电机停转，摆轮回到平衡位置');
  });
  // ★ 停止/重置（拍频）：停采集、电机停转、摆轮归零
  act('stopBeat', () => {
    stopMotion();
    state.theta = 0;
    state.driveAngle = 0;
    scopeData = [];
    scopeRun = false;
    setT('scope-hint', '已停止 —— 电机停转，摆轮回到平衡位置');
    setT('j-beat-run', '已停止');
    bench.update({ theta: 0, running: false, mode: 'idle', pwm: state.pwm2, current: currentNow(), power: state.power, driveAngle: 0 });
    renderAll();
    drawScope();
    toast('已停止 —— 电机停转，摆轮回到平衡位置');
  });
  act('spectrum', doSpectrum);
  act('compute', () => {
    renderResults();
    toast('已按记录重算 —— 结果见下方「结果」框');
    // 顺手切到曲线页，让用户看到图
    setTab('curve');
  });
  act('clear', () => {
    rec[state.exp].length = 0;
    if (state.exp === 'beat') { scopeData = []; scopeRun = false; }
    toast('本表已清空');
    renderAll();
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
    drawScope();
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

function stopMotion() {
  state.mode = 'idle';
  state.simT = 0;
  scopeRun = false;
  if (sweepTimer) { clearInterval(sweepTimer); sweepTimer = 0; }
}
function restartForced() {
  state.mode = 'idle';
  state.simT = 0;
  setTimeout(() => { startForced(); }, 30);
}

/** 电源按钮文字 + 显隐同步：自由振动下不需要电源，把按钮藏起来 */
function syncPowerUI() {
  const isFree = state.exp === 'free';
  for (const b of $$('[data-action="power"]')) {
    b.textContent = state.power ? '关闭电源' : '打开电源';
    // 自由振动：电源按钮隐藏（不需要通电）
    b.style.display = isFree ? 'none' : '';
  }
}

function setExp(name) {
  if (state.exp === name) return;
  stopMotion();
  state.exp = name;
  state.theta = 0;
  // ★★ 自由振动（01）**不需要电源**：线圈断电、电机停转 —— 进入即强制关电。
  //   其他实验默认保持电源开（阻尼/受迫/拍频都要用电）。
  if (name === 'free') {
    state.power = false;
  } else if (!state.power) {
    state.power = true;
  }
  syncPowerUI();
  scopeData = [];
  scopeRun = false;
  $$('[data-exp]').forEach((b) => b.classList.toggle('is-active', b.dataset.exp === name));
  $$('[data-exp-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.expPane === name));
  const titles = { free: '自由振动', damp: '阻尼振动', forced: '受迫振动', beat: '拍频与频谱' };
  setT('ctrl-title', titles[name]);
  const tag = $('[data-hud-tag]');
  if (tag) tag.textContent = `实验 0${['free', 'damp', 'forced', 'beat'].indexOf(name) + 1} · ${titles[name]}`;
  setT('scope-hint', name === 'beat' ? '点「从静止起动」开始采集' : '释放摆轮后开始记录');
  setT('scope-tag', titles[name]);
  renderAll();
  drawScope();
}

function setTab(name) {
  $$('[data-tab]').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === name));
  $$('[data-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.pane === name));
  // 画布尺寸变化后重画
  setTimeout(() => {
    for (const ch of [chart1, chart2, chart3, chart4, chart5]) ch.refresh();
    renderCharts();
    drawScope();
  }, 60);
}

// ═══════════════════════════════════════ 初始化
function init() {
  applyTokens(savedTheme());
  document.documentElement.setAttribute('data-theme', theme.name);
  setT('theme-label', theme.name === 'dark' ? '浅色主题' : '深色主题');
  bench.applyTheme();

  // 顶栏参数
  const th = reference();
  setT('r-T0', fmt(INSTR.T0, 3));
  setT('r-f0', fmt(omega0() / TAU, 4));
  setT('r-b0', fmt(INSTR.beta0, 3));

  bind();
  setExp('free');
  syncPowerUI();      // ★ 初始就是 free → setExp 提前 return 了，这里补一次（隐藏电源按钮）
  renderAll();
  drawScope();
  requestAnimationFrame(tick);

  // 开屏说明（截图时加 ?skipintro 跳过）
  if (!/[?&]skipintro/.test(location.search)) {
    setTimeout(() => { const h = $('[data-help]'); if (h) h.hidden = false; }, 260);
  }

  // 截图/联调用：?view=wheel&focus=x,y,z:tx,ty,tz 直接摆相机（不影响正常使用）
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
