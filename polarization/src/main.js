/**
 * 偏振光的研究 —— 主控制器
 * 串联：光学引擎 → 3D 光学平台 → 偏振态视图 → 数据面板 → 测量实验
 */
import {
  malus, brewsterAngle, refractiveIndexFromBrewster, fresnel,
  reflectedPolarizationDegree,
  reflectedThroughPolarizer, findExtinctionAngle,
  waveplateJones, analyzerIntensity, analyzerScan, polarizationEllipse,
  ellipseTraceFn, deg, rad, normDeg, fmt, PI, TAU,
} from './core/optics.js';
import { PolarBench } from './scene/bench.js';
import { PolarView } from './ui/ellipse.js';
import { MiniChart, linearFit } from './ui/chart.js';
import { theme, applyTokens, savedTheme, saveTheme } from './ui/theme.js';

// ═══════════════════════════════════════════ 状态
const state = {
  exp: 'malus',
  malusTheta: 0,      // °
  brewTheta: 35,      // °  玻璃转台转角（= 入射角 θᵢ）
  brewN: 1.5,
  brewAlpha: 50,      // °  起偏器方位角（相对入射面；0 = p 偏振）
  brewScreen: 2.0,    // m  白屏到玻璃转轴的距离
  wpAlpha: 0,         // °
  wpBeta: 0,          // °
  wpGamma: 90,        // °
  showEField: true,
  showGrid: true,
};

const DEFAULTS = { ...state };

const EXP_META = {
  malus: { title: '实验 01 · 马吕斯定律', ctrl: '参数控制台' },
  brewster: { title: '实验 02 · 布儒斯特角测折射率', ctrl: '参数控制台' },
  waveplate: { title: '实验 03 · 椭圆偏振与圆偏振', ctrl: '参数控制台' },
};

// ═══════════════════════════════════════════ DOM
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ═══════════════════════════════════════════ 模块实例
const bench = new PolarBench($('#stage'));
const polarView = new PolarView($('[data-polar-view]'));

const charts = {
  malusCurve: new MiniChart($('[data-chart="malusCurve"]'), {
    xLabel: 'θ / °', yLabel: 'I / I₀',
    xTickFormat: (v) => v.toFixed(0),
    yTickFormat: (v) => v.toFixed(2),
    xMin: 0, xMax: 360, yMin: 0, yMax: 1.05,
    color: 'cyan',
  }),
  malusLinear: new MiniChart($('[data-chart="malusLinear"]'), {
    xLabel: 'cos²θ', yLabel: 'I / I₀',
    xTickFormat: (v) => v.toFixed(2),
    yTickFormat: (v) => v.toFixed(2),
    xMin: 0, xMax: 1, yMin: 0, yMax: 1.05,
    color: 'cyan',
  }),
  brewsterCurve: new MiniChart($('[data-chart="brewsterCurve"]'), {
    xLabel: 'θᵢ / °', yLabel: 'I / I₀',
    xTickFormat: (v) => v.toFixed(0),
    yTickFormat: (v) => v.toFixed(3),
    xMin: 0, xMax: 90, yMin: 0, yMax: 1,
    color: 'red',
  }),
  wpCurve: new MiniChart($('[data-chart="wpCurve"]'), {
    xLabel: 'β / °', yLabel: 'I / I₀',
    xTickFormat: (v) => v.toFixed(0),
    yTickFormat: (v) => v.toFixed(2),
    xMin: 0, xMax: 360, yMin: 0, yMax: 1,
    color: 'violet',
  }),
};

// ═══════════════════════════════════════════ 状态栏
function setStatus(text, kind = 'ok') {
  const chip = $('[data-status]');
  $('[data-status-text]').textContent = text;
  chip.classList.toggle('is-busy', kind === 'busy');
  chip.classList.toggle('is-off', kind === 'off');
}

// ═══════════════════════════════════════════ HUD
function renderHud(items) {
  $('[data-hud]').innerHTML = items.map((it) => `
    <div class="hud-item ${it.cls || ''}">
      <span>${it.label}</span>
      <div><b>${it.value}</b>${it.unit ? `<i>${it.unit}</i>` : ''}</div>
    </div>
  `).join('');
}

// ═══════════════════════════════════════════ 写表助手
function setT(name, val) {
  const el = $(`[data-t="${name}"]`);
  if (el) el.textContent = val;
}

