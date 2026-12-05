/**
 * 多普勒效应的研究与应用 —— 主控制器
 * 物理引擎（core/doppler.js）→ 3D 装置（scene/bench.js）→ 数据表 / 曲线 / 判据
 *
 * 两个子实验（教材 实验 4.16）
 *   01 验证与测声速：校直导轨 → 设转速 → 靠近/远离各测一次 → 7 档共 14 条 → k–v 求声速
 *   02 超声测速：用 01 测出的 u，只靠频差反推车速，三档各 6 次
 *
 * ★ 读数全部来自**量化**（Δf 取整 Hz、v 取 0.01 cm/s），不加额外随机数：
 *   误差要能用"分辨率"解释，否则学生算不出误差从哪来。
 */
import {
  INSTR, TEMP_C, soundSpeed, trueSpeed, geom, measure, kOf, linfit, stats,
  relErr, clamp, fmt, deg, GEAR_PCT,
} from './core/doppler.js';
import { DopplerBench } from './scene/bench.js';
import { MiniChart } from './ui/chart.js';
import { theme, applyTokens, savedTheme, saveTheme } from './ui/theme.js';

/** 导轨校直判据：偏差 ≤ 0.3° 才允许记录（实测这个量级对结果的影响 < 0.05 %） */
const ALIGN_TOL = 0.3;
/** 小车跑一趟的动画时长（秒）—— 按墙钟计，低帧率也走得完 */
const TRIP_SEC = 2.4;
/** 一档需要测到的条数（靠近 + 远离） */
const PCT_LIST = [20, 30, 40, 50, 60, 70, 80];

// ═══════════════════════════════════════ 状态
const state = {
  exp: 'cal',
  power: true,
  tilt: 2.6,            // 导轨偏差（°，+ 表示远端偏向 +z）—— 开机时导轨没靠到定位销
  pct: 20,              // 电机转速（%）
  x: INSTR.x0,          // 小车挡光片位置（m）
  moving: false,
  dir: null,            // 本次运行方向：'near' | 'far'
  df: 0,                // 当前显示的频差（Hz）—— 只在车停稳后有效
  v: NaN,               // 本程光电门测得的车速（m/s）
  gear: 0,              // 02 的速度档
  ready: false,         // 01 数据是否处理过
  uA: NaN,              // 01 测出的声速（02 要用）
};

/** 01 的记录：按转速分档，每档 { near, far } */
const recCal = new Map();     // pct → { near: {...}, far: {...} }
/** 02 的记录：档位 → [{ dir, df, v }] */
const recSpeed = [[], [], []];

const EXP_META = {
  cal: { title: '实验 01 · 验证与测声速', ctrl: '验证与测声速', view: 'iso' },
  speed: { title: '实验 02 · 超声测速', ctrl: '超声测速', view: 'rail' },
};

// ═══════════════════════════════════════ DOM
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const setT = (k, txt) => $$(`[data-t="${k}"]`).forEach((el) => { el.textContent = txt; });
const setH = (k, html) => $$(`[data-t="${k}"]`).forEach((el) => { el.innerHTML = html; });

const bench = new DopplerBench($('#stage'));

// ★ k = Δf/(2f₀+Δf) 只有 0.0008~0.0035 这种量级，直接画在纵轴上刻度全是 0.000、点挤成一条线
//   （第一版就是这样）。纵轴统一乘 10³，标成 "k ×10⁻³"，刻度落在 0.8~3.4 这种能读的数上。
const kMilli = (k) => k * 1e3;
const chartK = new MiniChart($('[data-chart="k"]'), {
  xLabel: 'v·cosθ / cm·s⁻¹', yLabel: 'k ×10⁻³', color: 'cyan',
  xZero: true, autoScale: true,
  xTickFormat: (v) => v.toFixed(0),
  yTickFormat: (v) => v.toFixed(2),
});
const chartDf = new MiniChart($('[data-chart="df"]'), {
  xLabel: 'v·cosθ / cm·s⁻¹', yLabel: 'Δf / Hz', color: 'mint',
  xZero: true, autoScale: true,
  xTickFormat: (v) => v.toFixed(0),
  yTickFormat: (v) => v.toFixed(0),
});

