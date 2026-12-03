/**
 * 冷却法测金属的比热容 —— 物理引擎
 * ════════════════════════════════════════════════════════════════
 * 纯函数，不碰 DOM，可单独用 node 跑。
 *
 * 原理（比较法 / 牛顿冷却定律）
 *   同一形状、同一表面状态的样品，在**同一温度** T 下散热功率相同：
 *        m_x c_x (dT/dt)_x = m_Cu c_Cu (dT/dt)_Cu
 *   于是
 *        c_x = c_Cu · (m_Cu/m_x) · (dT/dt)_Cu / (dT/dt)_x |_{T}
 *
 *   模型：T(t) = T_amb + (T_0 − T_amb)·exp(−t/τ)，τ = mc/(hA)。
 *   τ 与 mc 成正比 —— 所以「冷却快」不等于「比热容小」：
 *   铝的 c 最大，但同体积的铝样品只有铜的 30 % 重，整体热容最小、降得最快。
 *   这正是必须**按质量折算**、并且必须用标准样品作比较的原因。
 */

/** 仪器与环境常数 */
export const INSTR = Object.freeze({
  Tamb: 24.6,          // 室温 ℃（实验前用温度计测）
  cCu: 385,            // 标准样品（纯铜）比热容 J/(kg·K)
  cRef: { Fe: 460, Al: 880 },   // 待测样品的公认值（教材表）
  cTrue: { Fe: 460, Al: 880 },  // 模拟用的真值
  rho: { Cu: 8960, Fe: 7870, Al: 2700 },   // kg/m³
  D: 0.0200,           // 样品直径 m（φ20）
  H: 0.0300,           // 样品高 m（30）
  tauCu: 600,          // 标准铜样品的时间常数 s（≈10 min）
  // 表面发射率的相对值：样品都镀了铬，但待测件略粗糙一点 → 系统偏差 0.3 %
  emiss: { Cu: 1.000, Fe: 1.004, Al: 0.997 },
  // 出炉温度（先取铜、后取待测件，差 0.8 ℃）
  T0: { Cu: 96.0, Fe: 95.2, Al: 95.2 },
  dt: 30,              // 采样间隔 s
  nPts: 18,            // 0, 30, …, 510 s
  Tstar: 70,           // 默认比较温度 ℃
  winT: 10,            // 取切线时的温度窗口 ±℃
  resT: 0.1,           // 温度计分辨率 ℃
  resM: 0.01,          // 天平分辨率 g
});

export const MAT_NAME = { Cu: '铜（标准）', Fe: '铁', Al: '铝' };
export const SAMPLE_MATS = ['Fe', 'Al'];

/** 样品体积 m³（φ20 × 30 圆柱） */
export const VOL = (Math.PI / 4) * INSTR.D * INSTR.D * INSTR.H;

/** 样品质量 kg（真值） */
export function massOf(mat) {
  return INSTR.rho[mat] * VOL;
}

/** 侧面积 + 上下端面 m² —— 两个样品形状相同，散热面积相同 */
export function areaOf() {
  return Math.PI * INSTR.D * INSTR.H + 2 * (Math.PI * INSTR.D * INSTR.D / 4);
}

/** 某种材料的比热容（铜用标准值 cCu） */
export function cOf(mat) {
  return mat === 'Cu' ? INSTR.cCu : INSTR.cTrue[mat];
}

/** 时间常数 τ = mc/(hA)；用铜标定后按 mc 与发射率折算 */
export function tauOf(mat) {
  return (INSTR.tauCu * (massOf(mat) * cOf(mat)))
    / (massOf('Cu') * INSTR.cCu) / INSTR.emiss[mat];
}

/** 冷却曲线 T(t) ℃ */
export function tempAt(mat, t) {
  const T0 = INSTR.T0[mat] ?? INSTR.T0.Fe;
  return INSTR.Tamb + (T0 - INSTR.Tamb) * Math.exp(-t / tauOf(mat));
}

/** 理论冷却速率 ℃/s（同一温度下比较用的就是这个） */
export function rateAt(mat, T) {
  return -(T - INSTR.Tamb) / tauOf(mat);
}

/** 天平读数 g（真值 + 抖动，保留 2 位） */
export function massReading(mat, jitter = 0.015) {
  const g = massOf(mat) * 1000 + (Math.random() - 0.5) * 2 * jitter;
  return Math.round(g * 100) / 100;
}

/**
 * 房间气流引起的缓慢漂移（两只样品同时受影响）
 * 这一项让 R² 落在 0.999 量级，而不是"完美"的 0.99999 —— 真实实验就是这样。
 */
export function drift(t) {
  return 0.10 * Math.sin(t / 78) + 0.055 * Math.sin(t / 203 + 1.1);
}

/** 温度计读数 ℃（真值 + 漂移 + 抖动，分辨率 0.1） */
export function readTemp(mat, t, jitter = 0.06) {
  const T = tempAt(mat, t) + drift(t) + (Math.random() - 0.5) * 2 * jitter;
  return Math.round(T * 10) / 10;
}

