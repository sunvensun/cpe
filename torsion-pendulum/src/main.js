/**
 * 扭摆法测转动惯量 —— 主控制器
 * 物理引擎（core/torsion.js）→ 3D 装置（scene/bench.js）→ 数据表 / 曲线 / 判据
 *
 * 四个子实验（教材 实验 4.1）
 *   01 调节与测周期：调平、光电门、计数模式、释放 90°、测空盘 T
 *   02 弹簧常数：盘 + 圆柱 → K、I盘、I圆柱 与理论值比较
 *   03 圆筒与圆球：圆筒留在盘上、圆球卸下盘 → I₂ / I₃ 与理论值比较
 *   04 平行轴定理：杆 + 两滑块，x = 5…25 cm，作 T²–x² 图
 */
import {
  INSTR, Idisk, Icyl, Itube, Isphere, IrodAt, ifromT, kfromT, measure,
  mean, stdev, sem, fitLine, relErr, fmt, sci, clamp,
} from './core/torsion.js';
import { TorsionBench } from './scene/bench.js';
import { MiniChart } from './ui/chart.js';
import { theme, applyTokens, savedTheme, saveTheme } from './ui/theme.js';

const D2R = Math.PI / 180;
const SPEED = 1.5;            // 动画快放倍数（读数不受影响；1× = 真实时间）

// ═══════════════════════════════════════════ 状态
const state = {
  exp: 'setup',
  mount: 'disk',              // disk | cyl | tube | sphere | rod
  on: false,
  mode: 'double',
  N: INSTR.Ndef,
  gate: 12,                   // mm，30 = 对准
  amp: INSTR.ampDef,
  screw: { A: 0.66, B: 0.42, C: 0.52 },
  x: INSTR.xs[0],
  theta: 0,
  running: false,
  run: null,
  t: 0,                       // 已计时间（s）
  periods: 0,
  lastT: NaN,                 // 最近一次读数
  lastTt: NaN,                // 最近一次总时间
};

const rec = { T0: [], T1: [], T2: [], T3: [], rod: {} };
for (const x of INSTR.xs) rec.rod[x] = [];

const EXP_META = {
  setup: { title: '实验 01 · 调节与测周期', ctrl: '调节与测周期', view: 'iso' },
  spring: { title: '实验 02 · 弹簧常数与圆盘', ctrl: '弹簧常数与圆盘', view: 'pend' },
  bodies: { title: '实验 03 · 圆筒与圆球', ctrl: '圆筒与圆球', view: 'pend' },
  axis: { title: '实验 04 · 平行轴定理', ctrl: '平行轴定理', view: 'iso' },
};

const MOUNT_TXT = {
  disk: '空载物圆盘', cyl: '载物圆盘 + 塑料圆柱', tube: '载物圆盘 + 金属圆筒',
  sphere: '塑料圆球（已卸下圆盘）', rod: '金属细杆 + 两只滑块',
};

// ═══════════════════════════════════════════ DOM
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const setT = (k, txt) => $$(`[data-t="${k}"]`).forEach((el) => { el.textContent = txt; });
// ★ 带 <sup> 的科学计数必须写 innerHTML：setT 走 textContent，会把 <sup> 当字面量印出来
const setH = (k, html) => $$(`[data-t="${k}"]`).forEach((el) => { el.innerHTML = html; });

const bench = new TorsionBench($('#stage'));
const chart = new MiniChart($('[data-chart="main"]'), {
  xLabel: 'n', yLabel: 'T / s', color: 'mint',
  xZero: true, autoScale: true,
  xTickFormat: (v) => v.toFixed(0),
  yTickFormat: (v) => v.toFixed(2),
});

// ═══════════════════════════════════════════ 派生量
/** 三只螺丝 → 气泡偏移（单位：以螺丝半径 r 归一） */
function levelOf() {
  const { A, B, C } = state.screw;
  const m = (A + B + C) / 3;
  const gz = B + C - 2 * m;              // 前两只的平均 vs 后一只
  const gx = (C - B) / Math.sqrt(3);     // 左右差
  return { x: gx, y: gz, unbal: Math.min(1, Math.hypot(gx, gz)) };
}
const gateOk = () => Math.abs(state.gate - INSTR.gateAt) <= INSTR.gateTol;
const ampOk = () => state.amp <= INSTR.ampSafe;
const levelOk = () => levelOf().unbal <= 0.10;

/** 当前装上试样的转动惯量（真值） */
function IOfMount(m = state.mount) {
  switch (m) {
    case 'cyl': return Idisk() + Icyl();
    case 'tube': return Idisk() + Itube();
    case 'sphere': return Isphere();
    case 'rod': return IrodAt(state.x);
    default: return Idisk();
  }
}

/** 02 的分析：K、I盘、I圆柱 */
function analysis() {
  const T0 = rec.T0.length ? mean(rec.T0.map((r) => r.T)) : NaN;
  const T1 = rec.T1.length ? mean(rec.T1.map((r) => r.T)) : NaN;
  const K = (Number.isFinite(T0) && Number.isFinite(T1) && T1 > T0)
    ? kfromT(T0, T1, Icyl()) : NaN;
  const Id = Number.isFinite(K) ? ifromT(T0, K) : NaN;
  const I1 = Number.isFinite(K) ? ifromT(T1, K) - Id : NaN;
  return { T0, T1, K, Id, I1, I1t: Icyl() };
}

