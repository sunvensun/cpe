/**
 * 牛顿环（等厚干涉）· 物理引擎
 * ════════════════════════════════════════════════════════════════
 * 装置：平凸透镜（曲率半径 R）凸面朝下放在平板玻璃上，两者之间形成一层
 *       厚度 e(r) 的**空气楔**（不是楔形，是旋转对称的"空气膜"）。
 *
 *   几何：  e(r) = r² / (2R)            （r ≪ R 时的球面近似）
 *   光程差：Δ = 2·n·e + λ/2             （＋λ/2 来自光在下表面反射时的半波损失）
 *   相长（亮环）：2e = (k − ½)λ  →  r_k(亮) = √((k − ½)·λR)
 *   相消（暗环）：2e = k·λ       →  r_k(暗) = √(k·λR)
 *   中心 r = 0 处 e = 0，Δ = λ/2 → **中心是暗斑**（这是反射式牛顿环的标志）。
 *
 *   反射光强：I(r) = I₀·sin²( π r² / (λR) )
 *              —— 中心 I = 0（暗），往外明暗交替，环间距随 r 增大而变小。
 *
 * 测量原理（本实验的核心）：
 *   直接用 r_k = √(kλR) 求 R 很糟 —— 因为"环心在哪"根本读不准（中心是个暗斑，
 *   没有刻度），而且透镜与玻璃接触处有形变。所以实验室一律测**直径**：
 *
 *       D_k = x右 − x左            （两次读数相减，环心位置自动消去）
 *       D_m² − D_n² = 4(m − n)·λ·R
 *       R = (D_m² − D_n²) / [ 4(m − n)·λ ]
 *
 *   更漂亮的做法是把 D_k² 对 k 作线性回归：斜率 = 4λR，
 *       R = 斜率 / (4λ)
 *   这样用上全部数据，还顺带检验"是不是直线"（r² 越接近 1 越好）。
 *
 * 单位约定：长度一律 mm，波长入参用 nm。λ = 589.3 nm = 5.893×10⁻⁴ mm。
 */

export const INSTR = {
  lambdaNa: 589.3,     // nm，钠光 D 线（589.0 / 589.6 的平均）
  Rtrue: 1500,         // mm，待测平凸透镜的曲率半径（真值，最后核对误差用）
  lensDia: 30,         // mm，平凸透镜口径
  fieldR: 6.6,         // mm，读数显微镜目镜视场半径
  mag: 20,             // 物镜 / 目镜总放大率（只作显示）
  drumRes: 0.001,      // mm，测微鼓轮分度值
  travel: 8,           // mm，镜筒横向行程 ±（够测到 m = 30 的环）
  ringTol: 0.055,      // mm，十字叉丝对准暗环中心的容差
  centerTol: 0.10,     // mm，环心居中的容差
  focusTol: 0.30,      // mm，调焦到位容差
  angTol: 1.2,         // °，45° 玻璃片角度容差
  plateAng: 45,        // °，半透半反玻璃片的标准倾角
};

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const fmt = (v, n = 2) => (Number.isFinite(v) ? v.toFixed(n) : '—');

/** nm → mm */
export const lambdaMM = (nm = INSTR.lambdaNa) => nm * 1e-6;

/** 第 k 级**暗环**半径 / mm（k = 0 是中心暗斑，半径 0） */
export function darkRadius(k, R = INSTR.Rtrue, lambdaNm = INSTR.lambdaNa) {
  const kk = Math.max(0, k);
  return Math.sqrt(kk * lambdaMM(lambdaNm) * R);
}

/** 第 k 级**亮环**半径 / mm（k = 1, 2, …） */
export function brightRadius(k, R = INSTR.Rtrue, lambdaNm = INSTR.lambdaNa) {
  const kk = Math.max(0, k - 0.5);
  return Math.sqrt(kk * lambdaMM(lambdaNm) * R);
}

/** 半径 r 处的空气膜厚 / mm */
export const airGap = (r, R = INSTR.Rtrue) => (r * r) / (2 * R);

/** 半径 r 处的干涉级次（k = r²/(λR)）；整数值 = 暗环，半整数 = 亮环 */
export const orderAt = (r, R = INSTR.Rtrue, lambdaNm = INSTR.lambdaNa) =>
  (r * r) / (lambdaMM(lambdaNm) * R);

/** 反射光归一化光强 I/I₀ = sin²(π r² / (λR))：中心暗、往外明暗交替 */
export function intensityAt(r, R = INSTR.Rtrue, lambdaNm = INSTR.lambdaNa) {
  const s = Math.sin((Math.PI * r * r) / (lambdaMM(lambdaNm) * R));
  return s * s;
}

/** 视场里能看到多少条暗环 */
export const ringsInField = (fieldR = INSTR.fieldR, R = INSTR.Rtrue, lambdaNm = INSTR.lambdaNa) =>
  Math.floor(orderAt(fieldR, R, lambdaNm));

