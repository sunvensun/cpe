/**
 * 液体表面张力系数的测量（拉脱法） · 物理引擎
 * ════════════════════════════════════════════════════════════════════════
 * 纯函数、**不碰 DOM**，可以脱离浏览器用 node 直接单测：
 *     node -e "import('./src/core/tension.js').then(m => console.log(m.waterSurfaceTension(20)))"
 *
 * 单位约定：**内部一律 SI**（m、kg、N、℃），只在显示层换算成 mm / g / mN。
 * 唯一的例外是定标斜率 k —— 实验习惯用 mV/g，所以 analyzeCalib() 里
 * 把质量换算成"克"再拟合，斜率才等于那个习惯值。
 *
 * ── 物理链（一条线贯穿） ──────────────────────────────────────────────
 *   ① 拉脱力          F = α·L      L = π(D₁ + D₂)  ← 内圈 + 外圈两条接触线
 *   ② 传感器          U = k·m     （已用空砝码盘调零，故截距为 0）
 *   ③ 环重修正        F_α = (U_max − U₁)/k · g
 *   ④ 反解            α = F_α / [π(D₁ + D₂)]
 * ════════════════════════════════════════════════════════════════════════
 */

export const G = 9.80;                         // 重力加速度 / (m/s²)
export const TAU = Math.PI * 2;

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const quantize = (v, step) => Math.round(v / step) * step;
export const relErrorPct = (meas, ref) => (ref === 0 ? NaN : ((meas - ref) / ref) * 100);

// ═══════════════════════════════════════════ 金属圆环
/**
 * 一只**薄壁圆筒形**的吊环（教学装置上的铂金环），尺寸用游标卡尺量出：
 *   外径 D₁ = 35.00 mm · 内径 D₂ = 33.00 mm · 筒壁厚 1.00 mm · 筒高 5.00 mm
 *
 * 关键点：**拉脱时液膜同时贴住筒的内壁和外壁，于是有两条圆接触线**，
 * 总接触长度 = 内圈周长 + 外圈周长 = π(D₁ + D₂)。
 * （只有理想细丝环才退化成 2×2πR̄ = 4πR̄；这里是有壁厚的筒，所以两条线并不重合。）
 *
 * 筒壁是**竖直的薄壁**，所以浸没体积 = 筒壁截面积 × 浸入深度 —— 比"弯成环的丝"
 * 那套解析式简单得多，而且量级完全不同：筒壁截面积 106.8 mm²，浸 5 mm 就排开
 * 0.534 cm³ 的水（≈ 5.22 mN），是原来丝环（0.7965 mN）的 6.5 倍。
 */
export const RING_D_OUT = 35.00e-3;            // 外径 D₁ = 35.00 mm
export const RING_D_IN = 33.00e-3;             // 内径 D₂ = 33.00 mm
export const RING_WALL = (RING_D_OUT - RING_D_IN) / 2;   // 筒壁厚 1.00 mm
export const RING_H = 5.00e-3;                 // 筒高 5.00 mm
export const RING_D_MEAN = (RING_D_OUT + RING_D_IN) / 2; // 平均直径 34.00 mm
export const RING_MASS = 2.000e-3;             // 环 + 吊丝质量 2.000 g（电子天平）
export const CONTACT_LEN = Math.PI * (RING_D_OUT + RING_D_IN);  // 总接触长 0.2136283 m
export const RING_MEAN_CIRC = Math.PI * RING_D_MEAN;            // 平均周长 0.1068142 m
/** 筒壁的横截面积（环形）/ m² —— 浮力就看它乘浸入深度 */
export const RING_WALL_AREA = (Math.PI / 4) * (RING_D_OUT ** 2 - RING_D_IN ** 2);
export const RING_VOLUME = RING_WALL_AREA * RING_H;             // 筒壁体积 5.34e-7 m³

// ═══════════════════════════════════════════ 水温（= 室温）
/**
 * 本实验**不做恒温加热**：一杯水静置在台面上，水温就等于室温，
 * 所以只需让室温在一个小范围内可调（18 ~ 30 ℃，0.5 ℃ 一档），
 * 就能扫出 α(t) 这条曲线。默认取 20.0 ℃。
 */
