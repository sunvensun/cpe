/**
 * 牛顿环 · 等厚干涉测曲率半径 —— 主控制器
 * 串联：物理引擎 → 三维装置 → 目镜视场 / 强度剖面 / D²–k 拟合 → 数据面板 → 三个子实验
 *
 * 三个子实验
 *   01 调节与观察：调焦 → 玻璃片 45° → 载物台把环心移到叉丝上
 *   02 测环直径：转测微鼓轮，对左右两缘各记一次读数 → D_k
 *   03 算曲率半径：D_k² 对 k 线性回归，R = s/(4λ)
 */

import {
  INSTR, clamp, fmt,
  darkRadius, orderAt, ringsInField,
  readX, diameter, analyze, relErr,
  alignment, brightness, focusBlur, focusSmear,
} from './core/rings.js';
import { NewtonBench } from './scene/bench.js';
import { RingView, ProfilePlot, FitPlot } from './ui/ringsView.js';
import { theme, applyTokens, savedTheme, saveTheme } from './ui/theme.js';
import { Dial } from './ui/dial.js';
import { enhanceRange, bindStepper } from './ui/finetune.js';

// ═══════════════════════════════════════════ 状态
const state = {
  exp: 'adjust',
  focus: 1.6,          // 调焦偏差 / mm（0 = 合焦）
  ang: 41.5,           // 45° 玻璃片倾角 / °
  cx: 1.55,            // 载物台偏移 / mm（环心相对叉丝）
  cy: -0.95,
  x: 0,                // 镜筒读数 / mm
  lampOn: true,
  showBeam: true,
  showGrid: true,
};
const ADJUST_INIT = { focus: 1.6, ang: 41.5, cx: 1.55, cy: -0.95 };
const ADJUST_OK = { focus: 0, ang: 45, cx: 0, cy: 0 };
let adjustBackup = null;      // 离开 01 时记住他调到哪儿了，回来还原

/** 记录：按环次分槽，左右两缘各一个读数 */
const rec = {
  slots: new Map(),   // k → { L: number|null, R: number|null }
  target: 10,
};
const TARGETS = [10, 15, 20, 25];

const EXP_META = {
  adjust: { title: '实验 01 · 调节与观察', ctrl: '调节操作台', view: 'iso' },
  measure: { title: '实验 02 · 测环直径', ctrl: '测微操作台', view: 'eyepiece' },
  compute: { title: '实验 03 · 算曲率半径', ctrl: '数据处理台', view: 'lens' },
};

// ═══════════════════════════════════════════ DOM
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

const bench = new NewtonBench($('#stage'));
const ringView = new RingView($('[data-fringe-view]'));
const profile = new ProfilePlot($('[data-profile-view]'));
const fitPlot = new FitPlot($('[data-fit-view]'));
let dial = null;

