/**
 * 塞曼效应 · 法布里–珀罗干涉 —— 主控制器
 * 串联：物理引擎 → 三维装置 → CCD 视场 / 分裂谱线 / D²–j 拟合 → 数据面板 → 三个子实验
 *
 * 三个子实验
 *   01 调节与观察：调倾角（环心居中）→ 调楔角（两板平行、环变细）→ 对焦
 *   02 观察分裂：加励磁电流 → 一条环裂成 9 条 → 偏振片分出 3 条 π / 6 条 σ
 *   03 测量 e/m：逐条测 9 条线的直径 → D²–j 直线 → Δν̃ → e/m
 */

import {
  INSTR, CONST, NU0, clamp, fmt,
  larmor, lineSet, peaksOf, diaAt, deltaAt, orderOf,
  alignment, focusSmear, ellipticity, finesseAt, analyze,
  readX, levelsInField,
} from './core/zeeman.js';
import { ZeemanBench } from './scene/bench.js';
import { FPView, SpectrumPlot, FitPlot } from './ui/fpView.js';
import { theme, applyTokens, savedTheme, saveTheme } from './ui/theme.js';
import { enhanceRange, bindStepper } from './ui/finetune.js';

// ═══════════════════════════════════════════ 状态
const state = {
  exp: 'adjust',
  ax: 0.42,            // 标准具倾角 / °（水平，决定环心 x）
  ay: -0.28,           // 标准具倾角 / °（竖直）
  wedge: 42,           // 两板楔角 / ″（平行度）
  focus: 1.4,          // 成像物镜离焦 / mm
  current: 0,          // 励磁电流 / A
  polOn: false,        // 偏振片是否插入
  theta: 0,            // 偏振片透振方向与 B 的夹角 / °
  lampOn: true,
  showBeam: true,
  showField: true,
  showGrid: true,
};
const ADJUST_INIT = { ax: 0.42, ay: -0.28, wedge: 42, focus: 1.4 };
const ADJUST_OK = { ax: 0, ay: 0, wedge: 0, focus: 0 };
let adjustBackup = null;

/** 03 的测量记录：按 j（−4…+4）分槽，左右缘各一个读数 */
const rec = {
  lines: new Map(),
  B: null,            // 记录首点时冻结的磁场（★ 之后改电流只告警，不重算）
  level: 1,
};

/** 02 的观察记录：两个偏振方向是否都看过 */
const seen = { pi: false, sigma: false };

const EXP_META = {
  adjust: { title: '实验 01 · 调节与观察', ctrl: '调节操作台', view: 'iso' },
  // 02 默认全景（能同时看到"灯在极头之间"和"偏振片在光路上"）；要看灯的特写按「电磁铁」
  split: { title: '实验 02 · 观察分裂', ctrl: '磁场操作台', view: 'iso' },
  measure: { title: '实验 03 · 测量 e/m', ctrl: '测量操作台', view: 'iso' },
};

// ═══════════════════════════════════════════ DOM
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

const bench = new ZeemanBench($('#stage'));
const view = new FPView($('[data-fringe-view]'));
const spec = new SpectrumPlot($('[data-profile-view]'));
const fitPlot = new FitPlot($('[data-fit-view]'));

// ═══════════════════════════════════════════ 小工具
/** 写文本钩子；同名钩子可能出现在两处（数据页 / 测量页），全部同步 */
const setT = (name, val) => {
  for (const el of $$(`[data-t="${name}"]`)) el.innerHTML = val;
};

function setStatus(text, kind = 'ok') {
  const chip = $('[data-status]');
  const t = $('[data-status-text]');
  if (t) t.textContent = text;
  chip?.classList.toggle('is-busy', kind === 'busy');
  chip?.classList.toggle('is-off', kind === 'off');
}
const flash = (text, kind = 'ok', ms = 1800) => {
  setStatus(text, kind);
  setTimeout(() => setStatus('系统就绪'), ms);
};

function renderHud(items) {
  const el = $('[data-hud]');
  if (!el) return;
  el.innerHTML = items.map((it) => `
    <div class="hud-item ${it.cls || ''}">
      <span>${it.label}</span>
      <div><b>${it.value}</b>${it.unit ? `<i>${it.unit}</i>` : ''}</div>
    </div>
  `).join('');
}

function setJudge(name, text, kind = '') {
  const el = $(`[data-judge="${name}"]`);
  if (!el) return;
  el.innerHTML = text;
  el.classList.remove('ok', 'bad');
  if (kind) el.classList.add(kind);
}

/** 磁场：01 里强制为零（还没加磁场） */
const stateB = () => (state.exp === 'adjust' ? 0 : state.current * INSTR.coilK);

/** 科学计数法：1.759e11 → 1.759 ×10¹¹ */
const fmtEm = (v) => (Number.isFinite(v) ? (v / 1e11).toFixed(3) : '—');

