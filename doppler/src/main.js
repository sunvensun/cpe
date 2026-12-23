/**
 * 多普勒效应的研究与应用 —— 主控制器
 * 物理引擎（core/doppler.js）→ 3D 装置（scene/bench.js，含主机 LCD）→ 数据表 / 曲线 / 判据
 *
 * 教材：反射式多普勒超声综合实验仪（f0 = 40 kHz，小车带铝板反射，光电门参考测速）
 *   01 多普勒效应验证（测声速）：7 档转速 × 靠近 / 远离 × 6 次；
 *        主机不设方向菜单：默认先靠近（左→右），停在限位后按 OK 换向（远离），再按 OK 又靠近，
 *        循环往复测量，按返回才回到参数设置改转速；
 *        作 k–v、k′–v 直线，斜率即声速 u，与 u = 331.45·√(1+t/273.15) 比较
 *   02 超声测速：用实验一的 u 与测得的 Δf 反求 v = k·u，与光电门速度比较
 *   03 绘制速度曲线：匀速 / 匀加速（只观察，不记数据）
 *
 * 主机 LCD 是"真"界面：主菜单 → 参数设置 → 是/否确认 → 测量 → 结果，按键由
 * 3D 面板上的蓝键（bench.onPick）与左栏按钮共同驱动，同一份 state.mode。
 */
import {
  INSTR, vNomOf, uOfTemp, accelOf, simulateRun,
  mean, relErrPct, fitLine, clamp,
} from './core/doppler.js';
import { DopplerBench } from './scene/bench.js';
import { MiniChart } from './ui/chart.js';
import { theme, applyTokens, savedTheme, saveTheme } from './ui/theme.js';

const MENU = ['多普勒效应验证（声速测定）', '超声测速', '绘制速度曲线'];
const EXPS = ['speed', 'speed2', 'curve'];
const PCTS = INSTR.speeds;            // [20,30,…,80]
const PRESETS = INSTR.presets;        // 速度1/2/3 → 30/50/70 %
const REP = INSTR.reps;               // 6
const TOTAL1 = PCTS.length * 2 * REP; // 84
const TOTAL2 = PRESETS.length * 2 * REP; // 36
const BATCH_TS = 4.5;                 // 自动测量时的时间倍率（LCD 读数仍是真值）

const EXP_META = {
  speed: { title: '实验 01 · 多普勒效应验证（测声速）', ctrl: '测声速 · 电机与测量', lcd: '多普勒效应验证（测声速）', view: 'iso', tab: 'data' },
  speed2: { title: '实验 02 · 超声测速', ctrl: '超声测速 · 频差反求速度', lcd: '超声测速', view: 'rail', tab: 'data' },
  curve: { title: '实验 03 · 绘制速度曲线', ctrl: '速度曲线 · 匀速与匀加速', lcd: '绘制速度曲线', view: 'iso', tab: 'curve' },
};

// ═══════════════════════════════════════════ 状态
const state = {
  exp: 'speed',
  pct: 40, dir: 1,
  temp: INSTR.tempDef,
  preset: 0,
  cmode: 'uniform', cpct: 40, v0Pct: 30, accelPct: 2,

  mode: 'set',            // menu | set | confirm | run | result | curve（= LCD 页面）
  menuSel: 0, focus: 0,

  cartX: INSTR.xL,
  run: null, queue: [], batch: false,
  curve: null,
  last: null,             // 最近一趟 { sample, kind, preset }
  lastCurve: null,        // 最近一次画完的速度曲线
  home: null,             // 回左限位动画 { x0, t0, dur, after }
};

/** rec.speed[`pct|dir`] = [{df, v, k, vTrue, temp}]；rec.speed2[`preset|dir`] = 同上 */
const rec = { speed: {}, speed2: {} };

// ═══════════════════════════════════════════ DOM 工具
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const setT = (k, txt) => $$(`[data-t="${k}"]`).forEach((el) => { if (el.textContent !== txt) el.textContent = txt; });

const bench = new DopplerBench($('#stage'));
const chart = new MiniChart($('[data-chart="main"]'), {
  xLabel: 'k', yLabel: 'v / (m·s⁻¹)', color: 'cyan', autoScale: true,
  xTickFormat: (v) => v.toFixed(4), yTickFormat: (v) => v.toFixed(2),
});

// ═══════════════════════════════════════════ 数据访问
const k1 = (pct, dir) => `${pct}|${dir}`;
const k2 = (preset, dir) => `${preset}|${dir}`;
const list1 = (pct, dir) => rec.speed[k1(pct, dir)] || [];
const list2 = (preset, dir) => rec.speed2[k2(preset, dir)] || [];
const avgOf = (a, f) => (a.length ? a.reduce((s, r) => s + f(r), 0) / a.length : NaN);

function stat1(pct, dir) {
  const a = list1(pct, dir);
  return { n: a.length, df: avgOf(a, (r) => r.df), v: avgOf(a, (r) => r.v), k: avgOf(a, (r) => r.k) };
}
function stat2(preset, dir) {
  const a = list2(preset, dir);
  const u = uExp1();
  return {
    n: a.length, df: avgOf(a, (r) => r.df), k: avgOf(a, (r) => r.k),
    vGate: avgOf(a, (r) => r.v),
    vCalc: a.length && Number.isFinite(u) ? avgOf(a, (r) => r.k * u) : NaN,
  };
}
const countAll1 = () => PCTS.reduce((s, p) => s + Math.min(REP, list1(p, 1).length) + Math.min(REP, list1(p, -1).length), 0);
const countAll2 = () => PRESETS.reduce((s, _, i) => s + Math.min(REP, list2(i, 1).length) + Math.min(REP, list2(i, -1).length), 0);

/** 实验一的两条拟合直线（7 档均值）与采用的 u（两条斜率的平均） */
function fits1() {
  const mk = (dir) => {
    const pts = [];
    for (const p of PCTS) {
      const s = stat1(p, dir);
      // ★ 横轴 k（k′）、纵轴 v：v = k·u → 直线斜率才是声速 u（横 v 纵 k 得到的是 1/u）
      if (s.n > 0) pts.push({ x: s.k, y: s.v, pct: p });
    }
    return { ...fitLine(pts), n: pts.length, pts };
  };
  const near = mk(1), far = mk(-1);
  const us = [near.slope, far.slope].filter((v) => Number.isFinite(v));
  return { near, far, u: us.length ? mean(us) : NaN };
}
const uExp1 = () => fits1().u;
const uTh = () => uOfTemp(state.temp);

const isBusy = () => !!(state.run || state.queue.length || (state.curve && !state.curve.done) || state.home);

