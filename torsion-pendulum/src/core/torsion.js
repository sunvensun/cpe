/**
 * 扭摆法测转动惯量 —— 物理引擎（纯函数，不碰 DOM）
 *
 * 教材 实验 4.1
 *   M = −Kθ                涡卷弹簧的恢复力矩
 *   I·β = M                →  θ'' + (K/I)θ = 0
 *   T = 2π√(I/K)           →  I = K T² / 4π²
 *
 * 测 K：在载物圆盘上加一个转动惯量已知的圆柱 I₁′ = m₁D₁²/8，
 *       K = 4π² I₁′ / (T₁² − T²)
 * 测物体：I = K T²/4π² − I盘
 * 平行轴：I = I₀ + 2(I_c + m x²)，做 T²–x² 图应为直线。
 */

const PI2 = Math.PI * 2;
const D2 = Math.PI * Math.PI * 4;

// ═══════════════════════════════════════════════════ 仪器与试件
export const INSTR = {
  /** 涡卷弹簧的扭转常数（真值，N·m/rad）—— 学生只能测出来，看不到它 */
  K: 8.0e-3,
  /** 光电计时器分辨率（s）；读数按 1 ms 量化 */
  res: 0.001,
  /** 默认总周期 */
  Ndef: 10,
  /** 光电门位置行程（mm），挡光杆平衡位置在 30 mm 处 */
  gateMin: 0, gateMax: 60, gateAt: 30,
  /** 光电门偏离超过这个量就没有信号（mm） */
  gateTol: 6,
  /** 释放角（°） */
  ampDef: 90, ampMin: 20, ampMax: 120,
  /** 超过这个角度，弹簧进入非线性区（教材：不要再大） */
  ampSafe: 95,
  /** 三只调平螺丝的行程（圈） */
  screwMin: 0, screwMax: 1,

  disk: { m: 0.320, D: 0.140 },
  cyl: { m: 0.250, D: 0.080 },
  tube: { m: 0.300, Do: 0.100, Di: 0.086 },
  sphere: { m: 0.300, D: 0.080 },
  rod: { m: 0.060, L: 0.620 },
  block: { m: 0.025, r: 0.015, h: 0.024 },
  /** 平行轴定理的五个卡槽位置（m） */
  xs: [0.05, 0.10, 0.15, 0.20, 0.25],
  /** 每档重复测量次数 */
  reps: 5, repsRod: 3,
};

// ═══════════════════════════════════════════════════ 转动惯量（理论值）
/** 圆盘 / 圆柱：mD²/8 */
export const Idisk = () => (INSTR.disk.m * INSTR.disk.D ** 2) / 8;
/** 塑料圆柱 I₁′ = m₁D₁²/8 */
export const Icyl = () => (INSTR.cyl.m * INSTR.cyl.D ** 2) / 8;
/** 金属圆筒 I₂′ = m₂(D外² + D内²)/8 */
export const Itube = () => (INSTR.tube.m * (INSTR.tube.Do ** 2 + INSTR.tube.Di ** 2)) / 8;
/** 塑料球 I₃′ = m₃D₃²/10 */
export const Isphere = () => (INSTR.sphere.m * INSTR.sphere.D ** 2) / 10;
/** 细杆绕质心 I₀ = m L²/12 */
export const Irod = () => (INSTR.rod.m * INSTR.rod.L ** 2) / 12;
/** 单个滑块绕自身质心（薄圆柱近似） */
export const Iblock = () => (INSTR.block.m * (3 * INSTR.block.r ** 2 + INSTR.block.h ** 2)) / 12;
/** 杆 + 两滑块（对称放在 ±x）绕质心轴 */
export const IrodAt = (x) => Irod() + 2 * (Iblock() + INSTR.block.m * x * x);

// ═══════════════════════════════════════════════════ 周期
/** T = 2π√(I/K) */
export function periodOf(I, K = INSTR.K) {
  return PI2 * Math.sqrt(I / K);
}

/** 由周期反算转动惯量 I = K T²/4π² */
export function ifromT(T, K) {
  return (K * T * T) / D2;
}

