/**
 * 液晶电光效应 —— 物理与数据处理引擎（纯函数，不碰 DOM）
 *
 * 教材（实验 5.8）的口径：
 *   · 常白模式 TN 液晶光开关：0 V 透过率 100 %，随电压升高降到最低点；
 *     **阈值电压 = 透过率 90 % 的电压**，**关断电压 = 透过率 10 % 的电压**。
 *   · 视角特性：0 V 时测各角度的 Tmax，2.20 V 时测 Tmin，对比度 C = Tmax/Tmin；
 *     C > 5 图像满意，C < 2 模糊不清；垂直方向上下不对称。
 *
 * ★ 模型只给"仪器读数"，不给"理论曲线"：电光曲线由学生逐点测出来再读阈值/关断电压。
 *   于是模型参数（V0 / P）与教材定义的 Vth / Voff 必须自洽 ——
 *   下面 V0、P 是由 (1.00 V → 90 %)、(2.20 V → 10 %) 反解出来的：
 *       T = 100 / (1 + (V/V0)^P)   ⇒  V0 = 1.483 V, P = 5.576
 *   改任何一个都要重算另一个，否则"读出来的阈值"会跟标注打架。
 */

export const INSTR = {
  V0: 1.4830,        // T = 50 % 的电压 / V
  P: 5.576,          // 陡度指数
  Vth: 1.00,         // 教科书定义：T = 90 %
  Voff: 2.20,        // 教科书定义：T = 10 %
  Vmax: 6.00,
  Vres: 0.01,        // 电压显示精度
  Tres: 0.1,         // 透过率显示精度 / %
  Vjitter: 0.02,     // 电压读数抖动
  Tjitter: 0.25,     // 透过率读数抖动
  angStep: 5,        // 视角取点间隔 / °
  angMax: 75,
  angJitter: 0.4,
  Cgood: 5,          // 对比度判据
  Cbad: 2,
  rows: 10,          // 点阵：10 行 × 10 列（教材矩阵开关板）
  cols: 10,
  Vimage: 5.0,       // 图像显示模式的工作电压
};

/** 表 5-3 的电压取点 / V */
export const V_POINTS = [0, 0.5, 0.8, 1.0, 1.2, 1.4, 1.6, 1.8, 2.0, 2.2, 2.4, 3.0, 4.0, 5.0, 6.0];

/** 表 5-4 / 5-5 的角度取点（正负各一组）/ ° */
export const ANGLE_POINTS = Array.from({ length: INSTR.angMax / INSTR.angStep + 1 }, (_, i) => i * INSTR.angStep);

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const rad = (d) => (d * Math.PI) / 180;
export const fmt = (v, n = 2) => (Number.isFinite(v) ? v.toFixed(n) : '—');

/**
 * 常白 TN 光开关的静态透过率 / %
 * V = 0 → 100 %；V ≥ 6 V 后教材说"此后略有变化"，这里加一点点回升（0.08 %/V，封顶 0.4）。
 * @param {number} V 驱动电压 / V（有效值）
 */
export function transmittance(V) {
  const v = Math.max(0, Number.isFinite(V) ? V : 0);
  const base = 100 / (1 + Math.pow(v / INSTR.V0, INSTR.P));
  const tail = v > 4 ? Math.min(0.4, (v - 4) * 0.08) : 0;   // 高电压端轻微回升
  return clamp(base + tail, 0, 100);
}

/** 透过率对应的驱动电压（反解，用于标注/校核）/ V */
export const voltageForT = (T) => {
  const t = clamp(T / 100, 1e-4, 0.9999);
  const v = INSTR.V0 * Math.pow(1 / t - 1, 1 / INSTR.P);
  return Number.isFinite(v) ? v : NaN;
};

/**
 * 斜入射时的透过率 / %
 * @param {number} theta 入射角 / °（正 = 向下/向右，负 = 向上/向左）
 * @param {'h'|'v'} axis 'h' 水平方向（左右转），'v' 垂直方向（上下转）
 * @param {number} V 驱动电压 / V
 *
 * 物理图像：斜入射时有效相位延迟变化 → 亮态漏光（Tmax 下降）、暗态漏光（Tmin 上升）。
 * ★ 垂直方向**上仰比下俯差得多**（TN 的视角非对称，教材图 5-37 就是这个意思）：
 *   仰视把有效倾角放大 1.30 倍。
 */
export function viewTrans(theta, axis, V) {
  const t = Math.abs(theta);
  const eff = axis === 'v' && theta < 0 ? t * 1.30 : t;
  const tmax = 100 * Math.exp(-Math.pow(eff / 130, 2));          // 亮态：0° 100 %
  const tmin = 10 + 10 * (1 - Math.exp(-Math.pow(eff / 60, 2)));  // 暗态：0° 10 %
  const s = clamp((transmittance(V) / 100 - 0.1) / 0.9, 0, 1);   // 0 V→1，2.2 V→0
  return clamp(tmin + (tmax - tmin) * s, 0, 100);
}

