/**
 * 用冷却法测金属的比热容 —— 物理引擎（教材 4.7 / 铜-康铜热电偶 + Δt 法）
 *
 * 装置：加热仪（手轮升降的加热装置）+ 防风筒 + 隔热盖 + 铜-康铜热电偶
 *       + 冰水保温杯（冷端 0 ℃）+ 数字测试仪（热电势 mV / 计时 s）
 *
 * 方法：三种同体积（9.42 cm³）样品依次加热到 120~140 ℃（可调，默认 140 ℃），在防风筒内自然冷却，
 *       用秒表测热电势由 E1 = 4.20 mV 降到 E2 = 4.00 mV 所需时间 Δt。
 *       同一温度区间内，Δt ∝ M·C（同形状、同表面 → 散热系数相同），故
 *          C₂ = C₁ · (M₁/M₂) · (Δt₂/Δt₁)
 *
 * 本文件只做纯计算，不碰 DOM，可在 node 里直接单测。
 */

// ═══════════════════════════════════════════ 仪器常数
export const INSTR = {
  Tamb: 24.6,          // 室温 ℃
  Ttarget: 140,        // 默认加热目标温度 ℃（此时热电势约 6.20 mV）
  tMin: 120,           // 目标温度可调下限 ℃
  tMax: 140,           // 目标温度可调上限 ℃
  dropT: 1.8,          // 断电、升起加热器、开盖这几步里样品掉的温度 ℃
  Tstart: 138.2,       // 盖上隔热盖后的实际起始温度 ℃（= Ttarget − dropT）
  E1: 4.20,            // 计时起点热电势 mV
  E2: 4.00,            // 计时终点热电势 mV
  nRep: 6,             // 每种样品重复次数（教材要求 6 次）
  cCu: 0.0940,         // 铜的标准比热容 cal/(g·℃)（教材表 4-9，100 ℃）
  cRef: { Cu: 0.0940, Fe: 0.110, Al: 0.230 },
  cTrue: { Cu: 0.0920, Fe: 0.110, Al: 0.230 },   // 现代公认值（仅用于讲误差）
  rho: { Cu: 8.93, Fe: 7.84, Al: 2.70 },          // g/cm³
  // α：表面散热系数的相对偏差（镀层/氧化/粗糙度）。教材前提是"表面状况相同"，
  // 真实样品做不到 —— 这是比较法消不掉的那部分系统误差。
  alpha: { Cu: 1.000, Fe: 1.006, Al: 0.995 },
  // 铜在 96 ℃ 附近的时间常数 s（由铜标定，决定演示快慢）。
  // τ 只用来定演示节奏：三种样品同形状同表面，τ ∝ M·C，比值法把它整个消掉。
  tauCu: 867,
  eRes: 0.001,         // 数字表分辨力 mV
  eJump: 0.0025,       // 数字表"跳字"导致的触发阈值不确定 mV（教材：E1、E2 只能取附近值）
  tRes: 0.05,          // 计时分辨力 s
  speedFree: 40,       // 冷却到 E1 之前的演示倍率
  speedTiming: 8,      // 计时区间（E1→E2）的演示倍率，慢一点才看得清
};

/** 设定目标温度 → 盖上隔热盖之后真正的起始温度 ℃ */
export function startFor(target) {
  return target - INSTR.dropT;
}

export const VOL = 9.42;                    // 样品体积 cm³（φ18 × 37 圆柱）
export const MATS = ['Cu', 'Fe', 'Al'];
export const MAT_NAME = { Cu: '铜', Fe: '铁', Al: '铝' };
export const MAT_ROLE = { Cu: '标准样品', Fe: '待测', Al: '待测' };
export const BASE_COLOR = { Cu: 0xb87333, Fe: 0x8d949c, Al: 0xc7d0d8 };

