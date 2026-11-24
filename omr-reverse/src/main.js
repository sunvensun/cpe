/**
 * 光磁共振 · 按《光磁共振实验》讲义
 * ════════════════════════════════════════════════════════════════
 *   01 观测光抽运信号（方波扫场）—— 垂直场 0.07 A、偏振片、扫场方向、光路聚焦
 *   02 观测光磁共振谱线（三角波）—— 水平场 0.2 A、方向与地磁水平分量同向、扫频找 87/85
 *   03 测 g 因子（表 1）与地磁（表 2）—— 表 1 只翻水平场；表 2 扫场与水平场一起翻
 */

import { OMRBench } from './scene/bench.js';
import { paintScope, paintSpectrum, paintCompass } from './ui/scope.js';
import { theme, applyTokens, savedTheme, saveTheme } from './ui/theme.js';
import { enhanceRange } from './ui/finetune.js';
import * as O from './core/omr.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const fmt = (v, n = 2) => (Number.isFinite(v) ? v.toFixed(n) : '—');
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** "凹陷压在三角波峰顶/谷底"的判定容差 / MHz（≈ 半个线宽，远小于扫场幅度） */
const ALIGN_TOL = 0.02;

/* ═══════════════════════════════════════════ 状态 */

const state = {
  exp: 'pump',
  tab: 'data',
  lampOn: true,
  temp: 30,
  sweep: 0,              // A —— 扫场电流
  sweepSign: 1,          // 扫场方向（教材的"扫场方向开关"）
  wave: 'square',
  compV: 0,              // A —— 垂直场
  polAngle: 0,           // °
  focus: 20,             // 0~100，最佳 62
  current: 0,            // A —— 水平场
  dir: 1,                // 水平场方向（教材的"水平场方向开关"）
  rfOn: false,
  rfAmp: 0.6,
  rf: 0.65,
  branch: 1,             // +1 波峰 / −1 波谷
  iso: 'Rb87',
  table: 1,              // 1 = 测 g，2 = 测地磁
  showBeam: true,
  showField: true,
};

/** 03 记录：{ table, iso, dir, branch, f, I } */
let rows = [];
let bench = null;
let derived = null;

/* ═══════════════════════════════════════════ 计算 */

function computeDerived() {
  const F = O.fieldsOf(state);
  const cmp = O.sweepCompare(state, { periods: 2, n: 760 });
  // ★ 射频关着就没有凹陷 —— 射频谱的高度也必须归零，否则图和徽标自相矛盾
  const sp = O.rfSpectrum(F.Bax, { rfAmp: state.rfOn ? state.rfAmp : 0, sweep: F.Bsw });
  const pt87 = O.peakTroughFreq(O.ISO[0], F.Bax, F.Bsw);
  const pt85 = O.peakTroughFreq(O.ISO[1], F.Bax, F.Bsw);
  const iso = O.ISO.find((i) => i.key === state.iso) || O.ISO[0];
  // 03 只关心"当前选的那条线"；02 要看"这一频率下都有谁被扫出来"
  const dip = O.dipAt(state.rf, F.Bax, { rfAmp: state.rfAmp, sweep: F.Bsw, iso });
  const dipAny = O.dipAt(state.rf, F.Bax, { rfAmp: state.rfAmp, sweep: F.Bsw });
  const ptCur = state.iso === 'Rb85' ? pt85 : pt87;
  const target = state.branch > 0 ? ptCur.peak : ptCur.trough;
  const alignErr = Math.abs(state.rf - target);
  const aligned = state.rfOn && alignErr <= ALIGN_TOL;
  // ★ 教材规律：三个场同向时 ⁸⁷Rb 的峰、谷都高于 ⁸⁵Rb 的峰、谷。
  //   扫场把每条线拉宽，幅度过大两组端点会交错 —— 这时读数会张冠李戴，
  //   所以既要算出"现在交错没交错"，也要算出"安全上限是多少"。
  const ends = O.endpointOrder(F.Bax, F.Bsw);
  const safeB = O.sweepSafeB(F.Bax);
  const safeA = safeB / O.INSTR.sweepK;
  // 幅度条的分母：垂直场补偿到位、偏振片与聚焦都最佳时的满幅
  const ampMax = O.pumpTrace(
    { ...state, compV: O.INSTR.earthV / O.INSTR.compK, polAngle: O.INSTR.polBest, focus: O.INSTR.focusBest },
    { periods: 1, n: 400 },
  ).amp;
  return {
    F, cmp, sp, dip, dipAny, pt87, pt85, ptCur, target, alignErr, aligned, ampMax,
    ends, safeB, safeA,
  };
}

/* ═══════════════════════════════════════════ 03 数据处理 */

/** 某个 (表, 同位素, 方向) 的波峰/波谷读数 */
function cellOf(iso, dir, table = 1) {
  const rs = rows.filter((r) => r.table === table && r.iso === iso && r.dir === dir);
  const peak = rs.find((r) => r.branch > 0)?.f ?? null;
  const trough = rs.find((r) => r.branch < 0)?.f ?? null;
  return { peak, trough, I: rs[0]?.I ?? null };
}

/** 表 1：正反场求和 → g_F（教材 6-1、6-2） */
function analysisG(isoKey) {
  const iso = O.ISO.find((i) => i.key === isoKey);
  const pos = cellOf(isoKey, 1, 1);
  const neg = cellOf(isoKey, -1, 1);
  const fPlus = pos.peak != null && pos.trough != null ? (pos.peak + pos.trough) / 2 : null;
  const fMinus = neg.peak != null && neg.trough != null ? (neg.peak + neg.trough) / 2 : null;
  const I = pos.I ?? neg.I ?? null;
  const BH = I != null ? I * O.INSTR.coilK : 0;
  const ready = fPlus != null && fMinus != null && BH > 0;
  const gF = ready ? O.gFFromPair(fPlus, fMinus, BH) : 0;
  return {
    iso, pos, neg, fPlus, fMinus, I, BH, ready, gF,
    gTheory: O.gFTheory(iso.I, iso.F),
    Ispin: ready ? O.nuclearSpinFrom(gF, iso.F) : 0,
    n: (pos.peak != null) + (pos.trough != null) + (neg.peak != null) + (neg.trough != null),
  };
}

