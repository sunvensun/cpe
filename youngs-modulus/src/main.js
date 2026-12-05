/**
 * 拉伸法测金属丝的杨氏模量 —— 主控制器
 * 物理引擎（core/youngs.js）→ 3D 装置（scene/bench.js）→ 数据表 / 曲线 / 判据
 *
 * 两个子实验（教材 实验 5-1）
 *   01 仪器调整：放光杠杆 → 调镜面俯仰让标尺像进望远镜 → 调焦 → 读数清晰
 *   02 加减力测读数：0~7 kg 逐级加、再逐级减；本页最下面直接做逐差法求 Δx̄ 与 E
 *
 * 金属丝直径 d 由实验室用千分尺预先给出（多次测量的平均值），不占用实验步骤。
 */
import {
  INSTR, ZERO_MM, dxPerKg, readScale, scaleReading, successiveDiff, youngsE, relUncertainty,
  fmt, gpa, relErr,
} from './core/youngs.js';
import { YoungsBench } from './scene/bench.js';
import { MiniChart } from './ui/chart.js';
import { TelescopeView } from './ui/telescope.js';
import { theme, applyTokens, savedTheme, saveTheme } from './ui/theme.js';

/** 镜面俯仰必须严格回到 +0.0 mm 才算对准（±3 mm 范围内没有容差），
 *  否则调焦手轮不给动 —— 真实实验里像没居叉丝时调焦是白费功夫 */
const AIM_TOL = 0;
/** 调焦到多少算清晰 */
const FOCUS_OK = 0.85;
/** 调焦手轮的初始位置（0~1）：开屏停在 50 %，学生往上拖到 85 % 以上才清晰 */
const FOCUS_INIT = 0.5;

// ═══════════════════════════════════════ 状态
const state = {
  exp: 'setup',
  // 01 调整
  foot: 'off',          // 光杠杆三足是否就位
  aim: 2.5,             // 镜面俯仰微调（标尺上的 mm 偏移），0 = 对准；范围 ±3
  focus: FOCUS_INIT,    // 调焦量 0~1，默认 50 %
  // 02 读数
  n: 0,
  dir: 'up',            // up 加力 / down 减力
  zero: ZERO_MM * 1e-3, // 空盘时的标尺零点（m）—— 每次装夹在 8~12.5 mm 间随机，与 bench 同源
  // 03
  done: false,
};

const rec = { up: {}, down: {} };

const EXP_META = {
  setup: { title: '实验 01 · 仪器调整', ctrl: '仪器调整', view: 'iso' },
  read: { title: '实验 02 · 加减力测读数', ctrl: '加减力测读数', view: 'lever' },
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
  xZero: true, autoScale: true,
  xTickFormat: (v) => v.toFixed(0),
  yTickFormat: (v) => v.toFixed(1),
});

// ═══════════════════════════════════════ 派生量
const aimOK = () => Math.abs(state.aim) <= AIM_TOL;   // AIM_TOL = 0 → 必须严格 +0.0 mm
const focusOK = () => state.focus >= FOCUS_OK;
const placed = () => state.foot === 'on';
/** 调焦手轮门禁：镜面俯仰严格调到 +0.0 mm 才解锁（唯一硬条件） */
const focusUnlocked = () => aimOK();
/** 读数还要三足就位 —— 没放光杠杆时视场是散光，调焦再清楚也读不了 */
const ready = () => placed() && focusUnlocked() && focusOK();
const scaleNow = () => readScale(state.n, state.dir, state.zero);
/** 当前砝码下的标尺位移（m），相对空盘零点 */
const currentDx = () => state.n * dxPerKg();

// ═══════════════════════════════════════ 读数稳定（砝码一放上去，标尺像要抖两下）
/**
 * 真实实验里把砝码放上托盘，托盘 + 钢丝会弹性振荡一阵：视场里的标尺像上下抖，
 * 1.5 s 左右才稳住 —— 所以老师总说"等指针不晃了再读"。
 * 这里只叠加在**显示**上（视场、浮窗、3D 光点），记录值仍取 scaleNow() 的真值。
 */
const settle = { t: 0, t0: 0, dur: 0, amp: 0, raf: 0 };
const SETTLE_DUR = 1.6;
const SETTLE_HZ = 2.4;

function kickSettle(amp = 0.45) {
  settle.t0 = performance.now();   // ★ 按墙钟计时：帧率再低也是 1.6 s 停住
  settle.t = 0; settle.dur = SETTLE_DUR; settle.amp = amp;
  startSettle();
}
/** 抖动偏移（mm，正 = 像往上跑） */
function settleMm() {
  if (settle.dur <= 0 || settle.t >= settle.dur) return 0;
  const p = settle.t / settle.dur;
  // sin 从 0 起振（突然加力不会瞬间跳到峰值），包络按 1.8 次幂衰减
  return settle.amp * Math.pow(1 - p, 1.8) * Math.sin(2 * Math.PI * SETTLE_HZ * settle.t);
}
const settled = () => settle.dur <= 0 || settle.t >= settle.dur;
/** 视场/浮窗上看到的读数 = 真值 + 抖动 */
const shownMm = () => scaleNow() * 1e3 + settleMm();

