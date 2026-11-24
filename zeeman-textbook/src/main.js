/**
 * 塞曼效应（教材版 · 测微目镜法）—— 主控制器
 * 串联：物理引擎 → 三维装置 → 测微目镜视场 / 分裂谱线 / 能级图 → 四个子实验
 *
 * 四个子实验（对应教材【实验内容】的 6 步 + 附录的数据处理）
 *   01 调节与观察：汞灯不进磁场 —— 调环心居中、最亮处在中央、圆环清晰
 *   02 观察分裂：沿导轨推入永磁铁 → 每级裂成 9 条；偏振片 0° 看 π、90° 看 σ
 *   03 测圆环直径：螺旋测微器压左右垂直切线 → 表1（π）/ 表2（σ）
 *   04 数据处理：读数齐了自动演算 —— 分母 Δ → 四组 dv → 四个 M₂g₂−M₁g₁，逐条列代入过程
 */

import {
  INSTR, clamp, fmt,
  larmor, LARMOR_K, lineSet, diaAt,
  alignment, focusSmear, finesseAt, levelsInField,
  readX, ringDia, RING_DEF, MODE_NAME, SIGMA_GROUPS,
  dvPi, dvSigma, gmFromDv, mean, relTo, orderSpan,
} from './core/zeeman.js';
import { ZeemanBench } from './scene/bench.js';
import { FPView, SpectrumPlot, LevelPlot } from './ui/fpView.js';
import { theme, applyTokens, savedTheme, saveTheme } from './ui/theme.js';
import { enhanceRange, bindStepper } from './ui/finetune.js';

// ═══════════════════════════════════════════ 状态
const state = {
  exp: 'adjust',
  ax: 0.55,            // 标准具左右旋钮（水平倾角）/ °，决定环心横坐标
  ay: -0.38,           // 标准具俯仰旋钮（竖直倾角）/ °，决定环心纵坐标
  litX: 1.7,           // 聚光镜偏心 / mm（决定"最亮处"）
  focus: 1.6,          // 成像物镜与标准具的距离没调好 / mm
  magnetIn: false,     // 永磁铁是否推到位（汞灯在磁场里）
  polOn: false,        // 偏振片是否在光路里
  theta: 0,            // 偏振片刻线与 B 的夹角 / °（教材：0° 看 π、90° 看 σ）
  lampOn: true,
  showBeam: true,
  showField: true,
  showGrid: true,
};
const ADJUST_INIT = { ax: 0.55, ay: -0.38, litX: 1.7, focus: 1.6 };
const ADJUST_OK = { ax: 0, ay: 0, litX: 0, focus: 0 };
let adjustBackup = null;

/** 03 的记录：每道环一条 { L, R }；key = mode:level:id */
const rec = {
  rings: new Map(),
  B: null,             // 记录首点时冻结的磁感应强度
  hand: 0,             // 螺旋测微器读数 / mm（= 手轮刻度）
  pos: 0,              // 叉丝实际位置 / mm（有回程差时与 hand 不等）
  dir: 0,              // 上一次移动方向
  slack: 0,            // 尚未吃掉的回程差 / mm
};

/** 02 的观察记录 */
const seen = { pi: false, sigma: false };

const EXP_META = {
  adjust: { title: '实验 01 · 调节与观察', ctrl: '调节操作台', view: 'iso' },
  split: { title: '实验 02 · 观察分裂', ctrl: '磁场与偏振操作台', view: 'iso' },
  measure: { title: '实验 03 · 测圆环直径', ctrl: '测量操作台', view: 'iso' },
  process: { title: '实验 04 · 数据处理', ctrl: '数据处理台', view: 'iso' },
};

// ═══════════════════════════════════════════ DOM
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

const bench = new ZeemanBench($('#stage'));
const view = new FPView($('[data-fringe-view]'));
const spec = new SpectrumPlot($('[data-profile-view]'));
const level = new LevelPlot($('[data-level-view]'));

// ═══════════════════════════════════════════ 小工具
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

/** 当前汞灯处的磁感应强度：磁铁推到位才有场 */
const stateB = () => (state.magnetIn ? INSTR.B0 : 0);

// ═══════════════════════════════════════════ 实验 01：调节与观察
function computeAdjust() {
  const a = alignment(state);
  const lv = levelsInField(0);
  const d1 = diaAt(1, 0, 0);
  const d2 = diaAt(2, 0, 0);
  const dF = d2 * d2 - d1 * d1;
  const fsr = 1 / (2 * INSTR.dMM * 1e-3);
  const fine = finesseAt(0);

  let hint = '已调好：环心居中、最亮处在中央、圆环清晰 ✓';
  let hintOk = true;
  if (!a.osetOk) { hint = `环心偏 ${fmt(a.offset, 2)} mm —— 转标准具的俯仰 / 左右旋钮`; hintOk = false; }
  else if (!a.litOk) { hint = `最亮处偏 ${fmt(a.lit, 2)} mm —— 调聚光镜的上下左右`; hintOk = false; }
  else if (!a.focusOk) { hint = `圆环发虚（离焦 ${fmt(Math.abs(state.focus), 2)} mm）—— 调物镜与标准具的距离`; hintOk = false; }

  $$('[data-step]').forEach((el) => {
    const i = Number(el.dataset.step);
    const ok = i === 1 ? a.osetOk : i === 2 ? a.litOk : a.focusOk;
    el.classList.toggle('is-done', ok);
  });

  setT('adj-1', a.osetOk ? '✓ 居中' : `✗ 偏 ${fmt(a.offset, 2)} mm`);
  setT('adj-2', a.litOk ? '✓ 在中央' : `✗ 偏 ${fmt(a.lit, 2)} mm`);
  setT('adj-3', a.focusOk ? '✓ 清晰' : `✗ ${fmt(Math.abs(state.focus), 2)} mm`);
  setT('adj-fine', fmt(fine, 1));
  setT('adj-off', `${fmt(a.offset, 2)} mm`);
  setT('adj-off2', fmt(a.offset, 2));
  setT('adj-lit', fmt(a.lit, 2));
  setT('adj-n', `${lv.length}`);
  setT('adj-d1', fmt(d1, 3));
  setT('adj-df', fmt(dF, 2));
  setT('adj-fsr', fmt(fsr, 0));
  setT('adj-d', fmt(INSTR.dMM, 3));

  setJudge('align',
    a.all ? '调节完成 ✓ <b>可以推入永磁铁了</b>' : `还差 ${3 - a.done} 步：${hint}`,
    a.all ? 'ok' : '');

  return {
    field: {
      B: 0, theta: 0, polOn: false, wedge: 0,
      cx: a.cx, cy: a.cy, litX: state.litX, smear: focusSmear(state.focus),
      showReticle: true, showCenterCircle: true, showCenter: true,
      hint, hintOk,
      badge: `${lv.length} 级 · N=${fmt(fine, 0)}`,
      target: null, ring: null, cross: null, marks: [],
    },
    spec: { lines: lineSet(0), B: 0, polOn: false, theta: 0 },
    badge: `${lv.length} 级环`,
    state: a.all ? '已调好' : '未调好',
    hud: [
      { label: '环心偏移', value: fmt(a.offset, 2), unit: 'mm', cls: a.osetOk ? 'mint' : 'amber' },
      { label: '最亮处偏移', value: fmt(a.lit, 2), unit: 'mm', cls: a.litOk ? 'mint' : 'amber' },
      { label: '离焦', value: fmt(Math.abs(state.focus), 2), unit: 'mm', cls: a.focusOk ? 'mint' : '' },
      { label: '可见级次', value: `${lv.length}`, unit: '级' },
      { label: '细度 N', value: fmt(fine, 1) },
    ],
  };
}

