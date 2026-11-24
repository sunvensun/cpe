/**
 * 分光计实验 · 物理引擎
 * ════════════════════════════════════════════════════════════════
 * 纯函数、不碰 DOM、不引用 three.js —— 可以在 node 里直接单测。
 *
 * 约定：
 *   · 所有对外接口的角度单位是**度**（内部换算成弧度），波长是 **nm**；
 *   · 「读数」一律指度盘读数（0~360°），不是入射角；
 *   · 仪器真值集中放在 INSTR 里，读数模拟（游标量化、偏心）单独一组函数。
 *
 * ── 三棱镜的几何关系（本实验的全部物理） ──────────────────────
 *   入射角 i₁ → 第一面折射 r₁：sin i₁ = n·sin r₁
 *   顶角        A = r₁ + r₂
 *   第二面出射 i₂：sin i₂ = n·sin r₂
 *   偏向角      δ = i₁ + i₂ − A
 *   最小偏向（i₁ = i₂）时： n = sin((A + δ_min)/2) / sin(A/2)
 * 最后这个式子就是「测最小偏向角求折射率」的全部依据。
 */

export const TAU = Math.PI * 2;
export const deg = (r) => (r * 180) / Math.PI;
export const rad = (d) => (d * Math.PI) / 180;
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const normDeg = (a) => ((a % 360) + 360) % 360;

export const fmt = (v, n = 2) => (Number.isFinite(v) ? v.toFixed(n) : '—');

/** 两角之差，归一到 (−180, 180] */
export function deltaDeg(a, b) {
  let d = normDeg(a - b);
  if (d > 180) d -= 360;
  return d;
}

/* ═══════════════════════════════════════════ 仪器真值 */

export const INSTR = {
  // ── 钠光灯：D 双线（589.0 / 589.6 nm，平均 589.3 nm）
  lambdaD: 589.3,
  lambdaD2: 589.0,          // D₂ 线（较强）
  lambdaD1: 589.6,          // D₁ 线
  // ── 三棱镜：等边 K9 玻璃
  prismA: 60.0,             // 顶角 A / °（真值，学生要测的也是它）
  nD: 1.5163,               // 对钠黄光的折射率（真值）
  // ── 度盘与游标
  plateStep: 0.5,           // 度盘最小分度 / °（= 30′）
  vernierDiv: 30,           // 游标分度数 → 精度 = 0.5° / 30 = 1′
  // ── 偏心（度盘中心与仪器中心不重合）
  ecc: 0.022,               // 偏心引起的读数偏差幅值 / °（≈1.3′）
  eccPhase: 47,             // 偏心方位 / °
  // ── 望远镜
  scopeFov: 1.2,            // 目镜视场全角 / °（±0.6°）
  // ── 平行光管
  slitWidth: 0.06,          // 狭缝宽度 / mm（影响谱线宽度）
};

/** 游标精度（度）：0.5° / 30 = 1/60° = 1′ */
export const VERNIER_RES = INSTR.plateStep / INSTR.vernierDiv;

/* ═══════════════════════════════════════════ 色散 */

/**
 * Cauchy 色散 n(λ) = C + B/λ²
 * 参数由 K9 玻璃的 n_F / n_C 标定，保证 n(589.3 nm) ≈ INSTR.nD。
 * 钠双线间距只有 0.6 nm，折射率差约 4.5×10⁻⁵ —— 分光计分辨不开（见 dualtLineSep）。
 */
const CAUCHY = (() => {
  const lF = 486.1, lC = 656.3;
  const nF = 1.52238, nC = 1.51432;
  const B = (nF - nC) / (1 / (lF * lF) - 1 / (lC * lC));
  const C = nC - B / (lC * lC);
  return { B, C };
})();

export const nOfLambda = (lam) => CAUCHY.C + CAUCHY.B / (lam * lam);

/** 两条钠线在最小偏向位置上的角分离 / ′（教材结论：分光计分辨不开） */
export function sodiumLineSeparation(A = INSTR.prismA, n = INSTR.nD) {
  const dn = Math.abs(nOfLambda(INSTR.lambdaD2) - nOfLambda(INSTR.lambdaD1));
  const dDeltaDn = (2 * Math.sin(rad(A / 2))) / Math.sqrt(1 - (n * Math.sin(rad(A / 2))) ** 2);
  return { dn, sepDeg: dn * dDeltaDn, sepMin: deg(dn * dDeltaDn) * 60 };
}

/* ═══════════════════════════════════════════ 棱镜 */

