/**
 * 弦音振动的研究 —— 主控制器
 * 串联：物理引擎 → 3D 场景 → UI 面板 → 声音合成
 */
import {
  MATERIALS, PHYS, RANGES, solve, linearDensity,
  nodePositions, antinodePositions, freqToNote, semitoneInterval, fmt,
} from './core/physics.js';
import { StringSynth } from './core/synth.js';
import { VibrationScene } from './scene/scene.js';
import { MiniChart, linearFit } from './ui/chart.js';
import { theme, applyTokens, savedTheme, saveTheme } from './ui/theme.js';

// ═══════════════════════════════════════════ 应用状态
const state = {
  L: PHYS.DEFAULT_L,
  T: PHYS.DEFAULT_T,
  d: PHYS.DEFAULT_D,
  n: PHYS.DEFAULT_N,
  amp: 1,
  material: 'steel',
  timbre: 'pure',
  volume: 0.25,
  playing: false,
};

const TAU = Math.PI * 2;

// ═══════════════════════════════════════════ DOM 助手
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

// ═══════════════════════════════════════════ 初始化各模块
const scene = new VibrationScene($('#stage'));
const synth = new StringSynth();

const charts = {
  tension: new MiniChart($('[data-chart="tension"]'), {
    xLabel: '张力 T / N', yLabel: 'f² / Hz²',
    xTickFormat: (v) => v.toFixed(0),
    yTickFormat: (v) => Math.round(v),
    color: 'cyan',
  }),
  length: new MiniChart($('[data-chart="length"]'), {
    xLabel: '1/L / m⁻¹', yLabel: 'f / Hz',
    xTickFormat: (v) => v.toFixed(1),
    yTickFormat: (v) => Math.round(v),
    color: 'mint',
  }),
};

// ═══════════════════════════════════════════ 状态栏
function setStatus(text, kind = 'ok') {
  const chip = $('[data-status]');
  $('[data-status-text]').textContent = text;
  chip.classList.toggle('is-busy', kind === 'busy');
  chip.classList.toggle('is-off', kind === 'off');
}

// ═══════════════════════════════════════════ 核心：重算并刷新全部输出
function recompute({ audio = true } = {}) {
  const mu = linearDensity(state.d, state.material);
  const sol = solve({ L: state.L, T: state.T, mu, n: state.n, materialKey: state.material });
  const note = freqToNote(sol.f);
  state.f0 = sol.f;

  // ---- 3D 场景
  scene.update({ L: state.L, n: state.n, amp: state.amp });

  // ---- HUD 读数
  $('[data-hud-v]').textContent = fmt(sol.v, 1);
  $('[data-hud-lambda]').textContent = fmt(sol.lambda, 3);
  $('[data-hud-f]').textContent = fmt(sol.f, 1);
  $('[data-hud-period]').textContent = fmt(sol.period * 1000, 2);
  $('[data-hud-mu]').textContent = fmt(mu * 1000, 4);
  $('[data-hud-note]').textContent = `${note.name}${note.octave}`;

  $('[data-hud-L]').textContent = state.L.toFixed(2);
  $('[data-hud-n]').textContent = state.n;
  $('[data-hud-formula]').textContent =
    `f = (${state.n}/2×${state.L.toFixed(2)})·√(${state.T}/${fmt(mu * 1000, 4)}e-3)`;

  // ---- 顶栏迷你读数
  $('[data-mini-f]').textContent = fmt(sol.f, 1);
  $('[data-mini-note]').textContent = `${note.name}${note.octave}`;

  // ---- 数据表
  $('[data-t-L]').textContent = fmt(state.L, 3);
  $('[data-t-T]').textContent = fmt(state.T, 0);
  $('[data-t-mu]').textContent = mu.toExponential(4);
  $('[data-t-v]').textContent = fmt(sol.v, 2);
  $('[data-t-lambda]').textContent = fmt(sol.lambda, 4);
  $('[data-t-f]').textContent = fmt(sol.f, 2);
  $('[data-t-omega]').textContent = fmt(sol.omega, 1);
  $('[data-t-period]').textContent = fmt(sol.period * 1000, 2);
  $('[data-t-nodes]').textContent = `${state.n + 1} / ${state.n}`;

  // ---- 谐波序列表
  renderHarmonicTable(mu);

  // ---- 滑杆数值显示
  $('[data-val-L]').textContent = state.L.toFixed(2);
  $('[data-val-T]').textContent = state.T.toFixed(0);
  $('[data-val-d]').textContent = (state.d * 1000).toFixed(2);
  $('[data-val-n]').textContent = state.n;
  $('[data-val-amp]').textContent = state.amp.toFixed(2);
  $('[data-val-vol]').textContent = Math.round(state.volume * 100);

  // ---- 活动状态同步
  $$('.mode-btn').forEach((b) => {
    b.classList.toggle('is-active', Number(b.dataset.n) === state.n);
  });

  // ---- 音频跟随
  if (audio && state.playing) {
    const partials = [{ n: state.n, gain: 1 }];
    synth.update('main', sol.f, partials);
  }

  return { sol, mu, note };
}

