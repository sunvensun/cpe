/**
 * 波尔共振（实验 4.4）—— 物理引擎
 *
 * 纯函数、不碰 DOM，可用 node 单测。
 *
 * 教材模型（式 4-44 ~ 4-53）：
 *   阻尼/自由振动   θ'' + 2βθ' + ω0²θ = 0        →  θ = A0 e^{−βt} cos(ωt)
 *                    β = (1/nT)·ln(A0/An)          （4-49）
 *                    T = 2π/ω = 2π/√(ω0²−β²)       —— ★ 有阻尼时周期比 T0 略长
 *   受迫振动        θ'' + 2βθ' + ω0²θ = h cos(ωt)
 *                    A = h / √[(ω0²−ω²)² + 4β²ω²]           （4-52）
 *                    tanφ = 2βω / (ω0²−ω²)                 （4-53）
 *                    h = ω0²·θ0（θ0 = 外力矩对应的"静角幅度"）
 *   共振频率        ω_res = √(ω0² − 2β²)，A_max = h/(2β√(ω0²−β²))
 *
 * ★ 本模型的标定依据（都落在真实仪器的量级里）：
 *   摆轮 I ≈ 0.0207 kg·m²、蜗卷弹簧 c ≈ 0.52 N·m/rad → ω0 ≈ 5.0 rad/s、T0 ≈ 1.25 s；
 *   加 20 g 砝码经棉线驱动传感器转盘（半径 r），这是仪器自带的小阻尼，
 *   对应 β0 ≈ 0.030 s⁻¹（10 个周期后振幅降到约 69 %）；
 *   阻尼线圈通电后 β 随电流近似线性增大，0.6 A 时 β ≈ 0.60 s⁻¹（10 周期几乎停摆）。
 */
import { INSTR, ampOfVolt, voltOfAmp } from './instr.js';

export { INSTR, ampOfVolt, voltOfAmp };

const TAU = Math.PI * 2;
const DEG = 180 / Math.PI;
export const deg = (rad) => rad * DEG;
export const rad = (d) => d / DEG;

// ═══════════════════════════════════════ 角度约定
/**
 * 摆轮角位置 θ（rad）的**符号约定**：以平衡位置为 0，逆时针为正。
 * 外刻度盘 0° 在正上方，指针示数 = |θ| 折算成度（0~180°）。
 */
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const fmt = (v, n = 2) => (Number.isFinite(v) ? v.toFixed(n) : '—');

// ═══════════════════════════════════════ 固有频率
/**
 * 固有圆频率 ω0（rad/s）—— 由蜗卷弹簧的弹性系数决定，与环境温度无强相关。
 * 教材没有给具体数值；这里取 T0 = 2π/ω0 ≈ 1.25 s（真实波尔摆的典型值）。
 */
export function omega0() {
  return TAU / INSTR.T0;
}

/** 无阻尼周期 T0 = 2π/ω0 */
export function period0() {
  return INSTR.T0;
}

/** 有阻尼时的周期 T = 2π/√(ω0²−β²)   —— 略大于 T0 */
export function periodDamped(beta) {
  const w = omega0();
  const wd = Math.sqrt(Math.max(1e-9, w * w - beta * beta));
  return TAU / wd;
}

// ═══════════════════════════════════════ 阻尼系数
/**
 * β 与阻尼电流 Iβ 的关系：**β = β0 + kβ·Iβ²**（抛物线）
 *   β0：仪器自带阻尼（棉线、砝码、空气）—— 电流为 0 时也测得出来的那个值
 *   kβ：线圈的阻尼系数 —— 电磁阻尼由**涡流/磁场力**产生，B ∝ I，阻尼功率 ∝ B² ∝ I²，
 *       所以 β 随 I **平方增长**（不是直线）。教材按线性近似作图，这里按物理用抛物线。
 *   ★ I=0 时 β 不为 0，这正是"自由振动其实也有阻尼"的物理事实。
 */
export function betaOf(current) {
  const I = clamp(current, 0, INSTR.iMax);
  return INSTR.beta0 + INSTR.kBeta * I * I;
}

/** 反过来：要得到某个 β，需要多大电流（用于 03 里按 β 反查电压） */
export function currentOf(beta) {
  return clamp(Math.sqrt(Math.max(0, (beta - INSTR.beta0) / INSTR.kBeta)), 0, INSTR.iMax);
}

