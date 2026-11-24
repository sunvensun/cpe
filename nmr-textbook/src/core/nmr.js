/**
 * 核磁共振 · 扫场法 —— 物理引擎（教材版）
 * ════════════════════════════════════════════════════════════════
 * 对应讲义：**实验七 核磁共振实验**（DH2002A 核磁共振实验仪 + 数字频率计 + 示波器）
 *
 * 与"连续波 + 自旋回波"版的区别（那一版是拓展版，物理内核不同）：
 *   ① 扫场是 **50 Hz 正弦**（市电经变压器），不是三角波 —— 讲义里 10 ms / 20 ms
 *      两个判据、以及 (7-11)(7-12) 的误差估计全都建立在正弦上；
 *   ② 显示是 **Y-T**（示波器 2 ms/div、触发 EXT），一屏 20 ms 里看到 **两个共振峰**，
 *      不是 X-Y 吸收线；
 *   ③ 仪器上**没有直流偏置线圈**，能动的只有"频率"和"扫场幅度"；
 *   ④ 样品是 **掺硫酸铜的水** 与 **聚四氟乙烯圆条**（一液一固），不是两种液体；
 *   ⑤ 没有自旋回波（讲义没有这部分）。
 *
 * 三条主线：
 *   ① 共振条件   hν = g·μ_N·B  →  ν[MHz] = (μ_N/h)·g·B[T]，μ_N/h = 7.6225914
 *   ② 扫场       B(t) = B₀ + B′·sin(2πft)，一个周期 20 ms 内两次穿越 B_res
 *   ③ 判据       两峰间隔 10.0 ms 且均匀 ⇔ B_res = B₀（这时频率计读数才是真值）
 *
 * ★ 本实验最关键的一条判据（讲义"只有当共振信号均匀排列而且间隔为 10ms 时"）：
 *     间隔 = 10 ms − (1/πf)·arcsin(δ/B′)，另一段 = 20 ms − 间隔。
 *   失谐 δ 时两段一长一短、加起来恒为 20 ms；δ → ±B′ 时两峰并到正弦顶/谷，
 *   再往外就没有共振了。所以"间隔 10.0 ms"不是看着顺眼，它等价于 δ = 0。
 *
 * 纯函数，不碰 DOM、不碰 three.js，可直接 node 单测。
 */

/* ═══════════════════════════════════════════ 常数 */

export const CONST = {
  MUN_H: 7.6225914,       // μ_N/h，MHz/T —— 讲义 (7-9) 给的就是这个值
  MUN: 5.0507837e-27,     // 核磁子 J/T
  H: 6.62607015e-34,
};

/**
 * 两种核。γ 用讲义给的水中质子值（42.576 MHz/T），不是裸质子的 42.577469 ——
 * 两者的 0.0035 % 差别就是**化学位移**，讲义专门讲了一段。
 * g 由 γ/(μ_N/h) 反算：¹H 5.58535（裸质子 5.58569）、¹⁹F 5.25771。
 */
export const NUC = {
  H: {
    key: 'H', tag: '¹H', name: '质子',
    gamma: 42.576,            // MHz/T —— 25 ℃ 球形水样中的质子
    gammaBare: 42.577469,     // 裸质子，用来讲化学位移
    gLit: 5.58569,
  },
  F: {
    key: 'F', tag: '¹⁹F', name: '氟核',
    gamma: 40.0774,           // MHz/T
    gLit: 5.25770,
  },
};

/** 由 γ 反算 g（讲义 7-9 式：g = ν/(7.6225914·B)） */
export function gOf(gamma) {
  return gamma / CONST.MUN_H;
}

NUC.H.g = gOf(NUC.H.gamma);
NUC.F.g = gOf(NUC.F.gamma);

/** 化学位移（相对裸质子） */
export const CHEM_SHIFT = (NUC.H.gammaBare - NUC.H.gamma) / NUC.H.gammaBare;