// ═══════════════════════════════════════════ 实验 02：观察分裂
function computeSplit() {
  const B = stateB();
  const lines = lineSet(B, { polOn: state.polOn, theta: state.theta });
  const vis = lines.filter((l) => l.w > 0.05).length;
  const L = larmor(B);
  const dNu = L / 2;
  const span = L * 4;
  const fsr = 1 / (2 * INSTR.dMM * 1e-3);
  const a = alignment(state);

  const fieldOk = B >= 0.9;
  // 教材：偏振片刻线与标准具刻线对齐 0° 看 π、转 90° 看 σ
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
  setT('sp-vis', vis === 9 ? '9 条（π + σ）' : vis === 3 ? '3 条 π' : vis === 6 ? '6 条 σ' : `${vis} 条`);
  setT('sp-1', fieldOk ? '✓ 已到位' : '✗ 磁铁未推入');
  setT('sp-2', seen.pi ? '✓ 3 条 π' : '—');
  setT('sp-3', seen.sigma ? '✓ 6 条 σ' : '—');
  setT('sp-pi', fmt(Math.cos((state.theta * Math.PI) / 180) ** 2, 3));
  setT('sp-sig', fmt(Math.sin((state.theta * Math.PI) / 180) ** 2, 3));

  setJudge('field',
    fieldOk ? `B = ${fmt(B, 3)} T ✓` : '永磁铁还没推到位 —— 沿导轨把磁铁推到汞灯上',
    fieldOk ? 'ok' : '');

  const done = [fieldOk, seen.pi, seen.sigma].filter(Boolean).length;
  const allDone = done === 3;

  let hint = '磁铁没推入，圆环还没分裂';
  let hintOk = false;
  if (fieldOk && !state.polOn) { hint = '9 条分裂线 ✓ 把偏振片转进光路试试'; hintOk = true; }
  else if (piOk) { hint = '刻线 0°：只剩中间 3 条 π'; hintOk = true; }
  else if (sigOk) { hint = '刻线 90°：只剩两侧 6 条 σ'; hintOk = true; }
  else if (state.polOn) { hint = `刻线 ${fmt(state.theta, 0)}°：π、σ 各占 cos²θ / sin²θ`; hintOk = fieldOk; }

  return {
    field: {
      B, theta: state.theta, polOn: state.polOn, wedge: 0,
      cx: a.cx, cy: a.cy, litX: state.litX, smear: focusSmear(state.focus),
      showReticle: true, showCenterCircle: false, showCenter: false,
      hint, hintOk,
      badge: fieldOk ? `${vis} 条` : '未加场',
      target: null, ring: null, cross: null, marks: [],
    },
    spec: { lines, B, polOn: state.polOn, theta: state.theta },
    badge: fieldOk ? `${vis} 条` : '未加场',
    state: allDone ? '观察完成' : fieldOk ? '已加场' : '磁铁未推入',
    hud: [
      { label: '磁感应强度 B', value: fmt(B, 3), unit: 'T', cls: 'accent' },
      { label: '洛伦兹单位 L', value: fmt(L, 1), unit: 'm⁻¹' },
      { label: '相邻线间距 L/2', value: fmt(dNu, 1), unit: 'm⁻¹' },
      { label: '可见成分', value: `${vis}`, unit: '条', cls: vis === 9 ? 'mint' : 'amber' },
      { label: '偏振片刻线', value: state.polOn ? fmt(state.theta, 0) : '—', unit: state.polOn ? '°' : '' },
    ],
  };
}

// ═══════════════════════════════════════════ 实验 03：测圆环直径
/**
 * ★ 分裂后只测 2、3 级，1 级只测分裂前。
 *   ① dv 公式的分母是**相邻两级**的 D̄² 之差（k=2 要 2、3 级，k=3 借用 2、3 级），
 *      分裂后 1 级的读数一次都没进公式 —— 白测。
 *   ② 1 级分裂后根本压不准：σ 光 1 级的 A 圈半径只有 0.85 mm（贴在环心），
 *      D/E/F 三圈彼此只差 0.16 mm，而瞄准容差就是 0.12 mm。
 *   所以分裂后取 2、3 级（2 级圈间距 0.11~0.14 mm、半径 3.1~4.1 mm，是这套仪器的可用区）。
 */
const MEAS_LEVELS = [2, 3];          // 分裂后要测的级次
const QUEUE = (() => {
  const q = [];
  for (const k of INSTR.levels) q.push({ mode: 'pre', level: k, id: 'mid' });   // 分裂前 3 圈
  for (const k of MEAS_LEVELS) for (const d of RING_DEF.pi) q.push({ mode: 'pi', level: k, id: d.id });
  for (const k of MEAS_LEVELS) for (const d of RING_DEF.sig) q.push({ mode: 'sig', level: k, id: d.id });
  return q;
})();
const N_RING = QUEUE.length;
const N_READ = N_RING * 2;

const keyOf = (it) => `${it.mode}:${it.level}:${it.id}`;
const slotOf = (it) => rec.rings.get(keyOf(it));
const ringName = (it) => (it.mode === 'pre' ? '中圈' : RING_DEF[it.mode].find((d) => d.id === it.id).name);

