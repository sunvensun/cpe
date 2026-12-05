/**
 * 拉伸法测金属丝的杨氏模量 —— 主控制器
 * 物理引擎（core/youngs.js）→ 3D 装置（scene/bench.js）→ 数据表 / 曲线 / 判据
 *
 * 四个子实验（教材 实验 5-1）
 *   01 仪器调整：光杠杆三足就位、平面镜找像、望远镜调焦 → 标尺清晰
 *   02 测金属丝直径：千分尺测 6 次，求 d̄ ± σ
 *   03 加力/减力测读数：0~7 kg 逐级加、再逐级减，逐差法求 Δx̄
 *   04 数据处理：E = 8mgLH/(πd²DΔx̄)，误差分析
 */
import {
  INSTR, dxPerKg, dLperKg, readScale, scaleReading, successiveDiff, youngsE, relUncertainty,
  micrometerReading, meanStdev, mirrorAngle, magnification, clamp, fmt, sci, gpa, relErr,
} from './core/youngs.js';
import { YoungsBench } from './scene/bench.js';
import { MiniChart } from './ui/chart.js';
import { TelescopeView } from './ui/telescope.js';
import { theme, applyTokens, savedTheme, saveTheme } from './ui/theme.js';

const D2R = Math.PI / 180;

// ═══════════════════════════════════════ 状态
const state = {
  exp: 'setup',
  // 01 调整
  foot: 'off',          // 光杠杆三足是否就位
  mirrorFound: false,   // 是否在望远镜里找到标尺像
  focus: 0,             // 调焦量 0~1，≥0.85 算清晰
  // 02 直径
  mic: [],              // [{main, drum}] 千分尺读数（记录）
  // 03 读数
  n: 0,
  dir: 'up',            // up 加力 / down 减力
  zero: 0.0125,         // 空盘时的标尺零点（m）
  rows: { up: {}, down: {} },   // {n: reading(m)}
  // 04
  done: false,
};

const rec = { up: {}, down: {} };

const EXP_META = {
  setup: { title: '实验 01 · 仪器调整', ctrl: '仪器调整', view: 'iso' },
  diam: { title: '实验 02 · 测金属丝直径', ctrl: '千分尺测直径', view: 'lever' },
  read: { title: '实验 03 · 加减力测读数', ctrl: '加减力测读数', view: 'weight' },
  calc: { title: '实验 04 · 数据处理', ctrl: '数据处理', view: 'iso' },
};

// ═══════════════════════════════════════ DOM
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const setT = (k, txt) => $$(`[data-t="${k}"]`).forEach((el) => { el.textContent = txt; });
const setH = (k, html) => $$(`[data-t="${k}"]`).forEach((el) => { el.innerHTML = html; });

const bench = new YoungsBench($('#stage'));
const teleView = new TelescopeView($('#tele-canvas'));
const chart = new MiniChart($('[data-chart="main"]'), {
  xLabel: 'n / 只', yLabel: '标尺读数 / mm', color: 'cyan',
  xZero: false, autoScale: true,
  xTickFormat: (v) => v.toFixed(0),
  yTickFormat: (v) => v.toFixed(1),
});

// ═══════════════════════════════════════ 派生量
const ready = () => state.foot === 'on' && state.mirrorFound && state.focus >= 0.85;
const dMean = () => {
  const arr = state.mic.map((r) => micrometerReading(r.main, r.drum));
  return arr.length ? meanStdev(arr) : { mean: NaN, sd: NaN, n: 0 };
};

/** 当前砝码下的标尺位移（m），相对空盘零点 */
function currentDx() {
  return state.n * dxPerKg();
}

/** 逐差法：用加力程（up）的 8 个读数 */
function analysis() {
  const xs = [];
  for (let i = 0; i <= INSTR.nMax; i++) {
    const v = rec.up[i];
    if (!isFinite(v)) return { ok: false, dxAvg: NaN, missing: i };
    xs.push(v);
  }
  const { dxAvg, pairs } = successiveDiff(xs);
  const d = dMean();
  const E = Number.isFinite(dxAvg) && Number.isFinite(d.mean)
    ? youngsE(dxAvg, { d: d.mean }) : NaN;
  return { ok: true, xs, dxAvg, pairs, d, E, ...relUncertainty({ d: d.sd || 0.002e-3 }) };
}

// ═══════════════════════════════════════ 渲染
function renderAll() {
  renderReadout();
  renderTelescope();
  renderTables();
  renderResults();
  renderJudges();
  renderChart();
  bench.update({ n: state.n, dir: state.dir, dx: currentDx() });
}