// ═══════════════════════════════════════════ 实验 01：调节与观察
function computeAdjust() {
  const a = alignment(state);
  const B = 0;
  const wedge = state.wedge;
  const fine = finesseAt(wedge);
  const smear = focusSmear(state.focus);
  const lv = levelsInField(0);
  const d1 = diaAt(1, 0, 0);
  const dF = (8 * INSTR.fMM ** 2) / orderOf(1);     // 相邻级次的 Δ(D²)
  const fsr = 1 / (2 * INSTR.dMM * 1e-3);

  let hint = '已调好：环心居中、环细锐、清晰 ✓';
  let hintOk = true;
  if (!a.osetOk) { hint = `环心偏 ${fmt(a.offset, 2)} mm —— 调标准具倾角`; hintOk = false; }
  else if (!a.wedgeOk) { hint = `两板没平行（${fmt(wedge, 1)}″）—— 环太宽`; hintOk = false; }
  else if (!a.focusOk) { hint = `离焦 ${fmt(Math.abs(state.focus), 2)} mm —— 转物镜调焦环`; hintOk = false; }

  $$('[data-step]').forEach((el) => {
    const i = Number(el.dataset.step);
    const ok = i === 1 ? a.osetOk : i === 2 ? a.wedgeOk : a.focusOk;
    el.classList.toggle('is-done', ok);
  });

  setT('adj-1', a.osetOk ? '✓ 居中' : `✗ 偏 ${fmt(a.offset, 2)} mm`);
  setT('adj-2', a.wedgeOk ? '✓ 平行' : `✗ ${fmt(wedge, 1)}″`);
  setT('adj-3', a.focusOk ? '✓ 合焦' : `✗ ${fmt(Math.abs(state.focus), 2)} mm`);
  setT('adj-fine', fmt(fine, 1));
  setT('adj-off', `${fmt(a.offset, 2)} mm`);
  setT('adj-off2', fmt(a.offset, 2));
  setT('adj-n', `${lv.length}`);
  setT('adj-d1', fmt(d1, 3));
  setT('adj-df', fmt(dF, 2));
  setT('adj-fsr', fmt(fsr, 0));
  setT('adj-d', fmt(INSTR.dMM, 3));

  setJudge('align',
    a.all ? '调节完成 ✓ <b>可以加磁场了</b>' : `还差 ${3 - a.done} 步：${hint}`,
    a.all ? 'ok' : '');

  return {
    field: {
      B, theta: 0, polOn: false, wedge,
      cx: a.cx, cy: a.cy, smear,
      showReticle: true, showCenterCircle: true, showCenter: true,
      hint, hintOk,
      badge: `${lv.length} 级 · N=${fmt(fine, 0)}`,
      target: null, marks: [],
    },
    spec: { lines: lineSet(0), B: 0, polOn: false, theta: 0 },
    badge: `${lv.length} 级环`,
    state: a.all ? '已调好' : '未调好',
    hud: [
      { label: '环心偏移', value: fmt(a.offset, 2), unit: 'mm', cls: a.osetOk ? 'mint' : 'amber' },
      { label: '细度 N', value: fmt(fine, 1), cls: a.wedgeOk ? 'mint' : 'amber' },
      { label: '楔角 γ', value: fmt(wedge, 1), unit: '″', cls: a.wedgeOk ? 'mint' : '' },
      { label: '离焦', value: fmt(Math.abs(state.focus), 2), unit: 'mm', cls: a.focusOk ? 'mint' : '' },
      { label: '可见级次', value: `${lv.length}`, unit: '级' },
    ],
  };
}

