/**
 * 复摆的研究 · 物理引擎（纯函数、不碰 DOM、不引用 three.js）
 * 教材：实验 3.2「复摆的研究」（任意形状刚体绕水平轴微小角摆动）
 *
 * ── 模型 ─────────────────────────────────────────────────────────────
 *   摆杆按「均匀细杆」建模（教材实物是带孔的长条摆杆，重心在杆中点）：
 *     L   = 0.60 m            摆杆总长（质心在中点，到两端各 0.30 m）
 *     I_G / m = L²/12         绕质心轴的回转半径平方（细杆的经典结果）
 *     I / m   = I_G/m + h²    平行轴定理
 *     T = 2π·√( I/(m·g·h) ) = 2π·√( (L²/12 + h²)/(g·h) )     式 (3-6)(3-7)
 *   其中 h 是**悬点 O 到重心 G 的距离**（取绝对值）。
 *
 *   ★ 共轭性：T(h) = T(h′) 的两个根满足 h + h′ = 等值单摆长 L_等（式 3-12）。
 *     等值单摆长   L_等 = R_G²/h + h   （式 3-10）
 *     最小周期出现在 h = R_G 处，T_min = 2π√(2R_G/g)（T–h 曲线的最低点）。
 *
 *   ★ 用拟合直线求 g（式 3-13/3-14）：
 *       T²·h = (4π²/g)·(h² + R_G²)
 *     以 x = h²、y = T²·h 作直线，拟合得斜率 A、截距 B：
 *       g = 4π²/A        R_G = √(B/A)
 *
 *   ★ 用共轭性求 g：在 T–h 曲线上取一条水平线 T，交于 a、b、c、d 四点，
 *       h_a 与 h_c（同侧）、h_b 与 h_d 分别共轭；L_等 = |h_c − h_a| 等；
 *       再由 T = 2π√(L_等/g) 得  g = 4π²·L_等 / T²。
 */

export const INSTR = {
  /* 摆杆几何（教材 3.2 的装置） */
  rodL: 0.60,               // 摆杆总长 (m)
  holeStep: 0.02,           // 孔距 2 cm
  holeMin: 0.02,            // 最靠近重心的孔 h = ±2 cm
  holeMax: 0.28,            // 最远的孔 h = ±28 cm
  nHolesSide: 14,           // 两侧各 14 个孔（±2 ~ ±28，步长 2）→ 共 28 个
  holeR: 0.006,             // 圆孔半径 R（φ12 mm）—— 刀口托在孔的上边缘，悬点在孔心上方 R
  /* 重力与周期 */
  g: 9.80,                  // 重力加速度 (m/s²) —— 教材取 9.80
  /* 摆幅：微小角 ≤5°（sinθ≈θ 的前提） */
  ampDeg: 5.0,
  /* 光电计时器 */
  nPeriods: 10,             // 默认测 10 个周期（可选 10 / 30）
  /** 计时分辨率：数字毫秒计 0.001 s */
  timerRes: 0.001,
  /** 摆杆刻度尺的分辨率：1 mm */
  rulerRes: 0.001,
  /* ★ 正向调节螺钉（小配重，破坏对称）：从摆杆侧面沿杆宽方向径向拧入，位置可调 0~10 mm
   *   screwM：螺钉质量 2 g；screwPos：螺钉离杆几何中心的距离（正向，m，0~0.010） */
  screwM: 0.002,            // 2 g
  screwPos: 0.005,          // 默认 5 mm（0~10 mm 可调）
  screwPosMin: 0.0,
  screwPosMax: 0.010,
  rodMass: 0.250,           // 摆杆质量 kg（取 0.25，使 2 g 螺钉的偏移 δ≈0.04 mm 可测）
};

export const TAU = Math.PI * 2;
export const deg = (x) => x * 180 / Math.PI;
export const rad = (x) => x * Math.PI / 180;

/** 数字格式化：固定小数位 */
export function fmt(v, n = 2) {
  if (!isFinite(v)) return '—';
  return Number(v).toFixed(n);
}
export function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

