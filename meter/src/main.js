/**
 * 电表的改装与校准 —— 主控制器
 * ════════════════════════════════════════════════════════════════
 * 串联：电路引擎 → 3D 仪器台 → 电路原理图 → 数据面板 → 测量/校准实验
 */
import {
  IG, RG_TRUE, R_MID0, IA_RANGE, VV_RANGE, E_MAX, DIVISIONS, READ_STEP,
  needleDiv, needleDivClamped, readableDiv, isOverload,
  seriesCurrent, solveSubstitution, substituteByBox,
  DECADES, RBOX_MAX, rboxDigits, rboxValue,
  fmtCurrent, fmtVoltage, fmtOhm, displayedCurrent, displayedVoltage,
  substitutionState, shuntResistor, ammeterFullScale, ammeterState, ammeterCalibration,
  multiplierResistor, voltmeterFullScale, voltmeterState, voltmeterCalibration,
  ohmmeterState, ohmmeterZeroResistor, ohmmeterError, ohmScaleValue, ohmScaleDiv,
  ohmmeterCalibration, ohmScaleMarks,
  fmt, clamp,
} from './core/circuit.js';
import { MeterBench } from './scene/bench.js';
import { drawSchematic } from './ui/schematic.js';
import { MiniChart } from './ui/chart.js';
import { theme, applyTokens, savedTheme, saveTheme } from './ui/theme.js';

// ═══════════════════════════════════════════ 状态
const state = {
  exp: 'subst',
  E: 1.5,           // 电源输出电压 / V
  R1: 15000,        // 限流电阻箱 / Ω（实验 1、2）
  R0: 0,            // 替代电阻箱 / Ω（实验 1）
  Rp: 220.0,        // 分流电阻箱 / Ω（实验 2）
  Rm: 14000,        // 倍率电阻箱 / Ω（实验 3）
  Rz: 13050,        // 调零电阻箱 / Ω（实验 4）
  Rx: 5000,         // 待测电阻箱 / Ω（实验 4）
  branch: 'head',   // 实验 1 双掷开关：'head' 接表头 / 'box' 接电阻箱
  swPos: 1,         // 实验 4：0 短接调零 / 1 接待测电阻
  showGrid: true,
};

const DEFAULTS = { ...state };

const RB_TITLE = {
  R1: '限流电阻箱 R₁',
  R0: '替代电阻箱 R₀',
  Rp: '分流电阻箱 R_p',
  Rm: '倍率电阻箱 R_m',
  Rz: '调零电阻箱 R_z',
  Rx: '待测电阻箱 R_x',
};

/** 每个子实验里，两台电阻箱各扮演什么角色 */
const EXP_ROLES = {
  subst: { box1: 'R1', box2: 'R0' },
  ammeter: { box1: 'R1', box2: 'Rp' },
  voltmeter: { box1: 'Rm', box2: null },
  ohmmeter: { box1: 'Rz', box2: 'Rx' },
};

const EXP_META = {
  subst: { title: '实验 01 · 替代法测表头内阻', galv: '表头 G · 0~100 μA' },
  ammeter: { title: '实验 02 · 改装成 1 mA 电流表', galv: '改装表 · 0~1 mA' },
  voltmeter: { title: '实验 03 · 改装成 1.5 V 电压表', galv: '改装表 · 0~1.5 V' },
  ohmmeter: { title: '实验 04 · 改装成欧姆表', galv: '欧姆表 · Ω 刻度' },
};

/** 本次实验里已记录/已测出的结果 */
const rec = {
  subst: { I0: null },
  ammeter: { pts: null, dmax: null },
  voltmeter: { pts: null, dmax: null },
  ohmmeter: { list: null, zeroed: false },
};

// ═══════════════════════════════════════════ DOM
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ═══════════════════════════════════════════ 模块实例
const bench = new MeterBench($('#stage'));
const schCanvas = $('[data-schematic]');
const schCtx = schCanvas.getContext('2d');

const charts = {
  substCurve: new MiniChart($('[data-chart="substCurve"]'), {
    xLabel: 'R₀ / Ω', yLabel: 'I / μA',
    xTickFormat: (v) => v.toFixed(0), yTickFormat: (v) => v.toFixed(1),
    xMin: 0, xMax: 3000, yMin: 0, yMax: 100, color: 'cyan',
  }),
  iCalib: new MiniChart($('[data-chart="iCalib"]'), {
    xLabel: '标准表 I / mA', yLabel: '改装表 I′ / mA',
    xTickFormat: (v) => v.toFixed(1), yTickFormat: (v) => v.toFixed(1),
    xMin: 0, xMax: 1, yMin: 0, yMax: 1, color: 'cyan',
  }),
  iErr: new MiniChart($('[data-chart="iErr"]'), {
    xLabel: 'I / mA', yLabel: 'δ / %',
    xTickFormat: (v) => v.toFixed(1), yTickFormat: (v) => v.toFixed(2),
    xMin: 0, xMax: 1, yMin: -1, yMax: 1, color: 'rose',
  }),
  vCalib: new MiniChart($('[data-chart="vCalib"]'), {
    xLabel: '标准表 U / V', yLabel: '改装表 U′ / V',
    xTickFormat: (v) => v.toFixed(1), yTickFormat: (v) => v.toFixed(1),
    xMin: 0, xMax: 1.5, yMin: 0, yMax: 1.5, color: 'cyan',
  }),
  vErr: new MiniChart($('[data-chart="vErr"]'), {
    xLabel: 'U / V', yLabel: 'δ / %',
    xTickFormat: (v) => v.toFixed(1), yTickFormat: (v) => v.toFixed(2),
    xMin: 0, xMax: 1.5, yMin: -1, yMax: 1, color: 'rose',
  }),
  oCalib: new MiniChart($('[data-chart="oCalib"]'), {
    xLabel: '标准阻值 R / Ω', yLabel: '欧姆表读数 R′ / Ω',
    xTickFormat: (v) => v.toFixed(0), yTickFormat: (v) => v.toFixed(0),
    xMin: 0, xMax: 20000, yMin: 0, yMax: 20000, color: 'cyan',
  }),
  oErr: new MiniChart($('[data-chart="oErr"]'), {
    xLabel: 'R / Ω', yLabel: 'δ / %',
    xTickFormat: (v) => v.toFixed(0), yTickFormat: (v) => v.toFixed(0),
    xMin: 0, xMax: 20000, yMin: -10, yMax: 10, color: 'rose',
  }),
};

// ═══════════════════════════════════════════ 状态栏 / HUD
function setStatus(text, kind = 'ok') {
  const chip = $('[data-status]');
  $('[data-status-text]').textContent = text;
  chip.classList.toggle('is-busy', kind === 'busy');
  chip.classList.toggle('is-off', kind === 'off');
}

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

