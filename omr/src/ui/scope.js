/**
 * 示波器与扫频谱线 —— Canvas 2D 绘制
 * ════════════════════════════════════════════════════════════════
 * 两块屏的性质不同，配色规则也不同：
 *
 *   ① 示波器（scope）——**仪表屏幕**，和 CCD 视场一样，两种主题下都保持暗底：
 *      开灯不会让示波器变白。绿色磷光 #7dffb0 是"亮迹"，琥珀虚线是
 *      "扫场换向后的第二次波形"（01 就是靠两条线重不重合判断地磁补没补掉）。
 *   ② 扫频谱线（spectrum）——**图表**，跟着主题走（浅色下白底深线），
 *      用 theme.plot 令牌。
 */

import { theme } from './theme.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/* ═══════════════════════════════════════════ 示波器 */

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w CSS 宽 @param {number} h CSS 高
 * @param {object} o
 *   { a:{t:number[],sig:number[]}, b?:同 a, tMax:number, title?:string,
 *     divY?:string, note?:string, off?:boolean, gridDim?:boolean }
 */
export function paintScope(ctx, w, h, o) {
  const W = Math.round(w), H = Math.round(h);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (ctx.canvas.width !== W * dpr) { ctx.canvas.width = W * dpr; ctx.canvas.height = H * dpr; }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // 屏幕底色：永远是暗的
  const g0 = ctx.createRadialGradient(W / 2, H / 2, 10, W / 2, H / 2, Math.max(W, H) * 0.75);
  g0.addColorStop(0, '#07130e');
  g0.addColorStop(1, '#030a07');
  ctx.fillStyle = g0;
  ctx.fillRect(0, 0, W, H);

  const padL = 30, padR = 10, padT = 12, padB = 20;
  const x0 = padL, x1 = W - padR, y0 = padT, y1 = H - padB;

  // 网格（10 × 8 格，模拟示波器刻度）
  const gx = 10, gy = 8;
  ctx.strokeStyle = 'rgba(72, 170, 130, 0.16)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i <= gx; i++) {
    const x = x0 + ((x1 - x0) * i) / gx;
    ctx.moveTo(x, y0); ctx.lineTo(x, y1);
  }
  for (let j = 0; j <= gy; j++) {
    const y = y0 + ((y1 - y0) * j) / gy;
    ctx.moveTo(x0, y); ctx.lineTo(x1, y);
  }
  ctx.stroke();
  // 中轴加亮
  ctx.strokeStyle = 'rgba(72, 170, 130, 0.34)';
  ctx.beginPath();
  ctx.moveTo(x0, (y0 + y1) / 2); ctx.lineTo(x1, (y0 + y1) / 2);
  ctx.moveTo((x0 + x1) / 2, y0); ctx.lineTo((x0 + x1) / 2, y1);
  ctx.stroke();

  const A = o.a;
  if (!A || o.off) {
    ctx.fillStyle = 'rgba(125, 255, 176, 0.45)';
    ctx.font = '600 11px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(o.off ? '示波器无信号' : '等待信号…', (x0 + x1) / 2, (y0 + y1) / 2);
    return;
  }

  // y 轴自动量程（两路共用一个量程，才看得出"重不重合"）
  let lo = Infinity, hi = -Infinity;
  for (const tr of [A, o.b]) {
    if (!tr) continue;
    for (const v of tr.sig) { if (v < lo) lo = v; if (v > hi) hi = v; }
  }
  if (!isFinite(lo)) { lo = 0; hi = 1; }
  const span = Math.max(1e-4, hi - lo);
  const yLo = lo - span * 0.18, yHi = hi + span * 0.18;
  const tMax = o.tMax || A.t[A.t.length - 1] || 40;
  const X = (t) => x0 + ((x1 - x0) * t) / tMax;
  const Y = (v) => y1 - ((y1 - y0) * (v - yLo)) / (yHi - yLo);

  const drawTrace = (tr, style, dash) => {
    ctx.save();
    ctx.beginPath();
    ctx.setLineDash(dash || []);
    ctx.lineWidth = style.width;
    ctx.strokeStyle = style.color;
    ctx.shadowColor = style.glow;
    ctx.shadowBlur = style.blur;
    ctx.lineJoin = 'round';
    for (let i = 0; i < tr.t.length; i++) {
      const px = X(tr.t[i]), py = clamp(Y(tr.sig[i]), y0 - 2, y1 + 2);
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.restore();
  };

  if (o.b) drawTrace(o.b, { color: 'rgba(255, 209, 102, 0.95)', width: 1.3, glow: 'rgba(255,209,102,0.5)', blur: 5 }, [4, 3]);
  drawTrace(A, { color: '#7dffb0', width: 1.7, glow: 'rgba(125,255,176,0.65)', blur: 6 });

  // 刻度字
  ctx.fillStyle = 'rgba(140, 200, 172, 0.75)';
  ctx.font = '9.5px "Consolas", "SF Mono", monospace';
  ctx.textAlign = 'left';
  ctx.fillText('CH1  ' + (o.divY || '0.2 V/div'), 4, 10);
  ctx.textAlign = 'right';
  ctx.fillText(`${tMax.toFixed(0)} ms`, x1, H - 6);
  ctx.textAlign = 'left';
  ctx.fillText('0', x0 - 2, H - 6);
  if (o.note) {
    ctx.fillStyle = 'rgba(140, 200, 172, 0.5)';
    ctx.textAlign = 'right';
    ctx.fillText(o.note, x1 - 2, 10);
  }
  // 触发标志
  ctx.strokeStyle = 'rgba(255, 209, 102, 0.55)';
  ctx.beginPath();
  ctx.moveTo(x0, y0 + 4); ctx.lineTo(x0 + 7, y0 + 4);
  ctx.moveTo(x0, y1); ctx.lineTo(x0 + 7, y1);
  ctx.stroke();
}

