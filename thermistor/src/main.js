/**
 * 负温度系数热敏电阻的温度特性研究 —— 主控制器
 *
 * 物理引擎 core/thermistor.js（NTC 阻温模型 + 恒温加热炉一阶热模型 + QJ24 单臂电桥）
 * 三维实验台 scene/bench.js（热学实验仪 + 电阻电桥 + 恒温加热炉 / 测试架）
 *
 * 流程：
 *   ① 控温：热学实验仪设定温度（S → ▲▼ → S）、开加热；到温后电流自动断开 0.000 A
 *   ② 电桥：选电源 / 比例臂，按温度估阻置位比较臂；按 B、按 G；由 ×1 逐级升到 ×8
 *           调比较臂使检流计指零 → 记录（R = 比例 × 比较臂）
 *   ③ 16 点（室温 + 30.0…100.0 ℃ 每 5 ℃ 一点）→ 作 R_T–t 曲线、ln R_T–10³/T 直线，
 *      拟合 B、A 与室温温度系数 α = −B/T²
 *   （热敏电阻与电桥 Rx 的红 / 黑引线默认已接好；调零默认居中。点三维接线柱仍可取下 / 接回）
 */
import {
  INSTR, rModel, actualOf, isStable, stepThermal, bridgeState, meterNull,
  estimateDials, targetIndex, nextMissing, labelOf, digitsOf, stepDigit, fitNTC, clamp,
} from './core/thermistor.js';
import { ThermistorBench } from './scene/bench.js';
import { MiniChart } from './ui/chart.js';
import { theme, applyTokens, savedTheme, saveTheme } from './ui/theme.js';

// ═══════════════════════════════════════════ DOM 工具
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

const _txt = new Map();
function setT(k, txt) {
  if (_txt.get(k) === txt) return;
  _txt.set(k, txt);
  $$(`[data-t="${k}"]`).forEach((el) => { el.textContent = txt; });
}

const _judge = {};
function setJudge(name, cls, html) {
  const sig = cls + '|' + html;
  if (_judge[name] === sig) return;
  _judge[name] = sig;
  $$(`[data-judge="${name}"]`).forEach((el) => {
    el.className = 'judge' + (cls ? ' ' + cls : '');
    el.innerHTML = html;
  });
}

const fmtR = (v) => (v >= 1000 ? v.toFixed(0) : v.toFixed(1));
const A_TH = INSTR.R25 * Math.exp(-INSTR.B / INSTR.T25);   // 理论常数 A = R25·e^(−B/T25)
const fmtA = (v) => v.toPrecision(4);
const fmtSigned = (v, d = 3) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(d);
const fmtMinus = (s) => String(s).replace('-', '−');
const mark = (ok) => (ok ? '<b>✓</b> ' : '<b>✗</b> ');

// ═══════════════════════════════════════════ 状态
const state = {
  heatOn: false,
  setT: 30,
  editing: false,
  editAt: 0,
  theta: INSTR.ambient,
  relayOn: false,
  wires: { black: true, red: true },
  qj: { ratioIdx: 3, digits: [3, 6, 0, 0], powerIdx: 0, B: false, G: false, sensIdx: 0, zeroIdx: 4 },
  timeScale: 1,
  _stRaw: false,
  _stableSince: 0,
  _recSig: null,
  _rowSig: null,
};
/** 表 3-9：16 个测点，空位为 null */
const recs = Array(16).fill(null);

const bench = new ThermistorBench($('#stage'));

const chartRT = new MiniChart($('[data-chart="rt"]'), {
  autoScale: false, xLabel: 't / ℃', yLabel: 'R_T / Ω', color: 'cyan',
  xTickFormat: (v) => v.toFixed(0),
  yTickFormat: (v) => (v === 0 ? '0' : v >= 1000 ? (v / 1000).toFixed(v % 1000 ? 1 : 0) + 'k' : v.toFixed(0)),
});
const chartLN = new MiniChart($('[data-chart="lnr"]'), {
  autoScale: false, xLabel: '10³/T / K⁻¹', yLabel: 'ln (R_T / Ω)', color: 'cyan',
  xTickFormat: (v) => v.toFixed(2), yTickFormat: (v) => v.toFixed(2),
});

// ═══════════════════════════════════════════ 派生量
const wiredNow = () => state.wires.black && state.wires.red;
const countDone = () => recs.reduce((s, r) => s + (r ? 1 : 0), 0);
const fitNow = () => fitNTC(recs, recs[0] ? recs[0].t : INSTR.ambient);

/** 当前温度对应的测点索引：0 = 室温，1…15 = 30…100 ℃；−1 = 不是测点（冷却中 / 设定值不对） */
function pointIndex() {
  if (state.heatOn) return targetIndex(state.setT);
  return Math.abs(state.theta - INSTR.ambient) <= 0.05 ? 0 : -1;
}

function bridgeNow(theta = state.theta) {
  const q = state.qj;
  return bridgeState({
    theta, ratioIdx: q.ratioIdx, digits: q.digits, powerIdx: q.powerIdx,
    B: q.B, G: q.G, sensIdx: q.sensIdx, zeroIdx: q.zeroIdx, wired: wiredNow(),
  });
}

