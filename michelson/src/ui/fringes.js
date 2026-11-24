/**
 * 等倾干涉圆环的渲染（Canvas 2D）
 * ════════════════════════════════════════════════════════════════
 * 这是本实验"看得见什么"的全部来源。真实装置里，屏上看到的是：
 *   · 两镜严格垂直 → 一组**同心圆环**，中心级次最高，越往外越密；
 *   · M2 稍微一歪  → 环心整个平移出屏，只剩一段段"弧"，再歪就接近直条纹；
 *   · d 变大       → 圆环从中心**冒出**并向外扩张；d 变小则向中心**收缩**消失；
 *   · 钠光双线     → 两套圆环错开，整体对比度随 d 周期性地起伏（拍）。
 *
 * 所以这里不是"画个装饰图"，而是按
 *      I(r) = ½ [ 1 + V·cos( 2π/λ · (2d·cos i + 2α·r) ) ]
 * 逐像素算出来的。为了让密集的环不至于糊成一片，还乘了一个 sinc 抗锯齿因子
 * （一个像素覆盖的相位跨度超过 π 时，环自然淡出 —— 跟真实眼睛/相机的表现一致）。
 *
 * 坐标系：屏心为原点，x 向右、y 向上，单位 **mm**（与 core/michelson.js 一致）。
 */

import { INSTR, wlMM, visibility, tiltToBeta } from '../core/michelson.js';
import { theme } from './theme.js';

/**
 * ★ 逐像素图必须走"离屏画布 + drawImage"，不能直接 putImageData。
 *   putImageData 的两个特性会毁掉画面：
 *     ① 它按**设备像素**写入，无视 ctx 的缩放变换 —— 在 dpr = 1.25/1.5/2 的
 *        屏幕上（Windows 125 % / 150 % 缩放、Mac Retina）整幅条纹只画到
 *        画布左上角 1/dpr² 的区域，圆心跑到左上，与屏框圆心错开；
 *     ② 它无视 clip —— 圆形视场的方角会盖到圆外。
 *   先画进同尺寸离屏画布，再用 drawImage 贴回去，缩放与裁剪就都正常了。
 */
let _bufs = new Map();
function offscreen(w, h) {
  const key = `${w}x${h}`;
  let c = _bufs.get(key);
  if (!c) {
    c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    _bufs.set(key, c);
  }
  return c;
}

/**
 * 把圆环画进一块矩形画布（整块填满，不画边框/刻度）。
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w  CSS 像素宽
 * @param {number} h  CSS 像素高
 * @param {object} o  { d, axMin, ayMin, lambdaNm, dLambdaNm, Rmm, f, tint, bg, fieldR }
 */