/** 表 2：扫场与水平场一起翻 → 地磁水平分量（教材 6-3），再与垂直分量合成 */
function analysisEarth() {
  const isoKey = state.iso;
  const iso = O.ISO.find((i) => i.key === isoKey);
  const g = analysisG(isoKey);
  const pos = cellOf(isoKey, 1, 2);
  const neg = cellOf(isoKey, -1, 2);
  const nu1 = pos.peak != null && pos.trough != null ? (pos.peak + pos.trough) / 2 : null;
  const nu2 = neg.peak != null && neg.trough != null ? (neg.peak + neg.trough) / 2 : null;
  const I = pos.I ?? neg.I ?? null;
  // 垂直场抵到 0.07 A 才算测到了 B_v
  const vOk = Math.abs(O.INSTR.earthV - (state.compV || 0) * O.INSTR.compK) <= 0.03;
  const gUse = g.ready ? g.gF : O.gFTheory(iso.I, iso.F);
  const ready = nu1 != null && nu2 != null && vOk;
  const nuE = ready ? Math.abs(nu1 - nu2) / 2 : 0;
  const Bh = ready ? nuE / (gUse * O.CONST.MUB_H) : 0;
  const Bv = vOk ? Math.abs(state.compV) * O.INSTR.compK : 0;
  const vec = O.earthVector(Bh, Bv);
  return {
    iso, pos, neg, nu1, nu2, I, vOk, ready, gUse, gMeasured: g.ready,
    nuE, Bh, Bv, Btot: vec.B, incl: vec.incl,
    n: (pos.peak != null) + (pos.trough != null) + (neg.peak != null) + (neg.trough != null),
  };
}

/* ═══════════════════════════════════════════ 判据 */

const seen = { r87: false, r85: false };

function judges() {
  const d = derived, F = d.F;
  const focusOk = Math.abs(state.focus - O.INSTR.focusBest) <= 8;
  // ★ 01 的方波必须把场**扫过零点**，否则 |B| 不换号，没有光抽运跳变。
  //   01 只剩地磁水平分量（≈0.32 G），所以扫场幅度得大于它 —— 不能用"固定 0.04 A"硬编码。
  const pumpOn = state.lampOn && state.temp >= 45
    && Math.abs(F.Bsw) > Math.abs(F.Bax) * 0.95 && d.cmp.up.amp > 0.02;
  const vOk = Math.abs(F.BvRes) <= 0.02;                     // 垂直场 0.07 A
  const polOk = Math.abs(state.polAngle - O.INSTR.polBest) <= 12;
  const sweepOpp = state.sweepSign < 0;                      // 教材：扫场与地磁水平分量反向
  const bOk = Math.abs(F.B0) >= 0.8;                          // 水平场 ≥ 0.17 A
  // ★ 02/03 只要三角波能扫过共振点（线宽 ≈0.025 G）：给 0.08 G 的余量就够，
  //   再大反而把两条线的端点搅在一起（见 d.ends.crossed）。
  const swOk = Math.abs(F.Bsw) >= 0.08;
  const orderOk = !d.ends.crossed;                            // ⁸⁷Rb 整组仍在 ⁸⁵Rb 右侧
  const alignOk = state.dir > 0 && state.sweepSign > 0;       // 教材：与地磁水平分量、扫场都同向
  // ★ 02 的"找到"= 这个频率下该同位素的凹陷被三角波扫出来了（凹陷出现在示波器上）
  const r87 = state.rfOn && d.dipAny.hits.some((h) => h.iso.key === 'Rb87');
  const r85 = state.rfOn && d.dipAny.hits.some((h) => h.iso.key === 'Rb85');
  if (r87) seen.r87 = true;
  if (r85) seen.r85 = true;
  return { pumpOn, vOk, polOk, sweepOpp, focusOk, bOk, swOk, orderOk, alignOk, r87, r85, aligned: d.aligned };
}

/* ═══════════════════════════════════════════ 渲染 */

/** 凹陷压在三角波哪儿 —— 这是"读波峰 / 读波谷"的唯一依据 */
function posLabel(dip) {
  if (!dip.visible) return '没有凹陷';
  if (dip.edge <= ALIGN_TOL) return dip.near === 'peak' ? '峰顶 ✓' : '谷底 ✓';
  return dip.pos >= 0.5 ? `偏峰 ${(dip.pos * 100).toFixed(0)}%` : `偏谷 ${((1 - dip.pos) * 100).toFixed(0)}%`;
}

