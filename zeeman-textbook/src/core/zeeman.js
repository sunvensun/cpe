/**
 * 塞曼效应（教材版 · 测微目镜测圆环直径）· 物理引擎
 * ════════════════════════════════════════════════════════════════
 * 装置：笔形汞灯（546 nm 绿线，**夹在永磁铁两极头之间——发光体在磁场里**）
 *       → 聚光镜 f = 100 mm（收光，不是准直镜）→ 546 nm 干涉滤光片
 *       → 偏振片（划线 0° / 90°）→ 法布里–珀罗标准具 d = 2.000 mm（在磁场之外）
 *       → 成像物镜 f = 180 mm → 测微目镜（螺旋测微器读数，左右两值相减得直径）
 *
 * ── 一、能级分裂（教材 5-1 … 5-7）─────────────────────────────
 *    μ_L = −(e/2m)·P_L ， μ_S = −(e/m)·P_S                 （5-1）
 *    μ_J = −g·(e/2m)·P_J                                   （5-2）
 *    g = 1 + [J(J+1)+S(S+1)−L(L+1)] / [2J(J+1)]            （5-3）
 *    ΔE = −μ·B·cosα = M·g·μ_B·B                            （5-4）★ B 为磁感应强度
 *    Δν̃ = (M₂g₂ − M₁g₁)·L ，  L = eB/(4πmc) = 46.686·B      （5-5）★ 洛伦兹单位
 *    正常塞曼：Δν̃ = L（g=1）；反常塞曼：Δν̃ = (M₂g₂−M₁g₁)L    （5-6）（5-7）
 *
 *   本实验用汞 546.1 nm 线：7³S₁ → 6³P₂，g_u = 2、g_l = 1.5。
 *   M_u ∈ {−1,0,1}、M_l ∈ {−2…2}，按 ΔM = 0, ±1 组合，得到 9 条**等间距**谱线，
 *   位移以 L 为单位（j = 2·Δ 为整数序号，方便画图/查表）：
 *
 *        j :  −4    −3    −2    −1     0    +1    +2    +3    +4
 *      Δ(gM): −2  −1.5   −1   −0.5    0   +0.5   +1  +1.5   +2
 *      成分:  σ     σ     σ     π      π     π     σ     σ     σ
 *
 *   ★ π（ΔM = 0）三条在中间，σ（ΔM = ±1）六条在两侧。横向观察时
 *     π 的振动 ∥ B、σ 的振动 ⊥ B —— 一片偏振片就能把它们分开。
 *
 * ── 二、法布里–珀罗标准具为什么给出圆环 ───────────────────────
 *   2d·cosθ = kλ，同一波长的不同入射角对应不同级次，在焦面上成同心环：
 *        D² = 8f²(2dν̃ − k)/k
 *   环径平方对波数的差：Δ(D²) = 8f²·Δν̃/ν̃（**不含 d、不含 k**）。
 *   自由光谱范围 FSR = 1/(2d)。
 *
 * ── 三、教材的数据处理（dv → M₂g₂ − M₁g₁）───────────────────
 *   dv[k] = 1/(2d) · (D̄_k² − D_里,k²) / (D̄_k² − D̄_{k+1}²)     （π，里圈 / 外圈各一组）
 *   dv[k] = 1/(4d) · (D_A,k² − D_F,k²) / (D̄_k² − D̄_{k+1}²)     （σ，A/F、B/E、C/D 三组）
 *   分子是**同一级**里两条线的直径平方差，分母是**相邻两级**的级间距，
 *   1/(2d)、1/(4d) 把"占 FSR 的份额"换算成波数 —— 于是 dv 就是 Δν̃（m⁻¹）。
 *   再由   M₂g₂ − M₁g₁ = dv / (46.686·B)  得 0.5（π）/ 2.0、1.5、1.0（σ）。
 *
 * 单位约定：长度一律 mm（D、f、d），波长 nm，波数 m⁻¹，磁感应强度 T。
 */

export const CONST = {
  e: 1.602176634e-19,     // C
  m: 9.1093837015e-31,    // kg
  c: 2.99792458e8,        // m/s
  emTrue: 1.75882e11,     // C/kg（本实验不直接求 e/m，留作原理页对照）
};

