/**
 * 声速的测量 —— 物理引擎
 * ════════════════════════════════════════════════════════════════════════
 * 纯函数，不碰 DOM。所有长度单位一律 SI（米），界面上再折算成毫米。
 *
 * 两个子实验共用一个"接收幅度模型"：
 *
 *   ① 驻波法（共振干涉法）
 *      S1 发射平面声波，S2 既是接收器又是反射面，两者之间形成驻波。
 *      S1 是振动活塞面 → 位移腹点 / 声压节点；
 *      S2 是刚性反射面 → 位移节点 / 声压腹点。
 *      设腔长 d、波数 k = 2π/λ，则腔内声压
 *            p(z) ∝ cos(k(z − d))
 *      （S2 处恒为声压腹点，因为边界条件锚在它上面）。
 *
 *      把 S1 当作"定速源"（活塞速度由驱动电压决定），解 p(z)=A e^{−ikz}+B e^{ikz}：
 *            u(z) = (A/ρc)·[e^{−ikz} − e^{−2ikd} e^{ikz}]
 *            u(0) = u₁  ⇒  |A| = ρc·u₁ / |1 − Γ e^{−i2kd}|
 *      所以 S2 处的声压幅度
 *            |p(d)| ∝ 1 / |1 − Γ e^{−i2kd}|
 *      共振（极大）条件是往返相位 2kd = 2Nπ，即
 *            ◤  d = N·λ/2   N = 0,1,2,…  ◢
 *      相邻两个极大值相距 **λ/2** —— 这就是驻波法测波长的依据。
 *      Γ→1 时峰值发散，实际取 Γ = 0.80，峰谷比 (1+Γ)/(1−Γ) ≈ 9 : 1，
 *      与真机上"极小值不全为零"的观感一致。
 *
 *   ② 相位法（相位比较法）
 *      接收信号比驱动信号滞后一个传播时间 d/v，故相位差
 *            Δφ = k·d = 2π·d/λ
 *      用示波器 X–Y 显示李萨如图形：Δφ ≡ 0 (mod 2π) 时是一条**正斜率直线**，
 *      Δφ ≡ π 时是**负斜率直线**，Δφ ≡ π/2 时是正椭圆（等幅时为圆）。
 *
 *      注意"什么时候是直线"这个判据：Δφ ≡ 0 **或** Δφ ≡ π 都会退化成直线，
 *      只是倾斜方向相反。因此
 *            ◤  d = N·λ/2   N = 0,1,2,…  ◢
 *      处全都是直线，方向由 N 的奇偶决定：N 偶 → 正斜率（右倾），N 奇 → 负斜率（左倾）。
 *      于是相位法**每移动半个波长就能记一次数**，观察到的现象正是
 *      "李萨如图形在右倾直线与左倾直线之间交替"。
 *      这样做与驻波法的取点位置完全重合（d = N·λ/2），两法的数据处理也就完全一样：
 *      拟合斜率 = λ/2，λ = 2 × 斜率。
 *
 * 再乘上单调的远场包络（球面扩散 + 空气吸收），使示波器上的极大值
 * 随距离缓缓变小，和真机一致。
 * ════════════════════════════════════════════════════════════════════════
 */

// ═══════════════════════════════════ 环境与器材常数
/** 0 ℃ 干燥空气中的声速 / m·s⁻¹（公认值 331.45） */
export const V0 = 331.45;
/** 声速的线性温度系数 / m·s⁻¹·℃⁻¹（教材常用经验式 v = 331.45 + 0.61t） */
export const ALPHA_T = 0.61;
/** 热力学温度零点 */
export const T0K = 273.15;
/** 室温默认值 / ℃ */
export const TEMP_DEFAULT = 20.0;
/** 室温可调范围 / ℃ */
export const TEMP_MIN = 0.0;
export const TEMP_MAX = 40.0;
/** 温度计分辨力 / ℃ */
export const TEMP_STEP = 0.1;

/** 换能器谐振频率 / Hz（标称 40 kHz） */
export const F0 = 40000;
/** 信号发生器频率可调范围 / Hz */
export const F_MIN = 36000;
export const F_MAX = 44000;
/** 信号发生器频率分辨力 / Hz（读数末位 0.01 kHz） */
export const F_STEP = 10;
/** 换能器机械品质因数：谐振峰的尖锐程度（Δf(−3dB) = f₀/Q ≈ 1.18 kHz） */
export const Q_TC = 34;