// ═══════════════════════════════════════════ LCD 页面模型
function setModel() {
  if (state.exp === 'speed') {
    const n = Math.min(REP, list1(state.pct, 1).length), m = Math.min(REP, list1(state.pct, -1).length);
    return {
      title: '多普勒效应验证（测声速）', sub: '参数设置',
      rows: [
        { label: '电机转速', value: `${state.pct} %`, adjust: true },
        { label: '开始测量', value: '' },
      ],
      status: `本档 靠近 ${n}/6 · 远离 ${m}/6`,
      hint: '↑↓ 选择   ←→ 调节   OK 确认   返回 主菜单',
    };
  }
  if (state.exp === 'speed2') {
    const p = PRESETS[state.preset];
    const u = uExp1();
    const n = Math.min(REP, list2(state.preset, 1).length), m = Math.min(REP, list2(state.preset, -1).length);
    return {
      title: '超声测速', sub: '速度选择',
      rows: [
        { label: '速度预设', value: `速度${state.preset + 1} · ${p.pct} %`, adjust: true },
        { label: '开始测量', value: '' },
      ],
      status: Number.isFinite(u) ? `u = ${u.toFixed(1)} m/s  ·  本档 ${n}/6 · ${m}/6` : '还没有声速 u：先完成实验一',
      statusColor: Number.isFinite(u) ? undefined : '#ffd166',
      hint: '↑↓ 选择   ←→ 调节   OK 确认   返回 主菜单',
    };
  }
  const uniform = state.cmode === 'uniform';
  const rows = uniform
    ? [
      { label: '运动模式', value: '匀速', adjust: true },
      { label: '电机转速', value: `${state.cpct} %`, adjust: true },
      { label: '开始绘制', value: '' },
    ]
    : [
      { label: '运动模式', value: '匀加速', adjust: true },
      { label: '初速度', value: `${state.v0Pct} %`, adjust: true },
      { label: '加速度', value: `${state.accelPct} %`, adjust: true },
      { label: '开始绘制', value: '' },
    ];
  return {
    title: '绘制速度曲线', sub: '绘图设置', rows,
    status: uniform ? `v = ${vNomOf(state.cpct).toFixed(2)} m/s` : `v₀ = ${vNomOf(state.v0Pct).toFixed(2)}  a = ${accelOf(state.accelPct).toFixed(2)} m/s²`,
    hint: '↑↓ 选择   ←→ 调节   OK 确认   返回 主菜单',
  };
}

function resultScreen() {
  const L = state.last;
  const s = L.sample;
  const near = s.dir > 0;
  const is2 = L.kind === 'speed2';
  const n = is2 ? list2(L.preset, s.dir).length : list1(s.pct, s.dir).length;
  const lines = [
    { label: '频差 Δf', value: `${s.df.toFixed(0)} Hz`, color: '#ffd166' },
    { label: near ? '归一化频移 k' : '归一化频移 k′', value: s.k.toExponential(3), color: '#57e6ff' },
    { label: '光电门速度 v', value: `${s.v.toFixed(4)} m/s`, color: '#7dffc4' },
  ];
  if (is2) {
    const u = uExp1();
    lines.push({ label: '多普勒测速 k·u', value: Number.isFinite(u) ? `${(s.k * u).toFixed(4)} m/s` : '—', color: '#7dffc4' });
  }
  return {
    type: 'result', title: '测量完成',
    label: is2 ? `速度${L.preset + 1} · 第 ${n} 次` : `第 ${n} 次 · ${near ? '靠近' : '远离'}`,
    tag: `${s.pct} % · ${near ? '靠近' : '远离'}`,
    lines,
    hint: `OK 继续（${near ? '远离' : '靠近'}）    返回 设置`,
  };
}

function screenOf() {
  const m = state.mode;
  if (m === 'menu') return { type: 'menu', sel: state.menuSel, items: MENU };
  if (m === 'confirm') {
    return {
      type: 'set', title: EXP_META[state.exp].lcd,
      sub: state.exp === 'curve' ? '确认后开始绘制速度曲线' : '确认后开始往复测量（先靠近）',
      focus: state.focus + 1,
      rows: [{ label: '是否开始？' }, { label: '是', value: '开始' }, { label: '否', value: '返回' }],
      hint: '↑↓ 选择   OK 确认   返回 取消',
    };
  }
  if (m === 'run' && state.run) {
    const r = state.run;
    if (r.phase === 'pos') {
      return {
        type: 'run', title: '定位中', line1: '小车驶向起始限位', line2: r.posText || '',
        progress: Math.round(r.progress * 50) / 50, phase: 'before',
        waitText: '定位完成后再开始测量…', hint: '返回 中止回设置   复位 回主菜单',
      };
    }
    const q = Math.round(r.progress * 40) / 40;
    return {
      type: 'run', title: r.title, line1: r.line1, line2: r.line2,
      progress: q, phase: r.gateDone ? 'after' : 'before',
      df: r.gateDone ? r.sample.df : null,
      v: r.gateDone ? r.sample.v : null,
      k: r.gateDone ? r.sample.k : null,
      waitText: '小车经过中间光电门后给出读数…', hint: '返回 中止回设置   复位 回主菜单',
    };
  }
  if (m === 'result' && state.last) return resultScreen();
  if (m === 'curve' && state.curve) {
    const c = state.curve;
    return {
      type: 'curve', title: '绘制速度曲线',
      modeLabel: c.mode === 'uniform' ? '匀速运动' : '匀加速运动',
      params: c.mode === 'uniform'
        ? `转速 ${c.pct} % · v = ${c.v0.toFixed(2)} m/s`
        : `v₀ = ${c.v0.toFixed(2)} m/s · a = ${c.a.toFixed(2)} m/s²`,
      xMax: c.xMax, yMax: c.yMax, pts: c.pts, running: !c.done,
      t: c.t, v: c.v, note: c.done ? '绘制完成' : '绘制中',
      hint: '复位 回左限位   返回 退出',
    };
  }
  const sm = setModel();
  return { type: 'set', title: sm.title, sub: sm.sub, focus: state.focus, rows: sm.rows, status: sm.status, statusColor: sm.statusColor, hint: sm.hint };
}

// ═══════════════════════════════════════════ 测量流程
function openConfirm() {
  if (isBusy()) { flash('小车正在运行：先等这一趟结束，或按「复位」', 'warn'); return; }
  if (state.exp === 'speed2' && !Number.isFinite(uExp1())) {
    flash('还没有声速 u：先在 01 完成实验一', 'off');
    renderJudges();
    return;
  }
  if (state.exp !== 'curve') state.dir = 1;   // 每次新的测量都从「靠近」开始
  state.mode = 'confirm';
  state.focus = 0;
  renderAll();
}

function confirmYes() {
  state.focus = 0;
  if (state.exp === 'curve') { startCurve(); return; }
  state.queue.length = 0;
  state.batch = false;
  if (state.exp === 'speed') {
    state.queue = [{ kind: 'speed', pct: state.pct, dir: state.dir, ts: 1 }];
  } else {
    if (!Number.isFinite(uExp1())) {
      enterSet();
      flash('还没有声速 u：先在 01 完成实验一', 'off');
      renderAll();
      return;
    }
    state.queue = [{ kind: 'speed2', pct: PRESETS[state.preset].pct, preset: state.preset, dir: state.dir, ts: 1 }];
  }
  startNext(performance.now());
  renderAll();
}

/** 取队首开始一趟（ts：时间倍率；测量值本身不受影响） */
function startNext(now) {
  if (state.run || state.curve || state.home) return;
  const item = state.queue.shift();
  if (!item) {
    state.batch = false;
    renderAll();
    return;
  }
  const pct = item.pct, dir = item.dir;
  const ts = item.ts || 1;
  state.dir = dir;             // 当前这趟的方向（读数 / 状态栏跟着走）
  const startX = dir > 0 ? INSTR.xL : INSTR.xR;
  const endX = dir > 0 ? INSTR.xR : INSTR.xL;
  const sample = simulateRun({ pct, dir, temp: state.temp });
  const near = dir > 0;
  const r = {
    kind: item.kind, preset: item.preset, pct, dir, ts, sample,
    title: item.kind === 'speed2' ? '超声测速' : '多普勒效应验证（测声速）',
    line1: item.kind === 'speed2' ? `速度${item.preset + 1} · ${near ? '靠近探头' : '远离探头'}` : `小车${near ? '靠近探头' : '远离探头'}`,
    line2: `转速 ${pct} % · 第 ${(item.kind === 'speed2' ? list2(item.preset, dir).length : list1(pct, dir).length) + 1} 次`,
    t: 0, progress: 0, t0: now, phase: 'go', gateDone: false,
    x0: startX, x1: endX, v: sample.v,
  };
  state.mode = 'run';
  state.run = r;
  state.curve = null;
  if (Math.abs(state.cartX - startX) > 0.002) {
    r.phase = 'pos';
    r.posText = near ? '驶向左限位（起始端）' : '驶向右限位（起始端）';
    r.posFrom = state.cartX;
    r.posDur = Math.max(240, Math.abs(startX - state.cartX) / (Math.max(0.3, r.v) * (ts > 1 ? 9 : 4)) * 1000);
  } else {
    state.cartX = startX;
  }
  renderAll();
}

