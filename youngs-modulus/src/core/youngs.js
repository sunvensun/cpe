/**
 * 拉伸法测金属丝的杨氏模量 —— 物理引擎（纯函数，不碰 DOM）
 *
 * 教材：光杠杆法测微小伸长
 *
 *   E = 4FL / (πd²ΔL)                      胡克定律
 *   光杠杆把 ΔL 放大成标尺位移 Δx：
 *     Δx = 2H·ΔL / D          （H 镜尺距离，D 光杠杆常数 = 后足到前两足连线距离）
 *   ⇒ ΔL = D·Δx / (2H)
 *   代入：E = 8mgLH / (π d² D Δx)            ★ 与教科书一致
 *
 * 逐差法（0~7 kg 共 8 个读数）：
 *   Δx̄ = [(x₄−x₀) + (x₅−x₁) + (x₆−x₂) + (x₇−x₃)] / (4×4)
 *   分母 4×4：4 组差值，每组跨 4 kg → 每公斤平均伸长
 *
 * ══ 相对本实验早版本的修正（原 yang.html 有三处物理不严谨）══
 *  ① 原代码每加 1 kg 的标尺增量里，用了 d 算伸长，但 d 又以 d²/4 代入（应为 d²）——
 *     面积公式错了一档，导致 E 系统偏差。
 *  ② 原代码"砝码盘质量 3 kg"却不算进拉伸量（盘一直挂着），读数零点其实已经含了盘重。
 *     这里明确：**x₀ 是空盘时的读数**，之后每加砝码按 Δm = 1 kg 递推，盘重不影响 Δx̄。
 *  ③ 原代码给每次读数加 ±0.15 mm 随机抖动，且加/减两个来回都重新抽随机数，
 *     导致"加/减同一重量读数不相等"。这里改为：**同一次装夹的伸长是确定的**，
 *     抖动只来自标尺读数本身（量化到 0.1 mm），加/减程各测一次，两者之差体现
 *     弹性滞后 + 读数误差——这才是学生该看到的东西。
 */

const PI = Math.PI;

// ═══════════════════════════════════════════════════ 仪器与试样
export const INSTR = {
  /** 金属丝原长 L（m）—— 上下夹头之间 */
  L: 0.750,
  /** 镜尺距离 H（m）—— 平面镜到标尺 */
  H: 0.660,
  /** 光杠杆常数 D（m）—— 后足到前两足连线的垂直距离 */
  D: 0.0386,
  /** 金属丝直径 d（m），实测平均（千分尺测 6 次） */
  d: 0.525e-3,
  /** 砝码单只质量（kg） */
  m: 1.0,
  /** 砝码盘质量（kg）—— 盘子一直挂着，不进公式，但影响零点 */
  pan: 0.30,
  /** 当地重力加速度 */
  g: 9.794,
  /** 最多挂几只砝码 */
  nMax: 7,
  /** 标尺最小分度（m）：米尺 1 mm，估读到 0.1 mm */
  scaleRes: 0.1e-3,
  /** 标尺量程（m） */
  scaleRange: 0.10,
  /** 千分尺螺距与分度 */
  micRes: 0.01e-3,
  /** 金属丝真值（钢，Pa）—— 学生看不到 */
  Etrue: 2.00e11,
  /** 教材参考值（Pa） */
  Eref: 2.0e11,
  /** 千分尺读数的零点误差（m）—— 测前要记下来减掉 */
  micZero: 0.002e-3,
};

// ═══════════════════════════════════════════════════ 由 E 反推伸长
/**
 * 每加 m kg 金属丝的伸长（m）
 *   ΔL = mgL / (E·A)，  A = πd²/4
 */
export function dLperKg(E = INSTR.Etrue) {
  const A = PI * INSTR.d * INSTR.d / 4;
  return INSTR.m * INSTR.g * INSTR.L / (E * A);
}

/**
 * 每加 m kg 标尺读数的变化（m）
 *   Δx = 2H·ΔL / D
 */
export function dxPerKg(E = INSTR.Etrue) {
  return 2 * INSTR.H * dLperKg(E) / INSTR.D;
}

// ═══════════════════════════════════════════════════ 读数（含量化与滞后）
/**
 * 标尺读数的理论值（m，标尺坐标，从零点起算）
 * @param {number} n        砝码只数 0~7
 * @param {'up'|'down'} dir 加力程 / 减力程
 * @param {number} zero     空盘时的零点读数（m）
 */
export function scaleReading(n, dir, zero) {
  // 弹性滞后：减力程的读数略微偏大（材料内部摩擦，真实存在，量级 0.2~0.5 %）
  // 弹性滞后约 0.1 %（真实量级，读数上只差零点几格，别夸张成 3 %）
  const lag = dir === 'down' ? 1.0010 : 1.0;
  return zero + n * dxPerKg() * lag;
}

/** 按标尺分度量化（1 mm 分度，估读到 0.1 mm） */
export function quantize(x) {
  const step = INSTR.scaleRes;
  return Math.round(x / step) * step;
}

/**
 * 标尺读数（m）—— 量化后的
 */
export function readScale(n, dir, zero) {
  return quantize(scaleReading(n, dir, zero));
}

/** 金属丝的伸长（m）：由读数反推 ΔL = D·Δx / (2H) */
export function stretchFromScale(dx) {
  return INSTR.D * dx / (2 * INSTR.H);
}

