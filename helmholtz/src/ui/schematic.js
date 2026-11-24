/**
 * 原理示意图（Canvas 2D，画在三维视口的画中画里）
 * ════════════════════════════════════════════════════════════════════════
 * 上半：**过轴剖面**。剖开以后，两个圆形线圈各自退化成两个小圆
 *       （轴上方 R 处、下方 R 处各一个导线截面），一眼看清"同轴、间距 = R"。
 *       轴线下方那条横板是**网格板**的剖面，霍尔探头坐在板面上、沿轴线移动。
 * 下半：轴线上磁感应强度的分布 B(x)，并把 ±1% 的均匀区标出来 ——
 *       这张图随电流实时变化，与三维场景里的剖面带是同一个物理量。
 * ════════════════════════════════════════════════════════════════════════
 */

import { theme } from './theme.js';

const C = theme.diagram;

/**
 * 逻辑尺寸必须与 CSS 显示尺寸**严格同比例**（660 : 500 ≈ 画中画的 364 : 276），
 * CSS 侧用 aspect-ratio 锁死 —— 比例不一致时 canvas 会被非等比拉伸，
 * 而且 main.js 传进来的逻辑高度会随容器比例漂移，把底部图例挤出画布。
 */
export const DIAG_CANVAS = { w: 660, h: 500 };

/**
 * 画中画实际显示宽度只有 360 多像素，逻辑坐标却是 660 宽，
 * 整体字号要按这个系数放大一档，否则在屏幕上小到看不清。
 */
const FONT_K = 1.42;

