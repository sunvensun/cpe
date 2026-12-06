/**
 * 多普勒效应的研究与应用 —— 物理引擎（纯函数，不碰 DOM）
 *
 * 教材：实验 4.16，COC-DPL-F 反射式多普勒超声综合实验仪
 *
 * ══ 仪器结构（按实验室实拍 + 作者 2D 参考版）══════════════════
 *   一根导轨。左端是**电机**，导轨上一条**同步带**，小车固定在带上；
 *   电机正反转 → 皮带左右走 → 小车跟着左右走。
 *   小车上竖一块**反射挡板**（正对右端的超声换能器）。
 *   导轨**后侧面**装 **3 个光电门**：左右两个是**限位**（小车只能在两者之间跑），
 *   中间那个**测速**（小车侧面伸出 5.0 cm 长的挡光片，挡住即计时）。
 *   右端是**超声发射 / 接收头**；主机上两个菜单 —— 实验一（验证与测声速，可设转速）、
 *   实验二（超声测速）。
 *
 * ══ 一、为什么回波频差是 2f₀v/u ════════════════════════════
 *   换能器既发又收，超声波走**两遍**多普勒：
 *     ① 换能器 → 挡板（观察者在动）：  f₁ = f₀ (u + v)/u
 *     ② 挡板 → 换能器（声源在动）：    f  = f₁ · u/(u − v)
 *     ⇒ f = f₀ (u + v)/(u − v)、Δf = 2f₀v/(u − v)、v = u·Δf/(2f₀ ± Δf)
 *   （教材式 4-113 ~ 4-115；v ≪ u 时 Δf ≈ 2f₀v/u —— 那个 2 就是"一来一回"。）
 *
 *   ★ 这台仪器的换能器就在**导轨轴线上**（装右端、与导轨等高），挡板竖直、
 *     与声束垂直 —— 理想的"共线"情形，cosθ = 1，教材式拿来就能用。
 *     （早先按"换能器装在导轨上方偏一侧"建模，多出 11.5° 夹角，把简单问题搞复杂，
 *      也与实拍不符。）
 *
 * ══ 二、仪器显示（读数误差的真正来源）══════════════════════
 *   真机面板是 3½ 位数字表：Δf 整数 Hz、v 到 0.01 m/s、f₀ 固定 40.000 kHz。
 *   误差全部来自**量化**：低速档 Δf 小，±0.5 Hz 的相对影响就大；高速档反之。
 *   模型里照这个量化，不另加随机数。
 */
const PI = Math.PI;

// ═══════════════════════════════════════ 仪器常数
export const INSTR = {
  /** 发射频率 f₀（Hz）—— 单片机 40 kHz 方波低通成正弦 */
  f0: 40000,
  /** 挡光片长度（m）—— 小车侧面 5.0 cm，光电门靠它测速 */
  vane: 0.050,
  /** 导轨长度（m）—— 左端电机侧 0 → 右端换能器侧 1.50 */
  track: 1.50,
  /** 三个光电门位置（m，从电机端起算）：左限位 / 测速 / 右限位 */
  gateL: 0.175,
  gate: 0.750,
  gateR: 1.325,
  /** 小车停在左限位时挡光片中心的位置（m）—— 与 gateL 对齐 */
  x0: 0.175,
  /** 电机转速可设范围（%）—— 超出会导致电机起不来 */
  nMin: 20,
  nMax: 80,
  /** 转速 → 车速：1.5 cm/s 每 1 %，80 % 时 1.20 m/s */
  vPerPct: 0.015,
  /** 频差分辨率（Hz）：3½ 位，整数显示 */
  fRes: 1,
  /** 速度分辨率（m/s）：0.01 m/s */
  vRes: 0.01,
  /** 室温可调范围 / 默认值（℃）—— 主机温度项 */
  tMin: 5, tMax: 40, t0: 25,
};

// ═══════════════════════════════════════ 声速
/** 理论声速 u = 331.45·√(1 + t/273.15)（m/s）—— 教材式 (4-116) */
export function soundSpeed(t = INSTR.t0) {
  return 331.45 * Math.sqrt(1 + t / 273.15);
}

