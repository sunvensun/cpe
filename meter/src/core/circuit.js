/**
 * 电表的改装与校准 —— 电路物理引擎
 * ════════════════════════════════════════════════════════════════
 * 纯函数模块：不依赖 DOM、不依赖 three.js，可直接用 node 单测：
 *   node -e "import('./src/core/circuit.js').then(m => console.log(m.shuntResistor(...)))"
 *
 * 单位约定：电流 A、电压 V、电阻 Ω
 *
 * 仪表设定（模拟真实器材）：
 *   · 表头 G    —— 指针表，满偏电流 I_g = 100 μA，表盘 100 格，电流为 0 时指针在最左侧
 *   · 数字电流表 A / 数字电压表 V —— 标准数字表，读数用于校准
 *   · 电源      —— 0 ~ 2 V 连续可调，输出电压用指针电压表显示
 */

// ═══════════════════════════════════════════ 器材常量
export const IG = 100e-6;             // 表头满偏电流 100 μA
export const DIVISIONS = 100;         // 表盘格数
export const RG_TRUE = 2013.6;        // 表头真实内阻（"未知待测"，模拟设定值）
export const E_DESIGN = 1.5;          // 欧姆表设计电池电压
export const R_MID0 = E_DESIGN / IG;  // 欧姆表中值电阻 15 kΩ（刻度按此印制，不可更改）
export const IA_RANGE = 1e-3;         // 改装电流表量程 1 mA
export const VV_RANGE = 1.5;          // 改装电压表量程 1.5 V
export const E_MAX = 2.0;             // 电源输出上限
export const R_DMM_V = 1e7;           // 数字电压表输入阻抗 10 MΩ
export const R_DMM_A = 0;             // 数字电流表内阻 ≈ 0（对替代法无影响）

/** 表盘可读精度：肉眼估读到 1/5 格 → 0.2 格。改装表的读数误差即来源于此 */
export const READ_STEP = 0.2;

// ═══════════════════════════════════════════ 通用小工具
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const PI = Math.PI;
export const TAU = PI * 2;

/**
 * 电流 → 指针格数（连续值，不截断）。
 * 格数定义：0 格 = 指针在最左（I = 0），100 格 = 满偏（I = I_g）。
 */
export function needleDiv(I) {
  return (I / IG) * DIVISIONS;
}

/** 指针位置（受限：机械挡针在 102 格处） */
export function needleDivClamped(I) {
  return clamp(needleDiv(I), 0, DIVISIONS + 2);
}

/**
 * 表盘读数：把连续格数按肉眼估读精度量化。
 * 上限截到满偏 100 格 —— 指针越过最后一格时只能读作"满偏"。
 */
export function readableDiv(div) {
  return clamp(Math.round(div / READ_STEP) * READ_STEP, 0, DIVISIONS);
}

/** 是否过载（超过满偏） */
export function isOverload(I) {
  return I > IG * 1.0001;
}

/** 电阻箱可取值：6 位十进制旋钮，最高位 ×10000，最低位 ×0.1 → 分辨率 0.1 Ω */
export const DECADES = [10000, 1000, 100, 10, 1, 0.1];
export const RBOX_MAX = 99999.9;

/**
 * 把欧姆值拆成 6 位旋钮数字。
 * 内部换算成「0.1 Ω 的整数倍」再取位，避免 0.7/0.1 = 6.999… 这类浮点残差。
 */
export function rboxDigits(R) {
  const t = Math.round(clamp(R ?? 0, 0, RBOX_MAX) * 10);
  return DECADES.map((d) => Math.floor(t / (d * 10)) % 10);
}

/** 由 6 位旋钮数字还原欧姆值 */
export function rboxValue(digits) {
  return digits.reduce((s, d, i) => s + (d % 10) * DECADES[i], 0);
}

// ═══════════════════════════════════════════ 数字表读数格式化
/**
 * 标准数字电流表：自动量程，两档的分辨力都是 **0.1 μA**
 *   |I| < 1 mA → 以 μA 显示，保留 1 位小数（0.1 μA）
 *   否则       → 以 mA 显示，保留 4 位小数（0.0001 mA = 0.1 μA）
 * 两档分辨力相同，量程切换时读数不会突然变粗。
 * @returns {{v:string,u:string,mul:number}} mul 把 v 换回安培
 */
export function fmtCurrent(I) {
  const a = Math.abs(I ?? 0);
  if (a < 1e-3) return { v: ((I ?? 0) * 1e6).toFixed(1), u: 'μA', mul: 1e-6 };
  return { v: ((I ?? 0) * 1e3).toFixed(4), u: 'mA', mul: 1e-3 };
}