// ═══════════════════════════════════════════ 计算：三个实验
// ───────────────────────────── 01 马吕斯
function computeMalus() {
  const theta = rad(state.malusTheta);
  const I = malus(theta);
  const cosT = Math.cos(theta);
  const jones = { x: { re: 1, im: 0 }, y: { re: 0, im: 0 } };
  const ell = polarizationEllipse(jones);

  return {
    bench: {
      polarizerAngle: 0,
      analyzerAngle: theta,
      intensity: [1, 0.5, 0.5, 0.5 * I],
      jones,
      polarizationKind: 'linear',
      showEField: state.showEField,
    },
    polar: {
      mode: 'malus',
      polarizerAngle: 0,
      analyzerAngle: theta,
      traceFn: ellipseTraceFn(jones),
      ellipse: ell,
    },
    badge: '线偏振',
    hud: [
      { label: '检偏器角度 θ', value: fmt(state.malusTheta, 1), unit: '°', cls: 'amber' },
      { label: 'cos²θ', value: fmt(I, 4) },
      { label: '透过率 I / I₀', value: fmt(I * 100, 2), unit: '%', cls: 'accent' },
      { label: '相对强度', value: fmt(I, 4) },
      { label: '偏振态', value: '线偏振' },
    ],
    tag: `${fmt(state.malusTheta, 1)}°`,
    data: () => {
      setT('m-theta', fmt(state.malusTheta, 1));
      setT('m-cos', fmt(cosT, 6));
      setT('m-cos2', fmt(I, 6));
      setT('m-I', fmt(I, 6));
      setT('m-dev', '0.000');
    },
  };
}

// ───────────────────────────── 02 布儒斯特（导轨 + 白屏）
function computeBrewster() {
  const ti = rad(state.brewTheta);
  const alpha = rad(state.brewAlpha);
  const f = fresnel(ti, 1, state.brewN);
  const r = reflectedThroughPolarizer(ti, 1, state.brewN, alpha);
  const P = reflectedPolarizationDegree(ti, 1, state.brewN);
  const thetaB = brewsterAngle(1, state.brewN);
  const thetaBDeg = deg(thetaB);

  const extinct = r.I < 1e-3;
  const nearB = Math.abs(state.brewTheta - thetaBDeg) < 0.5;

  return {
    bench: {
      thetaI: ti,
      thetaT: r.thetaT,
      Rs: r.Rs,
      Rp: r.Rp,
      n1: 1,
      n2: state.brewN,
      brewAlpha: alpha,
      screenDist: state.brewScreen,
      reflectI: r.I,
    },
    polar: {
      mode: 'brewster',
      Rp: r.Rp,
      Rs: r.Rs,
      alpha,
      I: r.I,
      degree: P,
      thetaI: state.brewTheta,
      thetaB: thetaBDeg,
    },
    badge: extinct ? '反射光消光'
      : (nearB ? '接近消光' : (P > 0.999 ? '完全线偏振' : '部分偏振')),
    hud: [
      { label: '转台转角 θᵢ', value: fmt(state.brewTheta, 1), unit: '°', cls: 'accent' },
      { label: '起偏器方位 α', value: fmt(state.brewAlpha, 1), unit: '°', cls: 'amber' },
      { label: '折射角 θₜ', value: fmt(deg(r.thetaT), 1), unit: '°' },
      { label: 'R_s', value: fmt(r.Rs, 4), unit: '', cls: 'violet' },
      { label: 'R_p', value: fmt(r.Rp, 4), unit: '', cls: 'mint' },
      { label: '白屏光强 I / I₀', value: fmt(r.I, 4), cls: extinct ? 'mint' : 'amber' },
    ],
    tag: `θᵢ = ${fmt(state.brewTheta, 1)}°　α = ${fmt(state.brewAlpha, 1)}°`,
    data: () => {
      setT('b-ti', fmt(state.brewTheta, 2));
      setT('b-alpha', fmt(state.brewAlpha, 1));
      setT('b-tt', isFinite(r.thetaT) ? fmt(deg(r.thetaT), 2) : '—');
      setT('b-sum', isFinite(r.thetaT) ? fmt(state.brewTheta + deg(r.thetaT), 2) : '—');
      setT('b-rs', fmt(r.Rs, 5));
      setT('b-rp', fmt(r.Rp, 5));
      setT('b-deg', fmt(P * 100, 2));
      setT('b-vis', fmt(r.I, 5));
      setT('b-thetaB', fmt(thetaBDeg, 2));
      setT('b-ntrue', fmt(state.brewN, 3));
      const el = $('[data-t="b-ext"]');
      if (el) {
        el.textContent = extinct ? '已消光 ✓' : (r.I < 0.02 ? '接近消光' : '未消光');
        el.parentElement.parentElement.classList.toggle('emph', extinct);
      }
    },
  };
}

