/**
 * 放大读数窗 —— 把三种量具的刻线画成大图，让学生真正"读"出来。
 * 这里只画刻线与指针，不写答案；提交后才由 opts.reveal 显示分解式。
 *
 * ★ 画布高度取 CSS 实际高度（窄屏 132px），不再固定 148px —— 否则位图被竖向压扁。
 * ★ 卡尺主尺按实物标 cm（1 大格 = 10 mm），与 3D 卡尺一致；游标格号 0~9。
 * ★ 千分尺：套筒只画"露出来"的刻线（≤ 微分筒边缘），微分筒 50 格沿圆周展开成横排，
 *   基准线水平穿过 —— 基准线与哪一条微分筒刻线相交，哪一格就是对齐格。
 */
import { theme } from './theme.js';
import { INSTR, rulerParts, caliperParts, microParts, fmt } from '../core/length.js';

const C = theme.chart;   // 就地改写的令牌引用：切主题后自然用新色

function setup(canvas) {
  const box = canvas.getBoundingClientRect();
  const w = Math.max(220, box.width || 420);
  const h = Math.max(120, Math.round(box.height || 148));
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
  let x0 = Math.max(INSTR.ruler.min - 2, Math.floor(posMm) - 8);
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

  // 每 1 mm 一根刻线；5/10 mm 加长，10 mm 标数
  for (let mm = Math.ceil(x0); mm <= Math.floor(x1); mm++) {
    const x = X(mm);
    const major = mm % 10 === 0;
    const mid = mm % 5 === 0;
    line(ctx, x, base, x, base - (major ? 26 : mid ? 18 : 11), C.label, major ? 1.5 : 1);
    if (major) label(ctx, String(mm), x, base - 32, C.label);
  }
  // 薄板右端线（红色）——落在两刻线之间，需要估读
  const xe = X(posMm);
  line(ctx, xe, base + 5, xe, base - 34, C.rose, 2);
  ctx.fillStyle = C.rose;
  ctx.beginPath(); ctx.moveTo(xe, base + 6); ctx.lineTo(xe - 5, base + 14); ctx.lineTo(xe + 5, base + 14); ctx.closePath(); ctx.fill();
  const lx = Math.min(w - pad - 50, Math.max(pad + 50, xe));
  label(ctx, '薄板右端 → 估读', lx, base + 25, C.rose, 'center', 9.5);
  // 左下角标注单位
  label(ctx, '薄板长度 = 右端刻线读数（mm）', pad, 13, C.label, 'left', 8.5);
}

/* ══════════════════════════ 游标卡尺：主尺 cm 标数 + 50 分度游标 */

