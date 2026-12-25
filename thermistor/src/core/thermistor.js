/**
 * 单臂电桥测 NTC 热敏电阻温度特性 —— 物理引擎（纯函数，不碰 DOM）
 *
 * 模型：
 *   R(T) = R25 · exp[ B · (1/T − 1/T25) ]，T = t + 273.15（K）
 *   ln R = ln A + B / T   →   ln R 对 1/T 拟合，斜率 = B，截距 = ln A
 *   α = (1/R)(dR/dT) = −B / T²     （T 取绝对温度；室温下为负）
 *
 * 电桥（QJ24 型）：
 *   比例臂 ratio ∈ {10⁻³…10³}，比较臂四位盘 n = 1000a+100b+10c+d（a,b,c,d ∈ 0…9）
 *   平衡时 R_x = ratio · n。为了让读数有 4 位有效数字，要求 1000 ≤ n ≤ 9999。
 *   检流计偏转按「偏离几个末位步长」计算：误差不到半步即视为指零（可记录）。
 *
 * 控温（DHT-2 型热学实验仪）：
 *   加热电流 0.50 A；到达设定温度后自动断开（显示 0.000 A）。
 *   热惯性用一阶模型；升温、恒温保持、停热 / 回调冷却用不同时间常数（升温 τ = 2.8 s，停热冷却 τ = 50 s）。
 */
export const INSTR = {
  R25: 3200,               // 25 ℃ 标称阻值 / Ω（20 ℃ ≈ 4046 Ω、100 ℃ ≈ 202 Ω）
  B: 4100,                 // 材料常数 / K
  T25: 298.15,
  ambient: 22.0,           // 室温 / ℃
  targets: [null, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100],
  current: 0.500,          // 加热电流 / A
  tauHeat: 2.80,           // 升温时间常数 / s（22→100 ℃ 约 21 s，比初版慢约 3 倍）
  tauHold: 150000,         // 恒温保持时的慢冷却 / s（保温极好：恒温窗口内读数不漂）
  tauCool: 50.0,           // 停热 / 回调时的冷却 / s（非常慢：100→22 ℃ 约 4 min）
  stableTol: 0.06,         // 判定恒温的偏差 / ℃（覆盖继电器回差带 target−0.04 ~ target+0.06）
  stableTime: 0.8,         // 连续稳定时间 / s
  balSteps: 0.5,           // 平衡判据：|误差 + 调零偏置| ≤ 0.5 个末位步长
  deflPerStep: 0.09,       // 每偏 1 个末位步长的指针偏转（再乘灵敏度）
  sensGain: [1, 2, 4, 8],
  // 调零旋钮 9 个档位（等效末位步长）：0 档偏 +0.6 步，4 档居中，8 档 −0.6 步
  zeroSteps: [0.6, 0.45, 0.3, 0.15, 0, -0.15, -0.3, -0.45, -0.6],
  zeroTol: 0.05,           // 调零合格：偏置归零（4 档，偏置 0）
  meterNull: 0.36,         // 指针「指零」：|偏转| ≤ 0.36（×8 档对应 0.5 步）
  ratios: [
    { exp: -3, label: '×10⁻³', v: 0.001 },
    { exp: -2, label: '×10⁻²', v: 0.01 },
    { exp: -1, label: '×10⁻¹', v: 0.1 },
    { exp: 0, label: '×1', v: 1 },
    { exp: 1, label: '×10', v: 10 },
    { exp: 2, label: '×10²', v: 100 },
    { exp: 3, label: '×10³', v: 1000 },
  ],
  powers: [
    { label: '断', v: 0 },
    { label: '3 V', v: 3 },
    { label: '9 V', v: 9 },
    { label: '15 V', v: 15 },
  ],
  sens: [
    { label: '×1', gain: 1 },
    { label: '×2', gain: 2 },
    { label: '×4', gain: 4 },
    { label: '×8', gain: 8 },
  ],
  estErr: [4, -5, 3, -4, 5, -3, 4, -5, 3, -4, 5, -3, 4, -5, 3, -4], // 「估阻置位」故意留的末位步数
};

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** 热敏电阻阻值 R(T)，tC 为摄氏温度 */
export function rModel(tC) {
  const T = tC + 273.15;
  return INSTR.R25 * Math.exp(INSTR.B * (1 / T - 1 / INSTR.T25));
}

/** 设定温度对应的实际恒温值（控温有约 0.1~0.3 ℃ 的静差，取 0.1 ℃ 分辨率） */
export function actualOf(setT) {
  if (setT == null) return INSTR.ambient;
  return Math.round((setT - 0.1 - 0.0025 * (setT - 30)) * 10) / 10;
}