// ═══════════════════════════════════════════ 实验 02：观察分裂
function computeSplit() {
  const B = stateB();
  const lines = lineSet(B, { polOn: state.polOn, theta: state.theta });
  const vis = lines.filter((l) => l.w > 0.05).length;
  const L = larmor(B);
  const dNu = L / 2;                      // 相邻两线间距
  const span = L * 4;                     // 9 条线总跨度（−2L … +2L，共 4L）
  const fsr = 1 / (2 * INSTR.dMM * 1e-3);
  const a = alignment(state);

  const fieldOk = B >= 0.999;
  // θ 以 B 为 0°；偏振片转过 180° 后透振方向复原 → 判据按 mod 180 算
  const piOk = state.polOn && (state.theta <= 3 || state.theta >= 177);
  const sigOk = state.polOn && Math.abs(state.theta - 90) <= 3;
  if (fieldOk && piOk) seen.pi = true;
  if (fieldOk && sigOk) seen.sigma = true;

  $$('[data-step2]').forEach((el) => {
    const i = Number(el.dataset.step2);
    const ok = i === 1 ? fieldOk : i === 2 ? seen.pi : seen.sigma;
    el.classList.toggle('is-done', ok);
  });

  setT('sp-B2', fmt(B, 3));
  setT('sp-L', fmt(L, 1));
  setT('sp-dnu', fmt(dNu, 2));
  setT('sp-span', fmt(span, 1));
  setT('sp-frac', fmt((span / fsr) * 100, 1));
  setT('sp-vis', vis === 9 ? '9 条（π+σ）' : vis === 3 ? '3 条 π' : vis === 6 ? '6 条 σ' : `${vis} 条`);
  setT('sp-1', fieldOk ? '✓ 已到位' : `✗ ${fmt(B, 2)} T`);
  setT('sp-2', seen.pi ? '✓ 已观察' : '—');
  setT('sp-3', seen.sigma ? '✓ 已观察' : '—');
  setT('sp-pi', fmt(Math.cos((state.theta * Math.PI) / 180) ** 2, 3));
  setT('sp-sig', fmt(Math.sin((state.theta * Math.PI) / 180) ** 2, 3));

  setJudge('field',
    fieldOk ? `B = ${fmt(B, 2)} T ✓` : `B = ${fmt(B, 2)} T —— 继续升电流`,
    fieldOk ? 'ok' : '');

  const done = [fieldOk, seen.pi, seen.sigma].filter(Boolean).length;
  const allDone = done === 3;

  let hint = 'B 太小，还没分裂';
  let hintOk = false;
  if (fieldOk && !state.polOn) { hint = '9 条分裂线 ✓ 把偏振片升进光路试试'; hintOk = true; }
  else if (piOk) { hint = 'π 成分：只剩中间 3 条'; hintOk = true; }
  else if (sigOk) { hint = 'σ 成分：只剩两侧 6 条'; hintOk = true; }
  else if (state.polOn) { hint = `θ = ${fmt(state.theta, 0)}°：π、σ 各占 cos²θ / sin²θ`; hintOk = fieldOk; }

  return {
    field: {
      B, theta: state.theta, polOn: state.polOn, wedge: state.wedge,
      cx: a.cx, cy: a.cy, smear: focusSmear(state.focus),
      showReticle: true, showCenterCircle: false, showCenter: false,
      hint, hintOk,
      badge: fieldOk ? `${vis} 成分` : '未加场',
      target: null, marks: [],
    },
    spec: { lines, B, polOn: state.polOn, theta: state.theta },
    badge: fieldOk ? `${vis} 成分` : '未加场',
    state: allDone ? '观察完成' : fieldOk ? '已加场' : '未加场',
    hud: [
      { label: '磁感应强度 B', value: fmt(B, 2), unit: 'T', cls: 'accent' },
      { label: '相邻线间距 L/2', value: fmt(dNu, 1), unit: 'm⁻¹' },
      { label: '可见成分', value: `${vis}`, unit: '条', cls: vis === 9 ? 'mint' : 'amber' },
      { label: '偏振角 θ', value: state.polOn ? fmt(state.theta, 0) : '—', unit: state.polOn ? '°' : '' },
      { label: '占 FSR', value: fmt((span / fsr) * 100, 0), unit: '%' },
    ],
  };
}

// ═══════════════════════════════════════════ 实验 03：测量
const rowsOf = () => [...rec.lines.entries()]
  .filter(([, s]) => Number.isFinite(s.L) && Number.isFinite(s.R))
  .map(([j, s]) => ({ j, xL: s.L, xR: s.R, D: Math.abs(s.R - s.L) }))
  .sort((a, b) => a.j - b.j);

/** 下一个待测的点：j 从 −4 到 +4，每条先左缘后右缘 */
function currentTarget() {
  const n = rec.level;
  const B = rec.B ?? stateB();
  for (let j = -4; j <= 4; j++) {
    const s = rec.lines.get(j);
    for (const side of ['L', 'R']) {
      if (!s || !Number.isFinite(s[side])) {
        const d = diaAt(n, j, B);
        if (!Number.isFinite(d)) continue;
        return { j, side, r: d / 2, x: (side === 'L' ? -1 : 1) * d / 2 };
      }
    }
  }
  return null;
}

/** 模拟 CCD 的峰位拟合：真值 + ±readJitter 的残差，量化到 0.001 mm */
const readPeak = (r) => readX(r + (Math.random() * 2 - 1) * INSTR.readJitter);