/** 每种测量要求的仪器状态（教材：分裂前要把磁铁拉开；π 用 0°、σ 用 90°） */
const REQ = {
  pre: { magnetIn: false },
  pi: { magnetIn: true, theta: 0 },
  sig: { magnetIn: true, theta: 90 },
};

const stateOk = (mode) => {
  const r = REQ[mode];
  if (state.magnetIn !== r.magnetIn) return false;
  if (mode === 'pre') return true;
  if (!state.polOn) return false;
  return mode === 'pi'
    ? (state.theta <= 3 || state.theta >= 177)
    : Math.abs(state.theta - 90) <= 3;
};

/** 队列里第一个还没测完的（环 · 边） */
function currentItem() {
  for (const it of QUEUE) {
    const s = slotOf(it);
    for (const side of ['L', 'R']) {
      if (!s || !Number.isFinite(s[side])) return { ...it, side };
    }
  }
  return null;
}

/** 实测直径（左右读数之差）；没测完给 NaN */
const diaOf = (mode, lv, id) => {
  const s = rec.rings.get(`${mode}:${lv}:${id}`);
  if (!s || !Number.isFinite(s.L) || !Number.isFinite(s.R)) return NaN;
  return Math.abs(s.R - s.L);
};

/** 已记读数条数 */
const nRead = () => {
  let n = 0;
  for (const s of rec.rings.values()) {
    if (Number.isFinite(s.L)) n++;
    if (Number.isFinite(s.R)) n++;
  }
  return n;
};

/** 该压的那条切线（左/右）的理想位置 */
function idealX(it) {
  const B = it.mode === 'pre' ? 0 : INSTR.B0;
  const d = ringDia(it.mode, it.id, it.level, B);
  if (!Number.isFinite(d)) return null;
  const a = alignment(state);
  return { x: a.cx + (it.side === 'L' ? -d / 2 : d / 2), r: d / 2 };
}

/** 手轮 → 叉丝位置（含回程差） */
function setHand(v) {
  const nv = clamp(v, -INSTR.travel, INSTR.travel);
  const d = nv - rec.hand;
  if (Math.abs(d) < 1e-9) return;
  const sgn = Math.sign(d);
  if (rec.dir !== 0 && sgn !== rec.dir) rec.slack = INSTR.backlash;  // 换向 → 重新产生回程差
  rec.dir = sgn;
  let move = Math.abs(d);
  if (rec.slack > 0) {
    const eat = Math.min(move, rec.slack);
    rec.slack -= eat;
    move -= eat;
  }
  rec.hand = nv;
  rec.pos = clamp(rec.pos + sgn * move, -INSTR.travel, INSTR.travel);
}

function computeMeasure() {
  const B = rec.B ?? stateB();
  const it = currentItem();
  const a = alignment(state);
  const reads = nRead();
  const ringsDone = QUEUE.filter((q) => Number.isFinite(diaOf(q.mode, q.level, q.id))).length;

  const ok = it ? stateOk(it.mode) : true;
  const idl = it && ok ? idealX(it) : null;
  const near = idl ? Math.abs(rec.pos - idl.x) <= INSTR.aimTol : false;
  const backlashWarn = rec.slack > 0.005;

  // ── 面板文字
  if (it) {
    setT('m-target', `${it.level} 级 · ${MODE_NAME[it.mode]} · ${ringName(it)} · ${it.side === 'L' ? '左缘' : '右缘'}`);
    setT('m-ring', ringName(it));
    setT('m-level', `第 ${it.level} 级`);
    setT('m-side', it.side === 'L' ? '左缘' : '右缘');
    setT('m-x', idl ? fmt(idl.x, 2) : '—');
    setT('m-r', idl ? fmt(idl.r, 3) : '—');
    setT('m-mode', MODE_NAME[it.mode]);
  } else {
    for (const k of ['m-target', 'm-ring', 'm-level', 'm-side', 'm-x', 'm-r', 'm-mode']) setT(k, '已测完');
  }
  setT('m-progress', `${reads} / ${N_READ}`);
  setT('m-rings', `${ringsDone} / ${QUEUE.length}`);
  setT('m-B', Number.isFinite(rec.B) ? fmt(rec.B, 3) : fmt(INSTR.B0, 3));
  setT('x', `${rec.pos >= 0 ? '+' : '−'}${fmt(Math.abs(rec.pos), 2)}`);
  setT('hand', fmt(rec.hand, 2));
  setT('ro-r', idl ? fmt(idl.r, 3) : '—');
  setT('ro-ring', it ? ringName(it) : '—');
  setT('ro-level', it ? `${it.level} 级` : '—');
  setT('ro-side', it ? (it.side === 'L' ? '左缘' : '右缘') : '—');
  setT('slack', backlashWarn ? `回程差 ${fmt(rec.slack, 2)} mm 未吃掉` : '回程差已吃掉');

  // ── 判据
  // ★ 主句一行、做法单列一行（`.j-sub`）：原来把「要做什么」和「怎么做」揉成一句，
  //   面板只有 240 px 宽，必然折行，而且折点正好落在「：」和「——」上，看着很乱。
  let judge = `${N_READ} 个读数已全部记完 ✓<span class="j-sub">去「数据」页看 M₂g₂ − M₁g₁</span>`;
  let kind = 'ok';
  if (!it) { /* 保持 */ }
  else if (!ok) {
    if (it.mode === 'pre') judge = '现在要测<b>分裂前</b><span class="j-sub">沿导轨把永磁铁<b>拉开</b>，让汞灯离开磁场</span>';
    else if (it.mode === 'pi') judge = '现在要测 <b>π 光</b><span class="j-sub">永磁铁推到位，偏振片刻线对齐 <b>0°</b></span>';
    else judge = '现在要测 <b>σ 光</b><span class="j-sub">永磁铁推到位，偏振片刻线转到 <b>90°</b></span>';
    kind = 'bad';
  } else if (!near) {
    judge = `把叉丝移到${it.side === 'L' ? '左' : '右'}切线上`
      + `<span class="j-sub">手轮读数约 <b>${fmt(idl.x, 2).replace('-', '−')} mm</b></span>`;
  } else {
    judge = `压线 OK ✓<span class="j-sub">点「记${it.side === 'L' ? '左' : '右'}值」</span>`;
  }
  setJudge('measure', judge, kind);
  setJudge('foot',
    it ? `${it.level} 级 ${MODE_NAME[it.mode]} · ${it.side === 'L' ? '左' : '右'}缘` : `${N_READ} 个读数已记完`,
    it ? (near ? 'ok' : '') : 'ok');

  // ── 视场
  // ★ 只画「当前这一组」已记的读数：三组全测完是 N_READ 条，全画出来会把圆环糊成一片梳子
  const modeNow = it ? it.mode : null;
  const marks = [];
  for (const [key, s] of rec.rings) {
    if (modeNow && !key.startsWith(`${modeNow}:`)) continue;
    if (Number.isFinite(s.L)) marks.push(s.L);
    if (Number.isFinite(s.R)) marks.push(s.R);
  }
  const field = {
    B, theta: state.theta, polOn: state.polOn, wedge: 0,
    cx: a.cx, cy: a.cy, litX: state.litX, smear: focusSmear(state.focus),
    showReticle: true, showCenterCircle: false, showCenter: false,
    hint: it ? (ok ? `测${ringName(it)}的${it.side === 'L' ? '左' : '右'}缘` : '仪器状态不对') : '已测完 ✓',
    hintOk: !!it && ok,
    badge: `${ringsDone}/${QUEUE.length} 圈`,
    target: idl ? { x: idl.x, label: it.side === 'L' ? '左' : '右' } : null,
    ring: idl ? { r: idl.r } : null,
    cross: { x: rec.pos, ok: near },
    marks,
  };

  return {
    field,
    spec: { lines: lineSet(B, { polOn: state.polOn, theta: state.theta }), B, polOn: state.polOn, theta: state.theta },
    badge: `${ringsDone}/${QUEUE.length} 圈`,
    state: !it ? '已测完' : `已测 ${ringsDone} 圈`,
    hud: [
      { label: '当前', value: it ? `${it.level} 级 ${ringName(it).replace(' 圈', '')}` : '—', cls: 'amber' },
      { label: '叉丝读数 x', value: `${rec.pos >= 0 ? '+' : '−'}${fmt(Math.abs(rec.pos), 2)}`, unit: 'mm', cls: near ? 'mint' : 'accent' },
      { label: '已记读数', value: `${reads}`, unit: `/ ${N_READ}` },
      { label: 'B', value: fmt(B, 3), unit: 'T' },
      { label: '回程差', value: backlashWarn ? fmt(rec.slack, 2) : '0.00', unit: 'mm', cls: backlashWarn ? 'amber' : '' },
    ],
  };
}