// ═══════════════════════════════════════ 自由 / 阻尼振动
/**
 * 阻尼振动的角位置（解析解，式 4-47）
 *   θ(t) = A0·exp(−βt)·cos(ω_d t)，ω_d = √(ω0²−β²)
 *   ★ 用**解析解**而不是数值积分：数值积分在长时段上会累积误差，
 *     而解析解保证"10 个周期后振幅正好是 A0·e^{−β·10T}"，与式 4-49 自洽。
 */
export function thetaDamped(t, A0, beta) {
  const w = omega0();
  const wd = Math.sqrt(Math.max(1e-9, w * w - beta * beta));
  return A0 * Math.exp(-beta * t) * Math.cos(wd * t);
}

/**
 * 测一次"阻尼振动"：释放后摆动 n 个周期
 * 返回 { t, An, beta, T, A0 }
 *   ★ 读数按刻度盘量化（0.5°），与真机读数一致 —— 误差就来自这里，不额外加随机数
 */
export function measureDamped({ A0deg, current = 0, n = INSTR.nCycles }) {
  const beta = betaOf(current);
  const T = periodDamped(beta);
  const t = n * T;
  const A0 = rad(A0deg);
  // 第 n 个周期时的振幅：包络 exp(−βt)，cos 在 t=nT 时正好回到峰值
  const An = A0 * Math.exp(-beta * t);
  const AnRead = quantAngle(An);
  const A0Read = quantAngle(A0);
  const tRead = quantTime(t);
  // ★ 反解 β 用的是**读数**（学生手里只有这两个数），所以结果会与真 β 略有差别
  const betaMeas = Math.log(A0Read / AnRead) / tRead;
  return {
    A0deg, A0: A0Read * DEG, An: AnRead * DEG, AnRad: AnRead, t: tRead, T,
    beta, betaMeas, n,
    // 10 周期后振幅衰减到多少（%），用来看"还能不能测"
    keep: Math.exp(-beta * t) * 100,
  };
}

// ═══════════════════════════════════════ 受迫振动
/**
 * 稳态幅频 / 相频（式 4-52、4-53）
 * @param w    驱动圆频率（rad/s）
 * @param beta 阻尼系数（s⁻¹）
 * @returns { A, Adeg, phiRad, phiDeg }  A 为角振幅（rad）
 */
export function steadyState(w, beta) {
  const w0 = omega0();
  const h = w0 * w0 * rad(INSTR.theta0);     // 外力矩角幅度 θ0 对应的 h
  const d1 = w0 * w0 - w * w;
  const d2 = 2 * beta * w;
  const A = h / Math.sqrt(d1 * d1 + d2 * d2);
  // tanφ = 2βω/(ω0²−ω²)，用 atan2 才能正确跨过 π/2
  const phi = Math.atan2(d2, d1);
  return { A, Adeg: A * DEG, phiRad: phi, phiDeg: phi * DEG };
}

/** 共振圆频率 ω_res = √(ω0²−2β²)，且需 ω_res 为实数（β < ω0/√2） */
export function omegaRes(beta) {
  const w0 = omega0();
  const v = w0 * w0 - 2 * beta * beta;
  return v > 0 ? Math.sqrt(v) : NaN;
}

/** 共振时的最大角振幅（度） */
export function ampRes(beta) {
  const wr = omegaRes(beta);
  if (!Number.isFinite(wr)) return steadyState(0.02, beta).Adeg;
  return steadyState(wr, beta).Adeg;
}

// ═══════════════════════════════════════ 驱动（PWM 电机）
/**
 * PWM 频率 → 电机转速（r/min）→ 驱动圆频率 ω
 *   教材：电机转速 30~45 r/min 连续可调，对应外力矩 0.5~0.75 Hz
 *   本仪器 PWM 设 800~1080 Hz，对应的正是这一段（近似线性、略带弯曲）
 */
export function rpmOfPwm(pwm) {
  const p = clamp(pwm, INSTR.pwmMin, INSTR.pwmMax);
  // 800 Hz → 30 r/min，1080 Hz → 45 r/min，中间近似线性（真机有一段非线性，这里取线性）
  const k = (INSTR.rpmMax - INSTR.rpmMin) / (INSTR.pwmMax - INSTR.pwmMin);
  return INSTR.rpmMin + k * (p - INSTR.pwmMin);
}

