/**
 * 用冷却法测金属的比热容 —— 主控制器（教材 4.7 / 热电偶 + Δt 法）
 *
 *   01 装样与计时：选样品 → 设定目标温度（120~140 ℃ 可调）→ 降下加热装置
 *                  → 通电升温 → 到温自动断电、升起加热装置、盖上隔热盖
 *                  → 测 Δt：热电势由 E1 = 4.20 mV 降到 E2 = 4.00 mV 的时间，每种样品 6 次
 *   02 比热容与结果：三种样品的平均 Δt → C_x = C_Cu·(M_Cu/M_x)·(Δt_x/Δt_Cu)
 *                  → 铁、铝与教材值比较，不确定度与误差来源
 */
import {
  INSTR, MATS, MAT_NAME, VOL, massOf, cOf, heatCap, volHeat, tauOf,
  tempAt, voltAt, tToMv, mvToT, deltaT, measureDeltaT, statOf, startFor,
  specificHeat, uncertainty, toSI, relErr, sensitivity, tempSpan, clamp,
} from './core/calorimetry.js';
import { HeatBench } from './scene/bench.js';
import { MiniChart } from './ui/chart.js';
import { theme, applyTokens, savedTheme, saveTheme } from './ui/theme.js';

const HEAT_DELAY = 1.3;              // 点按钮后加热装置先降下来（盖子在退开），再通电
const HEAT_SEC = 10.0;               // 升温演示 10 s（真实十几分钟；原来 4.5 s 太快看不清）
const NAME = (m) => MAT_NAME[m] || m;

// ═══════════════════════════════════════════ 状态
const state = {
  exp: 'setup',
  view: 'heater',       // iso | heater | meter | cup（测 Δt 时自动切到 iso 看冷却）
  mat: 'Cu',
  phase: 'idle',        // idle | heating | ready | cooling
  heat: 0,              // 电热丝通电 0~1
  T: INSTR.Tamb,
  E: 0,
  Ttarget: INSTR.Ttarget,   // 加热目标温度（120~140 可调）
  Tstart: INSTR.Tstart,     // 开盖后真正的起始温度 = Ttarget − 1.8
  tCool: 0,             // 冷却物理时间 s
  tRun: 0,              // 计时器读数 s
  timing: false,
  heaterDown: false,
  coverOn: false,
  loaded: false,        // 样品台上有没有样品（默认只有热电偶针）
  heatT0: 0,
  run: null,            // 本次测量的触发阈值（含跳字）
};

/** 全部测量记录：[{ mat, n, dt }] */
const rec = { runs: [] };
/** 本次测量的 E–t 采样 */
let curvePts = [];
let curveInfo = null;

const EXP_META = {
  setup: { title: '实验 01 · 装样与计时', ctrl: '装样与计时', view: 'heater' },
  calc: { title: '实验 02 · 比热容与结果', ctrl: '比热容与结果', view: 'meter' },
};

// ═══════════════════════════════════════════ DOM
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const setT = (k, txt) => $$(`[data-t="${k}"]`).forEach((el) => { el.textContent = txt; });
const setH = (k, html) => $$(`[data-t="${k}"]`).forEach((el) => { el.innerHTML = html; });

const bench = new HeatBench($('#stage'));
const chart = new MiniChart($('[data-chart="main"]'), {
  xLabel: 't / s', yLabel: 'E / mV', color: 'mint',
  autoScale: true, xZero: true,
  xTickFormat: (v) => v.toFixed(0),
  yTickFormat: (v) => v.toFixed(1),
});

// ═══════════════════════════════════════════ 派生
const runsOf = (m) => rec.runs.filter((r) => r.mat === m);
const nOf = (m) => runsOf(m).length;
const allFull = () => MATS.every((m) => nOf(m) >= INSTR.nRep);
const totalRuns = () => rec.runs.length;

function statsOf(m) {
  return { mat: m, ...statOf(runsOf(m).map((r) => r.dt)) };
}

/** 某一待测样品的比热容（以铜为标准） */
function resultFor(mat) {
  const cu = statsOf('Cu');
  const x = statsOf(mat);
  const mCu = massOf('Cu');
  const mx = massOf(mat);
  const r = specificHeat({ mCu, mx, dtCu: cu.mean, dtx: x.mean });
  const u = uncertainty({ c: r.c, dtX: x.mean, dtCu: cu.mean, mx, mCu, seX: x.se, seCu: cu.se });
  return {
    mat, cu, x, mCu, mx, ...r, ...u,
    err: relErr(r.c, INSTR.cRef[mat]),
    si: toSI(r.c),
    ok: r.ok && cu.n >= 1 && x.n >= 1,
  };
}

// ═══════════════════════════════════════════ 渲染
function renderAll() {
  renderReadout();
  renderParams();
  renderTable();
  renderCalc();
  renderResult();
  renderJudges();
  renderControls();
  renderChart();
}

