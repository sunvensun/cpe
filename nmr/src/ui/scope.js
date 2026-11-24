/**
 * 绘图：示波器（X-Y 扫场谱 / 自旋回波）+ 右下曲线图（线型 / ν–B / ln A–2τ）
 * ════════════════════════════════════════════════════════════════
 * ★ 示波器屏幕**两种主题下都保持暗底**（真实仪器的荧光屏，开灯也不会变白），
 *   所以这一块用固定颜色；右下曲线图是"纸面图表"，跟着主题走（theme.plot）。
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
  echo: '#53ffc4',
  echoFill: 'rgba(83, 255, 196, 0.12)',
  mark: '#ff9a6a',
  dim: 'rgba(125, 151, 168, 0.55)',
};

/** 把坐标域切成"好看"的刻度（1/2/5 × 10ⁿ） */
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

/** 按刻度步长决定小数位 */
function fmtTick(v, step) {
  const d = step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3;
  return v.toFixed(d);
}

function frame(ctx, w, h) {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = SCR.bg;
  ctx.fillRect(0, 0, w, h);
}

/* ═══════════════════════════════════ 示波器分发 */

export function paintScope(ctx, w, h, o) {
  frame(ctx, w, h);
  if (o.mode === 'echo') paintEcho(ctx, w, h, o);
  else paintXY(ctx, w, h, o);
}

/* ═══════════════════════════════════ X-Y：扫场谱 */

function paintXY(ctx, w, h, o) {
  const padL = 38, padR = 13, padT = 15, padB = 27;
  const x0 = padL, x1 = w - padR, y0 = padT, y1 = h - padB;

  const amp = Math.max(1e-9, o.span / 2);
  const Bc = o.Bc;
  const bLo = Bc - amp, bHi = Bc + amp;
  // ★ Y 轴留一段负向：未起振时基线落在偏下位置，看起来才像示波器，
  //   而不是整条噪声贴在最底边
  const vMin = -0.18;
  const vMax = Math.max(0.85, (o.peak || 0) * 1.18);

  const X = (b) => x0 + ((b - bLo) / (bHi - bLo)) * (x1 - x0);
  const Y = (v) => y1 - ((v - vMin) / (vMax - vMin)) * (y1 - y0);

  // ── 网格（5 × 5）
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const xx = x0 + ((x1 - x0) * i) / 4;
    ctx.strokeStyle = i === 2 ? SCR.gridMajor : SCR.grid;
    ctx.beginPath();
    ctx.moveTo(xx, y0);
    ctx.lineTo(xx, y1);
    ctx.stroke();
  }
  for (let i = 0; i <= 4; i++) {
    const yy = y0 + ((y1 - y0) * i) / 4;
    ctx.strokeStyle = i === 4 ? SCR.gridMajor : SCR.grid;
    ctx.beginPath();
    ctx.moveTo(x0, yy);
    ctx.lineTo(x1, yy);
    ctx.stroke();
  }

  // ── 窗口中心（B = Bc）那条虚线：02 里判断"峰居中"就看它
  ctx.save();
  ctx.setLineDash([3, 4]);
  ctx.strokeStyle = SCR.dim;
  ctx.beginPath();
  ctx.moveTo(X(Bc), y0);
  ctx.lineTo(X(Bc), y1);
  ctx.stroke();
  ctx.restore();

  // ── 曲线
  const B = o.B, v = o.v;
  const n = B.length;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const px = X(B[i]), py = Y(v[i]);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  // 填充到零基线
  ctx.save();
  ctx.lineTo(X(B[n - 1]), Y(0));
  ctx.lineTo(X(B[0]), Y(0));
  ctx.closePath();
  ctx.fillStyle = SCR.traceFill;
  ctx.fill();
  ctx.restore();

  // 零基线
  ctx.strokeStyle = 'rgba(120, 200, 230, 0.22)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x0, Y(0));
  ctx.lineTo(x1, Y(0));
  ctx.stroke();

  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const px = X(B[i]), py = Y(v[i]);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.strokeStyle = SCR.trace;
  ctx.lineWidth = 1.5;
  ctx.lineJoin = 'round';
  ctx.stroke();

  // ── 共振点（峰的位置）标一个小三角
  if (o.Bres > bLo && o.Bres < bHi && o.on) {
    const px = X(o.Bres);
    ctx.fillStyle = SCR.mark;
    ctx.beginPath();
    ctx.moveTo(px, y0 + 1);
    ctx.lineTo(px - 4, y0 + 7);
    ctx.lineTo(px + 4, y0 + 7);
    ctx.closePath();
    ctx.fill();
  }

  // ── 坐标文字
  ctx.font = '10px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.fillStyle = SCR.text;
  ctx.textAlign = 'center';
  const spanU = o.span * 1e6;
  const ticksX = niceTicks(-spanU / 2, spanU / 2, 5);
  for (const val of ticksX) {
    const xx = X(Bc + val * 1e-6);
    if (xx < x0 - 1 || xx > x1 + 1) continue;
    ctx.fillText(fmtTick(val, ticksX.length > 1 ? ticksX[1] - ticksX[0] : 1), xx, y1 + 13);
  }
  ctx.textAlign = 'left';
  // ★ 横轴零点 = 扫场窗口中心（= 当前工作点 B），不是永磁体的 B₀ —— 有偏置电流时两者差几十 mT
  ctx.fillText('ΔB / μT', x0, h - 4);

  ctx.textAlign = 'right';
  ctx.fillStyle = SCR.text;
  const ticksY = niceTicks(vMin, vMax, 4);
  const stepY = ticksY.length > 1 ? ticksY[1] - ticksY[0] : 0.2;
  for (const v of ticksY) {
    if (v < vMin - 1e-9 || v > vMax + 1e-9) continue;
    ctx.fillText(fmtTick(v, stepY), x0 - 5, Y(v) + 3);
  }

  // ── 状态字
  ctx.textAlign = 'right';
  ctx.fillStyle = o.on ? SCR.textHi : SCR.dim;
  ctx.font = '10.5px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.fillText(o.on ? 'CH1  200 mV/div' : '未起振 · 仅有噪声', x1 - 2, y0 + 10);
}