// ═══════════════════════════════════════ 派生量
const tiltRad = () => state.tilt * Math.PI / 180;
const aligned = () => Math.abs(state.tilt) <= ALIGN_TOL;
const uTrue = () => trueSpeed(TEMP_C);
const uForm = () => soundSpeed(TEMP_C);
/** 当前该用的电机转速（%）：01 用滑杆设定值，02 用速度档对应的等效转速 */
const effPct = () => (state.exp === 'speed' ? GEAR_PCT[state.gear] : state.pct);
/** 光电门处（x = gate）的声束夹角余弦 */
const cosAtGate = () => geom(INSTR.gate, { tilt: tiltRad() }).cos;
const thetaDeg = () => deg(geom(INSTR.gate, { tilt: tiltRad() }).theta);

// ═══════════════════════════════════════ 小车运行（墙钟驱动）
const trip = { t0: 0, dur: 0, from: 0, to: 0, raf: 0, dir: 'near', pct: 20, backOnly: false };

function startTrip(dir) {
  if (!state.power) { toast('先打开电源'); return; }
  if (!aligned()) {
    toast(`导轨还没校直（偏 ${fmt(state.tilt, 1)}°），先把 ① 的偏差调到 0.3° 以内`);
    return;
  }
  if (state.moving) { toast('小车还在跑，等这程结束'); return; }
  // ★ 从 02 切回来时小车可能停在右端、而这一档已经测满：
  //   这一趟"远离"只负责把车送回左限位，不记数（backOnly）。要先判它，
  //   否则"测过就拦"会先把送车的动作拦掉，小车永远回不来。
  // ★ 判据要覆盖两种情况：① 这一档已测满；② 车前这一档根本没数据（刚切页签/换档）。
  //   两者都只是"把车送回去"。真正的"测过了"由下面那道门禁另外提示。
  const curPct = recCal.get(state.pct);
  const backOnly = state.exp === 'cal' && dir === 'far'
    && state.x > INSTR.x0 + INSTR.runLen * 0.5
    && !curPct?.near;
  // 靠近 = 从当前位置奔向换能器；远离 = 跑回左限位
  const to = dir === 'near' ? INSTR.x0 + INSTR.runLen : INSTR.x0;
  if (Math.abs(to - state.x) < 0.02) {
    toast(dir === 'near' ? '小车已经在右限位了，先让它跑回去' : '小车已经在左限位了');
    return;
  }
  if (state.exp === 'cal' && !backOnly) {
    // 同一档只测一次（可以清空重测）
    if (recCal.get(state.pct)?.[dir]) {
      toast(`${state.pct} % 的「${dir === 'near' ? '靠近' : '远离'}」已经测过了，换一档或先清空`);
      return;
    }
    // 档位顺序门禁：必须按 20 → 80 顺序做，且同档先靠近后远离
    const done = [...recCal.keys()].sort((a, b) => a - b);
    const last = done.length ? done[done.length - 1] : null;
    if (last !== null && state.pct < last) { toast(`请按转速从低到高测：${last} % 那一档还没测完`); return; }
    if (last === null && state.pct !== PCT_LIST[0]) { toast(`请从 ${PCT_LIST[0]} % 开始测`); return; }
    const cur = recCal.get(state.pct);
    // 靠近必须在左端起步；远离必须有"靠近"的记录
    const atRight = state.x > INSTR.x0 + INSTR.runLen * 0.5;
    if (dir === 'far' && !cur?.near) {
      toast(atRight ? '这一档还没测「靠近」—— 先让小车回到左限位再测' : '这一档还没测「靠近」');
      return;
    }
  }

  state.moving = true;
  state.dir = dir;
  state.df = 0;
  state.v = NaN;
  trip.dir = dir;
  trip.backOnly = backOnly;
  trip.pct = effPct();
  trip.from = state.x;
  trip.to = to;
  trip.t0 = performance.now();
  // 速度决定时长：跑完 1.02 m
  trip.dur = Math.max(0.8, Math.min(3.2, Math.abs(to - state.x) / (trip.pct * INSTR.vPerPct)));
  renderAll();
  if (!trip.raf) runTripStep();
}

