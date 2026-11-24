/**
 * 核磁共振（NMR）· 连续波 + 自旋回波 —— 物理引擎
 * ════════════════════════════════════════════════════════════════════
 * 纯函数，不碰 DOM、不碰 three.js，可直接在 node 里单测。
 *
 * 三条主线：
 *   ① 共振条件      hν = g·μ_N·B      →  ν[MHz] = (g·μ_N/h)·B[T]
 *   ② 边限振荡器    样品线圈就是振荡回路，共振时样品吸能 → 振幅下陷
 *   ③ 弛豫          线宽 Δν = Δν_场不均 + 1/(πT₂)；回波 A(2τ) = A₀·e^(−2τ/T₂)
 *
 * ★ 本实验最关键的一条物理判断（也是三个子实验串成一条链的原因）：
 *   场不均匀给出 5 μT ≈ 213 Hz 的观测线宽，而纯水的天然线宽只有 0.13 Hz
 *   （T₂ = 2.4 s）、氟碳 0.91 Hz（T₂ = 0.35 s）——**两者都被场不均匀吞掉**，
 *   所以连续波谱上换样品线宽几乎不变；要测真实 T₂ 必须用自旋回波。
 *   这不是简化，是教学永磁体的真实水平（10 ppm 量级）。
 */

/* ═══════════════════════════════════════════ 常数 */

export const CONST = {
  MUN_H: 7.622593,        // μ_N/h，单位 MHz/T（核磁子换算成频率的标准常数）
  MUN: 5.0507837e-27,     // 核磁子 J/T
  H: 6.62607015e-34,      // 普朗克常数 J·s
  MUB_H: 13.99624,        // μ_B/h —— 只用于和电子自旋共振对比时给量级
};

/** 两种核：g 因子只差 6 %，是同一台仪器上最干净的对照 */
export const NUC = {
  H: { key: 'H', tag: '¹H', name: '质子', g: 5.58569, spin: 1 / 2 },
  F: { key: 'F', tag: '¹⁹F', name: '氟核', g: 5.25770, spin: 1 / 2 },
};

/**
 * 样品。两个就够了：
 *   纯水（¹H，T₂ 长）↔ 氟碳油（¹⁹F，T₂ 短）
 * —— 既做 g 因子的对照（21.29 / 20.04 MHz），又做 T₂ 的对照（2.40 / 0.35 s）
 */
export const SAMPLES = {
  // sens = 连续波吸收的相对灵敏度（∝ γ³，¹H : ¹⁹F = 1.20 : 1）。
  // ★ 它只改**峰高**，不改线宽 —— 线宽由场不均匀决定，两个样品几乎一样，这正是 03 要解释的事。
  water: { key: 'water', tag: '纯水', sub: '¹H', nucleus: 'H', t1: 2.90, t2: 2.40, sens: 1.00 },
  fc: { key: 'fc', tag: '氟碳油', sub: '¹⁹F', nucleus: 'F', t1: 1.15, t2: 0.35, sens: 0.83 },
};

/** 换样品后的残余失谐（MHz）：探头调谐电容还是按上一个样品调的，谐振点偏一点 */
export const SAMPLE_SHIFT = 0.0080;

export const SAMPLE_LIST = Object.values(SAMPLES);

/* ═══════════════════════════════════════════ 仪器 */

