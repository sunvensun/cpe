/**
 * 偏振光的研究 —— 光学物理引擎
 * ════════════════════════════════════════════════════════════════
 * 纯函数实现，不依赖 DOM，可独立测试。
 *
 * 坐标与约定
 * ----------------------------------------------------------------
 * · 光沿 +z 传播；x 轴向右，y 轴向上（右手系）。
 * · 观察者位于 +z 处、迎着光看（朝 −z 方向看），此时看到的即 xOy 平面，
 *   与屏幕上"沿光束方向视图"的绘制方向一致。
 * · 旋向约定采用中文教材通用表述：
 *     迎着光看，电矢量逆时针旋转 → 左旋；顺时针 → 右旋。
 *   （注：不同教材约定不同，本文件在 UI 中会明确标注所采用的约定。）
 *
 * 重要性质
 * ----------------------------------------------------------------
 * 检偏器测得的强度 I(β) 与波片琼斯矩阵的相位符号约定无关：
 * e^{+iΓ} 与 e^{−iΓ} 给出的琼斯矢量互为复共轭，取模后完全相同。
 * 因此"可测量"的结论（强度、椭圆半轴比）不依赖约定，只有"左旋/右旋"
 * 这个命名会随约定翻转。
 */

export const PI = Math.PI;
export const TAU = Math.PI * 2;

// ══════════════════════════════════════════════════════════
//  一、马吕斯定律
// ══════════════════════════════════════════════════════════

/**
 * 马吕斯定律：I = I₀·cos²θ
 * @param {number} theta 检偏器与起偏器透振方向的夹角（弧度）
 * @returns {number} 归一化透射强度（0~1）
 */
export function malus(theta) {
  const c = Math.cos(theta);
  return c * c;
}

/** 自然光透过理想起偏器后强度减半 */
export const UNPOLARIZED_THROUGH_POLARIZER = 0.5;

// ══════════════════════════════════════════════════════════
//  二、菲涅耳公式 与 布儒斯特角
// ══════════════════════════════════════════════════════════

/**
 * 布儒斯特角（起偏角）：tan θ_B = n₂/n₁
 * @returns {number} 弧度
 */
export function brewsterAngle(n1, n2) {
  return Math.atan(n2 / n1);
}

/**
 * 由布儒斯特角反推介质折射率：n₂ = n₁·tan θ_B
 */
export function refractiveIndexFromBrewster(thetaB, n1 = 1.0) {
  return n1 * Math.tan(thetaB);
}

/**
 * 菲涅耳反射：返回振幅反射系数与强度反射率。
 *
 *   r_s = (n₁cosθᵢ − n₂cosθₜ) / (n₁cosθᵢ + n₂cosθₜ)
 *   r_p = (n₂cosθᵢ − n₁cosθₜ) / (n₂cosθᵢ + n₁cosθₜ)
 *   折射角由斯涅尔定律 n₁sinθᵢ = n₂sinθₜ 给出
 *
 * @param {number} thetaI 入射角（弧度）
 * @param {number} n1 入射侧折射率
 * @param {number} n2 折射侧折射率
 * @returns {{thetaT:number, rs:number, rp:number, Rs:number, Rp:number,
 *            totalInternal:boolean, RsNormal:number, RpNormal:number}}
 *          RsNormal / RpNormal 为相对垂直入射反射率的归一化值（便于绘图）
 */
export function fresnel(thetaI, n1, n2) {
  const sinT = (n1 / n2) * Math.sin(thetaI);

  // 全反射（本实验为空气→玻璃，不会发生，但保持健壮）
  if (Math.abs(sinT) > 1) {
    return {
      thetaT: NaN, rs: 1, rp: 1, Rs: 1, Rp: 1,
      totalInternal: true, RsNormal: 1, RpNormal: 1,
    };
  }

  const thetaT = Math.asin(sinT);
  const ci = Math.cos(thetaI);
  const ct = Math.cos(thetaT);

  const rs = (n1 * ci - n2 * ct) / (n1 * ci + n2 * ct);
  const rp = (n2 * ci - n1 * ct) / (n2 * ci + n1 * ct);

  // 垂直入射时的反射率，用作归一化基准
  const r0 = (n1 - n2) / (n1 + n2);
  const R0 = r0 * r0;

  return {
    thetaT,
    rs, rp,
    Rs: rs * rs,
    Rp: rp * rp,
    totalInternal: false,
    RsNormal: RsRaw(rs) / R0,
    RpNormal: RsRaw(rp) / R0,
  };

  function RsRaw(r) { return r * r; }
}