export const T_MIN = 18;
export const T_MAX = 30;
export const T_STEP = 0.5;
export const T_DEFAULT = 20;                   // ℃

/**
 * 纯水的表面张力系数 / (N/m)。
 * 用 IAPWS R1-76 关联式（工业标准，0~374 ℃ 有效）：
 *     σ = B·τ^μ·(1 + b·τ),  τ = 1 − T/Tc
 *     B = 235.8 mN/m, b = −0.625, μ = 1.256, Tc = 647.096 K
 * 与常用数据表吻合到 0.1 mN/m 以内（20 ℃ 给 72.73 mN/m，表值 72.75）。
 */
export function waterSurfaceTension(T = T_DEFAULT) {
  const Tc = 647.096, B = 235.8e-3, b = -0.625, mu = 1.256;
  const tau = 1 - (T + 273.15) / Tc;
  if (tau <= 0) return 0;
  return B * Math.pow(tau, mu) * (1 + b * tau);
}

/** 纯水密度 / (kg/m³)，Tanaka 公式（用来算很小的一点浮力修正） */
export function waterDensity(T = T_DEFAULT) {
  const a1 = -3.983035, a2 = 301.797, a3 = 522528.9, a4 = 69.34881;
  const t = T;
  const rho = 999.974950 * (1 - ((t + a1) ** 2 * (t + a2)) / (a3 * (t + a4)));
  return rho;
}

/** 20 ℃ 的理论值，README 与结果框里直接引用它 */
export const ALPHA_20 = waterSurfaceTension(20);

// ═══════════════════════════════════════════ 力敏传感器
/**
 * 硅压阻式力敏传感器把"受力"变成电压：U = k·m。
 * ┌ k_true    仪器**实际**的灵敏度 —— 面板不会告诉你，只能靠砝码定标测出来；
 * └ k_nominal 铭牌上印的出厂标称值（±2 %），拿它算 α 会带进一个百分级系统误差。
 * 于是"实验 01 定标"不是走过场：不做的代价在实验 02 的结果里直接看得见。
 */
export const SENSOR_K_TRUE = 1.934;            // mV/g —— 真实灵敏度
export const SENSOR_K_NOMINAL = 1.900;         // mV/g —— 铭牌标称值
export const U_RES = 0.01;                     // 显示分辨力 0.01 mV
export const U_RANGE = 20.0;                   // 量程 0 ~ 20.00 mV（≈ 10.3 g ≈ 101 mN）
export const U_CAP_G = U_RANGE / SENSOR_K_TRUE;

/** 读数量化：屏上只出现 0.01 mV 的整数倍，记录/拟合/比较全部用这个值 */
export const displayedU = (U) => quantize(U, U_RES);

/**
 * 传感器读数 / mV。U = k·m，其中 m 是等效质量**以克计** ——
 * k 的单位是 mV/g，所以 N → g 要乘 1000/g（这一步漏掉会让读数差 1000 倍）。
 * @param {number} F 所受力 / N（向下为正）
 */
export function sensorReading(F, { k = SENSOR_K_TRUE } = {}) {
  return (k * (F / G) * 1e3);  // 已用空砝码盘调零，故无常数项
}

/** 由读数反推所受力 / N */
export function readingToForce(U, { k = SENSOR_K_TRUE } = {}) {
  return (U / k) * 1e-3 * G;
}

// ═══════════════════════════════════════════ 拉脱过程
/**
 * 提升高度 h：**环底面（筒的下沿）相对自由液面的高度**（m）。
 *   h < 0  环底浸在液体里 → 受浮力，读数比环重小（h ≤ −5 mm 时整只筒全浸没）
 *   h = 0  环底刚接触液面，也是液膜被拉起的起点
 *   h > 0  液膜被拉起，长度就是 h
 *
 * 为什么取"底面"而不是"中平面"：筒高 5 mm，液膜是从**下沿**长出来的，
 * 取底面之后 h 的物理含义与膜长完全一致（膜长 = h），不必到处再加 2.5 mm 的偏置。
 */
export const H_MIN = -5.0e-3;
export const H_MAX = 8.0e-3;
export const H_STEP = 0.5e-3;                  // 滑杆步进 0.5 mm