/**
 * 标准数字电流表**实际能显示出来的**电流 / A —— 记录、比较一律走这里。
 * 屏上的数字是量化过的，拿未量化的理论值去比会得出「读数不等但显示相同」的怪结论。
 */
export function displayedCurrent(I) {
  if (!isFinite(I)) return I;
  const f = fmtCurrent(I);
  return Number(f.v) * f.mul;
}

/** 标准数字电压表：自动量程，V 档 5 位小数 / mV 档 3 位小数（分辨力 10 μV / 1 μV） */
export function fmtVoltage(U) {
  const u = U ?? 0;
  if (Math.abs(u) < 1) return { v: (u * 1e3).toFixed(3), u: 'mV', mul: 1e-3 };
  return { v: u.toFixed(5), u: 'V', mul: 1 };
}

/** 电压表实际能显示出来的电压 / V */
export function displayedVoltage(U) {
  if (!isFinite(U)) return U;
  const f = fmtVoltage(U);
  return Number(f.v) * f.mul;
}

/** 电阻显示：Ω / kΩ 自适应 */
export function fmtOhm(R, digits = 1) {
  if (!isFinite(R)) return { v: '∞', u: 'Ω' };
  if (Math.abs(R) >= 1000) return { v: (R / 1000).toFixed(2), u: 'kΩ' };
  return { v: R.toFixed(digits), u: 'Ω' };
}

// ═══════════════════════════════════════════ ① 替代法测表头内阻
/**
 * 串联回路电流。回路 = 电源 E → 限流电阻 R1 → 被测支路 Rx → 标准电流表（内阻≈0）
 * @returns {number} 回路电流 I
 */
export function seriesCurrent(E, R1, Rx) {
  const Rtot = Math.max(R1, 0) + Math.max(Rx, 0);
  if (Rtot <= 1e-9) return Infinity;
  return E / Rtot;
}

/**
 * 替代法一次读数的完整状态。
 * @param {object} o
 * @param {number} o.E    电源输出 / V
 * @param {number} o.R1   限流电阻箱读数 / Ω
 * @param {number} o.Rg   表头内阻 / Ω
 * @param {number} o.R0   替代电阻箱读数 / Ω
 * @param {'head'|'box'} o.branch  双掷开关位置：'head' 接表头，'box' 接电阻箱
 */
export function substitutionState({ E, R1, Rg, R0, branch }) {
  const useHead = branch !== 'box';
  const Rx = useHead ? Rg : R0;
  const I = seriesCurrent(E, R1, Rx);
  return {
    branch,
    Rx,
    I,
    div: needleDivClamped(I),
    // 人眼只能估读到 1/5 格 —— 读数必须量化，否则替代法"看不出差别"的前提不成立
    divRead: readableDiv(needleDiv(I)),
    over: isOverload(I),
    // 表头两端的电压（替代法要求替代后此处电压不变 → 电流相同即等价）
    Ux: I * Rx,
  };
}

/**
 * 替代法第二步：由"电流恢复到原值"反解出电阻箱应有读数。
 * 回路总电阻不变 ⇒ R0 = E/I0 − R1
 * @returns {number} R0（Ω），并按 0.1 Ω 量化
 */
export function solveSubstitution({ E, R1, I0 }) {
  if (!(I0 > 0)) return NaN;
  const R0 = E / I0 - R1;
  return Math.round(R0 * 10) / 10;
}

/**
 * 用电阻箱逼近：在 0.1 Ω 网格上找使 |I − I0| 最小的 R0。
 * 这是"人手逐位调旋钮"的数字化等价，返回 { R0, I, residual }。
 */
export function substituteByBox({ E, R1, Rg, I0, R0start = 0, span = 4000 }) {
  let best = null;
  const step = 0.1;
  // 先粗找（1 Ω 步长）再精找（0.1 Ω 步长），避免在 40000 个点上穷举
  let coarse = null;
  for (let r = Math.max(0, R0start - span); r <= R0start + span; r += 1) {
    const I = seriesCurrent(E, R1, r);
    const d = Math.abs(I - I0);
    if (!coarse || d < coarse.d) coarse = { d, r };
  }
  for (let r = coarse.r - 1; r <= coarse.r + 1; r += step) {
    const rr = Math.round(r * 10) / 10;
    if (rr < 0) continue;
    const I = seriesCurrent(E, R1, rr);
    const d = Math.abs(I - I0);
    if (!best || d < best.d) best = { d, r: rr, I };
  }
  return { R0: best.r, I: best.I, residual: best.I - I0, dI: best.d };
}