function stepRun(now) {
  const r = state.run;
  if (!r) return;
  if (r.phase === 'pos') {
    const k = clamp((now - r.t0) / r.posDur, 0, 1);
    state.cartX = r.posFrom + (r.x0 - r.posFrom) * k;
    r.progress = k;
    if (k >= 1) {
      r.phase = 'go'; r.t0 = now; r.progress = 0; state.cartX = r.x0;
    }
    return;
  }
  const t = ((now - r.t0) / 1000) * r.ts;
  r.t = t;
  const span = Math.abs(r.x1 - r.x0);
  const x = r.x0 + Math.sign(r.x1 - r.x0) * r.v * t;
  state.cartX = r.dir > 0 ? Math.min(r.x1, x) : Math.max(r.x1, x);
  r.progress = clamp(Math.abs(state.cartX - r.x0) / span, 0, 1);
  if (!r.gateDone) {
    // 挡光片后沿离开中间门才出读数（计时从挡光开始到挡光结束，Δt 跨越整片 50 mm）
    const half = INSTR.flagLen / 2;
    const passed = r.dir > 0 ? state.cartX >= INSTR.gateMidX + half : state.cartX <= INSTR.gateMidX - half;
    if (passed) r.gateDone = true;
  }
  if (r.progress >= 1) finishRun(now);
}

function finishRun(now) {
  const r = state.run;
  state.run = null;
  state.cartX = r.x1;
  const s = r.sample;
  state.last = { sample: s, kind: r.kind, preset: r.preset };
  if (r.kind === 'speed') {
    (rec.speed[k1(s.pct, s.dir)] ||= []).push({ df: s.df, v: s.v, k: s.k, vTrue: s.vTrue, temp: state.temp });
  } else {
    (rec.speed2[k2(r.preset, s.dir)] ||= []).push({ df: s.df, v: s.v, k: s.k, vTrue: s.vTrue, temp: state.temp });
  }
  state.mode = 'result';
  state.focus = 0;
  const more = state.queue.length > 0;
  if (more) {
    state.nextAt = now + 200;
  } else if (state.batch) {
    state.batch = false;
    const n = state.exp === 'speed' ? countAll1() : countAll2();
    const tot = state.exp === 'speed' ? TOTAL1 : TOTAL2;
    flash(n >= tot ? `全部测完：${n} / ${tot} 趟 ✓` : `自动测量结束：已测 ${n} / ${tot} 趟`, 'ok', 2800);
  }
  renderAll();
}

// ═══════════════════════════════════════════ 实验三：速度曲线
function startCurve() {
  state.queue.length = 0;
  state.run = null;
  if (Math.abs(state.cartX - INSTR.xL) > 0.002) {
    // 回位结束仍停留在实验三的设置页才开画（中途切实验 / 按返回 / 复位都不再触发）
    state.home = {
      x0: state.cartX, t0: performance.now(), dur: 420,
      after: () => { if (state.exp === 'curve' && state.mode === 'set') startCurveNow(); },
    };
    state.mode = 'set';
    flash('先把小车送回左限位…');
    renderAll();
    return;
  }
  startCurveNow();
}

function startCurveNow() {
  const uniform = state.cmode === 'uniform';
  const v0 = uniform ? vNomOf(state.cpct) : vNomOf(state.v0Pct);
  const a = uniform ? 0 : accelOf(state.accelPct);
  const L = INSTR.travel;
  const T = uniform ? L / v0 : (-v0 + Math.sqrt(v0 * v0 + 2 * a * L)) / a;
  const xMax = [1, 1.5, 2, 2.5, 3, 3.5, 4, 5].find((v) => v >= T * 1.08) || 6;
  const vEnd = uniform ? v0 : v0 + a * T;
  const yMax = Math.ceil((vEnd * 1.2) / 0.2) * 0.2;
  state.curve = {
    mode: state.cmode, v0, a, T, vEnd, xMax, yMax,
    t: 0, t0: performance.now(), v: v0, pts: [], done: false,
    pct: state.cpct, v0Pct: state.v0Pct, accelPct: state.accelPct,
  };
  state.cartX = INSTR.xL;
  state.mode = 'curve';
  renderAll();
  flash(uniform ? '正在绘制匀速运动的 v–t 曲线' : '正在绘制匀加速运动的 v–t 曲线');
}

function stepCurve(now) {
  const c = state.curve;
  if (!c || c.done) return;
  const t = Math.min(c.T, (now - c.t0) / 1000);
  c.t = t;
  const s = c.v0 * t + 0.5 * c.a * t * t;
  state.cartX = Math.min(INSTR.xR, INSTR.xL + s);
  c.v = c.v0 + c.a * t;
  const lastP = c.pts[c.pts.length - 1];
  if (!lastP || t - lastP.x >= 0.03 || t >= c.T) c.pts.push({ x: t, y: c.v });
  if (t >= c.T) {
    c.done = true;
    c.v = c.vEnd;
    state.lastCurve = c;
    state.cartX = INSTR.xR;
    renderAll();
    flash(`曲线绘制完成：${c.mode === 'uniform' ? '匀速' : '匀加速'}　t = ${c.T.toFixed(2)} s　末速度 ${c.vEnd.toFixed(3)} m/s`, 'ok', 2800);
  }
}

function stopCurve() {
  state.curve = null;
  enterSet();
  renderAll();
}

// ═══════════════════════════════════════════ 回位 / 复位
function stepHome(now) {
  const h = state.home;
  if (!h) return;
  const k = clamp((now - h.t0) / h.dur, 0, 1);
  state.cartX = h.x0 + (INSTR.xL - h.x0) * k;
  if (k >= 1) {
    state.home = null;
    state.cartX = INSTR.xL;
    if (h.after) h.after(now);
  }
}

function doReset() {
  state.queue.length = 0;
  state.run = null;
  state.curve = null;
  state.batch = false;
  state.mode = 'menu';
  state.menuSel = EXPS.indexOf(state.exp);
  state.focus = 0;
  state.dir = 1;
  if (Math.abs(state.cartX - INSTR.xL) > 0.002) {
    state.home = { x0: state.cartX, t0: performance.now(), dur: 420, after: null };
  } else {
    state.cartX = INSTR.xL;
    state.home = null;
  }
  renderAll();
  flash('已复位：小车回左限位');
}

// ═══════════════════════════════════════════ 按键（3D 面板 / LCD 菜单）
/** 回到参数设置页：方向复位为默认「靠近」 */
function enterSet() {
  state.mode = 'set';
  state.focus = 0;
  state.dir = 1;
  state.nextAt = 0;
}