/* ═══════════════════════════════ 物理量 */

/** 回转半径平方 R_G² = I_G/m（细杆：L²/12；默认不含螺钉） */
export function Rg2() { return INSTR.rodL * INSTR.rodL / 12; }
/** 回转半径 R_G = L/√12（细杆约 0.1732 m） */
export function Rg() { return Math.sqrt(Rg2()); }

/* ═══════════════════════════ ★ 正向调节螺钉（配重） */
/** 螺钉配重：m_s（kg）在正向（+）离杆几何中心 s（m）处；返回质心偏移 δ = m_s·s/(m+m_s) */
export function screwOffset(m = INSTR.screwM, s = INSTR.screwPos, m0 = INSTR.rodMass) {
  return (m * s) / (m0 + m);
}
/** 含螺钉后的回转半径平方（绕**新质心 G**）：R_G² = [I_G0 + m0·δ² + m_s·(s−δ)²] / (m0+m_s) */
export function Rg2WithScrew(m = INSTR.screwM, s = INSTR.screwPos, m0 = INSTR.rodMass) {
  const d = screwOffset(m, s, m0);
  const IG0 = m0 * INSTR.rodL * INSTR.rodL / 12;
  return (IG0 + m0 * d * d + m * (s - d) * (s - d)) / (m0 + m);
}
/**
 * ★ 带符号的「悬点 O 到质心 G」距离（含螺钉偏移）：
 *   孔心在刻度 hk（带符号，+ 在重心一侧），h_eff = sgn(hk)·(|hk| + R) + δ  （δ 朝正向 +）
 *   → 正向挂孔时悬点到 G 的距离略短（G 被螺钉拉向 + 方）；负向时略长 → 曲线不再对称。
 */
export function hEffSigned(hk) {
  const sgn = hk >= 0 ? 1 : -1;
  return sgn * (Math.abs(hk) + INSTR.holeR) + screwOffset();
}

/** 摆杆上所有孔位 h（m，带正负号）：+4~+28、−4~−28 */
export function holes() {
  const out = [];
  for (let i = 0; i < INSTR.nHolesSide; i++) {
    const v = INSTR.holeMin + i * INSTR.holeStep;
    out.push({ h: v, side: 1 });       // 重心上方（+）
    out.push({ h: -v, side: -1 });     // 重心下方（−）
  }
  return out.sort((a, b) => a.h - b.h);
}

/**
 * ★ 悬挂点定位：孔心在刻度 h_k 处，刀口托在孔的上边缘 → 悬点 O 到重心的距离
 *   h = h_k + R（R = INSTR.holeR）。
 */
export function hEff(hk) { return Math.abs(hk) + INSTR.holeR; }

/** 复摆周期 T = 2π·√((R_G² + h²)/(g·h))，h 取绝对值 */
export function periodOf(h, g = INSTR.g) {
  const a = Math.abs(h);
  if (a <= 1e-9) return Infinity;
  return TAU * Math.sqrt((Rg2WithScrew() + a * a) / (g * a));
}

/** 等值单摆长 L_等 = R_G²/h + h（共轭两孔之和） */
export function equivLength(h) {
  const a = Math.abs(h);
  return Rg2() / a + a;
}

/** T–h 曲线最低点：h = R_G，T_min = 2π√(2R_G/g) */
export function minPoint(g = INSTR.g) {
  const r = Rg();
  return { h: r, T: TAU * Math.sqrt(2 * r / g) };
}

/** 给定周期 T，求共轭的两根 |h|（解 h² − (gT²/4π²)h + R_G² = 0） */
export function conjugateForT(T, g = INSTR.g) {
  // h² − L·h + R_G² = 0 ，L = gT²/(4π²)
  const L = g * T * T / (TAU * TAU);
  const disc = L * L - 4 * Rg2();
  if (disc < 0) return null;
  const s = Math.sqrt(disc);
  return { h1: (L - s) / 2, h2: (L + s) / 2, L };
}