// ═══════════════════════════════════════════ 显示量化
// displayedCurrent / displayedVoltage 由引擎提供（见 core/circuit.js），
// 保证「屏上显示的」和「程序里比较的」是同一个量化结果。
const quant01 = (v) => Math.round(v * 10) / 10;
const ohmText = (R, d = 1) => (isFinite(R) ? `${R.toFixed(d)} Ω` : '∞');
const ohmK = (R) => (R >= 1000 ? `${(R / 1000).toFixed(2)} kΩ` : `${R.toFixed(1)} Ω`);
/** 数字表分辨力 0.1 μA，μA 读数一律 1 位小数 */
const uA = (v) => (isFinite(v) ? v.toFixed(1) : '—');

// ═══════════════════════════════════════════ 替代法测定结果
/**
 * 「测定结果」这个框必须**每帧**跟着状态走，不能只在自动流程里写一次。
 * 手动做实验的学生走的是：K 接表头 → 点按钮记录 I₀ → 把 K 扳到 R₀ →
 * 一位一位拨旋钮直到指针回到原处。全程不会碰「自动替代测量」，
 * 早期版本里这个框就一直是「—」，做到完全对上也不出数。
 * @param {{R0:number,I0:number|null,dI:number|null,matched:boolean,branch:string}} o
 */
function renderSubstResult({ R0, I0, dI, matched, branch }) {
  const box = $('[data-result-box="rg"]');
  const val = $('[data-result="rg"]');
  const sub = $('[data-result="rg-sub"]');
  const fit = $('[data-fit="subst"]');
  if (!val || !sub) return;

  const err = ((R0 - RG_TRUE) / RG_TRUE) * 100;
  let value = '—';
  let valueHTML = '—';
  let note;

  if (I0 == null) {
    note = '尚未测定：先把开关 K 扳到「接表头 G」，记录 I₀';
  } else if (branch !== 'box') {
    note = `I₀ = ${uA(I0 * 1e6)} μA 已记录，把开关 K 扳到「接电阻箱 R₀」开始替代`;
  } else if (matched) {
    value = `${R0.toFixed(1)} Ω`;
    valueHTML = `${R0.toFixed(1)}<small>Ω</small>`;
    note = `替代成功　真值 ${RG_TRUE} Ω　相对误差 ${err.toFixed(4)} %`;
  } else {
    value = `${R0.toFixed(1)} Ω`;
    valueHTML = `${R0.toFixed(1)}<small>Ω</small>`;
    note = `读数与 I₀ 相差 ${dI >= 0 ? '+' : ''}${dI.toFixed(1)} μA，继续微调旋钮`;
  }

  val.innerHTML = valueHTML;
  val.classList.toggle('is-tentative', I0 != null && branch === 'box' && !matched);
  box?.classList.toggle('is-done', matched);
  sub.textContent = note;

  // 同一份状态也喂给「测量」页的说明行，避免两处说法打架
  if (fit) {
    if (I0 == null) {
      fit.innerHTML = '<span>尚未记录 I₀：开关 K 扳到「接表头 G」，点「📌 记录接表头时的电流 I₀」</span>';
    } else {
      const rHead = substitutionState({ E: state.E, R1: state.R1, Rg: RG_TRUE, R0: 0, branch: 'head' });
      const head = `接表头时 I₀ = <b>${uA(I0 * 1e6)} μA</b>（指针 ${rHead.divRead.toFixed(1)} 格）`;
      if (branch !== 'box') {
        fit.innerHTML = `${head}<br><span class="bad">把开关 K 扳到「接电阻箱 R₀」，再拨 R₀ 使读数回到 I₀</span>`;
      } else {
        const Istd = displayedCurrent(
          substitutionState({ E: state.E, R1: state.R1, Rg: RG_TRUE, R0: R0, branch: 'box' }).I,
        );
        fit.innerHTML =
          `${head}　当前 I = <b>${uA(Istd * 1e6)} μA</b>　`
          + `ΔI = <b class="${matched ? 'ok' : 'bad'}">${dI >= 0 ? '+' : ''}${dI.toFixed(1)} μA</b><br>`
          + `<span class="${matched ? 'ok' : 'bad'}">${matched ? '标准表读数完全一致 → 替代成功' : '读数仍有差别，继续调整 R₀'}</span>`
          + (matched
            ? `<br>表头内阻 <b>R_g = R₀ = ${value}</b>　真值 ${RG_TRUE} Ω，相对误差 <b>${err.toFixed(4)}%</b>`
            : '');
      }
    }
  }
}


// ═══════════════════════════════════════════ 各实验的计算
// ───────────────────────────── ① 替代法
function computeSubst() {
  const r = substitutionState({
    E: state.E, R1: state.R1, Rg: RG_TRUE, R0: state.R0, branch: state.branch,
  });
  const dc = fmtCurrent(r.I);
  const Istd = displayedCurrent(r.I);   // 标准表屏上真正显示出来的电流
  const I0 = rec.subst.I0;
  // ΔI 取两块读数之差：I₀ 是记录下来的显示值，所以 I 也必须先量化到屏上
  const dI = I0 == null ? null : (Istd - I0) * 1e6;   // μA
  const matched = I0 != null && r.branch === 'box' && Istd === I0;

  return {
    bench: {
      E: state.E,
      galvMode: 'head',
      galvDiv: r.div,
      digi: {
        title: '标准电流表', symbol: 'A',
        readout: dc.v, unit: dc.u,
        foot: 'DC · 自动量程 · 分辨力 0.1 μA',
      },
      box1: { title: RB_TITLE.R1, R: state.R1 },
      box2: { title: RB_TITLE.R0, R: state.R0 },
      swLabel: {
        title: '双掷开关 K',
        sub: r.branch === 'head' ? '① 接表头 G' : '② 接电阻箱 R₀',
      },
      swPos: r.branch === 'head' ? 0 : 1,
      flow: clamp(r.I / IG, 0, 1.2),
    },
    sch: {
      exp: 'subst', cur: clamp(r.I / IG, 0, 1),
      E: state.E, R1: state.R1, R0: state.R0, branch: r.branch, div: r.div,
      digiValue: dc.v, digiUnit: dc.u,
    },
    hud: [
      { label: '电源输出 E', value: state.E.toFixed(3), unit: 'V', cls: 'amber' },
      { label: '限流电阻 R₁', value: ohmK(state.R1) },
      { label: '开关 K', value: r.branch === 'head' ? '接表头' : '接电阻箱', cls: 'violet' },
      { label: '表头指针', value: r.divRead.toFixed(1), unit: '格', cls: 'mint' },
      { label: '标准电流表', value: dc.v, unit: dc.u, cls: 'accent' },
      I0 == null
        ? { label: '记录 I₀', value: '未记录', cls: 'rose' }
        : { label: '与 I₀ 偏差 ΔI', value: `${dI >= 0 ? '+' : ''}${dI.toFixed(1)}`, unit: 'μA', cls: matched ? 'mint' : 'rose' },
    ],
    tag: matched
      ? `替代完成　R_g = R₀ = ${ohmText(state.R0)}`
      : `${r.branch === 'head' ? 'K→表头' : 'K→R₀'}　I = ${dc.v} ${dc.u}`,
    data: () => {
      setT('s-E', state.E.toFixed(4));
      setT('s-R1', ohmText(state.R1));
      setT('s-branch', r.branch === 'head' ? '接表头 G' : '接电阻箱 R₀');
      setT('s-div', r.divRead.toFixed(1));
      setT('s-I', `${dc.v} ${dc.u}`);
      setT('s-Ux', `${(r.Ux * 1e3).toFixed(3)} mV`);
      setT('s-I0', I0 == null ? '—' : `${uA(I0 * 1e6)} μA`);
      setT('s-dI', dI == null ? '—' : `${dI >= 0 ? '+' : ''}${dI.toFixed(1)}`);
      setT('s-rg', r.branch === 'box' ? ohmText(state.R0) : '—');
      setT('s-rgerr', matched ? (((state.R0 - RG_TRUE) / RG_TRUE) * 100).toFixed(4) : '—');
      const el = $('[data-t="s-state"]');
      if (el) {
        el.textContent = matched ? '电流已恢复 → 替代完成 ✓'
          : (I0 == null ? '请先记录 I₀' : (r.branch === 'box' ? '继续调整 R₀' : '开关接表头中'));
        el.parentElement.parentElement.classList.toggle('emph', matched);
      }
      renderSubstResult({ R0: state.R0, I0, dI, matched, branch: r.branch });
    },
  };
}