function runTripStep() {
  const step = () => {
    const t = (performance.now() - trip.t0) / 1000;
    const p = Math.min(1, t / trip.dur);
    state.x = trip.from + (trip.to - trip.from) * p;
    // 车跑动过程中，屏幕上的频差随位置微变（径向速度在变），跑完再定稿
    if (p < 0.999) {
      const g = geom(state.x, { tilt: tiltRad() });
      const vr = trip.pct * INSTR.vPerPct * g.cos;
      state.df = Math.round(2 * INSTR.f0 * vr / (uTrue() - vr));
    }
    renderScene();
    if (p >= 1) {
      finishTrip();
      return;
    }
    trip.raf = requestAnimationFrame(step);
  };
  trip.raf = requestAnimationFrame(step);
}

function finishTrip() {
  trip.raf = 0;
  state.moving = false;
  state.x = trip.to;
  const m = measure({
    pct: trip.pct, dir: trip.dir,
    x: INSTR.gate, tilt: tiltRad(), u: uTrue(),
  });
  state.v = m.v;
  state.df = m.df;
  // 记录
  if (state.exp === 'cal') {
    if (!trip.backOnly) {
      const cur = recCal.get(trip.pct) || {};
      cur[trip.dir] = { pct: trip.pct, dir: trip.dir, v: m.v, df: m.df, k: m.k, vcos: m.vcos };
      recCal.set(trip.pct, cur);
      toast(`${trip.pct} % ${trip.dir === 'near' ? '靠近' : '远离'}：v = ${fmt(m.v * 100, 2)} cm/s，Δf = ${m.df} Hz`);
    } else {
      toast('小车已回到左限位');
    }
  } else {
    recSpeed[state.gear].push({ dir: trip.dir, df: m.df, v: m.v, vcos: m.vcos });
    toast(`第 ${recSpeed[state.gear].length} 次：Δf = ${m.df} Hz`);
  }
  renderAll();
}

// ═══════════════════════════════════════ 数据处理
/** 01：逐点 u = v·cosθ / k，再作 k–v 拟合（斜率倒数） */
function analyzeCal() {
  const rows = [];
  for (const pct of PCT_LIST) {
    const r = recCal.get(pct);
    if (r?.near) rows.push({ ...r.near, dir: 'near' });
    if (r?.far) rows.push({ ...r.far, dir: 'far' });
  }
  if (!rows.length) return { ok: false, n: 0, rows };
  const us = rows.map((r) => r.vcos / r.k);
  const st = stats(us);
  // ★ k–v 图要**分两条**：靠近用 k = Δf/(2f₀+Δf)、远离用 k′ = Δf/(2f₀−Δf)。
  //   两条斜率是 1/u 和 1/u′，本来就略有差别（分母里 Δf 的符号不同）。
  //   把两类点混在一条直线里拟合，斜率会被拉偏 —— 16 % 的 v 段上混两类点，
  //   拟合声速直接偏高 6 m/s（实测 352.9 vs 真值 346.6）。必须分开拟合。
  const near = rows.filter((r) => r.dir === 'near');
  const far = rows.filter((r) => r.dir === 'far');
  // ★ 横轴必须用**径向分量** v·cosθ，不能用光电门的车速 v：
  //   k 里装的是频差（只认径向速度），拿车速去配它，斜率偏小 1/cosθ ≈ 2 %，
  //   取倒数后声速偏高 7~8 m/s（实测 354.4 vs 真值 346.6）。这正是教材没讲、
  //   而真机上必然会遇到的那一步修正。
  const fitN = linfit(near.map((r) => ({ x: r.vcos, y: r.k })));
  const fitF = linfit(far.map((r) => ({ x: r.vcos, y: r.k })));
  // 主结果取"靠近"这一支（教材实验就以靠近为主），远离支作校核
  const fit = fitN;
  const uFit = fitN && Math.abs(fitN.b) > 1e-12 ? 1 / fitN.b : NaN;
  const uFitFar = fitF && Math.abs(fitF.b) > 1e-12 ? 1 / fitF.b : NaN;
  return {
    ok: rows.length >= 2, n: rows.length, rows, near, far,
    uMean: st.mean, uSd: st.sd, uFit, uFitFar, fit, fitN, fitF,
  };
}