function drawCaliper(canvas, posMm, opts = {}) {
  const { ctx, w, h } = setup(canvas);
  const p = caliperParts(posMm);
  const x0 = Math.max(0, p.main - 2);
  const x1 = Math.min(INSTR.caliper.max + 8, p.main + 52);
  const pad = 14;
  const X = (mm) => pad + ((mm - x0) / (x1 - x0)) * (w - 2 * pad);
  const vx = (i) => X(p.main + p.k * 0.02 + i * 0.98);

  const mainNumY = Math.round(18 + h * 0.145);   // 主尺数字基线
  const mainBase = mainNumY + 26;                // 主尺基线（刻线向上）
  const vernTop = mainBase + 13;                 // 游标条顶边（刻线向下）
  const vernNumY = vernTop + 25;                 // 游标数字基线
  const tagY = Math.min(h - 4, vernNumY + 17);   // 底部标注行
  const topRow = 11;

  // 图例
  label(ctx, '主尺 cm（1 小格 1 mm）｜ 游标 50 格 × 0.02 mm', pad, topRow, C.label, 'left', 8.5);

  // 主尺尺身
  ctx.fillStyle = C.grid; ctx.globalAlpha = 0.30;
  ctx.fillRect(pad - 4, mainNumY - 12, w - 2 * pad + 8, mainBase - mainNumY + 17);
  ctx.globalAlpha = 1;

  // 主尺刻线：1 mm 短线、5 mm 中线、10 mm 长线并标 cm 数（与实物一致）
  for (let mm = Math.ceil(x0); mm <= Math.floor(x1); mm++) {
    const x = X(mm);
    const big = mm % 10 === 0, mid = mm % 5 === 0;
    line(ctx, x, mainBase, x, mainBase - (big ? 24 : mid ? 16 : 10), C.label, big ? 1.5 : 1);
    if (big) label(ctx, String(mm / 10), x, mainNumY, C.label, 'center', 10);
  }
  line(ctx, pad - 4, mainBase, w - pad + 4, mainBase, C.label, 1.3);

  // 游标条（下横梁）：顶边贴主尺下方，刻线自顶边向下
  const vLeft = Math.max(pad - 4, vx(0) - 5);
  const vRight = Math.min(w - pad + 4, vx(50) + 5);
  ctx.fillStyle = C.grid; ctx.globalAlpha = 0.26;
  ctx.fillRect(vLeft, vernTop - 3, vRight - vLeft, vernNumY + 8 - (vernTop - 3));
  ctx.globalAlpha = 1;
  line(ctx, vLeft, vernTop - 3, vRight, vernTop - 3, C.label, 1.0);
  for (let i = 0; i <= 50; i++) {
    const x = vx(i);
    if (x < vLeft || x > vRight) continue;
    const big = i % 5 === 0;
    line(ctx, x, vernTop - 3, x, vernTop - 3 + (big ? 14 : 8), C.label, big ? 1.3 : 0.8);
    if (big && i < 50) label(ctx, String(i / 5), x, vernNumY, C.label, 'center', 9);
  }

  // 游标零线（决定主尺整毫米）：青色光标
  const x0v = vx(0);
  line(ctx, x0v, vernNumY + 3, x0v, mainNumY - 10, C.cyan, 1.6);
  label(ctx, '游标 0', Math.min(w - pad - 20, Math.max(pad + 20, x0v)), mainNumY - 14, C.cyan, 'center', 9);

  // 与主尺刻线对齐的那条游标刻线：玫红高亮带 + 竖线 + 底标
  const xk = vx(p.k);
  ctx.fillStyle = C.rose; ctx.globalAlpha = 0.16;
  ctx.fillRect(xk - 4.5, mainNumY - 9, 9, vernNumY + 6 - (mainNumY - 9));
  ctx.globalAlpha = 1;
  line(ctx, xk, mainNumY - 9, xk, vernNumY + 3, C.rose, 1.7);
  ctx.fillStyle = C.rose;
  ctx.beginPath(); ctx.arc(xk, mainBase, 2.8, 0, Math.PI * 2); ctx.fill();
  label(ctx, '对齐刻线', Math.min(w - pad - 26, Math.max(pad + 26, xk)), tagY, C.rose, 'center', 9);
}

/* ══════════════════════════ 千分尺：套筒（只画露出段）+ 微分筒 50 格展开 */

