/**
 * 太阳能电池特性实验 —— 主控制器
 * 物理引擎（core/solar.js）→ 3D 装置（scene/bench.js）→ 数据表 / 曲线 / 判据
 *
 * 四个子实验（太阳能电池特性实验仪）：
 *   01 暗伏安特性：关灯 + 遮光罩 + 负载箱 50 Ω → 电压源 0~8 V 正向 / 反向读 V、I
 *   02 光强关系：光探头测 P(d) 验证平方反比；换三种电池板测 Voc、Isc 随 P 的变化
 *   03 输出特性：固定光强，负载箱 0~9999 Ω 逐点读 V、I、P → Pmax、FF、η
 *   04 结果分析：三种组件的 Pmax / FF / η 对比与结论
 */
import {
  INSTR, CELLS, CELL_KEYS, clamp, trueLight, vocAt, iscAt, loadPoint, darkSource,
  darkAtSource, readVoltage, readCurrent, readLight, digitsToR, rToDigits,
  analyzeOutput, fitLine, AUTO_LOAD_R,
} from './core/solar.js';
import { SolarBench } from './scene/bench.js';
import { MiniChart } from './ui/chart.js';
import { theme, applyTokens, savedTheme, saveTheme } from './ui/theme.js';

const DISTS = INSTR.distances;                       // 15, 20, …, 50 cm
const DARK_FWD_T = [0, 0.3, 0.6, 0.9, 1.2, 1.5, 1.8, 2.1, 2.4, 2.7, 3.0];
const DARK_REV_T = [-1, -2, -3, -4, -5, -6, -7];
const FWD_MIN = 9, REV_MIN = 5;                      // 暗态达标点数
const PL_MIN = 6, VOC_MIN = 6, ISC_MIN = 6;          // 光强实验达标点数
const HEAT_SEC = INSTR.lampHeatSec;

// ═══════════════════════════════════════════ 状态
const state = {
  exp: 'dark',
  // 装置
  lampOn: false, heating: false, heatT0: 0, lampGlow: 0,
  cover: true, cell: 'mono', dist: 30,
  // 主机
  rangeI: 200, rangeV: 20, lightRange: 2000, convActive: 'voltage',
  sourceV: 0, darkDir: 'fwd',
  loadDigits: { 1000: 0, 100: 0, 10: 5, 1: 0 },      // 50 Ω
  // 02 测量对象
  lmode: 'P',
  // 曲线子图选择
  pick: { dark: 'all', light: 'Pd', out: 'iv' },
};

/** 记录表：全部存「表头读数」（已含噪声与量化） */
const rec = {
  dark: { mono: [], poly: [], amorph: [] },          // { dir, Us, V, I(mA), rangeV, rangeI }
  light: { P: {}, voc: { mono: {}, poly: {}, amorph: {} }, isc: { mono: {}, poly: {}, amorph: {} } },
  out: { mono: [], poly: [], amorph: [] },           // { R, V, ImA, I(A), P(W), rangeV, rangeI }
  outCond: {},                                       // cell → { d, P }（首点时冻结）
};

const EXP_META = {
  dark: { title: '实验 01 · 暗伏安特性', ctrl: '暗伏安特性', view: 'iso' },
  light: { title: '实验 02 · 光强与 Voc / Isc', ctrl: '光强关系', view: 'rail' },
  out: { title: '实验 03 · 输出特性与效率', ctrl: '输出特性', view: 'iso' },
  result: { title: '实验 04 · 结果分析', ctrl: '结果分析', view: 'iso' },
};

// ═══════════════════════════════════════════ DOM 工具
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const setT = (k, txt) => $$(`[data-t="${k}"]`).forEach((el) => { el.textContent = txt; });
const setH = (k, html) => $$(`[data-t="${k}"]`).forEach((el) => { el.innerHTML = html; });
const putRows = (name, html) => $$(`[data-rows="${name}"]`).forEach((tb) => { tb.innerHTML = html; });

const bench = new SolarBench($('#stage'));
const chart = new MiniChart($('[data-chart="main"]'), {
  xLabel: 'V / V', yLabel: 'I / mA', color: 'cyan', autoScale: true, xZero: true,
});
chart.setCurve(null);
const barsCv = $('[data-chart="bars"]');

// ═══════════════════════════════════════════ 派生量
const Rload = () => digitsToR(state.loadDigits);
const attach = () => (state.exp === 'light' && state.lmode === 'P' ? 'probe' : 'cell');
const wiring = () => {
  if (state.exp === 'dark') return 'dark';
  if (state.exp === 'out') return 'load';
  if (state.exp === 'light') return state.lmode === 'P' ? 'probe' : (state.lmode === 'voc' ? 'voc' : 'isc');
  return 'none';
};
const lampReady = () => state.lampOn && !state.heating && state.lampGlow >= 1;
const glowNow = () => (state.lampOn ? clamp(state.lampGlow, 0, 1) : 0);
/** 光探头处光强真值（含预热爬升） */
const Pprobe = () => trueLight(state.dist) * glowNow();
/** 电池板受光光强真值（遮光罩挡住为 0） */
const Pcell = () => (state.cover ? 0 : trueLight(state.dist) * glowNow());

/** 表头实时读数（含噪声 / 量化 / 超量程），按状态缓存 */
let _live = null, _liveKey = '';
function liveMeters() {
  const key = [state.exp, state.cell, state.dist, state.cover ? 1 : 0, state.lampOn ? 1 : 0,
    state.lampGlow.toFixed(4), state.rangeI, state.rangeV, state.lightRange, state.convActive,
    state.sourceV.toFixed(2), state.darkDir, Rload(), state.lmode].join('|');
  if (_live && key === _liveKey) return _live;
  _liveKey = key;
  const w = wiring(), d = state.dist;
  let Ird, Vrd, Vtrue = 0, Itrue = 0, Ptrue = 0;
  if (w === 'dark') {
    const r = darkAtSource(state.sourceV, state.darkDir === 'fwd', state.cell);
    Vtrue = r.V; Itrue = r.I;
    const seed = `d|${state.cell}|${state.darkDir}|${state.sourceV.toFixed(2)}`;
    Ird = readCurrent(r.I / 1000, state.rangeI, seed);
    Vrd = readVoltage(r.V, state.rangeV, seed);
  } else if (w === 'isc') {
    Ptrue = Pcell(); Itrue = iscAt(Ptrue, state.cell) * 1000;
    Ird = readCurrent(Itrue / 1000, state.rangeI, `isc|${state.cell}|${d}`);
    Vrd = readVoltage(0, state.rangeV, 'zero');
  } else if (w === 'load') {
    Ptrue = Pcell();
    const lp = loadPoint(Ptrue, Rload(), state.cell);
    Vtrue = lp.V; Itrue = lp.I * 1000;
    const seed = `o|${state.cell}|${Rload()}|${d}`;
    Ird = readCurrent(lp.I, state.rangeI, seed);
    Vrd = readVoltage(lp.V, state.rangeV, seed);
  } else if (w === 'voc') {
    Ptrue = Pcell(); Vtrue = vocAt(Ptrue, state.cell);
    Ird = readCurrent(0, state.rangeI, 'zero');
    Vrd = readVoltage(Vtrue, state.rangeV, `voc|${state.cell}|${d}`);
  } else {
    Ird = readCurrent(0, state.rangeI, 'zero');
    Vrd = readVoltage(0, state.rangeV, 'zero');
  }
  const botIsLight = state.convActive === 'light';
  const bot = botIsLight ? readLight(w === 'probe' ? Pprobe() : 0, state.lightRange, `p|${d}`) : Vrd;
  _live = { w, Ird, Vrd, bot, botIsLight, Vtrue, Itrue, Ptrue };
  return _live;
}

/** 当前子实验能否读数的条件检查 */
function gate(exp = state.exp) {
  const r = [];
  if (exp === 'dark') {
    if (state.lampOn) r.push('光源还亮着');
    if (!state.cover) r.push('遮光罩没装上');
    if (Rload() !== INSTR.protectR) r.push(`负载箱不是 50 Ω（现在 ${Rload()} Ω）`);
    if (state.convActive !== 'voltage') r.push('「测量转换」要切到电压测量');
  } else if (exp === 'light') {
    if (!state.lampOn) r.push('光源没开');
    else if (!lampReady()) r.push('卤钨灯还在预热');
    if (state.lmode === 'P') {
      if (state.convActive !== 'light') r.push('「测量转换」要切到光强测量');
    } else {
      if (state.cover) r.push('遮光罩挡住了光');
      if (state.lmode === 'voc' && state.convActive !== 'voltage') r.push('「测量转换」要切到电压测量');
    }
  } else if (exp === 'out') {
    if (!state.lampOn) r.push('光源没开');
    else if (!lampReady()) r.push('卤钨灯还在预热');
    if (state.cover) r.push('遮光罩挡住了光');
    if (state.convActive !== 'voltage') r.push('「测量转换」要切到电压测量');
  }
  return { ok: r.length === 0, reasons: r };
}

const outDrift = () => {
  const c = rec.outCond[state.cell];
  return c && c.d !== state.dist ? c : null;
};

function darkCounts(cell = state.cell) {
  const l = rec.dark[cell];
  return { fwd: l.filter((p) => p.dir === 'fwd').length, rev: l.filter((p) => p.dir === 'rev').length, n: l.length };
}
function lightCounts(cell = state.cell) {
  const L = rec.light;
  return { P: Object.keys(L.P).length, voc: Object.keys(L.voc[cell]).length, isc: Object.keys(L.isc[cell]).length };
}
/** 同一距离同时有 P 与 (Voc/Isc) 的行 */
function pairedLight(cell = state.cell) {
  return DISTS.filter((d) => Number.isFinite(rec.light.P[d])).map((d) => ({
    d, P: rec.light.P[d], voc: rec.light.voc[cell][d], isc: rec.light.isc[cell][d],
  }));
}
function lightFits(cell = state.cell) {
  const pp = pairedLight(cell);
  const pi = pp.filter((p) => Number.isFinite(p.isc) && p.P > 0);
  const pv = pp.filter((p) => Number.isFinite(p.voc) && p.P > 0 && p.voc > 0);
  const fi = pi.length >= 2 ? fitLine(pi.map((p) => p.P), pi.map((p) => p.isc)) : null;
  const fv = pv.length >= 2 ? fitLine(pv.map((p) => Math.log(p.P)), pv.map((p) => p.voc)) : null;
  return { pp, pi, pv, fi, fv };
}
/** 输出特性分析（全部用记录的表头读数）；数据不足返回 null */
function outAnalysis(cell = state.cell) {
  const pts = rec.out[cell] || [];
  const cond = rec.outCond[cell];
  if (pts.length < 2 || !cond) return null;
  const a = analyzeOutput({ P: cond.P, pts });
  return { ...a, cond, pts, cell };
}
const completeOut = (cell = state.cell) => { const a = outAnalysis(cell); return !!(a && a.complete); };

