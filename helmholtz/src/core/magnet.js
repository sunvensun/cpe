/**
 * 亥姆霍兹线圈磁场 —— 纯函数物理引擎（不碰 DOM，可直接用 node 单独验证）
 * ══════════════════════════════════════════════════════════════════════════
 * 装置：两个完全相同的圆形线圈（半径 R = 10 cm、各 N = 500 匝）同轴放置，
 * 间距正好等于半径 R（这就是"亥姆霍兹条件"），通以同向电流 I（0 ~ 500 mA）。
 *
 * 单个线圈（圆心在 x = x_c、轴线上任意点 x）：
 *
 *     B₁(x) = μ₀ N I R² / [ 2 (R² + (x − x_c)²)^{3/2} ]
 *
 * 亥姆霍兹对（两线圈位于 x = ±R/2）叠加：
 *
 *     B(x) = μ₀ N I R² / 2 · [ (R² + (x − R/2)²)^{−3/2} + (R² + (x + R/2)²)^{−3/2} ]
 *
 * 把 x = 0 代进去，两个根号项相等，得到**中心场**：
 *
 *     B(0) = (4/5)^{3/2} · μ₀ N I / R = 0.715542 · μ₀ N I / R
 *
 * 为什么偏偏要"间距 = 半径"？把 B(x) 在 x = 0 处做泰勒展开：
 *     一次项（正比于 B′）与三次项都因对称性自动为零，
 *     二次项在间距 = R 时**恰好也等于零** —— 于是
 *
 *     B(x)/B(0) = 1 − (144/125)(x/R)⁴ + …      四次项才是第一项修正
 *
 * 这就是亥姆霍兹线圈最宝贵的性质：中心附近一大片区域内磁场几乎是常数。
 * 均匀区范围（|ΔB|/B₀ ≤ η）由 uniformRange() 数值求解，与电流无关。
 *
 * ── 接线方式（wiring）────────────────────────────────────────────────────
 * 真实实验里恒流源可以只给**一个**线圈供电，用来对照单线圈有多不均匀：
 *
 *   'helmholtz'  两线圈串联、同向 → 中心在几何中心 x = 0，B₀ = 0.715542 μ₀NI/R
 *   'left'       只给 x = −R/2 的线圈 → 中心搬到 x = −R/2，B₀ = 0.5 μ₀NI/R
 *   'right'      只给 x = +R/2 的线圈 → 中心搬到 x = +R/2，B₀ = 0.5 μ₀NI/R
 *
 * 注意"中心"随接线方式搬家：后面所有以中心为参考的量（中心场、均匀区、
 * 非均匀度）都通过 centerXOf() 取参考点，不能一律当成 x = 0。
 * 所有对外接口都接受 wiring 参数，缺省 'helmholtz' 即原来的行为。
 * ══════════════════════════════════════════════════════════════════════════
 */

// ═══════════════════════════════════════════ 器材参数（全部 SI）
export const MU0 = 4 * Math.PI * 1e-7;   // 真空磁导率 1.2566371e-6 N/A²
export const N_TURNS = 500;              // 每个线圈的匝数
export const COIL_R = 0.10;              // 线圈半径 / m
export const COIL_GAP = COIL_R;          // 亥姆霍兹条件：两线圈间距 = 半径 / m
export const HALF_GAP = COIL_GAP / 2;    // 两线圈所在的 x 坐标 ±R/2

/** 中心场系数 (4/5)^{3/2} = 0.7155421… */
export const CENTER_FACTOR = Math.pow(4 / 5, 3 / 2);

// ── 励磁电流
export const I_MIN = 0;
export const I_MAX = 0.5;                // A（界面按 mA 显示）
export const I_STEP = 1e-3;              // 1 mA
export const I_DEFAULT = 0.300;          // 默认 300 mA

// ── 探头位置（沿轴线，中心为原点）
export const X_MIN = -0.15;              // m
export const X_MAX = 0.15;
export const X_STEP = 0.5e-3;            // 滑杆步进 0.5 mm
export const X_READ = 0.1e-3;            // 网格板刻度的读数分辨力 0.1 mm

// ── 特斯拉计
export const B_RES = 1e-6;               // 显示分辨力 1 μT