// ───────────────────────────── 03 波片
function computeWaveplate() {
  const alpha = rad(state.wpAlpha);
  const gamma = rad(state.wpGamma);
  const beta = rad(state.wpBeta);

  const jones = waveplateJones(alpha, gamma);
  const ell = polarizationEllipse(jones);
  const scan = analyzerScan(jones, 1800);
  const I = analyzerIntensity(jones, beta);

  const ratio = scan.Imin > 1e-9 ? scan.Imax / scan.Imin : Infinity;
  const kindCN = ell.kind === 'circular' ? '圆偏振'
    : ell.kind === 'linear' ? '线偏振' : '椭圆偏振';

  return {
    bench: {
      polarizerAngle: 0,
      qwpAngle: alpha,
      analyzerAngle: beta,
      intensity: [1, 0.5, 0.5, 0.5 * I],
      jones,
      polarizationKind: ell.kind,
      showEField: state.showEField,
    },
    polar: {
      mode: 'waveplate',
      polarizerAngle: 0,
      qwpAngle: alpha,
      analyzerAngle: beta,
      traceFn: ellipseTraceFn(jones),
      ellipse: ell,
    },
    badge: kindCN,
    hud: [
      { label: '快轴角 α', value: fmt(state.wpAlpha, 1), unit: '°', cls: 'violet' },
      { label: '检偏器 β', value: fmt(state.wpBeta, 1), unit: '°', cls: 'amber' },
      { label: '偏振态', value: kindCN, cls: 'mint' },
      { label: '椭圆率 b/a', value: fmt(ell.ellipticity, 4) },
      { label: 'I / I₀', value: fmt(I, 4), cls: 'accent' },
      { label: '旋向', value: ell.handedness === 'linear' ? '—' : ell.handednessCN },
    ],
    tag: `α = ${fmt(state.wpAlpha, 1)}°　β = ${fmt(state.wpBeta, 1)}°`,
    data: () => {
      setT('w-alpha', fmt(state.wpAlpha, 2));
      setT('w-gamma', fmt(state.wpGamma, 1));
      setT('w-a', fmt(ell.a, 5));
      setT('w-b', fmt(ell.b, 5));
      setT('w-psi', fmt(normDeg(deg(ell.psi)), 2));
      setT('w-ecc', fmt(ell.ellipticity, 5));
      setT('w-hand', ell.kind === 'linear' ? '—' : `${ell.handednessCN}（迎着光看${ell.handednessArrow}）`);
      setT('w-s1', fmt(ell.S1 / ell.S0, 5));
      setT('w-s2', fmt(ell.S2 / ell.S0, 5));
      setT('w-s3', fmt(ell.S3 / ell.S0, 5));
      setT('w-imax', `${fmt(scan.Imax, 4)} @ ${fmt(normDeg(deg(scan.betaMax)), 1)}°`);
      setT('w-imin', `${fmt(scan.Imin, 4)} @ ${fmt(normDeg(deg(scan.betaMin)), 1)}°`);
      setT('w-ratio', isFinite(ratio) ? fmt(ratio, 3) : '∞');
      const badge = $('[data-badge-kind]');
      if (badge) badge.textContent = kindCN;
    },
  };
}

// ═══════════════════════════════════════════ 统一刷新
function recompute() {
  let spec;
  if (state.exp === 'malus') spec = computeMalus();
  else if (state.exp === 'brewster') spec = computeBrewster();
  else spec = computeWaveplate();

  bench.update(spec.bench);
  polarView.setState(spec.polar);

  renderHud(spec.hud);
  $('[data-hud-tag]').textContent = EXP_META[state.exp].title;
  $('[data-hud-state]').textContent = spec.tag;
  $('[data-polar-badge]').textContent = spec.badge;

  spec.data?.();
  updateControlLabels();
}

/** 同步滑杆旁的数值显示 */
function updateControlLabels() {
  $('[data-val="malusTheta"]').textContent = fmt(state.malusTheta, 1);
  $('[data-val="brewTheta"]').textContent = fmt(state.brewTheta, 1);
  $('[data-val="brewN"]').textContent = fmt(state.brewN, 3);
  $('[data-val="brewAlpha"]').textContent = fmt(state.brewAlpha, 1);
  $('[data-val="brewScreen"]').textContent = fmt(state.brewScreen, 2);
  $('[data-val="wpAlpha"]').textContent = fmt(state.wpAlpha, 1);
  $('[data-val="wpBeta"]').textContent = fmt(state.wpBeta, 1);
  $('[data-val="wpGamma"]').textContent = fmt(state.wpGamma, 0);
}

// ═══════════════════════════════════════════ 滑杆绑定
function bindSliders() {
  const map = {
    malusTheta: (v) => { state.malusTheta = v; },
    brewTheta: (v) => { state.brewTheta = v; },
    brewN: (v) => { state.brewN = v; },
    brewAlpha: (v) => { state.brewAlpha = v; },
    brewScreen: (v) => { state.brewScreen = v; },
    wpAlpha: (v) => { state.wpAlpha = v; },
    wpBeta: (v) => { state.wpBeta = v; },
    wpGamma: (v) => { state.wpGamma = v; },
  };
  for (const [k, apply] of Object.entries(map)) {
    const el = $(`[data-slider="${k}"]`);
    if (!el) continue;
    el.addEventListener('input', () => { apply(parseFloat(el.value)); recompute(); });
  }
}

// ═══════════════════════════════════════════ 实验切换
function bindExpSwitch() {
  $('[data-exp-switch]').addEventListener('click', (e) => {
    const b = e.target.closest('[data-exp]');
    if (!b) return;
    switchExp(b.dataset.exp);
  });
}

