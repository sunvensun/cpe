/**
 * 夫兰克—赫兹实验 · 物理引擎（纯函数，不碰 DOM）
 * ════════════════════════════════════════════════════════════════
 * 教材口径（实验 5.5，氩管）：
 *   阴极 K ──(U_G2K 加速)── 栅极 G2 ──(U_G2A 拒斥)── 板极 A
 *   电子在 KG2 空间被加速，与氩原子碰撞；一旦动能达到第一激发能 eU0（U0 = 13.1 V），
 *   就可能发生**非弹性碰撞**，把 13.1 eV 交给原子，自己几乎停下 → 过不了拒斥电场 → IA 下跌。
 *   所以 IA–U_G2K 曲线在 U_G2K ≈ n·U0 处出现谷，在 n·U0 之前出现峰。
 *
 * 模型（逐级碰撞的简化解析式，不追求第一性原理，只求：
 *   ① 峰位间距严格是 U0；② 峰随 U 缓升、谷抬升；③ UH / U_G2A 的影响方向正确）：
 *
 *   E = U − Us                       电子在栅极处累计获得的能量（Us = 接触电位差修正）
 *   n = ⌊E / U0⌋                     已发生的非弹性碰撞次数
 *   rem = E − n·U0                   本轮"剩余能量"，0→U0 循环
 *   xA = UA / U0                     拒斥电压换算成相位：只有 rem > eU_G2A 的电子才到得了板极
 *   env  = 1 − e^(−U/16)             空间电荷：加速电压越高，出射电子越多（饱和）
 *   IA   = Im · emit(UH) · env · [fl + (1−fl)·shape(rem/U0)]
 *
 *   ★ 每个周期的"起点"在 rem = 0，所以**谷**落在 U = Us + n·U0、**峰**紧随其后；
 *     相邻峰（或谷）之差恒为 U0 —— 这正是实验要测的量，与 Us 无关。
 *
 *   ★ shape() 用余弦段把峰顶和谷底都磨圆（斜率→0 处相接），所以画出来是**连续曲线**。
 *     v1 的模型是"ramp 一直涨到 1，然后 rem 归零"—— 每个周期末电流**垂直砸下**，
 *     640 px 宽的示波器屏上就是一条折线，学生一眼看出不像真实波形。
 *     圆角宽度给 0.13 个周期（约 1.7 V），既保住 1 V 采样的峰位可辨，又足够平滑。
 */

export const INSTR = {
  U0: 13.1,            // 氩原子第一激发电位（公认值）/ V
  Us: 3.1,             // 接触电位差修正：第一峰落在 14.5 V（教材：Ua 稍大于 U0 = 13.1）
  UHmin: 3.0,
  UHmax: 6.3,
  UHdef: 5.5,          // 灯丝电压 / V（实验室给出值）
  UG1K: 3.0,           // 第一栅极电压 / V（固定，实验室给出）
  UG2Amin: 1.3,
  UG2Amax: 15.0,
  UG2Adef: 1.5,        // 拒斥电压 / V
  Umax: 100,           // U_G2K 手动上限 / V
  UmaxAuto: 85,        // 自动扫描上限 / V
  Ustep: 1,            // 逐点测量步长 / V
  ranges: [1e-6, 1e-7, 1e-8, 1e-9],   // IA 量程 4 档
  rangeDef: 1e-6,
  meterFull: 99.9,     // 电流表满码（3½ 位，0.0~99.9）
  ionU: 92,            // U_G2K 超过它开始电离（正离子轰击，IA 骤增）
  Im: 1.07e-6,         // 电流标度（A）：UH=6.3、U=80 V 时峰约 9.5e-7 A
  Ujitter: 0.02,       // 电压读数抖动 / V
  Ijitter: 0.006,      // 电流读数相对抖动
};

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const fmt = (v, n = 2) => (Number.isFinite(v) ? v.toFixed(n) : '—');
export const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);