/**
 * 偏向角。i1 为入射角（°），A 顶角（°），n 折射率。
 * 返回 { r1, r2, i2, delta, tir }（全部为度）。tir = true 时第二面全反射、无出射光。
 */
export function prismDeviation(i1, A = INSTR.prismA, n = INSTR.nD) {
  const s1 = Math.sin(rad(i1)) / n;
  if (Math.abs(s1) > 1) return { r1: NaN, r2: NaN, i2: NaN, delta: NaN, tir: true };
  const r1 = deg(Math.asin(s1));
  const r2 = A - r1;
  const s2 = n * Math.sin(rad(r2));
  if (r2 <= 0) return { r1, r2, i2: NaN, delta: NaN, tir: false, behind: true };
  if (Math.abs(s2) > 1) return { r1, r2, i2: NaN, delta: NaN, tir: true };
  const i2 = deg(Math.asin(s2));
  return { r1, r2, i2, delta: i1 + i2 - A, tir: false };
}

/** 最小偏向角 δ_min（°）—— δ 对 i₁ 的极小值，解析式 */
export function minDeviation(A = INSTR.prismA, n = INSTR.nD) {
  const s = n * Math.sin(rad(A / 2));
  if (s > 1) return NaN;
  return 2 * deg(Math.asin(s)) - A;
}

/** 最小偏向对应的入射角 i₁ = i₂（°） */
export function minDeviationAngle(A = INSTR.prismA, n = INSTR.nD) {
  const s = n * Math.sin(rad(A / 2));
  return s > 1 ? NaN : deg(Math.asin(s));
}

/** 由顶角与最小偏向角反解折射率 —— 本实验的核心公式 */
export function nFromMinDeviation(A, delta) {
  return Math.sin(rad((A + delta) / 2)) / Math.sin(rad(A / 2));
}

/** ∂n/∂δ（**每弧度**，不是每度）—— 误差传递用 */
export function dnDdelta(A, delta) {
  return (0.5 * Math.cos(rad((A + delta) / 2))) / Math.sin(rad(A / 2));
}

/** ∂n/∂A（每弧度） */
export function dnDapex(A, delta) {
  const h = rad((A + delta) / 2);
  const a2 = rad(A / 2);
  return (0.5 * Math.cos(h)) / Math.sin(a2) - (0.5 * Math.sin(h) * Math.cos(a2)) / Math.sin(a2) ** 2;
}

/**
 * 等边棱镜两个反射面的法线方位：给定棱镜方位 φ（第一个面的法线），
 * 第二个面的法线与它相隔 (180° − A) = 120°。
 * 自准直调望远镜、自准直测顶角都用这个关系。
 */
export function faceNormals(phi, A = INSTR.prismA) {
  return [normDeg(phi), normDeg(phi + 180 - A)];
}

/** δ(i₁) 曲线，给图表用：n 个点，覆盖 [i1Min, i1Max] */
export function deviationCurve(i1Min, i1Max, nPts = 90, A = INSTR.prismA, n = INSTR.nD) {
  const out = [];
  for (let k = 0; k <= nPts; k++) {
    const i1 = i1Min + ((i1Max - i1Min) * k) / nPts;
    const d = prismDeviation(i1, A, n);
    out.push({ i1, delta: d.tir ? NaN : d.delta, tir: d.tir });
  }
  return out;
}

/* ═══════════════════════════════════════════ 自准直法测顶角 */

/**
 * 自准直法：望远镜光轴分别垂直于棱镜两个面时，两次读数之差等于 (180° − A)。
 *   A = 180° − |Δθ|
 * @param {number} t1 第一个面的读数 / °
 * @param {number} t2 第二个面的读数 / °
 */
export function apexFromSelfCollimation(t1, t2) {
  const d = Math.abs(deltaDeg(t2, t1));
  return 180 - d;
}

/** 由顶角反推两法线夹角（用于视场/场景判断望远镜该转到哪） */
export const normalSeparation = (A = INSTR.prismA) => 180 - A;

/* ═══════════════════════════════════════════ 平行光法（反射法）测顶角 */

/**
 * 平行光法的反射光方位：平行光管沿 −z 出射（入射光传播方向方位 = 180°），
 * 照射到棱镜的一个折射面（面法线方位 = normalAz）后反射。
 * 反射光方位 = 2 × 法线方位 − 入射方位 = 2·normalAz − 180°。
 *
 * 两个面分别反射 → 两次反射像的方位差 = 2 × 法线夹角 = 2 × (180° − A)，
 * 所以 A = 180° − |Δθ| / 2。这就是「平行光法（反射法）测顶角」。
 *
 * @param {number} normalAz 面法线方位 / °
 * @returns {number} 反射光（钠光像）方位 / °
 */