// ═══════════════════════════════════════════ 结果（与子实验解耦，每次都刷）
function computeResults() {
  const dPre = (k) => diaOf('pre', k, 'mid');
  const B = Number.isFinite(rec.B) ? rec.B : INSTR.B0;
  const piVals = [];
  for (const k of [2, 3]) {
    for (const id of ['in', 'out']) {
      piVals.push({
        k, id,
        // mid/side/den 只给 04 的演算记录用，与 dv 同一次取数（不然两处会对不上）
        mid: diaOf('pi', k, 'mid'),
        side: diaOf('pi', k, id),
        den: orderSpan(dPre, k, 3),
        dv: dvPi({ dia: (kk, ii) => diaOf('pi', kk, ii), dPre, k, id, last: 3 }),
      });
    }
  }
  const piMean = mean(piVals.map((v) => v.dv));
  const piGm = gmFromDv(piMean, B);
  const sig = SIGMA_GROUPS.map((g) => {
    const vals = [2, 3].map((k) => ({
      k,
      a: diaOf('sig', k, g.x),
      b: diaOf('sig', k, g.y),
      den: orderSpan(dPre, k, 3),
      dv: dvSigma({ dia: (kk, ii) => diaOf('sig', kk, ii), dPre, k, x: g.x, y: g.y, last: 3 }),
    }));
    const m = mean(vals.map((v) => v.dv));
    return { ...g, vals, dv: m, gm: gmFromDv(m, B) };
  });
  // π 的 dv 就是 0.5L，于是 e/m = 8πc·Δν̃/B（教材没要求，作为附带结果）
  const em = (8 * Math.PI * 2.99792458e8 * piMean) / Math.max(1e-9, B);
  const span = { a: dPre(2), b: dPre(3), den: orderSpan(dPre, 2, 3) };
  return { piVals, piMean, piGm, sig, em, B, span };
}

function renderResults() {
  const r = computeResults();
  const has = Number.isFinite(r.piGm);
  const hasSig = r.sig.every((g) => Number.isFinite(g.gm));

  const set = (sel, txt) => {
    const el = $(`[data-result="${sel}"]`);
    if (el) el.textContent = txt;
  };

  set('PI', has ? r.piGm.toFixed(3) : '—');
  set('PI-sub', has
    ? `理论 0.5 · 偏差 ${(relTo(r.piGm, 0.5) * 100).toFixed(1)} %`
    : '测完分裂前 + π 光');

  for (const g of r.sig) {
    set(`SIG-${g.key}`, Number.isFinite(g.gm) ? g.gm.toFixed(2) : '—');
    set(`SIG-${g.key}-sub`, Number.isFinite(g.gm) ? `理论 ${g.theory.toFixed(1)}` : '—');
  }
  set('EM', Number.isFinite(r.em) ? (r.em / 1e11).toFixed(3) : '—');

  setT('dv-pi', has
    ? `${r.piVals.map((v) => fmt(v.dv, 1)).join(' / ')} → 平均 <b>${fmt(r.piMean, 1)}</b> m⁻¹`
    : '—');
  setT('dv-pi-theory', `0.5 L = ${fmt(0.5 * LARMOR_K * r.B, 1)} m⁻¹`);
  for (const g of r.sig) {
    setT(`dv-${g.key}`, Number.isFinite(g.dv)
      ? `${g.vals.map((v) => fmt(v.dv, 1)).join(' / ')} → 平均 <b>${fmt(g.dv, 1)}</b>`
      : '—');
  }
  setT('dv-B', fmt(r.B, 3));
  setT('dv-L', fmt(LARMOR_K * r.B, 1));

  setJudge('compute',
    has && hasSig
      ? `π：M₂g₂−M₁g₁ = <b>${r.piGm.toFixed(3)}</b>（理论 0.5）；σ 三组 ${r.sig.map((g) => g.gm.toFixed(2)).join(' / ')}`
      : '按「分裂前 → π → σ」把三个组测完',
    has && hasSig ? 'ok' : '');

  return r;
}

