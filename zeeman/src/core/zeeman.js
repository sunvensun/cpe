/**
 * 塞曼效应 · 物理引擎
 * ════════════════════════════════════════════════════════════════
 * 装置：汞灯（546 nm 绿线，**夹在电磁铁两个极头之间——发光体在磁场里**）→ 聚光镜
 *       （f = 100 mm，收光用，不是准直镜）→ 546 nm 干涉滤光片 → 偏振片 →
 *       法布里–珀罗标准具（间隔 d = 2.000 mm，在磁场之外）→ 成像物镜
 *       （f = 180 mm）→ CCD。光轴 ⊥ B（B 沿 z，光沿 x），即横向观察。
 *
 * ── 一、能级分裂 ─────────────────────────────────────────────
 *   原子在磁场中，能级按磁量子数 M 分裂：
 *        ΔE = g·μ_B·B·M          （g 为朗德因子）
 *   跃迁时发出光的频率偏移：
 *        Δν̃ = (g_u·M_u − g_l·M_l)·L ,   L = eB/(4πmc)
 *   L 就是**拉莫尔（Larmor）频率**（以波数计）：L = 46.687·B  [m⁻¹, B 单位 T]。
 *
 *   本实验用的是汞 546.1 nm 线：7³S₁ → 6³P₂，g_u = 2、g_l = 1.5。
 *   把 M_u ∈ {−1,0,1}、M_l ∈ {−2…2} 与 ΔM = 0, ±1 的组合全部列出，
 *   恰好得到 **9 条等间距（步长 L/2）的谱线**：
 *
 *        j :  −4    −3    −2    −1     0    +1    +2    +3    +4
 *       位移: −2L  −1.5L  −L  −0.5L    0   +0.5L  +L  +1.5L  +2L
 *       成分:  σ     σ     σ     π      π     π     σ     σ     σ
 *
 *   ★ 三条 π 线（ΔM = 0）在正中，六条 σ 线（ΔM = ±1）在两侧。
 *     横向观察时 **π 线偏振方向平行于 B、σ 线垂直于 B** —— 这是"光波是横波"
 *     最直接的实验证据，实验 02 用偏振片把它验出来。
 *
 * ── 二、法布里–珀罗干涉（为什么谱线变成圆环）────────────────────
 *   标准具两块高反板之间多次反射，透射光满足 2d·cosθ = k·λ。
 *   同一波长、不同入射角 θ 的光对应不同级次 k，在焦面上成像为**同心圆环**：
 *
 *        D² = 8 f² (2d·ν̃ − k) / k        （D 为环直径，f 为物镜焦距）
 *
 *   于是"波长差"表现为"直径平方差"：
 *        Δν̃ = ν̃ · Δ(D²) / (8 f²)        ← ★ 全实验最有用的一个式子
 *   它**不含 d、也不含 k**，只要测出同一级次里相邻两条线的直径，就能算波长差。
 *
 *   透射强度服从 Airy 函数：
 *        I = 1 / (1 + F·sin²(π·2d·ν̃·cosθ)) ,   F = 4R/(1−R)²
 *   细度 N = π√F/2。R = 0.90 → F = 360 → N ≈ 29.8：环很细，才分得开 9 条线。
 *
 * ── 三、测量与数据处理 ───────────────────────────────────────
 *   对某一级次的 9 条线逐一测直径 D_j（左右两缘各读一次），
 *   作 D_j² – j 直线，斜率 s = Δ(D²)/Δj：
 *
 *        Δν̃ = ν̃·s/(8f²)              （每单位 j，即相邻两条线的波数差 = L/2）
 *        e/m = 8πc·Δν̃ / B
 *
 * 单位约定：长度一律 mm（D、f、d），波长 nm，波数 m⁻¹，磁场 T。
 */

export const CONST = {
  e: 1.602176634e-19,     // C
  m: 9.1093837015e-31,    // kg
  c: 2.99792458e8,        // m/s
  emTrue: 1.75882e11,     // C/kg，与真值核对用（CODATA 2018）
};