/** 样本标准偏差（n−1） */
export function stdDev(arr) {
  const v = (arr || []).filter((x) => Number.isFinite(x));
  if (v.length < 2) return NaN;
  const m = mean(v);
  return Math.sqrt(v.reduce((a, b) => a + (b - m) * (b - m), 0) / (v.length - 1));
}

/** 灯丝发射能力（0.12~1）：UH 越高，出射电子越多 */
export function emission(UH) {
  const t = clamp((UH - INSTR.UHmin) / (INSTR.UHmax - INSTR.UHmin), 0, 1);
  return 0.12 + 0.88 * Math.pow(t, 1.5);
}

/** 峰顶圆角宽度（占一个周期）与上升段弯曲指数 */
const TOP_W = 0.13;
const RISE_P = 0.72;

/**
 * 一个周期内的归一化波形（x = rem/U0 ∈ [0,1)）：
 *   x < xA          还没越过拒斥电压 → 谷底
 *   [xA, 1−TOP_W]   近似线性上升（指数 0.72，中段更陡）
 *   末尾 TOP_W      余弦圆顶 → 平滑落回谷底
 * ★ 两段在接点处斜率都是 0，所以峰顶、谷底都是圆的；周期首尾 q(0)=q(1)=0 连续。
 */
function shape(x, xA) {
  const top = 1 - TOP_W;
  if (x < xA) return 0;
  if (x >= top) {
    const t = (x - top) / TOP_W;
    return 0.5 * (1 + Math.cos(Math.PI * t));
  }
  const u = (x - xA) / (top - xA);
  return Math.pow(0.5 * (1 - Math.cos(Math.PI * u)), RISE_P);
}

/** 谷底高度随拒斥电压下降：UA 越大，低能电子越走不到板极，谷越深 */
const valleyFloor = (UA) => 0.05 + 0.35 * Math.exp(-(UA - INSTR.UG2Amin) / 2.2);

/**
 * 板流（A）。不含噪声。
 * @param {number} U  U_G2K / V
 * @param {{UH:number, UA:number}} p
 */
export function currentAt(U, p = {}) {
  const UH = p.UH ?? INSTR.UHdef;
  const UA = p.UA ?? INSTR.UG2Adef;
  if (!(U > 0)) return 0;

  const { U0, Us } = INSTR;
  const E = U - Us;
  const n = E > 0 ? Math.floor(E / U0) : 0;
  const rem = E - n * U0;
  const xA = clamp(UA / U0, 0.02, 0.70);
  const fl = valleyFloor(UA);
  const env = 1 - Math.exp(-U / 16);
  const base = fl + (1 - fl) * shape(rem / U0, xA);

  let I = INSTR.Im * emission(UH) * env * base;

  // 电离：U_G2K 过高 → 氩被电离，正离子直奔板极，IA 骤增（教材注意事项 3）
  if (U > INSTR.ionU) {
    I += 2.4e-6 * Math.pow((U - INSTR.ionU) / 8, 1.8);
  }
  return I;
}

export const isIonizing = (U, UH) => U > INSTR.ionU || UH > INSTR.UHmax + 1e-9;

/** 电流表读数：教材 IA = 量程 × 读数 / 100 → 读数 = 100·IA/量程 */
export const meterRead = (I, range) => (I / range) * 100;

/** 读数是否溢出（超满码 → 切顶） */
export const isOverRange = (I, range) => meterRead(I, range) > INSTR.meterFull;

/** 带抖动的电压读数 */
export const readU = (U) => U + (Math.random() - 0.5) * 2 * INSTR.Ujitter;

/** 带抖动 + 量化到 0.1 的电流读数（表码） */
export function readMeter(I, range) {
  const raw = meterRead(I, range) * (1 + (Math.random() - 0.5) * 2 * INSTR.Ijitter);
  return Math.round(raw * 10) / 10;
}

/** 整条曲线（用于画图 / 示波器）：U 从 0 到 Umax，步长 dU */
export function sweep(p = {}, Umax = INSTR.Umax, dU = 0.25) {
  const out = [];
  for (let U = 0; U <= Umax + 1e-9; U += dU) out.push({ U, I: currentAt(U, p) });
  return out;
}