// 液膜形成的过渡段与断裂高度（现象学参数，见 README「物理模型」一节）
export const FILM_RISE_H0 = -0.5e-3;           // 膜开始形成：环底还在液面下 0.5 mm
export const FILM_RISE_SPAN = 1.2e-3;          // 升到"满力"所需高度
export const FILM_BREAK_H = 4.0e-3;            // 液膜断裂高度 4.0 mm
export const FILM_NECK_U = 0.75;               // 缩颈起点（相对断裂高度）

/**
 * 液膜"建立"因子：0（环还在液面下）→ 1（液膜已完全形成）。
 * 物理意义：环从液面下升出来时，接触线沿环的筒壁向上爬，
 * 液膜表面从"贴着液面"逐渐转到"竖直"，对环的竖直方向拉力从 0 涨到 αL。
 */
export function filmRamp(h) {
  return clamp((h - FILM_RISE_H0) / FILM_RISE_SPAN, 0, 1);
}

/**
 * 液膜"缩颈"因子：理想情况下液膜被拉成圆柱、力恒等于 αL；
 * 拉长到接近断裂高度时膜变薄、表面开始向内收缩，膜面偏离竖直方向 φ 角，
 * 有效力降为 αL·cosφ；φ 到达 π/2 时膜断。
 * u = h / FILM_BREAK_H，u ≤ FILM_NECK_U 时 φ = 0（平台段）。
 */
export function filmNeck(h) {
  const u = h / FILM_BREAK_H;
  if (u >= 1) return 0;
  if (u <= FILM_NECK_U) return 1;
  const phi = (Math.PI / 2) * ((u - FILM_NECK_U) / (1 - FILM_NECK_U));
  return Math.cos(phi);
}

/**
 * 环受到的浮力 / N。
 * 筒是**竖直薄壁圆筒**，只要知道底面浸入的深度 c 就够了：
 *     V(c) = A_wall · c,   A_wall = π(D₁² − D₂²)/4 = 106.81 mm²
 * c = −h 夹到 [0, 筒高 5 mm]：h ≥ 0 时环底离开液面，浮力归零；
 * h ≤ −5 mm 时整只筒都在水里，浮力封顶（20 ℃ 时 5.2245 mN）。
 *
 * ⚠ 只算**筒壁材料**排开的水 —— 筒上下贯通，筒腔里也灌满了水，那部分不产生浮力。
 *   所以这个数虽然比原来的"丝环"大 6.5 倍（0.80 → 5.22 mN），仍是同一个量级。
 */
export function ringBuoyancy(h, { T = T_DEFAULT, g = G } = {}) {
  const c = clamp(-h, 0, RING_H);
  return waterDensity(T) * g * RING_WALL_AREA * c;
}

/**
 * 传感器实际受到的拉力 / N。
 *   拉 = 环重 − 浮力 + 液膜的表面张力
 * h 超过断裂高度后液膜消失，读数回落到环重。
 */
export function pullForce(h, {
  T = T_DEFAULT, g = G, ringMass = RING_MASS,
  alpha = waterSurfaceTension(T),
  L = CONTACT_LEN,
} = {}) {
  const weight = ringMass * g;
  const buoy = ringBuoyancy(h, { T, g });      // 内部已按 [0, 筒高] 夹好
  const film = alpha * L * filmRamp(h) * filmNeck(h);
  return weight - buoy + film;
}

/** 该高度下**传感器显示**的读数 / mV（已按 0.01 mV 量化） */
export function pullReading(h, opts = {}) {
  const k = opts.k ?? SENSOR_K_TRUE;
  return displayedU(sensorReading(pullForce(h, opts), { k }));
}

/** 环重对应的读数 / mV（环悬在空气中） */
export function ringReading({ k = SENSOR_K_TRUE, ringMass = RING_MASS, g = G } = {}) {
  return displayedU(sensorReading(ringMass * g, { k }));
}

/** 拉起液膜时的理论峰值力 / N = 环重 + αL */
export function peakForce(T = T_DEFAULT, { g = G, ringMass = RING_MASS } = {}) {
  return ringMass * g + waterSurfaceTension(T) * CONTACT_LEN;
}