export const INSTR = {
  // ★ 取 546.04 nm（真实汞绿线 546.074 nm，教材写 546.1）：它让 2d/λ 的小数部分
  //   落在 0.47 —— 9 条分裂线正好落进同一个级次、两侧余量匀称。若小数部分太靠近
  //   0 或 1，最外侧那条线会跨到相邻级次，视场里就出现"一个孤零零的小环"。
  lambdaHg: 546.04,    // nm
  dMM: 2.0,            // mm，标准具间隔（ spacer 厚）
  fMM: 180.0,          // mm，成像物镜焦距
  fieldR: 5.10,        // mm，CCD 视场半径（靶面 φ10.2）
  refl: 0.90,          // 板反射率 → 细度
  Bmax: 1.2,           // T，电磁铁上限
  Imax: 12,            // A，励磁电流上限
  coilK: 0.1,          // T/A（12 A ↔ 1.2 T）
  levels: [1, 2, 3],   // 视场里能完整看到 3 个级次（第 4 级 D ≈ 11.1 mm 在视场外）
  nLine: 9,
  // ── 实验 01 的调节判据 ──
  osetTol: 0.20,       // mm，环心偏离视场中心
  wedgeTol: 6,         // ″，两板楔角（平行度）
  focusTol: 0.30,      // mm，成像物镜离焦
  // ── 实验 03 的读数 ──
  peakTol: 0.20,       // mm，点击/对准亮纹的容差
  readRes: 0.001,      // mm，峰位读数分辨率（CCD 亚像素拟合）
  readJitter: 0.0012,  // mm，峰位拟合的随机不确定度
};

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const fmt = (v, n = 2) => (Number.isFinite(v) ? v.toFixed(n) : '—');

/** 视场中心波数 / m⁻¹ */
export const NU0 = 1e9 / INSTR.lambdaHg;

/** 2d / m */
const TWO_D = 2 * INSTR.dMM * 1e-3;
const TWO_D_NU0 = TWO_D * NU0;                      // ≈ 7325.47
const DELTA0 = TWO_D_NU0 - Math.floor(TWO_D_NU0);   // 0.54：中间那条 π 线的小数部分

/** 拉莫尔波数 L = eB/(4πmc) / m⁻¹ */
export const larmor = (B) => (CONST.e * B) / (4 * Math.PI * CONST.m * CONST.c);

/** 第 j 条线的 2d·ν̃（"级次实数"的连续版本，跨级次时随 j 一起漂移） */
export const twoDnu = (j = 0, B = 0) => TWO_D * (NU0 + (j / 2) * larmor(B));

/**
 * 第 n 级、第 j 条线的绝对级次 k。
 * ★ 必须**逐条线取整**：9 条线里最外侧那条的 2dν̃ 可能已经跨过整数，
 *   它属于"上一级"的同一个环簇。早先对整组统一用 k₀，δ 会跑出 (0,1)，
 *   算出来是一个根本不存在的、直径偏大一倍半的环。
 */
export const orderOf = (n = 1, j = 0, B = 0) => Math.floor(twoDnu(j, B)) - (n - 1);

/** 第 n 级、第 j 条线的级次实数 δ ∈ (n−1, n) */
export function deltaOf(n, j, B) {
  const t = twoDnu(j, B);
  return (t - Math.floor(t)) + (n - 1);
}

/** 中间那条 π 线的级次实数（B = 0） */
export const deltaAt = (n) => DELTA0 + (n - 1);

/** 由级次实数求环直径 / mm：D² = 8f²δ/k */
export function diaOf(delta, k) {
  if (!(delta > 0)) return NaN;
  return INSTR.fMM * Math.sqrt((8 * delta) / k);
}

/** 第 n 级、第 j 条线的环直径 / mm（B = 0 时 9 条重合） */
export const diaAt = (n, j, B) => diaOf(deltaOf(n, j, B), orderOf(n, j, B));

