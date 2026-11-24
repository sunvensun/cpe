/**
 * 光磁共振（正反场法）—— 物理引擎
 * ════════════════════════════════════════════════════════════════
 * 参照教材《光磁共振实验》：
 *   · 大亥姆霍兹线圈：水平直流场（250 匝、R = 0.2402 m，两线圈**并联**，
 *     表头读数是两线圈电流之和）
 *   · 扫场线圈：**绕在吸收池（恒温炉）上的一只螺线管**（107 匝、长 100 mm、
 *     平均半径 52 mm）—— 讲义附录写的是"大线圈另一个绕组"，与实物不符
 *   · 小亥姆霍兹线圈：垂直场（100 匝、R = 0.1530 m，**串联**，表读单只电流）
 *   · 铷泡 φ52、恒温 55 ℃；滤光 7948 Å；偏振片 + 1/4 波片给左旋圆偏振
 *   · 方波扫场看光抽运信号，三角波扫场看磁共振谱线
 *   · 正反场法：同一水平场电流下把磁场反向，ν₊/ν₋ 的和给 g_F、差给地磁水平分量；
 *     地磁垂直分量由垂直场电流（0.07 A 抵消）反推，再矢量合成
 *
 * 单位：G、A、MHz、ms。  共振条件 ν[MHz] = 1.39962·g_F·B[G]
 */

/* ═══════════════════════════════════════════ 常量 */

export const CONST = { MUB_H: 1.39962 };

/** 亥姆霍兹线圈轴线中心的磁场系数：B = 0.7155·μ0·N·I/R */
const MU0 = 4 * Math.PI * 1e-7;
const helmG = (N, R) => ((0.7155 * MU0 * N) / R) * 1e4;   // G/A

/**
 * 有限长螺线管轴线中心的磁场：B = μ0·N·I / √(L² + 4a²)
 * ★ 扫场线圈不是大亥姆霍兹线圈的第二个绕组 —— 实物是**绕在吸收池（恒温炉）上
 *   的一只螺线管**：107 匝、长 100 mm、平均半径 52 mm（炉外径 96 mm，线径 2 mm）。
 */
const solG = (N, L, R) => ((MU0 * N) / Math.sqrt(L * L + 4 * R * R)) * 1e4;

/** 教材附录给出的线圈参数（扫场按实物改为池上的单只螺线管） */
export const COIL = {
  H: { N: 250, R: 0.2402, parallel: true },   // 水平直流场（两只并联）
  S: { N: 107, L: 0.100, R: 0.0520 },         // 扫场：绕在吸收池上的单只线圈
  V: { N: 100, R: 0.1530, parallel: false },  // 垂直场
};

/** 扫场线圈的几何（三维建模也用这一份） */
export const SWEEP_COIL = {
  turns: COIL.S.N,          // 107 匝
  len: COIL.S.L,            // 100 mm —— 绕在炉身中段
  radius: COIL.S.R,         // 52 mm（炉外径 48 mm + 间隙）
};

/** 铷的两种天然同位素（基态 5S₁/₂） */
export const ISO = [
  { key: 'Rb87', tag: '⁸⁷Rb', short: '87', I: 1.5, F: 2, gF: 0.5, abundance: 0.278 },
  { key: 'Rb85', tag: '⁸⁵Rb', short: '85', I: 2.5, F: 3, gF: 1 / 3, abundance: 0.722 },
];

/**
 * 谱线相对强度：87Rb 的抽运截面大、g_F 大，信号比 85Rb 略强 ——
 * 所以"频率高的那条"也是"更深的那条"，与教材注意事项 1 一致。
 */
export const isoWeight = (iso) => iso.abundance ** 0.6 * (iso.gF / 0.5) ** 2;