function computeMeasure() {
  const B = rec.B ?? stateB();
  const t = currentTarget();
  const rows = rowsOf();
  const a = alignment(state);

  setT('m-target', t ? `j = ${t.j > 0 ? '+' : ''}${t.j} · ${t.side === 'L' ? '左缘' : '右缘'}` : '已测完 9 条');
  setT('m-r', t ? fmt(t.r, 3) : '—');
  setT('m-progress', `${rows.length} / 9`);
  setT('m-B', Number.isFinite(rec.B) ? fmt(rec.B, 3) : fmt(B, 3));
  setT('x', t ? `${t.side === 'L' ? '−' : '+'}${fmt(t.r, 3)}` : '—');
  setT('ro-r', t ? fmt(t.r, 3) : '—');
  setT('ro-j', t ? `${t.j > 0 ? '+' : ''}${t.j}` : '—');

  // 磁场漂移告警（★ 数据条件在记录首点时冻结）：要拿**当前**磁场跟快照比，
  // 不能拿 B（rec.B ?? stateB()）比，那样永远是 0 差
  const nowB = stateB();
  const drift = Number.isFinite(rec.B) && Math.abs(nowB - rec.B) > 0.02;

  let judge;
  let kind = '';
  if (!rows.length) {
    judge = t
      ? `先测 <b>j = ${t.j}</b> 的${t.side === 'L' ? '左' : '右'}缘 —— 视场里那个琥珀小圈`
      : '9 条线都已测完';
  } else if (drift) {
    judge = `⚠ 磁场已从 ${fmt(rec.B, 2)} T 变成 ${fmt(nowB, 2)} T，与记录时不一致 —— 请调回去或清空重测`;
    kind = 'bad';
  } else if (t) {
    judge = `已记 ${rows.length} 条 → 下一个 <b>j = ${t.j}</b> ${t.side === 'L' ? '左' : '右'}缘`;
    kind = 'ok';
  } else {
    judge = '9 条线测完 ✓ 去「数据」页看 e/m';
    kind = 'ok';
  }
  setJudge('measure', judge, kind);

  setJudge('foot',
    t ? `点视场里的琥珀圈 · r = ${fmt(t.r, 3)} mm` : '9 条已测完',
    t ? '' : 'ok');

  const marks = [];
  for (const r of rows) { marks.push(r.xL, r.xR); }

  return {
    field: {
      B, theta: 0, polOn: false, wedge: state.wedge,
      cx: a.cx, cy: a.cy, smear: focusSmear(state.focus),
      showReticle: true, showCenterCircle: false, showCenter: false,
      hint: t ? `测 j = ${t.j} 的${t.side === 'L' ? '左' : '右'}缘 · r = ${fmt(t.r, 2)} mm` : '9 条已测完 ✓',
      hintOk: !!t,
      badge: `${rows.length}/9`,
      target: t ? { x: t.side === 'L' ? -t.r : t.r, j: t.j } : null,
      marks,
    },
    spec: { lines: lineSet(B, { polOn: false, theta: 0 }), B, polOn: false, theta: 0 },
    badge: `${rows.length}/9 条`,
    state: rows.length === 9 ? '已测完' : `已测 ${rows.length} 条`,
    hud: [
      { label: '当前条号 j', value: t ? `${t.j > 0 ? '+' : ''}${t.j}` : '—', cls: 'amber' },
      { label: '峰半径 r', value: t ? fmt(t.r, 3) : '—', unit: 'mm', cls: 'accent' },
      { label: '已测', value: `${rows.length}`, unit: '/ 9' },
      { label: '测量磁场', value: fmt(B, 2), unit: 'T' },
      { label: '级次', value: `第 ${rec.level} 级` },
    ],
  };
}

// ═══════════════════════════════════════════ 结果区（与子实验解耦，每次都刷）
function renderResults() {
  const rows = rowsOf();
  const B = rec.B ?? stateB();
  const has = rows.length >= 3 && B > 0.05;
  const res = has ? analyze(rows, B) : { slope: NaN, dNu: NaN, em: NaN, err: NaN, r2: NaN };
  const okFit = has && Number.isFinite(res.em);

  if (okFit) {
    const txt = `${fmtEm(res.em)} ×10¹¹`;
    for (const sel of ['EM', 'EM2']) {
      const el = $(`[data-result="${sel}"]`);
      if (el) el.textContent = txt;
    }
    const sub = `与公认值差 ${fmt(Math.abs(res.err) * 100, 2)} %`
      + (Math.abs(res.err) < 0.03 ? ' · 数据自洽' : '');
    for (const sel of ['EM-sub', 'EM2-sub']) {
      const el = $(`[data-result="${sel}"]`);
      if (el) el.textContent = sub;
    }
    for (const p of ['c', 'r']) {
      setT(`${p}-slope`, fmt(res.slope, 4));
      setT(`${p}-dnu`, fmt(res.dNu, 2));
      setT(`${p}-r2`, Number.isFinite(res.r2) ? res.r2.toFixed(5) : '—');
      setT(`${p}-err`, fmt(res.err * 100, 3));
      setT(`${p}-true`, '1.759 ×10¹¹');
    }
    setT('c-true', '1.759 ×10¹¹');
    setJudge('compute',
      `e/m = <b>${fmtEm(res.em)}×10¹¹</b> C/kg，r² = ${res.r2.toFixed(5)}`
      + (res.r2 > 0.9999 ? ' ✓ 线性很好' : '（点偏离直线，检查是否有线认错）'),
      res.r2 > 0.9999 ? 'ok' : '');
  } else {
    for (const sel of ['EM', 'EM2']) {
      const el = $(`[data-result="${sel}"]`);
      if (el) el.textContent = '—';
    }
    const el = $('[data-result="EM-sub"]');
    if (el) el.textContent = `还差 ${Math.max(0, 3 - rows.length)} 条线`;
    const el2 = $('[data-result="EM2-sub"]');
    if (el2) el2.textContent = '至少 3 条才能拟合';
    for (const p of ['c', 'r']) {
      for (const f of ['slope', 'dnu', 'r2', 'err']) setT(`${p}-${f}`, '—');
      setT(`${p}-true`, '1.759 ×10¹¹');
    }
    setJudge('compute', rows.length ? `还差 ${Math.max(0, 3 - rows.length)} 条线` : '等待数据', '');
  }
  renderDeriv(res, okFit, rows, B);
  return { res, okFit };
}

