/**
 * 光电效应法测量普朗克常量 —— 物理引擎（纯函数，不碰 DOM）
 *
 * 教材：实验 5.1（汞灯 + 滤光片 + 光电管 + 普朗克常数测试仪）
 *
 *   爱因斯坦方程   hν = ½mv² + W_S                        …（5-1）
 *   截止电压       eU_S = ½mv²                              …（5-2）
 *   代入           eU_S = hν − W_S                          …（5-3）
 *   红阈           W_S = hν₀                                …（5-4）
 *   直线           U_S = (h/e)·ν − W_S/e                    …（5-5）
 *   → 测 5 个波长的 U_S，作 U_S–ν 直线，斜率 K = h/e，h = eK
 *
 * ★ 实测光电流不是"理想阴极光电流"，而是三部分之和（教材图 5-4）：
 *     阴极光电流 I_c（在 U = U_S 处从 0 起、斜率最大）
 *   + 阳极反向光电流 I_a（漫反射光照到阳极，被外电场加速 → 恒为负）
 *   + 极间暗电流 I_d（漏电 + 阴极热发射，基本线性）
 *   所以「电流为零的 A 点」并不是截止电压，真正的截止电压在曲线的
 *   **拐点 B** 上。这就是教材反复强调的实验难点。
 */

/** 普朗克常量（CODATA 2018） */
export const H_PLANCK = 6.62607015e-34;   // J·s
/** 元电荷 */
export const E_CHARGE = 1.602176634e-19;  // C
/** 真空光速 */
export const C_LIGHT = 2.99792458e8;      // m/s
/** h/e（V·s）—— U_S–ν 直线的理论斜率 */
export const H_OVER_E = H_PLANCK / E_CHARGE;   // 4.135667696e-15

/** hc/e = 1239.841984 eV·nm，用来把波长换成光子能量 */
export const HC_EV_NM = 1239.841984;

export const INSTR = {
  // ── 光电管（锑铯光阴极）
  Ws: 1.90,             // 逸出功 W_S（eV）
  Is0: 1.2e-9,          // 546 nm 满光强时的饱和光电流（A）

  /** 光电子能量分布宽度（V）—— 决定曲线在 U_S 附近"软"到什么程度 */
  wE: 0.18,
  /** 阳极反向光电流 / 饱和光电流 */
  kAnode: 0.05,
  /**
   * 暗电流（A）：U=0 时的热发射 + 漏电，随电压单调上升、近似线性（教材"暗特性接近线性"）。
   *   I_d = Idark0·(0.55 + kLeak·U)  →  −2 V 时 3.0 pA、0 V 时 3.3 pA、30 V 时 8.7 pA
   */
  Idark0: 6.0e-12,
  kLeak: 0.03,

  // ── 汞灯五条谱线 + 对应滤光片
  //   rel  = 相对光强（谱线强度 × 滤光片透过率）
  //   sens = 光电管光谱灵敏度
  filters: [
    { nm: 365.0, label: '365 nm', rel: 0.62, sens: 0.80, color: '#9b6cf0', tint: 0x9b6cf0, uv: true },
    { nm: 404.7, label: '405 nm', rel: 0.55, sens: 1.00, color: '#6d5cf5', tint: 0x6d5cf5, uv: false },
    { nm: 435.8, label: '436 nm', rel: 0.90, sens: 0.95, color: '#3f7cf5', tint: 0x3f7cf5, uv: false },
    { nm: 546.1, label: '546 nm', rel: 1.00, sens: 0.62, color: '#4fd06a', tint: 0x4fd06a, uv: false },
    { nm: 577.0, label: '577 nm', rel: 0.85, sens: 0.44, color: '#e8c14a', tint: 0xe8c14a, uv: false },
  ],

  /** 电流量程档（A）：面板上的 ×10⁻⁷ … ×10⁻¹³ */
  ranges: [1e-7, 1e-8, 1e-9, 1e-10, 1e-11, 1e-12, 1e-13],
  rangeDef: 13,          // 默认 10⁻¹³ 档（调零用）
  /** 3½ 位满量程（显示 199.9） */
  fullScale: 199.9,

  /** 电压量程 */
  Umin: -2, Umax: 30,
  /** 截止电压测量的细调步长 */
  Ustep: 0.01,
  /** 伏安特性的取点：−2~2 步长 0.5，2~30 步长 1（教材） */
  ivList: (() => {
    const out = [];
    for (let u = -2; u <= 2.0001; u += 0.5) out.push(Math.round(u * 10) / 10);
    for (let u = 3; u <= 30; u += 1) out.push(u);
    return out;
  })(),

  /** 预热（演示 4 s，真实 20~25 min） */
  warmSec: 4,
};

/** 某波长的滤光片；nm = null（没装滤光片）时返回 null */
export const filterOf = (nm) => (nm == null ? null : (INSTR.filters.find((f) => f.nm === nm) || INSTR.filters[0]));