export const INSTR = {
  // ── 静磁场（永磁体，说明书标定值）
  B0: 0.4900,             // T —— 极隙 49 mm，标称 0.50 T、实测 0.4900 T
  B0nom: 0.5000,          // T —— 铭牌上的"0.50 T"，只用于讲标定

  // ── 偏置线圈（用来把工作点挪到别的场，测 γ 时逐点设定）
  biasK: 0.0350,          // T/A —— **标称** 35.0 mT/A
  biasKReal: 0.034550,    // T/A —— 实际值（标称偏大 1.3 %，这正是要标定的系统误差）
  biasMax: 0.85,          // A

  // ── 扫场调制（把频率轴变成时间轴）
  sweepMax: 3.0e-4,       // T （0.30 mT）
  sweepDefault: 5.0e-5,   // T （0.05 mT → 扫窗 ±2.1 kHz，峰占窗口约 5 %）
  sweepHz: 50,

  // ── 射频 / 边限振荡器
  rfMin: 19.5,            // MHz
  rfMax: 22.0,
  // ★ 0.1 kHz，不是 1 kHz：线宽只有 213 Hz，1 kHz 一步就跨掉近 5 个线宽，
  //   峰根本对不准（0.1 kHz ↔ 2.35 μT ≈ 半个线宽）
  rfStep: 0.0001,         // MHz = 0.1 kHz
  fbOn: 0.30,             // 起振阈值（反馈低于它 = 不起振，平线）
  fbBest: 0.52,           // 临界自激：信号最深、噪声最小
  depthMax: 0.70,         // 最佳状态下凹陷深度

  // ── 分辨率极限
  Binh: 5.0e-6,           // T —— 场不均匀（10 ppm），≈ 213 Hz 观测线宽
  noise: 0.011,           // 示波器噪声（相对峰高）

  // ── 脉冲（03）
  t90: 2.5,               // μs
  t180: 5.0,              // μs
  tauMin: 0.02,           // s
  tauMax: 3.00,
  tauDefault: 0.20,
  // ★ T₂* 必须由场不均匀**直接算出来**，不能随手填：T₂* = 1/(π·γ·Binh) ≈ 1.49 ms。
  //   写死成 18 ms 的话，示波器上的自由感应衰减会比 213 Hz 的线宽慢 12 倍 ——
  //   学生拿"线宽 213 Hz"一除就发现对不上。线宽与衰减必须同源。
  t2star: 1 / (Math.PI * (NUC.H.g * CONST.MUN_H) * 1e6 * 5.0e-6),   // s ≈ 1.49 ms
};

/* ═══════════════════════════════════════════ 基本换算 */

/** g 因子 → 旋磁比 γ/2π，单位 MHz/T */
export function gammaOf(g) {
  return g * CONST.MUN_H;
}

/** 共振频率 / MHz */
export function resFreq(g, B) {
  return gammaOf(g) * B;
}

/** 共振场 / T */
export function fieldOf(g, nu) {
  return nu / gammaOf(g);
}

/** 由 γ/2π（MHz/T）反解 g */
export function gFromGamma(gamma) {
  return gamma / CONST.MUN_H;
}

/** 观测线宽 / Hz —— 场不均匀（换成频率）+ 天然线宽，两者都是洛伦兹、直接相加 */
export function lineFWHM(sample) {
  const nuc = NUC[sample.nucleus];
  const inhom = gammaOf(nuc.g) * 1e6 * INSTR.Binh;   // Hz
  const nat = 1 / (Math.PI * sample.t2);
  return inhom + nat;
}

/** 线宽的"场"表示 / T（X-Y 图的横轴用场来量） */
export function lineFieldWidth(sample) {
  const nuc = NUC[sample.nucleus];
  return lineFWHM(sample) / (gammaOf(nuc.g) * 1e6);
}

/* ═══════════════════════════════════════════ 场 */

/**
 * 当前工作点。
 * ★ Bnom 是"用铭牌常数算出来的场"（学生抄在纸上的那个），B 是真实场。
 *   02 的系统误差就藏在两者之间。
 */
export function fieldsOf(s) {
  const Bbias = (s.bias || 0) * INSTR.biasKReal;
  const Bnom = INSTR.B0 + (s.bias || 0) * INSTR.biasK;
  return {
    Bbias,
    B0: INSTR.B0,
    B: INSTR.B0 + Bbias,      // 真实场
    Bnom,                     // 按铭牌常数算的场（02 用它 → 1.3 % 偏差）
  };
}

/** 三角波：phase ∈ [0,1) → −1 … +1 */
export function sweepValue(phase) {
  const p = phase - Math.floor(phase);
  return 4 * Math.abs(p - 0.5) - 1;
}

/** 扫场窗口（中心场 ± 幅度） */
export function sweepWindow(Bc, amp) {
  return { lo: Bc - amp, hi: Bc + amp, span: 2 * amp };
}

