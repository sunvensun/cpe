/**
 * 仪表面板绘制（Canvas 2D）
 * ════════════════════════════════════════════════════════════════
 * 本模块负责把所有仪器的「面板」画到离屏 canvas 上，交给 3D 场景当纹理使用。
 * 不依赖 three.js，只依赖 physics 引擎里的刻度定义。
 *
 * 统一约定：
 *   · 表盘刻度几何由 dialGeometry() 给出，3D 里的指针必须用同一套参数，
 *     否则指针尖不会落在刻度线上。
 *   · 表盘 0 格在左、100 格在右，与"电流为 0 时指针在最左侧"一致。
 */
import { DIVISIONS, ohmScaleMarks, ohmScaleDiv, rboxDigits, DECADES, fmt } from '../core/circuit.js';

const DEG = Math.PI / 180;
const HALF = 52 * DEG;          // 表盘弧线半张角（共 104°）

// ── 配色（与站点深色仪器风一致）
const C = {
  dialFace: '#efece0',
  dialEdge: '#c9c3b2',
  dialInk: '#1b2228',
  dialSub: '#5d666f',
  dialRed: '#c0392b',
  bezel: '#2b3540',
  panelBg: '#131a20',
  panelEdge: '#2a3641',
  led: '#35d6ff',
  ledDim: 'rgba(53,214,255,0.085)',
  txt: '#c8d6e0',
  txtDim: '#6f8494',
  amber: '#ffd166',
  mint: '#53ffc4',
  rose: '#ff6b8a',
};

// ═══════════════════════════════════════════ 表盘几何（画布与 3D 共用）
export const DIAL_CANVAS = { w: 780, h: 620 };

export function dialGeometry(w = DIAL_CANVAS.w, h = DIAL_CANVAS.h) {
  return {
    cx: w * 0.5,
    cy: h * 0.845,
    r: Math.min(w * 0.415, h * 0.735),
    half: HALF,
  };
}

/** 格数 → 角度（rad，自上方向右为正） */
export function divToAngle(div) {
  return (-1 + (div / DIVISIONS) * 2) * HALF;
}

/** 表盘上的点：格数 + 半径 → 画布坐标 */
export function dialPoint(cx, cy, r, div) {
  const a = divToAngle(div);
  return { x: cx + r * Math.sin(a), y: cy - r * Math.cos(a), a };
}