/** 结果页按 OK：小车从停下的那个限位直接掉头，接着测下一趟（靠近 ⇄ 远离，循环往复） */
function continueRun() {
  const L = state.last;
  if (state.exp === 'curve' || !L || isBusy()) return;
  const dir = -(L.sample.dir || 1);
  if (L.kind === 'speed2' && !Number.isFinite(uExp1())) { flash('还没有声速 u：先在 01 完成实验一', 'off'); return; }
  state.queue = [L.kind === 'speed'
    ? { kind: 'speed', pct: L.sample.pct, dir, ts: 1 }
    : { kind: 'speed2', pct: PRESETS[L.preset].pct, preset: L.preset, dir, ts: 1 }];
  state.batch = false;
  startNext(performance.now());
  renderAll();
}

function adjustRow(i, d) {
  if (state.exp === 'speed') {
    if (i === 0) state.pct = clamp(state.pct + d * 10, 20, 80);
  } else if (state.exp === 'speed2') {
    if (i === 0) state.preset = (state.preset + d + PRESETS.length) % PRESETS.length;
  } else {
    const uniform = state.cmode === 'uniform';
    if (i === 0) state.cmode = uniform ? 'accel' : 'uniform';
    else if (uniform) {
      if (i === 1) state.cpct = clamp(state.cpct + d * 10, 20, 80);
    } else if (i === 1) state.v0Pct = clamp(state.v0Pct + d * 10, 20, 50);
    else if (i === 2) state.accelPct = clamp(state.accelPct + d, 1, 5);
    state.focus = clamp(state.focus, 0, setModel().rows.length - 1);
  }
}

function handleKey(k) {
  const m = state.mode;
  if (k === 'reset') { doReset(); return; }

  if (m === 'menu') {
    if (k === 'up') state.menuSel = (state.menuSel + MENU.length - 1) % MENU.length;
    else if (k === 'down') state.menuSel = (state.menuSel + 1) % MENU.length;
    else if (k === 'ok') { gotoExp(EXPS[state.menuSel], { fromMenu: true }); return; }
    renderAll();
    return;
  }
  if (m === 'set') {
    const rows = setModel().rows;
    state.focus = clamp(state.focus, 0, rows.length - 1);
    if (k === 'up') state.focus = (state.focus + rows.length - 1) % rows.length;
    else if (k === 'down') state.focus = (state.focus + 1) % rows.length;
    else if (k === 'left' || k === 'right') adjustRow(state.focus, k === 'right' ? 1 : -1);
    else if (k === 'ok') {
      if (state.focus === rows.length - 1) { openConfirm(); return; }
      adjustRow(state.focus, 1);
    } else if (k === 'back') { state.mode = 'menu'; state.menuSel = EXPS.indexOf(state.exp); state.focus = 0; state.dir = 1; }
    renderAll();
    return;
  }
  if (m === 'confirm') {
    if (k === 'up' || k === 'down' || k === 'left' || k === 'right') state.focus = state.focus === 0 ? 1 : 0;
    else if (k === 'ok') {
      if (state.focus === 0) { confirmYes(); return; }
      enterSet();
    } else if (k === 'back') { enterSet(); }
    renderAll();
    return;
  }
  if (m === 'run') {
    if (k === 'back') {
      // 中止这一趟：停在原地，回到参数设置（下一次开始会先自动定位回左限位）
      state.queue.length = 0; state.run = null; state.batch = false;
      enterSet();
      renderAll();
      flash('已停止，回到参数设置：可改转速后重新开始');
    }
    return;
  }
  if (m === 'result') {
    if (k === 'ok') { continueRun(); return; }
    if (k === 'back') { enterSet(); renderAll(); }
    return;
  }
  if (m === 'curve') {
    if (k === 'back') stopCurve();
    else if (k === 'ok' && state.curve?.done) { state.curve = null; state.mode = 'set'; state.focus = 0; renderAll(); }
    return;
  }
}

// ═══════════════════════════════════════════ 左栏动作
function batch6() {
  if (isBusy()) { flash('小车正在运行：先等这一趟结束，或按「复位」', 'warn'); return; }
  const items = [];
  if (state.exp === 'speed') {
    for (const dir of [1, -1]) {
      const have = list1(state.pct, dir).length;
      for (let i = have; i < REP; i++) items.push({ kind: 'speed', pct: state.pct, dir, ts: BATCH_TS });
    }
    if (!items.length) { flash(`本档 ${state.pct} % 的靠近、远离各 6 次都已测满`, 'ok'); return; }
  } else if (state.exp === 'speed2') {
    if (!Number.isFinite(uExp1())) { flash('还没有声速 u：先在 01 完成实验一', 'off'); renderJudges(); return; }
    for (const dir of [1, -1]) {
      const have = list2(state.preset, dir).length;
      for (let i = have; i < REP; i++) items.push({ kind: 'speed2', pct: PRESETS[state.preset].pct, preset: state.preset, dir, ts: BATCH_TS });
    }
    if (!items.length) { flash(`速度${state.preset + 1} 的靠近、远离各 6 次都已测满`, 'ok'); return; }
  } else return;
  state.queue = items;
  state.batch = true;
  startNext(performance.now());
  renderAll();
}

function batchAll() {
  if (state.exp !== 'speed') return;
  if (isBusy()) { flash('小车正在运行：先等这一趟结束，或按「复位」', 'warn'); return; }
  const items = [];
  for (const pct of PCTS) {
    for (const dir of [1, -1]) {
      const have = list1(pct, dir).length;
      for (let i = have; i < REP; i++) items.push({ kind: 'speed', pct, dir, ts: BATCH_TS });
    }
  }
  if (!items.length) { flash('实验一的 84 趟已经全部测完 ✓', 'ok'); return; }
  state.queue = items;
  state.batch = true;
  startNext(performance.now());
  flash(`自动测量实验一：共 ${items.length} 趟，可在主机屏看编号`, 'ok', 2400);
  renderAll();
}

function clearAll1() {
  if (isBusy()) { flash('小车正在运行：先等这一趟结束，或按「复位」', 'warn'); return; }
  rec.speed = {};
  state.last = state.last?.kind === 'speed' ? null : state.last;
  if (state.exp === 'speed') enterSet();
  renderAll();
  flash('已清空实验一的数据');
}
function clearAll2() {
  if (isBusy()) { flash('小车正在运行：先等这一趟结束，或按「复位」', 'warn'); return; }
  rec.speed2 = {};
  state.last = state.last?.kind === 'speed2' ? null : state.last;
  if (state.exp === 'speed2') enterSet();
  renderAll();
  flash('已清空实验二的数据');
}