/** 导轨（两换能器端面间距）可调范围 / m */
export const RAIL_MIN = 0.000;
export const RAIL_MAX = 0.120;
/** 鼓轮最小分度 / m（0.01 mm） */
export const DIAL_STEP = 1e-5;
/** 鼓轮满一圈 = 50 分度 = 0.5 mm（丝杠导程） */
export const DIAL_PER_TURN = 50;

/** 端面声压反射系数（带损耗，因此峰谷比有限） */
export const REFLECT = 0.80;
/** 远场包络：几何扩散的特征距离 / m */
export const ENV_X0 = 0.055;
/** 远场包络：空气吸收系数 / m⁻¹（40 kHz 量级） */
export const ENV_ALPHA = 0.9;

/** 标准测量点数（教材通常取 10 个，本实验取 12 个） */
export const N_RECORDS = 12;
/** 逐差法的分组数（12 点分成前后两半，每组 6 对） */
export const N_GROUP = 6;

// ═══════════════════════════════════ 小工具
export const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
/** 量化到给定步长（模拟仪器读数的最小分度） */
export function quantize(x, step) {
  if (!(step > 0)) return x;
  return Math.round(x / step) * step;
}
/** 相对误差 / % */
export function relErrorPct(measured, reference) {
  if (!reference) return NaN;
  return ((measured - reference) / reference) * 100;
}
/** 数值格式化：保留 n 位小数，非有限值返回 '—' */
export function fmt(x, n = 2) {
  return Number.isFinite(x) ? x.toFixed(n) : '—';
}

// ═══════════════════════════════════ ① 声速与波长
/**
 * 干燥空气声速（精确式）：v = v₀·√(T/T₀)
 * T = t + 273.15（K）。20 ℃ 时得 343.37 m/s。
 */
export function speedOfSound(tC) {
  return V0 * Math.sqrt((T0K + tC) / T0K);
}

/** 教材线性经验式：v ≈ 331.45 + 0.61t（0~30 ℃ 内与精确式差 < 0.1%） */
export function speedOfSoundLinear(tC) {
  return V0 + ALPHA_T * tC;
}

/** 波长 λ = v(t)/f */
export function wavelengthAt(tC, f) {
  return speedOfSound(tC) / f;
}

/** 由测得的 f、λ 合成声速 v = f·λ */
export function speedFrom(f, lambda) {
  return f * lambda;
}

/**
 * 声速的不确定度（相对形式）：v = f·λ ⇒ (u_v/v)² = (u_f/f)² + (u_λ/λ)²
 * @param {number} f 频率 / Hz
 * @param {number} uf 频率的不确定度 / Hz
 * @param {number} lambda 波长 / m
 * @param {number} ulambda 波长的不确定度 / m
 * @returns {{relF:number,relL:number,relV:number,uV:number}} relV、uV 均以 m/s 为单位（uV）与无量纲（relV）
 */
export function speedUncertainty(f, uf, lambda, ulambda) {
  const relF = uf / f;
  const relL = ulambda / lambda;
  const relV = Math.sqrt(relF * relF + relL * relL);
  return { relF, relL, relV, uV: relV * speedFrom(f, lambda) };
}

// ═══════════════════════════════════ ② 换能器的频率响应
/**
 * 换能器谐振曲线（归一化，峰值 1 位于 f = f₀）。
 * 用标准受迫振动响应：A ∝ 1/√((1−r²)² + (r/Q)²)，r = f/f₀。
 *
 * 例：f₀ = 40.00 kHz、Q = 34 时，39.00 kHz 处降到 0.52，
 *     38.00 kHz 处降到 0.28 —— 扫频时能清楚看到一个峰。
 */
export function transducerResponse(f, { f0 = F0, q = Q_TC } = {}) {
  const r = f / f0;
  const d = Math.sqrt((1 - r * r) ** 2 + (r / q) ** 2);
  return (1 / q) / d;
}

/**
 * 扫频找谐振：返回一组 {f, a} 采样点，便于画曲线。
 * @param {number} from 起始频率 / Hz
 * @param {number} to 终止频率 / Hz
 * @param {number} n 采样点数
 */
export function frequencySweep(from, to, n = 96, { f0 = F0, q = Q_TC } = {}) {
  const pts = [];
  const step = n > 1 ? (to - from) / (n - 1) : 0;
  for (let i = 0; i < n; i++) {
    const f = from + step * i;
    pts.push({ f, a: transducerResponse(f, { f0, q }) });
  }
  return pts;
}