// ───────────────────────────── ② 改装电流表
function computeAmmeter() {
  const a = ammeterState({ E: state.E, R1: state.R1, Rp: state.Rp, Rg: RG_TRUE });
  const dc = fmtCurrent(a.I);
  const RpIdeal = shuntResistor(RG_TRUE, IA_RANGE);
  const Rfs = ammeterFullScale(state.Rp, RG_TRUE);
  const d = fmtOhm(state.Rp);

  return {
    bench: {
      E: state.E,
      galvMode: 'mA',
      galvDiv: a.div,
      digi: { title: '标准电流表', symbol: 'A', readout: dc.v, unit: dc.u, foot: 'DC · 自动量程 · 分辨力 0.1 μA' },
      box1: { title: RB_TITLE.R1, R: state.R1 },
      box2: { title: RB_TITLE.Rp, R: state.Rp },
      swLabel: { title: '开关 K', sub: '闭合' },
      swPos: 0,
      flow: clamp(a.I / IA_RANGE, 0, 1.2),
    },
    sch: {
      exp: 'ammeter', cur: clamp(a.I / (Rfs || 1), 0, 1),
      E: state.E, R1: state.R1, Rp: state.Rp, div: a.div,
      digiValue: dc.v, digiUnit: dc.u,
    },
    hud: [
      { label: '电源输出 E', value: state.E.toFixed(3), unit: 'V', cls: 'amber' },
      { label: '分流电阻 R_p', value: ohmK(state.Rp) },
      { label: '表头电流 I_g', value: (a.Ihead * 1e6).toFixed(2), unit: 'μA', cls: 'mint' },
      { label: '表头指针', value: a.divRead.toFixed(1), unit: '格', cls: 'violet' },
      { label: '标准表 I', value: dc.v, unit: dc.u, cls: 'accent' },
      { label: '相对满度误差 δ', value: a.errFull.toFixed(3), unit: '%', cls: Math.abs(a.errFull) < 0.15 ? 'mint' : 'rose' },
    ],
    tag: `I = ${dc.v} ${dc.u}　指针 ${a.divRead.toFixed(1)} 格`,
    data: () => {
      setT('a-E', state.E.toFixed(4));
      setT('a-Rp', ohmText(state.Rp));
      setT('a-RpIdeal', ohmText(RpIdeal));
      setT('a-Rpar', ohmText(a.Rpar));
      setT('a-Rtot', ohmText(state.R1 + a.Rpar));
      setT('a-Ihead', `${(a.Ihead * 1e6).toFixed(3)} μA`);
      setT('a-Istd', `${dc.v} ${dc.u}`);
      setT('a-div', a.divRead.toFixed(1));
      setT('a-reading', `${(a.reading * 1e3).toFixed(3)} mA`);
      setT('a-fs', `${(Rfs * 1e3).toFixed(5)} mA`);
      setT('a-err', a.errFull.toFixed(4));
      const el = $('[data-t="a-note"]');
      if (el) {
        el.textContent = a.over ? '表头过载！增大 R_p'
          : (Math.abs(state.Rp - RpIdeal) < 0.05 ? 'R_p 已按理论值设定 ✓' : `与理论值相差 ${(state.Rp - RpIdeal).toFixed(1)} Ω`);
        el.parentElement.parentElement.classList.toggle('warnrow', a.over);
      }
    },
  };
}

// ───────────────────────────── ③ 改装电压表
function computeVoltmeter() {
  const v = voltmeterState({ E: state.E, Rm: state.Rm, Rg: RG_TRUE });
  const dc = fmtVoltage(v.U);
  const RmIdeal = multiplierResistor(RG_TRUE, VV_RANGE);
  const Ufs = voltmeterFullScale(state.Rm, RG_TRUE);

  return {
    bench: {
      E: state.E,
      galvMode: 'V',
      galvDiv: v.div,
      digi: { title: '标准电压表', symbol: 'V', readout: dc.v, unit: dc.u, foot: 'DC · 输入阻抗 10 MΩ · 5½ 位' },
      box1: { title: RB_TITLE.Rm, R: state.Rm },
      box2: { title: RB_TITLE.Rp, R: 0 },
      swLabel: { title: '开关 K', sub: '闭合' },
      swPos: 0,
      flow: clamp(v.Ihead / IG, 0, 1.2),
    },
    sch: {
      exp: 'voltmeter', cur: clamp(v.Ihead / IG, 0, 1),
      E: state.E, Rm: state.Rm, div: v.div,
      digiValue: dc.v, digiUnit: dc.u,
    },
    hud: [
      { label: '电源输出 E', value: state.E.toFixed(3), unit: 'V', cls: 'amber' },
      { label: '倍率电阻 R_m', value: ohmK(state.Rm) },
      { label: '表头电流 I_g', value: (v.Ihead * 1e6).toFixed(2), unit: 'μA', cls: 'mint' },
      { label: '表头指针', value: v.divRead.toFixed(1), unit: '格', cls: 'violet' },
      { label: '标准表 U', value: dc.v, unit: dc.u, cls: 'accent' },
      { label: '相对满度误差 δ', value: v.errFull.toFixed(3), unit: '%', cls: Math.abs(v.errFull) < 0.15 ? 'mint' : 'rose' },
    ],
    tag: `U = ${dc.v} ${dc.u}　指针 ${v.divRead.toFixed(1)} 格`,
    data: () => {
      setT('v-E', state.E.toFixed(5));
      setT('v-Rm', ohmText(state.Rm));
      setT('v-RmIdeal', ohmText(RmIdeal));
      setT('v-Rin', ohmText(v.Rin));
      setT('v-Ihead', `${(v.Ihead * 1e6).toFixed(3)} μA`);
      setT('v-Ustd', `${dc.v} ${dc.u}`);
      setT('v-div', v.divRead.toFixed(1));
      setT('v-reading', `${v.reading.toFixed(4)} V`);
      setT('v-fs', `${Ufs.toFixed(5)} V`);
      setT('v-err', v.errFull.toFixed(4));
      const el = $('[data-t="v-note"]');
      if (el) {
        el.textContent = v.over ? '表头过载！增大 R_m'
          : (Math.abs(state.Rm - RmIdeal) < 0.05 ? 'R_m 已按理论值设定 ✓' : `与理论值相差 ${(state.Rm - RmIdeal).toFixed(1)} Ω`);
        el.parentElement.parentElement.classList.toggle('warnrow', v.over);
      }
    },
  };
}

