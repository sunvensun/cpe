/**
 * 金属钨的逸出功 —— 物理引擎（纯函数，不碰 DOM）
 *
 * 教材：里查逊（Richardson）直线法
 *   理想二极管：共轴圆柱，钨丝做阴极（加热），圆筒做阳极
 *   零场热电子发射：I = A·S·T²·exp(−eφ/kT)              …（3）
 *   取对数：      lg(I/T²) = lg(AS) − 5.04×10³·φ/T      …（4）   （φ 以 V 计）
 *   肖脱基效应：  I_a = I·exp(0.439·√E_a / T)，E_a = U_a/(r1·ln(r2/r1))
 *                lg I_a = lg I + 0.439/(2.30·T)·√(U_a/(r1·ln(r2/r1)))   …（6）
 *
 *   第一步：固定灯丝电流 I_f（→ 温度 T），测 6 个阳极电压下的 I_a。
 *           作 lg I_a – √U_a 直线，外推到 U_a = 0 得截距 lg I —— 零场电流。
 *   第二步：5 个温度各得一个 I，作 lg(I/T²) – 1/T 直线，
 *           斜率 k = −5.04×10³·φ → φ = −k/5.04×10³，W = eφ。
 */

/** e/k（K/V），用来把 eV 换成 K */
const E_OVER_K = 11604.5;
/** lg(e/k) —— 教材里的 5.04×10³ */
const K_LG = 5040;

export const INSTR = {
  // ── 理想二极管（共轴圆柱）
  r1: 0.00005,         // 阴极半径 0.05 mm（φ0.1 mm 钨丝）
  r2: 0.002,           // 阳极内半径 2 mm（共轴圆柱间隙小 → 加速场强）
  Lc: 0.022,           // 阴极有效长度 22 mm
  A: 1.2e6,            // 里查逊常数 A/(m²·K²)
  Wtrue: 4.54,         // 钨的逸出功（公认值，eV）—— 学生只能测出来

  // ── 灯丝电流（决定温度）
  IfMin: 0.6, IfMax: 0.7, IfStep: 0.025, IfDef: 0.65,
  /** 教材给的温度公式 T = 900 + 1430·I_f（K） */
  TofIf: (If) => 900 + 1430 * If,

  /** 阳极电压六档：√U 正好是 5,6,7,8,9,10 */
  UaList: [25, 36, 49, 64, 81, 100],
  UaDef: 25,

  /** 预热（模型里的秒数；动画另有 4× 加速） */
  warmSec: 3.0,
  /** 电流表分辨率（A）：0.01 µA */
  resI: 1e-8,
  /** 单个读数至少要有这么多电流才"读得准"（A） */
  minI: 1e-7,
};

// ═══════════════════════════════════════════════════ 派生量
export const Sarea = () => 2 * Math.PI * INSTR.r1 * INSTR.Lc;
export const TofIf = (If) => INSTR.TofIf(If);

/** 阴极表面加速电场 E_a = U_a /(r1 ln(r2/r1))  （V/m） */
export function EaOf(Ua) {
  return Ua / (INSTR.r1 * Math.log(INSTR.r2 / INSTR.r1));
}

/** 零场热电子发射电流（A） */
export function Izero(T, W = INSTR.Wtrue) {
  return INSTR.A * Sarea() * T * T * Math.exp(-W * E_OVER_K / T);
}

/** 有加速场时的发射电流（A）—— 肖脱基效应把势垒压低 */
export function Ianull(T, Ua, W = INSTR.Wtrue) {
  const schottky = Math.exp((0.439 * Math.sqrt(EaOf(Ua))) / T);
  return Izero(T, W) * schottky;
}

/**
 * 表头读数：模拟真实测量的不确定度
 *   · 预热不足 → 只到 (0.45 + 0.55·warm) 倍
 *   · 随机 ±0.4 %
 *   · 电流表按 0.01 µA 量化
 */
export function readIa(T, Ua, opt = {}) {
  const rnd = opt.rnd || Math.random;
  const warm = Math.max(0, Math.min(1, opt.warm ?? 1));
  const ideal = Ianull(T, Ua, opt.W ?? INSTR.Wtrue);
  const noise = 1 + (rnd() - 0.5) * 0.008;
  const raw = ideal * noise * (0.45 + 0.55 * warm);
  return Math.max(0, Math.round(raw / INSTR.resI) * INSTR.resI);
}

// ═══════════════════════════════════════════════════ 拟合与分析
export function fitLine(xs, ys) {
  const n = xs.length;
  if (n < 2) return { slope: NaN, intercept: NaN, r2: NaN, n };
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) { sxx += (xs[i] - mx) ** 2; sxy += (xs[i] - mx) * (ys[i] - my); }
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  let ssr = 0, sst = 0;
  for (let i = 0; i < n; i++) {
    const f = intercept + slope * xs[i];
    ssr += (ys[i] - f) ** 2;
    sst += (ys[i] - my) ** 2;
  }
  return { slope, intercept, r2: sst > 0 ? 1 - ssr / sst : 1, n };
}

/** φ = −k/5.04×10³（V）；W = eφ（eV） */
export const phiFromSlope = (k) => -k / K_LG;
export const WfromPhi = (phi) => phi;
export const relErr = (v, t) => (Number.isFinite(v) && t) ? (Math.abs(v - t) / t) * 100 : NaN;

// ═══════════════════════════════════════════════════ 小工具
export const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
export const stdev = (a) => {
  if (a.length < 2) return NaN;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1));
};
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const lg = (v) => (v > 0 ? Math.log10(v) : NaN);
/** 科学计数法（带单位前的数字），如 4.94×10⁻⁶ */
export function sci(v, d = 3) {
  if (!Number.isFinite(v) || v === 0) return '—';
  const e = Math.floor(Math.log10(Math.abs(v)));
  const m = v / 10 ** e;
  const sup = String(e).replace(/-/g, '⁻').replace(/[0-9]/g, (c) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[+c]);
  return `${m.toFixed(d)}×10${sup}`;
}
export const fmt = (v, d = 3) => (Number.isFinite(v) ? v.toFixed(d) : '—');