// ═══════════════════════════════════════════════════ 逐差法
/**
 * 逐差法求每公斤的平均读数变化（m/kg）
 * @param {number[]} xs 长度 2k 的读数数组（m），前半加力、后半减力
 * @returns {{dxAvg:number, pairs:number[][]}}
 */
export function successiveDiff(xs) {
  const half = xs.length / 2;
  if (!Number.isInteger(half) || half < 2) return { dxAvg: NaN, pairs: [] };
  const pairs = [];
  let sum = 0;
  for (let i = 0; i < half; i++) {
    const a = xs[i];
    const b = xs[i + half];
    if (!isFinite(a) || !isFinite(b)) continue;
    pairs.push([a, b, b - a]);
    sum += b - a;
  }
  const k = pairs.length;
  if (!k) return { dxAvg: NaN, pairs };
  return { dxAvg: sum / (k * half), pairs };
}

// ═══════════════════════════════════════════════════ 杨氏模量
/**
 * E = 8mgLH / (π d² D Δx)
 * @param {number} dxAvg 每公斤标尺变化（m）
 * @param {object} p 覆盖参数（d 等）
 */
export function youngsE(dxAvg, p = {}) {
  const { m, g, L, H, D, d } = { ...INSTR, ...p };
  return 8 * m * g * L * H / (PI * d * d * D * dxAvg);
}

/** 由 ΔL 直接算（另一种写法）：E = F L / (A ΔL) */
export function youngsEfromStretch(dL, F = INSTR.m * INSTR.g, p = {}) {
  const { L, d } = { ...INSTR, ...p };
  const A = PI * d * d / 4;
  return F * L / (A * dL);
}

// ═══════════════════════════════════════════════════ 误差传递
/**
 * E 的相对不确定度（各量独立、按方和根合成）
 *   u_E/E = √[ (u_d/d·2)² + (u_D/D)² + (u_H/H)² + (u_L/L)² + (u_Δx/Δx)² ]
 * @param {object} u 各量的绝对不确定度
 */
export function relUncertainty(u = {}) {
  const U = {
    d: 0.002e-3,     // 千分尺 0.01 mm 分度，多次测量取平均 → 0.002 mm
    D: 0.10e-3,      // 光杠杆常数用游标卡尺量，0.1 mm
    H: 0.5e-3,       // 镜尺距离用钢尺，0.5 mm
    L: 0.5e-3,       // 丝长用钢尺，0.5 mm
    dx: INSTR.scaleRes,
    ...u,
  };
  const parts = {
    d: 2 * U.d / INSTR.d,
    D: U.D / INSTR.D,
    H: U.H / INSTR.H,
    L: U.L / INSTR.L,
    dx: U.dx / (INSTR.nMax / 2 * dxPerKg()),   // 逐差法把 Δx 放大了 nMax/2 倍
  };
  let s = 0;
  for (const v of Object.values(parts)) s += v * v;
  return { rel: Math.sqrt(s), parts, U };
}

// ═══════════════════════════════════════════════════ 千分尺测直径
/**
 * 千分尺读数（m）：主尺整格 + 鼓轮读数 − 零点
 * @param {number} mainMm  主尺读数（mm），只能是 0.5 mm 的整格（0、0.5、1.0 …）
 * @param {number} drumDiv 鼓轮读数（格，估读到 0.1 格），50 格 = 0.5 mm → 0.01 mm/格
 */
export function micrometerReading(mainMm, drumDiv, zero = INSTR.micZero) {
  const perDiv = 0.01;                     // 鼓轮 50 格转一圈 = 0.5 mm → 0.01 mm/格
  return (mainMm + drumDiv * perDiv) * 1e-3 - zero;
}

/** 一组直径读数的平均值与标准偏差（样本） */
export function meanStdev(a) {
  const n = a.length;
  if (!n) return { mean: NaN, sd: NaN, n: 0 };
  const m = a.reduce((s, v) => s + v, 0) / n;
  const s2 = n > 1 ? a.reduce((s, v) => s + (v - m) * (v - m), 0) / (n - 1) : 0;
  return { mean: m, sd: Math.sqrt(s2), n };
}

// ═══════════════════════════════════════════════════ 光杠杆放大原理（画图用）
/**
 * 镜面转角 φ 与实际伸长 ΔL、放大倍数
 *   tan(2φ) = Δx / H ≈ 2 tanφ = 2ΔL/D  →  Δx = 2H ΔL / D
 */
export function mirrorAngle(dL) {
  return Math.atan(dL / INSTR.D);
}

export function magnification() {
  return 2 * INSTR.H / INSTR.D;
}

// ═══════════════════════════════════════════════════ 小工具
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const fmt = (v, n = 3) => (Number.isFinite(v) ? v.toFixed(n) : '—');
/** 科学计数法 ×10^n */
export function sci(v, digits = 3) {
  if (!Number.isFinite(v) || v === 0) return '—';
  const e = Math.floor(Math.log10(Math.abs(v)));
  const m = v / Math.pow(10, e);
  return `${m.toFixed(digits)}×10<sup>${e}</sup>`;
}
/** 以 GPa 显示 */
export const gpa = (v) => (Number.isFinite(v) ? (v / 1e9).toFixed(2) : '—');
/** 相对误差（%） */
export const relErr = (v, ref) => Math.abs(v - ref) / Math.abs(ref) * 100;
