/**
 * 多普勒效应的研究与应用 —— 物理引擎（纯函数，不碰 DOM）
 *
 * 教材：反射式多普勒超声综合实验仪（40 kHz 超声波、小车上的铝板反射）
 *
 *   声源 / 接收器都在导轨右端固定不动，小车带着反射板以 v 运动：
 *     v 朝探头（靠近）：f = f0·(u+v)/(u−v)，  Δf = |f − f0| = 2f0·v/(u−v)
 *     v 背离探头（远离）：f = f0·(u−v)/(u+v)，Δf = 2f0·v/(u+v)
 *   仪器只显示标量频差 Δf（分不清正负），于是把速度写成：
 *     靠近：k  = Δf/(2f0 + Δf)  →  v = k·u
 *     远离：k′ = Δf/(2f0 − Δf)  →  v = k′·u
 *   光电门（参考）：挡光片宽 5.0 cm，计时器 1 µs，v_gate = 0.050 / Δt。
 *
 *   实验一：7 档转速（20 %~80 %）× 靠近 / 远离 × 各 6 次；
 *           横轴 k（或 k′）、纵轴 v 作直线，斜率即声速 u；与
 *           u_理论 = 331.45·√(1 + t/273.15) 比较。
 *   实验二：用实验一测得的 u，由各档 Δf 反求小车速度 v = k·u。
 *   实验三：匀速 / 匀加速运动的速度曲线（只观察，不记数据）。
 */

export const INSTR = {
  f0: 40000,              // 发射频率 40 kHz
  flagLen: 0.050,         // 挡光片沿运动方向的宽度 5.0 cm
  gateRes: 1e-6,          // 光电门计时分辨率 1 µs
  dfRes: 1,               // 频差计数分辨率 1 Hz
  reps: 6,                // 每组重复次数

  // 导轨行程（m）：小车中心从左限位到右限位；也直接作为三维场景里的世界坐标 x
  xL: -0.400,
  xR: 0.280,
  travel: 0.680,
  gateMidX: -0.060,       // 中间测速光电门位置
  gateLX: -0.372,         // 左限位光电门
  gateRX: 0.252,          // 右限位光电门
  headX: 0.462,           // 超声换能器端面 x

  // 实验一：电机转速 20 %~80 %，每档 10 %
  speeds: [20, 30, 40, 50, 60, 70, 80],
  // 实验二：三个固定档
  presets: [
    { name: '速度1', pct: 30 },
    { name: '速度2', pct: 50 },
    { name: '速度3', pct: 70 },
  ],

  // 环境温度范围（℃）
  tempDef: 22.0,
  tempMin: 16,
  tempMax: 30,
  tempStep: 0.5,

  // 实验三：速度曲线
  curvePcts: [20, 30, 40, 50, 60, 70, 80],
  v0Pcts: [20, 30, 40, 50],   // 匀加速初速度 20 %~50 %
  accelPcts: [1, 2, 3, 4, 5], // 加速度设定 1 %~5 %
  aPerPct: 0.05,              // 1 % ≈ 0.05 m/s²（5 % → 0.25 m/s²）
};

/** 电机转速百分比 → 名义小车速率（m/s）：20 % → 0.20 m/s，80 % → 0.80 m/s */
export const vNomOf = (pct) => pct * 0.01;

/** 声速理论值：u = 331.45·√(1 + t/273.15)（m/s） */
export function uOfTemp(t) {
  return 331.45 * Math.sqrt(1 + t / 273.15);
}

/** 匀加速的加速度：设定 1~5 % → 0.05~0.25 m/s² */
export const accelOf = (accelPct) => accelPct * INSTR.aPerPct;

/**
 * 一次真实测量（靠近 / 远离）。
 *   · 每次走一趟的电机速率有 ±0.45 % 的负载起伏（真实皮带 / 丝杠的重复性）
 *   · 频差计数器分辨 1 Hz，叠加 ±0.4 Hz 噪声后取整
 *   · 光电门 1 µs 计时 + 两沿各 ±3 µs 抖动，v_gate = 0.050 / Δt
 * 返回 { v: 光电门速度, df: 频差 Hz, k: 归一化频移, vTrue: 真实行程均速 }
 */