/** 相邻两条暗环的间距（用于提示"越往外越密"）/ mm */
export function ringSpacing(k, R = INSTR.Rtrue, lambdaNm = INSTR.lambdaNa) {
  const kk = Math.max(0.5, k);
  return lambdaMM(lambdaNm) * R / (2 * Math.sqrt(kk * lambdaMM(lambdaNm) * R));
}

/** 鼓轮读数取整到分度值 */
export const readX = (x) => Math.round(x / INSTR.drumRes) * INSTR.drumRes;

/** 一条直径：D = |x右 − x左| */
export const diameter = (xL, xR) => Math.abs(xR - xL);

/** 两点法求 R / mm：R = (D₂² − D₁²) / [4(m₂ − m₁)λ] */
export function RfromPair(m1, D1, m2, D2, lambdaNm = INSTR.lambdaNa) {
  const dm = m2 - m1;
  if (!dm) return NaN;
  return (D2 * D2 - D1 * D1) / (4 * dm * lambdaMM(lambdaNm));
}

/** 最小二乘：y = a + b·x */
export function linreg(xs, ys) {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return { slope: NaN, intercept: NaN, r2: NaN, n };
  let sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    const x = xs[i], y = ys[i];
    sx += x; sy += y; sxx += x * x; sxy += x * y; syy += y * y;
  }
  const den = n * sxx - sx * sx;
  const slope = (n * sxy - sx * sy) / den;
  const intercept = (sy - slope * sx) / n;
  const ssTot = syy - (sy * sy) / n;
  const ssRes = syy - intercept * sy - slope * sxy;
  const r2 = ssTot > 0 ? 1 - ssRes / ssTot : 1;
  return { slope, intercept, r2, n };
}

/** 由 D²–k 直线斜率求 R / mm */
export const RfromSlope = (slope, lambdaNm = INSTR.lambdaNa) => slope / (4 * lambdaMM(lambdaNm));

/**
 * 完整的数据处理：给若干组 { m, D }，返回逐差法 / 回归法两种结果
 * @returns {{rows, slope, intercept, r2, Rfit, Rpair, dR, rel}}
 */
export function analyze(rows, lambdaNm = INSTR.lambdaNa) {
  const ok = rows.filter((r) => Number.isFinite(r.D) && r.D > 0).sort((a, b) => a.m - b.m);
  if (!ok.length) return { rows: [], slope: NaN, intercept: NaN, r2: NaN, Rfit: NaN, Rpair: NaN };
  const xs = ok.map((r) => r.m);
  const ys = ok.map((r) => r.D * r.D);
  const { slope, intercept, r2 } = linreg(xs, ys);
  const Rfit = RfromSlope(slope, lambdaNm);

  // 逐差法：首末两点 + 相邻等间隔点组（有 4 组及以上时用平均逐差）
  let Rpair = NaN;
  if (ok.length >= 2) {
    const a = ok[0], b = ok[ok.length - 1];
    Rpair = RfromPair(a.m, a.D, b.m, b.D, lambdaNm);
  }
  return { rows: ok, slope, intercept, r2, Rfit, Rpair };
}

/** 与真值的相对误差 */
export const relErr = (R, R0 = INSTR.Rtrue) => (Number.isFinite(R) ? (R - R0) / R0 : NaN);

/**
 * 实验 01 的判据：调焦 / 玻璃片角度 / 环心居中
 * @param {{focus:number, ang:number, cx:number, cy:number}} s
 */
export function alignment(s) {
  const focusOk = Math.abs(s.focus) <= INSTR.focusTol;
  const angOk = Math.abs(s.ang - INSTR.plateAng) <= INSTR.angTol;
  const offset = Math.hypot(s.cx, s.cy);
  const centerOk = offset <= INSTR.centerTol;
  const done = [focusOk, angOk, centerOk].filter(Boolean).length;
  return { focusOk, angOk, centerOk, offset, done, all: done === 3 };
}

/** 视场亮度：玻璃片角度偏离 45° 时，反射光斑跑出视场 → 变暗（示意用） */
export const brightness = (ang) => Math.exp(-(((ang - INSTR.plateAng) / 6.5) ** 2));

/** 调焦：偏离焦面越远，条纹对比度越低（示意用） */
export const focusBlur = (focus) => Math.exp(-((focus / 1.1) ** 2));

/**
 * 调焦：离焦的"弥散圆半径" / mm（示意用）
 * ★ 离焦不是整体变淡，而是**高频先死**：外圈环距小，先被糊成一片；中心几环还能看。
 *   渲染时把它当成"每个像素额外覆盖的物方宽度"混进抗锯齿核里，就自然得到这个效果。
 */
export const focusSmear = (focus) => Math.min(0.034, Math.abs(focus) * 0.012);