// ═══════════════════════════════════════════ 铜-康铜热电偶分度表（冷端 0 ℃）
// 教材表 4-11 摘录，10 ℃ 一格；格内线性插值（最大偏差约 0.004 mV ≈ 0.1 ℃）
const TC = [
  [0, 0.000], [10, 0.391], [20, 0.789], [30, 1.196], [40, 1.611],
  [50, 2.035], [60, 2.467], [70, 2.908], [80, 3.357], [90, 3.813],
  [100, 4.277], [110, 4.749], [120, 5.227], [130, 5.712], [140, 6.204],
  [150, 6.702], [160, 7.207], [170, 7.718], [180, 8.235], [190, 8.757],
  [200, 9.286],
];

/** 热电势 mV → 温度 ℃ */
export function mvToT(mv) {
  if (mv <= TC[0][1]) return TC[0][0];
  const last = TC[TC.length - 1];
  if (mv >= last[1]) return last[0];
  for (let i = 0; i < TC.length - 1; i++) {
    const [t0, v0] = TC[i];
    const [t1, v1] = TC[i + 1];
    if (mv >= v0 && mv <= v1) return t0 + ((mv - v0) / (v1 - v0)) * (t1 - t0);
  }
  return 0;
}

/** 温度 ℃ → 热电势 mV */
export function tToMv(T) {
  if (T <= TC[0][0]) return TC[0][1];
  const last = TC[TC.length - 1];
  if (T >= last[0]) return last[1];
  for (let i = 0; i < TC.length - 1; i++) {
    const [t0, v0] = TC[i];
    const [t1, v1] = TC[i + 1];
    if (T >= t0 && T <= t1) return v0 + ((T - t0) / (t1 - t0)) * (v1 - v0);
  }
  return 0;
}

/** 热电偶灵敏度 mV/℃，在 E1~E2 区间约 0.0400 */
export function sensitivity() {
  return (INSTR.E1 - INSTR.E2) / (mvToT(INSTR.E1) - mvToT(INSTR.E2));
}

// ═══════════════════════════════════════════ 样品
/** 同体积 9.42 cm³ → 质量 g（教材：M_Cu > M_Fe > M_Al） */
export function massOf(mat) {
  return Math.round(INSTR.rho[mat] * VOL * 100) / 100;
}

/** 教材表 4-9 的 100 ℃ 比热容 cal/(g·℃) */
export function cOf(mat) {
  return INSTR.cRef[mat];
}

/** 时间常数 τ = M·C/(α·hA)，由铜标定后按 M·C 与表面状况折算 */
export function tauOf(mat) {
  const mc = massOf(mat) * cOf(mat);
  const mcCu = massOf('Cu') * INSTR.cCu;
  return (INSTR.tauCu * mc) / mcCu / INSTR.alpha[mat];
}

/** 体积热容 ρ·c，cal/(cm³·℃) —— 用来解释"为什么铁和铜差不多" */
export function volHeat(mat) {
  return (INSTR.rho[mat] * cOf(mat)) / 1000;
}

/** 热容 M·C，cal/℃ */
export function heatCap(mat) {
  return massOf(mat) * cOf(mat);
}

/**
 * 冷却 t 秒后的温度 ℃（t 从 t0 起算）
 * ★ t0 可传：目标温度可调，盖子盖上那一刻的温度不是固定的 138.2 ℃
 */
export function tempAt(mat, t, t0 = INSTR.Tstart) {
  return INSTR.Tamb + (t0 - INSTR.Tamb) * Math.exp(-Math.max(0, t) / tauOf(mat));
}

/** 冷却 t 秒后的热电势 mV */
export function voltAt(mat, t, t0 = INSTR.Tstart) {
  return tToMv(tempAt(mat, t, t0));
}

/** 从 t0 冷到热电势 E 需要的时间 s */
export function timeToVolt(mat, E, t0 = INSTR.Tstart) {
  const T = mvToT(E);
  const d0 = t0 - INSTR.Tamb;
  const d1 = T - INSTR.Tamb;
  if (d1 <= 1e-6) return Infinity;
  return tauOf(mat) * Math.log(d0 / d1);
}