// ───────────────────────────── ④ 欧姆表
function computeOhmmeter() {
  const shorted = state.swPos === 0;
  const o = ohmmeterState({ E: state.E, Rz: state.Rz, Rg: RG_TRUE, Rx: state.Rx, shorted });
  const RzIdeal = ohmmeterZeroResistor(state.E, RG_TRUE);
  const zeroed = shorted && Math.abs(o.div - 100) < 0.06;
  const Rmeas = o.reading;
  const err = shorted ? NaN : ohmmeterError(Rmeas, state.Rx);

  return {
    bench: {
      E: state.E,
      galvMode: 'ohm',
      galvDiv: o.div,
      digi: { title: '标准电流表', symbol: 'A', readout: fmtCurrent(o.I).v, unit: fmtCurrent(o.I).u, foot: '' },
      box1: { title: RB_TITLE.Rz, R: state.Rz },
      box2: { title: RB_TITLE.Rx, R: state.Rx },
      swLabel: {
        title: '测量端子', sub: shorted ? '① 短接（调零）' : '② 接待测 R_x',
      },
      swPos: state.swPos,
      flow: clamp(o.I / IG, 0, 1.2),
    },
    sch: {
      exp: 'ohmmeter', cur: clamp(o.I / IG, 0, 1),
      E: state.E, Rz: state.Rz, Rx: state.Rx, div: o.div, shorted,
      digiValue: fmtCurrent(o.I).v, digiUnit: fmtCurrent(o.I).u,
    },
    hud: [
      { label: '电源输出 E', value: state.E.toFixed(3), unit: 'V', cls: 'amber' },
      { label: '调零电阻 R_z', value: ohmK(state.Rz) },
      { label: '欧姆表内阻 R内', value: ohmK(o.Rint), cls: 'violet' },
      { label: '表头指针', value: o.divRead.toFixed(1), unit: '格', cls: 'mint' },
      {
        label: shorted ? '短接状态' : '欧姆表读数',
        value: shorted ? (zeroed ? '满偏 ✓' : `${o.divRead.toFixed(1)} 格`) : (isFinite(Rmeas) ? ohmK(Rmeas) : '∞'),
        cls: shorted ? (zeroed ? 'mint' : 'rose') : 'accent',
      },
      {
        label: shorted ? '是否已调零' : '与标准值之差',
        value: shorted ? (zeroed ? '已调零' : '未调零')
          : (isFinite(err) ? `${err >= 0 ? '+' : ''}${err.toFixed(2)} %` : '—'),
        cls: shorted ? (zeroed ? 'mint' : 'rose') : (Math.abs(err) < 2 ? 'mint' : 'rose'),
      },
    ],
    tag: shorted ? '端子短接 · 调零' : `R_x = ${ohmK(state.Rx)}　读数 ${isFinite(Rmeas) ? ohmK(Rmeas) : '∞'}`,
    data: () => {
      setT('o-E', state.E.toFixed(4));
      setT('o-Rz', ohmText(state.Rz));
      setT('o-RzIdeal', ohmText(RzIdeal));
      setT('o-Rint', ohmText(o.Rint));
      setT('o-mid', ohmText(R_MID0));
      setT('o-state', shorted ? '短接（调零）' : '接待测 R_x');
      setT('o-div', o.divRead.toFixed(1));
      setT('o-Rx', shorted ? '0 Ω（短接）' : ohmText(state.Rx));
      setT('o-read', shorted ? '0 Ω（满偏）' : (isFinite(Rmeas) ? ohmText(Rmeas, 0) : '∞'));
      setT('o-err', shorted ? '—' : (isFinite(err) ? err.toFixed(3) : '—'));
      const el = $('[data-t="o-note"]');
      if (el) {
        if (shorted) {
          el.textContent = zeroed ? '指针正好压在 0 Ω 刻线上 ✓'
            : (o.div > 100 ? '指针越界：调小 R_z' : '指针未到满偏：调大 R_z');
        } else {
          el.textContent = Math.abs(o.Rint - R_MID0) < 1
            ? '内阻 = 中值电阻，刻度正确'
            : `内阻偏离中值电阻 ${(o.Rint - R_MID0).toFixed(0)} Ω → 读数失准`;
        }
        el.parentElement.parentElement.classList.toggle('warnrow', shorted ? !zeroed : false);
      }
    },
  };
}

// ═══════════════════════════════════════════ 统一刷新
function recompute() {
  let spec;
  if (state.exp === 'subst') spec = computeSubst();
  else if (state.exp === 'ammeter') spec = computeAmmeter();
  else if (state.exp === 'voltmeter') spec = computeVoltmeter();
  else spec = computeOhmmeter();

  bench.update(spec.bench);
  renderHud(spec.hud);
  $('[data-hud-tag]').textContent = EXP_META[state.exp].title;
  $('[data-hud-state]').textContent = spec.tag;
  $('[data-galv-badge]').textContent = EXP_META[state.exp].galv;

  spec.data?.();
  updateControlLabels();
  drawSchematic(schCtx, schCanvas.width, schCanvas.height, spec.sch);
}

function resizeSchematic() {
  const r = schCanvas.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  schCanvas.width = Math.round(r.width * dpr);
  schCanvas.height = Math.round(r.height * dpr);
  recompute();
}

// ═══════════════════════════════════════════ 控件同步
function updateControlLabels() {
  $('[data-val="E"]').textContent = state.E.toFixed(3);
  for (const key of Object.keys(RB_TITLE)) {
    // 同参数可能有多个挂载点（R₁ 同时属于实验 1、2），全部同步
    $$(`[data-rval="${key}"]`).forEach((inp) => {
      if (document.activeElement !== inp) inp.value = state[key].toFixed(1);
    });
    const digits = rboxDigits(state[key]);
    digits.forEach((d, i) => {
      $$(`[data-rdigit="${key}:${i}"]`).forEach((el) => { el.textContent = String(d); });
    });
  }
}

function syncE() {
  const el = $('[data-slider="E"]');
  if (el) el.value = state.E;
}

