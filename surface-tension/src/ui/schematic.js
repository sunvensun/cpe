/**
 * 原理示意图（画中画）
 * ════════════════════════════════════════════════════════════════════════
 * 逻辑画布 660 × 500，左右两栏：
 *   左栏（0 ~ 318）  过环的竖直剖面：环的两个管截面 + 液膜 + 三个力
 *                    —— 画的就是"拉脱那一刻到底是谁在拉谁"
 *   右栏（322 ~ 660）拉脱曲线 U–h：实测散点 + 理论曲线 + 峰值/断裂标注
 *
 * ⚠ 逻辑画布比例必须与 CSS 的 aspect-ratio 严格一致（660 : 500）。
 *   只写死像素高度的话，宽高比会随面板宽度漂移，传进来的 r.h 就偏离设计值，
 *   按 h 布局的底部图例会掉到画布外被裁掉。
 * ════════════════════════════════════════════════════════════════════════
 */
import { theme } from './theme.js';
import {
  RING_D_OUT, RING_D_IN, RING_WALL, RING_H, CONTACT_LEN, FILM_BREAK_H, H_MIN, H_MAX,
  RING_MASS, G, T_DEFAULT, waterSurfaceTension,
} from '../core/tension.js';

export const DIAG_CANVAS = { w: 660, h: 500 };

// 颜色来自主题令牌：切浅色主题后，剖面里的金属 / 水体 / 液膜与曲线一起换色。
const COL = theme.diagram;

const F = (size, weight = 600, mono = true) => `${weight} ${size}px ${mono
  ? '"JetBrains Mono", Consolas, monospace'
  : '"Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif'}`;

function txt(ctx, s, x, y, { size = 11, color = COL.label, align = 'left', baseline = 'middle', mono = false, weight = 600 } = {}) {
  ctx.font = F(size, weight, mono);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.fillText(s, x, y);
}

function arrow(ctx, x0, y0, x1, y1, { color = COL.amber, lw = 2.2, head = 6 } = {}) {
  const a = Math.atan2(y1 - y0, x1 - x0);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x1 - head * Math.cos(a - 0.42), y1 - head * Math.sin(a - 0.42));
  ctx.lineTo(x1 - head * Math.cos(a + 0.42), y1 - head * Math.sin(a + 0.42));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function dimLine(ctx, x, y0, y1, label, { color = COL.label, side = 1 } = {}) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 3]);
  ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y1); ctx.stroke();
  ctx.restore();
  ctx.beginPath();
  ctx.moveTo(x - 4 * side, y0); ctx.lineTo(x + 4 * side, y0);
  ctx.moveTo(x - 4 * side, y1); ctx.lineTo(x + 4 * side, y1);
  ctx.strokeStyle = color; ctx.lineWidth = 1.2; ctx.stroke();
  if (label) txt(ctx, label, x + 7 * side, (y0 + y1) / 2, { size: 9, color, mono: true });
}

// ══════════════════════════════════════════════════════════════════ 主入口
export function drawDiagram(ctx, w, h, s = {}) {
  ctx.clearRect(0, 0, w, h);
  const SPLIT = 318;

  // 分隔线
  ctx.strokeStyle = COL.grid;
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(SPLIT, 14); ctx.lineTo(SPLIT, h - 36); ctx.stroke();

  if (s.mode === 'calib') drawCalibSection(ctx, 0, 0, SPLIT, h, s);
  else drawPullSection(ctx, 0, 0, SPLIT, h, s);

  drawCurvePanel(ctx, SPLIT, 0, w - SPLIT, h, s);

  // 底部图例（按 h 布局 —— 逻辑高度 500 必须与 CSS 比例一致，否则会被裁掉）
  txt(ctx, s.mode === 'calib'
    ? '定标：U = k·m，斜率即灵敏度 k（mV/g）'
    : '拉脱：F = α·L，L = π(D₁ + D₂) 是内圈 + 外圈两条接触线',
  w / 2, h - 16, { size: 10.5, color: COL.label, align: 'center' });
}

