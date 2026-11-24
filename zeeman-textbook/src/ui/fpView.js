/**
 * 塞曼效应（教材版）· 视场 / 分裂谱线 / 能级图（全部 Canvas 2D 手绘）
 * ════════════════════════════════════════════════════════════════
 * 视场是**测微目镜**里看到的画面：一条汞绿线经标准具后成一圈圈细圆环，
 * 加磁场后每级分裂成 9 条（π 三条、σ 六条）。测量靠目镜后端的螺旋测微器：
 * 转动它，视场里的**竖直叉丝**左右移动，压在圆环的左右垂直切线上各读一次数。
 *
 * 为什么 1D 算剖面 + 2D 查表：
 *   等倾环以环心为圆心，强度只依赖到环心的距离 ρ。把
 *        I(ρ) = Σ_j  w_j / (1 + F·sin²(π·2dν̃_j·cosθ))
 *   沿半径算一遍（几百个采样点，含 sinc 抗锯齿），二维光栅化时每像素
 *   只做一次 sqrt + 查表。
 *
 * ★ 贴回画布必须走"离屏画布 + drawImage"：putImageData 按设备像素写入、
 *   无视 ctx 缩放（dpr = 1.25/1.5/2 时整幅图缩到左上角 1/dpr²）。
 */

import { INSTR, clamp, radialProfile, ellipticity } from '../core/zeeman.js';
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

/* ═══════════════════════════════════════════ 视场光栅化 */
/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w CSS 宽
 * @param {number} h CSS 高
 * @param {object} o { prof, nS, rMax, profR, cx, cy, litX, ell, tint, bg, fast }
 *   cx / cy —— **环心**在视场坐标里的位置 / mm（视场中心为原点）
 *   litX    —— 最亮处（聚光镜偏心）的水平位置 / mm
 */
export function paintField(ctx, w, h, o) {
  const W = Math.round(w);
  const H = Math.round(h);
  const SS = o.fast ? 1 : 1.5;
  const W2 = Math.round(W * SS);
  const H2 = Math.round(H * SS);
  const rMax = o.rMax ?? INSTR.fieldR;
  const profR = o.profR ?? rMax;      // ★ 表覆盖到 rMax×1.12，索引要按表自己的量程换算
  const nS = o.nS;
  const prof = o.prof;
  const cx0 = o.cx ?? 0;
  const cy0 = o.cy ?? 0;
  const litX = o.litX ?? 0;
  const aAx = 1 - clamp(o.ell ?? 0, 0, 0.3);   // 楔角让环变成轻微椭圆

  const pxMM = (Math.min(W, H) * 0.49 * SS) / rMax;
  const cxp = W2 / 2;
  const cyp = H2 / 2;
  const invPxMM = 1 / pxMM;
  const invDr = nS / profR;            // 表索引换算：i = ρ / dr（dr = profR/nS）
  const LX = litX * pxMM;              // 最亮处的像素偏移

  const img = ctx.createImageData(W2, H2);
  const data = img.data;

  const [b0, b1, b2] = o.bg || [6, 9, 8];
  const tint = o.tint || [140, 255, 170];
  const t0 = tint[0] - b0, t1 = tint[1] - b1, t2 = tint[2] - b2;

  // 列 / 行预计算：ρ² = (u−cx)² + ((v−cy)/a)²；照明用 (u−litX)²
  const CX2 = new Float32Array(W2);
  const CL2 = new Float32Array(W2);
  const CY2 = new Float32Array(H2);
  const DX2 = new Float32Array(W2);
  const DY2 = new Float32Array(H2);
  for (let i = 0; i < W2; i++) {
    const d = (i + 0.5) - cxp;
    DX2[i] = d * d;
    const dl = d - LX;
    CL2[i] = dl * dl;
    const u = d * invPxMM - cx0;
    CX2[i] = u * u;
  }
  for (let j = 0; j < H2; j++) {
    const d = (j + 0.5) - cyp;
    DY2[j] = d * d;
    const v = -d * invPxMM - cy0;
    const t = v / aAx;
    CY2[j] = t * t;
  }

  const rOut2 = (rMax * pxMM) ** 2;
  const rRamp2 = ((rMax - 0.45) * pxMM) ** 2;
  const edgeK = 0.13 / rOut2;
  const nMax = nS;
  const litK = 0.55 / rOut2;           // 聚光镜偏心造成的照明落差

  for (let j = 0; j < H2; j++) {
    const cy2 = CY2[j];
    const dy2 = DY2[j];
    const row = j * W2 * 4;
    for (let i = 0; i < W2; i++) {
      const idx = row + i * 4;
      const d2 = DX2[i] + dy2;
      if (d2 >= rOut2) {                       // 视场圆外：纯黑
        data[idx] = b0; data[idx + 1] = b1; data[idx + 2] = b2; data[idx + 3] = 255;
        continue;
      }
      const rho2 = CX2[i] + cy2;
      const rho = Math.sqrt(rho2);
      const edge = d2 <= rRamp2
        ? 1
        : Math.max(0, Math.min(1, (rMax - Math.sqrt(d2) * invPxMM) / 0.45));
      // 照明：最亮处在 (litX, 0)，越远越暗 —— 聚光镜偏心的效果
      const lit = 1 - litK * Math.min(1, CL2[i] + dy2);

      let I;
      const f = rho * invDr;
      if (f >= nMax) {
        I = prof[nMax] * 0.55;
      } else {
        const i0 = f | 0;
        const t = f - i0;
        I = prof[i0] * (1 - t) + prof[i0 + 1] * t;   // 线性插值：圆环不出现像素台阶
      }
      I *= edge * lit * (1 - edgeK * d2);

      data[idx] = b0 + t0 * I;
      data[idx + 1] = b1 + t1 * I;
      data[idx + 2] = b2 + t2 * I;
      data[idx + 3] = 255;
    }
  }

  const buf = offscreen(W2, H2);
  buf.getContext('2d').putImageData(img, 0, 0);
  ctx.drawImage(buf, 0, 0, W2, H2, 0, 0, W, H);
  return { pxMM: pxMM / SS };
}