// ═══════════════════════════════════════════ 求解过程（一步一行把数代进去）
/**
 * 把"直径 D → e/m"整条链摊开写给学生看：每一步先给公式，再给带单位的代入值。
 * 数值全部从这里现算，不写死；同一组 data-t 钩子数据页 / 测量页共用。
 */
function renderDeriv(res, okFit, rows, B) {
  const badge = $('[data-deriv-badge]');
  if (!okFit) {
    setT('dv-1', `已记 <b>${rows.length}</b> / 9 条 —— 至少 3 条才能拟合`);
    for (const k of ['dv-2', 'dv-3', 'dv-4']) setT(k, '—');
    if (badge) badge.textContent = '等待数据';
    return;
  }
  const nuMM = NU0 / 1e3;                       // 波数换成 mm⁻¹，好和 mm 的直径配套
  setT('dv-1',
    `s = <b>${fmt(res.slope, 4)}</b> mm²/条　a = ${fmt(res.intercept, 2)} mm²`
    + `<br>r² = ${res.r2.toFixed(5)}　（用到 ${rows.length} 个点）`);
  setT('dv-2',
    `= ${fmt(nuMM, 1)} × ${fmt(res.slope, 4)} / (8 × ${INSTR.fMM}²)`
    + `<br>= ${fmt(res.dNu / 1e3, 5)} mm⁻¹ = <b>${fmt(res.dNu, 2)}</b> m⁻¹`);
  setT('dv-3',
    `= 8π × 2.998×10⁸ × ${fmt(res.dNu, 2)} / ${fmt(B, 3)}`
    + `<br>= <b>${fmtEm(res.em)} ×10¹¹</b> C/kg`);
  const sgn = res.err >= 0 ? '+' : '−';
  setT('dv-4',
    `公认 1.75882×10¹¹ C/kg → 相对误差 <b>${sgn}${fmt(Math.abs(res.err) * 100, 2)} %</b>`
    + `<br>r² = ${res.r2.toFixed(5)} → 9 个点落在同一条直线上`);
  if (badge) badge.textContent = `B = ${fmt(B, 3)} T`;
}

// ═══════════════════════════════════════════ 统一刷新
function recompute() {
  const B = stateB();
  // 03 测 e/m 要 9 条线全在 → 偏振片必须移出光路（不管从哪条路进来的）
  if (state.exp === 'measure' && state.polOn) {
    state.polOn = false;
    $('[data-toggle="polOn"]')?.classList.remove('is-on');
  }
  bench.setState({
    current: state.exp === 'adjust' ? 0 : state.current,
    lampOn: state.lampOn,
    showBeam: state.showBeam,
    showField: state.showField,
    ax: state.ax, ay: state.ay, focus: state.focus,
    polOn: state.polOn, theta: state.theta,
  });

  const out = state.exp === 'adjust' ? computeAdjust()
    : state.exp === 'split' ? computeSplit()
      : computeMeasure();

  view.setState(out.field);
  spec.setState(out.spec);

  renderHud(out.hud);
  const tagEl = $('[data-hud-tag]');
  if (tagEl) tagEl.textContent = EXP_META[state.exp].title;
  const stEl = $('[data-hud-state]');
  if (stEl) stEl.textContent = out.state;
  const badgeEl = $('[data-fringe-badge]');
  if (badgeEl) badgeEl.textContent = out.badge;

  // 右下浮窗：01/02 显示分裂谱线，03 显示 D²–j 拟合
  const isFit = state.exp === 'measure';
  $('.profile-inset')?.classList.toggle('is-fit', isFit);
  $('[data-plot-title]').textContent = isFit ? 'D² – j 拟合' : '分裂谱线';
  const { res } = renderResults();
  if (isFit) {
    fitPlot.setState({ rows: rowsOf(), slope: res.slope, intercept: res.intercept, r2: res.r2 });
    $('[data-profile-badge]').textContent = Number.isFinite(res.em)
      ? `${fmtEm(res.em)}×10¹¹` : '—';
  } else {
    $('[data-profile-badge]').textContent = state.exp === 'split'
      ? (B > 0.02 ? `B = ${fmt(B, 2)} T` : 'B = 0')
      : `${levelsInField(0).length} 级`;
  }

  $$('[data-level]').forEach((b) => b.classList.toggle('is-active', Number(b.dataset.level) === rec.level));
  renderTable();
}