/**
 * 样品（讲义只有这两种：一液一固）。
 *   掺 CuSO₄ 的水：¹H，T₂ 被顺磁离子压到 0.3 s —— 相对 50 Hz 扫场仍算"太快"，
 *                 于是峰后拖一串衰减振荡（尾波），讲义图 7-2(b)。
 *   聚四氟乙烯：  ¹⁹F，固体，T₂ ≈ 0.12 ms —— 对 50 Hz 扫场来说是"极慢通过"，
 *                 得到干净的洛伦兹吸收线，讲义图 7-2(a)。
 * ★ 这两种样品的差别**不在 g 因子**（只差 6 %），而在 T₂（差 2500 倍），
 *   所以 01 里"波形不同"是看得见的，而 03 里"频率不同"才是测量的对象。
 */
export const SAMPLES = {
  water: {
    key: 'water', tag: '掺 CuSO₄ 的水', short: '水样', sub: '¹H',
    nucleus: 'H', form: 'liquid', t2: 0.30,
    note: '液态，T₂ = 0.30 s；扫场对它来说"太快"，峰后带尾波',
  },
  ptfe: {
    key: 'ptfe', tag: '聚四氟乙烯', short: '氟棒', sub: '¹⁹F',
    nucleus: 'F', form: 'solid', t2: 1.2e-4,
    note: '固态圆条，T₂ ≈ 0.12 ms；扫场对它来说"很慢"，得到干净吸收线',
  },
};
export const SAMPLE_LIST = Object.values(SAMPLES);

/** 换样品后的残余失谐（MHz）：探头调谐电容还是按上一个样品调的 */
export const SAMPLE_SHIFT = 0.0060;

/* ═══════════════════════════════════════════ 仪器 */

export const INSTR = {
  // ── 永久磁铁（讲义只说"永久磁铁"，没给数值；这里取 0.49 T 的常用教学磁体）
  B0: 0.4900,               // T
  B0nom: 0.5000,            // 铭牌

  // ── 50 Hz 扫场（市电经变压器，正弦）
  sweepHz: 50,
  sweepUnit: 0.060e-3,      // T/格 —— 面板刻度标称值
  sweepCal: 1.0,            // 刻度系数（本仿真取 1.000：B′ 的误差只来自"两峰并拢"的判读）
  sweepDivMax: 10,          // 刻度 0~10 格
  sweepDivDef: 3,           // 默认 3 格（0.18 mT，够好找峰，尾波也看得清）

  // ── 分辨率极限
  Binh: 5.0e-6,             // T —— 磁体中心场不均匀（10 ppm 量级）
  probeMax: 12,             // mm —— 探头左右可移动范围（讲义："刻度 0 处"为中心）
  b0Fall: 0.00025,          // 探头偏到 ±12 mm 时场低 0.025 %（约 5 kHz，仍看得见峰）
  inhGain: 3.2,             // 探头偏到 ±12 mm 时场不均匀 ×4.2

  // ── 射频 / 边限振荡器
  rfStep: 0.0001,           // MHz = 0.1 kHz（频率计的末位）
  rfHalf: 0.35,             // 滑杆每侧 ±350 kHz
  fbOn: 0.30,               // 起振阈值
  fbBest: 0.52,             // 临界自激：信号最深
  depthMax: 0.70,

  // ── 尾波（快通过）
  ringAmp: 0.38,            // 完全快通过时的尾波相对幅度
  ringTau: 1.6,             // r = ringAmp·exp(−t_pass/(ringTau·T₂*))

  noise: 0.010,             // 示波器噪声（相对峰高）
};

/* ═══════════════════════════════════════════ 基本换算 */

/** 共振频率 / MHz */
export function resFreq(gamma, B) {
  return gamma * B;
}

/** 共振场 / T */
export function fieldOf(gamma, nu) {
  return nu / gamma;
}

/** 当前探头位置的静磁场（偏离中心会低一点） */
export function b0At(xMm = 0) {
  const r = Math.min(1, Math.abs(xMm) / INSTR.probeMax);
  return INSTR.B0 * (1 - INSTR.b0Fall * r * r);
}

/** 当前探头位置的场不均匀（越靠边越差） */
export function binhAt(xMm = 0) {
  const r = Math.min(1, Math.abs(xMm) / INSTR.probeMax);
  return INSTR.Binh * (1 + INSTR.inhGain * r * r);
}

