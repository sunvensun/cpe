/**
 * 太阳能电池特性实验（教材 4.21）—— 物理模型
 *
 * 一、单二极管模型（含串联电阻 Rs 与并联漏阻 Rsh）
 *
 *   I = I_ph − I0 · [ exp( (V + I·Rs) / (n·V_T) ) − 1 ] − (V + I·Rs) / Rsh
 *   V_T = k T / q
 *
 *   I_ph  —— 光生电流，正比于入射光功率：I_ph = S · P_in
 *   I0   —— 反向饱和电流，由「标称光强下的开路电压」定标：
 *           I0 = I_ph,ref / ( exp(V_oc,ref / (n·V_T)) − 1 )
 *
 *   这样只要给定「标称光强 I_ref 下的 I_sc、V_oc」，整条 I–V 曲线就唯一确定了；
 *   光强变化时 I_ph 按线性缩放，V_oc 自然按 ln 变化 —— 正是教材图 4-89 的结论。
 *
 * 二、填充因子与转换效率（教材 (4-140)(4-141)）
 *
 *   F·F = P_max / (V_oc · I_sc)
 *   η_s = P_max / P_in,     P_in = I · S1     （S1 = 电池板受光面积）
 *
 * 三、光强从哪里来
 *
 *   光源是碘钨灯，看作**点光源**：I = I0 · (d0/d)² （平方反比）
 *   再乘两个修正：
 *     · 余弦修正   cosθ（电池板法线与光轴夹角）
 *     · 距离修正   (1 + (d/d0)²)^(−1/2)  —— 距灯泡越远，落在电池板上的光斑越散、
 *                  实际接收到的比例越低；近距离时衰减被放大，课堂上能看出「近处更亮」
 *   最终数字由「光强探头」实测给出，学生不做这条公式的推导。
 *
 * 四、测量仪器
 *
 *   · 电流表 0~200 mA / 0~2 mA 两档，3½ 位
 *   · 电压表 0~20 V / 0~2 V 两档，3½ 位
 *   · 光强表 0~2000 W/m² / 0~200 W/m² 两档
 *   读数带 ±(0.5 % 读数 + 末位 1 字) 的量化噪声，不会出现「完美曲线」。
 */

const K_B = 1.380649e-23;
const Q_E = 1.602176634e-19;

/** 热电压 V_T = kT/q，取 25 ℃ */
export const VT = (K_B * 298.15) / Q_E;

/**
 * 三种电池的参数。
 *   IscRef / VocRef：光强 = I_ref 时的短路电流、开路电压（由单二极管模型算出来的实测值）
 *   n / Rs / Rsh  ：理想因子、串联电阻 Ω、并联漏阻 Ω
 *   area          ：受光面积 m²（教材 50 mm × 50 mm）
 *   dark          ：暗特性用到的反向饱和电流倍数（不同工艺差一个量级很正常）
 */
export const CELLS = {
  mono: {
    key: 'mono',
    name: '单晶硅',
    full: '单晶硅太阳能电池',
    color: 0x27396b,
    frame: 0x9aa5ad,
    IscRef: 0.960,       // 0.96 A @ 1000 W/m²（50×50 mm 硅片、效率 ~18 % 应有这个量级）
    VocRef: 0.600,
    n: 1.10,
    Rs: 0.025,           // 串联电阻（接触 + 引线）→ FF ≈ 0.78，Rmp ≈ 0.55 Ω
    Rsh: 300,
    area: 0.050 * 0.050,
    eff: 0.185,          // 标称效率（用来反推光强的量级，不直接参与计算）
    note: '效率最高、工艺最成熟，实验室可达 24.7 %，量产 15 %',
  },
  poly: {
    key: 'poly',
    name: '多晶硅',
    full: '多晶硅薄膜太阳能电池',
    color: 0x2c4372,
    frame: 0xc0a978,
    IscRef: 0.750,       // 0.75 A（效率 ~13 %）
    VocRef: 0.580,
    n: 1.18,
    Rs: 0.038,
    Rsh: 220,
    area: 0.050 * 0.050,
    area2: [0.050, 0.050],
    eff: 0.150,
    note: '成本低于单晶，实验室 18 %，量产 10 %',
  },
  amor: {
    key: 'amor',
    name: '非晶硅',
    full: '非晶硅薄膜太阳能电池',
    color: 0x453358,
    frame: 0x7d8a93,
    IscRef: 0.290,       // 0.29 A（效率 ~7 %）
    VocRef: 0.780,       // 非晶硅开路电压偏高
    n: 1.55,
    Rs: 0.120,
    Rsh: 150,
    area: 0.050 * 0.050,
    eff: 0.070,
    note: '成本低、重量轻，效率偏低（约 7 %），有光致衰减',
  },
};