/** 当前温度是否在恒温带内（室温点要求未加热且接近环境温度） */
export function isStable(th, { setT, heatOn }) {
  // 加热状态下还要求继电器已断开（加热电流 0.000 A），与教材注意事项一致
  if (heatOn) return !th.on && Math.abs(th.theta - actualOf(setT)) <= INSTR.stableTol;
  return Math.abs(th.theta - INSTR.ambient) <= 0.05;
}

/**
 * 推进一阶热模型（就地修改 th = { theta, on }）
 * @param {number} dt 秒（上限 0.25 s 防止切页后跳变）
 */
export function stepThermal(th, { setT, heatOn }, dt) {
  dt = clamp(dt, 0, 0.25);
  if (dt <= 0) return th;
  if (!heatOn) {
    th.on = false;
    th.theta += (INSTR.ambient - th.theta) * (1 - Math.exp(-dt / INSTR.tauCool));
    if (Math.abs(th.theta - INSTR.ambient) < 1e-4) th.theta = INSTR.ambient;
    return th;
  }
  const target = actualOf(setT);   // 温控器真正稳定的平衡温度（比设定值低 0.1~0.3 ℃）
  if (th.on) {
    if (th.theta >= target) {
      th.on = false;                           // 到温自动断开（加热电流 0）
    } else {
      th.theta += (target + 0.05 - th.theta) * (1 - Math.exp(-dt / INSTR.tauHeat));
    }
  }
  if (!th.on) {
    if (th.theta < target - 0.04) {
      th.on = true;                            // 低于回差重新接通
      th.theta += (target + 0.05 - th.theta) * (1 - Math.exp(-dt / INSTR.tauHeat));
    } else {
      // 高于目标 0.02 ℃ 以上（下调设定温度 / 明显过冲）按慢速自然冷却；
      // 刚断电 / 进入目标带后转为保温慢漂（避免 tauCool 冷却过快冲过回差带导致继电器抖动）
      const tau = th.theta > target + 0.02 ? INSTR.tauCool : INSTR.tauHold;
      th.theta += (INSTR.ambient - th.theta) * (1 - Math.exp(-dt / tau));
    }
  }
  return th;
}

/** 四位比较臂的数值 ↔ 数字数组 [千,百,十,个] */
export function nOfDigits(d) {
  return d[0] * 1000 + d[1] * 100 + d[2] * 10 + d[3];
}
export function digitsOf(n) {
  n = clamp(Math.round(n), 0, 9999);
  return [Math.floor(n / 1000) % 10, Math.floor(n / 100) % 10, Math.floor(n / 10) % 10, n % 10];
}
/** 按位加 1（不进位，模拟四个独立度盘），dir = +1 / −1 */
export function stepDigit(digits, idx, dir) {
  const d = digits.slice();
  d[idx] = (d[idx] + (dir > 0 ? 1 : 9)) % 10;
  return d;
}

/** 使读数落在 1000~9999（4 位有效数字）的比例索引 */
export function bestRatioIdx(R) {
  for (let i = 0; i < INSTR.ratios.length; i++) {
    const n = R / INSTR.ratios[i].v;
    if (n >= 1000 && n <= 9999) return i;
  }
  return clamp(Math.ceil(Math.log10(R / 9999)), 0, INSTR.ratios.length - 1);
}

/**
 * 电桥状态
 * @param {{theta:number, ratioIdx:number, digits:number[], powerIdx:number, B:boolean, G:boolean, sensIdx:number, zeroIdx?:number, wired?:boolean}} q
 */
export function bridgeState(q) {
  const Rtrue = rModel(q.theta);
  const ratio = INSTR.ratios[q.ratioIdx].v;
  const n = nOfDigits(q.digits);
  const Rset = ratio * n;
  const nValid = n >= 1000 && n <= 9999;
  const errSteps = (Rtrue - Rset) / ratio;
  const zeroIdx = clamp(q.zeroIdx ?? 4, 0, INSTR.zeroSteps.length - 1);
  const zeroOff = INSTR.zeroSteps[zeroIdx];
  const wired = q.wired !== false;
  const powerOn = INSTR.powers[q.powerIdx].v > 0;
  const active = powerOn && q.B && q.G && wired;
  const gain = INSTR.sens[q.sensIdx].gain;
  const totalSteps = errSteps + zeroOff;
  const nulled = nValid && Math.abs(totalSteps) <= INSTR.balSteps;   // 指针落在零位带内
  const zeroOk = Math.abs(zeroOff) <= INSTR.zeroTol + 1e-9;
  // 未接线时检流计支路无电流：指针停在零位，但这是"假指零"（balanced 为 false）
  const raw = active ? clamp(totalSteps * INSTR.deflPerStep * gain, -1, 1) : 0;
  return {
    Rtrue, ratio, n, Rset, nValid, errSteps, zeroOff, zeroOk, wired,
    powerOn, active, gain, totalSteps, nulled, raw,
    balanced: active && nulled && zeroOk,
    voltage: INSTR.powers[q.powerIdx].v,
  };
}