function renderReadout() {
  setT('rd-E', state.E.toFixed(3));
  setT('rd-T', state.T.toFixed(1));
  setT('rd-t', state.tRun.toFixed(2));
  const st = !state.loaded ? '待装样'
    : state.phase === 'heating' ? '加热中'
    : state.phase === 'cooling' ? (state.timing ? '计时中' : '冷却中')
      : state.phase === 'ready' ? (nOf(state.mat) ? '已测一次' : '已到温')
        : (nOf(state.mat) ? `已测 ${nOf(state.mat)} 次` : '待加热');
  setT('rd-st', st);
}

function renderParams() {
  setT('p-mat', NAME(state.mat));
  setT('p-vol', VOL.toFixed(2));
  for (const m of MATS) {
    setT(`p-m-${m}`, massOf(m).toFixed(2));
    setT(`p-c-${m}`, cOf(m).toFixed(4));
  }
  setT('p-tamb', INSTR.Tamb.toFixed(1));
  setT('p-tamb2', INSTR.Tamb.toFixed(1));
  setT('p-sens', sensitivity().toFixed(4));
  setT('p-sens2', sensitivity().toFixed(4));
  setT('p-span', tempSpan().toFixed(2));
  setT('p-tgt', state.Ttarget.toFixed(0));
  setT('p-tgt2', state.Ttarget.toFixed(0));
  setT('p-tgtE', tToMv(state.Ttarget).toFixed(2));
  setT('p-start', state.Tstart.toFixed(1));
  if (state.phase !== 'heating') setHeatBar(0);

  const step = $('[data-step]');
  if (!step) return;
  const n = nOf(state.mat);
  const T = state.Ttarget.toFixed(0);
  step.innerHTML = state.phase === 'heating'
    ? `加热装置已降下、电热丝通电，升到 ${T} ℃ 会自动断电并升起。<span class="j-sub">这一步真实实验要十几分钟，这里压缩到约 ${HEAT_SEC.toFixed(0)} s。</span>`
    : state.phase === 'cooling'
      ? `正在冷却：热电势掉到 <b>4.20 mV</b> 自动开始计时，到 <b>4.00 mV</b> 自动停止。`
      : state.phase === 'ready'
        ? `正在测${NAME(state.mat)}，已测 <b>${n} / ${INSTR.nRep}</b> 次。${n >= INSTR.nRep ? '这个样品测满了，换下一个样品。' : `再点「加热到 ${T} ℃」做下一次。`}`
        : !state.loaded
          ? `① 先在左栏选一只样品（<b>铜</b>作标准，先测铜）放进样品台；② 点「加热到 ${T} ℃」；`
            + `③ 再点「测一次 Δt」。每种样品测 6 次。`
          : `① 点「加热到 ${T} ℃」（自动降下加热装置、升温、断电、升起、盖隔热盖）；② 再点「测一次 Δt」；`
            + `③ 每种样品测 6 次，按 铜 → 铁 → 铝 的顺序做完。`;
}

/**
 * 表 1：教材表 4-10 的样子 —— 一行一次测量，一列一只样品
 *   次数 | 铜 Δt | 铁 Δt | 铝 Δt
 * 这样三种样品的并行关系和离散程度一眼就能比出来，比"一行一条记录"清楚得多。
 */
function renderTable() {
  const tb = $('[data-rows="runs"]');
  if (tb) {
    let html = '';
    for (let i = 1; i <= INSTR.nRep; i++) {
      html += `<tr><td class="mono">${i}</td>`;
      for (const m of MATS) {
        const r = runsOf(m)[i - 1];
        const cls = ['mono', m === state.mat ? 'is-cur' : ''].filter(Boolean).join(' ');
        html += `<td class="${cls}">${r ? r.dt.toFixed(2) : '—'}</td>`;
      }
      html += '</tr>';
    }
    tb.innerHTML = html;
  }
  const tf = $('[data-rows="runavg"]');
  if (tf) {
    const cells = MATS.map((m) => {
      const s = statsOf(m);
      if (!s.n) return '<td class="mono">—</td>';
      return `<td class="mono"><b>${s.mean.toFixed(2)}</b>${s.n > 1 ? `<i>±${s.sd.toFixed(2)}</i>` : ''}</td>`;
    }).join('');
    tf.innerHTML = `<tr><td class="mono">平均</td>${cells}</tr>`;
  }
  setT('run-badge', `${totalRuns()} / ${INSTR.nRep * 3}`);
  setT('mat-badge', `${NAME(state.mat)} ${nOf(state.mat)} / ${INSTR.nRep}`);
}

function renderCalc() {
  const tb = $('[data-rows="avg"]');
  if (tb) {
    tb.innerHTML = MATS.map((m) => {
      const s = statsOf(m);
      const has = s.n > 0;
      return `<tr class="${m === state.mat ? 'is-current' : ''}">
        <td class="mono">${NAME(m)}${m === 'Cu' ? '（标准）' : ''}</td>
        <td class="mono">${has ? s.mean.toFixed(2) : '—'}</td>
        <td class="mono">${has && s.n > 1 ? s.sd.toFixed(2) : '—'}</td>
        <td class="mono">${s.n} / ${INSTR.nRep}</td>
      </tr>`;
    }).join('');
  }
  setT('avg-badge', allFull() ? '数据齐全' : `${totalRuns()} / ${INSTR.nRep * 3}`);

  for (const m of ['Fe', 'Al']) {
    const r = resultFor(m);
    setT(`c-mr-${m}`, r.ok ? r.ratioM.toFixed(4) : '—');
    setT(`c-tr-${m}`, r.ok ? r.ratioT.toFixed(4) : '—');
    setT(`c-val-${m}`, r.ok ? r.c.toFixed(4) : '—');
    setT(`c-si-${m}`, r.ok ? r.si.toFixed(0) : '—');
  }
}

