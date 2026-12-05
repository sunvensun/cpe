/**
 * 多普勒效应的研究与应用 —— 物理引擎（纯函数，不碰 DOM）
 *
 * 教材：实验 4.16，COC-DPL-F 反射式多普勒超声综合实验仪
 *
 * ══ 一、为什么回波频差是 2f₀v/u ════════════════════════════
 *   换能器（发射 + 接收）固定在导轨一端，小车带着铝板以速度 v 迎面而来。
 *   这不是"声源在动"也不是"观察者在动"，而是**反射体在动** —— 走两遍多普勒：
 *
 *     ① 换能器 → 小车（观察者在动）：   f₁ = f₀ (u + v)/u
 *     ② 小车 → 换能器（声源在动）：     f  = f₁ · u/(u − v)
 *     ⇒ f = f₀ (u + v)/(u − v)
 *
 *   这正是教材式 (4-113)：f = f₀(u+v)/(u−v)、Δf = 2f₀v/(u−v)、
 *   v = u(f−f₀)/(f+f₀)。近似到 v ≪ u 时回到 Δf ≈ 2f₀v/u —— 这就是
 *   "频差里多了一个 2" 的来源（一来一回两遍多普勒）。
 *
 * ══ 二、径向分量 v·cosθ ═══════════════════════════════════
 *   导轨如果摆得与声束方向差一个角 θ，只有径向分量 v·cosθ 参与频移。
 *   本仪器超声头**装在导轨上方走不到的角落**（高 95 mm、横向偏 55 mm），
 *   连"最正"的中段也只有 cosθ ≈ 0.98。学生若直接把光电门测的 v 代进
 *   式 (4-114)，算出的声速会恒偏大 2 %（因为分母里多半了 2 % 的速度）。
 *   → 这正是思考题 1 的落脚点，也是"为什么实测声速总比公式值大"的答案之一。
 *
 * ══ 三、仪器显示（读数误差的真正来源）══════════════════════
 *   真机面板是 3½ 位数字表：Δf 以 Hz 显示（整数）、v 以 cm/s 两位小数、
 *   f₀ 固定 40.000 kHz。所以误差全部来自**量化**：
 *     · 低速档 Δf 只有 68 Hz，±0.5 Hz 就是 ±0.7 % —— 与试验数据吻合（低速端误差大）
 *     · 高速档 Δf 274 Hz，±0.5 Hz 只有 ±0.2 %
 *   模型里就按分辨率量化，不再另外加随机数（误差要能被统计解释）。
 */
const PI = Math.PI;

// ═══════════════════════════════════════ 仪器常数
export const INSTR = {
  /** 发射频率 f₀（Hz）—— 单片机产生 40 kHz 方波，低通滤成正弦 */
  f0: 40000,
  /** 挡光片宽度（m）—— 光电门测速用，教材明确 1.2 cm */
  vane: 0.012,
  /** 导轨有效行程（m）：电机端 0 → 换能器端 1.20 */
  track: 1.20,
  /** 光电门（挡光片中心线）位置（m，从电机端起算） */
  gate: 0.660,
  /** 小车初始停位（m）：挡光片中心离电机端 */
  x0: 0.120,
  /** 电机转速可设范围（%）—— 教材：超出会导致电机起不来或异常 */
  nMin: 20,
  nMax: 80,
  /** 转速 → 车速：1.5 cm/s 每 1 %，80 % 时 1.20 m/s */
  vPerPct: 0.015,
  /** 超声头位置：导轨上方 95 mm、横向偏 55 mm（换能器装在光电门旁，够不到正中） */
  hHead: 0.095,
  dHead: 0.055,
  /** 频差分辨率（Hz）：3½ 位，整数显示 */
  fRes: 1,
  /** 速度分辨率（m/s）：cm/s 两位小数 */
  vRes: 1e-4,
  /** 小车一次"运行"走过的距离（m）：左限位 → 右限位 */
  runLen: 1.02,
  /** 导轨允许摆歪的角度范围（°）：导轨没靠到定位销时就会歪 */
  tiltMax: 6,
  /** 声速公式的参考温度（℃）—— 实验室空调常开，恒 20 ℃ */
  tempC: 20,
};