// ═══════════════════════════════════════════ 表格
function renderTable() {
  const rows = rowsOf();
  const body = $('[data-line-table]');
  if (body) {
    body.innerHTML = rows.length
      ? rows.map((r) => `
        <tr class="${currentTarget()?.j === r.j ? 'is-current' : ''}">
          <td>${r.j > 0 ? '+' : ''}${r.j}</td>
          <td class="mono">${fmt(r.xL, 3)}</td>
          <td class="mono">${fmt(r.xR, 3)}</td>
          <td class="mono"><b>${fmt(r.D, 4)}</b></td>
          <td class="mono">${fmt(r.D * r.D, 4)}</td>
        </tr>`).join('')
      : '<tr><td colspan="5" class="empty">还没有记录 —— 到「03 测量」点视场里的琥珀色小圈</td></tr>';
  }
  const badge = $('[data-rows-badge]');
  if (badge) badge.textContent = `${rows.length} / 9`;
}

// ═══════════════════════════════════════════ 交互：切实验
/** 底部 CCD 读数只属于 03（x / r / j / 条号 只有 computeMeasure() 会写）。
 *  留到 01/02 会显示一排 "—"，或从 03 切回来时残留"9 条已测完"。 */
function syncFootMeasure() {
  const fm = $('[data-foot-measure]');
  if (fm) fm.hidden = state.exp !== 'measure';
}