/** PWM 频率 → 驱动圆频率 ω（rad/s） */
export function omegaOfPwm(pwm) {
  return TAU * rpmOfPwm(pwm) / 60;
}

/** 驱动频率 f（Hz） */
export function freqOfPwm(pwm) {
  return rpmOfPwm(pwm) / 60;
}

/** 驱动周期 T（s） */
export function periodOfPwm(pwm) {
  return 60 / rpmOfPwm(pwm);
}

/** 由 ω 反查最近的 PWM 值（0.5 Hz 步进给读数用） */
export function pwmOfOmega(w) {
  return clamp((w * 60 / TAU - INSTR.rpmMin) / ((INSTR.rpmMax - INSTR.rpmMin) / (INSTR.pwmMax - INSTR.pwmMin)) + INSTR.pwmMin,
    INSTR.pwmMin, INSTR.pwmMax);
}

// ═══════════════════════════════════════ 拍频
/**
 * 刚启动驱动时（摆轮初始静止在 0），运动是"受迫稳态 + 自由衰减"的叠加：
 *   θ(t) = A cos(ωt − φ) + C e^{−βt} cos(ω_d t + ψ)
 * 由于 ω（0.5~0.75 Hz）与 ω_d（≈0.8 Hz）接近，会出现**拍**。
 * 包络起伏频率 ≈ |ω − ω_d|/2π（两个频率之差）。
 */
export function beatFreq(pwm, beta) {
  const w = omegaOfPwm(pwm);
  const w0 = omega0();
  const wd = Math.sqrt(Math.max(1e-9, w0 * w0 - beta * beta));
  return Math.abs(w - wd) / TAU;
}

/**
 * 受迫振动的**瞬态全解**（从初值 θ(0)=A0、θ'(0)=0 出发）
 *   θ(t) = A cos(ωt − φ) + C e^{−βt} cos(ω_d t + ψ)
 *   系数由初值条件定：稳态项在 t=0 的位移与速度要被自由项抵消。
 */
export function thetaForced(t, { pwm, beta, A0deg = 0 }) {
  const w = omegaOfPwm(pwm);
  const ss = steadyState(w, beta);
  const w0 = omega0();
  const wd = Math.sqrt(Math.max(1e-9, w0 * w0 - beta * beta));
  const A = ss.A, phi = ss.phiRad;

  // 稳态项在 t=0 的位移 / 速度
  const x0s = A * Math.cos(-phi), v0s = -A * w * Math.sin(-phi);
  // 需要自由项补偿：
  const dx = rad(A0deg) - x0s;
  const dv = -v0s;
  // 解 C1、C2:  C1 = dx;  −βC1 + ωd·C2 = dv
  const C1 = dx;
  const C2 = (dv + beta * C1) / wd;
  const Q = Math.hypot(C1, C2);
  const psi = Math.atan2(-C2, C1);       // C1 cos + C2 sin = Q cos(ψ) cos − Q sin(ψ) sin

  return A * Math.cos(w * t - phi) + Q * Math.exp(-beta * t) * Math.cos(wd * t + psi);
}

// ═══════════════════════════════════════ 测量量化（读数分辨率）
/** 角度读数：外刻度盘最小分度 0.5° */
export function quantAngle(thetaRad) {
  const d = Math.abs(thetaRad) * DEG;
  const q = INSTR.aRes;                       // 0.5°
  return Math.round(d / q) * q / DEG;
}
/** 时间读数：秒表 0.01 s */
export function quantTime(t) {
  return Math.round(t / INSTR.tRes) * INSTR.tRes;
}
/** 频率读数：PWM 面板整数 Hz */
export function quantPwm(pwm) {
  return Math.round(pwm / INSTR.pwmRes) * INSTR.pwmRes;
}

// ═══════════════════════════════════════ 数据处理（逐差 / 平均）
/** 平均值与标准差（样本标准差） */
export function stats(xs) {
  const n = xs.length;
  if (!n) return { n: 0, mean: NaN, sd: NaN, se: NaN };
  const mean = xs.reduce((a, b) => a + b, 0) / n;
  const v = n > 1 ? xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1) : 0;
  const sd = Math.sqrt(v);
  return { n, mean, sd, se: sd / Math.sqrt(n) };
}