/** 拉脱曲线：h → 读数，用于画理论对照曲线 */
export function pullCurve(T = T_DEFAULT, n = 160, { k = SENSOR_K_TRUE, hMin = H_MIN, hMax = H_MAX } = {}) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const h = hMin + ((hMax - hMin) * i) / (n - 1);
    out.push({ x: h * 1e3, y: pullReading(h, { T, k }) });
  }
  return out;
}

// ═══════════════════════════════════════════ 最小二乘
/**
 * 一元线性最小二乘 y = a·x + b，附带斜率的**标准偏差 sa** 和相关系数 r²。
 * （与「亥姆霍兹」项目同一份实现：斜率的 A 类不确定度要拿它算。）
 */
export function linearFit(xs, ys) {
  const n = xs.length;
  if (n < 2) return { a: NaN, b: NaN, sa: NaN, sb: NaN, r2: NaN, n };
  const sx = xs.reduce((s, v) => s + v, 0);
  const sy = ys.reduce((s, v) => s + v, 0);
  const sxx = xs.reduce((s, v) => s + v * v, 0);
  const sxy = xs.reduce((s, v, i) => s + v * ys[i], 0);
  const syy = ys.reduce((s, v) => s + v * v, 0);
  const den = n * sxx - sx * sx;
  const a = den === 0 ? NaN : (n * sxy - sx * sy) / den;
  const b = (sy - a * sx) / n;
  const sxxC = sxx - (sx * sx) / n;
  const syyC = syy - (sy * sy) / n;
  const sxyC = sxy - (sx * sy) / n;
  const r2 = sxxC * syyC === 0 ? NaN : (sxyC * sxyC) / (sxxC * syyC);
  let sa = NaN;
  let sb = NaN;
  if (n > 2 && den !== 0) {
    let ss = 0;
    for (let i = 0; i < n; i++) ss += (ys[i] - (a * xs[i] + b)) ** 2;
    const s2 = ss / (n - 2);
    sa = Math.sqrt((n * s2) / den);
    sb = Math.sqrt((s2 * sxx) / den);
  }
  return { a, b, sa, sb, r2, n };
}

// ═══════════════════════════════════════════ 实验 01：传感器定标
export const CAL_N_STEP = 0.5e-3;              // 每 0.5 g 加一片砝码
export const CAL_N_POINTS = 10;                // 0.50 ~ 5.00 g

/** 定标用的砝码质量序列 / kg */
export function weightSeries(n = CAL_N_POINTS, step = CAL_N_STEP) {
  return Array.from({ length: n }, (_, i) => (i + 1) * step);
}

/**
 * 分析定标数据。
 * @param {{m:number,U:number}[]} records  m 单位 kg、U 单位 mV
 * @returns 斜率以 **mV/g** 给出（实验习惯），另附 mV/N
 */
export function analyzeCalib(records) {
  const pts = (records || []).filter((r) => Number.isFinite(r.m) && Number.isFinite(r.U));
  if (pts.length < 2) return { n: pts.length, ok: false };
  const xs = pts.map((r) => r.m * 1e3);          // 换算成 g，斜率自然落在 mV/g
  const ys = pts.map((r) => r.U);
  const fit = linearFit(xs, ys);
  const k = fit.a;                               // mV/g
  const kN = (k * 1e3) / G;                      // mV/N（F[N] → g 要乘 1000/g）
  const resids = xs.map((x, i) => ys[i] - (k * x + fit.b));
  const maxDev = Math.max(...resids.map(Math.abs));
  const full = Math.max(...ys) - Math.min(...ys);
  return {
    ok: Number.isFinite(k),
    n: pts.length,
    k,                    // mV/g
    b: fit.b,             // mV
    sa: fit.sa,
    sb: fit.sb,
    r2: fit.r2,
    kN,                   // mV/N（把力直接换算成读数用）
    maxDev,               // 最大绝对残差 / mV
    nonlinPct: full > 0 ? (maxDev / full) * 100 : NaN,   // 非线性度（相对满量程）
    kNominal: SENSOR_K_NOMINAL,
    kDevPct: relErrorPct(k, SENSOR_K_NOMINAL),           // 与铭牌标称值比
    kTrue: SENSOR_K_TRUE,                                // 只给验收探针用
    kTrueDevPct: relErrorPct(k, SENSOR_K_TRUE),          // 定标值与真值的偏差
  };
}

