/**
 * 多普勒效应的研究与应用 —— 主控制器
 * 物理引擎（core/doppler.js）→ 3D 装置（scene/bench.js）→ 数据表 / 曲线 / 判据
 *
 * 仪器（照作者 2D 版）：一根导轨 —— 左端电机 + 牵引带（小车骑在带上）+ 右端探头（上发下收），
 *       导轨上 3 个骑跨式光电门（左限位 / 测速 / 右限位），小车顶部两片挡光片相距 5.0 cm。
 *
 * 主机两个菜单（与真机一致）：
 *   实验一 多普勒效应验证（声速测定）：设电机转速 20~80 %，每一档「开始测量」跑一趟
 *          —— 车从当前限位跑到另一端，测速光电门量一次速度、屏幕给一次 Δf。
 *   实验二 超声测速：选速度 1/2/3，只用实验一测出的 u 和频差反推车速。
 *
 * ★ 读数全部来自**量化**（Δf 取整 Hz、v 取 0.01 m/s），不加额外随机数：
 *   误差要能用"分辨率"解释，否则学生算不出误差从哪来。
 */
import {
  INSTR, soundSpeed, trueSpeed, geom, measure, kOf, linfit, stats,
  relErr, clamp, fmt, deg, GEAR_PCT, speedFromBeat,
} from './core/doppler.js';
import { DopplerBench } from './scene/bench.js';
import { MiniChart } from './ui/chart.js';
import { theme, applyTokens, savedTheme, saveTheme } from './ui/theme.js';

/** 一档需要测到的数据条数（靠近 + 远离） */
const PCT_LIST = [20, 30, 40, 50, 60, 70, 80];
/** 实验二每档来回几次（靠近、远离各几次） */
const GEAR_TRIPS = 6;

// ═══════════════════════════════════════ 状态
const state = {
  exp: 'cal',            // 'cal' 实验一 / 'speed' 实验二
  power: true,
  temp: INSTR.t0,        // 环境温度（℃）—— 主机温度项可调
  pct: 20,               // 电机转速（%）
  x: INSTR.x0,           // 挡光片中心位置（m）
  moving: false,
  dir: null,             // 本次运行方向：'near' | 'far'
  df: 0,                 // 当前的频差（Hz）—— 只在车停稳后有效
  v: NaN,                // 本程测速光电门读到的车速（m/s）
  dt: NaN,               // 挡光时间（s）
  gear: 0,               // 实验二的速度档
  uA: NaN,               // 实验一测出的声速（实验二要用）
  atGate: false,         // 挡光片此刻是否在测速光电门里（3D 灯用）
};

/** 实验一的记录：按转速分档，每档 { near, far } */
const recCal = new Map();     // pct → { near: {...}, far: {...} }
/** 实验二的记录：档位 → [{ dir, df, v }] */
const recSpeed = [[], [], []];

const EXP_META = {
  cal: { title: '实验一 · 多普勒效应验证（测声速）', ctrl: '实验一 · 验证与测声速', view: 'iso' },
  speed: { title: '实验二 · 超声测速', ctrl: '实验二 · 超声测速', view: 'rail' },
};

// ═══════════════════════════════════════ DOM
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const setT = (k, txt) => $$(`[data-t="${k}"]`).forEach((el) => { el.textContent = txt; });
const setH = (k, html) => $$(`[data-t="${k}"]`).forEach((el) => { el.innerHTML = html; });

const bench = new DopplerBench($('#stage'));