function switchExp(exp) {
  state.exp = exp;

  $$('.exp-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.exp === exp));
  $$('[data-exp-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.expPane === exp));

  bench.setMode(exp);
  if (exp === 'brewster') bench.setView('brewster');
  else bench.setView('iso');

  $('[data-ctrl-title]').textContent = EXP_META[exp].ctrl;

  // 清空上一实验的测量结果
  Object.values(charts).forEach((c) => c.clear());
  $$('[data-fit]').forEach((el) => { el.innerHTML = '<span>当前状态：未开始测量</span>'; });

  recompute();
  setStatus('已切换实验', 'ok');
  setTimeout(() => setStatus('系统就绪'), 1200);
}

// ═══════════════════════════════════════════ 视角 / 显示 / 预设
function bindViews() {
  $$('[data-view-btns]').forEach((wrap) => {
    wrap.addEventListener('click', (e) => {
      const b = e.target.closest('[data-view]');
      if (!b) return;
      $$('[data-view]', wrap).forEach((x) => x.classList.toggle('is-active', x === b));
      bench.setView(b.dataset.view);
    });
  });
}

function bindToggles() {
  $$('[data-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      btn.classList.toggle('is-on');
      const on = btn.classList.contains('is-on');
      if (btn.dataset.toggle === 'showEField') state.showEField = on;
      if (btn.dataset.toggle === 'showGrid') {
        state.showGrid = on;
        bench.grid.visible = on;
        bench.floor.visible = on;
      }
      recompute();
    });
  });
}

function bindPresets() {
  // 马吕斯快捷角
  $$('[data-malus-preset]').forEach((b) => b.addEventListener('click', () => {
    state.malusTheta = parseFloat(b.dataset.malusPreset);
    $('[data-slider="malusTheta"]').value = state.malusTheta;
    recompute();
  }));

  // 玻璃材料
  $$('[data-glass]').forEach((b) => b.addEventListener('click', () => {
    state.brewN = parseFloat(b.dataset.glass);
    $('[data-slider="brewN"]').value = state.brewN;
    $$('[data-glass]').forEach((x) => x.classList.toggle('is-active', x === b));
    recompute();
  }));

  // 起偏器方位预设
  $$('[data-alpha-preset]').forEach((b) => b.addEventListener('click', () => {
    state.brewAlpha = parseFloat(b.dataset.alphaPreset);
    $('[data-slider="brewAlpha"]').value = state.brewAlpha;
    $$('[data-alpha-preset]').forEach((x) => x.classList.toggle('is-active', x === b));
    recompute();
  }));

  // 波片快轴预设
  $$('[data-wp-preset]').forEach((b) => b.addEventListener('click', () => {
    state.wpAlpha = parseFloat(b.dataset.wpPreset);
    $('[data-slider="wpAlpha"]').value = state.wpAlpha;
    $$('[data-wp-preset]').forEach((x) => x.classList.toggle('is-active', x === b));
    recompute();
  }));
}