export function reflectAzimuth(normalAz) {
  return normDeg(2 * normalAz - 180);
}

/** 平行光法测顶角：两次反射像的读数差 Δθ → A = |Δθ| / 2 */
export function apexFromReflection(t1, t2) {
  const d = Math.abs(deltaDeg(t2, t1));
  return d / 2;
}

/* ═══════════════════════════════════════════ 度盘读数（游标） */

/**
 * 游标读数：度盘 0.5° 一格，游标 30 分度，精度 1′。
 *
 * 读数 = 度盘上「游标零线越过的那一格」+ 游标上「与度盘刻线对齐那一格」× 1′。
 * 这里用解析方式模拟：把角度分解成 0.5° 的整数倍 + 余量，余量按 1′ 量化。
 *
 * @returns {{ deg:number, min:number, total:number, base:number, k:number }}
 *          deg/min = 读数（度 + 分），total = 十进制度，base = 度盘整格，k = 游标格号
 */
export function readVernier(theta, plateStep = INSTR.plateStep, div = INSTR.vernierDiv) {
  const t = normDeg(theta);
  const per = plateStep / div;              // 游标每格对应的角度（1′）
  let k = Math.round((t % plateStep) / per);
  let base = Math.floor(t / plateStep) * plateStep;
  if (k >= div) { base += plateStep; k = 0; }
  const total = base + k * per;
  const d = Math.floor(base + 1e-9);
  const m = Math.round((base - d) * 60 + k * (per * 60));
  return { deg: d, min: m, total, base, k };
}

/** 双游标读数：两个游标相隔 180°，度盘偏心使两者各带反向误差，取平均即消除 */
export function readDualVernier(theta, ecc = INSTR.ecc, phase = INSTR.eccPhase) {
  const t = normDeg(theta);
  const e = ecc * Math.sin(rad(t - phase));      // 偏心带来的读数偏差 / °
  const a = readVernier(t + e);
  const b = readVernier(t + 180 - e);
  const mean = normDeg(a.total + deltaDeg(b.total, a.total + 180) / 2);
  return {
    a, b, mean,
    eccError: e * 60,                            // 单个游标的偏心误差 / ′
    spanError: deltaDeg(b.total, a.total + 180) * 60, // 两游标相对 180° 的偏差 / ′
  };
}

/** 格式化度分：134°30′ */
export function fmtDM(deg_, min_) {
  const d = Math.floor(deg_ + 1e-9);
  const m = Math.round(min_ + (deg_ - d) * 60);
  const carry = m >= 60 ? 1 : 0;
  const mm = carry ? m - 60 : m;
  return `${String(d + carry).padStart(3, ' ')}°${String(mm).padStart(2, '0')}′`;
}

export const fmtVernier = (v) => fmtDM(v.deg, v.min);

/**
 * 度分秒（秒取整）：双游标取平均后精度到 0.5′，用 °/′/″ 才显示得出来。
 * 单游标读数只有 1′，用 fmtVernier 就够。
 */
export function fmtDMS(theta) {
  const t = normDeg(theta);
  let d = Math.floor(t + 1e-9);
  let m = Math.floor((t - d) * 60 + 1e-9);
  let s = Math.round(((t - d) * 60 - m) * 60);
  if (s >= 60) { s -= 60; m += 1; }
  if (m >= 60) { m -= 60; d += 1; }
  return `${String(d).padStart(3, ' ')}°${String(m).padStart(2, '0')}′${String(s).padStart(2, '0')}″`;
}

/* ═══════════════════════════════════════════ 教材口径：双游标四读数测顶角 */

/**
 * 平行光法（反射法）：A = (|θa − θa′| + |θb − θb′|) / 4
 * 教材 3-34：两个游标各测两反射像，取平均消偏心；单游标的两像夹角是 2A。
 */
export function apexFromReflection4(a1, b1, a2, b2) {
  const dA = Math.abs(deltaDeg(a2, a1));
  const dB = Math.abs(deltaDeg(b2, b1));
  return (dA + dB) / 4;
}

/**
 * 自准法（法线法）：望远镜转过的角 φ = (|θa − θa′| + |θb − θb′|) / 2，
 * 顶角 A = 180° − φ（两法线夹角 = 180° − A）。
 */
