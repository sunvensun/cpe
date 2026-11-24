/**
 * 原理示意图（Canvas 2D，视口左下角的画中画）
 * ════════════════════════════════════════════════════════════════════════
 * 与三维场景互补：三维场景展示"仪器长什么样、怎么动"，
 * 这里展示"波的形状与判据"——把 λ/2 这个关键间隔直接标在图上。
 *
 *   驻波法：画两换能器之间声压的驻波分布 p(z) ∝ cos(k(z−d))，
 *           标出节（声压零点）与腹，并用双箭头量出相邻两腹的间距 λ/2。
 *   相位法：画从 S1 传向 S2 的行波，在 z = N·λ/2 处标出"李萨如退化成直线"的位置
 *           （相邻两条方向相反，用小 45° 记号标出右倾 / 左倾），
 *           并用双箭头量出相邻两条的间距 λ/2；
 *           右上角嵌入当前李萨如图形的缩略图。
 * ════════════════════════════════════════════════════════════════════════ */

const TAU = Math.PI * 2;

import { theme } from './theme.js';

// 深浅两套配色由 `theme.diagram` 给；持引用，切主题后重绘即生效。
const C = theme.diagram;

/** 画布逻辑尺寸（按此比例绘制，CSS 再缩放） */
export const DIAG_CANVAS = { w: 680, h: 430 };

function txt(ctx, s, x, y, { size = 13, color = C.txt, align = 'left', baseline = 'middle', weight = 600, mono = false, halo = 0 } = {}) {
  ctx.font = `${weight} ${size}px ${mono ? '"JetBrains Mono", Consolas, monospace' : '"Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif'}`;
  if (halo) {
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.lineWidth = halo; ctx.strokeStyle = C.bg;
    ctx.strokeText(s, x, y);
  }
  ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = baseline;
  ctx.fillText(s, x, y);
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) { ctx.roundRect(x, y, w, h, r); return; }
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** 换能器外形（一个带帽的圆柱侧视） */
function transducer(ctx, cx, cy, faceX, side, color, name, sub) {
  const w = 26, hgt = 74;
  ctx.save();
  ctx.fillStyle = C.box;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  roundRect(ctx, cx - w / 2, cy - hgt / 2, w, hgt, 5);
  ctx.fill(); ctx.stroke();
  // 端面
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.4;
  ctx.globalAlpha = 0.9;
  ctx.beginPath();
  ctx.moveTo(faceX, cy - hgt / 2 + 6);
  ctx.lineTo(faceX, cy + hgt / 2 - 6);
  ctx.stroke();
  ctx.restore();
  txt(ctx, name, cx, cy - hgt / 2 - 22, { size: 15, color, align: 'center', mono: true });
  if (sub) txt(ctx, sub, cx, cy - hgt / 2 - 6, { size: 11, color: C.dim, align: 'center' });
}

/** 双箭头尺寸标注 */
function measure(ctx, x1, x2, y, labelText, color, { above = true, size = 12 } = {}) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.moveTo(x1, y); ctx.lineTo(x2, y); ctx.stroke();
  const arrow = (x, dir) => {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 7 * dir, y - 4);
    ctx.lineTo(x + 7 * dir, y + 4);
    ctx.closePath(); ctx.fill();
  };
  arrow(x1, 1); arrow(x2, -1);
  // 端线
  ctx.globalAlpha = 0.55;
  ctx.beginPath(); ctx.moveTo(x1, y - 8); ctx.lineTo(x1, y + 8); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x2, y - 8); ctx.lineTo(x2, y + 8); ctx.stroke();
  ctx.restore();
  txt(ctx, labelText, (x1 + x2) / 2, above ? y - 15 : y + 17,
    { size, color, align: 'center', mono: true, halo: 4 });
}

/**
 * 主入口。
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w
 * @param {number} h
 * @param {object} s
 *   mode     'standing' | 'phase'
 *   d        S1–S2 间距 / m
 *   lambda   波长 / m
 *   amp      归一化接收幅度 0~1
 *   phase    动画相位 / rad
 *   shape    lissajousShape() 结果（相位法缩略图用）
 *   dphiDeg  相位差（度）
 */