function drawMicrometer(canvas, posMm, opts = {}) {
  const { ctx, w, h } = setup(canvas);
  const p = microParts(posMm);
  const left = 14, gap = 18;
  const drumW = Math.min(214, Math.max(150, Math.round(w * 0.50)));
  const d1 = w - 8, d0 = d1 - drumW, s1 = d0 - gap;
  const axisY = h - 50;

  // 套筒窗口：跨 5.6 mm；窗口随微分筒边缘连续滚动（边缘始终留在窗内距右 0.6 mm 处）
  // ★ 边缘位置 = 螺杆伸出量 p.value（0.01 mm 连续），不能用套筒量化读数 p.sleeve（0.5 mm 才跳一次）
  const span = 5.6;
  const edge = p.value;
  const lo = Math.max(0, edge + 0.6 - span), hi = lo + span;
  const X = (mm) => left + ((mm - lo) / (hi - lo)) * (s1 - left);
  const xe = X(edge);                          // 微分筒边缘：套筒刻度只露出到 xe

  // ── 套筒底：露出段（亮）+ 被微分筒遮住段（暗 + 斜线）
  ctx.fillStyle = C.grid; ctx.globalAlpha = 0.30;
  ctx.fillRect(left - 6, axisY - 34, xe - left + 6, 58);
  ctx.globalAlpha = 0.60;
  ctx.fillRect(xe, axisY - 34, s1 - xe + 4, 58);
  ctx.globalAlpha = 1;
  ctx.save();
  ctx.beginPath(); ctx.rect(xe, axisY - 34, s1 - xe + 4, 58); ctx.clip();
  ctx.strokeStyle = C.label; ctx.globalAlpha = 0.22; ctx.lineWidth = 1;
  for (let x = xe - 60; x < s1 + 6; x += 7) {
    ctx.beginPath(); ctx.moveTo(x, axisY + 24); ctx.lineTo(x + 58, axisY - 34); ctx.stroke();
  }
  ctx.restore(); ctx.globalAlpha = 1;

  // ── 整毫米线（★ 只画露出的：刻线位置 mm ≤ 微分筒边缘 edge），每 5 mm 加长并标数
  for (let mm = Math.ceil(lo); mm <= Math.floor(hi + 1e-9); mm++) {
    if (mm > edge + 1e-9 || mm > 10) continue;
    const x = X(mm);
    const big = mm % 5 === 0;
    line(ctx, x, axisY, x, axisY - (big ? 21 : 14), C.label, big ? 1.5 : 1);
    if (big) label(ctx, String(mm), x, axisY - 25, C.label, 'center', 10);
  }
  // ── 半毫米线（★ 只画露出的：mm + 0.5 ≤ edge），琥珀色
  for (let mm = Math.ceil(lo) - 1; mm <= Math.floor(hi + 1e-9); mm++) {
    const hx = mm + 0.5;
    if (hx < lo - 1e-9 || hx > edge + 1e-9 || hx > 10) continue;
    const x = X(hx);
    line(ctx, x, axisY, x, axisY + 11, C.amber, 1.3);
  }

  // ── 微分筒：50 格沿圆周展开成横排（竖线），0 在左、45 在右
  const yT = 12, yB = h - 26;
  ctx.fillStyle = C.grid; ctx.globalAlpha = 0.40;
  ctx.fillRect(d0, yT, drumW, yB - yT);
  ctx.globalAlpha = 1;
  const DX = (i) => d0 + (i / 50) * drumW;
  for (let i = 0; i < 50; i++) {
    const x = DX(i);
    const big = i % 5 === 0;
    line(ctx, x, yT, x, yT + (big ? 24 : 13), C.label, big ? 1.4 : 0.9);
    if (big) label(ctx, String(i), x, yT + 36, C.label, 'center', 9);
  }
  // 对齐格：整条玫红竖线 + 与基准线的交点
  const xk = DX(p.drum);
  ctx.fillStyle = C.rose; ctx.globalAlpha = 0.16;
  ctx.fillRect(xk - 5, yT, 10, yB - yT);
  ctx.globalAlpha = 1;
  line(ctx, xk, yT, xk, yB, C.rose, 1.8);

  // ── 微分筒边缘（露出段与遮住段的分界）
  line(ctx, xe, axisY - 32, xe, axisY + 22, C.label, 1.8);

  // ── 套筒基准线：水平贯穿套筒与微分筒展开条（对齐格 = 与它相交的那条竖线）
  line(ctx, left - 6, axisY, d1, axisY, C.cyan, 1.5);
  ctx.fillStyle = C.rose;
  ctx.beginPath(); ctx.arc(xk, axisY, 3.2, 0, Math.PI * 2); ctx.fill();

  // ── 文字标注
  const edgeRight = xe > s1 - 54;
  label(ctx, '微分筒边缘', edgeRight ? Math.min(s1, xe + 2) : xe + 4, axisY - 38,
    C.label, edgeRight ? 'right' : 'left', 8.5);
  const tagLeft = xk < d0 + 46, tagRight = xk > d1 - 46;
  label(ctx, '基准线所指格',
    tagLeft ? xk + 4 : tagRight ? Math.min(d1, xk + 4) : xk, yB + 13, C.rose,
    tagLeft ? 'left' : tagRight ? 'right' : 'center', 8.5);
  label(ctx, '套筒：整毫米 ↑ ｜ 半毫米 ↓（琥珀）', left - 4, h - 6, C.label, 'left', 8);
}

/** 对外统一入口 */
export function drawGauge(canvas, kind, posMm, opts = {}) {
  if (!canvas) return;
  if (kind === 'ruler') drawRuler(canvas, posMm, opts);
  else if (kind === 'caliper') drawCaliper(canvas, posMm, opts);
  else drawMicrometer(canvas, posMm, opts);
}