/**
 * 反射光的偏振度：(I_s − I_p)/(I_s + I_p)
 * 布儒斯特角处 = 1（完全线偏振）
 */
export function reflectedPolarizationDegree(thetaI, n1, n2) {
  const f = fresnel(thetaI, n1, n2);
  const s = f.Rs, p = f.Rp;
  if (s + p === 0) return 0;
  return (s - p) / (s + p);
}

/**
 * 入射光先经起偏器成为线偏振，再斜入射到玻璃表面。
 *
 * 设起偏器透振方向与入射面成 α 角：
 *   α = 0°  → 电矢量在入射面内（p 分量）
 *   α = 90° → 电矢量垂直于入射面（s 分量）
 *
 * 入射振幅按 cosα / sinα 分解到 p、s 两个方向，各自乘上对应的
 * 菲涅耳反射系数后，白屏（或探测器）上接收到的归一化光强为
 *
 *     I(θᵢ, α) = R_p(θᵢ)·cos²α + R_s(θᵢ)·sin²α
 *
 * 布儒斯特角处 R_p = 0；若同时把起偏器转到 α = 0°，则 I = 0，
 * 反射光在白屏上完全消光 —— 这正是实验中"找消光"的物理依据。
 *
 * 透射（进入玻璃）的分量为 T = 1 − I（无吸收时能量守恒）。
 *
 * @returns {{thetaT:number, Rs:number, Rp:number, Ip:number, Is:number,
 *            I:number, T:number, thetaB:number}}
 */
export function reflectedThroughPolarizer(thetaI, n1, n2, alpha) {
  const f = fresnel(thetaI, n1, n2);
  const cp = Math.cos(alpha), sp = Math.sin(alpha);
  const Ip = f.Rp * cp * cp;
  const Is = f.Rs * sp * sp;
  const I = Ip + Is;
  return {
    thetaT: f.thetaT,
    Rs: f.Rs, Rp: f.Rp,
    Ip, Is, I,
    T: Math.max(0, 1 - I),
    thetaB: Math.atan(n2 / n1),
  };
}

/**
 * 固定起偏器方位 α，扫描玻璃台转角，得到白屏光强曲线 I(θ)。
 */
export function reflectedSweep(n1, n2, alpha, steps = 180) {
  const data = [];
  for (let i = 0; i <= steps; i++) {
    const th = (i / steps) * (PI / 2 - 1e-4);
    const r = reflectedThroughPolarizer(th, n1, n2, alpha);
    data.push({ theta: th, deg: th * 180 / PI, I: r.I, Rs: r.Rs, Rp: r.Rp });
  }
  return data;
}

/**
 * 在给定 α 下，寻找使白屏光强最小的入射角。
 * α = 0 时该角即布儒斯特角（此时 I ≡ R_p，严格为零）。
 */
export function findExtinctionAngle(n1, n2, alpha, lo = 1e-3, hi = PI / 2 - 1e-3) {
  for (let i = 0; i < 200 && hi - lo > 1e-9; i++) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    if (reflectedThroughPolarizer(m1, n1, n2, alpha).I
      < reflectedThroughPolarizer(m2, n1, n2, alpha).I) hi = m2;
    else lo = m1;
  }
  return (lo + hi) / 2;
}

/**
 * 扫描入射角，返回反射率曲线。
 * 会同时标出布儒斯特角位置。
 */
export function fresnelSweep(n1, n2, steps = 180) {
  const thetaMax = Math.min(PI / 2 - 1e-6, PI / 2 - 1e-6);
  const data = [];
  for (let i = 0; i <= steps; i++) {
    const th = (i / steps) * thetaMax;
    const f = fresnel(th, n1, n2);
    data.push({
      theta: th,
      deg: th * 180 / PI,
      Rs: f.Rs,
      Rp: f.Rp,
      RsNormal: f.RsNormal,
      RpNormal: f.RpNormal,
    });
  }
  return data;
}

/**
 * 数值搜索 Rp 最小的入射角（即布儒斯特角），用于"自动测量"。
 * 采用三分搜索 + 细化，避免依赖解析解，更贴近真实实验的"找极小值"。
 */