function setExp(name) {
  if (!EXP_META[name]) return;
  const prev = state.exp;
  state.exp = name;

  if (prev === 'adjust' && name !== 'adjust') {
    adjustBackup = { ax: state.ax, ay: state.ay, wedge: state.wedge, focus: state.focus };
    Object.assign(state, ADJUST_OK);          // 进 02/03 视为"仪器已调好"
  }
  if (prev !== 'adjust' && name === 'adjust') {
    Object.assign(state, adjustBackup || { ...ADJUST_INIT });
  }
  // 偏振片只属于 02：回到 01/03 时自动移出光路（测量要 9 条线全在）
  if (name !== 'split' && state.polOn) {
    state.polOn = false;
    $('[data-toggle="polOn"]')?.classList.remove('is-on');
  }

  $$('.exp-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.exp === name));
  $$('[data-exp-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.expPane === name));
  $('[data-ctrl-title]').textContent = EXP_META[name].ctrl;

  // ★ 底部 CCD 读数只属于 03：x / r / j / 条号 只有 computeMeasure() 会写，
  //   留在 01/02 会显示一排 "—"，或从 03 切回来时残留"9 条已测完"。
  syncFootMeasure();

  syncSliders();
  bench.setView(EXP_META[name].view);
  setTab(name === 'measure' ? 'measure' : 'data');
  markViewChip(EXP_META[name].view);
  recompute();
  flash(`已切换到「${EXP_META[name].title.replace(/^实验 \d+ · /, '')}」`, 'ok', 1200);
}

// ═══════════════════════════════════════════ 控件：滑杆
const SLIDER_KEYS = ['ax', 'ay', 'wedge', 'focus', 'current', 'theta'];

function syncSliders() {
  for (const key of SLIDER_KEYS) {
    const el = $(`[data-slider="${key}"]`);
    if (el) el.value = String(state[key]);
    const v = $(`[data-val="${key}"]`);
    if (v) v.textContent = key === 'current' ? fmt(state[key], 1)
      : key === 'theta' ? fmt(state[key], 0)
        : key === 'wedge' ? fmt(state[key], 1)
          : fmt(state[key], 2);
  }
}

function bindSliders() {
  for (const key of SLIDER_KEYS) {
    const el = $(`[data-slider="${key}"]`);
    if (!el) continue;
    enhanceRange(el);
    const apply = (v) => {
      state[key] = Number(v);
      syncSliders();
      recompute();
    };
    el.addEventListener('input', () => apply(el.value));
    const row = el.closest('.fine-row');
    if (row) {
      $$('.step-btn', row).forEach((b) => {
        const dir = Number(b.dataset.stepDir);
        bindStepper(b, () => {
          const step = Number(el.step) || 0.01;
          const v = clamp(Number(el.value) + dir * step, Number(el.min), Number(el.max));
          el.value = String(v);
          apply(v);
        }, dir);
      });
    }
  }
}

// ═══════════════════════════════════════════ 交互：测量
function recordPeak(rr, side) {
  const t = currentTarget();
  if (!t) { flash('9 条线都测完了', 'ok'); return; }
  if (Math.abs(rr - t.r) > 0.30) {
    flash(`没点准：目标峰在 r = ${fmt(t.r, 3)} mm`, 'off', 2400);
    return;
  }
  if (side !== t.side) {
    flash(`这一步要测${t.side === 'L' ? '左' : '右'}缘`, 'off', 2000);
    return;
  }
  if (!Number.isFinite(rec.B)) rec.B = stateB();      // ★ 冻结磁场

  const r = readPeak(t.r);
  if (!rec.lines.has(t.j)) rec.lines.set(t.j, { L: null, R: null });
  const slot = rec.lines.get(t.j);
  slot[t.side] = side === 'L' ? -r : r;

  recompute();
  const both = Number.isFinite(slot.L) && Number.isFinite(slot.R);
  if (both) flash(`j = ${t.j} 完成：D = ${fmt(Math.abs(slot.R - slot.L), 4)} mm`, 'ok', 2000);
  else flash(`已记 ${t.side === 'L' ? '左' : '右'}缘 x = ${side === 'L' ? '−' : '+'}${fmt(r, 3)} mm`, 'ok', 1600);
}

function onFieldClick(e) {
  if (state.exp !== 'measure') return;
  if ($('.fringe-inset')?.classList.contains('is-wide')) return;   // 放大态下的点击交给"还原"
  const c = e.currentTarget;
  const rect = c.getBoundingClientRect();
  const pxMM = (Math.min(view.w, view.h) * 0.49) / INSTR.fieldR;
  const ux = (e.clientX - rect.left - view.w / 2) / pxMM;
  const uy = -(e.clientY - rect.top - view.h / 2) / pxMM;
  const rr = Math.hypot(ux, uy);
  if (rr < 0.3) { flash('请点在圆环上（左端或右端）', 'off'); return; }
  if (Math.abs(ux) < 0.25 * rr) { flash('请点圆环的左端或右端，不要点顶部', 'off', 2200); return; }
  recordPeak(rr, ux < 0 ? 'L' : 'R');
}

/** 是否还剩任何一条读数（撤销到空就要解除磁场快照） */
const hasAnyReading = () => [...rec.lines.values()].some((s) => Number.isFinite(s.L) || Number.isFinite(s.R));

function undoPeak() {
  // 找最后一个"有读数"的点（j 从大到小，先 R 后 L）
  for (let j = 4; j >= -4; j--) {
    const s = rec.lines.get(j);
    if (!s) continue;
    if (Number.isFinite(s.R)) {
      s.R = null;
      if (!hasAnyReading()) rec.B = null;      // ★ 撤销到空 → 解除条件快照
      recompute(); flash(`已撤销 j = ${j} 的右缘读数`, 'ok', 1500); return;
    }
    if (Number.isFinite(s.L)) {
      s.L = null;
      if (!hasAnyReading()) rec.B = null;
      recompute(); flash(`已撤销 j = ${j} 的左缘读数`, 'ok', 1500); return;
    }
  }
  flash('还没有读数可撤销', 'off');
}

function clearAll() {
  rec.lines.clear();
  rec.B = null;
  recompute();
  flash('已清空全部测量数据', 'ok', 1600);
}

/** 自动对峰：把 9 条线一次性测完（真实实验里这就是 CCD 软件的批量找峰） */
function autoMeasure() {
  const n = rec.level;
  const B = stateB();
  if (B < 0.05) { flash('还没有加磁场，分裂线重合在一起', 'off', 2400); return; }
  if (!Number.isFinite(rec.B)) rec.B = B;
  for (let j = -4; j <= 4; j++) {
    const d = diaAt(n, j, rec.B);
    if (!Number.isFinite(d)) continue;
    const r = d / 2;
    rec.lines.set(j, { L: -readPeak(r), R: readPeak(r) });
  }
  recompute();
  flash('已自动拟合 9 条线', 'ok', 2000);
}

// ═══════════════════════════════════════════ 视角 / 浮窗
function markViewChip(name) {
  $$('[data-view]').forEach((b) => b.classList.toggle('is-active', b.dataset.view === name));
}

function setView(name) {
  bench.setView(name);
  markViewChip(name);
  // 特写视角收起浮窗；但「偏振片」视角要留着视场 —— 转偏振片时最该看的就是条纹怎么变
  const close = name === 'magnet' || name === 'cam';
  const fi = $('.fringe-inset');
  const pi = $('.profile-inset');
  if (!fi?.classList.contains('is-wide')) fi?.classList.toggle('is-folded', close);
  pi?.classList.toggle('is-folded', close);
  $$('[data-fold]').forEach((b) => {
    const box = b.closest('.fringe-inset, .profile-inset');
    b.textContent = box?.classList.contains('is-folded') ? '▸' : '▾';
  });
}

function setTab(name) {
  $$('[data-tab]').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === name));
  $$('[data-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.pane === name));
}

// ═══════════════════════════════════════════ 视场放大
function bindFringeZoom() {
  const box = $('.fringe-inset');
  const btn = $('[data-zoom="fringe"]');
  const foldBtn = $('[data-fold="fringe"]');
  if (!box || !btn) return;

  const isWide = () => box.classList.contains('is-wide');
  const apply = (on) => {
    box.classList.toggle('is-wide', on);
    box.parentElement?.classList.toggle('is-loupe', on);
    if (on && box.classList.contains('is-folded')) {
      box.classList.remove('is-folded');
      if (foldBtn) foldBtn.textContent = '▾';
    }
    btn.textContent = on ? '还原' : '放大';
    btn.setAttribute('aria-pressed', String(on));
    requestAnimationFrame(() => view.resize());
  };
  btn.addEventListener('click', () => apply(!isWide()));
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !isWide()) return;
    if (!$('[data-help]')?.hidden) return;
    apply(false);
  });
}

// ═══════════════════════════════════════════ 主题
function applyTheme(name) {
  applyTokens(name);
  document.documentElement.dataset.theme = name;
  bench.applyTheme();
  view.draw();
  spec.draw();
  fitPlot.draw();
  const btn = $('[data-toggle-theme]');
  if (btn) btn.textContent = name === 'light' ? '深色主题' : '浅色主题';
  saveTheme(name);
}