function render() {
  const d = derived, F = d.F, J = judges();

  setVal('lamp', state.lampOn ? '开' : '关');
  setVal('temp', `${state.temp.toFixed(0)} ℃`);
  setVal('sweep', `${state.sweep.toFixed(3)} A`);
  setVal('compV', `${state.compV.toFixed(3)} A`);
  setVal('polAng', `${state.polAngle.toFixed(0)}°`);
  setVal('focus', `${state.focus.toFixed(0)}`);
  setVal('current', `${state.current.toFixed(3)} A`);
  setVal('rf', `${state.rf.toFixed(3)} MHz`);
  setVal('rfAmp', `${Math.round(state.rfAmp * 100)} %`);

  /* ── 01 ── */
  const ampPct = d.ampMax > 1e-6 ? clamp(d.cmp.up.amp / d.ampMax, 0, 1) : 0;
  const fillEl = $('[data-amp-fill]');
  if (fillEl) fillEl.style.width = `${(ampPct * 100).toFixed(0)}%`;
  const numEl = $('[data-amp-num]');
  if (numEl) numEl.textContent = `${(ampPct * 100).toFixed(0)}%`;
  setT('p-amp', fmt(d.cmp.up.amp * 62, 1));
  setT('p-eta', (O.hanle(F.BvRes) * 100).toFixed(0));
  setT('p-pol', (O.polFactor(state.polAngle) * 100).toFixed(0));
  setT('p-focus', (O.focusFactor(state.focus) * 100).toFixed(0));
  setT('p-bv', (F.BvRes * 1000).toFixed(0));
  setT('p-sweep', (Math.abs(F.Bsw) * 1000).toFixed(0));
  stepDone('p1', J.pumpOn);
  stepDone('p2', J.pumpOn && J.vOk);
  stepDone('p3', J.pumpOn && J.vOk && J.polOk && J.sweepOpp);
  stepDone('p4', J.pumpOn && J.vOk && J.polOk && J.sweepOpp && J.focusOk);
  judge('pump',
    !J.pumpOn ? '还没有光抽运信号 —— 开灯、池温升到 45 ℃ 以上、方波扫场加到能越过地磁'
      : !J.vOk ? `垂直场还差 ${Math.abs(F.BvRes * 1000).toFixed(0)} mG —— 调到 0.07 A，信号才最大`
        : !J.polOk ? '偏振片角度偏了，圆偏振不纯 —— 转到信号幅度条最满'
          : !J.sweepOpp ? '扫场方向与地磁水平分量同向 —— 按一下「扫场 +」换成反向（教材用指南针判断）'
            : !J.focusOk ? '再前后微调光路聚焦，把信号顶到最满'
              : '光抽运信号已调到最大 ✓ 可以去做磁共振了',
    J.pumpOn && J.vOk && J.polOk && J.sweepOpp && J.focusOk);

  /* ── 02 ── */
  setT('r-B', fmt(F.Bax, 3));
  setT('r-B0', fmt(F.B0, 3));
  setT('r-f87', `${fmt(d.pt87.peak, 3)} / ${fmt(d.pt87.trough, 3)}`);
  setT('r-f85', `${fmt(d.pt85.peak, 3)} / ${fmt(d.pt85.trough, 3)}`);
  setT('r-pos', posLabel(d.dipAny));
  setT('r-badge', d.dipAny.hits.length
    ? d.dipAny.hits.map((h) => h.iso.tag).join(' + ')
    : '扫不到');
  stepDone('r1', J.bOk);
  stepDone('r2', J.swOk);
  stepDone('r3', J.bOk && J.alignOk);
  stepDone('r4', seen.r87);
  stepDone('r5', seen.r85);
  judge('res',
    !J.bOk ? '把水平场加上（0.2 A 左右），B_H = I × 4.68 G/A'
      : !J.swOk ? '扫场太小，场扫不过共振点 —— 加到 0.01 A 以上'
        : !J.orderOk ? `扫场过大：⁸⁵Rb 峰顶已越过 ⁸⁷Rb 谷底，减到 ${(d.safeA * 0.8).toFixed(3)} A 以下`
          : !J.alignOk ? '方向没对齐：水平场与扫场都要跟地磁水平分量同向（看指南针）'
          : !state.rfOn ? '射频关着 —— 按「射频 开」，再用「扫 频」或拖频率找凹陷'
            : seen.r87 && seen.r85 ? '两条共振线都找到了 ✓ 频率高的那条是 ⁸⁷Rb'
              : !seen.r87 ? `还差 ⁸⁷Rb：点「对 ⁸⁷Rb」，或把频率拖到 ${fmt(d.pt87.peak, 3)} MHz（峰）/ ${fmt(d.pt87.trough, 3)} MHz（谷）`
                : `还差 ⁸⁵Rb：点「对 ⁸⁵Rb」，或把频率拖到 ${fmt(d.pt85.peak, 3)} MHz（峰）/ ${fmt(d.pt85.trough, 3)} MHz（谷）`,
    seen.r87 && seen.r85);

  /* ── 03 ── */
  const an87 = analysisG('Rb87');
  const an85 = analysisG('Rb85');
  const anE = analysisEarth();
  const cur = state.iso === 'Rb85' ? an85 : an87;

  renderTable();
  setT('m-n', `${rows.filter((r) => r.table === state.table).length}/8`);
  const iShown = cur.I ?? state.current;
  setT('m-ip', iShown.toFixed(3));
  // ★ 还没记录时 B_H 也要按当前滑杆算：否则刚进 03 会显示"0.200 A → 0.000 G"
  setT('m-bh', (iShown * O.INSTR.coilK).toFixed(3));

  setResult('GF87', an87.ready ? fmt(an87.gF, 4) : '—');
  setResult('GF87-sub', an87.ready
    ? `理论 0.5000 · 差 ${((an87.gF / 0.5 - 1) * 100).toFixed(2)} % · I = ${an87.Ispin.toFixed(2)}`
    : `表 1：正、负向各读波峰与波谷（${an87.n}/4）`);
  setResult('GF85', an85.ready ? fmt(an85.gF, 4) : '—');
  setResult('GF85-sub', an85.ready
    ? `理论 0.3333 · 差 ${((an85.gF / (1 / 3) - 1) * 100).toFixed(2)} % · I = ${an85.Ispin.toFixed(2)}`
    : `表 1：正、负向各读波峰与波谷（${an85.n}/4）`);

  setT('m-nu1', anE.nu1 != null ? anE.nu1.toFixed(4) : '—');
  setT('m-nu2', anE.nu2 != null ? anE.nu2.toFixed(4) : '—');
  setT('m-bearth', anE.ready ? (anE.Bh * 1000).toFixed(0) : '—');
  setT('m-bv', anE.vOk ? (anE.Bv * 1000).toFixed(0) : '—');
  setT('m-btot', anE.ready ? (anE.Btot * 1000).toFixed(0) : '—');
  setT('m-incl', anE.ready ? anE.incl.toFixed(1) : '—');
  setResult('EARTH', anE.ready ? fmt(anE.Btot * 1000, 0) : '—');
  setResult('EARTH-sub', anE.ready
    ? `${anE.iso.tag} · 水平 ${fmt(anE.Bh * 1000, 0)} + 垂直 ${fmt(anE.Bv * 1000, 0)} mG${anE.gMeasured ? '' : '（用理论 g_F）'}`
    : `表 2：${anE.n}/4，扫场与水平场一起翻`);

  judge('measure', measureJudge(an87, an85, anE), measureOk(an87, an85, anE));

  /* ── HUD ── */
  const tag = $('[data-hud-tag]');
  const st = $('[data-hud-state]');
  if (tag) tag.textContent = {
    pump: '实验 01 · 观测光抽运信号',
    res: '实验 02 · 观测光磁共振谱线',
    measure: '实验 03 · 测 g 因子与地磁场',
  }[state.exp];
  if (st) {
    st.textContent = !state.lampOn ? '灯已关'
      : state.exp === 'pump' ? (J.pumpOn ? `信号 ${(d.cmp.up.amp * 62).toFixed(1)} µA` : '等待信号')
        : state.exp === 'res' ? (state.rfOn
          ? `B = ${Math.abs(F.Bax).toFixed(2)} G${F.Bax < 0 ? '（反向）' : ''} · f = ${state.rf.toFixed(3)} MHz`
          : '射频关')
          : `已记 ${rows.filter((r) => r.table === state.table).length}/8`;
  }
  const chip = $('[data-status-text]');
  if (chip) chip.textContent = !state.lampOn ? '光源关闭' : (J.r87 || J.r85) ? '共振中' : '系统就绪';

  draw();
}

