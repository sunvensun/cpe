/**
 * 迈克尔逊干涉仪 · 等倾干涉 —— 物理引擎
 * ════════════════════════════════════════════════════════════════
 * 纯函数、不碰 DOM、不引用 three.js，可以在 node 里直接单测。
 *
 * ── 单位约定（**这一节必须先读**，否则量级会错得离谱）────────────
 *   d      ：M1 相对"零光程差"位置的位移，**mm**
 *   λ、Δλ  ：波长，**nm**（内部一律换成 mm 再算）
 *   f      ：观察透镜焦距，**mm**
 *   α      ：M2 的倾角，**角分（′）**（界面上的旋钮也是 ′）
 *   x, y   ：观察屏上的坐标，**mm**（屏中心为原点，y 向上）
 *   r_m    ：第 m 条圆环的半径，mm；m 从**环心**往外数，m = 0 是中心
 *
 * ── 等倾干涉的全部物理 ────────────────────────────────────────
 *   两臂光程差      Δ = 2d·cos i
 *   第 m 条暗/亮环  2d·cos i = (k₀ − m)λ，k₀ = 2d/λ 是中心级次
 *   小角展开        i_m ≈ √(mλ/d)，屏上半径 r_m = f·tan i_m = f·√(mλ/d)
 *   ⇒ 圆环**不是等间距**的：越往外越密（r ∝ √m），这是等倾干涉的标志。
 *
 *   环心（相位极值点）随 M2 倾角平移：x_c = α·f·L/d（L = 臂长 ≈ 300 mm）
 *   ⇒ 倾角稍大一点，环心就跑到屏外，看到的是"一段一段的弧"甚至近直条纹。
 *     所以"调出圆环"这件事本质上是**把两个镜面调到严格垂直**。
 *
 *   移动 M1 时条纹的吞吐数  N = 2Δd / λ      （每移 λ/2 吞/吐一环）
 *   反过来测波长            λ = 2Δd / N
 *
 *   钠光双线（589.0 / 589.6 nm）：两套圆环互相错开，可见度随 d 周期变化
 *       V(d) = |cos(π·2d·Δλ / λ²)|
 *   相邻两次"最模糊"之间  Δd = λ² / (2Δλ)   ⇒  Δλ = λ² / (2Δd)
 */

export const TAU = Math.PI * 2;
export const rad = (d) => (d * Math.PI) / 180;
export const deg = (r) => (r * 180) / Math.PI;
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export const fmt = (v, n = 2) => (Number.isFinite(v) ? v.toFixed(n) : '—');
/** 带正负号（倾角、偏差用） */
export const fmtSigned = (v, n = 2) => {
  if (!Number.isFinite(v)) return '—';
  // ★ 先按显示精度取整再判符号：否则 0 会显示成 "+0.0"、−0.04 显示成 "−0.0"
  const r = Number(v.toFixed(n));
  return `${r > 0 ? '+' : ''}${r.toFixed(n)}`;
};

/** nm → mm */
export const wlMM = (nm) => nm * 1e-6;

/* ═══════════════════════════════════════════ 仪器真值 */

export const INSTR = {
  // ── 光源
  lambdaHeNe: 632.8,        // He-Ne 激光 / nm（真值，学生要测的就是它）
  lambdaNa: 589.3,          // 钠黄光双线平均 / nm
  dLambdaNa: 0.6,           // 钠双线间隔 589.0 − 589.6 / nm
  // ── 观察系统
  f: 100,                   // 观察透镜焦距 / mm
  screenR: 8,               // 屏上有效视场半径 / mm
  armLen: 300,              // 分束镜到反射镜的臂长 / mm（决定环心的灵敏度）
  // ── 机械
  drumRes: 0.0001,          // 测微鼓轮读数分辨力 / mm（0.1 μm）
  dMin: 0,                  // M1 行程 / mm
  dMax: 10,
  tiltMax: 3.0,             // M2 倾角滑杆量程 ±/′
  tiltRes: 0.01,            // 倾角最小步进 /′
  // ── 判据
  centerTol: 0.50,          // 环心偏离屏心多少 mm 以内算"居中"
  visMin: 0.12,             // 可见度低于它算"条纹消失"
};

/** 默认工作点：d = 2 mm 时屏内约 20 条环，疏密适中 */
export const D_DEFAULT = 2.0;

/* ═══════════════════════════════════════════ 圆环几何 */