// ═══════════════════════════════════════ 声速
/** 实验室温度（℃）—— 空调常开，恒 20 ℃ */
export const TEMP_C = INSTR.tempC;

/**
 * 理论声速 u = 331.45·√(1 + t/273.15)（m/s）—— 教材式 (4-116)
 */
export function soundSpeed(t = INSTR.tempC) {
  return 331.45 * Math.sqrt(1 + t / 273.15);
}

/**
 * 空气里"真实"的声速（模型内部用，学生看不到）
 *   ★ 干空气公式低估了实验室空气：湿度、CO₂ 与未修正的温度梯度都让它略高。
 *     这里取 +3.2 m/s —— 少了这一项，测出来的 u 会与式 (4-116) 一字不差，
 *     误差表里全是 0.0x %，"算相对误差"这一步就没意义了。
 */
export function trueSpeed(t = INSTR.tempC) {
  return soundSpeed(t) + 3.2;
}

// ═══════════════════════════════════════ 转速 → 速度
/** 电机转速（%）→ 小车速度（m/s） */
export function speedForPct(pct) {
  return pct * INSTR.vPerPct;
}

// ═══════════════════════════════════════ 几何
/**
 * 小车在 x 处时，它与换能器的几何关系
 * @param {number} x    挡光片位置（m，从电机端起算）
 * @param {Object} g    { tilt: 导轨歪斜角(rad) }
 * @returns {{ r:number, cos:number, theta:number }} 距离、径向余弦、夹角
 */
export function geom(x, g = {}) {
  const tilt = g.tilt || 0;
  const dx = INSTR.track - x;
  const dz = INSTR.dHead + dx * Math.tan(tilt);
  const r = Math.hypot(dx, dz, INSTR.hHead);
  return { r, cos: dx / r, theta: Math.acos(Math.max(-1, Math.min(1, dx / r))) };
}

// ═══════════════════════════════════════ 多普勒
/** 回波中心频率（Hz）：f = f₀(u+v_r)/(u−v_r)，靠近为正 */
export function echoFreq(vr, u = trueSpeed()) {
  return INSTR.f0 * (u + vr) / (u - vr);
}

/**
 * 频差 Δf（Hz）
 *   Δf = 2 f₀ |v_r| / (u − |v_r|)        —— 教材 (4-113)，回波 f 与 f₀ 直接相减
 *   ★ 那个 2 来自"一来一回"（换能器→车→换能器，两遍多普勒），不是笔误。
 *   ★ 电路无法表征负频移，靠近与远离都显示正值（教材 4.16 原文）。
 */
export function beatFreq(vr, u = trueSpeed()) {
  const a = Math.abs(vr);
  return 2 * INSTR.f0 * a / (u - a);
}

/** Δf 量化（3½ 位，整数 Hz） */
export const quantF = (f) => Math.round(f / INSTR.fRes) * INSTR.fRes;
/** v 量化（cm/s 两位小数） */
export const quantV = (v) => Math.round(v / INSTR.vRes) * INSTR.vRes;

/**
 * 光电门读数：v = L / Δt，L 是挡光片宽度 1.2 cm
 *   @param {number} v 真实车速（m/s）
 *   @param {number} jitter 前后沿抖动（s）—— 模型里固定为 0，误差靠量化刻画
 */
export function gateSpeed(v, jitter = 0) {
  const dt = INSTR.vane / v + jitter;
  return quantV(INSTR.vane / dt);
}

// ═══════════════════════════════════════ 反演 / 数据处理
/**
 * 由频差反推速度 —— 教材式 (4-114)、(4-115)
 *   靠近：v = u·Δf/(2f₀+Δf)     远离：v = u·Δf/(2f₀−Δf)
 */