function measureOk(a87, a85, aE) {
  if (state.table === 1) return a87.ready && a85.ready;
  return aE.ready;
}

function measureJudge(a87, a85, aE) {
  const d = derived;
  const which = state.branch > 0 ? '峰顶' : '谷底';
  if (!state.rfOn) return '射频关着 —— 按「射频 开」才能看到凹陷';
  if (!d.aligned) {
    const dtxt = (state.rf - d.target) > 0 ? '调低' : '调高';
    return `${state.branch > 0 ? '读波峰' : '读波谷'}：把凹陷拖到三角波${which}（${d.target.toFixed(3)} MHz），现在差 ${d.alignErr.toFixed(3)} MHz —— ${dtxt}一点`;
  }
  if (state.table === 1) {
    if (!a87.ready && !a85.ready) return `表 1：凹陷已压在${which} ✓ 记录；正、负向各读波峰与波谷（${a87.n + a85.n}/8）`;
    if (!a87.ready) return `⁸⁷Rb 还差 ${4 - a87.n} 个读数（正、负向各一次波峰 + 波谷）`;
    if (!a85.ready) return `⁸⁷Rb 已出 g_F = ${a87.gF.toFixed(4)}；再补 ⁸⁵Rb 的 ${4 - a85.n} 个读数`;
    return `表 1 完成 ✓ g_F(87) = ${a87.gF.toFixed(4)}、g_F(85) = ${a85.gF.toFixed(4)} —— 可以去做表 2`;
  }
  if (!aE.vOk) return '垂直场保持 0.07 A（抵消地磁垂直分量），否则 B_v 无从谈起';
  if (!aE.ready) return `表 2：扫场与水平场同向、反向各读波峰与波谷（${aE.n}/4）`;
  return `地磁 B = ${(aE.Btot * 1000).toFixed(0)} mG（水平 ${(aE.Bh * 1000).toFixed(0)} / 垂直 ${(aE.Bv * 1000).toFixed(0)}）✓`;
}

function setVal(key, txt) {
  for (const el of $$(`[data-val="${key}"]`)) el.textContent = txt;
}
function setT(key, txt) {
  for (const el of $$(`[data-t="${key}"]`)) el.textContent = txt;
}
function setResult(key, txt) {
  for (const el of $$(`[data-result="${key}"]`)) el.textContent = txt;
}
function stepDone(key, ok) {
  const el = $(`[data-step="${key}"]`);
  if (el) el.classList.toggle('is-done', !!ok);
}
function judge(key, text, ok) {
  const el = $(`[data-judge="${key}"]`);
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('ok', !!ok);
}

/** 教材表 1 / 表 2 的行：正向 85、正向 87、负向 85、负向 87 */
function renderTable() {
  const tb = $('[data-rows]');
  if (!tb) return;
  const t = state.table;
  const title = $('[data-table-title]');
  if (title) title.innerHTML = t === 1 ? '表 1 · 测 g<sub>F</sub>' : '表 2 · 测地磁';
  const note = $('[data-table-note]');
  if (note) {
    note.innerHTML = t === 1
      ? '表 1：<b>只翻水平场</b>（扫场不动），正、负向各读波峰与波谷；ν<sub>H</sub> = (ν₊+ν₋)/2 → g<sub>F</sub>。'
      : '表 2：<b>扫场与水平场一起翻</b>，正、负向各读波峰与波谷；ν<sub>e</sub> = |ν₁−ν₂|/2 → B<sub>h</sub>。';
    // ★ 波峰 / 谷底指的是**凹陷压在三角波的顶点 / 谷底**，不是频率大小：
    //   扫场反向时顶点的 |B| 可能更小，"波峰"读数反而比"波谷"小 —— 表 1 负向就是这样
    note.innerHTML += '<br><span style="opacity:.72">波峰 / 谷底 = 凹陷压三角波<b>顶点 / 谷底</b>，'
      + '不按频率大小分：扫场反向时顶点的 |B| 可能更小，波峰读数就会比谷底小。</span>';
  }
  const cells = [];
  for (const dir of [1, -1]) {
    for (const iso of O.ISO.slice().reverse()) {   // 教材顺序：85 在前、87 在后
      const c = cellOf(iso.key, dir, t);
      const cur = iso.key === state.iso && dir === state.dir;
      cells.push(`<tr class="${cur ? 'is-current' : ''}">
        <td>${dir > 0 ? '正向' : '负向'}</td>
        <td>${iso.tag}</td>
        <td class="mono">${c.peak != null ? c.peak.toFixed(4) : '—'}</td>
        <td class="mono">${c.trough != null ? c.trough.toFixed(4) : '—'}</td>
      </tr>`);
    }
  }
  tb.innerHTML = cells.join('');
}