/** 对比度 C = Tmax / Tmin（0 V 与 2.20 V 两个状态） */
export function contrast(theta, axis) {
  const a = viewTrans(theta, axis, 0);
  const b = viewTrans(theta, axis, INSTR.Voff);
  return b > 0.05 ? a / b : NaN;
}

/** 对比度的一句话评价 */
export function contrastHint(C) {
  if (!Number.isFinite(C)) return '—';
  if (C >= INSTR.Cgood) return '图像满意';
  if (C >= INSTR.Cbad) return '尚可辨认';
  return '模糊不清';
}

/**
 * 在实测点列上求 "T = level" 对应的电压（相邻点线性插值）
 * @param {{x:number,y:number}[]} pts 按 x 升序
 * @param {number} level 透过率 / %
 */
export function crossVoltage(pts, level) {
  const p = (pts || []).filter((q) => Number.isFinite(q.x) && Number.isFinite(q.y));
  for (let i = 0; i + 1 < p.length; i++) {
    const a = p[i];
    const b = p[i + 1];
    if ((a.y - level) * (b.y - level) <= 0 && a.y !== b.y) {
      const k = (a.y - level) / (a.y - b.y);
      return a.x + k * (b.x - a.x);
    }
  }
  return NaN;
}

/** 平均（忽略 NaN） */
export const mean = (arr) => {
  const ok = (arr || []).filter((v) => Number.isFinite(v));
  return ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : NaN;
};

/* ═══════════════════════════════════════════ 点阵图像（实验 04） */

/** 4 行 × 6 列的空白点阵：true = 加电压（关断 / 变暗） */
export const blankMatrix = () =>
  Array.from({ length: INSTR.rows }, () => Array.from({ length: INSTR.cols }, () => false));

/** 预设图案：1 = 暗点（按键按下），0 = 亮 */
const P = (rows) => rows.map((r) => r.map((v) => !!v));
export const PRESETS = {
  A: P([
    [0, 0, 0, 0, 1, 1, 0, 0, 0, 0],
    [0, 0, 0, 1, 1, 1, 1, 0, 0, 0],
    [0, 0, 1, 1, 0, 0, 1, 1, 0, 0],
    [0, 0, 1, 1, 0, 0, 1, 1, 0, 0],
    [0, 1, 1, 0, 0, 0, 0, 1, 1, 0],
    [0, 1, 1, 1, 1, 1, 1, 1, 1, 0],
    [0, 1, 1, 0, 0, 0, 0, 1, 1, 0],
    [0, 1, 1, 0, 0, 0, 0, 1, 1, 0],
    [0, 1, 1, 0, 0, 0, 0, 1, 1, 0],
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  ]),
  smile: P([
    [0, 0, 1, 1, 0, 0, 1, 1, 0, 0],
    [0, 0, 1, 1, 0, 0, 1, 1, 0, 0],
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [1, 1, 0, 0, 0, 0, 0, 0, 1, 1],
    [1, 0, 0, 0, 0, 0, 0, 0, 0, 1],
    [1, 0, 1, 0, 0, 0, 0, 1, 0, 1],
    [1, 1, 0, 1, 1, 1, 1, 0, 1, 1],
    [0, 1, 1, 1, 1, 1, 1, 1, 1, 0],
    [0, 0, 1, 1, 1, 1, 1, 1, 0, 0],
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  ]),
  heart: P([
    [0, 0, 1, 1, 0, 0, 1, 1, 0, 0],
    [0, 1, 1, 1, 1, 1, 1, 1, 1, 0],
    [1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    [1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    [1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    [0, 1, 1, 1, 1, 1, 1, 1, 1, 0],
    [0, 0, 1, 1, 1, 1, 1, 1, 0, 0],
    [0, 0, 0, 1, 1, 1, 1, 0, 0, 0],
    [0, 0, 0, 0, 1, 1, 0, 0, 0, 0],
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  ]),
};

/**
 * 扫描驱动时序：一帧 rows × rowTime，第 k 行选通时列上加电压。
 * @param {boolean[][]} m
 * @param {number} t 时间 / ms
 * @returns {{row:number, cells:boolean[], frame:number}}
 */
export function scanAt(m, t, rowTime = 2) {
  const rows = m.length;
  const frame = rows * rowTime;
  const tt = ((t % frame) + frame) % frame;
  const row = Math.min(rows - 1, Math.floor(tt / rowTime));
  return { row, cells: m[row] || [], frame };
}