// ═══════════════════════════════════════════ 小工具
const setT = (name, val) => {
  const el = $(`[data-t="${name}"]`);
  if (el) el.innerHTML = val;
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

// ═══════════════════════════════════════════ 记录（按环次分槽）
const slotOf = (k) => {
  if (!rec.slots.has(k)) rec.slots.set(k, { L: null, R: null });
  return rec.slots.get(k);
};
const rowsOf = () => [...rec.slots.entries()]
  .filter(([, s]) => Number.isFinite(s.L) && Number.isFinite(s.R))
  .map(([k, s]) => ({ m: k, xL: s.L, xR: s.R, D: diameter(s.L, s.R) }))
  .sort((a, b) => a.m - b.m);

// ═══════════════════════════════════════════ 实验 01：调节与观察
function computeAdjust() {
  const a = alignment(state);
  const contrast = 0.40 + 0.60 * focusBlur(state.focus);   // 离焦只削 60%，太狠就看不出「有条纹但虚」
  const smear = focusSmear(state.focus);                   // 弥散圆：外圈先糊
  const bright = brightness(state.ang);
  const nRings = ringsInField(INSTR.fieldR);
  const eEdge = ((INSTR.fieldR ** 2) / (2 * INSTR.Rtrue)) * 1e6;   // nm

  let hint = '已调好：环心与叉丝重合 ✓';
  let hintOk = true;
  if (!a.focusOk) { hint = `条纹模糊（离焦 ${fmt(Math.abs(state.focus), 2)} mm）—— 转粗调手轮`; hintOk = false; }
  else if (!a.angOk) { hint = `视场偏暗（${fmt(state.ang, 1)}°）—— 转玻璃片到 45°`; hintOk = false; }
  else if (!a.centerOk) { hint = `环心偏 ${fmt(a.offset, 2)} mm —— 移动载物台`; hintOk = false; }

  // 三步清单点灯
  $$('[data-step]').forEach((el) => {
    const i = Number(el.dataset.step);
    const ok = i === 1 ? a.focusOk : i === 2 ? a.angOk : a.centerOk;
    el.classList.toggle('is-done', ok);
  });

  setT('adj-1', a.focusOk ? '✓ 合焦' : `✗ 离焦 ${fmt(Math.abs(state.focus), 2)} mm`);
  setT('adj-2', a.angOk ? '✓ 45°' : `✗ ${fmt(state.ang, 1)}°`);
  setT('adj-3', a.centerOk ? '✓ 已居中' : `✗ 偏 ${fmt(a.offset, 2)} mm`);
  setT('adj-bright', `${(bright * 100).toFixed(0)} %`);
  setT('adj-cont', contrast.toFixed(2));
  setT('adj-off', fmt(a.offset, 2));
  setT('adj-n', `${nRings}`);
  setT('adj-r1', fmt(darkRadius(1), 3));
  setT('adj-r10', fmt(darkRadius(10), 3));
  setT('adj-e', fmt(eEdge, 0));
  setT('align-off', `${fmt(a.offset, 2)} mm`);

  setJudge('align',
    a.all ? '调节完成 ✓ <b>可以开始测直径</b>' : `还差 ${3 - a.done} 步：${hint}`,
    a.all ? 'ok' : '');

  return {
    ring: {
      cx: state.cx, cy: state.cy, x: state.x,
      R: INSTR.Rtrue, lambdaNm: INSTR.lambdaNa,
      bright, contrast, smear,
      showReticle: true, showCenter: true, showIndex: true,
      hint, hintOk,
      badge: `${nRings} 环`,
      markX: null,
    },
    profile: { cx: state.cx, cy: state.cy, x: state.x, bright, contrast, smear, span: 2.2 },
    badge: `${nRings} 环`,
    tag: `环心偏 ${fmt(a.offset, 2)} mm`,
    state: a.all ? '已调好' : '未调好',
    hud: [
      { label: '环心偏移', value: fmt(a.offset, 2), unit: 'mm', cls: a.centerOk ? 'mint' : 'amber' },
      { label: '调焦偏差', value: fmt(state.focus, 2), unit: 'mm', cls: a.focusOk ? 'mint' : '' },
      { label: '玻璃片', value: fmt(state.ang, 1), unit: '°', cls: a.angOk ? 'mint' : '' },
      { label: '视场亮度', value: `${(bright * 100).toFixed(0)}`, unit: '%' },
      { label: '视场暗环数', value: `${nRings}`, unit: '条' },
    ],
  };
}

// ═══════════════════════════════════════════ 实验 02：测环直径
function computeMeasure() {
  const x = state.x;
  const k = rec.target;
  const rk = darkRadius(k);
  const orderNow = orderAt(Math.abs(x));
  const nearest = Math.round(orderNow);
  const dev = Math.abs(Math.abs(x) - rk);
  const slot = slotOf(k);
  const rows = rowsOf();

  let judge;
  let judgeKind = '';
  const both = Number.isFinite(slot.L) && Number.isFinite(slot.R);
  const one = !both && (Number.isFinite(slot.L) || Number.isFinite(slot.R));

  if (both) {
    const D = diameter(slot.L, slot.R);
    judge = `第 ${k} 组已记录：D = <b>${fmt(D, 4)}</b> mm（D² = ${fmt(D * D, 3)} mm²）→ 换下一个环次`;
    judgeKind = 'ok';
  } else if (dev <= INSTR.ringTol) {
    // ★ 已经对准就别说"还要向右 0.000 mm" —— 那读起来像还差一点，学生会一直拧手轮
    const side = one && Number.isFinite(slot.L) ? 'R' : one ? 'L' : (x < 0 ? 'L' : 'R');
    judge = `✓ 叉丝正压在第 <b>${k}</b> 环${side === 'L' ? '左' : '右'}缘`
      + `（r<sub>k</sub> = ${fmt(rk, 3)} mm）→ 点「记录读数」`;
    judgeKind = 'ok';
  } else if (one) {
    const hasL = Number.isFinite(slot.L);
    judge = `第 ${k} 环${hasL ? '左' : '右'}缘已记 ${fmt(hasL ? slot.L : slot.R, 3)} mm → `
      + `转鼓轮越过中心，对准 <b>${hasL ? '+' : '−'}${fmt(rk, 3)}</b> 的${hasL ? '右' : '左'}缘`;
  } else {
    const dir = Math.abs(x) < rk ? (x >= 0 ? '向右' : '向左') : (x >= 0 ? '向左' : '向右');
    judge = `第 ${k} 环半径 ${fmt(rk, 3)} mm；叉丝在第 ${nearest} 环（第 ${k} 环还差 ${fmt(dev, 3)} mm），`
      + `请${dir}转鼓轮`;
  }

  if (TARGETS.every((t) => {
    const s = rec.slots.get(t);
    return s && Number.isFinite(s.L) && Number.isFinite(s.R);
  })) {
    judge = `四组都测完了（${rows.length} 组）→ 去「03 算曲率半径」`;
    judgeKind = 'ok';
  }
  setJudge('measure', judge, judgeKind);

  setT('m-x', fmt(x, 3));
  setT('m-order', `${nearest}`);
  setT('m-rk', fmt(rk, 3));
  setT('m-progress', both ? '左右都记了 ✓' : one ? (Number.isFinite(slot.L) ? '已记左缘' : '已记右缘') : '—');

  setT('w-x', fmt(x, 3));
  setT('w-order', `${nearest}`);
  setT('w-target', `${k}`);
  setT('w-rk', fmt(rk, 3));
  setT('w-dev', fmt(Math.abs(x) - rk, 3));
  setT('w-rows', `${rows.length}`);
  setT('x', fmt(x, 3));

  const contrast = 0.40 + 0.60 * focusBlur(state.focus);   // 离焦只削 60%，太狠就看不出「有条纹但虚」
  const smear = focusSmear(state.focus);                   // 弥散圆：外圈先糊
  const bright = brightness(state.ang);

  return {
    ring: {
      cx: state.cx, cy: state.cy, x,
      R: INSTR.Rtrue, lambdaNm: INSTR.lambdaNa,
      bright, contrast, smear,
      showReticle: true, showCenter: false, showIndex: true,
      hint: `对准第 ${k} 环 · 半径 ${fmt(rk, 2)} mm`,
      hintOk: dev <= INSTR.ringTol,
      badge: dev <= INSTR.ringTol ? '已对准 ✓' : `差 ${fmt(dev, 3)} mm`,
      markX: one ? (Number.isFinite(slot.L) ? slot.L : slot.R) : null,
    },
    profile: { cx: 0, cy: 0, x, bright, contrast, smear, span: 2.2 },
    badge: `${rows.length} 组`,
    tag: `x = ${fmt(x, 3)} mm`,
    state: `第 ${nearest} 环`,
    hud: [
      { label: '鼓轮读数 x', value: fmt(x, 3), unit: 'mm', cls: 'accent' },
      { label: '叉丝处环次', value: `${nearest}`, unit: '环', cls: 'amber' },
      { label: '目标环次 k', value: `${k}` },
      { label: '目标半径 rₖ', value: fmt(rk, 3), unit: 'mm' },
      { label: '已记录', value: `${rows.length}`, unit: '组', cls: 'mint' },
    ],
  };
}

// ═══════════════════════════════════════════ 结果区（03 的实验页 + 02 的「测量」页共用）
/**
 * ★ 这套数字**不属于某个子实验**：学生在 02 里边测边看「测量」页，就希望
 *   R 已经算出来了。早先只在 computeCompute() 里写，结果人在 02 时右栏全是
 *   "—"，看起来像坏了。所以抽出来，recompute() 每次都刷新。
 */
function renderResults(rows = rowsOf()) {
  const res = analyze(rows);
  const has = rows.length >= 2 && Number.isFinite(res.Rfit);
  const err = has ? relErr(res.Rfit) : NaN;

  if (has) {
    for (const p of ['c', 'c2', 'r']) {
      setT(`${p}-slope`, fmt(res.slope, 4));
      setT(`${p}-r2`, res.r2.toFixed(5));
      setT(`${p}-pair`, Number.isFinite(res.Rpair) ? fmt(res.Rpair, 1) : '—');
      setT(`${p}-true`, fmt(INSTR.Rtrue, 0));
      setT(`${p}-err`, fmt(err * 100, 3));
    }
    const txt = `${fmt(res.Rfit, 1)} mm`;
    for (const sel of ['R', 'R2', 'R3']) {
      const el = $(`[data-result="${sel}"]`);
      if (el) el.textContent = txt;
    }
    const sub = `与真值差 ${fmt(Math.abs(err) * 100, 3)} %` + (Math.abs(err) < 0.005 ? ' · 数据自洽' : '');
    for (const sel of ['R-sub', 'R2-sub', 'R3-sub']) {
      const el = $(`[data-result="${sel}"]`);
      if (el) el.textContent = sub;
    }
  } else {
    for (const p of ['c', 'c2', 'r']) {
      for (const f of ['slope', 'r2', 'pair', 'err']) setT(`${p}-${f}`, '—');
      setT(`${p}-true`, fmt(INSTR.Rtrue, 0));
    }
    for (const sel of ['R', 'R2', 'R3']) {
      const el = $(`[data-result="${sel}"]`);
      if (el) el.textContent = '—';
    }
    const el = $('[data-result="R2-sub"]');
    if (el) el.textContent = `还差 ${Math.max(0, 2 - rows.length)} 组数据`;
    const el3 = $('[data-result="R3-sub"]');
    if (el3) el3.textContent = '至少 2 组才能拟合';
    const el1 = $('[data-result="R-sub"]');
    if (el1) el1.textContent = '先在「02 测环直径」记录至少 2 组';
  }
  return { res, has, err };
}

// ═══════════════════════════════════════════ 实验 03：算曲率半径
function computeCompute() {
  const rows = rowsOf();
  const { res, has, err } = renderResults(rows);

  if (has) {
    setJudge('compute',
      `R = <b>${fmt(res.Rfit, 1)}</b> mm，r² = ${res.r2.toFixed(5)}`
      + (res.r2 > 0.9999 ? ' ✓ 线性很好' : '（偏离直线，检查环次）'),
      res.r2 > 0.9999 ? 'ok' : '');
  } else {
    setJudge('compute', `还差 ${Math.max(0, 2 - rows.length)} 组数据`, '');
  }

  const contrast = 0.40 + 0.60 * focusBlur(state.focus);   // 离焦只削 60%，太狠就看不出「有条纹但虚」
  const smear = focusSmear(state.focus);                   // 弥散圆：外圈先糊
  const bright = brightness(state.ang);

  return {
    ring: {
      cx: state.cx, cy: state.cy, x: state.x,
      R: INSTR.Rtrue, lambdaNm: INSTR.lambdaNa,
      bright, contrast, smear,
      showReticle: true, showCenter: false, showIndex: false,
      hint: '',
      hintOk: true,
      badge: '',
      markX: null,
    },
    profile: { cx: 0, cy: 0, x: 0, bright, contrast, smear, span: 2.2 },
    fit: res,
    badge: has ? `R = ${fmt(res.Rfit, 0)} mm` : '待测',
    tag: has ? `R = ${fmt(res.Rfit, 1)} mm` : '等待数据',
    state: has ? '已算出 R' : '待测',
    hud: [
      { label: '斜率 s', value: has ? fmt(res.slope, 4) : '—', unit: 'mm²/环', cls: 'accent' },
      { label: '曲率半径 R', value: has ? fmt(res.Rfit, 0) : '—', unit: 'mm', cls: 'mint' },
      { label: '相关系数 r²', value: has ? res.r2.toFixed(5) : '—' },
      { label: '真值', value: fmt(INSTR.Rtrue, 0), unit: 'mm' },
      { label: '相对误差', value: has ? fmt(err * 100, 3) : '—', unit: '%', cls: 'amber' },
    ],
  };
}

// ═══════════════════════════════════════════ 统一刷新
function recompute() {
  bench.setState({
    focus: state.focus, ang: state.ang, cx: state.cx, cy: state.cy, x: state.x,
    lampOn: state.lampOn, showBeam: state.showBeam,
  });

  const out = state.exp === 'adjust' ? computeAdjust()
    : state.exp === 'measure' ? computeMeasure()
      : computeCompute();

  ringView.setState(out.ring);

  const isFit = state.exp === 'compute';
  // ★ 用 class 切换显隐，别写内联 display：浮窗折叠靠 `.is-folded canvas{display:none}`，
  //   内联样式会盖掉它，折叠后画布又冒出来
  $('.profile-inset')?.classList.toggle('is-fit', isFit);
  $('[data-plot-title]').textContent = isFit ? 'D² – k 拟合' : '强度剖面 I(u)';
  if (isFit) {
    fitPlot.setState(out.fit);
    $('[data-profile-badge]').textContent = Number.isFinite(out.fit.Rfit)
      ? `R = ${fmt(out.fit.Rfit, 0)} mm` : '—';
  } else {
    profile.setState(out.profile);
    $('[data-profile-badge]').textContent = state.exp === 'adjust'
      ? `${(brightness(state.ang) * 100).toFixed(0)} %` : `k = ${rec.target}`;
  }

  renderHud(out.hud);
  const tagEl = $('[data-hud-tag]');
  if (tagEl) tagEl.textContent = EXP_META[state.exp].title;
  const stEl = $('[data-hud-state]');
  if (stEl) stEl.textContent = out.state;
  const badgeEl = $('[data-fringe-badge]');
  if (badgeEl) badgeEl.textContent = out.badge;

  setT('x', fmt(state.x, 3));
  if (dial && Math.abs(dial.value / 1000 - state.x) > 1e-9) dial.setValue(state.x * 1000);

  renderTable();
  renderResults();          // ★ 结果区跟子实验无关，02 里边测边看「测量」页也要实时更新
  renderTargetChips();
}

// ═══════════════════════════════════════════ 表格
function renderTable() {
  const rows = rowsOf();
  const body = $('[data-ring-table]');
  if (body) {
    body.innerHTML = rows.length
      ? rows.map((r) => `
        <tr>
          <td>${r.m}</td>
          <td class="mono">${fmt(r.xL, 3)}</td>
          <td class="mono">${fmt(r.xR, 3)}</td>
          <td class="mono"><b>${fmt(r.D, 4)}</b></td>
          <td class="mono">${fmt(r.D * r.D, 3)}</td>
        </tr>`).join('')
      : '<tr><td colspan="5" class="empty">还没有记录 —— 到「02 测环直径」转鼓轮测左右两缘</td></tr>';
  }
  const badge = $('[data-rows-badge]');
  if (badge) badge.textContent = `${rows.length} 组`;
}

function renderTargetChips() {
  $$('[data-target]').forEach((b) => {
    const k = Number(b.dataset.target);
    b.classList.toggle('is-active', k === rec.target);
    const s = rec.slots.get(k);
    b.classList.toggle('is-done', !!(s && Number.isFinite(s.L) && Number.isFinite(s.R)));
  });
}

// ═══════════════════════════════════════════ 交互：切实验
function setExp(name) {
  if (!EXP_META[name]) return;
  const prev = state.exp;
  state.exp = name;

  // 离开 01 时把调节量存起来；进 02/03 视为"仪器已调好"
  if (prev === 'adjust' && name !== 'adjust') {
    adjustBackup = { focus: state.focus, ang: state.ang, cx: state.cx, cy: state.cy };
    Object.assign(state, ADJUST_OK);
  }
  if (prev !== 'adjust' && name === 'adjust') {
    Object.assign(state, adjustBackup || { ...ADJUST_INIT });
  }

  $$('.exp-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.exp === name));
  $$('[data-exp-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.expPane === name));
  $('[data-ctrl-title]').textContent = EXP_META[name].ctrl;

  syncSliders();
  bench.setView(EXP_META[name].view);
  // 03 的拟合结果表在「数据」页（c-* 那一组），不切过去学生看不到算出来的东西
  setTab(name === 'measure' ? 'measure' : 'data');
  markViewChip(EXP_META[name].view);
  recompute();
  flash(`已切换到「${EXP_META[name].title.replace(/^实验 \d+ · /, '')}」`, 'ok', 1200);
}

// ═══════════════════════════════════════════ 控件：滑杆
function syncSliders() {
  for (const key of ['focus', 'ang', 'cx', 'cy']) {
    const el = $(`[data-slider="${key}"]`);
    if (el) el.value = String(state[key]);
    const v = $(`[data-val="${key}"]`);
    if (v) v.textContent = key === 'ang' ? fmt(state[key], 1) : fmt(state[key], 2);
  }
}

function bindSliders() {
  for (const key of ['focus', 'ang', 'cx', 'cy']) {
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

// ═══════════════════════════════════════════ 控件：鼓轮
/**
 * 手轮设值的**唯一入口**：静默设值 + 回灌 state.x + 重算。
 * ★ Dial.setValue 是静默的（不回灌 onInput，避免自我递归），所以外部任何
 *   "直接把鼓轮挪到某个读数"的场合（复位、探针、将来的自动寻环）都必须走这里，
 *   否则会出现"鼓轮转了、读数没变"。
 */
function setX(um) {
  if (!dial) return;
  dial.setValue(um);
  state.x = readX(dial.value / 1000);
  recompute();
}

function bindDial() {
  dial = new Dial($('[data-dial="x"]'), {
    min: -INSTR.travel * 1000,
    max: INSTR.travel * 1000,
    grid: 1,                 // 1 μm = 0.001 mm（吸附网格 / ◀▶ / ←→ 的步长）
    keyStep: 10,             // ↑↓ = 10 μm = 0.01 mm；按住 Shift ×10 → 0.1 mm
    stepPerPx: 1,
    revPerMm: 1,             // 鼓轮 1 转 = 1 mm
    value: 0,
    onInput: (um) => {
      state.x = readX(um / 1000);
      recompute();
    },
  });

  $$('[data-dial-step]').forEach((b) => {
    const dir = Number(b.dataset.dialStep);
    bindStepper(b, () => {
      dial.stepOnce(dir);
      state.x = readX(dial.value / 1000);
      recompute();
    }, dir);
  });
}

// ═══════════════════════════════════════════ 目镜视场放大
/**
 * 268 px 宽的浮窗，视场圆只有 240 px，49 条环的外圈一环 2~3 px —— 学生看不清。
 * 放大到 560 px 正方形（面积 ≈ 4×），刻线与环次标注按 F 一起放大（见 ringsView.draw）。
 * 入口两个：标题栏「放大」按钮、直接点视场；出口：再点一次 / Esc。
 */
function bindFringeZoom() {
  const box = $('.fringe-inset');
  const btn = $('[data-zoom="fringe"]');
  const foldBtn = $('[data-fold="fringe"]');
  if (!box || !btn) return;

  const isWide = () => box.classList.contains('is-wide');
  const apply = (on) => {
    box.classList.toggle('is-wide', on);
    // 放大时把右下角的剖面/拟合浮窗收起来：放大卡片比中栏窄，留着会在它右边
    // 露出一条半截图（z-index 压不住画面外的部分），看着像没对齐
    box.parentElement?.classList.toggle('is-loupe', on);
    if (on && box.classList.contains('is-folded')) {
      box.classList.remove('is-folded');          // 折着放大等于没放
      if (foldBtn) foldBtn.textContent = '▾';
    }
    btn.textContent = on ? '还原' : '放大';
    btn.setAttribute('aria-pressed', String(on));
    // CSS 尺寸变了 → 画布内部像素要跟着重排（等这一帧布局落定再量）
    requestAnimationFrame(() => ringView.resize());
  };
  const toggle = () => apply(!isWide());

  btn.addEventListener('click', toggle);
  $('[data-fringe-view]')?.addEventListener('click', toggle);

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !isWide()) return;
    if (!$('[data-help]')?.hidden) return;        // 说明弹窗优先
    apply(false);
  });
}

// ═══════════════════════════════════════════ 控件：实验 02 的按钮
function recordReading() {
  if (state.exp !== 'measure') { flash('请先切到「02 测环直径」', 'off'); return; }
  const k = rec.target;
  const rk = darkRadius(k);
  const x = state.x;
  const dev = Math.abs(Math.abs(x) - rk);
  if (dev > INSTR.ringTol) {
    const near = Math.round(orderAt(Math.abs(x)));
    flash(`还没对准第 ${k} 环：叉丝在第 ${near} 环，差 ${fmt(dev, 3)} mm`, 'off', 2400);
    return;
  }
  const side = x < 0 ? 'L' : 'R';
  const slot = slotOf(k);
  const had = Number.isFinite(slot[side]);
  slot[side] = readX(x);
  recompute();

  if (Number.isFinite(slot.L) && Number.isFinite(slot.R)) {
    const D = diameter(slot.L, slot.R);
    flash(`第 ${k} 组完成：D = ${fmt(D, 4)} mm`, 'ok', 2200);
    const next = TARGETS.find((t) => {
      const s = rec.slots.get(t);
      return !(s && Number.isFinite(s.L) && Number.isFinite(s.R));
    });
    if (next && next !== k) {
      rec.target = next;
      renderTargetChips();
      recompute();
    }
  } else {
    flash(`已记${side === 'L' ? '左' : '右'}缘 x = ${fmt(x, 3)} mm${had ? '（覆盖旧值）' : ''}`);
  }
}

function undoSlot() {
  const k = rec.target;
  const s = rec.slots.get(k);
  if (!s) { flash('本环还没有读数', 'off'); return; }
  if (Number.isFinite(s.R)) s.R = null;
  else if (Number.isFinite(s.L)) s.L = null;
  else { flash('本环还没有读数', 'off'); return; }
  recompute();
  flash(`已撤销第 ${k} 环的一条读数`, 'ok', 1500);
}

function clearAll() {
  rec.slots.clear();
  recompute();
  flash('已清空全部测量数据', 'ok', 1600);
}

// ═══════════════════════════════════════════ 视角 / 浮窗
function markViewChip(name) {
  $$('[data-view]').forEach((b) => b.classList.toggle('is-active', b.dataset.view === name));
}

function setView(name) {
  bench.setView(name);
  markViewChip(name);
  // 特写视角下浮窗会压住主体，自动折叠；离开再展开。
  // 但放大着的视场不折 —— 它本来就是"凑近看"，折成一条 560 px 宽的空标题栏更怪
  const close = name === 'lens' || name === 'eyepiece';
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

// ═══════════════════════════════════════════ 主题
function applyTheme(name) {
  applyTokens(name);
  document.documentElement.dataset.theme = name;
  bench.applyTheme();
  ringView.draw();
  profile.draw();
  fitPlot.draw();
  dial?.draw();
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
    showGrid: (on) => { state.showGrid = on; bench.grid.visible = on; },
  };
  $$('[data-toggle]').forEach((b) => {
    b.addEventListener('click', () => {
      const on = !b.classList.contains('is-on');
      b.classList.toggle('is-on', on);
      toggles[b.dataset.toggle]?.(on);
    });
  });

  bindSliders();
  bindDial();

  $$('[data-target]').forEach((b) => {
    b.addEventListener('click', () => {
      rec.target = Number(b.dataset.target);
      renderTargetChips();
      recompute();
    });
  });

  $('[data-action="record"]')?.addEventListener('click', recordReading);
  $('[data-action="undo"]')?.addEventListener('click', undoSlot);
  $('[data-action="clear"]')?.addEventListener('click', clearAll);
  $('[data-action="reset-x"]')?.addEventListener('click', () => {
    setX(0);
    flash('镜筒已回到零点');
  });

  $$('[data-fold]').forEach((b) => {
    b.addEventListener('click', () => {
      const box = b.closest('.fringe-inset, .profile-inset');
      const folded = box?.classList.toggle('is-folded');
      b.textContent = box?.classList.contains('is-folded') ? '▸' : '▾';
      // 展开时要按新的 CSS 尺寸重排画布内部像素（折叠期间 display:none，量不出尺寸）
      if (box && !folded) {
        requestAnimationFrame(() => {
          if (box.classList.contains('fringe-inset')) ringView.resize();
          else { profile.resize(); fitPlot.resize(); }
        });
      }
    });
  });

  // ── 目镜视场放大：条纹外圈一环只有 2~3 px，268 px 宽时确实看不清
  //    入口三个（按钮 / 点视场本身 / 再点还原），出口同样三个
  bindFringeZoom();

  applyTheme(savedTheme());
  $('[data-toggle-theme]').addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
  });

  // ── 开场说明弹窗：一个入口管开、三个出口管关（按钮 / 背板 / Esc）
  const help = $('[data-help]');
  const openHelp = () => {
    if (!help) return;
    help.hidden = false;
    $('[data-help-close]')?.focus();      // 键盘用户可直接回车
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
    ringView.resize();
    profile.resize();
    fitPlot.resize();
    dial?.resize();
  };
  window.addEventListener('resize', onResize);
  setTimeout(onResize, 90);

  syncSliders();
  recompute();

  // 开屏自动弹一次（?skipintro=1 供探针与需要直接进实验的人使用）
  if (!location.search.includes('skipintro')) {
    setTimeout(openHelp, 260);
  }
  setTab('data');
}

// 探针用的调试句柄
window.__nr = {
  get state() { return state; },
  get rec() { return rec; },
  get bench() { return bench; },
  get dial() { return dial; },
  get ringView() { return ringView; },
  get theme() { return theme; },
  recompute, setExp, setView, applyTheme, setTab, setX,
  rowsOf, recordReading, analyze: () => analyze(rowsOf()),
  INSTR, darkRadius, orderAt,
};

boot();