export function simulateRun({ pct, dir, temp }, rnd = Math.random) {
  const u = uOfTemp(temp);
  const vNom = vNomOf(pct);
  const vTrue = vNom * (1 + (rnd() - 0.5) * 0.009);       // ±0.45 %
  const signed = dir * vTrue;                              // + 靠近 / − 远离
  const fRec = INSTR.f0 * (u + signed) / (u - signed);
  const dfIdeal = Math.abs(fRec - INSTR.f0);
  const df = Math.max(INSTR.dfRes, Math.round((dfIdeal + (rnd() - 0.5) * 0.8) / INSTR.dfRes) * INSTR.dfRes);
  const k = kOfDf(df, dir);

  const dtTrue = INSTR.flagLen / vTrue;
  const dt = Math.round((dtTrue + (rnd() - 0.5) * 6e-6) / INSTR.gateRes) * INSTR.gateRes;
  const vGate = INSTR.flagLen / dt;

  return { v: vGate, df, k, vTrue, pct, dir };
}

/** 频差 → 归一化频移 k（靠近）或 k′（远离） */
export function kOfDf(df, dir) {
  return dir > 0 ? df / (2 * INSTR.f0 + df) : df / (2 * INSTR.f0 - df);
}

/** 由 k、声速 u 反求小车速度 v = k·u */
export const vFromK = (k, u) => k * u;

/** 回车频率（Hz）—— 理论值，供图表 / 说明用 */
export function fRecOf(v, dir, u) {
  const s = dir * v;
  return INSTR.f0 * (u + s) / (u - s);
}

/** 往返（首先用于说明）频差理论值 */
export function dfIdeal(v, dir, u) {
  return Math.abs(fRecOf(v, dir, u) - INSTR.f0);
}

// ═══════════════════════════════════════════ 统计
export const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : NaN);

export function stdev(a) {
  if (a.length < 2) return NaN;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1));
}

export const relErrPct = (v, ref) => (Number.isFinite(v) && ref ? Math.abs(v - ref) / ref * 100 : NaN);
export const signedErrPct = (v, ref) => (Number.isFinite(v) && ref ? (v - ref) / ref * 100 : NaN);

/**
 * 最小二乘直线 y = a·x + b
 * @param {{x:number,y:number}[]} pts
 */
export function fitLine(pts) {
  const n = pts.length;
  if (n < 2) return { slope: NaN, intercept: NaN, r2: NaN, n };
  let sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0;
  for (const p of pts) {
    sx += p.x; sy += p.y; sxx += p.x * p.x; sxy += p.x * p.y; syy += p.y * p.y;
  }
  const den = n * sxx - sx * sx;
  if (Math.abs(den) < 1e-18) return { slope: NaN, intercept: NaN, r2: NaN, n };
  const slope = (n * sxy - sx * sy) / den;
  const intercept = (sy - slope * sx) / n;
  const rNum = n * sxy - sx * sy;
  const rDen = Math.sqrt((n * sxx - sx * sx) * (n * syy - sy * sy));
  const r = rDen === 0 ? 0 : rNum / rDen;
  return { slope, intercept, r2: r * r, r, n };
}

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const fmt = (v, d = 3) => (Number.isFinite(v) ? v.toFixed(d) : '—');

/** 科学计数 / 有效数字辅助：用于展示很小的量 */
export function sci(v, d = 3) {
  if (!Number.isFinite(v) || v === 0) return '—';
  const e = Math.floor(Math.log10(Math.abs(v)));
  const m = v / 10 ** e;
  const sup = String(e).replace(/-/g, '⁻').replace(/[0-9]/g, (c) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[+c]);
  return `${m.toFixed(d)}×10${sup}`;
}