// ═══════════════════════════════════════════ ② 改装成电流表（分流电阻）
/** 理论分流电阻：R_p = I_g·R_g / (I_range − I_g) */
export function shuntResistor(Rg, range = IA_RANGE, Ig = IG) {
  return (Ig * Rg) / (range - Ig);
}

/** 改装后电流表的实际量程（由分流电阻决定） */
export function ammeterFullScale(Rp, Rg = RG_TRUE, Ig = IG) {
  if (!(Rp > 0)) return Infinity;
  return (Ig * (Rp + Rg)) / Rp;
}

/**
 * 改装电流表工作状态。
 * 回路 = 电源 → 限流电阻 R1 → (表头 ∥ 分流电阻 R_p) → 数字电流表 → 回电源
 * @returns {{I:number, Ihead:number, Ip:number, div:number, divRead:number,
 *            reading:number, errFull:number, over:boolean, Rpar:number}}
 *   I       回路总电流（数字电流表读数）
 *   Ihead   流经表头的电流
 *   div     指针实际格数；divRead 为估读后的格数
 *   reading 改装表的指示值（A）——按表盘上印制的 0~1 mA 刻度读取
 *   errFull 相对满度误差 = (指示值 − 标准值) / 量程 × 100%
 */
export function ammeterState({ E, R1, Rp, Rg = RG_TRUE, range = IA_RANGE }) {
  const Rpar = (Rp * Rg) / (Rp + Rg);
  const Rtot = Math.max(R1, 0) + Rpar + R_DMM_A;
  const I = Rtot <= 1e-9 ? Infinity : E / Rtot;
  const Ihead = I * (Rp / (Rp + Rg));   // 电流按电阻反比分配
  const Ip = I * (Rg / (Rp + Rg));
  const div = needleDivClamped(Ihead);
  const divRead = readableDiv(needleDiv(Ihead));
  const reading = (divRead / DIVISIONS) * range;
  const errFull = isFinite(I) ? ((reading - I) / range) * 100 : NaN;
  return { I, Ihead, Ip, div, divRead, reading, errFull, over: isOverload(Ihead), Rpar };
}

// ═══════════════════════════════════════════ ③ 改装成电压表（倍率电阻）
/** 理论倍率电阻：R_m = U_range / I_g − R_g */
export function multiplierResistor(Rg, range = VV_RANGE, Ig = IG) {
  return range / Ig - Rg;
}

/** 改装后电压表的实际量程 */
export function voltmeterFullScale(Rm, Rg = RG_TRUE, Ig = IG) {
  return Ig * (Rm + Rg);
}

/**
 * 改装电压表工作状态。
 * 回路 = 电源 → 倍率电阻 R_m → 表头 G → 回电源；标准数字电压表并联在改装表两端
 * （数字电压表输入阻抗 10 MΩ 与改装表 15 kΩ 并联，负载体现在内阻之比中）
 * @returns {{U:number, Uset:number, Ihead:number, div, divRead, reading, errFull, over}}
 *   Uset 电源设定电压（即改装表两端实际电压）
 */
export function voltmeterState({ E, Rm, Rg = RG_TRUE, range = VV_RANGE, Rv = R_DMM_V }) {
  const Rin = Rm + Rg;
  const Rload = (Rin * Rv) / (Rin + Rv);
  const Ihead = E / (R_DMM_A + Rload);
  const U = E;                        // 并联测量，改装表两端电压即电源电压
  const div = needleDivClamped(Ihead);
  const divRead = readableDiv(needleDiv(Ihead));
  const reading = (divRead / DIVISIONS) * range;
  const errFull = ((reading - U) / range) * 100;
  return { U, Uset: E, Ihead, div, divRead, reading, errFull, over: isOverload(Ihead), Rin };
}

// ═══════════════════════════════════════════ ④ 欧姆表
/**
 * 欧姆表内阻 = 调零电阻 R_z + 表头内阻 R_g
 * 回路 = 电源 E → R_z → 表头 → 测量端子（短接或接待测电阻 R_x）→ 回电源
 */
export function ohmmeterState({ E, Rz, Rg = RG_TRUE, Rx = 0, shorted = true }) {
  const Rint = Rz + Rg;
  const RxEff = shorted ? 0 : Rx;
  const Rtot = Rint + RxEff;
  const I = Rtot <= 1e-9 ? Infinity : E / Rtot;
  const div = needleDivClamped(I);
  const divRead = readableDiv(needleDiv(I));
  return {
    Rint, Rx: RxEff, I, div, divRead,
    // 表盘上印制的欧姆刻度由设计值 R_MID0 决定，与电池实际电压无关 —— 这正是失准的来源
    reading: ohmScaleValue(divRead),
    over: isOverload(I),
  };
}

