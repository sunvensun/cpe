/**
 * 绘图：示波器（Y-T 扫场波形）+ 右下小图（线型 / 扫场示意图 / g 对比）
 * ════════════════════════════════════════════════════════════════
 * ★ 示波器屏幕**两种主题下都保持暗底**（真实仪器的荧光屏，开灯也不会变白），
 *   所以这一块用固定颜色；右下小图是"纸面图表"，跟着主题走（theme.plot）。
 */
import { theme } from './theme.js';

const TAU = Math.PI * 2;

/* ── 示波器配色（暗屏，固定） ── */
const SCR = {
  bg: '#060a0d',
  grid: 'rgba(83, 214, 255, 0.085)',
  gridMajor: 'rgba(83, 214, 255, 0.16)',
  axis: 'rgba(120, 200, 230, 0.34)',
  text: '#7d97a8',
  textHi: '#cfe3ee',
  trace: '#7fd4ff',
  traceFill: 'rgba(53, 214, 255, 0.10)',
  mark: '#ff9a6a',
  dim: 'rgba(125, 151, 168, 0.55)',
};

/* ── 小工具 ── */
function niceTicks(lo, hi, target = 5) {
  const span = hi - lo;
  if (!(span > 0)) return [lo];
  const raw = span / target;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  const step = (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
  const out = [];
  const start = Math.ceil(lo / step) * step;
  for (let v = start; v <= hi + step * 1e-6; v += step) {
    out.push(Math.abs(v) < step * 1e-6 ? 0 : v);
  }
  return out;
}

function fmtTick(v, step) {
  const d = step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3;
  return v.toFixed(d);
}

function paper(ctx, w, h) {
  const C = theme.plot;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, w, h);
  return C;
}

/* ═══════════════════════════════════ 示波器分发 */

export function paintScope(ctx, w, h, o) {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = SCR.bg;
  ctx.fillRect(0, 0, w, h);
  paintYT(ctx, w, h, o);
}

/* ═══════════════════════════════════ Y-T：扫场波形 */

/**
 * 一屏 20 ms（2 ms/div × 10 div），横轴从 −1.5 ms 起 ——
 * δ = 0 时两峰落在 1.5 / 11.5 ms，失谐到 ±B′ 时并到 6.5 / 16.5 ms，都不贴边。
 */
function paintYT(ctx, w, h, o) {
  const padL = 40, padR = 14, padT = 17, padB = 27;
  const x0 = padL, x1 = w - padR, y0 = padT, y1 = h - padB;

  const t = o.t, y = o.y;
  const n = t.length;
  const tA = t[0], tB = t[n - 1];
  const vMin = -0.22;
  const vMax = Math.max(1.0, (o.peakMax || 0) * 1.12);

  const X = (tt) => x0 + ((tt - tA) / (tB - tA)) * (x1 - x0);
  const Y = (v) => y1 - ((v - vMin) / (vMax - vMin)) * (y1 - y0);

  // ── 网格：横 10 格（2 ms/div）、竖 5 格
  ctx.lineWidth = 1;
  for (let i = 0; i <= 10; i++) {
    const xx = x0 + ((x1 - x0) * i) / 10;
    ctx.strokeStyle = i % 5 === 0 ? SCR.gridMajor : SCR.grid;
    ctx.beginPath(); ctx.moveTo(xx, y0); ctx.lineTo(xx, y1); ctx.stroke();
  }
  for (let i = 0; i <= 5; i++) {
    const yy = y0 + ((y1 - y0) * i) / 5;
    ctx.strokeStyle = i === 5 ? SCR.gridMajor : SCR.grid;
    ctx.beginPath(); ctx.moveTo(x0, yy); ctx.lineTo(x1, yy); ctx.stroke();
  }

  // ── 零基线
  ctx.strokeStyle = 'rgba(120, 200, 230, 0.24)';
  ctx.beginPath(); ctx.moveTo(x0, Y(0)); ctx.lineTo(x1, Y(0)); ctx.stroke();

  // ── 曲线
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const px = X(t[i]), py = Y(y[i]);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.strokeStyle = SCR.trace;
  ctx.lineWidth = 1.5;
  ctx.lineJoin = 'round';
  ctx.stroke();

  // ── 共振峰：三角标 + 间隔标注（讲义判据就写在这条双箭头上）
  //    ★ 三角标独立画：两峰并拢后只剩一个峰，那一个也要标出来（否则屏上什么都没了）
  const pks = o.peaks || [];
  for (const p of pks) {
    const px = X(p);
    ctx.fillStyle = SCR.mark;
    ctx.beginPath();
    ctx.moveTo(px, y0 + 1);
    ctx.lineTo(px - 4, y0 + 7);
    ctx.lineTo(px + 4, y0 + 7);
    ctx.closePath();
    ctx.fill();
  }
  if (pks.length === 2) {
    const pa = pks[0], pb = pks[1];
    const dms = (pb - pa) * 1e3;
    // 并拢后两峰重合：箭头会缩成一个点、还压住字 —— 干脆不画箭头，只写"并拢"
    const merged = dms < 0.2;
    const yy = y1 - 8;
    if (!merged) {
      ctx.strokeStyle = SCR.mark;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(X(pa), yy); ctx.lineTo(X(pb), yy);
      ctx.moveTo(X(pa), yy - 3); ctx.lineTo(X(pa), yy + 3);
      ctx.moveTo(X(pb), yy - 3); ctx.lineTo(X(pb), yy + 3);
      ctx.stroke();
    }
    const ok = Math.abs((pb - pa) - 0.010) <= 0.00012;
    ctx.fillStyle = ok ? '#53ffc4' : SCR.mark;
    ctx.font = '10.5px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(merged ? '并拢' : `${dms.toFixed(1)} ms`,
      (X(pa) + X(pb)) / 2, merged ? yy + 4 : yy - 4);
  }

  // ── 坐标刻度
  ctx.font = '10px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.fillStyle = SCR.text;
  ctx.textAlign = 'center';
  for (let k = 0; k <= 4; k++) {
    const tt = k * 5 * 1e-3;
    if (tt < tA - 1e-9 || tt > tB + 1e-9) continue;
    // ★ tt 是秒，toFixed(0) 会全部变成 "0" —— 必须先 ×1e3
    ctx.fillText((tt * 1e3).toFixed(0), X(tt), y1 + 13);
  }
  ctx.textAlign = 'left';
  ctx.fillText('t / ms', x0, h - 4);

  ctx.textAlign = 'right';
  for (const v of [0, 0.5, 1]) {
    if (v > vMax) continue;
    ctx.fillText(v.toFixed(1), x0 - 5, Y(v) + 3);
  }

  // ── 右上角状态
  ctx.textAlign = 'right';
  ctx.fillStyle = o.on ? SCR.textHi : SCR.dim;
  ctx.font = '10.5px "Segoe UI", "Microsoft YaHei", sans-serif';
  const tag = !o.on ? '未起振 · 仅有噪声'
    : o.solved ? 'CH1 · 2 ms/div · EXT'
      : o.apex ? 'CH1 · 两峰并拢' : '扫场内无共振';
  ctx.fillText(tag, x1 - 2, y0 + 10);
}