function live() {
  const now = performance.now();
  const idx = pointIndex();
  const wired = wiredNow();
  const br = bridgeNow();
  const cur = state.heatOn && state.relayOn ? INSTR.current : 0;
  const pv = Math.round(state.theta * 10) / 10;
  const stableRaw = isStable({ theta: state.theta, on: state.relayOn }, { setT: state.setT, heatOn: state.heatOn });
  const stableReady = stableRaw && (!state.heatOn
    || (state._stableSince !== 0 && now - state._stableSince >= INSTR.stableTime * 1000));
  // 注：autoMeasure 用 performance.now() − 5000 作时间戳，页面刚打开时可能为负；> 0 会误判为未稳定
  return { now, idx, wired, br, cur, pv, stableRaw, stableReady };
}

function checkRecord(L = live()) {
  const q = state.qj, br = L.br, reasons = [];
  if (!L.wired) reasons.push('红、黑引线未接好');
  if (L.idx < 0) reasons.push(state.heatOn ? '设定温度不是测点（30~100 ℃，间隔 5 ℃）' : '炉温正在冷却，回到室温再测');
  else if (!L.stableReady) reasons.push(state.heatOn ? '温度未稳定（到温后电流应为 0.000 A）' : '炉温未回到室温');
  else if (recs[L.idx]) reasons.push('本测点已记录');
  if (L.wired) {
    if (q.powerIdx === 0) reasons.push('电桥电源未接通');
    else if (!q.B) reasons.push('未按 B');
    else if (!q.G) reasons.push('未按 G');
    else {
      if (!br.nValid) reasons.push('比较臂不在 1000~9999（读数不足 4 位有效数字）');
      if (!br.zeroOk) reasons.push('调零未归位');
      if (q.sensIdx !== 3) reasons.push('灵敏度未升到 ×8');
      if (!meterNull(br)) reasons.push(`检流计未指零（偏转 ${fmtSigned(br.raw)}）`);
    }
  }
  return { ok: reasons.length === 0, idx: L.idx, br, why: reasons.join('；') };
}

function stateText(L) {
  if (state.editing) return '设定中…';
  if (!state.heatOn) return L.stableReady ? '室温 · 稳定' : '冷却中';
  const tgt = targetIndex(state.setT);
  if (tgt < 0) return '设定值不在测点';
  if (state.relayOn) return '加热中';
  return L.stableReady ? '恒温 · 稳定' : '等待恒温';
}

function nextLabel(after) {
  const nx = nextMissing(recs, after);
  if (nx < 0) return '16 个测点已全部完成';
  return nx === 0 ? '下一点：室温（关闭加热，冷却）' : `下一点：${labelOf(nx)} ℃`;
}