/** 标签：给界面用，"—"表示没装 */
export const lamLabel = (nm) => (nm == null ? '未装滤光片' : filterOf(nm).label);

/** 光子能量（eV） */
export const photonEnergy = (nm) => HC_EV_NM / nm;

/** 入射光频率（Hz） */
export const nuOf = (nm) => C_LIGHT / (nm * 1e-9);

/**
 * 理论截止电压 U_S（V）—— 学生要测的就是它。
 * nm = null（没装滤光片）：五条谱线一起照，截止电压由能量最高的 365 nm 决定。
 */
export const UsOf = (nm) => (nm == null
  ? photonEnergy(Math.min(...INSTR.filters.map((f) => f.nm))) - INSTR.Ws
  : photonEnergy(nm) - INSTR.Ws);

/** 饱和光电流（A） */
export const IsOf = (nm, gain = 1) => {
  if (nm == null) {
    return INSTR.filters.reduce((a, f) => a + INSTR.Is0 * f.rel * f.sens * gain, 0);
  }
  const f = filterOf(nm);
  return INSTR.Is0 * f.rel * f.sens * gain;
};

/**
 * 光电管电流（A）。
 * ★ 符号约定：U 是**阳极相对阴极**的电压；电子能到达阳极的条件是
 *   eU + (hν − W_S) > 0，即 U > −U_S —— 所以超额量是 (U + U_S)。
 *   教材记录的是截止电压的**绝对值** U_S（正值）。
 * @param {number} U  阳极电压（V）
 * @param {number} nm 入射光波长（nm）
 * @param {object} opt { gain 光强倍率, zero 调零偏移(A) }
 */
export function photocurrent(U, nm, opt = {}) {
  // ★ 没装滤光片：五条汞灯谱线一起照在阴极上，电流是各条谱线之和
  //   （截止电压仍由能量最高的 365 nm 决定 —— 这正是"必须用滤光片"的理由）
  if (nm == null) {
    let sum = INSTR.Idark0 * (0.55 + INSTR.kLeak * U) + (opt.zero ?? 0);
    if (opt.lit !== false) {
      for (const f of INSTR.filters) sum += photocurrent(U, f.nm, { ...opt, zero: 0 });
    }
    return sum;
  }
  const Us = UsOf(nm);
  const Is = IsOf(nm, opt.gain ?? 1);
  const x = U + Us;                        // 超过（负向）截止电压的部分
  const lit = opt.lit !== false;           // false = 遮光盖盖着，只有暗电流
  const Ic = (lit && x > 0) ? Is * (1 - Math.exp(-x / INSTR.wE)) : 0;   // 阴极光电流
  const Ia = lit ? -INSTR.kAnode * Is : 0;                              // 阳极反向光电流
  const Id = INSTR.Idark0 * (0.55 + INSTR.kLeak * U);                   // 极间暗电流
  return Ic + Ia + Id + (opt.zero ?? 0);
}

/**
 * 仪表读数：叠加噪声、按量程量化到屏显最小位。
 * @param {number} I  真实电流（A）
 * @param {number} range 量程（A）
 * @param {object} opt { rnd, noisy }
 */
export function readCurrent(I, range, opt = {}) {
  const rnd = opt.rnd || Math.random;
  // ±0.3 % 的随机误差（弱电流测量的真实水平）
  const noise = opt.noisy === false ? 1 : 1 + (rnd() - 0.5) * 0.006;
  const step = range * 0.1;
  return Math.round((I * noise) / step) * step;
}

/**
 * 按 3½ 位量程显示：满量程 199.9，固定 1 位小数。
 *   显示值 = I / range
 *   over = true 表示超量程（屏上显示 1___）
 */
export function formatCurrent(I, range) {
  const v = I / range;
  if (Math.abs(v) > INSTR.fullScale + 1e-9) return { text: '1___', over: true };
  const text = Math.abs(v).toFixed(1).padStart(5, '0');
  return { text: (v < 0 ? '-' : '') + text, over: false };
}

/** 线性拟合 y = a x + b */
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

/** h = e·K（K 是 U_S–ν 直线的斜率 V·s） */
export const hFromSlope = (K) => E_CHARGE * K;

/** 相对误差（%） */
export const relErr = (v, t) => (Number.isFinite(v) && t) ? Math.abs(v - t) / t * 100 : NaN;

/** 红限波长（nm）：W_S = hc/λ₀ */
export const lambda0 = () => HC_EV_NM / INSTR.Ws;

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);

/** 科学计数法（用于显示 h 这类 10⁻³⁴ 量级） */
export function sci(v, d = 3) {
  if (!Number.isFinite(v) || v === 0) return '—';
  const e = Math.floor(Math.log10(Math.abs(v)));
  const m = v / 10 ** e;
  const sup = String(e).replace(/-/g, '⁻').replace(/[0-9]/g, (c) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[+c]);
  return `${m.toFixed(d)}×10${sup}`;
}