// ═══════════════════════════════════ ③ 驻波腔响应（共振干涉）
/**
 * 腔内驻波谐振因子（归一化，峰值 1）。
 *     |A| ∝ 1 / |1 − Γ·e^{−i·2kd}|
 *     归一化后：(1 − Γ) / √(1 − 2Γcos(2kd) + Γ²)
 * 极大（谐振）在 2kd = 2Nπ，即 **d = N·λ/2**；极小在 d = (2N+1)·λ/4。
 * 峰谷比 = (1+Γ)/(1−Γ)。
 * @param {number} d 腔长 / m
 * @param {number} lambda 波长 / m
 * @param {number} r 声压反射系数 Γ
 */
export function cavityResponse(d, lambda, r = REFLECT) {
  const theta = 4 * Math.PI * d / lambda;      // 往返相位 2kd
  return (1 - r) / Math.sqrt(1 - 2 * r * Math.cos(theta) + r * r);
}

/**
 * 远场包络：球面扩散 (1 + d/x₀)⁻¹ × 空气吸收 e^(−αd)，单调递减且 ≤ 1。
 */
export function amplitudeEnvelope(d, { x0 = ENV_X0, alpha = ENV_ALPHA } = {}) {
  const x = Math.max(0, d);
  return (x0 / (x0 + x)) * Math.exp(-alpha * x);
}

/**
 * 示波器上看到的接收幅度（归一化到理论最大值 ≈ 1）：
 *     A(d; f, t) = 换能器频响 × 远场包络 × 腔谐振因子
 * @param {{d:number, f?:number, tC?:number, r?:number}} o
 */
export function receivedAmplitude({ d, f = F0, tC = TEMP_DEFAULT, r = REFLECT }) {
  const lam = wavelengthAt(tC, f);
  return transducerResponse(f) * amplitudeEnvelope(d) * cavityResponse(d, lam, r);
}

/** 当前 f、t 下可能达到的最大接收幅度（用于示波器定标） */
export function peakAmplitude({ f = F0, tC = TEMP_DEFAULT, r = REFLECT }) {
  const lam = wavelengthAt(tC, f);
  return transducerResponse(f) * amplitudeEnvelope(lam / 4) * 1;
}

// ═══════════════════════════════════ ④ 特征位置（极大 / 直线）
/** 驻波法第 N 个极大值位置：d = N·λ/2（N 从 0 起） */
export function peakPositionN(n, lambda) {
  return (n * lambda) / 2;
}

/** 驻波法第 N 个极小值位置：d = (2N+1)·λ/4 */
export function valleyPositionN(n, lambda) {
  return ((2 * n + 1) * lambda) / 4;
}

/**
 * 落在 [from, to] 区间内的驻波极大值位置列表。
 * @returns {number[]}
 */
export function peakPositionsIn(lambda, from, to) {
  const out = [];
  const unit = lambda / 2;
  let n = Math.ceil(from / unit);
  if (n < 0) n = 0;
  for (; n * unit <= to + 1e-12; n++) out.push(n * unit);
  return out;
}

/** 距给定位置最近的驻波极大值位置 */
export function nearestPeak(d, lambda) {
  const unit = lambda / 2;
  return Math.round(d / unit) * unit;
}

/** 距给定位置最近的驻波极小值位置 */
export function nearestValley(d, lambda) {
  const unit = lambda / 2;
  return Math.round((d - lambda / 4) / unit) * unit + lambda / 4;
}

// ═══════════════════════════════════ ⑤ 相位法
/**
 * 接收信号相对驱动信号的相位差（未折叠）：Δφ = 2πd/λ + φ₀
 * @param {number} d 腔长 / m
 * @param {number} lambda 波长 / m
 * @param {number} phi0 电路引起的固定相移 / rad
 */
export function phaseDiff(d, lambda, phi0 = 0) {
  return (2 * Math.PI * d) / lambda + phi0;
}

/** 折叠到 [0, 2π) */
export function wrap2pi(x) {
  const t = x % (2 * Math.PI);
  return t < 0 ? t + 2 * Math.PI : t;
}

/** 李萨如图形上的一点：X = ax·cos θ、Y = ay·cos(θ − Δφ) */
export function lissajousPoint(theta, ax, ay, dphi) {
  return { x: ax * Math.cos(theta), y: ay * Math.cos(theta - dphi) };
}

/**
 * 李萨如图形的几何描述（用来判断"是不是一条直线"）。
 * 椭圆 x²/ax² − 2xy·cosΔφ/(ax·ay) + y²/ay² = sin²Δφ 的主轴与轴比：
 *   |sinΔφ| = 0   → 退化成直线（Δφ = 0 正斜率，Δφ = π 负斜率）
 *   ax = ay 且 Δφ = π/2 → 圆
 * @returns {{kind:'line'|'circle'|'ellipse', angle:number, ratio:number, openness:number, slope:number}}
 *   openness = |sinΔφ| ∈ [0,1]，越小越接近直线；slope 只在直线/椭圆时给出，符号指示倾斜方向
 */
