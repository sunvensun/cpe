/**
 * 电路原理图（Canvas 2D）
 * ════════════════════════════════════════════════════════════════
 * 3D 场景回答"器材长什么样、往哪接线"，本模块回答"电路是什么拓扑、
 * 电流怎么流、各元件此刻的读数是多少"。四个子实验各有一张图。
 *
 * 所有几何都用 360 × 240 的画布坐标手写定位，保证图形清晰、不重叠。
 */

const W = 360, H = 240;

import { theme } from './theme.js';

// 深浅两套配色由 `theme.diagram` 给；持引用，切主题后重绘即生效。
const C = theme.diagram;

let ctx = null;
let cur = 0;          // 0~1 电流强度（用于导线亮度）

function line(x1, y1, x2, y2, color, w = 1.6) {
  ctx.beginPath();
  ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
  ctx.strokeStyle = color; ctx.lineWidth = w;
  ctx.lineCap = 'round';
  ctx.stroke();
}

function poly(pts, color, w = 1.6) {
  ctx.beginPath();
  pts.forEach((p, i) => { i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); });
  ctx.strokeStyle = color; ctx.lineWidth = w;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.stroke();
}

function txt(s, x, y, { size = 11, color = C.name, align = 'left', weight = 600, mono = false } = {}) {
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.font = `${weight} ${size}px ${mono
    ? '"JetBrains Mono", Consolas, monospace'
    : '"Segoe UI", "PingFang SC", sans-serif'}`;
  ctx.fillText(s, x, y);
}

function wireColor(scale = 1) {
  const a = 0.24 + 0.76 * cur * scale;
  return `rgba(53,214,255,${a.toFixed(3)})`;
}

// ═══════════════════════════════════════════ 元件符号
/** 电源（电池）：长线为正极 */
function battery(cx, cy, E, vertical = true) {
  const g = 0.7 + 0.3 * cur;
  ctx.save();
  if (vertical) {
    line(cx - 15, cy - 8, cx + 15, cy - 8, `rgba(200,214,224,${g})`, 2.2);
    line(cx - 8, cy - 1, cx + 8, cy - 1, `rgba(200,214,224,${g})`, 3.4);
    line(cx - 15, cy + 7, cx + 15, cy + 7, `rgba(200,214,224,${g})`, 2.2);
    line(cx - 8, cy + 14, cx + 8, cy + 14, `rgba(200,214,224,${g})`, 3.4);
    txt('+', cx + 22, cy - 6, { size: 12, color: C.red });
    txt('−', cx + 22, cy + 15, { size: 14, color: C.dim });
  } else {
    line(cx - 8, cy - 15, cx - 8, cy + 15, `rgba(200,214,224,${g})`, 2.2);
    line(cx - 1, cy - 8, cx - 1, cy + 8, `rgba(200,214,224,${g})`, 3.4);
    line(cx + 7, cy - 15, cx + 7, cy + 15, `rgba(200,214,224,${g})`, 2.2);
    line(cx + 14, cy - 8, cx + 14, cy + 8, `rgba(200,214,224,${g})`, 3.4);
  }
  ctx.restore();
  txt(`E = ${E.toFixed(3)} V`, cx + (vertical ? 0 : 0), cy + (vertical ? 30 : 30),
    { size: 10.5, color: C.val, align: 'center', mono: true });
}

/** 电阻箱 / 定值电阻 */
function resBox(cx, cy, w, h, name, value, accent) {
  ctx.fillStyle = C.box;
  ctx.strokeStyle = accent || C.line;
  ctx.lineWidth = 1.6;
  roundRect(cx - w / 2, cy - h / 2, w, h, 4);
  ctx.fill(); ctx.stroke();
  txt(name, cx, cy - (value ? 7 : 0), { size: 10.5, color: accent || C.name, align: 'center' });
  if (value) txt(value, cx, cy + 7, { size: 10, color: C.val, align: 'center', mono: true });
}

/** 表头 */
function galvSym(cx, cy, div, label = 'G') {
  ctx.beginPath();
  ctx.arc(cx, cy, 17, 0, Math.PI * 2);
  ctx.fillStyle = C.box; ctx.fill();
  ctx.strokeStyle = C.hot; ctx.lineWidth = 1.8; ctx.stroke();
  txt(label, cx, cy + 1, { size: 12, color: C.hot, align: 'center' });
  // 指针
  const a = (-1 + (Math.min(div, 100) / 100) * 2) * (Math.PI / 3.4);
  line(cx, cy, cx + 13 * Math.sin(a), cy - 13 * Math.cos(a), '#ffd166', 1.6);
  txt(`${div.toFixed(1)} 格`, cx, cy + 28, { size: 10, color: C.val, align: 'center', mono: true });
}