/**
 * 02：用 01 的 u 反推速度
 *   ★ 由 Δf 反推出来的是**径向分量** v·cosθ（频差只认沿声束的速度）。
 *     要得到小车沿导轨的车速，还得再除以 cosθ —— 这一步仪器自己也做
 *     （它知道超声头装在哪儿）。漏掉它，测出来的速度会恒偏小 2 %
 *     （1.62 % 的"误差"其实是 √(1−cos²θ) 的锅，不是数据的问题）。
 */
function analyzeSpeed() {
  const list = recSpeed[state.gear];
  const u = isFinite(state.uA) ? state.uA : uForm();
  const cos = cosAtGate();
  const vr = list.map((r) => {
    const f0 = INSTR.f0;
    return r.dir === 'near'
      ? u * r.df / (2 * f0 + r.df)
      : u * r.df / (2 * f0 - r.df);
  });
  const vs = vr.map((x) => x / cos);
  const st = stats(vs);
  const vNom = GEAR_PCT[state.gear] * INSTR.vPerPct;
  return { n: list.length, vs, vr, vMean: st.mean, vsd: st.sd, vNom, err: relErr(st.mean, vNom) };
}

// ═══════════════════════════════════════ 渲染
function renderAll() {
  renderScene();
  renderLcd();
  renderHud();
  renderJudges();
  renderTables();
  renderResults();
  renderChart();
  renderScreen();
}

/** 场景状态（每帧都调） */
function renderScene() {
  bench.update({
    x: state.x,
    tilt: state.moving ? tripTilt() : tiltRad(),
    dir: state.dir || 'near',
    running: state.moving,
    pct: effPct(),
    df: state.df,
    power: state.power,
    view: bench.state.view,
  });
}

/** ★ 车在歪斜的导轨上跑：导轨转角用 state.tilt，但校直滑杆拖到 0 时导轨就是直的 —— 两者同源 */
const tripTilt = () => tiltRad();

/** 主机 LCD 镜像 + 屏幕内容 */
function renderLcd() {
  const showDf = state.power && isFinite(state.df) && state.df > 0;
  setT('lcd-df', showDf ? String(state.df) : '------');
  setT('lcd-v', state.power && isFinite(state.v) ? fmt(state.v * 100, 2) : '-----');
  setT('lcd-st', !state.power ? '未通电'
    : state.moving ? '运行中…'
      : showDf ? (state.dir === 'near' ? '靠近·已停' : '远离·已停')
        : '待测');
}

function renderScreen() {
  const lines = [];
  if (state.exp === 'cal') {
    const doneN = [...recCal.values()].reduce((s, r) => s + (r.near ? 1 : 0) + (r.far ? 1 : 0), 0);
    lines.push({ text: '多普勒效应验证 · 测声速', value: '' });
    lines.push({ text: `转速 ${state.pct} %`, value: `${fmt(state.pct * INSTR.vPerPct * cosAtGate() * 100, 1)} cm/s`, active: true });
    lines.push({ text: '频差 Δf', value: isFinite(state.df) && state.df > 0 ? `${state.df} Hz` : '------' });
    lines.push({ text: `进度`, value: `${doneN}/14` });
  } else {
    const list = recSpeed[state.gear];
    lines.push({ text: `超声测速 · 速度 ${state.gear + 1}`, value: '' });
    lines.push({ text: '频差 Δf', value: isFinite(state.df) && state.df > 0 ? `${state.df} Hz` : '------', active: true });
    lines.push({ text: '反推速度', value: isFinite(state.v) ? `${fmt(state.v * 100, 2)} cm/s` : '-----' });
    lines.push({ text: '次数', value: `${list.length}/6` });
  }
  lines.push({
    text: aligned() ? '导轨已校直' : `导轨偏 ${fmt(state.tilt, 1)}°`,
    value: aligned() ? 'OK' : '!',
  });
  bench.setScreen({
    mode: state.exp,
    title: state.power ? 'COC-DPL-F  主菜单' : '电源关闭',
    tag: 'f₀ 40 kHz',
    lines: state.power ? lines : [{ text: '请按电源键开机', value: '' }],
    foot: state.moving ? '小车运行中，请勿触碰' : '↑↓ 选择    OK 确认',
    ready: aligned() ? 'READY' : 'ALIGN',
  });
}