/* ═══════════════════════════════════════════ 浮窗折叠 */

function setFold(name, on) {
  for (const el of $$(`[data-inset="${name}"]`)) el.classList.toggle('is-folded', !!on);
  for (const b of $$(`[data-fold="${name}"]`)) b.textContent = on ? '▸' : '▾';
}

/**
 * ★ 特写机位会被左下示波器 / 右下射频谱压住半个画面 —— 切到特写时自动折叠，
 *   离开时只还原"是自动折的"那些（用户自己手动折的不动）。
 */
function setView(name) {
  const close = name === 'cell' || name === 'optics' || name === 'pd';
  for (const el of $$('[data-inset]')) {
    const key = el.dataset.inset;
    if (close) {
      if (!el.classList.contains('is-folded')) { el.dataset.autoFolded = '1'; setFold(key, true); }
    } else if (el.dataset.autoFolded) {
      delete el.dataset.autoFolded;
      setFold(key, false);
    }
  }
  bench?.setView(name);
}

/* ═══════════════════════════════════════════ 两块屏 + 指南针 */

function draw() {
  if (!derived) return;
  drawScope();
  drawSpec();
  drawCompass();
}

function drawScope() {
  const cv = $('[data-scan]');
  if (!cv || !cv.clientWidth) return;
  const d = derived;
  const w = cv.clientWidth || 300, h = cv.clientHeight || 178;
  const ctx = cv.getContext('2d');
  const tr = state.sweepSign > 0 ? d.cmp.up : d.cmp.down;
  // 01：把"扫场换向后的波形"叠成虚线，两条重合 = 地磁水平分量补掉了
  const b = state.exp === 'pump' ? (state.sweepSign > 0 ? d.cmp.down : d.cmp.up) : null;
  paintScope(ctx, w, h, {
    a: tr, b, tMax: tr.t[tr.t.length - 1],
    ch2: { t: tr.t, v: tr.sw },
    ch2Name: `扫场 ${state.wave === 'square' ? '方波' : '三角波'}`,
    markEnds: state.wave === 'triangle',
    note: `${state.wave === 'square' ? '方波' : '三角波'} · 扫场 ${state.sweepSign > 0 ? '+' : '−'}`,
    divY: '0.1 V/div',
    off: !state.lampOn || state.temp < 40,
  });
}

function drawSpec() {
  const cv = $('[data-spec]');
  if (!cv || !cv.clientWidth) return;
  const w = cv.clientWidth || 260, h = cv.clientHeight || 108;
  const ctx = cv.getContext('2d');
  const d = derived;
  const badge = $('[data-spec-badge]');
  const title = $('[data-spec-title]');

  // ★ 横轴用**两档固定量程**（像示波器的 V/div），不做连续自适应：
  //   连续自适应会让"加大水平场电流"时谱线在屏幕上原地不动，看起来像频率不随磁场变。
  //   两档只在工作点跨过 1.3 MHz 时跳一次，档内谱线随电流真实右移。
  const sp = d.sp;
  const need = Math.max(...sp.curves.map((c) => c.hi), state.rf);
  const fMax = need <= 1.32 ? 1.35 : 2.95;
  const marks = state.exp === 'measure'
    ? rows.filter((r) => r.table === state.table).map((r) => ({ f: r.f, dir: r.dir }))
    : [];
  const mG = Math.abs(d.F.Bsw) * 1000;
  const safeMG = d.safeB * 1000;
  paintSpectrum(ctx, w, h, {
    f: sp.f, curves: sp.curves,
    fMin: O.INSTR.rfMin,
    fMax,
    dMax: 0.55,
    fMarker: state.rf,
    focus: state.iso,
    marks,
    // ★ 交错时把话说明白：这不是"频率规律错了"，而是扫场把两条线各拉宽 2k·B_sw，
    //   拉到 ⁸⁵Rb 的峰顶越过 ⁸⁷Rb 的谷底，四条端点就串在一起了。
    note: d.ends.crossed
      ? `扫场 ±${mG.toFixed(0)} > 安全 ${safeMG.toFixed(0)} mG：两组峰谷已交错`
      : `扫场 ±${mG.toFixed(0)} mG · 安全上限 ${safeMG.toFixed(0)}`,
    warn: d.ends.crossed,
  });
  if (badge) badge.textContent = !state.rfOn ? '射频关'
    : d.dipAny.hits.length ? d.dipAny.hits.map((h2) => h2.iso.tag).join('+')
      : '无凹陷';
  if (title) title.textContent = '射频谱 · 平台两端 = 谷 / 峰';
}

