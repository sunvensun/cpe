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
 *   { a:{t:number[],sig:number[]}, b?:同 a, ch2?:{t:number[],v:number[]},
 *     tMax:number, divY?:string, note?:string, off?:boolean,
 *     ch2Name?:string, markEnds?:boolean }
 *
 * ★ 双通道上下分栏（教材图 6-3 的画法）：
 *   上栏 CH2 = 扫场波形（±1 归一化，青），下栏 CH1 = 光电流（绿）。
 *   两栏共用时间轴，所以"凹陷落在三角波峰顶 / 谷底"是一眼能看出来的位置关系 ——
 *   这正是"读波峰 / 读波谷"的依据，不能只画一条光电流。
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

  const A = o.a;
  if (!A || o.off) {
    ctx.fillStyle = 'rgba(125, 255, 176, 0.45)';
    ctx.font = '600 11px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(o.off ? '示波器无信号' : '等待信号…', (x0 + x1) / 2, (y0 + y1) / 2);
    return;
  }

  const two = !!o.ch2;
  const ySplit = two ? y0 + (y1 - y0) * 0.35 : y1;
  const ch1Top = two ? ySplit + 8 : y0;
  const ch1Bot = y1;

  const tMax = o.tMax || A.t[A.t.length - 1] || 40;
  const X = (t) => x0 + ((x1 - x0) * t) / tMax;

  /* ── 上栏：扫场波形（CH2） ───────────────────────────── */
  if (two) {
    const c2 = o.ch2;
    const mid = (y0 + ySplit) / 2;
    const half = ((ySplit - y0) / 2) * 0.84;
    const Y2 = (v) => mid - half * clamp(v, -1.15, 1.15);

    ctx.save();
    ctx.strokeStyle = 'rgba(72, 170, 130, 0.30)';
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(x0, mid + 0.5); ctx.lineTo(x1, mid + 0.5);
    ctx.stroke();
    ctx.restore();

    // 峰 / 谷 参考线（只标第一周期）：凹陷压在哪条线上，就是读"波峰"还是"波谷"
    if (o.markEnds && c2.v) {
      const q = Math.floor(c2.v.length / 2);
      let iHi = 0, iLo = 0;
      for (let i = 0; i <= q; i++) {
        if (c2.v[i] > c2.v[iHi]) iHi = i;
        if (c2.v[i] < c2.v[iLo]) iLo = i;
      }
      ctx.save();
      ctx.strokeStyle = 'rgba(127, 212, 255, 0.26)';
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(X(c2.t[iHi]), y0 + 2); ctx.lineTo(X(c2.t[iHi]), ch1Bot);
      ctx.moveTo(X(c2.t[iLo]), y0 + 2); ctx.lineTo(X(c2.t[iLo]), ch1Bot);
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = 'rgba(127, 212, 255, 0.62)';
      ctx.font = '8.5px "Segoe UI", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('峰', X(c2.t[iHi]), y0 + 9);
      ctx.fillText('谷', X(c2.t[iLo]), y0 + 9);
    }

    ctx.save();
    ctx.beginPath();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(127, 212, 255, 0.85)';
    ctx.shadowColor = 'rgba(127, 212, 255, 0.45)';
    ctx.shadowBlur = 4;
    for (let i = 0; i < c2.t.length; i++) {
      const px = X(c2.t[i]), py = Y2(c2.v[i]);
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = 'rgba(127, 212, 255, 0.72)';
    ctx.font = '9px "Consolas", "SF Mono", monospace';
    ctx.textAlign = 'left';
    ctx.fillText('CH2  ' + (o.ch2Name || '扫场'), 4, y0 + 20);
  }

  /* ── 下栏：光电流（CH1） ─────────────────────────────── */
  let lo = Infinity, hi = -Infinity;
  for (const tr of [A, o.b]) {
    if (!tr) continue;
    for (const v of tr.sig) { if (v < lo) lo = v; if (v > hi) hi = v; }
  }
  if (!isFinite(lo)) { lo = 0; hi = 1; }
  const span = Math.max(1e-4, hi - lo);
  // ★ 分栏后下栏要留出余量：不留的话自动量程把凹陷拉满整栏，像"信号掉到底"，
  //   而教材图里凹陷只占三四个格 —— 场扫描法看到的本来就是"平基线上的一个坑"。
  const yLo = lo - span * (two ? 0.70 : 0.18), yHi = hi + span * (two ? 0.34 : 0.18);
  const Y = (v) => ch1Bot - ((ch1Bot - ch1Top) * (v - yLo)) / (yHi - yLo);

  // 分栏中线
  ctx.strokeStyle = 'rgba(72, 170, 130, 0.26)';
  ctx.beginPath();
  ctx.moveTo(x0, (ch1Top + ch1Bot) / 2); ctx.lineTo(x1, (ch1Top + ch1Bot) / 2);
  ctx.stroke();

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
      const px = X(tr.t[i]), py = clamp(Y(tr.sig[i]), ch1Top - 2, ch1Bot + 2);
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
  ctx.fillText('CH1  ' + (o.divY || '0.2 V/div'), 4, ch1Top + 8);
  ctx.textAlign = 'right';
  ctx.fillText(`${tMax.toFixed(0)} ms`, x1, H - 6);
  ctx.textAlign = 'left';
  ctx.fillText('0', x0 - 2, H - 6);
  if (o.note) {
    ctx.fillStyle = 'rgba(140, 200, 172, 0.5)';
    ctx.textAlign = 'right';
    ctx.fillText(o.note, x1 - 2, 9);
  }
  // 触发标志
  ctx.strokeStyle = 'rgba(255, 209, 102, 0.55)';
  ctx.beginPath();
  ctx.moveTo(x0, y0 + 4); ctx.lineTo(x0 + 7, y0 + 4);
  ctx.moveTo(x0, y1); ctx.lineTo(x0 + 7, y1);
  ctx.stroke();
}

