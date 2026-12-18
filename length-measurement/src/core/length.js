/**
 * 长度测量 · 读数引擎（纯函数，不碰 DOM / three.js）
 *
 * 三种量具：
 *   米尺      分度值 1 mm，估读一位 → 读到 0.1 mm
 *   游标卡尺  主尺 1 mm + 50 分度游标占 49 mm → 分度值 1 − 49/50 = 0.02 mm（不估读）
 *   螺旋测微器 螺距 0.5 mm / 微分筒 50 格 → 分度值 0.01 mm，估读一位到 0.001 mm
 *
 * 关键约定：
 *   ★ 卡尺「读数 = 游标零线左边的主尺整毫米 + 与主尺对齐的游标格号 k × 0.02 mm」。
 *     游标总长 49 mm、50 格，每格 0.98 mm —— 第 k 格与主尺刻线对齐时，
 *     游标零线恰好越过主尺整毫米 k×0.02 mm。
 *   ★ 千分尺「读数 = 套筒露出的整/半毫米 + 微分筒格号 × 0.01 mm」，
 *     微分筒转一圈（50 格）螺杆前进 0.5 mm。
 *   ★ 提交读数时对**书写位数**也做判定：米尺必须 0.1 mm、卡尺必须 0.02 mm 的整数倍、
 *     千分尺必须 0.001 mm —— 这是"有效数字"教学的核心。
 */

export const INSTR = {
  ruler: {
    key: 'ruler', name: '米尺', least: 1, unit: 'mm',
    est: 1, tol: 0.1001,          // 读到 0.1 mm（估读一位）
    min: 30, max: 150, step: 0.1, // 被测薄板长度范围 30 ~ 150 mm
    decimals: 1,
    specimens: [37.4, 52.8, 68.2, 91.6, 113.5, 126.9],
    errLim: 0.5,                 // 仪器误差限（mm）：分度值/2
  },
  caliper: {
    key: 'caliper', name: '游标卡尺', least: 0.02, unit: 'mm',
    est: 0, tol: 0.0101,         // 不估读：末位必为 0.02 的整数倍
    min: 0, max: 50, step: 0.02,  // 合拢 0 mm 可看零位；试件 10 ~ 50 mm
    vernierDivs: 50, vernierSpan: 49,
    decimals: 2,
    specimens: [12.34, 18.56, 23.78, 31.20, 42.86, 27.44],
    errLim: 0.02,
  },
  micro: {
    key: 'micro', name: '螺旋测微器（千分尺）', least: 0.01, unit: 'mm',
    est: 1, tol: 0.0051,         // 估读到 0.001 mm
    min: 0, max: 10, step: 0.01, // 试件长度 0.000 ~ 10.000 mm，默认试件 5.000 mm
    pitch: 0.5, drumDivs: 50,
    decimals: 3,
    specimens: [5.000, 6.23, 7.48, 2.86, 8.15, 9.37],
    errLim: 0.004,
  },
};

export const KINDS = ['ruler', 'caliper', 'micro'];

export function fmt(v, n = 2) {
  if (!isFinite(v)) return '—';
  return Number(v).toFixed(n);
}
export function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
/** 按 step 对齐（消除浮点毛刺） */
export function snap(v, step) {
  return Math.round(v / step) * step;
}

/* ══════════════════════════ 读数分解（供放大窗 / 3D / 判题共用） */

/** 米尺：端点位置（mm）→ 整毫米刻线 + 估读小数部分 */
export function rulerParts(posMm) {
  const whole = Math.floor(posMm);
  return { whole, frac: posMm - whole, value: posMm };
}

/** 游标卡尺：位置（mm）→ 主尺整毫米 + 对齐格号 k（0..49） */
export function caliperParts(posMm) {
  const v = snap(posMm, INSTR.caliper.least);
  const main = Math.floor(v + 1e-9);
  let k = Math.round((v - main) / INSTR.caliper.least);
  if (k >= INSTR.caliper.vernierDivs) { k = 0; }
  return { main, k, value: main + k * INSTR.caliper.least };
}

/** 千分尺：位置（mm）→ 套筒读数（0.5 mm 步进）+ 微分筒格号（0..49） */
export function microParts(posMm) {
  const v = snap(posMm, INSTR.micro.least);
  const pitch = INSTR.micro.pitch;
  const turns = Math.floor(v / pitch + 1e-9);
  const sleeve = turns * pitch;
  let drum = Math.round((v - sleeve) / INSTR.micro.least);
  if (drum >= INSTR.micro.drumDivs) { drum = 0; }
  return { sleeve, whole: Math.floor(sleeve + 1e-9), half: sleeve - Math.floor(sleeve + 1e-9) > 1e-9,
    drum, value: sleeve + drum * INSTR.micro.least };
}