// ═══════════════════════════════════════════ 测量实验
function bindMeasurements() {
  let busy = false;
  const lock = (on) => {
    busy = on;
    // 暴露给自动化测试轮询（无头环境下测量耗时不定）
    window.__polBusy = on;
    $$('[data-action^="measure"], [data-action="auto-brewster"]')
      .forEach((b) => { b.disabled = on; });
  };

  // ── 01 马吕斯：扫描 θ
  $('[data-action="measure-malus"]').addEventListener('click', async () => {
    if (busy) return;
    lock(true);
    setStatus('正在测量：I — θ 关系…', 'busy');

    const saved = state.malusTheta;
    const STEPS = 36;
    const pts = [];
    const lin = [];

    for (let i = 0; i <= STEPS; i++) {
      const thDeg = (360 * i) / STEPS;
      state.malusTheta = thDeg;
      $('[data-slider="malusTheta"]').value = thDeg;
      recompute();

      const I = malus(rad(thDeg));
      pts.push({ x: thDeg, y: I });
      lin.push({ x: Math.cos(rad(thDeg)) ** 2, y: I });

      charts.malusCurve.setPoints(pts.slice());
      await sleep(26);
    }

    // 理论曲线
    charts.malusCurve.setCurve((x) => malus(rad(x)), '#ffd166', [5, 4]);

    // 线性化：I = k·cos²θ，理论 k = 1
    const fit = linearFit(lin);
    charts.malusLinear.setPoints(lin);
    if (fit) {
      charts.malusLinear.setCurve((x) => fit.a * x + fit.b, '#ffd166', [5, 4]);
      const err = Math.abs(fit.a - 1) * 100;
      $('[data-fit="malus"]').innerHTML =
        `线性拟合：<b>I / I₀ = ${fit.a.toPrecision(6)}·cos²θ ${fit.b >= 0 ? '+' : '−'} ${Math.abs(fit.b).toExponential(2)}</b><br>
         相关系数 R² = <b>${fit.r2.toFixed(8)}</b> <span class="${fit.r2 > 0.9999 ? 'ok' : 'bad'}">（${fit.r2 > 0.9999 ? '线性关系成立 ✓' : '存在偏差'}）</span><br>
         理论斜率 k = 1，实测 <b>${fit.a.toPrecision(6)}</b>，相对偏差 <b>${err.toFixed(4)}%</b>`;
    }

    state.malusTheta = saved;
    $('[data-slider="malusTheta"]').value = saved;
    recompute();
    lock(false);
    setStatus('测量完成 · 已验证 I = I₀cos²θ');
  });

  // ── 02 布儒斯特：把起偏器调到 p 偏振，再转动玻璃台测 I(θᵢ)
  $('[data-action="measure-brewster"]').addEventListener('click', async () => {
    if (busy) return;
    lock(true);
    charts.brewsterCurve.setVLines([]);

    // 正确的操作步骤：先把起偏器转到 α = 0°（电矢量在入射面内 = p 分量）
    const savedA = state.brewAlpha;
    setStatus('第 1 步：把起偏器转到 α = 0°（p 偏振）…', 'busy');
    for (let i = 0; i <= 10; i++) {
      state.brewAlpha = savedA * (1 - i / 10);
      $('[data-slider="brewAlpha"]').value = state.brewAlpha;
      recompute();
      await sleep(18);
    }
    state.brewAlpha = 0;
    $('[data-slider="brewAlpha"]').value = 0;
    recompute();

    // 第 2 步：转动玻璃台，逐步记录白屏上的光强
    const saved = state.brewTheta;
    const Tmin = 15, Tmax = 88, STEPS = 56;
    const iPts = [], rsPts = [];
    setStatus('第 2 步：转动玻璃台，测量白屏光强 I(θᵢ)…', 'busy');

    for (let i = 0; i <= STEPS; i++) {
      const thDeg = Tmin + ((Tmax - Tmin) * i) / STEPS;
      state.brewTheta = thDeg;
      $('[data-slider="brewTheta"]').value = thDeg;
      recompute();

      const r = reflectedThroughPolarizer(rad(thDeg), 1, state.brewN, 0);
      iPts.push({ x: thDeg, y: r.I });        // α = 0 时 I ≡ R_p
      rsPts.push({ x: thDeg, y: r.Rs });

      charts.brewsterCurve.setPoints(iPts.slice());
      charts.brewsterCurve.setExtraSeries([
        { points: rsPts.slice(), color: 'violet', dash: [6, 4], width: 1.9 },
      ]);
      await sleep(24);
    }

    // 第 3 步：由 I(θ) 的极小值定位布儒斯特角
    const tb = findExtinctionAngle(1, state.brewN, 0);
    const tbDeg = deg(tb);
    charts.brewsterCurve.setVLines([{
      x: tbDeg, color: 'amber', label: `θ_B=${tbDeg.toFixed(2)}°`,
    }]);

    const nMeas = refractiveIndexFromBrewster(tb);
    const errN = Math.abs(nMeas - state.brewN) / state.brewN * 100;
    const fB = fresnel(tb, 1, state.brewN);

    $('[data-fit="brewster"]').innerHTML =
      `白屏光强极小值定位：<b>θ_B = ${fmt(tbDeg, 4)}°</b><br>
       该处 R_p = <b>${Math.abs(fB.Rp).toExponential(2)}</b>（理论应为 0）　
       R_s = <b>${fmt(fB.Rs, 4)}</b><br>
       θ_B + θₜ = <b>${fmt(tbDeg + deg(fB.thetaT), 6)}°</b>（理论应为 90°）<br>
       <span class="ok">起偏器已置于 α = 0°，白屏光强即 R_p，在 θ_B 处完全消失</span>`;

    $('[data-result="n"]').innerHTML = `${fmt(nMeas, 4)}<small>n = tan θ_B</small>`;
    $('[data-result="n-sub"]').textContent =
      `由 θ_B = ${fmt(tbDeg, 2)}° 求得　真值 ${fmt(state.brewN, 3)}　相对误差 ${errN.toFixed(4)}%`;
    setT('b-thetaB', fmt(tbDeg, 3));
    setT('b-ncalc', fmt(nMeas, 5));
    setT('b-nerr', errN.toFixed(5));

    state.brewTheta = saved;
    state.brewAlpha = savedA;
    $('[data-slider="brewTheta"]').value = saved;
    $('[data-slider="brewAlpha"]').value = savedA;
    recompute();
    lock(false);
    setStatus(`测量完成 · 测得 n = ${fmt(nMeas, 4)}`);
  });

  // ── 02 自动消光：先转起偏器找最暗方位，再转玻璃台找消光角
  // 模拟真实操作：单轮粗扫受步长限制（θ_B 常落在两个采样点之间），
  // 因此对玻璃台转角加入两级精调，把角度分辨率逐步收紧到 ~0.003°。
  $('[data-action="auto-brewster"]').addEventListener('click', async () => {
    if (busy) return;
    lock(true);

    const savedT = state.brewTheta;
    const savedA = state.brewAlpha;

    const apply = (thDeg, alDeg) => {
      state.brewTheta = thDeg;
      state.brewAlpha = alDeg;
      $('[data-slider="brewTheta"]').value = thDeg;
      $('[data-slider="brewAlpha"]').value = alDeg;
      recompute();
    };

    // ── 第 1 步：转动起偏器，找白屏最暗的方位
    setStatus('第 1 步：转动起偏器，寻找白屏最暗的方位…', 'busy');
    let bestA = { I: Infinity, a: 0 };
    const NA = 36;
    for (let i = 0; i <= NA; i++) {
      const aDeg = (180 * i) / NA;
      const I = reflectedThroughPolarizer(
        rad(state.brewTheta), 1, state.brewN, rad(aDeg)
      ).I;
      if (I < bestA.I) bestA = { I, a: aDeg };
      apply(state.brewTheta, aDeg);
      await sleep(14);
    }
    const a0 = bestA.a;

    // ── 第 2 步：起偏器固定，粗扫玻璃台转角
    setStatus('第 2 步：转动玻璃台，粗扫入射角…', 'busy');
    const Tmin = 15, Tmax = 88, N1 = 56;
    let best = { I: Infinity, t: state.brewTheta };
    const iPts = [];
    for (let i = 0; i <= N1; i++) {
      const thDeg = Tmin + ((Tmax - Tmin) * i) / N1;
      const I = reflectedThroughPolarizer(rad(thDeg), 1, state.brewN, rad(a0)).I;
      if (I < best.I) best = { I, t: thDeg };
      apply(thDeg, a0);
      iPts.push({ x: thDeg, y: I });
      charts.brewsterCurve.setPoints(iPts.slice());
      await sleep(16);
    }

    // ── 第 3、4 步：在最暗位置附近逐级精调
    let win = (Tmax - Tmin) / N1;
    for (let stage = 3; stage <= 4; stage++) {
      setStatus(`第 ${stage} 步：在消光位置附近微调（±${win.toFixed(3)}°）…`, 'busy');
      const lo = best.t - win, hi = best.t + win;
      const N = 40;
      let local = { ...best };
      for (let i = 0; i <= N; i++) {
        const thDeg = lo + ((hi - lo) * i) / N;
        const I = reflectedThroughPolarizer(rad(thDeg), 1, state.brewN, rad(a0)).I;
        if (I < local.I) local = { I, t: thDeg };
        apply(thDeg, a0);
        await sleep(10);
      }
      best = local;
      win = (hi - lo) / N;
    }

    apply(best.t, a0);

    const nMeas = refractiveIndexFromBrewster(rad(best.t));
    const errN = Math.abs(nMeas - state.brewN) / state.brewN * 100;
    const fB = fresnel(rad(best.t), 1, state.brewN);
    const rB = reflectedThroughPolarizer(rad(best.t), 1, state.brewN, rad(a0));

    charts.brewsterCurve.setVLines([{
      x: best.t, color: 'amber', label: `θ_B=${best.t.toFixed(2)}°`,
    }]);

    $('[data-result="n"]').innerHTML = `${fmt(nMeas, 4)}<small>n = tan θ_B</small>`;
    $('[data-result="n-sub"]').textContent =
      `消光位置 θ_B = ${fmt(best.t, 3)}°　真值 ${fmt(state.brewN, 3)}　相对误差 ${errN.toFixed(4)}%`;
    setT('b-thetaB', fmt(best.t, 3));
    setT('b-ncalc', fmt(nMeas, 5));
    setT('b-nerr', errN.toFixed(5));

    $('[data-fit="brewster"]').innerHTML =
      `消光法测定：<b>θ_B = ${fmt(best.t, 4)}°</b><br>
       起偏器方位 α = <b>${fmt(a0, 1)}°</b>（电矢量落在入射面内）<br>
       该处白屏光强 I / I₀ = <b>${rB.I.toExponential(2)}</b>，
       R_p = <b>${fB.Rp.toExponential(2)}</b>（理论应为 0）<br>
       θ_B + θₜ = <b>${fmt(best.t + deg(fB.thetaT), 6)}°</b>（理论应为 90°）`;

    void savedT; void savedA;
    lock(false);
    setStatus(`反射光已消光 · θ_B = ${fmt(best.t, 3)}° · n = ${fmt(nMeas, 4)}`);
  });

  // ── 03 波片：扫描 β
  $('[data-action="measure-wp"]').addEventListener('click', async () => {
    if (busy) return;
    lock(true);
    setStatus('正在旋转检偏器测量 I(β)…', 'busy');

    const saved = state.wpBeta;
    const STEPS = 72;
    const pts = [];

    const alpha = rad(state.wpAlpha);
    const gamma = rad(state.wpGamma);
    const jones = waveplateJones(alpha, gamma);

    for (let i = 0; i <= STEPS; i++) {
      const bDeg = (360 * i) / STEPS;
      state.wpBeta = bDeg;
      $('[data-slider="wpBeta"]').value = bDeg;
      recompute();

      pts.push({ x: bDeg, y: analyzerIntensity(jones, rad(bDeg)) });
      charts.wpCurve.setPoints(pts.slice());
      await sleep(22);
    }

    const scan = analyzerScan(jones, 3600);
    const ratio = scan.Imin > 1e-9 ? scan.Imax / scan.Imin : Infinity;
    const flat = (scan.Imax - scan.Imin) < 1e-9;

    charts.wpCurve.setExtraSeries([{
      points: [
        { x: 0, y: scan.Imax }, { x: 360, y: scan.Imax },
      ],
      color: 'mint', dash: [5, 4],
    }]);

    const ell = polarizationEllipse(jones);
    const kindCN = ell.kind === 'circular' ? '圆偏振'
      : ell.kind === 'linear' ? '线偏振' : '椭圆偏振';

    $('[data-fit="waveplate"]').innerHTML = flat
      ? `测量结果：<b>I(β) 为常数</b><br>
         I_max = I_min = <b>${fmt(scan.Imax, 6)}</b><br>
         检偏器旋转一周强度不变 <span class="ok">→ 判定为圆偏振光 ✓</span><br>
         此时快轴角 α = <b>${fmt(state.wpAlpha, 1)}°</b>（理论圆偏振条件为 45°）`
      : `测量结果：<b>I(β) 呈周期起伏</b>（${kindCN}）<br>
         I_max = <b>${fmt(scan.Imax, 5)}</b> @ ${fmt(normDeg(deg(scan.betaMax)), 1)}°<br>
         I_min = <b>${fmt(scan.Imin, 5)}</b> @ ${fmt(normDeg(deg(scan.betaMin)), 1)}°<br>
         消光比 = <b>${isFinite(ratio) ? fmt(ratio, 4) : '∞'}</b>，椭圆率 b/a = <b>${fmt(ell.ellipticity, 4)}</b><br>
         <span class="${ell.ellipticity < 1e-3 ? 'ok' : 'bad'}">${ell.ellipticity < 1e-3 ? '出现完全消光 → 线偏振' : '无完全消光 → 非线偏振'}</span>`;

    // 不同 α 的对比表
    renderWpTable();

    state.wpBeta = saved;
    $('[data-slider="wpBeta"]').value = saved;
    recompute();
    lock(false);
    setStatus(flat ? '测量完成 · 判定为圆偏振' : '测量完成');
  });

  // 清空
  $$('[data-action="clear-measure"]').forEach((b) => b.addEventListener('click', () => {
    if (busy) return;
    Object.values(charts).forEach((c) => c.clear());
    $$('[data-fit]').forEach((el) => { el.innerHTML = '<span>当前状态：未开始测量</span>'; });
    $('[data-result="n"]').textContent = '—';
    $('[data-result="n-sub"]').textContent = '尚未测定';
    setT('b-thetaB', '—');
    setT('b-ncalc', '—');
    setT('b-nerr', '—');
    setStatus('系统就绪');
  }));
}