function renderResult() {
  for (const m of ['Fe', 'Al']) {
    const r = resultFor(m);
    setT(`r-mat-${m}`, NAME(m));
    setT(`r-c-${m}`, r.ok ? r.c.toFixed(4) : '—');
    setT(`r-si-${m}`, r.ok ? r.si.toFixed(0) : '—');
    setT(`r-u-${m}`, r.ok ? r.u.toFixed(4) : '—');
    setT(`r-ru-${m}`, r.ok ? (r.rel * 100).toFixed(2) : '—');
    setT(`r-ref-${m}`, cOf(m).toFixed(4));
    setT(`r-err-${m}`, r.ok ? (r.err >= 0 ? '+' : '') + r.err.toFixed(2) : '—');
    setT(`r-dt-${m}`, r.ok ? r.x.mean.toFixed(2) : '—');
  }
  const concl = $('[data-concl]');
  if (concl) {
    const f = resultFor('Fe');
    const a = resultFor('Al');
    concl.innerHTML = (f.ok && a.ok)
      ? `铁 <b>${f.c.toFixed(4)} cal/(g·℃)</b>（${f.err >= 0 ? '+' : ''}${f.err.toFixed(2)} %）、`
        + `铝 <b>${a.c.toFixed(4)} cal/(g·℃)</b>（${a.err >= 0 ? '+' : ''}${a.err.toFixed(2)} %）；`
        + `换成 SI 单位分别是 ${f.si.toFixed(0)} 与 ${a.si.toFixed(0)} J/(kg·K)。`
      : '两种样品各测满 6 次，这里就给出结果。';
  }
}

function setJudge(key, html, kind = '') {
  $$(`[data-judge="${key}"]`).forEach((el) => {
    el.innerHTML = html;
    el.classList.toggle('ok', kind === 'ok');
    el.classList.toggle('bad', kind === 'bad');
  });
}

function renderJudges() {
  const n = nOf(state.mat);
  const T = state.Ttarget.toFixed(0);
  // 加热
  if (state.phase === 'heating') {
    const pct = clamp((state.T - INSTR.Tamb) / Math.max(1, state.Ttarget - INSTR.Tamb), 0, 1) * 100;
    setJudge('heat', `升温中 <b>${pct.toFixed(0)} %</b>：${state.T.toFixed(1)} ℃ / ${state.E.toFixed(2)} mV`
      + `<span class="j-sub">目标 ${T} ℃（${tToMv(state.Ttarget).toFixed(2)} mV）</span>`);
  } else if (state.phase === 'cooling') setJudge('heat', '冷却中，加热装置已断电', 'ok');
  else if (state.phase === 'ready') setJudge('heat', `样品在 ${NAME(state.mat)}，已测 ${n} 次`, 'ok');
  else setJudge('heat', `加热装置在上方：先点「加热到 ${T} ℃」`);

  // 测量
  setJudge('run', state.phase === 'cooling'
    ? (state.timing ? `计时中：已 ${state.tRun.toFixed(2)} s<span class="j-sub">到 4.00 mV 自动停止</span>` : '等待热电势降到 4.20 mV')
    : n >= INSTR.nRep
      ? `${NAME(state.mat)}已测满 ${INSTR.nRep} 次 ✓<span class="j-sub">换样品继续</span>`
      : (n ? `已测 ${n} / ${INSTR.nRep} 次<span class="j-sub">再加热一次做下一次</span>`
        : `还没有数据<span class="j-sub">每种样品要测 ${INSTR.nRep} 次</span>`),
  n >= INSTR.nRep ? 'ok' : '');

  // 汇总
  const cu = statsOf('Cu');
  if (!allFull()) {
    setJudge('avg', `还差 ${MATS.reduce((s, m) => s + Math.max(0, INSTR.nRep - nOf(m)), 0)} 次测量`
      + `<span class="j-sub">铜、铁、铝各 ${INSTR.nRep} 次</span>`);
  } else {
    setJudge('avg', `三种样品各 ${INSTR.nRep} 次，Δ̄t<sub>Cu</sub> = ${cu.mean.toFixed(2)} s`, 'ok');
  }

  const f = resultFor('Fe');
  const a = resultFor('Al');
  setJudge('res', (f.ok || a.ok)
    ? `${f.ok ? `铁 ${f.c.toFixed(4)}` : ''}${f.ok && a.ok ? ' ／ ' : ''}${a.ok ? `铝 ${a.c.toFixed(4)}` : ''}`
      + `<span class="j-sub">cal/(g·℃)</span>`
    : '测满 6 次后自动计算', (f.ok && a.ok) ? 'ok' : '');

  setJudge('final', (f.ok && a.ok)
    ? `铁 ${f.c.toFixed(4)}、铝 ${a.c.toFixed(4)} cal/(g·℃)`
      + `<span class="j-sub">误差 ${f.err.toFixed(2)} % / ${a.err.toFixed(2)} %</span>`
    : '还没有结果', (f.ok && a.ok) ? 'ok' : '');
}