/** 谐波序列表：n = 1..8 的理论频率 */
function renderHarmonicTable(mu) {
  const tbody = $('[data-harmonic-table]');
  let html = '';
  for (let n = 1; n <= 8; n++) {
    const f = (n / (2 * state.L)) * Math.sqrt(state.T / mu);
    const nt = freqToNote(f);
    const cur = n === state.n ? ' class="is-current"' : '';
    html += `<tr${cur}>
      <td>n = ${n}${n === 1 ? '<i> 基频</i>' : ''}</td>
      <td><b>${fmt(f, 2)}</b></td>
      <td><b>${nt.name}${nt.octave}</b></td>
    </tr>`;
  }
  tbody.innerHTML = html;
}

// ═══════════════════════════════════════════ 绑定参数滑杆
function bindSliders() {
  const map = {
    L: (v) => { state.L = v; },
    T: (v) => { state.T = v; },
    d: (v) => { state.d = v / 1000; },
    n: (v) => { state.n = Math.round(v); },
    amp: (v) => { state.amp = v; },
    vol: (v) => { state.volume = v / 100; synth.setVolume(state.volume); },
  };

  for (const [key, apply] of Object.entries(map)) {
    const el = $(`[data-slider="${key}"]`);
    if (!el) continue;
    el.addEventListener('input', () => {
      apply(parseFloat(el.value));
      recompute();
    });
    // 滑杆中间需要精确输入时双击复位
    el.addEventListener('dblclick', () => {
      if (key === 'amp') { state.amp = 1; el.value = 1; recompute(); }
    });
  }
}

// ═══════════════════════════════════════════ 谐波快捷按钮
function buildHarmonicButtons() {
  const wrap = $('[data-harmonic-btns]');
  let html = '';
  for (let n = 1; n <= 8; n++) {
    html += `<button class="mode-btn${n === 1 ? ' is-active' : ''}" data-n="${n}">${n}</button>`;
  }
  wrap.innerHTML = html;
  wrap.addEventListener('click', (e) => {
    const b = e.target.closest('.mode-btn');
    if (!b) return;
    state.n = Number(b.dataset.n);
    $('[data-slider="n"]').value = state.n;
    recompute();
  });
}

// ═══════════════════════════════════════════ 材料选择
function buildMaterialButtons() {
  const wrap = $('[data-material-btns]');
  wrap.innerHTML = Object.values(MATERIALS)
    .map((m) => `<button class="chip${m.key === state.material ? ' is-active' : ''}"
        data-material="${m.key}">${m.name}</button>`)
    .join('');

  wrap.addEventListener('click', (e) => {
    const b = e.target.closest('[data-material]');
    if (!b) return;
    state.material = b.dataset.material;
    $$('[data-material]').forEach((x) =>
      x.classList.toggle('is-active', x.dataset.material === state.material));
    recompute();
    renderMaterialTable();
  });
}