/** 洛伦兹单位系数：L = 46.686·B  [m⁻¹ / T] */
export const LARMOR_K = (CONST.e / (4 * Math.PI * CONST.m * CONST.c));

export const INSTR = {
  // ★ 取 546.04 nm（真实汞绿线 546.074 nm，教材写 546.1）：让 2d/λ 的小数部分
  //   落在 0.47 —— 9 条分裂线正好落进同一个级次、两侧余量匀称。
  lambdaHg: 546.04,    // nm
  dMM: 2.000,          // mm，标准具间隔（铭牌值）
  n: 1,                // 折射率（空气）
  fMM: 180.0,          // mm，成像物镜焦距
  // ★ 视场半径 5.50 mm（φ11）：分裂后第 3 级最外那条 F 圈半径已达 5.03 mm，
  //   取 5.10 会正落在渐晕区里（看得见但很暗，叉丝没法压准）。5.50 让三条 σ
  //   环簇完整落在视场内，第 4 级（D ≈ 11.2 mm）又刚好在视场外 → 正好 3 级。
  fieldR: 5.50,        // mm，测微目镜视场半径
  refl: 0.90,          // 板反射率 → 细度
  // ★ 永磁铁：场是**固定的**，只能靠特斯拉计测；推拉磁铁让灯进/出磁场
  B0: 1.042,           // T，汞灯处的磁感应强度（特斯拉计读数）
  levels: [1, 2, 3],   // 视场里能完整看到 3 个级次
  nLine: 9,
  // ── 实验 01 的调节判据 ──
  osetTol: 0.20,       // mm，环心偏离视场中心
  litTol: 0.60,        // mm，最亮处偏离视场中心（聚光镜偏心）
  focusTol: 0.30,      // mm，物镜与标准具的距离没调好（离焦）
  // ── 实验 03 的读数 ──
  readRes: 0.01,       // mm，螺旋测微器的分度值
  readJitter: 0.004,   // mm，压线判读的随机不确定度
  aimTol: 0.12,        // mm，叉丝压在圆环垂直切线上的容差
  backlash: 0.030,     // mm，螺旋测微器的回程差
  travel: 5.6,         // mm，叉丝在视场里的行程（±）
};

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const fmt = (v, n = 2) => (Number.isFinite(v) ? v.toFixed(n) : '—');

/** 视场中心波数 / m⁻¹ */
export const NU0 = 1e9 / INSTR.lambdaHg;

/** 2d / m */
const TWO_D = 2 * INSTR.dMM * 1e-3;
const TWO_D_NU0 = TWO_D * NU0;                      // ≈ 7325.47
const DELTA0 = TWO_D_NU0 - Math.floor(TWO_D_NU0);   // 0.47：中间那条 π 线的小数部分

/** 拉莫尔波数 L = eB/(4πmc) / m⁻¹ */
export const larmor = (B) => LARMOR_K * B;

/** 第 j 条线的 2d·ν̃（"级次实数"的连续版本，跨级次时随 j 一起漂移） */
export const twoDnu = (j = 0, B = 0) => TWO_D * (NU0 + (j / 2) * larmor(B));

/**
 * 第 n 级、第 j 条线的绝对级次 k。
 * ★ 必须**逐条线取整**：9 条线里最外侧那条的 2dν̃ 可能已经跨过整数，
 *   它属于"上一级"的同一个环簇。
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

/** 楔角让两板不再平行 → 有效反射率下降（环变宽变浅）。教材版不做楔角调节，常取 0 */
export const effRefl = (g) => INSTR.refl / (1 + (Math.max(0, g) / 77) ** 2);

/** 给定楔角时的实际细度 */
export const finesseAt = (g) => finesse(clamp(effRefl(g), 0.02, 0.985));

/* ═══════════════════════════════════════════ 环的命名（教材口径） */

/**
 * 每一级圆环分裂后的道数（由内向外）：
 *   π 光 → 里圈、中圈、外圈（Δ(gM) = −0.5 / 0 / +0.5，j = −1 / 0 / +1）
 *   σ 光 → A、B、C、D、E、F（Δ(gM) = −2 / −1.5 / −1 / +1 / +1.5 / +2）
 *   分裂前 → 只剩一个环（中圈的位置，j = 0）
 */