export function findBrewsterByMinimum(n1, n2, tol = 1e-7) {
  let lo = 1e-4, hi = PI / 2 - 1e-4;
  for (let i = 0; i < 200 && hi - lo > tol; i++) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    if (fresnel(m1, n1, n2).Rp < fresnel(m2, n1, n2).Rp) hi = m2;
    else lo = m1;
  }
  return (lo + hi) / 2;
}

// ══════════════════════════════════════════════════════════
//  三、琼斯矩阵 与 波片 / 检偏器
// ══════════════════════════════════════════════════════════

/** 复数乘法：(a+bi)(c+di) */
function cmul(a, b) {
  return { re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re };
}

/**
 * 波片（相位延迟片）作用在偏振态上的琼斯矢量。
 *
 * 设起偏器方向为 x 轴，快轴与 x 轴夹角 α，波片相位延迟 Γ（四分之一波片 Γ = π/2）。
 * 标准琼斯矩阵形式：
 *     M = R(α)·diag(1, e^{iΓ})·R(−α)
 * 输入线偏振 [1, 0]ᵀ 后：
 *     E_x = cos²α + sin²α·e^{iΓ}
 *     E_y = sinα·cosα·(1 − e^{iΓ})
 *
 * @returns {{x:{re,im}, y:{re,im}}} 复振幅
 */
export function waveplateJones(alpha, gamma) {
  const c = Math.cos(alpha), s = Math.sin(alpha);
  const c2 = c * c, s2 = s * s, sc = s * c;
  const cosG = Math.cos(gamma), sinG = Math.sin(gamma);

  return {
    x: { re: c2 + s2 * cosG, im: s2 * sinG },
    y: { re: sc * (1 - cosG), im: -sc * sinG },
  };
}

/** 四分之一波片（Γ = π/2）作用于线偏振光 */
export function quarterWavePlate(alpha) {
  return waveplateJones(alpha, PI / 2);
}

/**
 * 检偏器（透振方向与 x 轴夹角 β）后的相对强度。
 *
 *   E_out = E_x·cosβ + E_y·sinβ
 *   I = |E_out|²
 *
 * 此处取模，故结果与 e^{±iΓ} 的符号约定无关。
 */
export function analyzerIntensity(jones, beta) {
  const C = Math.cos(beta), S = Math.sin(beta);
  const re = jones.x.re * C + jones.y.re * S;
  const im = jones.x.im * C + jones.y.im * S;
  return re * re + im * im;
}

/**
 * 旋转检偏器一周，得到强度极大/极小值及对应角度。
 * I(β) = (S₀ + S₁cos2β + S₂sin2β)/2
 */
export function analyzerScan(jones, steps = 720) {
  let Imax = -Infinity, Imin = Infinity;
  let betaMax = 0, betaMin = 0;
  const curve = [];
  for (let i = 0; i <= steps; i++) {
    const b = (i / steps) * TAU;
    const I = analyzerIntensity(jones, b);
    curve.push({ beta: b, deg: b * 180 / PI, I });
    if (I > Imax) { Imax = I; betaMax = b; }
    if (I < Imin) { Imin = I; betaMin = b; }
  }
  return { Imax, Imin, betaMax, betaMin, curve };
}

// ══════════════════════════════════════════════════════════
//  四、偏振椭圆与斯托克斯参量
// ══════════════════════════════════════════════════════════

/**
 * 由琼斯矢量求偏振椭圆的几何参数（解析解，比数值采样更稳）。
 *
 *   S₀ = |Ex|² + |Ey|²
 *   S₁ = |Ex|² − |Ey|²
 *   S₂ = 2·Re(Ex*·Ey)
 *   S₃ = 2·Im(Ex*·Ey)
 *
 *   半轴：a² = (S₀ + √(S₁²+S₂²))/2 ,  b² = (S₀ − √(S₁²+S₂²))/2
 *   方位角：tan2ψ = S₂ / S₁
 *   椭圆率角：sin2χ = S₃ / S₀
 *
 * @returns 含 a, b, psi(rad), chi(rad), ellipticity(b/a), handedness 等
 */