/** 材料对比表：同 L、同 T 下不同材料的基频 */
function renderMaterialTable() {
  const tbody = $('[data-material-table]');
  let html = '';
  for (const m of Object.values(MATERIALS)) {
    const mu = linearDensity(state.d, m.key);
    const f = (1 / (2 * state.L)) * Math.sqrt(state.T / mu);
    const cur = m.key === state.material ? ' class="is-current"' : '';
    html += `<tr${cur}>
      <td>${m.name}</td>
      <td><b>${fmt(mu * 1000, 4)}</b></td>
      <td><b>${fmt(f, 2)}</b></td>
    </tr>`;
  }
  tbody.innerHTML = html;
}

// ═══════════════════════════════════════════ 视图切换
function bindViews() {
  $('[data-view-btns]').addEventListener('click', (e) => {
    const b = e.target.closest('[data-view]');
    if (!b) return;
    $$('[data-view]').forEach((x) => x.classList.toggle('is-active', x === b));
    scene.setView(b.dataset.view);
  });
}

// ═══════════════════════════════════════════ 显示开关
function bindToggles() {
  $$('[data-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      btn.classList.toggle('is-on');
      const on = btn.classList.contains('is-on');
      const key = btn.dataset.toggle;
      scene.setVisibility({ [key]: on });
    });
  });
}

// ═══════════════════════════════════════════ 音色预设（泛音结构）
// 每个预设给出各次谐波的相对强度，决定音色；与物理的多谐波叠加一致。
const TIMBRES = {
  pure:   { name: '纯音',     list: [{ n: 1, gain: 1 }] },
  rich:   { name: '丰富泛音', list: [1, 2, 3, 4, 5, 6, 7, 8].map((n, i) => ({
    n, gain: i === 0 ? 1 : 1 / Math.pow(n, 0.95),
  })) },
  bright: { name: '明亮',     list: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n, i) => ({
    n, gain: i === 0 ? 1 : 1 / Math.pow(n, 0.55),
  })) },
  mellow: { name: '柔和',     list: [1, 2, 3, 4, 5].map((n, i) => ({
    n, gain: i === 0 ? 1 : 1 / Math.pow(n, 2.2),
  })) },
};

/** 当前音色对应的分音列表（纯音模式下只用当前谐波） */
function currentPartials() {
  if (state.timbre === 'pure') return [{ n: state.n, gain: 1 }];
  const t = TIMBRES[state.timbre] ?? TIMBRES.pure;
  // 非纯音：以当前谐波为基音，叠加其整数倍泛音
  const f0 = state.f0 || 440;
  return t.list
    .map((p) => ({ n: state.n * p.n, gain: p.gain }))
    .filter((p) => f0 * p.n < 18000);
}

function bindTimbre() {
  const wrap = $('[data-timbre-btns]');
  wrap.addEventListener('click', (e) => {
    const b = e.target.closest('[data-timbre]');
    if (!b) return;
    state.timbre = b.dataset.timbre;
    $$('[data-timbre]').forEach((x) =>
      x.classList.toggle('is-active', x === b));
    if (state.playing) {
      const { sol } = recompute({ audio: false });
      synth.update('main', sol.f, currentPartials());
    }
    setStatus(`音色：${TIMBRES[state.timbre].name}`);
    setTimeout(() => { if (!state.playing) setStatus('系统就绪'); }, 1300);
  });
}