// ★ k = Δf/(2f₀+Δf) 只有 0.0008~0.0035 这种量级 → 纵轴统一 ×10³，标成 "k ×10⁻³"
const kMilli = (k) => k * 1e3;
const chartK = new MiniChart($('[data-chart="k"]'), {
  xLabel: 'v / m·s⁻¹', yLabel: 'k ×10⁻³', color: 'cyan',
  xZero: true, autoScale: true, xPad: 0.04,
  xTickFormat: (v) => v.toFixed(2),
  yTickFormat: (v) => v.toFixed(2),
});
const chartDf = new MiniChart($('[data-chart="df"]'), {
  xLabel: 'v / m·s⁻¹', yLabel: 'Δf / Hz', color: 'mint',
  xZero: true, autoScale: true, xPad: 0.04,
  xTickFormat: (v) => v.toFixed(2),
  yTickFormat: (v) => v.toFixed(0),
});

// ═══════════════════════════════════════ 派生量
const uTrue = () => trueSpeed(state.temp);
const uForm = () => soundSpeed(state.temp);
const cosAtGate = () => 1;               // 换能器与挡板同轴：声束就是导轨轴线
const thetaDeg = () => 0;

// ═══════════════════════════════════════ 小车运行（墙钟驱动）
const trip = { t0: 0, dur: 0, from: 0, to: 0, raf: 0, dir: 'near', pct: 20, backOnly: false };

/** 车在两端限位之间的行程（m） */
const RUN = () => INSTR.gateR - INSTR.gateL;

function startTrip(dir) {
  if (!state.power) { toast('电源是关的 —— 先按「电源」开机'); return; }
  if (state.moving) { toast('小车还在跑，等这程结束'); return; }
  // 靠近 = 从左限位奔向换能器；远离 = 从右限位跑回左限位
  const to = dir === 'near' ? INSTR.gateR : INSTR.gateL;
  if (Math.abs(to - state.x) < 0.02) {
    toast(dir === 'near' ? '小车已在右限位，先让它跑回左限位' : '小车已在左限位');
    return;
  }
  // 从实验二切回来 / 送车：这一档已经测满，这趟只负责把车送回左端，不记数
  const curPct = recCal.get(state.pct);
  const backOnly = state.exp === 'cal' && dir === 'far'
    && state.x > (INSTR.gateL + INSTR.gateR) / 2 && !curPct?.near;

  if (state.exp === 'cal' && !backOnly) {
    if (recCal.get(state.pct)?.[dir]) {
      toast(`${state.pct} % 的「${dir === 'near' ? '靠近' : '远离'}」已经测过了，换一档或先清空`);
      return;
    }
    const done = [...recCal.keys()].sort((a, b) => a - b);
    const last = done.length ? done[done.length - 1] : null;
    if (last !== null && state.pct < last) { toast(`请按转速从低到高测：${last} % 那一档还没测完`); return; }
    if (dir === 'far' && !recCal.get(state.pct)?.near) {
      toast('这一档还没测「靠近」—— 先让它从左限位跑到右限位');
      return;
    }
  }

  state.moving = true;
  state.dir = dir;
  state.df = 0;
  state.v = NaN;
  state.dt = NaN;
  state.atGate = false;
  trip.dir = dir;
  trip.backOnly = backOnly;
  trip.pct = state.exp === 'speed' ? GEAR_PCT[state.gear] : state.pct;
  trip.from = state.x;
  trip.to = to;
  trip.t0 = performance.now();
  // 时长按实际车速算（80 % 时 1.15 m 约 1 s；20 % 时约 4 s），限幅免得太慢/太快
  trip.dur = clamp(Math.abs(to - state.x) / (trip.pct * INSTR.vPerPct), 1.0, 5.0);
  renderAll();
  if (!trip.raf) runTripStep();
}

function runTripStep() {
  const step = () => {
    const t = (performance.now() - trip.t0) / 1000;
    const p = Math.min(1, t / trip.dur);
    state.x = trip.from + (trip.to - trip.from) * p;
    const vNow = trip.pct * INSTR.vPerPct;
    const g = geom();
    // 挡光片（5 cm）是否正压在测速光电门上
    state.atGate = Math.abs(state.x - INSTR.gate) < INSTR.vane / 2;
    // 车在跑，屏幕上实时显示频差（靠近为正、远离同样取绝对值）
    if (p < 0.999) {
      state.df = Math.round(2 * INSTR.f0 * vNow * g.cos / (uTrue() - vNow));
    }
    renderScene();
    renderLcd();
    if (p >= 1) { finishTrip(); return; }
    trip.raf = requestAnimationFrame(step);
  };
  trip.raf = requestAnimationFrame(step);
}

