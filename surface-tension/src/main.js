/**
 * 液体表面张力系数的测量（拉脱法）—— 主控制器
 * ════════════════════════════════════════════════════════════════════════
 * 串联：物理引擎 → 三维实验台 → 原理示意图 → 数据 / 测量 / 原理面板
 *
 * 两个子实验的差别在"挂什么、动什么"：
 *   实验 01（calib）  挂砝码盘，加砝码 m  → 拟合 U = k·m，得到**这只传感器自己的** k
 *   实验 02（pull）   挂金属圆环，升降液面 → 拉脱曲线，取峰值 U_max，反解 α
 *
 * 两个实验是串起来的：实验 02 里 α 的准确度，一半靠实验 01 那把 k 卡得准不准。
 * 所以 k 的来源自动切换 —— 定标够 3 个点就用拟合值，否则退回铭牌标称值。
 * 这个差别在测量页里直接可见（1.900 → 偏 +1.57 %；1.9339 → 偏 −0.21 %）。
 *
 * 所有读数一律走 displayedU()：显示仪分辨力 0.01 mV，屏上那个数才作数，
 * 记录 / 拟合 / 反解 α 全部用它。
 * ════════════════════════════════════════════════════════════════════════
 */
import {
  G, clamp, quantize,
  waterSurfaceTension, waterDensity, RING_D_OUT, RING_D_IN, RING_MASS, CONTACT_LEN,
  SENSOR_K_TRUE, SENSOR_K_NOMINAL, U_RES, U_RANGE,
  T_MIN, T_MAX, T_STEP, T_DEFAULT,
  H_MIN, H_MAX, H_STEP, FILM_BREAK_H,
  CAL_N_STEP, CAL_N_POINTS,
  displayedU, sensorReading, readingToForce,
  filmRamp, filmNeck, ringBuoyancy, pullForce, pullReading, ringReading,
  peakForce, pullCurve, weightSeries, analyzeCalib, analyzePull,
} from './core/tension.js';
import { SurfaceTensionBench } from './scene/bench.js';
import { drawDiagram, DIAG_CANVAS } from './ui/schematic.js';
import { MiniChart } from './ui/chart.js';
import { theme, applyTokens, savedTheme, saveTheme } from './ui/theme.js';

// 图表的曲线 / 标线颜色都从这里取（深浅两套）；`applyTokens()` 就地改写 theme.chart，
// 所以这里持有引用就行，切主题后重新渲染一次即生效。
const CH = theme.chart;

// ═══════════════════════════════════════════ 常量
const PULL_N = 13;                       // 拉脱自动测量的点数
const PULL_H0 = -1.0e-3;                 // 起点 h = −1.0 mm
const PULL_DH = 0.5e-3;                  // 步长 0.5 mm → 终点 +5.0 mm
const RING_MASS_G = RING_MASS * 1e3;     // 2.000 g

const EXP_META = {
  calib: {
    title: '实验 01 · 力敏传感器的定标',
    badge: '传感器定标',
    diag: 'U = k·m · 斜率即灵敏度 k',
    n: CAL_N_POINTS,
  },
  pull: {
    title: '实验 02 · 拉脱法测表面张力系数',
    badge: '拉脱法',
    diag: 'F = α·L · L = π(D₁ + D₂)',
    n: PULL_N,
  },
};

// ═══════════════════════════════════════════ 状态
const state = {
  exp: 'calib',            // 'calib' | 'pull'
  T: T_DEFAULT,            // 室温（= 水温）/ ℃
  mass: 0,                 // 砝码质量 / kg
  h: H_MIN,                // 环底面高出液面 / m
  Uring: null,             // 环悬空时的读数 / mV（实验 02 专用）
  showGrid: true,
};
const DEFAULTS = { ...state };

/** 已记录的数据：calib → [{m,U}]，pull → [{h,U}] */
const rec = { calib: [], pull: [] };

/**
 * 每组数据的"实验条件"快照。拉脱曲线只有在**温度不变**的前提下才有意义
 * （α = α(t)），所以记第 1 个点时把 t 冻结下来，之后改温度会明确告警。
 */
const snap = { calib: null, pull: null };
const condOf = (exp) => snap[exp] || { T: state.T };
const condStale = (exp) => {
  const s = snap[exp];
  if (!s) return false;
  return Math.abs(s.T - state.T) > 1e-9;
};
function clearRecords(exp) {
  rec[exp] = [];
  snap[exp] = null;
  if (exp === 'pull') state.Uring = null;
}

// ═══════════════════════════════════════════ DOM
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ═══════════════════════════════════════════ 模块实例
const bench = new SurfaceTensionBench($('#stage'));
const diagCanvas = $('[data-schematic]');
const diagCtx = diagCanvas.getContext('2d');

const charts = {
  calibCurve: new MiniChart($('[data-chart="calibCurve"]'), {
    xLabel: 'm / g', yLabel: 'U / mV',
    xTickFormat: (v) => v.toFixed(1), yTickFormat: (v) => v.toFixed(1),
    // 坐标域固定：否则"记录点还很少"时坐标轴会来回跳，学生看不出趋势
    xMin: 0, xMax: 5.4, yMin: 0, yMax: 10.5, autoScale: false, color: CH.amber,
  }),
  pullCurve: new MiniChart($('[data-chart="pullCurve"]'), {
    xLabel: 'h / mm', yLabel: 'U / mV',
    xTickFormat: (v) => v.toFixed(0), yTickFormat: (v) => v.toFixed(1),
    xMin: -5, xMax: 8, yMin: 3, yMax: 8, autoScale: false, color: CH.amber,
  }),
  fitLine: new MiniChart($('[data-chart="fitLine"]'), {
    xLabel: '自变量', yLabel: 'U / mV',
    xTickFormat: (v) => v.toFixed(1), yTickFormat: (v) => v.toFixed(2),
    color: CH.mint,
  }),
};

// ═══════════════════════════════════════════ 状态栏
let busy = 0;
function setStatus(text, kind = 'ok') {
  $('[data-status-text]').textContent = text;
  const chip = $('[data-status]');
  chip.classList.toggle('is-busy', kind === 'busy');
  chip.classList.toggle('is-off', kind === 'off');
}
const pushBusy = async (text) => { busy++; setStatus(text, 'busy'); };
const popBusy = () => { busy = Math.max(0, busy - 1); if (!busy) setStatus('系统就绪'); };

function renderHud(items) {
  $('[data-hud]').innerHTML = items.map((it) => `
    <div class="hud-item ${it.cls || ''}">
      <span>${it.label}</span>
      <div><b>${it.value}</b>${it.unit ? `<i>${it.unit}</i>` : ''}</div>
    </div>
  `).join('');
}
function setT2(name, val) {
  const el = $(`[data-t="${name}"]`);
  if (el) el.textContent = val;
}

// ═══════════════════════════════════════════ 格式化
const fmtG = (m, n = 2) => (m * 1e3).toFixed(n);
const fmtH = (h, n = 1) => (h * 1e3).toFixed(n);
const fmtMv = (U, n = 2) => U.toFixed(n);
const fmtMN2 = (F, n = 3) => (F * 1e3).toFixed(n);
const fmtA = (a, n = 2) => (a * 1e3).toFixed(n);       // N/m → mN/m