/** α = 0 / 22.5 / 45 / 67.5 / 90 的偏振态对比 */
function renderWpTable() {
  const rows = [0, 22.5, 45, 67.5, 90];
  const gamma = rad(state.wpGamma);
  $('[data-wp-table]').innerHTML = rows.map((a) => {
    const j = waveplateJones(rad(a), gamma);
    const e = polarizationEllipse(j);
    const sc = analyzerScan(j, 1440);
    const ratio = sc.Imin > 1e-9 ? sc.Imax / sc.Imin : Infinity;
    const cur = Math.abs(a - state.wpAlpha) < 1e-6 ? ' class="is-current"' : '';
    return `<tr${cur}>
      <td>${a}</td>
      <td><b>${fmt(e.ellipticity, 4)}</b></td>
      <td><b>${isFinite(ratio) ? fmt(ratio, 6) : '∞'}</b></td>
    </tr>`;
  }).join('');
}

/** 布儒斯特角参考表 */
function renderBrewsterTable() {
  const list = [1.30, 1.40, 1.50, 1.60, 1.70, 1.80, 1.90, 2.00];
  $('[data-brewster-table]').innerHTML = list.map((n) =>
    `<tr><td>${n.toFixed(2)}</td><td><b>${fmt(deg(brewsterAngle(1, n)), 2)}</b></td></tr>`
  ).join('');
}