/** 仪器常数 */
export const INSTR = {
  lampW: 300,               // 碘钨灯功率 W
  WarmSec: 5 * 60,          // 预热 5 min
  Iref: 1000,               // 标称光强 W/m²
  d0: 30,                   // 参考距离 cm（光强表刻度在此处 = I_ref）
  dMin: 15,                 // 导轨最近
  dMax: 60,                 // 导轨最远
  dStop: [15, 20, 25, 30, 35, 40, 45, 50, 55, 60],

  /** 电流表：2 档，3½ 位（本机是 2 A / 200 mA 两档，教材只写了 200 mA 档） */
  curRange: [2.0, 0.200],    // 0~2 A / 0~200 mA
  /** 电压表：20 V / 2 V */
  volRange: [20, 2],
  /** 光强表：5000 / 2000 W/m²（碘钨灯 15 cm 处约 5000，2000 档在近距离会溢出） */
  irrRange: [5000, 2000],

  /** 电压源 0~8 V 连续可调（反向测量时接线互换，可读到 −7 V） */
  VsrcMax: 8.0,
  VrevMax: 7.0,
  /** 保护电阻（串联进暗特性电路，教材 50 Ω） */
  Rprot: 50,
  /** 电阻箱量程与步进 */
  RboxMax: 99999,
  RboxMin: 1,
  /** 暗特性表格的电压序列（教材：正向每 0.3 V 一点，反向到 −7 V） */
  darkFwd: [0, 0.3, 0.6, 0.9, 1.2, 1.5, 1.8, 2.1, 2.4, 2.7, 3.0],
  darkRev: [-1, -2, -3, -4, -5, -6, -7],
};

/* ══════════════════════════════════════════════════════════════
 *  单二极管模型
 * ══════════════════════════════════════════════════════════════ */

/** 由标称值算反向饱和电流 I0 */
export function satCurrent(cell) {
  return cell.IscRef / (Math.exp(cell.VocRef / (cell.n * VT)) - 1);
}

/**
 * 单二极管方程的正解：给定光生电流 Iph 与端电压 V，解 **流进电池的电流 I**。
 *   I = Iph − I0·(e^{(V+I·Rs)/nVt} − 1) − (V+I·Rs)/Rsh
 * 发电时 I < 0（电流从电池流出）。
 * ★ 初值要落在解附近：无光照 Iph=0 时 I 从 0 起迭代，否则牛顿会跳到荒谬的分支。
 */
export function solveIV(cell, Iph, V, I0) {
  const nVt = cell.n * VT;
  const Rs = cell.Rs;
  const Rsh = cell.Rsh;
  let i = Math.min(Iph, I0 * (Math.exp(Math.min(50, V / nVt)) - 1) + V / Rsh);
  if (!Number.isFinite(i)) i = 0;
  for (let k = 0; k < 80; k++) {
    const x = (V + i * Rs) / nVt;
    const ex = Math.exp(Math.min(60, x));
    const f = Iph - I0 * (ex - 1) - (V + i * Rs) / Rsh - i;
    const df = (-I0 * ex * Rs) / nVt - Rs / Rsh - 1;
    const st = f / df;
    i -= st;
    if (!Number.isFinite(i)) { i = Iph - V / Rsh; break; }
    if (Math.abs(st) < 1e-15) break;
  }
  return i;
}

/** 光生电流：正比于入射光功率（光强 × 面积） */
export function photoCurrent(cell, irradiance) {
  return cell.IscRef * (irradiance / INSTR.Iref);
}

/** 短路电流 I_sc（V = 0 时的电流） */
export function shortCircuit(cell, irradiance) {
  const I0 = satCurrent(cell);
  return Math.max(0, solveIV(cell, photoCurrent(cell, irradiance), 0, I0));
}