// ═══════════════════════════════════════════ 电阻箱控件
function buildRBoxes() {
  // 同一个参数可能在多个子实验面板里各有一个挂载点（如 R₁ 出现在实验 1 与实验 2），
  // 必须全部构建 —— 因此这里用 $$ 而非 $。
  for (const key of Object.keys(RB_TITLE)) {
    $$(`[data-rbox="${key}"]`).forEach((host) => {
      if (host.dataset.built === '1') return;
      host.dataset.built = '1';
      host.classList.add('rbox');
      host.innerHTML = `
      <div class="rbox-head">
        <span class="rt">${RB_TITLE[key]}</span>
        <span class="rv">
          <input type="number" step="0.1" min="0" max="${RBOX_MAX}"
                 data-rval="${key}" value="${state[key].toFixed(1)}" />
          <span class="ru">Ω</span>
        </span>
      </div>
      <div class="dials">
        ${DECADES.map((d, i) => `
          <div class="dial">
            <div class="btns">
              <button data-rstep="${key}" data-dec="${i}" data-dir="1" title="加">▲</button>
              <button data-rstep="${key}" data-dec="${i}" data-dir="-1" title="减">▼</button>
            </div>
            <b data-rdigit="${key}:${i}">0</b>
            <span>${d >= 1000 ? `×${d / 1000}k` : `×${d}`}</span>
          </div>`).join('')}
      </div>`;
    });
  }

  // 数字输入
  $$('[data-rval]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const key = inp.dataset.rval;
      const v = parseFloat(inp.value);
      if (!isFinite(v)) return;
      state[key] = quant01(clamp(v, 0, RBOX_MAX));
      recompute();
    });
    inp.addEventListener('blur', () => { inp.value = state[inp.dataset.rval].toFixed(1); });
  });

  // 逐位旋钮
  $$('[data-rstep]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.rstep;
      const dec = Number(btn.dataset.dec);
      const dir = Number(btn.dataset.dir);
      const digits = rboxDigits(state[key]);
      let d = digits[dec] + dir;
      if (d > 9) d = 0;
      if (d < 0) d = 9;
      digits[dec] = d;
      state[key] = quant01(clamp(rboxValue(digits), 0, RBOX_MAX));
      recompute();
    });
  });
}

// ═══════════════════════════════════════════ 滑杆 / 开关
function bindSliders() {
  const el = $('[data-slider="E"]');
  el.addEventListener('input', () => { state.E = parseFloat(el.value); recompute(); });
}

function bindControls() {
  // 实验 1 双掷开关
  $$('[data-branch]').forEach((b) => b.addEventListener('click', () => {
    state.branch = b.dataset.branch;
    $$('[data-branch]').forEach((x) => x.classList.toggle('is-active', x === b));
    recompute();
  }));

  // 实验 4 测量端子
  $$('[data-swpos]').forEach((b) => b.addEventListener('click', () => {
    state.swPos = Number(b.dataset.swpos);
    $$('[data-swpos]').forEach((x) => x.classList.toggle('is-active', x === b));
    recompute();
  }));

  // 按理论值设定
  $$('[data-fill]').forEach((b) => b.addEventListener('click', () => {
    const what = b.dataset.fill;
    if (what === 'Rp') state.Rp = quant01(shuntResistor(RG_TRUE, IA_RANGE));
    if (what === 'Rm') state.Rm = quant01(multiplierResistor(RG_TRUE, VV_RANGE));
    if (what === 'Rz') state.Rz = quant01(ohmmeterZeroResistor(state.E, RG_TRUE));
    recompute();
    setStatus(`已按理论值设定 ${what === 'Rp' ? 'R_p' : what === 'Rm' ? 'R_m' : 'R_z'}`);
    setTimeout(() => setStatus('系统就绪'), 1200);
  }));

  // 记录 I₀
  $('[data-action="record-i0"]').addEventListener('click', () => {
    if (state.branch !== 'head') {
      setStatus('请先把开关扳到「接表头 G」', 'off');
      setTimeout(() => setStatus('系统就绪'), 1400);
      return;
    }
    const r = substitutionState({ E: state.E, R1: state.R1, Rg: RG_TRUE, R0: state.R0, branch: 'head' });
    rec.subst.I0 = displayedCurrent(r.I);
    recompute();
    setStatus(`已记录 I₀ = ${uA(rec.subst.I0 * 1e6)} μA（标准表分辨力 0.1 μA）`);
  });

  // 表头过载提示
  $$('[data-guard]').forEach((b) => b.addEventListener('click', () => {
    const key = b.dataset.guard;
    if (key === 'R1') state.R1 = quant01(Math.max(0, state.E / 60e-6 - RG_TRUE));
    recompute();
  }));
}

// ═══════════════════════════════════════════ 实验切换
function switchExp(exp, { silent = false } = {}) {
  state.exp = exp;
  $$('.exp-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.exp === exp));
  $$('[data-exp-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.expPane === exp));

  bench.setMode(exp);
  bench.setView('iso');
  setSchFold(false);

  // 同步开关类控件的选中态
  $$('[data-branch]').forEach((x) => x.classList.toggle('is-active', x.dataset.branch === state.branch));
  $$('[data-swpos]').forEach((x) => x.classList.toggle('is-active', Number(x.dataset.swpos) === state.swPos));

  Object.values(charts).forEach((c) => c.clear());
  setupChartRefs(exp);
  $$('[data-fit]').forEach((el) => { el.innerHTML = '<span>当前状态：未开始测量</span>'; });

  recompute();
  if (!silent) {
    setStatus('已切换实验');
    setTimeout(() => setStatus('系统就绪'), 1200);
  }
}

/** 每个实验的参考线（理论曲线） */
function setupChartRefs(exp) {
  if (exp === 'subst') {
    charts.substCurve.setCurve(null);
    charts.substCurve.setHLines([]);
    charts.substCurve.setVLines([]);
  }
  if (exp === 'ammeter') {
    charts.iCalib.setCurve((x) => x, '#ffd166', [5, 4]);
    charts.iErr.setCurve(() => 0, '#53ffc4', [4, 3]);
    charts.iErr.setHLines([]);
  }
  if (exp === 'voltmeter') {
    charts.vCalib.setCurve((x) => x, '#ffd166', [5, 4]);
    charts.vErr.setCurve(() => 0, '#53ffc4', [4, 3]);
  }
  if (exp === 'ohmmeter') {
    charts.oCalib.setCurve((x) => x, '#ffd166', [5, 4]);
    charts.oErr.setCurve(() => 0, '#53ffc4', [4, 3]);
  }
}

// ═══════════════════════════════════════════ 视角 / 显示
/** 折叠/展开画中画的电路原理图（表头特写、电阻箱特写时它正好压住读数窗） */
function setSchFold(on) {
  const box = $('.sch-inset');
  if (!box) return;
  box.classList.toggle('is-folded', on);
  const btn = $('[data-sch-fold]');
  if (btn) btn.textContent = on ? '⌃' : '⌄';
  if (!on) setTimeout(resizeSchematic, 30);   // 展开后画布才有尺寸，需重算分辨率
}

function bindViews() {
  $$('[data-view-btns]').forEach((wrap) => {
    wrap.addEventListener('click', (e) => {
      const b = e.target.closest('[data-view]');
      if (!b) return;
      $$('[data-view]', wrap).forEach((x) => x.classList.toggle('is-active', x === b));
      bench.setView(b.dataset.view);
      setSchFold(b.dataset.view === 'head' || b.dataset.view === 'boxes');
    });
  });
  $('[data-sch-fold]')?.addEventListener('click', () => {
    setSchFold(!$('.sch-inset').classList.contains('is-folded'));
  });
}

function bindToggles() {
  $$('[data-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      btn.classList.toggle('is-on');
      const on = btn.classList.contains('is-on');
      if (btn.dataset.toggle === 'showGrid') {
        state.showGrid = on;
        bench.grid.visible = on;
        bench.floor.visible = on;
      }
    });
  });
}