// ── 自动测量的采点方案
export const N_RECORDS_BI = 10;          // 实验 01：50 ~ 500 mA，每 50 mA 一点
export const BI_STEP = 0.05;             // A
export const N_RECORDS_BX = 13;          // 实验 02：−60 ~ +60 mm，每 10 mm 一点
export const BX_STEP = 10e-3;            // m
export const BX_HALF_SPAN = 60e-3;       // 中心区加密到 ±60 mm（= ±0.6R）

// ═══════════════════════════════════════════ 小工具
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const quantize = (v, step) => Math.round(v / step) * step;
export const TAU = Math.PI * 2;
/** 相对误差 / % */
export const relErrorPct = (meas, ref) => (ref === 0 ? NaN : ((meas - ref) / ref) * 100);

// ═══════════════════════════════════════════ 轴线上磁场
/**
 * 单个圆形线圈在轴线上产生的磁感应强度 / T
 * @param {number} x   轴线上某点的位置 / m
 * @param {object} o   { I, xc, R, N }
 */
export function coilField(x, { I = I_DEFAULT, xc = 0, R = COIL_R, N = N_TURNS } = {}) {
  const dx = x - xc;
  return (MU0 * N * I * R * R) / (2 * Math.pow(R * R + dx * dx, 1.5));
}

/** 亥姆霍兹线圈对（间距可调，默认 = R）轴线上的磁场 / T */
export function helmholtzField(x, {
  I = I_DEFAULT, R = COIL_R, N = N_TURNS, gap = COIL_GAP,
} = {}) {
  const h = gap / 2;
  const k = (MU0 * N * I * R * R) / 2;
  const f = (d) => Math.pow(R * R + d * d, -1.5);
  return k * (f(x - h) + f(x + h));
}

/** 中心磁感应强度（理论）/ T */
export function centerField({ I = I_DEFAULT, R = COIL_R, N = N_TURNS } = {}) {
  return (CENTER_FACTOR * MU0 * N * I) / R;
}

/** 中心磁场的理论斜率 dB/dI / (T/A) —— 实验 01 拟合斜率的理论值 */
export function centerSlope({ R = COIL_R, N = N_TURNS } = {}) {
  return (CENTER_FACTOR * MU0 * N) / R;
}

// ═══════════════════════════════════════════ 接线方式
/** 三种接线：两线圈串联 / 只给左线圈 / 只给右线圈 */
export const WIRING = { PAIR: 'helmholtz', LEFT: 'left', RIGHT: 'right' };
export const WIRING_LIST = [WIRING.PAIR, WIRING.LEFT, WIRING.RIGHT];
/** 界面上的中文名 */
export const WIRING_LABEL = {
  helmholtz: '亥姆霍兹对（串联）',
  left: '仅线圈 1',
  right: '仅线圈 2',
};
/** 是否是单线圈接线 */
export const isSingleWiring = (w) => w === WIRING.LEFT || w === WIRING.RIGHT;

/**
 * 参与通电的线圈圆心 x 坐标列表 / m
 * @returns {number[]}
 */
export function activeCoilCenters(wiring = WIRING.PAIR, { gap = COIL_GAP } = {}) {
  const h = gap / 2;
  if (wiring === WIRING.LEFT) return [-h];
  if (wiring === WIRING.RIGHT) return [h];
  return [-h, h];
}

/**
 * 该接线方式下"中心"所在的 x 坐标 / m。
 * 亥姆霍兹对 → 几何中心 0；单线圈 → 被供电那个线圈自己的圆心 ±R/2。
 */
export function centerXOf(wiring = WIRING.PAIR, { gap = COIL_GAP } = {}) {
  if (wiring === WIRING.LEFT) return -gap / 2;
  if (wiring === WIRING.RIGHT) return gap / 2;
  return 0;
}

/**
 * 按接线方式给出轴线上某点的磁感应强度 / T。
 * wiring = 'helmholtz' 时退化为原来的 helmholtzField()。
 */
export function pairField(x, {
  I = I_DEFAULT, R = COIL_R, N = N_TURNS, gap = COIL_GAP, wiring = WIRING.PAIR,
} = {}) {
  let b = 0;
  for (const xc of activeCoilCenters(wiring, { gap })) b += coilField(x, { I, xc, R, N });
  return b;
}

/**
 * 按接线方式给出 (x, ρ) 处的磁场矢量 / T —— 磁感线追踪用。
 * wiring = 'helmholtz' 时退化为原来的 helmholtzVector()。
 */
