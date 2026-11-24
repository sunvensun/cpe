/**
 * 牛顿环视场 / 强度剖面 / D²–k 拟合图（全部 Canvas 2D 手绘）
 * ════════════════════════════════════════════════════════════════
 * 为什么逐像素算：
 *   牛顿环的本体信息全在"环的疏密与位置"上。用几个同心圆画示意，学生数出来
 *   的环次永远对不上读数。这里直接按
 *        I(u) = sin²( π u² / (λR) )
 *   逐像素算（u 为离环心的距离，mm），于是"越往外越密""环心偏离视场中心"
 *   "鼓轮推着环平移"这些事都是算出来的，不是画出来的。
 *
 * ★ 贴回画布必须走"离屏画布 + drawImage"：putImageData 按设备像素写入、
 *   无视 ctx 缩放也无视 clip（dpr = 1.25/1.5/2 的屏幕上整幅图会缩到左上角
 *   1/dpr²，圆心与视场圆心错开）—— 见 README「条纹是怎么画出来的」。
 */

import { INSTR, lambdaMM, clamp } from '../core/rings.js';
import { theme } from './theme.js';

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

/* ═══════════════════════════════════════════ 圆环逐像素渲染 */
// 4096 点 sin 查找表（相位步长 2π/4096 ≈ 0.0015 rad，强度误差 < 1e-3，肉眼不可见）
const SIN_N = 4096;
const SIN_T = new Float32Array(SIN_N + 1);
for (let i = 0; i <= SIN_N; i++) SIN_T[i] = Math.sin((i / SIN_N) * Math.PI * 2);
const TWO_PI = Math.PI * 2;
function sinLut(x) {
  let t = (x % TWO_PI) * (SIN_N / TWO_PI);
  if (t < 0) t += SIN_N;
  return SIN_T[t | 0];
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w CSS 宽
 * @param {number} h CSS 高
 * @param {object} o { cx, cy, R, lambdaNm, bright, contrast }
 *   cx / cy —— **环心**在视场坐标里的位置 / mm（视场中心为原点，x 向右、y 向上）
 */
export function paintRings(ctx, w, h, o) {
  const W = Math.round(w);
  const H = Math.round(h);
  // 超采样：外圈环距只有 2~3 px，1× 渲染会出摩尔纹；
  // 放大模式（≥420 px）每环已有 5 px 以上，1.5× 足够，省一半逐像素计算。
  // o.fast = 转鼓轮过程中的过渡帧：1× 且不做 sinc 抗锯齿，先把画面跟上手（~15 ms）
  const fast = !!o.fast;
  const SS = fast ? 1 : (Math.min(W, H) >= 420 ? 1.5 : 2);
  const W2 = Math.round(W * SS);
  const H2 = Math.round(H * SS);
  const Rmm = o.fieldR ?? INSTR.fieldR;
  const Rlens = o.R ?? INSTR.Rtrue;
  const lam = lambdaMM(o.lambdaNm ?? INSTR.lambdaNa);
  const cx0 = o.cx ?? 0;
  const cy0 = o.cy ?? 0;
  const bright = clamp(o.bright ?? 1, 0, 1);
  const contrast = clamp(o.contrast ?? 1, 0, 1);
  const smear = Math.max(0, o.smear ?? 0);      // 离焦弥散半径 / mm

  const px = Math.min(W, H) * 0.49 * SS;
  const pxMM = px / Rmm;
  const cxp = W2 / 2;
  const cyp = H2 / 2;

  const img = ctx.createImageData(W2, H2);
  const data = img.data;

  // 暗底 + 钠光黄亮纹（两种主题都保持暗底：这是暗室里目镜中的光）
  const bg = [7, 9, 11];
  const tint = [255, 176, 58];
  const k = Math.PI / (lam * Rlens);   // Φ/2 = π u²/(λR) → 相位梯度 = 2π u/(λR)

  // ── 预计算：列 / 行的坐标表
  //   每个像素原本要做 2 次 sqrt、2 次 sin、4 次乘方；放大到 560 px 后一帧 6~7 万次
  //   三角函数的开销直接顶到 77 ms（转鼓轮会一顿一顿）。改成查表 + 加法：
  //   u²、r² 都由"列值 + 行值"得到，sin 走 4096 点查找表（相位误差 < 0.0008 rad）。
  const dx2 = new Float32Array(W2);
  const dy2 = new Float32Array(H2);
  // ★ 存的是 u²（不是 u）：u² = ux² + uy²，每像素只剩一次加法。
  //   早先这里存了 ux 本身，u² 变成 ux + uy²，环纹被压成马鞍形（两侧收腰）。
  const UX2 = new Float32Array(W2);
  const UY2 = new Float32Array(H2);
  for (let i = 0; i < W2; i++) {
    const d = (i + 0.5) - cxp;
    dx2[i] = d * d;
    const ux = d / pxMM - cx0;
    UX2[i] = ux * ux;
  }
  for (let j = 0; j < H2; j++) {
    const d = (j + 0.5) - cyp;
    dy2[j] = d * d;
    const uy = -d / pxMM - cy0;
    UY2[j] = uy * uy;
  }

  const halfPx = 0.5 / pxMM + smear;            // 抗锯齿核半宽（物方 mm）
  const cA = (2 * k * halfPx) ** 2;             // dHalf² = cA · u²
  const rOut2 = (Rmm * pxMM) ** 2;              // 视场圆外：直接铺底色
  const rRamp2 = ((Rmm - 0.35) * pxMM) ** 2;    // 收口带以内：edge = 1，不用开方
  const invPxMM = 1 / pxMM;
  const edgeK = 0.14 / rOut2;                   // (r/Rmm)² = d²/rOut²
  const [b0, b1, b2] = bg;
  const t0 = tint[0] - b0, t1 = tint[1] - b1, t2 = tint[2] - b2;

  for (let j = 0; j < H2; j++) {
    const uy2 = UY2[j];
    const dy2j = dy2[j];
    const row = j * W2 * 4;
    for (let i = 0; i < W2; i++) {
      const idx = row + i * 4;
      const d2 = dx2[i] + dy2j;
      if (d2 >= rOut2) {                         // 圆外（四角约 24 % 的面积）直接跳过
        data[idx] = b0; data[idx + 1] = b1; data[idx + 2] = b2; data[idx + 3] = 255;
        continue;
      }
      const rField = Math.sqrt(d2) * invPxMM;
      const edge = d2 <= rRamp2 ? 1 : Math.min(1, (Rmm - rField) / 0.35);

      const u2 = UX2[i] + uy2;                   // 离环心距离² / mm²
      // 抗锯齿：一个像素覆盖的相位跨度乘 sinc；小角度用级数（免一次开方+查表）
      let aa = 1;
      if (!fast) {                               // 过渡帧省掉 sinc：外圈略起摩尔纹，停手就补
        const t = cA * u2;
        if (t < 0.12) aa = 1 - t / 6;
        else { const sh = Math.sqrt(t); aa = Math.abs(sinLut(sh) / sh); }
      }

      const sv = sinLut(k * u2);                 // sin(Φ/2)
      let I = sv * sv;
      I = 0.5 + (I - 0.5) * contrast;            // 离焦只削对比度（细节见 README）
      I *= bright * edge * (1 - edgeK * d2) * aa;

      data[idx] = b0 + t0 * I;
      data[idx + 1] = b1 + t1 * I;
      data[idx + 2] = b2 + t2 * I;
      data[idx + 3] = 255;
    }
  }

  const buf = offscreen(W2, H2);
  buf.getContext('2d').putImageData(img, 0, 0);
  // 2× 超采样图缩放贴回用户坐标：dpr 缩放 + 圆形 clip 都生效，外圈也平滑
  ctx.drawImage(buf, 0, 0, W2, H2, 0, 0, W, H);
  return { pxMM: pxMM / SS, px };
}

/* ═══════════════════════════════════════════ 目镜视场 */
export class RingView {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.w = 0; this.h = 0; this.dpr = 1;
    this.state = {
      cx: 0, cy: 0,            // 环心偏移 / mm
      x: 0,                    // 镜筒位置 / mm（读数）
      R: INSTR.Rtrue,
      lambdaNm: INSTR.lambdaNa,
      bright: 1,
      contrast: 1,
      smear: 0,                // 离焦弥散半径 / mm
      showReticle: true,
      showCenter: true,
      showIndex: true,
      hint: '',
      hintOk: false,
      badge: '',
      markX: null,             // 已记录的读数位置（画一条竖线）
    };
    this.resize();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const w = Math.max(140, Math.round(r.width || 266));
    const h = Math.max(120, Math.round(r.height || 246));
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.w = w; this.h = h;
    this.draw();
  }

  setState(patch) {
    Object.assign(this.state, patch);
    // 转鼓轮时每 1 μm 就重画一次，560 px 的视场一帧要 45 ms → 手感发滞。
    // 先出过渡帧（1× 无抗锯齿，~15 ms）跟手，停手 150 ms 后再补全质量。
    this.draw(true);
    clearTimeout(this._t);
    this._t = setTimeout(() => this.draw(false), 150);
  }

  /** 视场坐标 → 画布像素 */
  _px(uMm) {
    const pxMM = (Math.min(this.w, this.h) * 0.49) / INSTR.fieldR;
    return this.w / 2 + uMm * pxMM;
  }

  draw(fast = false) {
    const c = this.ctx;
    const C = theme.diagram;
    const S = this.state;
    const W = this.w, H = this.h;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    c.fillStyle = C.bg;
    c.fillRect(0, 0, W, H);

    const cx = W / 2, cy = H / 2;
    const Rpx = Math.min(W, H) * 0.49;
    // 放大模式下刻线 / 字号跟着一起长（268 px 是基准尺寸，最多放大到 1.9×），
    // 否则视场大了两倍、环次标注还是 8 px，等于白放大
    const F = clamp(Math.min(W, H) / 268, 1, 1.6);   // 上限定 1.6：字再大就喧宾夺主

    // 视场圆形窗口
    c.save();
    c.beginPath();
    c.arc(cx, cy, Rpx, 0, Math.PI * 2);
    c.clip();
    paintRings(c, W, H, {
      cx: S.cx - S.x,            // ★ 镜筒右移 → 环图案在视场里左移
      cy: S.cy,
      R: S.R,
      lambdaNm: S.lambdaNm,
      bright: S.bright,
      contrast: S.contrast,
      smear: S.smear,
      fast,
    });
    c.restore();

    // 视场边框
    c.save();
    c.strokeStyle = C.frame;
    c.lineWidth = 1.1;
    c.beginPath();
    c.arc(cx, cy, Rpx, 0, Math.PI * 2);
    c.stroke();
    c.restore();

    // ── 十字叉丝 + 毫米刻度（固定不动：它是目镜里的分划板）
    if (S.showReticle) {
      const pxMM = Rpx / INSTR.fieldR;
      c.save();
      c.strokeStyle = C.reticle;
      c.globalAlpha = 0.55;
      c.lineWidth = 0.9 * F;
      // 竖线（测量时对准环纹用的那一根）
      c.beginPath();
      c.moveTo(cx, cy - Rpx * 0.94);
      c.lineTo(cx, cy + Rpx * 0.94);
      c.stroke();
      // 横线（两端留缺口，免得盖住环纹）
      c.beginPath();
      c.moveTo(cx - Rpx * 0.94, cy);
      c.lineTo(cx - Rpx * 0.16, cy);
      c.moveTo(cx + Rpx * 0.16, cy);
      c.lineTo(cx + Rpx * 0.94, cy);
      c.stroke();

      // 每 1 mm 一格、5 mm 长格
      c.globalAlpha = 0.5;
      c.strokeStyle = C.tick;
      c.lineWidth = 0.8 * F;
      for (let mm = 1; mm <= Math.floor(INSTR.fieldR); mm++) {
        const long = mm % 5 === 0;
        const t = (long ? 7 : 3.6) * F;
        for (const s of [-1, 1]) {
          c.beginPath();
          c.moveTo(cx + s * mm * pxMM, cy - t / 2);
          c.lineTo(cx + s * mm * pxMM, cy + t / 2);
          c.stroke();
        }
      }
      // 中心小圆（叉丝交点）
      c.globalAlpha = 0.5;
      c.beginPath();
      c.arc(cx, cy, 2.6 * F, 0, Math.PI * 2);
      c.stroke();
      c.restore();
    }

    // ── 环心十字（实验 01 用来判断"环心与叉丝重合"）
    if (S.showCenter) {
      const ux = (S.cx - S.x) * ((Rpx) / INSTR.fieldR);
      const uy = -S.cy * ((Rpx) / INSTR.fieldR);
      const mx = cx + ux, my = cy + uy;
      if (Math.hypot(ux, uy) < Rpx * 0.96) {
        c.save();
        c.strokeStyle = C.amber || '#ffd166';
        c.globalAlpha = 0.9;
        c.lineWidth = 1.2 * F;
        c.beginPath();
        c.arc(mx, my, 4.2 * F, 0, Math.PI * 2);
        c.moveTo(mx - 7.5 * F, my); c.lineTo(mx + 7.5 * F, my);
        c.moveTo(mx, my - 7.5 * F); c.lineTo(mx, my + 7.5 * F);
        c.stroke();
        c.restore();
      }
    }

    // ── 已记录的读数位置：一条细竖线（便于"左右两缘"对照）
    if (Number.isFinite(S.markX)) {
      const px = this._px(S.markX - S.x);
      if (px > cx - Rpx && px < cx + Rpx) {
        c.save();
        c.strokeStyle = C.ok;
        c.globalAlpha = 0.55;
        c.setLineDash([3 * F, 4 * F]);
        c.lineWidth = F;
        c.beginPath();
        c.moveTo(px, cy - Rpx * 0.9);
        c.lineTo(px, cy + Rpx * 0.9);
        c.stroke();
        c.restore();
      }
    }

    // ── 环次标注（沿 −45° 方向，帮学生数环）
    if (S.showIndex) {
      const pxMM = Rpx / INSTR.fieldR;
      c.save();
      c.fillStyle = C.dim;
      // 环次数字压在亮纹上，纯色几乎看不见 → 垫一层黑色描边光
      c.shadowColor = 'rgba(0,0,0,0.92)';
      c.shadowBlur = 3 * F;
      c.font = `600 ${(8 * F).toFixed(1)}px ui-monospace, Menlo, monospace`;
      c.textAlign = 'right';
      c.textBaseline = 'middle';
      for (let k = 5; k <= 40; k += 5) {
        const rk = Math.sqrt(k * lambdaMM(S.lambdaNm) * S.R);
        if (rk > INSTR.fieldR * 0.93) break;
        const a = -Math.PI * 0.25;
        const px = cx + Math.cos(a) * rk * pxMM + (S.cx - S.x) * pxMM;
        const py = cy - Math.sin(a) * rk * pxMM - S.cy * pxMM;
        if (py < 8 || py > H - 6) continue;
        c.fillText(`${k}`, px - 2, py);
      }
      c.restore();
    }

    // ── 角标 / 提示
    // ★ 视场圆几乎占满画布，任何文字都必然落在环纹和叉丝上 ——
    //   直接画就是"字被人从中间劈开"。所以先垫一块半透明底片再写字。
    const chip = (text, x, y, color, align = 'left') => {
      c.save();
      c.font = `500 ${(9.5 * F).toFixed(1)}px ui-sans-serif, system-ui, sans-serif`;
      c.textAlign = align;
      const tw = c.measureText(text).width;
      const padX = 5 * F, hb = 14 * F;
      const px0 = align === 'right' ? x - tw - padX : x - padX;
      c.fillStyle = 'rgba(4,7,9,0.82)';
      c.beginPath();
      if (c.roundRect) c.roundRect(px0, y - hb * 0.68, tw + padX * 2, hb, 4 * F);
      else c.rect(px0, y - hb * 0.68, tw + padX * 2, hb);
      c.fill();
      c.fillStyle = color;
      c.textBaseline = 'middle';
      c.fillText(text, align === 'right' ? x - 1 : x + 1, y - 2.5 * F);
      c.restore();
    };

    if (S.badge) chip(S.badge, W - 9 * F, H - 8 * F, C.text, 'right');
    if (S.hint) {
      // "还没调好"的提示要**看得见**：用琥珀而不是 dim（dim 在棕色视场上几乎消失，
      // 学生只会觉得"这实验没提示"）
      chip(S.hint, 9 * F, 15 * F, S.hintOk ? C.ok : (C.amber || '#ffd166'));
    }
  }
}