// ───────────────────────────────────────── 左栏 · 砝码定标剖面
function drawCalibSection(ctx, x0, y0, W, H, s) {
  const cx = x0 + W / 2;
  const baseY = y0 + 320;

  txt(ctx, '剖面 · 砝码定标', x0 + 18, y0 + 26, { size: 11.5, color: COL.cyan, mono: false, weight: 650 });
  txt(ctx, '（定标时把玻璃皿移开，换挂砝码盘）', x0 + 18, y0 + 46, { size: 9.5, color: COL.label, mono: false });

  // 传感器吊杆
  ctx.strokeStyle = COL.metal;
  ctx.lineWidth = 5;
  ctx.beginPath(); ctx.moveTo(cx, y0 + 66); ctx.lineTo(cx, y0 + 132); ctx.stroke();

  // 砝码盘（浅碟）
  const panW = 130, panTop = baseY - 66;
  ctx.beginPath();
  ctx.moveTo(cx - panW / 2, panTop);
  ctx.lineTo(cx - panW / 2 + 14, panTop + 26);
  ctx.lineTo(cx + panW / 2 - 14, panTop + 26);
  ctx.lineTo(cx + panW / 2, panTop);
  ctx.strokeStyle = COL.metal;
  ctx.lineWidth = 3.5;
  ctx.stroke();
  ctx.beginPath(); ctx.moveTo(cx, y0 + 132); ctx.lineTo(cx, panTop); ctx.stroke();

  // 砝码（按当前质量画几片）
  const n = Math.round((s.mass || 0) * 1e3 / 0.5);       // 0.5 g 一片
  for (let i = 0; i < n; i++) {
    const yy = panTop - 4 - i * 11;
    ctx.fillStyle = i % 2 ? COL.brass : COL.steel;
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.rect(cx - 34, yy - 9, 68, 9);
    ctx.fill();
    ctx.stroke();
  }
  if (n) {
    txt(ctx, `${(n * 0.5).toFixed(2)} g`, cx + 44, panTop - 6 - (n - 1) * 5.5,
      { size: 11, color: COL.amber, mono: true });
  } else {
    txt(ctx, '空盘（已置零）', cx, panTop - 16, { size: 10, color: COL.label, mono: false, align: 'center' });
  }

  // 力箭头
  arrow(ctx, cx, baseY + 26, cx, baseY - 4, { color: COL.amber });
  txt(ctx, `F = ${((s.mass || 0) * G * 1e3).toFixed(3)} mN`, cx + 8, baseY + 16, { size: 10, color: COL.amber });

  // 读数
  const bx = x0 + 18, by = y0 + H - 92;
  ctx.fillStyle = COL.boxBg;          // 图例底：深色主题是暗玻璃，浅色是白纸
  ctx.fillRect(bx - 8, by - 20, W - 36, 76);
  ctx.strokeStyle = COL.grid; ctx.lineWidth = 1; ctx.strokeRect(bx - 8, by - 20, W - 36, 76);
  txt(ctx, `m = ${((s.mass || 0) * 1e3).toFixed(2)} g`, bx, by, { size: 11, color: COL.txt });
  txt(ctx, `U = ${(s.U ?? 0).toFixed(2)} mV`, bx, by + 20, { size: 11, color: COL.mint });
  txt(ctx, '斜率 dU/dm 就是灵敏度 k', bx, by + 40, { size: 9.5, color: COL.label, mono: false });
}