/** 仪器参数 */
export const INSTR = {
  // 单位 A → G。水平线圈并联：表头读数 I 是两个线圈之和，每只走 I/2
  coilK: helmG(250, 0.2402) / 2,       // ≈ 4.68 G/A
  sweepK: solG(COIL.S.N, COIL.S.L, COIL.S.R),   // ≈ 9.32 G/A
  compK: helmG(100, 0.1530),           // ≈ 5.88 G/A

  earthH: 0.30,        // G —— 地磁水平分量（沿光轴）
  earthV: 0.41,        // G —— 地磁垂直分量（由 0.07 A 垂直场抵消）
  // ★ 教材 3(1) 特意说"排除了……扫场直流分量的影响"，3(2) 又说"排除了扫场和水平磁场的影响"：
  //   说明扫场绕组里确实带一点直流偏置。它随扫场方向一起翻号 ——
  //   所以表 1（只翻水平场）的差值 = B_h + B_s0，不能拿来当地磁；表 2（两个都翻）才行。
  sweepDC: 0.020,      // G
  focusBest: 62,       // 光路聚焦最佳位置（0~100）

  I0max: 0.60,         // A —— 水平场电流上限
  // ★ 扫场幅度不是越大越好：两条同位素线各被扫场拉宽 2k·B_sw，扫得太宽两组端点就交错，
  //   "⁸⁷Rb 的峰和谷都大于 ⁸⁵Rb 的峰和谷"这条教材规律会当场破掉。
  //   0.2 A 时的临界值只有 0.027 A（见 sweepSafeA），所以量程收到 0.06 A。
  //   默认 0.016 A 只到临界值的 6 成，两条线端点之间还剩 0.12 MHz 的空隙。
  sweepMax: 0.060,     // A —— 扫场电流上限
  sweepMin: 0.004,     // A —— 太小则三角波扫不过共振点
  sweepDefault: 0.016, // A —— 02/03 默认（≈0.149 G，约 3 倍线宽，凹陷仍窄）
  sweepPump: 0.040,    // A —— 01 方波要过零，得大于剩余地磁 0.32 G
  compMax: 0.12,       // A —— 垂直场电流范围 ±
  rfMin: 0.05,         // MHz
  rfMax: 2.9,          // MHz —— 水平场 0.6 A + 扫场 0.06 A 时 ⁸⁷Rb 峰顶约 2.30 MHz
  lineFWHM: 0.035,     // MHz —— 缓冲气体展宽

  sweepHz: 50,
  tauPump: 2.6,        // ms
  tauRelax: 26,        // ms
  bHalf: 0.22,         // G —— Hanle 半宽（横向场把极化打掉一半）
  tempOn: 45,          // ℃ —— 开始有明显铷蒸气压
  pumpGain: 0.42,
  polBest: 0,          // ° —— 偏振片的最佳角度（与 1/4 波片配成圆偏振）
};

/* ═══════════════════════════════════════════ 基础换算 */

/** 共振频率 / MHz（B 用 G） */
export const resFreq = (gF, B) => gF * CONST.MUB_H * Math.abs(B);

/** 共振场 / G（f 用 MHz） */
export const resField = (gF, f) => f / (gF * CONST.MUB_H);

/** 洛伦兹线型：x 处、半高半宽 hw */
export const lorentz = (x, hw) => 1 / (1 + (x / hw) ** 2);

/** 铷蒸气压的"有没有"（0~1） */
export function vaporActivity(T) {
  const t = (T - INSTR.tempOn) / 18;
  return 1 / (1 + Math.exp(-t));
}

/** 偏振片角度对抽运效率的影响：偏离最佳角越多，圆偏振越不纯 */
export const polFactor = (deg) => Math.cos((2 * (deg - INSTR.polBest) * Math.PI) / 180) ** 2;

/**
 * 由 g_F 反解核自旋 I（J = 1/2、g_J = 2）
 *   g_F = g_J[F(F+1)+J(J+1)−I(I+1)] / [2F(F+1)]
 */
export function nuclearSpinFrom(gF, F, gJ = 2, J = 0.5) {
  const FF = F * (F + 1);
  const II = J * (J + 1) + FF - (2 * FF * gF) / gJ;
  return (-1 + Math.sqrt(Math.max(0, 1 + 4 * II))) / 2;
}

/** 理论 g_F（给定 I、F） */
export function gFTheory(I, F, gJ = 2, J = 0.5) {
  return (gJ * (F * (F + 1) + J * (J + 1) - I * (I + 1))) / (2 * F * (F + 1));
}

/* ═══════════════════════════════════════════ 场 */

/**
 * 界面状态 → 实际作用在原子上的场
 * @param {{current:number, dir:number, sweep:number, sweepSign:number, compV:number}} s
 */