/** 当前砝码折算成"几片"（一片 = 0.50 g）—— 砝码只有整片，没有半片 */
const massPieces = () => clamp(Math.round(state.mass / CAL_N_STEP), 0, CAL_N_POINTS);

// ═══════════════════════════════════════════ 物理量
/**
 * 当前状态下的核心物理量（纯计算，不碰 DOM）。
 * 仪器真实灵敏度是 SENSOR_K_TRUE —— 显示仪的读数只由它决定；
 * k（用来把 mV 换成力的那个）则取决于"有没有做过实验 01"。
 */
function physics() {
  const T = state.T;
  if (state.exp === 'calib') {
    const m = state.mass;
    return { m, U: displayedU(sensorReading(m * G)), F: m * G, T };
  }
  const h = state.h;
  return {
    h,
    U: displayedU(sensorReading(pullForce(h, { T }))),
    F: pullForce(h, { T }),
    buoy: h < 0.0005 ? ringBuoyancy(h, { T }) : 0,
    ramp: filmRamp(h),
    neck: filmNeck(h),
    T,
  };
}

/** 实验 01 的拟合结果（≥3 点才算数） */
function calibFit() {
  if (rec.calib.length < 3) return null;
  const an = analyzeCalib(rec.calib);
  return an && an.ok ? an : null;
}

/**
 * 当前用来把 mV 换成力的灵敏度。
 * 做过实验 01（≥3 点）就用拟合值，否则退回铭牌标称值 ——
 * 这个"自动降级"故意做得显眼：不做定标，α 就会带进 +1.57 % 的系统误差。
 */
function currentK() {
  const an = calibFit();
  return an ? { k: an.k, from: 'calib' } : { k: SENSOR_K_NOMINAL, from: 'nominal' };
}

/** 液膜状态文案 */
function filmState(h) {
  if (h <= 0) return '环浸在液面以下';
  const neck = filmNeck(h);
  if (neck <= 0) return '已断裂';
  if (filmRamp(h) < 1) return '建立中';
  if (neck >= 1) return '已建立（平台段）';
  return '缩颈中';
}

// ═══════════════════════════════════════════ 计算与渲染
function compute() {
  const P = physics();
  const meta = EXP_META[state.exp];
  const list = rec[state.exp];
  const { k, from } = currentK();
  const cd = condOf(state.exp);
  // ⚠ 分析一律用**记录时的室温**（cd.T），不是当前室温：
  //   α 是温度的函数，拿今天的温度去解释上周的数据必然错；
  //   两者不一致时由 stale 告警明确指出来。
  const anPull = state.exp === 'pull'
    ? analyzePull(rec.pull, { k, kFrom: from, Uring: state.Uring, T: cd.T })
    : null;

  const hud = state.exp === 'calib'
    ? [
      { label: '砝码质量 m', value: fmtG(state.mass), unit: 'g', cls: 'amber' },
      { label: '传感器读数 U', value: fmtMv(P.U), unit: 'mV', cls: 'mint' },
      { label: '当前灵敏度 k', value: k.toFixed(4), unit: 'mV/g',
        cls: from === 'calib' ? 'accent' : '' },
      { label: '室温 t', value: state.T.toFixed(1), unit: '℃' },
      { label: '记录点数', value: `${list.length} / ${meta.n}`,
        cls: list.length >= meta.n ? 'mint' : '' },
    ]
    : [
      { label: '环底面高出液面 h', value: fmtH(state.h), unit: 'mm', cls: 'amber' },
      { label: '传感器读数 U', value: fmtMv(P.U), unit: 'mV', cls: 'mint' },
      { label: '环重读数 U₁', value: state.Uring === null ? '—' : fmtMv(state.Uring), unit: 'mV' },
      // 台面上不再摆温度计，水温就在这条 HUD 里读（拉脱法的 α 与它成组记录）
      { label: '水温 t', value: state.T.toFixed(1), unit: '℃' },
      { label: '测得 α', value: anPull && anPull.ok ? fmtA(anPull.alpha) : '—', unit: 'mN/m',
        cls: anPull && anPull.ok ? 'accent' : '' },
      { label: '记录点数', value: `${list.length} / ${meta.n}`,
        cls: list.length >= meta.n ? 'mint' : '' },
    ];

  return {
    P, meta, list, k, kFrom: from, anPull,
    stale: condStale(state.exp),
    cd,
    hud,
    benchSpec: {
      mode: state.exp,
      h: state.exp === 'pull' ? state.h : 0,
      mass: state.exp === 'calib' ? state.mass : 0,
      T: state.T,
      U: P.U,
      k, kFrom: from,
      hold: isLastPoint(),
      Uring: state.Uring,
      uMax: anPull && anPull.ok ? anPull.uMax : 0,
    },
    diagSpec: buildDiagSpec(P, anPull, cd.T),
    data() { renderData(this); },
  };
}

/** 当前状态是否正好等于最后一条记录（给面板打"已记录"标记） */
function isLastPoint() {
  const list = rec[state.exp];
  if (!list.length) return false;
  const last = list[list.length - 1];
  return state.exp === 'calib'
    ? Math.abs(last.m - state.mass) < 1e-12
    : Math.abs(last.h - state.h) < 1e-12;
}

function buildDiagSpec(P, anPull, cdT) {
  const liveT = state.T;
  if (state.exp === 'calib') {
    const fit = calibFit();
    const fitLine = [];
    if (fit) {
      for (const r of rec.calib) {
        const yF = fit.k * r.m * 1e3 + fit.b;
        fitLine.push({ x: r.m * 1e3, y0: Math.min(yF, r.U), y1: Math.max(yF, r.U) });
      }
    }
    return {
      mode: 'calib',
      mass: state.mass,
      U: P.U,
      points: rec.calib.map((r) => ({ x: r.m * 1e3, y: r.U })),
      fitLine,
      fitK: fit ? fit.k : null,
    };
  }
  // 拉脱理论曲线：在整段 h 上的最大读数（用来定 y 轴上限）。
  // 有记录时用**记录时的室温**，否则理论曲线会跟散点对不上。
  const T = anPull && anPull.ok ? cdT : liveT;
  let curveMax = 0;
  for (let i = 0; i <= 80; i++) {
    const h = H_MIN + ((H_MAX - H_MIN) * i) / 80;
    curveMax = Math.max(curveMax, pullReading(h, { T }));
  }
  return {
    mode: 'pull',
    h: state.h,
    U: P.U,
    Uring: state.Uring,
    uMax: anPull && anPull.ok ? anPull.uMax : P.U,
    ramp: P.ramp,
    neck: P.neck,
    alpha: anPull && anPull.ok ? anPull.alpha : null,
    T,
    curveMax,
    hBreak: FILM_BREAK_H,
    theory: (hmm) => pullReading(hmm * 1e-3, { T }),
    points: rec.pull.map((r) => ({ x: r.h * 1e3, y: r.U })),
  };
}

