/**
 * 塞曼效应 · 视场 / 分裂谱线 / D²–j 拟合（全部 Canvas 2D 手绘）
 * ════════════════════════════════════════════════════════════════
 * 视场是 CCD 靶面（不是目镜）：一条汞绿线经法布里–珀罗标准具后，
 * 在焦面上变成一组**同心细圆环**；加上磁场后每条环分裂成 9 条。
 *
 * 为什么 1D 算剖面 + 2D 查表：
 *   等倾环以环心为圆心，强度只依赖到环心的距离 ρ。所以把
 *        I(ρ) = Σ_j  w_j / (1 + F·sin²(π·2dν̃_j·cosθ))
 *   沿半径算一遍（~750 个采样点，含 sinc 抗锯齿），二维光栅化时每像素
 *   只做一次 sqrt + 查表 —— 700² 的视场从"每像素 9 次 sin"（40 ms）
 *   降到"一次查表"（8 ms）。环心偏移与椭圆度都只是把 (u,v) 换成 ρ。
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
 * @param {object} o { prof, nS, rMax, cx, cy, ell, tint, bg, fast }
 *   cx / cy —— **环心**在视场坐标里的位置 / mm（视场中心为原点）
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
  const bAx = 1;                       // 长半轴（归一）
  const aAx = 1 - clamp(o.ell ?? 0, 0, 0.3);   // 短半轴：楔角让环变成轻微椭圆

  const pxMM = (Math.min(W, H) * 0.49 * SS) / rMax;
  const cxp = W2 / 2;
  const cyp = H2 / 2;
  const invPxMM = 1 / pxMM;
  const invDr = nS / profR;            // 表索引换算：i = ρ / dr（dr = profR/nS）

  const img = ctx.createImageData(W2, H2);
  const data = img.data;

  const [b0, b1, b2] = o.bg || [6, 9, 8];
  const tint = o.tint || [140, 255, 170];
  const t0 = tint[0] - b0, t1 = tint[1] - b1, t2 = tint[2] - b2;

  // 列 / 行预计算：ρ² = (u−cx)² + ((v−cy)/a)²
  const CX2 = new Float32Array(W2);
  const CY2 = new Float32Array(H2);
  const DX2 = new Float32Array(W2);
  const DY2 = new Float32Array(H2);
  for (let i = 0; i < W2; i++) {
    const d = (i + 0.5) - cxp;
    DX2[i] = d * d;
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

  for (let j = 0; j < H2; j++) {
    const cy2 = CY2[j];
    const dy2 = DY2[j];
    const row = j * W2 * 4;
    for (let i = 0; i < W2; i++) {
      const idx = row + i * 4;
      const d2 = DX2[i] + dy2;
      if (d2 >= rOut2) {                       // 靶面圆外：纯黑
        data[idx] = b0; data[idx + 1] = b1; data[idx + 2] = b2; data[idx + 3] = 255;
        continue;
      }
      const rho2 = CX2[i] + cy2;
      const rho = Math.sqrt(rho2);
      const edge = d2 <= rRamp2
        ? 1
        : Math.max(0, Math.min(1, (rMax - Math.sqrt(d2) * invPxMM) / 0.45));

      let I;
      const f = rho * invDr;
      if (f >= nMax) {
        I = prof[nMax] * 0.55;
      } else {
        const i0 = f | 0;
        const t = f - i0;
        I = prof[i0] * (1 - t) + prof[i0 + 1] * t;   // 线性插值：圆环不出现像素台阶
      }
      I *= edge * (1 - edgeK * d2);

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

/* ═══════════════════════════════════════════ CCD 视场 */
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
      smear: 0,
      showReticle: true,
      showCenterCircle: false,
      hint: '', hintOk: false, badge: '',
      target: null,        // { x, j, side }
      marks: [],           // 已记录的峰位 / mm（画竖线）
      labelJ: false,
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
      prof: this.prof, nS: this.nS, rMax: INSTR.fieldR, profR: this.profR, profR: this.profR,
      cx: S.cx, cy: S.cy, ell: ellipticity(S.wedge),
      tint: [138, 252, 168], bg: [6, 9, 8], fast,
    });
    c.restore();

    // 靶面边框
    c.save();
    c.strokeStyle = C.frame;
    c.lineWidth = 1.1;
    c.beginPath();
    c.arc(cx, cy, Rpx, 0, Math.PI * 2);
    c.stroke();
    c.restore();

    const pxMM = Rpx / INSTR.fieldR;

    // ── 十字叉丝（CCD 的瞄准线）
    if (S.showReticle) {
      c.save();
      c.strokeStyle = C.reticle;
      c.globalAlpha = 0.38;
      c.lineWidth = 0.9 * F;
      c.beginPath();
      c.moveTo(cx, cy - Rpx * 0.96); c.lineTo(cx, cy + Rpx * 0.96);
      c.moveTo(cx - Rpx * 0.96, cy); c.lineTo(cx - Rpx * 0.12, cy);
      c.moveTo(cx + Rpx * 0.12, cy); c.lineTo(cx + Rpx * 0.96, cy);
      c.stroke();
      // 刻度：每 1 mm
      c.globalAlpha = 0.30;
      c.strokeStyle = C.tick;
      for (let mm = 1; mm <= Math.floor(INSTR.fieldR); mm++) {
        for (const s of [-1, 1]) {
          c.beginPath();
          c.moveTo(cx + s * mm * pxMM, cy - 3 * F);
          c.lineTo(cx + s * mm * pxMM, cy + 3 * F);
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
      const mx = cx + S.cx * pxMM;
      const my = cy - S.cy * pxMM;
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

    // ── 已记录的峰位（细竖线）
    for (const mm of S.marks || []) {
      const px = this.px(mm);
      if (px < cx - Rpx || px > cx + Rpx) continue;
      c.save();
      c.strokeStyle = C.ok;
      c.globalAlpha = 0.42;
      c.setLineDash([3 * F, 4 * F]);
      c.lineWidth = F;
      c.beginPath();
      c.moveTo(px, cy - Rpx * 0.92);
      c.lineTo(px, cy + Rpx * 0.92);
      c.stroke();
      c.restore();
    }

    // ── 03 的目标峰：画一个高亮圈（点它，或者点它附近）
    if (S.target && Number.isFinite(S.target.x)) {
      const px = this.px(S.target.x);
      const py = cy + (S.target.dy ?? 0) * pxMM;
      c.save();
      c.strokeStyle = C.amber;
      c.globalAlpha = 0.95;
      c.lineWidth = 1.6 * F;
      c.beginPath();
      c.arc(px, py, 7 * F, 0, Math.PI * 2);
      c.stroke();
      c.globalAlpha = 0.85;
      c.fillStyle = C.amber;
      c.font = `600 ${(9 * F).toFixed(1)}px ui-monospace, Menlo, monospace`;
      c.textAlign = 'center';
      c.textBaseline = 'bottom';
      c.shadowColor = 'rgba(0,0,0,0.9)';
      c.shadowBlur = 3;
      c.fillText(`j=${S.target.j > 0 ? '+' : ''}${S.target.j}`, px, py - 10 * F);
      c.restore();
    }

    // ── 角标 / 提示（垫底片，否则字被环纹劈开）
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
    if (S.hint) chip(S.hint, 9 * F, 15 * F, S.hintOk ? C.ok : C.amber);
  }
}

/* ═══════════════════════════════════════════ 分裂谱线（强度柱） */
/**
 * 横轴 j = −4…+4，纵轴该成分的相对强度。
 * 偏振片一转，π（中间三条）与 σ（两侧六条）此消彼长 —— 这是实验 02 的主判据，
 * 比在圆环上数线直观得多。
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

    const padL = 8, padR = 8, padT = 14, padB = 15;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const lines = S.lines || [];

    // 网格
    c.save();
    c.strokeStyle = C.grid;
    c.lineWidth = 1;
    for (let k = 0; k <= 2; k++) {
      const yy = padT + (k / 2) * plotH;
      c.beginPath(); c.moveTo(padL, yy); c.lineTo(W - padR, yy); c.stroke();
    }
    c.restore();

    const xOf = (j) => padL + ((j + 4.5) / 9) * plotW;

    // 柱子
    // ★ 无磁场时 9 条线真的重合 → 柱子也画到同一格（j = 0），一根叠九根
    const flat = !S.B || S.B < 0.02;
    if (lines.length) {
      const bw = Math.max(3, (plotW / 9) * 0.42);
      for (const L of lines) {
        const hgt = clamp(L.w, 0, 1) * plotH;
        const x = xOf(flat ? 0 : L.j) - bw / 2;
        c.fillStyle = L.w < 0.02
          ? (theme.name === 'light' ? 'rgba(120,140,155,0.35)' : 'rgba(120,140,155,0.22)')
          : (L.pi ? C.curve : C.envelope);
        if (hgt < 1.2) {
          // 被挡干净的线画一条 2 px 的"幽灵柱"，否则看不出来它本来在那儿
          c.globalAlpha = 0.35;
          c.fillRect(x, padT + plotH - 2, bw, 2);
          c.globalAlpha = 1;
        } else {
          c.fillRect(x, padT + plotH - hgt, bw, hgt);
        }
      }
      // 中间三条 π 的成分标注
      c.save();
      c.fillStyle = C.dim;
      c.font = '7px ui-sans-serif, system-ui, sans-serif';
      c.textAlign = 'center';
      c.fillText('π', xOf(0), H - 4);
      c.fillText('σ', xOf(-3.5), H - 4);
      c.fillText('σ', xOf(3.5), H - 4);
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
    c.fillText('−2L', padL, H - 4);
    c.textAlign = 'right';
    c.fillText('+2L', W - padR, H - 4);
    c.textAlign = 'left';
    c.fillStyle = C.text;
    c.font = '600 8px ui-monospace, Menlo, monospace';
    c.fillText('I', 2, 9);
    c.textAlign = 'right';
    c.fillText(S.B > 0.02 ? `B = ${S.B.toFixed(2)} T` : 'B = 0', W - padR, 9);
    c.restore();

    // 无磁场时柱子在 j = 0 处叠成一根，不需要额外文字提示
  }
}

/* ═══════════════════════════════════════════ D²–j 拟合 */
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

    const padL = 28, padR = 10, padT = 12, padB = 16;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const rows = (S.rows || []).filter((r) => Number.isFinite(r.D) && r.D > 0);
    const xs = rows.map((r) => r.j);
    const ys = rows.map((r) => r.D * r.D);
    const xL = -4.6, xR = 4.6;
    const yMin = ys.length ? Math.min(...ys) * 0.985 : 0;
    const yMax = ys.length ? Math.max(...ys) * 1.015 : 24;
    const X = (j) => padL + ((j - xL) / (xR - xL)) * plotW;
    const Y = (y) => padT + (1 - (y - yMin) / Math.max(1e-6, yMax - yMin)) * plotH;

    c.save();
    c.strokeStyle = C.grid;
    c.lineWidth = 1;
    for (let k = 0; k <= 3; k++) {
      const yy = padT + (k / 3) * plotH;
      c.beginPath(); c.moveTo(padL, yy); c.lineTo(W - padR, yy); c.stroke();
    }
    c.restore();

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

    c.save();
    c.fillStyle = C.curve;
    for (const r of rows) {
      c.beginPath();
      c.arc(X(r.j), Y(r.D * r.D), 2.6, 0, Math.PI * 2);
      c.fill();
    }
    c.restore();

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
    c.fillText(`${yMax.toFixed(1)}`, padL - 3, padT + 6);
    c.fillText(`${yMin.toFixed(1)}`, padL - 3, padT + plotH + 2);
    c.textAlign = 'center';
    c.fillText('−4', padL, H - 4);
    c.fillText('0', X(0), H - 4);
    c.fillText('+4', W - padR, H - 4);
    c.textAlign = 'right';
    c.fillStyle = C.text;
    c.font = '600 8px ui-monospace, Menlo, monospace';
    c.fillText('j / 成分序号', W - padR, 9);
    c.restore();

    if (rows.length < 2) {
      c.save();
      c.fillStyle = C.dim;
      c.font = '9px ui-sans-serif, system-ui, sans-serif';
      c.textAlign = 'center';
      c.fillText('先在「03 测量」记录至少 2 组 D', W / 2, H / 2 + 3);
      c.restore();
    }
  }
}