export function polarizationEllipse(jones) {
  const { x, y } = jones;

  const S0 = x.re * x.re + x.im * x.im + y.re * y.re + y.im * y.im;
  const S1 = x.re * x.re + x.im * x.im - (y.re * y.re + y.im * y.im);
  // Ex* · Ey = (xr − i·xi)(yr + i·yi)
  const pRe = x.re * y.re + x.im * y.im;
  const pIm = x.re * y.im - x.im * y.re;
  const S2 = 2 * pRe;
  const S3 = 2 * pIm;

  const sqrtTerm = Math.sqrt(S1 * S1 + S2 * S2);
  const a = Math.sqrt(Math.max(0, (S0 + sqrtTerm) / 2));  // 半长轴
  const b = Math.sqrt(Math.max(0, (S0 - sqrtTerm) / 2));  // 半短轴

  const psi = 0.5 * Math.atan2(S2, S1);        // 方位角
  const chi = 0.5 * Math.asin(S0 > 1e-12 ? clamp(S3 / S0, -1, 1) : 0); // 椭圆率角

  const ellipticity = a > 1e-12 ? b / a : 0;   // 0 = 线偏振, 1 = 圆偏振

  // 判定偏振类型
  let kind;
  if (ellipticity < 1e-3) kind = 'linear';
  else if (ellipticity > 0.999) kind = 'circular';
  else kind = 'elliptical';

  // 旋向：由轨迹时间演化方向的数值判定（迎着光看）
  // 在 t=0 处取 E 与 dE/dt 的叉积 z 分量；>0 为逆时针 → 左旋
  const handed = traceHandedness(x, y);

  return {
    S0, S1, S2, S3,
    a, b, psi, chi, ellipticity, kind,
    handedness: handed,                     // 'left' | 'right'
    handednessCN: handed === 'left' ? '左旋' : '右旋',
    handednessArrow: handed === 'left' ? '逆时针' : '顺时针',
    degreeOfPolarization: Math.hypot(S1, S2, S3) / (S0 || 1),
  };
}

function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

/**
 * 由时间轨迹判定旋向。
 * E(t) = (xr·cos t − xi·sin t, yr·cos t − yi·sin t)
 * 取 t=0：E(0) = (xr, yr)，E'(0) = (−xi, −yi)
 * 叉积 z 分量 = E_x·E'_y − E_y·E'_x = xr·(−yi) − yr·(−xi) = xi·yr − xr·yi
 * > 0 → 由 x 轴向 y 轴方向转 → 逆时针（迎着光看）→ 左旋
 */
function traceHandedness(x, y) {
  const cross = x.im * y.re - x.re * y.im;
  if (Math.abs(cross) < 1e-12) return 'linear';
  return cross > 0 ? 'left' : 'right';
}

/**
 * 生成偏振椭圆的参数化轨迹函数。
 * E(t) = Re[ (x, y)·e^{iωt} ]
 * @returns {(t:number)=>{ex:number, ey:number}}
 */
export function ellipseTraceFn(jones) {
  const { x, y } = jones;
  return (t) => ({
    ex: x.re * Math.cos(t) - x.im * Math.sin(t),
    ey: y.re * Math.cos(t) - y.im * Math.sin(t),
  });
}

/**
 * 生成沿传播方向的空间轨迹（用于 3D 螺旋线绘制）。
 * E(z, 0) = Re[ (x, y)·e^{−ikz} ]
 * @param {number} k 波数，控制单位长度内的旋转圈数
 */
export function spatialTraceFn(jones, k) {
  const { x, y } = jones;
  return (z) => {
    const phi = -k * z;
    const c = Math.cos(phi), s = Math.sin(phi);
    return {
      ex: x.re * c - x.im * s,
      ey: y.re * c + y.im * s,
    };
  };
}

/**
 * 完整求解：线偏振光经过快轴角为 α 的 1/4 波片后的偏振态。
 */
export function solveWaveplate(alpha, gamma = PI / 2) {
  const jones = waveplateJones(alpha, gamma);
  const ellipse = polarizationEllipse(jones);
  const scan = analyzerScan(jones);
  return { jones, ellipse, scan };
}

/**
 * 角度归一化到 [0, 360)
 */
export function normDeg(deg) {
  return ((deg % 360) + 360) % 360;
}

/** 弧度 → 角度 */
export function deg(rad) { return rad * 180 / PI; }
/** 角度 → 弧度 */
export function rad(d) { return d * PI / 180; }

/**
 * 数值格式化
 */
export function fmt(v, digits = 2) {
  if (!isFinite(v)) return '—';
  if (v !== 0 && (Math.abs(v) < 1e-3 || Math.abs(v) >= 1e5)) return v.toExponential(3);
  return v.toFixed(digits);
}