function finishTrip() {
  trip.raf = 0;
  state.moving = false;
  state.atGate = false;
  state.x = trip.to;
  const m = measure({ pct: trip.pct, dir: trip.dir, u: uTrue() });
  state.v = m.v;
  state.dt = m.dt;
  state.df = m.df;
  if (state.exp === 'cal') {
    if (!trip.backOnly) {
      const cur = recCal.get(trip.pct) || {};
      cur[trip.dir] = { pct: trip.pct, dir: trip.dir, v: m.v, df: m.df, k: m.k, dt: m.dt };
      recCal.set(trip.pct, cur);
      toast(`${trip.pct} % ${trip.dir === 'near' ? '靠近' : '远离'}：v = ${fmt(m.v, 2)} m/s（Δt = ${(m.dt * 1000).toFixed(1)} ms），Δf = ${m.df} Hz`);
    } else {
      toast('小车已回到左限位');
    }
  } else {
    recSpeed[state.gear].push({ dir: trip.dir, df: m.df, v: m.v, dt: m.dt });
    toast(`第 ${recSpeed[state.gear].length} 次：Δf = ${m.df} Hz`);
  }
  renderAll();
}

// ═══════════════════════════════════════ 数据处理
/** 实验一：k = Δf/(2f₀+Δf)，作 k–v 图，斜率倒数为声速 u */
function analyzeCal() {
  const rows = [];
  for (const pct of PCT_LIST) {
    const r = recCal.get(pct);
    if (r?.near) rows.push({ ...r.near, dir: 'near' });
    if (r?.far) rows.push({ ...r.far, dir: 'far' });
  }
  if (!rows.length) return { ok: false, n: 0, rows: [], near: [], far: [] };
  // 逐点 u = v/k（共线，直接用光电门速度）
  const us = rows.map((r) => r.v / r.k);
  const st = stats(us);
  const near = rows.filter((r) => r.dir === 'near');
  const far = rows.filter((r) => r.dir === 'far');
  // k 与 k′ 分母不同，**分开拟合**
  const fitN = linfit(near.map((r) => ({ x: r.v, y: r.k })));
  const fitF = linfit(far.map((r) => ({ x: r.v, y: r.k })));
  const uFit = fitN && Math.abs(fitN.b) > 1e-12 ? 1 / fitN.b : NaN;
  const uFitFar = fitF && Math.abs(fitF.b) > 1e-12 ? 1 / fitF.b : NaN;
  return { ok: rows.length >= 2, n: rows.length, rows, near, far, uMean: st.mean, uSd: st.sd, uFit, uFitFar, fitN, fitF };
}