/* ═══════════════════════════════════════════ 扫频谱线 */

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} o  { f:Float64Array, depth:Float64Array, peaks:[{iso,f,depth}],
 *                      fMarker?:number, fMin,fMax, dMax, note?:string }
 */
export function paintSpectrum(ctx, w, h, o) {
  const W = Math.round(w), H = Math.round(h);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (ctx.canvas.width !== W * dpr) { ctx.canvas.width = W * dpr; ctx.canvas.height = H * dpr; }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const C = theme.plot;
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);

  const padL = 30, padR = 8, padT = 12, padB = 18;
  const x0 = padL, x1 = W - padR, y0 = padT, y1 = H - padB;
  const fMin = o.fMin ?? 0, fMax = o.fMax ?? 8;
  const dMax = Math.max(0.02, o.dMax ?? 1);
  const X = (f) => x0 + ((x1 - x0) * (f - fMin)) / (fMax - fMin);
  const Y = (d) => y1 - ((y1 - y0) * clamp(d, 0, dMax * 1.05)) / (dMax * 1.05);

  // 网格
  ctx.strokeStyle = C.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i <= 4; i++) {
    const y = y0 + ((y1 - y0) * i) / 4;
    ctx.moveTo(x0, y); ctx.lineTo(x1, y);
  }
  for (let f = Math.ceil(fMin); f <= fMax; f++) {
    ctx.moveTo(X(f), y0); ctx.lineTo(X(f), y1);
  }
  ctx.stroke();

  // 轴
  ctx.strokeStyle = C.axis;
  ctx.beginPath();
  ctx.moveTo(x0, y1 + 0.5); ctx.lineTo(x1, y1 + 0.5);
  ctx.moveTo(x0 + 0.5, y0); ctx.lineTo(x0 + 0.5, y1);
  ctx.stroke();

  // 曲线（填充 + 描边）
  if (o.f && o.depth) {
    ctx.beginPath();
    ctx.moveTo(X(o.f[0]), y1);
    for (let i = 0; i < o.f.length; i++) ctx.lineTo(X(o.f[i]), Y(o.depth[i]));
    ctx.lineTo(X(o.f[o.f.length - 1]), y1);
    ctx.closePath();
    ctx.fillStyle = C.fill;
    ctx.fill();

    ctx.beginPath();
    for (let i = 0; i < o.f.length; i++) {
      const px = X(o.f[i]), py = Y(o.depth[i]);
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = C.curve;
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }

  // 峰标记
  if (o.peaks) {
    ctx.font = '9.5px "Segoe UI", "Microsoft YaHei", sans-serif';
    for (const p of o.peaks) {
      const px = X(p.f), py = Y(p.depth);
      ctx.strokeStyle = p.iso.key === 'Rb87' ? C.curve : C.envelope;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(px, py - 3); ctx.lineTo(px, y1);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = p.iso.key === 'Rb87' ? C.curve : C.envelope;
      ctx.textAlign = 'center';
      ctx.fillText(p.iso.tag, px, Math.max(y0 + 8, py - 6));
    }
  }

  // 当前射频频率的游标
  if (o.fMarker != null) {
    const px = X(o.fMarker);
    ctx.strokeStyle = theme.name === 'light' ? 'rgba(165,105,26,0.85)' : 'rgba(255,209,102,0.85)';
    ctx.beginPath();
    ctx.moveTo(px, y0); ctx.lineTo(px, y1);
    ctx.stroke();
    ctx.fillStyle = theme.name === 'light' ? '#a5691a' : '#ffd166';
    ctx.beginPath();
    ctx.moveTo(px, y0);
    ctx.lineTo(px - 4, y0 - 5);
    ctx.lineTo(px + 4, y0 - 5);
    ctx.closePath();
    ctx.fill();
  }

  // 刻度
  ctx.fillStyle = C.dim;
  ctx.font = '9px "Consolas", "SF Mono", monospace';
  ctx.textAlign = 'center';
  for (let f = Math.ceil(fMin); f <= fMax; f++) ctx.fillText(String(f), X(f), H - 5);
  ctx.textAlign = 'left';
  ctx.fillText('f / MHz', x0, H - 5);
  ctx.save();
  ctx.translate(10, (y0 + y1) / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = 'center';
  ctx.fillStyle = C.dim;
  ctx.fillText('凹陷深度', 0, 0);
  ctx.restore();
  if (o.note) {
    ctx.textAlign = 'right';
    ctx.fillStyle = C.dim;
    ctx.fillText(o.note, x1 - 2, 10);
  }
}

/* ═══════════════════════════════════════════ 通用曲线 / 散点 */

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} o
 *   { xs:number[], ys:number[], mode:'line'|'scatter', xLabel:string, yLabel:string,
 *     xMin?:number, xMax?:number, yMin?:number, yMax?:number,
 *     marker?:{x:number,y:number}, line?:{slope:number,intercept:number},
 *     note?:string, yInvert?:boolean }
 */