// ═══════════════════════════════════════════ 渲染 · 数据页
function renderData(c) {
  const { P, meta } = c;
  const calib = state.exp === 'calib';

  // 模式相关的行：只显示当前模式用得到的那几行
  const show = (name, on) => {
    const el = $(`[data-row="${name}"]`);
    if (el) el.style.display = on ? '' : 'none';
  };
  show('s-mass', calib);
  show('s-h', !calib);
  show('s-film', !calib);

  setT2('s-mode', calib ? '砝码定标' : '拉脱法');
  setT2('s-mass', fmtG(state.mass));
  setT2('s-h', fmtH(state.h));
  setT2('s-film', filmState(state.h));
  setT2('s-T', state.T.toFixed(1));
  setT2('s-aTh', fmtA(waterSurfaceTension(state.T)));
  setT2('s-U', fmtMv(P.U));
  setT2('s-Uring', state.Uring === null ? '—' : fmtMv(state.Uring));
  setT2('s-k', c.k.toFixed(4));

  const bm = $('[data-badge-mode]');
  if (bm) bm.textContent = meta.badge;
  const bc = $('[data-badge-count]');
  if (bc) bc.textContent = `${c.list.length} / ${meta.n}`;

  if (calib) {
    const b = $('[data-badge-calib]');
    if (b) {
      const an = calibFit();
      b.textContent = an ? `k = ${an.k.toFixed(4)} mV/g` : '记录中…';
    }
  } else {
    const b = $('[data-badge-pull]');
    if (b) {
      b.textContent = c.anPull && c.anPull.ok
        ? `α = ${fmtA(c.anPull.alpha)} mN/m` : '记录中…';
    }
  }

  renderRecordTable(c);
  renderHints(c);
  renderCurves(c);

  renderHud(c.hud);
  $('[data-hud-tag]').textContent = `${meta.title}　·　t = ${state.T.toFixed(1)} ℃`;
  $('[data-hud-state]').textContent = calib
    ? `m = ${fmtG(state.mass)} g　U = ${fmtMv(P.U)} mV　k = ${c.k.toFixed(4)} mV/g`
    : `h = ${fmtH(state.h)} mm　U = ${fmtMv(P.U)} mV　液膜${filmState(state.h)}`;
  $('[data-diag-badge]').textContent = meta.diag;

  renderMeasure(c);
}

function renderRecordTable(c) {
  const box = $('[data-rectable]');
  const list = c.list;
  const calib = state.exp === 'calib';
  const head = calib
    ? '<tr><th>序号</th><th>砝码 m / g</th><th>读数 U / mV</th></tr>'
    : '<tr><th>序号</th><th>高度 h / mm</th><th>读数 U / mV</th><th>与 U₁ 之差</th></tr>';

  if (!list.length) {
    box.innerHTML = `<table class="dtable"><thead>${head}</thead><tbody>`
      + `<tr><td colspan="${calib ? 3 : 4}" style="color:var(--txt-2);font-size:11px">尚未记录任何数据</td></tr>`
      + '</tbody></table>';
    $('[data-fit="note"]').textContent = '尚未记录任何数据';
    return;
  }

  if (calib) {
    const rows = list.map((r, i) => `<tr><td>${i + 1}</td><td><b>${fmtG(r.m)}</b></td>`
      + `<td><b>${fmtMv(r.U)}</b></td></tr>`).join('');
    box.innerHTML = `<table class="dtable"><thead>${head}</thead><tbody>${rows}</tbody></table>`;
  } else {
    // 峰值那一行高亮 —— "读数最大"才是要取的那个数
    const an = c.anPull;
    const uMax = an && an.ok ? an.uMax : -Infinity;
    const u1 = state.Uring;
    const rows = list.map((r, i) => {
      const d = (u1 === null) ? null : (r.U - u1);
      const peak = r.U === uMax;
      return `<tr${peak ? ' class="is-current"' : ''}><td>${i + 1}</td>`
        + `<td><b>${fmtH(r.h)}</b></td><td><b>${fmtMv(r.U)}</b></td>`
        + `<td>${d === null ? '—' : (d >= 0 ? '+' : '') + d.toFixed(2)}</td></tr>`;
    }).join('');
    box.innerHTML = `<table class="dtable"><thead>${head}</thead><tbody>${rows}</tbody></table>`;
  }

  const el = $('[data-fit="note"]');
  if (calib) {
    const an = calibFit();
    el.innerHTML = an
      ? `拟合斜率 <b>${an.k.toFixed(5)} mV/g</b>（铭牌 ${an.kNominal.toFixed(4)}，`
        + `相对偏差 <b>${an.kDevPct >= 0 ? '+' : ''}${an.kDevPct.toFixed(4)} %</b>）`
        + `　截距 <b>${an.b.toFixed(5)} mV</b>　r² = <b>${an.r2.toFixed(9)}</b><br>`
        + `换成"每牛顿多少毫伏"：k<sub>N</sub> = <b>${an.kN.toFixed(3)} mV/N</b>`
        + `（= k · 1000 / g，这一步漏掉会让读数差 1000 倍）`
      : `继续记录，够 3 个点后才能拟合（现在 ${list.length} 个）。`;
  } else {
    const an = c.anPull;
    if (an && an.ok) {
      el.innerHTML = `峰值读数 <b>${fmtMv(an.uMax)} mV</b> 出现在 h = <b>${fmtH(an.hPeak)} mm</b>，`
        + `平台段 <b>${fmtH(an.plateau[0])} ~ ${fmtH(an.plateau[1])} mm</b>`
        + `${an.hBreak === null ? '' : `，断裂于 h = ${fmtH(an.hBreak)} mm`}<br>`
        + `环重读数 U₁ = <b>${fmtMv(an.Uring)} mV</b> ⇒ 纯液膜那一份 ΔU = `
        + `<b>${(an.uMax - an.Uring).toFixed(2)} mV</b>`;
    } else {
      el.textContent = state.Uring === null
        ? '还没记环重读数 U₁ —— 先把升降台降到 +6.0 mm（液膜断裂、环悬空），点「记录环重读数 U₁」。'
        : `继续记录，够 3 个点后才能分析（现在 ${list.length} 个）。`;
    }
  }
}

function renderHints(c) {
  const hh = $('[data-h-hint]');
  if (hh) {
    const h = state.h;
    if (state.exp !== 'pull') {
      hh.textContent = '切换到实验 02 后，这里显示液膜的状态。';
    } else if (h <= 0) {
      hh.innerHTML = `环浸在液面下 ${fmtH(-h)} mm，液膜还没形成；`
        + `读数比环重<b>小一点</b>（浮力 ${fmtMN2(c.P.buoy, 3)} mN）。`
        + '把液面往下降，读数就会涨起来。';
    } else {
      const st = filmState(h);
      hh.innerHTML = `h = <b>${fmtH(h)} mm</b>，液膜<b>${st}</b>`
        + (st === '缩颈中'
          ? `，竖直分量的系数 cosφ = <b>${c.P.neck.toFixed(3)}</b> —— 峰值已经过去了。`
          : (st === '已断裂'
            ? '，读数落回环重 —— 这一段的读数就是 U₁。'
            : `，液膜拉力已到 αL 的 <b>${(c.P.ramp * c.P.neck * 100).toFixed(0)} %</b>。`));
    }
  }
  const rh = $('[data-record-hint]');
  if (rh) {
    if (state.exp === 'calib') {
      rh.innerHTML = `建议从 <b>0.50 g</b> 起、每加一片（0.50 g）记一点，直到 5.00 g`
        + `（共 ${CAL_N_POINTS} 点）。也可以直接点「自动测量」。`;
    } else {
      rh.innerHTML = `标准流程：① 升降台降到 <b>+6.0 mm</b>，点「记录环重读数 U₁」；`
        + `② 再把环浸入（−1.0 mm），从 <b>−1.0 mm</b> 起每 <b>0.5 mm</b> 记一点直到 +5.0 mm`
        + `（共 ${PULL_N} 点）。点「自动测量」会一次做完。`;
    }
  }
}