/* ═══════════════════════════════════════════ 强度剖面 I(r) */
export class ProfilePlot {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.w = 0; this.h = 0; this.dpr = 1;
    this.state = { cx: 0, cy: 0, x: 0, R: INSTR.Rtrue, lambdaNm: INSTR.lambdaNa, bright: 1, contrast: 1, smear: 0, span: 2.2 };
    this.resize();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const w = Math.max(140, Math.round(r.width || 268));
    const h = Math.max(50, Math.round(r.height || 96));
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
    const C = theme.plot;
    const S = this.state;
    const W = this.w, H = this.h;
    // ★ 横轴只取中心 ±span mm：整个视场有 49 环，铺满一根 260 px 的横轴
    //   每环只有 2~3 px，画出来是一团噪声。看"sin² 从疏到密"这个要点，
    //   中心 ±2 mm（约 15 环）就够，其余交给目镜视场那张图。
    const Rmm = Math.max(0.4, S.span ?? 2.2);
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.fillStyle = C.bg;
    c.fillRect(0, 0, W, H);

    const padL = 10, padR = 8, padT = 12, padB = 13;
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

    // 曲线：沿过环心的水平线扫
    const ycObj = S.cy;
    const N = Math.max(160, Math.round(plotW * 2));
    const pts = [];
    const lam = lambdaMM(S.lambdaNm);
    const kPhi = Math.PI / (lam * S.R);
    for (let i = 0; i <= N; i++) {
      const mm = -Rmm + (2 * Rmm * i) / N;
      const ux = mm - (S.cx - S.x);
      const u2 = ux * ux + ycObj * ycObj;
      const grad = 2 * kPhi * Math.sqrt(u2);
      const dHalf = grad * ((2 * Rmm) / N + (S.smear ?? 0));
      const aa = dHalf > 1e-3 ? Math.abs(Math.sin(dHalf) / dHalf) : 1;
      const s = Math.sin(kPhi * u2);
      let I = s * s;
      I = 0.5 + (I - 0.5) * S.contrast;
      I *= S.bright;
      I *= aa;
      pts.push([X(mm), Y(Math.min(1, Math.max(0, I)))]);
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
    c.lineWidth = 1.1;
    c.beginPath();
    pts.forEach(([px, py], i) => (i ? c.lineTo(px, py) : c.moveTo(px, py)));
    c.stroke();
    c.restore();

    // 轴与刻度
    c.save();
    c.strokeStyle = C.axis;
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(padL, padT + plotH); c.lineTo(W - padR, padT + plotH);
    c.stroke();
    c.fillStyle = C.dim;
    c.font = '7.5px ui-monospace, Menlo, monospace';
    c.textAlign = 'left';
    c.fillText(`−${Rmm.toFixed(1)}`, padL, H - 3);
    c.textAlign = 'center';
    c.fillText('0', X(0), H - 3);
    c.textAlign = 'right';
    c.fillText(`+${Rmm.toFixed(1)} mm`, W - padR, H - 3);
    c.textAlign = 'left';
    c.fillStyle = C.text;
    c.font = '600 8px ui-monospace, Menlo, monospace';
    c.fillText('I(u)', 2, 9);
    c.textAlign = 'right';
    c.fillText(`视场中心 ±${Rmm.toFixed(1)} mm`, W - padR, 9);
    c.restore();
  }
}