// ═══════════════════════════════════════════ 渲染（DOM）
function renderControls() {
  const rows = setModel().rows;
  state.focus = clamp(state.focus, 0, rows.length - 1);

  $$('[data-pct]').forEach((b) => {
    const on = Number(b.dataset.pct) === state.pct;
    b.classList.toggle('is-on', on); b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  $$('[data-preset]').forEach((b) => {
    const on = Number(b.dataset.preset) === state.preset;
    b.classList.toggle('is-on', on); b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  $$('[data-cmode]').forEach((b) => {
    const on = b.dataset.cmode === state.cmode;
    b.classList.toggle('is-on', on); b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  $$('[data-cpct]').forEach((b) => {
    const on = Number(b.dataset.cpct) === state.cpct;
    b.classList.toggle('is-on', on); b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  $$('[data-v0]').forEach((b) => {
    const on = Number(b.dataset.v0) === state.v0Pct;
    b.classList.toggle('is-on', on); b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  $$('[data-acc]').forEach((b) => {
    const on = Number(b.dataset.acc) === state.accelPct;
    b.classList.toggle('is-on', on); b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  $$('[data-cgrp]').forEach((el) => {
    el.style.display = el.dataset.cgrp === state.cmode ? '' : 'none';
  });

  const sl = $('[data-slider="temp"]');
  if (sl && Number(sl.value) !== state.temp) sl.value = String(state.temp);
  $$('[data-val="temp"]').forEach((el) => { el.textContent = state.temp.toFixed(1); });

  const busy = isBusy();
  $$('[data-action="run"]').forEach((b) => { b.disabled = busy; });
  $$('[data-action="batch6"]').forEach((b) => { b.disabled = busy || state.exp === 'curve'; });
  $$('[data-action="batchall"]').forEach((b) => { b.disabled = busy; });
  $$('[data-action="draw"]').forEach((b) => { b.disabled = busy; });
  $$('[data-action="stop"]').forEach((b) => { b.disabled = !(state.curve && !state.curve.done); });
  $$('[data-action="home"]').forEach((b) => { b.disabled = false; });
  $$('[data-action="clearall"], [data-action="clear2"]').forEach((b) => { b.disabled = busy; });
}

function renderReadout() {
  const c = state.curve;
  let pctShow = state.pct;
  let dirShow = state.dir > 0 ? '靠近' : '远离';
  if (state.exp === 'speed2') pctShow = PRESETS[state.preset].pct;
  else if (state.exp === 'curve') {
    pctShow = c ? Math.max(1, Math.round(c.v / 0.01)) : (state.cmode === 'uniform' ? state.cpct : state.v0Pct);
    dirShow = state.cmode === 'uniform' ? '匀速' : '匀加速';
  }
  setT('rd-pct', String(pctShow));
  setT('rd-dir', dirShow);
  setT('rd-x', String(Math.round((state.cartX - INSTR.xL) * 1000)));
  const r = state.run;
  if (r && r.gateDone) {
    setT('rd-df', r.sample.df.toFixed(0));
    setT('rd-v', r.sample.v.toFixed(4));
    setT('rd-k', r.sample.k.toExponential(3));
  } else if (state.mode === 'result' && state.last) {
    const s = state.last.sample;
    setT('rd-df', s.df.toFixed(0));
    setT('rd-v', s.v.toFixed(4));
    setT('rd-k', s.k.toExponential(3));
  } else if (c) {
    setT('rd-df', '—');
    setT('rd-v', c.v.toFixed(4));
    setT('rd-k', '—');
  } else {
    setT('rd-df', '—');
    setT('rd-v', '—');
    setT('rd-k', '—');
  }
  setT('rd-u', uTh().toFixed(1));
}

function renderTables() {
  // 01 当前状态卡
  setT('st-set', `${state.pct} % ${state.dir > 0 ? '靠近' : '远离'}`);
  setT('st-cur', `${Math.min(REP, list1(state.pct, 1).length)} / ${Math.min(REP, list1(state.pct, -1).length)}`);
  setT('st-prog', `${countAll1()} / ${TOTAL1}`);
  setT('st-temp', state.temp.toFixed(1));
  setT('st-uth', uTh().toFixed(1));

  // 表 1（靠近）/ 表 1′（远离）
  const mk = (dir) => PCTS.map((p) => {
    const s = stat1(p, dir);
    const cur = state.exp === 'speed' && p === state.pct ? ' class="is-current"' : '';
    if (!s.n) return `<tr${cur}><td class="mono">${p} %</td><td class="mono">—</td><td class="mono">—</td><td class="mono">—</td><td class="mono">—</td></tr>`;
    return `<tr${cur}><td class="mono">${p} %</td><td class="mono">${s.n}</td><td class="mono">${s.df.toFixed(1)}</td><td class="mono">${s.v.toFixed(3)}</td><td class="mono">${s.k.toFixed(5)}</td></tr>`;
  }).join('');
  const t1n = $('[data-rows="t1n"]'); if (t1n) t1n.innerHTML = mk(1);
  const t1f = $('[data-rows="t1f"]'); if (t1f) t1f.innerHTML = mk(-1);
  setT('t1-badge', `${PCTS.filter((p) => list1(p, 1).length).length} / ${PCTS.length}`);
  setT('t1f-badge', `${PCTS.filter((p) => list1(p, -1).length).length} / ${PCTS.length}`);
  setT('t2-badge', `${PRESETS.reduce((s, _, i) => s + (list2(i, 1).length ? 1 : 0) + (list2(i, -1).length ? 1 : 0), 0)} / ${PRESETS.length * 2}`);

  const f = fits1();
  const ut = uTh();
  const rowOf = (name, fit, color, last = false) => {
    if (!Number.isFinite(fit.slope)) return `<tr><td>${name}</td><td class="mono">—</td><td class="mono">—</td><td class="mono">—</td><td class="mono">—</td></tr>`;
    return `<tr${last ? ' class="emph"' : ''}><td>${name}</td><td class="mono"><b>${fit.slope.toFixed(2)}</b></td><td class="mono">${fit.intercept.toFixed(5)}</td><td class="mono">${fit.r2.toFixed(4)}</td><td class="mono">${relErrPct(fit.slope, ut).toFixed(2)} %</td></tr>`;
  };
  const tf = $('[data-rows="fits"]');
  if (tf) {
    tf.innerHTML = rowOf('靠近 k–v', f.near) +
      rowOf('远离 k′–v', f.far) +
      (Number.isFinite(f.u) ? `<tr class="emph"><td>采用 u</td><td class="mono"><b>${f.u.toFixed(2)}</b></td><td class="mono">—</td><td class="mono">—</td><td class="mono">${relErrPct(f.u, ut).toFixed(2)} %</td></tr>` : '');
  }

  // 表 2：3 个预设 × 2 个方向
  const t2 = $('[data-rows="t2"]');
  if (t2) {
    let html = '';
    for (let i = 0; i < PRESETS.length; i++) {
      for (const dir of [1, -1]) {
        const s = stat2(i, dir);
        const cur = state.exp === 'speed2' && i === state.preset && dir === state.dir ? ' class="is-current"' : '';
        if (!s.n) {
          html += `<tr${cur}><td>速度${i + 1}</td><td>${dir > 0 ? '靠近' : '远离'}</td><td class="mono">—</td><td class="mono">—</td><td class="mono">—</td><td class="mono">—</td></tr>`;
        } else {
          const err = relErrPct(s.vCalc, s.vGate);
          html += `<tr${cur}><td>速度${i + 1}</td><td>${dir > 0 ? '靠近' : '远离'}</td><td class="mono">${s.df.toFixed(1)}</td><td class="mono">${Number.isFinite(s.vCalc) ? s.vCalc.toFixed(3) : '—'}</td><td class="mono">${s.vGate.toFixed(3)}</td><td class="mono">${Number.isFinite(err) ? err.toFixed(2) + ' %' : '—'}</td></tr>`;
        }
      }
    }
    t2.innerHTML = html;
  }

  // 03 最近一次绘制
  const c = state.curve;
  if (state.exp === 'curve') {
    if (c) {
      setT('c-mode', c.mode === 'uniform' ? '匀速' : '匀加速');
      setT('c-set', c.mode === 'uniform' ? `${c.pct} % · v = ${c.v0.toFixed(2)} m/s` : `v₀ = ${c.v0.toFixed(2)} m/s，a = ${c.a.toFixed(2)} m/s²`);
      setT('c-dur', (c.done ? c.T : c.t).toFixed(2));
      setT('c-vend', c.v.toFixed(3));
      setT('c-pts', String(c.pts.length));
    } else if (state.lastCurve) {
      const q = state.lastCurve;
      setT('c-mode', q.mode === 'uniform' ? '匀速' : '匀加速');
      setT('c-set', q.mode === 'uniform' ? `${q.pct} % · v = ${q.v0.toFixed(2)} m/s` : `v₀ = ${q.v0.toFixed(2)} m/s，a = ${q.a.toFixed(2)} m/s²`);
      setT('c-dur', q.T.toFixed(2));
      setT('c-vend', q.vEnd.toFixed(3));
      setT('c-pts', String(q.pts.length));
    } else {
      setT('c-mode', '—'); setT('c-set', '—'); setT('c-dur', '—'); setT('c-vend', '—'); setT('c-pts', '0');
    }
  }
}

function judge(key, html, kind = '') {
  $$(`[data-judge="${key}"]`).forEach((el) => {
    if (el.innerHTML !== html) el.innerHTML = html;
    el.classList.toggle('ok', kind === 'ok');
    el.classList.toggle('bad', kind === 'bad');
  });
}

function renderJudges() {
  const ut = uTh();
  judge('pct', `${state.pct} % · 名义速率 ${vNomOf(state.pct).toFixed(3)} m/s` + (state.mode === 'run' ? ' · 运行中' : ''));
  judge('utheory', `u理论 = ${ut.toFixed(1)} m/s（t = ${state.temp.toFixed(1)} ℃）`);

  const b = isBusy() && state.batch ? ` · 自动测量还剩 ${state.queue.length + (state.run ? 1 : 0)} 趟` : '';
  judge('runstat', `本档 靠近 ${Math.min(REP, list1(state.pct, 1).length)}/6 · 远离 ${Math.min(REP, list1(state.pct, -1).length)}/6 ｜ 全部 ${countAll1()}/${TOTAL1}${b}`,
    countAll1() >= TOTAL1 ? 'ok' : '');
  judge('runstat2', `本档 靠近 ${Math.min(REP, list2(state.preset, 1).length)}/6 · 远离 ${Math.min(REP, list2(state.preset, -1).length)}/6 ｜ 全部 ${countAll2()}/${TOTAL2}${b}`,
    countAll2() >= TOTAL2 ? 'ok' : '');

  const u = uExp1();
  if (Number.isFinite(u)) judge('uavail', `声速 u = ${u.toFixed(2)} m/s（实验一拟合）✓ 可直接用于测速`, 'ok');
  else judge('uavail', '还没有声速 u：先在 01 完成实验一并拟合出斜率', 'bad');
  $$('[data-t="u2-badge"]').forEach((el) => {
    el.textContent = Number.isFinite(u) ? '已测得' : '未测得';
    el.classList.toggle('mint', Number.isFinite(u));
    el.classList.toggle('amber', !Number.isFinite(u));
  });
  setT('s2-u', Number.isFinite(u) ? u.toFixed(2) : '—');
  setT('s2-uth', ut.toFixed(1));

  judge('cuniform', `v = ${vNomOf(state.cpct).toFixed(2)} m/s · 行程 0.68 m 约 ${(0.68 / vNomOf(state.cpct)).toFixed(1)} s`);
  judge('caccel', `v₀ = ${vNomOf(state.v0Pct).toFixed(2)} m/s · a = ${accelOf(state.accelPct).toFixed(2)} m/s²`);
  const c = state.curve;
  if (c) {
    judge('cstat', c.done
      ? `绘制完成：t = ${c.T.toFixed(2)} s，末速度 ${c.vEnd.toFixed(3)} m/s`
      : `绘制中：t = ${c.t.toFixed(2)} s，v = ${c.v.toFixed(3)} m/s`, c.done ? 'ok' : '');
  } else if (state.lastCurve) {
    judge('cstat', `上一次：${state.lastCurve.mode === 'uniform' ? '匀速' : '匀加速'}，行程 ${state.lastCurve.T.toFixed(2)} s`, 'ok');
  } else {
    judge('cstat', '点「开始绘制」：小车从左限位出发，主机屏同步画 v–t 曲线');
  }
}

// ═══════════════════════════════════════════ 右栏曲线
function setLegend(items = []) {
  const el = $('[data-chart-legend]');
  if (!el) return;
  const list = items.filter(Boolean);
  if (list.length < 2) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  el.innerHTML = list.map((it) => {
    const c = theme.chart[it.color] || it.color;
    return `<span><i style="background:${c}"></i>${it.label}</span>`;
  }).join('');
}

function lineThrough(fit, pts) {
  const xs = pts.map((p) => p.x);
  const x0 = Math.min(...xs) * 0.9, x1 = Math.max(...xs) * 1.04;
  return [{ x: x0, y: fit.intercept + fit.slope * x0 }, { x: x1, y: fit.intercept + fit.slope * x1 }];
}

function renderChart() {
  const title = $('[data-chart-title]');
  const note = $('[data-chart-note]');
  const howto = $('[data-chart-howto]');
  chart.setVLines([]); chart.setHLines([]); chart.setCurve(null);

  // ── 03 速度曲线 v–t
  if (state.exp === 'curve') {
    const c = state.curve || state.lastCurve;
    if (title) title.textContent = '速度曲线 v – t';
    chart.opts.autoScale = false;
    chart.opts.xLabel = 't / s'; chart.opts.yLabel = 'v / (m·s⁻¹)';
    chart.opts.xTickFormat = (v) => v.toFixed(1);
    chart.opts.yTickFormat = (v) => v.toFixed(2);
    chart.opts.color = 'cyan';
    chart.opts.xMin = 0; chart.opts.xMax = c ? c.xMax : 3;
    chart.opts.yMin = 0; chart.opts.yMax = c ? c.yMax : 1;
    chart.setPoints(c ? c.pts : []);
    chart.setExtraSeries([]);
    setLegend([]);
    if (note) {
      note.innerHTML = c
        ? (c.mode === 'uniform'
          ? `匀速：v = ${c.v0.toFixed(2)} m/s 恒定，曲线是水平直线。`
          : `匀加速：v = ${c.v0.toFixed(2)} + ${c.a.toFixed(2)}·t，曲线是斜直线，斜率就是加速度。`)
        : '还没有曲线：在 03 里点「开始绘制」。';
    }
    if (howto) howto.innerHTML = '匀速运动 v 不随时间变（水平线）；匀加速运动 v 随时间均匀增大（斜线）。这一项只观察，不记数据。';
    return;
  }

  chart.opts.autoScale = true;
  chart.opts.xZero = false;

  // ── 02 超声测速：v = k·u 与光电门
  if (state.exp === 'speed2') {
    if (title) title.textContent = '超声测速：v = k·u 与 v门';
    chart.opts.xLabel = 'v门 / (m·s⁻¹)'; chart.opts.yLabel = 'v = k·u / (m·s⁻¹)';
    chart.opts.xTickFormat = (v) => v.toFixed(2);
    chart.opts.yTickFormat = (v) => v.toFixed(2);
    chart.opts.color = 'cyan';
    const pts = [];
    for (let i = 0; i < PRESETS.length; i++) {
      for (const dir of [1, -1]) {
        const s = stat2(i, dir);
        if (s.n && Number.isFinite(s.vCalc)) pts.push({ x: s.vGate, y: s.vCalc });
      }
    }
    chart.setPoints(pts);
    if (pts.length) {
      const m = Math.max(...pts.map((p) => Math.max(p.x, p.y))) * 1.08;
      chart.setExtraSeries([{ points: [{ x: 0, y: 0 }, { x: m, y: m }], color: 'violet', dash: [7, 5], width: 1.4, dots: false }]);
      setLegend([{ label: '6 次平均', color: 'cyan' }, { label: '理想 v = v门', color: 'violet' }]);
    } else {
      chart.setExtraSeries([]);
      setLegend([]);
    }
    if (note) {
      note.innerHTML = pts.length
        ? `已测 ${pts.length} / 6 组：点落在虚线（v = v门）附近，说明用频差 + 实验一声速算出的速度与光电门一致。`
        : '还没有数据：先在 02 里测几趟（需要先在 01 拟合出声速 u）。';
    }
    if (howto) howto.innerHTML = '横轴光电门速度、纵轴多普勒速度。理想情况下所有点都落在 y = x 的虚线上；偏离多少就是这一组的相对误差。';
    return;
  }

  // ── 01 k–v 与 k′–v
  if (title) title.textContent = 'k – v 与 k′ – v（斜率 = 声速 u）';
  chart.opts.xLabel = 'k（靠近） / k′（远离）'; chart.opts.yLabel = 'v / (m·s⁻¹)';
  chart.opts.xZero = true;                     // k、k′ 从 0 起，坐标轴别再拖出一截负轴
  chart.opts.xTickFormat = (v) => v.toFixed(4);
  chart.opts.yTickFormat = (v) => v.toFixed(2);
  chart.opts.color = 'cyan';

  const f = fits1();
  const nearPts = f.near.pts.map((p) => ({ x: p.x, y: p.y }));
  const farPts = f.far.pts.map((p) => ({ x: p.x, y: p.y }));
  chart.setPoints(nearPts);
  const extras = [];
  const ut = uTh();
  if (nearPts.length) {
    const vmax = Math.max(...nearPts.map((p) => p.y), ...farPts.map((p) => p.y));
    extras.push({ points: [{ x: 0, y: 0 }, { x: (vmax * 1.08) / ut, y: vmax * 1.08 }], color: 'violet', dash: [2, 4], width: 1.2, dots: false });
  }
  if (farPts.length) extras.push({ points: farPts, color: 'amber', width: 1.8 });
  if (Number.isFinite(f.near.slope)) extras.push({ points: lineThrough(f.near, nearPts), color: 'mint', dash: [8, 5], width: 1.6, dots: false });
  if (Number.isFinite(f.far.slope)) extras.push({ points: lineThrough(f.far, farPts), color: 'rose', dash: [8, 5], width: 1.6, dots: false });
  chart.setExtraSeries(extras);
  setLegend([
    nearPts.length ? { label: '靠近 k–v', color: 'cyan' } : null,
    farPts.length ? { label: '远离 k′–v', color: 'amber' } : null,
    Number.isFinite(f.near.slope) ? { label: '靠近拟合', color: 'mint' } : null,
    Number.isFinite(f.far.slope) ? { label: '远离拟合', color: 'rose' } : null,
    nearPts.length ? { label: `理论 v = ${ut.toFixed(1)}·k（u理论）`, color: 'violet' } : null,
  ]);
  if (note) {
    if (Number.isFinite(f.u)) {
      note.innerHTML = `靠近斜率 u = ${f.near.slope.toFixed(2)} m/s（R² = ${f.near.r2.toFixed(4)}），远离 u = ${Number.isFinite(f.far.slope) ? f.far.slope.toFixed(2) + ' m/s' : '—'}；采用 <b>u = ${f.u.toFixed(2)} m/s</b>，与理论值 ${ut.toFixed(2)} m/s 相差 ${relErrPct(f.u, ut).toFixed(2)} %。`;
    } else if (nearPts.length || farPts.length) {
      note.innerHTML = `已有 ${nearPts.length + farPts.length} / 14 档均值：至少测满 2 档才会出现拟合直线。`;
    } else {
      note.innerHTML = '还没有数据：先在 01 里测几趟，再回来看 k–v 图。';
    }
  }
  if (howto) howto.innerHTML = '两种方向的点都应落在过原点的直线上：靠近用 k = Δf/(2f₀+Δf)，远离用 k′ = Δf/(2f₀−Δf)，纵轴是速度 v。'
    + '直线的斜率就是声速 u（v = k·u）；紫色点线是理论声速对应的参考线 v = u理论·k。实测直线越贴近它，测得的声速越准。';
}

// ═══════════════════════════════════════════ 汇总渲染
function renderAll() {
  renderControls();
  renderReadout();
  renderTables();
  renderJudges();
  renderChart();
  pushBench();
}

function pushBench() {
  bench.update({
    cartX: state.cartX,
    moving: !!(state.run) || !!(state.curve && !state.curve.done) || !!state.home,
    temp: state.temp,
    screen: screenOf(),
  });
}

let lastCurveDraw = 0;
/** 实验三：右栏的 v–t 图边采集边画（约 8 帧一次，别等画完才整条蹦出来） */
function liveCurveChart(now) {
  const c = state.curve;
  if (!c || state.exp !== 'curve') return;
  if (now - lastCurveDraw < 120) return;
  lastCurveDraw = now;
  chart.opts.autoScale = false;
  chart.opts.xMin = 0; chart.opts.xMax = c.xMax; chart.opts.yMin = 0; chart.opts.yMax = c.yMax;
  chart.setPoints(c.pts);
}

/** 运行中每帧只写变化的小读数（不动表格 / 图表） */
function tickLive(now) {
  if (state.curve) {
    const c = state.curve;
    liveCurveChart(now);
    setT('rd-x', String(Math.round((state.cartX - INSTR.xL) * 1000)));
    setT('rd-v', c.v.toFixed(4));
    setT('rd-pct', String(Math.max(1, Math.round(c.v / 0.01))));
    setT('c-dur', c.t.toFixed(2));
    setT('c-vend', c.v.toFixed(3));
    setT('c-pts', String(c.pts.length));
    judge('cstat', c.done ? `绘制完成：t = ${c.T.toFixed(2)} s，末速度 ${c.vEnd.toFixed(3)} m/s` : `绘制中：t = ${c.t.toFixed(2)} s，v = ${c.v.toFixed(3)} m/s`, c.done ? 'ok' : '');
  }
  if (state.run) {
    const r = state.run;
    setT('rd-x', String(Math.round((state.cartX - INSTR.xL) * 1000)));
    if (r.gateDone) {
      setT('rd-df', r.sample.df.toFixed(0));
      setT('rd-v', r.sample.v.toFixed(4));
      setT('rd-k', r.sample.k.toExponential(3));
    }
  }
  pushBench();
}

// ═══════════════════════════════════════════ 子实验切换 / 视图 / 页签
function gotoExp(name, { fromMenu = false } = {}) {
  if (!EXPS.includes(name)) return;
  if ((state.run || state.queue.length || (state.curve && !state.curve.done)) && !fromMenu) {
    flash('小车正在运行：先等这一趟结束，或按「复位」', 'warn');
    return;
  }
  state.exp = name;
  if (state.home) state.home.after = null;             // 回位途中切实验：取消挂起的开画 / 回设置
  $$('.exp-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.exp === name));
  $$('[data-exp-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.expPane === name));
  const meta = EXP_META[name];
  const ct = $('[data-ctrl-title]');
  if (ct) ct.textContent = meta.ctrl;
  const tag = $('[data-hud-tag]');
  if (tag) tag.textContent = meta.title;
  // 已画完的曲线只留作「最近一次绘制」，别让旧 curve 把 LCD 卡在曲线页
  if (state.curve && state.curve.done) { state.lastCurve = state.curve; state.curve = null; }
  if (!state.run && !state.curve) enterSet();
  if (!fromMenu) setView(meta.view);
  setTab(fromMenu ? 'data' : meta.tab);
  renderAll();
}

function setTab(name) {
  $$('[data-tab]').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === name));
  $$('[data-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.pane === name));
  if (name === 'curve') chart.refresh();
}

function setView(name) {
  bench.setView(name);
  $$('[data-view]').forEach((b) => b.classList.toggle('is-active', b.dataset.view === name));
  const inset = $('[data-inset]');
  if (inset) inset.classList.toggle('is-folded', name === 'console' || name === 'head');
  syncFoldText();
}

function syncFoldText() {
  $$('[data-fold]').forEach((b) => {
    const box = b.closest('.tp-inset');
    b.textContent = box?.classList.contains('is-folded') ? '▸' : '▾';
  });
}

// ═══════════════════════════════════════════ 提示条
let flashTimer = null;
function flash(msg, kind = 'ok', ms = 2000) {
  const el = $('[data-status-text]');
  const chip = $('[data-status]');
  if (!el) return;
  el.textContent = msg;
  if (chip) chip.className = `status-chip ${kind === 'off' ? 'is-warn' : kind === 'warn' ? 'is-busy' : 'is-ok'}`;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => {
    el.textContent = '系统就绪';
    if (chip) chip.className = 'status-chip';
  }, ms);
}

// ═══════════════════════════════════════════ 主题
function applyTheme(name) {
  applyTokens(name);
  document.documentElement.dataset.theme = name;
  bench.applyTheme();
  renderAll();
  chart.refresh();
  const btn = $('[data-toggle-theme]');
  if (btn) btn.textContent = name === 'light' ? '深色主题' : '浅色主题';
  saveTheme(name);
}

// ═══════════════════════════════════════════ 绑定
function bindControls() {
  $$('[data-pct]').forEach((b) => b.addEventListener('click', () => {
    if (isBusy()) { flash('小车正在运行：等这一趟结束再改转速', 'warn'); return; }
    state.pct = Number(b.dataset.pct);
    renderAll();
  }));
  $$('[data-preset]').forEach((b) => b.addEventListener('click', () => {
    if (isBusy()) { flash('小车正在运行：等这一趟结束再改预设', 'warn'); return; }
    state.preset = Number(b.dataset.preset);
    renderAll();
  }));
  $$('[data-cmode]').forEach((b) => b.addEventListener('click', () => {
    if (isBusy()) return;
    state.cmode = b.dataset.cmode;
    state.focus = clamp(state.focus, 0, setModel().rows.length - 1);
    renderAll();
  }));
  $$('[data-cpct]').forEach((b) => b.addEventListener('click', () => {
    if (isBusy()) return;
    state.cpct = Number(b.dataset.cpct);
    renderAll();
  }));
  $$('[data-v0]').forEach((b) => b.addEventListener('click', () => {
    if (isBusy()) return;
    state.v0Pct = Number(b.dataset.v0);
    renderAll();
  }));
  $$('[data-acc]').forEach((b) => b.addEventListener('click', () => {
    if (isBusy()) return;
    state.accelPct = Number(b.dataset.acc);
    renderAll();
  }));
  $$('[data-slider="temp"]').forEach((el) => {
    el.addEventListener('input', () => {
      const v = Number(el.value);
      state.temp = Number.isFinite(v) ? clamp(Math.round(v / INSTR.tempStep) * INSTR.tempStep, INSTR.tempMin, INSTR.tempMax) : INSTR.tempDef;
      renderAll();
    });
  });

  $$('[data-action="run"]').forEach((b) => b.addEventListener('click', openConfirm));
  $$('[data-action="batch6"]').forEach((b) => b.addEventListener('click', batch6));
  $$('[data-action="batchall"]').forEach((b) => b.addEventListener('click', batchAll));
  $$('[data-action="home"]').forEach((b) => b.addEventListener('click', doReset));
  $$('[data-action="clearall"]').forEach((b) => b.addEventListener('click', clearAll1));
  $$('[data-action="clear2"]').forEach((b) => b.addEventListener('click', clearAll2));
  $$('[data-action="draw"]').forEach((b) => b.addEventListener('click', openConfirm));
  $$('[data-action="stop"]').forEach((b) => b.addEventListener('click', () => { if (state.curve && !state.curve.done) stopCurve(); }));

  $$('[data-view]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
  $$('.exp-btn').forEach((b) => b.addEventListener('click', () => gotoExp(b.dataset.exp)));
  $$('[data-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  $$('[data-fold]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    const box = b.closest('.tp-inset');
    if (!box) return;
    box.classList.toggle('is-folded');
    syncFoldText();
  }));
  $('[data-toggle-theme]')?.addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
  });
}

function bindHelp() {
  const help = $('[data-help]');
  const open = () => { if (help) { help.hidden = false; $('[data-help-close]')?.focus(); } };
  const close = () => { if (help) help.hidden = true; };
  $('[data-toggle-help]')?.addEventListener('click', open);
  $('[data-help-close]')?.addEventListener('click', close);
  help?.addEventListener('click', (e) => { if (e.target === help) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && help && !help.hidden) close(); });
  return { open };
}

// ═══════════════════════════════════════════ 主循环
let lastTick = 0;
function loop(now) {
  requestAnimationFrame(loop);
  const dt = now - lastTick;
  if (dt < 10) return;
  lastTick = now;

  stepHome(now);
  stepRun(now);
  stepCurve(now);

  if (!state.run && !state.curve && !state.home && state.queue.length && now >= (state.nextAt || 0)) {
    state.nextAt = 0;
    startNext(now);
  }
  tickLive(now);
}
requestAnimationFrame(loop);

// ═══════════════════════════════════════════ 启动
function boot() {
  bindControls();
  const helpApi = bindHelp();
  bench.onPick = (key) => handleKey(key);
  window.addEventListener('resize', () => bench.resize());
  applyTheme(savedTheme());
  gotoExp('speed');
  if (!location.search.includes('skipintro')) setTimeout(() => helpApi.open(), 260);
}

// 探针句柄（测试用）
window.__dpl = {
  get state() { return state; },
  get rec() { return rec; },
  get bench() { return bench; },
  handleKey, gotoExp, setTab, setView, applyTheme, openConfirm, confirmYes, continueRun, enterSet,
  batch6, batchAll, doReset, clearAll1, clearAll2, stopCurve,
  stat1, stat2, fits1, uExp1, uTh, setModel, screenOf,
  INSTR, simulateRun, vNomOf, uOfTemp, accelOf,
  /** 测试用：直接跑一趟（跳过确认），ts 可加速 */
  quickRun(ts = 1) {
    state.queue.length = 0;
    state.batch = false;
    if (state.exp === 'speed') state.queue = [{ kind: 'speed', pct: state.pct, dir: state.dir, ts }];
    else if (state.exp === 'speed2') state.queue = [{ kind: 'speed2', pct: PRESETS[state.preset].pct, preset: state.preset, dir: state.dir, ts }];
    else { startCurve(); return; }
    startNext(performance.now());
  },
  /** 测试用：把实验一全部录满（真实引擎采样，不走动画） */
  fillAll1(pct = null, dir = null) {
    for (const p of PCTS) {
      for (const d of [1, -1]) {
        if (pct != null && p !== pct) continue;
        if (dir != null && d !== dir) continue;
        const k = k1(p, d);
        rec.speed[k] = rec.speed[k] || [];
        while (rec.speed[k].length < REP) {
          rec.speed[k].push(simulateRun({ pct: p, dir: d, temp: state.temp }));
        }
      }
    }
    renderAll();
  },
  /** 测试用：按 n 次立即完成实验二某一档 */
  fill2(preset, dir) {
    const kk = k2(preset, dir);
    rec.speed2[kk] = rec.speed2[kk] || [];
    while (rec.speed2[kk].length < REP) rec.speed2[kk].push(simulateRun({ pct: PRESETS[preset].pct, dir, temp: state.temp }));
    renderAll();
  },
};

boot();