// ═══════════════════════════════════════════ 自动测量
function bindMeasurements() {
  let busy = false;
  const lock = (on) => {
    busy = on;
    window.__meterBusy = on;
    $$('[data-action^="auto"], [data-action="measure"], [data-action="record-i0"], [data-fill], [data-branch], [data-swpos]')
      .forEach((b) => { b.disabled = on; });
  };

  // ── ① 自动替代
  $('[data-action="auto-subst"]').addEventListener('click', async () => {
    if (busy) return;
    lock(true);

    // 第 0 步：若指针偏离可用区间，先把限流电阻调到合适值
    let I = substitutionState({ E: state.E, R1: state.R1, Rg: RG_TRUE, R0: 0, branch: 'head' }).I;
    if (!(I > 30e-6 && I < 95e-6)) {
      setStatus('第 1 步：调整限流电阻，使指针落在 60~90 格…', 'busy');
      state.R1 = quant01(Math.max(0, state.E / 80e-6 - RG_TRUE));
      recompute();
      await sleep(260);
      I = substitutionState({ E: state.E, R1: state.R1, Rg: RG_TRUE, R0: 0, branch: 'head' }).I;
    }

    // 第 2 步：接表头，记录 I₀
    setStatus('第 2 步：接表头 G，记录回路电流 I₀…', 'busy');
    state.branch = 'head';
    $$('[data-branch]').forEach((x) => x.classList.toggle('is-active', x.dataset.branch === 'head'));
    recompute();
    await sleep(320);
    const I0 = displayedCurrent(I);
    rec.subst.I0 = I0;
    recompute();
    await sleep(220);

    // 第 3 步：改接电阻箱，逐位调到电流恢复 I₀
    setStatus('第 3 步：改接电阻箱 R₀，调到电流恢复 I₀…', 'busy');
    state.branch = 'box';
    $$('[data-branch]').forEach((x) => x.classList.toggle('is-active', x.dataset.branch === 'box'));
    const R0target = quant01(clamp(state.E / I0 - state.R1, 0, RBOX_MAX));
    const from = state.R0;
    const N = 14;
    for (let i = 1; i <= N; i++) {
      state.R0 = quant01(from + (R0target - from) * (i / N));
      recompute();
      await sleep(24);
    }
    state.R0 = R0target;
    recompute();

    const rgMeas = state.R0;
    const errPct = ((rgMeas - RG_TRUE) / RG_TRUE) * 100;

    // 结果框、数据行、说明行统一由 renderSubstResult 输出（上面那次 recompute 已经写过一遍），
    // 这里不再各写一份，避免自动流程与手动流程说法不一致。
    // 注意：标准表只显示到 0.1 μA，替代法能分辨到的 R_g 就只有 R_总 × 0.1μA/I ≈ ±20 Ω，
    // 所以这里测出来的 R_g 与真值差个零点几 % 是正常的 —— 这正是替代法的误差来源。

    // 曲线：I(R₀) 与 I₀ 水平线
    const pts = [];
    const lo = Math.max(0, R0target - 400), hi = R0target + 400;
    for (let i = 0; i <= 48; i++) {
      const R = lo + ((hi - lo) * i) / 48;
      pts.push({ x: R, y: substitutionState({ E: state.E, R1: state.R1, Rg: RG_TRUE, R0: R, branch: 'box' }).I * 1e6 });
    }
    charts.substCurve.setPoints(pts);
    charts.substCurve.setHLines([{ y: I0 * 1e6, color: 'mint', label: `I₀ = ${uA(I0 * 1e6)} μA` }]);
    charts.substCurve.setVLines([{ x: R0target, color: 'amber', label: `R₀ = ${R0target.toFixed(1)} Ω` }]);

    lock(false);
    setStatus(`替代完成 · R_g = ${ohmText(rgMeas)}（误差 ${errPct.toFixed(3)}%）`);
  });

  // ── ② 电流表校准
  $('[data-action="auto-ammeter"]').addEventListener('click', async () => {
    if (busy) return;
    lock(true);
    setStatus('正在从零缓慢升高电压，逐点读取标准表…', 'busy');

    const Rg = RG_TRUE;
    const Rpar = (state.Rp * Rg) / (state.Rp + Rg);
    const Emax = IA_RANGE * (state.R1 + Rpar);
    const pts = [];
    const N = 10;

    for (let i = 1; i <= N; i++) {
      state.E = (Emax * i) / N;
      syncE();
      recompute();
      await sleep(70);

      const a = ammeterState({ E: state.E, R1: state.R1, Rp: state.Rp, Rg });
      pts.push({
        I: a.I * 1e3, reading: a.reading * 1e3, err: a.errFull,
        over: a.div > 100.4, div: a.div,
      });
      charts.iCalib.setPoints(pts.map((p) => ({ x: p.I, y: p.reading })));
      charts.iErr.setPoints(pts.map((p) => ({ x: p.I, y: p.err })));
    }

    const valid = pts.filter((p) => !p.over);
    const dmax = valid.length ? Math.max(...valid.map((p) => Math.abs(p.err))) : NaN;
    const overAll = pts.some((p) => p.over);
    rec.ammeter = { pts, dmax };

    // 残差表
    $('[data-i-table]').innerHTML = pts.map((p) => `
      <tr${Math.abs(p.err) === dmax ? ' class="is-current"' : ''}>
        <td>${p.I.toFixed(3)}</td>
        <td><b>${p.reading.toFixed(3)}</b></td>
        <td><b>${(p.reading - p.I).toFixed(3)}</b></td>
        <td><b>${p.err.toFixed(3)}</b></td>
        <td>${p.div.toFixed(1)}</td>
      </tr>`).join('');

    $('[data-fit="ammeter"]').innerHTML =
      `改装表满偏量程（由 R_p 决定）= <b>${(ammeterFullScale(state.Rp, Rg) * 1e3).toFixed(5)} mA</b><br>
       最大相对满度误差 <b>|δ|max = ${isFinite(dmax) ? dmax.toFixed(4) : '—'} %</b>
       <span class="${dmax < 0.5 ? 'ok' : 'bad'}">（${dmax < 0.5 ? '优于 0.5 级表 ✓' : '超过 0.5 级，需重调 R_p'}）</span>
       ${overAll ? '<br><span class="bad">存在超量程点，已剔除</span>' : ''}<br>
       理论分流电阻 <b>${ohmText(shuntResistor(Rg, IA_RANGE))}</b>，当前设定 <b>${ohmText(state.Rp)}</b>`;

    lock(false);
    setStatus(`校准完成 · |δ|max = ${isFinite(dmax) ? dmax.toFixed(4) : '—'} %`);
  });

  // ── ③ 电压表校准
  $('[data-action="auto-voltmeter"]').addEventListener('click', async () => {
    if (busy) return;
    lock(true);
    setStatus('正在从零缓慢升高电压，逐点读取标准表…', 'busy');

    const pts = [];
    const N = 10;
    for (let i = 1; i <= N; i++) {
      state.E = (VV_RANGE * i) / N;
      syncE();
      recompute();
      await sleep(70);

      const v = voltmeterState({ E: state.E, Rm: state.Rm, Rg: RG_TRUE });
      pts.push({ U: v.U, reading: v.reading, err: v.errFull, over: v.div > 100.4, div: v.div });
      charts.vCalib.setPoints(pts.map((p) => ({ x: p.U, y: p.reading })));
      charts.vErr.setPoints(pts.map((p) => ({ x: p.U, y: p.err })));
    }

    const valid = pts.filter((p) => !p.over);
    const dmax = valid.length ? Math.max(...valid.map((p) => Math.abs(p.err))) : NaN;
    const overAll = pts.some((p) => p.over);
    rec.voltmeter = { pts, dmax };

    $('[data-v-table]').innerHTML = pts.map((p) => `
      <tr${Math.abs(p.err) === dmax ? ' class="is-current"' : ''}>
        <td>${p.U.toFixed(3)}</td>
        <td><b>${p.reading.toFixed(3)}</b></td>
        <td><b>${(p.reading - p.U).toFixed(3)}</b></td>
        <td><b>${p.err.toFixed(3)}</b></td>
        <td>${p.div.toFixed(1)}</td>
      </tr>`).join('');

    $('[data-fit="voltmeter"]').innerHTML =
      `改装表满偏量程（由 R_m 决定）= <b>${voltmeterFullScale(state.Rm, RG_TRUE).toFixed(5)} V</b><br>
       最大相对满度误差 <b>|δ|max = ${isFinite(dmax) ? dmax.toFixed(4) : '—'} %</b>
       <span class="${dmax < 0.5 ? 'ok' : 'bad'}">（${dmax < 0.5 ? '优于 0.5 级表 ✓' : '超过 0.5 级，需重调 R_m'}）</span>
       ${overAll ? '<br><span class="bad">存在超量程点，已剔除</span>' : ''}<br>
       理论倍率电阻 <b>${ohmText(multiplierResistor(RG_TRUE, VV_RANGE))}</b>，当前设定 <b>${ohmText(state.Rm)}</b>`;

    lock(false);
    setStatus(`校准完成 · |δ|max = ${isFinite(dmax) ? dmax.toFixed(4) : '—'} %`);
  });

  // ── ④ 欧姆表：调零
  $('[data-action="ohm-zero"]').addEventListener('click', async () => {
    if (busy) return;
    lock(true);
    setStatus('把测量端子短接，转动调零电阻使指针满偏…', 'busy');

    state.swPos = 0;
    $$('[data-swpos]').forEach((x) => x.classList.toggle('is-active', Number(x.dataset.swpos) === 0));
    state.Rz = quant01(Math.max(0, state.Rz - 400));
    recompute();
    await sleep(200);

    const target = quant01(ohmmeterZeroResistor(state.E, RG_TRUE));
    const from = state.Rz;
    for (let i = 1; i <= 16; i++) {
      state.Rz = quant01(from + (target - from) * (i / 16));
      recompute();
      await sleep(22);
    }
    state.Rz = target;
    recompute();
    const o = ohmmeterState({ E: state.E, Rz: state.Rz, Rg: RG_TRUE, Rx: 0, shorted: true });
    rec.ohmmeter.zeroed = Math.abs(o.div - 100) < 0.06;

    $('[data-fit="ohmmeter"]').innerHTML =
      `短接时回路总电阻 <b>R_z + R_g = ${ohmText(o.Rint)}</b>（应等于 E/I_g = ${ohmText(R_MID0)}）<br>
       指针位置 <b>${o.div.toFixed(2)} 格</b>　
       <span class="${rec.ohmmeter.zeroed ? 'ok' : 'bad'}">${rec.ohmmeter.zeroed ? '正好压在 0 Ω 刻线上 → 调零完成 ✓' : '未到满偏，继续调'}</span><br>
       调零电阻 <b>R_z = ${ohmText(state.Rz)}</b>`;

    lock(false);
    setStatus(`调零完成 · R_z = ${ohmText(state.Rz)}`);
  });

  // ── ④ 欧姆表：刻度标定
  $('[data-action="auto-ohm"]').addEventListener('click', async () => {
    if (busy) return;
    lock(true);
    setStatus('依次接入标准电阻，读取欧姆表刻度…', 'busy');

    state.swPos = 1;
    $$('[data-swpos]').forEach((x) => x.classList.toggle('is-active', Number(x.dataset.swpos) === 1));

    const list = [200, 500, 1000, 2000, 3000, 5000, 7000, 10000, 15000, 20000, 30000, 50000];
    const rows = [];
    for (const Rx of list) {
      state.Rx = Rx;
      recompute();
      await sleep(52);
      const o = ohmmeterState({ E: state.E, Rz: state.Rz, Rg: RG_TRUE, Rx, shorted: false });
      const reading = isFinite(o.reading) ? Math.min(o.reading, 2e5) : 2e5;
      rows.push({ Rx, div: o.divRead, reading, err: ohmmeterError(o.reading, Rx) });
      charts.oCalib.setPoints(rows.map((p) => ({ x: p.Rx, y: p.reading })));
      charts.oErr.setPoints(rows.map((p) => ({ x: p.Rx, y: Math.max(-30, Math.min(30, p.err)) })));
    }
    rec.ohmmeter.list = rows;

    $('[data-o-table]').innerHTML = rows.map((p) => `
      <tr>
        <td>${p.Rx >= 1000 ? (p.Rx / 1000).toFixed(0) + 'k' : p.Rx}</td>
        <td><b>${p.div.toFixed(1)}</b></td>
        <td><b>${isFinite(p.reading) ? (p.reading >= 1000 ? (p.reading / 1000).toFixed(2) + 'k' : p.reading.toFixed(0)) : '∞'}</b></td>
        <td><b>${isFinite(p.err) ? p.err.toFixed(1) : '—'}</b></td>
      </tr>`).join('');

    const Rint = state.Rz + RG_TRUE;
    const offMid = Rint - R_MID0;                      // 内阻偏离印制刻度所用的中值电阻
    const emax = Math.max(...rows.filter((p) => isFinite(p.err)).map((p) => Math.abs(p.err)));
    const midOk = Math.abs(offMid) < 1;                // 调零到位 → 内阻 = 中值电阻
    // 判据看"内阻是否等于中值电阻"，而不是看 |δ|max —— 刻度正确时两端仍有可观的读数分辨误差
    $('[data-fit="ohmmeter"]').innerHTML =
      `欧姆表内阻 <b>R_内 = ${ohmText(Rint)}</b>（印制刻度所用中值电阻 ${ohmText(R_MID0)}，偏差 ${offMid.toFixed(0)} Ω）<br>
       最大相对误差 <b>|δ|max = ${emax.toFixed(2)} %</b>
       <span class="${midOk ? 'ok' : 'bad'}">（${midOk ? '内阻 = 中值电阻，刻度正确 ✓' : '内阻≠中值电阻，刻度整体偏移，请重新短接调零'}）</span><br>
       欧姆刻度是<b>反向、非线性</b>的：中值附近读数最准，越靠两端（0 Ω / ∞）同样一格代表的电阻变化越大，读数误差越大。`;

    lock(false);
    setStatus(`刻度标定完成 · |δ|max = ${emax.toFixed(2)} %`);
  });

  // 清空
  $$('[data-action="clear-measure"]').forEach((b) => b.addEventListener('click', () => {
    if (busy) return;
    Object.values(charts).forEach((c) => c.clear());
    setupChartRefs(state.exp);
    $$('[data-fit]').forEach((el) => { el.innerHTML = '<span>当前状态：未开始测量</span>'; });
    $('[data-result="rg"]').textContent = '—';
    $('[data-result="rg-sub"]').textContent = '尚未测定';
    rec.subst.I0 = null;
    ['s-rg', 's-rgerr'].forEach((k) => setT(k, '—'));
    ['data-i-table', 'data-v-table', 'data-o-table'].forEach((sel) => {
      const el = $(`[${sel}]`); if (el) el.innerHTML = '';
    });
    recompute();
    setStatus('系统就绪');
  }));
}