function drawCompass() {
  const cv = $('[data-compass]');
  if (!cv) return;
  const w = cv.clientWidth || 198, h = cv.clientHeight || 62;
  const ctx = cv.getContext('2d');
  const Bh = (state.current || 0) * (state.dir ?? 1) * O.INSTR.coilK;
  const Bs = (state.sweepSign ?? 1) * ((state.sweep || 0) * O.INSTR.sweepK + O.INSTR.sweepDC);
  paintCompass(ctx, w, h, { earth: O.INSTR.earthH, horiz: Bh, sweep: Bs });
  const el = $('[data-compass-txt]');
  if (el) {
    const rel = (v) => (Math.abs(v) < 0.005 ? '关' : v > 0 ? '同向' : '反向');
    el.textContent = `扫场 ${rel(Bs)} · 水平场 ${rel(Bh)}`;
  }
}

/* ═══════════════════════════════════════════ 交互 */

function applyState(patch) {
  const prevDir = state.dir, prevI = state.current;
  Object.assign(state, patch);
  // ★ 翻水平场后 |B_ax| 可能只剩一半（0.2 A 正向 1.26 G → 反向 0.62 G），
  //   两条同位素线的间隔跟着缩一半，同样的扫场幅度就会把 ⁸⁷Rb 与 ⁸⁵Rb 的端点拉叠。
  //   这里跟着把扫场收回安全值 —— 相当于实验里看到两条线糊在一起就拧小扫场旋钮。
  //   只在"翻方向 / 改电流"时自动收；手动拖扫场滑杆不受限（那是给人看的探究）。
  if ((state.exp === 'res' || state.exp === 'measure')
    && (state.dir !== prevDir || state.current !== prevI)) {
    const cap = O.sweepSafeA(O.fieldsOf(state).Bax) * 0.8;
    if (state.sweep > cap) {
      state.sweep = Math.max(O.INSTR.sweepMin, Math.round(cap * 1000) / 1000);
      patch.sweep = state.sweep;
    }
  }
  syncSliders(patch);
  if (bench) bench.setState(patch);
  derived = computeDerived();
  render();
}

function syncSliders(patch) {
  for (const k of Object.keys(patch)) {
    if (typeof patch[k] !== 'number') continue;
    for (const el of $$(`input[data-slider="${k}"]`)) {
      if (Number(el.value) !== patch[k]) el.value = String(patch[k]);
    }
  }
}

function setExp(name) {
  state.exp = name;
  if (name === 'res' || name === 'measure') {
    const fix = {};
    if (state.temp < 50) fix.temp = 55;
    // ★ 02/03 的扫场只要比线宽（0.025 G）大就行：默认 0.012 A ≈ 0.11 G。
    //   再往上 ⁸⁷Rb 的谷底会被 ⁸⁵Rb 的峰顶越过（临界 ≈0.027 A @ 0.2 A），
    //   教材"⁸⁷Rb 的峰和谷都更大"的规律就看不出来了 —— 所以超限自动收回来。
    const cur = Math.abs(state.current) < 0.1 ? 0.2 : state.current;
    const safeA = O.sweepSafeA(O.fieldsOf({ ...state, current: cur }).Bax);
    const want = Math.min(O.INSTR.sweepDefault, safeA * 0.8);
    if (state.sweep < O.INSTR.sweepMin || state.sweep > safeA * 0.95) fix.sweep = want;
    // 教材 3(1)：水平场预置 0.2 A（02、03 都要）
    if (Math.abs(state.current) < 0.1) fix.current = 0.2;
    // 01 已经把光路聚焦好了，02/03 沿用
    if (Math.abs(state.focus - O.INSTR.focusBest) > 8) fix.focus = O.INSTR.focusBest;
    // ★ 进 02/03 自动开射频：教材这一步就是"加射频场"，开关关着时拖频率毫无反应
    if (!state.rfOn) fix.rfOn = true;
    if (Object.keys(fix).length) {
      Object.assign(state, fix);
      syncSliders(fix);
      bench?.setState(fix);
    }
    applyState({ wave: 'triangle' });
  }
  if (name === 'pump') {
    // 教材 2：01 只加扫场 + 垂直场，水平场必须在零位，否则场不过零、方波没有尖峰
    //       方波要过零，扫场幅度得大于剩余地磁（≈0.32 G → 0.035 A 起）
    applyState({ wave: 'square', current: 0, dir: 1, sweep: Math.max(state.sweep, O.INSTR.sweepPump) });
  }

  $$('.exp-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.exp === name));
  $$('[data-exp-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.expPane === name));
  const titles = { pump: '光抽运操作台', res: '磁共振操作台', measure: '测量操作台' };
  const ct = $('[data-ctrl-title]');
  if (ct) ct.textContent = titles[name] || '操作台';
  syncToggles();
  schedule();
}

function setTab(name) {
  state.tab = name;
  $$('.tab').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === name));
  $$('.tab-pane').forEach((p) => p.classList.toggle('is-active', p.dataset.pane === name));
}

function applyTheme(name) {
  applyTokens(name);
  document.documentElement.dataset.theme = name;
  if (bench) bench.applyTheme();
  const btn = $('[data-toggle-theme]');
  if (btn) btn.textContent = name === 'light' ? '深色主题' : '浅色主题';
  saveTheme(name);
  draw();
}

/* ═══════════════════════════════════════════ 扫频 / 记录 */

const round3 = (v) => Math.round(v * 1000) / 1000;

/**
 * 「对准波峰 / 谷底」：直接把射频频率设到三角波端点对应的共振频率。
 * ★ 原来叫"自动寻峰"，但扫场法里凹陷深度几乎处处相同（线宽 ≪ 扫场幅度），
 *   "找最深"没有意义 —— 要定的是**凹陷压在三角波哪个位置**。
 */