/** 扫场幅度：真实值（T）与刻度标称值（T） */
export function sweepAmp(s) {
  return (s.sweep ?? INSTR.sweepDivDef) * INSTR.sweepUnit * INSTR.sweepCal;
}
export function sweepNominal(s) {
  return (s.sweep ?? INSTR.sweepDivDef) * INSTR.sweepUnit;
}

/** 线宽：场不均匀贡献 + 天然线宽，单位 Hz */
export function lineWidths(sample, xMm = 0) {
  const nu = NUC[sample.nucleus].gamma;
  const inh = nu * 1e6 * binhAt(xMm);
  const nat = 1 / (Math.PI * sample.t2);
  return { inh, nat, obs: inh + nat, field: (inh + nat) / (nu * 1e6) };
}

/**
 * T₂* —— 真正决定"峰有多窄、尾波能拖多长"的是它。
 * 场不均匀把退相时间焊死在 1.5 ms 附近，所以水的 T₂ 再长也没用；
 * 而聚四氟乙烯的 T₂ 只有 0.12 ms，比场不均匀还短，T₂* 就跟着它。
 */
export function t2star(sample, xMm = 0) {
  const w = lineWidths(sample, xMm);
  const t2inh = 1 / (Math.PI * w.inh);
  return 1 / (1 / sample.t2 + 1 / t2inh);
}

/* ═══════════════════════════════════════════ 线型 */

/** 洛伦兹吸收线型，峰值 1；x = 失谐（与 fwhm 同单位） */
export function lorentz(x, fwhm) {
  const u = (2 * x) / fwhm;
  return 1 / (1 + u * u);
}

/**
 * 边限振荡器状态。
 *   fb < 0.30  → 不起振：示波器上只有噪声
 *   ~0.52      → 临界自激：信号最深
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

/* ═══════════════════════════════════════════ Y-T 扫场波形 */

/**
 * 屏幕上一个扫场周期的信号。
 *
 * 触发：以 B(t) = B₀ 的**上升过零点**为 t = 0（示波器 EXT 触发），
 * 一屏正好 20 ms（2 ms/div × 10 div）。
 *
 * ★ 尾波的来源（讲义"扫场变化的快慢是相对具体样品而言的"）：
 *   把"扫过一条线宽所用的时间" t_pass 与 T₂* 相比 ——
 *     t_pass ≪ T₂*  → 核来不及跟随，通过后还在自由进动 → 拖一串衰减振荡；
 *     t_pass ≫ T₂*  → 绝热通过，一条干净的吸收线。
 *   场越均匀，T₂* 越长、尾波次数越多（讲义原文），这在模型里是自动成立的。
 */