/**
 * 第 m 条环的半径 / mm（m 从环心往外数，0 = 中心）。
 * 2d·cos i = (k₀ − m)λ，k₀ = 2d/λ ⇒ cos i = 1 − mλ/(2d)。
 */
export function ringRadius(m, d, f = INSTR.f, lambdaNm = INSTR.lambdaHeNe) {
  const lam = wlMM(lambdaNm);
  if (!(d > 0)) return Infinity;
  const c = 1 - (m * lam) / (2 * d);
  if (c <= -1) return Infinity;
  const i = Math.acos(clamp(c, -1, 1));
  return f * Math.tan(i);
}

/**
 * 屏内能看到的环数（不含中心亮/暗斑）。R = 屏半径 / mm。
 * ★ offMm = 环心离开屏心的距离：环心偏出去以后，朝外那一侧能看到**更多**环，
 *   这时数环只按"屏半径"算会明显偏少（环心偏 6 mm 时 20 条 → 60 多条）。
 */
export function ringsInView(d, f = INSTR.f, lambdaNm = INSTR.lambdaHeNe, R = INSTR.screenR, offMm = 0) {
  const lam = wlMM(lambdaNm);
  if (!(d > 0)) return 0;
  const rMax = R + Math.max(0, offMm);
  const cosI = Math.cos(Math.atan(rMax / f));
  const mMax = (2 * d * (1 - cosI)) / lam;
  return Math.max(0, Math.floor(mMax));
}

/** 中心级次 k₀ = 2d/λ */
export const centerOrder = (d, lambdaNm = INSTR.lambdaHeNe) => (2 * d) / wlMM(lambdaNm);

/**
 * 环心在屏上的位置 / mm。
 *
 * ★ 这里有个**容易算错**的地方：M2 歪 α，两个虚光源横向错开 2αL（L = 臂长），
 *   于是环心方向 β = αL/d，落到焦距 f 的屏上就是
 *        x_c = f·β = α·f·L/d
 *   —— 是 **f·L/d**，不是 f²/d。两者差 L/f ≈ 3 倍，但更关键的是量级：
 *   f·L/d = 100×300/2 = 1.5×10⁴ mm/rad，即 **1′ 就移动 4.4 mm**。
 *   这正是真实仪器"螺钉碰一下环心就飞出去"的手感来源。
 *
 * @param {number} axMin 水平倾角 / ′（正 = 环心往右）
 * @param {number} ayMin 竖直倾角 / ′（正 = 环心往上）
 */
export function ringCenter(axMin, ayMin, d, f = INSTR.f, L = INSTR.armLen) {
  const k = (f * L) / Math.max(d, 1e-9);
  return { x: rad(axMin / 60) * k, y: rad(ayMin / 60) * k };
}

/**
 * 倾角换算成"波前夹角"：M2 歪 α，返回光波前倾斜 β = α·L/f。
 * 渲染时用 2β·x 作为相位里的线性项，它和上面的环心公式是同一套。
 */
export function tiltToBeta(axMin, f = INSTR.f, L = INSTR.armLen) {
  return rad(axMin / 60) * (L / f);
}

/** 屏上某点的相位（弧度）—— 渲染与判据共用同一个式子 */
export function fringePhase(x, y, p) {
  const d = p.d;
  const lam = wlMM(p.lambdaNm ?? INSTR.lambdaHeNe);
  const f = p.f ?? INSTR.f;
  const th = Math.atan2(Math.hypot(x, y), f);
  const bx = tiltToBeta(p.axMin || 0, f);
  const by = tiltToBeta(p.ayMin || 0, f);
  return (TAU / lam) * (2 * d * Math.cos(th) + 2 * (bx * x + by * y));
}

/**
 * 钠光双线的可见度：V(d) = |cos(π·2d·Δλ/λ²)|
 * 单色光（He-Ne）恒为 1。
 */
export function visibility(d, lambdaNm = INSTR.lambdaNa, dLambdaNm = INSTR.dLambdaNa) {
  if (!dLambdaNm) return 1;
  const lam = wlMM(lambdaNm);
  const dl = wlMM(dLambdaNm);
  return Math.abs(Math.cos((Math.PI * 2 * d * dl) / (lam * lam)));
}

/** 双线"拍"周期 / mm：相邻两次可见度极小之间的 Δd = λ²/(2Δλ) */
export function beatPeriod(lambdaNm = INSTR.lambdaNa, dLambdaNm = INSTR.dLambdaNa) {
  const lam = wlMM(lambdaNm);
  const dl = wlMM(dLambdaNm);
  return (lam * lam) / (2 * dl);
}