// ═══════════════════════════════════════════ 通用工具
export function makeCanvas(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  return { canvas, ctx: canvas.getContext('2d') };
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * 画一段文字。
 * halo：先用面板底色给文字描一圈粗边，用来压住从下面穿过的指针线 ——
 * 旋钮刻度环上指针正好指向某个数字，不加这个会让数字被琥珀线糊住。
 */
function labelText(ctx, text, x, y, { size = 26, color = C.txt, weight = 600, align = 'left', font = 'ui', halo = 0 } = {}) {
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.font = `${weight} ${size}px ${font === 'mono'
    ? '"JetBrains Mono", Consolas, monospace'
    : '"Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif'}`;
  if (halo) {
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.lineWidth = halo;
    ctx.strokeStyle = C.panelBg;
    ctx.strokeText(text, x, y);
  }
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

// ═══════════════════════════════════════════ 表头表盘
/**
 * 绘制表头表盘。
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} o
 * @param {'head'|'mA'|'V'|'ohm'} o.mode  当前刻度类型（表头本身 / 改装后的三种表）
 * @param {number} o.w @param {number} o.h
 */
export function drawHeadDial(ctx, o) {
  const { w, h } = o;
  const mode = o.mode || 'head';
  const { cx, cy, r } = dialGeometry(w, h);

  // ── 底
  ctx.clearRect(0, 0, w, h);
  const g = ctx.createRadialGradient(cx, cy - r * 0.4, r * 0.15, cx, cy, r * 1.5);
  g.addColorStop(0, '#fbf9f2');
  g.addColorStop(1, '#e2ddcd');
  ctx.fillStyle = g;
  roundRect(ctx, 6, 6, w - 12, h - 12, 26);
  ctx.fill();
  ctx.strokeStyle = C.dialEdge;
  ctx.lineWidth = 4;
  ctx.stroke();

  // ── 标题
  const titles = {
    head: ['直流微安表', 'G'],
    mA: ['改装电流表', 'mA'],
    V: ['改装电压表', 'V'],
    ohm: ['欧姆表', 'Ω'],
  }[mode];
  labelText(ctx, titles[0], w * 0.5, h * 0.115, { size: 34, color: C.dialInk, weight: 700, align: 'center' });
  labelText(ctx, titles[1], w * 0.5, h * 0.195, {
    size: 26, color: C.dialSub, weight: 600, align: 'center', font: 'mono',
  });

  // ── 弧线
  const a0 = divToAngle(0), a1 = divToAngle(DIVISIONS);
  ctx.beginPath();
  ctx.arc(cx, cy, r * 1.02, -Math.PI / 2 + a0 - 0.0, -Math.PI / 2 + a1, false);
  ctx.strokeStyle = C.dialInk;
  ctx.lineWidth = 3.5;
  ctx.stroke();

  // ── 刻度
  const majorEvery = mode === 'head' ? 10 : 20;
  const numEvery = mode === 'head' ? 10 : 20;

  if (mode !== 'ohm') {
    for (let d = 0; d <= DIVISIONS; d++) {
      const isMajor = d % 10 === 0;
      const isNum = d % numEvery === 0;
      const rIn = isMajor ? r * 0.80 : r * 0.905;
      const rOut = r * 0.995;
      const p1 = dialPoint(cx, cy, rIn, d);
      const p2 = dialPoint(cx, cy, rOut, d);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y);
      ctx.strokeStyle = C.dialInk;
      ctx.lineWidth = isMajor ? (d % majorEvery === 0 ? 3.4 : 2.4) : 1.15;
      ctx.stroke();

      if (isNum) {
        const pt = dialPoint(cx, cy, r * 0.685, d);
        const txt = mode === 'head' ? String(d)
          : mode === 'mA' ? (d / 100).toFixed(1)
            : (d / 100 * 1.5).toFixed(1);
        labelText(ctx, txt, pt.x, pt.y, {
          size: mode === 'head' ? 30 : 28, color: C.dialInk, weight: 600, align: 'center', font: 'mono',
        });
      }
    }
    // 单位
    labelText(ctx, mode === 'head' ? 'μA' : mode === 'mA' ? 'mA' : 'V',
      cx, cy - r * 0.30, { size: 34, color: C.dialInk, weight: 700, align: 'center', font: 'mono' });
  } else {
    // ── 欧姆刻度（反向、非线性，按 R_mid0 = 15 kΩ 印制）
    for (let d = 0; d <= DIVISIONS; d++) {
      const isMajor = d % 10 === 0;
      const rIn = isMajor ? r * 0.80 : r * 0.905;
      const p1 = dialPoint(cx, cy, rIn, d);
      const p2 = dialPoint(cx, cy, r * 0.995, d);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y);
      ctx.strokeStyle = C.dialInk;
      ctx.lineWidth = isMajor ? 2.4 : 1.05;
      ctx.stroke();
    }
    for (const m of ohmScaleMarks()) {
      const d = ohmScaleDiv(m.v);
      const p2 = dialPoint(cx, cy, r * 1.03, d);
      const p1 = dialPoint(cx, cy, m.major ? r * 0.84 : r * 0.93, d);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y);
      ctx.strokeStyle = m.major ? C.dialInk : C.dialSub;
      ctx.lineWidth = m.major ? 3.4 : 1.6;
      ctx.stroke();
      if (m.label) {
        const pt = dialPoint(cx, cy, r * 0.70, d);
        labelText(ctx, m.label, pt.x, pt.y, { size: 26, color: C.dialInk, weight: 600, align: 'center', font: 'mono' });
      }
    }
    // ∞ 在最左
    const pinf = dialPoint(cx, cy, r * 0.70, 0.5);
    labelText(ctx, '∞', pinf.x, pinf.y, { size: 34, color: C.dialInk, weight: 700, align: 'center', font: 'mono' });
    labelText(ctx, 'Ω', cx, cy - r * 0.30, { size: 34, color: C.dialInk, weight: 700, align: 'center', font: 'mono' });
    // 反向标记
    const pl = dialPoint(cx, cy, r * 0.50, 12);
    const pr = dialPoint(cx, cy, r * 0.50, 88);
    ctx.beginPath();
    ctx.moveTo(pl.x, pl.y + 30); ctx.lineTo(pr.x, pr.y + 30);
    ctx.strokeStyle = 'rgba(27,34,40,0.4)';
    ctx.lineWidth = 2; ctx.stroke();
  }

  // ── 精度等级标注
  labelText(ctx, mode === 'ohm' ? '2.5 级　中值 15 kΩ' : '1.0 级　100 格',
    w - 22, h * 0.185, { size: 20, color: C.dialSub, weight: 500, align: 'right' });
  labelText(ctx, '直流 · 电磁系',
    22, h * 0.185, { size: 20, color: C.dialSub, weight: 500 });

  // ── 调零螺钉
  ctx.beginPath();
  ctx.arc(cx, cy + 34, 15, 0, Math.PI * 2);
  ctx.fillStyle = '#cfc9b8'; ctx.fill();
  ctx.strokeStyle = C.dialEdge; ctx.lineWidth = 2; ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx, cy + 24); ctx.lineTo(cx, cy + 44);
  ctx.strokeStyle = '#8b8677'; ctx.lineWidth = 3; ctx.stroke();
  labelText(ctx, '机械调零', cx, cy + 62, { size: 18, color: C.dialSub, weight: 500, align: 'center' });
}

