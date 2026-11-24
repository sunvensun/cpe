/**
 * 光磁共振（铷原子光抽运 · 光磁共振 OMR）—— 物理引擎
 * ════════════════════════════════════════════════════════════════
 * 纯函数，不碰 DOM / three.js，可直接 `node --input-type=module` 单测。
 *
 * 单位约定（全项目统一，别混）：
 *   磁场   Gauss（G）与 mG；频率 MHz；时间 ms；长度 mm。
 *   共振条件  ν[MHz] = g_F · 1.39962[MHz/G] · B[G]  （hν = g_F μ_B B）
 *   1 G = 0.1 mT；1 mG = 0.1 μT。
 *
 * 物理链条（四步，缺一不可）：
 *   ① 圆偏振 D1 光把 Rb 原子抽运到某一个 M_F 子能级 → 蒸气对光"变透明"（抽运信号）
 *   ② 横向剩余场（地磁垂直分量）会破坏极化 → Hanle 型退偏，η = 1/(1+(B⊥/B½)²)
 *   ③ 沿光轴的磁场 B 让子能级塞曼分裂，间隔 ∝ g_F B
 *   ④ 射频场满足 hν = g_F μ_B B 时，ΔM_F = ±1 跃迁把极化打散 → 吸收回升 → 光电流出现凹陷
 */

/* ═══════════════════════════════════════════ 常量 */

export const CONST = {
  MUB_H: 1.39962,        // MHz/G —— μ_B/h
  G_CM: 1.0,
};

/** 铷的两种天然同位素（基态 5S₁/₂） */
export const ISO = [
  {
    key: 'Rb87', tag: '⁸⁷Rb', short: '87', I: 1.5, F: 2, gF: 0.5,
    abundance: 0.278, color: 'cyan',
  },
  {
    key: 'Rb85', tag: '⁸⁵Rb', short: '85', I: 2.5, F: 3, gF: 1 / 3,
    abundance: 0.722, color: 'amber',
  },
];

/** 仪器参数（尽量取真实实验台上量级） */
export const INSTR = {
  coilK: 16.0,          // G/A —— 主磁场亥姆霍兹线圈
  compK: 16.0,          // G/A —— 水平/垂直补偿线圈
  earthH: 0.32,         // G  —— 地磁水平分量（沿光轴）
  earthV: 0.28,         // G  —— 地磁垂直分量
  I0max: 0.60,          // A  —— 主磁场电流上限 → 9.6 G
  compMax: 0.06,        // A  —— 补偿电流范围 ±0.06 A → ±0.96 G
  sweepMax: 1.2,        // G  —— 扫场幅度上限
  sweepHz: 50,          // Hz —— 扫场频率（市电同步）
  rfMin: 0.05,          // MHz
  rfMax: 8.0,           // MHz
  lineFWHM: 0.085,      // MHz —— 缓冲气体碰撞展宽（气压展宽）
  tauPump: 2.6,         // ms —— 抽运时间常数
  tauRelax: 26,         // ms —— 极化弛豫
  bHalf: 0.18,         // G  —— Hanle 半宽（横向场把极化打掉一半处）
  ovenMin: 28, ovenMax: 78,   // ℃
  tempOn: 45,           // ℃ —— 开始有明显铷蒸气压
  pumpGain: 0.42,       // 抽运对透过率的贡献
  sigGain: 0.62,        // 共振凹陷深度
};

/* ═══════════════════════════════════════════ 基础换算 */

/** 共振频率 / MHz（B 用 G） */
export const resFreq = (gF, B) => gF * CONST.MUB_H * Math.abs(B);

/** 共振场 / G（f 用 MHz） */
export const resField = (gF, f) => f / (gF * CONST.MUB_H);

/** 洛伦兹线型：x 处、半高半宽 hw */
export const lorentz = (x, hw) => 1 / (1 + (x / hw) ** 2);

/** 铷蒸气压的"有没有"（0~1），27 ℃ 几乎为零，50 ℃ 以上饱和 */
export function vaporActivity(T) {
  const t = (T - INSTR.tempOn) / 18;
  return 1 / (1 + Math.exp(-t));
}