function renderCurves(c) {
  if (state.exp === 'calib') {
    const an = calibFit();
    charts.calibCurve.setPoints(rec.calib.map((r) => ({ x: r.m * 1e3, y: r.U })));
    charts.calibCurve.setCurve(
      an ? (mg) => an.k * mg + an.b : null,
      CH.mintLine, [5, 4]
    );
    charts.calibCurve.setVLines(
      state.mass > 0 ? [{ x: state.mass * 1e3, color: CH.amber, label: '当前 m' }] : []
    );
    return;
  }
  const an = c.anPull;
  const T = c.cd.T;
  charts.pullCurve.setPoints(rec.pull.map((r) => ({ x: r.h * 1e3, y: r.U })));
  charts.pullCurve.setCurve((hmm) => pullReading(hmm * 1e-3, { T }),
    'rgba(255,209,102,0.7)', [5, 4]);
  const hl = [];
  if (state.Uring !== null) hl.push({ y: state.Uring, color: CH.violetLine });
  if (an && an.ok) hl.push({ y: an.uMax, color: CH.mintLine });
  charts.pullCurve.setHLines(hl);
  charts.pullCurve.setVLines(
    an && an.ok && an.hBreak !== null
      ? [{ x: an.hBreak * 1e3, color: CH.rose, label: '断裂' }] : []
  );
}