function autoPeak() {
  const iso = O.ISO.find((i) => i.key === state.iso) || O.ISO[0];
  // 02 的按钮写的是"对准波峰"，就固定找峰顶；03 才跟"读波峰/读波谷"走
  const br = state.exp === 'res' ? 1 : state.branch;
  const pt = O.peakTroughFreq(iso, derived.F.Bax, derived.F.Bsw);
  const f = clamp(round3(br > 0 ? pt.peak : pt.trough), O.INSTR.rfMin, O.INSTR.rfMax);
  applyState(state.exp === 'res' ? { rfOn: true, rf: f, branch: 1 } : { rfOn: true, rf: f });
  syncToggles();
  flash(`已把凹陷对到三角波${br > 0 ? '峰顶' : '谷底'}：${f.toFixed(3)} MHz`);
}

function runScan() {
  if (runScan._t) clearInterval(runScan._t);
  applyState({ rfOn: true });
  syncToggles();
  const t0 = performance.now();
  runScan._t = setInterval(() => {
    const k = clamp((performance.now() - t0) / 2200, 0, 1);
    applyState({ rf: +(O.INSTR.rfMin + (O.INSTR.rfMax - O.INSTR.rfMin) * k).toFixed(3) });
    if (k >= 1) { clearInterval(runScan._t); runScan._t = 0; }
  }, 40);
}

function record() {
  const d = derived;
  const iso = O.ISO.find((i) => i.key === state.iso) || O.ISO[0];
  if (!state.rfOn) { flash('射频关着 —— 先按「射频 开」，否则示波器上只有平线'); return; }
  if (Math.abs(d.F.Bsw) < 0.08) {
    flash(`扫场太小（±${(Math.abs(d.F.Bsw) * 1000).toFixed(0)} mG）：三角波扫不过共振点，加到 0.01 A 以上`);
    return;
  }
  // ★ 扫场太大 → ⁸⁵Rb 的峰顶越过 ⁸⁷Rb 的谷底，示波器上两条线的凹陷交错在一起，
  //   此时读数会张冠李戴（教材的前提是"⁸⁷Rb 的峰、谷都更大"），必须先减扫场。
  if (d.ends.crossed) {
    const f87min = Math.min(...d.ends.list.filter((e) => e.iso.key === 'Rb87').map((e) => e.f));
    const f85max = Math.max(...d.ends.list.filter((e) => e.iso.key === 'Rb85').map((e) => e.f));
    flash(`扫场过大：⁸⁵Rb 峰顶 ${f85max.toFixed(3)} 已越过 ⁸⁷Rb 谷底 ${f87min.toFixed(3)}，`
      + `两条线交错 —— 把扫场减到 ${(d.safeA * 0.8).toFixed(3)} A 以下`);
    return;
  }
  if (state.table === 2 && state.dir !== state.sweepSign) {
    flash('表 2 要求扫场与水平场同向：把两个方向开关拨到一致');
    return;
  }
  // ★ 波峰 / 波谷 = 凹陷压在三角波的顶点 / 谷底，不是"线心两侧的色散分量"
  if (!d.aligned) {
    const which = state.branch > 0 ? '峰顶' : '谷底';
    flash(`先把这个凹陷拖到三角波${which}（${d.target.toFixed(3)} MHz）再记录，现在差 ${d.alignErr.toFixed(3)} MHz`);
    return;
  }
  const key = iso.key;
  rows = rows.filter((r) => !(r.table === state.table && r.iso === key && r.dir === state.dir && r.branch === state.branch));
  rows.push({ table: state.table, iso: key, dir: state.dir, branch: state.branch, f: state.rf, I: state.current });
  flash(`已记录 表${state.table} · ${iso.tag} ${state.dir > 0 ? '正向' : '负向'} ${state.branch > 0 ? '波峰' : '波谷'}：${state.rf.toFixed(3)} MHz`);
  schedule();
}

function flash(msg) {
  const el = $('[data-toast]');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('is-on');
  clearTimeout(flash._t);
  flash._t = setTimeout(() => el.classList.remove('is-on'), 2600);
}

function syncToggles() {
  for (const b of $$('[data-toggle="lamp"]')) {
    b.classList.toggle('is-on', state.lampOn); b.textContent = state.lampOn ? '灯 开' : '灯 关';
  }
  for (const b of $$('[data-toggle="rf"]')) {
    b.classList.toggle('is-on', state.rfOn); b.textContent = state.rfOn ? '射频 开' : '射频 关';
  }
  for (const b of $$('[data-toggle="sweepSign"]')) {
    b.classList.toggle('is-on', state.sweepSign < 0);
    b.textContent = state.sweepSign > 0 ? '扫场 +' : '扫场 −';
  }
  for (const b of $$('[data-toggle="dir"]')) {
    b.classList.toggle('is-on', state.dir < 0);
    b.textContent = state.dir > 0 ? '水平场 +B' : '水平场 −B';
  }
  for (const b of $$('[data-toggle="branch"]')) {
    b.classList.toggle('is-on', state.branch > 0);
    b.textContent = state.branch > 0 ? '读波峰' : '读波谷';
  }
  for (const b of $$('[data-toggle="wave"]')) {
    b.classList.toggle('is-on', state.wave === 'square');
    b.textContent = state.wave === 'square' ? '方波' : '三角波';
  }
  for (const b of $$('[data-toggle="beam"]')) b.classList.toggle('is-on', state.showBeam);
  for (const b of $$('[data-toggle="field"]')) b.classList.toggle('is-on', state.showField);
  for (const b of $$('[data-table]')) b.classList.toggle('is-active', Number(b.dataset.table) === state.table);
  syncIso();
}

function syncIso() {
  $$('[data-iso]').forEach((b) => b.classList.toggle('is-active', b.dataset.iso === state.iso));
}

/* ═══════════════════════════════════════════ 启动 */