/* ═══════════════════════════════════════════ 线型 */

/** 洛伦兹吸收线型，峰值 1；x = 失谐（与 fwhm 同单位） */
export function lorentz(x, fwhm) {
  const u = (2 * x) / fwhm;
  return 1 / (1 + u * u);
}

/** 洛伦兹色散线型，峰值 1（u = ±1 处）；过零点在共振处 */
export function dispersion(x, fwhm) {
  const u = (2 * x) / fwhm;
  return (2 * u) / (1 + u * u);
}

/**
 * 边限振荡器状态。
 *   fb < 0.30  → 不起振：示波器上只有噪声
 *   0.30~0.45  → 刚要起振：信号很浅、噪声大
 *   ~0.52      → 临界自激：信号最深（★ 这就是"反馈旋钮"要找的位置）
 *   > 0.80     → 过饱和：振荡很强但样品吸收占比变小，峰反而变浅
 */
export function oscState(fb) {
  const on = fb > INSTR.fbOn;
  if (!on) return { on: false, amp: 0, depth: 0 };
  const amp = Math.tanh((fb - INSTR.fbOn) / 0.085);
  const depth = INSTR.depthMax * Math.exp(-Math.pow((fb - INSTR.fbBest) / 0.245, 2));
  return { on, amp, depth };
}