export function fieldsOf(s) {
  const B0 = (s.current || 0) * (s.dir ?? 1) * INSTR.coilK;       // 水平直流场（沿光轴 ±x）
  const sg = s.sweepSign ?? 1;
  const Bsw = (s.sweep || 0) * INSTR.sweepK * sg;                  // 扫场幅度（带方向）
  const Bs0 = INSTR.sweepDC * sg;                                  // 扫场直流分量（随方向翻号）
  const Bv = (s.compV || 0) * INSTR.compK;                         // 垂直场（沿 +y）
  const BvRes = INSTR.earthV - Bv;                                 // 剩余垂直场
  return {
    B0, Bsw, Bs0, Bv, BvRes,
    BhRes: INSTR.earthH,          // 水平分量**不补偿**（教材用它来测地磁）
    Bax: B0 + INSTR.earthH + Bs0, // 轴向总场（扫场中点）
  };
}

/** 横向剩余场造成的抽运效率（Hanle 型） */
export const hanle = (BvRes) => 1 / (1 + (BvRes / INSTR.bHalf) ** 2);

/** 温度 → 信号幅度 */
export const tempFactor = (T) => vaporActivity(T);

/**
 * 光路聚焦（教材 2 的最后一句"再仔细调节光路聚焦，使光抽运信号幅度最大"）
 * 偏离最佳位置越多，进池的光越散，信号越矮。
 */
export function focusFactor(v) {
  const d = ((v ?? INSTR.focusBest) - INSTR.focusBest) / 26;
  return Math.exp(-(d * d));
}

/** 地磁矢量合成 */
export const earthVector = (Bh, Bv) => {
  const B = Math.hypot(Bh, Bv);
  const incl = (Math.atan2(Bv, Bh) * 180) / Math.PI;
  return { B, incl };
};

/* ═══════════════════════════════════════════ 扫场波形 */

/**
 * 归一化扫场波形（-1 ~ +1）
 * @param {'square'|'triangle'|'sine'} kind
 * @param {number} phase 0~1
 */
export function sweepWave(kind, phase) {
  const p = phase - Math.floor(phase);
  if (kind === 'square') return p < 0.5 ? 1 : -1;
  if (kind === 'triangle') return p < 0.5 ? 4 * p - 1 : 3 - 4 * p;
  return Math.sin(2 * Math.PI * p);
}

/* ═══════════════════════════════════════════ 射频谱 */

/**
 * 某个同位素在当前扫场下"能被扫到"的频率区间 / MHz
 *   右端 = 凹陷压在三角波顶点（读波峰），左端 = 压在谷底（读波谷）。
 */
export function sweepWindow(iso, Bax, Bsw) {
  const k = iso.gF * CONST.MUB_H;
  const span = sweepSpan(Bax, Bsw);
  return { k, lo: k * span.lo, hi: k * span.hi };
}

/**
 * 射频谱：**纵轴 = 这个射频频率能在示波器上打出多深的凹陷**。
 *
 * ★ 原来是"固定 B = B_ax、扫频率"的洛伦兹线型 —— 那是另一种切片，和示波器
 *   （固定 f、扫场扫 B）对不上：拖动射频到"峰顶"频率时，洛伦兹线早已落到 0，
 *   而示波器上凹陷仍是满深度。现在改成同一个量：
 *
 *   · 扫场把 B 从 B_ax−B_sw 扫到 B_ax+B_sw，只要 f/k 落在这段区间里，
 *     扫场就一定会经过共振点 → 凹陷深度 = 满值（与 f 无关）；
 *   · 落在区间外 Δ 时，最接近共振点也还差 Δ，深度按洛伦兹衰减。
 *
 *   于是谱线成了"平顶 + 洛伦兹肩"：**平台左右两端就是峰顶 / 谷底读数点**，
 *   平台内深度处处相同（这正是"找最深"没用的原因）。
 *
 * @param {number} Bax / G
 * @param {{rfAmp?:number, sweep?:number}} o  sweep = 扫场幅度 / G（带符号）
 */