// ═══════════════════════════════════════════ 渲染
function renderAll() {
  renderControls();
  renderReadout();
  renderTables();
  renderJudges();
  renderChart();
  renderResults();
}

function renderControls() {
  // 光源 / 遮光罩
  $$('[data-action="lamp"]').forEach((b) => {
    b.textContent = state.lampOn ? (state.heating ? `预热中 ${Math.round(state.lampGlow * 100)} %` : '关闭光源') : '打开光源';
    b.classList.toggle('btn-primary', !state.lampOn);
    b.classList.toggle('btn-ghost', state.lampOn);
  });
  $$('[data-action="cover"]').forEach((b) => {
    b.textContent = state.cover ? '取下遮光罩' : '装上遮光罩';
    const probe = attach() === 'probe';
    b.disabled = probe;
    b.title = probe ? '支架上装的是光探头，不能罩遮光罩' : '';
  });
  // 电池板
  $$('[data-cell]').forEach((b) => {
    const on = b.dataset.cell === state.cell;
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  // 距离 / 电压源
  $$('[data-slider="dist"]').forEach((el) => { if (Number(el.value) !== state.dist) el.value = String(state.dist); });
  $$('[data-val="dist"]').forEach((el) => { el.textContent = String(state.dist); });
  $$('[data-slider="sourceV"]').forEach((el) => { if (Math.abs(Number(el.value) - state.sourceV) > 1e-6) el.value = String(state.sourceV); });
  $$('[data-val="sourceV"]').forEach((el) => { el.textContent = state.sourceV.toFixed(2); });
  $$('[data-dir]').forEach((b) => {
    const on = b.dataset.dir === state.darkDir;
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  // 02 测量对象
  $$('[data-lmode]').forEach((b) => {
    const on = b.dataset.lmode === state.lmode;
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  // 量程 / 转换
  $$('[data-rangei]').forEach((b) => b.classList.toggle('is-on', Number(b.dataset.rangei) === state.rangeI));
  $$('[data-rangev]').forEach((b) => b.classList.toggle('is-on', Number(b.dataset.rangev) === state.rangeV));
  $$('[data-lightrange]').forEach((b) => b.classList.toggle('is-on', Number(b.dataset.lightrange) === state.lightRange));
  $$('[data-conv]').forEach((b) => b.classList.toggle('is-on', b.dataset.conv === state.convActive));
  // 负载箱
  $$('[data-load-show]').forEach((el) => { el.textContent = String(state.loadDigits[el.dataset.loadShow] | 0); });
  setT('load-R', String(Rload()));
}

const fmtIrd = (r) => (r.over ? 'oL' : r.value.toFixed(r.range === 2 ? 3 : 1));
const fmtVrd = (r) => (r.over ? 'oL' : r.value.toFixed(r.range === 2 ? 3 : 2));
const fmtLight = (r) => (r.over ? 'oL' : r.value.toFixed(r.range === 200 ? 1 : 0));

function renderReadout() {
  const m = liveMeters();
  setT('rd-lamp', !state.lampOn ? '关' : (lampReady() ? '已稳定' : `预热 ${Math.round(state.lampGlow * 100)} %`));
  const who = attach() === 'probe' ? '光探头' : `${CELLS[state.cell].name}${state.cover ? ' + 遮光罩' : ''}`;
  setT('rd-dev', `${state.dist} cm · ${who}`);
  $$('[data-rdrow="us"]').forEach((tr) => { tr.hidden = state.exp !== 'dark'; });
  $$('[data-rdrow="load"]').forEach((tr) => { tr.hidden = state.exp !== 'out'; });
  setT('rd-us', state.sourceV.toFixed(2));
  setT('rd-R', String(Rload()));
  setT('rd-I', fmtIrd(m.Ird));
  setT('rd-I-r', `mA · ${m.Ird.range} 档`);
  setT('rd-bot-k', m.botIsLight ? '光强表 P' : '电压表 V');
  setT('rd-bot', m.botIsLight ? fmtLight(m.bot) : fmtVrd(m.bot));
  setT('rd-bot-r', m.botIsLight ? `W/m² · ${state.lightRange} 档` : `V · ${state.rangeV} 档`);

  let st;
  if (state.exp === 'result') st = '—';
  else if (state.exp === 'light' && state.lmode === 'isc') {
    // 短路电流只看电流表：只要灯到温、电池受光即可
    const r = [];
    if (!state.lampOn) r.push('光源没开'); else if (!lampReady()) r.push('卤钨灯还在预热');
    if (state.cover) r.push('遮光罩挡住了光');
    st = r.length ? r[0] : '可读数';
  } else {
    const g = gate();
    st = g.ok ? '可读数' : g.reasons[0];
  }
  setT('rd-st', st);

  // 右栏「当前读数」
  setT('cur-v', m.botIsLight ? '—' : fmtVrd(m.bot));
  setT('cur-p', m.botIsLight ? fmtLight(m.bot) : '—');
  setT('cur-i', fmtIrd(m.Ird));
  setT('cur-us', state.sourceV.toFixed(2));
  setT('cur-R', String(Rload()));
  setT('cur-dir', state.darkDir === 'fwd' ? '正向接法' : '反向接法');
  setT('cur-mode', state.lmode === 'P' ? '光强 P' : (state.lmode === 'voc' ? '开路电压 Voc' : '短路电流 Isc'));
  setT('cur-pw', m.w === 'load' && !m.Ird.over && !m.Vrd.over ? (m.Ird.value * m.Vrd.value).toFixed(2) : '—');
}

function setJudge(key, html, kind = '') {
  $$(`[data-judge="${key}"]`).forEach((el) => {
    el.innerHTML = html;
    el.classList.toggle('ok', kind === 'ok');
    el.classList.toggle('bad', kind === 'bad');
  });
}

function renderJudges() {
  // 光源
  if (!state.lampOn) setJudge('lamp', '光源关闭（暗态可测；做光照实验先开灯）');
  else if (!lampReady()) setJudge('lamp', `卤钨灯预热中… ${Math.round(state.lampGlow * 100)} %（光强还在爬升，读数无效）`);
  else setJudge('lamp', '已预热稳定 ✓ 光强不再漂移', 'ok');

  // 负载箱
  const R = Rload();
  if (state.exp === 'dark') {
    setJudge('load', R === INSTR.protectR ? '50 Ω ✓ 作保护电阻' : `现在是 ${R} Ω —— 暗态测量必须置 50 Ω（×10 档拨到 5）`, R === INSTR.protectR ? 'ok' : 'bad');
  } else if (state.exp === 'out') {
    const tag = R === 0 ? '（短路）' : (R >= 9999 ? '（开路附近）' : '');
    setJudge('load', `作负载：R = ${R} Ω ${tag} —— 用 ▲▼ 或点三维装置上的旋钮改数字`);
  } else {
    setJudge('load', '本实验不用负载箱（保持 50 Ω 即可）');
  }

  // 01
  const gd = gate('dark');
  setJudge('dark-gate', gd.ok ? '条件满足：灯灭 · 遮光罩已装 · 50 Ω ✓' : `还不能读数：${gd.reasons.join('；')}`, gd.ok ? 'ok' : 'bad');
  const dc = darkCounts();
  const doneD = dc.fwd >= FWD_MIN && dc.rev >= REV_MIN;
  setJudge('dark-prog', doneD
    ? `正向 ${dc.fwd} 点、反向 ${dc.rev} 点 ✓<span class="j-sub">切到「曲线」看暗伏安特性</span>`
    : `正向 <b>${dc.fwd}</b>/${DARK_FWD_T.length} 点（需 ≥ ${FWD_MIN}）· 反向 <b>${dc.rev}</b>/${DARK_REV_T.length} 点（需 ≥ ${REV_MIN}）`, doneD ? 'ok' : '');

  // 02
  setH('light-hint', state.lmode === 'P'
    ? '支架上是<b>光探头</b>，接「光强输入」——「测量转换」切到<b>光强测量</b>后读数。'
    : state.lmode === 'voc'
      ? '支架换成<b>电池板</b>，电压表并在电池两端（电流≈0）——「测量转换」切到<b>电压测量</b>。'
      : '支架换成<b>电池板</b>，电流表直接并在电池两端（V≈0）——只看电流表，用 <b>200 mA 档</b>。');
  const gl = gate('light');
  setJudge('light-gate', gl.ok ? '条件满足 ✓' : `还不能读数：${gl.reasons.join('；')}`, gl.ok ? 'ok' : 'bad');
  const lc = lightCounts();
  const doneL = lc.P >= PL_MIN && lc.voc >= VOC_MIN && lc.isc >= ISC_MIN;
  setJudge('light-prog', doneL
    ? `光强 ${lc.P}/8 · V<sub>oc</sub> ${lc.voc}/8 · I<sub>sc</sub> ${lc.isc}/8 ✓<span class="j-sub">当前电池板：${CELLS[state.cell].name}</span>`
    : `光强 <b>${lc.P}</b>/${DISTS.length} · V<sub>oc</sub> <b>${lc.voc}</b>/${DISTS.length} · I<sub>sc</sub> <b>${lc.isc}</b>/${DISTS.length}（${CELLS[state.cell].name}）`, doneL ? 'ok' : '');

  // 03
  const go = gate('out');
  const drift = outDrift();
  if (!go.ok) setJudge('out-gate', `还不能读数：${go.reasons.join('；')}`, 'bad');
  else if (drift) setJudge('out-gate', `⚠ 本组是在 d = ${drift.d} cm 下测的，现在支架在 ${state.dist} cm —— 光照变了，请「清空本组」后重测`, 'bad');
  else if (!rec.outCond[state.cell]) setJudge('out-gate', `条件满足 ✓ 当前 R = ${Rload()} Ω —— 读数时冻结本组光照条件（d = ${state.dist} cm）`, 'ok');
  else setJudge('out-gate', `条件满足 ✓ 本组光照：d = ${rec.outCond[state.cell].d} cm，P = ${rec.outCond[state.cell].P.toFixed(1)} W/m²`, 'ok');
  const ol = rec.out[state.cell];
  const hasS = ol.some((p) => p.R <= 1), hasO = ol.some((p) => p.R >= 2000);
  const a = outAnalysis();
  const doneO = !!(a && a.complete);
  setJudge('out-prog', doneO
    ? `已测 ${ol.length} 点：短路点 ✓ 开路附近 ✓<span class="j-sub">P<sub>max</sub>、FF 与 η 已算出</span>`
    : `已测 <b>${ol.length}</b> 点 · ${hasS ? '短路点 ✓' : '还缺短路点（R = 0）'} · ${hasO ? '开路附近 ✓' : '还缺 R = 9999 Ω'}`, doneO ? 'ok' : '');

  // 04
  const nDone = CELL_KEYS.filter((k) => completeOut(k)).length;
  setJudge('res-gate', nDone === 3 ? '三种电池的完整输出特性都测完了 ✓' : `已有 ${nDone} / 3 种电池的完整输出特性（到 03 选电池板后「自动扫完 32 点」）`, nDone === 3 ? 'ok' : (nDone ? '' : 'bad'));
}

function renderTables() {
  const cell = state.cell;

  // ── 表 1 暗伏安
  const dl = rec.dark[cell];
  putRows('dark', dl.length ? dl.map((p, i) => `<tr>
      <td class="mono">${i + 1}</td>
      <td class="mono">${p.dir === 'fwd' ? '正' : '反'}</td>
      <td class="mono">${p.Us.toFixed(2)}</td>
      <td class="mono">${p.V.toFixed(p.rangeV === 2 ? 3 : 2)}</td>
      <td class="mono">${p.I.toFixed(p.rangeI === 2 ? 3 : 1)}</td>
    </tr>`).join('') : '<tr><td class="empty" colspan="5">还没有数据：关灯 → 装遮光罩 → 置 50 Ω → 读数</td></tr>');
  setT('dark-badge', `${dl.length} / 18`);

  // ── 表 2 光强 / Voc / Isc
  putRows('light', DISTS.map((d) => {
    const P = rec.light.P[d], voc = rec.light.voc[cell][d], isc = rec.light.isc[cell][d];
    const ratio = Number.isFinite(P) && Number.isFinite(isc) && P > 0 ? (isc / P).toFixed(4) : '—';
    return `<tr${d === state.dist ? ' class="is-current"' : ''}>
      <td class="mono">${d}</td>
      <td class="mono">${Number.isFinite(P) ? String(P) : '—'}</td>
      <td class="mono">${Number.isFinite(voc) ? voc.toFixed(2) : '—'}</td>
      <td class="mono">${Number.isFinite(isc) ? isc.toFixed(1) : '—'}</td>
      <td class="mono">${ratio}</td>
    </tr>`;
  }).join(''));
  const lc = lightCounts();
  setT('light-badge', `${lc.P + lc.voc + lc.isc} / 24`);
  setT('light-cell', `${CELLS[cell].name}（${CELLS[cell].look}）`);

  const lf = lightFits(cell);
  setT('fit-isc', lf.fi ? lf.fi.slope.toFixed(4) : '—');
  setT('fit-isc-r2', lf.fi ? lf.fi.r2.toFixed(5) : '—');
  setT('fit-voc', lf.fv ? lf.fv.slope.toFixed(4) : '—');
  setT('fit-voc-r2', lf.fv ? lf.fv.r2.toFixed(5) : '—');
  const fn = $('[data-t="fit-note"]');
  if (fn) {
    if (lf.fi) {
      const nEst = lf.fv ? lf.fv.slope / (INSTR.Ns * INSTR.Vt) : NaN;
      fn.innerHTML = `用 <b>${lf.pi.length}</b> 个同时有 P 与 I<sub>sc</sub> 的距离拟合：I<sub>sc</sub> = ${lf.fi.slope.toFixed(4)}·P ${lf.fi.intercept >= 0 ? '+' : '−'} ${Math.abs(lf.fi.intercept).toFixed(2)} mA，R² = ${lf.fi.r2.toFixed(5)}。`
        + (lf.fv ? ` V<sub>oc</sub> 对 ln P 的斜率为 ${lf.fv.slope.toFixed(4)} V —— 这正是 a = n·N<sub>s</sub>·kT/q（反推 n ≈ ${nEst.toFixed(2)}）。` : '');
    } else {
      fn.innerHTML = `还差同时有 P 与 I<sub>sc</sub> 的数据点（当前 ${lf.pi.length} 个，至少 2 个）。`;
    }
  }

  // ── 表 3 输出特性
  const ol = rec.out[cell];
  const a = outAnalysis(cell);
  const pmax = a ? a.pmax : NaN;
  putRows('out', ol.length ? ol.map((p) => {
    const isMax = a && Math.abs(p.P - pmax) < 1e-12;
    return `<tr${isMax ? ' class="is-current"' : ''}>
      <td class="mono">${p.R}</td>
      <td class="mono">${p.V.toFixed(p.rangeV === 2 ? 3 : 2)}</td>
      <td class="mono">${p.ImA.toFixed(p.rangeI === 2 ? 3 : 1)}</td>
      <td class="mono">${(p.V * p.ImA).toFixed(2)}</td>
    </tr>`;
  }).join('') : '<tr><td class="empty" colspan="4">还没有数据：开灯预热、取下遮光罩，调 R 后读数</td></tr>');
  setT('out-badge', `${ol.length} / 32`);
  setT('out-cell', `${CELLS[cell].name}（${CELLS[cell].look}）`);
  const cond = rec.outCond[cell];
  setT('out-cond', cond ? `d=${cond.d} cm · P=${cond.P.toFixed(1)}` : `d=${state.dist} cm`);

  setT('res-voc', a ? a.voc.toFixed(2) : '—');
  setT('res-isc', a ? (a.isc * 1000).toFixed(1) : '—');
  setT('res-pmax', a ? (a.pmax * 1000).toFixed(2) : '—');
  setT('res-vmp', a ? fmtVmp(a.vmp) : '—');
  setT('res-imp', a ? (a.imp * 1000).toFixed(1) : '—');
  setT('res-rmp', a ? String(Math.round(a.rmp)) : '—');
  setT('res-ff', a && Number.isFinite(a.ff) ? a.ff.toFixed(3) : '—');
  setT('res-eta', a && Number.isFinite(a.eta) ? a.eta.toFixed(2) : '—');
  setT('out-ffbadge', a && Number.isFinite(a.ff) ? `FF ${a.ff.toFixed(3)}` : 'FF —');

  const ffn = $('[data-t="out-ff-note"]');
  if (ffn) {
    if (!a) ffn.innerHTML = 'FF = P<sub>max</sub>/(V<sub>oc</sub>·I<sub>sc</sub>)：测完本组（至少含短路点 R = 0 与开路附近 R = 9999 Ω）后自动计算。';
    else if (Number.isFinite(a.ff)) {
      ffn.innerHTML = `FF = ${(a.pmax * 1000).toFixed(2)} mW ÷ (${a.voc.toFixed(2)} V × ${(a.isc * 1000).toFixed(1)} mA) = <b>${a.ff.toFixed(3)}</b>。最大功率点出现在 R = ${a.rmp} Ω 附近（表里高亮的一行），斜率 dP/dV = 0 处功率最大。`;
    } else {
      ffn.innerHTML = `已算出 P<sub>max</sub> = ${(a.pmax * 1000).toFixed(2)} mW，但数据里还缺${a.hasShort ? '' : '短路点（R = 0）'}${!a.hasShort && !a.hasOpen ? '和' : ''}${a.hasOpen ? '' : '开路附近（R = 9999 Ω）'}，FF 暂不计算。`;
    }
  }
  const etan = $('[data-t="out-eta-note"]');
  if (etan) {
    etan.innerHTML = a && Number.isFinite(a.eta)
      ? `η = ${(a.pmax * 1000).toFixed(2)} mW ÷ (${a.cond.P.toFixed(1)} W/m² × 2.5×10⁻³ m²) = <b>${a.eta.toFixed(2)} %</b>。S = 50 mm × 50 mm = 2.5×10⁻³ m²。`
      : 'η = P<sub>max</sub>/(P·S)×100 %，S = 50 mm × 50 mm = 2.5×10⁻³ m²；P 是本组冻结的光强。';
  }

  // ── 03/04 对比表
  putRows('cmp', CELL_KEYS.map((k) => {
    const aa = outAnalysis(k); const ok = aa && aa.complete;
    return `<tr${k === state.cell ? ' class="is-current"' : ''}>
      <td>${CELLS[k].name}</td>
      <td class="mono">${ok ? (aa.pmax * 1000).toFixed(1) : '—'}</td>
      <td class="mono">${ok && Number.isFinite(aa.ff) ? aa.ff.toFixed(3) : '—'}</td>
      <td class="mono">${ok && Number.isFinite(aa.eta) ? aa.eta.toFixed(2) : '—'}</td>
    </tr>`;
  }).join(''));
  putRows('cmp-detail', CELL_KEYS.map((k) => {
    const aa = outAnalysis(k); const ok = aa && aa.complete;
    return `<tr${k === state.cell ? ' class="is-current"' : ''}>
      <td>${CELLS[k].name}</td>
      <td class="mono">${ok ? aa.voc.toFixed(2) : '—'}</td>
      <td class="mono">${ok ? (aa.isc * 1000).toFixed(1) : '—'}</td>
      <td class="mono">${ok ? (aa.pmax * 1000).toFixed(2) : '—'}</td>
      <td class="mono">${ok && Number.isFinite(aa.ff) ? aa.ff.toFixed(3) : '—'}</td>
      <td class="mono">${ok && Number.isFinite(aa.eta) ? aa.eta.toFixed(2) : '—'}</td>
    </tr>`;
  }).join(''));

  const cd = $('[data-cmp-detail]');
  if (cd) {
    cd.innerHTML = CELL_KEYS.map((k) => {
      const c = CELLS[k]; const aa = outAnalysis(k); const ok = aa && aa.complete;
      const dr = darkCounts(k); const lcc = lightCounts(k);
      return `<div class="cmp-cell">
        <div class="cmp-head"><i style="background:var(--${c.color})"></i><b>${c.name}</b><span>${c.look}</span></div>
        ${ok ? `<table class="dtable compact"><tbody>
          <tr><td>测试条件</td><td class="mono">d = ${aa.cond.d} cm · P = ${aa.cond.P.toFixed(1)} W/m²</td></tr>
          <tr><td>P<sub>max</sub> · FF · η</td><td class="mono">${(aa.pmax * 1000).toFixed(2)} mW · ${Number.isFinite(aa.ff) ? aa.ff.toFixed(3) : '—'} · ${Number.isFinite(aa.eta) ? aa.eta.toFixed(2) + ' %' : '—'}</td></tr>
          <tr><td>暗态 / 光强数据</td><td class="mono">暗态 ${dr.n} 点 · P ${lcc.P} / V<sub>oc</sub> ${lcc.voc} / I<sub>sc</sub> ${lcc.isc}</td></tr>
        </tbody></table>` : `<p class="mnote">输出特性还没测完整（已测 ${rec.out[k].length} 点${rec.outCond[k] ? `，d = ${rec.outCond[k].d} cm` : ''}）—— 到 03 选这块电池板，点「自动扫完 32 点」。</p>`}
        <p class="mnote">${c.hint}</p>
      </div>`;
    }).join('');
  }
}

function renderResults() {
  const done = CELL_KEYS.filter((k) => completeOut(k));
  let html;
  if (!done.length) {
    html = '还没有完整的输出特性数据：到 03 选一块电池板（单晶 / 多晶 / 非晶），把负载从 0 扫到 9999 Ω，P<sub>max</sub>、FF 与 η 才能算出来。';
  } else {
    const items = done.map((k) => ({ k, name: CELLS[k].name, a: outAnalysis(k) }));
    const byEta = [...items].sort((p, q) => q.a.eta - p.a.eta);
    html = `已测得 ${done.length} 种组件：${byEta.map((it) => `${it.name} <b>η ${it.a.eta.toFixed(2)} %</b>（FF ${Number.isFinite(it.a.ff) ? it.a.ff.toFixed(3) : '—'}）`).join('、')}。`;
    if (done.length >= 2) {
      const etas = items.map((i) => i.a.eta), vocs = items.map((i) => i.a.voc), iscs = items.map((i) => i.a.isc);
      const spread = (arr) => (Math.max(...arr) / Math.min(...arr) - 1) * 100;
      html += `<br>效率排序：${byEta.map((it) => it.name).join(' > ')}；η 最大相差 <b>${spread(etas).toFixed(0)} %</b>（${(Math.max(...etas) / Math.min(...etas)).toFixed(2)} 倍），I<sub>sc</sub> 最大相差 ${spread(iscs).toFixed(0)} %，V<sub>oc</sub> 最大只差 ${spread(vocs).toFixed(0)} %。`;
      if (done.length === 3) {
        html += '<br>结论：三种组件的开路电压相差很小，效率差别主要来自<b>光生电流（光谱响应）</b>，其次是填充因子。单晶硅结晶完整、光谱响应宽，η 最高；多晶硅晶界复合使电流与 FF 略降；非晶硅带隙宽、弱光下 V<sub>oc</sub> 略高，但光生电流最小，η 最低。';
      } else {
        html += '<br>再测另外的电池板，就能把三种组件的 η、FF、V<sub>oc</sub>、I<sub>sc</sub> 横向对比。';
      }
    } else {
      html += '<br>再测另外两种电池板，就能把 η、FF、V<sub>oc</sub>、I<sub>sc</sub> 横向对比。';
    }
  }
  setH('res-note', html);

  const anyDark = CELL_KEYS.some((k) => { const c = darkCounts(k); return c.fwd >= FWD_MIN && c.rev >= REV_MIN; });
  const anyLight = CELL_KEYS.some((k) => { const c = lightCounts(k); return c.P >= PL_MIN && c.voc >= VOC_MIN && c.isc >= ISC_MIN; });
  setT('sum-dark', anyDark ? '完成 ✓' : '未完成');
  setT('sum-light', anyLight ? '完成 ✓' : '未完成');
  setT('sum-out', `${done.length} / 3 种`);
  setT('sum-cmp', done.length === 3 ? '完成 ✓' : `还差 ${3 - done.length} 种`);
}

// ═══════════════════════════════════════════ 曲线
const PICKS = {
  dark: [['all', '合并 I–V'], ['fwd', '正向 I–V'], ['rev', '反向漏电']],
  light: [['Pd', '光强–距离'], ['IscP', 'Isc–P'], ['VocP', 'Voc–P']],
  out: [['iv', 'I–V'], ['pv', 'P–V']],
  result: [],
};

function renderPicks() {
  const el = $('[data-chart-picks]');
  if (!el) return;
  const list = PICKS[state.exp] || [];
  el.hidden = list.length <= 1;
  el.innerHTML = list.map(([k, label]) =>
    `<button type="button" class="chip${state.pick[state.exp] === k ? ' is-active' : ''}" data-pick="${k}">${label}</button>`).join('');
  $$('[data-pick]', el).forEach((b) => b.addEventListener('click', () => {
    state.pick[state.exp] = b.dataset.pick;
    renderAll();
  }));
}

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

/** 画主曲线：空数据时 clear() 复位坐标，避免残留上一个子图的刻度 */
function drawChart(pts, extras = [], vlines = [], hlines = []) {
  if (!pts.length) {
    chart.setPoints([]);
    chart.setExtraSeries([]);
    chart.setVLines([]);
    chart.setHLines([]);
    chart.clear();
    return;
  }
  chart.setPoints(pts);
  chart.setExtraSeries(extras.filter((s) => s.points && s.points.length));
  chart.setVLines(vlines);
  chart.setHLines(hlines);
}

function renderChart() {
  const title = $('[data-chart-title]');
  const note = $('[data-chart-note]');
  const howto = $('[data-chart-howto]');
  const mainBox = $('[data-chart-main]');
  const barsBox = $('[data-chart-bars]');
  const isBars = state.exp === 'result';
  if (mainBox) mainBox.hidden = isBars;
  if (barsBox) barsBox.hidden = !isBars;
  renderPicks();

  if (isBars) {
    setLegend([]);
    if (title) title.textContent = '三种组件的 η 与 FF';
    if (note) note.innerHTML = completeOutAny()
      ? '柱高是表 3 实测数据算出的转换效率 η 与填充因子 FF。把三种电池板都放到同一光强、同一距离下测，对比才公平。'
      : '还没有完整的输出特性：到 03 选一块电池板「自动扫完 32 点」，这里就会画出它的 η 与 FF。';
    if (howto) howto.innerHTML = '左边面板是转换效率 η（%，= P<sub>max</sub>/(P·S)×100 %），右边是填充因子 FF（无量纲，= P<sub>max</sub>/(V<sub>oc</sub>·I<sub>sc</sub>)）。虚线框表示这种电池还没测完整。';
    renderResultBars();
    return;
  }

  const cell = state.cell, cd = CELLS[cell], col = cd.color;
  chart.opts.xRange = null;   // 只有 01 合并曲线钉横轴，切走的子图恢复自动域

  // ── 01 暗伏安
  if (state.exp === 'dark') {
    const pick = state.pick.dark === 'rev' ? 'rev' : state.pick.dark === 'fwd' ? 'fwd' : 'all';
    const dlist = rec.dark[cell];
    const pts = (pick === 'all' ? dlist : dlist.filter((p) => p.dir === pick))
      .slice().sort((p, q) => p.V - q.V)
      .map((p) => ({ x: p.V, y: p.I }));
    setLegend([]);
    chart.opts.color = col;
    chart.opts.xLabel = 'V / V'; chart.opts.yLabel = 'I / mA';
    chart.opts.xZero = pick === 'fwd';
    chart.opts.xRange = pick === 'all' ? [-7, 3] : null;
    if (pick === 'all') {
      if (title) title.textContent = `暗伏安特性 I–V（${cd.name}，暗态）`;
      chart.opts.xTickFormat = (v) => v.toFixed(1);
      chart.opts.yTickFormat = (v) => v.toFixed(0);
      drawChart(pts);
      const nf = dlist.filter((p) => p.dir === 'fwd').length;
      const nr = dlist.filter((p) => p.dir === 'rev').length;
      if (note) note.innerHTML = pts.length
        ? `合并曲线：反向 −7 ~ 0 V（${nr} 点）与正向 0 ~ +3 V（${nf} 点）按电压接成一条 I–V，横轴固定 −7 ~ +3 V。反向漏电只有零点几 mA 紧贴 0 轴，正向过约 1.5 V 后指数上升 —— 这就是二极管的单向导电。`
        : '还没有暗态数据：01 里关灯、装遮光罩、负载箱置 50 Ω，正向 / 反向读数或自动测完。';
      if (howto) howto.innerHTML = '合并图纵轴是<b>线性电流（mA）</b>，反向漏电被压在 0 轴附近；点上方「正向 I–V」「反向漏电」可分别放大看两段（反向漏电 2 mA 档、纵轴放到 0 ~ −0.3 mA 量级）。';
      return;
    }
    if (pick === 'fwd') {
      if (title) title.textContent = `正向暗电流 I–V（${cd.name}，暗态）`;
      chart.opts.xTickFormat = (v) => v.toFixed(1);
      chart.opts.yTickFormat = (v) => v.toFixed(0);
      drawChart(pts);
      if (note) note.innerHTML = pts.length
        ? '正向接法：电压越过约 1.5 V 后电流按指数上升；2.4 V 以后串联电阻 R<sub>s</sub> 开始限流，曲线变缓。50 Ω 保护电阻上的压降越来越大，所以 U<sub>s</sub> 要调到 8 V 附近才到 3.0 V。'
        : '还没有正向数据：01 里关灯、装遮光罩、负载箱置 50 Ω，正向接法读数。';
      if (howto) howto.innerHTML = '横轴是电池两端电压 V（电压表读数），纵轴是暗电流 I（mA）。<b>低电压段用 2 mA 档、大电流段用 200 mA 档</b>：量程不同，读数的有效位数也不同（表头会切量程）。';
      return;
    }
    if (title) title.textContent = `反向暗电流 I–V（${cd.name}，放大看漏电）`;
    chart.opts.xTickFormat = (v) => v.toFixed(0);
    chart.opts.yTickFormat = (v) => v.toFixed(2);
    const extras = []; let rsh = NaN;
    if (pts.length >= 2) {
      const f = fitLine(pts.map((p) => p.x), pts.map((p) => p.y));
      if (Number.isFinite(f.slope) && Math.abs(f.slope) > 1e-9) {
        rsh = 1000 / Math.abs(f.slope);
        const xmin = Math.min(...pts.map((p) => p.x));
        extras.push({
          points: [{ x: xmin, y: f.intercept + f.slope * xmin }, { x: 0, y: f.intercept }],
          color: 'amber', dash: [6, 4], width: 1.5, dots: false,
        });
      }
    }
    drawChart(pts, extras);
    if (note) note.innerHTML = pts.length
      ? `反向接法：漏电流只有零点几 mA，随 |V| 近似线性增大。${Number.isFinite(rsh) ? `拟合直线的斜率倒数给出并联电阻 R<sub>sh</sub> ≈ <b>${rsh.toFixed(0)} Ω</b>（${(rsh / 1000).toFixed(1)} kΩ）。` : ''}`
      : '还没有反向数据：接法切到「反向接法」（交换电源表笔），电压源 0 → 7 V 读数。';
    if (howto) howto.innerHTML = '反向漏电很小 —— <b>必须用 2 mA 档</b>（200 mA 档只有 0.1 mA 分辨率，读出来全是 0.0）。纵轴已放大到 0 ~ −0.3 mA 量级，虚线是线性拟合。';
    return;
  }

  // ── 02 光强关系
  if (state.exp === 'light') {
    const pick = state.pick.light || 'Pd';
    if (pick === 'Pd') {
      const pts = DISTS.filter((d) => Number.isFinite(rec.light.P[d])).map((d) => ({ x: d, y: rec.light.P[d] }));
      const curve = [];
      for (let d = 15; d <= 50; d += 0.5) curve.push({ x: d, y: trueLight(d) });
      setLegend(pts.length ? [{ label: '光探头实测', color: 'amber' }, { label: '平方反比 C/(d+6 cm)²', color: 'cyan' }] : []);
      if (title) title.textContent = '光强 P – 距离 d（平方反比）';
      chart.opts.xLabel = 'd / cm'; chart.opts.yLabel = 'P / (W·m⁻²)';
      chart.opts.xZero = false; chart.opts.color = 'amber';
      chart.opts.xTickFormat = (v) => v.toFixed(0);
      chart.opts.yTickFormat = (v) => v.toFixed(0);
      drawChart(pts, pts.length ? [{ points: curve, color: 'cyan', dash: [6, 4], width: 1.6, dots: false }] : []);
      if (note) note.innerHTML = pts.length
        ? `测得 ${pts.length} / 8 个距离。从 15 cm 到 50 cm，光强降到约 1/7 —— 与 (d + d₀)² 成反比（d₀ ≈ 6 cm 是灯丝相对出光面的等效后移）。`
        : '还没有光强数据：把「测什么」切到光强 P（支架自动换成光探头），读数或「自动测完 8 个距离」。';
      if (howto) howto.innerHTML = '青虚线是平方反比曲线 C/(d + 6 cm)²，琥珀点是光探头实测。光强表切到 200 W/m² 档时，30 cm 以内会显示 <b>oL</b>（超量程）—— 这就是量程选择的意义。';
      return;
    }
    const lf = lightFits(cell);
    chart.opts.xLabel = 'P / (W·m⁻²)';
    chart.opts.xZero = true; chart.opts.color = col;
    chart.opts.xTickFormat = (v) => v.toFixed(0);
    if (pick === 'IscP') {
      const pts = lf.pi.map((p) => ({ x: p.P, y: p.isc }));
      const extras = [];
      if (lf.fi && pts.length >= 2) {
        const xmax = Math.max(...pts.map((p) => p.x));
        extras.push({ points: [{ x: 0, y: lf.fi.intercept }, { x: xmax, y: lf.fi.intercept + lf.fi.slope * xmax }], color: 'amber', dash: [6, 4], width: 1.5, dots: false });
      }
      setLegend(pts.length ? [{ label: `${cd.name} 实测`, color: col }, { label: '线性拟合', color: 'amber' }] : []);
      if (title) title.textContent = `短路电流 I_sc – 光强 P（${cd.name}）`;
      chart.opts.yLabel = 'I_sc / mA';
      chart.opts.yTickFormat = (v) => v.toFixed(0);
      drawChart(pts, extras);
      if (note) note.innerHTML = pts.length
        ? (lf.fi ? `I<sub>sc</sub> = ${lf.fi.slope.toFixed(4)}·P ${lf.fi.intercept >= 0 ? '+' : '−'} ${Math.abs(lf.fi.intercept).toFixed(2)} mA，R² = ${lf.fi.r2.toFixed(5)}。斜率就是响应度：每 1 W/m² 的光强产生 ${lf.fi.slope.toFixed(4)} mA 短路电流（≈ 95 mA / 1000 W·m⁻² 量级），I<sub>sc</sub> 与 P 成正比。` : '至少需要 2 个同时有 P 与 I<sub>sc</sub> 的距离才能拟合。')
        : '还没有 I_sc 数据：切到「短路电流」，读数或自动测完 8 个距离。';
      if (howto) howto.innerHTML = '横轴是同一距离下光探头测得的 P，纵轴是 I<sub>sc</sub>。数据点应落在一条<b>过原点的直线</b>上：I<sub>sc</sub> ≈ I<sub>ph</sub> ∝ P。三种电池板换着测，会发现斜率不同、但直线关系相同。';
      return;
    }
    // Voc – P（虚线：Voc = b + a·ln P 的对数拟合曲线）
    const pts = lf.pv.map((p) => ({ x: p.P, y: p.voc }));
    const extras = [];
    if (lf.fv && pts.length >= 2) {
      const p0 = Math.max(1, Math.min(...pts.map((p) => p.x)) * 0.55);
      const p1 = Math.max(...pts.map((p) => p.x)) * 1.05;
      const curve = [];
      for (let i = 0; i <= 40; i++) {
        const x = p0 + (p1 - p0) * i / 40;
        curve.push({ x, y: lf.fv.intercept + lf.fv.slope * Math.log(x) });
      }
      extras.push({ points: curve, color: 'cyan', dash: [6, 4], width: 1.6, dots: false });
    }
    setLegend(pts.length ? [{ label: `${cd.name} 实测`, color: col }, { label: '对数拟合 b + a·ln P', color: 'cyan' }] : []);
    if (title) title.textContent = `开路电压 V_oc – 光强 P（${cd.name}）`;
    chart.opts.yLabel = 'V_oc / V';
    chart.opts.yTickFormat = (v) => v.toFixed(2);
    drawChart(pts, extras);
    if (note) note.innerHTML = pts.length
      ? (lf.fv
        ? `光强从 ${Math.min(...lf.pv.map((p) => p.P)).toFixed(0)} 升到 ${Math.max(...lf.pv.map((p) => p.P)).toFixed(0)} W/m²（${(Math.max(...lf.pv.map((p) => p.P)) / Math.min(...lf.pv.map((p) => p.P))).toFixed(1)} 倍），V<sub>oc</sub> 只从 ${Math.min(...lf.pv.map((p) => p.voc)).toFixed(2)} V 升到 ${Math.max(...lf.pv.map((p) => p.voc)).toFixed(2)} V。对 ln P 拟合：斜率 ${lf.fv.slope.toFixed(4)} V（≈ a = n·N<sub>s</sub>·kT/q，反推 n ≈ ${(lf.fv.slope / (INSTR.Ns * INSTR.Vt)).toFixed(2)}），R² = ${lf.fv.r2.toFixed(5)}。`
        : '至少需要 2 个同时有 P 与 V<sub>oc</sub> 的距离才能拟合。')
      : '还没有 V_oc 数据：切到「开路电压」，读数或自动测完 8 个距离。';
    if (howto) howto.innerHTML = 'V<sub>oc</sub> 随光强增大而升高，但<b>越来越慢</b>（对数关系）：V<sub>oc</sub> = a·ln(I<sub>ph</sub>/I₀ + 1)。青虚线是把 V<sub>oc</sub> 对 ln P 做最小二乘拟合后画回的 b + a·ln P 曲线。因为 4 结串联，即使光弱到 100 W/m² 以下，V<sub>oc</sub> 仍有 2 V 以上。';
    return;
  }

  // ── 03 输出特性
  if (state.exp === 'out') {
    const pick = state.pick.out === 'pv' ? 'pv' : 'iv';
    const a = outAnalysis(cell);
    const ol = rec.out[cell].slice().sort((p, q) => p.V - q.V);
    const pts = ol.map((p) => ({ x: p.V, y: pick === 'iv' ? p.ImA : p.V * p.ImA }));
    chart.opts.color = col; chart.opts.xZero = true;
    setLegend([]);                                   // 02 的光强/平方反比图例不能留到输出特性图
    chart.opts.xLabel = 'V / V';
    chart.opts.xTickFormat = (v) => v.toFixed(1);
    const condTxt = rec.outCond[cell] ? `，d = ${rec.outCond[cell].d} cm` : '';
    if (title) title.textContent = pick === 'iv' ? `输出特性 I–V（${cd.name}${condTxt}）` : `输出功率 P–V（${cd.name}${condTxt}）`;
    const vlines = a && Number.isFinite(a.vmp) ? [{ x: a.vmp, color: 'amber', label: `Vmp ${fmtVmp(a.vmp)} V` }] : [];
    if (pick === 'iv') {
      chart.opts.yLabel = 'I / mA';
      chart.opts.yTickFormat = (v) => v.toFixed(0);
      drawChart(pts, [], vlines, []);
      if (note) note.innerHTML = pts.length
        ? (a && a.complete
          ? `I<sub>sc</sub> = ${(a.isc * 1000).toFixed(1)} mA，V<sub>oc</sub> = ${a.voc.toFixed(2)} V。三个区的斜率就是 1/R<sub>sh</sub>、dI/dV 和 1/R<sub>s</sub>；最大功率点在膝点 V<sub>mp</sub> = ${fmtVmp(a.vmp)} V 处。`
          : `已测 ${ol.length} 点。曲线与两轴的交点分别是 I<sub>sc</sub> 与 V<sub>oc</sub>；测到短路点（R = 0）与开路附近（R = 9999 Ω）才能算 FF。`)
        : '还没有数据：开灯预热、取下遮光罩，在 03 里读数或自动扫完 32 点。';
      if (howto) howto.innerHTML = '横轴 V、纵轴 I。R = 0 的点在纵轴上（I<sub>sc</sub>），R = 9999 Ω 的点在横轴附近（V<sub>oc</sub>）。R 从小往大调，工作点沿曲线从左往右走；琥珀虚线是最大功率点对应的 V<sub>mp</sub>。';
    } else {
      chart.opts.yLabel = 'P / mW';
      chart.opts.yTickFormat = (v) => v.toFixed(0);
      const hlines = a && Number.isFinite(a.pmax) ? [{ y: a.pmax * 1000, color: 'amber' }] : [];
      drawChart(pts, [], vlines, hlines);
      if (note) note.innerHTML = pts.length
        ? (a && a.complete
          ? `P<sub>max</sub> = <b>${(a.pmax * 1000).toFixed(2)} mW</b>，在 V<sub>mp</sub> = ${fmtVmp(a.vmp)} V、I<sub>mp</sub> = ${(a.imp * 1000).toFixed(1)} mA、R<sub>mp</sub> ≈ ${Math.round(a.rmp)} Ω 处；两端 P → 0（短路、开路）。`
          : `已测 ${ol.length} 点。P = V·I 在中间某处有极大值；继续补点（或自动扫完 32 点）找到它。`)
        : '还没有数据：开灯预热、取下遮光罩，在 03 里读数或自动扫完 32 点。';
      if (howto) howto.innerHTML = '功率曲线是一个「拱形」：两端 P → 0，中间最大。琥珀水平虚线是 P<sub>max</sub>，竖虚线是 V<sub>mp</sub>。FF 描述这个拱形有多接近 V<sub>oc</sub>×I<sub>sc</sub> 的矩形。';
    }
    return;
  }
}

/** 工作点电压的显示位数跟着表头量程走：< 2 V 用 2 V 档（0.001 V），≥ 2 V 用 20 V 档（0.01 V） */
const fmtVmp = (v) => (v >= 2 ? v.toFixed(2) : v.toFixed(3));
const completeOutAny = () => CELL_KEYS.some((k) => completeOut(k));

/** 04 结果分析：η 与 FF 的柱状对比（独立画布，不与 MiniChart 抢 ResizeObserver） */
function renderResultBars() {
  if (!barsCv) return;
  const rect = barsCv.getBoundingClientRect();
  if (rect.width < 10 || rect.height < 10) return;      // 隐藏时跳过；切到曲线页签会重画
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const bw = Math.round(rect.width * dpr), bh = Math.round(rect.height * dpr);
  if (barsCv.width !== bw || barsCv.height !== bh) { barsCv.width = bw; barsCv.height = bh; }
  const ctx = barsCv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const W = rect.width, H = rect.height;
  ctx.clearRect(0, 0, W, H);
  const C = theme.chart;

  const analyses = CELL_KEYS.map((k) => { const a = outAnalysis(k); return a && a.complete ? a : null; });
  const etaMax = Math.max(4, Math.ceil(Math.max(0, ...analyses.map((a) => (a && Number.isFinite(a.eta) ? a.eta : 0))) + 1));
  const panels = [
    { key: 'eta', title: '转换效率 η / %', ymax: etaMax, fmt: (v) => v.toFixed(2), ticks: 4 },
    { key: 'ff', title: '填充因子 FF', ymax: 1, fmt: (v) => v.toFixed(3), ticks: 4 },
  ];
  const padL = 20, padR = 6, gap = 18, top = 30, bottom = 34;
  const pw = (W - padL - padR - gap) / 2;
  const y0 = top, ph = H - top - bottom;

  panels.forEach((pn, pi) => {
    const x0 = padL + pi * (pw + gap);
    // 面板标题
    ctx.fillStyle = C.label; ctx.font = '10px "Segoe UI", sans-serif';
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText(pn.title, x0, 6);
    // 纵轴与基线
    ctx.strokeStyle = C.axis; ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x0, y0); ctx.lineTo(x0, y0 + ph); ctx.lineTo(x0 + pw, y0 + ph);
    ctx.stroke();
    // 网格
    ctx.strokeStyle = C.grid; ctx.lineWidth = 1;
    for (let i = 1; i <= pn.ticks; i++) {
      const y = y0 + ph * (1 - i / pn.ticks);
      ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x0 + pw, y); ctx.stroke();
    }
    // 纵轴刻度
    ctx.fillStyle = C.label; ctx.font = '9px "JetBrains Mono", Consolas, monospace';
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(pn.key === 'ff' ? '1.0' : pn.ymax.toFixed(0), x0 - 4, y0);
    ctx.fillText('0', x0 - 4, y0 + ph);
    if (pn.key === 'eta') ctx.fillText((pn.ymax / 2).toFixed(0), x0 - 4, y0 + ph / 2);

    const slot = pw / CELL_KEYS.length;
    const bwid = Math.min(34, slot * 0.56);
    CELL_KEYS.forEach((k, ki) => {
      const cx = x0 + slot * (ki + 0.5);
      const a = analyses[ki];
      const ok = !!(a && Number.isFinite(a[pn.key]) && a[pn.key] > 0);
      const col = C[CELLS[k].color] || C.cyan;
      if (ok) {
        const v = a[pn.key];
        const h = clamp(v / pn.ymax, 0, 1) * ph;
        ctx.save();
        ctx.fillStyle = col; ctx.globalAlpha = 0.86;
        ctx.fillRect(cx - bwid / 2, y0 + ph - h, bwid, h);
        ctx.restore();
        ctx.fillStyle = col; ctx.font = '9.5px "JetBrains Mono", Consolas, monospace';
        ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
        ctx.fillText(pn.fmt(v), cx, y0 + ph - h - 3);
      } else {
        ctx.save();
        ctx.strokeStyle = C.axis; ctx.setLineDash([3, 3]); ctx.lineWidth = 1;
        ctx.strokeRect(cx - bwid / 2, y0 + ph - 9, bwid, 9);
        ctx.restore();
        ctx.fillStyle = C.label; ctx.font = '9px "Segoe UI", sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
        ctx.fillText('未测', cx, y0 + ph - 12);
      }
      ctx.fillStyle = ok ? C.label : C.axis;
      ctx.font = '9.5px "Segoe UI", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      ctx.fillText(CELLS[k].name, cx, y0 + ph + 6);
    });
  });
}

// ═══════════════════════════════════════════ 动作：光源 / 装置
function startLamp(silent = false) {
  if (state.lampOn) return;
  state.lampOn = true; state.heating = true; state.heatT0 = performance.now(); state.lampGlow = 0;
  if (!silent) flash('光源已打开：卤钨灯预热中…', 'ok', 1800);
}
function stopLamp(silent = false) {
  if (!state.lampOn) return;
  state.lampOn = false; state.heating = false; state.lampGlow = 0;
  if (!silent) flash('光源已关闭', 'ok', 1400);
}
function toggleLamp() {
  if (state.lampOn) stopLamp(); else startLamp();
  renderAll();
}
function toggleCover() {
  if (attach() === 'probe') { flash('支架上现在是光探头，不能罩遮光罩', 'warn', 2000); return; }
  state.cover = !state.cover;
  renderAll();
  flash(state.cover ? '遮光罩已罩住电池板' : '遮光罩已取下', 'ok', 1400);
}
function setCell(key) {
  if (!CELLS[key] || key === state.cell) return;
  state.cell = key;
  renderAll();
  flash(`已换上${CELLS[key].name}电池板：${CELLS[key].look}`, 'ok', 2200);
}
function setLmode(key) {
  if (!['P', 'voc', 'isc'].includes(key)) return;
  state.lmode = key;
  if (key === 'P') state.cover = false;
  state.convActive = key === 'P' ? 'light' : 'voltage';
  renderAll();
  flash(key === 'P' ? '已换装光探头 →「光强输入」，测量转换切到光强测量'
    : key === 'voc' ? '已换装电池板：电压表并在电池两端（开路），「测量转换」切到电压测量'
      : '已换装电池板：电流表并在电池两端（短路），用 200 mA 档读短路电流', 'ok', 2200);
}
function setRangeI(v) { state.rangeI = v === 2 ? 2 : 200; renderAll(); }
function setRangeV(v) { state.rangeV = v === 2 ? 2 : 20; renderAll(); }
function setLightRange(v) { state.lightRange = v === 200 ? 200 : 2000; renderAll(); }
function setConv(v) { state.convActive = v === 'light' ? 'light' : 'voltage'; renderAll(); }
function setLoadDigit(key, d) {
  if (!(key in state.loadDigits)) return;
  state.loadDigits[key] = ((d % 10) + 10) % 10;
  renderAll();
}

// ═══════════════════════════════════════════ 动作：01 暗伏安
function darkRead(quiet = false) {
  if (state.exp !== 'dark') return false;
  const g = gate('dark');
  if (!g.ok) {
    if (!quiet) { flash(`还不能读数：${g.reasons.join('；')}`, 'warn', 2600); renderAll(); }
    return false;
  }
  const dir = state.darkDir, src = state.sourceV, cell = state.cell;
  const r = darkAtSource(src, dir === 'fwd', cell);
  const seed = `d|${cell}|${dir}|${src.toFixed(2)}`;
  const Iv = readCurrent(r.I / 1000, state.rangeI, seed);
  const Vv = readVoltage(r.V, state.rangeV, seed);
  if (Iv.over || Vv.over) {
    if (!quiet) {
      const which = [Vv.over ? `电压表（${state.rangeV} V 档）` : '', Iv.over ? `电流表（${state.rangeI} mA 档）` : ''].filter(Boolean).join('、');
      flash(`${which} 显示 oL 超量程 —— 换大量程再读`, 'warn', 2800);
    }
    return false;
  }
  const list = rec.dark[cell];
  const item = { dir, Us: src, V: Vv.value, I: Iv.value, rangeV: state.rangeV, rangeI: state.rangeI };
  const idx = list.findIndex((p) => p.dir === dir && Math.abs(p.Us - src) < 0.005);
  if (idx >= 0) list[idx] = item; else list.push(item);
  list.sort((p, q) => p.V - q.V);
  if (!quiet) flash(`V = ${Vv.value.toFixed(state.rangeV === 2 ? 3 : 2)} V，I = ${Iv.value.toFixed(state.rangeI === 2 ? 3 : 1)} mA（${dir === 'fwd' ? '正向' : '反向'}，U_s = ${src.toFixed(2)} V）`, 'ok', 2600);
  renderAll();
  return true;
}

function darkScan() {
  if (state.exp !== 'dark') return;
  const g = gate('dark');
  if (!g.ok) { flash(`还不能测：${g.reasons.join('；')}`, 'warn', 2600); renderAll(); return; }
  const cell = state.cell;
  rec.dark[cell] = [];
  const doOne = (Vt) => {
    const fwd = Vt >= 0;
    state.darkDir = fwd ? 'fwd' : 'rev';
    const Us = clamp(Math.round(darkSource(Vt, cell) * 100) / 100, 0, INSTR.sourceMax);
    state.sourceV = Us;
    const pt = darkAtSource(Us, fwd, cell);
    state.rangeV = Math.abs(pt.V) > 1.999 ? 20 : 2;
    state.rangeI = Math.abs(pt.I) > 1.999 ? 200 : 2;
    darkRead(true);
  };
  for (const Vt of DARK_FWD_T) doOne(Vt);
  for (const Vt of DARK_REV_T) doOne(Vt);
  state.darkDir = 'fwd'; state.sourceV = 0; state.rangeV = 20; state.rangeI = 200;
  renderAll();
  flash(`已自动测完${CELLS[cell].name}暗伏安特性 ${rec.dark[cell].length} 个点`, 'ok', 2600);
}

function darkClear() {
  rec.dark[state.cell] = [];
  renderAll();
  flash(`已清空${CELLS[state.cell].name}的暗态数据`);
}

// ═══════════════════════════════════════════ 动作：02 光强关系
function lightRead(quiet = false) {
  if (state.exp !== 'light') return false;
  const g = gate('light');
  if (!g.ok) {
    if (!quiet) { flash(`还不能读数：${g.reasons.join('；')}`, 'warn', 2600); renderAll(); }
    return false;
  }
  const d = state.dist, cell = state.cell;
  if (state.lmode === 'P') {
    const r = readLight(Pprobe(), state.lightRange, `p|${d}`);
    if (r.over) { if (!quiet) flash(`光强表 oL：${state.lightRange} W/m² 档放不下，换 2000 档`, 'warn', 2600); return false; }
    rec.light.P[d] = r.value;
    if (!quiet) flash(`P = ${r.value.toFixed(state.lightRange === 200 ? 1 : 0)} W/m²（d = ${d} cm）`, 'ok', 2400);
  } else if (state.lmode === 'voc') {
    const Vt = vocAt(Pcell(), cell);
    const r = readVoltage(Vt, state.rangeV, `voc|${cell}|${d}`);
    if (r.over) { if (!quiet) flash(`电压表 oL：${state.rangeV} V 档放不下，换 20 V 档`, 'warn', 2600); return false; }
    rec.light.voc[cell][d] = r.value;
    if (!quiet) flash(`V_oc = ${r.value.toFixed(2)} V（${CELLS[cell].name}，d = ${d} cm）`, 'ok', 2400);
  } else {
    const r = readCurrent(iscAt(Pcell(), cell), state.rangeI, `isc|${cell}|${d}`);
    if (r.over) { if (!quiet) flash(`电流表 oL：${state.rangeI} mA 档放不下，换 200 mA 档`, 'warn', 2600); return false; }
    rec.light.isc[cell][d] = r.value;
    if (!quiet) flash(`I_sc = ${r.value.toFixed(1)} mA（${CELLS[cell].name}，d = ${d} cm）`, 'ok', 2400);
  }
  renderAll();
  return true;
}

function lightScan(kind) {
  if (state.exp !== 'light') return;
  setLmode(kind);
  const g = gate('light');
  if (!g.ok) { flash(`还不能测：${g.reasons.join('；')}`, 'warn', 2600); renderAll(); return; }
  const cell = state.cell;
  let ok = true;
  for (const d of DISTS) {
    state.dist = d;
    if (kind === 'P') state.lightRange = trueLight(d) > 199.9 ? 2000 : 200;
    if (kind === 'voc') state.rangeV = vocAt(Pcell(), cell) > 1.999 ? 20 : 2;
    if (kind === 'isc') state.rangeI = iscAt(Pcell(), cell) * 1000 > 1.999 ? 200 : 2;
    ok = lightRead(true) && ok;
  }
  renderAll();
  const what = kind === 'P' ? '光强 P' : kind === 'voc' ? `V_oc（${CELLS[cell].name}）` : `I_sc（${CELLS[cell].name}）`;
  if (ok) flash(`已自动测完 8 个距离的${what}`, 'ok', 2600);
  else flash(`${what} 有测量失败的点：检查量程与条件`, 'warn', 2800);
}

function lightClear() {
  if (state.lmode === 'P') {
    rec.light.P = {};
    flash('已清空光强数据（8 个距离）');
  } else {
    rec.light[state.lmode][state.cell] = {};
    flash(`已清空${CELLS[state.cell].name}的${state.lmode === 'voc' ? '开路电压' : '短路电流'}数据`);
  }
  renderAll();
}

// ═══════════════════════════════════════════ 动作：03 输出特性
function outRead(quiet = false) {
  if (state.exp !== 'out') return false;
  const g = gate('out');
  if (!g.ok) {
    if (!quiet) { flash(`还不能读数：${g.reasons.join('；')}`, 'warn', 2600); renderAll(); }
    return false;
  }
  const cell = state.cell, d = state.dist, R = Rload();
  // 光照条件在首点时冻结；距离变了要清空重测
  const drift = outDrift();
  if (drift) {
    if (!quiet) { flash(`这一组是在 d = ${drift.d} cm 下测的；距离变了请「清空本组」后重测`, 'warn', 3000); renderAll(); }
    return false;
  }
  if (!rec.outCond[cell]) rec.outCond[cell] = { d, P: trueLight(d) };
  const P = rec.outCond[cell].P;
  const lp = loadPoint(P, R, cell);
  const seed = `o|${cell}|${R}|${d}`;
  const Vv = readVoltage(lp.V, state.rangeV, seed);
  const Iv = readCurrent(lp.I, state.rangeI, seed);
  if (Vv.over || Iv.over) {
    if (!quiet) {
      const which = [Vv.over ? `电压表（${state.rangeV} V 档）` : '', Iv.over ? `电流表（${state.rangeI} mA 档）` : ''].filter(Boolean).join('、');
      flash(`${which} 显示 oL 超量程 —— 换大量程再读`, 'warn', 2800);
    }
    return false;
  }
  const item = { R, V: Vv.value, ImA: Iv.value, I: Iv.value / 1000, P: Vv.value * Iv.value / 1000, rangeV: state.rangeV, rangeI: state.rangeI };
  const list = rec.out[cell];
  const idx = list.findIndex((p) => p.R === R);
  if (idx >= 0) list[idx] = item; else list.push(item);
  list.sort((p, q) => p.R - q.R);
  if (!quiet) flash(`R = ${R} Ω：V = ${Vv.value.toFixed(state.rangeV === 2 ? 3 : 2)} V，I = ${Iv.value.toFixed(state.rangeI === 2 ? 3 : 1)} mA，P = ${(Vv.value * Iv.value).toFixed(2)} mW`, 'ok', 2600);
  renderAll();
  return true;
}

function outScan() {
  if (state.exp !== 'out') return;
  const g = gate('out');
  if (!g.ok) { flash(`还不能测：${g.reasons.join('；')}`, 'warn', 2600); renderAll(); return; }
  const cell = state.cell, d = state.dist;
  const P = trueLight(d);
  rec.out[cell] = [];
  rec.outCond[cell] = { d, P };
  for (const R of AUTO_LOAD_R) {
    state.loadDigits = rToDigits(R);
    const lp = loadPoint(P, R, cell);
    state.rangeV = Math.abs(lp.V) > 1.999 ? 20 : 2;
    state.rangeI = lp.I * 1000 > 1.999 ? 200 : 2;
    outRead(true);
  }
  state.loadDigits = rToDigits(9999);
  state.rangeV = 20; state.rangeI = 200;
  renderAll();
  flash(`已自动扫完 ${rec.out[cell].length} 个负载点（${CELLS[cell].name}，d = ${d} cm，P = ${P.toFixed(1)} W/m²）`, 'ok', 2800);
}

function outClear() {
  rec.out[state.cell] = [];
  delete rec.outCond[state.cell];
  renderAll();
  flash(`已清空${CELLS[state.cell].name}的输出特性数据（光照条件解除冻结）`);
}

function clearAll() {
  for (const k of CELL_KEYS) { rec.dark[k] = []; rec.out[k] = []; rec.light.voc[k] = {}; rec.light.isc[k] = {}; }
  rec.light.P = {};
  rec.outCond = {};
  renderAll();
  flash('已清空全部实验数据');
}

// ═══════════════════════════════════════════ 子实验切换
function setExp(name) {
  if (!EXP_META[name]) return;
  state.exp = name;
  if (name === 'dark') {
    stopLamp(true);
    state.cover = true; state.convActive = 'voltage';
    state.sourceV = 0; state.darkDir = 'fwd';
    state.rangeV = 20; state.rangeI = 200;
    state.loadDigits = rToDigits(INSTR.protectR);   // 回到暗态的起点：50 Ω 保护电阻
  } else if (name === 'light') {
    state.cover = false; state.lmode = 'P'; state.convActive = 'light'; state.lightRange = 2000;
    if (!state.lampOn) startLamp(true);
  } else if (name === 'out') {
    state.cover = false; state.convActive = 'voltage';
    state.rangeV = 20; state.rangeI = 200;
    state.dist = 30;                      // 输出特性统一在 30 cm 这一标准光强下测，三种组件的 η 才可比
    state.loadDigits = rToDigits(9999);
    if (!state.lampOn) startLamp(true);
  } else if (name === 'result') {
    stopLamp(true);
    state.cover = false; state.convActive = 'voltage';
  }
  $$('.exp-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.exp === name));
  $$('[data-exp-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.expPane === name));
  const ct = $('[data-ctrl-title]');
  if (ct) ct.textContent = EXP_META[name].ctrl;
  const tag = $('[data-hud-tag]');
  if (tag) tag.textContent = EXP_META[name].title;
  setView(EXP_META[name].view);
  setTab(name === 'result' ? 'curve' : 'data');
  renderAll();
}

function setTab(name) {
  $$('[data-tab]').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === name));
  $$('[data-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.pane === name));
  if (name === 'curve') { if (state.exp === 'result') renderChart(); else chart.refresh(); }
}

function syncFoldBtn() {
  $$('[data-fold]').forEach((b) => {
    const box = b.closest('.tp-inset');
    b.textContent = box && box.classList.contains('is-folded') ? '▸' : '▾';
  });
}

function setView(name) {
  bench.setView(name);
  $$('[data-view]').forEach((b) => b.classList.toggle('is-active', b.dataset.view === name));
  // 特写视角自动把左下浮窗收起来，免得压住装置；回到立体视角展开
  const inset = $('[data-inset]');
  if (inset) inset.classList.toggle('is-folded', name !== 'iso');
  syncFoldBtn();
}

// ═══════════════════════════════════════════ 提示条
let flashTimer = null;
function flash(msg, kind = 'ok', ms = 2000) {
  const el = $('[data-status-text]');
  const chip = $('[data-status]');
  if (!el) return;
  el.textContent = msg;
  if (chip) { chip.className = `status-chip ${kind === 'warn' ? 'is-warn' : (kind === 'ok' ? 'is-ok' : '')}`; chip.title = msg; }
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => {
    el.textContent = '系统就绪';
    if (chip) { chip.className = 'status-chip'; chip.title = ''; }
  }, ms);
}

// ═══════════════════════════════════════════ 主题
function applyTheme(name) {
  applyTokens(name);
  document.documentElement.dataset.theme = name;
  bench.applyTheme();
  renderAll();
  if (state.exp !== 'result' || $('[data-pane="curve"]')?.classList.contains('is-active')) chart.refresh();
  const btn = $('[data-toggle-theme]');
  if (btn) btn.textContent = name === 'light' ? '深色主题' : '浅色主题';
  saveTheme(name);
}

// ═══════════════════════════════════════════ 绑定
function bindControls() {
  // 共享装置
  $$('[data-action="lamp"]').forEach((b) => b.addEventListener('click', toggleLamp));
  $$('[data-action="cover"]').forEach((b) => b.addEventListener('click', toggleCover));
  $$('[data-cell]').forEach((b) => b.addEventListener('click', () => setCell(b.dataset.cell)));
  $$('[data-slider="dist"]').forEach((el) => el.addEventListener('input', () => {
    state.dist = clamp(Math.round(Number(el.value)), 15, 50);
    renderAll();
  }));
  // 负载箱
  $$('[data-load-step]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.loadStep, s = Number(b.dataset.step);
    setLoadDigit(k, (state.loadDigits[k] | 0) + s);
  }));
  // 量程 / 转换
  $$('[data-rangei]').forEach((b) => b.addEventListener('click', () => setRangeI(Number(b.dataset.rangei))));
  $$('[data-rangev]').forEach((b) => b.addEventListener('click', () => setRangeV(Number(b.dataset.rangev))));
  $$('[data-lightrange]').forEach((b) => b.addEventListener('click', () => setLightRange(Number(b.dataset.lightrange))));
  $$('[data-conv]').forEach((b) => b.addEventListener('click', () => setConv(b.dataset.conv)));
  // 01
  $$('[data-slider="sourceV"]').forEach((el) => el.addEventListener('input', () => {
    state.sourceV = clamp(Math.round(Number(el.value) * 100) / 100, 0, INSTR.sourceMax);
    renderAll();
  }));
  $$('[data-dir]').forEach((b) => b.addEventListener('click', () => {
    if (state.darkDir === b.dataset.dir) return;
    state.darkDir = b.dataset.dir;
    state.sourceV = 0;
    renderAll();
    flash(state.darkDir === 'fwd' ? '已换回正向接法（电源 + → 电池 P 端），电压源回到 0 V' : '已交换表笔：反向接法（电源 + → 电池 N 端），电压源回到 0 V', 'ok', 2400);
  }));
  // 02
  $$('[data-lmode]').forEach((b) => b.addEventListener('click', () => { if (state.lmode !== b.dataset.lmode) setLmode(b.dataset.lmode); }));
  // 动作按钮
  const on = (act, fn) => $$(`[data-action="${act}"]`).forEach((b) => b.addEventListener('click', fn));
  on('dark-read', () => darkRead());
  on('dark-scan', darkScan);
  on('dark-clear', darkClear);
  on('light-read', () => lightRead());
  on('light-scan', () => lightScan(state.lmode));
  on('light-clear', lightClear);
  on('out-read', () => outRead());
  on('out-scan', outScan);
  on('out-clear', outClear);
  on('clearall', clearAll);
  // 顶部 / 右侧
  $$('[data-view]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
  $$('.exp-btn').forEach((b) => b.addEventListener('click', () => setExp(b.dataset.exp)));
  $$('[data-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  $$('[data-fold]').forEach((b) => b.addEventListener('click', () => {
    const box = b.closest('.tp-inset');
    if (box) box.classList.toggle('is-folded');
    syncFoldBtn();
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
let lastFrame = 0, lastPct = -1;
function loop(now) {
  requestAnimationFrame(loop);
  if (now - lastFrame < 12) return;
  lastFrame = now;

  if (state.heating) {
    const prog = clamp((now - state.heatT0) / (HEAT_SEC * 1000), 0, 1);
    state.lampGlow = prog;
    if (prog >= 1) {
      state.lampGlow = 1; state.heating = false; lastPct = -1;
      flash('卤钨灯预热完成：光强稳定，可以读数了', 'ok', 2600);
      renderAll();
    } else {
      const pct = Math.round(prog * 100);
      if (pct !== lastPct) { lastPct = pct; renderAll(); }
    }
  }
  syncBench();
}

function syncBench() {
  const m = liveMeters();
  bench.update({
    dist: state.dist, attach: attach(), cover: state.cover, cell: state.cell, wiring: m.w,
    lampOn: state.lampOn, lampGlow: glowNow(),
    loadDigits: state.loadDigits, sourceV: state.sourceV, lightRange: state.lightRange,
    convActive: state.convActive,
    dispI: { value: m.Ird.value, range: m.Ird.range, over: m.Ird.over },
    dispV: { value: m.bot.value, range: m.bot.range, over: m.bot.over },
  });
}

// ═══════════════════════════════════════════ 启动
function boot() {
  bindControls();
  const helpApi = bindHelp();
  bench.onPick = (key) => {
    if (key === 'rangeI') return setRangeI(state.rangeI === 200 ? 2 : 200);
    if (key === 'rangeV') return setRangeV(state.rangeV === 20 ? 2 : 20);
    if (key === 'conv') return setConv(state.convActive === 'voltage' ? 'light' : 'voltage');
    if (key === 'lightRange') return setLightRange(state.lightRange === 2000 ? 200 : 2000);
    if (key && key.startsWith('load:')) {
      const k = key.slice(5);
      return setLoadDigit(k, (state.loadDigits[k] | 0) + 1);
    }
  };
  window.addEventListener('resize', () => {
    bench.resize();
    if (state.exp === 'result') renderResultBars();
  });
  applyTheme(savedTheme());
  renderAll();
  // 深链接 ?exp=xxx 要放在 setExp 之后（否则会被顶回默认页签）
  const q = new URLSearchParams(location.search);
  const e0 = q.get('exp');
  setExp(EXP_META[e0] ? e0 : 'dark');
  if (!location.search.includes('skipintro')) setTimeout(() => helpApi.open(), 260);
  requestAnimationFrame(loop);
}

// 探针句柄（无头浏览器测试用）
window.__solar = {
  get state() { return state; },
  get rec() { return rec; },
  get bench() { return bench; },
  get chart() { return chart; },
  renderAll, setExp, setTab, setView, applyTheme,
  toggleLamp, toggleCover, setCell, setLmode, setRangeI, setRangeV, setLightRange, setConv, setLoadDigit,
  darkRead, darkScan, darkClear, lightRead, lightScan, lightClear, outRead, outScan, outClear, clearAll,
  liveMeters, gate, outAnalysis, outDrift, lightFits, darkCounts, lightCounts, Rload,
  DISTS, INSTR, CELLS, CELL_KEYS, trueLight,
  /** 测试用：立刻到温 */
  warmLamp() { state.lampOn = true; state.heating = false; state.lampGlow = 1; renderAll(); syncBench(); },
  /** 测试用：按真实流程填满某块电池的一组数据 */
  fillDark(cell = 'mono') {
    const keep = { exp: state.exp, cell: state.cell };
    state.exp = 'dark'; state.cell = cell; state.cover = true; state.convActive = 'voltage';
    stopLamp(true); state.loadDigits = rToDigits(50);
    darkScan();
    state.exp = keep.exp; state.cell = keep.cell; renderAll();
  },
  fillLight(cell = 'mono') {
    const keep = { exp: state.exp, cell: state.cell };
    state.exp = 'light'; state.cell = cell; state.cover = false;
    state.lampOn = true; state.heating = false; state.lampGlow = 1;
    for (const kind of ['P', 'voc', 'isc']) lightScan(kind);
    state.exp = keep.exp; state.cell = keep.cell; renderAll();
  },
  fillOut(cell = 'mono') {
    const keep = { exp: state.exp, cell: state.cell };
    state.exp = 'out'; state.cell = cell; state.cover = false; state.convActive = 'voltage';
    state.lampOn = true; state.heating = false; state.lampGlow = 1;
    outScan();
    state.exp = keep.exp; state.cell = keep.cell; renderAll();
  },
};

boot();