export function paintFringes(ctx, w, h, o) {
  const d = Math.max(o.d ?? 0, 0);
  // ★ 相位里的线性项是**波前夹角** β = α·L/f，不是镜面倾角 α 本身
  const ax = tiltToBeta(o.axMin || 0);
  const ay = tiltToBeta(o.ayMin || 0);
  const lam = wlMM(o.lambdaNm ?? INSTR.lambdaHeNe);
  const f = o.f ?? INSTR.f;
  const Rmm = o.Rmm ?? INSTR.screenR;
  const V = o.dLambdaNm ? visibility(d, o.lambdaNm ?? INSTR.lambdaNa, o.dLambdaNm) : 1;
  const tint = o.tint || [255, 95, 95];
  const bg = o.bg || [8, 11, 14];

  const W = Math.round(w);
  const H = Math.round(h);
  const cx = W / 2;
  const cy = H / 2;
  // 屏上的有效圆斑半径（留一点边）
  const Rpx = Math.min(W, H) * 0.49;
  const pxMM = Rpx / Rmm;

  const img = ctx.createImageData(W, H);
  const px = img.data;

  // 相位梯度（用于抗锯齿）：|∇Φ| = 2π/λ · |2d·sin i·f/(f²+r²)·r̂ + 2α|
  const gTilt = 2 * Math.hypot(ax, ay);
  const k = (2 * Math.PI) / lam;
  const f2 = f * f;
  const invR = 1 / pxMM;

  for (let j = 0; j < H; j++) {
    const y = -((j + 0.5) - cy) * invR;
    const y2 = y * y;
    const tiltY = 2 * ay * y;
    for (let i = 0; i < W; i++) {
      const x = ((i + 0.5) - cx) * invR;
      const r2 = x * x + y2;
      const r = Math.sqrt(r2);
      const idx = (j * W + i) * 4;
      if (r > Rmm) {
        px[idx] = bg[0]; px[idx + 1] = bg[1]; px[idx + 2] = bg[2]; px[idx + 3] = 255;
        continue;
      }
      // ★ 不用 atan2/hypot（每像素两个超越函数会被拖动滑杆卡住）：
      //   cos i = f/√(f²+r²)、sin i = r/√(f²+r²)，一次开方全解决。
      const inv = 1 / Math.sqrt(f2 + r2);
      const cosT = f * inv;
      const sinT = r * inv;
      const phase = k * (2 * d * cosT + 2 * (ax * x) + tiltY);

      // 一个像素在半径方向覆盖的相位跨度 → sinc 抗锯齿
      const gRad = 2 * d * sinT * f * inv * inv;
      const dPhi = k * Math.hypot(gRad, gTilt) * invR;
      let aa = 1;
      if (dPhi > 1e-3) {
        const half = dPhi * 0.5;
        aa = Math.abs(Math.sin(half) / half);
      }

      // 柔和边缘 + 轻微渐晕（真实屏上的光斑边缘不是刀切的）
      const edge = Math.min(1, Math.max(0, (Rmm - r) / 0.45));
      const env = edge * edge * (3 - 2 * edge) * (1 - 0.16 * (r / Rmm) ** 2);

      const I = 0.5 * (1 + V * aa * Math.cos(phase)) * env;
      px[idx] = bg[0] + (tint[0] - bg[0]) * I;
      px[idx + 1] = bg[1] + (tint[1] - bg[1]) * I;
      px[idx + 2] = bg[2] + (tint[2] - bg[2]) * I;
      px[idx + 3] = 255;
    }
  }
  const buf = offscreen(W, H);
  const bctx = buf.getContext('2d');
  bctx.putImageData(img, 0, 0);
  // 走用户坐标系贴回：dpr 缩放 + 圆形 clip 都生效
  ctx.drawImage(buf, 0, 0, W, H);
  return { V, Rpx, pxMM };
}

/* ═══════════════════════════════════════════════════════════════
   观察屏视场（画中画）
   ═══════════════════════════════════════════════════════════════ */