function renderHud() {
  setT('hud-pct', String(state.pct));
  setT('hud-df', isFinite(state.df) && state.df > 0 ? String(state.df) : '—');
  setT('hud-v', isFinite(state.v) ? fmt(state.v * 100, 2) : '—');
  // 浮窗
  setT('rd-x', fmt(state.x * 100, 1));
  setT('rd-v', isFinite(state.v) ? fmt(state.v * 100, 2) : '—');
  setT('rd-theta', fmt(thetaDeg(), 1));
  setT('rd-df', isFinite(state.df) && state.df > 0 ? String(state.df) : '—');
}

function renderJudges() {
  // 校直
  const jAlign = $('[data-t-judge="j-align"]');
  if (jAlign) {
    jAlign.textContent = aligned()
      ? `导轨已校直（偏差 ${fmt(Math.abs(state.tilt), 1)}°，声束夹角 θ ≈ ${fmt(thetaDeg(), 1)}°）`
      : `导轨还没校直（偏 ${fmt(Math.abs(state.tilt), 1)}°）· 拖滑杆到 ±0.3° 以内`;
    jAlign.classList.toggle('ok', aligned());
    jAlign.classList.toggle('bad', !aligned());
  }
  // 档位
  const jPct = $('[data-t-judge="j-pct"]');
  if (jPct) {
    const i = PCT_LIST.indexOf(state.pct);
    const r = recCal.get(state.pct) || {};
    jPct.textContent = `第 ${i + 1} / 7 档 · ${state.pct} %`
      + (r.near ? ' · 靠近已测' : '') + (r.far ? ' · 远离已测' : '');
    jPct.classList.toggle('ok', !!(r.near && r.far));
  }
  // 运行状态
  const jRun = $('[data-t-judge="j-run"]');
  if (jRun) {
    jRun.textContent = !aligned() ? '导轨没校直，先调 ① '
      : state.moving ? `小车${state.dir === 'near' ? '奔向换能器' : '退向左限位'}…`
        : isFinite(state.df) && state.df > 0 ? `本程完成：v = ${fmt(state.v * 100, 2)} cm/s，Δf = ${state.df} Hz`
          : '小车停在左限位，等待测量';
    jRun.classList.toggle('ok', !state.moving && isFinite(state.df) && state.df > 0 && aligned());
  }
  // 记录门禁：校直 + 开机
  const lock = $('[data-t="run-lock"]');
  if (lock) lock.hidden = aligned() && state.power;
  const lockP = $('[data-t="power-lock"]');
  if (lockP) lockP.hidden = state.power;
  const lockP2 = $('[data-t="power-lock2"]');
  if (lockP2) lockP2.hidden = state.power;
  // 处理结果
  const jCal = $('[data-t-judge="j-cal"]');
  if (jCal) {
    const a = analyzeCal();
    jCal.textContent = a.n === 0 ? '还没有数据'
      : `${a.n} / 14 条记录` + (a.ok ? ' · 可以作 k–v 图' : ' · 至少需要 2 条');
    jCal.classList.toggle('ok', a.n >= 14);
  }
  // 02
  const jGear = $('[data-t-judge="j-gear"]');
  if (jGear) jGear.textContent = `速度档 ${state.gear + 1} / 3 · 标称 ${fmt(GEAR_PCT[state.gear] * INSTR.vPerPct * 100, 1)} cm/s`;
  const jTrip = $('[data-t-judge="j-trip"]');
  if (jTrip) {
    const n = recSpeed[state.gear].length;
    jTrip.textContent = n === 0 ? '还没测' : `已测 ${n} / 6 次` + (n === 6 ? ' · 可以看结果' : '');
    jTrip.classList.toggle('ok', n === 6);
  }
  // 顶栏状态
  const chip = $('[data-status-text]');
  if (chip) {
    chip.textContent = !state.power ? '电源关闭'
      : !aligned() ? '导轨未校直'
        : state.moving ? '测量中' : '系统就绪';
  }
  $('[data-status]')?.classList.toggle('is-off', !state.power);
  $('[data-status]')?.classList.toggle('is-warn', state.power && !aligned());
}