// ───────────────────────────────────────── 左栏 · 拉脱受力剖面
function drawPullSection(ctx, x0, y0, W, H, s) {
  const cx = x0 + W / 2;
  const PXMM = 4.6;                       // 每毫米多少像素（剖面缩放）
  const surfY = y0 + 300;                 // 自由液面的 y
  const hMm = (s.h || 0) * 1e3;
  // h 的定义是"**环底面**高出液面多少"，所以底面 y 直接由 h 给出，筒顶再往上一个筒高
  const ringBotY = surfY - hMm * PXMM;
  const ringH = RING_H * 1e3 * PXMM;            // 筒高 5 mm → 23 px
  const ringTopY = ringBotY - ringH;
  const wallPx = RING_WALL * 1e3 * PXMM;        // 壁厚 1 mm → 4.6 px

  txt(ctx, '剖面 · 拉脱受力', x0 + 18, y0 + 26, { size: 11.5, color: COL.cyan, mono: false, weight: 650 });
  txt(ctx, '（沿一条直径剖开：左右各是筒壁截面，壁厚 1.0 mm · 筒高 5.0 mm）',
    x0 + 18, y0 + 46, { size: 9.5, color: COL.label, mono: false });

  // ── 水体
  ctx.fillStyle = COL.water;
  ctx.fillRect(x0 + 12, surfY, W - 24, H - surfY - 40);
  ctx.strokeStyle = COL.waterLine;
  ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(x0 + 12, surfY); ctx.lineTo(x0 + W - 12, surfY); ctx.stroke();
  txt(ctx, '自由液面', x0 + 16, surfY + 14, { size: 9, color: COL.waterLine, mono: false });

  // ── 两个筒壁截面（左右对称）
  const halfOut = (RING_D_OUT / 2) * 1e3 * PXMM;
  const halfIn = (RING_D_IN / 2) * 1e3 * PXMM;
  const rings = [
    { x: cx - (halfOut + halfIn) / 2, side: -1 },
    { x: cx + (halfOut + halfIn) / 2, side: 1 },
  ];

  // ── 液膜：每个筒壁截面下方两条边（内表面 / 外表面）连到液面 —— 两条接触线
  const filmOn = hMm > 0 && s.neck > 0;
  if (filmOn) {
    ctx.save();
    ctx.strokeStyle = COL.film;
    ctx.lineWidth = 1.6;
    ctx.globalAlpha = 0.35 + 0.65 * (s.ramp ?? 1) * (s.neck ?? 1);
    for (const r of rings) {
      const xo = r.x + r.side * wallPx * 0.5;    // 外壁那条接触线
      const xi = r.x - r.side * wallPx * 0.5;    // 内壁那条接触线
      ctx.beginPath();
      ctx.moveTo(xo, ringBotY);
      ctx.quadraticCurveTo(xo + r.side * 10 * (s.neck ?? 1), (ringBotY + surfY) / 2, xo + r.side * 4, surfY);
      ctx.moveTo(xi, ringBotY);
      ctx.quadraticCurveTo(xi + r.side * 10 * (s.neck ?? 1), (ringBotY + surfY) / 2, xi + r.side * 4, surfY);
      ctx.stroke();
    }
    ctx.restore();
  }

  // ── 筒壁截面：矩形（宽 = 壁厚 1 mm，高 = 筒高 5 mm）
  for (const r of rings) {
    ctx.fillStyle = COL.ringWall;
    ctx.fillRect(r.x - wallPx / 2, ringTopY, wallPx, ringH);
    ctx.strokeStyle = COL.ringStroke;
    ctx.lineWidth = 1.2;
    ctx.strokeRect(r.x - wallPx / 2, ringTopY, wallPx, ringH);
  }

  // ── 吊丝（三根并一股，这里画成两条斜线）+ 传感器横臂
  ctx.strokeStyle = COL.metal;
  ctx.lineWidth = 1.4;
  for (const r of rings) {
    ctx.beginPath();
    ctx.moveTo(r.x, ringTopY);
    ctx.lineTo(cx + r.side * 16, y0 + 104);
    ctx.stroke();
  }
  ctx.lineWidth = 5;
  ctx.beginPath(); ctx.moveTo(cx - 44, y0 + 92); ctx.lineTo(cx + 44, y0 + 92); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(cx, y0 + 60); ctx.lineTo(cx, y0 + 92); ctx.stroke();

  // ── 三个力：F 向上、mg 与 f 向下
  const fTop = y0 + 60;
  arrow(ctx, cx, y0 + 148, cx, fTop + 6, { color: COL.amber, lw: 2.4 });
  txt(ctx, 'F（传感器拉力）', cx + 9, y0 + 120, { size: 10, color: COL.amber, mono: false });

  const wCol = COL.violet;
  arrow(ctx, cx - 20, ringBotY + 8, cx - 20, ringBotY + 54, { color: wCol, lw: 2 });
  txt(ctx, 'mg', cx - 26, ringBotY + 38, { size: 10, color: wCol, align: 'right' });

  const fCol = COL.mint;
  for (const r of rings) {
    arrow(ctx, r.x + r.side * 12, ringBotY + 8, r.x + r.side * 12, ringBotY + 52, { color: fCol, lw: 2 });
  }
  txt(ctx, 'f = αL', cx, ringBotY + 74, { size: 10, color: fCol, align: 'center' });

  // ── 尺寸标注 D₁ / D₂：**画在筒的上方**。
  //    ⚠ 别画在筒下方：那里是水体，再往下 100 px 就是左下角的读数框，
  //    标注会被那个深色块整块盖住（旧版就是这样，看着像"尺寸标注消失了"）。
  const dimRow = (y, half, label) => {
    ctx.strokeStyle = COL.label; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(cx - half, y); ctx.lineTo(cx + half, y); ctx.stroke();
    arrow(ctx, cx - half + 10, y, cx - half, y, { color: COL.label, lw: 1, head: 5 });
    arrow(ctx, cx + half - 10, y, cx + half, y, { color: COL.label, lw: 1, head: 5 });
    txt(ctx, label, cx, y - 6, { size: 9, color: COL.label, align: 'center', mono: false });
  };
  dimRow(ringTopY - 62, halfIn, `D₂ = ${(RING_D_IN * 1e3).toFixed(2)} mm（内径）`);
  dimRow(ringTopY - 32, halfOut, `D₁ = ${(RING_D_OUT * 1e3).toFixed(2)} mm（外径）`);

  dimLine(ctx, x0 + W - 40, surfY, ringBotY, `h = ${hMm.toFixed(1)} mm`, { color: COL.cyan, side: -1 });

  // ── 左下角读数
  const bx = x0 + 18, by = y0 + H - 74;
  ctx.fillStyle = COL.boxBg;
  ctx.fillRect(bx - 8, by - 18, W - 36, 64);
  ctx.strokeStyle = COL.grid; ctx.lineWidth = 1; ctx.strokeRect(bx - 8, by - 18, W - 36, 64);
  txt(ctx, `U₁ = ${(s.Uring ?? 0).toFixed(2)} mV（环重）`, bx, by, { size: 10.5, color: COL.txt });
  txt(ctx, `U_max = ${(s.uMax ?? 0).toFixed(2)} mV（峰值）`, bx, by + 18, { size: 10.5, color: COL.mint });
  txt(ctx, `F_α = (U_max − U₁)/k · g   L = π(D₁+D₂) = ${(CONTACT_LEN * 1e3).toFixed(1)} mm`,
    bx, by + 36, { size: 9, color: COL.label, mono: false });
}