function startSettle() {
  if (settle.raf) return;
  const step = () => {
    settle.t = (performance.now() - settle.t0) / 1000;
    renderTelescope();
    renderReadout();
    bench.update({
      n: state.n, dir: state.dir, dx: currentDx() + settleMm() * 1e-3,
      aim: state.aim, focus: state.focus, foot: state.foot,
    });
    if (settle.t >= settle.dur) { settle.dur = 0; settle.raf = 0; renderAll(); }
    else settle.raf = requestAnimationFrame(step);
  };
  settle.raf = requestAnimationFrame(step);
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
  const E = youngsE(dxAvg, { d: INSTR.d });
  return { ok: true, xs, dxAvg, pairs, E, ...relUncertainty({}) };
}

// ═══════════════════════════════════════ 渲染
/** 调焦手轮门禁：俯仰没归零（或光杠杆没放）就禁用滑杆，并给出原因 */
function syncFocusLock() {
  const el = $('[data-slider="focus"]');
  const unlocked = focusUnlocked();
  if (el) {
    el.disabled = !unlocked;
    el.closest('.ctrl')?.classList.toggle('is-locked', !unlocked);
  }
  const hint = $('[data-t="focus-lock"]');
  if (hint) hint.hidden = unlocked;
}

function renderAll() {
  renderReadout();
  renderTelescope();
  renderTables();
  renderResults();
  renderJudges();
  syncFocusLock();
  renderChart();
  bench.update({
    n: state.n, dir: state.dir, dx: currentDx(),
    aim: state.aim, focus: state.focus, foot: state.foot,
  });
}

/** 望远镜视场：叉丝处的读数 = 当前标尺读数（与左栏、表格同源） */
function renderTelescope() {
  const mm = shownMm();   // ★ 含抖动偏移：砝码刚放上去时数字会晃
  teleView.draw({
    readingMm: mm,
    focus: state.focus,
    aim: state.aim,
    placed: placed(),
    aligned: aimOK(),
  });
  const canRead = placed() && aimOK() && focusOK();
  setT('tele-x', canRead ? fmt(mm, 2) : '——');
  setT('tele-tip', teleTip());
}

function teleTip() {
  if (!placed()) return '先把光杠杆放上去';
  if (!aimOK()) {
    return state.aim > 0
      ? `像偏上 ${fmt(state.aim, 1)} mm · 俯仰往 − 调到 +0.0 mm 才能调焦`
      : `像偏下 ${fmt(-state.aim, 1)} mm · 俯仰往 + 调到 +0.0 mm 才能调焦`;
  }
  if (!focusOK()) return `还没调焦清楚（${fmt(state.focus * 100, 0)} %）`;
  if (!settled()) return '像还在抖，等它稳住再记数';
  return '已对准叉丝，可以读数';
}

function renderReadout() {
  const dx = currentDx();
  setT('rd-n', String(state.n));
  setT('rd-dx', fmt(dx * 1e3, 2));
  setT('rd-dL', fmt(dx * INSTR.D / (2 * INSTR.H) * 1e6, 1));
  setT('rd-time', fmt(shownMm(), 2));
  const a = analysis();
  setT('rd-E', a.ok && isFinite(a.E) ? gpa(a.E) : '—');
}

function renderJudges() {
  setT('j-foot', placed() ? '三足已就位（后足在夹头凹槽里）' : '还没放上去');
  setT('j-aim', !placed() ? '等光杠杆放上去'
    : aimOK() ? '俯仰已归零（+0.0 mm），像居叉丝'
      : `像偏 ${fmt(Math.abs(state.aim), 1)} mm，拖到 +0.0 mm 才能调焦`);
  setT('j-focus', !focusUnlocked() ? '手轮锁定：把俯仰调到 +0.0 mm'
    : focusOK() ? '刻度清晰，可以读数' : `刻度还糊（${fmt(state.focus * 100, 0)} %）`);
  // 总状态由顶栏 [data-status-text] 承担（原先 setT('j-setup') 无对应节点，属于无效写入）

  const nUp = Object.keys(rec.up).length;
  const nDown = Object.keys(rec.down).length;
  setT('j-read', `加力 ${nUp}/8 · 减力 ${nDown}/8`);
  // 阶段指示（加力程 / 减力程）
  $$('[data-seg="phase"] .seg').forEach((el, i) => {
    const on = (i === 0) === (state.dir === 'up');
    el.classList.toggle('is-on', on);
    el.setAttribute('aria-checked', String(on));
  });

  const chip = $('[data-status-text]');
  if (chip) chip.textContent = ready() ? '光路已就绪' : '待调整光路';
}