/** 望远镜视场：叉丝处的读数 = 当前标尺读数（与左栏同源） */
function renderTelescope() {
  const mm = scaleReading(state.n, state.dir, state.zero) * 1e3;
  const found = state.foot === 'on' && state.mirrorFound;
  teleView.draw({ readingMm: mm, focus: state.focus, found });
  setT('tele-x', found ? fmt(readScale(state.n, state.dir, state.zero) * 1e3, 2) : '——');
}

function renderReadout() {
  const dx = currentDx();
  setT('rd-n', String(state.n));
  setT('rd-dir', state.dir === 'up' ? '加力' : '减力');
  setT('rd-dx', fmt(dx * 1e3, 2));
  setT('rd-dL', fmt(dx * INSTR.D / (2 * INSTR.H) * 1e6, 1));
  setT('rd-time', fmt((state.zero + dx) * 1e3, 2));
  const a = analysis();
  setT('rd-E', a.ok && isFinite(a.E) ? gpa(a.E) : '—');
}

function renderJudges() {
  setT('j-setup', ready() ? '光路已调好，可以开始测量' : '还没调好（三足 / 找像 / 调焦）');
  setH('j-mic', `${state.mic.length} / 6 次`);
  const nUp = Object.keys(rec.up).length;
  const nDown = Object.keys(rec.down).length;
  setH('j-read', `加力 ${nUp}/8 · 减力 ${nDown}/8`);
}

function renderTables() {
  // 直径
  const tb = $('[data-rows="mic"]');
  if (tb) {
    tb.innerHTML = state.mic.map((r, i) => {
      const v = micrometerReading(r.main, r.drum);
      return `<tr><td>${i + 1}</td><td class="mono">${r.main}</td><td class="mono">${r.drum}</td>
        <td class="mono"><b>${fmt(v * 1e3, 3)}</b></td></tr>`;
    }).join('') || `<tr><td colspan="4" class="empty">尚未测量</td></tr>`;
  }
  // 读数表
  const tr2 = $('[data-rows="read"]');
  if (tr2) {
    let html = '';
    for (let i = 0; i <= INSTR.nMax; i++) {
      const up = rec.up[i];
      const dn = rec.down[i];
      const avg = isFinite(up) && isFinite(dn) ? (up + dn) / 2 : NaN;
      html += `<tr class="${i === state.n ? 'is-cur' : ''}">
        <td>${i}</td>
        <td class="mono">${isFinite(up) ? fmt(up * 1e3, 1) : '—'}</td>
        <td class="mono">${isFinite(dn) ? fmt(dn * 1e3, 1) : '—'}</td>
        <td class="mono"><b>${isFinite(avg) ? fmt(avg * 1e3, 1) : '—'}</b></td>
      </tr>`;
    }
    tr2.innerHTML = html;
  }
}

function renderResults() {
  const a = analysis();
  const d = dMean();
  setT('r-d', isFinite(d.mean) ? fmt(d.mean * 1e3, 3) : '—');
  setH('r-dsd', isFinite(d.sd) ? `σ = ${fmt(d.sd * 1e6, 1)} µm` : '尚无数据');
  setT('r-dx', a.ok ? fmt(a.dxAvg * 1e3, 3) : '—');
  setH('r-E', a.ok && isFinite(a.E) ? `<b>${gpa(a.E)}</b> GPa` : '—');
  setH('r-err', a.ok && isFinite(a.E) ? `${relErr(a.E, INSTR.Eref).toFixed(2)} %` : '—');
  setH('r-u', a.ok && isFinite(a.rel) ? `${(a.rel * 100).toFixed(2)} %` : '—');
}

function renderChart() {
  const pts = [];
  for (let i = 0; i <= INSTR.nMax; i++) {
    const v = rec.up[i];
    if (isFinite(v)) pts.push({ x: i, y: v * 1e3 });
  }
  chart.setPoints(pts);
}