/**
 * 由 g_F 反解核自旋 I（J = 1/2、g_J = 2）
 *   g_F = g_J·[F(F+1)+J(J+1)−I(I+1)] / [2F(F+1)]
 *   → I(I+1) = J(J+1)+F(F+1) − 2F(F+1)·g_F/g_J
 * 取正根 I = (−1+√(1+4·I(I+1)))/2
 */
export function nuclearSpinFrom(gF, F, gJ = 2, J = 0.5) {
  const FF = F * (F + 1);
  const II = J * (J + 1) + FF - (2 * FF * gF) / gJ;
  return (-1 + Math.sqrt(Math.max(0, 1 + 4 * II))) / 2;
}

/** 理论 g_F（给定 I、F）—— 用来出"标准值"对照 */
export function gFTheory(I, F, gJ = 2, J = 0.5) {
  return (gJ * (F * (F + 1) + J * (J + 1) - I * (I + 1))) / (2 * F * (F + 1));
}

/* ═══════════════════════════════════════════ 场与状态 */

/**
 * 把界面状态翻译成"实际作用在原子上的场"
 * @param {{current:number, compH:number, compV:number, sweep:number, sweepSign:number}} s
 * @returns {{B0:number, Bh:number, Bv:number, Bax:number, Bsw:number, BhRes:number, BvRes:number}}
 */
export function fieldsOf(s) {
  const B0 = (s.current || 0) * INSTR.coilK;                 // 主磁场（沿光轴 +x）
  const Bh = (s.compH || 0) * INSTR.compK;                    // 水平补偿产生的场（+x）
  const Bv = (s.compV || 0) * INSTR.compK;                    // 垂直补偿产生的场（+y）
  const BhRes = INSTR.earthH - Bh;                            // 剩余水平场
  const BvRes = INSTR.earthV - Bv;                            // 剩余垂直场
  return {
    B0, Bh, Bv,
    BhRes, BvRes,
    Bax: B0 + BhRes,                                          // 轴向总场（不含扫场）
    Bsw: (s.sweep || 0) * (s.sweepSign ?? 1),                 // 扫场幅度（带方向）
  };
}

/** 横向剩余场造成的抽运效率（Hanle 型） */
export const hanle = (BvRes) => 1 / (1 + (BvRes / INSTR.bHalf) ** 2);

/** 温度 → 信号幅度（蒸气压） */
export const tempFactor = (T) => vaporActivity(T);

/* ═══════════════════════════════════════════ 射频谱 */

/**
 * 固定磁场下、扫频得到的"共振凹陷深度"谱
 * @param {number} Bax / G
 * @param {{rfAmp:number}} o
 * @returns {{f:number[], depth:number[], peaks:{iso:object, f:number, depth:number}[]}}
 */
export function rfSpectrum(Bax, o = {}) {
  const amp = o.rfAmp ?? 1;
  const n = 720;
  const f = new Float64Array(n);
  const depth = new Float64Array(n);
  const hw = INSTR.lineFWHM / 2;
  const peaks = [];
  for (let i = 0; i < n; i++) {
    const fi = INSTR.rfMin + ((INSTR.rfMax - INSTR.rfMin) * i) / (n - 1);
    f[i] = fi;
    let d = 0;
    for (const iso of ISO) {
      const f0 = resFreq(iso.gF, Bax);
      // 幅度按同位素丰度与 g_F（跃迁矩阵元）加权，87Rb 的信号更强
      const w = iso.abundance * (iso.gF / 0.5) ** 1.4;
      d += w * lorentz(fi - f0, hw);
    }
    depth[i] = amp * d;
  }
  for (const iso of ISO) {
    const f0 = resFreq(iso.gF, Bax);
    if (f0 >= INSTR.rfMin && f0 <= INSTR.rfMax) {
      const w = iso.abundance * (iso.gF / 0.5) ** 1.4;
      peaks.push({ iso, f: f0, depth: amp * w });
    }
  }
  return { f, depth, peaks };
}