function renderTables() {
  const tr2 = $('[data-rows="read"]');
  if (!tr2) return;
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

function renderResults() {
  const a = analysis();
  setT('r-d', fmt(INSTR.d * 1e3, 3));
  setT('r-zero', fmt(ZERO_MM, 1));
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

  // 最小二乘拟合 y = a + b·x：斜率 b（mm/只 = mm/kg）就是逐差法要的 Δx̄
  let slope = NaN;
  if (pts.length >= 2) {
    const n = pts.length;
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const p of pts) { sx += p.x; sy += p.y; sxx += p.x * p.x; sxy += p.x * p.y; }
    const den = n * sxx - sx * sx;
    if (Math.abs(den) > 1e-9) {
      const b = (n * sxy - sx * sy) / den;
      const a = (sy - b * sx) / n;
      slope = b;
      chart.setCurve((x) => a + b * x, 'amber', [5, 4]);
    }
  }
  if (!isFinite(slope)) chart.setCurve(null);
  setT('chart-slope', isFinite(slope) ? fmt(slope, 3) : '—');
  // 空图时盖一句提示，别让学生对着 0~1 的空白坐标系发呆
  const empty = $('[data-t="chart-empty"]');
  if (empty) empty.hidden = pts.length > 0;
}

// ═══════════════════════════════════════ 视角 / 浮窗
/** 立体与望远镜视角下，浮窗会压住正前方的望远镜 → 自动折叠；其它视角展开 */
function syncInset(view) {
  const inset = $('[data-inset]');
  if (!inset) return;
  inset.classList.toggle('is-folded', view === 'tele' || view === 'iso');
}