/* ═══════════════════════════════════════════ D²–k 拟合图 */
export class FitPlot {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.w = 0; this.h = 0; this.dpr = 1;
    this.state = { rows: [], slope: NaN, intercept: NaN, r2: NaN };
    this.resize();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const w = Math.max(140, Math.round(r.width || 268));
    const h = Math.max(60, Math.round(r.height || 110));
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
    const C = theme.plot;
    const S = this.state;
    const W = this.w, H = this.h;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.fillStyle = C.bg;
    c.fillRect(0, 0, W, H);

    const padL = 26, padR = 10, padT = 12, padB = 16;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const rows = (S.rows || []).filter((r) => Number.isFinite(r.D) && r.D > 0);
    const ms = rows.map((r) => r.m);
    const ys = rows.map((r) => r.D * r.D);
    const mMin = ms.length ? Math.min(...ms) : 0;
    const mMax = ms.length ? Math.max(...ms) : 30;
    const yMax = ys.length ? Math.max(...ys) * 1.12 : 24;
    const xL = Math.max(0, mMin - 2), xR = mMax + 2;
    const X = (m) => padL + ((m - xL) / Math.max(1e-6, xR - xL)) * plotW;
    const Y = (y) => padT + (1 - y / Math.max(1e-6, yMax)) * plotH;