export function rfSpectrum(Bax, o = {}) {
  const amp = o.rfAmp ?? 1;
  const Bsw = o.sweep ?? 0;
  const n = 720;
  const hw = INSTR.lineFWHM / 2;
  const span = sweepSpan(Bax, Bsw);
  const f = new Float64Array(n);
  for (let i = 0; i < n; i++) f[i] = INSTR.rfMin + ((INSTR.rfMax - INSTR.rfMin) * i) / (n - 1);
  const curves = ISO.map((iso) => {
    const k = iso.gF * CONST.MUB_H;
    const w = amp * isoWeight(iso);
    const lo = k * span.lo, hi = k * span.hi;
    const depth = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const need = f[i] / k;                                    // 需要的 |B| / G
      const over = Math.max(0, need - span.hi, span.lo - need);  // 扫场够不着多少 G
      depth[i] = w * lorentz(over * k, hw);                      // G → MHz 后走线型
    }
    return { iso, k, lo, hi, w, depth };
  });
  const peaks = curves.map((c) => ({
    iso: c.iso, f: c.k * Math.abs(Bax), depth: c.w, lo: c.lo, hi: c.hi,
  }));
  return { f, curves, peaks, span };
}

/* ───────────────────────────────── 扫场把场扫到哪儿 ───────────────────────────────── */

/**
 * 扫场期间 |B| 能取到的区间。
 *
 * ★ 大调场法的核心：共振信号**不是**靠"调频率找最深"，而是靠"三角波把场扫过
 *   共振点"—— 凹陷出现在三角波上的**某个位置**，位置会随射频频率滑动。
 *   因此判断"扫到没扫到"只需看 |B| 的区间覆不覆盖 ν_rf/k。
 *
 * @param {number} Bax 扫场中点的轴向场 / G
 * @param {number} Bsw 扫场幅度（带符号）/ G
 */
export function sweepSpan(Bax, Bsw) {
  const bPeak = Bax + Bsw, bTrough = Bax - Bsw;
  const aPeak = Math.abs(bPeak), aTrough = Math.abs(bTrough);
  const crosses = bPeak * bTrough < 0;      // 场扫过零点：|B| 的区间从 0 起
  return {
    bPeak, bTrough, aPeak, aTrough, crosses,
    // ★ 带符号的区间（B_ax 反向时 bPeak < bTrough，求"这个 |B| 落在不在区间里"要用它）
    bLo: Math.min(bPeak, bTrough), bHi: Math.max(bPeak, bTrough),
    lo: crosses ? 0 : Math.min(aPeak, aTrough),
    hi: Math.max(aPeak, aTrough),
  };
}

/** 某个同位素"陷在波峰 / 波谷"时该读的频率 / MHz */
export function peakTroughFreq(iso, Bax, Bsw) {
  const k = iso.gF * CONST.MUB_H;
  return {
    peak: k * Math.abs(Bax + Bsw),      // 三角波顶点（w = +1）
    trough: k * Math.abs(Bax - Bsw),    // 三角波谷底（w = −1）
    center: k * Math.abs(Bax),
  };
}

/**
 * 四条端点（两条同位素各自的峰、谷）按频率排序
 *
 * ★ 教材 3(1)：三个场同向时，**⁸⁷Rb 的峰和谷都高于 ⁸⁵Rb 的峰和谷**（g_F 大、频率高）。
 *   但扫场把每条线拉宽 2k·B_sw，扫得够宽时 ⁸⁵Rb 的峰顶会越过 ⁸⁷Rb 的谷底 ——
 *   四条端点交错，这个规律就看不出来了。所以必须能判断"现在交错没交错"。
 *
 * @param {number} Bax / G
 * @param {number} Bsw 扫场幅度（带符号）/ G
 * @returns {{list:Array, hi:object, lo:object, gap:number, crossed:boolean}}
 *          list 按频率升序；gap = (⁸⁷Rb 最低端点) − (⁸⁵Rb 最高端点)，>0 才分离
 */
export function endpointOrder(Bax, Bsw) {
  const list = [];
  for (const iso of ISO) {
    const pt = peakTroughFreq(iso, Bax, Bsw);
    list.push({ iso, kind: 'trough', f: pt.trough }, { iso, kind: 'peak', f: pt.peak });
  }
  list.sort((a, b) => a.f - b.f);
  const hi = ISO[0], lo = ISO[1];        // ISO 按 g_F 降序：⁸⁷Rb / ⁸⁵Rb
  const hiF = list.filter((e) => e.iso.key === hi.key).map((e) => e.f);
  const loF = list.filter((e) => e.iso.key === lo.key).map((e) => e.f);
  const gap = Math.min(...hiF) - Math.max(...loF);
  return { list, hi, lo, gap, crossed: gap < 0 };
}