// ═══════════════════════════════════════════ Tab / 弹窗 / 重置
function bindMisc() {
  let busyFlag = false;
  void busyFlag;

  $$('.tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      $$('.tab').forEach((t) => t.classList.toggle('is-active', t === tab));
      $$('.tab-pane').forEach((p) => p.classList.toggle('is-active', p.dataset.pane === tab.dataset.tab));
      // 画布在隐藏 Tab 中尺寸为 0，切换时必须重新测量尺寸
      requestAnimationFrame(() => {
        Object.values(charts).forEach((c) => c.refresh());
      });
    });
  });

  // 说明弹窗
  const modal = $('[data-modal]');
  $('[data-toggle-help]').addEventListener('click', () => { modal.hidden = false; });
  $('[data-close-modal]').addEventListener('click', () => { modal.hidden = true; });
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.hidden = true; });

  // 重置
  $('[data-action="reset"]').addEventListener('click', () => {
    Object.assign(state, {
      malusTheta: DEFAULTS.malusTheta,
      brewTheta: DEFAULTS.brewTheta,
      brewN: DEFAULTS.brewN,
      brewAlpha: DEFAULTS.brewAlpha,
      brewScreen: DEFAULTS.brewScreen,
      wpAlpha: DEFAULTS.wpAlpha,
      wpBeta: DEFAULTS.wpBeta,
      wpGamma: DEFAULTS.wpGamma,
    });
    $('[data-slider="malusTheta"]').value = state.malusTheta;
    $('[data-slider="brewTheta"]').value = state.brewTheta;
    $('[data-slider="brewN"]').value = state.brewN;
    $('[data-slider="brewAlpha"]').value = state.brewAlpha;
    $('[data-slider="brewScreen"]').value = state.brewScreen;
    $('[data-slider="wpAlpha"]').value = state.wpAlpha;
    $('[data-slider="wpBeta"]').value = state.wpBeta;
    $('[data-slider="wpGamma"]').value = state.wpGamma;
    $$('[data-glass]').forEach((x) =>
      x.classList.toggle('is-active', Math.abs(parseFloat(x.dataset.glass) - 1.5) < 1e-9));
    $$('[data-wp-preset]').forEach((x) => x.classList.remove('is-active'));
    $$('[data-alpha-preset]').forEach((x) => x.classList.remove('is-active'));
    Object.values(charts).forEach((c) => c.clear());
    recompute();
    renderBrewsterTable();
    renderWpTable();
    setStatus('已恢复默认参数');
    setTimeout(() => setStatus('系统就绪'), 1300);
  });

  // 空格暂停动画
  window.addEventListener('keydown', (e) => {
    if (e.target.matches('input, textarea')) return;
    if (e.code === 'Space') {
      e.preventDefault();
      bench.paused = !bench.paused;
      polarView.paused = bench.paused;
      setStatus(bench.paused ? '动画已暂停' : '系统就绪', bench.paused ? 'off' : 'ok');
    }
  });
}