// ═══════════════════════════════════════════ 渲染 · 测量页
function renderMeasure(c) {
  const list = c.list;
  const staleEl = $('[data-stale]');
  if (staleEl) {
    const on = c.stale;
    staleEl.style.display = on ? '' : 'none';
    if (on) {
      staleEl.innerHTML = `⚠ 当前室温与这组数据不一致：`
        + `现在 <b>${state.T.toFixed(1)} ℃</b> ↔ 记录时 <b>${c.cd.T.toFixed(1)} ℃</b>。`
        + `α 随温度而变，下方结果按<b>记录时</b>的温度计算。若要改用新温度，请先清空记录重测。`;
    }
  }

  const box = $('[data-result-box="main"]');
  const valEl = $('[data-result="main"]');
  const subEl = $('[data-result="main-sub"]');
  const labEl = $('[data-result-label]');
  const rowsEl = $('[data-result-rows]');
  const bmEl = $('[data-badge-method]');
  const r2El = $('[data-badge-r2]');

  if (state.exp === 'calib') {
    if (labEl) labEl.textContent = '测得的传感器灵敏度 k';
    const an = calibFit();
    if (!an) {
      if (valEl) valEl.innerHTML = '—';
      if (subEl) subEl.textContent = `尚无足够数据（至少 3 个记录点，现在 ${list.length} 个）`;
      box?.classList.remove('is-done');
      rowsEl.innerHTML = '';
      bmEl.textContent = '—'; r2El.textContent = '—';
      $('[data-fit="fit"]').innerHTML = '<span>记录够 3 个点后自动给出拟合结果。</span>';
      $('[data-fit="unc"]').textContent = '等待数据…';
      charts.fitLine.clear();
      return;
    }
    box?.classList.add('is-done');
    if (valEl) valEl.innerHTML = `${an.k.toFixed(4)}<small>mV/g</small>`;
    if (subEl) {
      subEl.textContent = `铭牌 ${an.kNominal.toFixed(4)} mV/g（±2 %）　`
        + `相对偏差 ${an.kDevPct >= 0 ? '+' : ''}${an.kDevPct.toFixed(4)} %　`
        + `（${an.n} 点 · r² = ${an.r2.toFixed(8)}）`;
    }
    bmEl.textContent = 'U = k·m + b';
    r2El.textContent = `r² = ${an.r2.toFixed(9)}`;

    rowsEl.innerHTML = `
      <tr class="emph"><td>拟合斜率 <i>k</i></td><td><b>${an.k.toFixed(5)}</b> <i>mV/g</i></td></tr>
      <tr><td>斜率标准偏差 <i>s<sub>k</sub></i></td><td><b>${an.sa.toFixed(6)}</b> <i>mV/g</i></td></tr>
      <tr><td>拟合截距 <i>b</i></td><td><b>${an.b.toFixed(5)}</b> <i>mV</i></td></tr>
      <tr><td>相关系数 <i>r²</i></td><td><b>${an.r2.toFixed(9)}</b></td></tr>
      <tr><td>折算 <i>k<sub>N</sub> = k·1000/g</i></td><td><b>${an.kN.toFixed(3)}</b> <i>mV/N</i></td></tr>
      <tr><td>最大残差</td><td><b>${an.maxDev.toFixed(4)}</b> <i>mV</i></td></tr>
      <tr><td>非线性度（相对满量程）</td><td><b>${an.nonlinPct.toFixed(4)}</b> <i>%</i></td></tr>
      <tr><td>铭牌标称值 <i>k₀</i></td><td><b>${an.kNominal.toFixed(4)}</b> <i>mV/g</i></td></tr>
      <tr><td>与铭牌相对偏差</td><td><b>${an.kDevPct >= 0 ? '+' : ''}${an.kDevPct.toFixed(4)}</b> <i>%</i></td></tr>`;

    $('[data-fit="fit"]').innerHTML =
      `拟合直线 <b>U = ${an.b.toFixed(5)} + ${an.k.toFixed(5)}·m</b>（mV，m 以 g 计）`
      + `　r² = <b>${an.r2.toFixed(9)}</b><br>`
      + `最大残差 <b>${an.maxDev.toFixed(4)} mV</b>，非线性度 `
      + `<b>${an.nonlinPct.toFixed(4)} %</b> —— 与显示仪 0.01 mV 的分辨力同量级，`
      + `说明这组点已经<b>贴着仪器的极限</b>了。<br>`
      + `截距 b = ${an.b.toFixed(5)} mV 应当接近 0：空砝码盘已经调过零，`
      + `b 不为零说明调零不够彻底（本机偏差 ${Math.abs(an.b).toFixed(5)} mV，约 `
      + `${(Math.abs(an.b) / U_RES * 100).toFixed(0)} % 个分辨力）。`;

    $('[data-fit="unc"]').innerHTML =
      `斜率的标准偏差　s<sub>k</sub> = <b>${an.sa.toFixed(6)} mV/g</b>`
      + `（相对 ${((an.sa / an.k) * 100).toFixed(4)} %）<br>`
      + `⇒ <b>k = (${an.k.toFixed(5)} ± ${an.sa.toFixed(5)}) mV/g</b><br>`
      + `与铭牌值的偏差 ${an.kDevPct >= 0 ? '+' : ''}${an.kDevPct.toFixed(4)} % `
      + `<b>${Math.abs(an.kDevPct) < 2 ? '落在' : '超出'}</b>铭牌允差 ±2 % 之内 —— `
      + `所以只靠铭牌值是<b>消不掉</b>这一项的。<br>`
      + `重复性还受显示仪 0.01 mV 分辨力限制：单点量化引入的相对误差约 `
      + `${(U_RES / 2 / (an.k * 5) * 100).toFixed(3)} %（满量程处）。`;

    charts.fitLine.opts.xLabel = 'm / g';
    charts.fitLine.opts.yLabel = 'U / mV';
    charts.fitLine.setPoints(rec.calib.map((r) => ({ x: r.m * 1e3, y: r.U })));
    charts.fitLine.setCurve((mg) => an.k * mg + an.b, '#53ffc4', [5, 4]);
    charts.fitLine.setVLines([]);
    charts.fitLine.setExtraSeries([]);
    charts.fitLine.setHLines([]);
    return;
  }

  // ── 实验 02
  if (labEl) labEl.textContent = '测得的表面张力系数 α';
  const an = c.anPull;
  if (!an || !an.ok) {
    if (valEl) valEl.innerHTML = '—';
    if (subEl) {
      subEl.textContent = state.Uring === null
        ? '还没记环重读数 U₁（把升降台降到 +6.0 mm，液膜断裂后再点「记录环重读数 U₁」）'
        : `尚无足够数据（至少 3 个记录点，现在 ${list.length} 个）`;
    }
    box?.classList.remove('is-done');
    rowsEl.innerHTML = '';
    bmEl.textContent = '—'; r2El.textContent = '—';
    $('[data-fit="fit"]').innerHTML = '<span>记录够 3 个点、并有 U₁ 后自动给出结果。</span>';
    $('[data-fit="unc"]').textContent = '等待数据…';
    charts.fitLine.clear();
    return;
  }

  // 对照：换另一种 k 会得到什么
  const other = an.kFrom === 'calib'
    ? { k: SENSOR_K_NOMINAL, from: 'nominal', label: '若用铭牌标称值 k₀ = 1.9000' }
    : { k: null, from: 'calib', label: '若先做实验 01 定标' };
  const anOther = other.k === null
    ? null
    : analyzePull(rec.pull, { k: other.k, kFrom: other.from, Uring: an.Uring, T: an.T });

  box?.classList.add('is-done');
  if (valEl) valEl.innerHTML = `${fmtA(an.alpha)}<small>mN/m</small>`;
  if (subEl) {
    subEl.textContent = `理论 ${fmtA(an.alphaTheory)} mN/m（t = ${an.T.toFixed(1)} ℃）　`
      + `相对偏差 ${an.devPct >= 0 ? '+' : ''}${an.devPct.toFixed(3)} %　`
      + `（${an.n} 点 · h 峰值 ${fmtH(an.hPeak)} mm · k 来自${an.kFrom === 'calib' ? '实验 01' : '铭牌'}）`;
  }
  bmEl.textContent = 'α = (U_max − U₁)·g /(k·L)';
  r2El.textContent = `L = ${(an.L * 1e3).toFixed(2)} mm`;

  rowsEl.innerHTML = `
    <tr class="emph"><td>表面张力系数 <i>α</i></td><td><b>${fmtA(an.alpha)}</b> <i>mN/m</i></td></tr>
    <tr><td>该温度下理论值</td><td><b>${fmtA(an.alphaTheory)}</b> <i>mN/m</i></td></tr>
    <tr><td>相对偏差</td><td><b>${an.devPct >= 0 ? '+' : ''}${an.devPct.toFixed(3)}</b> <i>%</i></td></tr>
    <tr><td>环重读数 <i>U₁</i></td><td><b>${fmtMv(an.Uring)}</b> <i>mV</i></td></tr>
    <tr><td>峰值读数 <i>U_max</i></td><td><b>${fmtMv(an.uMax)}</b> <i>mV</i></td></tr>
    <tr><td>纯液膜那一份 <i>ΔU</i></td><td><b>${(an.uMax - an.Uring).toFixed(2)}</b> <i>mV</i></td></tr>
    <tr><td>换算灵敏度 <i>k</i></td><td><b>${an.k.toFixed(5)}</b> <i>mV/g（${an.kFrom === 'calib' ? '定标' : '铭牌'}）</i></td></tr>
    <tr><td>等效液膜质量 <i>m<sub>α</sub></i></td><td><b>${an.mAlpha.toFixed(6)}</b> <i>g</i></td></tr>
    <tr><td>拉脱力 <i>F<sub>α</sub> = m<sub>α</sub>g</i></td><td><b>${fmtMN2(an.FAlpha, 4)}</b> <i>mN</i></td></tr>
    <tr><td>接触线总长 <i>L = π(D₁+D₂)</i></td><td><b>${(an.L * 1e3).toFixed(4)}</b> <i>mm</i></td></tr>
    <tr><td>环外径 + 内径</td><td><b>${(an.D1 * 1e3).toFixed(2)} + ${(an.D2 * 1e3).toFixed(2)}</b> <i>mm</i></td></tr>
    <tr><td>峰值高度 / 平台段</td><td><b>${fmtH(an.hPeak)} / ${fmtH(an.plateau[0])}~${fmtH(an.plateau[1])}</b> <i>mm</i></td></tr>
    <tr><td>断裂高度</td><td><b>${an.hBreak === null ? '未检出' : fmtH(an.hBreak)}</b> <i>mm</i></td></tr>
    <tr class="warnrow"><td>对照：不扣环重的错值</td><td><b>${fmtA(an.alphaNoRing)}</b> <i>mN/m</i></td></tr>
    ${anOther ? `<tr><td>对照：${other.label}</td><td><b>${fmtA(anOther.alpha)}</b> <i>mN/m（偏 ${anOther.devPct >= 0 ? '+' : ''}${anOther.devPct.toFixed(3)} %）</i></td></tr>` : ''}`;

  $('[data-fit="fit"]').innerHTML =
    `峰值出现在 h = <b>${fmtH(an.hPeak)} mm</b>，平台段 <b>${fmtH(an.plateau[0])} ~ ${fmtH(an.plateau[1])} mm</b>`
    + `${an.hBreak === null ? '' : `，再往后拉到 <b>${fmtH(an.hBreak)} mm</b> 膜就断了`} —— `
    + `这与"膜被拉成圆柱、力恒等于 αL，然后缩颈、cosφ 掉下来"的图景吻合。<br>`
    + `ΔU = ${fmtMv(an.uMax)} − ${fmtMv(an.Uring)} = <b>${(an.uMax - an.Uring).toFixed(2)} mV</b>`
    + ` ⇒ m<sub>α</sub> = ΔU/k = <b>${an.mAlpha.toFixed(6)} g</b>`
    + `（环自己就有 ${RING_MASS_G.toFixed(3)} g，<b>不扣掉它</b>会得到 `
    + `<b>${fmtA(an.alphaNoRing)} mN/m</b>，偏大 `
    + `${(((an.alphaNoRing - an.alphaTheory) / an.alphaTheory) * 100).toFixed(1)} %）。<br>`
    + `α = F<sub>α</sub>/L = ${fmtMN2(an.FAlpha, 4)} mN ÷ ${(an.L * 1e3).toFixed(4)} mm = `
    + `<b>${fmtA(an.alpha)} mN/m</b>，与该温度下的理论值相差 `
    + `${an.devPct >= 0 ? '+' : ''}${an.devPct.toFixed(3)} %。`;

  $('[data-fit="unc"]').innerHTML =
    `显示仪分辨力 0.01 mV ⇒ 单点量化不确定度 u<sub>U</sub> = 0.01/√12 = `
    + `<b>${(U_RES / Math.sqrt(12)).toFixed(5)} mV</b>；<br>`
    + `ΔU 由两次读数相减得到，u<sub>ΔU</sub> = √2·u<sub>U</sub> = `
    + `<b>${(Math.SQRT2 * U_RES / Math.sqrt(12)).toFixed(5)} mV</b> ⇒ `
    + `u<sub>α</sub>(读数) = u<sub>ΔU</sub>/k·g/L = <b>${fmtA(an.uAlpha, 4)} mN/m</b>`
    + `（相对 ${an.uAlphaPct.toFixed(3)} %）。<br>`
    + `直径 D₁、D₂ 各 0.02 mm 读数误差 ⇒ L 的相对误差 0.06 %，`
    + `对 α 的贡献 <b>0.06 %</b>（比读数项小一个数量级）。<br>`
    + `温度：α 随 t 约每度变 0.15 mN/m（0.2 %）。本实验<b>不做恒温</b>，`
    + `水温就等于室温，室温按 <b>0.5 ℃</b> 一档设定、温度读数误差按 ±0.2 ℃ 计，`
    + `合计约 ±0.3 ℃ ⇒ 对 α 的贡献约 <b>0.05 %</b>。<br>`
    + `（反过来说：如果不记温度、让水温与室温差上 2 ℃，就是 <b>0.4 %</b> 的系统误差 ——`
    + `比读数分辨力还大。所以 <b>α 必须和 t 成组记录</b>。）<br>`
    + `本组合成：u<sub>α</sub>/α ≈ ${Math.sqrt(an.uAlphaPct ** 2 + 0.06 ** 2 + 0.05 ** 2).toFixed(3)} %`
    + `（不含 k 的系统误差；本组 k 来自${an.kFrom === 'calib' ? '实验 01 定标' : '铭牌标称值'}）。`;

  const T = an.T;
  charts.fitLine.opts.xLabel = 'h / mm';
  charts.fitLine.opts.yLabel = 'U / mV';
  charts.fitLine.setPoints(rec.pull.map((r) => ({ x: r.h * 1e3, y: r.U })));
  charts.fitLine.setCurve((hmm) => pullReading(hmm * 1e-3, { T }),
    'rgba(255,209,102,0.8)', [5, 4]);
  charts.fitLine.setExtraSeries([]);
  charts.fitLine.setHLines([
    { y: an.Uring, color: CH.violetLine },
    { y: an.uMax, color: CH.mintLine },
  ]);
  charts.fitLine.setVLines(an.hBreak === null
    ? [] : [{ x: an.hBreak * 1e3, color: CH.rose, label: '断裂' }]);
}

