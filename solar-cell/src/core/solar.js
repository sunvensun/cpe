/**
 * 太阳能电池特性实验 —— 物理引擎（纯函数，不碰 DOM）
 *
 * 仪器（按实拍太阳能电池特性实验台复刻）：
 *   · 100 W 卤钨灯 + 光具座（15~50 cm），光强按平方反比衰减：P(d) = C/(d+d0)²
 *   · 单晶硅 / 多晶硅 / 非晶硅三种太阳能电池组件（有效感光面积 50 mm × 50 mm）
 *   · 可变负载箱 0~9.999 kΩ（四档十进制），暗态时置 50 Ω 作保护电阻
 *   · 电流表 2 mA / 200 mA；电压表 2 V / 20 V；光强表 200 / 2000 W/m²
 *
 * 电池模型（单二极管 + 串联电阻 + 并联电阻）：
 *   I = I_ph − I0·[exp((V + I·Rs)/(n·Ns·Vt)) − 1] − (V + I·Rs)/Rsh
 *   I_ph = I_ph1000 · P/1000
 *
 * 三种组件在 1000 W/m²、25 ℃ 下标定（Voc 约 2.4~2.6 V，4 结串联；开路输出 2.5 V 级）：
 *   单晶硅：Isc ≈ 95 mA，FF ≈ 0.73，效率 ≈ 6.5 %
 *   多晶硅：Isc ≈ 84 mA，FF ≈ 0.70，效率 ≈ 5.2 %
 *   非晶硅：Isc ≈ 58 mA，FF ≈ 0.70，效率 ≈ 3.9 %
 *   Rs 取值使暗态正向 3.0 V 时电流 ≤ 100 mA、电源输出不超过 8 V（50 Ω 保护电阻）。
 */

export const INSTR = {
  area: 0.0025,              // 50 mm × 50 mm
  Ns: 4,                     // 4 结串联
  Vt: 0.0256926,             // kT/q @ 298.15 K
  T: 298.15,
  loadMax: 9999,             // 0~9.999 kΩ
  protectR: 50,              // 暗态保护电阻（Ω）
  Rext: 50,                  // 与负载箱置位一致
  distances: [15, 20, 25, 30, 35, 40, 45, 50],   // cm
  darkFwd: [0, 0.3, 0.6, 0.9, 1.2, 1.5, 1.8, 2.1, 2.4, 2.7, 3.0],
  darkRev: [-1, -2, -3, -4, -5, -6, -7],
  lightC: 30.0,              // W/m²·m²
  lightD0: 0.06,             // m（灯丝不在出光面：等效零点后移 6 cm）
  lampHeatSec: 3.0,          // 演示预热（真实 5 min）
  sourceMax: 8,              // 电压源 0~8 V
};

/** 暗态表全部 18 个电压点（升序） */
export const DARK_VS = [...INSTR.darkRev].reverse().concat(INSTR.darkFwd);

const COLORS = { mono: 'cyan', poly: 'mint', amorph: 'amber' };

/** 三块电池板：标定参数 + 纹理 / 说明用的元数据 */
export const CELLS = {
  mono: {
    key: 'mono', name: '单晶硅', color: COLORS.mono, badge: '单晶硅',
    full: '单晶硅太阳能电池组件',
    Iph1000: 0.095, Voc1000: 2.52, n: 1.4, Rs: 4.85, Rsh: 30000,
    look: '深蓝黑绒面，细栅线密、两条主栅，四角倒圆',
    hint: '转换效率最高、技术最成熟；本实验三种里输出功率与填充因子都最大。',
  },
  poly: {
    key: 'poly', name: '多晶硅', color: COLORS.poly, badge: '多晶硅',
    full: '多晶硅薄膜太阳能电池组件',
    Iph1000: 0.084, Voc1000: 2.44, n: 1.55, Rs: 6.8, Rsh: 20000,
    look: '蓝紫色晶粒拼块，像碎冰，栅线略稀',
    hint: '成本低于单晶硅、效率居中；晶粒边界让暗电流与串联电阻略大。',
  },
  amorph: {
    key: 'amorph', name: '非晶硅', color: COLORS.amber, badge: '非晶硅',
    full: '非晶硅薄膜太阳能电池组件',
    Iph1000: 0.058, Voc1000: 2.62, n: 1.7, Rs: 7.5, Rsh: 12000,
    look: '暗红褐色的条带状薄膜，像一排排细长小格',
    hint: '成本低、弱光响应好；开路电压略高，但光生电流最小、效率最低。',
  },
};
export const CELL_KEYS = ['mono', 'poly', 'amorph'];