    // 网格
    c.save();
    c.strokeStyle = C.grid;
    c.lineWidth = 1;
    for (let k = 0; k <= 4; k++) {
      const yy = padT + (k / 4) * plotH;
      c.beginPath(); c.moveTo(padL, yy); c.lineTo(W - padR, yy); c.stroke();
    }
    c.restore();

    // 拟合直线
    if (Number.isFinite(S.slope) && Number.isFinite(S.intercept)) {
      c.save();
      c.strokeStyle = C.envelope;
      c.lineWidth = 1.1;
      c.setLineDash([4, 3]);
      c.beginPath();
      c.moveTo(X(xL), Y(S.intercept + S.slope * xL));
      c.lineTo(X(xR), Y(S.intercept + S.slope * xR));
      c.stroke();
      c.restore();
    }

    // 数据点
    c.save();
    c.fillStyle = C.curve;
    for (let i = 0; i < rows.length; i++) {
      c.beginPath();
      c.arc(X(rows[i].m), Y(ys[i]), 2.6, 0, Math.PI * 2);
      c.fill();
    }
    c.restore();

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
    c.fillText('D² / mm²', 2, 9);
    c.textAlign = 'right';
    c.fillText(`${yMax.toFixed(0)}`, padL - 3, padT + 6);
    c.fillText('0', padL - 3, padT + plotH + 2);
    c.textAlign = 'center';
    c.fillText(`${xL}`, padL + 2, H - 4);
    c.fillText(`${xR}`, W - padR - 2, H - 4);
    c.textAlign = 'right';
    c.fillStyle = C.text;
    c.font = '600 8px ui-monospace, Menlo, monospace';
    c.fillText('k / 环次', W - padR, 9);
    c.restore();

    // 空态提示
    if (rows.length < 2) {
      c.save();
      c.fillStyle = C.dim;
      c.font = '9px ui-sans-serif, system-ui, sans-serif';
      c.textAlign = 'center';
      c.fillText('先在「测量」页记录至少 2 组 D', W / 2, H / 2 + 3);
      c.restore();
    }
  }
}