// ═══════════════════════════════════════════ 实验 04：数据处理（自动演算）
/**
 * 教材把 dv 与 M₂g₂−M₁g₁ 留给学生自己算。这一版改成"读数齐了自动演算"：
 * 左栏给出四个 dv、四个 M₂g₂−M₁g₁（每格挂一行"分摊值 / 除以多少"），
 * 右栏「演算记录」把每条代入过程逐行列出 —— 学生对着核，重点落在式子怎么来的。
 * ★ 每次 recompute 全部重算，不冻结任何已算值：读数一改，结果与演算记录同步变，
 *   不会出现"旧读数算出来的数还挂在格子里"。
 * ★ 演算记录里的每个数都取自同一次 computeResults()（mid/side/den 一并带出），
 *   不另写一套公式 —— 否则两处必然对不上。
 */
const K2 = 1 / (2 * INSTR.dMM * 1e-3 * INSTR.n);   // π：1/(2d) = 250 m⁻¹
const K4 = 1 / (4 * INSTR.dMM * 1e-3 * INSTR.n);   // σ：1/(4d) = 125 m⁻¹
const D2 = (d) => (Number.isFinite(d) ? d * d : NaN);
const f1 = (v) => fmt(v, 1);
const f3 = (v) => fmt(v, 3);

const setCalc = (k, txt) => { const el = $(`[data-calc="${k}"]`); if (el) el.textContent = txt; };
const setSub = (k, txt) => { const el = $(`[data-sub="${k}"]`); if (el) el.textContent = txt; };

/** 右栏「演算记录」：① 分母 → ② π 的 4 条 → ③ σ 的 3 组 → ④ 除法 */
function workHtml(r) {
  if (nRead() < N_READ) return '<p class="mnote">42 个读数测完后，这里逐条列出代入过程。</p>';

  const row = (name, a, b, den, K, dv) => `<div class="wk-l"><span>${name}</span><i>`
    + `|${f1(D2(a))} − ${f1(D2(b))}| / ${f1(den)} × ${f1(K)} = <b>${f1(dv)}</b></i></div>`;

  const out = [];
  out.push('<div class="wk-h"><b>①</b>分母 · 相邻两级（分裂前中圈）D² 之差</div>');
  out.push(`<div class="wk-eq">Δ = |D̄₂² − D̄₃²| = |${f1(D2(r.span.a))} − ${f1(D2(r.span.b))}| = <b>${f1(r.span.den)}</b> mm²</div>`);

  out.push('<div class="wk-h"><b>②</b>π 光 · dv = 250.0 × (D̄² − D²)/Δ</div>');
  for (const v of r.piVals) {
    out.push(row(`${v.k} 级 · ${v.id === 'in' ? '里圈' : '外圈'}`, v.mid, v.side, v.den, K2, v.dv));
  }
  out.push(`<div class="wk-sum">4 条取平均 → <b>${f1(r.piMean)}</b> m⁻¹</div>`);

  out.push('<div class="wk-h"><b>③</b>σ 光 · dv = 125.0 × (D<sub>x</sub>² − D<sub>y</sub>²)/Δ</div>');
  for (const g of r.sig) {
    out.push(`<div class="wk-g">${g.label}</div>`);
    for (const v of g.vals) out.push(row(`${v.k} 级`, v.a, v.b, v.den, K4, v.dv));
    out.push(`<div class="wk-sum">2 条取平均 → <b>${f1(g.dv)}</b> m⁻¹</div>`);
  }

  const LB = fmt(LARMOR_K * r.B, 2);
  out.push(`<div class="wk-h"><b>④</b>M₂g₂ − M₁g₁ = dv / (46.686 × ${fmt(r.B, 3)}) = dv / ${LB}</div>`);
  const gms = [['π', r.piMean, r.piGm], ...r.sig.map((g) => [g.label, g.dv, g.gm])];
  for (const [name, dv, gm] of gms) {
    out.push(`<div class="wk-l"><span>${name}</span><i>${f1(dv)} / ${LB} = <b>${f3(gm)}</b></i></div>`);
  }
  return out.join('');
}

/** 左栏四格 + 右栏演算记录 + 结论卡，全部由当前读数直接算出来 */
function renderProcess() {
  const r = computeResults();
  const reads = nRead();
  const ready = reads >= N_READ;
  const left = N_READ - reads;

  setT('pr-read', `${reads} / ${N_READ}`);
  setT('pr-B', fmt(r.B, 3));
  setT('pr-L', fmt(LARMOR_K * r.B, 1));

  const sigBy = Object.fromEntries(r.sig.map((g) => [g.key, g]));
  const dvT = { pi: r.piMean, AF: sigBy.AF.dv, BE: sigBy.BE.dv, CD: sigBy.CD.dv };
  const gmT = { pi: r.piGm, AF: sigBy.AF.gm, BE: sigBy.BE.gm, CD: sigBy.CD.gm };
  const dvList = {
    pi: r.piVals.map((v) => f1(v.dv)).join(' '),
    AF: sigBy.AF.vals.map((v) => f1(v.dv)).join(' '),
    BE: sigBy.BE.vals.map((v) => f1(v.dv)).join(' '),
    CD: sigBy.CD.vals.map((v) => f1(v.dv)).join(' '),
  };
  const LB = fmt(LARMOR_K * r.B, 2);

  for (const k of ['pi', 'AF', 'BE', 'CD']) {
    if (ready) {
      setCalc(`dv.${k}`, f1(dvT[k]));
      setSub(`dv.${k}`, `${dvList[k]} → 平均`);
      setCalc(`gm.${k}`, f3(gmT[k]));
      setSub(`gm.${k}`, `${f1(dvT[k])} ÷ ${LB}`);
    } else {
      setCalc(`dv.${k}`, '—');
      setSub(`dv.${k}`, `还差 ${left} 个读数`);
      setCalc(`gm.${k}`, '—');
      setSub(`gm.${k}`, '等第一步');
    }
  }
  if (ready) {
    setCalc('em', (r.em / 1e11).toFixed(3));
    setSub('em', `${f1(r.piMean)} 与 B 反算`);
  } else {
    setCalc('em', '—');
    setSub('em', `还差 ${left} 个读数`);
  }

  const wk = $('[data-work]');
  if (wk) wk.innerHTML = workHtml(r);

  const concl = $('[data-concl]');
  if (concl) concl.hidden = !ready;
  if (ready) renderConcl(r);

  setJudge('process',
    ready
      ? `${N_RING} 圈 ${N_READ} 读数 → dv 已算出 ✓`
      : `还差 ${left} 个读数<span class="j-sub">先回 03 把表 1、表 2 填满</span>`,
    ready ? 'ok' : 'bad');
  setJudge('gm',
    ready
      ? 'M₂g₂ − M₁g₁ 已算出<span class="j-sub">与理论值的偏差见右侧「结论」卡</span>'
      : '第二步 · 等第一步',
    ready ? 'ok' : '');
}

