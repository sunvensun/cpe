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
  thetaAt, measure, quantTime, linfit, fitT2h, gByConjugate, reference, screwOffset,
  stats, relErr,
} from './core/fubai.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

// ═══════════════════════════════════════ 状态
const state = {
  exp: 'measure',       // measure | fit | conj
  h: 4,                 // 当前孔位（cm，带符号）
  n: 10,                // 测量周期数（1 / 10 / 30）
  Tcut: 1.25,           // 03 共轭性用的水平线周期（s）—— 可调范围 1.20 ~ 1.30
  gateX: 0,             // 光电门左右偏移（mm）
  gateY: 0,             // 光电门上下偏移（mm，相对摆杆下端）
  gateZ: 0,             // 光电门前后偏移（mm，相对摆杆平面）
  screwMm: 5,           // ★ 正向调节螺钉位置（mm，0~10，默认 5）
  // 运行时
  mode: 'idle',         // idle | swing（摆杆在摆）
  measuring: false,     // 计数器是否在测量
  mStart: 0,            // 点「测量」的时刻（simT）
  prevBlocked: false,   // 上一帧是否挡光（上升沿检测）
  prevScore: 0,         // 上一帧的挡光余量（亚帧插值）
  warned: false,        // 本次测量是否已提示"检测不到"
  lastTheta: 0,         // 上一帧摆角（撞门时停在这里）
  tFirst: 0,            // 第一次挡光时刻（simT）
  cnt: -1,              // 计数器显示：-1=--，0..n=计数，n 完成后=_done
  done: false,          // 本次测量完成
  t0: 0,                // 动作起始墙钟
  simT: 0,              // 动作内已过的模拟时间（s）
  theta: 0,             // 当前摆角（rad）
  pass: 0,              // 经过光电门的次数
  total: 0,             // 计时总时间（s，量化后）
  T: NaN,               // 上次测得的平均周期（s）
  Traw: NaN,
};

/** 记录的数据 */
const rec = { list: [] };   // [{ h, T, h2, T2h }]
let conjRes = null;         // 03 的结果缓存
let fitRes = null;          // 02 的拟合缓存（h>0 为主）
let fitResPos = null;       // 02 拟合：h > 0 组
let fitResNeg = null;       // 02 拟合：h < 0 组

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
/** 当前悬点到重心的距离 |h|（m） = 孔位刻度 + 孔半径（刀口托在孔上缘） */
function hAbs() { return Math.abs(hEffOf(state.h)); }   // ★ 带螺钉偏移的 |h_eff|（周期随之略变）
/** 孔位刻度（cm）→ 悬点到重心的距离 h（m） */
/**
 * ★ 悬点 O 到质心 G 的**带符号**距离（含正向螺钉配重偏移 δ）：
 *   h_eff = sgn(h)·(|h|/100 + R) + δ；δ = screwOffset()（螺钉 2 g、位置可调 0~10 mm）
 *   → 正向与负向不再完全对称（T–h 两支、T²h–h² 分组拟合都能看出）。
 */
function hEffOf(hcm) { return (hcm >= 0 ? 1 : -1) * (Math.abs(hcm) / 100 + INSTR.holeR) + screwOffset(); }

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
  // ★ 挂杆动画期间（simT<0）摆杆停在 θ₀ 处；simT≥0 才开始摆动
  const th = state.simT < 0 ? rad(INSTR.ampDeg) : thetaAt(state.simT, hAbs(), INSTR.ampDeg);

  // ★ 碰撞：摆杆摆到光电门的实体上 → 停在碰前的位置 + 提示"光电门位置不合适"
  //   判据两重：① 当前摆角 θ 撞门（正常摆动中）；② 刚释放时（simT<0.02s）若最大摆角就已压门 → 门推太近
  // ★ 碰撞：摆杆摆到当前 θ 时若碰到门体实体（杆与门体 x-y 重叠且 z 严格重叠）→ 立即停摆提示
  if (state.simT >= 0 && bench.rodHitsGate(th)) {
    state.theta = state.lastTheta;
    collideStop();
    return;
  }
  state.theta = th;
  state.lastTheta = th;

  // ★ 挡光判定：几何判断（光束点落在摆杆矩形里）→ 上升沿 = 一次"摆过来挡光"
  const blocked = bench.gateBlockedAt(th);
  const score = bench.gateBlockScore(th);
  if (blocked && !state.prevBlocked) {
    // 用余量做帧内线性插值，得到更准的过门时刻 tCross
    let tCross = state.simT;
    if (state.prevScore > -0.5 && state.prevScore < 0 && score > 0) {
      const f = state.prevScore / (state.prevScore - score);   // 负 → 正 的过零点
      tCross = state.simT - simDt + Math.max(0, Math.min(1, f)) * simDt;
    }
    state.pass++;
    if (state.measuring) {
      if (state.cnt < 0) { state.cnt = 0; state.tFirst = tCross; }   // 第一次被挡 → 显示 00
      else {
        state.cnt++;
        if (state.cnt >= state.n) {
          const total = tCross - state.tFirst;          // = n·T
          state.total = quantTime(total);
          state.Traw = total / state.n;
          state.T = state.total / state.n;
          state.measuring = false;
          state.done = true;
          state.prevBlocked = blocked;
          finishMeasure();
          return;
        }
      }
    }
  }
  state.prevBlocked = blocked;
  state.prevScore = score;

  // 测量中一直没等到第一次挡光 → 提示光电门位置不合适
  if (state.measuring && state.cnt < 0 && !state.warned && state.simT - state.mStart > T * 1.5) {
    state.warned = true;
    toast('光电门位置不合适 —— 检测不到摆杆');
    setT('scope-hint', '光电门检测不到摆杆：请调“光电门位置”使光束对准摆杆摆过的位置');
  }

  if (state.measuring) renderLive();

  bench.update({ theta: th, running: true, mode: 'running' });
  renderLive();
}