/* ═══════════════════════════════════════════ 测微目镜视场 */
export class FPView {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.w = 0; this.h = 0; this.dpr = 1;
    this._profKey = '';
    this.prof = new Float32Array(2);
    this.nS = 1;
    this.state = {
      B: 0, theta: 0, polOn: false, wedge: 0,
      cx: 0, cy: 0,        // 环心偏移 / mm
      litX: 0,             // 最亮处偏移 / mm
      smear: 0,
      showReticle: true,
      showCenterCircle: false,
      showCenter: false,
      hint: '', hintOk: false, badge: '',
      cross: null,         // { x, ok }  竖直叉丝的位置 / mm
      target: null,        // { x, label }  该压的那条切线
      ring: null,          // { r }      目标圈的整圈（虚线高亮）
      marks: [],           // 已记录的位置 / mm（画细竖线）
    };
    this.resize();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const w = Math.max(140, Math.round(r.width || 300));
    const h = Math.max(120, Math.round(r.height || 280));
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.w = w; this.h = h;
    this._profKey = '';        // 尺寸变了 → 采样密度变了 → 表要重建
    this.draw();
  }

  _ensureProfile() {
    const S = this.state;
    const pxMM = (Math.min(this.w, this.h) * 0.49) / INSTR.fieldR;
    const nS = clamp(Math.round(INSTR.fieldR * pxMM * 2.2), 320, 1800);
    const key = [S.B, S.theta, S.polOn, S.wedge, S.smear, nS].join('|');
    if (key === this._profKey) return;
    this._profKey = key;
    this.nS = nS;
    this.profR = INSTR.fieldR * 1.12;
    this.prof = radialProfile(nS, this.profR, {
      B: S.B, theta: S.theta, polOn: S.polOn, wedge: S.wedge, smear: S.smear,
    });
  }

  setState(patch) {
    Object.assign(this.state, patch);
    this.draw(true);
    clearTimeout(this._t);
    this._t = setTimeout(() => this.draw(false), 140);
  }

  /** 视场坐标 mm → 画布像素 */
  px(uMm) {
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
    const F = clamp(Math.min(W, H) / 300, 1, 1.5);

    this._ensureProfile();

    c.save();
    c.beginPath();
    c.arc(cx, cy, Rpx, 0, Math.PI * 2);
    c.clip();
    paintField(c, W, H, {
      prof: this.prof, nS: this.nS, rMax: INSTR.fieldR, profR: this.profR,
      cx: S.cx, cy: S.cy, litX: S.litX ?? 0, ell: ellipticity(S.wedge),
      tint: [138, 252, 168], bg: [6, 9, 8], fast,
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

    const pxMM = Rpx / INSTR.fieldR;

    // ── 目标圆环（虚线整圈）
    if (S.ring && Number.isFinite(S.ring.r)) {
      const mx = cx + (S.cx ?? 0) * pxMM;
      const my = cy - (S.cy ?? 0) * pxMM;
      c.save();
      c.strokeStyle = C.amber;
      c.globalAlpha = 0.5;
      c.setLineDash([4 * F, 5 * F]);
      c.lineWidth = 1.2 * F;
      c.beginPath();
      c.arc(mx, my, S.ring.r * pxMM, 0, Math.PI * 2);
      c.stroke();
      c.restore();
    }

    // ── 该压的切线标记（上下两段的短竖线 + 名称）
    if (S.target && Number.isFinite(S.target.x)) {
      const px = cx + S.target.x * pxMM;
      c.save();
      c.strokeStyle = C.amber;
      c.globalAlpha = 0.8;
      c.lineWidth = 1.6 * F;
      c.beginPath();
      c.moveTo(px, cy - Rpx * 0.92);
      c.lineTo(px, cy - Rpx * 0.62);
      c.moveTo(px, cy + Rpx * 0.62);
      c.lineTo(px, cy + Rpx * 0.92);
      c.stroke();
      c.globalAlpha = 0.92;
      c.fillStyle = C.amber;
      c.font = `600 ${(11 * F).toFixed(1)}px ui-monospace, Menlo, monospace`;
      c.textAlign = 'center';
      c.textBaseline = 'bottom';
      c.shadowColor = 'rgba(0,0,0,0.9)';
      c.shadowBlur = 3;
      if (S.target.label) c.fillText(S.target.label, px, cy - Rpx * 0.60);
      c.restore();
    }

    // ── 已记录的读数：只在上下边缘画短刻度，别用通高竖线（36 条会把圆环糊成梳子）
    for (const mm of S.marks || []) {
      const px = cx + mm * pxMM;
      if (px < cx - Rpx || px > cx + Rpx) continue;
      c.save();
      c.strokeStyle = C.ok;
      c.globalAlpha = 0.55;
      c.lineWidth = 1.2 * F;
      for (const s of [-1, 1]) {
        c.beginPath();
        c.moveTo(px, cy + s * Rpx * 0.995);
        c.lineTo(px, cy + s * Rpx * 0.885);
        c.stroke();
      }
      c.restore();
    }

    // ── 竖直叉丝（螺旋测微器驱动）
    if (S.cross && Number.isFinite(S.cross.x)) {
      const px = cx + S.cross.x * pxMM;
      c.save();
      c.strokeStyle = S.cross.ok ? C.ok : C.reticle;
      c.globalAlpha = 0.95;
      c.lineWidth = 1.4 * F;
      c.beginPath();
      c.moveTo(px, cy - Rpx * 0.99);
      c.lineTo(px, cy + Rpx * 0.99);
      c.stroke();
      // 顶部小三角，指示"刀口"在哪
      c.fillStyle = S.cross.ok ? C.ok : C.reticle;
      c.beginPath();
      c.moveTo(px, cy - Rpx * 0.99);
      c.lineTo(px - 4 * F, cy - Rpx * 0.93);
      c.lineTo(px + 4 * F, cy - Rpx * 0.93);
      c.closePath();
      c.fill();
      c.restore();
    }

    // ── 目镜十字的水平臂 + 1 mm 刻度
    if (S.showReticle) {
      c.save();
      c.strokeStyle = C.reticle;
      c.globalAlpha = 0.34;
      c.lineWidth = 0.9 * F;
      c.beginPath();
      c.moveTo(cx - Rpx * 0.96, cy); c.lineTo(cx + Rpx * 0.96, cy);
      c.stroke();
      c.globalAlpha = 0.26;
      c.strokeStyle = C.tick;
      for (let mm = 1; mm <= Math.floor(INSTR.fieldR); mm++) {
        for (const s of [-1, 1]) {
          c.beginPath();
          c.moveTo(cx + s * mm * pxMM, cy - 3.4 * F);
          c.lineTo(cx + s * mm * pxMM, cy + 3.4 * F);
          c.stroke();
        }
      }
      c.restore();
    }

    // ── 环心容差圈（实验 01）：环心落进这个圈里就算居中
    if (S.showCenterCircle) {
      c.save();
      c.strokeStyle = S.hintOk ? C.ok : C.amber;
      c.globalAlpha = 0.5;
      c.setLineDash([3 * F, 4 * F]);
      c.lineWidth = F;
      c.beginPath();
      c.arc(cx, cy, INSTR.osetTol * pxMM, 0, Math.PI * 2);
      c.stroke();
      c.restore();
    }

    // ── 环心十字
    if (S.showCenter) {
      const mx = cx + (S.cx ?? 0) * pxMM;
      const my = cy - (S.cy ?? 0) * pxMM;
      if (Math.hypot(mx - cx, my - cy) < Rpx * 0.96) {
        c.save();
        c.strokeStyle = C.amber;
        c.globalAlpha = 0.9;
        c.lineWidth = 1.2 * F;
        c.beginPath();
        c.arc(mx, my, 4.6 * F, 0, Math.PI * 2);
        c.moveTo(mx - 8 * F, my); c.lineTo(mx + 8 * F, my);
        c.moveTo(mx, my - 8 * F); c.lineTo(mx, my + 8 * F);
        c.stroke();
        c.restore();
      }
    }

    // ── 角标 / 提示（垫底片，否则字被环纹劈开）
    const chip = (text, x, y, color, align = 'left') => {
      c.save();
      c.font = `500 ${(11.5 * F).toFixed(1)}px ui-sans-serif, system-ui, sans-serif`;
      c.textAlign = align;
      const tw = c.measureText(text).width;
      const padX = 6 * F, hb = 17 * F;
      const px0 = align === 'right' ? x - tw - padX : x - padX;
      // ★ 不透明度要够高：视场里的圆环是亮绿，0.8 会让曲线从字缝里透上来，字就看不清了
      c.fillStyle = 'rgba(4,7,9,0.94)';
      c.beginPath();
      if (c.roundRect) c.roundRect(px0, y - hb * 0.62, tw + padX * 2, hb, 4 * F);
      else c.rect(px0, y - hb * 0.62, tw + padX * 2, hb);
      c.fill();
      c.fillStyle = color;
      c.textBaseline = 'middle';
      c.fillText(text, align === 'right' ? x - 1 : x + 1, y - 2.5 * F);
      c.restore();
    };

    // 角标只在浮窗标题栏显示（data-fringe-badge），画布上不再重复画一遍
    if (S.hint) chip(S.hint, 9 * F, 15 * F, S.hintOk ? C.ok : C.amber);
  }
}

/* ═══════════════════════════════════════════ 分裂谱线（强度柱） */
/**
 * 横轴 Δ(gM) = −2 … +2，纵轴该成分的相对强度。
 * 偏振片一转，π（中间三条）与 σ（两侧六条）此消彼长 —— 这是实验 02 的主判据。
 */
export class SpectrumPlot {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.w = 0; this.h = 0; this.dpr = 1;
    this.state = { lines: [], B: 0, polOn: false, theta: 0 };
    this.resize();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const w = Math.max(140, Math.round(r.width || 268));
    const h = Math.max(54, Math.round(r.height || 108));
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

    const padL = 8, padR = 8, padT = 16, padB = 18;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const lines = S.lines || [];

    c.save();
    c.strokeStyle = C.grid;
    c.lineWidth = 1;
    for (let k = 0; k <= 2; k++) {
      const yy = padT + (k / 2) * plotH;
      c.beginPath(); c.moveTo(padL, yy); c.lineTo(W - padR, yy); c.stroke();
    }
    c.restore();

    // 横轴用 Δ(gM)：−2 … +2，共 9 条
    const xOf = (gm) => padL + ((gm + 2.25) / 4.5) * plotW;

    const flat = !S.B || S.B < 0.02;
    if (lines.length) {
      const bw = Math.max(3, (plotW / 9) * 0.42);
      for (const L of lines) {
        const hgt = clamp(L.w, 0, 1) * plotH;
        const x = xOf(flat ? 0 : L.j / 2) - bw / 2;
        c.fillStyle = L.w < 0.02
          ? (theme.name === 'light' ? 'rgba(120,140,155,0.35)' : 'rgba(120,140,155,0.22)')
          : (L.pi ? C.curve : C.envelope);
        if (hgt < 1.2) {
          c.globalAlpha = 0.35;
          c.fillRect(x, padT + plotH - 2, bw, 2);
          c.globalAlpha = 1;
        } else {
          c.fillRect(x, padT + plotH - hgt, bw, hgt);
        }
      }
      c.save();
      c.fillStyle = C.dim;
      c.font = '10.5px ui-sans-serif, system-ui, sans-serif';
      c.textAlign = 'center';
      c.fillText('π', xOf(0), H - 4);
      c.fillText('σ', xOf(-1.75), H - 4);
      c.fillText('σ', xOf(1.75), H - 4);
      c.restore();
    }

    c.save();
    c.strokeStyle = C.axis;
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(padL, padT + plotH); c.lineTo(W - padR, padT + plotH);
    c.stroke();
    c.fillStyle = C.dim;
    c.font = '10.5px ui-monospace, Menlo, monospace';
    c.textAlign = 'left';
    c.fillText('−2', padL, H - 4);
    c.textAlign = 'right';
    c.fillText('+2', W - padR, H - 4);
    c.textAlign = 'left';
    c.fillStyle = C.text;
    c.font = '600 10.5px ui-monospace, Menlo, monospace';
    c.fillText('I', 2, 12);
    // B 的数值由浮窗标题栏的 data-profile-badge 显示，画布上不再重复画一遍（还会在右边缘被截断）
    c.restore();
  }
}