/** 数字标准表 */
function dmmSym(cx, cy, w, h, symbol, reading, unit) {
  ctx.fillStyle = C.box;
  ctx.strokeStyle = C.hot;
  ctx.lineWidth = 1.6;
  roundRect(cx - w / 2, cy - h / 2, w, h, 4);
  ctx.fill(); ctx.stroke();
  txt(symbol, cx - w / 2 + 9, cy - h / 2 + 10, { size: 11, color: C.hot, align: 'center' });
  txt(reading, cx + 3, cy + 3, { size: 12, color: C.hot, align: 'center', mono: true });
  txt(unit, cx + w / 2 - 10, cy + h / 2 - 9, { size: 9.5, color: C.dim, align: 'center', mono: true });
}

/** 单刀双掷开关：hx,hy 为公共端，pos=0/1 决定刀闸倒向哪一侧 */
function spdtSym(hx, hy, pos, closed = true) {
  const c1 = [hx + 26, hy - 20];
  const c2 = [hx + 26, hy + 20];
  // 触点
  for (const c of [c1, c2]) {
    ctx.beginPath(); ctx.arc(c[0], c[1], 2.6, 0, Math.PI * 2);
    ctx.fillStyle = C.hot; ctx.fill();
  }
  // 公共端
  ctx.beginPath(); ctx.arc(hx, hy, 2.6, 0, Math.PI * 2);
  ctx.fillStyle = C.hot; ctx.fill();
  // 刀闸
  const t = closed ? [c1, c2][pos] : null;
  const ang = t ? Math.atan2(t[1] - hy, t[0] - hx) : (pos === 0 ? -0.45 : 0.45);
  line(hx, hy, hx + 24 * Math.cos(ang), hy + 24 * Math.sin(ang), C.val, 2.4);
  // 引线
  line(c1[0], c1[1], c1[0] + 26, c1[1], wireColor(), 1.6);
  line(c2[0], c2[1], c2[0] + 26, c2[1], wireColor(), 1.6);
  return { c1: [c1[0] + 26, c1[1]], c2: [c2[0] + 26, c2[1]] };
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ═══════════════════════════════════════════ ① 替代法
function drawSubst(s) {
  const LX = 40, RX = 300, TY = 46, BY = 182;
  const hot = wireColor();

  // 外框回路
  poly([[LX, TY], [LX, BY]], wireColor());
  poly([[LX, BY], [RX, BY]], wireColor());
  poly([[RX, BY], [RX, TY]], wireColor());

  battery(LX, 114, s.E);

  // 上排：R₁ → K
  line(LX, TY, 66, TY, hot);
  resBox(104, TY, 76, 26, 'R₁', fmtR(s.R1));
  line(142, TY, 176, TY, hot, 1.8);
  const k = spdtSym(176, TY, s.branch === 'head' ? 0 : 1, true);

  // 支路 1：表头
  poly([[k.c1[0], k.c1[1]], [246, TY - 20], [RX, TY - 20]], wireColor(s.branch === 'head' ? 1 : 0.35));
  galvSym(246, TY - 20, s.branch === 'head' ? s.div : 0, 'G');
  poly([[265, TY - 20], [RX, TY - 20]], wireColor(s.branch === 'head' ? 1 : 0.35));
  // 支路 2：替代电阻箱 R₀
  poly([[k.c2[0], k.c2[1]], [246, TY + 20], [RX, TY + 20]], wireColor(s.branch === 'box' ? 1 : 0.35));
  resBox(246, TY + 20, 76, 24, 'R₀', fmtR(s.R0));
  poly([[284, TY + 20], [RX, TY + 20]], wireColor(s.branch === 'box' ? 1 : 0.35));

  // 右排：标准电流表
  line(RX, TY - 20, RX, 86, hot);
  line(RX, TY + 20, RX, 86, hot);
  dmmSym(RX, 112, 56, 34, 'A', s.digiValue, s.digiUnit);

  txt('替代法：R₀ 调到电流与接表头时相同 → R_g = R₀', W / 2, 222,
    { size: 10.5, color: C.dim, align: 'center' });
}

// ═══════════════════════════════════════════ ② 改装电流表
function drawAmmeter(s) {
  const LX = 40, RX = 300, TY = 46, BY = 176;
  const hot = wireColor();

  poly([[LX, TY], [LX, BY]], wireColor());
  poly([[LX, BY], [RX, BY]], wireColor());
  poly([[RX, BY], [RX, TY]], wireColor());

  battery(LX, 111, s.E);

  // 电源+ → R₁ → 节点 X
  line(LX, TY, 66, TY, hot);
  resBox(104, TY, 76, 26, '限流 R₁', fmtR(s.R1));
  line(142, TY, 168, TY, hot, 1.8);
  ctx.beginPath(); ctx.arc(168, TY, 2.8, 0, Math.PI * 2); ctx.fillStyle = C.val; ctx.fill();

  // 并联支路：表头（上） / 分流电阻（下）
  line(168, TY, 190, TY, hot);
  galvSym(212, TY, s.div, 'G');
  line(229, TY, 262, TY, hot);
  poly([[168, TY], [168, TY + 46]], wireColor());
  resBox(212, TY + 46, 82, 24, '分流 Rₚ', fmtR(s.Rp));
  poly([[253, TY + 46], [262, TY + 46], [262, TY]], wireColor());
  ctx.beginPath(); ctx.arc(262, TY, 2.8, 0, Math.PI * 2); ctx.fillStyle = C.val; ctx.fill();

  // 节点 Y → 标准电流表
  poly([[262, TY], [RX, TY], [RX, 92]], hot);
  dmmSym(RX, 118, 56, 34, 'A', s.digiValue, s.digiUnit);

  txt('R_p = I_g·R_g /(I − I_g)　改装后量程 1 mA', W / 2, 220,
    { size: 10.5, color: C.dim, align: 'center' });
}

// ═══════════════════════════════════════════ ③ 改装电压表
function drawVoltmeter(s) {
  const LX = 40, RX = 284, TY = 46, BY = 178;
  const hot = wireColor();

  poly([[LX, TY], [LX, BY]], wireColor());
  poly([[LX, BY], [RX, BY]], wireColor());
  poly([[RX, BY], [RX, TY]], wireColor());

  battery(LX, 112, s.E);

  line(LX, TY, 66, TY, hot);
  resBox(104, TY, 78, 26, '倍率 R_m', fmtR(s.Rm));
  line(143, TY, 168, TY, hot, 1.8);
  galvSym(190, TY, s.div, 'G');
  line(207, TY, RX, TY, hot);

  // 数字电压表：与"改装表"并联，同样是跨在电源两端
  poly([[236, TY], [236, BY]], wireColor(0.9));
  dmmSym(236, 112, 58, 34, 'V', s.digiValue, s.digiUnit);

  txt('R_m = U / I_g − R_g　改装后量程 1.5 V', W / 2, 222,
    { size: 10.5, color: C.dim, align: 'center' });
}

// ═══════════════════════════════════════════ ④ 欧姆表
function drawOhmmeter(s) {
  const LX = 40, TY = 46, BY = 182;
  const RX = 246;
  const hot = wireColor();

  poly([[LX, TY], [LX, BY], [RX, BY], [RX, TY]], wireColor());
  battery(LX, 114, s.E);

  line(LX, TY, 62, TY, hot);
  resBox(100, TY, 74, 26, '调零 R_z', fmtR(s.Rz));
  line(137, TY, 158, TY, hot, 1.8);
  galvSym(180, TY, s.div, 'G');
  poly([[197, TY], [RX, TY], [RX, 84]], hot);

  // 测量端子 + 待测电阻
  txt('X', RX - 8, 88, { size: 11, color: C.val, align: 'right' });
  line(RX, 84, RX, 103, hot);
  resBox(RX, 120, 62, 34, '待测 R_x', fmtR(s.Rx));
  line(RX, 137, RX, BY, wireColor(s.shorted ? 0.4 : 1));

  // 短接跳线：跨接在两测量端之间
  if (s.shorted) {
    ctx.save();
    ctx.setLineDash([5, 4]);
    poly([[RX, 84], [RX + 40, 84], [RX + 40, BY], [RX, BY]], C.short, 2.4);
    ctx.restore();
    txt('短接', RX + 46, 133, { size: 10, color: C.short, align: 'left' });
  } else {
    txt('测量', RX + 40, 133, { size: 10, color: C.val, align: 'left' });
  }

  txt('短接调零 → 接入 R_x，由刻度读出阻值', W / 2, 222,
    { size: 10.5, color: C.dim, align: 'center' });
}

function fmtR(R) {
  if (R === null || R === undefined || !isFinite(R)) return '∞';
  if (R >= 1000) return `${(R / 1000).toFixed(R >= 10000 ? 1 : 2)} kΩ`;
  return `${R.toFixed(1)} Ω`;
}

// ═══════════════════════════════════════════ 入口
/**
 * @param {CanvasRenderingContext2D} c
 * @param {number} cw @param {number} ch  画布像素尺寸（做等比缩放以适配容器）
 * @param {{exp:string, cur:number}} s
 */
export function drawSchematic(c, cw, ch, s) {
  ctx = c;
  cur = Math.max(0, Math.min(1, s.cur ?? 0));

  c.clearRect(0, 0, cw, ch);
  // 背景
  c.fillStyle = C.bg;
  c.fillRect(0, 0, cw, ch);
  c.strokeStyle = C.frame;
  c.lineWidth = 1;
  c.strokeRect(0.5, 0.5, cw - 1, ch - 1);

  const k = Math.min(cw / W, ch / H);
  c.save();
  c.translate((cw - W * k) / 2, (ch - H * k) / 2);
  c.scale(k, k);

  switch (s.exp) {
    case 'ammeter': drawAmmeter(s); break;
    case 'voltmeter': drawVoltmeter(s); break;
    case 'ohmmeter': drawOhmmeter(s); break;
    default: drawSubst(s); break;
  }
  c.restore();
}

export { W as SCHEMATIC_W, H as SCHEMATIC_H };