// ═══════════════════════════════════════════ 7 段数码显示
const SEG = {
  0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc',
  5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcfgd',
  '-': 'g', ' ': '', 'E': 'afged', 'r': 'eg', 'o': 'cdeg', '_': 'd',
};

function drawSegChar(ctx, x, y, w, h, ch) {
  const t = Math.max(3, w * 0.19);
  const x0 = x, x1 = x + w, y0 = y, y1 = y + h, ym = (y0 + y1) / 2;
  const segs = {
    a: [[x0 + t * 0.9, y0], [x1 - t * 0.9, y0]],
    b: [[x1, y0 + t * 0.8], [x1, ym - t * 0.5]],
    c: [[x1, ym + t * 0.5], [x1, y1 - t * 0.8]],
    d: [[x0 + t * 0.9, y1], [x1 - t * 0.9, y1]],
    e: [[x0, ym + t * 0.5], [x0, y1 - t * 0.8]],
    f: [[x0, y0 + t * 0.8], [x0, ym - t * 0.5]],
    g: [[x0 + t * 0.9, ym], [x1 - t * 0.9, ym]],
  };
  const on = SEG[ch] ?? '';
  for (const [k, [p1, p2]] of Object.entries(segs)) {
    const lit = on.includes(k);
    ctx.beginPath();
    ctx.moveTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]);
    ctx.lineCap = 'round';
    ctx.lineWidth = t;
    if (lit) {
      ctx.strokeStyle = C.led;
      ctx.shadowColor = C.led;
      ctx.shadowBlur = t * 1.6;
    } else {
      ctx.strokeStyle = C.ledDim;
      ctx.shadowBlur = 0;
    }
    ctx.stroke();
  }
  ctx.shadowBlur = 0;
}

/**
 * 7 段数字的排字比例（相对字高 h）：字宽、字距、小数点占格。
 * drawNumber 与 numberWidth 必须共用这一份 —— 分开写默认值迟早会对不上，
 * 一旦对不上，读数就会在屏上偏左或偏右。
 */
const NUM = { digitW: 0.56, gap: 0.16, dotW: 0.24, dotR: 0.045, dotAt: 0.32 };
const numMetrics = (h) => ({ digitW: h * NUM.digitW, gap: h * NUM.gap, dotW: h * NUM.dotW });

/** 绘制一串 7 段字符，返回占用宽度 */
function drawNumber(ctx, x, y, h, text) {
  const m = numMetrics(h);
  let cx = x;
  for (const ch of text) {
    if (ch === '.') {
      // 7 段管里没有「小数点」这一段，必须自己画一个实心圆点。
      // 只推进游标不画东西的话，「88.2」和「882」在屏上一模一样。
      const r = Math.max(3.2, h * NUM.dotR);
      ctx.beginPath();
      ctx.arc(cx + m.dotW * NUM.dotAt, y + h - r * 0.85, r, 0, Math.PI * 2);
      ctx.fillStyle = C.led;
      ctx.shadowColor = C.led;
      ctx.shadowBlur = r * 2.4;
      ctx.fill();
      ctx.shadowBlur = 0;
      cx += m.dotW;
      continue;
    }
    drawSegChar(ctx, cx, y, m.digitW, h, ch);
    cx += m.digitW + m.gap;
  }
  return cx - x;
}