/**
 * 保持"⁸⁷Rb 的峰和谷都在 ⁸⁵Rb 右侧"所允许的最大扫场幅度 / G
 *
 *   条件 k₈₇(B_ax − B_sw) > k₈₅(B_ax + B_sw)
 *   ⇒ B_sw < (g₈₇ − g₈₅)/(g₈₇ + g₈₅) · B_ax = B_ax / 5
 *
 * ★ 与电流成正比：0.2 A（B_ax ≈ 1.26 G）时只有 0.251 G = 0.027 A。
 */
export function sweepSafeB(Bax) {
  const [hi, lo] = ISO;
  return ((hi.gF - lo.gF) / (hi.gF + lo.gF)) * Math.abs(Bax);
}

/** 同上，换算成扫场电流 / A */
export const sweepSafeA = (Bax) => sweepSafeB(Bax) / INSTR.sweepK;

/**
 * 射频频率落在扫场范围内的哪儿
 *
 * ★ 容差按**一个线宽对应的场宽**给（0.035 MHz / k ≈ 0.05 G 量级），
 *   否则拖到峰顶差 0.001 MHz 就被判成"扫不到"，凹陷会在边界上跳变。
 *
 * ★ 位置必须由**带符号的 B 反解**得到：|B| = f/k 有两个解（±），三角波从
 *   B_ax−B_sw 走到 B_ax+B_sw。水平场反向（B_ax < 0）时 |B| 是随三角波**下降**
 *   的，若还按"频率从小到大 = 谷→峰"归一，峰顶与谷底就会整个对调 —— 面板
 *   会说"峰顶 ✓"而示波器上凹陷明明趴在谷底。
 *
 * @param {number} fRF
 * @param {number} Bax
 * @param {{sweep?:number, rfAmp?:number, iso?:string|object}} o
 *   sweep = 扫场幅度 / G（带符号）；iso 指定只算那一条（03 记录时用）
 */
export function dipAt(fRF, Bax, o = {}) {
  const amp = o.rfAmp ?? 1;
  const Bsw = o.sweep ?? 0;
  const span = sweepSpan(Bax, Bsw);
  const only = typeof o.iso === 'string' ? ISO.find((i) => i.key === o.iso) : o.iso || null;
  const list = only ? [only] : ISO;
  const hits = [];
  const clamp01 = (v) => Math.min(1, Math.max(0, v));
  for (const iso of list) {
    const k = iso.gF * CONST.MUB_H;
    const need = Math.abs(fRF) / k;              // 需要的 |B|
    const tol = (INSTR.lineFWHM / 2) / k;        // 半个线宽对应的场
    // B = ±need，留下真正落在三角波区间里的那个（两个都落 = 场跨零，一周期出现两个凹陷）
    const bs = [];
    for (const sgn of [1, -1]) {
      const B = sgn * need;
      if (B >= span.bLo - tol && B <= span.bHi + tol) bs.push(B);
    }
    if (!bs.length) continue;                    // 三角波扫不到 → 无凹陷
    const w = isoWeight(iso);
    const pt = peakTroughFreq(iso, Bax, Bsw);
    // 三角波位置：B = B_ax + B_sw·w，w = +1 是顶点，−1 是谷底
    const posOf = (B) => (Math.abs(Bsw) > 1e-9 ? clamp01(((B - Bax) / Bsw) * 0.5 + 0.5) : 0.5);
    const posList = bs.map(posOf).sort((a, b) => a - b);
    const pos = posList[0];
    hits.push({
      iso, v: w, pos, posList,
      near: pos >= 0.55 ? 'peak' : pos <= 0.45 ? 'trough' : 'mid',
      pt, edge: Math.min(Math.abs(fRF - pt.peak), Math.abs(fRF - pt.trough)),
    });
  }
  let best = null;
  for (const h of hits) if (!best || h.v > best.v) best = h;
  return {
    depth: best ? amp * best.v : 0,
    best: best?.iso ?? null,
    bestDepth: best ? amp * best.v : 0,
    pos: best?.pos ?? 0,
    near: best?.near ?? null,
    edge: best?.edge ?? Infinity,
    pt: best?.pt ?? null,
    visible: hits.length > 0,
    hits,
    span,
    f0: best ? resFreq(best.iso.gF, Bax) : 0,
  };
}