// ═══════════════════════════════════════ 交互
function setExp(name) {
  state.exp = name;
  $$('[data-exp]').forEach((b) => b.classList.toggle('is-active', b.dataset.exp === name));
  $$('[data-exp-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.expPane === name));
  const m = EXP_META[name];
  if (m) {
    setT('ctrl-title', m.ctrl);
    $('[data-hud-tag]').textContent = m.title;
    bench.setView(m.view);
  }
  renderAll();
}

function addWeight() {
  if (state.dir === 'down') { toast('减力阶段：请取下砝码'); return; }
  if (state.n >= INSTR.nMax) { toast('已经挂满 7 只砝码'); return; }
  state.n++;
  renderAll();
  if (state.n === INSTR.nMax) toast('已挂满 7 只，请记录读数后开始减力');
}

function removeWeight() {
  if (state.dir === 'up') { toast('加力阶段：请先加满砝码再减'); return; }
  if (state.n <= 0) { toast('砝码已全部取下'); return; }
  state.n--;
  renderAll();
}

function recordRead() {
  if (!ready()) { toast('仪器还没调好，读数不可信'); return; }
  const v = readScale(state.n, state.dir, state.zero);
  rec[state.dir][state.n] = v;
  if (state.dir === 'up' && state.n === INSTR.nMax) {
    state.dir = 'down';
    toast('加力程测完，请逐只取下砝码并记录减力程');
  } else if (state.dir === 'down' && state.n === 0) {
    toast('减力程也测完了，可以做数据处理了');
  } else {
    toast(`已记录 ${state.dir === 'up' ? '加力' : '减力'} ${state.n} kg：${fmt(v * 1e3, 1)} mm`);
  }
  renderAll();
}

function clearRead() {
  rec.up = {}; rec.down = {};
  state.n = 0; state.dir = 'up';
  renderAll();
}

function recordMic() {
  const main = Number($('[data-input="micMain"]').value);
  const drum = Number($('[data-input="micDrum"]').value);
  if (!Number.isFinite(main) || !Number.isFinite(drum)) { toast('请填入主尺与鼓轮读数'); return; }
  if (drum < 0 || drum > 50) { toast('鼓轮读数应在 0~50 格'); return; }
  state.mic.push({ main, drum });
  if (state.mic.length > 6) state.mic.shift();
  renderAll();
  toast(`第 ${state.mic.length} 次：d = ${fmt(micrometerReading(main, drum) * 1e3, 3)} mm`);
}

// ═══════════════════════════════════════ 主题 / 页签
function setTab(name) {
  $$('[data-tab]').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === name));
  $$('[data-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.pane === name));
}

function applyTheme(name) {
  document.documentElement.setAttribute('data-theme', name);
  applyTokens(name);
  saveTheme(name);
  bench.applyTheme();
  chart.render();
  setT('theme-label', name === 'dark' ? '深色主题' : '浅色主题');
}

let toastTimer = null;
function toast(msg) {
  const el = $('[data-toast]');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('is-on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('is-on'), 2600);
}

// ═══════════════════════════════════════ 绑定
function bind() {
  // 页签
  $$('[data-exp]').forEach((b) => b.addEventListener('click', () => setExp(b.dataset.exp)));
  $$('[data-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  // 视角
  $$('[data-view]').forEach((b) => b.addEventListener('click', () => {
    $$('[data-view]').forEach((x) => x.classList.toggle('is-active', x === b));
    bench.setView(b.dataset.view);
  }));
  // 主题
  $('[data-toggle-theme]').addEventListener('click', () => {
    applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
  });
  // 01
  $('[data-action="foot"]')?.addEventListener('click', () => {
    state.foot = state.foot === 'on' ? 'off' : 'on';
    $('[data-action="foot"]').textContent = state.foot === 'on' ? '三足已就位' : '放置光杠杆';
    renderAll();
  });
  $('[data-action="find"]')?.addEventListener('click', () => {
    state.mirrorFound = true;
    renderAll();
    toast('在望远镜中找到了平面镜反射的标尺像');
  });
  $('[data-slider="focus"]')?.addEventListener('input', (e) => {
    state.focus = Number(e.target.value) / 100;
    setT('rd-focus', fmt(state.focus * 100, 0));
    renderAll();
  });
  // 02
  $('[data-action="mic"]')?.addEventListener('click', recordMic);
  $('[data-action="mic-clear"]')?.addEventListener('click', () => { state.mic = []; renderAll(); });
  // 03
  $('[data-action="add"]')?.addEventListener('click', addWeight);
  $('[data-action="remove"]')?.addEventListener('click', removeWeight);
  $('[data-action="record"]')?.addEventListener('click', recordRead);
  $('[data-action="clear"]')?.addEventListener('click', clearRead);
  // 04
  $('[data-action="compute"]')?.addEventListener('click', () => {
    const a = analysis();
    if (!a.ok) { toast(`还缺 ${a.missing} kg 的加力程读数`); return; }
    if (!isFinite(dMean().mean)) { toast('还没测金属丝直径'); return; }
    state.done = true;
    renderResults();
    setTab('calc');
    toast(`E = ${gpa(a.E)} GPa`);
  });
  // 窗口
  window.addEventListener('resize', () => { bench.resize(); renderTelescope(); });
}

// ═══════════════════════════════════════ 启动
function main() {
  applyTheme(savedTheme() || 'dark');
  bind();
  setExp('setup');
  setTab('data');
  renderAll();
  bench.update({ n: 0, dir: 'up', dx: 0 });
  // 深链接
  const q = new URLSearchParams(location.search);
  if (q.get('exp')) setExp(q.get('exp'));
}

main();

// ★ 调试句柄：无头探针用
window.__ym = { state, rec, bench, chart, setExp, renderAll, analysis };