// ═══════════════════════════════════════════ 启动
function boot() {
  $$('.exp-btn').forEach((b) => b.addEventListener('click', () => setExp(b.dataset.exp)));
  $$('[data-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  $$('[data-view]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));

  const toggles = {
    showBeam: (on) => { state.showBeam = on; recompute(); },
    lampOn: (on) => { state.lampOn = on; recompute(); },
    showField: (on) => { state.showField = on; recompute(); },
    showGrid: (on) => { state.showGrid = on; bench.grid.visible = on; },
    polOn: (on) => { state.polOn = on; recompute(); },
  };
  $$('[data-toggle]').forEach((b) => {
    b.addEventListener('click', () => {
      const on = !b.classList.contains('is-on');
      b.classList.toggle('is-on', on);
      toggles[b.dataset.toggle]?.(on);
    });
  });

  bindSliders();

  $$('[data-level]').forEach((b) => {
    b.addEventListener('click', () => {
      const n = Number(b.dataset.level);
      if (n === rec.level) return;
      rec.level = n;
      rec.lines.clear();
      rec.B = null;
      recompute();
      flash(`已切到第 ${n} 级，测量数据已清空`, 'ok', 1800);
    });
  });

  $('[data-action="record"]')?.addEventListener('click', () => {
    const t = currentTarget();
    if (!t) { flash('9 条线都测完了', 'ok'); return; }
    recordPeak(t.r, t.side);
  });
  $('[data-action="undo"]')?.addEventListener('click', undoPeak);
  $('[data-action="clear"]')?.addEventListener('click', clearAll);
  $('[data-action="auto"]')?.addEventListener('click', autoMeasure);
  $('[data-action="pol-par"]')?.addEventListener('click', () => {
    state.polOn = true;
    state.theta = 0;
    $('[data-toggle="polOn"]')?.classList.add('is-on');
    syncSliders();
    recompute();
  });
  $('[data-action="pol-perp"]')?.addEventListener('click', () => {
    state.polOn = true;
    state.theta = 90;
    $('[data-toggle="polOn"]')?.classList.add('is-on');
    syncSliders();
    recompute();
  });

  // 视场点击：03 用来测峰，其它实验不用
  $('[data-fringe-view]')?.addEventListener('click', onFieldClick);

  $$('[data-fold]').forEach((b) => {
    b.addEventListener('click', () => {
      const box = b.closest('.fringe-inset, .profile-inset');
      const folded = box?.classList.toggle('is-folded');
      b.textContent = box?.classList.contains('is-folded') ? '▸' : '▾';
      if (box && !folded) {
        requestAnimationFrame(() => {
          if (box.classList.contains('fringe-inset')) view.resize();
          else { spec.resize(); fitPlot.resize(); }
        });
      }
    });
  });

  bindFringeZoom();

  applyTheme(savedTheme());
  $('[data-toggle-theme]').addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
  });

  // 开场说明弹窗：一个入口管开、三个出口管关（按钮 / 背板 / Esc）
  const help = $('[data-help]');
  const openHelp = () => {
    if (!help) return;
    help.hidden = false;
    $('[data-help-close]')?.focus();
  };
  const closeHelp = () => { if (help) help.hidden = true; };
  $('[data-toggle-help]')?.addEventListener('click', openHelp);
  $('[data-help-close]')?.addEventListener('click', closeHelp);
  help?.addEventListener('click', (e) => { if (e.target === help) closeHelp(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && help && !help.hidden) closeHelp();
  });

  const onResize = () => {
    bench.resize();
    view.resize();
    spec.resize();
    fitPlot.resize();
  };
  window.addEventListener('resize', onResize);
  setTimeout(onResize, 90);

  syncSliders();
  recompute();
  setTab('data');

  // 深链接：?exp=adjust|split|measure（方便分享具体步骤，也方便探针）
  // ★ 必须放在 setTab('data') 之后 —— 否则 03 会被这一句把"测量"页签顶回"数据"
  const qexp = new URLSearchParams(location.search).get('exp');
  if (qexp && EXP_META[qexp] && qexp !== state.exp) setExp(qexp);
  syncFootMeasure();          // 不带 ?exp= 时 setExp 没被调用 → 这里补一次

  if (!location.search.includes('skipintro')) {
    setTimeout(openHelp, 260);
  }
}

// 探针用的调试句柄
window.__zm = {
  get state() { return state; },
  get rec() { return rec; },
  get seen() { return seen; },
  get bench() { return bench; },
  get view() { return view; },
  get theme() { return theme; },
  recompute, setExp, setView, applyTheme, setTab,
  rowsOf, currentTarget, recordPeak, autoMeasure, clearAll,
  analyze: () => analyze(rowsOf(), rec.B ?? stateB()),
  diaAt, deltaAt, lineSet, peaksOf, levelsInField, larmor,
  INSTR, CONST,
};

boot();