/* ═══════════════════════════════════════════ 射频谱（扫场窗口） */

/**
 * 纵轴 = **这个射频频率能在示波器上打出多深的凹陷**，不是"固定 B 扫频"的线型。
 *
 * ★ 每条同位素画成"平顶 + 洛伦兹肩"：
 *     平台左端 = 凹陷压在三角波谷底（读波谷），右端 = 压在顶点（读波峰），
 *     平台内深度处处相同 —— 所以"找最深"没有意义，只能看位置。
 *   这条曲线与示波器严格同源：游标落在平台内，示波器上就一定有凹陷。
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} o  { f:Float64Array, curves:[{iso,k,lo,hi,w,depth}],
 *                      fMarker?:number, focus?:string, fMin,fMax, dMax,
 *                      marks?:[{f,dir}], note?:string }
 */
export function paintSpectrum(ctx, w, h, o) {
  const W = Math.round(w), H = Math.round(h);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (ctx.canvas.width !== W * dpr) { ctx.canvas.width = W * dpr; ctx.canvas.height = H * dpr; }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const C = theme.plot;
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);

  const padL = 30, padR = 9, padT = 14, padB = 18;
  const x0 = padL, x1 = W - padR, y0 = padT, y1 = H - padB;
  const fMin = o.fMin ?? 0, fMax = o.fMax ?? 8;
  const dMax = Math.max(0.02, o.dMax ?? 1);
  const X = (f) => x0 + ((x1 - x0) * (f - fMin)) / (fMax - fMin);
  const Y = (d) => y1 - ((y1 - y0) * clamp(d, 0, dMax)) / dMax;

  // 网格 / 轴
  ctx.strokeStyle = C.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i <= 4; i++) {
    const y = y0 + ((y1 - y0) * i) / 4;
    ctx.moveTo(x0, y); ctx.lineTo(x1, y);
  }
  const fStep = (fMax - fMin) > 2.4 ? 0.5 : (fMax - fMin) > 1.2 ? 0.25 : 0.1;
  const fStart = Math.ceil(fMin / fStep) * fStep;
  for (let f = fStart; f <= fMax + 1e-9; f += fStep) {
    ctx.moveTo(X(f), y0); ctx.lineTo(X(f), y1);
  }
  ctx.stroke();

  ctx.strokeStyle = C.axis;
  ctx.beginPath();
  ctx.moveTo(x0, y1 + 0.5); ctx.lineTo(x1, y1 + 0.5);
  ctx.moveTo(x0 + 0.5, y0); ctx.lineTo(x0 + 0.5, y1);
  ctx.stroke();

  const colOf = (iso) => (iso.key === 'Rb87' ? C.curve : C.envelope);
  const curves = o.curves || [];
  ctx.save();
  ctx.beginPath();
  ctx.rect(x0, y0, x1 - x0, y1 - y0);
  ctx.clip();

  for (const c of curves) {
    const col = colOf(c.iso);
    // 填充
    ctx.beginPath();
    ctx.moveTo(X(o.f[0]), y1);
    for (let i = 0; i < o.f.length; i++) ctx.lineTo(X(o.f[i]), Y(c.depth[i]));
    ctx.lineTo(X(o.f[o.f.length - 1]), y1);
    ctx.closePath();
    ctx.fillStyle = col;
    ctx.globalAlpha = 0.11;
    ctx.fill();
    ctx.globalAlpha = 1;
    // 曲线
    ctx.beginPath();
    for (let i = 0; i < o.f.length; i++) {
      const px = X(o.f[i]), py = Y(c.depth[i]);
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.7;
    ctx.stroke();
    // 平台两端：谷底 / 峰顶（短竖标，高度 8 px）
    ctx.lineWidth = 1.4;
    ctx.globalAlpha = 0.8;
    for (const fEnd of [c.lo, c.hi]) {
      const px = X(fEnd);
      if (px < x0 || px > x1) continue;
      ctx.beginPath();
      ctx.moveTo(px, Y(c.w));
      ctx.lineTo(px, Y(c.w) + 8);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    // 同位素名：平台最靠右的那条标在右端（右对齐），其余标在左端 —— 两条平台
    // 在中段大面积重叠，都居中写会叠在一起
    const top = curves.reduce((a2, b2) => (b2.hi > a2.hi ? b2 : a2), curves[0]);
    const rightEnd = c === top;
    const pxT = rightEnd ? X(c.hi) - 5 : X(c.lo) + 3;
    if (pxT > x0 + 2 && pxT < x1 - 2) {
      ctx.fillStyle = col;
      ctx.font = `${c.iso.key === o.focus ? 'bold ' : ''}9.5px "Segoe UI", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = rightEnd ? 'right' : 'left';
      ctx.fillText(c.iso.tag, pxT, Y(c.w) - 4);
    }
  }
  ctx.restore();

  // 已记录的读数（03 用）：轴上小三角，正向实心 / 负向空心
  if (o.marks && o.marks.length) {
    for (const m of o.marks) {
      const px = X(m.f);
      if (px < x0 - 1 || px > x1 + 1) continue;
      ctx.beginPath();
      ctx.moveTo(px, y1 - 1);
      ctx.lineTo(px - 3.2, y1 - 7.5);
      ctx.lineTo(px + 3.2, y1 - 7.5);
      ctx.closePath();
      if (m.dir > 0) { ctx.fillStyle = C.curve; ctx.fill(); }
      else { ctx.strokeStyle = C.envelope; ctx.lineWidth = 1.1; ctx.stroke(); }
    }
  }

  // 当前射频频率的游标：竖线 + 落在每条曲线上的实心点
  if (o.fMarker != null && o.fMarker >= fMin && o.fMarker <= fMax) {
    const px = X(o.fMarker);
    const amber = theme.name === 'light' ? '#a5691a' : '#ffd166';
    ctx.strokeStyle = amber;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px, y0); ctx.lineTo(px, y1);
    ctx.stroke();
    // 游标处的凹陷深度点 —— 与示波器上的凹陷深度是同一个数
    let bi = 0, bd = Infinity;
    if (o.f) for (let i = 0; i < o.f.length; i++) {
      const q = Math.abs(o.f[i] - o.fMarker);
      if (q < bd) { bd = q; bi = i; }
    }
    for (const c of (o.curves || [])) {
      const py = Y(c.depth[bi]);
      ctx.beginPath();
      ctx.arc(px, py, 2.6, 0, TAU);
      ctx.fillStyle = amber;
      ctx.fill();
    }
    ctx.fillStyle = amber;
    // ★ 三角画在绘图区**内侧**（y0 往下 1~6 px）：画在上边距会压住右上角的"扫场 ±xxx mG"
    ctx.beginPath();
    ctx.moveTo(px, y0 + 1);
    ctx.lineTo(px - 4, y0 + 6);
    ctx.lineTo(px + 4, y0 + 6);
    ctx.closePath();
    ctx.fill();
  }

  // 刻度
  ctx.fillStyle = C.dim;
  ctx.font = '9px "Consolas", "SF Mono", monospace';
  ctx.textAlign = 'center';
  for (let f = fStart; f <= fMax + 1e-9; f += fStep) ctx.fillText(String(+f.toFixed(2)), X(f), H - 5);
  ctx.textAlign = 'left';
  ctx.font = '8.5px "Consolas", "SF Mono", monospace';
  ctx.fillText('f/MHz', x0, H - 4);
  ctx.save();
  ctx.translate(10, (y0 + y1) / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = 'center';
  ctx.fillStyle = C.dim;
  ctx.fillText('凹陷深度', 0, 0);
  ctx.restore();
  if (o.note) {
    ctx.textAlign = 'right';
    // ★ 交错告警必须显眼：淡灰小字放在右上角时没人会注意
    ctx.fillStyle = o.warn ? (theme.name === 'light' ? '#a5301a' : '#ff8a72') : C.dim;
    ctx.font = `${o.warn ? 'bold ' : ''}9px "Segoe UI", "Microsoft YaHei", sans-serif`;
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

/* ═══════════════════════════════════════════ 正反场双支线 */

/**
 * +B / −B 两组数据画在同一张图上：两条近似平行的直线，
 * 竖直间距 = 2k·B_e —— 地磁场的两倍效应，这个间距就是"求地磁"的依据。
 *
 * @param {object} o { plus:[{x,y}], minus:[{x,y}], k:number, gap:number, note:string }
 */
export function paintPairs(ctx, w, h, o) {
  const W = Math.round(w), H = Math.round(h);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (ctx.canvas.width !== W * dpr) { ctx.canvas.width = W * dpr; ctx.canvas.height = H * dpr; }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const C = theme.plot;
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);

  const padL = 34, padR = 10, padT = 12, padB = 19;
  const x0 = padL, x1 = W - padR, y0 = padT, y1 = H - padB;

  const all = [...(o.plus || []), ...(o.minus || [])];
  let xMin = 0, xMax = 1, yMin = 0, yMax = 1;
  if (all.length) {
    xMin = Math.min(...all.map((p) => p.x));
    xMax = Math.max(...all.map((p) => p.x));
    yMin = Math.min(...all.map((p) => p.y));
    yMax = Math.max(...all.map((p) => p.y));
    if (xMax - xMin < 1e-6) { xMin -= 1; xMax += 1; }
    if (yMax - yMin < 1e-6) { yMin -= 0.5; yMax += 0.5; }
    const px = (xMax - xMin) * 0.10, py = (yMax - yMin) * 0.14;
    xMin -= px; xMax += px; yMin -= py; yMax += py;
    yMin = Math.max(0, yMin);
  }
  const X = (v) => x0 + ((x1 - x0) * (v - xMin)) / (xMax - xMin);
  const Y = (v) => y1 - ((y1 - y0) * (v - yMin)) / (yMax - yMin);

  // 网格 / 轴
  ctx.strokeStyle = C.grid; ctx.lineWidth = 1; ctx.beginPath();
  for (let i = 0; i <= 3; i++) { const y = y0 + ((y1 - y0) * i) / 3; ctx.moveTo(x0, y); ctx.lineTo(x1, y); }
  for (let i = 0; i <= 4; i++) { const x = x0 + ((x1 - x0) * i) / 4; ctx.moveTo(x, y0); ctx.lineTo(x, y1); }
  ctx.stroke();
  ctx.strokeStyle = C.axis; ctx.beginPath();
  ctx.moveTo(x0, y1 + 0.5); ctx.lineTo(x1, y1 + 0.5);
  ctx.moveTo(x0 + 0.5, y0); ctx.lineTo(x0 + 0.5, y1);
  ctx.stroke();

  // 两条支线分别过 f = k(B_c ± B_e)：间距 2kB_e 就是地磁的两倍效应
  const e = o.k > 0 ? (o.gap || 0) / (2 * o.k) : 0;
  const drawSet = (pts, color, dash, off) => {
    if (!pts.length) return;
    const xs = pts.map((p) => p.x).sort((a, b) => a - b);
    ctx.save();
    if (dash) ctx.setLineDash([4, 3]);
    ctx.strokeStyle = color; ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(X(xs[0]), Y(o.k * xs[0] + off));
    ctx.lineTo(X(xs[xs.length - 1]), Y(o.k * xs[xs.length - 1] + off));
    ctx.stroke();
    ctx.restore();
    for (const p of pts) {
      ctx.beginPath();
      ctx.arc(X(p.x), Y(p.y), 2.6, 0, Math.PI * 2);
      ctx.fillStyle = color; ctx.fill();
      ctx.strokeStyle = C.bg; ctx.lineWidth = 1; ctx.stroke();
    }
  };
  drawSet(o.plus || [], C.curve, false, +o.k * e);
  drawSet(o.minus || [], C.envelope, true, -o.k * e);

  // 标注
  ctx.font = '9px "Consolas", "SF Mono", monospace';
  ctx.fillStyle = C.curve; ctx.textAlign = 'left';
  ctx.fillText('+B', x0 + 4, y0 + 9);
  ctx.fillStyle = C.envelope;
  ctx.fillText('−B', x0 + 22, y0 + 9);
  ctx.fillStyle = C.dim;
  ctx.textAlign = 'left';
  ctx.fillText('B_c / G', x1 - 42, H - 5);
  ctx.save();
  ctx.translate(10, (y0 + y1) / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = 'center';
  ctx.fillText('f / MHz', 0, 0);
  ctx.restore();
  if (o.note) {
    ctx.textAlign = 'right';
    ctx.fillStyle = C.dim;
    ctx.fillText(o.note, x1 - 2, 10);
  }
}

/* ═══════════════════════════════════════════ 柱状图（教材表 1 的四个读数） */

/**
 * @param {object} o { labels:string[], values:number[], colors:string[], yLabel, note }
 */
export function paintBars(ctx, w, h, o) {
  const W = Math.round(w), H = Math.round(h);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (ctx.canvas.width !== W * dpr) { ctx.canvas.width = W * dpr; ctx.canvas.height = H * dpr; }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const C = theme.plot;
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);

  const padL = 34, padR = 8, padT = 12, padB = 18;
  const x0 = padL, x1 = W - padR, y0 = padT, y1 = H - padB;
  const vals = (o.values || []).map((v) => (Number.isFinite(v) ? v : 0));
  const vmax = Math.max(0.001, ...vals) * 1.12;
  const n = Math.max(1, vals.length);
  const bw = ((x1 - x0) / n) * 0.56;

  ctx.strokeStyle = C.grid; ctx.lineWidth = 1; ctx.beginPath();
  for (let i = 0; i <= 3; i++) {
    const y = y0 + ((y1 - y0) * i) / 3;
    ctx.moveTo(x0, y); ctx.lineTo(x1, y);
  }
  ctx.stroke();
  ctx.strokeStyle = C.axis; ctx.beginPath();
  ctx.moveTo(x0, y1 + 0.5); ctx.lineTo(x1, y1 + 0.5);
  ctx.moveTo(x0 + 0.5, y0); ctx.lineTo(x0 + 0.5, y1);
  ctx.stroke();

  vals.forEach((v, i) => {
    const cx = x0 + ((x1 - x0) * (i + 0.5)) / n;
    const bh = ((y1 - y0) * v) / vmax;
    ctx.fillStyle = (o.colors && o.colors[i]) || C.curve;
    ctx.globalAlpha = 0.85;
    ctx.fillRect(cx - bw / 2, y1 - bh, bw, bh);
    ctx.globalAlpha = 1;
    ctx.fillStyle = C.text;
    ctx.font = '9px "Consolas", "SF Mono", monospace';
    ctx.textAlign = 'center';
    if (v > 0) ctx.fillText(v.toFixed(3), cx, Math.max(y0 + 8, y1 - bh - 3));
    ctx.fillStyle = C.dim;
    ctx.fillText((o.labels && o.labels[i]) || '', cx, H - 5);
  });

  ctx.save();
  ctx.translate(10, (y0 + y1) / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = 'center';
  ctx.fillStyle = C.dim;
  ctx.fillText(o.yLabel || '', 0, 0);
  ctx.restore();
  if (o.note) {
    ctx.textAlign = 'right';
    ctx.fillStyle = C.dim;
    ctx.fillText(o.note, x1 - 2, 10);
  }
}

/* ═══════════════════════════════════════════ 指南针 · 方位条 */

/**
 * 三行箭头：地磁水平分量、水平场、扫场，都画在光轴（+x）上。
 * 向右 = 与光轴同向，向左 = 反向。
 *
 * @param {object} o { earth:number, horiz:number, sweep:number }  单位 G，带符号
 */
export function paintCompass(ctx, w, h, o) {
  const W = Math.round(w), H = Math.round(h);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (ctx.canvas.width !== W * dpr) { ctx.canvas.width = W * dpr; ctx.canvas.height = H * dpr; }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);

  const light = theme.name === 'light';
  const COLS = [
    light ? '#c0392b' : '#ff8a7a',   // 地磁
    light ? '#a5691a' : '#ffc14a',   // 水平场
    light ? '#1a7fa3' : '#7fd4ff',   // 扫场
  ];
  const NAMES = ['地磁', '水平场', '扫场'];
  const vals = [o.earth || 0, o.horiz || 0, o.sweep || 0];

  const x0 = 58, x1 = W - 22;
  const half = (x1 - x0) * 0.5;
  const origin = x0 + half;
  const yRows = [14, 32, 50];

  // 零点竖线
  ctx.save();
  ctx.strokeStyle = light ? 'rgba(66,89,107,0.35)' : 'rgba(143,169,184,0.35)';
  ctx.setLineDash([2, 3]);
  ctx.beginPath();
  ctx.moveTo(origin + 0.5, 5);
  ctx.lineTo(origin + 0.5, H - 8);
  ctx.stroke();
  ctx.restore();

  ctx.font = '9px "Consolas", "SF Mono", monospace';
  const maxB = 1.4;

  vals.forEach((v, i) => {
    const y = yRows[i];
    ctx.fillStyle = light ? '#55697a' : '#8fa9b8';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(NAMES[i], 2, y);

    const len = Math.max(3, Math.min(half, (Math.abs(v) / maxB) * half));
    const dir = v >= 0 ? 1 : -1;
    const xa = origin, xb = origin + dir * len;

    ctx.strokeStyle = COLS[i];
    ctx.fillStyle = COLS[i];
    ctx.lineWidth = 1.4;
    if (Math.abs(v) > 0.004) {
      ctx.beginPath();
      ctx.moveTo(xa, y);
      ctx.lineTo(xb, y);
      ctx.stroke();
      // 箭头
      ctx.beginPath();
      ctx.moveTo(xb + dir * 4, y);
      ctx.lineTo(xb - dir * 1.2, y - 3.2);
      ctx.lineTo(xb - dir * 1.2, y + 3.2);
      ctx.closePath();
      ctx.fill();
      // ★ 不画数值：箭头已经画到 x1，再在 x1 右对齐写数字就会压到箭头上。
      //   具体数值在左栏控件里有，这里只表达方向与相对大小。
    } else {
      ctx.globalAlpha = 0.35;
      ctx.beginPath();
      ctx.arc(origin, y, 1.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  });

}
