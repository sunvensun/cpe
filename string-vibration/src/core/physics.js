/**
 * 弦音振动的研究 —— 物理引擎
 * ------------------------------------------------------------
 * 理想弦（两端固定）的横振动模型。
 *
 * 基本量：
 *   L  弦长        (m)
 *   T  张力        (N)
 *   mu 线密度      (kg/m)   —— 由直径 d 与材料密度 rho 导出：mu = rho * π * d² / 4
 *   n  谐波次数    (1,2,3,...)
 *
 * 核心关系：
 *   波速      v = sqrt(T / mu)
 *   波长      λ_n = 2L / n
 *   频率      f_n = v / λ_n = (n / 2L) * sqrt(T / mu)
 *   角频率    ω_n = 2π f_n
 *
 * 驻波位移：
 *   y(x, t) = A_n * sin(nπx / L) * cos(ω_n t + φ)
 *   波节位于 x = kL/n (k = 0,1,...,n)
 *   波腹位于 x = (2k+1)L/(2n)
 *
 * 多谐波叠加（决定音色）：
 *   y(x, t) = Σ_n C_n * sin(nπx / L) * cos(ω_n t + φ_n)
 */

/** 材料库：密度 rho (kg/m³) */
export const MATERIALS = {
  steel: { key: 'steel', name: '钢丝', rho: 7850, E: 2.0e11, damping: 0.0015 },
  nylon: { key: 'nylon', name: '尼龙丝', rho: 1150, E: 3.0e9, damping: 0.010 },
  gut: { key: 'gut', name: '羊肠弦', rho: 1300, E: 4.0e9, damping: 0.008 },
  copper: { key: 'copper', name: '铜丝', rho: 8960, E: 1.2e11, damping: 0.0008 },
};

/** 物理常量 */
export const PHYS = {
  /** 弦的默认长度 (m) */
  DEFAULT_L: 0.80,
  /** 默认张力 (N) */
  DEFAULT_T: 80,
  /** 默认直径 (m) —— 约 0.5 mm */
  DEFAULT_D: 0.0005,
  /** 默认谐波次数 */
  DEFAULT_N: 1,
  /** 参考音 A4 频率 (Hz) */
  A4: 440,
};

/** 参数取值范围（用于 UI 滑杆与合法性校验） */
export const RANGES = {
  L: { min: 0.20, max: 2.00, step: 0.01, unit: 'm' },
  T: { min: 10, max: 400, step: 1, unit: 'N' },
  d: { min: 0.0001, max: 0.0020, step: 0.00001, unit: 'm' },
  n: { min: 1, max: 8, step: 1, unit: '' },
};

/**
 * 由直径与材料密度计算线密度。
 * mu = rho * A = rho * π * d² / 4
 */
export function linearDensity(diameter, materialKey = 'steel') {
  const mat = MATERIALS[materialKey] ?? MATERIALS.steel;
  const area = Math.PI * Math.pow(diameter / 2, 2);
  return mat.rho * area; // kg/m
}

/**
 * 波速 v = sqrt(T / mu)  (m/s)
 */
export function waveSpeed(tension, mu) {
  const t = Math.max(tension, 0);
  const m = Math.max(mu, 1e-12);
  return Math.sqrt(t / m);
}

/**
 * 第 n 次谐波频率 f_n = (n / 2L) * sqrt(T / mu)  (Hz)
 */
export function modeFrequency({ L, T, mu, n }) {
  if (L <= 0 || mu <= 0) return 0;
  const v = waveSpeed(T, mu);
  return (n / (2 * L)) * v;
}

/**
 * 第 n 次谐波的波长 λ_n = 2L / n  (m)
 */
export function modeWavelength(L, n) {
  if (n <= 0) return 0;
  return (2 * L) / n;
}

/**
 * 完整求解一次：给定输入参数，输出全部导出量。
 */
export function solve({ L, T, mu, n, materialKey = 'steel' }) {
  const v = waveSpeed(T, mu);
  const lambda = modeWavelength(L, n);
  const f = modeFrequency({ L, T, mu, n });
  const omega = 2 * Math.PI * f;
  const k = (n * Math.PI) / L;
  const period = f > 0 ? 1 / f : Infinity;

  return {
    // 输入
    L, T, mu, n, materialKey,
    // 导出
    v,
    lambda,
    f,
    omega,
    k,
    period,
    // 张力可调范围下音高的边界（用于换算）
    log2f: f > 0 ? Math.log2(f / PHYS.A4) : -Infinity,
  };
}

/**
 * 驻波位移（单谐波）
 * y(x, t) = A * sin(nπx/L) * cos(ωt)
 * 归一化坐标 u = x/L ∈ [0,1]
 */
export function standingWave(u, n, phase) {
  return Math.sin(n * Math.PI * u) * Math.cos(phase);
}

/**
 * 多谐波叠加位移（决定音色）
 * @param {number} u 归一化位置 0..1
 * @param {Array<{n:number, gain:number}>} partials 分音列表
 * @param {number} basePhase 基频相位 ω₁t
 * @param {number} dampPerSecond 阻尼（1/s），高频衰减更快
 * @param {number} tSeconds 物理时间
 */
export function superposition(u, partials, basePhase, dampPerSecond = 0, tSeconds = 0) {
  let y = 0;
  for (const p of partials) {
    const damp = dampPerSecond > 0 ? Math.exp(-dampPerSecond * p.n * tSeconds) : 1;
    y += p.gain * damp * Math.sin(p.n * Math.PI * u) * Math.cos(p.n * basePhase);
  }
  return y;
}

/**
 * 波节位置（归一化），x = k/n，k=0..n
 */
export function nodePositions(n) {
  const arr = [];
  for (let k = 0; k <= n; k++) arr.push(k / n);
  return arr;
}

/**
 * 波腹位置（归一化），x = (2k+1)/(2n)
 */
export function antinodePositions(n) {
  const arr = [];
  for (let k = 0; k < n; k++) arr.push((2 * k + 1) / (2 * n));
  return arr;
}

/**
 * 频率 → 音名（十二平均律，A4 = 440 Hz）
 * 返回 { name, octave, cents, midi }
 */
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export function freqToNote(f) {
  if (!isFinite(f) || f <= 0) return { name: '—', octave: '', cents: 0, midi: -1 };
  const midiFloat = 69 + 12 * Math.log2(f / PHYS.A4);
  const midi = Math.round(midiFloat);
  const cents = Math.round((midiFloat - midi) * 100);
  const idx = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return { name: NOTE_NAMES[idx], octave, cents, midi };
}

/**
 * 两频率间的音程（半音数）
 */
export function semitoneInterval(f1, f2) {
  if (f1 <= 0 || f2 <= 0) return NaN;
  return 12 * Math.log2(f2 / f1);
}

/**
 * 理论值格式化（用于数据面板）
 */
export function fmt(value, digits = 2) {
  if (!isFinite(value)) return '—';
  if (value !== 0 && (Math.abs(value) < 1e-3 || Math.abs(value) >= 1e5)) {
    return value.toExponential(3);
  }
  return value.toFixed(digits);
}