/* ═══════════════════════════════════════════ 数环 → 波长 */

/** 位移 Δd / mm 对应的条纹吞吐数（实数） */
export const fringeCount = (dd, lambdaNm = INSTR.lambdaHeNe) => (2 * Math.abs(dd)) / wlMM(lambdaNm);

/** λ = 2Δd / N，返回 **nm** */
export const lambdaFromCount = (dd, N) => (N > 0 ? (2 * Math.abs(dd)) / N / 1e-6 : NaN);

/** Δλ = λ² / (2Δd)，返回 **nm** */
export const dLambdaFromBeat = (dd, lambdaNm = INSTR.lambdaNa) =>
  (dd > 0 ? (wlMM(lambdaNm) ** 2) / (2 * dd) / 1e-6 : NaN);

/**
 * 测波长结果 + 不确定度。
 * 两个误差源：① 测微鼓轮的读数分辨力（Δd 由两个读数相减）
 *             ② 数环本身 ±1 环（条纹过中心时人眼/计数器都可能多算少算一环）
 */
export function lambdaResult(dd, N, lambdaNm = INSTR.lambdaHeNe) {
  const lam = lambdaFromCount(dd, N);
  const uDd = (INSTR.drumRes / Math.sqrt(12)) * Math.SQRT2;   // 两个读数相减
  const uC = Math.abs(lam) * (1 / Math.max(N, 1));            // ±1 环
  const uD = Math.abs(lam) * (uDd / Math.max(Math.abs(dd), 1e-9));
  return {
    lambda: lam,
    lambdaTrue: lambdaNm,
    absErr: lam - lambdaNm,
    relErr: ((lam - lambdaNm) / lambdaNm) * 100,
    u: Math.hypot(uC, uD),
    uCount: uC,
    uDrum: uD,
  };
}

/** 钠双线结果 */
export function dLambdaResult(dd, lambdaNm = INSTR.lambdaNa) {
  const dl = dLambdaFromBeat(dd, lambdaNm);
  const uDd = (INSTR.drumRes / Math.sqrt(12)) * Math.SQRT2;
  return {
    dLambda: dl,
    trueValue: INSTR.dLambdaNa,
    absErr: dl - INSTR.dLambdaNa,
    relErr: ((dl - INSTR.dLambdaNa) / INSTR.dLambdaNa) * 100,
    u: Math.abs(dl) * (uDd / Math.max(dd, 1e-9)),
  };
}

/* ═══════════════════════════════════════════ 读数与判据 */

/** 测微鼓轮读数：量化到 0.0001 mm */
export const readD = (d) => Math.round(d / INSTR.drumRes) * INSTR.drumRes;

/** d 的四位小数格式（mm） */
export const fmtD = (d) => `${readD(d).toFixed(4)}`;

/** 环心偏移量（mm，标量，用于判据） */
export const centerOffset = (cx, cy) => Math.hypot(cx, cy);

/**
 * "调好了没有"的判据。返回各分项与总判定。
 * @param {object} p { d, axMin, ayMin, lambdaNm, V }
 */
export function alignment(p) {
  const { d, axMin = 0, ayMin = 0 } = p;
  const lam = p.lambdaNm ?? INSTR.lambdaHeNe;
  const c = ringCenter(axMin, ayMin, d);
  const off = centerOffset(c.x, c.y);
  const inView = off <= INSTR.screenR * 1.05;
  const centered = off <= INSTR.centerTol;
  const nRings = ringsInView(d, INSTR.f, lam, INSTR.screenR, off);
  const vis = p.V ?? visibility(d, lam, 0);
  const bright = vis > 0.25 && nRings >= 3;
  return {
    center: c,
    offset: off,
    inView,
    centered,
    nRings,
    vis,
    bright,
    ok: inView && centered && bright,
  };
}

/** 条纹间距（沿半径方向、半径 r 处的局部间距）/ mm —— 越往外越密 */
export function ringSpacing(r, d, f = INSTR.f, lambdaNm = INSTR.lambdaHeNe) {
  const lam = wlMM(lambdaNm);
  if (!(d > 0) || r <= 0) return Infinity;
  // r² = m·λ·f²/d ⇒ dm/dr = 2r·d/(λf²) ⇒ Δr = 1/(dm/dr)
  return (lam * f * f) / (2 * r * d);
}