/**
 * 找极值（峰 / 谷）。
 *
 * 数据是 1 V 一采的，所以峰位就取**极值所在的那个采样点**——这也正是学生在坐标纸上
 * 读到的位置（精度 1 V），不做三点抛物线的超分辨（峰顶是圆的，抛物线拟合会被
 * 两侧陡升陡降拉偏）。
 *
 * 判据用**显著度**（prominence）：峰顶与两侧最近谷底的高差 ≥ 全幅的 10%。
 * ★ 不能用"与 ±2 个采样点的落差"：圆顶附近很平，0.1 V 细采样时 ±2 点只差千分之几，
 *   峰会被整片漏掉（这正是改成显著度的原因）。
 *
 * @param {{U:number,I:number}[]} pts 升序采样点
 * @param {'max'|'min'} mode
 */
export function findExtrema(pts, mode = 'max') {
  const n = pts.length;
  if (n < 5) return [];
  const sgn = mode === 'max' ? 1 : -1;
  const vals = pts.map((q) => sgn * q.I);
  const amp = Math.max(...vals) - Math.min(...vals);
  if (!(amp > 0)) return [];

  // ① 候选：局部极值（平台取中点）
  const cand = [];
  const eps = amp * 1e-4;
  for (let i = 1; i < n - 1; i++) {
    if (!(vals[i] >= vals[i - 1] && vals[i] >= vals[i + 1])) continue;
    if (!(vals[i] > vals[i - 1] || vals[i] > vals[i + 1])) continue;
    let a = i; let b = i;
    while (a > 0 && Math.abs(vals[a - 1] - vals[i]) <= eps) a -= 1;
    while (b < n - 1 && Math.abs(vals[b + 1] - vals[i]) <= eps) b += 1;
    cand.push({ m: (a + b) >> 1, y: vals[i] });
    i = b;
  }

  // ② 显著度过滤 + 太近的重复极值只留更极端的
  const out = [];
  for (const c of cand) {
    let lo = c.y; let hi = c.y;
    for (let j = c.m - 1; j >= 0; j -= 1) { if (vals[j] > c.y) break; lo = Math.min(lo, vals[j]); }
    for (let j = c.m + 1; j < n; j += 1) { if (vals[j] > c.y) break; hi = Math.min(hi, vals[j]); }
    if (c.y - Math.max(lo, hi) < amp * 0.10) continue;
    const e = { U: pts[c.m].U, I: pts[c.m].I };
    const last = out[out.length - 1];
    if (last && Math.abs(e.U - last.U) < INSTR.U0 * 0.4) {
      if (sgn * e.I > sgn * last.I) out[out.length - 1] = e;
      continue;
    }
    out.push(e);
  }
  return out;
}

/**
 * 逐差法：把 N 个极值分成前后两半，逐项相减再除以间隔数。
 * 6 个峰 → (U4−U1)/3、(U5−U2)/3、(U6−U3)/3，各得一个 U0。
 */
export function successiveDiff(us) {
  const N = us.length;
  if (N < 4) return { ds: [], mean: NaN, sigma: NaN, k: 0 };
  const k = Math.floor(N / 2);
  const ds = [];
  for (let i = 0; i < k; i++) ds.push((us[i + k] - us[i]) / k);
  return { ds, mean: mean(ds), sigma: stdDev(ds), k };
}

/** 结果表达式：U0 = (13.12 ± 0.06) V */
export function exprOf(m, s, digits = 2) {
  if (!Number.isFinite(m)) return '—';
  if (!Number.isFinite(s)) return `U₀ = ${m.toFixed(digits)} V`;
  return `U₀ = (${m.toFixed(digits)} ± ${s.toFixed(digits)}) V`;
}

/** 量程的显示文本：10⁻⁶ A → "10⁻⁶" */
export function rangeText(range) {
  const map = { 1e-6: '10⁻⁶', 1e-7: '10⁻⁷', 1e-8: '10⁻⁸', 1e-9: '10⁻⁹' };
  return map[range] || '10⁻⁶';
}