function renderTables() {
  // 01
  const tb = $('[data-rows="cal"]');
  if (tb) {
    let html = '';
    let n = 0;
    for (const pct of PCT_LIST) {
      const r = recCal.get(pct);
      for (const dir of ['near', 'far']) {
        const d = r?.[dir];
        if (d) n++;
        html += `<tr class="${pct === state.pct ? 'is-cur' : ''}">
          <td>${pct}% <span style="color:var(--txt-2)">${dir === 'near' ? '近' : '远'}</span></td>
          <td class="mono">${d ? fmt(d.v * 100, 2) : '—'}</td>
          <td class="mono"><b>${d ? d.df : '—'}</b></td>
        </tr>`;
      }
    }
    tb.innerHTML = html;
    setT('badge-cal', `${n} / 14`);
  }
  // 02
  const tb2 = $('[data-rows="speed"]');
  if (tb2) {
    const list = recSpeed[state.gear];
    let html = '';
    for (let i = 0; i < 6; i++) {
      const d = list[i];
      html += `<tr>
        <td>${i + 1}</td>
        <td>${d ? (d.dir === 'near' ? '靠近' : '远离') : '—'}</td>
        <td class="mono"><b>${d ? d.df : '—'}</b></td>
      </tr>`;
    }
    tb2.innerHTML = html;
    setT('badge-speed', `${list.length} / 6`);
  }
  // 卡片显隐
  const isCal = state.exp === 'cal';
  $$('[data-card="cal"]').forEach((el) => { el.style.display = isCal ? '' : 'none'; });
  $$('[data-card="speed"]').forEach((el) => { el.style.display = isCal ? 'none' : ''; });
}

function renderResults() {
  setT('r-temp', fmt(TEMP_C, 1));
  setT('r-utheory', fmt(uForm(), 1));
  const a = analyzeCal();
  const uShow = a.ok ? a.uFit : (a.n ? a.uMean : NaN);
  setH('r-u', isFinite(uShow) ? `<b>${fmt(uShow, 1)}</b>` : '—');
  setT('r-uref', isFinite(uShow) ? fmt(uForm(), 1) : '—');
  setH('r-err', isFinite(uShow) ? `${relErr(uShow, uForm()).toFixed(2)} %` : '—');
  // 02
  const s = analyzeSpeed();
  setT('r-uA', isFinite(state.uA) ? fmt(state.uA, 1) : fmt(uForm(), 1));
  setT('r-vnom', fmt(s.vNom * 100, 1));
  setH('r-vm', s.n ? `<b>${fmt(s.vMean * 100, 2)}</b> <i>cm/s</i>` : '—');
  setH('r-verr', s.n ? `${s.err.toFixed(2)} %` : '—');
}