// ═══════════════════════════════════════════ 实验切换 / Tab / 弹窗 / 重置
function bindMisc() {
  // 顶栏四个子实验按钮（原来只认 ?exp= 参数，按钮是死的）
  $$('.exp-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.exp === state.exp) return;
      switchExp(btn.dataset.exp);
    });
  });

  $$('.tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      $$('.tab').forEach((t) => t.classList.toggle('is-active', t === tab));
      $$('.tab-pane').forEach((p) => p.classList.toggle('is-active', p.dataset.pane === tab.dataset.tab));
      requestAnimationFrame(() => Object.values(charts).forEach((c) => c.refresh()));
    });
  });

  const modal = $('[data-modal]');
  $('[data-toggle-help]').addEventListener('click', () => { modal.hidden = false; });
  $('[data-close-modal]').addEventListener('click', () => { modal.hidden = true; });
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.hidden = true; });

  $('[data-action="reset"]').addEventListener('click', () => {
    Object.assign(state, {
      E: DEFAULTS.E, R1: DEFAULTS.R1, R0: DEFAULTS.R0, Rp: DEFAULTS.Rp,
      Rm: DEFAULTS.Rm, Rz: DEFAULTS.Rz, Rx: DEFAULTS.Rx,
      branch: DEFAULTS.branch, swPos: DEFAULTS.swPos,
    });
    rec.subst.I0 = null;
    rec.ammeter = { pts: null, dmax: null };
    rec.voltmeter = { pts: null, dmax: null };
    rec.ohmmeter = { list: null, zeroed: false };
    Object.values(charts).forEach((c) => c.clear());
    setupChartRefs(state.exp);
    $$('[data-fit]').forEach((el) => { el.innerHTML = '<span>当前状态：未开始测量</span>'; });
    $$('[data-branch]').forEach((x) => x.classList.toggle('is-active', x.dataset.branch === state.branch));
    $$('[data-swpos]').forEach((x) => x.classList.toggle('is-active', Number(x.dataset.swpos) === state.swPos));
    syncE();
    recompute();
    setStatus('已恢复默认参数');
    setTimeout(() => setStatus('系统就绪'), 1300);
  });

  window.addEventListener('keydown', (e) => {
    if (e.target.matches('input, textarea')) return;
    if (e.code === 'Space') {
      e.preventDefault();
      bench.paused = !bench.paused;
      setStatus(bench.paused ? '动画已暂停' : '系统就绪', bench.paused ? 'off' : 'ok');
    }
  });

  window.addEventListener('resize', () => {
    resizeSchematic();
    bench.resize();
  });
}