// ═══════════════════════════════════════════ 音频控制
function bindAudio() {
  // 首次交互才允许创建 AudioContext
  const enableAudio = async () => {
    try {
      await synth.ensureContext();
      synth.enabled = true;
      synth.setVolume(state.volume);
      return true;
    } catch (err) {
      setStatus('音频不可用', 'off');
      console.warn(err);
      return false;
    }
  };

  $('[data-action="play"]').addEventListener('click', async () => {
    if (state.playing) {
      synth.stop('main');
      state.playing = false;
      $('[data-action="play"]').innerHTML = '▶ 激振发声';
      setStatus('已停止发声', 'off');
      return;
    }
    const ok = await enableAudio();
    if (!ok) return;
    const { sol } = recompute({ audio: false });
    if (sol.f > 18000) {
      setStatus('频率超出听觉范围', 'off');
      return;
    }
    await synth.play('main', sol.f, currentPartials());
    state.playing = true;
    $('[data-action="play"]').innerHTML = '❙❙ 持续发声';
    setStatus(`正在发声 · ${fmt(sol.f, 1)} Hz`, 'busy');
  });

  $('[data-action="stop"]').addEventListener('click', () => {
    synth.stopAll();
    state.playing = false;
    $('[data-action="play"]').innerHTML = '▶ 激振发声';
    setStatus('已停止发声', 'off');
  });

  // 在 3D 视口双击 = 拨弦（一次短促的声音，直观听音色）
  $('#stage').addEventListener('dblclick', async () => {
    const ok = await enableAudio();
    if (!ok) return;
    const { sol } = recompute({ audio: false });
    synth.pluck(sol.f, currentPartials(), 1.6);
    setStatus(`拨弦 · ${noteOf(sol.f)}`, 'busy');
    setTimeout(() => setStatus('系统就绪'), 1700);
  });

  function noteOf(f) {
    const nt = freqToNote(f);
    return `${nt.name}${nt.octave}`;
  }
}