// 由标定条件反解 I0（每块组件）
for (const c of Object.values(CELLS)) {
  c.a = c.n * INSTR.Ns * INSTR.Vt;
  c.I0 = (c.Iph1000 - c.Voc1000 / c.Rsh) / Math.expm1(c.Voc1000 / c.a);
  c.S = INSTR.area;
}

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const fmt = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '—');

// ═══════════════════════════════════════════ 光强
/** 载物台在距离 d(cm) 处、光敏面 / 电池面接受到的真实光强（W/m²） */
export function trueLight(d) {
  const x = Math.max(0, d) / 100 + INSTR.lightD0;
  return INSTR.lightC / (x * x);
}

// ═══════════════════════════════════════════ 单二极管求解
/** 在给定端电压 V 与光强 P 下求输出电流 I（A，向外输出为正） */
export function cellCurrent(V, P, cell) {
  const key = typeof cell === 'string' ? CELLS[cell] : cell;
  const Iph = key.Iph1000 * Math.max(0, P) / 1000;
  const { I0, a, Rs, Rsh } = key;
  const f = (I) => {
    const Vd = V + I * Rs;
    const x = Vd / a;
    const e = x > 50 ? Math.exp(50) : Math.exp(x);
    return I - (Iph - I0 * (e - 1) - Vd / Rsh);
  };
  let lo = -1.0, hi = 1.0;
  let flo = f(lo), fhi = f(hi);
  let guard = 0;
  while (flo > 0 && guard++ < 40) { lo -= 1; flo = f(lo); }
  while (fhi < 0 && guard++ < 80) { hi += 1; fhi = f(hi); }
  for (let i = 0; i < 70; i++) {
    const mid = (lo + hi) / 2;
    const fm = f(mid);
    if (flo * fm <= 0) { hi = mid; fhi = fm; } else { lo = mid; flo = fm; }
  }
  return (lo + hi) / 2;
}

/** 开路电压（I = 0） */
export function vocAt(P, cell) {
  const key = typeof cell === 'string' ? CELLS[cell] : cell;
  const Iph = key.Iph1000 * Math.max(0, P) / 1000;
  if (Iph <= 0) return 0;
  let V = key.Voc1000;
  for (let i = 0; i < 40; i++) {
    const arg = (Iph + key.I0 - V / key.Rsh) / key.I0 + 1;
    if (arg <= 0) break;
    V = key.a * Math.log(arg);
  }
  return V;
}

/** 短路电流（V = 0，A） */
export function iscAt(P, cell) {
  return cellCurrent(0, P, cell);
}

/** 接负载电阻 R（Ω）时的工作点 */
export function loadPoint(P, R, cell) {
  const key = typeof cell === 'string' ? CELLS[cell] : cell;
  const Iph = key.Iph1000 * Math.max(0, P) / 1000;
  const { I0, a, Rs, Rsh, } = key;
  const rr = Math.max(0, R);
  const f = (I) => {
    const Vd = I * (rr + Rs);
    const x = Vd / a;
    const e = x > 50 ? Math.exp(50) : Math.exp(x);
    return I - (Iph - I0 * (e - 1) - Vd / Rsh);
  };
  let lo = 0, hi = Iph + 0.01;
  let flo = f(lo), fhi = f(hi);
  let guard = 0;
  while (fhi < 0 && guard++ < 30) { hi += 0.02; fhi = f(hi); }
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    const fm = f(mid);
    if (flo * fm <= 0) { hi = mid; fhi = fm; } else { lo = mid; flo = fm; }
  }
  const I = (lo + hi) / 2;
  const V = I * rr;
  return { V, I, P: V * I, R: rr };
}

/** 扫描负载得到理论最大功率点（仅用于校验 / README，不在 UI 里直接给答案） */
export function trueMpp(P, cell) {
  const key = typeof cell === 'string' ? CELLS[cell] : cell;
  const voc = vocAt(P, key);
  let best = { P: 0, V: 0, I: 0, R: 0 };
  for (let i = 1; i < 4000; i++) {
    const V = voc * i / 4000;
    const I = cellCurrent(V, P, key);
    if (V * I > best.P) best = { P: V * I, V, I, R: V / I };
  }
  return best;
}