export function drawDiagram(ctx, w, h, s = {}) {
  const { mode = 'standing', d = 0.05, lambda = 0.0086, amp = 0.7, phase = 0, shape = null, dphiDeg = 0 } = s;

  ctx.clearRect(0, 0, w, h);
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, C.bgTop);
  bg.addColorStop(1, C.bg);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // ── 布局：声轴两侧留出画波形的空间
  const padL = 74, padR = 74;
  const axisY = h * 0.47;
  const waveA = h * 0.26;              // 波的振幅（像素）
  const x0 = padL, x1 = w - padR;      // 声轴左右端点（对应 z = 0 与 z = d）
  const Z = (z) => x0 + (d > 0 ? (z / d) * (x1 - x0) : 0);

  // 声轴
  ctx.save();
  ctx.strokeStyle = C.axis;
  ctx.lineWidth = 1.2;
  ctx.setLineDash([5, 5]);
  ctx.beginPath(); ctx.moveTo(16, axisY); ctx.lineTo(w - 16, axisY); ctx.stroke();
  ctx.restore();

  if (mode === 'standing') {
    // ═══════════════════ 驻波法：声压分布 p(z) ∝ cos(k(z − d))
    const N = 320;
    const prof = [];
    for (let i = 0; i <= N; i++) {
      const z = (i / N) * d;
      prof.push({ x: Z(z), v: Math.cos((TAU * (z - d)) / lambda) });
    }

    // 填充 + 上下包络
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(prof[0].x, axisY - prof[0].v * waveA * amp);
    for (const p of prof) ctx.lineTo(p.x, axisY - p.v * waveA * amp);
    for (let i = prof.length - 1; i >= 0; i--) ctx.lineTo(prof[i].x, axisY + prof[i].v * waveA * amp);
    ctx.closePath();
    ctx.fillStyle = C.amberFaint;
    ctx.fill();
    ctx.strokeStyle = C.amber;
    ctx.lineWidth = 1.7;
    ctx.globalAlpha = 0.95;
    ctx.beginPath();
    for (let i = 0; i < prof.length; i++) {
      const p = prof[i];
      i === 0 ? ctx.moveTo(p.x, axisY - p.v * waveA * amp) : ctx.lineTo(p.x, axisY - p.v * waveA * amp);
    }
    ctx.stroke();
    ctx.beginPath();
    for (let i = 0; i < prof.length; i++) {
      const p = prof[i];
      i === 0 ? ctx.moveTo(p.x, axisY + p.v * waveA * amp) : ctx.lineTo(p.x, axisY + p.v * waveA * amp);
    }
    ctx.stroke();
    ctx.restore();

    // 节（声压零点）：cos(k(z−d)) = 0 ⇒ z = d − (2m+1)λ/4
    ctx.save();
    for (let m = 0; ; m++) {
      const z = d - ((2 * m + 1) * lambda) / 4;
      if (z < -1e-6) break;
      const px = Z(z);
      ctx.fillStyle = C.bg;
      ctx.strokeStyle = C.rose;
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(px, axisY, 4.2, 0, TAU); ctx.fill(); ctx.stroke();
    }
    ctx.restore();

    // 相邻两腹的间距 = λ/2：在轴上找两个腹（|cos| 极值点 z = d − mλ/2）
    const antinodes = [];
    for (let m = 0; ; m++) {
      const z = d - (m * lambda) / 2;
      if (z < -1e-6) break;
      antinodes.push(z);
    }
    antinodes.reverse();     // 从小到大
    if (antinodes.length >= 2) {
      const a = antinodes[antinodes.length - 2], b = antinodes[antinodes.length - 1];
      measure(ctx, Z(a), Z(b), axisY + waveA + 26, 'λ/2 = ' + ((lambda / 2) * 1e3).toFixed(3) + ' mm', C.mint);
    }

    transducer(ctx, x0 - 30, axisY, x0, 'left', C.cyan, 'S₁', '发射');
    transducer(ctx, x1 + 30, axisY, x1, 'right', C.violet, 'S₂', '接收 · 反射');

    txt(ctx, `驻波分布  p(z) ∝ cos(k(z − d))`, 20, h - 62, { size: 13, color: C.txt });
    txt(ctx, `d = ${(d * 1e3).toFixed(2)} mm 内含 ${(2 * d / lambda).toFixed(2)} 个半波长`, 20, h - 40,
      { size: 13, color: C.dim, mono: true });
    txt(ctx, amp > 0.9 ? '◆ 正在谐振（腔内驻波最强）' : '非谐振：腔内驻波很弱',
      w - 20, h - 62, { size: 13, color: amp > 0.9 ? C.mint : C.dim, align: 'right' });
    txt(ctx, '相邻两腹相距 λ/2 → 这就是驻波法的判据', w - 20, h - 40,
      { size: 12, color: C.amber, align: 'right' });
  } else {
    // ═══════════════════ 相位法：行波 p(z,t) ∝ cos(kz − Ωt)
    const N = 320;
    ctx.save();
    ctx.strokeStyle = C.cyan;
    ctx.lineWidth = 2;
    ctx.shadowColor = C.cyan;
    ctx.shadowBlur = 12;
    ctx.beginPath();
    for (let i = 0; i <= N; i++) {
      const z = (i / N) * d;
      const v = Math.cos((TAU * z) / lambda - phase);
      const px = Z(z), py = axisY - v * waveA * amp;
      i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.restore();

    // 行波方向箭头
    ctx.save();
    ctx.strokeStyle = C.cyanMid;
    ctx.fillStyle = C.cyanMid;
    ctx.lineWidth = 1.6;
    const ay = axisY - waveA * amp - 22;
    ctx.beginPath(); ctx.moveTo(x0 + 30, ay); ctx.lineTo(x1 - 30, ay); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x1 - 30, ay); ctx.lineTo(x1 - 41, ay - 5); ctx.lineTo(x1 - 41, ay + 5);
    ctx.closePath(); ctx.fill();
    ctx.restore();
    txt(ctx, '行波', (x0 + x1) / 2, ay - 14, { size: 12, color: C.cyanSoft, align: 'center' });

    // 直线位置：Δφ = Nπ ⇒ z = N·λ/2。每半个波长就出现一条，
    // 相邻两条的倾斜方向相反（N 偶右倾 / N 奇左倾）—— 这就是相位法的判据。
    // 方向用颜色区分（青=右倾、琥珀=左倾），图例见左上角；不在每根线上加记号，
    // 否则十来根线全都带个 45° 小撇，图会糊成一片。
    const marks = [];
    for (let N = 0; ; N++) {
      const z = (N * lambda) / 2;
      if (z > d + 1e-9) break;
      marks.push({ z, dir: N % 2 === 0 ? 1 : -1 });
    }
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1.3;
    for (const mk of marks) {
      const px = Z(mk.z);
      ctx.strokeStyle = mk.dir > 0 ? C.mintMid : C.amberMid;
      ctx.beginPath(); ctx.moveTo(px, axisY - waveA - 10); ctx.lineTo(px, axisY + waveA + 10); ctx.stroke();
    }
    ctx.restore();
    if (marks.length >= 2) {
      const a = marks[marks.length - 2], b2 = marks[marks.length - 1];
      measure(ctx, Z(a.z), Z(b2.z), axisY + waveA + 26,
        'λ/2 = ' + ((lambda / 2) * 1e3).toFixed(3) + ' mm', C.mint);
    }

    // 左上角图例：把"右倾 / 左倾"和颜色对上号
    ctx.save();
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = C.mint;
    ctx.beginPath(); ctx.moveTo(22, 40); ctx.lineTo(36, 26); ctx.stroke();
    ctx.strokeStyle = C.amber;
    ctx.beginPath(); ctx.moveTo(22, 48); ctx.lineTo(36, 62); ctx.stroke();
    ctx.restore();
    txt(ctx, '右倾', 42, 34, { size: 12, color: C.mint });
    txt(ctx, '左倾', 42, 60, { size: 12, color: C.amber });

    transducer(ctx, x0 - 30, axisY, x0, 'left', C.cyan, 'S₁', '发射');
    transducer(ctx, x1 + 30, axisY, x1, 'right', C.violet, 'S₂', '接收');

    // ── 右上角：李萨如图形缩略图
    const bx = w - 132, by = 16, bw = 116, bh = 116;
    ctx.save();
    ctx.fillStyle = C.legendBg;
    ctx.strokeStyle = C.cyanFaint;
    ctx.lineWidth = 1.2;
    roundRect(ctx, bx, by, bw, bh, 6);
    ctx.fill(); ctx.stroke();
    // 网格
    ctx.strokeStyle = C.grid;
    ctx.beginPath();
    ctx.moveTo(bx + bw / 2, by + 6); ctx.lineTo(bx + bw / 2, by + bh - 6);
    ctx.moveTo(bx + 6, by + bh / 2); ctx.lineTo(bx + bw - 6, by + bh / 2);
    ctx.stroke();
    // 李萨如
    const cx = bx + bw / 2, cy = by + bh / 2, rr = bw * 0.37;
    ctx.strokeStyle = shape && shape.kind === 'line' ? C.mint : C.amber;
    ctx.lineWidth = 2.2;
    ctx.shadowColor = ctx.strokeStyle;
    ctx.shadowBlur = 10;
    ctx.beginPath();
    for (let i = 0; i <= 200; i++) {
      const th = (i / 200) * TAU;
      const px = cx + rr * Math.cos(th);
      const py = cy - rr * Math.cos(th - (dphiDeg * Math.PI) / 180);
      i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.restore();
    txt(ctx, shape && shape.kind === 'line'
      ? `李萨如 · ${shape.slope > 0 ? '右倾' : '左倾'}` : '李萨如图形',
      bx + bw / 2, by + bh + 15, { size: 11, color: C.dim, align: 'center' });

    txt(ctx, '相位差  Δφ = 2πd / λ', 20, h - 62, { size: 13, color: C.txt });
    txt(ctx, `d = ${(d * 1e3).toFixed(2)} mm → Δφ = ${dphiDeg.toFixed(1)}°`, 20, h - 40,
      { size: 13, color: C.dim, mono: true });
    txt(ctx, '每移动 λ/2 记一次，直线方向右倾 / 左倾交替', w - 20, h - 40,
      { size: 12, color: C.amber, align: 'right' });
    txt(ctx, shape && shape.kind === 'line'
      ? `★ 现在是直线（${shape.slope > 0 ? '右倾' : '左倾'}）→ 可记录` : '',
      w - 20, h - 62, { size: 13, color: C.mint, align: 'right' });
  }
}