export function ytTrace(s, sample, o = {}) {
  const n = o.n ?? 1200;
  const tick = o.tick ?? 0;
  const x = s.probeX ?? 0;
  const Bc = b0At(x);
  const amp = sweepAmp(s);
  const gamma = NUC[sample.nucleus].gamma;
  const w = lineWidths(sample, x);
  const T2s = t2star(sample, x);
  const T = 1 / INSTR.sweepHz;              // 20 ms
  const Bres = fieldOf(gamma, s.rf);
  const osc = oscState(s.fb);
  const d = Bres - Bc;

  const t = new Float64Array(n);
  const y = new Float64Array(n);

  // ── 共振时刻：sin(2πft) = δ/B′，|δ| < B′ 才有解
  const u = amp > 1e-12 ? d / amp : (Math.abs(d) < 1e-15 ? 0 : 99);
  const solved = amp > 1e-12 && Math.abs(u) < 1;
  // ★ 相切与刚越过（|u| ≥ 1）：两次穿过并成一次、正好落在正弦的顶/谷。
  //   这时"两峰间隔"就是 0 —— 讲义测 B′ 要的就是这个位置，所以必须让它记成数，
  //   不能因为"解不出两个峰"就报成无共振（学生会以为越过一点就废了）。
  //   上限 1.05：越过 5 % 以后峰已经淡到快看不见，再记就不是"相切"了。
  const apex = !solved && amp > 1e-12 && Math.abs(u) <= 1.05;
  const peaks = [];
  const rings = [];
  if (solved) {
    const th1 = Math.asin(u);
    const th2 = Math.PI - th1;
    const w0 = 2 * Math.PI * INSTR.sweepHz;
    peaks.push(th1 / w0, th2 / w0);
    for (const th of [th1, th2]) {
      const v = w0 * amp * Math.abs(Math.cos(th));          // dB/dt at crossing
      const vHz = v * gamma * 1e6;                          // Hz/s
      const tPass = vHz > 1 ? w.obs / vHz : Infinity;
      const r = Number.isFinite(tPass)
        ? INSTR.ringAmp * Math.exp(-tPass / (INSTR.ringTau * T2s))
        : 0;
      // 本周期与上一周期的同一次通过（屏幕左边缘那段"上一周期的尾巴"）
      for (const base of [0, -T]) rings.push({ t: th / w0 + base, r, rate: vHz, tPass });
    }
  } else if (apex) {
    // 一次/周期：峰顶在 sin = +1（5 ms），谷底在 sin = −1（15 ms）
    const w0 = 2 * Math.PI * INSTR.sweepHz;
    peaks.push((u > 0 ? Math.PI / 2 : (3 * Math.PI) / 2) / w0);
  }

  // 尾波频率：f ≈ 1/(3.2·t_pass)，与讲义照片上那三四个振荡的疏密相当。
  // ★ 用过啁啾（相位 = ½rate·Δt²）做过一版：物理上更严格，但在屏上糊成一团
  //   灰白色，和讲义图 7-2(b) 那三四个清晰的衰减振荡对不上，改成定频衰减。
  for (const c of rings) {
    c.f = Number.isFinite(c.tPass) ? 1 / (3.2 * c.tPass) : 0;
  }

  const hScale = INSTR.Binh / binhAt(x);        // 线越宽，峰越矮（面积守恒）
  const depth = osc.on ? osc.depth * hScale : 0;
  const nz = INSTR.noise / Math.max(0.18, osc.amp);

  // ★ 时基从 −1.5 ms 起（触发电平略偏）：一屏仍是 20 ms，
  //   但 δ = 0 时两峰落在 1.5 / 11.5 ms、δ → ±B′ 时并到 6.5 / 16.5 ms —— 都不贴边。
  const t0 = -1.5e-3;
  for (let i = 0; i < n; i++) {
    const tt = t0 + (i / (n - 1)) * T;
    t[i] = tt;
    if (!osc.on) { y[i] = nz * jitter(i, tick * 0.37); continue; }
    const b = Bc + amp * Math.sin(2 * Math.PI * INSTR.sweepHz * tt);
    let v = depth * lorentz(b - Bres, w.field);
    // 尾波：通过之后核还在自由进动，相位 = ∫δdt = ½·(γdB/dt)·Δt²（啁啾，越走越快）
    for (const c of rings) {
      const dd = tt - c.t;
      if (dd <= 0 || c.r < 1e-3) continue;
      const on = 1 - Math.exp(-dd / (0.25 * Math.max(1e-9, c.tPass)));
      v += depth * c.r * on * Math.exp(-dd / T2s)
        * Math.cos(2 * Math.PI * c.f * dd);
    }
    y[i] = v + nz * jitter(i, tick * 0.37);
  }

  // ── 派生量
  const interval = peaks.length === 2 ? peaks[1] - peaks[0] : 0;
  const other = interval ? T - interval : 0;
  // 尾波振荡次数 ≈ ½·rate·T₂*²（相位走过多少圈）—— 以过零点那次通过为准
  const ref = rings.find((c) => c.t >= 0) || rings[0];
  const cycles = ref ? ref.f * T2s : 0;

  let pmin = 0, pmax = 0;
  for (let i = 0; i < n; i++) { if (y[i] < pmin) pmin = y[i]; if (y[i] > pmax) pmax = y[i]; }

  return {
    t, y, T, t0, amp, Bc, Bres, wid: w, T2s,
    d, u, solved, apex,
    peaks, interval, other,
    cycles,
    ringR: ref ? ref.r : 0,
    depth,
    on: osc.on,
    peakMax: pmax, peakMin: pmin,
    // "峰贴在正弦顶/谷" —— 02 用它记录 ν₁、ν₂。
    // 相切之后（apex）也算：这时间隔恰好是 0，正是讲义要读的位置。
    tangent: apex || (solved && Math.abs(u) >= 0.92),
    offWindow: !solved && !apex && osc.on,
  };
}