/* ═══════════════════════════════════════════ 示波器轨迹 */

/**
 * 一帧（2 个扫场周期）的光电流轨迹 + 扫场波形
 *
 * 方波：场在两个电平之间跳，过零瞬间极化塌陷 → 抽运信号呈"平线 + 跳变尖峰"；
 * 三角波：场线性升降，共振点被扫过 → 光电流上出现**窄凹陷**，凹陷在三角波上
 *         的位置随射频频率滑动（这就是"读波峰/波谷"的依据）。
 *
 * ★ 线宽只有 0.035 MHz（≈0.025 G），比 0.28 G 的扫场幅度窄一个量级，
 *   所以凹陷必须是"平基线上的窄槽"，不能是随场起伏的整条曲线。
 */
export function pumpTrace(s, o = {}) {
  const periods = o.periods ?? 2;
  const n = o.n ?? 1200;
  const dur = periods / INSTR.sweepHz;         // s
  const dt = (dur / n) * 1000;                 // ms
  const F = fieldsOf(s);
  const kind = s.wave || 'square';
  const eta = hanle(F.BvRes) * polFactor(s.polAngle ?? 0) * focusFactor(s.focus);
  const tF = tempFactor(s.temp ?? 55);
  const lamp = s.lampOn ? 1 : 0;
  const rfAmp = s.rfOn ? (s.rfAmp ?? 1) : 0;
  const hw = INSTR.lineFWHM / 2;
  const polMax = lamp * tF * eta;
  // 场越大，塞曼分裂越开、抽运越彻底。方波的两个电平 |B| 差得多 → 两个台阶高度不同，
  // 扫场换向后台阶高低互换 —— 01 里那条"换向后波形"的虚线才有信息量。
  // 三角波 |B| ≈ 1 G，tanh 早已饱和，所以基线是平的，只剩窄凹陷。
  const Bsat = Math.max(0.03, 0.45 * Math.abs(F.Bsw) + 0.06);

  const t = new Float64Array(n + 1);
  const sig = new Float64Array(n + 1);
  const sw = new Float64Array(n + 1);
  // ★ 从 t = 0 那一刻的稳态起步，否则第一帧会带一段"极化往下掉"的假斜坡
  const b0 = F.Bax - F.Bsw;
  let P = polMax * (0.75 + 0.25 * Math.tanh(Math.abs(b0) / Bsat));
  let prevSign = 0;
  let flash = 0;

  for (let i = 0; i <= n; i++) {
    const tt = (i / n) * dur;
    const phase = (tt * INSTR.sweepHz) % 1;
    const w = sweepWave(kind, phase);
    const B = F.Bax + F.Bsw * w;

    // 射频共振：把原子从抽运态打走 → 稳态极化下降、弛豫加快
    let R = 0;
    if (rfAmp > 0) {
      for (const iso of ISO) {
        R += isoWeight(iso) * lorentz(s.rf - resFreq(iso.gF, B), hw);
      }
      R *= rfAmp * 3.0;
    }

    const sat = Math.tanh(Math.abs(B) / Bsat);
    // ★ 极化稳态对共振吸收是**近似线性**的：吸收多少就少多少，不该用 1/(1+7R)
    //   这种饱和放大 —— 那会把洛伦兹的尾巴一起放大 7 倍，凹陷在三角波上宽成半个周期
    //   （实测宽了 3 倍）。系数取到共振中心 ≈0.86 深度，凹陷宽度就回到线宽量级。
    const pSteady = polMax * (0.75 + 0.25 * sat) * Math.max(0.08, 1 - 0.62 * R);
    const rate = 1 / INSTR.tauPump + 55 * R;    // 1/ms
    P += (pSteady - P) * Math.min(1, dt * rate);

    // ★ 方波扫场：场在瞬间翻到另一侧，原子的量化轴跟着掉头，原来的极化变成
    //   "反向"状态，要重新抽运 —— 这一步让 |P| 短暂塌陷，示波器上就是过零处的尖峰。
    //   （三角波是连续过零，|B| 平滑经过 0，不会触发。）
    const sg = Math.sign(B);
    if (prevSign !== 0 && sg !== 0 && sg !== prevSign) { P *= 0.12; flash = 1; }
    if (sg !== 0) prevSign = sg;
    flash *= Math.exp(-dt / 1.1);               // 1.1 ms 的瞬态

    const pRel = polMax > 1e-9 ? Math.min(1, Math.abs(P) / polMax) : 0;
    const absorb = 0.05 * (1 - pRel) + 0.55 * flash;
    const I = lamp * tF * (0.55 + INSTR.pumpGain * Math.abs(P)) * (1 - absorb);

    t[i] = tt * 1000;
    sw[i] = w;
    sig[i] = I;
  }

  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i <= n; i++) { if (sig[i] < lo) lo = sig[i]; if (sig[i] > hi) hi = sig[i]; }
  const amp = hi - lo;

  const minima = [];
  const q = Math.floor(n / periods);           // 每个扫场周期的采样点数
  for (const [a, b] of [[0, q], [q, 2 * q]]) {
    let mi = a, mv = Infinity;
    for (let i = a; i <= b; i++) if (sig[i] < mv) { mv = sig[i]; mi = i; }
    minima.push(mi);
  }
  const d1 = hi - sig[minima[0]];
  const d2 = hi - sig[minima[1]];
  const asym = amp > 1e-6 ? Math.abs(d1 - d2) / (0.5 * (d1 + d2) + 1e-9) : 0;
  const gap = Math.abs(t[minima[1]] - t[minima[0]]);
  const skew = Math.abs(gap - 10) / 10;

  return {
    t: Array.from(t), sig: Array.from(sig), sw: Array.from(sw), amp, asym, skew,
    minima, lo, hi, depth1: d1, depth2: d2,
  };
}