export class FringeView {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.w = 0; this.h = 0; this.dpr = 1;
    this.state = {
      d: 2,
      axMin: 0,
      ayMin: 0,
      lambdaNm: INSTR.lambdaHeNe,
      dLambdaNm: 0,
      showReticle: true,
      showCenter: true,
      badge: '',
      hint: '',
      hintOk: false,
      tint: null,
    };
    this._info = { V: 1, Rpx: 0, pxMM: 1 };
    this.resize();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const w = Math.max(120, Math.round(r.width || 260));
    const h = Math.max(100, Math.round(r.height || 220));
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.w = w; this.h = h;
    this.draw();
  }

  setState(patch) {
    Object.assign(this.state, patch);
    this.draw();
  }

  draw() {
    const c = this.ctx;
    const C = theme.diagram;
    const S = this.state;
    const W = this.w, H = this.h;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    const isNa = !!S.dLambdaNm;
    const tint = S.tint || (isNa ? [255, 193, 74] : [255, 95, 95]);
    const bg = [9, 12, 15];

    c.fillStyle = C.bg;
    c.fillRect(0, 0, W, H);

    // 屏面（一圈很淡的金属边框内的暗区）
    const cx = W / 2;
    const cy = H / 2;
    const Rpx = Math.min(W, H) * 0.49;
    c.save();
    c.beginPath();
    c.arc(cx, cy, Rpx, 0, Math.PI * 2);
    c.clip();
    this._info = paintFringes(c, W, H, {
      d: S.d,
      axMin: S.axMin,
      ayMin: S.ayMin,
      lambdaNm: S.lambdaNm,
      dLambdaNm: S.dLambdaNm,
      tint,
      bg,
    });
    c.restore();

    // ── 屏框
    c.save();
    c.strokeStyle = C.frame;
    c.lineWidth = 1.1;
    c.beginPath();
    c.arc(cx, cy, Rpx, 0, Math.PI * 2);
    c.stroke();
    c.restore();

    const pxMM = Rpx / INSTR.screenR;

    // ── 刻度环：每 2 mm 一小格、5 mm 长格
    if (S.showReticle) {
      c.save();
      c.strokeStyle = C.tick;
      c.globalAlpha = 0.55;
      c.lineWidth = 0.8;
      for (let mm = 2; mm < INSTR.screenR; mm += 2) {
        const rr = mm * pxMM;
        const long = mm % 5 === 0;
        for (let a = 0; a < 4; a++) {
          const ang = (a * Math.PI) / 2;
          const t = (long ? 0.055 : 0.03);
          c.beginPath();
          c.moveTo(cx + Math.cos(ang) * rr, cy - Math.sin(ang) * rr);
          c.lineTo(cx + Math.cos(ang) * (rr + t * Rpx), cy - Math.sin(ang) * (rr + t * Rpx));
          c.stroke();
        }
      }
      // 十字参考线
      c.globalAlpha = 0.18;
      c.setLineDash([3, 4]);
      c.beginPath();
      c.moveTo(cx - Rpx, cy); c.lineTo(cx + Rpx, cy);
      c.moveTo(cx, cy - Rpx); c.lineTo(cx, cy + Rpx);
      c.stroke();
      c.restore();
    }

    // ── 环心标记（让"偏心"变成一个能量出来的量）
    if (S.showCenter) {
      const rc = this._centerPx();
      if (Math.hypot(rc.x - cx, rc.y - cy) < Rpx * 0.98) {
        c.save();
        c.strokeStyle = C.amber || '#ffd166';
        c.globalAlpha = 0.85;
        c.lineWidth = 1.1;
        c.beginPath();
        c.moveTo(rc.x - 5, rc.y); c.lineTo(rc.x + 5, rc.y);
        c.moveTo(rc.x, rc.y - 5); c.lineTo(rc.x, rc.y + 5);
        c.stroke();
        c.restore();
      }
    }

    // ── 角标
    if (S.badge) {
      c.save();
      c.font = '600 9px ui-monospace, SFMono-Regular, Menlo, monospace';
      c.fillStyle = C.text;
      c.textAlign = 'right';
      c.fillText(S.badge, W - 8, H - 7);
      c.restore();
    }
    if (S.hint) {
      c.save();
      c.font = '500 9.5px ui-sans-serif, system-ui, sans-serif';
      c.fillStyle = S.hintOk ? C.ok : C.dim;
      c.textAlign = 'left';
      c.fillText(S.hint, 8, 13);
      c.restore();
    }
  }

  /** 环心的屏幕坐标 */
  _centerPx() {
    const S = this.state;
    const pxMM = (Math.min(this.w, this.h) * 0.49) / INSTR.screenR;
    const k = (INSTR.f * INSTR.f) / Math.max(S.d, 1e-9);
    return {
      x: this.w / 2 + tiltToBeta(S.axMin) * k * pxMM,
      y: this.h / 2 - tiltToBeta(S.ayMin) * k * pxMM,
    };
  }
}

/* ═══════════════════════════════════════════════════════════════
   条纹强度剖面（沿过环心的水平直径）
   ═══════════════════════════════════════════════════════════════ */