/* ═══════════════════════════════════════════ 判据 */

/** 两峰间隔与 10.0 ms 的偏差 / ms */
export function intervalErr(yt) {
  return yt.peaks.length === 2 ? Math.abs(yt.interval - yt.T / 2) * 1e3 : NaN;
}

/** 01 的"调好了没有" */
export function tuneState(s, sample) {
  const yt = ytTrace(s, sample, { n: 240 });
  const x = s.probeX ?? 0;
  return {
    oscOn: yt.on,
    depth: yt.depth,
    hasPeaks: yt.peaks.length === 2,
    tangent: yt.tangent,
    interval: yt.interval,
    dErr: intervalErr(yt),
    uniform: yt.peaks.length === 2 && intervalErr(yt) <= 0.25,
    cycles: yt.cycles,
    probeOk: Math.abs(x) <= 2,
    probeX: x,
    wid: yt.wid,
  };
}

/** 01 的总体判据：起振 + 两峰 + 间隔 10.0 ms + 探头在中心 */
export function isTuned(t) {
  return t.oscOn && t.hasPeaks && t.uniform && t.probeOk;
}

/** 返回一句提示（按优先级，只说最该改的那一件事） */
export function tuneHint(t, s) {
  if (!t.oscOn) return '反馈太小，振荡器没起振 —— 把「反馈」调到 0.30 以上';
  if (t.depth < 0.15) return '刚要起振，信号太浅 —— 反馈再往上一点（0.52 附近最深）';
  if (t.tangent) return '两峰已经并到正弦的峰顶/谷底 —— 往中间调频率，让它回到 10 ms';
  if (!t.hasPeaks) {
    return '扫场范围内没有共振点 —— 先把扫场调大（好找），再按住「扫频」找峰';
  }
  if (!t.uniform) {
    return `两峰间隔 ${(t.interval * 1e3).toFixed(1)} ms（应 10.0）—— 微调频率让它们均匀`;
  }
  if (!t.probeOk) {
    return `探头偏了 ${t.probeX.toFixed(0)} mm —— 移到刻度 0（场最均匀处）`;
  }
  return '调好了：两峰间隔 10.0 ms 且排列均匀 —— 频率计读数就是 B₀ 对应的共振频率';
}

/* ═══════════════════════════════════════════ 02 / 03 的换算 */

/** 由 ν_H 求磁场（讲义 7-7）：B = ν/42.576 */
export function fieldFromNu(nu, gamma = NUC.H.gamma) {
  return nu / gamma;
}

/** 扫场幅度（讲义 7-11）：B′ = (ν₁ − ν₂)/(2γ) */
export function sweepFromPeaks(nu1, nu2, gamma = NUC.H.gamma) {
  return Math.abs(nu1 - nu2) / (2 * gamma);
}

/** 磁场估计误差（讲义 7-12）：ΔB = (ν₁ − ν₂)/(20γ) = B′/10 */
export function fieldError(nu1, nu2, gamma = NUC.H.gamma) {
  return Math.abs(nu1 - nu2) / (20 * gamma);
}

/** 由 ν_F、B 求 g（讲义 7-9） */
export function gFromNu(nu, B) {
  return nu / (CONST.MUN_H * B);
}

/** g 的相对误差（讲义 7-13）：Δg/g = √[(Δν/ν)² + (ΔB/B)²] */
export function gRelError(nu, dNu, B, dB) {
  return Math.sqrt(Math.pow(dNu / nu, 2) + Math.pow(dB / B, 2));
}

/**
 * 把"值 ± 误差"写成讲义要求的格式：误差只保留**一位有效数字**，
 * 测量值补齐到同一位。返回 { text, value, err, digits }
 */
export function withError(value, err, unit = '') {
  if (!(err > 0) || !Number.isFinite(value)) {
    return { text: '—', value, err, digits: 0 };
  }
  const e = Math.floor(Math.log10(err));
  const m = err / Math.pow(10, e);
  const step = (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * Math.pow(10, e);
  const digits = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  const v = Number(value.toFixed(digits));
  return {
    text: `${v.toFixed(digits)} ± ${step.toFixed(digits)}${unit ? ' ' + unit : ''}`,
    value: v, err: step, digits,
  };
}