export function paintMetric(ctx, w, h, o) {
  const W = Math.round(w), H = Math.round(h);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (ctx.canvas.width !== W * dpr) { ctx.canvas.width = W * dpr; ctx.canvas.height = H * dpr; }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const C = theme.plot;
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);

  const padL = 34, padR = 9, padT = 12, padB = 19;
  const x0 = padL, x1 = W - padR, y0 = padT, y1 = H - padB;

  const xs = o.xs || [], ys = o.ys || [];
  let xMin = o.xMin ?? Math.min(...xs), xMax = o.xMax ?? Math.max(...xs);
  let yMin = o.yMin ?? Math.min(...ys), yMax = o.yMax ?? Math.max(...ys);
  if (!isFinite(xMin) || !isFinite(xMax)) { xMin = 0; xMax = 1; }
  if (!isFinite(yMin) || !isFinite(yMax)) { yMin = 0; yMax = 1; }
  if (xMax - xMin < 1e-9) { xMin -= 0.5; xMax += 0.5; }
  if (yMax - yMin < 1e-9) { yMin -= 0.5; yMax += 0.5; }
  const padX = (xMax - xMin) * 0.06, padY = (yMax - yMin) * 0.12;
  xMin -= padX; xMax += padX; yMin -= padY; yMax += padY;

  const X = (v) => x0 + ((x1 - x0) * (v - xMin)) / (xMax - xMin);
  const Y = (v) => o.yInvert
    ? y0 + ((y1 - y0) * (v - yMin)) / (yMax - yMin)
    : y1 - ((y1 - y0) * (v - yMin)) / (yMax - yMin);

  // 网格
  ctx.strokeStyle = C.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i <= 3; i++) {
    const y = y0 + ((y1 - y0) * i) / 3;
    ctx.moveTo(x0, y); ctx.lineTo(x1, y);
  }
  for (let i = 0; i <= 4; i++) {
    const x = x0 + ((x1 - x0) * i) / 4;
    ctx.moveTo(x, y0); ctx.lineTo(x, y1);
  }
  ctx.stroke();

  ctx.strokeStyle = C.axis;
  ctx.beginPath();
  ctx.moveTo(x0, y1 + 0.5); ctx.lineTo(x1, y1 + 0.5);
  ctx.moveTo(x0 + 0.5, y0); ctx.lineTo(x0 + 0.5, y1);
  ctx.stroke();

  // 拟合直线
  if (o.line && o.mode === 'scatter') {
    const { slope, intercept } = o.line;
    const ya = slope * xMin + intercept, yb = slope * xMax + intercept;
    ctx.strokeStyle = C.envelope;
    ctx.lineWidth = 1.3;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(X(xMin), Y(ya)); ctx.lineTo(X(xMax), Y(yb));
    ctx.stroke();
    ctx.setLineDash([]);
  }

  if (o.mode === 'line' && xs.length) {
    ctx.beginPath();
    ctx.moveTo(X(xs[0]), y1);
    for (let i = 0; i < xs.length; i++) ctx.lineTo(X(xs[i]), Y(ys[i]));
    ctx.lineTo(X(xs[xs.length - 1]), y1);
    ctx.closePath();
    ctx.fillStyle = C.fill;
    ctx.fill();

    ctx.beginPath();
    for (let i = 0; i < xs.length; i++) {
      const px = X(xs[i]), py = Y(ys[i]);
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = C.curve;
    ctx.lineWidth = 1.6;
    ctx.stroke();
  } else if (o.mode === 'scatter') {
    for (let i = 0; i < xs.length; i++) {
      ctx.beginPath();
      ctx.arc(X(xs[i]), Y(ys[i]), 2.6, 0, TAU);
      ctx.fillStyle = C.curve;
      ctx.fill();
      ctx.strokeStyle = C.bg;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  if (o.marker) {
    const px = X(o.marker.x), py = Y(o.marker.y);
    ctx.strokeStyle = theme.name === 'light' ? 'rgba(165,105,26,0.8)' : 'rgba(255,209,102,0.8)';
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(px, y0); ctx.lineTo(px, y1);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(px, py, 3, 0, TAU);
    ctx.fillStyle = theme.name === 'light' ? '#a5691a' : '#ffd166';
    ctx.fill();
  }

  ctx.fillStyle = C.dim;
  ctx.font = '9px "Consolas", "SF Mono", monospace';
  ctx.textAlign = 'left';
  ctx.fillText(o.xLabel || '', x1 - 44, H - 5);
  ctx.save();
  ctx.translate(10, (y0 + y1) / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = 'center';
  ctx.fillText(o.yLabel || '', 0, 0);
  ctx.restore();
  if (o.note) {
    ctx.textAlign = 'right';
    ctx.fillText(o.note, x1 - 2, 10);
  }
}