/** 确定性伪噪声（避免每帧重新随机导致画面闪烁，又能看出"毛刺"） */
function jitter(i, seed) {
  const x = Math.sin(i * 12.9898 + seed * 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

/* ═══════════════════════════════════════════ X-Y 扫场谱（01 / 02） */

/**
 * 相敏检波后的输出。
 *   phase = 90° → 纯吸收（对称峰）
 *   phase = 0°  → 纯色散（奇对称，过零点落在共振处）
 * 真实仪器的相位旋钮就是在两者之间连续过渡。
 */
export function signalAt(B, s, sample) {
  const nuc = NUC[sample.nucleus];
  const Bres = fieldOf(nuc.g, s.rf);
  const wid = lineFieldWidth(sample);
  const x = B - Bres;
  const L = lorentz(x, wid);
  const D = dispersion(x, wid);
  const ph = ((s.phase ?? 90) * Math.PI) / 180;
  return { abs: L, disp: D, out: L * Math.sin(ph) + D * Math.cos(ph) };
}

/**
 * 生成一条 X-Y 曲线（横轴 = 场，纵轴 = 相敏输出）。
 * @param {object} s      状态
 * @param {object} sample 样品
 * @param {object} o      {n, tick} tick 用于噪声随时间缓慢漂移
 */
export function xyTrace(s, sample, o = {}) {
  const n = o.n ?? 300;
  const tick = o.tick ?? 0;
  const F = fieldsOf(s);
  const amp = Math.max(1e-9, s.sweep ?? INSTR.sweepDefault);
  const { on, amp: osc, depth } = oscState(s.fb ?? INSTR.fbBest);
  const sens = sample.sens ?? 1;
  const wid = lineFieldWidth(sample);
  const B = new Float64Array(n);
  const v = new Float64Array(n);
  const abs = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const b = F.B - amp + (2 * amp * i) / (n - 1);
    B[i] = b;
    const sig = signalAt(b, s, sample);
    abs[i] = sig.abs;
    const nz = INSTR.noise / Math.max(0.18, osc);
    v[i] = on
      ? depth * osc * sens * sig.out + nz * jitter(i, tick * 0.37)
      : nz * jitter(i, tick * 0.37);
  }

  // 峰是否落在窗口里（决定"看得见 / 看不见"）
  const Bres = fieldOf(NUC[sample.nucleus].g, s.rf);
  const inWin = Bres > F.B - amp - wid && Bres < F.B + amp + wid;
  const margin = Math.abs(Bres - F.B) / amp;      // 0 = 正中，>1 = 出窗

  return {
    B, v, abs, wid,
    Bres, Bc: F.B, span: 2 * amp, on,
    inWin, margin,
    depth: on ? depth * osc * sens : 0,
    peak: Math.max(...v),
    lo: Math.min(...v),
  };
}

/* ═══════════════════════════════════════════ 自旋回波（03） */

/** 回波峰高（相对自由感应信号的初始幅度） */
export function echoAmplitude(sample, tau) {
  return Math.exp((-2 * tau) / sample.t2);
}

/**
 * 90° — τ — 180° — τ 的信号（包络）。
 *   t < τ      : 自由感应衰减 exp(−t/T₂*)
 *   t ≈ 2τ     : 回波，峰高 e^(−2τ/T₂)
 *   t > 2τ     : 再次散相 exp(−(t−2τ)/T₂*)
 *
 * ★ 回波形状 = 线型的傅里叶变换：洛伦兹线 ↔ 双边指数 exp(−|t−2τ|/T₂*)。
 *   所以回波**宽度由 T₂* 决定，和自由感应衰减一模一样** —— 180° 只把散开的相位
 *   "倒带"，收窄不了线宽。原来画成 1.55·T₂* 的高斯，比 FID 宽 2.6 倍，自相矛盾。
 */
function echoAt(tt, tau, t2s, h) {
  if (tt < tau) return Math.exp(-tt / t2s);
  return h * Math.exp(-Math.abs(tt - 2 * tau) / t2s);
}

export function echoTrace(sample, tau) {
  const t2s = INSTR.t2star;
  const tMax = Math.max(tau * 2.75, tau + 8 * t2s);
  const h = echoAmplitude(sample, tau);
  // 不再返回等间隔采样数组：回波只有 2 ms 宽，秒级时基下均匀采样反而会漏掉它，
  // 绘图一律用 shape() 逐列取极值（见 ui/scope.js）。
  return {
    tau, tMax, echoH: h, echoT: 2 * tau, fidTau: t2s,
    // 双边指数的半高全宽 = 2·ln2·T₂* ≈ 2.1 ms，和 213 Hz 的线宽严格对应
    echoFwhm: 2 * Math.LN2 * t2s,
    // 供绘图做"逐列取极值"用：特征只有 1~2 ms 宽，按秒级时基均匀采样会整个漏掉
    shape: (tt) => echoAt(tt, tau, t2s, h),
  };
}

/** 脉冲序列上三个标记点的位置（秒） */
export function pulseSeq(tau) {
  return { p90: 0, p180: tau, echo: 2 * tau };
}

/* ═══════════════════════════════════════════ 拟合 */

/** 最小二乘 y = a + b·x，返回 {a, b, r2} */
function linfit(xs, ys) {
  const n = xs.length;
  if (n < 2) return { a: 0, b: 0, r2: 0 };
  let sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sx += xs[i]; sy += ys[i];
    sxx += xs[i] * xs[i]; sxy += xs[i] * ys[i]; syy += ys[i] * ys[i];
  }
  const den = n * sxx - sx * sx;
  const b = den === 0 ? 0 : (n * sxy - sx * sy) / den;
  const a = (sy - b * sx) / n;
  const sst = syy - (sy * sy) / n;
  let sse = 0;
  for (let i = 0; i < n; i++) {
    const e = ys[i] - (a + b * xs[i]);
    sse += e * e;
  }
  return { a, b, r2: sst === 0 ? 1 : 1 - sse / sst };
}

/**
 * 由 (B, ν) 点拟合 γ/2π。
 * @param {{B:number, nu:number}[]} pts B 用**铭牌常数**算出的场（学生纸上的数）
 *   也接受 {x, y} 形式（画图那边顺手就是 x/y）
 */
export function fitGamma(pts) {
  if (!pts || pts.length < 2) return { gamma: 0, g: 0, r2: 0, n: pts?.length ?? 0 };
  const gx = (p) => (p.B !== undefined ? p.B : p.x);
  const gy = (p) => (p.nu !== undefined ? p.nu : p.y);
  const f = linfit(pts.map(gx), pts.map(gy));
  return { gamma: f.b, g: gFromGamma(f.b), intercept: f.a, r2: f.r2, n: pts.length };
}