function numberWidth(text, h) {
  const m = numMetrics(h);
  let wv = 0;
  for (const ch of text) wv += ch === '.' ? m.dotW : m.digitW + m.gap;
  return wv;
}

// ═══════════════════════════════════════════ 数字标准表面板
/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} o
 * @param {string} o.title   例：「标准电流表」
 * @param {string} o.symbol  例：「A」
 * @param {string} o.readout 例：「88.2」
 * @param {string} o.unit    例：「μA」
 * @param {string} o.foot    脚注
 * @param {number} o.w @param {number} o.h
 */
export function drawDigitalPanel(ctx, o) {
  const { w, h } = o;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = C.panelBg;
  roundRect(ctx, 0, 0, w, h, 20); ctx.fill();
  ctx.strokeStyle = C.panelEdge; ctx.lineWidth = 3; ctx.stroke();

  // 标题条
  labelText(ctx, o.title, 28, 40, { size: 30, color: C.txt, weight: 600 });
  ctx.beginPath();
  ctx.arc(w - 46, 40, 24, 0, Math.PI * 2);
  ctx.strokeStyle = C.led; ctx.lineWidth = 2.5; ctx.stroke();
  labelText(ctx, o.symbol, w - 46, 42, { size: 26, color: C.led, weight: 700, align: 'center', font: 'mono' });

  // 显示屏
  const sw = w - 56, sh = h * 0.46, sx = 28, sy = h * 0.24;
  ctx.fillStyle = '#050b10';
  roundRect(ctx, sx, sy, sw, sh, 12); ctx.fill();
  ctx.strokeStyle = '#1d3a46'; ctx.lineWidth = 2; ctx.stroke();

  const dh = sh * 0.56;
  const txt = String(o.readout);
  const nw = numberWidth(txt, dh);
  const uw = o.unit ? 34 + o.unit.length * 20 : 0;
  const startX = sx + Math.max(18, sw - nw - uw - 30);
  const endX = startX + drawNumber(ctx, startX, sy + (sh - dh) / 2, dh, txt);
  if (o.unit) {
    labelText(ctx, o.unit, endX + 14, sy + sh * 0.62, { size: 34, color: C.led, weight: 600, font: 'mono' });
  }

  // 脚注
  labelText(ctx, o.foot || 'DC · 自动量程 · 标准表', 28, h - 30, { size: 21, color: C.txtDim, weight: 500 });
  // 电源指示灯
  ctx.beginPath(); ctx.arc(w - 46, h - 30, 8, 0, Math.PI * 2);
  ctx.fillStyle = C.mint; ctx.shadowColor = C.mint; ctx.shadowBlur = 14; ctx.fill(); ctx.shadowBlur = 0;
}

// ═══════════════════════════════════════════ 电阻箱面板（6 只十进制旋钮）
/**
 * 电阻箱是**旋钮式**的，不是数字表：
 *   · 面板上印 10 个数字（0 在正上方，顺时针每 36° 一个）与一圈刻度；
 *   · 旋钮本体是 3D 的（bench.js 按同一套几何摆放），旋钮上有一根指针；
 *   · 指针所指的数字用琥珀色高亮，倍率印在旋钮上方。
 * 画布与 3D 旋钮共用 rboxDialLayout()，改一个就会一起动。
 */
export const RBOX_CANVAS = { w: 1160, h: 400 };

export function rboxDialLayout(w = RBOX_CANVAS.w, h = RBOX_CANVAS.h) {
  const n = DECADES.length;
  const padX = 30, gap = 16;
  const cellW = (w - padX * 2 - gap * (n - 1)) / n;
  const cy = h * 0.615;
  const r = Math.min(cellW / 2 - 8, cy - h * 0.185);
  const cx = [];
  for (let i = 0; i < n; i++) cx.push(padX + i * (cellW + gap) + cellW / 2);
  return {
    n, padX, gap, cellW, cx, cy, r,
    rKnob: r * 0.40,      // 3D 旋钮半径（画布单位）
    yMul: cy - r - 44,    // 倍率标注的 y
    stepDeg: 360 / 10,    // 每档 36°
  };
}

/** 第 d 档在画布上的角度：自正上方顺时针为正（与 3D 旋钮绕 +y 的转向一致） */
export function rboxDigitAngle(d) {
  return d * (360 / 10) * DEG;
}