/** 最小二乘 y = a + b x，并给 r² */
export function linfit(pts) {
  const n = pts.length;
  if (n < 2) return null;
  const sx = pts.reduce((a, p) => a + p.x, 0);
  const sy = pts.reduce((a, p) => a + p.y, 0);
  const sxx = pts.reduce((a, p) => a + p.x * p.x, 0);
  const sxy = pts.reduce((a, p) => a + p.x * p.y, 0);
  const den = n * sxx - sx * sx;
  if (Math.abs(den) < 1e-15) return null;
  const b = (n * sxy - sx * sy) / den;
  const a = (sy - b * sx) / n;
  const ybar = sy / n;
  let ssTot = 0, ssRes = 0;
  for (const p of pts) {
    ssTot += (p.y - ybar) ** 2;
    ssRes += (p.y - (a + b * p.x)) ** 2;
  }
  const r2 = ssTot > 0 ? 1 - ssRes / ssTot : 1;
  return { a, b, r2, n };
}

/** 相对误差（%） */
export function relErr(value, ref) {
  return ref === 0 ? NaN : (value - ref) / ref * 100;
}

// ═══════════════════════════════════════ 离散频谱（DFT 取幅值）
/**
 * 对一段等间隔采样的 θ(t) 做 DFT，返回 { f[], amp[] }
 *   ★ 只算 0~Nyquist 段；采样点取 2 的幂（1024）以免太慢；
 *     真机是 LabVIEW 的 FFT，这里给同样的物理量：峰值频率 = 振动频率。
 *   ★ 采样间隔**不能放大**：早先写 `step = len/N` 再 `dtEff = dt*step`，
 *     等效采样率被砍掉 3 倍，频率上限跟着降到 0.68 Hz，主峰直接落到了上限上
 *     （实测主峰 0.6836 vs 真值 0.7042，差 3 %）。这里直接取前 N 点。
 */
export function spectrum(ts, dt, { fMin = 0.2, fMax = 2.0, N = 1024 } = {}) {
  const n = Math.min(N, ts.length);
  const xs = ts.slice(0, n);
  // 去均值 + 汉宁窗（抑制泄漏，否则峰值位置会偏）
  const mean = xs.reduce((a, b) => a + b, 0) / n;
  const win = xs.map((v, i) => 0.5 - 0.5 * Math.cos(TAU * i / (n - 1)));
  const d = xs.map((v, i) => (v - mean) * win[i]);
  const dtEff = dt;
  const i0 = Math.max(1, Math.floor(fMin * dtEff * n));
  const i1 = Math.min(Math.floor(n / 2), Math.ceil(fMax * dtEff * n));
  const out = { f: [], amp: [] };
  let maxA = 0;
  const tmp = { f: [], amp: [] };
  for (let k = i0; k <= i1; k++) {
    let re = 0, im = 0;
    for (let i = 0; i < n; i++) {
      const ph = TAU * k * i / n;
      re += d[i] * Math.cos(ph);
      im -= d[i] * Math.sin(ph);
    }
    const a = 2 * Math.hypot(re, im) / n;
    tmp.f.push(k / (n * dtEff));
    tmp.amp.push(a);
    maxA = Math.max(maxA, a);
  }
  // 归一化到 1（教材图纵轴是"相对振幅"）
  out.f = tmp.f;
  out.amp = maxA > 0 ? tmp.amp.map((a) => a / maxA) : tmp.amp;
  return out;
}

/** 频谱主峰频率（Hz） */
export function peakFreq(spec) {
  let k = 0;
  for (let i = 1; i < spec.amp.length; i++) if (spec.amp[i] > spec.amp[k]) k = i;
  return spec.f[k];
}

// ═══════════════════════════════════════ 理论值（供面板与 README 引用）
/** 20 ℃ 下典型工况的一组理论值，README 用它做"实测 vs 理论"对照 */
export function reference() {
  const b7 = betaOf(INSTR.uRef);               // 阻尼电压 7 V 对应的 β
  const w0 = omega0();
  return {
    T0: INSTR.T0, omega0: w0,
    beta0: INSTR.beta0,
    betaRef: b7,
    omegaRes: omegaRes(b7),
    ampRes: ampRes(b7),
    periodRes: TAU / omegaRes(b7),
    rpmRes: omegaRes(b7) * 60 / TAU,
  };
}