/** 某一个频率上、某一共振线的相对深度（0~1），用于"找峰"读数 */
export function dipAt(fRF, Bax, o = {}) {
  const amp = o.rfAmp ?? 1;
  const hw = INSTR.lineFWHM / 2;
  let d = 0, best = null;
  for (const iso of ISO) {
    const f0 = resFreq(iso.gF, Bax);
    const w = iso.abundance * (iso.gF / 0.5) ** 1.4;
    const v = w * lorentz(fRF - f0, hw);
    d += v;
    if (!best || v > best.v) best = { iso, v, f0 };
  }
  return { depth: amp * d, best: best?.iso ?? null, bestDepth: amp * (best?.v ?? 0), f0: best?.f0 ?? 0 };
}

/* ═══════════════════════════════════════════ 示波器轨迹 */

/**
 * 一帧（2 个扫场周期）的光电流轨迹
 *
 * 模型：极化 P 以 tauPump 追赶目标值 tanh(B/Bsat)；横向剩余场把目标压低（Hanle）；
 *       射频共振时额外加一个弛豫速率 → |P| 掉 → 透过率掉 → 示波器上出现凹陷。
 *       扫场过零时 B→0，子能级简并、极化被打散，同样出现凹陷 —— 这就是"光抽运信号"。
 *
 * @param {object} s 状态
 * @param {{periods?:number, n?:number}} [o]
 * @returns {{t:number[], sig:number[], amp:number, asym:number, minima:number[], resFields:number[]}}
 */
export function pumpTrace(s, o = {}) {
  const periods = o.periods ?? 2;
  const n = o.n ?? 1400;
  const T = 1 / INSTR.sweepHz;                 // s
  const dur = periods * T;
  const dt = (dur / n) * 1000;                 // ms
  const F = fieldsOf(s);
  const eta = hanle(F.BvRes);
  const tF = tempFactor(s.temp ?? 55);
  const lamp = s.lampOn ? 1 : 0;
  const rfAmp = s.rfOn ? (s.rfAmp ?? 1) : 0;
  const hw = INSTR.lineFWHM / 2;

  const Bsat = Math.max(0.05, 0.55 * Math.abs(F.Bsw) + 0.10);
  const t = new Float64Array(n + 1);
  const sig = new Float64Array(n + 1);
  let P = 0;
  const resFields = [];

  for (let i = 0; i <= n; i++) {
    const tt = (i / n) * dur;                  // s
    const w = 2 * Math.PI * INSTR.sweepHz;
    const BswT = F.Bsw * Math.sin(w * tt);
    const B = F.Bax + BswT;

    // 射频共振：射频频率与"当前磁场对应的共振频率"重合时才有跃迁
    let R = 0;
    if (rfAmp > 0) {
      for (const iso of ISO) {
        const f0 = resFreq(iso.gF, B);
        R += rfAmp * lorentz(s.rf - f0, hw) * (iso.abundance * (iso.gF / 0.5) ** 1.4);
      }
      R *= 14;                                 // 饱和速率（相对 1/ms）
    }

    const target = Math.tanh(B / Bsat) * eta * tF;
    const rate = 1 / INSTR.tauPump + R * 0.9;
    P += (target - P) * Math.min(1, dt * rate);

    // 透过率：抽运让蒸气变透明；共振吸收让光变暗
    const absorb = 0.10 * (1 - Math.min(1, Math.abs(P))) + 0.85 * Math.min(1, R * 0.16);
    const I = lamp * tF * (0.55 + INSTR.pumpGain * Math.abs(P)) * (1 - absorb);

    t[i] = tt * 1000;
    sig[i] = I;
    if (rfAmp > 0 && i > 0) {
      const f0 = resFreq(ISO[0].gF, B);
      if (Math.abs(s.rf - f0) < hw * 0.35) resFields.push(B);
    }
  }

  // 归一化 + 指标
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i <= n; i++) { if (sig[i] < lo) lo = sig[i]; if (sig[i] > hi) hi = sig[i]; }
  const amp = hi - lo;

  // 指标：一个周期内最深的两个凹陷（用于读数），以及正反扫场的波形差（补偿判据）
  const minima = [];
  const q = Math.floor(n / (2 * periods));      // 半个扫场周期
  for (const [a, b] of [[0, q], [q, 2 * q]]) {
    let mi = a, mv = Infinity;
    for (let i = a; i <= b; i++) if (sig[i] < mv) { mv = sig[i]; mi = i; }
    minima.push(mi);
  }
  const d1 = hi - sig[minima[0]];
  const d2 = hi - sig[minima[1]];
  const asym = amp > 1e-6 ? Math.abs(d1 - d2) / (0.5 * (d1 + d2) + 1e-9) : 0;
  // 两个凹陷的间距偏差：补偿好时 = 0；剩余水平场越大、偏得越多；场没过零时直接顶到半周
  const Tms = 1000 / INSTR.sweepHz;
  const gap = Math.abs(t[minima[1]] - t[minima[0]]);
  const skew = Math.abs(gap - Tms / 2) / (Tms / 2);

  return {
    t: Array.from(t), sig: Array.from(sig), amp, asym,
    minima, resFields, lo, hi,
    depth1: d1, depth2: d2, skew,
  };
}

