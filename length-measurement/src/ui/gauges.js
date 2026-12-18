/**
 * 放大读数窗 —— 把三种量具的刻线画成大图，让学生真正"读"出来。
 * 这里只画刻线与指针，不写答案；提交后才由 opts.reveal 显示分解式。
 */
import { theme } from './theme.js';
import { INSTR, rulerParts, caliperParts, microParts, fmt } from '../core/length.js';

const C = theme.chart;   // 就地改写的令牌引用：切主题后自然用新色

function setup(canvas, h = 148) {
  const box = canvas.getBoundingClientRect();
  const w = Math.max(220, box.width || 420);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.font = '10px "JetBrains Mono", Consolas, monospace';
  return { ctx, w, h };
}

function line(ctx, x1, y1, x2, y2, color, width = 1) {
  ctx.strokeStyle = color; ctx.lineWidth = width;
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
}

function label(ctx, text, x, y, color, align = 'center', size = 10) {
  ctx.fillStyle = color;
  ctx.font = `${size}px "JetBrains Mono", Consolas, monospace`;
  ctx.textAlign = align; ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, x, y);
}

/* ══════════════════════════ 米尺：1 mm 刻线 + 估读位置 */

function drawRuler(canvas, posMm, opts = {}) {
  const { ctx, w, h } = setup(canvas);
  const p = rulerParts(posMm);
  const span = 26;                              // 显示窗口宽度（mm）
  let x0 = Math.max(0, Math.floor(posMm) - 8);
  let x1 = Math.min(INSTR.ruler.max, x0 + span);
  if (x1 - x0 < span) x0 = Math.max(0, x1 - span);
  const pad = 18;
  const X = (mm) => pad + ((mm - x0) / (x1 - x0)) * (w - 2 * pad);
  const base = h - 40;

  // 尺身
  ctx.fillStyle = C.grid; ctx.globalAlpha = 0.35;
  ctx.fillRect(pad - 4, base - 30, w - 2 * pad + 8, 40);
  ctx.globalAlpha = 1;
  line(ctx, pad - 4, base, w - pad + 4, base, C.label, 1.4);

  // 每 1 mm 一根刻线；5/10 mm 加长，10 mm 标数字
  for (let mm = Math.ceil(x0); mm <= Math.floor(x1); mm++) {
    const x = X(mm);
    const major = mm % 10 === 0;
    const mid = mm % 5 === 0;
    line(ctx, x, base, x, base - (major ? 26 : mid ? 18 : 11), C.label, major ? 1.5 : 1);
    if (major) label(ctx, String(mm), x, base - 32, C.label);
  }
  // 被量物体端线（红色）——落在两刻线之间，需要估读
  const xe = X(posMm);
  line(ctx, xe, base + 6, xe, base - 34, C.rose, 2);
  ctx.fillStyle = C.rose;
  ctx.beginPath(); ctx.moveTo(xe, base + 6); ctx.lineTo(xe - 5, base + 14); ctx.lineTo(xe + 5, base + 14); ctx.closePath(); ctx.fill();
  label(ctx, '端线 → 估读', xe, base + 22, C.rose);
}

/* ══════════════════════════ 游标卡尺：主尺 + 50 分度游标 */