// ═══════════════════════════════════════════ 统一刷新
let lastSpec = null;
function refresh() {
  const c = compute();
  lastSpec = c;
  renderReadouts();
  bench.update(c.benchSpec);
  c.data();
  drawDiagramInset(c.diagSpec);
}

function drawDiagramInset(spec) {
  const r = diagCanvas.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const bw = Math.round(r.width * dpr);
  const bh = Math.round(r.height * dpr);
  if (diagCanvas.width !== bw || diagCanvas.height !== bh) {
    diagCanvas.width = bw;
    diagCanvas.height = bh;
  }
  // 逻辑高度钉死在设计值上（CSS 用 aspect-ratio 保证容器同比例）。
  // 若哪天容器比例被外部样式改坏，宁可底部留白，也不要把内容拉伸或裁掉。
  const K = bw / DIAG_CANVAS.w;
  diagCtx.setTransform(K, 0, 0, K, 0, 0);
  diagCtx.clearRect(0, 0, DIAG_CANVAS.w, bh / K);
  drawDiagram(diagCtx, DIAG_CANVAS.w, DIAG_CANVAS.h, spec);
}

// ═══════════════════════════════════════════ 控件
function syncSliders() {
  // 砝码：**只在 0.5 g 的整数倍上取值**（一片一片加），不存在"半片"档
  $('[data-slider="mass"]').value = String(
    clamp(Math.round(state.mass / CAL_N_STEP), 0, CAL_N_POINTS) * CAL_N_STEP * 1e3
  );
  $('[data-slider="h"]').value = String(Math.round(state.h * 1e3 / (H_STEP * 1e3)) * (H_STEP * 1e3));
  // 室温步进是 0.5 ℃，所以不能再用 Math.round 取整
  $('[data-slider="T"]').value = String(Number((Math.round(state.T / T_STEP) * T_STEP).toFixed(2)));
}

/** 读数由 refresh() 统一驱动 —— 任何"改了 state 却没顺手同步"的路径都会露馅 */
function renderReadouts() {
  $('[data-val="mass"]').textContent = fmtG(state.mass);
  $('[data-val="h"]').textContent = fmtH(state.h);
  $('[data-val="T"]').textContent = state.T.toFixed(1);
}

/**
 * 砝码质量。**只按整片加载**：0.5 g 一片、共 10 片，
 * 所以先换算成"片数"取整再乘回去 —— 这样不管从滑杆、微调还是自动测量进来，
 * 都不可能出现 0.25 g（半片）这种档位。
 */
function setMass(mIn) {
  const n = clamp(Math.round(mIn / CAL_N_STEP), 0, CAL_N_POINTS);
  state.mass = n * CAL_N_STEP;
  syncSliders(); refresh();
}
function setH(hIn) {
  state.h = clamp(quantize(hIn, H_STEP), H_MIN, H_MAX);
  syncSliders(); refresh();
}
function setT(tIn) {
  state.T = clamp(Number((Math.round(tIn / T_STEP) * T_STEP).toFixed(2)), T_MIN, T_MAX);
  syncSliders(); refresh();
}