/* ═══════════════════════════════ 摆动运动（小角度简谐） */

/** t 时刻摆角 θ(t) = θ₀·cos(ωt)，从 +θ₀ 释放（摆杆由静止开始摆） */
export function thetaAt(t, h, ampDeg = INSTR.ampDeg, g = INSTR.g) {
  const a = Math.abs(h);
  if (a <= 1e-9) return 0;
  const w = TAU / periodOf(a, g);
  return rad(ampDeg) * Math.cos(w * t);
}

/** 角速度 ω(t) = −θ₀·ω·sin(ωt) */
export function omegaAt(t, h, ampDeg = INSTR.ampDeg, g = INSTR.g) {
  const a = Math.abs(h);
  if (a <= 1e-9) return 0;
  const w = TAU / periodOf(a, g);
  return -rad(ampDeg) * w * Math.sin(w * t);
}

/* ═══════════════════════════════ 光电计时 */

/**
 * 光电门在第 t 时刻是否被挡光针遮挡：
 *   取「以悬点 O 为圆心的弧」，摆角 θ<0 时的最大幅度点（或往返经过 θ=0）时挡光针扫过。
 *   这里**物理简化**：挡光针装在摆杆末端（离悬点 L_pin 处），
 *   摆过平衡位置时经过光电门 —— 每**半个周期**触发一次。
 *   教材里「第 1 次触发开始计时，第 n+1 次通过停止计时」。
 * @returns 挡光针在竖直方向上的投影位置（世界坐标 y 相对悬点），供 3D 场景判断
 */
export function isBlocked(theta, h) {
  // 摆杆末端（挡光针）离悬点 L_pin 处，它的水平位移 x = L_pin·sinθ。
  //   若光电门缝在 x=0 处，|x| 很小即遮住。
  return Math.abs(theta) < 0.02;   // 约 ±1.15°
}

/**
 * 光电计时：给定 n 个周期，返回**第 2 次到第 n+1 次触发之间的时间**。
 *   「第一个周期将不作测量，从第二个起共测 n 个周期，然后计算平均值」
 *   → 触发时刻：t_k（经过平衡位置），周期序号从第 2 次开始计时、到第 n+1 次停。
 * 触发时刻：θ(t)=0 的过零时刻 t = (k+1/2)·T/2  (k=0,1,2,…)
 */
export function gateTriggerTimes(T, n = INSTR.nPeriods, k0 = 0) {
  // 过零（平衡位置）每 T/2 一次：第 1 次在 T/4
  const arr = [];
  for (let k = 0; k < n + 2; k++) arr.push(T / 4 + k * T / 2);
  return arr;
}

/**
 * 测量 n 个周期的时间（数字毫秒计）：
 *   从第 2 次触发计时到第 n+1 次停止 → 时间跨度 = n 个周期 × T
 *   （因为触发一次是半周期，从 2→n+1 共 n 个周期）。
 */
export function measurePeriodTime(T, n = INSTR.nPeriods) {
  return n * T;
}

/* ═══════════════════════════════ 仿真读数（含仪器误差） */

/** 随机数（给定种子 → 可复现，便于测试） */
export function makeRng(seed = 12345) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * 模拟一次光电计时读数：
 *   - 摆杆在 θ₀ 处由静止释放（θ₀ = 5°）
 *   - 计时器按 0.001 s 量化
 *   - 加一点随机（人按释放的抖动、计时器的起振误差 ±1 个量化）
 * @returns { totalTime, period } 量化后的 n 个周期总时间与平均周期
 */
export function measure(h, n = INSTR.nPeriods, rng = Math.random) {
  const T = periodOf(h);
  const Tt = n * T;
  // 计时误差：±0.02%（起止触发的量化 & 手按释放的时刻随机，教材要求 ≤0.2%）
  const jitter = (rng() - 0.5) * 2 * 0.0005 * Tt;
  const total = roundTo(Tt + jitter, INSTR.timerRes);
  return { totalTime: total, period: total / n, n };
}