// ═══════════════════════════════════════════ 提示条
let flashTimer = null, toastTimer = null;
function flash(msg, kind = 'ok', ms = 2200) {
  const el = $('[data-status-text]');
  const chip = $('[data-status]');
  if (el) el.textContent = msg;
  if (chip) chip.className = `status-chip ${kind === 'warn' ? 'is-busy' : kind === 'off' ? 'is-off' : 'is-ok'}`;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => {
    if (el) el.textContent = '系统就绪';
    if (chip) chip.className = 'status-chip';
  }, ms);
  const t = $('[data-toast]');
  if (t) {
    t.textContent = msg;
    t.className = `toast is-show${kind === 'warn' ? ' is-warn' : ''}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.className = 'toast'; }, kind === 'warn' ? 2800 : 2000);
  }
}

// ═══════════════════════════════════════════ 操作：引线（仅 3D 柱可取下/接回） / 控温
function toggleWire(color) {
  state.wires[color] = !state.wires[color];
  const zh = color === 'red' ? '红' : '黑';
  if (state.wires[color]) flash(`${zh}线已接到电桥 Rx（${wiredNow() ? '红、黑两根引线都接好了' : '还差另一根引线'}）`);
  else flash(`${zh}线已取下（${wiredNow() ? '仍有一根接着' : '两根引线都未接'}）`, 'off');
  renderAll();
}

function pressKey(kind) {
  if (kind === 'set') {
    if (!state.editing) {
      state.editing = true;
      state.editAt = performance.now();
      flash('进入温度设定：设定窗闪烁，用 ▲ / ▼ 修改，再按 S 确认', 'ok');
    } else {
      state.editing = false;
      flash(`设定温度已确认：${state.setT.toFixed(1)} ℃`);
    }
  } else if (kind === 'up' || kind === 'down') {
    if (!state.editing) {
      flash('先按 S 进入设定，再用 ▲ / ▼ 调设定温度', 'warn');
      return;
    }
    if (kind === 'up') {
      if (state.setT >= 100) { flash('设定温度上限 100.0 ℃', 'warn'); return; }
      state.setT += 5;
    } else {
      if (state.setT <= 20) { flash('设定温度下限 20.0 ℃', 'warn'); return; }
      state.setT -= 5;
    }
    state.editAt = performance.now();
  }
  renderAll();
}

/** 加热开关（左右拨动式）：on = 拨到左侧「开」、false = 拨到右侧「关」 */
function setHeat(on) {
  if (state.heatOn === on) { renderAll(); return; }
  toggleHeat();
}

function toggleHeat() {
  if (state.editing) state.editing = false;
  state.heatOn = !state.heatOn;
  if (state.heatOn) {
    state._stRaw = false; state._stableSince = 0;
    flash(`加热开关：开 · 设定 ${state.setT.toFixed(1)} ℃，加热电流 ${INSTR.current.toFixed(3)} A`);
  } else {
    flash('加热开关：关 · 加热电流 0.000 A，炉温将自然冷却', 'off');
  }
  renderAll();
}

// ═══════════════════════════════════════════ 操作：电桥
function setPower(i, quiet = false) {
  i = clamp(i | 0, 0, 3);
  if (state.qj.powerIdx === i) { renderAll(); return; }
  if (i === 0 && (state.qj.B || state.qj.G)) {
    flash('断开电源前，先按 G 断开检流计、再按 B 断开电源（先 G 后 B）', 'warn');
    return;
  }
  state.qj.powerIdx = i;
  if (!quiet) {
    if (i === 0) flash('电源选择：断（电源指示灯灭）', 'off');
    else flash(`电源选择：${INSTR.powers[i].label}（电源指示灯亮）`);
  }
  renderAll();
}

function setRatio(i, quiet = false) {
  i = clamp(i | 0, 0, INSTR.ratios.length - 1);
  if (state.qj.ratioIdx === i) { renderAll(); return; }
  state.qj.ratioIdx = i;
  if (!quiet) {
    const br = bridgeNow();
    flash(`比例臂：${INSTR.ratios[i].label} → 读数 R_s = ${fmtR(br.Rset)} Ω${br.nValid ? '' : '（比较臂不在 1000~9999，读数不足 4 位）'}`, br.nValid ? 'ok' : 'warn');
  }
  renderAll();
}

function stepDigitAt(idx, dir, quiet = false) {
  if (idx < 0 || idx > 3) return;
  state.qj.digits = stepDigit(state.qj.digits, idx, dir);
  if (!quiet) {
    const br = bridgeNow();
    flash(`比较臂：${state.qj.digits.join('')} → R_s = ${fmtR(br.Rset)} Ω${br.nValid ? '' : '（不足 1000，读数无效）'}`, br.nValid ? 'ok' : 'warn');
  }
  renderAll();
}

function setSens(i, quiet = false) {
  i = clamp(i | 0, 0, INSTR.sens.length - 1);
  if (state.qj.sensIdx === i) { renderAll(); return; }
  state.qj.sensIdx = i;
  if (!quiet) flash(`检流计灵敏度：${INSTR.sens[i].label}${i === 3 ? '（最高档，复核用）' : ''}`);
  renderAll();
}

function stepZero(quiet = false) {
  const q = state.qj;
  q.zeroIdx = (q.zeroIdx + 1) % INSTR.zeroSteps.length;
  if (!quiet) {
    if (bridgeNow().zeroOk) flash('调零旋钮：检流计零位已回中（偏置 0）', 'ok');
    else flash(`调零旋钮：偏置 ${fmtSigned(INSTR.zeroSteps[q.zeroIdx], 2)} 步（继续点「调零 ↻」到归位）`, 'off');
  }
  renderAll();
}

function toggleB() {
  const q = state.qj;
  if (q.B) {
    if (q.G) { flash('先断开 G（检流计），再断开 B（电源）', 'warn'); return; }
    q.B = false;
    flash('B 按钮已弹起：电桥电源断开', 'off');
  } else {
    q.B = true;
    if (q.powerIdx === 0) flash('B 按钮已按下，但电源选择还在「断」：把电源拨到 3 V / 9 V / 15 V', 'warn');
    else flash(`B 按钮已按下（电源 ${INSTR.powers[q.powerIdx].label}），再按 G 接通检流计`, 'ok');
  }
  renderAll();
}

function toggleG() {
  const q = state.qj;
  if (!q.G) {
    if (!q.B) { flash('先按 B 接通电源，再按 G 接通检流计', 'warn'); return; }
    q.G = true;
    flash('G 按钮已按下：检流计接入，观察指针（偏离零位就调比较臂）', 'ok');
  } else {
    q.G = false;
    flash('G 按钮已弹起：检流计断开（G 应间歇使用）', 'off');
  }
  renderAll();
}

function estimate() {
  const idx = pointIndex();
  const k = idx >= 0 ? idx : 0;
  const est = estimateDials(state.theta, k);
  state.qj.ratioIdx = est.ratioIdx;
  state.qj.digits = est.digits.slice();
  flash(`按 t = ${state.theta.toFixed(1)} ℃ 估阻 ${fmtR(est.Rtrue)} Ω：比例 ${INSTR.ratios[est.ratioIdx].label}、比较臂 ${est.digits.join('')}（已故意留 ${Math.abs(est.err)} 步，请调到平衡）`, 'ok', 2800);
  renderAll();
}

// ═══════════════════════════════════════════ 记录 / 自动测点 / 清空 / 复位
function doRecord(silent = false) {
  const L = live();
  const chk = checkRecord(L);
  if (!chk.ok) {
    if (!silent) flash(`不能记录：${chk.why}`, 'warn', 2800);
    return null;
  }
  const q = state.qj;
  const r = makeRec(chk.idx, chk.br, q, silent);
  recs[chk.idx] = r;
  state._recSig = null;
  state._rowSig = null;
  renderAll();
  if (!silent) {
    flash(`已记录 ${labelOf(chk.idx)}${chk.idx > 0 ? ' ℃' : ''}：t = ${r.t.toFixed(1)} ℃，R = ${fmtR(r.R)} Ω。${nextLabel(chk.idx)}`, 'ok', 3200);
  }
  return r;
}

function makeRec(idx, br, q, auto) {
  const t = Math.round(state.theta * 10) / 10;
  return {
    idx,
    set: idx === 0 ? null : INSTR.targets[idx],
    setLabel: labelOf(idx),
    t,
    T: +(t + 273.15).toFixed(2),
    R: +(br.ratio * br.n).toFixed(3),
    n: br.n,
    ratio: br.ratio,
    ratioIdx: q.ratioIdx,
    digits: q.digits.slice(),
    Rtrue: +br.Rtrue.toFixed(2),
    auto: !!auto,
  };
}

/** 用真实引擎完成一个测点（估阻置位 → 调比较臂到最近整步 → 调零归位 → ×8 → 记录） */
function autoMeasure(idx) {
  state.editing = false;
  state.heatOn = idx > 0;
  if (idx > 0) state.setT = INSTR.targets[idx];
  state.theta = idx === 0 ? INSTR.ambient : actualOf(INSTR.targets[idx]);
  state.relayOn = false;
  state.wires.black = true;
  state.wires.red = true;
  const est = estimateDials(state.theta, idx);
  const ratio = INSTR.ratios[est.ratioIdx].v;
  const targetN = clamp(Math.round(rModel(state.theta) / ratio), 1000, 9999);
  state.qj.ratioIdx = est.ratioIdx;
  state.qj.digits = digitsOf(targetN);
  state.qj.zeroIdx = 4;
  state.qj.powerIdx = state.qj.powerIdx > 0 ? state.qj.powerIdx : 2;
  state.qj.sensIdx = 3;
  state.qj.B = true;
  state.qj.G = true;
  state._stRaw = true;
  state._stableSince = performance.now() - 5000;
  state._recSig = null;
  state._rowSig = null;
  renderAll();
  return doRecord(true);
}

function autoPoint() {
  const idx = state.heatOn ? targetIndex(state.setT) : 0;
  if (idx < 0) {
    flash('当前设定温度不是测点：用 S、▲ / ▼ 改到 30~100 ℃（间隔 5 ℃）再自动测本点', 'warn');
    return;
  }
  if (recs[idx]) {
    flash(`${labelOf(idx)}${idx > 0 ? ' ℃' : ''} 已记录：请改设定温度测下一点，或用「自动完成 16 点」补全`, 'warn');
    return;
  }
  const r = autoMeasure(idx);
  if (r) flash(`已自动完成 ${labelOf(idx)}${idx > 0 ? ' ℃' : ''}：t = ${r.t.toFixed(1)} ℃，R = ${fmtR(r.R)} Ω。${nextLabel(idx)}`, 'ok', 3000);
}

function autoBatch() {
  let added = 0;
  for (let i = 0; i < 16; i++) {
    if (!recs[i]) {
      const r = autoMeasure(i);
      if (r) added++;
    }
  }
  renderAll();
  flash(`自动完成 ${added} 个测点（共 ${countDone()} / 16）：可到「曲线」页查看拟合结果`, 'ok', 3200);
}

function clearAll() {
  recs.fill(null);
  state._recSig = null;
  state._rowSig = null;
  renderAll();
  flash('已清空 16 个测点的数据（状态保留）', 'off');
}

function resetAll() {
  recs.fill(null);
  Object.assign(state, {
    heatOn: false, setT: 30, editing: false, editAt: 0,
    theta: INSTR.ambient, relayOn: false,
    _stRaw: false, _stableSince: 0, _recSig: null, _rowSig: null, timeScale: 1,
  });
  state.wires = { black: true, red: true };
  state.qj = { ratioIdx: 3, digits: [3, 6, 0, 0], powerIdx: 0, B: false, G: false, sensIdx: 0, zeroIdx: 4 };
  renderAll();
  flash('已复位：加热关闭、电桥回初始状态，引线保持接通、数据清空', 'off', 2800);
}

// ═══════════════════════════════════════════ 三维拾取
function onPick(p) {
  if (!p || !p.type) return;
  switch (p.type) {
    case 'dht-key': pressKey(p.key); break;
    case 'dht-heat': toggleHeat(); break;
    case 'dht-knob': flash('加热电流调节旋钮：本实验按教材取 0.50 A，保持不动', 'off'); break;
    case 'dht-jack':
      if (p.id === 'th-black' || p.id === 'th-red') toggleWire(p.id === 'th-red' ? 'red' : 'black');
      else flash('热电偶接线柱：本实验测电阻不用；热敏电阻引线接右侧「热敏电阻」红、黑柱', 'warn');
      break;
    case 'qj-power': setPower((state.qj.powerIdx + 1) % 4); break;
    case 'qj-ratio': setRatio((state.qj.ratioIdx + 1) % INSTR.ratios.length); break;
    case 'qj-digit': stepDigitAt(p.idx, p.dir); break;
    case 'qj-sens': setSens((state.qj.sensIdx + 1) % INSTR.sens.length); break;
    case 'qj-zero': stepZero(); break;
    case 'qj-b': toggleB(); break;
    case 'qj-g': toggleG(); break;
    case 'qj-rx':
      if (p.id === 'rx-black' || p.id === 'rx-red') toggleWire(p.id === 'rx-red' ? 'red' : 'black');
      break;
    default: break;
  }
}

// ═══════════════════════════════════════════ 渲染
function renderTable() {
  const tb = $('[data-rows="tm"]');
  if (!tb) return;
  const idx = pointIndex();
  const sig = idx + '|' + recs.map((r) => (r ? '1' : '0')).join('');
  if (state._rowSig === sig) return;
  state._rowSig = sig;
  let html = '';
  for (let i = 0; i < 16; i++) {
    const r = recs[i];
    const cls = [r ? 'is-filled' : '', i === idx ? 'is-current' : ''].filter(Boolean).join(' ');
    html += `<tr${cls ? ` class="${cls}"` : ''} data-row="${i}">` +
      `<td class="dim">${i + 1}</td>` +
      `<td>${i === 0 ? '室温' : INSTR.targets[i].toFixed(1)}</td>` +
      (r
        ? `<td><b>${r.t.toFixed(1)}</b></td><td>${r.T.toFixed(2)}</td><td>${(1000 / r.T).toFixed(4)}</td>` +
          `<td><b>${fmtR(r.R)}</b></td><td>${Math.log(r.R).toFixed(4)}</td>`
        : `<td class="dim">—</td><td class="dim">—</td><td class="dim">—</td><td class="dim">—</td><td class="dim">—</td>`) +
      '</tr>';
  }
  tb.innerHTML = html;
  // 表头里的公式符号不做大写变换（由 .dtable thead th 保证）
}

function renderFit() {
  const fit = fitNow();
  setT('fit-badge', fit.ok ? `${fit.n} 点拟合` : '数据不足');
  if (fit.ok) {
    setT('fit-B', fit.B.toFixed(1));
    setT('fit-A', fit.A.toFixed(4));
    setT('fit-r2', fit.r2.toFixed(6));
    setT('fit-alpha', fmtMinus(fit.alphaK.toFixed(5)));
    setT('fit-alpha-big', fmtMinus(fit.alphaK.toFixed(5)));
    setT('fit-alpha-sub', `B = ${fit.B.toFixed(1)} K · A = ${fit.A.toFixed(4)} Ω · R² = ${fit.r2.toFixed(6)} · 室温 ${fit.roomT.toFixed(1)} ℃`);
  } else {
    setT('fit-B', '—'); setT('fit-A', '—'); setT('fit-r2', '—'); setT('fit-alpha', '—'); setT('fit-alpha-big', '—');
    setT('fit-alpha-sub', fit.reason || '至少记录 3 个测点后给出拟合');
  }
}

function niceMax(v) {
  if (!(v > 0)) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const m = v / p;
  const s = [1, 1.2, 1.6, 2, 2.4, 3.2, 4, 4.8, 6.4, 8, 10].find((x) => m <= x + 1e-9) || 10;
  return s * p;
}

function updateCharts() {
  const pts = recs.filter(Boolean);
  const fit = fitNow();

  // 图 1：R_T – t
  if (pts.length) {
    const ymax = Math.max(...pts.map((p) => p.R));
    Object.assign(chartRT.opts, { xMin: 20, xMax: 105, yMin: 0, yMax: niceMax(ymax * 1.06) });
    chartRT.setPoints(pts.map((p) => ({ x: p.t, y: p.R })));
    chartRT.setCurve((t) => rModel(t), 'amber', [5, 4]);
    setT('rt-note', `${pts.length} 个测点（实线连点）· 虚线为 R_T = A·e^(B/T) 理论曲线（A = ${fmtA(A_TH)} Ω，B = ${INSTR.B} K）。温度越高阻值下降越快。`);
  } else {
    Object.assign(chartRT.opts, { xMin: 20, xMax: 105, yMin: 0, yMax: 5000 });
    chartRT.setPoints([]);
    chartRT.setCurve(null);
    setT('rt-note', '还没有数据：记录测点后自动描点；虚线为 R_T = A·e^(B/T) 理论曲线。');
  }

  // 图 2：ln R_T – 10³/T
  if (pts.length) {
    const xy = pts.map((p) => ({ x: 1000 / (p.t + 273.15), y: Math.log(p.R) }));
    const xs = xy.map((p) => p.x), ys = xy.map((p) => p.y);
    const x0 = Math.min(...xs), x1 = Math.max(...xs);
    let y0 = Math.min(...ys), y1 = Math.max(...ys);
    if (fit.ok) {
      const ye = [fit.curve(x0), fit.curve(x1)];
      y0 = Math.min(y0, ...ye); y1 = Math.max(y1, ...ye);
    }
    const padX = pts.length >= 3 ? (x1 - x0) * 0.10 : 0.12;
    Object.assign(chartLN.opts, { xMin: x0 - padX, xMax: x1 + padX, yMin: y0 - 0.35, yMax: y1 + 0.35 });
    chartLN.setPoints(xy);
    chartLN.setCurve(fit.ok ? (x) => fit.curve(x) : null, 'amber', [5, 4]);
    setT('lnr-note', fit.ok
      ? `${fit.n} 个测点 · 最小二乘直线 ln R_T = ln A + B/T（虚线）：斜率 × 1000 得 B = ${fit.B.toFixed(1)} K，R² = ${fit.r2.toFixed(6)}。`
      : `${pts.length} 个测点：至少 3 个点才作最小二乘直线拟合。`);
  } else {
    Object.assign(chartLN.opts, { xMin: 2.6, xMax: 3.5, yMin: 5, yMax: 8.8 });
    chartLN.setPoints([]);
    chartLN.setCurve(null);
    setT('lnr-note', '记录至少 3 个测点后自动作最小二乘直线，斜率 × 1000 即 B。');
  }
}

function syncControls() {
  const q = state.qj;
  // 电源 / 比例 / 灵敏度
  $$('[data-power]').forEach((b) => {
    const on = Number(b.dataset.power) === q.powerIdx;
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  $$('[data-ratio]').forEach((b) => {
    const on = Number(b.dataset.ratio) === q.ratioIdx;
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  $$('[data-sens]').forEach((b) => {
    const on = Number(b.dataset.sens) === q.sensIdx;
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  // 度盘
  for (let i = 0; i < 4; i++) setT('d' + i, String(q.digits[i]));
  setT('v-power', INSTR.powers[q.powerIdx].label);
  setT('v-ratio', INSTR.ratios[q.ratioIdx].label);
  const br = bridgeNow();
  setT('v-n', br.nValid ? String(br.n) : `${br.n}（不足 4 位）`);
  setT('v-sens', INSTR.sens[q.sensIdx].label);
  // B / G / 加热开关（左开 / 右关）/ S
  const bBtn = $('[data-act="b"]'), gBtn = $('[data-act="g"]'), sBtn = $('[data-key="set"]');
  if (bBtn) { bBtn.classList.toggle('is-on', q.B); bBtn.setAttribute('aria-pressed', q.B ? 'true' : 'false'); }
  if (gBtn) { gBtn.classList.toggle('is-on', q.G); gBtn.setAttribute('aria-pressed', q.G ? 'true' : 'false'); }
  $$('[data-heat]').forEach((b) => {
    const on = (b.dataset.heat === '1') === state.heatOn;
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  setT('v-heat', state.heatOn ? '开' : '关');
  if (sBtn) sBtn.classList.toggle('is-editing', state.editing);
  const svCell = $('[data-sv-cell]');
  if (svCell) svCell.classList.toggle('is-editing', state.editing);
  // 步骤完成标记
  $$('.ctrl-group').forEach((g) => {
    const k = g.dataset.grp;
    if (k === 'record') g.classList.toggle('is-done', countDone() >= 16);
  });
}

function renderLive(L = live()) {
  const { idx, wired, br, cur, pv } = L;
  const done = countDone();
  setT('pv', pv.toFixed(1));
  setT('rd-pv', pv.toFixed(1));
  setT('cur', cur.toFixed(3));
  setT('rd-cur', cur.toFixed(3));
  setT('sv', state.setT.toFixed(1));
  setT('rd-sv', state.setT.toFixed(1));
  setT('rd-state', stateText(L));
  const rTxt = wired ? fmtR(br.Rset) : '—';
  setT('rd-R', rTxt);
  setT('cur-R', rTxt);
  const mTxt = br.active ? fmtSigned(br.raw) : '—';
  setT('rd-meter', mTxt);
  setT('cur-meter', mTxt);
  setT('rd-prog', `${done} / 16`);
  setT('cur-prog', `${done} / 16`);
  setT('cur-t', pv.toFixed(1));
  setT('cur-state', stateText(L));
  setT('cur-badge', idx >= 0 ? (idx === 0 ? '室温' : `${labelOf(idx)} ℃`) : '—');
  setT('tbl-badge', `${done} / 16`);

  // ── 判据条
  // ① 控温
  const tgt = state.heatOn ? targetIndex(state.setT) : 0;
  let hCls = '', hHtml = '';
  if (state.editing) {
    hCls = 'warn';
    hHtml = `设定中：▲ / ▼ 改设定值（当前 ${state.setT.toFixed(1)} ℃），再按 S 确认（8 s 自动返回）`;
  } else if (!state.heatOn) {
    if (L.stableReady) { hCls = 'ok'; hHtml = `未加热 · 炉温 = 室温 ${pv.toFixed(1)} ℃，可测室温点`; }
    else { hCls = 'warn'; hHtml = `加热已关闭 · 炉温冷却中（${pv.toFixed(1)} ℃），回到 22.0 ℃ 才能测室温点`; }
  } else if (tgt < 0) {
    hCls = 'bad';
    hHtml = `设定 ${state.setT.toFixed(1)} ℃ 不在测点：应为 30~100 ℃ 且间隔 5 ℃（▲ / ▼ 调节）`;
  } else if (state.relayOn) {
    hCls = 'warn';
    hHtml = `加热中：设定 ${state.setT.toFixed(1)} ℃ · 实测 ${pv.toFixed(1)} ℃ · 电流 ${cur.toFixed(3)} A`;
  } else if (!L.stableReady) {
    hCls = 'warn';
    hHtml = `已到设定温度附近：等待恒温确认…（电流 ${cur.toFixed(3)} A）`;
  } else {
    hCls = 'ok';
    hHtml = `恒温稳定：设定 ${state.setT.toFixed(1)} ℃ · 实测 ${pv.toFixed(1)} ℃ · 加热电流 0.000 A`;
  }
  setJudge('heat', hCls, hHtml);

  // ② 电桥
  const q = state.qj;
  if (!wired) {
    setJudge('bridge', 'warn', '尚未接好引线：检流计支路无电流，指针停在零位是假象，不算平衡（点三维接线柱可接回）');
  } else if (q.powerIdx === 0) {
    setJudge('bridge', 'warn', `电源选择在「断」：拨到 3 V / 9 V / 15 V，再按 B、按 G · 比例 ${INSTR.ratios[q.ratioIdx].label} × ${br.n}`);
  } else if (!q.B) {
    setJudge('bridge', 'warn', `电源 ${INSTR.powers[q.powerIdx].label} 已选：先按 B 按钮接通电源，再按 G · 比例 ${INSTR.ratios[q.ratioIdx].label} × ${br.n}`);
  } else if (!q.G) {
    setJudge('bridge', 'warn', `B 已按下：再按 G 按钮接通检流计 · 当前 R_s = ${fmtR(br.Rset)} Ω`);
  } else {
    // 指针偏右 ⇒ 总偏转为正 ⇒ 比较臂偏小，增大比较臂可使指针回中（反之亦然）；已在指零带内直接写「指零」
    const nullNow = br.nulled && Math.abs(br.raw) <= INSTR.meterNull + 1e-9;
    const dirHint = nullNow ? '（指零）'
      : br.raw > 0 ? '（偏右 → 增大比较臂使指针回中）'
        : br.raw < 0 ? '（偏左 → 减小比较臂使指针回中）' : '';
    setJudge('bridge', br.nulled && br.zeroOk ? 'ok' : '',
      `R_s = ${fmtR(br.Rset)} Ω（${INSTR.ratios[q.ratioIdx].label} × ${br.nValid ? br.n : '—'}）· 灵敏度 ${INSTR.sens[q.sensIdx].label} · 指针偏转 ${fmtSigned(br.raw)}${dirHint}`);
  }

  if (!(wired && q.powerIdx > 0 && q.B && q.G)) {
    setJudge('null', '', `指零判据：接通电源并按 B、G 后在此显示（调零 → 灵敏度 ×1 粗调 → ×8 复核）`);
  } else {
    const c1 = br.nValid, c2 = br.zeroOk, c3 = br.nulled, c4 = q.sensIdx === 3, c5 = meterNull(br);
    setJudge('null', c2 && c3 && c4 && c5 && c1 ? 'ok' : 'bad',
      `${mark(c2)}调零归位（偏置 ${fmtSigned(br.zeroOff, 2)} 步）· ${mark(c3 && c5)}指针指零（偏转 ${fmtSigned(br.raw)}，限 ±${INSTR.meterNull}）<br>` +
      `${mark(c4)}灵敏度 ×8（当前 ${INSTR.sens[q.sensIdx].label}）· ${mark(c1)}读数 4 位有效（比较臂 ${br.n}）`);
  }

  // ③ 记录
  const doneAll = done >= 16;
  if (doneAll) {
    setJudge('rec', 'ok', '16 个测点已全部记录：到「曲线」页查看 R_T–t 曲线与 ln R_T–10³/T 拟合，读出 B、A 与 α');
  } else {
    const at = idx >= 0 ? recs[idx] : null;
    if (at && idx >= 0) {
      setJudge('rec', 'ok', `本测点已记录（t = ${at.t.toFixed(1)} ℃，R = ${fmtR(at.R)} Ω）：用 ① 改设定温度测下一点 · ${nextLabel(idx)}`);
    } else {
      const chk = checkRecord(L);
      if (chk.ok) setJudge('rec', 'ok', `可以记录：t = ${pv.toFixed(1)} ℃ · R = ${fmtR(br.Rset)} Ω（${INSTR.ratios[q.ratioIdx].label} × ${br.n}）→ 点「记录读数」`);
      else setJudge('rec', 'warn', `暂不能记录：${chk.why}`);
    }
  }

  // 数据表 / 拟合 / 曲线（记录变化时才重算）
  const recSig = recs.map((r) => (r ? '1' : '0')).join('');
  if (state._recSig !== recSig) {
    state._recSig = recSig;
    renderFit();
    updateCharts();
  }
  renderTable();
}

function renderAll() {
  syncControls();
  renderLive(live());
}

// ════════════════════════ 主循环（热模型 + 三维）
function tick(dtWall, now) {
  if (state.editing && now - state.editAt > 8000) {
    state.editing = false;
    flash(`设定值超时自动确认：${state.setT.toFixed(1)} ℃`, 'off');
    renderAll();
  }
  const th = { theta: state.theta, on: state.relayOn };
  stepThermal(th, { setT: state.setT, heatOn: state.heatOn }, dtWall * (state.timeScale || 1));
  state.theta = th.theta;
  state.relayOn = th.on;

  const stRaw = isStable(th, { setT: state.setT, heatOn: state.heatOn });
  if (stRaw) {
    if (!state._stRaw) { state._stRaw = true; state._stableSince = now; }
  } else {
    state._stRaw = false;
    state._stableSince = 0;
  }

  const L = live();
  const meter = L.br.raw;
  const heat = clamp((state.theta - 55) / 55, 0, 1);
  bench.update({
    dht: { pv: L.pv, sv: state.setT, current: L.cur, heatOn: state.heatOn, editing: state.editing },
    qj: state.qj,
    wires: state.wires,
    meter,
    heat,
  });
  renderLive(L);
}

let lastTick = 0;
function loop(now) {
  requestAnimationFrame(loop);
  if (!lastTick) { lastTick = now; return; }
  const dtWall = Math.min(0.25, (now - lastTick) / 1000);
  if (now - lastTick < 15) return;
  lastTick = now;
  tick(dtWall, now);
}

// ════════════════════════ 页签 / 视角 / 流程导航
function setTab(name) {
  $$('[data-tab]').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === name));
  $$('[data-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.pane === name));
  if (name === 'curve') {
    updateCharts();
    chartRT.refresh();
    chartLN.refresh();
  }
}

function syncFoldText() {
  $$('[data-fold]').forEach((b) => {
    const box = b.closest('.tp-inset');
    b.textContent = box?.classList.contains('is-folded') ? '▸' : '▾';
  });
}

function setNav(key) {
  $$('.exp-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.exp === key));
}

function scrollLeftTo(grp) {
  const pb = $('.panel-left .panel-body');
  const el = grp && $(`[data-grp="${grp}"]`);
  if (!pb || !el) return;
  const y = el.getBoundingClientRect().top - pb.getBoundingClientRect().top + pb.scrollTop - 12;
  pb.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
}

function setView(name) {
  bench.setView(name);
  $$('[data-view]').forEach((b) => b.classList.toggle('is-active', b.dataset.view === name));
  const inset = $('[data-inset]');
  if (inset) inset.classList.toggle('is-folded', name === 'controller' || name === 'bridge');
  syncFoldText();
  const tag = $('[data-hud-tag]');
  if (tag) {
    tag.textContent = name === 'controller' ? '热学实验仪 DHT-2 · 设定温度 / 加热电流 / 接线柱'
      : name === 'bridge' ? 'QJ24 直流电阻电桥 · 顶面面板（检流计 / 比例臂 / 比较臂 / Rx）'
        : name === 'furnace' ? '恒温加热炉 · 炉顶测试架与热敏电阻引线'
          : '立体 · 热学实验仪 + 电阻电桥 + 恒温加热炉';
  }
  if (name === 'controller') setNav('prep');
  else if (name === 'bridge') setNav('bridge');
  else if (name === 'iso') setNav('overview');
}

function gotoExp(exp) {
  if (exp === 'prep') { setView('controller'); setTab('data'); scrollLeftTo('heat'); }
  else if (exp === 'bridge') { setView('bridge'); setTab('data'); scrollLeftTo('bridge'); }
  else if (exp === 'overview') { setView('iso'); setTab('data'); scrollLeftTo('heat'); }
}

// ════════════════════════ 主题
function applyTheme(name) {
  applyTokens(name);
  document.documentElement.dataset.theme = name;
  bench.applyTheme();
  renderAll();
  chartRT.refresh();
  chartLN.refresh();
  const btn = $('[data-toggle-theme]');
  if (btn) btn.textContent = name === 'light' ? '深色主题' : '浅色主题';
  saveTheme(name);
}

// ════════════════════════ 绑定
function bindControls() {
  $$('[data-key]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.key;
    if (k === 'heat') toggleHeat();
    else pressKey(k);
  }));
  $$('[data-power]').forEach((b) => b.addEventListener('click', () => setPower(Number(b.dataset.power))));
  $$('[data-ratio]').forEach((b) => b.addEventListener('click', () => setRatio(Number(b.dataset.ratio))));
  $$('[data-sens]').forEach((b) => b.addEventListener('click', () => setSens(Number(b.dataset.sens))));
  $$('[data-dial]').forEach((b) => b.addEventListener('click', () => stepDigitAt(Number(b.dataset.dial), Number(b.dataset.ddir))));

  $$('[data-heat]').forEach((b) => b.addEventListener('click', () => setHeat(b.dataset.heat === '1')));
  $$('[data-act="b"]').forEach((b) => b.addEventListener('click', toggleB));
  $$('[data-act="g"]').forEach((b) => b.addEventListener('click', toggleG));
  $$('[data-act="zero"]').forEach((b) => b.addEventListener('click', () => stepZero()));
  $$('[data-act="estimate"]').forEach((b) => b.addEventListener('click', estimate));
  $$('[data-act="record"]').forEach((b) => b.addEventListener('click', () => doRecord(false)));
  $$('[data-act="autopoint"]').forEach((b) => b.addEventListener('click', autoPoint));
  $$('[data-act="autobatch"]').forEach((b) => b.addEventListener('click', autoBatch));
  $$('[data-act="reset"]').forEach((b) => b.addEventListener('click', resetAll));
  $$('[data-act="clear"]').forEach((b) => b.addEventListener('click', clearAll));

  $$('[data-view]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
  $$('.exp-btn').forEach((b) => b.addEventListener('click', () => gotoExp(b.dataset.exp)));
  $$('[data-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  $$('[data-fold]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    const box = b.closest('.tp-inset');
    if (!box) return;
    box.classList.toggle('is-folded');
    syncFoldText();
  }));
  $('[data-toggle-theme]')?.addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
  });
  window.addEventListener('resize', () => {
    bench.resize();
    chartRT.refresh();
    chartLN.refresh();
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
  return { open, close };
}

// ════════════════════════ 启动
function boot() {
  bindControls();
  const helpApi = bindHelp();
  bench.onPick = (ev) => { onPick(ev); };
  applyTheme(savedTheme());
  setView('iso');
  setNav('prep');
  setTab('data');
  renderAll();
  if (!location.search.includes('skipintro')) setTimeout(() => helpApi.open(), 260);
  requestAnimationFrame(loop);
}

// 探针句柄（测试用；页面功能不依赖它）
window.__thm = {
  get state() { return state; },
  get recs() { return recs; },
  get bench() { return bench; },
  pick: onPick, key: pressKey, toggleHeat, setHeat, toggleWire, setPower, setRatio, setSens, stepDigit: stepDigitAt, stepZero,
  toggleB, toggleG, estimate, record: () => doRecord(false), autoPoint, autoBatch, clearAll, resetAll,
  gotoExp, setTab, setView, applyTheme, live, checkRecord, pointIndex, bridgeNow, fitNow, renderAll, tick,
  INSTR, rModel, actualOf, INSTR_ALPHA_THEORY: -INSTR.B / (295.15 * 295.15),
};

boot();