function T(ctx, s, x, y, {
  size = 12, color = C.txt, align = 'left', baseline = 'middle', mono = false, weight = 600,
} = {}) {
  ctx.font = `${weight} ${(size * FONT_K).toFixed(1)}px ${mono
    ? '"JetBrains Mono", Consolas, monospace'
    : '"Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif'}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.fillText(s, x, y);
}

function arrow(ctx, x0, y0, x1, y1, color = C.cyan, lw = 1.6, head = 5) {
  const a = Math.atan2(y1 - y0, x1 - x0);
  ctx.save();
  ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = lw;
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x1 - head * Math.cos(a - 0.42), y1 - head * Math.sin(a - 0.42));
  ctx.lineTo(x1 - head * Math.cos(a + 0.42), y1 - head * Math.sin(a + 0.42));
  ctx.closePath(); ctx.fill();
  ctx.restore();
}

/** 一段绕组剖面：小圆 + 两道同心弧，看起来像导线的截面 */
function windingSection(ctx, cx, cy, r, color) {
  ctx.save();
  ctx.fillStyle = C.windingFill;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.strokeStyle = C.innerRing;
  ctx.lineWidth = 1.1;
  ctx.beginPath(); ctx.arc(cx, cy, r * 0.58, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.arc(cx, cy, r * 0.26, 0, Math.PI * 2); ctx.stroke();
  ctx.restore();
}

// ═══════════════════════════════════════════ 上半：过轴剖面
function drawApparatus(ctx, w, s) {
  const axisY = 136;
  const cxMid = w / 2;
  const PPM = 1.34;                     // 横向：mm → px
  const Rpx = 58;                       // 纵向：线圈半径的示意长度
  const X = (mm) => cxMid + mm * PPM;

  const wiring = s.wiring || 'helmholtz';
  const liveL = wiring === 'helmholtz' || wiring === 'left';
  const liveR = wiring === 'helmholtz' || wiring === 'right';
  const liveAt = (mm) => (mm < 0 ? liveL : liveR);
  const OFF = C.off;         // 断开线圈的灰

  // ── 轴线
  ctx.save();
  ctx.strokeStyle = C.axisDash;
  ctx.lineWidth = 1;
  ctx.setLineDash([6, 6]);
  ctx.beginPath(); ctx.moveTo(40, axisY); ctx.lineTo(w - 40, axisY); ctx.stroke();
  ctx.restore();
  T(ctx, '轴线', 44, axisY - 12, { size: 11, color: C.txtFaint });

  // ── 两个线圈的四个导线截面（未通电的画成灰色）
  for (const mm of [-50, 50]) {
    const on = liveAt(mm);
    for (const dy of [-1, 1]) {
      windingSection(ctx, X(mm), axisY + dy * Rpx, 9, on ? C.copper : OFF);
    }
    // 线圈所在的竖直虚线（标注平面位置）
    ctx.save();
    ctx.strokeStyle = on ? C.coilDash : C.offDash;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(X(mm), axisY - Rpx - 12);
    ctx.lineTo(X(mm), axisY + Rpx + 14);
    ctx.stroke();
    ctx.restore();
  }
  // 匝数并进 R 标注（放两行），免得和导线截面抢竖直空间
  T(ctx, liveL ? '线圈 1' : '线圈 1（断开）', X(-50), axisY - Rpx - 24,
    { size: 12, color: liveL ? C.copper : OFF, align: 'center' });
  T(ctx, liveR ? '线圈 2' : '线圈 2（断开）', X(50), axisY - Rpx - 24,
    { size: 12, color: liveR ? C.copper : OFF, align: 'center' });

  // ── 轴线上的磁场方向箭头（两线圈之间最强）
  for (const mm of [-95, -55, -15, 15, 55, 95]) {
    arrow(ctx, X(mm) - 13, axisY, X(mm) + 13, axisY, C.bArrow, 1.8, 5);
  }
  T(ctx, 'B', X(-122), axisY - 15, { size: 13, color: C.cyan, align: 'center' });

  // ── 半径标注（从轴到导线截面）
  ctx.save();
  ctx.strokeStyle = C.radius;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(X(-50), axisY); ctx.lineTo(X(-50), axisY - Rpx);
  ctx.stroke();
  ctx.restore();
  T(ctx, 'R = 100 mm', X(-50) - 10, axisY - Rpx / 2 - 9, { size: 11, color: C.cyan, align: 'right' });
  T(ctx, 'N = 500 匝', X(-50) - 10, axisY - Rpx / 2 + 9, { size: 10, color: C.txtFaint, align: 'right' });

  // ── 间距标注（d = R）
  const ydim = axisY + Rpx + 30;
  arrow(ctx, X(-50), ydim, X(50), ydim, C.dimArrow, 1.4, 5);
  arrow(ctx, X(50), ydim, X(-50), ydim, C.dimArrow, 1.4, 5);
  T(ctx, 'd = R（亥姆霍兹条件）', cxMid, ydim + 15, { size: 11, color: C.mint, align: 'center' });

  // ── 中心竖线：**中心随接线方式搬家**，单线圈时它在被供电那支线圈的圆心
  const cxm = Math.round((s.centerX ?? 0) * 1e3);
  ctx.save();
  ctx.strokeStyle = C.centerLine;
  ctx.lineWidth = 1;
  ctx.setLineDash([2, 3]);
  ctx.beginPath(); ctx.moveTo(X(cxm), axisY - Rpx - 16); ctx.lineTo(X(cxm), ydim); ctx.stroke();
  ctx.restore();
  T(ctx, cxm === 0 ? '中心 x = 0' : `中心 x = ${cxm} mm`,
    X(cxm), axisY - Rpx - 30, { size: 11, color: C.mint, align: 'center' });

  // ── 网格板：水平坐标板，剖面里就是轴线下方的一条横板（探头坐在板面上）
  const boardTop = axisY + 11, boardH = 6;
  ctx.save();
  ctx.fillStyle = C.boardFill;
  ctx.strokeStyle = C.boardEdge;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.rect(X(-160), boardTop, X(160) - X(-160), boardH);
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = C.boardTick;
  ctx.lineWidth = 1;
  for (let mm = -160; mm <= 160; mm += 10) {          // 10 mm 一格，示意"方格板"
    ctx.beginPath();
    ctx.moveTo(X(mm), boardTop);
    ctx.lineTo(X(mm), boardTop + boardH);
    ctx.stroke();
  }
  ctx.restore();
  T(ctx, '网格板', w - 44, axisY + 30, { size: 11, color: C.cyan, align: 'right' });

  // ── 探头（位置随状态移动）
  const px = X(Math.max(-150, Math.min(150, s.x * 1e3)));
  ctx.save();
  ctx.shadowColor = C.cyan;
  ctx.shadowBlur = C.probeGlow;
  ctx.fillStyle = s.hold ? C.mint : C.cyan;
  ctx.fillRect(px - 4, axisY - 11, 8, 22);
  ctx.restore();
  T(ctx, `探头  x = ${(s.x * 1e3).toFixed(1)} mm`, px, axisY + 46,
    { size: 11, color: s.hold ? C.mint : C.cyan, align: 'center' });
}

// ═══════════════════════════════════════════ 下半：B(x) 分布
function drawCurve(ctx, w, h, s) {
  const L = 66, Rr = w - 30;
  const Tp = 262, Bt = Math.max(Tp + 120, h - 52);
  const iw = Rr - L, ih = Bt - Tp;

  const X0 = -150, X1 = 150;            // mm
  const YMAX = s.bMax;                  // mT（= 500 mA 的中心场）
  const XP = (mm) => L + ((mm - X0) / (X1 - X0)) * iw;
  const YP = (b) => Bt - (b / YMAX) * ih;

  // ── 网格与坐标轴
  ctx.save();
  ctx.strokeStyle = C.grid;
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = Tp + (ih * i) / 4;
    ctx.beginPath(); ctx.moveTo(L, y); ctx.lineTo(Rr, y); ctx.stroke();
  }
  for (let i = 0; i <= 6; i++) {
    const x = L + (iw * i) / 6;
    ctx.beginPath(); ctx.moveTo(x, Tp); ctx.lineTo(x, Bt); ctx.stroke();
  }
  ctx.strokeStyle = C.axis;
  ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.moveTo(L, Tp); ctx.lineTo(L, Bt); ctx.lineTo(Rr, Bt); ctx.stroke();
  ctx.restore();

  T(ctx, 'B / mT', L - 6, Tp - 10, { size: 11, color: C.txtDim, align: 'left' });
  ctx.textAlign = 'right';
  for (let i = 0; i <= 4; i++) {
    // bMax / bAt / bNow 一律传 SI 单位 T，只有刻度**标签**换算成 mT ——
    // 这里少乘 1e3 会让纵轴四个刻度全显示成 0.0
    const b = (YMAX * (4 - i)) / 4;
    T(ctx, (b * 1e3).toFixed(1), L - 6, Tp + (ih * i) / 4,
      { size: 10, color: C.txtDim, align: 'right', mono: true });
  }
  ctx.textAlign = 'center';
  for (let i = 0; i <= 6; i++) {
    const mm = X0 + ((X1 - X0) * i) / 6;
    T(ctx, String(Math.round(mm)), L + (iw * i) / 6, Bt + 12,
      { size: 10, color: C.txtDim, align: 'center', mono: true });
  }
  T(ctx, 'x / mm', Rr, Bt + 26, { size: 11, color: C.txtDim, align: 'right' });

  // ── 均匀区阴影：以**该接线方式的中心**为中心（单线圈时中心在 ±50 mm）
  const xu = Math.min(s.uni * 1e3, X1);
  const cxu = (s.centerX ?? 0) * 1e3;
  ctx.save();
  ctx.fillStyle = C.uniFill;
  ctx.fillRect(XP(cxu - xu), Tp, XP(cxu + xu) - XP(cxu - xu), ih);
  ctx.setLineDash([2, 3]);
  ctx.strokeStyle = C.uniEdge;
  ctx.lineWidth = 1;
  for (const m of [cxu - xu, cxu + xu]) {
    ctx.beginPath(); ctx.moveTo(XP(m), Tp); ctx.lineTo(XP(m), Bt); ctx.stroke();
  }
  ctx.restore();
  T(ctx, `均匀区 ±${xu.toFixed(1)} mm`, Math.min(Math.max(XP(cxu), L + 46), Rr - 46), Tp + 11,
    { size: 10.5, color: C.mint, align: 'center' });

  // ── 对照曲线（另一种接线）：亥姆霍兹模式对照单线圈，单线圈模式对照亥姆霍兹对
  ctx.save();
  ctx.strokeStyle = C.counter;
  ctx.lineWidth = 1.2;
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  for (let i = 0; i <= 120; i++) {
    const mm = X0 + ((X1 - X0) * i) / 120;
    const b = s.counter ? s.counter(mm / 1e3) : 0;
    const px = XP(mm), py = YP(b);
    i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
  }
  ctx.stroke();
  ctx.restore();

  // ── B(x) 主曲线
  ctx.save();
  ctx.strokeStyle = C.cyan;
  ctx.lineWidth = 2.2;
  ctx.shadowColor = C.mainGlow;
  ctx.shadowBlur = C.curveGlow;
  ctx.beginPath();
  for (let i = 0; i <= 160; i++) {
    const mm = X0 + ((X1 - X0) * i) / 160;
    const px = XP(mm), py = YP(s.bAt(mm / 1e3));
    i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
  }
  ctx.stroke();
  ctx.restore();

  // ── 当前探头位置
  const pxNow = XP(Math.max(X0, Math.min(X1, s.x * 1e3)));
  const pyNow = YP(s.bNow);
  ctx.save();
  ctx.strokeStyle = C.nowLine;
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 3]);
  ctx.beginPath(); ctx.moveTo(pxNow, Tp); ctx.lineTo(pxNow, Bt); ctx.stroke();
  ctx.restore();
  ctx.save();
  ctx.shadowColor = C.amber;
  ctx.shadowBlur = C.curveGlow;
  ctx.fillStyle = C.amber;
  ctx.beginPath(); ctx.arc(pxNow, pyNow, 4, 0, Math.PI * 2); ctx.fill();
  ctx.restore();

  // ── 图例（标签跟着接线方式走）
  const ly = Bt + 26;
  const mainLabel = s.wiring === 'helmholtz' || !s.wiring ? '亥姆霍兹对' : '当前单线圈';
  const ctrLabel = s.counterLabel || '单个线圈';
  ctx.save();
  ctx.strokeStyle = C.cyan; ctx.lineWidth = 2.2;
  ctx.beginPath(); ctx.moveTo(L + 6, ly); ctx.lineTo(L + 30, ly); ctx.stroke();
  ctx.restore();
  T(ctx, mainLabel, L + 36, ly, { size: 10.5, color: C.cyan });
  ctx.save();
  ctx.strokeStyle = C.counterLegend; ctx.lineWidth = 1.2;
  ctx.setLineDash([5, 4]);
  ctx.beginPath(); ctx.moveTo(L + 116, ly); ctx.lineTo(L + 140, ly); ctx.stroke();
  ctx.restore();
  T(ctx, ctrLabel, L + 146, ly, { size: 10.5, color: C.counterTxt });

  // ── 探头当前读数：放曲线区右上角（曲线右端在下行，那里是空的）。
  //    不能放 ly 那一行 —— 会和右下角的 "x / mm" 轴标签叠在一起。
  //    实验 02 探头会移动，写 "B(0)" 会误导，所以写"探头 B"。
  T(ctx, `探头 B = ${(s.bNow * 1e3).toFixed(4)} mT`, Rr - 6, Tp + 16,
    { size: 11, color: C.amber, align: 'right', mono: true });
}

/**
 * @param {object} s
 *   mode  'bi' | 'bx'
 *   I     电流 / A
 *   x     探头位置 / m
 *   bNow  当前探头处的 B / T
 *   bMax  纵轴满刻度 / T
 *   uni   1% 均匀区半宽 / m
 *   bAt   函数 (x/m) → B/T（亥姆霍兹）
 *   single 函数 (x/m) → B/T（单线圈，对照）
 *   hold  是否刚记录
 */
export function drawDiagram(ctx, w, h, s = {}) {
  ctx.clearRect(0, 0, w, h);
  const wiring = s.wiring || 'helmholtz';
  const pair = wiring === 'helmholtz';
  // 标题（离上边缘留出空当，否则字的上半会贴着裁剪线）
  T(ctx, `亥姆霍兹线圈磁场测量 · 原理示意　（${pair ? '两线圈串联' : `仅线圈 ${wiring === 'left' ? 1 : 2}`}）`,
    14, 27, { size: 12.5, color: C.txtDim });
  T(ctx, s.mode === 'bi'
    ? `实验 01：探头固定在${pair ? '几何中心' : '线圈中心'}，改变电流`
    : '实验 02：电流不变，探头沿轴移动',
  w - 14, 27, { size: 12, color: C.cyan, align: 'right' });

  drawApparatus(ctx, w, s);
  drawCurve(ctx, w, h, s);
}