// ═══════════════════════════════════════════ 测量实验
function bindMeasurements() {
  // 互斥锁：同一时间只允许一个测量任务
  let scanning = false;

  const setBusy = (busy) => { scanning = busy; };

  const btnTension = $('[data-action="measure-tension"]');
  const btnLength = $('[data-action="measure-length"]');

  /** 扫描张力，绘制 f² — T 线性关系 */
  btnTension.addEventListener('click', async () => {
    if (scanning) return;
    scanning = true;
    btnTension.disabled = true;
    btnLength.disabled = true;
    setStatus('正在测量：f² — T 关系…', 'busy');

    const saved = { T: state.T };
    const pts = [];
    const mu = linearDensity(state.d, state.material);
    const Lfix = state.L;
    const nfix = state.n;

    const Tmin = 20, Tmax = 400, STEPS = 16;
    for (let i = 0; i <= STEPS; i++) {
      const T = Tmin + ((Tmax - Tmin) * i) / STEPS;
      state.T = T;
      $('[data-slider="T"]').value = T;
      recompute({ audio: false });

      const f = (nfix / (2 * Lfix)) * Math.sqrt(T / mu);
      pts.push({ x: T, y: f * f });

      charts.tension.setPoints(pts.slice());
      await sleep(38);
    }

    // 线性拟合 f² = k·T
    const fit = linearFit(pts);
    if (fit) {
      charts.tension.setCurve((x) => fit.a * x + fit.b, '#ffd166', [5, 4]);
      const kTheo = Math.pow(nfix / (2 * Lfix), 2) / mu;
      const err = Math.abs(fit.a - kTheo) / kTheo * 100;
      $('[data-fit-readout]').innerHTML =
        `拟合：<b>f² = ${fit.a.toPrecision(4)}·T ${fit.b >= 0 ? '+' : '−'} ${Math.abs(fit.b).toPrecision(3)}</b><br>
         相关系数 R² = <b>${fit.r2.toFixed(6)}</b> <span class="${fit.r2 > 0.999 ? 'ok' : 'bad'}">（${fit.r2 > 0.999 ? '线性关系成立 ✓' : '存在偏差'}）</span><br>
         理论斜率 k = n²/(4L²μ) = <b>${kTheo.toPrecision(4)}</b>，相对偏差 <b>${err.toFixed(4)}%</b>`;
    }

    state.T = saved.T;
    $('[data-slider="T"]').value = saved.T;
    recompute();
    scanning = false;
    btnTension.disabled = false;
    btnLength.disabled = false;
    setStatus('测量完成');
  });

  /** 扫描弦长，绘制 f — 1/L 线性关系 */
  btnLength.addEventListener('click', async () => {
    if (scanning) return;
    scanning = true;
    btnTension.disabled = true;
    btnLength.disabled = true;
    setStatus('正在测量：f — 1/L 关系…', 'busy');

    const saved = { L: state.L };
    const pts = [];
    const mu = linearDensity(state.d, state.material);
    const Tfix = state.T;
    const nfix = state.n;

    const Lmin = 0.25, Lmax = 1.80, STEPS = 16;
    for (let i = 0; i <= STEPS; i++) {
      const L = Lmin + ((Lmax - Lmin) * i) / STEPS;
      state.L = L;
      $('[data-slider="L"]').value = L;
      recompute({ audio: false });

      const f = (nfix / (2 * L)) * Math.sqrt(Tfix / mu);
      pts.push({ x: 1 / L, y: f });

      charts.length.setPoints(pts.slice());
      await sleep(38);
    }

    const fit = linearFit(pts);
    if (fit) {
      charts.length.setCurve((x) => fit.a * x + fit.b, '#ffd166', [5, 4]);
      const kTheo = (nfix / 2) * Math.sqrt(Tfix / mu);
      const err = Math.abs(fit.a - kTheo) / kTheo * 100;
      $('[data-fit-readout-l]').innerHTML =
        `拟合：<b>f = ${fit.a.toPrecision(4)}·(1/L) ${fit.b >= 0 ? '+' : '−'} ${Math.abs(fit.b).toPrecision(3)}</b><br>
         相关系数 R² = <b>${fit.r2.toFixed(6)}</b> <span class="${fit.r2 > 0.999 ? 'ok' : 'bad'}">（${fit.r2 > 0.999 ? '正比关系成立 ✓' : '存在偏差'}）</span><br>
         理论斜率 k = (n/2)·√(T/μ) = <b>${kTheo.toPrecision(4)}</b>，相对偏差 <b>${err.toFixed(4)}%</b>`;
    }

    state.L = saved.L;
    $('[data-slider="L"]').value = saved.L;
    recompute();
    scanning = false;
    btnTension.disabled = false;
    btnLength.disabled = false;
    setStatus('测量完成');
  });

  $$('[data-action="clear-measure"]').forEach((b) =>
    b.addEventListener('click', () => {
      if (scanning) return;
      charts.tension.clear();
      charts.length.clear();
      $('[data-fit-readout]').innerHTML = '<span>当前状态：未开始测量</span>';
      $('[data-fit-readout-l]').innerHTML = '<span>当前状态：未开始测量</span>';
      setStatus('系统就绪');
    }));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ═══════════════════════════════════════════ 重置 / Tabs / 弹窗
function bindMisc() {
  $('[data-action="reset"]').addEventListener('click', () => {
    Object.assign(state, {
      L: PHYS.DEFAULT_L, T: PHYS.DEFAULT_T, d: PHYS.DEFAULT_D,
      n: PHYS.DEFAULT_N, amp: 1, material: 'steel',
    });
    $('[data-slider="L"]').value = state.L;
    $('[data-slider="T"]').value = state.T;
    $('[data-slider="d"]').value = state.d * 1000;
    $('[data-slider="n"]').value = state.n;
    $('[data-slider="amp"]').value = state.amp;
    $$('[data-material]').forEach((x) =>
      x.classList.toggle('is-active', x.dataset.material === 'steel'));
    recompute();
    renderMaterialTable();
    setStatus('已恢复默认参数');
    setTimeout(() => setStatus('系统就绪'), 1400);
  });

  // Tabs
  $$('.tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      $$('.tab').forEach((t) => t.classList.toggle('is-active', t === tab));
      $$('.tab-pane').forEach((p) =>
        p.classList.toggle('is-active', p.dataset.pane === tab.dataset.tab));
      // 切到测量页时重新测量尺寸并重绘
      // （画布在隐藏的 Tab 中创建时尺寸为 0，必须在此重新测量）
      requestAnimationFrame(() => {
        charts.tension.refresh();
        charts.length.refresh();
      });
    });
  });

  // 说明弹窗
  const modal = $('[data-modal]');
  $('[data-toggle-help]').addEventListener('click', () => { modal.hidden = false; });
  $('[data-close-modal]').addEventListener('click', () => { modal.hidden = true; });
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.hidden = true; });

  // 快捷键：空格暂停/播放动画，R 重置
  window.addEventListener('keydown', (e) => {
    if (e.target.matches('input, textarea')) return;
    if (e.code === 'Space') {
      e.preventDefault();
      scene.paused = !scene.paused;
      setStatus(scene.paused ? '动画已暂停' : '系统就绪', scene.paused ? 'off' : 'ok');
    }
  });
}