/**
 * 暗态某端电压下的电流（mA）：
 *   正向 V>0 为正；反向 V<0 为负（PN 结反向漏电）
 */
export function darkCurrent(V, cell) {
  return -cellCurrent(V, 0, cell) * 1000;
}

/** 暗态要达到电池端电压 V 所需的电压源输出（V，经 50 Ω 限流；反向时交换表笔） */
export function darkSource(V, cell) {
  const I = darkCurrent(V, cell) / 1000;      // A，带符号
  return (V >= 0 ? V : -V) + I * INSTR.protectR;
}

/**
 * 反过来：电压源输出 U_s（0~8 V，经 50 Ω 与电池串联）时，电池端实际电压与电流。
 *   forward=true：源正极接电池 P 侧（正向，V ≥ 0）
 *   forward=false：交换表笔（反向，V ≤ 0）
 * 返回 { V, I }，I 单位 mA（反向为负）。
 */
export function darkAtSource(Us, forward, cell) {
  const key = typeof cell === 'string' ? CELLS[cell] : cell;
  const u = clamp(Number.isFinite(Us) ? Us : 0, 0, INSTR.sourceMax);
  const g = (V) => darkSource(V, key) - u;
  let guard = 0;
  if (forward) {
    // darkSource 在 [0, 3.05] 单调递增：g(0) ≈ −u，g(3.05) > 0
    let lo = 0, hi = 3.05;
    if (g(lo) >= 0) return { V: 0, I: 0 };          // u = 0（g(0) 只剩数值残差）
    while (g(hi) < 0 && guard++ < 60) hi += 0.02;
    for (let i = 0; i < 80; i++) {
      const mid = (lo + hi) / 2;
      if (g(mid) < 0) lo = mid; else hi = mid;
    }
    const V = (lo + hi) / 2;
    return { V, I: darkCurrent(V, key) };
  }
  // 反向：g 单调递减，g(0) = −u < 0，向左找 g > 0
  let lo = -u - 0.05, hi = 0;
  while (g(lo) < 0 && guard++ < 60) lo -= 0.05;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (g(mid) > 0) lo = mid; else hi = mid;
  }
  const V = (lo + hi) / 2;
  return { V, I: darkCurrent(V, key) };
}

// ═══════════════════════════════════════════ 读数（噪声 + 量化 + 超量程）
function hashNoise(str) {
  let h = 2166136261 >>> 0;
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return ((h % 20001) / 10000) - 1;           // [-1, 1]
}
const qz = (v, step) => Math.round(v / step) * step;

/** 电压表读数：range = 2 | 20 (V) */
export function readVoltage(trueV, range, key = '') {
  const rng = range === 2 ? 2 : 20;
  const full = rng === 2 ? 1.999 : 19.99;
  const step = rng === 2 ? 0.001 : 0.01;
  // 真值为 0（短路 / 开路 / 未接线）时表头就显示 0，不叠加噪声 —— 否则短路点会读出 −0.001 V 这种“负功率”
  const raw = trueV === 0 ? 0 : trueV + 0.0022 * hashNoise(`V|${key}|${rng}`);
  const over = Math.abs(trueV) > full + 1e-9;
  let value = over ? Math.sign(trueV || 1) * (full + step) : qz(raw, step);
  if (Math.abs(value) < step * 0.5) value = 0;
  value = Number(value.toFixed(3));
  return { value, raw: trueV, over, range: rng, unit: 'V', step };
}

/** 电流表读数：range = 2 | 200 (mA)，返回值单位 mA */
export function readCurrent(trueI, range, key = '') {
  const rng = range === 2 ? 2 : 200;
  const mA = trueI * 1000;
  const full = rng === 2 ? 1.999 : 199.9;
  const step = rng === 2 ? 0.001 : 0.1;
  const raw = mA === 0 ? 0 : mA + (Math.abs(mA) * 0.0025 + 0.004) * hashNoise(`I|${key}|${rng}`);
  const over = Math.abs(mA) > full + 1e-9;
  let value = over ? Math.sign(mA || 1) * (full + step) : qz(raw, step);
  if (Math.abs(value) < step * 0.5) value = 0;
  value = Number(value.toFixed(3));
  return { value, raw: mA, over, range: rng, unit: 'mA', step };
}