/** 一组读数：{ t, TCu, Tx } */
export function samplePoint(t, mat, jitter = 0.06) {
  return {
    t,
    TCu: readTemp('Cu', t, jitter),
    Tx: readTemp(mat, t, jitter),
  };
}

/**
 * 整条冷却曲线的指数拟合
 *   T = T_amb + A·e^(−t/τ)  ⇒  ln(T − T_amb) = lnA − t/τ
 * 对 ln(T−T_amb) 做直线拟合，斜率 b = −1/τ。
 *
 * ★ 为什么不在 T* 附近取几点做局部差分：
 *   曲线是凸的，局部差分的值对应窗口"中点时刻"的导数，而不是 T* 处的导数；
 *   这个偏置随窗口内的曲率变化，两只样品的 τ 不同 → 偏置不同 → 结果会随 T* 漂
 *   1~2 %。改用整条曲线拟合，τ 由全部 18 点决定，T* 只用来"读哪个温度处的斜率"。
 * @param {{t:number,T:number}[]} pts
 */
export function fitCooling(pts) {
  const sel = pts.filter((p) => Number.isFinite(p.T) && p.T - INSTR.Tamb > 1.5);
  const n = sel.length;
  if (n < 3) return { tau: NaN, A: NaN, seTau: NaN, n, r2: NaN, b: NaN };
  let sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0;
  for (const p of sel) {
    const y = Math.log(p.T - INSTR.Tamb);
    sx += p.t; sy += y; sxx += p.t * p.t; sxy += p.t * y; syy += y * y;
  }
  const den = n * sxx - sx * sx;
  if (Math.abs(den) < 1e-9) return { tau: NaN, A: NaN, seTau: NaN, n, r2: NaN, b: NaN };
  const b = (n * sxy - sx * sy) / den;
  if (!(b < 0)) return { tau: NaN, A: NaN, seTau: NaN, n, r2: NaN, b };
  const a = (sy - b * sx) / n;
  let sse = 0;
  for (const p of sel) sse += (Math.log(p.T - INSTR.Tamb) - (a + b * p.t)) ** 2;
  const seB = n > 2 ? Math.sqrt(sse / (n - 2) / (sxx - sx * sx / n)) : NaN;
  const rNum = n * sxy - sx * sy;
  const rDen = Math.sqrt((n * sxx - sx * sx) * (n * syy - sy * sy));
  const r2 = rDen ? (rNum / rDen) ** 2 : NaN;
  const tau = -1 / b;
  return { tau, A: Math.exp(a), seTau: tau * tau * seB, n, r2, b };
}

/**
 * 由拟合结果求 T* 处的切线：斜率 = −(T* − T_amb)/τ
 * @returns {{slope:number, tstar:number, se:number}}
 */
export function tangentOf(fit, Tstar) {
  if (!Number.isFinite(fit.tau) || !Number.isFinite(fit.A)) {
    return { slope: NaN, tstar: NaN, se: NaN };
  }
  const slope = -(Tstar - INSTR.Tamb) / fit.tau;
  const ratio = clamp((Tstar - INSTR.Tamb) / fit.A, 1e-6, 1);
  const tstar = -fit.tau * Math.log(ratio);
  return { slope, tstar, se: Math.abs(slope) * (fit.seTau / fit.tau) };
}

/**
 * 由两条冷却曲线的斜率求待测样品比热容
 * @param {{mCu:number,mx:number,sCu:number,sx:number,seCu?:number,sex?:number}} p
 *        质量用 g，斜率用 ℃/s（都为负）
 */
export function specificHeat({ mCu, mx, sCu, sx, seCu = 0, sex = 0 }) {
  if (!(mCu > 0 && mx > 0) || !Number.isFinite(sCu) || !Number.isFinite(sx) || sx === 0) {
    return { c: NaN, u: NaN, relU: NaN, ratio: NaN };
  }
  const ratio = sCu / sx;                 // 两个负值相除 > 0
  const c = INSTR.cCu * (mCu / mx) * ratio;
  const rel = Math.sqrt(
    (seCu / sCu) ** 2 + (sex / sx) ** 2
    + (INSTR.resM / 2 / mCu) ** 2 + (INSTR.resM / 2 / mx) ** 2
  );
  return { c, u: c * rel, relU: rel, ratio };
}

/** 相对误差 % */
export function relErr(val, ref) {
  return Number.isFinite(val) && Number.isFinite(ref) ? ((val - ref) / ref) * 100 : NaN;
}

/** 样品热容 mc（J/K），教学上真正的"谁降得快"由它决定 */
export function heatCapacity(mat) {
  return massOf(mat) * cOf(mat);
}

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** 冷却到某个温度所需的时间 s */
export function timeAtTemp(mat, T) {
  const T0 = INSTR.T0[mat] ?? INSTR.T0.Fe;
  const tau = tauOf(mat);
  return -tau * Math.log(Math.max(1e-6, (T - INSTR.Tamb) / (T0 - INSTR.Tamb)));
}