/**
 * 空气里"真实"的声速（模型内部用，学生看不到）
 *   ★ 干空气公式低估了实验室空气（湿度、CO₂、温度梯度）→ +3.2 m/s。
 *     少了这一项，测出的 u 会与式 (4-116) 一字不差，误差表全是 0.0x %。
 */
export function trueSpeed(t = INSTR.t0) {
  return soundSpeed(t) + 3.2;
}

// ═══════════════════════════════════════ 转速 → 速度
/** 电机转速（%）→ 小车速度（m/s） */
export function speedForPct(pct) {
  return pct * INSTR.vPerPct;
}

/**
 * 声束与运动方向**共线**（换能器在导轨轴线上）：
 *   cosθ = 1、θ = 0。留这个函数只为让界面/探针不必判断"有没有夹角"。
 */
export function geom() {
  return { r: INSTR.track, cos: 1, theta: 0 };
}

// ═══════════════════════════════════════ 多普勒
/** 回波中心频率（Hz）：f = f₀(u+v)/(u−v)，靠近为正 */
export function echoFreq(vr, u = trueSpeed()) {
  return INSTR.f0 * (u + vr) / (u - vr);
}

/**
 * 频差 Δf（Hz）—— 教材 (4-113)：Δf = 2 f₀ |v| / (u − |v|)
 *   ★ 那个 2 来自"一来一回"；★ 电路无法表征负频移，靠近与远离都显示正值。
 */
export function beatFreq(vr, u = trueSpeed()) {
  const a = Math.abs(vr);
  return 2 * INSTR.f0 * a / (u - a);
}

/** Δf 量化（3½ 位，整数 Hz） */
export const quantF = (f) => Math.round(f / INSTR.fRes) * INSTR.fRes;
/** v 量化（0.01 m/s） */
export const quantV = (v) => Math.round(v / INSTR.vRes) * INSTR.vRes;

/** 光电门测速：v = L/Δt（L = 挡光片 5.0 cm），显示值是量化后的 v */
export function gateSpeed(v) {
  return quantV(v);
}

/** 挡光时间 Δt（s）—— 界面上"挡住光电门多久"用它 */
export function gateDt(v) {
  return INSTR.vane / Math.max(1e-4, Math.abs(v));
}

// ═══════════════════════════════════════ 反演 / 数据处理
/**
 * 由频差反推速度 —— 教材式 (4-114)、(4-115)
 *   靠近：v = u·Δf/(2f₀+Δf)      远离：v = u·Δf/(2f₀−Δf)
 */
export function speedFromBeat(df, u, dir = 'near') {
  const f0 = INSTR.f0;
  return dir === 'near' ? u * df / (2 * f0 + df) : u * df / (2 * f0 - df);
}

/** k = Δf/(2f₀+Δf)、k′ = Δf/(2f₀−Δf)  —— 教材：v = k·u */
export function kOf(df, dir = 'near') {
  const f0 = INSTR.f0;
  return dir === 'near' ? df / (2 * f0 + df) : df / (2 * f0 - df);
}

/**
 * 一次测量：小车从一端跑到另一端，只在**中间那个光电门**读一次速度
 * @param {Object} o { pct, dir:'near'|'far', u 真声速 }
 */
export function measure(o) {
  const u = o.u ?? trueSpeed();
  const v = speedForPct(o.pct);
  const sgn = o.dir === 'near' ? 1 : -1;
  const vr = sgn * v;                       // 共线：径向分量就是车速
  const df = quantF(beatFreq(vr, u));
  return {
    pct: o.pct, dir: o.dir,
    v: quantV(v), vcos: vr, theta: 0,
    dt: gateDt(v),                          // 挡光时间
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

/** 实验二的三档"速度"（电机按固定占空比跑，实测以测速光电门为准） */
export const GEAR_PCT = [40, 55, 70];

// ═══════════════════════════════════════ 小工具
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const fmt = (v, n = 3) => (Number.isFinite(v) ? v.toFixed(n) : '—');
export const deg = (rad) => rad * 180 / PI;