/* ═══════════════════════════════════ 右下：线型对比 */

/**
 * 横轴用**场**（相对各自共振点的 μT）而不是频率 ——
 * 两个样品按场对齐后，宽度差别就是"T₂ 差 2500 倍"的直观证据。
 */
export function paintLineShape(ctx, w, h, o) {
  const C = paper(ctx, w, h);
  const padL = 40, padR = 12, padT = 14, padB = 32;
  const x0 = padL, x1 = w - padR, y0 = padT, y1 = h - padB;

  const xMax = o.xMax || 12;
  const X = (u) => x0 + ((u + xMax) / (2 * xMax)) * (x1 - x0);
  const Y = (v) => y1 - v * (y1 - y0);

  ctx.strokeStyle = C.grid;
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const xx = x0 + ((x1 - x0) * i) / 4;
    ctx.beginPath(); ctx.moveTo(xx, y0); ctx.lineTo(xx, y1); ctx.stroke();
  }
  for (let i = 0; i <= 2; i++) {
    const yy = y0 + ((y1 - y0) * i) / 2;
    ctx.beginPath(); ctx.moveTo(x0, yy); ctx.lineTo(x1, yy); ctx.stroke();
  }

  ctx.save();
  ctx.setLineDash([3, 3]);
  ctx.strokeStyle = C.axis;
  ctx.beginPath(); ctx.moveTo(x0, Y(0.5)); ctx.lineTo(x1, Y(0.5)); ctx.stroke();
  ctx.restore();

  for (const c of o.curves) {
    ctx.beginPath();
    for (let i = 0; i < c.x.length; i++) {
      const px = X(c.x[i]), py = Y(c.y[i]);
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = c.color;
    ctx.lineWidth = c.dash ? 1.2 : 1.7;
    ctx.setLineDash(c.dash ? [4, 3] : []);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.font = '10px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.fillStyle = C.text;
  ctx.textAlign = 'center';
  const tlx = niceTicks(-xMax, xMax, 5);
  const slx = tlx.length > 1 ? tlx[1] - tlx[0] : 1;
  for (const v of tlx) ctx.fillText(fmtTick(v, slx), X(v), y1 + 12);
  ctx.textAlign = 'left';
  ctx.fillText('失谐 / μT', x0, h - 4);
}

/* ═══════════════════════════════════ 右下：扫场示意图（讲义图 7-5） */

/**
 * 上半：B(t) 正弦 + B₀ 水平线 + B_res 水平虚线 + 交点竖线；
 * 下半：对应时刻的共振信号。让学生对着它看"什么时候会出峰"。
 */
export function paintSweepDiagram(ctx, w, h, o) {
  const C = paper(ctx, w, h);
  const padL = 40, padR = 14;
  const split = Math.round(h * 0.62);
  const x0 = padL, x1 = w - padR;
  const T = 1 / 50;

  const X = (tt) => x0 + (tt / T) * (x1 - x0);
  const amp = Math.max(1e-9, o.amp);
  const lo = -1.35 * amp, hi = 1.35 * amp;
  const Y = (dB) => (split - 6) - ((dB - lo) / (hi - lo)) * (split - 18);

  ctx.beginPath();
  for (let i = 0; i <= 160; i++) {
    const tt = (i / 160) * T;
    const dB = amp * Math.sin(2 * Math.PI * 50 * tt);
    if (i === 0) ctx.moveTo(X(tt), Y(dB)); else ctx.lineTo(X(tt), Y(dB));
  }
  ctx.strokeStyle = theme.chart.cyan;
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // B₀ 与 B_res
  ctx.save();
  ctx.setLineDash([4, 3]);
  ctx.strokeStyle = C.axis;
  ctx.beginPath(); ctx.moveTo(x0, Y(0)); ctx.lineTo(x1, Y(0)); ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.setLineDash([2, 3]);
  ctx.strokeStyle = theme.chart.amber;
  ctx.beginPath(); ctx.moveTo(x0, Y(o.d)); ctx.lineTo(x1, Y(o.d)); ctx.stroke();
  ctx.restore();

  for (const p of o.peaks || []) {
    ctx.strokeStyle = 'rgba(255,154,106,0.50)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(X(p), 14); ctx.lineTo(X(p), h - 4); ctx.stroke();
  }

  // 下半：信号
  const gy0 = split + 4, gy1 = h - 20;
  const vMax = Math.max(0.5, (o.peakMax || 0) * 1.1);
  const YS = (v) => gy1 - (Math.max(-0.1, v) / vMax) * (gy1 - gy0);
  ctx.strokeStyle = 'rgba(120,200,230,0.20)';
  ctx.beginPath(); ctx.moveTo(x0, YS(0)); ctx.lineTo(x1, YS(0)); ctx.stroke();

  if (o.t && o.y) {
    ctx.beginPath();
    for (let i = 0; i < o.t.length; i++) {
      const px = X(Math.min(T, Math.max(0, o.t[i])));
      const py = YS(o.y[i]);
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = theme.chart.mint;
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  ctx.font = '9.5px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.fillStyle = C.text;
  ctx.textAlign = 'left';
  ctx.fillText('B(t)', x0 + 2, 12);
  ctx.textAlign = 'right';
  ctx.fillStyle = theme.chart.amber;
  ctx.fillText('B_res', x1, Y(o.d) - 3);
  ctx.textAlign = 'left';
  ctx.fillStyle = C.text;
  ctx.fillText('t / ms', x0, h - 5);
  ctx.textAlign = 'right';
  ctx.fillText('20', x1, h - 5);
}

/* ═══════════════════════════════════ 右下：g 因子对比 */

/** 实测 vs 标称 —— 几条横条，直观看出"差多少" */
export function paintBars(ctx, w, h, o) {
  const C = paper(ctx, w, h);
  const padL = 64, padR = 52, padT = 20, padB = 26;
  const x0 = padL, x1 = w - padR;
  const rows = o.rows;
  if (!rows.length) return;

  const lo = Math.min(...rows.map((r) => r.v)) * 0.998;
  const hi = Math.max(...rows.map((r) => r.v)) * 1.002;
  const X = (v) => x0 + ((v - lo) / (hi - lo || 1)) * (x1 - x0);

  ctx.strokeStyle = C.grid;
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const xx = x0 + ((x1 - x0) * i) / 4;
    ctx.beginPath(); ctx.moveTo(xx, padT - 8); ctx.lineTo(xx, h - padB); ctx.stroke();
  }

  const bh = Math.min(24, (h - padT - padB) / rows.length - 12);
  rows.forEach((r, i) => {
    const yy = padT + i * (bh + 14);
    ctx.fillStyle = r.color;
    ctx.fillRect(x0, yy, Math.max(2, X(r.v) - x0), bh);
    ctx.fillStyle = C.text;
    ctx.font = '10.5px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(r.label, x0 - 6, yy + bh / 2 + 4);
    ctx.textAlign = 'left';
    ctx.fillStyle = r.color;
    ctx.fillText(r.text, x1 + 4, yy + bh / 2 + 4);
  });

  ctx.fillStyle = C.text;
  ctx.font = '10px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  const tx = niceTicks(lo, hi, 4);
  const st = tx.length > 1 ? tx[1] - tx[0] : 0.1;
  for (const v of tx) ctx.fillText(fmtTick(v, st), X(v), h - 8);
}