export function drawResBoxPanel(ctx, o) {
  const { w, h } = o;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = C.panelBg;
  roundRect(ctx, 0, 0, w, h, 20); ctx.fill();
  ctx.strokeStyle = C.panelEdge; ctx.lineWidth = 3; ctx.stroke();

  labelText(ctx, o.title || '电阻箱', 30, 42, { size: 32, color: C.txt, weight: 600 });
  labelText(ctx, 'RESISTANCE BOX', w - 30, 42, { size: 20, color: C.txtDim, weight: 500, align: 'right' });

  const L = rboxDialLayout(w, h);
  const digits = rboxDigits(o.R ?? 0);

  for (let i = 0; i < L.n; i++) {
    const cx = L.cx[i], cy = L.cy, r = L.r;
    const sel = digits[i];

    // 倍率（印在旋钮上方）
    const mult = DECADES[i] >= 1000 ? `×${DECADES[i] / 1000} k` : `×${DECADES[i]}`;
    labelText(ctx, mult, cx, L.yMul, { size: 26, color: C.txtDim, weight: 600, align: 'center', font: 'mono' });

    // 旋钮凹槽
    const rg = ctx.createRadialGradient(cx, cy - r * 0.25, r * 0.08, cx, cy, r);
    rg.addColorStop(0, '#1c262e');
    rg.addColorStop(1, '#080e13');
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = rg; ctx.fill();
    ctx.strokeStyle = '#24343f'; ctx.lineWidth = 3; ctx.stroke();

    // 旋钮指针在面板上的延续段：把 3D 指针与高亮数字连成一条线。
    // 必须先画线、后画数字 —— 否则线会横穿数字、把读数糊掉。
    const a = rboxDigitAngle(sel);
    ctx.beginPath();
    ctx.moveTo(cx + L.rKnob * 1.02 * Math.sin(a), cy - L.rKnob * 1.02 * Math.cos(a));
    ctx.lineTo(cx + r * 0.82 * Math.sin(a), cy - r * 0.82 * Math.cos(a));
    ctx.strokeStyle = C.amber; ctx.lineWidth = 5; ctx.lineCap = 'round';
    ctx.stroke();

    // 10 个数字 + 刻度：0 在正上方，顺时针
    for (let d = 0; d < 10; d++) {
      const ad = rboxDigitAngle(d);
      const on = d === sel;

      ctx.beginPath();
      ctx.moveTo(cx + r * (on ? 0.82 : 0.875) * Math.sin(ad), cy - r * (on ? 0.82 : 0.875) * Math.cos(ad));
      ctx.lineTo(cx + r * 0.985 * Math.sin(ad), cy - r * 0.985 * Math.cos(ad));
      ctx.strokeStyle = on ? C.amber : '#3d4d59';
      ctx.lineWidth = on ? 6 : 2.4;
      ctx.stroke();

      labelText(ctx, String(d),
        cx + r * 0.66 * Math.sin(ad), cy - r * 0.66 * Math.cos(ad), {
        size: on ? 32 : 24,
        color: on ? C.amber : '#6f8494',
        weight: on ? 700 : 500,
        align: 'center', font: 'mono', halo: on ? 7 : 0,
      });
    }

    // 旋钮中心的内圈装饰（大部分会被 3D 旋钮盖住）
    ctx.beginPath(); ctx.arc(cx, cy, r * 0.30, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,209,102,0.14)'; ctx.lineWidth = 2; ctx.stroke();
  }

  // 总阻值
  const rv = o.R ?? 0;
  labelText(ctx, '总阻值', L.padX, h - 32, { size: 22, color: C.txtDim, weight: 500 });
  labelText(ctx, `${rv.toFixed(1)} Ω`, w - L.padX, h - 32, {
    size: 34, color: C.amber, weight: 700, align: 'right', font: 'mono',
  });
}

// ═══════════════════════════════════════════ 电源面板（0~2 V，指针电压表显示输出）
const PSU_DIAL = { cx: 0.30, cy: 0.60, r: 0.205 };

/** 电源上那只 0~2 V 指针电压表的几何（画布坐标按面板尺寸换算） */
export function psuDialGeometry(w, h) {
  return {
    cx: PSU_DIAL.cx * w,
    cy: PSU_DIAL.cy * h,
    r: PSU_DIAL.r * w,
    half: 55 * DEG,
  };
}