function bindControls() {
  $('[data-slider="mass"]').addEventListener('input', (e) => setMass(Number(e.target.value) / 1e3));
  $('[data-slider="h"]').addEventListener('input', (e) => setH(Number(e.target.value) / 1e3));
  $('[data-slider="T"]').addEventListener('input', (e) => setT(Number(e.target.value)));

  $$('[data-nudge-mass]').forEach((b) => b.addEventListener('click', () => {
    // 微调一律以"片"为单位（1 片 = 0.50 g），加减都是整片
    const d = Number(b.dataset.nudgeMass);
    if (d > 0 && massPieces() >= CAL_N_POINTS) {
      setStatus(`已经是满量程 ${fmtG(CAL_N_POINTS * CAL_N_STEP)} g（${CAL_N_POINTS} 片）`, 'off');
      return;
    }
    setMass(state.mass + d * CAL_N_STEP);
    setStatus(`砝码 ${massPieces()} 片，共 ${fmtG(state.mass)} g`);
  }));
  $$('[data-nudge-h]').forEach((b) => b.addEventListener('click', () => {
    setH(state.h + Number(b.dataset.nudgeH) / 1e3);
  }));
  $$('[data-nudge-T]').forEach((b) => b.addEventListener('click', () => {
    setT(state.T + Number(b.dataset.nudgeT));
  }));

  $$('[data-fill-mass]').forEach((b) => b.addEventListener('click', () => {
    setMass(Number(b.dataset.fillMass) / 1e3);
    setStatus(massPieces() === 0
      ? '砝码已全部取下（空盘 0.00 g）'
      : `砝码已设为 ${massPieces()} 片，共 ${fmtG(state.mass)} g`);
  }));
  $$('[data-fill-T]').forEach((b) => b.addEventListener('click', () => {
    setT(Number(b.dataset.fillT));
    setStatus(`室温已设为 ${state.T.toFixed(1)} ℃（水温与室温相同）`);
  }));

  $$('[data-snap-h]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.snapH === 'immersed') {
      // 筒高 5 mm，h 的定义是"环底面"，所以 h = −5 mm 时整只筒刚好全浸没
      setH(H_MIN);
      setStatus('环已全部浸入液面下（h = −5.0 mm，浮力最大）');
    } else {
      setH(6.0e-3);
      setStatus('升降台已降到底：液膜断裂、圆环悬空 —— 此时读数就是 U₁');
    }
  }));

  $('[data-action="record"]').addEventListener('click', () => manualRecord());
  $('[data-action="ring"]').addEventListener('click', () => recordRing());
  $('[data-action="undo"]').addEventListener('click', () => {
    const list = rec[state.exp];
    if (!list.length) { setStatus('没有可撤销的记录', 'off'); return; }
    list.pop();
    if (!list.length) snap[state.exp] = null;
    setStatus(`已撤销，剩 ${list.length} 个记录点`);
    refresh();
  });
  $('[data-action="clear"]').addEventListener('click', () => {
    clearRecords(state.exp);
    setStatus('记录已清空');
    refresh();
  });
  $('[data-action="auto"]').addEventListener('click', () => autoMeasure());
  $('[data-action="reset"]').addEventListener('click', () => {
    Object.assign(state, DEFAULTS);
    clearRecords('calib'); clearRecords('pull');
    charts.fitLine.clear();
    bench.setMode(DEFAULTS.exp);
    syncSliders(); refresh();
    bench.setView(currentView, { instant: false });
    setStatus('已恢复默认参数');
  });
}

// ═══════════════════════════════════════════ 记录
/**
 * 记录环重读数 U₁。
 * 只能在液膜**已经断裂**（h ≥ 4.5 mm，环完全悬空）时记 ——
 * 这条限制是有意加的：膜还挂着的时候读数里混着 αL，
 * 拿它当"环重"去相减会把 α 直接抵掉一半。
 */
function recordRing() {
  if (state.exp !== 'pull') return;
  if (state.h < FILM_BREAK_H + 0.5e-3) {
    setStatus('液膜还没断，读数里混着液膜拉力 —— 请先把升降台降到 +6.0 mm', 'off');
    return;
  }
  state.Uring = physics().U;
  setStatus(`环重读数 U₁ = ${fmtMv(state.Uring)} mV 已记录（环 + 吊丝 ${RING_MASS_G.toFixed(3)} g）`);
  refresh();
}

function manualRecord() {
  const exp = state.exp;
  const list = rec[exp];
  const meta = EXP_META[exp];
  const P = physics();

  if (list.length >= meta.n) { setStatus(`已经记满 ${meta.n} 个点了`, 'off'); return; }

  if (exp === 'calib') {
    if (state.mass <= 0) { setStatus('砝码质量为 0，读数就是调零结果 —— 先把砝码加上去', 'off'); return; }
    if (list.length && Math.abs(list[list.length - 1].m - state.mass) < CAL_N_STEP * 0.4) {
      setStatus('与上一点质量相同，未记录', 'off'); return;
    }
    if (!snap.calib) snap.calib = { T: state.T };
    list.push({ m: state.mass, U: P.U });
    setStatus(`已记录第 ${list.length} 点：m = ${fmtG(state.mass)} g，U = ${fmtMv(P.U)} mV`);
  } else {
    if (!snap.pull) snap.pull = { T: state.T };        // 条件在首点冻结
    if (list.length && Math.abs(list[list.length - 1].h - state.h) < H_STEP * 0.4) {
      setStatus('与上一点高度相同，未记录', 'off'); return;
    }
    list.push({ h: state.h, U: P.U });
    setStatus(`已记录第 ${list.length} 点：h = ${fmtH(state.h)} mm，U = ${fmtMv(P.U)} mV`
      + (state.h >= FILM_BREAK_H ? '（膜已断，这一点的读数就是 U₁）' : ''));
  }
  refresh();
}

/** 自动测量：实验 01 走 10 个砝码档，实验 02 先读 U₁ 再走 13 个高度点 */
async function autoMeasure({ animate = true } = {}) {
  if (busy) return;
  await pushBusy('正在自动测量…');
  const meta = EXP_META[state.exp];
  const list = rec[state.exp];
  list.length = 0;

  if (state.exp === 'calib') {
    snap.calib = { T: state.T };
    for (let i = 1; i <= CAL_N_POINTS; i++) {
      setMass(i * CAL_N_STEP);
      list.push({ m: state.mass, U: physics().U });
      if (animate) await sleep(110);
    }
    refresh();
    popBusy();
    const an = calibFit();
    setStatus(an
      ? `自动测量完成 · k = ${an.k.toFixed(5)} mV/g　r² = ${an.r2.toFixed(8)}`
      : '自动测量完成');
    return;
  }

  // 实验 02：① 先把升降台降到底读环重 ② 条件冻结 ③ 扫 13 点
  setH(H_MAX);
  await sleep(140);
  state.Uring = physics().U;
  snap.pull = { T: state.T };
  for (let i = 0; i < PULL_N; i++) {
    setH(PULL_H0 + i * PULL_DH);
    list.push({ h: state.h, U: physics().U });
    if (animate) await sleep(90);
  }
  refresh();
  popBusy();
  const { k, from } = currentK();
  const an = analyzePull(list, { k, kFrom: from, Uring: state.Uring, T: state.T });
  setStatus(an && an.ok
    ? `自动测量完成 · U₁ = ${fmtMv(an.Uring)} mV，U_max = ${fmtMv(an.uMax)} mV　α = ${fmtA(an.alpha)} mN/m`
    : '自动测量完成');
}