export function apexFromSelf4(a1, b1, a2, b2) {
  const dA = Math.abs(deltaDeg(a2, a1));
  const dB = Math.abs(deltaDeg(b2, b1));
  return 180 - (dA + dB) / 2;
}

/** 单游标测得的转角（用于表格里的 φⅠ / φⅡ 两列）/ ° */
export const turnOf = (t1, t2) => Math.abs(deltaDeg(t2, t1));

/** 样本标准偏差（n − 1） */
export function stdDev(arr) {
  const v = (arr || []).filter((x) => Number.isFinite(x));
  if (v.length < 2) return NaN;
  const m = v.reduce((a, b) => a + b, 0) / v.length;
  return Math.sqrt(v.reduce((a, b) => a + (b - m) * (b - m), 0) / (v.length - 1));
}

/** 两个读数的平均值（自动处理跨 0°/360°） */
export function meanReading(t1, t2) {
  return normDeg(t1 + deltaDeg(t2, t1) / 2);
}

/* ═══════════════════════════════════════════ 谱线与视场 */

/**
 * 望远镜/载物台方位与谱线位置的关系（视场用）。
 *
 * 模型：平行光管固定沿 +z 出射；不放棱镜时望远镜在 θ₀（直进方向）看到狭缝像。
 * 放上棱镜、载物台转角为 φ 时，入射角 i₁ = φ，谱线出现在 θ₀ + δ(φ) 方向。
 * 「最小偏向」= δ 对 φ 的极小值，此时顺时针/逆时针转动载物台，谱线移动方向发生反转。
 */
export function lineAzimuth(theta0, i1, A = INSTR.prismA, n = INSTR.nD) {
  const d = prismDeviation(i1, A, n);
  return { azimuth: normDeg(theta0 + (d.tir ? 0 : d.delta)), delta: d.delta, tir: d.tir, ...d };
}

/**
 * 最小偏向位置的搜索辅助：给定当前转角，返回"再往哪边转偏向角会变小"。
 * 返回 −1 / 0 / +1：0 表示已经到达（在容差内）。
 */
export function minDeviationHint(i1, A = INSTR.prismA, n = INSTR.nD, tol = 0.4) {
  const iMin = minDeviationAngle(A, n);
  const d = i1 - iMin;
  if (Math.abs(d) < tol) return 0;
  return d > 0 ? -1 : +1;   // i₁ 偏大 → 往小转
}

/* ═══════════════════════════════════════════ 误差与结果 */

/**
 * 由测得的 A 与 δ 算折射率，并给出误差估计。
 * @param {number} A      测得顶角 / °
 * @param {number} delta  测得最小偏向角 / °
 * @param {number} resDeg 单次读数的分辨力 / °（游标 1′ = 1/60）
 */
export function refractiveIndexResult(A, delta, resDeg = VERNIER_RES) {
  const n = nFromMinDeviation(A, delta);
  const nTrue = INSTR.nD;
  // ★ 读数的不确定度是"度"，而灵敏度 ∂n/∂δ 是"每弧度"—— 必须先换算，否则差 57.3 倍
  const uDelta = rad(resDeg / Math.SQRT2);     // 两次读数取差 → 合成不确定度
  const uA = rad(resDeg / Math.SQRT2);
  const gD = dnDdelta(A, delta);
  const gA = dnDapex(A, delta);
  const u = Math.sqrt((gD * uDelta) ** 2 + (gA * uA) ** 2);
  return {
    n,
    nTrue,
    absErr: n - nTrue,
    relErr: ((n - nTrue) / nTrue) * 100,
    u,
    uRel: (u / n) * 100,
    dn_dDelta: gD,
    dn_dA: gA,
  };
}

/**
 * 顶角测量结果的误差估计（自准直法，两次读数）
 */
export function apexResult(A, resDeg = VERNIER_RES) {
  return {
    A,
    ATrue: INSTR.prismA,
    absErr: A - INSTR.prismA,
    u: Math.SQRT2 * resDeg / Math.SQRT2,   // 两读数各 ±res/√2
  };
}

/* ═══════════════════════════════════════════ 钠光视场用的色彩 */

/**
 * 钠黄光在屏幕上的颜色。589.3 nm 是单色光，但显示屏无法表现纯光谱色，
 * 这里取一个"钠黄"的代表色（深色背景下发光 / 浅色背景下压深）。
 */
export const SODIUM = {
  dark: '#ffc940',
  light: '#8a5a00',
  glowDark: 'rgba(255,201,64,0.85)',
  glowLight: 'rgba(138,90,0,0.55)',
};