/** 结论卡：实测 vs 理论 */
function renderConcl(r) {
  const tbody = $('[data-concl-table] tbody');
  if (tbody) {
    const rows = [
      { name: 'π 光（ΔM = 0）', v: r.piGm, t: 0.5, n: 3 },
      { name: 'σ · A/F（ΔgM = −2）', v: r.sig[0].gm, t: 2.0, n: 2 },
      { name: 'σ · B/E（ΔgM = +2）', v: r.sig[1].gm, t: 1.5, n: 2 },
      { name: 'σ · C/D（ΔgM = ∓1）', v: r.sig[2].gm, t: 1.0, n: 2 },
    ];
    tbody.innerHTML = rows.map((x) => {
      const dev = relTo(x.v, x.t) * 100;
      const dt = Number.isFinite(dev)
        ? `${dev < 0 ? '−' : '+'}${Math.abs(dev).toFixed(1)} %`
        : '—';
      return `<tr><td>${x.name}</td><td class="mono">${x.v.toFixed(x.n)}</td>`
        + `<td class="mono">${x.t.toFixed(1)}</td>`
        + `<td class="mono">${dt}</td></tr>`;
    }).join('');
  }
  const em = (r.em / 1e11);
  setT('pr-em', Number.isFinite(em) ? `${em.toFixed(2)} ×10¹¹ C/kg` : '—');
  setT('pr-em-dev', Number.isFinite(em) ? `${(relTo(em, 1.75882) * 100).toFixed(1)} %` : '—');
}

function computeProcess() {
  const B = rec.B ?? INSTR.B0;
  const a = alignment(state);
  const r = computeResults();
  const ringsDone = QUEUE.filter((q) => Number.isFinite(diaOf(q.mode, q.level, q.id))).length;
  const done = nRead() >= N_READ;
  return {
    field: {
      B, theta: state.theta, polOn: state.polOn, wedge: 0,
      cx: a.cx, cy: a.cy, litX: state.litX, smear: focusSmear(state.focus),
      showReticle: false, showCenterCircle: false, showCenter: false,
      hint: done ? '演算完成 ✓' : '读数齐了自动演算',
      hintOk: done,
      badge: `${ringsDone}/${QUEUE.length} 圈`,
      target: null, ring: null, cross: null, marks: [],
    },
    spec: { lines: lineSet(B, { polOn: state.polOn, theta: state.theta }), B, polOn: state.polOn, theta: state.theta },
    badge: `${ringsDone}/${QUEUE.length} 圈`,
    state: done ? '已完成' : '数据处理',
    hud: [
      { label: 'dv · π', value: fmt(r.piMean, 1), unit: 'm⁻¹' },
      { label: 'M₂g₂−M₁g₁ · π', value: Number.isFinite(r.piGm) ? r.piGm.toFixed(3) : '—', cls: done ? 'mint' : 'amber' },
      { label: 'σ · A/F', value: Number.isFinite(r.sig[0].gm) ? r.sig[0].gm.toFixed(2) : '—' },
      { label: 'σ · B/E', value: Number.isFinite(r.sig[1].gm) ? r.sig[1].gm.toFixed(2) : '—' },
      { label: 'σ · C/D', value: Number.isFinite(r.sig[2].gm) ? r.sig[2].gm.toFixed(2) : '—' },
      { label: 'B', value: fmt(B, 3), unit: 'T' },
    ],
  };
}

// ═══════════════════════════════════════════ 数据表（教材 表1 / 表2）
/** 一个单元格：左值 / 右值 / 直径 三行 */
function cellHtml(mode, lv, id) {
  const s = rec.rings.get(`${mode}:${lv}:${id}`);
  if (!s || !Number.isFinite(s.L) || !Number.isFinite(s.R)) return '<td class="mt-empty">·</td>';
  const d = Math.abs(s.R - s.L);
  return `<td><span class="mt-l">${fmt(s.L, 2)}</span>`
    + `<span class="mt-r">${fmt(s.R, 2)}</span>`
    + `<b>${d.toFixed(2)}</b></td>`;
}

function renderTables() {
  const t1 = $('[data-table-pi]');
  if (t1) {
    // ★ 列 = 分裂前 + 里/中/外；1 级分裂后不测（环太密），格子写「不测」而不是留空
    const cols = [{ id: 'in', name: '里圈' }, { id: 'mid', name: '中圈' }, { id: 'out', name: '外圈' }];
    t1.innerHTML = `<thead><tr><th>级</th><th>分裂前</th>${cols.map((c) => `<th>${c.name}</th>`).join('')}</tr></thead>`
      + '<tbody>' + INSTR.levels.map((k) => {
        const skip = !MEAS_LEVELS.includes(k);
        return `<tr><th>${k} 级</th>${cellHtml('pre', k, 'mid')}`
          + cols.map((c) => (skip ? '<td class="mt-skip">不测</td>' : cellHtml('pi', k, c.id))).join('')
          + '</tr>';
      }).join('')
      + '</tbody>';
  }

  const t2 = $('[data-table-sig]');
  if (t2) {
    const rows = RING_DEF.sig;
    t2.innerHTML = `<thead><tr><th>级</th>${rows.map((r) => `<th>${r.id}</th>`).join('')}</tr></thead>`
      + '<tbody>' + MEAS_LEVELS.map((k) => `<tr><th>${k} 级</th>${rows.map((r) => cellHtml('sig', k, r.id)).join('')}</tr>`).join('')
      + '</tbody>';
  }

  const pre = $('[data-pre-list]');
  if (pre) {
    pre.innerHTML = INSTR.levels.map((k) => {
      const d = diaOf('pre', k, 'mid');
      return `<span class="pre-item"><i>${k} 级</i><b>${Number.isFinite(d) ? d.toFixed(2) : '—'}</b></span>`;
    }).join('');
  }

  const badge = $('[data-rows-badge]');
  if (badge) badge.textContent = `${nRead()} / ${N_READ}`;
}