// ═══════════════════════════════════════════ 实验切换
function switchExp(exp, { silent = false } = {}) {
  if (!EXP_META[exp]) return;
  state.exp = exp;
  $$('.exp-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.exp === exp));
  $$('.exp-pane').forEach((p) => p.classList.toggle('is-active', p.dataset.expPane === exp));
  // 按钮也带 data-exp-pane，但它们没有 .exp-pane 这个 class，得单独显示/隐藏
  $$('button[data-exp-pane]').forEach((b) => {
    b.style.display = b.dataset.expPane === exp ? '' : 'none';
  });
  bench.setMode(exp);
  syncSliders();
  refresh();
  if (!silent) {
    setStatus(exp === 'calib'
      ? '已切换到实验 01 · 力敏传感器的定标（只挂砝码盘，水与容器已撤走）'
      : '已切换到实验 02 · 拉脱法（挂金属圆环）');
  }
}

// ═══════════════════════════════════════════ 视角 / 页签
let currentView = 'iso';
function bindViews() {
  $$('.exp-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.exp === state.exp) return;
      switchExp(btn.dataset.exp);
    });
  });

  $$('[data-view-btns]').forEach((wrap) => {
    wrap.addEventListener('click', (e) => {
      const b = e.target.closest('[data-view]');
      if (!b) return;
      currentView = b.dataset.view;
      $$('[data-view]').forEach((x) => x.classList.toggle('is-active', x === b));
      bench.setView(currentView);
      // 面板 / 样件 / 液膜特写时把"原理示意"浮窗自动折起来 —— 它固定在左下角，
      // 正好压住面板左栏的参数说明、砝码盘，以及液膜特写里那截贴在筒底下面的膜
      // （`film` 改了取景框以后膜就落在画面中部偏下，浮窗一展开，膜的下半段整块看不见）。
      syncInsetFold(['meter', 'sensor', 'film'].includes(currentView));
    });
  });

  $('[data-toggle-theme]')?.addEventListener('click', () => {
    applyTheme(theme.name === 'light' ? 'dark' : 'light');
    setStatus(`已切换到${theme.name === 'light' ? '浅色' : '深色'}主题`);
  });

  $$('[data-toggle]').forEach((b) => b.addEventListener('click', () => {
    const on = !b.classList.contains('is-on');
    b.classList.toggle('is-on', on);
    if (b.dataset.toggle === 'showGrid') { bench.grid.visible = on; state.showGrid = on; }
  }));

  $$('[data-tab]').forEach((b) => b.addEventListener('click', () => {
    $$('[data-tab]').forEach((x) => x.classList.toggle('is-active', x === b));
    $$('[data-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.pane === b.dataset.tab));
    // 切到隐藏页签时图表尺寸为 0，等布局完成再补一次渲染
    requestAnimationFrame(() => {
      const c = lastSpec || compute();
      renderCurves(c);
      if (lastSpec) renderMeasure(lastSpec);
    });
  }));

  $('[data-diag-fold]')?.addEventListener('click', () => {
    const box = $('.sch-inset');
    // 手动折叠/展开后，自动折叠就不再插手（把 auto 标记清掉）
    delete box.dataset.auto;
    setInsetFolded(!box.classList.contains('is-folded'));
  });
}

/** 「原理示意」浮窗的折叠状态（手动 / 自动都走这里，保证按钮字形与画面同步） */
function setInsetFolded(on) {
  const box = $('.sch-inset');
  const btn = $('[data-diag-fold]');
  if (!box) return;
  box.classList.toggle('is-folded', on);
  if (btn) btn.textContent = on ? '⌃' : '⌄';
  requestAnimationFrame(() => { if (lastSpec) drawDiagramInset(lastSpec.diagSpec); });
}

/**
 * 视角切换时自动折叠：面板特写需要整块面板，其余视角把浮窗放回来。
 * 只回收**自己折起来的那一次**（`dataset.auto`），不覆盖用户手动折叠的选择。
 */
function syncInsetFold(on) {
  const box = $('.sch-inset');
  if (!box) return;
  if (on) {
    if (!box.classList.contains('is-folded')) { box.dataset.auto = '1'; setInsetFolded(true); }
    return;
  }
  if (box.dataset.auto === '1') { delete box.dataset.auto; setInsetFolded(false); }
}

// ═══════════════════════════════════════════ 主题（深色 / 浅色）
/**
 * 默认深色（与系列里其他实验同一套实验室风）。浅色只改"环境"：
 * 页面 DOM（CSS 变量）、图表墨色、原理示意图配色、台面与地面网格、曝光。
 *
 * ⚠ 有一样东西**故意不跟着换**：仪器面板（`src/ui/panel.js`）。那是仪器自带的显示屏，
 *   真实的显示仪不会因为房间开灯就把暗底屏刷白 —— 深色面板放在浅色页面里反而更真。
 *
 * ⚠ 3D 场景里的仪器外壳 / 吊环 / 水同样是"实物"，颜色一律不动。
 */
function applyTheme(name, { persist = true } = {}) {
  const n = name === 'light' ? 'light' : 'dark';
  applyTokens(n);                       // 就地改写 chart / diagram / scene 令牌
  document.documentElement.dataset.theme = n;
  if (persist) saveTheme(n);
  if (bench && bench.applyTheme) bench.applyTheme(n);
  syncThemeBtn(n);
  refresh();                            // 图表 / 原理图 / 面板全部按新墨色重画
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

// ═══════════════════════════════════════════ 启动
function boot() {
  syncSliders();
  bindControls();
  bindViews();
  switchExp('calib', { silent: true });
  applyTheme(savedTheme(), { persist: false });   // 上次选的主题（默认深色）

  // 每帧同步：面板纹理有"签字"保护，状态没变时不会重画，所以每帧调用是安全的。
  const tick = () => {
    requestAnimationFrame(tick);
    if (!lastSpec) return;
    bench.update(lastSpec.benchSpec);
  };
  requestAnimationFrame(tick);

  window.addEventListener('resize', () => {
    bench.resize();
    charts.calibCurve.refresh();
    charts.pullCurve.refresh();
    charts.fitLine.refresh();
    if (lastSpec) drawDiagramInset(lastSpec.diagSpec);
  });

  setStatus('系统就绪');
}

// ── 弹窗 / URL 参数
function initModal() {
  const modal = $('[data-modal]');
  const open = () => { modal.hidden = false; };
  const close = () => { modal.hidden = true; };
  $('[data-toggle-help]').addEventListener('click', open);
  $('[data-close-modal]').addEventListener('click', close);
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
  const q = new URLSearchParams(location.search);
  if (!q.has('skipintro')) open();
  const e = q.get('exp');
  if (e === 'calib' || e === 'pull') switchExp(e, { silent: true });
}

boot();
initModal();

// ═══════════════════════════════════════════ 调试出口（端到端验证用）
window.__st = {
  state, rec, snap, bench, charts,
  calc: {
    G, RING_D_OUT, RING_D_IN, RING_MASS, CONTACT_LEN,
    SENSOR_K_TRUE, SENSOR_K_NOMINAL, U_RES, U_RANGE,
    T_MIN, T_MAX, H_MIN, H_MAX, H_STEP, FILM_BREAK_H,
    CAL_N_STEP, CAL_N_POINTS, PULL_N, PULL_H0, PULL_DH,
    waterSurfaceTension, waterDensity, displayedU, sensorReading, readingToForce,
    filmRamp, filmNeck, ringBuoyancy, pullForce, pullReading, ringReading, peakForce,
    pullCurve, weightSeries, analyzeCalib, analyzePull,
  },
  compute, refresh, switchExp, setMass, setH, setT, autoMeasure, manualRecord,
  applyTheme, theme,
  recordRing, clearRecords, calibFit, currentK, physics,
  setView: (n) => { currentView = n; bench.setView(n); },
  get spec() { return lastSpec; },
};