/** 视场半径内能看到几级（含"部分可见"的最外一级） */
export function levelsInField(B = 0) {
  const out = [];
  for (let n = 1; n <= 24; n++) {
    const d = diaAt(n, 0, B);
    if (!(d <= INSTR.fieldR * 2)) break;
    out.push(n);
  }
  return out;
}

/** Airy 系数 F = 4R/(1−R)² */
export const airyF = (R = INSTR.refl) => (4 * R) / ((1 - R) ** 2);

/** 细度 N = π√F/2 */
export const finesse = (R = INSTR.refl) => (Math.PI * Math.sqrt(airyF(R))) / 2;

/** 楔角让两板不再平行 → 有效反射率下降（环变宽变浅） */
export const effRefl = (g) => INSTR.refl / (1 + (Math.max(0, g) / 77) ** 2);

/** 给定楔角时的实际细度 */
export const finesseAt = (g) => finesse(clamp(effRefl(g), 0.02, 0.985));

/**
 * 9 条线的成分与偏振权重
 * @param {number} B 磁场 / T
 * @param {{polOn:boolean, theta:number}} o  theta = 偏振片透振方向与 B 的夹角 / °
 */
export function lineSet(B, o = {}) {
  const L = larmor(B);
  const th = ((o.theta ?? 0) * Math.PI) / 180;
  const c2 = Math.cos(th) ** 2;
  const s2 = Math.sin(th) ** 2;
  const out = [];
  for (let j = -4; j <= 4; j++) {
    const isPi = Math.abs(j) <= 1;
    const w = o.polOn ? (isPi ? c2 : s2) : 1;
    out.push({ j, dNu: (j / 2) * L, pi: isPi, w });
  }
  return out;
}

/** 第 n 级里 9 条线的几何位置（直径 / mm），按 j 升序 */
export function peaksOf(n, B = 0) {
  return lineSet(B).map((l) => ({
    j: l.j,
    pi: l.pi,
    D: diaAt(n, l.j, B),
    r: diaAt(n, l.j, B) / 2,
  }));
}

/* ═══════════════════════════════════════════ 视场强度 */

/**
 * 生成一维径向强度剖面 I(ρ)，供 fpView 逐像素查表。
 * ★ 为什么是"一维"：等倾环是以环心为圆心的同心圆，强度只依赖到环心的距离。
 *   把 9 条线的 Airy 函数沿半径算一遍（几百个采样点），二维光栅化时每像素
 *   只做一次 sqrt + 查表 —— 700² 的视场从"每像素 9 次 sin"降到"一次查表"。
 *
 * @param {number} nS 采样点数
 * @param {number} rMax / mm
 * @param {{B:number,theta:number,polOn:boolean,wedge:number,smear:number,bg:number}} o
 * @returns {Float32Array}
 */