export function pairVector(x, rho, {
  I = 1, R = COIL_R, N = N_TURNS, gap = COIL_GAP, wiring = WIRING.PAIR, nSeg = 96,
} = {}) {
  let bx = 0, brho = 0;
  for (const xc of activeCoilCenters(wiring, { gap })) {
    const v = ringField(x, rho, { I, xc, R, N, nSeg });
    bx += v.bx; brho += v.brho;
  }
  return { bx, brho };
}

/** 该接线方式下**中心点**（不是几何中心！）的磁感应强度 / T */
export function centerFieldOf(wiring = WIRING.PAIR, {
  I = I_DEFAULT, R = COIL_R, N = N_TURNS, gap = COIL_GAP,
} = {}) {
  return pairField(centerXOf(wiring, { gap }), { I, R, N, gap, wiring });
}

/**
 * 该接线方式下中心磁场的斜率 dB/dI / (T/A)。
 * B ∝ I，所以取 I = 1 A 的中心场就是斜率。
 * 亥姆霍兹 0.715542 μ₀N/R = 4.4959 μT/mA；单线圈 0.5 μ₀N/R = 3.1416 μT/mA。
 */
export function centerSlopeOf(wiring = WIRING.PAIR, { R = COIL_R, N = N_TURNS, gap = COIL_GAP } = {}) {
  return centerFieldOf(wiring, { I: 1, R, N, gap });
}

/** 中心场相对基准的倍数：亥姆霍兹对 / 单线圈 = 1.431084 */
export function pairToSingleRatio() {
  return centerSlopeOf(WIRING.PAIR) / centerSlopeOf(WIRING.LEFT);
}

/**
 * 非均匀度 η(x) = |B(x) − B(中心)| / B(中心)。
 * 参考点随接线方式走（单线圈时是线圈自己的圆心，不是几何中心）；与电流无关。
 * @param {number} x  相对**几何中心**的位置 / m
 */
export function nonUniformity(x, {
  R = COIL_R, N = N_TURNS, gap = COIL_GAP, wiring = WIRING.PAIR,
} = {}) {
  const o = { I: 1, R, N, gap, wiring };
  const b0 = centerFieldOf(wiring, o);
  return Math.abs(pairField(x, o) - b0) / b0;
}

/**
 * 求均匀区**半宽**（相对该接线方式的中心）：|ΔB|/B₀ ≤ η 的最大偏移 / m。
 * 与电流无关（B ∝ I），故内部取 I = 1 做二分。
 * 亥姆霍兹 η=1% → 31.375 mm；单线圈 η=1% → 仅 8.196 mm。
 */
export function uniformRange(eta = 0.01, {
  R = COIL_R, N = N_TURNS, gap = COIL_GAP, wiring = WIRING.PAIR,
} = {}) {
  const opts = { R, N, gap, wiring };
  const xc = centerXOf(wiring, { gap });
  const f = (u) => nonUniformity(xc + u, opts) - eta;
  let lo = 0, hi = R;
  let guard = 0;
  while (f(hi) < 0 && guard++ < 40) hi *= 1.5;
  for (let i = 0; i < 80; i++) {
    const m = (lo + hi) / 2;
    if (f(m) < 0) lo = m; else hi = m;
  }
  return (lo + hi) / 2;
}

/**
 * 圆环电流（半径 R、圆心在 xc、N 匝）在轴对称平面内一点 (x, ρ) 的磁场。
 *
 * 由 Biot–Savart 定律沿整圈积分，加轴对称性（B_φ ≡ 0）化简为两个标量积分：
 *
 *     B_x  = (μ₀NI a / 4π) · ∮ (a − ρ sinφ) / D³ dφ
 *     B_ρ  = (μ₀NI a / 4π) · (x − xc) · ∮ sinφ / D³ dφ
 *     D²   = (x − xc)² + a² + ρ² − 2aρ sinφ
 *
 * 注意径向分量那一项是 **sinφ** 而不是 cosφ：D² 关于 φ = π/2 对称，
 * 而 cosφ 关于 φ = π/2 反对称，所以 ∮cosφ/D³ dφ ≡ 0 恒成立（它对应 B_y ≡ 0 的对称性）。
 * 早期写成 cosφ 时，ρ ≠ 0 处径向分量会被算成 0，磁感线退化成一条直线。
 *
 * 用于画磁感线（沿场方向做流线追踪），不是测量模型本身 ——
 * 轴线上那条路径由 helmholtzField() 负责，两者在 ρ = 0 处一致。
 *
 * @returns {{bx:number, brho:number}} 单位 T
 */