/** 04 的拟合（x 用 m，作图用 cm²） */
function axisFit() {
  const pts = INSTR.xs
    .map((x) => ({ x, T: rec.rod[x].length ? mean(rec.rod[x].map((r) => r.T)) : NaN }))
    .filter((p) => Number.isFinite(p.T));
  if (pts.length < 3) return { pts, slope: NaN, intercept: NaN, r2: NaN, K: NaN, Irod: NaN };
  const xs = pts.map((p) => p.x * p.x);
  const ys = pts.map((p) => p.T * p.T);
  const f = fitLine(xs, ys);
  const Kfit = 8 * Math.PI * Math.PI * INSTR.block.m / f.slope;
  const IrodFit = (f.intercept * Kfit) / (4 * Math.PI * Math.PI);
  return { pts, ...f, K: Kfit, Irod: IrodFit };
}

// ═══════════════════════════════════════════ 渲染
function renderAll() {
  renderReadout();
  renderParams();
  renderTables();
  renderResults();
  renderJudges();
  renderChart();
  renderMountBar();
}

function renderReadout() {
  setT('rd-t', state.t.toFixed(3));
  setT('rd-n', String(state.periods));
  setT('rd-N', String(state.N));
  setT('rd-T', Number.isFinite(state.lastT) ? state.lastT.toFixed(3) : '—');
  setT('rd-st', state.running ? '计时中' : (state.on ? '待机' : '断电'));
  setT('rd-level', `${(levelOf().unbal * 100).toFixed(0)} %`);
  setT('rd-gate', gateOk() ? '对准' : `偏 ${Math.abs(state.gate - INSTR.gateAt)} mm`);
  setT('rd-mode', state.mode === 'double' ? '双次' : '单次');
  setT('rd-amp', String(state.amp));
}