/** 光强表读数：range = 200 | 2000 (W/m²) */
export function readLight(trueP, range, key = '') {
  const rng = range === 200 ? 200 : 2000;
  const full = rng === 200 ? 199.9 : 1999;
  const step = rng === 200 ? 0.1 : 1;
  const raw = trueP <= 0 ? 0 : trueP * (1 + 0.0035 * hashNoise(`P|${key}|${rng}`));
  const over = trueP > full + 1e-9;
  let value = over ? full + step : qz(raw, step);
  if (Math.abs(value) < step * 0.5) value = 0;
  value = Number(value.toFixed(3));
  return { value, raw: trueP, over, range: rng, unit: 'W/m²', step };
}

// ═══════════════════════════════════════════ 负载箱 / 数据集分析
/** 四位十进制转电阻（Ω） */
export function digitsToR(d) {
  return 1000 * (d['1000'] | 0) + 100 * (d['100'] | 0) + 10 * (d['10'] | 0) + (d['1'] | 0);
}
export function rToDigits(R) {
  const r = clamp(Math.round(R), 0, 9999);
  return { 1000: Math.floor(r / 1000) % 10, 100: Math.floor(r / 100) % 10, 10: Math.floor(r / 10) % 10, 1: r % 10 };
}

/**
 * 输出特性数据集分析（全部用表里记录的实测 V、I）：
 *   Pmax = max(V·I) → (Vmp, Imp, Rmp)
 *   填充因子 FF = Pmax / (Voc·Isc)，转换效率 η = Pmax / (P_光·S) × 100 %
 *   要求数据里含 短路点（R ≤ 1 Ω）与 近开路点（R ≥ 2000 Ω），否则 FF 不给（—）。
 */
export function analyzeOutput(ds) {
  const out = { n: 0, pmax: NaN, rmp: NaN, vmp: NaN, imp: NaN, voc: NaN, isc: NaN, ff: NaN, eta: NaN, complete: false };
  if (!ds || !Array.isArray(ds.pts) || !ds.pts.length) return out;
  const pts = ds.pts;
  out.n = pts.length;
  let best = pts[0];
  let maxV = pts[0], maxI = pts[0];
  for (const p of pts) {
    if (p.P > best.P) best = p;
    if (p.V > maxV.V) maxV = p;
    if (p.I > maxI.I) maxI = p;
  }
  out.pmax = best.P; out.rmp = best.R; out.vmp = best.V; out.imp = best.I;
  out.voc = maxV.V; out.isc = maxI.I;
  const hasShort = pts.some((p) => p.R <= 1);
  const hasOpen = pts.some((p) => p.R >= 2000);
  out.hasShort = hasShort; out.hasOpen = hasOpen;
  out.complete = hasShort && hasOpen;
  if (out.complete && out.voc > 0 && out.isc > 0) {
    out.ff = out.pmax / (out.voc * out.isc);
  }
  if (ds.P > 0) out.eta = (out.pmax / (ds.P * INSTR.area)) * 100;
  return out;
}

// ═══════════════════════════════════════════ 拟合
export function fitLine(xs, ys) {
  const n = xs.length;
  if (n < 2) return { slope: NaN, intercept: NaN, r2: NaN, n };
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) { sxx += (xs[i] - mx) ** 2; sxy += (xs[i] - mx) * (ys[i] - my); }
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  let ssr = 0, sst = 0;
  for (let i = 0; i < n; i++) {
    const f = intercept + slope * xs[i];
    ssr += (ys[i] - f) ** 2;
    sst += (ys[i] - my) ** 2;
  }
  return { slope, intercept, r2: sst > 0 ? 1 - ssr / sst : 1, n };
}

/** 自动扫负载用的阻值序列（Ω）：两端点齐全 + 最大功率点附近加密 */
export const AUTO_LOAD_R = [
  0, 1, 2, 4, 6, 8, 10, 12, 15, 18, 20, 22, 25, 28, 32, 36, 42,
  50, 65, 80, 100, 130, 160, 200, 250, 330, 500, 750, 1000, 2000, 5000, 9999,
];

/** 不同距离的自动扫描阻值不随光强改：Rmp 随光强几乎不变（√ 反比），仍能覆盖 */