export function ringField(x, rho, {
  I = 1, xc = 0, R = COIL_R, N = N_TURNS, nSeg = 96,
} = {}) {
  const a = R;
  const dx = x - xc;
  const k = (MU0 * N * I * a) / (4 * Math.PI);
  let sx = 0, sr = 0;
  for (let i = 0; i < nSeg; i++) {
    const phi = ((i + 0.5) / nSeg) * TAU;
    const s = Math.sin(phi);
    const D2 = dx * dx + a * a + rho * rho - 2 * a * rho * s;
    const inv = 1 / (D2 * Math.sqrt(D2));        // D^{−3}
    sx += (a - rho * s) * inv;
    sr += s * inv;
  }
  const dphi = TAU / nSeg;
  return { bx: k * sx * dphi, brho: k * dx * sr * dphi };
}

/** 亥姆霍兹对在轴对称平面内一点的磁场（两线圈叠加）/ T —— pairVector 的 'helmholtz' 特例 */
export function helmholtzVector(x, rho, { I = 1, R = COIL_R, N = N_TURNS, gap = COIL_GAP } = {}) {
  return pairVector(x, rho, { I, R, N, gap, wiring: WIRING.PAIR });
}

// ═══════════════════════════════════════════ 读数量化
/** 特斯拉计屏上的那个数（量化到 1 μT） / T */
export function displayedB(B) {
  return quantize(B, B_RES);
}
/** 屏上的字符串（mT，4 位小数 = 0.1 μT） */
export function fmtB(B) {
  return (displayedB(B) * 1e3).toFixed(4);
}

// ═══════════════════════════════════════════ 线性拟合
/**
 * 最小二乘直线拟合 y = a·x + b
 * 除了斜率/截距/r²，还给出斜率的标准偏差 s_a —— 不确定度要用它。
 */
export function linearFit(xs, ys) {
  const n = xs.length;
  if (n < 2) return null;
  let sx = 0, sy = 0;
  for (let i = 0; i < n; i++) { sx += xs[i]; sy += ys[i]; }
  const mx = sx / n, my = sy / n;
  let sxx = 0, sxy = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx, dy = ys[i] - my;
    sxx += dx * dx; sxy += dx * dy; syy += dy * dy;
  }
  if (sxx === 0) return null;
  const a = sxy / sxx;
  const b = my - a * mx;
  const r2 = syy === 0 ? 1 : (sxy * sxy) / (sxx * syy);
  const resid = ys.map((y, i) => y - (a * xs[i] + b));
  const s2 = resid.reduce((s, v) => s + v * v, 0) / Math.max(1, n - 2);
  const sa = Math.sqrt(s2 / sxx);
  return { a, b, r2, sa, resid, n, mx, my };
}

// ═══════════════════════════════════════════ 实验 01 · B–I 数据处理
/**
 * @param {Array<{I:number, B:number}>} records  I 单位 A、B 单位 T
 * @param {object} o  { wiring, R, N, gap }
 * @returns {null|object}
 */
export function analyzeBI(records, {
  wiring = WIRING.PAIR, R = COIL_R, N = N_TURNS, gap = COIL_GAP,
} = {}) {
  if (!records || records.length < 4) return null;
  const Is = records.map((r) => r.I);
  const Bs = records.map((r) => r.B);
  const fit = linearFit(Is, Bs);
  if (!fit) return null;

  const aTh = centerSlopeOf(wiring, { R, N, gap });          // T/A
  // 斜率 a = B₀/I = κ·μ₀N/R，κ 是无量纲几何因子：
  //   亥姆霍兹对 κ = (4/5)^{3/2} = 0.715542，单线圈 κ = 0.5
  // 于是 μ₀ = a·R / (κ·N)
  const kappa = aTh / ((MU0 * N) / R);
  const mu0Exp = (fit.a * R) / (kappa * N);
  const uMu0 = (fit.sa * R) / (kappa * N);
  return {
    n: records.length,
    wiring,
    kappa,
    fit,
    aTheory: aTh,                                  // T/A
    relPct: relErrorPct(fit.a, aTh),               // 斜率相对偏差 / %
    mu0Exp,
    uMu0,
    mu0RelPct: relErrorPct(mu0Exp, MU0),
  };
}