// ───────────────────────────────────────── 右栏 · 拉脱 / 定标曲线
function drawCurvePanel(ctx, x0, y0, W, H, s) {
  const padL = 40, padR = 14, padT = 40, padB = 46;
  const iw = W - padL - padR;
  const ih = H - padT - padB;
  const X0 = x0 + padL, Y0 = y0 + padT;

  const calib = s.mode === 'calib';
  const xMin = calib ? 0 : H_MIN * 1e3;
  const xMax = calib ? 5.4 : H_MAX * 1e3;
  const yMax = calib ? 11 : Math.max(8, (s.curveMax ?? 7.4) * 1.06);
  const yMin = calib ? 0 : 3.0;

  const X = (v) => X0 + ((v - xMin) / (xMax - xMin || 1)) * iw;
  const Y = (v) => Y0 + ih - ((v - yMin) / (yMax - yMin || 1)) * ih;

  txt(ctx, calib ? '定标曲线 U–m' : '拉脱曲线 U–h', x0 + 16, y0 + 24,
    { size: 11.5, color: COL.cyan, mono: false, weight: 650 });
  txt(ctx, calib ? 'mV ~ g' : 'mV ~ mm', x0 + W - 16, y0 + 24,
    { size: 9.5, color: COL.label, align: 'right' });

  // 网格
  ctx.strokeStyle = COL.grid; ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = Y0 + (ih * i) / 4;
    ctx.beginPath(); ctx.moveTo(X0, y); ctx.lineTo(X0 + iw, y); ctx.stroke();
    const xx = X0 + (iw * i) / 4;
    ctx.beginPath(); ctx.moveTo(xx, Y0); ctx.lineTo(xx, Y0 + ih); ctx.stroke();
  }
  // 轴
  ctx.strokeStyle = COL.axis; ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.moveTo(X0, Y0); ctx.lineTo(X0, Y0 + ih); ctx.lineTo(X0 + iw, Y0 + ih); ctx.stroke();

  // 刻度
  for (let i = 0; i <= 4; i++) {
    const v = yMax - ((yMax - yMin) * i) / 4;
    txt(ctx, v.toFixed(1), X0 - 5, Y0 + (ih * i) / 4, { size: 8.5, color: COL.label, align: 'right' });
    const xv = xMin + ((xMax - xMin) * i) / 4;
    txt(ctx, calib ? xv.toFixed(1) : xv.toFixed(0), X0 + (iw * i) / 4, Y0 + ih + 13,
      { size: 8.5, color: COL.label, align: 'center' });
  }
  txt(ctx, calib ? 'm / g' : 'h / mm', X0 + iw, Y0 + ih + 30, { size: 9, color: COL.label, align: 'right', mono: false });
  txt(ctx, 'U / mV', X0 - 4, Y0 - 8, { size: 9, color: COL.label, mono: false });

  if (calib) {
    // 定标：散点 + 拟合直线
    for (const p of (s.fitLine || [])) {
      ctx.beginPath();
      ctx.moveTo(X(p.x), Y(p.y0));
      ctx.lineTo(X(p.x), Y(p.y1));
      ctx.strokeStyle = COL.amber; ctx.lineWidth = 1.6; ctx.stroke();
    }
  } else {
    // 拉脱：环重基线、峰值线、断裂线
    if (Number.isFinite(s.Uring)) {
      ctx.save();
      ctx.strokeStyle = 'rgba(167,139,250,0.75)'; ctx.lineWidth = 1.2; ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(X0, Y(s.Uring)); ctx.lineTo(X0 + iw, Y(s.Uring)); ctx.stroke();
      ctx.restore();
      txt(ctx, 'U₁ 环重', X0 + 4, Y(s.Uring) - 8, { size: 8.5, color: COL.violet, mono: false });
    }
    if (Number.isFinite(s.uMax) && s.uMax > 0) {
      ctx.save();
      ctx.strokeStyle = 'rgba(83,255,196,0.8)'; ctx.lineWidth = 1.2; ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(X0, Y(s.uMax)); ctx.lineTo(X0 + iw, Y(s.uMax)); ctx.stroke();
      ctx.restore();
      txt(ctx, 'U_max 峰值', X0 + iw - 4, Y(s.uMax) - 8, { size: 8.5, color: COL.mint, align: 'right', mono: false });
    }
    if (Number.isFinite(s.hBreak)) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255,107,138,0.7)'; ctx.lineWidth = 1.1; ctx.setLineDash([3, 3]);
      const xb = X(s.hBreak);
      ctx.beginPath(); ctx.moveTo(xb, Y0); ctx.lineTo(xb, Y0 + ih); ctx.stroke();
      ctx.restore();
      txt(ctx, '断裂', X(clampPx(s.hBreak, xMin, xMax)) + 4, Y0 + 12, { size: 8.5, color: COL.rose, mono: false });
    }
    // 理论曲线
    if (s.theory) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255,209,102,0.65)'; ctx.lineWidth = 1.3; ctx.setLineDash([4, 4]);
      ctx.beginPath();
      for (let i = 0; i <= 120; i++) {
        const hv = xMin + ((xMax - xMin) * i) / 120;
        const yy = s.theory(hv);
        if (!Number.isFinite(yy)) continue;
        i === 0 ? ctx.moveTo(X(hv), Y(yy)) : ctx.lineTo(X(hv), Y(yy));
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  // 实测散点
  const pts = s.points || [];
  if (pts.length > 1) {
    ctx.strokeStyle = COL.cyan; ctx.lineWidth = 1.5; ctx.globalAlpha = 0.85;
    ctx.beginPath();
    pts.forEach((p, i) => (i === 0 ? ctx.moveTo(X(p.x), Y(p.y)) : ctx.lineTo(X(p.x), Y(p.y))));
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  for (const p of pts) {
    ctx.beginPath();
    ctx.arc(X(p.x), Y(p.y), 3, 0, Math.PI * 2);
    ctx.fillStyle = COL.cyan;
    ctx.shadowColor = COL.cyan; ctx.shadowBlur = 6;
    ctx.fill();
    ctx.shadowBlur = 0;
  }

  // 底部一行结论
  const note = calib
    ? (s.fitK ? `k = ${s.fitK.toFixed(4)} mV/g` : '尚无数据')
    : (s.alpha ? `α = ${(s.alpha * 1e3).toFixed(2)} mN/m　理论 ${(waterSurfaceTension(s.T ?? T_DEFAULT) * 1e3).toFixed(2)}` : '尚无数据');
  txt(ctx, note, x0 + 16, y0 + H - 24, { size: 10, color: COL.txt, mono: true });
  if (!calib) {
    txt(ctx, `环重 ${(RING_MASS * 1e3).toFixed(3)} g · 液膜断裂高度 ≈ ${(FILM_BREAK_H * 1e3).toFixed(1)} mm`,
      x0 + W - 16, y0 + H - 24, { size: 9.5, color: COL.label, align: 'right', mono: false });
  }
}

const clampPx = (v, a, b) => Math.min(b, Math.max(a, v));