function renderChart() {
  const a = analyzeCal();
  const near = a.near || [];
  const far = a.far || [];
  // ★ 两序列几乎重合（k 与 k′ 只差 0.1 %）：**先**把"远离"的紫点铺上去，
  //   再把"靠近"的青点画在上面并留一圈背景孔 —— 这样每个点上都能看见紫环 + 青心，
  //   两条线一眼分得清（反过来画，紫点会被青点整个盖住）。
  chartK.setPoints(near.map((r) => ({ x: r.vcos * 100, y: kMilli(r.k) })));
  chartK.setExtraSeries(far.length
    ? [{ points: far.map((r) => ({ x: r.vcos * 100, y: kMilli(r.k) })), color: 'violet', ring: true, dotR: 6.0, dash: [] }]
    : []);
  if (a.fitN) {
    const f = a.fitN;
    // 拟合线的横轴同样是 m/s（×100 才是 cm/s），纵轴同样 ×10³
    chartK.setCurve((x) => kMilli(f.a + f.b * (x / 100)), 'amber', [5, 4]);
  } else {
    chartK.setCurve(null);
  }
  const empty = $('[data-t="chart-empty"]');
  if (empty) empty.hidden = a.rows.length > 0;

  // Δf–v
  chartDf.setPoints(near.map((r) => ({ x: r.vcos * 100, y: r.df })));
  chartDf.setExtraSeries(far.length ? [{ points: far.map((r) => ({ x: r.vcos * 100, y: r.df })), color: 'violet' }] : []);
  chartDf.setCurve(null);
}

// ═══════════════════════════════════════ 交互
function setExp(name) {
  state.exp = name;
  state.moving = false;
  trip.raf = 0;
  state.df = 0;
  state.v = NaN;
  // ★ 切页签时小车回到左限位：否则在 02 里跑到右端再切回 01，就"靠近"不了了
  if (name === 'speed') state.x = INSTR.x0;
  $$('[data-exp]').forEach((b) => b.classList.toggle('is-active', b.dataset.exp === name));
  $$('[data-exp-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.expPane === name));
  const m = EXP_META[name];
  if (m) {
    const ct = $('[data-ctrl-title]');
    if (ct) ct.textContent = m.ctrl;
    const tag = $('[data-hud-tag]');
    if (tag) tag.textContent = m.title;
    $$('[data-view]').forEach((x) => x.classList.toggle('is-active', x.dataset.view === m.view));
    bench.setView(m.view);
  }
  renderAll();
}

function setTab(name) {
  $$('[data-tab]').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === name));
  $$('[data-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.pane === name));
  // 切到曲线页时让图表重新量一次尺寸（隐藏时是 0）
  requestAnimationFrame(() => { chartK.refresh(); chartDf.refresh(); });
}

function applyTheme(name) {
  document.documentElement.setAttribute('data-theme', name);
  applyTokens(name);
  saveTheme(name);
  bench.applyTheme();
  chartK.render();
  chartDf.render();
  // ★ 与系列其它实验一致：按钮写"点一下会切到哪个主题"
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

function bindHelp() {
  const help = $('[data-help]');
  const open = () => { if (help) { help.hidden = false; $('[data-help-close]')?.focus(); } };
  const close = () => { if (help) help.hidden = true; };
  $('[data-toggle-help]')?.addEventListener('click', open);
  $('[data-help-close]')?.addEventListener('click', close);
  help?.addEventListener('click', (e) => { if (e.target === help) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && help && !help.hidden) close(); });
  return { open, close };
}