/** 欧姆表刻度：由格数反查电阻（刻度按 R_MID0 = 15 kΩ 印制） */
export function ohmScaleValue(div, Rmid = R_MID0) {
  if (div <= 1e-9) return Infinity;
  if (div >= DIVISIONS) return 0;
  return Rmid * (DIVISIONS / div - 1);
}

/** 欧姆表刻度的格数（正向映射，用于绘制刻度线） */
export function ohmScaleDiv(Rx, Rmid = R_MID0) {
  if (!isFinite(Rx)) return 0;
  if (Rx <= 0) return DIVISIONS;
  return (DIVISIONS * Rmid) / (Rmid + Rx);
}

/** 使短接时恰好满偏所需的调零电阻：R_z = E / I_g − R_g */
export function ohmmeterZeroResistor(E, Rg = RG_TRUE) {
  return E / IG - Rg;
}

/**
 * 欧姆表读数误差：把读到的电阻与真实电阻比较
 * @returns 相对误差（%）＝(读数 − 真值)/真值 × 100
 */
export function ohmmeterError(reading, Rtrue) {
  if (!isFinite(reading) || !(Rtrue > 0)) return NaN;
  return ((reading - Rtrue) / Rtrue) * 100;
}

// ═══════════════════════════════════════════ 扫描 / 曲线数据
/**
 * 改装电流表的校准曲线数据。
 * 扫描方式：改变电源电压 E（真实实验里就是慢慢升高电压），
 * 同时记录标准表读数 I 与改装表读数 I'。
 * @returns {{I:number, reading:number, err:number}[]}（单位：mA、mA、%）
 */
export function ammeterCalibration({ R1, Rp, Rg = RG_TRUE, range = IA_RANGE, steps = 12 }) {
  const out = [];
  const Efs = ammeterFullScale(Rp, Rg) * (Math.max(R1, 0) + (Rp * Rg) / (Rp + Rg));
  for (let i = 1; i <= steps; i++) {
    const E = (Efs * i) / steps;
    const s = ammeterState({ E, R1, Rp, Rg, range });
    out.push({ I: s.I * 1e3, reading: s.reading * 1e3, err: s.errFull });
  }
  return out;
}

/** 改装电压表的校准曲线数据（单位：V、V、%） */
export function voltmeterCalibration({ Rm, Rg = RG_TRUE, range = VV_RANGE, steps = 12 }) {
  const out = [];
  const Ufs = voltmeterFullScale(Rm, Rg);
  for (let i = 1; i <= steps; i++) {
    const E = (Ufs * i) / steps;
    const s = voltmeterState({ E, Rm, Rg, range });
    out.push({ U: s.U, reading: s.reading, err: s.errFull });
  }
  return out;
}

/** 欧姆表刻度标定：给定若干标准电阻，返回读数与误差 */
export function ohmmeterCalibration({ E, Rz, Rg = RG_TRUE, list }) {
  return list.map((Rx) => {
    const s = ohmmeterState({ E, Rz, Rg, Rx, shorted: false });
    return { Rx, div: s.div, divRead: s.divRead, reading: s.reading, err: ohmmeterError(s.reading, Rx) };
  });
}

/** 常用欧姆表刻度上的整点值（用于绘制表盘） */
export function ohmScaleMarks() {
  // 贴近真实欧姆表的刻度分布：0 附近密，∞ 附近疏
  return [
    { v: 0, major: true, label: '0' },
    { v: 200, major: false }, { v: 400, major: false }, { v: 600, major: false },
    { v: 800, major: false }, { v: 1000, major: true, label: '1k' },
    { v: 1500, major: false }, { v: 2000, major: true, label: '2k' },
    { v: 3000, major: true, label: '3k' }, { v: 4000, major: false },
    { v: 5000, major: true, label: '5k' }, { v: 7000, major: false },
    { v: 10000, major: true, label: '10k' }, { v: 15000, major: true, label: '15k' },
    { v: 20000, major: false }, { v: 30000, major: true, label: '30k' },
    { v: 50000, major: true, label: '50k' }, { v: 100000, major: true, label: '100k' },
    { v: 200000, major: true, label: '200k' },
  ];
}

// ═══════════════════════════════════════════ 显示小工具
/** 保留 n 位有效数字的定长字符串（用于面板） */
export function fmt(v, n = 2) {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'string') return v;
  if (!isFinite(v)) return v > 0 ? '∞' : '−∞';
  if (v === 0) return (0).toFixed(n);
  const a = Math.abs(v);
  if (a >= 1e5 || a < 1e-3) return v.toExponential(2);
  return v.toFixed(n);
}