function drawCaliper(canvas, posMm, opts = {}) {
  const { ctx, w, h } = setup(canvas);
  const p = caliperParts(posMm);
  const x0 = Math.max(0, p.main - 2);
  const x1 = Math.min(INSTR.caliper.max + 8, p.main + 52);
  const pad = 16;
  const X = (mm) => pad + ((mm - x0) / (x1 - x0)) * (w - 2 * pad);
  const mainY = h - 66;          // 主尺基线
  const vernY = h - 12;          // 游标基线

  // 主尺刻线
  for (let mm = Math.ceil(x0); mm <= Math.floor(x1); mm++) {
    const x = X(mm);
    const big = mm % 10 === 0;
    line(ctx, x, mainY, x, mainY - (big ? 20 : 10), C.label, big ? 1.4 : 1);
    if (big) label(ctx, String(mm), x, mainY - 24, C.label);
  }
  line(ctx, pad - 4, mainY, w - pad + 4, mainY, C.label, 1.3);

  // 游标：50 格 × 0.98 mm = 49 mm
  const vx = (i) => X(p.main + p.k * 0.02 + i * 0.98);
  line(ctx, vx(0) - 3, vernY, vx(50) + 3, vernY, C.label, 1.3);
  for (let i = 0; i <= 50; i++) {
    const x = vx(i);
    if (x < pad - 2 || x > w - pad + 2) continue;
    const big = i % 5 === 0;
    line(ctx, x, vernY, x, vernY + (big ? 14 : 8), C.label, big ? 1.3 : 0.8);
    if (big && i < 50) label(ctx, String(i / 5), x, vernY + 25, C.label, 'center', 9);
  }
  // 游标零线（决定主尺读数）
  line(ctx, vx(0), vernY - 4, vx(0), mainY - 24, C.cyan, 1.6);
  label(ctx, '游标 0', vx(0), mainY - 31, C.cyan, 'left', 9);
  // 对齐的刻线（暴露"第几格对齐"但不写数值）
  const xk = vx(p.k);
  line(ctx, xk, mainY - 26, xk, vernY + 18, C.rose, 2);
  ctx.fillStyle = C.rose;
  ctx.beginPath(); ctx.arc(xk, mainY - 26, 3.2, 0, Math.PI * 2); ctx.fill();
  label(ctx, '对齐刻线', xk, mainY - 33, C.rose, 'center', 9);
}

/* ══════════════════════════ 千分尺：套筒 + 微分筒 50 格 */

function drawMicrometer(canvas, posMm, opts = {}) {
  const { ctx, w, h } = setup(canvas);
  const p = microParts(posMm);
  const left = 16;
  const drumW = Math.min(118, w * 0.28);
  const axisY = h - 52;
  const sleeveX0 = left, sleeveX1 = w - drumW - 18;
  const span = 3.0;                       // 套筒显示 3 mm
  let s0 = Math.max(0, p.sleeve - 1.2);
  const X = (mm) => sleeveX0 + ((mm - s0) / span) * (sleeveX1 - sleeveX0);

  // 套筒水平基准线
  line(ctx, sleeveX0, axisY, sleeveX1 + 4, axisY, C.label, 1.4);
  // 上方整毫米刻线
  for (let mm = Math.ceil(s0); mm <= s0 + span; mm++) {
    const x = X(mm);
    if (x < sleeveX0 || x > sleeveX1) continue;
    line(ctx, x, axisY, x, axisY - 18, C.label, 1.3);
    label(ctx, String(mm), x, axisY - 24, C.label);
  }
  // 下方半毫米刻线
  for (let mm = Math.ceil(s0) - 1; mm <= s0 + span; mm++) {
    const x = X(mm + 0.5);
    if (x < sleeveX0 || x > sleeveX1) continue;
    line(ctx, x, axisY, x, axisY + 14, C.cyan, 1.3);
  }

  // 微分筒：50 格纵向展开（每 5 格标数）
  const dx0 = sleeveX1 + 12;
  ctx.fillStyle = C.grid; ctx.globalAlpha = 0.35;
  ctx.fillRect(dx0, 12, drumW, h - 34);
  ctx.globalAlpha = 1;
  const dyTop = 20, dyBot = h - 39;
  const Y = (i) => dyBot - (i / 50) * (dyBot - dyTop);   // 0 格在下方，向上数
  for (let i = 0; i <= 50; i++) {
    const y = Y(i);
    const big = i % 5 === 0;
    line(ctx, dx0, y, dx0 + (big ? 15 : 8), y, C.label, big ? 1.3 : 0.9);
    if (big && i < 50) label(ctx, String(i), dx0 + 20, y + 3.5, C.label, 'left', 9);
  }
  line(ctx, dx0, axisY, dx0 + drumW - 2, axisY, C.cyan, 1.4);
  // 基准线对齐的那格
  const yk = Y(p.drum);
  line(ctx, dx0, yk, dx0 + drumW - 2, yk, C.rose, 2);
  label(ctx, '基准线', (dx0 + sleeveX1) / 2 + 4, axisY - 4, C.rose, 'center', 9);
}

/** 对外统一入口 */
export function drawGauge(canvas, kind, posMm, opts = {}) {
  if (!canvas) return;
  if (kind === 'ruler') drawRuler(canvas, posMm, opts);
  else if (kind === 'caliper') drawCaliper(canvas, posMm, opts);
  else drawMicrometer(canvas, posMm, opts);
}