// ═══════════════════════════════════════════ 启动
// ═══════════════════════════════════════════ 主题（深色 / 浅色）
/**
 * 默认深色（本系列统一的"暗室 + 发光仪表"风）。浅色只改**环境**：
 * 页面 DOM（CSS 变量）、图表与电路图的墨色、台面 / 地面 / 网格、曝光与灯光。
 *
 * ⚠ 仪器面板（`ui/instrument.js` 画的表盘旋钮）**故意不跟主题** ——
 *   那是仪器自带的显示屏与印刷面板，开灯不会把暗底表盘刷白。
 */
function applyTheme(name, { persist = true } = {}) {
  const n = name === 'light' ? 'light' : 'dark';
  applyTokens(n);                       // 就地改写 theme.chart / diagram / scene
  document.documentElement.dataset.theme = n;
  if (persist) saveTheme(n);
  if (bench && bench.applyTheme) bench.applyTheme(n);
  syncThemeBtn(n);
  recompute();                          // 图表 / 电路图 / 读数全部按新墨色重画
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

function boot() {
  buildRBoxes();
  bindSliders();
  bindControls();
  bindViews();
  bindToggles();
  bindMeasurements();
  bindMisc();
  bindTheme();

  applyTheme(savedTheme(), { persist: false });   // 上次选的主题（默认深色）
  syncE();
  recompute();
  setTimeout(() => { bench.resize(); resizeSchematic(); }, 60);

  const params = new URLSearchParams(location.search);
  const want = params.get('exp');
  // 无论有没有 ?exp 参数都必须走一遍 switchExp —— 它负责 setMode + setView，
  // 否则直接打开首页时相机会停在原点，看到的是一片黑。
  switchExp(want && EXP_META[want] ? want : state.exp, { silent: !want });

  const modal = $('[data-modal]');
  if (params.has('skipintro')) {
    modal.hidden = true;
  } else if (!sessionStorage.getItem('meter-lab-seen')) {
    modal.hidden = false;
    sessionStorage.setItem('meter-lab-seen', '1');
  } else {
    modal.hidden = true;
  }
}

boot();

// 暴露给自动化验证
window.__meter = {
  state, bench, charts, rec, recompute, switchExp, applyTheme, theme,
  // 把整个电路引擎暴露出去：便于自动化验证，也方便在浏览器控制台里逐式核对
  calc: {
    IG, RG_TRUE, R_MID0, IA_RANGE, VV_RANGE, E_MAX, DIVISIONS, READ_STEP,
    DECADES, RBOX_MAX,
    needleDiv, needleDivClamped, readableDiv, isOverload,
    seriesCurrent, solveSubstitution, substituteByBox,
    rboxDigits, rboxValue, fmtCurrent, fmtVoltage, fmtOhm, fmt, clamp,
    displayedCurrent, displayedVoltage,
    substitutionState, shuntResistor, ammeterFullScale, ammeterState, ammeterCalibration,
    multiplierResistor, voltmeterFullScale, voltmeterState, voltmeterCalibration,
    ohmmeterState, ohmmeterZeroResistor, ohmmeterError, ohmScaleValue, ohmScaleDiv,
    ohmmeterCalibration, ohmScaleMarks,
  },
};