// ═══════════════════════════════════════════ 实验 02 · B–x 数据处理
/**
 * @param {Array<{x:number, B:number}>} records  x 单位 m（相对几何中心）、B 单位 T
 * @param {object} o  { I, eta, wiring, R, N, gap }
 *
 * 全部"偏移量"都相对**该接线方式的中心**（亥姆霍兹 → 0，单线圈 → ±R/2）：
 * 换了接线，中心就搬家，均匀区的判据必须跟着搬，否则数字全是错的。
 */
export function analyzeBX(records, {
  I = I_DEFAULT, eta = 0.01, wiring = WIRING.PAIR,
  R = COIL_R, N = N_TURNS, gap = COIL_GAP,
} = {}) {
  if (!records || records.length < 5) return null;
  const cfg = { I, R, N, gap };
  const pts = [...records].sort((p, q) => p.x - q.x);

  const xc = centerXOf(wiring, { gap });
  // 中心实测值：取离中心最近的那个记录点
  let c = pts[0];
  for (const p of pts) if (Math.abs(p.x - xc) < Math.abs(c.x - xc)) c = p;
  const b0 = c.B;

  // 均匀区：把测点按"离中心的距离"重排，找出 |ΔB|/B₀ ≤ η 的最大偏移，
  // 再由跨越 η 的那一对相邻点**线性内插**出边界
  const marks = pts
    .map((p) => ({ off: Math.abs(p.x - xc), B: p.B }))
    .sort((a, b) => a.off - b.off);
  const dev = (m) => Math.abs(m.B - b0) / b0;
  let xUni = 0, xUniLo = null, xUniHi = null;
  for (let i = 1; i < marks.length; i++) {
    const p = marks[i], q = marks[i - 1];
    if (dev(p) <= eta) { xUni = p.off; continue; }
    const d0 = dev(q), d1 = dev(p);
    if (d1 > d0) {
      const t = (eta - d0) / (d1 - d0);
      xUniLo = q.off;
      xUniHi = p.off;
      xUni = q.off + t * (p.off - q.off);
    }
    break;
  }

  const b0Th = centerFieldOf(wiring, cfg);
  // 逐点与理论值比较
  const devTh = pts.map((p) => {
    const th = pairField(p.x, { ...cfg, wiring });
    return { x: p.x, B: p.B, th, pct: (p.B - th) / th * 100 };
  });
  const maxDevPct = Math.max(...devTh.map((d) => Math.abs(d.pct)));

  // ── 对照配置：另一种接线，用同一个电流
  //    亥姆霍兹 → 对照"单线圈"（置于几何中心，即原来 coilField 的口径）
  //    单线圈   → 对照"亥姆霍兹对"
  const isPair = wiring === WIRING.PAIR;
  const ctr = isPair
    ? {
      wiring: WIRING.LEFT,
      label: '单个线圈',
      at: 0,
      field: (x) => coilField(x, { I, xc: 0, R, N }),
    }
    : {
      wiring: WIRING.PAIR,
      label: '亥姆霍兹对',
      at: 0,
      field: (x) => pairField(x, { ...cfg, wiring: WIRING.PAIR }),
    };
  const cB0 = ctr.field(ctr.at);
  const cDevPct = (x) => (Math.abs(ctr.field(x) - cB0) / cB0) * 100;
  // 对照配置下"最近的那个测点"相对它自己中心的偏移 —— 用于说清
  // "它连最近的一个点都已经超出 η"（单线圈常见），而不是干巴巴一个 0
  let xNear = Infinity;
  for (const p of pts) {
    const off = Math.abs(p.x - ctr.at);
    if (off > 1e-12 && off < xNear) xNear = off;
  }
  if (!Number.isFinite(xNear)) xNear = 0;

  return {
    n: pts.length,
    pts,
    wiring,
    centerX: xc,
    b0,
    b0Theory: b0Th,
    relPct: relErrorPct(b0, b0Th),
    eta,
    xUni, xUniLo, xUniHi,
    xUniTheory: uniformRange(eta, { R, N, gap, wiring }),
    devTh,
    maxDevPct,
    counter: {
      wiring: ctr.wiring,
      label: ctr.label,
      b0: cB0,
      xUni: uniformRange(eta, { R, N, gap, wiring: ctr.wiring }),
      xNear,
      devNearPct: cDevPct(ctr.at + xNear),
    },
  };
}

/** 逐差法不适用（B–x 不是线性、B–I 不需要），此处不提供 —— 见 README 说明 */