function renderControls() {
  $$('[data-mat]').forEach((b) => {
    const on = state.loaded && b.dataset.mat === state.mat;
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
    b.querySelector('[data-n]')?.replaceChildren(document.createTextNode(`${nOf(b.dataset.mat)}/${INSTR.nRep}`));
  });

  const busy = state.phase === 'heating' || state.phase === 'cooling';
  $$('[data-action="heat"]').forEach((b) => {
    b.disabled = busy || !state.loaded;
    b.textContent = state.phase === 'heating' ? '升温中…' : `加热到 ${state.Ttarget} ℃`;
    b.classList.toggle('is-on', state.phase === 'heating');
  });
  $$('[data-heat-t]').forEach((el) => {
    el.disabled = busy;
    if (+el.value !== state.Ttarget) el.value = String(state.Ttarget);
  });
  $$('[data-action="measure"]').forEach((b) => {
    b.disabled = state.phase !== 'ready' || nOf(state.mat) >= INSTR.nRep;
  });
  $$('[data-action="auto6"]').forEach((b) => {
    b.disabled = busy || !state.loaded || nOf(state.mat) >= INSTR.nRep;
  });
  $$('[data-action="clearMat"]').forEach((b) => { b.disabled = busy || !nOf(state.mat); });
}

// ═══════════════════════════════════════════ 曲线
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

function renderChart() {
  const note = $('[data-chart-note]');
  const title = $('[data-chart-title]');
  const howto = $('[data-chart-howto]');

  chart.opts.xLabel = 't / s';
  chart.opts.yLabel = 'E / mV';
  chart.opts.xTickFormat = (v) => v.toFixed(0);
  chart.opts.yTickFormat = (v) => v.toFixed(1);
  chart.opts.xZero = true;
  chart.opts.color = 'mint';
  // ★ 逐点记录型曲线：小圆点 + 按屏幕距离等距落点。
  //   半径 3.2 的时候几百个点会连成一条亮毛带；而且点数一过 160 点会突然全部消失
  //   （MiniChart 的 dense 规则）—— 这里显式要"点"，并让它小到像记录笔落下的墨点。
  chart.opts.dotRadius = 1.9;
  chart.opts.dotGap = 7;
  chart.opts.dotsAlways = true;
  chart.opts.lineWidth = 1.3;
  // ★ y 轴上限跟着设定温度走：目标 120 ℃ 时热电势只有 5.23 mV，
  //   还按 6.40 画的话曲线会被压在图的下半截
  chart.opts.yFixed = [3.70, Math.max(4.80, Math.ceil(tToMv(state.Ttarget) * 2) / 2 + 0.2)];

  const live = [...curvePts];
  if (state.phase === 'cooling') live.push({ x: state.tCool, y: state.E });

  if (!live.length) {
    setLegend([]);
    Object.assign(chart.opts, { xMin: 0, xMax: 240, yMin: chart.opts.yFixed[0], yMax: chart.opts.yFixed[1] });
    chart.setPoints([]);
    chart.setExtraSeries([]);
    chart.setOverlays([]);
    chart.setHLines([]);
    chart.setVLines([]);
    if (title) title.textContent = 'E – t 冷却曲线';
    if (note) note.textContent = '还没有数据：先在 01 里测一次（要先加热）。';
    if (howto) howto.innerHTML = '横轴是冷却时间，纵轴是热电势。曲线是"先陡后缓"的指数形 —— '
      + '温差越大散热越快，所以越冷降得越慢。两条虚线标出 4.20 mV 与 4.00 mV，'
      + '这两条线之间的横向跨度就是测出来的 Δt。';
    return;
  }

  // x 刻度：按数据跨度取整（50 / 100 / 200 s 一格），别写死到 400 s
  syncXAxis(live);

  chart.setPoints(live);
  chart.setExtraSeries([]);
  chart.setOverlays([]);
  chart.setHLines([
    { y: INSTR.E1, color: 'rose' },
    { y: INSTR.E2, color: 'rose' },
  ]);
  chart.setVLines(curveVLines());
  setLegend([{ label: '热电势 E', color: 'mint' }]);

  if (title) title.textContent = `E – t 冷却曲线（${NAME(state.mat)}）`;
  paintChartNote(live);
  if (howto) {
    howto.innerHTML = '同一台仪器、同一个防风筒、同形状同表面的样品，在<b>同一温度区间</b>里散热功率相同，'
      + '于是冷却所需时间正比于热容 <b>MC</b>。把三种样品的 Δt 相比，再乘上质量比，'
      + '就能用铜的标准值 0.0940 cal/(g·℃) 算出铁和铝 —— 这就是比较法：'
      + '<b>h、A、室温全都不用测</b>。';
  }
}