/** 撞到光电门：停下 */
function collideStop() {
  state.mode = 'idle';
  state.measuring = false;
  state.done = false;
  state.cnt = -1;
  state.simT = 0;
  bench.update({ theta: state.theta, running: false, mode: 'idle' });
  toast('光电门位置不合适 —— 摆杆碰到光电门，已停下');
  setT('scope-tag', '已停止');
  setT('scope-hint', '光电门位置不合适 —— 请调整光电门位置（左右 / 上下 / 前后）后再释放');
  const jr = $('[data-t-judge="j-run"]');
  if (jr) jr.textContent = '撞到光电门 —— 请调整光电门位置';
  renderAll();
}

lastFrame = performance.now();

function finishMeasure() {
  setT('cur-T', fmt(state.T, 3));
  setT('cur-L', fmt(equivLength(hAbs()), 3));
  const jr = $('[data-t-judge="j-run"]');
  if (jr) jr.textContent = `测完：T = ${Math.round(state.T * 1000)} ms（n = ${state.n} 个周期）`;
  setT('scope-tag', '测量完成');
  setT('scope-hint', `测完 ${state.n} 个周期 —— 可点「记录当前数据」`);
  toast(`平均周期 T = ${Math.round(state.T * 1000)} ms`);
  bench.setCounterText(Math.round(state.T * 1000) + ' ms');
  renderAll();
}

// ═══════════════════════════════════════ 动作
function startRelease() {
  // ★ 挂/取由「挂上/取下」按钮控制（释放不再自动挂）
  if (!bench.state.hung) { toast('先点「挂上」把摆杆挂到刀口上'); return; }
  if (state.mode === 'swing') { toast('摆杆在摆 —— 先「停止」'); return; }
  // 释放摆杆：从 θ₀ 由静止开始摆（一直摆下去，直到「停止」）
  state.mode = 'swing';
  state.t0 = performance.now();
  state.simT = 0;
  state.theta = rad(INSTR.ampDeg);
  state.pass = 0;
  state.total = 0;
  state.T = NaN;
  state.measuring = false;
  state.done = false;
  state.cnt = -1;
  state.prevBlocked = false;
  state.lastTheta = state.theta;
  state.warned = false;
  const jr = $('[data-t-judge="j-run"]');
  if (jr) jr.textContent = '摆动中 —— 在右下「光电计数器」点「测量」开始计数';
  setT('scope-tag', '摆动中');
  setT('scope-hint', '点「光电计数器」的「测量」按钮开始计数');
  bench.setCounterText('--/' + state.n);
  toast('摆杆已释放 —— 点计数器「测量」开始计数');
  renderAll();
}

function stopMotion() {
  state.mode = 'idle';
  state.measuring = false;
  state.done = false;
  state.simT = 0;
  state.theta = 0;
  state.pass = 0;
  state.cnt = -1;
  state.prevBlocked = false;
  // ★ 停止只停摆动；挂/取由「挂上/取下」按钮控制（不自动取下）
  bench.update({ theta: 0, running: false, mode: 'idle' });
  setT('scope-tag', '待机');
  setT('scope-hint', '释放摆杆后，点计数器「测量」开始计数');
  renderAll();
}