export const RING_DEF = {
  pre: [{ id: 'mid', name: '中圈', j: 0, gm: 0 }],
  pi: [
    { id: 'in', name: '里圈', j: -1, gm: -0.5 },
    { id: 'mid', name: '中圈', j: 0, gm: 0 },
    { id: 'out', name: '外圈', j: 1, gm: 0.5 },
  ],
  sig: [
    { id: 'A', name: 'A 圈', j: -4, gm: -2 },
    { id: 'B', name: 'B 圈', j: -3, gm: -1.5 },
    { id: 'C', name: 'C 圈', j: -2, gm: -1 },
    { id: 'D', name: 'D 圈', j: 2, gm: 1 },
    { id: 'E', name: 'E 圈', j: 3, gm: 1.5 },
    { id: 'F', name: 'F 圈', j: 4, gm: 2 },
  ],
};

export const MODE_NAME = { pre: '分裂前', pi: 'π 光', sig: 'σ 光' };

/** 取某道环的定义 */
export const ringDef = (mode, id) => (RING_DEF[mode] || []).find((r) => r.id === id);

/** 某道环在指定级次的直径（B 为 0 时三条 π 重合、六条 σ 重合） */
export const ringDia = (mode, id, n, B) => {
  const def = ringDef(mode, id);
  return def ? diaAt(n, def.j, B) : NaN;
};

/* ═══════════════════════════════════════════ 9 条线的成分与偏振权重 */

/**
 * @param {number} B 磁感应强度 / T
 * @param {{polOn:boolean, theta:number}} o  theta = 偏振片刻线与 B 的夹角 / °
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
 * @param {number} nS 采样点数
 * @param {number} rMax / mm
 * @param {{B:number,theta:number,polOn:boolean,wedge:number,smear:number,bg:number}} o
 *   litX / litY（聚光镜偏心）由 fpView 在二维光栅化时乘上去 —— 它只改"亮不亮"，
 *   不改环的位置。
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
    const dcos = (f * r) / (rr * Math.sqrt(rr));
    const dN = Math.abs(twoD * NU0 * dcos * dr * 0.5);
    const x = Math.PI * dN;
    const aa = x > 1e-4 ? Math.abs(Math.sin(x) / x) : 1;

    raw[i] = I * aa;
    if (raw[i] > mx) mx = raw[i];
  }

  // ── 离焦：对**剖面**做高斯卷积（o.smear = 弥散圆半径 / mm）
  //   只乘一个 < 1 的标量 ⇒ 全视场等比变暗，环宽一点不变；卷积才是"一个点的光摊到邻近一片"。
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

  // ★ 自动曝光：B = 0 时 9 条线完全重合、总强度是单条的 9 倍（会过曝成一圈白），
  //   B ≠ 0 时又摊到 9 条上变暗 → 按视场内最大强度归一。
  const g = 1 / Math.max(0.5, mx);
  for (let i = 0; i <= nS; i++) {
    arr[i] = 1 - Math.exp(-1.9 * (bg * g + prof[i] * g));
  }
  return arr;
}

/* ═══════════════════════════════════════════ 实验 01 判据 */

/**
 * 教材 01：汞灯不进磁场，先调出圆环并让它居中、最亮、清晰。
 * @param {{ax:number, ay:number, litX:number, focus:number}} s
 *   ax / ay —— 标准具法线相对光轴的倾角 / °（俯仰 + 左右两个旋钮，决定环心）
 *   litX    —— 聚光镜偏心 / mm（决定"最亮处"，不在中央就调它）
 */
export function alignment(s) {
  const f = INSTR.fMM;
  const rad = Math.PI / 180;
  const cx = f * Math.tan(s.ax * rad);
  const cy = f * Math.tan(s.ay * rad);
  const offset = Math.hypot(cx, cy);
  const osetOk = offset <= INSTR.osetTol;
  const lit = Math.abs(s.litX ?? 0);
  const litOk = lit <= INSTR.litTol;
  const focusOk = Math.abs(s.focus) <= INSTR.focusTol;
  const done = [osetOk, litOk, focusOk].filter(Boolean).length;
  return { cx, cy, offset, lit, osetOk, litOk, focusOk, done, all: done === 3 };
}