/** x 刻度按当前数据跨度取整（冷却过程中轴要跟着向右长） */
function syncXAxis(live) {
  const xMaxData = Math.max(...live.map((p) => p.x), 1);
  const xStep = xMaxData > 600 ? 200 : xMaxData > 320 ? 100 : xMaxData > 160 ? 50 : 20;
  const xTicks = [];
  for (let v = 0; v <= xMaxData * 1.06; v += xStep) xTicks.push(v);
  chart.opts.xTicks = xTicks;
}

/** E₁ / E₂ 两条竖直标记线（计时开始前不画，计时中 E₂ 跟着当前时刻走） */
function curveVLines() {
  if (!curveInfo || !curveInfo.t1) return [];
  return [
    { x: curveInfo.t1, color: 'rose', label: 'E₁', dy: 0 },
    { x: curveInfo.t2 || state.tCool, color: 'rose', label: 'E₂', dy: 13 },
  ];
}

function paintChartNote(live) {
  const note = $('[data-chart-note]');
  if (!note || !live.length) return;
  const last = live[live.length - 1];
  if (curveInfo && curveInfo.dt > 0) {
    note.innerHTML = `E 从 <b>4.20 mV</b> 降到 <b>4.00 mV</b> 用了 <b>${curveInfo.dt.toFixed(2)} s</b>；`
      + `对应温度 ${mvToT(INSTR.E1).toFixed(1)} → ${mvToT(INSTR.E2).toFixed(1)} ℃（只差 ${tempSpan().toFixed(1)} ℃，`
      + '所以这一小段可以按线性处理）。';
  } else if (state.timing) {
    // ★ 计时中不能写"用了 0.00 s"：Δt 还没停表，这里显示还在走的计时
    note.innerHTML = `计时中：已过 <b>${state.tRun.toFixed(2)} s</b> —— E 现在是 ${last.y.toFixed(3)} mV，`
      + '降到 4.00 mV 自动停表。';
  } else {
    note.innerHTML = `正在冷却：t = ${last.x.toFixed(0)} s，E = ${last.y.toFixed(3)} mV，`
      + '降到 4.20 mV 开始计时。';
  }
}

/**
 * 冷却过程中让 E–t 曲线**逐点长出来**。
 * ★ 只重画图表这一层（不动左栏、表格、判据），并且按 ~8 帧/秒节流：
 *   冷却主循环每秒推进几十个物理秒，若不节流会每帧重画三次画布。
 */
function tickCurve() {
  if (state.phase !== 'cooling' || !state.run) return;
  const live = [...curvePts];
  live.push({ x: state.tCool, y: state.E });
  syncXAxis(live);
  chart.setPoints(live);
  chart.setVLines(curveVLines());
  if (chart.w && chart.h) paintChartNote(live);
}