/** 实验二：只用实验一的 u 和频差反推车速 */
function analyzeSpeed() {
  const list = recSpeed[state.gear];
  const u = isFinite(state.uA) ? state.uA : uForm();
  const vs = list.map((r) => speedFromBeat(r.df, u, r.dir));
  const st = stats(vs);
  const vNom = GEAR_PCT[state.gear] * INSTR.vPerPct;
  return { n: list.length, vs, vMean: st.mean, vsd: st.sd, vNom, err: relErr(st.mean, vNom) };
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

function renderScene() {
  bench.update({
    x: state.x,
    dir: state.dir || 'near',
    running: state.moving,
    pct: state.exp === 'speed' ? GEAR_PCT[state.gear] : state.pct,
    df: state.df,
    power: state.power,
    view: bench.state.view,
    atGate: state.atGate,
  });
}

/** 主机数码窗（右下浮窗） */
function renderLcd() {
  const showDf = state.power && isFinite(state.df) && state.df > 0;
  setT('lcd-df', showDf ? String(state.df) : '------');
  setT('lcd-v', state.power && isFinite(state.v) ? fmt(state.v, 2) : '-----');
  setT('lcd-dt', state.power && isFinite(state.dt) ? (state.dt * 1000).toFixed(1) : '-----');
  setT('lcd-st', !state.power ? '未通电'
    : state.moving ? '运行中…'
      : showDf ? (state.dir === 'near' ? '靠近·已停' : '远离·已停')
        : '待测');
}

/** 主机 LCD 屏幕（3D 里的那块小屏） */
function renderScreen() {
  const lines = [];
  if (!state.power) {
    bench.setScreen({
      title: '电源关闭', tag: '', lines: [{ text: '请按面板电源键开机', value: '' }], foot: '', ready: '',
    });
    return;
  }
  if (state.exp === 'cal') {
    const n = [...recCal.values()].reduce((s, r) => s + (r.near ? 1 : 0) + (r.far ? 1 : 0), 0);
    lines.push({ text: '① 多普勒效应验证（测声速）', value: '', active: true });
    lines.push({ text: '② 超声测速', value: '' });
    lines.push({ text: '电机转速', value: `${state.pct} %` });
    lines.push({ text: '频差 Δf', value: isFinite(state.df) && state.df > 0 ? `${state.df} Hz` : '------' });
    lines.push({ text: '进度', value: `${n}/14` });
  } else {
    const list = recSpeed[state.gear];
    lines.push({ text: '① 多普勒效应验证（测声速）', value: '' });
    lines.push({ text: `② 超声测速 · 速度 ${state.gear + 1}`, value: '', active: true });
    lines.push({ text: '频差 Δf', value: isFinite(state.df) && state.df > 0 ? `${state.df} Hz` : '------' });
    lines.push({ text: '反推速度', value: isFinite(state.v) ? `${fmt(state.v, 2)} m/s` : '-----' });
    lines.push({ text: '次数', value: `${list.length}/${GEAR_TRIPS}` });
  }
  lines.push({ text: '室温', value: `${fmt(state.temp, 1)} ℃  u₀ ${fmt(uForm(), 1)}` });
  bench.setScreen({
    title: 'COC-DPL-F  主菜单',
    tag: 'f₀ 40 kHz',
    lines,
    foot: state.moving ? '小车运行中，请勿触碰' : '↑↓ 选择    OK 确认',
    ready: state.moving ? 'RUN' : 'READY',
  });
}

function renderHud() {
  setT('hud-pct', String(state.exp === 'speed' ? GEAR_PCT[state.gear] : state.pct));
  setT('hud-df', isFinite(state.df) && state.df > 0 ? String(state.df) : '—');
  setT('hud-v', isFinite(state.v) ? fmt(state.v, 2) : '—');
  setT('rd-x', fmt(state.x * 100, 1));
  setT('rd-v', isFinite(state.v) ? fmt(state.v, 2) : '—');
  setT('rd-dt', isFinite(state.dt) ? (state.dt * 1000).toFixed(1) : '—');
  setT('rd-df', isFinite(state.df) && state.df > 0 ? String(state.df) : '—');
}

function renderJudges() {
  const atLeft = state.x < INSTR.gateL + 0.05;
  const atRight = state.x > INSTR.gateR - 0.05;
  // 限位
  const jPos = $('[data-t-judge="j-pos"]');
  if (jPos) {
    jPos.textContent = !state.power ? '电源关闭'
      : state.moving ? `小车移动中（${state.dir === 'near' ? '→ 换能器' : '← 电机端'}）`
        : atLeft ? '小车在左限位（光电门 L 处）'
          : atRight ? '小车在右限位（光电门 R 处）'
            : '小车在导轨中间';
    jPos.classList.toggle('ok', !state.moving && (atLeft || atRight));
  }
  // 实验一档位
  const jPct = $('[data-t-judge="j-pct"]');
  if (jPct) {
    const i = PCT_LIST.indexOf(state.pct);
    const r = recCal.get(state.pct) || {};
    jPct.textContent = `第 ${i + 1} / 7 档 · ${state.pct} %`
      + (r.near ? ' · 靠近已测' : '') + (r.far ? ' · 远离已测' : '');
    jPct.classList.toggle('ok', !!(r.near && r.far));
  }
  const jRun = $('[data-t-judge="j-run"]');
  if (jRun) {
    jRun.textContent = !state.power ? '电源关闭'
      : state.moving ? `小车${state.dir === 'near' ? '奔向换能器' : '退回左限位'}…`
        : isFinite(state.df) && state.df > 0 ? `本程完成：v = ${fmt(state.v, 2)} m/s，Δf = ${state.df} Hz`
          : '等待测量';
    jRun.classList.toggle('ok', !state.moving && isFinite(state.df) && state.df > 0);
  }
  const lockP = $('[data-t="power-lock"]');
  if (lockP) lockP.hidden = state.power;
  const lockP2 = $('[data-t="power-lock2"]');
  if (lockP2) lockP2.hidden = state.power;

  const jCal = $('[data-t-judge="j-cal"]');
  if (jCal) {
    const a = analyzeCal();
    jCal.textContent = a.n === 0 ? '还没有数据'
      : `${a.n} / 14 条记录` + (a.ok ? ' · 可以作 k–v 图' : ' · 至少需要 2 条');
    jCal.classList.toggle('ok', a.n >= 14);
  }
  const jGear = $('[data-t-judge="j-gear"]');
  if (jGear) jGear.textContent = `速度档 ${state.gear + 1} / 3 · 标称 ${fmt(GEAR_PCT[state.gear] * INSTR.vPerPct, 2)} m/s`;
  const jTrip = $('[data-t-judge="j-trip"]');
  if (jTrip) {
    const n = recSpeed[state.gear].length;
    jTrip.textContent = n === 0 ? '还没测' : `已测 ${n} / ${GEAR_TRIPS} 次` + (n === GEAR_TRIPS ? ' · 可以看结果' : '');
    jTrip.classList.toggle('ok', n === GEAR_TRIPS);
  }
  const chip = $('[data-status-text]');
  if (chip) chip.textContent = !state.power ? '电源关闭' : state.moving ? '测量中' : '系统就绪';
  $('[data-status]')?.classList.toggle('is-off', !state.power);
}

function renderTables() {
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
          <td class="mono">${d ? fmt(d.v, 2) : '—'}</td>
          <td class="mono"><b>${d ? d.df : '—'}</b></td>
        </tr>`;
      }
    }
    tb.innerHTML = html;
    setT('badge-cal', `${n} / 14`);
  }
  const tb2 = $('[data-rows="speed"]');
  if (tb2) {
    const list = recSpeed[state.gear];
    let html = '';
    for (let i = 0; i < GEAR_TRIPS; i++) {
      const d = list[i];
      html += `<tr>
        <td>${i + 1}</td>
        <td>${d ? (d.dir === 'near' ? '靠近' : '远离') : '—'}</td>
        <td class="mono"><b>${d ? d.df : '—'}</b></td>
      </tr>`;
    }
    tb2.innerHTML = html;
    setT('badge-speed', `${list.length} / ${GEAR_TRIPS}`);
  }
  const isCal = state.exp === 'cal';
  $$('[data-card="cal"]').forEach((el) => { el.style.display = isCal ? '' : 'none'; });
  $$('[data-card="speed"]').forEach((el) => { el.style.display = isCal ? 'none' : ''; });
}

function renderResults() {
  setT('r-temp', fmt(state.temp, 1));
  setT('r-utheory', fmt(uForm(), 1));
  const a = analyzeCal();
  const uShow = a.ok ? a.uFit : (a.n ? a.uMean : NaN);
  setH('r-u', isFinite(uShow) ? `<b>${fmt(uShow, 1)}</b>` : '—');
  setT('r-uref', isFinite(uShow) ? fmt(uForm(), 1) : '—');
  setH('r-err', isFinite(uShow) ? `${relErr(uShow, uForm()).toFixed(2)} %` : '—');
  const s = analyzeSpeed();
  setT('r-uA', isFinite(state.uA) ? fmt(state.uA, 1) : fmt(uForm(), 1));
  setT('r-vnom', fmt(s.vNom, 2));
  setH('r-vm', s.n ? `<b>${fmt(s.vMean, 2)}</b> <i>m/s</i>` : '—');
  setH('r-verr', s.n ? `${s.err.toFixed(2)} %` : '—');
}

function renderChart() {
  const a = analyzeCal();
  const near = a.near || [];
  const far = a.far || [];
  // ★ 两序列几乎重合（k 与 k′ 只差 0.1 %）：先铺"远离"，再把"靠近"画在上面并掏背景孔，
  //   否则紫点会被青点整个盖住。
  chartK.setPoints(near.map((r) => ({ x: r.v, y: kMilli(r.k) })));
  chartK.setExtraSeries(far.length
    ? [{ points: far.map((r) => ({ x: r.v, y: kMilli(r.k) })), color: 'violet', ring: true, dotR: 6.0, dash: [] }]
    : []);
  if (a.fitN) {
    const f = a.fitN;
    // ★ 拟合线的自变量单位必须与数据点一致（m/s）。绘图坐标含 4 % 留白、右端是 1.24 而不是 1.2，
    //   直接拿它当 v 会把斜率放大 3 %（拟合线会从原点下方斜穿过去）。
    //   这里让 chart 传"离左轴的比例"，再乘回 xMax 还原成 v。
    const xMax = chartK.opts.xMax;
    chartK.setCurve((frac) => kMilli(f.a + f.b * (frac * xMax)), 'amber', [5, 4], xMax);
  } else {
    chartK.setCurve(null);
  }
  const empty = $('[data-t="chart-empty"]');
  if (empty) empty.hidden = a.rows.length > 0;

  chartDf.setPoints(near.map((r) => ({ x: r.v, y: r.df })));
  chartDf.setExtraSeries(far.length ? [{ points: far.map((r) => ({ x: r.v, y: r.df })), color: 'violet' }] : []);
  chartDf.setCurve(null);
}

// ═══════════════════════════════════════ 交互
function setExp(name) {
  state.exp = name;
  state.moving = false;
  trip.raf = 0;
  state.df = 0;
  state.v = NaN;
  state.dt = NaN;
  state.atGate = false;
  // 切菜单时小车回到左限位（否则在实验二里跑到右端再切回来，"靠近"就起不了步）
  state.x = INSTR.gateL;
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
  requestAnimationFrame(() => { chartK.refresh(); chartDf.refresh(); });
}

function applyTheme(name) {
  document.documentElement.setAttribute('data-theme', name);
  applyTokens(name);
  saveTheme(name);
  bench.applyTheme();
  chartK.render();
  chartDf.render();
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
    if (state.power) { state.x = INSTR.gateL; toast('系统自检完成，小车已在左限位'); }
    else toast('电源已关闭');
    renderAll();
  });
  $('[data-action="home"]')?.addEventListener('click', () => {
    if (!state.power) { toast('先打开电源'); return; }
    if (state.moving) { toast('小车还在跑'); return; }
    state.x = INSTR.gateL;
    state.df = 0; state.v = NaN; state.dt = NaN;
    toast('小车已复位到左限位');
    renderAll();
  });

  // 环境温度
  const tempEl = $('[data-input="temp"]');
  const applyTemp = () => {
    const v = Number(tempEl?.value);
    if (!Number.isFinite(v)) return;
    state.temp = clamp(v, INSTR.tMin, INSTR.tMax);
    if (tempEl) tempEl.value = String(state.temp);
    renderAll();
  };
  tempEl?.addEventListener('input', applyTemp);
  tempEl?.addEventListener('change', applyTemp);

  // 转速
  const pctEl = $('[data-slider="pct"]');
  pctEl?.addEventListener('input', (e) => {
    state.pct = Number(e.target.value);
    setT('pct-val', String(state.pct));
    renderAll();
  });

  // 开始测量 / 远离测量
  $('[data-action="near"]')?.addEventListener('click', () => startTrip('near'));
  $('[data-action="far"]')?.addEventListener('click', () => startTrip('far'));

  // 计算声速
  $('[data-action="compute"]')?.addEventListener('click', () => {
    const a = analyzeCal();
    if (a.n < 2) { toast('至少要测一档（靠近 + 远离）才能作图'); return; }
    state.uA = a.ok ? a.uFit : a.uMean;
    renderResults();
    setTab('curve');
    toast(`拟合声速 u = ${fmt(state.uA, 1)} m/s（公式 ${fmt(uForm(), 1)} m/s，误差 ${relErr(state.uA, uForm()).toFixed(2)} %）`);
  });
  $('[data-action="clear"]')?.addEventListener('click', () => {
    recCal.clear();
    state.df = 0; state.v = NaN; state.dt = NaN; state.x = INSTR.gateL;
    state.uA = NaN;
    renderAll();
    toast('实验一的记录已清空，小车回左限位');
  });

  // 实验二速度档
  $$('[data-gear]').forEach((b) => b.addEventListener('click', () => {
    state.gear = Number(b.dataset.gear);
    $$('[data-gear]').forEach((x) => x.classList.toggle('is-active', x === b));
    state.df = 0; state.v = NaN; state.dt = NaN; state.x = INSTR.gateL;
    renderAll();
  }));
  $('[data-action="trip"]')?.addEventListener('click', () => {
    if (!isFinite(state.uA)) toast('实验一还没测出声速：先用公式值估算，误差会大些');
    if (state.moving) { toast('小车还在跑'); return; }
    const list = recSpeed[state.gear];
    if (list.length >= GEAR_TRIPS) { toast('这一档已经测满 6 次，换个速度档'); return; }
    const atRight = state.x > (INSTR.gateL + INSTR.gateR) / 2;
    startTrip(atRight ? 'far' : 'near');
  });
  $('[data-action="back"]')?.addEventListener('click', () => setExp('cal'));

  window.addEventListener('resize', () => bench.resize());
}

// ═══════════════════════════════════════ 启动
function main() {
  applyTheme(savedTheme() || 'dark');
  const p = $('[data-slider="pct"]');
  if (p) p.value = String(state.pct);
  const t = $('[data-input="temp"]');
  if (t) t.value = String(state.temp);
  setT('pct-val', String(state.pct));
  setT('temp-val', fmt(state.temp, 1));
  bind();
  const helpApi = bindHelp();
  setExp('cal');
  setTab('data');
  renderAll();

  const q = new URLSearchParams(location.search);
  const exp = q.get('exp');
  if (exp === 'speed' || exp === 'cal') setExp(exp);
  if (!location.search.includes('skipintro')) setTimeout(() => helpApi.open(), 260);
}

main();

// ★ 调试句柄：无头探针用
window.__dp = {
  state, recCal, recSpeed, bench, chartK, chartDf, setExp, renderAll,
  analyzeCal, analyzeSpeed, startTrip, finishTrip,
  INSTR, uTrue, uForm, cosAtGate, thetaDeg, PCT_LIST, GEAR_PCT, GEAR_TRIPS,
};