// ═══════════════════════════════════════════ 动画主循环
// 相位随频率推进：频率越高，振动越快（视觉上直接体现音高）
let lastTime = performance.now();
let phase = 0;

function tick(now) {
  const dt = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;

  if (!scene.paused) {
    const mu = linearDensity(state.d, state.material);
    const sol = solve({ L: state.L, T: state.T, mu, n: state.n });
    // 视觉速度压缩：真实频率太高，用对数映射到可观看的节奏
    const visualRate = 1.6 * Math.pow(sol.f / 100, 0.55);
    phase += dt * TAU * Math.min(visualRate, 7);

    scene.params.phase = phase;
    scene.updateStringGeometry();
  }

  requestAnimationFrame(tick);
}

// ═══════════════════════════════════════════ 启动
// ═══════════════════════════════════════════ 主题（深色 / 浅色）
/**
 * 默认深色（本系列统一的"暗室 + 发光仪表"风）。浅色只改**环境**：
 * 页面 DOM（CSS 变量）、图表墨色、台面与地面网格、曝光与灯光。
 *
 * ⚠ 仪器面板与仪器外壳**故意不跟着换** —— 那是实物，不会因为开灯就变白。
 */
function applyTheme(name, { persist = true } = {}) {
  const n = name === 'light' ? 'light' : 'dark';
  applyTokens(n);                       // 就地改写 theme.chart / scene
  document.documentElement.dataset.theme = n;
  if (persist) saveTheme(n);
  if (scene && scene.applyTheme) scene.applyTheme(n);
  syncThemeBtn(n);
  recompute({ audio: false });          // 图表 / 读数全部按新墨色重画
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
  buildHarmonicButtons();
  buildMaterialButtons();
  bindViews();
  bindToggles();
  bindTimbre();
  bindAudio();
  bindMeasurements();
  bindMisc();
  bindTheme();

  // 初始渲染
  applyTheme(savedTheme(), { persist: false });   // 上次选的主题（默认深色）
  recompute({ audio: false });
  renderMaterialTable();
  setTimeout(() => scene.resize(), 60);

  requestAnimationFrame(tick);

  // 首次显示引导（?skipintro 可用于自动化截图/验证）
  const skipIntro = new URLSearchParams(location.search).has('skipintro');
  if (skipIntro) {
    $('[data-modal]').hidden = true;
  } else if (!sessionStorage.getItem('sv-lab-seen')) {
    $('[data-modal]').hidden = false;
    sessionStorage.setItem('sv-lab-seen', '1');
  } else {
    $('[data-modal]').hidden = true;
  }
}

boot();

// 给自动化验收用（与其他几个实验的 window.__xxx 保持一致）
window.__sv = { state, scene, charts, recompute, applyTheme, theme };