// ═══════════════════════════════════════ 交互
function setExp(name) {
  state.exp = name;
  $$('[data-exp]').forEach((b) => b.classList.toggle('is-active', b.dataset.exp === name));
  $$('[data-exp-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.expPane === name));
  const m = EXP_META[name];
  if (m) {
    setT('ctrl-title', m.ctrl);
    const tag = $('[data-hud-tag]');
    if (tag) tag.textContent = m.title;
    $$('[data-view]').forEach((x) => x.classList.toggle('is-active', x.dataset.view === m.view));
    bench.setView(m.view);
    syncInset(m.view);
  }
  renderAll();
}

function addWeight() {
  if (state.dir === 'down') { toast('减力阶段：请取下砝码'); return; }
  if (state.n >= INSTR.nMax) { toast('已经挂满 7 只砝码'); return; }
  state.n++;
  kickSettle(0.38 + 0.035 * state.n);   // 每加一只，托盘都弹一下
  renderAll();
  if (state.n === INSTR.nMax) toast('已挂满 7 只：记下加力程最后一点，再开始减力');
}

function removeWeight() {
  if (state.dir === 'up') { toast('加力阶段：还没加满，请继续加'); return; }
  if (state.n <= 0) { toast('砝码已全部取下'); return; }
  state.n--;
  kickSettle(0.38 + 0.035 * state.n);   // 取走一只同样会晃（反向）
  renderAll();
}

function recordRead() {
  if (!ready()) {
    toast(!placed() ? '光杠杆还没放上去'
      : !aimOK() ? '镜面俯仰还没调到 +0.0 mm，先到 01 调好'
        : '刻度还看不清，先调焦');
    return;
  }
  if (!settled()) { toast('标尺像还在抖，等它稳住再记（约 1.5 s）'); return; }
  const v = scaleNow();
  rec[state.dir][state.n] = v;
  if (state.dir === 'up' && state.n === INSTR.nMax) {
    state.dir = 'down';
    toast('加力程测完。现在仍挂着 7 kg，先记减力程第一点，再逐只取下');
  } else if (state.dir === 'down' && state.n === 0) {
    toast('减力程也测完了，可以做数据处理了');
  } else {
    toast(`已记录 ${state.dir === 'up' ? '加力' : '减力'} ${state.n} kg：${fmt(v * 1e3, 1)} mm`);
  }
  renderAll();
}

function clearRead() {
  rec.up = {}; rec.down = {};
  state.n = 0; state.dir = 'up'; state.done = false;
  settle.dur = 0;
  renderAll();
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
  // ★ 与系列其它实验一致：按钮文案写的是「点一下会切到哪个主题」，
  //   所以深色时显示"浅色主题"、浅色时显示"深色主题"（原来写反了，同一行里也换了位置）。
  setT('theme-label', name === 'light' ? '深色主题' : '浅色主题');
}

let toastTimer = null;
function toast(msg) {
  const el = $('[data-toast]');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('is-on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('is-on'), 2800);
}

// ═══════════════════════════════════════ 开场说明弹窗
function bindHelp() {
  const help = $('[data-help]');
  const open = () => { if (help) { help.hidden = false; $('[data-help-close]')?.focus(); } };
  const close = () => { if (help) help.hidden = true; };
  $('[data-toggle-help]')?.addEventListener('click', open);
  $('[data-help-close]')?.addEventListener('click', close);
  help?.addEventListener('click', (e) => { if (e.target === help) close(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && help && !help.hidden) close();
  });
  return { open, close };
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
    syncInset(b.dataset.view);
  }));
  // 读数浮窗折叠
  $('[data-fold]')?.addEventListener('click', () => $('[data-inset]')?.classList.toggle('is-folded'));
  // 主题
  $('[data-toggle-theme]').addEventListener('click', () => {
    applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
  });

  // 01 放光杠杆
  const footBtn = $('[data-action="foot"]');
  footBtn?.addEventListener('click', () => {
    state.foot = state.foot === 'on' ? 'off' : 'on';
    if (state.foot === 'on') kickSettle(0.24);   // 三足落位也会轻弹一下
    footBtn.textContent = state.foot === 'on' ? '取下光杠杆' : '放置光杠杆';
    renderAll();
    toast(state.foot === 'on'
      ? '后足落进夹头顶面的凹槽，前两足踩在台板面上'
      : '已经把光杠杆取下来了');
  });
  // 01 镜面俯仰微调（±3 mm，必须拖到 +0.0 mm 才解锁调焦手轮）
  const aimEl = $('[data-slider="aim"]');
  aimEl?.addEventListener('input', (e) => {
    state.aim = Number(e.target.value);
    setT('aim-val', (state.aim >= 0 ? '+' : '') + fmt(state.aim, 1));
    renderAll();
  });
  // 01 调焦：门禁也在事件里挡一道，防止脚本/键盘绕过 disabled
  const focusEl = $('[data-slider="focus"]');
  focusEl?.addEventListener('input', (e) => {
    if (!focusUnlocked()) {
      e.target.value = String(Math.round(state.focus * 100));
      toast('先把镜面俯仰调到 +0.0 mm，才能转动调焦手轮');
      renderAll();
      return;
    }
    state.focus = Number(e.target.value) / 100;
    setT('focus-val', fmt(state.focus * 100, 0));
    renderAll();
  });

  // 02 读数
  $('[data-action="add"]')?.addEventListener('click', addWeight);
  $('[data-action="remove"]')?.addEventListener('click', removeWeight);
  $('[data-action="record"]')?.addEventListener('click', recordRead);
  $('[data-action="clear"]')?.addEventListener('click', clearRead);
  // 02 计算（数据处理已并入本页）
  $('[data-action="compute"]')?.addEventListener('click', () => {
    const a = analysis();
    if (!a.ok) { toast(`还缺 ${a.missing} kg 的加力程读数`); return; }
    state.done = true;
    renderResults();
    setTab('data');
    toast(`E = ${gpa(a.E)} GPa（相对误差 ${relErr(a.E, INSTR.Eref).toFixed(2)} %）`);
  });

  window.addEventListener('resize', () => { bench.resize(); renderTelescope(); });
}

// ═══════════════════════════════════════ 启动
function main() {
  applyTheme(savedTheme() || 'dark');
  bind();
  const helpApi = bindHelp();
  // 滑杆初值与状态对齐（HTML 里的 value 只是骨架）
  if ($('[data-slider="aim"]')) $('[data-slider="aim"]').value = String(state.aim);
  if ($('[data-slider="focus"]')) $('[data-slider="focus"]').value = String(Math.round(state.focus * 100));
  setT('aim-val', (state.aim >= 0 ? '+' : '') + fmt(state.aim, 1));
  setT('focus-val', fmt(state.focus * 100, 0));
  setExp('setup');
  setTab('data');
  renderAll();
  bench.update({ n: 0, dir: 'up', dx: 0, aim: state.aim, focus: state.focus, foot: 'off' });

  const q = new URLSearchParams(location.search);
  // 旧链接 ?exp=calc（数据处理已并入 02）照样能开
  const exp = q.get('exp') === 'calc' ? 'read' : q.get('exp');
  if (exp) setExp(exp);

  if (!location.search.includes('skipintro')) setTimeout(() => helpApi.open(), 260);
}

main();

// ★ 调试句柄：无头探针用
window.__ym = {
  state, rec, bench, chart, setExp, renderAll, analysis, teleView,
  ready, aimOK, focusOK, focusUnlocked, settle, kickSettle, settled, settleMm, shownMm,
};