/** 由两组周期算弹簧常数 K = 4π² I₁′ /(T₁² − T²) */
export function kfromT(T0, T1, Iextra) {
  const d = T1 * T1 - T0 * T0;
  if (!(d > 1e-9)) return NaN;
  return (D2 * Iextra) / d;
}

/** 均值 / 样本标准差 */
export function mean(a) { return a.length ? a.reduce((s, v) => s + v, 0) / a.length : NaN; }
export function stdev(a) {
  if (a.length < 2) return 0;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1));
}

/**
 * 测一次 N 个周期的总时间。
 * 影响测量的现实因素：底座没调平（摩擦 → 周期偏大）、振幅过大（弹簧非线性）、
 * 光电门没对准（收不到信号）、计时器 1 ms 量化 + 随机读数误差。
 * @returns {{ok:boolean, t:number, T:number, why?:string}}
 */
export function measure(I, opt = {}) {
  const N = opt.N ?? INSTR.Ndef;
  const gateOk = opt.gateOk ?? true;
  if (!gateOk) return { ok: false, t: NaN, T: NaN, why: '光电门没对准挡光杆，计时器一直等不到信号' };

  // 未调平：轴系摩擦变大，周期略微偏大（0~1.2 %）
  const unbal = clamp01(opt.unbal ?? 0);
  // 振幅过大：弹簧进入非线性区，周期略偏小
  const amp = opt.amp ?? INSTR.ampDef;
  const over = Math.max(0, amp - INSTR.ampSafe) / 25;

  const Ttrue = periodOf(I) * (1 + 0.012 * unbal) * (1 - 0.006 * Math.min(1, over));
  // 计时器：整段 N 个周期的总时间按 1 ms 量化，再叠一点读数误差
  const tTrue = Ttrue * N;
  const jitter = (Math.random() - 0.5) * 2 * 0.0008 * tTrue;   // 0.08 %
  const t = Math.max(INSTR.res, Math.round((tTrue + jitter) / INSTR.res) * INSTR.res);
  return { ok: true, t, T: t / N };
}

/** 线性拟合 y = a + b x（最小二乘） */
export function fitLine(xs, ys) {
  const n = xs.length;
  if (n < 2) return { slope: NaN, intercept: NaN, r2: NaN };
  const mx = mean(xs), my = mean(ys);
  let sxx = 0, sxy = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (xs[i] - mx) ** 2;
    sxy += (xs[i] - mx) * (ys[i] - my);
    syy += (ys[i] - my) ** 2;
  }
  const slope = sxx > 1e-15 ? sxy / sxx : NaN;
  const intercept = my - slope * mx;
  const r2 = syy > 1e-15 ? (sxy * sxy) / (sxx * syy) : 1;
  return { slope, intercept, r2 };
}

/** 相对误差（%） */
export function relErr(exp, theory) {
  return theory ? Math.abs(exp - theory) / Math.abs(theory) * 100 : NaN;
}

/** 不确定度：σ_mean = σ/√n（A 类） */
export function sem(a) { return a.length > 1 ? stdev(a) / Math.sqrt(a.length) : 0; }

// ═══════════════════════════════════════════════════ 格式化
export const clamp01 = (v) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function fmt(v, n = 2) {
  if (!Number.isFinite(v)) return '—';
  return v.toFixed(n);
}

/** 科学计数：把 7.84e-4 写成 7.84×10⁻⁴（返回 HTML） */
export function sci(v, n = 2) {
  if (!Number.isFinite(v) || v === 0) return '0';
  const e = Math.floor(Math.log10(Math.abs(v)));
  const m = v / 10 ** e;
  return `${m.toFixed(n)}×10<sup>${e}</sup>`;
}

/** 三位有效数字 + 标准不确定度写法，如 (7.84 ± 0.02)×10⁻⁴ */
export function withUnc(v, u, n = 2) {
  if (!Number.isFinite(v)) return '—';
  if (!Number.isFinite(u) || u <= 0) return sci(v, n);
  // 不确定度保留两位有效数字，量级对齐
  const e = Math.floor(Math.log10(Math.abs(v)));
  const s = 10 ** e;
  const uv = u / s;
  const vv = v / s;
  const ud = uv >= 1 ? 1 : 2;
  return `(${vv.toFixed(ud)} ± ${uv.toFixed(ud)})×10<sup>${e}</sup>`;
}