export function radialProfile(nS, rMax, o) {
  const arr = new Float32Array(nS + 1);
  const B = o.B ?? 0;
  const f = INSTR.fMM;
  const d = INSTR.dMM * 1e-3;                 // m
  const f2 = f * f;
  const lines = lineSet(B, o);
  const R = INSTR.refl;
  // 楔角让两块板不再严格平行：不同方位的光程略有差异 → 相当于反射率下降、
  // 环变宽变浅（真实标准具调不平时就是这个样子）
  const gw = Math.max(0, o.wedge ?? 0);
  const Rg = R / (1 + (gw / 77) ** 2);
  const F = airyF(clamp(Rg, 0.02, 0.985));
  const smear = Math.max(0, o.smear ?? 0);
  const bg = o.bg ?? 0.010;
  const dr = rMax / nS;
  const twoD = 2 * d;
  const raw = new Float32Array(nS + 1);
  let mx = 1e-6;

  for (let i = 0; i <= nS; i++) {
    const r = i * dr;
    const rr = f2 + r * r;
    const cos = f / Math.sqrt(rr);
    // 每条线的级次实数 N = 2d·ν̃·cosθ，透射 = 1/(1+F sin²πN)
    let I = 0;
    for (let li = 0; li < lines.length; li++) {
      const L = lines[li];
      if (L.w <= 1e-6) continue;
      const s = Math.sin(Math.PI * twoD * (NU0 + L.dNu) * cos);
      I += L.w / (1 + F * s * s);
    }

    // 抗锯齿：一个采样宽度 dr 内，相位 πN 走过 π·dN/2
    // （各条线的 dN 只相差 1e-4，取中心波长统一算即可）
    // ★ 离焦不在这里做 —— 它是"相邻采样点互相串光"，必须卷积（见下），
    //   折进这个标量只会让整条剖面等比变暗，环一点也不变粗。
    const dcos = (f * r) / (rr * Math.sqrt(rr));
    const dN = Math.abs(twoD * NU0 * dcos * dr * 0.5);
    const x = Math.PI * dN;
    const aa = x > 1e-4 ? Math.abs(Math.sin(x) / x) : 1;

    raw[i] = I * aa;
    if (raw[i] > mx) mx = raw[i];
  }

  // ── 离焦：对**剖面**做高斯卷积（o.smear = 弥散圆半径 / mm）
  //   只乘一个 < 1 的标量 ⇒ 全视场等比变暗，环宽一点不变（改之前就是这样，白调）。
  //   卷积才是"一个点的光摊到邻近一片" ⇒ 环变粗变浅、外圈细环先糊掉。
  let prof = raw;
  if (smear > 1e-3) {
    const sig = smear / 1.6;                       // 弥散圆半径 → 高斯 σ
    const hw = Math.min(nS, Math.max(1, Math.ceil((2.6 * sig) / dr)));
    const ker = new Float32Array(2 * hw + 1);
    let ksum = 0;
    for (let j = -hw; j <= hw; j++) {
      const w = Math.exp(-0.5 * ((j * dr) / sig) ** 2);
      ker[j + hw] = w;
      ksum += w;
    }
    for (let j = 0; j < ker.length; j++) ker[j] /= ksum;

    prof = new Float32Array(nS + 1);
    mx = 1e-6;
    for (let i = 0; i <= nS; i++) {
      let acc = 0;
      for (let j = -hw; j <= hw; j++) {
        const ii = i + j < 0 ? 0 : (i + j > nS ? nS : i + j);
        acc += raw[ii] * ker[j + hw];
      }
      prof[i] = acc;
      if (acc > mx) mx = acc;
    }
  }

  // ★ 自动曝光：B = 0 时 9 条线完全重合，总强度是单条的 9 倍（真实汞灯无磁场
  //   时这条线确实最亮，但 CCD 会过曝成一圈纯白），B ≠ 0 时又摊到 9 条上变暗。
  //   两者都要能看清 → 按视场内的最大强度归一（相当于实验时调 CCD 曝光时间）。
  const g = 1 / Math.max(0.5, mx);
  for (let i = 0; i <= nS; i++) {
    arr[i] = 1 - Math.exp(-1.9 * (bg * g + prof[i] * g));
  }
  return arr;
}

/* ═══════════════════════════════════════════ 实验 01 判据 */

/**
 * @param {{ax:number, ay:number, wedge:number, focus:number}} s
 *   ax / ay —— 标准具法线相对光轴的倾角 / °（决定环心位置）
 */
export function alignment(s) {
  const f = INSTR.fMM;
  const rad = Math.PI / 180;
  const cx = f * Math.tan(s.ax * rad);
  const cy = f * Math.tan(s.ay * rad);
  const offset = Math.hypot(cx, cy);
  const osetOk = offset <= INSTR.osetTol;
  const wedgeOk = Math.abs(s.wedge) <= INSTR.wedgeTol;
  const focusOk = Math.abs(s.focus) <= INSTR.focusTol;
  const done = [osetOk, wedgeOk, focusOk].filter(Boolean).length;
  return { cx, cy, offset, osetOk, wedgeOk, focusOk, done, all: done === 3 };
}