/** 统一入口：给定仪器与位置，返回读数分解 */
export function partsOf(kind, posMm) {
  if (kind === 'ruler') return rulerParts(posMm);
  if (kind === 'caliper') return caliperParts(posMm);
  return microParts(posMm);
}

/** 该仪器要求的最小书写单位（mm） */
export function quantum(kind) {
  return kind === 'ruler' ? 0.1 : kind === 'caliper' ? 0.02 : 0.001;
}

/**
 * 判定学生填写的读数。
 * @returns {{ok:boolean, msg:string, diff:number, digits:boolean}}
 */
export function checkReading(kind, text, truth) {
  const inst = INSTR[kind];
  const s = String(text == null ? '' : text).trim().replace(/,/g, '');
  if (!s) return { ok: false, msg: '先填入读数', diff: NaN, digits: false };
  const val = Number(s);
  if (!isFinite(val)) return { ok: false, msg: '读数要写成数字（单位 mm）', diff: NaN, digits: false };
  if (val < inst.min || val > inst.max) {
    return { ok: false, msg: `超出量程 ${inst.min} ~ ${inst.max} mm`, diff: NaN, digits: false };
  }

  // ── 有效数字（书写位数）判定
  const dec = s.indexOf('.') >= 0 ? s.split('.')[1].replace(/\s/g, '').length : 0;
  let digits = false;
  if (kind === 'ruler') {
    digits = dec === 1;
    if (!digits) return { ok: false, msg: '米尺分度值 1 mm，要估读到 0.1 mm —— 写到小数点后 1 位', diff: NaN, digits: false };
  } else if (kind === 'caliper') {
    digits = dec === 2;
    if (!digits) return { ok: false, msg: '游标卡尺精度 0.02 mm，不估读 —— 写到小数点后 2 位', diff: NaN, digits: false };
    if (Math.abs(val / 0.02 - Math.round(val / 0.02)) > 1e-6) {
      return { ok: false, msg: '读数必须是 0.02 mm 的整数倍（末位 0/2/4/6/8）', diff: NaN, digits: false };
    }
  } else {
    digits = dec === 3;
    if (!digits) return { ok: false, msg: '千分尺分度值 0.01 mm，要估读到 0.001 mm —— 写到小数点后 3 位', diff: NaN, digits: false };
    if (Math.abs(val / 0.01 - Math.round(val / 0.01)) > 1e-6) {
      return { ok: false, msg: '前两位必须是 0.01 mm 的整数倍（第三位才是估读位）', diff: NaN, digits: false };
    }
  }

  const diff = val - truth;
  const ok = Math.abs(diff) <= inst.tol;
  const d = fmt(Math.abs(diff), 3);
  if (!ok) {
    return {
      ok: false, diff, digits: true,
      msg: diff > 0 ? `读数偏大 ${d} mm —— 再看一遍刻线` : `读数偏小 ${d} mm —— 再看一遍刻线`,
    };
  }
  return { ok: true, diff, digits: true, msg: `正确！与真值相差 ${d} mm` };
}

/** 读数解析（给"分解说明"用，不写死答案时 hide=true） */
export function explain(kind, posMm) {
  if (kind === 'ruler') {
    const p = rulerParts(posMm);
    return `${p.whole} mm + 估读 ${fmt(p.frac, 1)} mm = ${fmt(p.value, 1)} mm`;
  }
  if (kind === 'caliper') {
    const p = caliperParts(posMm);
    return `主尺 ${p.main} mm + 游标第 ${p.k} 格 × 0.02 mm = ${fmt(p.value, 2)} mm`;
  }
  const p = microParts(posMm);
  return `套筒 ${fmt(p.sleeve, 1)} mm${p.half ? '（半毫米线已露出）' : ''} + 微分筒第 ${p.drum} 格 × 0.01 mm = ${fmt(p.value, 2)}(0) mm`;
}

/* ══════════════════════════ 统计 */

/** 一组记录的统计：平均值、样本标准差、平均绝对误差 */
export function stats(list) {
  const n = list.length;
  if (!n) return { n: 0, mean: NaN, sd: NaN, mae: NaN, maxErr: NaN };
  const mean = list.reduce((a, r) => a + r.read, 0) / n;
  let ss = 0, ae = 0, mx = 0;
  for (const r of list) {
    ss += (r.read - mean) ** 2;
    const e = Math.abs(r.err || 0);
    ae += e;
    mx = Math.max(mx, e);
  }
  return { n, mean, sd: n > 1 ? Math.sqrt(ss / (n - 1)) : 0, mae: ae / n, maxErr: mx };
}