// ═══════════════════════════════════════════ 启动
// ═══════════════════════════════════════════ 主题（深色 / 浅色）
/**
 * 默认深色（本系列统一的"暗室 + 发光仪表"风）。浅色只改**环境**：
 * 页面 DOM（CSS 变量）、图表与偏振态视图的墨色、地面与网格、曝光与灯光，
 * 以及**光束的混合方式**（加法混合在白底上会隐身，见 bench.applyTheme）。
 *
 * ⚠ 光学元件的材质底色不换 —— 玻璃、金属、镜架是实物。
 */
function applyTheme(name, { persist = true } = {}) {
  const n = name === 'light' ? 'light' : 'dark';
  applyTokens(n);                       // 就地改写 theme.chart / diagram / scene
  document.documentElement.dataset.theme = n;
  if (persist) saveTheme(n);
  if (bench && bench.applyTheme) bench.applyTheme(n);
  syncThemeBtn(n);
  recompute();                          // 图表 / 偏振态视图全部按新墨色重画
}

function syncThemeBtn(name = theme.name) {
  const b = $('[data-toggle-theme]');
  if (!b) return;
  const light = name === 'light';
  b.classList.toggle('is-on', light);
  // 别用 ☾ / ☀ 这类符号：某些系统字体缺字形，小字号下会渲染成一个莫名的细弯
  b.textContent = light ? '浅色主题' : '深色主题';
  b.title = light ? '当前：浅色主题（点击切回深色）' : '当前：深色主题（点击切到浅色）';
}

function bindTheme() {
  const b = $('[data-toggle-theme]');
  if (!b) return;
  b.addEventListener('click', () => {
    const next = theme.name === 'light' ? 'dark' : 'light';
    applyTheme(next);
    setStatus(`已切换到${next === 'light' ? '浅色' : '深色'}主题`);
  });
}

function boot() {
  bindSliders();
  bindExpSwitch();
  bindViews();
  bindToggles();
  bindPresets();
  bindMeasurements();
  bindMisc();
  bindTheme();

  applyTheme(savedTheme(), { persist: false });   // 上次选的主题（默认深色）
  renderBrewsterTable();
  renderWpTable();
  recompute();
  setTimeout(() => bench.resize(), 60);

  // 支持 ?exp=malus|brewster|waveplate 直接进入某个实验（便于分享与截图）
  const params = new URLSearchParams(location.search);
  const wantExp = params.get('exp');
  if (wantExp && EXP_META[wantExp]) {
    switchExp(wantExp);
  }

  // ?skipintro 供自动化截图使用
  const modal = $('[data-modal]');
  if (params.has('skipintro')) {
    modal.hidden = true;
  } else if (!sessionStorage.getItem('pol-lab-seen')) {
    modal.hidden = false;
    sessionStorage.setItem('pol-lab-seen', '1');
  } else {
    modal.hidden = true;
  }
}

boot();

// 暴露给自动化验证使用
window.__pol = { state, bench, polarView, charts, recompute, switchExp, applyTheme, theme };