/**
 * 正反两个扫场方向的波形差 —— **这是"地磁水平分量补没补掉"的原始判据**
 * （实验讲义里的做法：把扫场换向，看两次波形一不一样）
 *
 * 为什么这样能判：扫场换向 = 波形整体平移半个周期。若剩余水平场 B∥ = 0，
 * 信号只依赖 |B|，波形有半周期对称性 → 平移后**逐点重合**；
 * 若 B∥ ≠ 0，B⁺(t) = B∥ + A sin 与 B⁻(t) = B∥ − A sin 不再是彼此的半周期平移，
 * 两个凹陷的间距一大一小，两次波形就不同。
 *
 * @returns {{diff:number, same:boolean, up:object, down:object}}
 */
export function sweepCompare(s, o = {}) {
  const up = pumpTrace({ ...s, sweepSign: 1 }, o);
  const down = pumpTrace({ ...s, sweepSign: -1 }, o);
  const n = up.sig.length;
  let acc = 0, scale = 0;
  for (let i = 0; i < n; i++) {
    const d = up.sig[i] - down.sig[i];
    acc += d * d;
    scale = Math.max(scale, Math.abs(up.sig[i]), Math.abs(down.sig[i]));
  }
  const diff = scale > 1e-9 ? Math.sqrt(acc / n) / scale : 0;
  return { diff, same: diff < 0.02, up, down };
}

/* ═══════════════════════════════════════════ 拟合 */

/**
 * 最小二乘直线 y = a + b x
 * @param {number[]} x @param {number[]} y
 */
export function fitLine(x, y) {
  const n = Math.min(x.length, y.length);
  if (n < 2) return { slope: 0, intercept: 0, r2: 0, n };
  let sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sx += x[i]; sy += y[i]; sxx += x[i] * x[i]; sxy += x[i] * y[i]; syy += y[i] * y[i];
  }
  const den = n * sxx - sx * sx;
  const slope = den === 0 ? 0 : (n * sxy - sx * sy) / den;
  const intercept = (sy - slope * sx) / n;
  const ssTot = syy - (sy * sy) / n;
  const ssRes = syy - 2 * slope * sxy - 2 * intercept * sy + slope * slope * sxx + 2 * slope * intercept * sx + n * intercept * intercept;
  const r2 = ssTot <= 1e-12 ? 1 : Math.max(0, 1 - Math.max(0, ssRes) / ssTot);
  return { slope, intercept, r2, n };
}

/** 斜率 [MHz/G] → g_F（除以 μ_B/h） */
export const gFFromSlope = (slope) => slope / CONST.MUB_H;

/** 共振线宽（半高全宽，MHz）随温度略变宽（自展宽）——留给 02 显示 */
export const lineWidthAt = (T) => INSTR.lineFWHM * (1 + Math.max(0, T - 50) / 260);