/**
 * 正反两个扫场方向的波形差（换向 = 平移半周期；只有波形不对称时才不重合）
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

/* ═══════════════════════════════════════════ 正反场配对法（教材 6-1 ~ 6-3） */

/**
 * 教材 (6-1)(6-2)：由正反场两频率求 g_F
 *   g_F = (ν₊ + ν₋) / (2·B_H·μ_B/h)
 */
export const gFFromPair = (fPlus, fMinus, BH) => (fPlus + fMinus) / (2 * BH * CONST.MUB_H);

/**
 * 教材 (6-3)：由正反场两频率求地磁水平分量
 *   B_e = (ν₊ − ν₋) / (2·k)，k = g_F·μ_B/h
 */
export const earthHFromPair = (fPlus, fMinus, gF) => Math.abs(fPlus - fMinus) / (2 * gF * CONST.MUB_H);

/** 一对正反场读数 → k、g_F、B_e（通用版，便于单测） */
export function paired(p) {
  const Bc = Math.abs(p.I) * (p.coilK ?? INSTR.coilK);
  const sum = p.fPlus + p.fMinus;
  const diff = Math.abs(p.fPlus - p.fMinus);
  const k = Bc > 0 ? sum / (2 * Bc) : 0;
  return { Bc, sum, diff, k, gF: k / CONST.MUB_H, Be: k > 0 ? diff / (2 * k) : 0, ok: Bc > 0 && k > 0 };
}

/** 一组数的平均与标准差 */
export function meanOf(list) {
  const xs = list.filter((v) => Number.isFinite(v));
  if (!xs.length) return { mean: 0, sd: 0, n: 0 };
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const varr = xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length;
  return { mean, sd: Math.sqrt(varr), n: xs.length };
}

/** 最小二乘直线 y = a + b x */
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
  const ssRes = ssTot - slope * (sxy - (sx * sy) / n);
  const r2 = ssTot <= 1e-12 ? 1 : Math.max(0, Math.min(1, 1 - Math.max(0, ssRes) / ssTot));
  return { slope, intercept, r2, n };
}

export const gFFromSlope = (slope) => slope / CONST.MUB_H;

export const lineWidthAt = (T) => INSTR.lineFWHM * (1 + Math.max(0, T - 50) / 260);