/** 0~2 V 指针电压表的格数：0 V → 0 格，2 V → 100 格 */
export function psuDiv(U) {
  return Math.min(Math.max((U / 2) * 100, 0), 104);
}

// 电压调节旋钮：面板上只印"凹槽 + 刻度环 + 数字"，旋钮本体是 3D 的
const PSU_KNOB = { cx: 0.72, cy: 0.575, r: 0.115, sweep: 140, knobRatio: 0.42 };

export function psuKnobGeometry(w, h) {
  return {
    cx: PSU_KNOB.cx * w,
    cy: PSU_KNOB.cy * h,
    r: PSU_KNOB.r * w,
    sweep: PSU_KNOB.sweep,
    rKnob: PSU_KNOB.r * w * PSU_KNOB.knobRatio,
  };
}

/** 电压 → 旋钮指针角（rad，自正上方顺时针为正；与 3D 旋钮绕 +y 的转向一致） */
export function psuKnobAngle(U) {
  const u = Math.min(Math.max(U / 2, 0), 1);
  return (-1 + u * 2) * PSU_KNOB.sweep * DEG;
}

export function drawPsuPanel(ctx, o) {
  const { w, h } = o;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = C.panelBg;
  roundRect(ctx, 0, 0, w, h, 22); ctx.fill();
  ctx.strokeStyle = C.panelEdge; ctx.lineWidth = 3; ctx.stroke();

  labelText(ctx, o.title || '直流稳压电源', 30, 44, { size: 32, color: C.txt, weight: 650 });
  labelText(ctx, 'DC POWER SUPPLY　0 ~ 2 V', w - 30, 44, { size: 20, color: C.txtDim, weight: 500, align: 'right' });

  // ── 指针电压表
  const d = psuDialGeometry(w, h);
  const faceR = d.r;
  const g = ctx.createRadialGradient(d.cx, d.cy - faceR * 0.4, faceR * 0.15, d.cx, d.cy, faceR * 1.4);
  g.addColorStop(0, '#fbf9f2'); g.addColorStop(1, '#ddd8c7');
  // 表盘开在上半侧（枢轴在下、刻度在上）。canvas 的 +y 向下，
  // 所以「上半圆」是 π~2π 这一段；写成 0.06π~0.94π 会画到下面去。
  ctx.beginPath();
  ctx.arc(d.cx, d.cy, faceR, Math.PI * 1.06, Math.PI * 1.94);
  ctx.closePath();
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = C.dialEdge; ctx.lineWidth = 4; ctx.stroke();

  const a0 = -d.half, a1 = d.half;
  ctx.beginPath();
  ctx.arc(d.cx, d.cy, faceR * 0.86, Math.PI / 2 + a0, Math.PI / 2 + a1, false);
  ctx.strokeStyle = C.dialInk; ctx.lineWidth = 2.5; ctx.stroke();

  for (let i = 0; i <= 20; i++) {
    const frac = i / 20;
    const a = (-1 + frac * 2) * d.half;
    const p1 = { x: d.cx + faceR * 0.72 * Math.sin(a), y: d.cy - faceR * 0.72 * Math.cos(a) };
    const p2 = { x: d.cx + faceR * 0.845 * Math.sin(a), y: d.cy - faceR * 0.845 * Math.cos(a) };
    ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y);
    ctx.strokeStyle = C.dialInk; ctx.lineWidth = i % 5 === 0 ? 3 : 1.3; ctx.stroke();
    if (i % 5 === 0) {
      const pt = { x: d.cx + faceR * 0.60 * Math.sin(a), y: d.cy - faceR * 0.60 * Math.cos(a) };
      labelText(ctx, (frac * 2).toFixed(1), pt.x, pt.y, { size: 21, color: C.dialInk, weight: 600, align: 'center', font: 'mono' });
    }
  }
  labelText(ctx, 'V', d.cx, d.cy - faceR * 0.36, { size: 26, color: C.dialInk, weight: 700, align: 'center', font: 'mono' });
  // 指针不在纹理里画 —— 它是 3D 物体，由 bench.js 按同一套几何摆放

  // ── 电压调节旋钮：凹槽 + 刻度环（旋钮本体是 3D 的）
  const kb = psuKnobGeometry(w, h);
  const kg = ctx.createRadialGradient(kb.cx, kb.cy - kb.r * 0.25, kb.r * 0.08, kb.cx, kb.cy, kb.r);
  kg.addColorStop(0, '#1c262e');
  kg.addColorStop(1, '#080e13');
  ctx.beginPath(); ctx.arc(kb.cx, kb.cy, kb.r, 0, Math.PI * 2);
  ctx.fillStyle = kg; ctx.fill();
  ctx.strokeStyle = '#24343f'; ctx.lineWidth = 3; ctx.stroke();

  // 先画指针延续线，再画刻线与数字（顺序反过来线会横穿数字）
  const ka = psuKnobAngle(o.U);
  ctx.beginPath();
  ctx.moveTo(kb.cx + kb.rKnob * 1.02 * Math.sin(ka), kb.cy - kb.rKnob * 1.02 * Math.cos(ka));
  ctx.lineTo(kb.cx + kb.r * 0.82 * Math.sin(ka), kb.cy - kb.r * 0.82 * Math.cos(ka));
  ctx.strokeStyle = C.amber; ctx.lineWidth = 5; ctx.lineCap = 'round'; ctx.stroke();

  for (let k = 0; k <= 20; k++) {
    const u = k / 10;                     // 每 0.1 V 一根
    const a = psuKnobAngle(u);
    const major = k % 5 === 0;            // 每 0.5 V 一根长刻线
    const r1 = kb.r * (major ? 0.845 : 0.895);
    const p1 = { x: kb.cx + r1 * Math.sin(a), y: kb.cy - r1 * Math.cos(a) };
    const p2 = { x: kb.cx + kb.r * 0.985 * Math.sin(a), y: kb.cy - kb.r * 0.985 * Math.cos(a) };
    ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y);
    ctx.strokeStyle = major ? '#9fb3c1' : '#3d4d59';
    ctx.lineWidth = major ? 4 : 2.2;
    ctx.stroke();
    if (major) {
      const on = Math.abs(u - o.U) < 0.05;      // 指针当前指向的那一档
      labelText(ctx, u.toFixed(1),
        kb.cx + kb.r * 0.635 * Math.sin(a), kb.cy - kb.r * 0.635 * Math.cos(a), {
        size: on ? 26 : 23,
        color: on ? C.amber : '#9fb3c1',
        weight: on ? 700 : 600,
        align: 'center', font: 'mono', halo: on ? 7 : 0,
      });
    }
  }
  labelText(ctx, 'V', kb.cx, kb.cy - kb.r * 0.30, { size: 24, color: C.txtDim, weight: 700, align: 'center', font: 'mono' });
  labelText(ctx, '电压调节', kb.cx, kb.cy + kb.r + 30, { size: 20, color: C.txtDim, weight: 500, align: 'center' });

  // 输出读数（主显示仍是上面那只指针表，这里只是方便学生抄数）
  labelText(ctx, '输出电压', d.cx, d.cy + 44, { size: 20, color: C.txtDim, weight: 500, align: 'center' });
  labelText(ctx, `${o.U.toFixed(3)} V`, d.cx, d.cy + 100, {
    size: 38, color: C.amber, weight: 700, align: 'center', font: 'mono',
  });
}