/**
 * 离焦弥散圆半径 / mm（视场上的弥散圆）
 * 物镜孔径半径 a、焦距 f 时，离焦 Δ 的弥散圆半径 ≈ a·Δ/f。
 * 取 a/f ≈ 0.11（φ40 / f180 量级）⇒ |Δf| 到 0.3 mm 就能看出"发软"。
 */
export const focusSmear = (f) => Math.min(0.30, Math.abs(f) * 0.11);

/** 楔角造成的椭圆度（0 = 正圆） */
export const ellipticity = (g) => Math.min(0.09, Math.max(0, g) / 800);

/* ═══════════════════════════════════════════ 实验 03 数据处理（教材口径） */

/** 读数取整到分度值 */
export const readX = (x) => Math.round(x / INSTR.readRes) * INSTR.readRes;

/**
 * 一级里"相邻两级的级间距"（分母）
 * ★ 用相邻两级**中圈**（分裂前那条）的 D² 之差；最外一级没有更外的邻居，
 *   就借用内侧那一对 —— 这正是教材"相邻两级"的意思，也是 3 级数据里 7 % 系统差的来源。
 * @param {(k:number)=>number} dPre 第 k 级分裂前（中圈）直径 / mm
 */
export function orderSpan(dPre, k, last = 3) {
  const a = dPre(k);
  const b = k < last ? dPre(k + 1) : dPre(k - 1);
  return Math.abs(a * a - b * b);
}

/**
 * π 光的一组 dv（教材附录）
 * dv = 1/(2d) · (D̄_k² − D_里/外,k²) / (D̄_k² − D̄_{k+1}²)
 * @param {object} o { dia:(k,id)=>number, dPre:(k)=>number, k:number, id:'in'|'out', last:number }
 * @returns {number} dv / m⁻¹（等于 Δν̃）
 */
export function dvPi({ dia, dPre, k, id, last = 3 }) {
  const mid = dia(k, 'mid');
  const side = dia(k, id);
  if (!Number.isFinite(mid) || !Number.isFinite(side)) return NaN;
  const den = orderSpan(dPre, k, last);
  if (!(den > 0)) return NaN;
  return Math.abs(mid * mid - side * side) / den / (2 * INSTR.dMM * 1e-3 * INSTR.n);
}

/**
 * σ 光的一组 dv：dv = 1/(4d) · (D_x,k² − D_y,k²) / (D̄_k² − D̄_{k+1}²)
 * @param {object} o { dia:(k,id)=>number, dPre:(k)=>number, k:number, x:string, y:string, last:number }
 */
export function dvSigma({ dia, dPre, k, x, y, last = 3 }) {
  const a = dia(k, x);
  const b = dia(k, y);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN;
  const den = orderSpan(dPre, k, last);
  if (!(den > 0)) return NaN;
  return Math.abs(a * a - b * b) / den / (4 * INSTR.dMM * 1e-3 * INSTR.n);
}

/** dv → M₂g₂ − M₁g₁（教材最后一式） */
export const gmFromDv = (dv, B) => dv / (LARMOR_K * Math.max(1e-6, B));

/** σ 的三组配对（教材：第 1 组 A/F、第 2 组 B/E、第 3 组 C/D） */
export const SIGMA_GROUPS = [
  { key: 'AF', label: 'A/F', x: 'A', y: 'F', theory: 2.0 },
  { key: 'BE', label: 'B/E', x: 'B', y: 'E', theory: 1.5 },
  { key: 'CD', label: 'C/D', x: 'C', y: 'D', theory: 1.0 },
];

export const mean = (arr) => {
  const ok = arr.filter((v) => Number.isFinite(v));
  return ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : NaN;
};

/** 相对误差（相对理论值） */
export const relTo = (v, ref) => (Number.isFinite(v) && ref ? (v - ref) / ref : NaN);