// ═══════════════════════════════════════════ 动作
function setExp(name) {
  if (!EXP_META[name]) return;
  state.exp = name;
  $$('.exp-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.exp === name));
  $$('[data-exp-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.expPane === name));
  const ct = $('[data-ctrl-title]');
  if (ct) ct.textContent = EXP_META[name].ctrl;
  const tag = $('[data-hud-tag]');
  if (tag) tag.textContent = EXP_META[name].title;
  // ★ 页签先设好，再由 renderAll 填内容（否则会被顶回默认页）
  setTab('data');
  setView(EXP_META[name].view);
  renderAll();
}

function setTab(name) {
  $$('[data-tab]').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === name));
  $$('[data-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.pane === name));
  if (name === 'curve') chart.refresh();
}

function setView(name) {
  state.view = name;
  bench.setView(name);
  $$('[data-view]').forEach((b) => b.classList.toggle('is-active', b.dataset.view === name));
  const inset = $('[data-inset]');
  if (inset) inset.classList.toggle('is-folded', name === 'meter');
  $$('[data-fold]').forEach((b) => {
    const box = b.closest('.tp-inset');
    b.textContent = box?.classList.contains('is-folded') ? '▸' : '▾';
  });
}

/** 加热一次：移开隔热盖 → 降下加热装置 → 通电升温 → 断电 → 升起 → 盖隔热盖 */
function doHeat() {
  if (state.phase === 'heating' || state.phase === 'cooling') return;
  if (!state.loaded) { flash('样品台上还没有样品：先在左栏选一只样品放上去', 'off', 2600); return; }
  if (nOf(state.mat) >= INSTR.nRep) { flash('这个样品已经测满 6 次，换一个样品', 'off'); return; }
  state.phase = 'heating';
  state.heatT0 = performance.now();
  state.heat = 0;
  state.T = INSTR.Tamb;
  state.E = tToMv(INSTR.Tamb);
  state.heaterDown = true;
  state.coverOn = false;
  state.tRun = 0;
  state.timing = false;
  curveInfo = null;
  curvePts = [];
  renderAll();
  flash(`加热装置降下，${NAME(state.mat)}开始升温到 ${state.Ttarget} ℃`);
}

function finishHeat() {
  state.phase = 'ready';
  state.heat = 0;
  state.heaterDown = false;
  state.coverOn = true;
  state.Tstart = startFor(state.Ttarget);   // 断电、开盖掉 1.8 ℃
  state.T = state.Tstart;
  state.E = tToMv(state.Tstart);
  state.tRun = 0;
  state.timing = false;
  renderAll();
  flash(`到 ${state.Ttarget} ℃ 自动断电：加热装置升起、盖上隔热盖`, 'ok', 3000);
}

/** 测一次：热电势 4.20 → 4.00 mV 的 Δt */
function doMeasure() {
  if (state.phase !== 'ready') { flash(`先把样品加热到 ${state.Ttarget} ℃`, 'off'); return false; }
  if (nOf(state.mat) >= INSTR.nRep) { flash('这个样品已经测满 6 次', 'off'); return false; }
  const jump = () => (Math.random() * 2 - 1) * INSTR.eJump;
  state.run = { e1: INSTR.E1 + jump(), e2: INSTR.E2 + jump(), react: (Math.random() * 2 - 1) * INSTR.tRes / 2 };
  state.phase = 'cooling';
  state.tCool = 0;
  state.tRun = 0;
  state.timing = false;
  state.E = tToMv(state.Tstart);
  state.T = state.Tstart;
  curvePts = [{ x: 0, y: state.E }];
  // 01 里也能看冷却：在加热仪特写下看不到样品，就退到立体视角；
  // 右栏若停在「数据」就顺手切到「曲线」（原来是单独的 02 页干这件事）
  if (state.view === 'heater') setView('iso');
  if ($('[data-pane].is-active')?.dataset.pane === 'data') setTab('curve');
  renderAll();
  return true;
}

/** 一次测量结束 */
function finishRun(dt) {
  const n = nOf(state.mat) + 1;
  rec.runs.push({ mat: state.mat, n, dt });
  state.phase = 'ready';
  state.timing = false;
  state.tRun = dt;
  curveInfo = { dt, t1: curveInfo?.t1 ?? 0, t2: curveInfo?.t2 ?? 0 };
  renderAll();
  const done = n >= INSTR.nRep;
  flash(`${NAME(state.mat)}第 ${n} 次：Δt = ${dt.toFixed(2)} s${done ? ' —— 该样品测满 6 次' : ''}`,
    done ? 'ok' : 'ok', 3000);
}

/** 自动把当前样品补满 6 次 */
function autoSix() {
  if (state.phase === 'heating' || state.phase === 'cooling') return;
  if (!state.loaded) { flash('先选一只样品放到样品台上', 'off', 2400); return; }
  let guard = 0;
  while (nOf(state.mat) < INSTR.nRep && guard++ < 12) {
    rec.runs.push({ mat: state.mat, n: nOf(state.mat) + 1, dt: measureDeltaT(state.mat) });
  }
  state.phase = 'ready';
  state.coverOn = true;
  state.heaterDown = false;
  state.T = state.Tstart;
  state.E = tToMv(state.Tstart);
  state.tRun = 0;
  renderAll();
  flash(`${NAME(state.mat)}补满 ${INSTR.nRep} 次`, 'ok', 2600);
}

function clearMat() {
  rec.runs = rec.runs.filter((r) => r.mat !== state.mat);
  MATS.forEach((m) => {
    let i = 0;
    rec.runs.filter((r) => r.mat === m).forEach((r) => { r.n = ++i; });
  });
  curvePts = [];
  curveInfo = null;
  state.tRun = 0;
  renderAll();
  flash(`已清空${NAME(state.mat)}的数据`);
}

function resetAll() {
  rec.runs = [];
  curvePts = [];
  curveInfo = null;
  Object.assign(state, {
    mat: 'Cu', phase: 'idle', heat: 0, T: INSTR.Tamb, E: 0, loaded: false,
    tCool: 0, tRun: 0, timing: false, heaterDown: false, coverOn: false, run: null,
  });
  bench.unloadSample();
  setView('heater');
  setExp('setup');
  flash('已全部重来：先装铜样品（标准）');
}

function setMat(mat) {
  if (!MAT_NAME[mat]) return;
  if (state.phase === 'heating' || state.phase === 'cooling') {
    flash('正在加热 / 冷却，等这一次做完再换样品', 'off');
    return;
  }
  const first = !state.loaded;
  state.mat = mat;
  state.loaded = true;
  state.phase = 'idle';
  state.T = INSTR.Tamb;
  state.E = tToMv(INSTR.Tamb);      // 样品就在室温：热电偶已经给出约 0.98 mV
  state.tRun = 0;
  state.timing = false;
  state.heaterDown = false;
  state.coverOn = false;
  curvePts = [];
  curveInfo = null;
  bench.setMat(mat);
  renderAll();
  flash(first ? `把${NAME(mat)}样品放到样品台上（${massOf(mat).toFixed(2)} g）`
    : `换上${NAME(mat)}样品（${massOf(mat).toFixed(2)} g）`);
}

/**
 * 目标温度（120~140 ℃）
 * ★ 改温度只改"要等多久才降到计时区间"，不改变 Δt：
 *   Δt = τ·ln[(T1−θ₀)/(T2−θ₀)]，只跟 E1、E2 两个点有关，起始温度在相减时消掉了。
 */
function setHeatTarget(v) {
  if (state.phase === 'heating' || state.phase === 'cooling') return;
  const t = clamp(Math.round(v), INSTR.tMin, INSTR.tMax);
  state.Ttarget = t;
  // ★ 只有还没加热时才换算起始温度：样品已经 138 ℃ 时改设定值，
  //   不能把"当前温度"一起改掉（否则曲线从 118 ℃ 起画，读数却还写着 138 ℃）
  if (state.phase === 'idle') {
    state.Tstart = startFor(t);
    state.T = INSTR.Tamb;
    state.E = state.loaded ? tToMv(INSTR.Tamb) : 0;
  }
  renderAll();
  chart.refresh();
}

// ═══════════════════════════════════════════ 提示条
let flashTimer = null;

function setHeatBar(h) {
  const bar = $('[data-heat-bar] i');
  if (bar) bar.style.width = `${(clamp(h, 0, 1) * 100).toFixed(1)}%`;
}

function flash(msg, kind = 'ok', ms = 2000) {
  const el = $('[data-status-text]');
  const chip = $('[data-status]');
  if (!el) return;
  el.textContent = msg;
  if (chip) chip.className = `status-chip ${kind === 'off' ? 'is-warn' : 'is-ok'}`;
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
  $$('[data-mat]').forEach((b) => b.addEventListener('click', () => setMat(b.dataset.mat)));
  $$('[data-heat-t]').forEach((el) => {
    el.addEventListener('input', () => setHeatTarget(+el.value));
    el.addEventListener('change', () => setHeatTarget(+el.value));
  });
  $$('[data-action="heat"]').forEach((b) => b.addEventListener('click', doHeat));
  $$('[data-action="measure"]').forEach((b) => b.addEventListener('click', () => doMeasure()));
  $$('[data-action="auto6"]').forEach((b) => b.addEventListener('click', autoSix));
  $$('[data-action="clearMat"]').forEach((b) => b.addEventListener('click', clearMat));
  $$('[data-action="reset"]').forEach((b) => b.addEventListener('click', resetAll));

  $$('[data-view]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
  $$('.exp-btn').forEach((b) => b.addEventListener('click', () => setExp(b.dataset.exp)));
  $$('[data-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  $$('[data-fold]').forEach((b) => b.addEventListener('click', () => {
    const box = b.closest('.tp-inset');
    if (!box) return;
    box.classList.toggle('is-folded');
    b.textContent = box.classList.contains('is-folded') ? '▸' : '▾';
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
let lastFrame = 0;
let lastNow = performance.now();
function loop(now) {
  requestAnimationFrame(loop);
  if (now - lastFrame < 12) return;
  // ★ 上限别卡太死：弱机 / 无头下 1~2 fps，0.1 s 上限会把 40× 演示拖成 4×
  const dtReal = Math.min(0.25, (now - lastNow) / 1000);
  lastFrame = now;
  lastNow = now;

  // 升温：先让加热装置降下来（HEAT_DELAY），再按 S 形曲线升到设定温度
  if (state.phase === 'heating') {
    const el = (now - state.heatT0) / 1000 - HEAT_DELAY;
    const k = clamp(el / HEAT_SEC, 0, 1);
    const kk = k * (1.35 - 0.35 * k);          // 到温前变缓（真实加热器接近设定值时会减速）
    state.heat = el <= 0 ? 0 : kk;
    state.T = INSTR.Tamb + (state.Ttarget - INSTR.Tamb) * kk;
    state.E = tToMv(state.T);
    setHeatBar(el <= 0 ? 0 : kk);
    if (k >= 1) finishHeat();
    else {
      setT('rd-E', state.E.toFixed(3));
      setT('rd-T', state.T.toFixed(1));
      // ★ 判据文字按时限刷新，不能按百分比取整：低帧率时 k 一帧跳 10 % 以上，
      //   `round(k*100) % 5 === 0` 会一路跳过去，进度永远停在 0 %
      if (now - (state._judgeAt || 0) > 240) { state._judgeAt = now; renderJudges(); }
    }
  }

  // 冷却
  if (state.phase === 'cooling' && state.run) {
    const sp = state.timing ? INSTR.speedTiming : INSTR.speedFree;
    const tPrev = state.tCool;
    const ePrev = state.E;
    state.tCool += dtReal * sp;
    state.T = tempAt(state.mat, state.tCool, state.Tstart);
    const eTrue = voltAt(state.mat, state.tCool, state.Tstart);
    state.E = eTrue + (Math.random() * 2 - 1) * INSTR.eRes;

    // ★ 过线时刻要在帧内插值：一帧就是 0.8 物理秒（8× 时），
    //   直接取帧时间会让 Δt 系统性偏短，而且散布很大。
    const cross = (target) => {
      const d0 = ePrev - target;
      const d1 = state.E - target;
      if (d0 > 0 && d1 <= 0) return tPrev + (d0 / (d0 - d1)) * (state.tCool - tPrev);
      return null;
    };

    const lastPt = curvePts[curvePts.length - 1];
    if (!lastPt || state.tCool - lastPt.x > 1.2) curvePts.push({ x: state.tCool, y: state.E });

    if (!state.timing) {
      const t1 = cross(state.run.e1);
      if (t1 != null) {
        state.timing = true;
        state.t0 = t1;
        curveInfo = { t1, t2: 0, dt: 0 };
        state._curveAt = 0;                    // 立刻把 E₁ 标记线画出来
      }
    }
    if (state.timing) {
      state.tRun = state.tCool - state.t0;
      const t2 = cross(state.run.e2);
      if (t2 != null) {
        const dt = t2 - state.t0 + state.run.react;
        if (curveInfo) { curveInfo.dt = dt; curveInfo.t2 = t2; }
        curvePts.push({ x: t2, y: state.run.e2 });
        finishRun(dt);
      } else if (curveInfo) {
        curveInfo.t2 = state.tCool;
      }
    }
    setT('rd-E', state.E.toFixed(3));
    setT('rd-T', state.T.toFixed(1));
    setT('rd-t', state.tRun.toFixed(2));

    // E–t 曲线边冷却边长：约 8 帧/秒。放在 setT 之后，保证"读数先动、曲线再跟"。
    if (!(now - (state._curveAt || 0) < 130)) {
      state._curveAt = now;
      tickCurve();
    }
  }

  bench.update({
    mat: state.mat,
    phase: state.phase,
    heat: state.heat,
    T: state.T,
    E: state.E,
    tRun: state.tRun,
    heaterDown: state.heaterDown,
    coverOn: state.coverOn,
    loaded: state.loaded,
    timing: state.timing,
  });
}
requestAnimationFrame(loop);

// ═══════════════════════════════════════════ 启动
function boot() {
  bindControls();
  const helpApi = bindHelp();
  window.addEventListener('resize', () => bench.resize());
  applyTheme(savedTheme());
  renderAll();
  setExp('setup');

  // ★ 深链接要在 setExp 之后再设，否则被顶回 01
  //   ?exp=cool / result 是合并页签之前的旧链接，映射到 01 / 02
  const q = new URLSearchParams(location.search);
  const raw = q.get('exp');
  const deep = raw === 'setup' || raw === 'cool' ? 'setup'
    : raw === 'calc' || raw === 'result' ? 'calc' : null;
  if (deep) {
    if (deep === 'calc') {
      // 深链接直接看数据处理：三种样品各补满 6 次
      rec.runs = [];
      for (const m of MATS) {
        for (let i = 0; i < INSTR.nRep; i++) {
          rec.runs.push({ mat: m, n: i + 1, dt: measureDeltaT(m) });
        }
      }
      state.mat = 'Fe';
      state.phase = 'ready';
      state.loaded = true;
      state.coverOn = true;
      state.T = state.Tstart;
      state.E = tToMv(state.Tstart);
      bench.setMat('Fe');
      curvePts = [];
      for (let t = 0; t <= 520; t += 2) curvePts.push({ x: t, y: voltAt('Fe', t, state.Tstart) });
      curveInfo = { t1: 0, t2: 0, dt: statsOf('Fe').mean };
      const t1 = Math.log((state.Tstart - INSTR.Tamb) / (mvToT(INSTR.E1) - INSTR.Tamb)) * tauOf('Fe');
      const t2 = Math.log((state.Tstart - INSTR.Tamb) / (mvToT(INSTR.E2) - INSTR.Tamb)) * tauOf('Fe');
      curveInfo.t1 = t1;
      curveInfo.t2 = t2;
      curvePts = curvePts.filter((p) => p.x <= t2 + 40);
    }
    setExp(deep);
  }
  if (!location.search.includes('skipintro')) setTimeout(() => helpApi.open(), 260);
}

// 探针句柄
window.__sh = {
  get state() { return state; },
  get rec() { return rec; },
  get bench() { return bench; },
  get chart() { return chart; },
  renderAll, setExp, setTab, setView, applyTheme,
  doHeat, doMeasure, autoSix, clearMat, resetAll, setMat,
  resultFor, statsOf, runsOf, curvePts: () => curvePts,
  INSTR, MATS, massOf, cOf, deltaT, measureDeltaT, tempAt, voltAt, toSI,
  /** 测试用：把三种样品都补满，直接进数据处理 */
  fillAll() {
    rec.runs = [];
    for (const m of MATS) {
      for (let i = 0; i < INSTR.nRep; i++) rec.runs.push({ mat: m, n: i + 1, dt: measureDeltaT(m) });
    }
    state.phase = 'ready';
    state.coverOn = true;
    renderAll();
  },
  /** 测试用：加热到 ready */
  quick() {
    state.phase = 'ready';
    state.heat = 0;
    state.heaterDown = false;
    state.coverOn = true;
    state.T = state.Tstart;
    state.E = tToMv(state.Tstart);
    renderAll();
  },
};

boot();