function renderMountBar() {
  $$('[data-mount]').forEach((b) => {
    const on = b.dataset.mount === state.mount;
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  setJudge('mount', MOUNT_TXT[state.mount]
    + (state.mount === 'sphere' ? '<span class="j-sub">球支架很轻，其转动惯量忽略不计</span>' : ''));
}

// 试件参数表：数值一律从 INSTR 取，避免"面板写一套、公式用另一套"
function renderParams() {
  const g = (m) => (m * 1000).toFixed(1);
  const mm = (v) => (v * 1000).toFixed(1);
  setT('par-disk-m', g(INSTR.disk.m));
  setT('par-disk-D', mm(INSTR.disk.D));
  setT('par-cyl-m', g(INSTR.cyl.m));
  setT('par-cyl-D', mm(INSTR.cyl.D));
  setT('par-tube-m', g(INSTR.tube.m));
  setT('par-tube-Do', mm(INSTR.tube.Do));
  setT('par-tube-Di', mm(INSTR.tube.Di));
  setT('par-sphere-m', g(INSTR.sphere.m));
  setT('par-sphere-D', mm(INSTR.sphere.D));
  setT('par-rod-m', g(INSTR.rod.m));
  setT('par-rod-L', mm(INSTR.rod.L));
  setT('par-block-m', g(INSTR.block.m));
  setT('par-block-D', mm(INSTR.block.r * 2));
  setT('par-block-h', mm(INSTR.block.h));
}

function rowsHtml(list) {
  if (!list.length) return '<tr><td colspan="3" class="empty">还没有记录</td></tr>';
  return list.map((r, i) => `<tr>
    <td class="mono">${i + 1}</td>
    <td class="mono">${Number.isFinite(r.t) ? r.t.toFixed(3) : '—'}</td>
    <td class="mono">${r.T.toFixed(3)}</td>
  </tr>`).join('');
}

function renderTables() {
  // 01：空盘
  const b0 = $('[data-rows="T0"]');
  if (b0) b0.innerHTML = rowsHtml(rec.T0);
  setT('rec-badge', `${rec.T0.length} / 5`);

  // 02：空盘 + 盘+圆柱
  const bs = $('[data-rows="spring"]');
  if (bs) {
    const list = [
      ...rec.T0.map((r, i) => ({ name: '空盘', n: i + 1, T: r.T })),
      ...rec.T1.map((r, i) => ({ name: '盘+圆柱', n: i + 1, T: r.T })),
    ];
    bs.innerHTML = list.length ? list.map((r) => `<tr>
      <td>${r.name}</td><td class="mono">${r.n}</td><td class="mono">${r.T.toFixed(3)}</td>
    </tr>`).join('') : '<tr><td colspan="3" class="empty">还没有记录</td></tr>';
  }
  setT('rec-badge2', `${rec.T0.length} / 5 + ${rec.T1.length} / 5`);

  // 03：圆筒 + 圆球
  const bb = $('[data-rows="bodies"]');
  if (bb) {
    const list = [
      ...rec.T2.map((r, i) => ({ name: '盘+圆筒', n: i + 1, T: r.T })),
      ...rec.T3.map((r, i) => ({ name: '圆球', n: i + 1, T: r.T })),
    ];
    bb.innerHTML = list.length ? list.map((r) => `<tr>
      <td>${r.name}</td><td class="mono">${r.n}</td><td class="mono">${r.T.toFixed(3)}</td>
    </tr>`).join('') : '<tr><td colspan="3" class="empty">还没有记录</td></tr>';
  }
  setT('rec-badge3', `${rec.T2.length} / 5 + ${rec.T3.length} / 5`);

  // 04：按 x 分档
  const ba = $('[data-rows="axis"]');
  if (ba) {
    ba.innerHTML = INSTR.xs.map((x) => {
      const list = rec.rod[x];
      const m = list.length ? mean(list.map((r) => r.T)) : NaN;
      return `<tr>
        <td class="mono">${(x * 100).toFixed(0)}</td>
        <td class="mono">${list.length ? list.map((r) => r.T.toFixed(3)).join(' / ') : '—'}</td>
        <td class="mono">${Number.isFinite(m) ? m.toFixed(3) : '—'}</td>
        <td class="mono">${Number.isFinite(m) ? (m * m).toFixed(2) : '—'}</td>
      </tr>`;
    }).join('');
  }
  const done = INSTR.xs.filter((x) => rec.rod[x].length >= INSTR.repsRod).length;
  setT('rec-badge4', `${done} / 5 档`);
}

function renderResults() {
  // 01
  const m0 = rec.T0.length ? mean(rec.T0.map((r) => r.T)) : NaN;
  const s0 = rec.T0.length > 1 ? stdev(rec.T0.map((r) => r.T)) : NaN;
  const me = $('[data-result="mean-T0"]');
  if (me) me.innerHTML = Number.isFinite(m0) ? `${m0.toFixed(3)}<small>s</small>` : '—';
  const sd = $('[data-result="sd-T0"]');
  if (sd) {
    sd.textContent = Number.isFinite(s0)
      ? `σ = ${s0.toFixed(4)} s　（${rec.T0.length} 次）`
      : '尚无数据';
  }

  // 02
  const a = analysis();
  setH('rd-Icyl', `${sci(a.I1t, 3)} kg·m²`);
  setT('rd-T0', Number.isFinite(a.T0) ? a.T0.toFixed(3) : '—');
  setT('rd-T1', Number.isFinite(a.T1) ? a.T1.toFixed(3) : '—');
  setH('rd-K', Number.isFinite(a.K) ? `${sci(a.K, 3)} N·m` : '—');
  setH('rd-Idisk', Number.isFinite(a.Id) ? `${sci(a.Id, 3)} kg·m²` : '—');
  setH('rd-I1', Number.isFinite(a.I1) ? `${sci(a.I1, 3)} kg·m²` : '—');
  setH('rd-I1t', `${sci(a.I1t, 3)} kg·m²`);
  setT('rd-e1', Number.isFinite(a.I1) ? `${relErr(a.I1, a.I1t).toFixed(2)} %` : '—');

  // 03
  const T2 = rec.T2.length ? mean(rec.T2.map((r) => r.T)) : NaN;
  const T3 = rec.T3.length ? mean(rec.T3.map((r) => r.T)) : NaN;
  const okK = Number.isFinite(a.K) && Number.isFinite(a.Id);
  const I2 = okK && Number.isFinite(T2) ? ifromT(T2, a.K) - a.Id : NaN;
  const I3 = okK && Number.isFinite(T3) ? ifromT(T3, a.K) : NaN;
  const tb = $('[data-bodies-cmp]');
  if (tb) {
    const line = (name, Iexp, Ith) => `<tr>
      <td>${name}</td>
      <td class="mono">${Number.isFinite(Iexp) ? sci(Iexp, 2) : '—'}</td>
      <td class="mono">${sci(Ith, 2)}</td>
      <td class="mono">${Number.isFinite(Iexp) ? relErr(Iexp, Ith).toFixed(2) + ' %' : '—'}</td>
    </tr>`;
    tb.innerHTML = line('金属圆筒', I2, Itube()) + line('塑料圆球', I3, Isphere());
  }

  // 04
  const f = axisFit();
  setT('fit-slope', Number.isFinite(f.slope) ? f.slope.toFixed(1) : '—');
  setT('fit-int', Number.isFinite(f.intercept) ? f.intercept.toFixed(2) : '—');
  setT('fit-r2', Number.isFinite(f.r2) ? f.r2.toFixed(5) : '—');
  setH('fit-K', Number.isFinite(f.K) ? `${sci(f.K, 3)} N·m` : '—');
  setH('fit-Irod', Number.isFinite(f.Irod) ? `${sci(f.Irod, 3)} kg·m²` : '—');
}

function renderJudges() {
  // 调平
  const lv = levelOf();
  if (lv.unbal <= 0.10) {
    setJudge('level', `气泡居中 ✓<span class="j-sub">偏移 ${(lv.unbal * 100).toFixed(0)} %（内圈以内）</span>`, 'ok');
  } else {
    const dir = [];
    if (lv.y > 0.04) dir.push('前'); else if (lv.y < -0.04) dir.push('后');
    if (lv.x > 0.04) dir.push('右'); else if (lv.x < -0.04) dir.push('左');
    setJudge('level', `气泡偏${dir.join('') || '中心'}，${dir.join('') || '该侧'}偏高<span class="j-sub">把那一侧的螺丝往下调（滑杆往左）</span>`, 'bad');
  }

  // 光电门
  if (gateOk()) setJudge('gate', '挡光杆正在光电门缺口里 ✓', 'ok');
  else setJudge('gate', `光电门偏离平衡位置 ${Math.abs(state.gate - INSTR.gateAt)} mm<span class="j-sub">拖到 30 mm 附近（±6 mm 内）</span>`, 'bad');

  // 01 计时判据
  if (state.running) {
    setJudge('run', `计时中 ${state.periods} / ${state.N} 个周期…`);
  } else if (Number.isFinite(state.lastT)) {
    setJudge('run', `本次读数 T = <b>${state.lastT.toFixed(3)}</b> s<span class="j-sub">点「记录本点」收进表格</span>`, 'ok');
  } else if (!state.on) {
    setJudge('run', '电源没开：先把计数模式设好再通电');
  } else if (!gateOk()) {
    setJudge('run', '光电门没对准，计时器等不到信号', 'bad');
  } else {
    setJudge('run', `释放角 ${state.amp}°，点「开始计时」${ampOk() ? '' : '（振幅偏大了）'}`);
  }

  // 02 / 03 的 run2
  if (state.running) setJudge('run2', `计时中 ${state.periods} / ${state.N}…`);
  else if (Number.isFinite(state.lastT)) setJudge('run2', `本次 T = <b>${state.lastT.toFixed(3)}</b> s`, 'ok');

  // 记录数
  const cnt = (key) => rec[key].length;
  const curBucket = { disk: 'T0', cyl: 'T1', tube: 'T2', sphere: 'T3' }[state.mount];
  if (state.exp === 'axis') {
    setJudge('rec', `当前 x = ${(state.x * 100).toFixed(0)} cm：已记录 ${rec.rod[state.x].length} / ${INSTR.repsRod} 次`);
    const done = INSTR.xs.filter((x) => rec.rod[x].length >= INSTR.repsRod).length;
    setJudge('axis', `已测 <b>${done}</b> / 5 档${done >= 5 ? '　→ 可以作图了' : ''}`, done >= 5 ? 'ok' : '');
  } else if (curBucket) {
    setJudge('rec', `已记录 <b>${cnt(curBucket)}</b> / 5 次<span class="j-sub">每改一次条件都要重新计时</span>`);
  }

  // 02 进度
  setJudge('spring0', rec.T0.length
    ? `空盘 T̄ = <b>${mean(rec.T0.map((r) => r.T)).toFixed(3)}</b> s（${rec.T0.length} 次）`
    : '还没有空盘数据', rec.T0.length ? 'ok' : '');
  setJudge('spring1', rec.T1.length
    ? `盘+圆柱 T̄₁ = <b>${mean(rec.T1.map((r) => r.T)).toFixed(3)}</b> s（${rec.T1.length} 次）`
    : '还没有盘 + 圆柱数据', rec.T1.length ? 'ok' : '');

  // 03
  const hasK = Number.isFinite(analysis().K);
  const kHint = hasK ? '' : '<span class="j-sub">先到 02 测出 K 与 I盘，这里才有实验值</span>';
  setJudge('tube', rec.T2.length
    ? `圆筒 T̄₂ = <b>${mean(rec.T2.map((r) => r.T)).toFixed(3)}</b> s${kHint}`
    : '还没有圆筒数据（装上金属圆筒后计时）', rec.T2.length && hasK ? 'ok' : '');
  setJudge('sphere', rec.T3.length
    ? `圆球 T̄₃ = <b>${mean(rec.T3.map((r) => r.T)).toFixed(3)}</b> s`
    : '还没有圆球数据（换成圆球后计时）', rec.T3.length ? 'ok' : '');
}

// ═══════════════════════════════════════════ 曲线
function renderChart() {
  const isAxis = state.exp === 'axis';
  const note = $('[data-chart-note]');
  const title = $('[data-chart-title]');
  const howto = $('[data-chart-howto]');

  if (isAxis) {
    setLegend([]);
    if (title) title.textContent = 'T² – x² 图';
    const f = axisFit();
    chart.opts.xLabel = 'x² / cm²';
    chart.opts.yLabel = 'T² / s²';
    chart.opts.xTickFormat = (v) => v.toFixed(0);
    chart.opts.yTickFormat = (v) => v.toFixed(1);
    chart.setPoints(f.pts.map((p) => ({ x: p.x * p.x * 1e4, y: p.T * p.T })));
    chart.setHLines([]);
    if (Number.isFinite(f.slope) && f.pts.length >= 3) {
      const x1 = f.pts[0].x * f.pts[0].x * 1e4;
      const x2 = f.pts[f.pts.length - 1].x * f.pts[f.pts.length - 1].x * 1e4;
      chart.setExtraSeries([{
        points: [
          { x: x1, y: f.intercept + f.slope * (x1 / 1e4) },
          { x: x2, y: f.intercept + f.slope * (x2 / 1e4) },
        ],
        color: 'amber', dash: [9, 6], width: 3.4,
      }]);
      if (note) note.innerHTML = `虚线是最小二乘拟合：斜率 ${f.slope.toFixed(1)} s²·m⁻²，R² = ${f.r2.toFixed(5)}。`
        + `由斜率反推的 K = ${sci(f.K, 3)} N·m，与 02 测得的 K 应当一致。`;
    } else {
      chart.setExtraSeries([]);
      if (note) note.textContent = '至少测完 3 档才能拟合。每档 3 次、5 档测完，点会落在一条直线上。';
    }
    if (howto) howto.innerHTML = '横轴是 <b>x²</b>（不是 x）、纵轴是 <b>T²</b>（不是 T）。'
      + '只有 T² 与 x² 才是直线 —— 若 X 轴用 x，点子会向上弯。'
      + '截距不为零是正常的：它对应"两滑块都在轴上（x=0）"时杆与滑块自身的转动惯量。';
    return;
  }

  // 01–03：周期重复性 —— ★ 01 只有一组；02/03 有两组，必须画成**两条序列**，
  //   原来 concat 成一条线，空盘点与盘+圆柱点连在一起，看着像"读数在飘"
  const groups = [];
  if (state.exp === 'setup') {
    groups.push({ list: rec.T0, label: '空盘', color: 'mint' });
  } else if (state.exp === 'spring') {
    groups.push({ list: rec.T0, label: '空盘', color: 'mint' });
    groups.push({ list: rec.T1, label: '盘 + 圆柱', color: 'amber' });
  } else {
    groups.push({ list: rec.T2, label: '盘 + 圆筒', color: 'mint' });
    groups.push({ list: rec.T3, label: '圆球', color: 'amber' });
  }

  if (title) title.textContent = state.exp === 'setup' ? '周期重复性' : '两组周期对照';
  chart.opts.xLabel = '测量序号 n';
  chart.opts.yLabel = 'T / s';
  chart.opts.xTickFormat = (v) => v.toFixed(0);
  const all = groups.flatMap((g) => g.list.map((r) => r.T));
  const span = all.length ? Math.max(...all) - Math.min(...all) : 0;
  // 两组相差 0.2 s 时用 2 位小数就够；单组重复性只差几毫秒，必须 3 位
  chart.opts.yTickFormat = (v) => v.toFixed(span < 0.03 ? 3 : 2);
  chart.opts.color = groups[0].color;

  chart.setPoints(groups[0].list.map((r, i) => ({ x: i + 1, y: r.T })));
  chart.setExtraSeries(groups.slice(1).filter((g) => g.list.length).map((g) => ({
    points: g.list.map((r, i) => ({ x: i + 1, y: r.T })),
    color: g.color, width: 1.7,
  })));
  chart.setHLines(groups.filter((g) => g.list.length)
    .map((g) => ({ y: mean(g.list.map((r) => r.T)), color: g.color })));

  // 图例（颜色跟着主题走）
  setLegend(groups.map((g) => ({ label: g.label, color: g.color })));

  if (note) {
    const parts = groups.filter((g) => g.list.length).map((g) => {
      const Ts = g.list.map((r) => r.T);
      return `${g.label} ${Ts.length} 次：T̄ = ${mean(Ts).toFixed(3)} s，σ = ${stdev(Ts).toFixed(4)} s`;
    });
    note.innerHTML = parts.length
      ? `${parts.join('；')}。<br>${groups.filter((g) => g.list.length).length > 1 ? '同色虚横线是各自的平均值。' : '虚线是平均值。'}`
      : '还没有数据：先去计时并记录。';
  }
  if (howto) howto.innerHTML = '点越散、离横线越远，说明操作越不稳：常见原因是<b>没调平</b>、'
    + '<b>光电门没卡在平衡位置</b>、或<b>释放时给了侧向力</b>。'
    + '同一试样的读数应当只差 1~2 ms；<b>不同试样不能用同一条平均线</b>'
    + '（周期本来就不一样，所以分成两条序列）。';
}

/** 曲线图例：颜色取自主题令牌，切主题时 renderAll 会重刷 */
function setLegend(items = []) {
  const el = $('[data-chart-legend]');
  if (!el) return;
  const list = items.filter((it) => it);
  if (list.length < 2) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  el.innerHTML = list.map((it) => {
    const c = theme.chart[it.color] || it.color;
    return `<span><i style="background:${c}"></i>${it.label}</span>`;
  }).join('');
}

// ═══════════════════════════════════════════ 判据/提示
function setJudge(key, html, kind = '') {
  // ★ 同一个判据在每个实验页都有一份（rec / run…），必须用 $$ 全写
  $$(`[data-judge="${key}"]`).forEach((el) => {
    el.innerHTML = html;
    el.classList.toggle('ok', kind === 'ok');
    el.classList.toggle('bad', kind === 'bad');
  });
}

let flashTimer = null;
function flash(msg, kind = 'ok', ms = 1800) {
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

// ═══════════════════════════════════════════ 动作
function setExp(name) {
  if (!EXP_META[name]) return;
  state.exp = name;
  $$('.exp-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.exp === name));
  $$('[data-exp-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.expPane === name));
  $('[data-ctrl-title]').textContent = EXP_META[name].ctrl;
  $('[data-hud-tag]').textContent = EXP_META[name].title;
  setTab(name === 'axis' ? 'curve' : 'data');   // 04 就是来作图的
  setView(EXP_META[name].view);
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
  if (inset) inset.classList.toggle('is-folded', name === 'gate' || name === 'meter');
  $$('[data-fold]').forEach((b) => {
    const box = b.closest('.tp-inset');
    b.textContent = box?.classList.contains('is-folded') ? '▸' : '▾';
  });
}

function setMount(m) {
  if (state.mount === m) return;
  stopRun(true);
  state.mount = m;
  state.lastT = NaN;
  bench.setDisplay('  0.000', 't / s');
  syncSliders();
  renderAll();
  flash(`已换成：${MOUNT_TXT[m]}`);
}

function setMode(mode) {
  if (mode === state.mode) return;
  if (state.on) { flash('通电后不能切换计数模式 —— 先断电', 'off'); return; }
  state.mode = mode;
  syncSliders();
  renderAll();
  flash(mode === 'double' ? '计数模式：双次（一个周期两个信号）' : '计数模式：单次（半个周期就记一个）');
}

function setPower(on) {
  state.on = on;
  if (!on) stopRun(true);
  syncSliders();
  renderAll();
  flash(on ? '电源已接通' : '电源已断开', on ? 'ok' : 'off');
}

/** 开始/继续计时 */
function startRun() {
  if (state.running) { stopRun(true); return; }
  if (!state.on) { flash('先打开电源'); return; }
  if (!gateOk()) {
    setJudge('run', '光电门不在挡光杆的平衡位置：计时器一直等不到信号', 'bad');
    flash('光电门没对准，收不到信号', 'off');
    bench.setDisplay(' - - - ', 't / s');
    return;
  }
  const I = IOfMount();
  const res = measure(I, { N: state.N, unbal: levelOf().unbal, amp: state.amp, gateOk: true });
  const Ttrue = res.T;
  const Tread = state.mode === 'double' ? Ttrue : Ttrue / 2;
  state.run = {
    t0: performance.now(),
    Ttrue,
    Tread,
    total: Tread * state.N,     // 计时器认定的总时间
    N: state.N,
  };
  state.running = true;
  state.t = 0;
  state.periods = 0;
  state.lastT = NaN;
  lastJudgeAt = 0;
  bench.setDisplay('  0.000', 't / s');
  renderAll();
}

/** 结束/复位 */
function stopRun(silent = false) {
  if (state.run) {
    state.running = false;
    state.run = null;
    state.theta = 0;
    state.t = 0;
    state.periods = 0;
    bench.setDisplay('  0.000', 't / s');
    if (!silent) {
      state.lastT = NaN;
      renderAll();
      flash('已复位');
    }
  }
}

function recordPoint() {
  if (!Number.isFinite(state.lastT)) { flash('先计时，读到周期再记录'); return; }
  const item = { T: state.lastT, t: state.lastTt, N: state.N, mode: state.mode };
  const bucket = { disk: 'T0', cyl: 'T1', tube: 'T2', sphere: 'T3' }[state.mount];
  // ★ 记到当前页面根本不显示的表里 = "点了没反应"。先把他拦住，并指个路
  const ALLOW = { setup: ['disk'], spring: ['disk', 'cyl'], bodies: ['tube', 'sphere'], axis: ['rod'] };
  if (!ALLOW[state.exp].includes(state.mount)) {
    const where = { disk: '02', cyl: '02', tube: '03', sphere: '03', rod: '04' }[state.mount];
    flash(`本页不记「${MOUNT_TXT[state.mount]}」的数据：请到 ${where} 页去测`, 'off', 2600);
    setJudge('rec', `当前试样（${MOUNT_TXT[state.mount]}）不记在本页<span class="j-sub">到 ${where} 页去计时与记录</span>`, 'bad');
    return;
  }
  if (state.mount === 'rod') {
    const arr = rec.rod[state.x];
    if (arr.length >= INSTR.repsRod) { flash(`x = ${(state.x * 100).toFixed(0)} cm 已经记满 ${INSTR.repsRod} 次`); return; }
    arr.push(item);
    flash(`已记入 x = ${(state.x * 100).toFixed(0)} cm（第 ${arr.length} 次）`);
  } else if (bucket) {
    if (rec[bucket].length >= 5) { flash('这一组已经记满 5 次了'); return; }
    rec[bucket].push(item);
    flash(`已记录 T = ${state.lastT.toFixed(3)} s（第 ${rec[bucket].length} 次）`);
  }
  state.lastT = NaN;
  // 记完就切到「数据」页，保证看得见刚记的那一行
  if ($('.tab.is-active')?.dataset.tab !== 'data') setTab('data');
  renderAll();
}

function clearTable() {
  if (state.exp === 'axis') rec.rod[state.x] = [];
  else if (state.mount === 'rod') rec.rod[state.x] = [];
  else {
    const bucket = { disk: 'T0', cyl: 'T1', tube: 'T2', sphere: 'T3' }[state.mount];
    if (bucket) rec[bucket] = [];
  }
  state.lastT = NaN;
  renderAll();
  flash('已清空本表');
}

function syncSliders() {
  const put = (k, v) => { const el = $(`[data-slider="${k}"]`); if (el) el.value = String(v); };
  const val = (k, txt) => $$(`[data-val="${k}"]`).forEach((el) => { el.textContent = txt; });
  put('screwA', state.screw.A); put('screwB', state.screw.B); put('screwC', state.screw.C);
  put('gate', state.gate); put('N', state.N); put('amp', state.amp);
  val('screwA', state.screw.A.toFixed(3));
  val('screwB', state.screw.B.toFixed(3));
  val('screwC', state.screw.C.toFixed(3));
  val('gate', String(state.gate));
  val('N', String(state.N));
  val('amp', String(state.amp));
  val('mode', state.mode === 'double' ? '双次' : '单次');

  $$('[data-mode]').forEach((b) => {
    const on = b.dataset.mode === state.mode;
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  $$('[data-x]').forEach((b) => {
    const on = Math.abs(parseFloat(b.dataset.x) - state.x) < 1e-9;
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  $$('[data-action="power"]').forEach((b) => {
    b.classList.toggle('is-on', state.on);
    b.textContent = state.on ? '电源 · 开' : '电源 · 关';
  });
}

// ═══════════════════════════════════════════ 水准泡画布
function drawLevel() {
  const cv = $('[data-level-canvas]');
  if (!cv) return;
  const c = cv.getContext('2d');
  const W = cv.width, H = cv.height;
  const cx = W / 2, cy = H / 2, R = W * 0.40;
  c.clearRect(0, 0, W, H);
  c.fillStyle = theme.name === 'light' ? 'rgba(20,60,80,0.06)' : 'rgba(10,24,32,0.9)';
  c.beginPath(); c.arc(cx, cy, R + 6, 0, Math.PI * 2); c.fill();

  const light = theme.name === 'light';
  c.strokeStyle = light ? 'rgba(22, 64, 86, 0.55)' : theme.chart.axis;
  c.lineWidth = 2;
  c.beginPath(); c.arc(cx, cy, R + 6, 0, Math.PI * 2); c.stroke();

  c.strokeStyle = light ? 'rgba(10, 80, 110, 0.22)' : theme.chart.grid;
  c.lineWidth = 1;
  for (const r of [R * 0.33, R * 0.66]) { c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.stroke(); }
  c.beginPath(); c.moveTo(cx - R, cy); c.lineTo(cx + R, cy); c.moveTo(cx, cy - R); c.lineTo(cx, cy + R); c.stroke();

  const lv = levelOf();
  const ok = lv.unbal <= 0.10;
  // 内圈（合格区）
  c.strokeStyle = ok ? theme.chart.mint : 'rgba(255,140,120,0.55)';
  c.lineWidth = 1.6;
  c.beginPath(); c.arc(cx, cy, R * 0.30, 0, Math.PI * 2); c.stroke();

  const bx = cx + clamp(lv.x, -1, 1) * R * 0.78;
  const by = cy - clamp(lv.y, -1, 1) * R * 0.78;
  const g = c.createRadialGradient(bx, by - 3, 1, bx, by, 9);
  g.addColorStop(0, 'rgba(235,255,250,0.98)');
  g.addColorStop(1, ok ? 'rgba(12,138,98,0.9)' : 'rgba(255,120,100,0.55)');
  c.beginPath(); c.arc(bx, by, 9, 0, Math.PI * 2); c.fillStyle = g; c.fill();
  c.strokeStyle = 'rgba(255,255,255,0.35)'; c.lineWidth = 1; c.stroke();
}

// ═══════════════════════════════════════════ 主题
function applyTheme(name) {
  applyTokens(name);
  document.documentElement.dataset.theme = name;
  bench.applyTheme();
  renderAll();
  chart.refresh();
  drawLevel();
  const btn = $('[data-toggle-theme]');
  if (btn) btn.textContent = name === 'light' ? '深色主题' : '浅色主题';
  saveTheme(name);
}

// ═══════════════════════════════════════════ 绑定
function bindControls() {
  const sliderMap = {
    screwA: (v) => { state.screw.A = v; },
    screwB: (v) => { state.screw.B = v; },
    screwC: (v) => { state.screw.C = v; },
    gate: (v) => { state.gate = Math.round(v); },
    N: (v) => { state.N = Math.round(v); },
    amp: (v) => { state.amp = Math.round(v); },
  };
  for (const [key, apply] of Object.entries(sliderMap)) {
    const el = $(`[data-slider="${key}"]`);
    if (!el) continue;
    el.addEventListener('input', () => {
      apply(parseFloat(el.value));
      syncSliders();
      renderAll();
      drawLevel();
    });
  }

  // 步进箭头（总周期）
  $$('[data-step]').forEach((b) => {
    b.addEventListener('click', () => {
      const el = $(`[data-slider="${b.dataset.step}"]`);
      if (!el) return;
      const dir = Number(b.dataset.dir) || 0;
      const lo = parseFloat(el.min), hi = parseFloat(el.max);
      const next = clamp((parseFloat(el.value) || 0) + dir, lo, hi);
      el.value = String(next);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  });

  // 试样
  $$('[data-mount]').forEach((b) => b.addEventListener('click', () => setMount(b.dataset.mount)));

  // 计数模式（通电后锁定）
  $$('[data-mode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));

  // 滑块位置
  $$('[data-x]').forEach((b) => b.addEventListener('click', () => {
    const x = parseFloat(b.dataset.x);
    if (state.mount !== 'rod') { setMount('rod'); }
    state.x = x;
    state.lastT = NaN;
    syncSliders();
    renderAll();
    flash(`两滑块移到 ±${(x * 100).toFixed(0)} cm`);
  }));

  $('[data-action="power"]')?.addEventListener('click', () => setPower(!state.on));
  $$('[data-action="start"]').forEach((b) => b.addEventListener('click', startRun));
  $$('[data-action="stop"]').forEach((b) => b.addEventListener('click', () => stopRun(false)));
  $$('[data-action="record"]').forEach((b) => b.addEventListener('click', recordPoint));
  $$('[data-action="clear"]').forEach((b) => b.addEventListener('click', clearTable));

  $$('[data-view]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
  $$('.exp-btn').forEach((b) => b.addEventListener('click', () => setExp(b.dataset.exp)));
  $$('[data-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));

  $$('[data-fold]').forEach((b) => b.addEventListener('click', () => {
    const box = b.closest('.tp-inset');
    box?.classList.toggle('is-folded');
    b.textContent = box?.classList.contains('is-folded') ? '▸' : '▾';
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
let lastJudgeAt = 0;        // 计时中的判据每 250 ms 刷一次（别每帧写 DOM）
function loop(now) {
  requestAnimationFrame(loop);
  if (now - lastFrame < 12) return;      // 约 60 fps 上限，省电
  lastFrame = now;

  if (state.running && state.run) {
    const r = state.run;
    const simT = ((now - r.t0) / 1000) * SPEED;
    state.t = Math.min(r.total, simT);
    state.periods = Math.min(r.N, Math.floor(simT / r.Tread));
    const amp = state.amp * D2R;
    state.theta = amp * Math.cos((2 * Math.PI * simT) / r.Ttrue) * Math.exp(-simT / 90);
    bench.setDisplay(state.t.toFixed(3), 't / s');

    if (simT >= r.total) {
      state.running = false;
      state.run = null;
      state.theta = 0;
      state.lastT = r.Tread;
      state.lastTt = r.total;
      state.periods = r.N;
      bench.setDisplay(r.Tread.toFixed(3), 'T / s');
      renderAll();
      flash(`计时完成：T = ${r.Tread.toFixed(3)} s`);
    } else {
      // 计时中只刷新读数条（避免整页重排）
      setT('rd-t', state.t.toFixed(3));
      setT('rd-n', String(state.periods));
      setT('rd-N', String(state.N));
      if (now - lastJudgeAt > 250) {
        lastJudgeAt = now;
        const k = Math.min(state.periods + 1, state.N);
        setJudge('run', `计时中：第 <b>${k}</b> / ${state.N} 个周期<span class="j-sub">已计 ${state.t.toFixed(2)} s</span>`);
        setJudge('run2', `计时中：第 <b>${k}</b> / ${state.N} 个周期`);
      }
    }
  }

  bench.update({
    mount: state.mount, theta: state.theta, gate: state.gate,
    level: levelOf(), on: state.on, running: state.running,
    mode: state.mode, N: state.N, x: state.x,
    periods: state.periods,
  });
}
requestAnimationFrame(loop);

// ═══════════════════════════════════════════ 启动
function boot() {
  bindControls();
  const helpApi = bindHelp();

  bench.onSwitch = (key) => { if (key === 'start') startRun(); };
  window.addEventListener('resize', () => bench.resize());

  applyTheme(savedTheme());
  syncSliders();
  setExp('setup');
  drawLevel();

  if (!location.search.includes('skipintro')) setTimeout(() => helpApi.open(), 260);
}

// 探针句柄
window.__tp = {
  get state() { return state; },
  get rec() { return rec; },
  get bench() { return bench; },
  recompute: renderAll,
  setExp, setTab, setView, applyTheme,
  setMount, setMode, setPower, startRun, stopRun, recordPoint, clearTable,
  analysis, axisFit, levelOf, IOfMount,
  /** 测试用：立即结束当前计时（跳过动画，读数与真实计时同源） */
  finishRun() {
    if (!state.run) return false;
    const r = state.run;
    state.running = false;
    state.run = null;
    state.theta = 0;
    state.t = r.total;
    state.periods = r.N;
    state.lastT = r.Tread;
    state.lastTt = r.total;
    bench.setDisplay(r.Tread.toFixed(3), 'T / s');
    renderAll();
    return true;
  },
  INSTR, Idisk, Icyl, Itube, Isphere, IrodAt, ifromT, kfromT, mean, fitLine,
};

boot();