// ═══════════════════════════════════════ 绑定
function bind() {
  $$('[data-exp]').forEach((b) => b.addEventListener('click', () => setExp(b.dataset.exp)));
  $$('[data-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  $$('[data-view]').forEach((b) => b.addEventListener('click', () => {
    $$('[data-view]').forEach((x) => x.classList.toggle('is-active', x === b));
    bench.setView(b.dataset.view);
  }));
  $('[data-fold]')?.addEventListener('click', () => $('[data-inset]')?.classList.toggle('is-folded'));
  $('[data-toggle-theme]').addEventListener('click', () => {
    applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
  });

  // 电源 / 复位
  $('[data-action="power"]')?.addEventListener('click', (e) => {
    state.power = !state.power;
    e.target.textContent = state.power ? '关闭电源' : '打开电源';
    if (state.power) { state.x = INSTR.x0; toast('系统自检完成，小车已回到左限位'); }
    else toast('电源已关闭');
    renderAll();
  });
  $('[data-action="home"]')?.addEventListener('click', () => {
    if (!state.power) { toast('先打开电源'); return; }
    if (state.moving) { toast('小车还在跑'); return; }
    state.x = INSTR.x0;
    state.df = 0; state.v = NaN;
    toast('小车已复位到左侧限位');
    renderAll();
  });

  // 导轨校直
  const tiltEl = $('[data-slider="tilt"]');
  tiltEl?.addEventListener('input', (e) => {
    state.tilt = Number(e.target.value);
    setT('tilt-val', (state.tilt >= 0 ? '+' : '') + fmt(state.tilt, 1));
    renderAll();
  });

  // 转速
  const pctEl = $('[data-slider="pct"]');
  pctEl?.addEventListener('input', (e) => {
    state.pct = Number(e.target.value);
    setT('pct-val', String(state.pct));
    renderAll();
  });

  // 靠近 / 远离
  $('[data-action="near"]')?.addEventListener('click', () => startTrip('near'));
  $('[data-action="far"]')?.addEventListener('click', () => startTrip('far'));

  // 处理数据
  $('[data-action="compute"]')?.addEventListener('click', () => {
    const a = analyzeCal();
    if (a.n < 2) { toast('至少要测一档（靠近 + 远离）才能作图'); return; }
    state.ready = true;
    state.uA = a.ok ? a.uFit : a.uMean;
    renderResults();
    setTab('curve');
    toast(`拟合声速 u = ${fmt(state.uA, 1)} m/s（公式 ${fmt(uForm(), 1)} m/s，误差 ${relErr(state.uA, uForm()).toFixed(2)} %）`);
  });
  $('[data-action="clear"]')?.addEventListener('click', () => {
    recCal.clear();
    state.df = 0; state.v = NaN; state.x = INSTR.x0;   // 清空记录顺带把小车送回左限位
    state.uA = NaN; state.ready = false;
    renderAll();
    toast('01 的记录已清空');
  });

  // 02 速度档
  $$('[data-gear]').forEach((b) => b.addEventListener('click', () => {
    state.gear = Number(b.dataset.gear);
    $$('[data-gear]').forEach((x) => x.classList.toggle('is-active', x === b));
    state.df = 0; state.v = NaN; state.x = INSTR.x0;
    renderAll();
  }));
  $('[data-action="trip"]')?.addEventListener('click', () => {
    if (!isFinite(state.uA)) {
      toast('先用 01 测出声速，02 才能反推速度（也可以直接用公式值，结果误差大些）');
    }
    if (state.moving) { toast('小车还在跑'); return; }
    const list = recSpeed[state.gear];
    if (list.length >= 6) { toast('这一档已经测满 6 次，换个速度档'); return; }
    // 交替：已在左限位 → 靠近；已在右限位 → 远离
    const atRight = state.x > INSTR.x0 + INSTR.runLen * 0.5;
    startTrip(atRight ? 'far' : 'near');
  });
  $('[data-action="back"]')?.addEventListener('click', () => setExp('cal'));

  window.addEventListener('resize', () => bench.resize());
}

// ═══════════════════════════════════════ 启动
function main() {
  applyTheme(savedTheme() || 'dark');
  // 滑杆初值与状态对齐
  const t = $('[data-slider="tilt"]');
  if (t) t.value = String(state.tilt);
  const p = $('[data-slider="pct"]');
  if (p) p.value = String(state.pct);
  setT('tilt-val', (state.tilt >= 0 ? '+' : '') + fmt(state.tilt, 1));
  setT('pct-val', String(state.pct));
  bind();
  const helpApi = bindHelp();
  setExp('cal');
  setTab('data');
  renderAll();

  const q = new URLSearchParams(location.search);
  const exp = q.get('exp');
  if (exp) setExp(exp);
  if (!location.search.includes('skipintro')) setTimeout(() => helpApi.open(), 260);
}

main();

// ★ 调试句柄：无头探针用
window.__dp = {
  state, recCal, recSpeed, bench, chartK, chartDf, setExp, renderAll,
  analyzeCal, analyzeSpeed, startTrip, finishTrip, aligned, tiltRad, geom,
  INSTR, TEMP_C, uTrue, uForm, cosAtGate, thetaDeg, PCT_LIST, GEAR_PCT,
};