export class ProfilePlot {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.w = 0; this.h = 0; this.dpr = 1;
    this.state = { d: 2, axMin: 0, ayMin: 0, lambdaNm: INSTR.lambdaHeNe, dLambdaNm: 0 };
    this.resize();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const w = Math.max(120, Math.round(r.width || 268));
    const h = Math.max(50, Math.round(r.height || 92));
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.w = w; this.h = h;
    this.draw();
  }

  setState(patch) {
    Object.assign(this.state, patch);
    this.draw();
  }

  draw() {
    const c = this.ctx;
    const C = theme.plot;      // ★ 曲线图跟着主题，不是光学视场
    const S = this.state;
    const W = this.w, H = this.h;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.fillStyle = C.bg;
    c.fillRect(0, 0, W, H);

    const padL = 10, padR = 8, padT = 12, padB = 13;
    const d = Math.max(S.d, 0);
    const lam = wlMM(S.lambdaNm);
    const f = INSTR.f;
    const Rmm = INSTR.screenR;
    const V = S.dLambdaNm ? visibility(d, S.lambdaNm, S.dLambdaNm) : 1;
    const ax = tiltToBeta(S.axMin || 0);
    const ay = tiltToBeta(S.ayMin || 0);
    // 沿 y = y_c 的水平线扫（过环心，条纹最匀）
    const yc = ay * ((f * f) / Math.max(d, 1e-9));

    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const X = (mm) => padL + ((mm + Rmm) / (2 * Rmm)) * plotW;
    const Y = (I) => padT + (1 - I) * plotH;

    // 网格
    c.save();
    c.strokeStyle = C.grid;
    c.lineWidth = 1;
    for (let k = 0; k <= 4; k++) {
      const yy = padT + (k / 4) * plotH;
      c.beginPath(); c.moveTo(padL, yy); c.lineTo(W - padR, yy); c.stroke();
    }
    c.restore();

    // 曲线
    const N = Math.max(120, Math.round(plotW * 1.6));
    const pts = [];
    for (let i = 0; i <= N; i++) {
      const x = -Rmm + (2 * Rmm * i) / N;
      const r = Math.hypot(x, yc);
      const th = Math.atan2(r, f);
      const phase = ((2 * Math.PI) / lam) * (2 * d * Math.cos(th) + 2 * (ax * x + ay * yc));
      // 与屏上同一套抗锯齿：横向采样步长
      const gRad = (2 * d * Math.sin(th) * f) / (f * f + r * r);
      const dPhi = ((2 * Math.PI) / lam) * Math.hypot(gRad, 0) * ((2 * Rmm) / N);
      let aa = 1;
      if (dPhi > 1e-3) { const half = dPhi * 0.5; aa = Math.abs(Math.sin(half) / half); }
      const I = 0.5 * (1 + V * aa * Math.cos(phase)) * 0.94;
      pts.push([X(x), Y(I)]);
    }

    c.save();
    c.beginPath();
    c.moveTo(X(-Rmm), Y(0));
    for (const [px, py] of pts) c.lineTo(px, py);
    c.lineTo(X(Rmm), Y(0));
    c.closePath();
    c.fillStyle = C.fill;
    c.fill();
    c.restore();

    c.save();
    c.strokeStyle = C.curve;
    c.lineWidth = 1.2;
    c.beginPath();
    pts.forEach(([px, py], i) => (i ? c.lineTo(px, py) : c.moveTo(px, py)));
    c.stroke();
    c.restore();

    // 可见度包络（虚线，提示 V 值）
    if (S.dLambdaNm) {
      c.save();
      c.strokeStyle = C.envelope;
      c.globalAlpha = 0.65;
      c.lineWidth = 1;
      c.setLineDash([4, 3]);
      for (const s of [1, -1]) {
        c.beginPath();
        c.moveTo(X(-Rmm), Y(0.5 * (1 + s * V) * 0.94));
        c.lineTo(X(Rmm), Y(0.5 * (1 + s * V) * 0.94));
        c.stroke();
      }
      c.restore();
    }

    // 轴
    c.save();
    c.strokeStyle = C.axis;
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(padL, padT + plotH); c.lineTo(W - padR, padT + plotH);
    c.stroke();
    c.fillStyle = C.dim;
    c.font = '7.5px ui-monospace, Menlo, monospace';
    c.textAlign = 'left';
    c.fillText(`−${Rmm} mm`, padL, H - 3);
    c.textAlign = 'right';
    c.fillText(`+${Rmm}`, W - padR, H - 3);
    c.textAlign = 'center';
    c.fillText('0', X(0), H - 3);
    c.textAlign = 'left';
    c.fillStyle = C.text;
    c.font = '600 8px ui-monospace, Menlo, monospace';
    c.fillText('I(x)', 2, 9);
    c.textAlign = 'right';
    c.fillText(`V = ${V.toFixed(2)}`, W - padR, 9);
    c.restore();
  }
}