/** 指针是否指零（灵敏度档 + 偏转带；记录读数还要求 balanced） */
export function meterNull(br) {
  return br.active && br.nulled && Math.abs(br.raw) <= INSTR.meterNull + 1e-9;
}

/**
 * 「根据温度估阻置位」：自动选好比例并把比较臂放在离平衡 3~5 个末位步长的位置
 * 返回 { ratioIdx, digits, n, err, Rtrue, step }
 */
export function estimateDials(theta, idx) {
  const R = rModel(theta);
  const ratioIdx = bestRatioIdx(R);
  const step = INSTR.ratios[ratioIdx].v;
  const n0 = Math.round(R / step);
  const err = INSTR.estErr[((idx % 16) + 16) % 16];
  const n = clamp(n0 + err, 1000, 9999);
  return { ratioIdx, digits: digitsOf(n), n, err, Rtrue: R, step };
}

/** 设定温度 → 数据表行号；不是表内测点返回 −1 */
export function targetIndex(setT) {
  if (setT == null) return 0;
  if (setT < 30 || setT > 100 || Math.abs(setT - Math.round(setT / 5) * 5) > 1e-6) return -1;
  return (Math.round(setT) - 30) / 5 + 1;
}

/** 下一个尚未测量的表内测点索引；全满返回 −1 */
export function nextMissing(recs, after = -1) {
  for (let k = 1; k <= 16; k++) {
    const i = (after + k + 16) % 16;
    if (!recs[i]) return i;
  }
  return -1;
}

/** 测点标签 */
export function labelOf(idx) {
  if (idx === 0) return '室温';
  return INSTR.targets[idx].toFixed(1);
}

/** 生成一条记录（只用状态里的显示温度、电桥读数） */
export function makeRecord(idx, theta, br, auto = false) {
  const t = Math.round(theta * 10) / 10;
  return {
    idx,
    set: idx === 0 ? null : INSTR.targets[idx],
    setLabel: labelOf(idx),
    t,
    T: +(t + 273.15).toFixed(2),
    R: +(br.ratio * br.n).toFixed(3),
    ratioIdx: br.ratioIdx ?? undefined,
    digits: br.digits ? br.digits.slice() : undefined,
    n: br.n,
    ratio: br.ratio,
    Rtrue: +br.Rtrue.toFixed(2),
    auto: !!auto,
  };
}

/**
 * 线性拟合 ln R = a + b·(1000/T)，B = 1000·b
 * @param {Array} recs 长度 16，空位为 null
 * @param {number} roomT 计算室温温度系数用的摄氏温度
 */
export function fitNTC(recs, roomT = INSTR.ambient) {
  const a = recs.filter((r) => r && Number.isFinite(r.t) && Number.isFinite(r.R) && r.R > 0);
  if (a.length < 3) return { ok: false, n: a.length, reason: '至少需要 3 个不同温度点的数据' };
  const xs = a.map((r) => 1000 / (r.t + 273.15));
  const ys = a.map((r) => Math.log(r.R));
  const n = xs.length;
  const mx = xs.reduce((s, v) => s + v, 0) / n;
  const my = ys.reduce((s, v) => s + v, 0) / n;
  let sxx = 0, sxy = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx, dy = ys[i] - my;
    sxx += dx * dx; sxy += dx * dy; syy += dy * dy;
  }
  if (sxx < 1e-12) return { ok: false, n, reason: '温度点没有拉开，无法拟合' };
  const b = sxy / sxx;
  const a0 = my - b * mx;
  let ssr = 0;
  for (let i = 0; i < n; i++) {
    const e = ys[i] - (a0 + b * xs[i]);
    ssr += e * e;
  }
  const r2 = syy > 1e-15 ? 1 - ssr / syy : 1;
  const B = b * 1000;
  const A = Math.exp(a0);
  const TK = roomT + 273.15;
  const alphaK = -B / (TK * TK);
  return {
    ok: true, n, B, A, lnA: a0, b, a: a0, r2,
    alphaK, alphaPct: alphaK * 100, roomT, TK,
    xs, ys,
    curve: (x1000) => a0 + b * x1000,
  };
}

/** 单个残差百分比（给数据表 / 拟合卡片用，可选） */
export function fitResidualPct(fit, rec) {
  if (!fit || !fit.ok || !rec) return NaN;
  const pred = Math.exp(fit.curve(1000 / (rec.t + 273.15)));
  return (pred - rec.R) / rec.R * 100;
}