/* ═══════════════════════════════════ 自旋回波 */

function paintEcho(ctx, w, h, o) {
  const padL = 40, padR = 14, padT = 18, padB = 27;
  const x0 = padL, x1 = w - padR, y0 = padT, y1 = h - padB;
  const tMax = o.tMax || 1;

  const X = (t) => x0 + (t / tMax) * (x1 - x0);
  const Y = (m) => y1 - (Math.min(1.06, m) / 1.06) * (y1 - y0);

  // 网格
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const xx = x0 + ((x1 - x0) * i) / 4;
    ctx.strokeStyle = i === 0 ? SCR.gridMajor : SCR.grid;
    ctx.beginPath();
    ctx.moveTo(xx, y0);
    ctx.lineTo(xx, y1);
    ctx.stroke();
  }
  for (let i = 0; i <= 4; i++) {
    const yy = y0 + ((y1 - y0) * i) / 4;
    ctx.strokeStyle = i === 4 ? SCR.gridMajor : SCR.grid;
    ctx.beginPath();
    ctx.moveTo(x0, yy);
    ctx.lineTo(x1, yy);
    ctx.stroke();
  }

  // 基线
  ctx.strokeStyle = SCR.gridMajor;
  ctx.beginPath();
  ctx.moveTo(x0, y1);
  ctx.lineTo(x1, y1);
  ctx.stroke();

  // ── 2τ 竖虚线（回波位置）
  const xe = X(o.echoT);
  ctx.save();
  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = SCR.mark;
  ctx.globalAlpha = 0.7;
  ctx.beginPath();
  ctx.moveTo(xe, y0);
  ctx.lineTo(xe, y1);
  ctx.stroke();
  ctx.restore();

  // ── 包络：**逐列取极值**再画
  //   ★ 回波只有 2~3 ms 宽（受 T₂* 限制），而时基是秒级 —— 均匀采样会整个漏掉它。
  //     拿解析式在每列的时间区间里取最大值，画出来才是真实示波器在慢时基下看到的样子：
  //     一根竖线。这也是"180° 只能把散相收回来、收不窄线宽"的直观证据。
  const t2s = o.t2s || 1.5e-3;
  const shape = o.shape;
  const cols = Math.max(80, Math.round(x1 - x0));
  const dt = tMax / cols;
  const colMax = (a, b) => {
    // FID 段（t < τ）单调下降 → 列内最大值在左端
    let v = a < o.tau ? Math.exp(-a / t2s) : 0;
    // 回波段：以 2τ 为心的双边指数 → 列内离 2τ 最近处最大
    const d = o.echoT >= a && o.echoT <= b ? 0
      : Math.min(Math.abs(a - o.echoT), Math.abs(b - o.echoT));
    return Math.max(v, o.echoH * Math.exp(-d / t2s));
  };

  const vals = new Float64Array(cols);
  for (let j = 0; j < cols; j++) vals[j] = shape ? colMax(j * dt, (j + 1) * dt) : 0;

  const colW = Math.max(1.2, (x1 - x0) / cols);
  ctx.fillStyle = SCR.echoFill;
  for (let j = 0; j < cols; j++) {
    if (vals[j] < 0.004) continue;
    ctx.fillRect(X(j * dt), Y(vals[j]), colW, y1 - Y(vals[j]));
  }

  ctx.beginPath();
  for (let j = 0; j < cols; j++) {
    const px = X((j + 0.5) * dt);
    const py = Y(vals[j]);
    if (j === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.strokeStyle = SCR.echo;
  ctx.lineWidth = 1.6;
  ctx.lineJoin = 'round';
  ctx.stroke();

  // ── 脉冲标记
  const pulse = (tt, label, up) => {
    const px = X(tt);
    ctx.strokeStyle = SCR.trace;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(px, y1 - 4);
    ctx.lineTo(px, y1 - (up ? 26 : 18));
    ctx.stroke();
    ctx.fillStyle = SCR.trace;
    ctx.font = '9.5px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(label, px, y1 - (up ? 30 : 22));
  };
  pulse(0, '90°', true);
  pulse(o.tau, '180°', true);

  // 回波峰高标注（峰很高时改写在峰下，否则会压住顶部的 τ 行）
  ctx.fillStyle = SCR.mark;
  ctx.font = '10px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'left';
  const peakY = Y(o.echoH);
  const ly = peakY - 6 > y0 + 24 ? peakY - 6 : peakY + 14;
  ctx.fillText(`回波 ${(o.echoH * 100).toFixed(0)}%`, xe + 6, ly);

  // 横轴刻度
  ctx.fillStyle = SCR.text;
  ctx.font = '10px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  const tx = niceTicks(0, tMax, 5);
  const stx = tx.length > 1 ? tx[1] - tx[0] : 1;
  for (const v of tx) {
    const xx = X(v);
    if (xx > x1 + 1) continue;
    ctx.fillText(fmtTick(v, stx), xx, y1 + 13);
  }
  ctx.textAlign = 'left';
  ctx.fillText('t / s', x0, h - 4);

  // 纵轴刻度
  ctx.textAlign = 'right';
  for (const v of [0, 0.5, 1]) {
    ctx.fillText(v.toFixed(1), x0 - 5, Y(v) + 3);
  }

  // 回波峰顶加一个圆点，否则窄峰在秒级扫描下只是一根细线
  ctx.beginPath();
  ctx.arc(X(o.echoT), Y(o.echoH), 2.6, 0, TAU);
  ctx.fillStyle = SCR.mark;
  ctx.fill();

  // 顶部信息：左"回波有多窄"，右"两个脉冲在哪"
  //   ★ 不写这一句，学生会以为"回波是一根竖线"是画错了
  //   ★ 只写"回波宽"，时基交给横轴刻度 —— 两句挤在一起会打架
  ctx.textAlign = 'left';
  ctx.fillStyle = SCR.dim;
  ctx.font = '10px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.fillText(`回波宽 ${((o.fwhm || 0) * 1000).toFixed(1)} ms`, x0, y0 + 10);

  ctx.textAlign = 'right';
  ctx.fillStyle = SCR.textHi;
  ctx.font = '10.5px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.fillText(`τ = ${o.tau.toFixed(3)} s · 2τ = ${(2 * o.tau).toFixed(3)} s`, x1 - 2, y0 + 10);
}

/* ═══════════════════════════════════ 右下：线型对比 */

/**
 * 横轴用**场**（相对各自共振点的 μT）而不是频率 ——
 * 因为两个样品的 γ 差 6 %，用频率画会一宽一窄；用场画两条线完全重合，
 * 正好说明"线宽的本质是场的分布"。
 */
export function paintLineShape(ctx, w, h, o) {
  const C = theme.plot;
  const padL = 40, padR = 12, padT = 14, padB = 32;
  const x0 = padL, x1 = w - padR, y0 = padT, y1 = h - padB;

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, w, h);

  const xMax = o.xMax || 12;      // μT
  const X = (u) => x0 + ((u + xMax) / (2 * xMax)) * (x1 - x0);
  const Y = (v) => y1 - v * (y1 - y0);

  // 网格
  ctx.strokeStyle = C.grid;
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const xx = x0 + ((x1 - x0) * i) / 4;
    ctx.beginPath();
    ctx.moveTo(xx, y0); ctx.lineTo(xx, y1); ctx.stroke();
  }
  for (let i = 0; i <= 2; i++) {
    const yy = y0 + ((y1 - y0) * i) / 2;
    ctx.beginPath();
    ctx.moveTo(x0, yy); ctx.lineTo(x1, yy); ctx.stroke();
  }

  // 半高线（0.5）
  ctx.save();
  ctx.setLineDash([3, 3]);
  ctx.strokeStyle = C.axis;
  ctx.beginPath();
  ctx.moveTo(x0, Y(0.5));
  ctx.lineTo(x1, Y(0.5));
  ctx.stroke();
  ctx.restore();

  // 曲线
  for (const c of o.curves) {
    ctx.beginPath();
    for (let i = 0; i < c.x.length; i++) {
      const px = X(c.x[i]), py = Y(c.y[i]);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = c.color;
    ctx.lineWidth = c.dash ? 1.2 : 1.7;
    ctx.setLineDash(c.dash ? [4, 3] : []);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // 坐标
  ctx.font = '10px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.fillStyle = C.text;
  ctx.textAlign = 'center';
  const tlx = niceTicks(-xMax, xMax, 5);
  const slx = tlx.length > 1 ? tlx[1] - tlx[0] : 1;
  for (const v of tlx) {
    ctx.fillText(fmtTick(v, slx), X(v), y1 + 12);
  }
  ctx.textAlign = 'left';
  ctx.fillText('失谐 / μT', x0, h - 4);

  // 图例
  if (o.legend) {
    let lx = x1;
    ctx.textAlign = 'right';
    for (let i = o.legend.length - 1; i >= 0; i--) {
      const g = o.legend[i];
      ctx.fillStyle = g.color;
      ctx.fillText(g.tag, lx, y0 + 9);
      lx -= ctx.measureText(g.tag).width + 12;
    }
  }
}

/* ═══════════════════════════════════ 右下：拟合图 */

export function paintFit(ctx, w, h, o) {
  const C = theme.plot;
  const padL = 46, padR = 14, padT = 18, padB = 34;
  const x0 = padL, x1 = w - padR, y0 = padT, y1 = h - padB;

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, w, h);

  const xs = o.xRange, ys = o.yRange;
  const X = (v) => x0 + ((v - xs[0]) / (xs[1] - xs[0] || 1)) * (x1 - x0);
  const Y = (v) => y1 - ((v - ys[0]) / (ys[1] - ys[0] || 1)) * (y1 - y0);

  // 网格
  ctx.strokeStyle = C.grid;
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const xx = x0 + ((x1 - x0) * i) / 4;
    ctx.beginPath(); ctx.moveTo(xx, y0); ctx.lineTo(xx, y1); ctx.stroke();
  }
  for (let i = 0; i <= 3; i++) {
    const yy = y0 + ((y1 - y0) * i) / 3;
    ctx.beginPath(); ctx.moveTo(x0, yy); ctx.lineTo(x1, yy); ctx.stroke();
  }

  // 拟合直线
  for (const s of o.series) {
    if (!s.line) continue;
    const xa = xs[0], xb = xs[1];
    ctx.beginPath();
    ctx.moveTo(X(xa), Y(s.line.a + s.line.b * xa));
    ctx.lineTo(X(xb), Y(s.line.a + s.line.b * xb));
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 1.8;
    ctx.globalAlpha = 0.9;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // 数据点
  for (const s of o.series) {
    for (const p of s.pts) {
      ctx.beginPath();
      ctx.arc(X(p.x), Y(p.y), 3, 0, TAU);
      ctx.fillStyle = s.color;
      ctx.fill();
      ctx.strokeStyle = C.bg;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  // 轴
  ctx.font = '10px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.fillStyle = C.text;
  ctx.textAlign = 'center';
  const tx = niceTicks(xs[0], xs[1], 5);
  const stx = tx.length > 1 ? tx[1] - tx[0] : 1;
  for (const v of tx) {
    ctx.fillText(o.xFmt ? o.xFmt(v) : fmtTick(v, stx), X(v), y1 + 12);
  }
  ctx.textAlign = 'right';
  const ty = niceTicks(ys[0], ys[1], 4);
  const sty = ty.length > 1 ? ty[1] - ty[0] : 1;
  for (const v of ty) {
    ctx.fillText(o.yFmt ? o.yFmt(v) : fmtTick(v, sty), x0 - 5, Y(v) + 3);
  }
  ctx.textAlign = 'left';
  ctx.fillText(o.xLabel || '', x0, h - 4);
  ctx.textAlign = 'right';
  ctx.fillText(o.yLabel || '', x1, h - 4);

  // 图例
  if (o.legend) {
    let lx = x1 - 2;
    ctx.textAlign = 'right';
    for (let i = o.legend.length - 1; i >= 0; i--) {
      const g = o.legend[i];
      ctx.fillStyle = g.color;
      ctx.fillText(g.tag, lx, y0 + 9);
      lx -= ctx.measureText(g.tag).width + 12;
    }
  }
}