/** 开路电压 V_oc（I = 0 时的电压，二分法） */
export function openCircuit(cell, irradiance) {
  const I0 = satCurrent(cell);
  const Iph = photoCurrent(cell, irradiance);
  if (Iph <= 0) return 0;
  let lo = 0;
  let hi = cell.VocRef * 1.5 + 0.1;
  for (let k = 0; k < 60; k++) {
    const mid = (lo + hi) / 2;
    if (solveIV(cell, Iph, mid, I0) > 0) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/** 扫描整条 I–V 曲线：返回 { pts:[{V,I,P}], voc, isc, pmax, vmp, imp, ff, eta } */
export function sweep(cell, irradiance, steps = 160) {
  const I0 = satCurrent(cell);
  const Iph = photoCurrent(cell, irradiance);
  const voc = openCircuit(cell, irradiance);
  const isc = Math.max(0, solveIV(cell, Iph, 0, I0));
  const pts = [];
  let best = { P: -1, V: 0, I: 0 };
  for (let k = 0; k <= steps; k++) {
    const V = (voc * k) / steps;
    const I = solveIV(cell, Iph, V, I0);
    const P = V * I;
    pts.push({ V, I, P });
    if (P > best.P) best = { P, V, I };
  }
  const pin = irradiance * cell.area;
  const ff = voc > 0 && isc > 0 ? best.P / (voc * isc) : 0;
  return {
    pts, voc, isc, pmax: best.P, vmp: best.V, imp: best.I,
    ff, eta: pin > 0 ? best.P / pin : 0, pin, rmp: best.I > 0 ? best.V / best.I : 0,
  };
}

/**
 * 带负载电阻 R 的工作点。
 *
 * 记端电压 V、流进电池的电流 I（发电时 I<0）。外部负载要求 I = −V/R，
 * 而二极管方程里的结电压是 Vj = V − I·Rs = V·(1 + Rs/R)。
 * 直接代进去只留一个未知量 V：
 *     h(V) = Iph − V/R − I0(e^{V·k/nVt} − 1) − V·k/Rsh,   k = 1 + Rs/R
 * h(0) = Iph > 0，h 随 V 单调降（指数项），在 [0, 上限] 上二分。
 *
 * ★ 端电压 = Vj / k，**电流必须由负载关系重新给出**（I = −V/R），
 *   不能再拿结电压当端电压算电流 —— 否则小电阻档会算出超过 I_sc 的电流。
 */
export function loadPoint(cell, irradiance, R) {
  const I0 = satCurrent(cell);
  const Iph = photoCurrent(cell, irradiance);
  const nVt = cell.n * VT;
  const k = 1 + cell.Rs / R;
  const h = (V) => Iph - V / R - I0 * (Math.exp(Math.min(60, (V * k) / nVt)) - 1) - (V * k) / cell.Rsh;

  let hi = 3.0;
  if (h(0) <= 0) return { V: 0, I: 0, P: 0, open: false };
  if (h(hi) > 0) hi = 6.0;
  let lo = 0;
  for (let t = 0; t < 90; t++) {
    const mid = (lo + hi) / 2;
    if (h(mid) > 0) lo = mid; else hi = mid;
  }
  const V = (lo + hi) / 2;                 // 端电压
  const I = -V / R;                        // 负载关系给出的电流（负号 = 流出电池）
  return { V, I, P: V * Math.abs(I), open: false, Vj: V * k };
}

/**
 * 暗伏安特性：无光照时的 I–V。
 * ★ 暗态下并联漏阻 Rsh 不该主导反向段（真实电池反向漏电只有 μA 级，
 *   Rsh ≈ 900 Ω 会让 −1 V 出 1.1 mA，完全不像二极管）。所以暗特性单独用
 *   「暗态饱和电流 + 暗态串阻」两个参数，与光照模型解耦 —— 这也符合教材
 *   表 4-15 的量级（反向几 μA、正向 1 V 以上才进入 mA）。
 */
export const DARK = {
  mono: { I0: 2.2e-9, n: 1.9, Rs: 2.6, Rsh: 6e5 },
  poly: { I0: 4.0e-9, n: 2.0, Rs: 3.2, Rsh: 5e5 },
  amor: { I0: 1.4e-8, n: 2.4, Rs: 6.5, Rsh: 3e5 },
};

/** 暗电流（A），V 以「正向为正」 */
export function darkCurrent(cell, V) {
  const p = DARK[cell.key] || DARK.mono;
  const nVt = p.n * VT;
  const solve = (v) => {
    let i = 0;
    for (let k = 0; k < 80; k++) {
      const x = (v - i * p.Rs) / nVt;
      const ex = Math.exp(Math.min(60, x));
      const f = p.I0 * (ex - 1) + (v - i * p.Rs) / p.Rsh - i;
      const df = (-p.I0 * ex * p.Rs) / nVt - p.Rs / p.Rsh - 1;
      const st = f / df;
      i -= st;
      if (Math.abs(st) < 1e-15) break;
    }
    return i;
  };
  return solve(V);
}

/* ══════════════════════════════════════════════════════════════
 *  光强：距离、角度
 * ══════════════════════════════════════════════════════════════ */

/** 灯到电池板的距离 d(cm)、倾斜角 θ(rad) → 光强 W/m² */
export function irradianceAt(d, theta = 0) {
  const r = d / INSTR.d0;
  const inv = 1 / (r * r);                        // 平方反比
  const spread = 1 / Math.sqrt(1 + r * r);        // 光斑散开的修正（近处略降）
  const cos = Math.max(0.15, Math.cos(theta));    // 电池板倾斜的余弦修正
  // 系数使 d = d0、θ = 0 时恰为 I_ref（1000 W/m²）
  return INSTR.Iref * inv * spread * cos * (INSTR.d0 === 30 ? 1.4142136 : 1.4142136);
}

/** 距离读数 → 光强（不含角度） */
export function irradianceAtDistance(d) {
  return irradianceAt(d, 0);
}

/* ══════════════════════════════════════════════════════════════
 *  仪器读数：量程、位数、噪声
 * ══════════════════════════════════════════════════════════════ */

/** 3½ 位表：满量程 1999 字 → 分辨率 = range/2000 */
export function digits(range) {
  return range / 2000;
}

/**
 * 量化一个读数到某量程的 3½ 位显示，并加一点读数噪声。
 * rt：随机源（默认 Math.random），便于单测时固定种子。
 */
export function meterRead(value, range, rt = Math.random, noisePct = 0.004) {
  const res = digits(range);
  const noisy = value + (rt() - 0.5) * 2 * (noisePct * Math.abs(value) + res * 0.6);
  const q = Math.round(noisy / res) * res;
  const clipped = Math.max(-range * 0.9999, Math.min(range * 0.9999, q));
  const dec = Math.max(0, -Math.floor(Math.log10(res) + 1e-9));
  return { value: clipped, text: fmt(clipped, dec), over: Math.abs(q) > range * 0.9999, res };
}

/** 固定小数位（避免 1e-3 这种科学计数） */
export function fmt(v, dec) {
  if (!Number.isFinite(v)) return '—';
  const s = Math.abs(v).toFixed(dec);
  return (v < 0 && Number(s) !== 0 ? '-' : '') + s;
}

/** 自动选量程：返回该量所能用的最小量程下标 */
export function pickRange(value, ranges) {
  const a = Math.abs(value);
  for (let i = ranges.length - 1; i >= 0; i--) if (a <= ranges[i] * 0.95) return i;
  return 0;
}

/* ══════════════════════════════════════════════════════════════
 *  数据拟合（数据处理页用）
 * ══════════════════════════════════════════════════════════════ */

/** 最小二乘直线拟合 y = a + b x，返回 {a,b,r2,res} */
export function fitLine(xs, ys) {
  const n = xs.length;
  if (n < 2) return null;
  const mx = xs.reduce((s, v) => s + v, 0) / n;
  const my = ys.reduce((s, v) => s + v, 0) / n;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }
  const b = sxx === 0 ? 0 : sxy / sxx;
  const a = my - b * mx;
  const ssr = syy - b * sxy;
  const r2 = syy === 0 ? 1 : 1 - ssr / syy;
  return { a, b, r2, n, mx, my };
}