// ═══════════════════════════════════════════ 名牌 / 标签
export function drawNameplate(ctx, o) {
  const { w, h } = o;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(14,21,27,0.94)';
  roundRect(ctx, 0, 0, w, h, 14); ctx.fill();
  ctx.strokeStyle = o.accent || C.panelEdge; ctx.lineWidth = 3; ctx.stroke();
  labelText(ctx, o.title || '', 22, h * 0.36, { size: 34, color: o.accent || C.txt, weight: 650 });
  if (o.sub) labelText(ctx, o.sub, 22, h * 0.72, { size: 21, color: C.txtDim, weight: 500 });
}

// ═══════════════════════════════════════════ 开关标签
export function drawSwitchLabel(ctx, o) {
  const { w, h } = o;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(14,21,27,0.94)';
  roundRect(ctx, 0, 0, w, h, 14); ctx.fill();
  ctx.strokeStyle = C.panelEdge; ctx.lineWidth = 3; ctx.stroke();
  labelText(ctx, o.title || '开关 K', 22, h * 0.34, { size: 30, color: C.txt, weight: 650 });
  labelText(ctx, o.sub || '', 22, h * 0.70, { size: 23, color: C.amber, weight: 600, font: 'mono' });
}

export { C as INSTRUMENT_COLORS, fmt };