// ═══════════════════════════════════════════ 统一刷新
function recompute() {
  const B = stateB();
  bench.setState({
    magnetIn: state.magnetIn,
    lampOn: state.lampOn,
    showBeam: state.showBeam,
    showField: state.showField,
    ax: state.ax, ay: state.ay, litX: state.litX, focus: state.focus,
    polOn: state.polOn, theta: state.theta,
  });

  const out = state.exp === 'adjust' ? computeAdjust()
    : state.exp === 'split' ? computeSplit()
      : state.exp === 'measure' ? computeMeasure()
        : computeProcess();

  view.setState(out.field);
  spec.setState(out.spec);

  renderHud(out.hud);
  const tagEl = $('[data-hud-tag]');
  if (tagEl) tagEl.textContent = EXP_META[state.exp].title;
  const stEl = $('[data-hud-state]');
  if (stEl) stEl.textContent = out.state;
  const badgeEl = $('[data-fringe-badge]');
  if (badgeEl) badgeEl.textContent = out.badge;

  // 右下浮窗：01/02 显示分裂谱线，03/04 显示能级图
  const isLevel = state.exp === 'measure' || state.exp === 'process';
  $('.profile-inset')?.classList.toggle('is-fit', isLevel);
  $('[data-plot-title]').textContent = isLevel ? '能级图 7³S₁ → 6³P₂' : '分裂谱线';
  const r = renderResults();
  if (isLevel) {
    level.setState({ B: r.B });
    $('[data-profile-badge]').textContent = Number.isFinite(r.piGm) ? `${r.piGm.toFixed(2)}` : '—';
  } else {
    $('[data-profile-badge]').textContent = state.exp === 'split'
      ? (B > 0.02 ? `B = ${fmt(B, 3)} T` : 'B = 0')
      : `${levelsInField(0).length} 级`;
  }

  renderTables();
  if (state.exp === 'process') renderProcess();
  syncSliders();
}

// ═══════════════════════════════════════════ 交互：切实验
function syncFootMeasure() {
  const fm = $('[data-foot-measure]');
  if (fm) fm.hidden = state.exp !== 'measure';
}

