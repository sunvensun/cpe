/**
 * 声速的测量 —— 主控制器
 * ════════════════════════════════════════════════════════════════════
 * 串联：声学引擎 → 三维实验台 → 示波器屏幕 → 原理示意图 → 数据/测量/原理面板
 *
 * 两个子实验的差别只在"看哪个物理量"：
 *   驻波法  记录接收幅度的极大值位置，相邻间距 λ/2 ⇒ λ = 2×拟合斜率
 *   相位法  记录李萨如图形退化成直线（Δφ ≡ 0 或 π）的位置，
 *           相邻两条直线同样相隔 λ/2，只是方向左右交替 ⇒ 也是 λ = 2×拟合斜率
 * 取点位置完全重合，数据处理与误差分析也完全共用。
 */
import {
  V0, ALPHA_T, TEMP_DEFAULT, TEMP_STEP, F0, F_MIN, F_MAX, F_STEP, Q_TC,
  RAIL_MIN, RAIL_MAX, DIAL_STEP, N_RECORDS,
  clamp, quantize, fmt, relErrorPct,
  speedOfSound, speedOfSoundLinear, wavelengthAt, speedFrom, speedUncertainty,
  transducerResponse, frequencySweep, amplitudeEnvelope, cavityResponse,
  nearestPeak, nearestLine, linePositionN, lineTilt, peakPositionsIn, linePositionsIn,
  phaseDiff, wrap2pi, lissajousShape,
  linearFit, successiveDiff, analyzeRecords, evaluateExperiment,
  receivedAmplitude, peakAmplitude,
} from './core/acoustics.js';
import { SoundBench } from './scene/bench.js';
import { drawDiagram, DIAG_CANVAS } from './ui/schematic.js';
import { MiniChart } from './ui/chart.js';
import { theme, applyTokens, savedTheme, saveTheme } from './ui/theme.js';

// ═══════════════════════════════════════════ 状态
const state = {
  exp: 'standing',            // 'standing' | 'phase'
  f: F0,                      // 信号发生器频率 / Hz
  tC: TEMP_DEFAULT,           // 室温 / ℃
  d: 0.030,                   // S₁–S₂ 间距 / m
  showGrid: true,
};
const DEFAULTS = { ...state };

/** 已记录的位置（米），按记录先后排列 */
const rec = {
  standing: [],
  phase: [],
};

/**
 * 每组数据的"实验条件"快照：记第 1 个点时冻结当时的 f 与 tC。
 *
 * 为什么必须冻结：λ 由拟合斜率给出（与 f 无关），但 v = f·λ 要用 f。
 * 若学生记完数据后又去拖频率滑杆，用"当前 f"去算 v 会得出一个错误结果，
 * 而界面上看不出任何异常 —— 这是很隐蔽的坑。冻结之后，
 * 结果始终对应"做这组数据时"的条件，条件变了就明确提示。
 */
const snap = { standing: null, phase: null };

function pushRecord(exp, d) {
  if (!snap[exp]) snap[exp] = { f: state.f, tC: state.tC };
  rec[exp].push(d);
}
/** 某组数据的实验条件（尚未记录任何点时取当前值） */
const cond = (exp) => snap[exp] || { f: state.f, tC: state.tC };
/** 这组数据的条件与当前设定是否已经对不上 */
const condStale = (exp) => {
  const s = snap[exp];
  return !!s && (s.f !== state.f || Math.abs(s.tC - state.tC) > 1e-9);
};
function clearRecords(exp) {
  rec[exp] = [];
  snap[exp] = null;
}

const EXP_META = {
  standing: {
    title: '实验 01 · 驻波法（共振干涉法）',
    badge: '驻波法',
    diag: '驻波法 · 相邻两腹相距 λ/2',
    hint: '移动 S₂ 让接收幅度出现<b>极大</b>时记录，相邻两点相距 λ/2',
    unitPerStep: 2,
    stepNote: 'λ = 2 × 拟合斜率',
  },
  phase: {
    title: '实验 02 · 相位法（相位比较法）',
    badge: '相位法',
    diag: '相位法 · 相邻两条直线相距 λ/2',
    hint: '移动 S₂ 让李萨如图形变成<b>直线</b>时记录；相邻两点相距 λ/2，'
      + '直线方向<b>右倾、左倾交替</b>（Δφ 在 0° 与 180° 之间交替）',
    unitPerStep: 2,
    stepNote: 'λ = 2 × 拟合斜率',
    tilt: true,
  },
};

/** 李萨如图形的中文名；是直线时带上倾斜方向 */
function shapeName(sh) {
  if (!sh) return '—';
  if (sh.kind === 'line') return sh.slope > 0 ? '直线（右倾）' : '直线（左倾）';
  return sh.kind === 'circle' ? '圆' : '椭圆';
}