export function speedFromBeat(df, u, dir = 'near') {
  const f0 = INSTR.f0;
  return dir === 'near' ? u * df / (2 * f0 + df) : u * df / (2 * f0 - df);
}

/**
 * k = Δf/(2f₀+Δf)、k′ = Δf/(2f₀−Δf)  —— 教材：v = k·u
 *   ★ v 用光电门测得，k 用频差算出，k–v 图的斜率就是声速 u。
 *   ★ 不能写成 speedFromBeat(df, 1, dir)：那里是 u·Δf/(2f₀+Δf)，u 代 1 只
 *     约掉了 u，Δf 与 2f₀ 仍不同量纲 —— 结果比 1 小 8 万倍。
 */
export function kOf(df, dir = 'near') {
  const f0 = INSTR.f0;
  return dir === 'near' ? df / (2 * f0 + df) : df / (2 * f0 - df);
}

/**
 * 一次测量（小车从一端走到另一端，只读最后一次光电门 + 频差）
 * @param {Object} o { pct, dir:'near'|'far', x 光电门处位置, tilt, u 真声速 }
 * @returns {{ pct, dir, v, vcos, theta, df, k }}
 *   v     光电门测得的车速（m/s）
 *   vcos  径向分量（m/s）—— 学生看不到，做题要先算
 *   theta 声束与运动方向夹角（rad）
 */
export function measure(o) {
  const u = o.u ?? trueSpeed();
  const { cos, theta } = geom(o.x ?? INSTR.gate, { tilt: o.tilt || 0 });
  const v = speedForPct(o.pct);
  // 车在导轨上单向跑；远离探头 = 朝电机端跑，径向速度为负
  const sgn = o.dir === 'near' ? 1 : -1;
  const vr = sgn * v * cos;
  const df = quantF(beatFreq(vr, u));
  return {
    pct: o.pct, dir: o.dir,
    v: quantV(v), vcos: sgn * vr, theta,
    df, k: kOf(df, o.dir),
  };
}

/** 最小二乘 y = a + b·x → { a, b, r2 } */
export function linfit(pts) {
  const n = pts.length;
  if (n < 2) return null;
  let sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0;
  for (const p of pts) {
    sx += p.x; sy += p.y;
    sxx += p.x * p.x; sxy += p.x * p.y; syy += p.y * p.y;
  }
  const den = n * sxx - sx * sx;
  if (Math.abs(den) < 1e-15) return null;
  const b = (n * sxy - sx * sy) / den;
  const a = (sy - b * sx) / n;
  const rNum = n * sxy - sx * sy;
  const rDen = Math.sqrt((n * sxx - sx * sx) * (n * syy - sy * sy));
  const r = rDen === 0 ? 0 : rNum / rDen;
  return { a, b, r2: r * r, r };
}

/** 平均与样本标准差 */
export function stats(arr) {
  const xs = arr.filter((v) => Number.isFinite(v));
  const n = xs.length;
  if (!n) return { n: 0, mean: NaN, sd: NaN };
  const mean = xs.reduce((s, v) => s + v, 0) / n;
  const sd = n > 1 ? Math.sqrt(xs.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1)) : NaN;
  return { n, mean, sd };
}

/** 相对误差（%） */
export const relErr = (v, ref) => (Math.abs(ref) > 0 ? Math.abs(v - ref) / Math.abs(ref) * 100 : NaN);

/**
 * 由 k 反算声速：u = v / k
 *   @param {'v'|'vcos'} mode 用光电门速度还是径向分量（对应思考题 1）
 */
export function speedFromK(v, k) {
  return k > 0 ? v / k : NaN;
}

/**
 * 实验二的三档"速度"：仪器按固定占空比跑，实测速度并不恰好等于标称值
 *   真机上这三档也是"设定值"，最终以光电门读数与频差为准。
 */
export const GEAR_PCT = [40, 55, 70];

// ═══════════════════════════════════════ 小工具
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const fmt = (v, n = 3) => (Number.isFinite(v) ? v.toFixed(n) : '—');
export const deg = (rad) => rad * 180 / PI;