/* ═══════════════════════════════════════════ 能级图（7³S₁ / 6³P₂） */
/**
 * 教材实验目的第 1 条："确定能级的量子数与朗德因子，绘出跃迁的能级图"。
 * 左：上能级 7³S₁（J=1, g=2）；右：下能级 6³P₂（J=2, g=1.5）。
 * 能级位置按 E = M·g·μ_B·B 画（只画相对位移），9 条箭头就是 9 条谱线。
 */
export class LevelPlot {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.w = 0; this.h = 0; this.dpr = 1;
    this.state = { B: 0 };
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

    const B = S.B ?? 0;
    const spread = 2 * 1.5 * B;          // 最大位移（6³P₂ 的 M=±2）
    const padT = 16, padB = 16;
    const y0 = padT + (H - padT - padB) * 0.52;   // 零场能级位置
    const half = (H - padT - padB) * 0.40;
    const Y = (dL) => y0 - (dL / Math.max(0.02, spread || 1)) * half;

    const xL = W * 0.24;                 // 7³S₁
    const xR = W * 0.76;                 // 6³P₂
    const levW = Math.max(16, W * 0.11);

    // 零场位置（虚线）
    c.save();
    c.strokeStyle = C.grid;
    c.setLineDash([3, 3]);
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(xL - levW / 2, y0); c.lineTo(xL + levW / 2, y0);
    c.moveTo(xR - levW / 2, y0); c.lineTo(xR + levW / 2, y0);
    c.stroke();
    c.restore();