// ═══════════════════════════════════════════ DOM
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ═══════════════════════════════════════════ 模块实例
const bench = new SoundBench($('#stage'));
const diagCanvas = $('[data-schematic]');
const diagCtx = diagCanvas.getContext('2d');
const SWEEP = frequencySweep(F_MIN, F_MAX, 121);       // 幅频特性（示波器右上角用）

const charts = {
  ampCurve: new MiniChart($('[data-chart="ampCurve"]'), {
    xLabel: 'd / mm', yLabel: 'A / %',
    xTickFormat: (v) => v.toFixed(0), yTickFormat: (v) => v.toFixed(0),
    xMin: 0, xMax: 120, yMin: 0, yMax: 105, autoScale: false, color: 'cyan',
  }),
  phaseCurve: new MiniChart($('[data-chart="phaseCurve"]'), {
    xLabel: 'd / mm', yLabel: 'Δφ / °',
    xTickFormat: (v) => v.toFixed(0), yTickFormat: (v) => v.toFixed(0),
    xMin: 0, xMax: 120, yMin: 0, yMax: 360, autoScale: false, color: 'violet',
  }),
  fitLine: new MiniChart($('[data-chart="fitLine"]'), {
    xLabel: '序号 N', yLabel: '位置 x / mm',
    xTickFormat: (v) => v.toFixed(0), yTickFormat: (v) => v.toFixed(1),
    color: 'mint',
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
function setT(name, val) {
  const el = $(`[data-t="${name}"]`);
  if (el) el.textContent = val;
}

// ═══════════════════════════════════════════ 读数格式化
const mm = (v, n = 2) => (Number.isFinite(v) ? (v * 1e3).toFixed(n) : '—');
const kHz = (v) => (v / 1000).toFixed(2);

/**
 * 示波器 CH2 的显示定标：把 d = 12 mm、谐振、恰好落在谐振频率上时的幅度当作满屏。
 * 于是波形会随距离缓缓变小（真实），同时谐振与反谐振的起伏一眼可见。
 */
const REF_D = 0.012;
const REF_ENV = amplitudeEnvelope(REF_D);

/**
 * 判定"已经落在特征点上"的容差（对应鼓轮分度）。
 * 相位法的 0.08 mm 不是随手取的：Δd = 0.08 mm 对应 Δφ 偏离 0/180° 约 0.06 rad，
 * 而 lissajousShape() 判定"直线"的阈值正是 |sinΔφ| < 0.06 —— 两者严丝合缝，
 * 屏幕右下角一显示"直线"，记录按钮就一定能记。
 */
const TOL_STANDING = 0.02e-3;    // 2 个分度
const TOL_PHASE = 0.08e-3;       // 8 个分度

/**
 * X–Y（李萨如）显示的定标。
 *
 * 相位法考的是"相位"，不是幅度：教材上的图形组（Δφ=0 直线 → 90° 圆 → 180° 直线）
 * 都是在两路幅度相同的条件下画的。若让 Y 轴跟着接收幅度一起缩，图形永远是压扁的
 * 细椭圆，"圆"这一档根本出不来，与原理页的图示对不上。
 * 所以这里把两路归一化到同一格数，只保留一个温和的整体系数，
 * 让"离谐振越远、信号越弱、图形越小"这件事仍然看得见。
 */
const XY_AMP = 3.4;              // 两路相同的基准格数（半幅）
const xySize = (disp) => XY_AMP * clamp(0.62 + 0.38 * clamp(disp, 0, 1), 0.62, 1.0);

/**
 * 当前状态下的核心物理量（纯计算，不碰 DOM）。
 *
 * 分成两个"幅度"是有意的：
 *   disp  —— 示波器上看到的相对幅度，含随距离的衰减与频率失谐，用来画波形；
 *   resF  —— 谐振度 = 腔谐振因子本身（距离与频率的衰减已除掉），
 *            判"是不是落在极大值上"用它最稳，因为它与 S₂ 位置无关地恒在 0.111 ~ 1。
 */
function physics() {
  const lam = wavelengthAt(state.tC, state.f);
  const resp = transducerResponse(state.f);
  const env = amplitudeEnvelope(state.d);
  const resF = cavityResponse(state.d, lam);
  const dphi = wrap2pi(phaseDiff(state.d, lam));
  const shape = lissajousShape(1, 1, dphi);
  return {
    lam, resp, env, resF,
    amp: resp * env * resF,          // 绝对（归一化）接收幅度
    disp: (resp * env * resF) / REF_ENV,
    dphi, shape,
  };
}

// ═══════════════════════════════════════════ 计算与渲染
function compute() {
  const P = physics();
  const meta = EXP_META[state.exp];
  const standing = state.exp === 'standing';
  const list = rec[state.exp];

  // ── 与"最近特征点"的偏差：相当于盯着示波器看离极大/直线还有多远
  const nearP = nearestPeak(state.d, P.lam);
  const nearL = nearestLine(state.d, P.lam);
  const deltaP = state.d - nearP;                  // m
  const deltaL = state.d - nearL;

  // ── 示波器显示量
  const ch2Gain = clamp(P.disp * 3.4, 0.02, 4.2);
  const atPeak = standing && Math.abs(deltaP) <= TOL_STANDING;
  const atLine = !standing && Math.abs(deltaL) <= TOL_PHASE;
  const scopeSpec = standing
    ? {
        kind: 'yt',
        note: `腔谐振 ${(P.resF * 100).toFixed(0)}%`,
        peak: atPeak,
        ch2Vdiv: '1.00 V/div',
        hint: atPeak ? '★ 极大值' : '',
      }
    : {
        kind: 'xy',
        hint: atLine ? `★ 直线·${P.shape.slope > 0 ? '右倾' : '左倾'} → 可记录` : '',
      };

  // ── 状态文字
  let tag;
  if (standing) {
    tag = `腔谐振度 ${(P.resF * 100).toFixed(1)}%　A/A₀ = ${(P.disp * 100).toFixed(1)}%`
      + `　距极大 ${Math.abs(deltaP * 1e3).toFixed(2)} mm`;
  } else {
    const nm = shapeName(P.shape);
    const nHalf = nearestLine(state.d, P.lam) / (P.lam / 2);
    tag = `Δφ = ${((P.dphi * 180) / Math.PI).toFixed(1)}°　图形：${nm}`
      + `　（第 ${Math.round(nHalf)} 条）`;
  }

  const last = list.length ? list[list.length - 1] : null;
  return {
    P, meta, standing, list,
    nearP, nearL, deltaP, deltaL, ch2Gain, scopeSpec, tag, atPeak, atLine,
    hud: [
      { label: '信号频率 f', value: kHz(state.f), unit: 'kHz', cls: 'accent' },
      { label: '理论波长 λ', value: mm(P.lam, 4), unit: 'mm' },
      { label: 'S₂ 位置 d', value: mm(state.d), unit: 'mm', cls: 'amber' },
      standing
        ? { label: '腔谐振度 / 幅度', value: `${(P.resF * 100).toFixed(0)} / ${(P.disp * 100).toFixed(0)}`, unit: '%', cls: atPeak ? 'mint' : '' }
        : { label: 'Δφ / 图形', value: `${((P.dphi * 180) / Math.PI).toFixed(1)}° ${shapeName(P.shape)}`, cls: atLine ? 'mint' : '' },
      { label: '记录点数', value: `${list.length} / ${N_RECORDS}`, cls: list.length >= N_RECORDS ? 'mint' : '' },
      { label: '室温 t', value: state.tC.toFixed(1), unit: '℃' },
    ],
    benchSpec: {
      mode: state.exp,
      d: state.d,
      lambda: P.lam,
      amp: clamp(P.disp, 0.03, 1),
      f: state.f,
      tC: state.tC,
      dphiDeg: (P.dphi * 180) / Math.PI,
      shape: P.shape,
      resp: P.resp,
      hold: !!last && Math.abs(state.d - last) < 1e-9,
      ch2Gain,
      // X–Y：两路同幅（见 xySize 的说明），形状才与教材一致
      ch1Amp: xySize(P.disp),
      ch2Amp: xySize(P.disp),
      scope: scopeSpec,
    },
    diagSpec: {
      mode: state.exp,
      d: state.d,
      lambda: P.lam,
      amp: clamp(P.disp, 0.03, 1),
      phase: bench.time * 0.55,
      shape: P.shape,
      dphiDeg: (P.dphi * 180) / Math.PI,
    },
    data() { renderData(this); },
  };
}

/** 把一份计算结果落到 DOM 上（数据页 + HUD + 原理图） */
function renderData(c) {
  const { P, meta, standing } = c;

  setT('s-t', state.tC.toFixed(1));
  setT('s-f', kHz(state.f));
  setT('s-vth', speedOfSound(state.tC).toFixed(2));
  setT('s-lam', mm(P.lam, 4));
  setT('s-d', mm(state.d));
  setT('s-nhalf', (state.d / P.lam * 2).toFixed(2));

  if (standing) {
    setT('s-amp', (P.disp * 100).toFixed(1) + ' %');
    setT('s-res', (P.resF * 100).toFixed(1) + ' %');
    const np = nearestPeak(state.d, P.lam);
    const lp = np > state.d ? np - P.lam / 2 : np;
    setT('s-dpeak', Math.abs(c.deltaP * 1e3).toFixed(2));
    setT('s-lastpeak', mm(lp, 2));
    const b = $('[data-badge-amp]');
    if (b) b.textContent = c.atPeak ? '★ 谐振（可记录）' : '非谐振';
  } else {
    setT('s-dphi', ((P.dphi * 180) / Math.PI).toFixed(1));
    setT('s-shape', shapeName(P.shape));
    setT('s-dline', Math.abs(c.deltaL * 1e3).toFixed(2));
    const ll = nearestLine(state.d, P.lam);
    const prev = ll > state.d ? ll - P.lam / 2 : ll;
    setT('s-lastline', mm(prev, 2));
    const b = $('[data-badge-shape]');
    if (b) b.textContent = c.atLine ? `★ ${shapeName(P.shape)}　可记录` : shapeName(P.shape);
  }

  const cnt = $('[data-badge-count]');
  if (cnt) cnt.textContent = `${c.list.length} / ${N_RECORDS}`;

  // 记录表
  renderRecordTable(c);

  // 提示行
  const hint = $('[data-snap-hint]');
  if (hint) {
    // 鼓轮分度 0.01 mm，|Δ| < 0.005 mm 时显示"已过/还差"没有意义，直接说对准了
    const side = (dd) => (Math.abs(dd) < 0.005 ? '已对准' : dd >= 0 ? '已过' : '还差');
    if (standing) {
      const dd = c.deltaP * 1e3;
      hint.innerHTML = `当前 d 距最近极大 ${Math.abs(dd).toFixed(2)} mm`
        + `（${side(dd)}）。极大间距 λ/2 = <b>${mm(P.lam / 2, 3)} mm</b>。`
        + `<br>${meta.hint}`;
    } else {
      const dd = c.deltaL * 1e3;
      hint.innerHTML = `当前 d 距最近直线 ${Math.abs(dd).toFixed(2)} mm`
        + `（${side(dd)}）。直线间距 λ/2 = <b>${mm(P.lam / 2, 3)} mm</b>。`
        + `<br>${meta.hint}`;
    }
  }

  // 曲线
  renderCurves(c);

  // 侧栏与 HUD
  renderHud(c.hud);
  $('[data-hud-tag]').textContent = meta.title;
  $('[data-hud-state]').textContent = c.tag;
  $('[data-diag-badge]').textContent = meta.diag;
  const bm = $('[data-badge-mode]');
  if (bm) bm.textContent = meta.badge;

  // 「测量」页
  renderMeasure(c);
}

function renderRecordTable(c) {
  const body = $('[data-reclist]');
  const list = c.list;
  if (!body) return;
  // 相位法多一列"方向"：相邻两条直线的倾斜方向必定相反，这是学生要观察的现象本身
  $('[data-rectable]')?.classList.toggle('is-phase', !!c.meta.tilt);
  if (!list.length) {
    body.innerHTML = '<tr><td colspan="4" style="color:var(--txt-2);font-size:11px">尚未记录任何数据</td></tr>';
  } else {
    const half = c.P.lam / 2;
    body.innerHTML = list.map((x, i) => {
      const dv = i === 0 ? null : (x - list[i - 1]) * 1e3;
      const cls = (i === 0) ? '' : (dv > 0 ? '' : 'warnrow');
      const tilt = lineTilt(Math.round(nearestLine(x, c.P.lam) / half)) > 0 ? '右倾 ╱' : '左倾 ╲';
      return `<tr class="${cls}">
        <td>${i + 1}</td>
        <td><b>${mm(x, 2)}</b></td>
        <td>${dv == null ? '—' : `<b>${dv.toFixed(2)}</b> <i>mm</i>`}</td>
        <td class="tilt-cell">${tilt}</td>
      </tr>`;
    }).join('');
    // 逐差法说明行
    const df = successiveDiff(list);
    const fitEl = $('[data-fit="diff"]');
    if (fitEl && df) {
      const cd = cond(state.exp);
      const step = df.step * 1e3;
      const unit = c.meta.unitPerStep === 2 ? 'λ/2' : 'λ';
      const lamFromStep = df.step * c.meta.unitPerStep;
      fitEl.innerHTML =
        `逐差法：分成前后两半（各 ${df.m} 点），${df.m} 对差值之和 = `
        + `<b>${(df.sum * 1e3).toFixed(2)} mm</b>，平均每个间隔 `
        + `<b>${step.toFixed(3)} mm</b>（= ${unit}）<br>`
        + `⇒ λ = ${c.meta.unitPerStep} × ${step.toFixed(3)} = <b>${mm(lamFromStep, 4)} mm</b>`
        + `，声速 <b>${speedFrom(cd.f, lamFromStep).toFixed(2)} m/s</b>`
        + `<span style="color:var(--txt-2)">（用记录时的 f = ${kHz(cd.f)} kHz）</span>`;
    } else if (fitEl) {
      fitEl.textContent = '继续记录，够 4 个点后才能做逐差。';
    }
  }
}

function renderCurves(c) {
  const { P, standing } = c;

  if (standing) {
    // 纵轴与示波器同一套定标（以 d = 12 mm 处为满屏），两边看到的起伏才一致
    const pts = [];
    const N = 360;
    for (let i = 0; i <= N; i++) {
      const d = (i / N) * RAIL_MAX;
      pts.push({
        x: d * 1e3,
        y: (receivedAmplitude({ d, f: state.f, tC: state.tC }) / REF_ENV) * 100,
      });
    }
    charts.ampCurve.setPoints(pts);
    charts.ampCurve.setVLines([
      ...c.list.map((x, i) => ({ x: x * 1e3, color: 'mint', label: i === 0 ? '记录点' : '' })),
      { x: state.d * 1e3, color: 'amber', label: '当前' },
    ]);
  } else {
    const pts = [];
    const N = 480;
    for (let i = 0; i <= N; i++) {
      const d = (i / N) * RAIL_MAX;
      pts.push({ x: d * 1e3, y: (wrap2pi(phaseDiff(d, P.lam)) * 180) / Math.PI });
    }
    charts.phaseCurve.setPoints(pts);
    charts.phaseCurve.setVLines([
      ...c.list.map((x, i) => ({ x: x * 1e3, color: 'mint', label: i === 0 ? '记录点' : '' })),
      { x: state.d * 1e3, color: 'amber', label: '当前' },
    ]);
  }
}

function renderMeasure(c) {
  const list = c.list;
  const an = analyzeRecords(list, state.exp);
  const cd = cond(state.exp);                 // 这组数据的实验条件（f、tC）
  const stale = condStale(state.exp);
  const valEl = $('[data-result="lambda"]');
  const subEl = $('[data-result="lambda-sub"]');
  const box = $('[data-result-box="main"]');
  const staleEl = $('[data-stale]');
  if (staleEl) {
    staleEl.style.display = stale ? '' : 'none';
    if (stale) {
      staleEl.innerHTML = `⚠ 当前设定（f = ${kHz(state.f)} kHz，t = ${state.tC.toFixed(1)} ℃）`
        + `与这组数据的条件（f = ${kHz(cd.f)} kHz，t = ${cd.tC.toFixed(1)} ℃）不一致。`
        + `下方结果按<b>记录时</b>的条件计算；若要改用新条件，请先清空记录重测。`;
    }
  }

  if (!an) {
    if (valEl) valEl.innerHTML = '—';
    if (subEl) subEl.textContent = `尚无足够数据（至少 4 个记录点，现在 ${list.length} 个）`;
    box?.classList.remove('is-done');
    $('[data-fit="fit"]').innerHTML = '<span>记录够 4 个点后自动给出拟合结果。</span>';
    $('[data-fit="unc"]').textContent = '等待数据…';
    setT('r-v', '—'); setT('r-vth', speedOfSound(cd.tC).toFixed(2));
    setT('r-err', '—'); setT('r-vdiff', '—');
    $('[data-badge-method]').textContent = '—';
    $('[data-badge-r2]').textContent = '—';
    charts.fitLine.clear();
    return;
  }

  const ev = evaluateExperiment({ records: list, mode: state.exp, tC: cd.tC, f: cd.f, uf: F_STEP / 2 });

  if (valEl) valEl.innerHTML = `${mm(an.lambda, 4)}<small>mm</small>`;
  box?.classList.add('is-done');
  if (subEl) {
    subEl.textContent =
      `最小二乘（${an.n} 点）　f = ${kHz(cd.f)} kHz　理论 λ = ${mm(ev.lambdaTheory, 4)} mm　`
      + `相对偏差 ${ev.relLambdaPct >= 0 ? '+' : ''}${ev.relLambdaPct.toFixed(4)} %`;
  }

  setT('r-v', ev.v.toFixed(2));
  setT('r-vth', ev.vTheory.toFixed(2));
  setT('r-err', ev.relPct.toFixed(3));
  setT('r-vdiff', Number.isFinite(ev.vDiff) ? ev.vDiff.toFixed(2) : '—');
  $('[data-badge-method]').textContent = c.meta.stepNote;
  $('[data-badge-r2]').textContent = `r² = ${an.fit.r2.toFixed(6)}`;

  // ── 拟合图：点 + 拟合直线
  charts.fitLine.setPoints(an.idx.map((i) => ({ x: i, y: an.pos[i] * 1e3 })));
  charts.fitLine.setCurve((N) => (an.fit.a * N + an.fit.b) * 1e3, '#53ffc4', [5, 4]);

  // ── 拟合说明
  const fEl = $('[data-fit="fit"]');
  if (fEl) {
    const slopeMm = an.fit.a * 1e3;
    // 两法都是每 λ/2 记一点，但"为什么是 λ/2"不同，这里把各自的说法点出来
    const stepWhy = c.meta.tilt
      ? '相邻两条直线方向相反（右倾 ↔ 左倾），正好差半个波长'
      : '相邻两个极大值正好差半个波长';
    const residMax = Math.max(...an.fit.resid.map(Math.abs)) * 1e3;
    fEl.innerHTML =
      `拟合直线 <b>x = ${an.fit.b.toFixed(3)} + ${slopeMm.toFixed(5)}·N</b>（mm）　相关系数 r² = <b>${an.fit.r2.toFixed(8)}</b><br>`
      + `斜率 = <b>${slopeMm.toFixed(5)} mm</b> 就是相邻两点间距（= λ/2）——${stepWhy}<br>`
      + `⇒ λ = 2 × ${slopeMm.toFixed(5)} = <b>${mm(an.lambda, 5)} mm</b><br>`
      + `拟合残差最大 ${residMax.toFixed(4)} mm`;
  }

  // ── 不确定度
  const uEl = $('[data-fit="unc"]');
  if (uEl) {
    const uLam = an.uLambda * 1e3;                       // mm
    const relL = (an.uLambda / an.lambda) * 100;
    const relF = ((F_STEP / 2) / cd.f) * 100;
    const uT = 0.1;                                      // 温度计分辨力 ℃
    const vT1 = speedOfSound(cd.tC - uT / 2);
    const vT2 = speedOfSound(cd.tC + uT / 2);
    uEl.innerHTML =
      `波长　u(λ) = s<sub>a</sub> × 倍率 = <b>${uLam.toFixed(5)} mm</b>　（相对 ${relL.toFixed(5)}%）<br>`
      + `频率　u(f) = ${(F_STEP / 2).toFixed(0)} Hz　（相对 ${relF.toExponential(2)}%）<br>`
      + `合成　u(v)/v = √[(u<sub>f</sub>/f)² + (u<sub>λ</sub>/λ)²] = <b>${ev.unc.relV.toExponential(3)}</b><br>`
      + `⇒ <b>v = ${ev.v.toFixed(2)} ± ${ev.unc.uV.toFixed(2)} m/s</b><br>`
      + `温度计分辨力 ${uT} ℃ ⇒ 理论值的不确定度约 ±${Math.abs(vT2 - vT1) / 2 * 1000 < 1 ? (Math.abs(vT2 - vT1) / 2 * 1e3).toFixed(2) : (Math.abs(vT2 - vT1) / 2).toFixed(3)} m/s`;
  }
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
  const K = bw / DIAG_CANVAS.w;          // 以 680 宽为基准等比缩放，字号/仪器尺寸才不会走样
  diagCtx.setTransform(K, 0, 0, K, 0, 0);
  diagCtx.clearRect(0, 0, DIAG_CANVAS.w, bh / K);
  drawDiagram(diagCtx, DIAG_CANVAS.w, bh / K, spec);
}

// ═══════════════════════════════════════════ 控件
/** 只负责把滑杆位置同步到 state；数值读数交给 renderReadouts() */
function syncSliders() {
  $('[data-slider="f"]').value = String(state.f);
  $('[data-slider="tC"]').value = String(state.tC);
  $('[data-slider="d"]').value = String(state.d * 1e3);
}

/**
 * 滑杆旁的数值读数 + 换能器谐振响应条。
 * 由 refresh() 统一驱动，而不是塞在 syncSliders() 里 ——
 * 否则任何"改了 state.f 却不顺手调 syncSliders"的代码路径都会让
 * 响应条停在旧值上，而且界面上看不出异常。
 */
function renderReadouts() {
  $('[data-val="f"]').textContent = kHz(state.f);
  $('[data-val="tC"]').textContent = state.tC.toFixed(1);
  $('[data-val="d"]').textContent = mm(state.d);
  const resp = transducerResponse(state.f);
  $('[data-val="resp"]').textContent = (resp * 100).toFixed(0);
  const bar = $('[data-bar="resp"]');
  if (bar) bar.style.width = `${(resp * 100).toFixed(1)}%`;
}

function bindControls() {
  $('[data-slider="f"]').addEventListener('input', (e) => {
    state.f = clamp(quantize(Number(e.target.value), F_STEP), F_MIN, F_MAX);
    syncSliders(); refresh();
  });
  $('[data-slider="tC"]').addEventListener('input', (e) => {
    state.tC = clamp(quantize(Number(e.target.value), TEMP_STEP), 0, 40);
    syncSliders(); refresh();
  });
  $('[data-slider="d"]').addEventListener('input', (e) => {
    setD(Number(e.target.value) / 1e3);
  });

  $$('[data-nudge]').forEach((b) => b.addEventListener('click', () => {
    setD(state.d + Number(b.dataset.nudge) / 1e3);
  }));

  $$('[data-snap]').forEach((b) => b.addEventListener('click', () => {
    const P = physics();
    if (b.dataset.snap === 'peak') {
      setD(nearestPeak(state.d, P.lam));
      setStatus(`已对准最近极大（间距 λ/2 = ${mm(P.lam / 2, 3)} mm）`);
    } else {
      setD(nearestLine(state.d, P.lam));
      const sh = lissajousShape(1, 1, wrap2pi(phaseDiff(state.d, P.lam)));
      setStatus(`已对准最近直线（${sh.slope > 0 ? '右倾' : '左倾'}，间距 λ/2 = ${mm(P.lam / 2, 3)} mm）`);
    }
  }));

  $$('[data-fill]').forEach((b) => b.addEventListener('click', async () => {
    if (b.dataset.fill === 'f40') { state.f = F0; syncSliders(); refresh(); setStatus('已回到谐振频率 40.00 kHz'); }
    if (b.dataset.fill === 'f0') await sweepFindResonance();
  }));

  $('[data-action="record"]').addEventListener('click', () => manualRecord());
  $('[data-action="undo"]').addEventListener('click', () => {
    const list = rec[state.exp];
    if (!list.length) { setStatus('没有可撤销的记录', 'off'); return; }
    list.pop();
    if (!list.length) snap[state.exp] = null;      // 撤销到空 → 条件快照一并解除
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
    clearRecords('standing'); clearRecords('phase');
    charts.fitLine.clear();
    syncSliders(); refresh();
    bench.setView(currentView, { instant: false });
    setStatus('已恢复默认参数');
  });
}

function setD(d) {
  state.d = clamp(quantize(d, DIAL_STEP), RAIL_MIN, RAIL_MAX);
  syncSliders();
  refresh();
}

/**
 * 当前 d 是否已经落在特征点上。
 * 判据取"到最近特征点的距离"而不是幅度阈值 —— 幅度阈值会随距离与频率变化，
 * 而鼓轮分度是恒定的，用距离判才和学生的操作对得上。
 */
function isAtFeature() {
  const P = physics();
  if (state.exp === 'standing') {
    const dist = Math.abs(state.d - nearestPeak(state.d, P.lam));
    return { ok: dist <= TOL_STANDING, dist, what: '极大值', tol: TOL_STANDING };
  }
  const dist = Math.abs(state.d - nearestLine(state.d, P.lam));
  return { ok: dist <= TOL_PHASE, dist, what: '直线', tol: TOL_PHASE };
}

function manualRecord() {
  const f = isAtFeature();
  const list = rec[state.exp];
  if (list.length >= N_RECORDS) { setStatus(`已经记满 ${N_RECORDS} 个点了`, 'off'); return; }
  if (!f.ok) {
    setStatus(`当前位置还不是${f.what}，还差 ${mm(f.dist, 2)} mm（容差 ${mm(f.tol, 2)} mm）`, 'off');
    return;
  }
  if (list.length && Math.abs(state.d - list[list.length - 1]) < 1e-9) {
    setStatus('与上一点位置相同，未记录', 'off');
    return;
  }
  pushRecord(state.exp, state.d);
  setStatus(`已记录第 ${list.length} 点：${mm(state.d)} mm`);
  refresh();
}

/** 扫频找谐振频率 */
async function sweepFindResonance() {
  await pushBusy('扫频中…');
  const from = F_MIN, to = F_MAX;
  let best = { f: state.f, a: -1 };
  const N = 80;
  for (let i = 0; i <= N; i++) {
    const f = Math.round((from + ((to - from) * i) / N) / F_STEP) * F_STEP;
    const a = transducerResponse(f);
    if (a > best.a) best = { f, a };
    state.f = clamp(f, F_MIN, F_MAX);
    syncSliders();
    if (i % 8 === 0) {
      bench.update(compute().benchSpec);
      await sleep(14);
    }
  }
  state.f = best.f;
  syncSliders();
  refresh();
  popBusy();
  setStatus(`找到谐振频率 ${kHz(best.f)} kHz（响应 ${(best.a * 100).toFixed(0)}%）`);
}

/** 自动测量：连续记 12 个特征点 */
async function autoMeasure({ animate = true } = {}) {
  if (busy) return;
  const P = physics();
  await pushBusy('正在自动测量…');
  const list = rec[state.exp];
  const start = Math.max(state.d, 0.014);

  let targets;
  if (state.exp === 'standing') {
    targets = peakPositionsIn(P.lam, start, RAIL_MAX).slice(0, N_RECORDS);
  } else {
    targets = linePositionsIn(P.lam, start, RAIL_MAX).slice(0, N_RECORDS);
  }
  // 若从当前位置起不足，则从更早的位置补足
  if (targets.length < N_RECORDS) {
    const extra = (state.exp === 'standing' ? peakPositionsIn : linePositionsIn)(P.lam, 0, RAIL_MAX);
    targets = extra.slice(Math.max(0, extra.length - N_RECORDS));
  }
  targets = targets.map((x) => quantize(x, DIAL_STEP)).filter((x, i, a) => i === 0 || x - a[i - 1] > 1e-7);

  list.length = 0;
  snap[state.exp] = { f: state.f, tC: state.tC };   // 自动测量：条件在开始时冻结
  for (let i = 0; i < targets.length; i++) {
    state.d = clamp(targets[i], RAIL_MIN, RAIL_MAX);
    syncSliders();
    refresh();
    list.push(state.d);
    if (animate) await sleep(110);
  }
  refresh();
  popBusy();
  const ev = evaluateExperiment({ records: list, mode: state.exp, tC: state.tC, f: state.f });
  setStatus(ev
    ? `自动测量完成 · λ = ${mm(ev.lambda, 4)} mm　v = ${ev.v.toFixed(2)} m/s`
    : '自动测量完成');
}

// ═══════════════════════════════════════════ 实验切换
function switchExp(exp, { silent = false } = {}) {
  state.exp = exp;
  $$('.exp-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.exp === exp));
  $$('[data-exp-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.expPane === exp));
  bench.setMode(exp);
  refresh();
  if (!silent) setStatus(exp === 'standing' ? '已切换到驻波法' : '已切换到相位法');
}

// ═══════════════════════════════════════════ 视角 / 页签
let currentView = 'iso';
function bindViews() {
  // 顶栏两个子实验按钮。switchExp() 本身只负责"把界面切到目标态"，
  // 它不会自己挂事件 —— 少了这一段，按钮就是画上去的装饰，点了没反应。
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
    });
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
    box.classList.toggle('is-folded');
    $('[data-diag-fold]').textContent = box.classList.contains('is-folded') ? '⌃' : '⌄';
    requestAnimationFrame(() => { if (lastSpec) drawDiagramInset(lastSpec.diagSpec); });
  });
}

// ═══════════════════════════════════════════ 主题（深色 / 浅色）
/**
 * 默认深色（本系列统一的"暗室 + 发光仪表"风）。浅色只改**环境**：
 * 页面 DOM（CSS 变量）、图表与原理示意图的墨色、台面 / 地面 / 网格、曝光与灯光。
 *
 * ⚠ 示波器屏幕、信号发生器面板、钛酸钡换能器外壳**故意不跟主题** ——
 *   那是仪器自带的显示屏与实物，开灯不会把荧光屏刷白、也不会把铝壳变浅。
 */
function applyTheme(name, { persist = true } = {}) {
  const n = name === 'light' ? 'light' : 'dark';
  applyTokens(n);                       // 就地改写 theme.chart / diagram / scene
  document.documentElement.dataset.theme = n;
  if (persist) saveTheme(n);
  if (bench && bench.applyTheme) bench.applyTheme(n);
  syncThemeBtn(n);
  refresh();                            // 图表 + 原理图 + 读数全部按新墨色重画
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

// ═══════════════════════════════════════════ 启动
function boot() {
  syncSliders();
  bindControls();
  bindViews();
  bindTheme();
  switchExp('standing', { silent: true });
  applyTheme(savedTheme(), { persist: false });   // 上次选的主题（默认深色）

  // 每帧同步：三维场景里的驻波/行波要慢慢振，原理图里的行波也要跟着走。
  // 面板纹理有"签字"保护，状态没变时不会重画，所以这里每帧调用是安全的。
  const tick = () => {
    requestAnimationFrame(tick);
    if (!lastSpec) return;
    bench.update(lastSpec.benchSpec);
    if (state.exp === 'phase') {
      lastSpec.diagSpec.phase = bench.time * 0.55;
      drawDiagramInset(lastSpec.diagSpec);
    }
  };
  requestAnimationFrame(tick);

  window.addEventListener('resize', () => {
    bench.resize();
    charts.ampCurve.refresh();
    charts.phaseCurve.refresh();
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
  if (e === 'standing' || e === 'phase') switchExp(e, { silent: true });
}

boot();
initModal();

// ═══════════════════════════════════════════ 调试出口（端到端验证用）
window.__sound = {
  state, rec, bench, charts, calc: {
    V0, ALPHA_T, F0, Q_TC, RAIL_MAX, DIAL_STEP, N_RECORDS,
    speedOfSound, speedOfSoundLinear, wavelengthAt, speedFrom, speedUncertainty,
    transducerResponse, frequencySweep, receivedAmplitude, peakAmplitude,
    nearestPeak, nearestLine, linePositionN, lineTilt, peakPositionsIn, linePositionsIn,
    phaseDiff, wrap2pi, lissajousShape, linearFit, successiveDiff,
    analyzeRecords, evaluateExperiment, quantize, relErrorPct,
  },
  compute, refresh, switchExp, setD, autoMeasure, manualRecord, sweepFindResonance,
  applyTheme, theme,
  setView: (n) => { currentView = n; bench.setView(n); },
  get spec() { return lastSpec; },
};