export function lissajousShape(ax, ay, dphi) {
  const s = Math.sin(dphi), c = Math.cos(dphi);
  const openness = Math.abs(s);
  // 椭圆倾角：tan(2θ) = 2·ax·ay·cosΔφ / (ax² − ay²)
  const angle = 0.5 * Math.atan2(2 * ax * ay * c, ax * ax - ay * ay);
  // 半轴比：特征值
  const m = (ax * ax + ay * ay) / 2;
  const q = Math.sqrt(((ax * ax - ay * ay) / 2) ** 2 + (ax * ay * c) ** 2);
  const l1 = Math.sqrt(Math.max(1e-12, m + q));
  const l2 = Math.sqrt(Math.max(0, m - q));
  const ratio = l1 === 0 ? 0 : l2 / l1;
  const kind = openness < 0.06 ? 'line' : ratio > 0.92 ? 'circle' : 'ellipse';
  return { kind, angle, ratio, openness, slope: c >= 0 ? 1 : -1 };
}

/** 相位法第 N 条直线位置：Δφ = Nπ ⇒ d = N·λ/2（每半个波长就有一条） */
export function linePositionN(n, lambda, phi0 = 0) {
  return (n * lambda) / 2 - (phi0 * lambda) / (2 * Math.PI);
}

/**
 * 第 N 条直线的倾斜方向：+1 正斜率（右倾），−1 负斜率（左倾）。
 * 方向只由 N 的奇偶决定 —— 这就是"每移过 λ/2，直线方向反转一次"的来历。
 */
export function lineTilt(n) {
  return (((n % 2) + 2) % 2) === 0 ? 1 : -1;
}

/**
 * 落在 [from, to] 内的相位法直线位置列表。
 * 间距是 **λ/2** 而不是 λ：Δφ ≡ 0 与 Δφ ≡ π 都让李萨如退化成直线，只是方向相反，
 * 两族交替填满 d = N·λ/2，与驻波法的极大值位置一一重合。
 */
export function linePositionsIn(lambda, from, to, phi0 = 0) {
  const out = [];
  const step = lambda / 2;
  const off = (phi0 * lambda) / (2 * Math.PI);
  let n = Math.ceil((from + off) / step - 1e-9);
  for (; n * step - off <= to + 1e-12; n++) {
    const x = n * step - off;
    if (x >= from - 1e-12) out.push(x);
  }
  return out;
}

/** 距给定位置最近的相位法直线位置（相邻两条相隔 λ/2，方向交替） */
export function nearestLine(d, lambda, phi0 = 0) {
  const off = (phi0 * lambda) / (2 * Math.PI);
  const step = lambda / 2;
  return Math.round((d + off) / step) * step - off;
}

// ═══════════════════════════════════ ⑥ 数据处理
/**
 * 富信息的最小二乘直线拟合 y = a·x + b。
 * 比只给 a、b 多给了斜率的标准偏差 sₐ（由残差估得），波长的不确定度就是它。
 * @param {{x:number,y:number}[]} pts
 * @returns {{a:number,b:number,r:number,r2:number,sa:number,sb:number,n:number,resid:number[]}|null}
 */
export function linearFit(pts) {
  const n = pts.length;
  if (n < 3) return null;
  let sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0;
  for (const p of pts) { sx += p.x; sy += p.y; sxx += p.x * p.x; sxy += p.x * p.y; syy += p.y * p.y; }
  const denom = n * sxx - sx * sx;
  if (Math.abs(denom) < 1e-15) return null;
  const a = (n * sxy - sx * sy) / denom;
  const b = (sy - a * sx) / n;
  const rNum = n * sxy - sx * sy;
  const rDen = Math.sqrt((n * sxx - sx * sx) * (n * syy - sy * sy));
  const r = rDen === 0 ? 0 : rNum / rDen;
  // 残差与斜率不确定度
  const resid = pts.map((p) => p.y - (a * p.x + b));
  const ss = resid.reduce((s, v) => s + v * v, 0);
  const sxxC = sxx - (sx * sx) / n;          // Σ(xᵢ−x̄)²
  const syx = n > 2 ? Math.sqrt(ss / (n - 2)) : 0;
  const sa = sxxC > 0 ? syx / Math.sqrt(sxxC) : 0;
  const sb = sxxC > 0 ? syx * Math.sqrt(sxx / (n * sxxC)) : 0;
  return { a, b, r, r2: r * r, sa, sb, n, resid };
}