/** 量化到某分辨率 */
export function roundTo(v, res) {
  if (!(res > 0)) return v;
  return Math.round(v / res) * res;
}

/** 量化时间到 0.001 s */
export function quantTime(t) { return roundTo(t, INSTR.timerRes); }

/* ═══════════════════════════════ 统计与拟合 */

/** 最小二乘直线 y = a + b·x（返回 {n, a, b, r2}） */
export function linfit(pts) {
  const n = pts.length;
  if (n < 2) return null;
  let sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0;
  for (const p of pts) {
    sx += p.x; sy += p.y; sxx += p.x * p.x; sxy += p.x * p.y; syy += p.y * p.y;
  }
  const den = n * sxx - sx * sx;
  if (Math.abs(den) < 1e-18) return null;
  const b = (n * sxy - sx * sy) / den;
  const a = (sy - b * sx) / n;
  // r²
  const ybar = sy / n;
  let ssTot = 0, ssRes = 0;
  for (const p of pts) {
    ssTot += (p.y - ybar) ** 2;
    ssRes += (p.y - (a + b * p.x)) ** 2;
  }
  const r2 = ssTot > 0 ? 1 - ssRes / ssTot : 1;
  return { n, a, b, r2 };
}

/**
 * ★ 式 (3-13)(3-14)：用拟合直线求 g 与 R_G
 *   x = h², y = T²·h → y = (4π²/g)·x + (4π²·R_G²/g)
 *   斜率 A = 4π²/g  →  g = 4π²/A
 *   截距 B = 4π²·R_G²/g → R_G = √(B/A)
 */
export function fitT2h(data) {
  // data: [{h, T}]（h 取正，或带符号都行 —— 这里用 |h|）
  const pts = data.map((r) => {
    const h = Math.abs(r.h);
    return { x: h * h, y: r.T * r.T * h };
  });
  const f = linfit(pts);
  if (!f) return null;
  const g = TAU * TAU / f.b;
  const Rg = Math.sqrt(Math.max(0, f.a / f.b));
  return { ...f, g, Rg, A: f.b, B: f.a };
}

/**
 * ★ 用共轭性求 g：给定周期 T，在 T–h 曲线上取水平线，交对称曲线于 4 点，
 *   同侧的共轭两点距离 = 等值单摆长 L_等。
 *   这里直接从**测量数据**里找最接近该 T 的两个反向点来估（也可直接理论算）。
 *   返回 { L, g }。
 */
export function gByConjugate(T, g = INSTR.g) {
  const c = conjugateForT(T, g);
  if (!c) return null;
  // ★ 等值单摆长 L = h₁ + h₂（式 3-12）—— 在 T–h 图上就是水平线 MN 与
  //   「左枝外根 a(−h₂)」与「右枝内根 c(+h₁)」的间距 |h_c − h_a| = h₁ + h₂
  const L = c.h1 + c.h2;
  return { L, g: (TAU * TAU * L) / (T * T), h1: c.h1, h2: c.h2 };
}

/* ═══════════════════════════════ 参考值 */

/** 理论参考：参数与预期结果 */
export function reference() {
  const R = Rg();
  return {
    g: INSTR.g,
    Rg: R,
    Rg2: Rg2(),
    L: INSTR.rodL,
    Tmin: TAU * Math.sqrt(2 * R / INSTR.g),
    hAtTmin: R,
  };
}

/* ═══════════════════════════════ 误差辅助 */

export function relErr(meas, theory) {
  if (!isFinite(meas) || !isFinite(theory) || Math.abs(theory) < 1e-15) return NaN;
  return Math.abs(meas - theory) / Math.abs(theory);
}

/** 均值与标准差（样本） */
export function stats(arr) {
  const n = arr.length;
  if (!n) return { n: 0, mean: NaN, sd: NaN };
  const mean = arr.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(arr.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1));
  return { n, mean, sd };
}