/**
 * 离焦弥散圆半径 / mm（CCD 上的弥散圆）
 * 物镜孔径半径 a、焦距 f 时，离焦 Δ 的弥散圆半径 ≈ a·Δ/f。
 * 取 a/f ≈ 0.11（φ40 / f180 量级）⇒ 1 mm 离焦就有 0.11 mm 的弥散，
 * 与环宽（FWHM ≈ 0.05 mm）同量级 —— 所以 |Δf| 到 0.3 mm 就能看出"发软"。
 */
export const focusSmear = (f) => Math.min(0.30, Math.abs(f) * 0.11);

/** 楔角造成的椭圆度（0 = 正圆）：γ = 90″ 时约 0.055 */
export const ellipticity = (g) => Math.min(0.09, Math.max(0, g) / 800);

/* ═══════════════════════════════════════════ 实验 03 数据处理 */

/** 最小二乘：y = a + b·x */
export function linreg(xs, ys) {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return { slope: NaN, intercept: NaN, r2: NaN, n };
  let sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    const x = xs[i], y = ys[i];
    sx += x; sy += y; sxx += x * x; sxy += x * y; syy += y * y;
  }
  const den = n * sxx - sx * sx;
  const slope = (n * sxy - sx * sy) / den;
  const intercept = (sy - slope * sx) / n;
  const ssTot = syy - (sy * sy) / n;
  const ssRes = syy - intercept * sy - slope * sxy;
  const r2 = ssTot > 0 ? 1 - ssRes / ssTot : 1;
  return { slope, intercept, r2, n };
}

/** 相邻两条线的波数差（每单位 j）/ m⁻¹：Δν̃ = ν̃·s/(8f²) */
export const dNuFromSlope = (s, f = INSTR.fMM) => (NU0 * s) / (8 * f * f);

/** 由波数差算荷质比 / C·kg⁻¹：e/m = 8πc·Δν̃ / B */
export const emFromDNu = (dNu, B) => (8 * Math.PI * CONST.c * dNu) / Math.max(1e-9, B);

/** 荷质比的相对误差 */
export const relErr = (em, ref = CONST.emTrue) =>
  (Number.isFinite(em) ? (em - ref) / ref : NaN);

/**
 * 完整数据处理
 * @param {{j:number, D:number}[]} rows
 * @param {number} B 测量时的磁场 / T
 */
export function analyze(rows, B) {
  const ok = rows.filter((r) => Number.isFinite(r.D) && r.D > 0).sort((a, b) => a.j - b.j);
  if (!ok.length) {
    return { rows: [], slope: NaN, intercept: NaN, r2: NaN, dNu: NaN, em: NaN, err: NaN };
  }
  const xs = ok.map((r) => r.j);
  const ys = ok.map((r) => r.D * r.D);
  const fit = linreg(xs, ys);
  const dNu = dNuFromSlope(fit.slope);
  const em = emFromDNu(dNu, B);
  return { rows: ok, ...fit, s: fit.slope, dNu, em, err: relErr(em) };
}

/** 读数取整到分度值 */
export const readX = (x) => Math.round(x / INSTR.readRes) * INSTR.readRes;

/**
 * 峰位读数：给一个"落点"和一组真实峰位，返回吸附后的读数值。
 * ★ 真实实验里这不是"猜"—— CCD 采到的是灰度分布，用质心法/高斯拟合可以把
 *   峰位定到 1/10 像素。这里用 ±readJitter 的随机量模拟那点残差。
 * @returns {{x:number, dev:number, ok:boolean, idx:number}}
 */
export function snapPeak(x, peaks) {
  let best = -1;
  let bd = Infinity;
  for (let i = 0; i < peaks.length; i++) {
    const dd = Math.abs(peaks[i] - x);
    if (dd < bd) { bd = dd; best = i; }
  }
  if (best < 0) return { x: NaN, dev: NaN, ok: false, idx: -1 };
  const jit = (Math.random() * 2 - 1) * INSTR.readJitter;
  return {
    x: readX(peaks[best] + jit),
    dev: bd,
    ok: bd <= INSTR.peakTol,
    idx: best,
  };
}