// ═══════════════════════════════════════════ 实验 02：拉脱法
/**
 * 分析拉脱数据。
 * @param {{h:number,U:number}[]} records   h 单位 m、U 单位 mV
 * @param {object} opt
 *   k       定标得到的灵敏度 / (mV/g)，缺省用标称值
 *   kFrom   'calib' | 'nominal'，只用于文案
 *   Uring   环重读数 / mV（"称量圆环"那一步）
 *   T       水温 / ℃
 *   D1, D2  环的内外径 / m（默认取本实验的环）
 */
export function analyzePull(records, {
  k = SENSOR_K_NOMINAL, kFrom = 'nominal', Uring = null, T = T_DEFAULT,
  D1 = RING_D_OUT, D2 = RING_D_IN, g = G,
} = {}) {
  const pts = (records || []).filter((r) => Number.isFinite(r.h) && Number.isFinite(r.U));
  const L = Math.PI * (D1 + D2);
  const alphaTheory = waterSurfaceTension(T);
  if (pts.length < 3 || !Number.isFinite(Uring)) {
    return { ok: false, n: pts.length, L, alphaTheory, k, kFrom, Uring, T };
  }

  const sorted = [...pts].sort((a, b) => a.h - b.h);
  // 峰值读数：取所有记录里最大的那个（可能不止一点在平台段上）
  let iMax = 0;
  for (let i = 1; i < sorted.length; i++) if (sorted[i].U > sorted[iMax].U) iMax = i;
  const uMax = sorted[iMax].U;
  const hPeak = sorted[iMax].h;

  // 平台段：所有 U 落在峰值 0.5 % 以内的点
  const tol = Math.max(0.5 * U_RES, uMax * 0.005);
  const plateau = sorted.filter((r) => uMax - r.U <= tol);
  const hP0 = Math.min(...plateau.map((r) => r.h));
  const hP1 = Math.max(...plateau.map((r) => r.h));

  // 断裂高度：峰值之后第一个回落到环重附近的点
  let hBreak = null;
  for (let i = iMax + 1; i < sorted.length; i++) {
    if (sorted[i].U - Uring <= tol) { hBreak = sorted[i].h; break; }
  }

  const mAlpha = (uMax - Uring) / k;             // g
  const FAlpha = (mAlpha * 1e-3) * g;            // N
  const alpha = FAlpha / L;                      // N/m
  const uAlpha = (U_RES / k) * 1e-3 * g / L;     // 量化带来的 α 分辨力 / (N/m)

  // 对照：忘记扣除环重会得到什么（警示项）
  const mTotal = uMax / k;
  const alphaNoRing = ((mTotal * 1e-3) * g) / L;

  return {
    ok: Number.isFinite(alpha) && alpha > 0,
    n: pts.length,
    k, kFrom,
    Uring, uMax, T,
    mRing: Uring / k,
    mAlpha,
    mTotal,
    FAlpha,                    // N
    alpha,                     // N/m
    alphaMnm: alpha * 1e3,     // mN/m
    alphaTheory,
    alphaTheoryMnm: alphaTheory * 1e3,
    devPct: relErrorPct(alpha, alphaTheory),
    uAlpha,
    uAlphaPct: (uAlpha / alpha) * 100,
    L,
    D1, D2,
    hPeak,
    plateau: [hP0, hP1],
    hBreak,
    alphaNoRing,               // 不扣环重的错值
    alphaNoRingMnm: alphaNoRing * 1e3,
    peakForce: mTotal * 1e-3 * g,
    // 与理论峰值的差别（理论峰值 = m_ring·g + αL）
    peakTheory: RING_MASS * g + alphaTheory * L,
  };
}

// ═══════════════════════════════════════════ 读数格式化（显示层用）
export const fmtU = (U, n = 2) => U.toFixed(n);
export const fmtMm = (h, n = 1) => (h * 1e3).toFixed(n);
export const fmtMN = (F, n = 3) => (F * 1e3).toFixed(n);
export const fmtAlpha = (a, n = 2) => (a * 1e3).toFixed(n);