/** 计数器「测量」按钮：开始计数（摆杆必须在摆） */
function startMeasure() {
  if (state.mode !== 'swing') { toast('先「释放摆杆」让它摆起来'); return; }
  if (state.simT < 0) { toast('摆杆正在挂到刀口上… 稍等'); return; }
  state.measuring = true;
  state.done = false;
  state.mStart = state.simT;
  state.cnt = -1;
  state.warned = false;
  state.T = NaN;
  setT('scope-tag', '测量中');
  setT('scope-hint', '等待光电门第一次被遮挡…');
  bench.setCounterText('--/' + state.n);
  toast('测量中 —— 摆杆摆过来挡光即开始计数');
  renderAll();
}

/** ★ 「挂上/取下」：把摆杆挂到刀口上 / 取下放回台面（仅在未摆动时） */
function toggleHang() {
  if (state.mode === 'swing') { toast('摆杆在摆 —— 先「停止」再取下'); return; }
  const on = !bench.state.hung;
  bench.setHung(on, true);
  state.measuring = false; state.done = false; state.cnt = -1; state.prevBlocked = false;
  toast(on ? '摆杆已挂到刀口上' : '摆杆已取下、放回台面');
  renderAll();
}

/** 计数器「次数」按钮：10 ↔ 30 */
function toggleN() {
  state.n = state.n === 10 ? 30 : 10;
  state.measuring = false;
  state.done = false;
  state.cnt = -1;
  setT('scope-tag', state.mode === 'swing' ? '待测量' : '待机');
  bench.setCounterText('--/' + state.n);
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
  setT('hang-btn', bench.state.hung ? '取下' : '挂上');
  setT('Tcut-val', fmt(state.Tcut, 2));
  setT('rd-th', fmt(deg(state.theta), 1));
  setT('rd-t', fmt(state.simT, 3));
  setT('rd-pass', String(state.pass));
  setT('nbtn', String(state.n));
  setT('screw-val', String(state.screwMm));
  // 计数器显示：--/n → 00/n, 01/n … → 平均周期 ms（完成）
  // ★ 「/10」「/30」后缀始终跟着当前次数 n；★ ms 取整到 1 ms（0.1 ms 精度不要）
  const suf = '/' + state.n;
  let disp = '--' + suf;
  if (state.done && isFinite(state.T)) disp = Math.round(state.T * 1000) + ' ms';
  else if (state.measuring && state.cnt >= 0) disp = String(state.cnt).padStart(2, '0') + suf;
  setT('cnt-disp', disp);
  // ★ 测量进行中：提示文字随计数推进（已开始计数 → 显示"正在计数 …"，不再停在"等待第一次被遮挡"）
  if (state.measuring) {
    const hint = state.warned ? '光电门检测不到摆杆：请调“光电门位置”使光束对准摆杆摆过的位置'
      : state.cnt < 0 ? '等待光电门第一次被遮挡…'
      : `正在计数 ${state.cnt} / ${state.n} —— 已测 ${state.cnt} 个周期`;
    setT('scope-hint', hint);
  } else if (state.mode === 'swing' && !state.done) {
    // 摆动中但未在测量（如已停止测量）→ 提示已回到待测状态
    setT('scope-hint', '点「光电计数器」的「测量」按钮开始计数');
  }
  // 3D 计数器屏幕也同步（仅内容变化时才重绘 canvas）
  if (bench._lastCounterText !== disp) {
    bench._lastCounterText = disp;
    bench.setCounterText(disp);
  }
  const jh = $('[data-t-judge="j-hole"]');
  if (jh) {
    const dir = state.h > 0 ? `重心 G 下方 ${fmt(Math.abs(state.h), 1)} cm` : `重心 G 上方 ${fmt(Math.abs(state.h), 1)} cm`;
    jh.textContent = `孔心在${dir} · 悬点（孔上缘）距 G ${fmt(Math.abs(state.h) + INSTR.holeR * 100, 1)} cm`;
  }
}

function renderTables() {
  const tb = $('[data-rows="main"]');
  if (!tb) return;
  setT('j-count', `${rec.list.length} 条`);
  if (!rec.list.length) {
    tb.innerHTML = '<tr><td class="empty" colspan="5">还没有数据</td></tr>';
    return;
  }
  tb.innerHTML = rec.list.map((r, i) => `<tr data-i="${i}">
    <td>${r.h > 0 ? '+' : ''}${fmt(r.h, 1)}</td>
    <td><b>${fmt(r.T, 3)}</b></td>
    <td>${fmt(r.T * r.T * hEffOf(r.h), 4)}</td>
    <td>${fmt(hEffOf(r.h) ** 2, 4)}</td>
    <td style="text-align:right"><button class="btn btn-ghost btn-del" data-del="${i}" title="删除这一条" style="padding:1px 6px;font-size:11px;line-height:1.4">✕</button></td>
  </tr>`).join('');
}