/** 由回波峰高拟合 T₂：ln A = ln A₀ − 2τ/T₂ */
export function fitT2(pts) {
  if (!pts || pts.length < 2) return { t2: 0, a0: 0, r2: 0, n: pts?.length ?? 0 };
  const xs = pts.map((p) => 2 * p.tau);
  const ys = pts.map((p) => Math.log(Math.max(1e-6, p.amp)));
  const f = linfit(xs, ys);
  return {
    t2: f.b === 0 ? 0 : -1 / f.b,
    a0: Math.exp(f.a),
    slope: f.b,
    r2: f.r2,
    n: pts.length,
  };
}

/**
 * 用已知的 ¹H 旋磁比标定偏置线圈常数（02 的第二步）。
 *   k = (ν_H/γ_H − B₀) / I
 * @param {{I:number, nu:number}[]} pts 水样的 (偏置电流, 共振频率)
 */
export function calibrateBias(pts) {
  if (!pts || pts.length < 2) return { k: 0, n: pts?.length ?? 0 };
  const gH = gammaOf(NUC.H.g);
  const f = linfit(pts.map((p) => p.I), pts.map((p) => p.nu / gH - INSTR.B0));
  return { k: f.b, r2: f.r2, n: pts.length };
}

/* ═══════════════════════════════════════════ 判据 / 提示 */

/**
 * 01 的"调好了没有"。
 * 四项都要成立：起振、扫场够宽、峰在窗口内、相位接近 90°。
 */
export function tuneState(s, sample) {
  const F = fieldsOf(s);
  const amp = Math.max(1e-9, s.sweep ?? INSTR.sweepDefault);
  const nuc = NUC[sample.nucleus];
  const Bres = fieldOf(nuc.g, s.rf);
  const wid = lineFieldWidth(sample);
  const osc = oscState(s.fb ?? INSTR.fbBest);
  const off = Math.abs(Bres - F.B);
  return {
    oscOn: osc.on,
    oscAmp: osc.amp,
    depth: osc.depth * (sample.sens ?? 1),
    sweepOk: amp >= 8 * wid,                 // 窗口至少 8 个线宽才好看
    inWindow: off < amp - 0.3 * wid,         // 峰完整落在窗口内
    off, offHz: (off / wid) * (lineFWHM(sample)),
    phaseErr: Math.abs(((s.phase ?? 90) % 180) - 90),
    wid,
  };
}

/** 01 的总体判据 */
export function isTuned(t) {
  return t.oscOn && t.oscAmp > 0.35 && t.sweepOk && t.inWindow && t.phaseErr <= 12;
}

/**
 * 02 的记录判据：峰必须落在窗口正中（差不到 1.2 个线宽），
 * 否则读出来的频率是"你看错的那个位置"，不是共振频率。
 */
export function peakCentered(s, sample) {
  const F = fieldsOf(s);
  const wid = lineFieldWidth(sample);
  const Bres = fieldOf(NUC[sample.nucleus].g, s.rf);
  const off = Math.abs(Bres - F.B);
  return { ok: off < 1.2 * wid, off, wid, offHz: (off / wid) * lineFWHM(sample) };
}

/** 返回给界面的一句提示（按优先级，只说最该改的那一件事） */
export function tuneHint(t, s) {
  if (!t.oscOn) return '反馈太小，振荡器没起振 —— 把「反馈」往上调到刚过 0.30';
  if (t.oscAmp < 0.35) return '刚要起振，信号太弱 —— 反馈再往上一点（0.52 附近信号最深）';
  if (!t.sweepOk) return '扫场太小，窗口装不下整条线 —— 扫场加到 0.04 mT 以上';
  if (!t.inWindow) return `峰不在窗口里 —— 按「扫频」或微调频率把它找回来（当前偏 ${(t.offHz / 1000).toFixed(1)} kHz）`;
  if (t.phaseErr > 12) {
    return (s.phase ?? 90) < 90
      ? '相位偏了：曲线成了奇对称的色散形 —— 把「相位」调到 90°'
      : '相位过头了：峰开始上下翻转 —— 调回 90°';
  }
  return '调好了：单峰、对称、基线平 —— 可以记录';
}