function boot() {
  bench = new OMRBench($('#stage'));
  bench.setState(state);

  for (const el of $$('input[type="range"][data-slider]')) {
    const key = el.dataset.slider;
    el.value = String(state[key]);
    const push = () => {
      const patch = { [key]: Number(el.value) };
      // ★ 拖"射频频率"就是想看共振：射频没开就顺手打开，否则拖了完全没有反应
      if (key === 'rf' && (state.exp === 'res' || state.exp === 'measure') && !state.rfOn) patch.rfOn = true;
      applyState(patch);
      if (patch.rfOn) syncToggles();
    };
    el.addEventListener('input', push);
    enhanceRange(el, { onStep: push });
  }

  $$('[data-toggle]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.toggle;
    if (k === 'lamp') applyState({ lampOn: !state.lampOn });
    else if (k === 'rf') applyState({ rfOn: !state.rfOn });
    else if (k === 'sweepSign') {
      applyState({ sweepSign: -state.sweepSign });
      flash(`扫场换向：${state.sweepSign > 0 ? '+' : '−'}`);
    } else if (k === 'dir') {
      // ★ 教材：表 1 只翻水平场，扫场不动 → 两个方向开关必须解耦
      applyState({ dir: -state.dir });
      flash(`水平场换向：${state.dir > 0 ? '+B' : '−B'}`);
    } else if (k === 'branch') {
      applyState({ branch: -state.branch });
    } else if (k === 'wave') {
      applyState({ wave: state.wave === 'square' ? 'triangle' : 'square' });
    } else if (k === 'beam') applyState({ showBeam: !state.showBeam });
    else if (k === 'field') applyState({ showField: !state.showField });
    syncToggles();
  }));

  $$('[data-table]').forEach((b) => b.addEventListener('click', () => {
    applyState({ table: Number(b.dataset.table) });
    syncToggles();
    draw();
  }));

  $$('.exp-btn').forEach((b) => b.addEventListener('click', () => setExp(b.dataset.exp)));
  $$('.tab').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  $$('[data-view]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
  $$('[data-fold]').forEach((b) => b.addEventListener('click', () => {
    const el = $(`[data-inset="${b.dataset.fold}"]`);
    const on = !el?.classList.contains('is-folded');
    if (el) delete el.dataset.autoFolded;      // 用户手动操作后不再被视角还原
    setFold(b.dataset.fold, on);
    draw();
  }));

  const onAll = (sel, fn) => $$(sel).forEach((b) => b.addEventListener('click', fn));
  onAll('[data-act="scan"]', runScan);
  onAll('[data-act="peak"]', autoPeak);
  onAll('[data-act="record"]', record);
  onAll('[data-act="clear"]', () => { rows = []; flash('记录已清空'); schedule(); });
  onAll('[data-act="prepare"]', () => {
    // 教材 1 准备：垂直场、水平场、扫场都调到最小
    applyState({ current: 0, dir: 1, compV: 0, sweep: 0, sweepSign: 1, wave: 'square' });
    syncToggles();
    flash('三只旋钮已归零 —— 现在升池温、开灯');
  });

  $$('[data-iso]').forEach((b) => b.addEventListener('click', () => {
    state.iso = b.dataset.iso;
    syncIso();
    // 02 里点"⁸⁷Rb / ⁸⁵Rb"= 找这一条线：直接对到它的峰顶，不用盲拖
    if (state.exp === 'res') {
      const iso = O.ISO.find((i) => i.key === state.iso) || O.ISO[0];
      const pt = O.peakTroughFreq(iso, derived.F.Bax, derived.F.Bsw);
      applyState({ rfOn: true, rf: clamp(round3(pt.peak), O.INSTR.rfMin, O.INSTR.rfMax) });
      syncToggles();
    }
    schedule();
  }));

  const tb = $('[data-toggle-theme]');
  if (tb) tb.addEventListener('click', () => applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light'));
  const hb = $('[data-toggle-help]');
  if (hb) hb.addEventListener('click', () => { const m = $('.modal'); if (m) m.hidden = false; });
  $$('[data-close]').forEach((b) => b.addEventListener('click', () => { const m = $('.modal'); if (m) m.hidden = true; }));

  onAll('[data-act="reset"]', () => {
    Object.assign(state, {
      lampOn: true, temp: 30, sweep: 0, sweepSign: 1, wave: 'square',
      compV: 0, polAngle: 0, focus: 20, current: 0, dir: 1,
      rfOn: false, rfAmp: 0.6, rf: 0.65, branch: 1, table: 1,
    });
    rows = [];
    $$('input[type="range"][data-slider]').forEach((el) => { el.value = String(state[el.dataset.slider]); });
    if (bench) bench.setState(state);
    syncToggles();
    schedule();
  });

  if (window.ResizeObserver) {
    const ro = new ResizeObserver(() => bench.resize());
    ro.observe($('#stage'));
  }
  setTimeout(() => bench.resize(), 300);
  window.addEventListener('resize', () => {
    bench.resize();
    clearTimeout(boot._r);
    boot._r = setTimeout(draw, 120);
  });

  applyTheme(savedTheme());
  syncToggles();
  setExp('pump');
  derived = computeDerived();
  render();

  const q = new URLSearchParams(location.search);
  if (q.get('exp')) setExp(q.get('exp'));
  if (q.get('skipintro')) { const m = $('.modal'); if (m) m.hidden = true; }
}

const schedule = () => { derived = computeDerived(); render(); };

document.addEventListener('DOMContentLoaded', boot);

window.__om = {
  get state() { return state; },
  get bench() { return bench; },
  get derived() { return derived; },
  get rows() { return rows; },
  setExp, setTab, applyTheme, applyState, autoPeak, runScan, record,
  analysisG, analysisEarth, cellOf, O,
  recompute: () => { derived = computeDerived(); render(); },
};