function renderCharts() {
  // ── T–h 曲线（x = h/m，y = T/s）★ 实测按 h 的正负分**两支**：h>0 一支（青）、h<0 一支（红）
  //   （x 用带符号的悬点距离 h_eff = ±(|h|+0.6cm)，不再取绝对值 → 负值点画在左半轴）
  const pos = rec.list.filter((r) => r.h > 0).map((r) => ({ x: hEffOf(r.h), y: r.T }));
  const neg = rec.list.filter((r) => r.h < 0).map((r) => ({ x: hEffOf(r.h), y: r.T }));   // 负值：h_eff 已带符号
  chart1.opts.xLabel = 'h / m'; chart1.opts.yLabel = 'T / s';
  chart1.opts.autoScale = false;
  chart1.opts.xMin = -0.30; chart1.opts.xMax = 0.30;
  chart1.opts.yMin = 1.00; chart1.opts.yMax = 1.80;   // ★ T–h 曲线 y 轴范围 1.00 ~ 1.80
  chart1.opts.xTickFormat = (v) => v.toFixed(2);
  chart1.opts.yTickFormat = (v) => v.toFixed(2);
  chart1.setPoints([]);                       // 主序列不用（两支用 extraSeries 分别配色）
  chart1.setExtraSeries([
    { points: pos, color: 'cyan', width: 1.8, dotR: 3.2 },
    { points: neg, color: 'rose', width: 1.8, dotR: 3.2 },
  ]);
  // 理论 T–h 曲线（左右两枝，关于 h=0 对称）
  chart1.setCurve((x) => {
    if (Math.abs(x) < 0.036) return NaN;
    const t = periodOf(Math.abs(x));
    return t > 1.80 ? NaN : t;
  }, 'amber', [5, 4]);
  chart1.render();

  // ── T²h–h² 直线 ★ 按 h 正负**分别**拟合：h>0 一组（青）、h<0 一组（红）
  const rsPos = rec.list.filter((r) => r.h > 0);
  const rsNeg = rec.list.filter((r) => r.h < 0);
  const dPos = rsPos.map((r) => ({ h: hEffOf(r.h), T: r.T }));
  const dNeg = rsNeg.map((r) => ({ h: hEffOf(r.h), T: r.T }));
  const fPos = dPos.length >= 2 ? fitT2h(dPos) : null;
  const fNeg = dNeg.length >= 2 ? fitT2h(dNeg) : null;
  fitRes = fPos; fitResPos = fPos; fitResNeg = fNeg;
  // 点：x = |h|²、y = T²·|h|（与表格 T²h 列一致）
  const p2 = (rs) => rs.map((r) => { const h = hEffOf(r.h); return { x: h * h, y: r.T * r.T * h }; });
  chart2.opts.xLabel = 'h² / m²'; chart2.opts.yLabel = 'T²·h / s²·m';
  chart2.opts.autoScale = false;
  chart2.opts.xMin = 0; chart2.opts.xMax = 0.09;
  chart2.opts.yMin = 0; chart2.opts.yMax = 0.5;
  chart2.opts.xTickFormat = (v) => v.toFixed(3);
  chart2.opts.yTickFormat = (v) => v.toFixed(2);
  chart2.setPoints([]);
  // 拟合线（各自数据 x 范围 → 两点折线、虚线、不带点）
  const lineSeg = (f, rs, color) => {
    if (!f || !rs.length) return null;
    const xs = rs.map((r) => hEffOf(r.h) ** 2);
    const x0 = Math.min(...xs), x1 = Math.max(...xs);
    return { points: [{ x: x0, y: f.a + f.b * x0 }, { x: x1, y: f.a + f.b * x1 }], color, width: 1.4, dash: [5, 4], dots: false };
  };
  chart2.setCurve(null);
  chart2.setExtraSeries([
    { points: p2(rsPos), color: 'cyan', width: 2.0, dotR: 3.4 },
    { points: p2(rsNeg), color: 'rose', width: 1.4, dotR: 2.2 },
    lineSeg(fPos, rsPos, 'cyan'),
    lineSeg(fNeg, rsNeg, 'rose'),
  ].filter(Boolean));
  chart2.render();

  $('[data-t="c1-empty"]').hidden = rec.list.length > 0;
  $('[data-t="c2-empty"]').hidden = (dPos.length + dNeg.length) >= 2;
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
  sl('[data-slider="Tcut"]', 'Tcut');
  sl('[data-slider="screw"]', 'screwMm', (v) => {
    v = clamp(v, 0, 10);
    state.screwMm = v;
    INSTR.screwPos = v / 1000;
    bench.setScrewPos(v);
    renderAll();
  });
  sl('[data-slider="gateX"]', 'gateX', (v) => { bench.setGate(v / 1000, undefined, undefined); });
  sl('[data-slider="gateY"]', 'gateY', (v) => { bench.setGate(undefined, v / 1000, undefined); });
  sl('[data-slider="gateZ"]', 'gateZ', (v) => {
    // ★ 前后（z）调节范围限制在 ±10 mm（滑杆 min/max 已改，这里再夹一次防越界）
    v = clamp(v, -10, 10);
    state.gateZ = v;
    bench.setGate(undefined, undefined, v / 1000);
  });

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
  act('hang', toggleHang);
  act('release', startRelease);
  act('stop', () => { stopMotion(); toast('已停止'); });
  act('n-toggle', toggleN);
  act('measure', startMeasure);
  act('gate-reset', () => {
    state.gateX = 0; state.gateY = 0; state.gateZ = 0;
    for (const [k, d] of [['gateX', 0], ['gateY', 0], ['gateZ', 0]]) {
      const el = $(`[data-slider="${k}"]`); if (el) el.value = String(d);
    }
    bench.setGate(0, 0, 0);
    toast('光电门已复位');
    renderAll();
  });

  // 测量数据表格：删除单条（事件委托，重绘 tbody 也不丢）
  const tbMain = $('[data-rows="main"]');
  if (tbMain) tbMain.addEventListener('click', (e) => {
    const b = e.target.closest('[data-del]');
    if (!b) return;
    const i = Number(b.dataset.del);
    if (!(i >= 0) || i >= rec.list.length) return;
    const r = rec.list.splice(i, 1)[0];
    fitRes = null; fitResPos = null; fitResNeg = null;
    toast(`已删除 h = ${r.h > 0 ? '+' : ''}${fmt(r.h, 1)} cm 那一条`);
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
    fitRes = null; fitResPos = null; fitResNeg = null; conjRes = null;
    toast('数据已清空');
    renderAll();
  });

  // 02 拟合（按 h 的正负分别拟合）
  act('compute', () => {
    if (rec.list.length < 2) { toast('至少需要 2 个不同孔位的数据'); return; }
    const mk = (rs) => rs.length >= 2 ? fitT2h(rs.map((r) => ({ h: hEffOf(r.h), T: r.T }))) : null;
    const fPos = mk(rec.list.filter((r) => r.h > 0));
    const fNeg = mk(rec.list.filter((r) => r.h < 0));
    if (!fPos && !fNeg) { toast('正、负两组各至少需要 2 个数据点'); return; }
    fitRes = fPos || fNeg; fitResPos = fPos; fitResNeg = fNeg;
    const line = (f, tag) => f ? `${tag}：g = ${fmt(f.g, 3)} m/s² · R_G = ${fmt(f.Rg, 4)} m · A = ${fmt(f.A, 4)} · B = ${fmt(f.B, 4)} · r² = ${fmt(f.r2, 4)}` : `${tag}：数据不足（<2 点）`;
    setT('r-main', fPos && fNeg ? `g = ${fmt(fPos.g, 3)} / ${fmt(fNeg.g, 3)} m/s²（h>0 / h<0）` : `${fmt((fPos || fNeg).g, 3)} m/s²`);
    setT('r-sub', `${line(fPos, 'h > 0')} ； ${line(fNeg, 'h < 0')}`);
    toast(`拟合完成：${fPos ? 'h>0 g=' + fmt(fPos.g, 3) : ''}${fPos && fNeg ? '，' : ''}${fNeg ? 'h<0 g=' + fmt(fNeg.g, 3) : ''} m/s²`);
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
  const tEl = $('[data-slider="Tcut"]'); if (tEl) tEl.value = String(state.Tcut);
  const scEl = $('[data-slider="screw"]'); if (scEl) scEl.value = String(state.screwMm);
  INSTR.screwPos = state.screwMm / 1000;
  bench.setScrewPos(state.screwMm);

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