/**
 * 逐差法：把位置序列 x₁…x₂ₘ 分成前后两半，逐项相减再求平均。
 * 与直接相邻相减相比，它用上了全部数据，能压低单次读数误差。
 * @param {number[]} xs 等间隔递增的位置序列
 * @returns {{m:number, diffs:number[], sum:number, avgDiff:number, step:number}|null}
 *   step = 相邻两次记录的平均间隔（= avgDiff / m）
 */
export function successiveDiff(xs) {
  const m = Math.floor(xs.length / 2);
  if (m < 1) return null;
  const diffs = [];
  for (let i = 0; i < m; i++) diffs.push(xs[i + m] - xs[i]);
  const sum = diffs.reduce((s, v) => s + v, 0);
  const avgDiff = sum / m;
  return { m, diffs, sum, avgDiff, step: avgDiff / m };
}

/**
 * 把「位置 → 序号」的记录整理成一次完整的数据处理。
 * @param {number[]} pos 各次记录的位置 / m（按记录先后排列）
 * @param {'standing'|'phase'} mode
 *   standing：相邻记录相距 λ/2（相邻两极大）
 *   phase   ：相邻记录相距 λ/2（相邻两条直线，方向相反）
 *   两种方法的取点位置与处理方式完全一致，mode 只用来标注数据来源。
 * @returns {null|{
 *   n:number, mode:string, pos:number[], idx:number[], unitPerStep:number,
 *   fit:{a,b,r,r2,sa}, lambda:number, uLambda:number,
 *   diff:{m,diffs,sum,avgDiff,step}, lambdaDiff:number,
 *   residuals:number[]
 * }}
 */
export function analyzeRecords(pos, mode) {
  const n = pos.length;
  if (n < 4) return null;
  const unitPerStep = 2;   // 两法都每 λ/2 记一次 ⇒ λ = 2 × 相邻间距
  const idx = pos.map((_, i) => i);
  const fit = linearFit(idx.map((i) => ({ x: i, y: pos[i] })));
  if (!fit) return null;

  const lambda = fit.a * unitPerStep;
  const uLambda = fit.sa * unitPerStep;
  const df = successiveDiff(pos);
  const lambdaDiff = df ? df.step * unitPerStep : NaN;

  return {
    n, mode, pos, idx, unitPerStep,
    fit, lambda, uLambda,
    diff: df, lambdaDiff,
    residuals: fit.resid,
  };
}

/**
 * 一次完整的测量结果：把 λ 与 f 合起来给 v，并与该温度下的理论值比较。
 * @param {{records:number[], mode:'standing'|'phase', tC:number, f:number, uf?:number}} o
 */
export function evaluateExperiment({ records, mode, tC, f, uf = F_STEP / 2 }) {
  const an = analyzeRecords(records, mode);
  if (!an) return null;
  const v = speedFrom(f, an.lambda);
  const vTheory = speedOfSound(tC);
  const vTheoryLin = speedOfSoundLinear(tC);
  const unc = speedUncertainty(f, uf, an.lambda, an.uLambda);
  const vDiff = speedFrom(f, an.lambdaDiff);
  return {
    ...an,
    f, tC, uf,
    v, vTheory, vTheoryLin,
    vDiff,
    unc,
    relPct: relErrorPct(v, vTheory),
    relPctLin: relErrorPct(v, vTheoryLin),
    lambdaTheory: wavelengthAt(tC, f),
    relLambdaPct: relErrorPct(an.lambda, wavelengthAt(tC, f)),
  };
}

// ═══════════════════════════════════ ⑦ 波形剖面（供三维场景画曲线）
/**
 * 驻波腔内的声压剖面（归一化形状，不含时间）。
 *      p(z) ∝ cos(k(z − d))      z ∈ [0, d]
 * S2 处（z = d）恒为腹点；谐振时 S1 处（z = 0）也是腹点。
 * @returns {number} −1 ~ 1
 */
export function standingProfile(z, d, lambda) {
  return Math.cos((2 * Math.PI * (z - d)) / lambda);
}

/** 行波剖面（相位法用）：从 S1 向 S2 传播，p(z,t) ∝ cos(kz − Ωt) */
export function travelingProfile(z, lambda, phase) {
  return Math.cos((2 * Math.PI * z) / lambda - phase);
}

export const TAU = Math.PI * 2;