function setExp(name) {
  if (!EXP_META[name]) return;
  const prev = state.exp;
  state.exp = name;

  if (prev === 'adjust' && name !== 'adjust') {
    adjustBackup = { ax: state.ax, ay: state.ay, litX: state.litX, focus: state.focus };
    Object.assign(state, ADJUST_OK);          // 进 02/03 视为"仪器已调好"
  }
  if (prev !== 'adjust' && name === 'adjust') {
    Object.assign(state, adjustBackup || { ...ADJUST_INIT });
    state.magnetIn = false;                   // 教材第 1 步：汞灯先不进磁场
  }
  if (name === 'adjust' && state.polOn) {
    state.polOn = false;
  }

  $$('.exp-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.exp === name));
  $$('[data-exp-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.expPane === name));
  $('[data-ctrl-title]').textContent = EXP_META[name].ctrl;

  syncFootMeasure();
  syncToggles();
  bench.setView(EXP_META[name].view);
  setTab(name === 'measure' ? 'measure' : 'data');
  markViewChip(EXP_META[name].view);
  recompute();
  flash(`已切换到「${EXP_META[name].title.replace(/^实验 \d+ · /, '')}」`, 'ok', 1200);
}

// ═══════════════════════════════════════════ 控件
const SLIDER_KEYS = ['ax', 'ay', 'litX', 'focus', 'theta'];

function syncToggles() {
  for (const key of ['magnetIn', 'polOn', 'lampOn', 'showBeam', 'showField', 'showGrid']) {
    // ★ 02 / 03 各有一个同名开关 → 全部同步，只刷第一个会让 03 的按钮显示成"关"
    $$(`[data-toggle="${key}"]`).forEach((b) => b.classList.toggle('is-on', !!state[key]));
  }
}

function syncSliders() {
  for (const key of SLIDER_KEYS) {
    const el = $(`[data-slider="${key}"]`);
    if (el && document.activeElement !== el) el.value = String(state[key]);
    const v = $(`[data-val="${key}"]`);
    if (v) v.textContent = key === 'theta' ? fmt(state[key], 0) : fmt(state[key], 2);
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
function recordSide() {
  const it = currentItem();
  if (!it) { flash(`${N_READ} 个读数都记完了`, 'ok'); return; }
  if (!stateOk(it.mode)) {
    flash(it.mode === 'pre' ? '先把永磁铁拉开再测分裂前' : '先把磁铁推到位、偏振片刻线对好', 'off', 2400);
    return;
  }
  const idl = idealX(it);
  const dev = Math.abs(rec.pos - idl.x);
  if (dev > INSTR.aimTol) {
    flash(`没压准：${it.side === 'L' ? '左' : '右'}切线在手轮 ${fmt(idl.x, 2)} mm 处（差 ${fmt(dev, 2)} mm）`, 'off', 2600);
    return;
  }
  if (it.mode !== 'pre' && !Number.isFinite(rec.B)) rec.B = stateB();   // ★ 冻结磁场

  // 读数 = 手轮刻度（有回程差时与叉丝实际位置差一截 —— 这正是要避免的）
  const val = readX(rec.hand + (Math.random() * 2 - 1) * INSTR.readJitter);
  const key = keyOf(it);
  if (!rec.rings.has(key)) rec.rings.set(key, { L: null, R: null });
  rec.rings.get(key)[it.side] = val;

  recompute();
  const s = rec.rings.get(key);
  if (Number.isFinite(s.L) && Number.isFinite(s.R)) {
    flash(`这一圈测完：D = ${Math.abs(s.R - s.L).toFixed(2)} mm`, 'ok', 2000);
  } else {
    flash(`已记${it.side === 'L' ? '左' : '右'}值 ${fmt(val, 2)} mm`, 'ok', 1500);
  }
}

const anyRead = () => [...rec.rings.values()].some((v) => Number.isFinite(v.L) || Number.isFinite(v.R));

function undoRead() {
  for (let i = QUEUE.length - 1; i >= 0; i--) {
    const it = QUEUE[i];
    const s = slotOf(it);
    if (!s) continue;
    if (Number.isFinite(s.R)) {
      s.R = null;
      if (!anyRead()) rec.B = null;
      recompute(); flash(`已撤销 ${it.level} 级 ${MODE_NAME[it.mode]} 的右值`, 'ok', 1500); return;
    }
    if (Number.isFinite(s.L)) {
      s.L = null;
      if (!anyRead()) rec.B = null;
      recompute(); flash(`已撤销 ${it.level} 级 ${MODE_NAME[it.mode]} 的左值`, 'ok', 1500); return;
    }
  }
  flash('还没有读数可撤销', 'off');
}

function clearAll() {
  rec.rings.clear();
  rec.B = null;
  rec.hand = 0;
  rec.pos = 0;
  rec.dir = 0;
  rec.slack = 0;
  recompute();
  flash('已清空全部测量数据', 'ok', 1600);
}

/** 自动测完某一组（分裂前 / π / σ） */
function autoGroup(mode) {
  if (!mode) {
    const it = currentItem();
    mode = it ? it.mode : null;
  }
  if (!mode) { flash('已经全部测完了', 'ok'); return; }
  if (!stateOk(mode)) {
    flash(mode === 'pre' ? '先把永磁铁拉开' : '先把磁铁推到位、偏振片刻线对好', 'off', 2400);
    return;
  }
  if (mode !== 'pre' && !Number.isFinite(rec.B)) rec.B = stateB();
  const B = mode === 'pre' ? 0 : INSTR.B0;
  let n = 0;
  for (const it of QUEUE.filter((q) => q.mode === mode)) {
    const d = ringDia(mode, it.id, it.level, B);
    if (!Number.isFinite(d)) continue;
    const r = d / 2;
    const jit = () => readX((Math.random() * 2 - 1) * INSTR.readJitter);
    rec.rings.set(keyOf(it), { L: readX(-r) + jit(), R: readX(r) + jit() });
    n++;
  }
  recompute();
  flash(`已自动测完 ${MODE_NAME[mode]} 的 ${n} 个圈`, 'ok', 2000);
}

function autoAll() {
  for (const mode of ['pre', 'pi', 'sig']) {
    if (stateOk(mode)) autoGroup(mode);
  }
  flash('已按当前仪器状态自动测完能测的组', 'ok', 2000);
}

// ═══════════════════════════════════════════ 视角 / 浮窗
function markViewChip(name) {
  $$('[data-view]').forEach((b) => b.classList.toggle('is-active', b.dataset.view === name));
}

function setView(name) {
  bench.setView(name);
  markViewChip(name);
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
  level.draw();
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
    magnetIn: (on) => {
      state.magnetIn = on;
      if (!on) { seen.pi = false; seen.sigma = false; }   // 场没了，观察记录作废
      recompute();
      flash(on ? '永磁铁已推到位 —— B = 1.042 T' : '永磁铁已拉开 —— 汞灯离开磁场', 'ok', 1900);
    },
  };
  $$('[data-toggle]').forEach((b) => {
    b.addEventListener('click', () => {
      const on = !b.classList.contains('is-on');
      b.classList.toggle('is-on', on);
      toggles[b.dataset.toggle]?.(on);
    });
  });

  bindSliders();

  $('[data-action="record"]')?.addEventListener('click', recordSide);
  $('[data-action="undo"]')?.addEventListener('click', undoRead);
  $('[data-action="clear"]')?.addEventListener('click', clearAll);
  $('[data-action="auto"]')?.addEventListener('click', () => autoGroup(null));
  $$('[data-action="auto-mode"]').forEach((b) => {
    b.addEventListener('click', () => autoGroup(b.dataset.mode));
  });
  $('[data-action="auto-all"]')?.addEventListener('click', autoAll);

  // ★ 02、03 两个面板里各有一对「刻线 0°/90°」，data-action 同名 → 必须 querySelectorAll 全绑，
  //   用 $() 只会绑到 02 那一对，03 的按钮点了没反应（视场一直停在 90° 只出 σ）。
  $$('[data-action="pol-0"]').forEach((b) => b.addEventListener('click', () => {
    state.polOn = true;
    state.theta = 0;
    syncToggles(); syncSliders(); recompute();
  }));
  $$('[data-action="pol-90"]').forEach((b) => b.addEventListener('click', () => {
    state.polOn = true;
    state.theta = 90;
    syncToggles(); syncSliders(); recompute();
  }));

  // 手轮：滑杆 / ◀▶ / 点视场（点视场只是把叉丝移过去，不记录）
  const handEl = $('[data-slider="hand"]');
  if (handEl) {
    enhanceRange(handEl);
    handEl.addEventListener('input', () => {
      setHand(Number(handEl.value));
      recoil();
    });
    const row = handEl.closest('.fine-row');
    if (row) {
      $$('.step-btn', row).forEach((b) => {
        const dir = Number(b.dataset.stepDir);
        bindStepper(b, () => {
          setHand(rec.hand + dir * 0.01);
          recoil();
        }, dir);
      });
    }
  }
  function recoil() {
    recompute();
    const el = $('[data-slider="hand"]');
    if (el) el.value = String(rec.hand);
  }

  $('[data-fringe-view]')?.addEventListener('click', (e) => {
    if (state.exp !== 'measure') return;
    if ($('.fringe-inset')?.classList.contains('is-wide')) return;
    const c = e.currentTarget;
    const rect = c.getBoundingClientRect();
    const pxMM = (Math.min(view.w, view.h) * 0.49) / INSTR.fieldR;
    const ux = (e.clientX - rect.left - view.w / 2) / pxMM;
    if (Math.abs(ux) > INSTR.travel) return;
    setHand(ux);
    recoil();
  });

  $$('[data-fold]').forEach((b) => {
    b.addEventListener('click', () => {
      const box = b.closest('.fringe-inset, .profile-inset');
      const folded = box?.classList.toggle('is-folded');
      b.textContent = box?.classList.contains('is-folded') ? '▸' : '▾';
      if (box && !folded) {
        requestAnimationFrame(() => {
          if (box.classList.contains('fringe-inset')) view.resize();
          else { spec.resize(); level.resize(); }
        });
      }
    });
  });

  bindFringeZoom();

  applyTheme(savedTheme());
  $('[data-toggle-theme]').addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
  });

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
    level.resize();
  };
  window.addEventListener('resize', onResize);
  setTimeout(onResize, 90);

  syncSliders();
  syncToggles();
  recompute();
  setTab('data');

  const qexp = new URLSearchParams(location.search).get('exp');
  if (qexp && EXP_META[qexp] && qexp !== state.exp) setExp(qexp);
  syncFootMeasure();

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
  computeAdjust, computeSplit, computeMeasure, computeResults, computeProcess,
  currentItem, recordSide, autoGroup, autoAll, clearAll, undoRead, setHand,
  QUEUE, diaOf, idealX, nRead,
  diaAt, ringDia, lineSet, levelsInField, larmor,
  INSTR,
  renderProcess, workHtml, renderConcl,
};

boot();