/**
 * 理论 Δt（E1 → E2）s
 * ★ 与起始温度无关：两个时刻相减时 ln t0 消掉了 —— 所以把目标温度从 140 ℃
 *   调到 120 ℃ 只改变"等多久才降下来"，不会改变 Δt（牛顿冷却下）。
 */
export function deltaT(mat) {
  return timeToVolt(mat, INSTR.E2) - timeToVolt(mat, INSTR.E1);
}

/** E1 → E2 对应的温度跨度 ℃（用来讲"同一小温差内可视为线性"） */
export function tempSpan() {
  return mvToT(INSTR.E1) - mvToT(INSTR.E2);
}

// ═══════════════════════════════════════════ 测量
/**
 * 一次实测的 Δt：在理论值上叠加两种真实误差
 *   ① 数字表跳字 → E1、E2 的触发点各偏 ±eJump（教材明确说"只能取附近的值"）
 *   ② 人按表/按计时器的反应 → ±tRes/2
 */
export function measureDeltaT(mat, rnd = Math.random) {
  const jump = () => (rnd() * 2 - 1) * INSTR.eJump;
  const t1 = timeToVolt(mat, INSTR.E1 + jump());
  const t2 = timeToVolt(mat, INSTR.E2 + jump());
  const react = (rnd() * 2 - 1) * (INSTR.tRes / 2);
  return Math.max(1, t2 - t1 + react);
}

/** 统计一组 Δt：均值、样本标准差、均值标准误 */
export function statOf(list) {
  const a = list.filter((v) => Number.isFinite(v));
  const n = a.length;
  if (!n) return { n: 0, mean: NaN, sd: NaN, se: NaN };
  const mean = a.reduce((s, v) => s + v, 0) / n;
  if (n < 2) return { n, mean, sd: 0, se: 0 };
  const sd = Math.sqrt(a.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1));
  return { n, mean, sd, se: sd / Math.sqrt(n) };
}

/**
 * 比热容 C_x = C_Cu · (M_Cu/M_x) · (Δt_x/Δt_Cu)
 * 全部用教材单位 cal/(g·℃)
 */
export function specificHeat({ mCu, mx, dtCu, dtx, cCu = INSTR.cCu }) {
  const ok = [mCu, mx, dtCu, dtx].every((v) => Number.isFinite(v) && v > 0);
  if (!ok) return { c: NaN, ratioM: NaN, ratioT: NaN, cCu, ok: false };
  const ratioM = mCu / mx;
  const ratioT = dtx / dtCu;
  return { c: cCu * ratioM * ratioT, ratioM, ratioT, cCu, ok: true };
}

/** 不确定度：A 类取 Δt 的标准误，B 类取计时分辨力与质量分辨力 */
export function uncertainty({ c, dtX, dtCu, mx, mCu, seX = 0, seCu = 0 }) {
  const pos = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
  const uB = INSTR.tRes / Math.sqrt(12);        // 均匀分布
  const uDtX = Math.sqrt((seX || 0) ** 2 + uB ** 2);
  const uDtCu = Math.sqrt((seCu || 0) ** 2 + uB ** 2);
  const uM = 0.005;                             // 天平 0.01 g，半宽 0.005 g
  const rel = Math.sqrt(
    (uDtX / pos(dtX)) ** 2 + (uDtCu / pos(dtCu)) ** 2
    + (uM / pos(mx)) ** 2 + (uM / pos(mCu)) ** 2
  );
  return { u: c * rel, rel, uDtX, uDtCu };
}

/** cal/(g·℃) → J/(kg·K) */
export function toSI(c) {
  return c * 4186.8;
}

/** 相对误差 % */
export function relErr(c, ref) {
  if (!Number.isFinite(c) || !Number.isFinite(ref) || ref === 0) return NaN;
  return ((c - ref) / ref) * 100;
}

export function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}
