/**
 * 密立根油滴实验（教材 实验 5.6）—— 物理模型
 *
 * 静态（平衡）法：
 *   (5-36)  qV/d = (4/3)π a³ ρ g           电场力与重力平衡
 *   (5-37)  6πη a v_g = (4/3)π a³ ρ g      匀速下落，斯托克斯阻力 = 重力
 *   (5-38)  a = √( 9 η v_g / (2 ρ g) )     不加修正的半径
 *   (5-39)  a = √( 9 η v_g / (2 ρ g (1 + b/(pa))) )    分子自由程修正
 *   (5-40)  q = (4/3)π a³ ρ g d / V
 *   (5-41)  v_g = l / t_g
 *   (5-42)  把 (5-41)(5-40)(5-39) 代进去，就是用 V 和 t_g 算 q 的式子
 *
 * ★ 本模型的"真值"和"学生算法"必须自洽：
 *   下落速度里就带上 (1 + b/(pa)) 修正，学生用 (5-39) 反解半径时正好能还原 a，
 *   于是 q 只差测量噪声，不会出现"修正项用了两次 / 一次也没用"的系统偏差。
 */

/** 教材【实验参数】 */
export const INSTR = {
  rho: 981,             // 油的密度 kg/m³
  g: 9.80,              // 重力加速度 m/s²
  eta: 1.83e-5,         // 空气粘滞系数 kg/(m·s)
  l: 1.2e-3,            // 匀速下落距离 m（分划板 0 → 6 线）
  b: 8.22e-3,           // 修正常数 m·Pa
  p: 1.013e5,           // 大气压强 Pa
  d: 5.00e-3,           // 平行极板距离 m
  E: 1.602176634e-19,   // 基本电荷（公认值）C
  Vmax: 500,            // 平衡电压上限 V
  Vboost: 250,          // "提升"档在平衡电压上叠加的电压 V
  /** 分划板：0 → 6 线共 1.2 mm，每格 0.2 mm */
  tickMM: 0.2,
  line0: 0,
  line1: 6,
  /** ★ 0 线到 6 线的实际距离（mm）= 6 格 × 0.2 mm = 1.2 mm。
   *  line1 = 6 是"第几格"这个**序号**，不是毫米数 —— 混用会让油滴永远落不到"6 线"。 */
  get span() { return this.line1 * this.tickMM; },
  /** 视场高度（mm）—— 0 线上方留一点，6 线下方留一点 */
  fovTop: -0.55,
  fovBottom: 2.25,
};

/**
 * 油滴表：每颗油滴由「半径 a（µm）+ 电荷数 n」定义，
 * 平衡电压、下落时间都是从这两个量推出来的（不手填，保证自洽）。
 *   n 取 2~10：电荷少，q/e 的整数性看得清楚
 *   a 取 0.7~1.5 µm：下落 1.2 mm 用 4~18 s，平衡电压 240~430 V
 */
const DROP_SPEC = [
  { a: 0.735, n: 2 },     // U≈250 V，下落 17 s（慢而稳）
  { a: 0.894, n: 3 },     // U≈300 V，12 s
  { a: 0.938, n: 4 },     // U≈260 V，10 s
  { a: 1.061, n: 5 },     // U≈300 V，8 s
  { a: 1.089, n: 6 },     // U≈270 V，8 s
  { a: 1.268, n: 8 },     // U≈320 V，6 s
];
// ★ 平衡电压一律落在 240~340 V：这样「提升」（+250 V）不会撞 500 V 上限，
//   油滴能明显升上去；同时下落 1.2 mm 用时 6~17 s，既看得清又不用等太久。

/** 径向上的"视场坐标"（mm）—— 只是让几颗油滴别叠在一起 */
const SPAWN_S = [-0.35, -0.15, 0.05, 0.30, 0.55, 0.85];
const SPAWN_X = [0.10, -0.18, 0.22, -0.05, 0.16, -0.22];   // 横向（mm）

/** 夹紧 */
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** 修正因子 1 + b/(pa) */
export const cunningham = (a) => 1 + INSTR.b / (INSTR.p * a);

/** 平衡电压：让油滴静止所需的极板电压（V） */
export function balanceVoltage(a, n, e = INSTR.E) {
  return (4 / 3) * Math.PI * a ** 3 * INSTR.rho * INSTR.g * INSTR.d / (n * e);
}

/** 匀速下落速度（m/s），带分子自由程修正 */
export function fallSpeed(a) {
  return 2 * INSTR.rho * INSTR.g * a * a * cunningham(a) / (9 * INSTR.eta);
}

/** 下落 l 所需时间（s） */
export const fallTime = (a) => INSTR.l / fallSpeed(a);

/** 油滴质量（kg） */
export const massOf = (a) => (4 / 3) * Math.PI * a ** 3 * INSTR.rho;

/**
 * 由下落时间反解半径（学生算法）
 *   先按 (5-38) 给初值，再按 (5-39) 迭代三次（修正项里含 a，但只需近似值）
 */
export function radiusFromTime(t) {
  const v = INSTR.l / t;
  const k = 9 * INSTR.eta * v / (2 * INSTR.rho * INSTR.g);
  let a = Math.sqrt(k);
  for (let i = 0; i < 4; i++) a = Math.sqrt(k / cunningham(a));
  return a;
}

/**
 * 由平衡电压 + 下落时间算油滴电荷（学生算法，(5-42)）
 *   q = (4/3)π a³ ρ g d / V
 */
export function chargeFrom(V, t) {
  const a = radiusFromTime(t);
  return (4 / 3) * Math.PI * a ** 3 * INSTR.rho * INSTR.g * INSTR.d / V;
}

/** 反解出来的半径与真值对照（用于教学提示，不进结果） */
export const radiusError = (aTrue, t) => (radiusFromTime(t) - aTrue) / aTrue;

/** 油滴在电场里的竖直速度（m/s，向下为正） */
export function driftSpeed(a, q, V) {
  const drag = 6 * Math.PI * INSTR.eta * a / cunningham(a);
  const up = q * V / INSTR.d;
  const down = massOf(a) * INSTR.g;
  return (down - up) / drag;
}

/** 把电荷换成"几个电子" */
export const electronsOf = (q, e = INSTR.E) => q / e;

/** 逆向验证法：q/e 四舍五入取整，再回算 e */
export function reverseCheck(q, e = INSTR.E) {
  const n = Math.max(1, Math.round(q / e));
  return { n, e: q / n, raw: q / e };
}

export const DROPS = DROP_SPEC.map((s, i) => {
  const a = s.a * 1e-6;
  const q = s.n * INSTR.E;
  return {
    id: i + 1,
    a, q, n: s.n, cls: s.cls,
    Vbal: balanceVoltage(a, s.n),
    t: fallTime(a),
    s0: SPAWN_S[i],
    x: SPAWN_X[i],
  };
});

/** 位移 → 分划板读数（mm） */
export const mmOf = (s) => s;

/** 一组"视场里其它油滴"（不参与测量，只做背景） */
export const NOISE_DROPS = [
  { a: 2.4e-6, x: -0.42, v: 0.30 },
  { a: 3.1e-6, x: 0.38, v: 0.46 },
  { a: 1.9e-6, x: -0.30, v: 0.22 },
  { a: 2.8e-6, x: 0.48, v: 0.40 },
];