    const uLv = [-1, 0, 1].map((M) => ({ M, y: Y(M * 2 * B) }));
    const lLv = [-2, -1, 0, 1, 2].map((M) => ({ M, y: Y(M * 1.5 * B) }));

    // 跃迁箭头（先画线，后画能级条）
    c.save();
    c.lineWidth = 0.9;
    for (const u of uLv) {
      for (const l of lLv) {
        const dM = u.M - l.M;
        if (Math.abs(dM) > 1) continue;
        c.strokeStyle = dM === 0 ? C.curve : C.envelope;
        c.globalAlpha = 0.5;
        c.beginPath();
        c.moveTo(xL + levW / 2, u.y);
        c.lineTo(xR - levW / 2, l.y);
        c.stroke();
      }
    }
    c.restore();

    // 能级条
    const bar = (x, y, col) => {
      c.save();
      c.strokeStyle = col;
      c.lineWidth = 2.2;
      c.beginPath();
      c.moveTo(x - levW / 2, y); c.lineTo(x + levW / 2, y);
      c.stroke();
      c.restore();
    };
    for (const u of uLv) bar(xL, u.y, C.curve);
    for (const l of lLv) bar(xR, l.y, C.envelope);

    // 文字
    c.save();
    c.fillStyle = C.dim;
    c.font = '10.5px ui-sans-serif, system-ui, sans-serif';
    c.textAlign = 'center';
    c.fillText('7³S₁  g = 2', xL, H - 5);
    c.fillText('6³P₂  g = 1.5', xR, H - 5);
    c.textAlign = 'left';
    c.fillStyle = C.text;
    c.font = '600 10.5px ui-monospace, Menlo, monospace';
    c.fillText(B > 0.02 ? `B = ${B.toFixed(3)} T` : 'B = 0', 4, 10);
    c.textAlign = 'right';
    c.fillStyle = C.dim;
    c.fillText('跃迁', W - 4, 11);
    c.restore();
  }
}
