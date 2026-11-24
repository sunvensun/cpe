/**
 * 偏振态视图（Canvas 2D）
 * ════════════════════════════════════════════════════════════════
 * 绘制"迎着光看"的 xOy 平面：
 *   · 起偏器 / 检偏器透振方向
 *   · 1/4 波片快轴
 *   · 偏振椭圆（含动点，直观显示旋转方向）
 *   · 布儒斯特模式下 s / p 分量的部分偏振
 *
 * 画布 y 轴向下，绘制时统一翻转，使 +y 朝上，与物理坐标一致。
 */

import { theme } from './theme.js';

// 深浅两套配色由 `theme.diagram` 给；持引用，切主题后重绘即生效。
const C = theme.diagram;

export class PolarView {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.w = 0;
    this.h = 0;

    this.state = {
      mode: 'malus',
      polarizerAngle: 0,
      analyzerAngle: 0,
      qwpAngle: 0,
      ellipse: null,        // { a, b, psi, kind, handednessCN, ... }
      traceFn: null,        // (t) => {ex, ey}
      // 布儒斯特：p 沿水平（入射面内），s 沿竖直（⊥入射面）
      Rp: 0, Rs: 0,
      alpha: 0,             // 起偏器方位角（相对入射面，rad）
      I: 0,                 // 白屏上的相对光强
      thetaI: 0, thetaB: 0,
      degree: 0,
    };

    this.t = 0;
    this.paused = false;

    this._resize();
    if (typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(() => { this._resize(); this.render(); });
      this._ro.observe(this.canvas);
    }
    this._onResize = () => { this._resize(); this.render(); };
    window.addEventListener('resize', this._onResize);

    this._loop = this._loop.bind(this);
    this._raf = requestAnimationFrame(this._loop);
  }

  setState(s) { Object.assign(this.state, s); this.render(); }

  _resize() {
    const r = this.canvas.getBoundingClientRect();
    if (!r.width || !r.height) { this.w = 0; this.h = 0; return; }
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const bw = Math.round(r.width * dpr), bh = Math.round(r.height * dpr);
    if (this.canvas.width !== bw || this.canvas.height !== bh) {
      this.canvas.width = bw; this.canvas.height = bh;
    }
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.w = r.width; this.h = r.height;
  }

  _loop() {
    this._raf = requestAnimationFrame(this._loop);
    if (!this.paused) {
      this.t += 0.045;
      if (this.t > Math.PI * 2) this.t -= Math.PI * 2;
    }
    this.render();
  }

  // ═════════════════════════════════════════ 绘制
  render() {
    if (!this.w || !this.h) this._resize();
    const { ctx, w, h } = this;
    if (!w || !h) return;

    const cx = w / 2, cy = h / 2;
    const R = Math.min(w, h) * 0.33;
    const P = (ex, ey) => [cx + ex * R, cy - ey * R];   // y 翻转

    ctx.clearRect(0, 0, w, h);

    // 背景
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, w, h);

    this._drawGrid(cx, cy, R, P);

    if (this.state.mode === 'brewster') {
      this._drawBrewster(cx, cy, R, P);
    } else {
      this._drawPolarization(cx, cy, R, P);
    }
  }

  _drawGrid(cx, cy, R, P) {
    const { ctx } = this;

    // 参考圆
    ctx.strokeStyle = C.ring;
    ctx.lineWidth = 1;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = C.grid;
    for (const f of [0.33, 0.66]) {
      ctx.beginPath(); ctx.arc(cx, cy, R * f, 0, Math.PI * 2); ctx.stroke();
    }

    // 十字轴
    ctx.strokeStyle = C.axisXY;
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(cx - R * 1.22, cy); ctx.lineTo(cx + R * 1.22, cy);
    ctx.moveTo(cx, cy - R * 1.22); ctx.lineTo(cx, cy + R * 1.22);
    ctx.stroke();
    ctx.setLineDash([]);

    // 刻度
    ctx.strokeStyle = 'rgba(107,136,153,0.35)';
    for (let i = 0; i < 24; i++) {
      const ang = (i / 24) * Math.PI * 2;
      const r1 = R * 1.05, r2 = R * (i % 6 === 0 ? 1.14 : 1.1);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * r1, cy - Math.sin(ang) * r1);
      ctx.lineTo(cx + Math.cos(ang) * r2, cy - Math.sin(ang) * r2);
      ctx.stroke();
    }
  }

  /** 画一条方向线（角度以 +x 轴为 0，逆时针为正） */
  _drawAxisLine(cx, cy, R, angle, color, { width = 2, dashed = false, len = 1.18, arrow = true } = {}) {
    const { ctx } = this;
    const dx = Math.cos(angle), dy = -Math.sin(angle);
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dashed ? [5, 5] : []);
    ctx.shadowColor = color;
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.moveTo(cx - dx * R * len, cy - dy * R * len);
    ctx.lineTo(cx + dx * R * len, cy + dy * R * len);
    ctx.stroke();
    ctx.shadowBlur = 0;

    if (arrow) {
      for (const sgn of [1, -1]) {
        const ax = cx + sgn * dx * R * len, ay = cy + sgn * dy * R * len;
        const back = Math.atan2(-dy, -dx) + (sgn > 0 ? 0 : Math.PI);
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(ax + Math.cos(back + 0.38) * 8, ay + Math.sin(back + 0.38) * 8);
        ctx.moveTo(ax, ay);
        ctx.lineTo(ax + Math.cos(back - 0.38) * 8, ay + Math.sin(back - 0.38) * 8);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** 画角度弧 */
  _drawArc(cx, cy, R, a1, a2, color, label) {
    const { ctx } = this;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.3;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    // canvas 角度需取负（y 翻转）
    ctx.arc(cx, cy, R * 0.42, -a1, -a2, a2 > a1);
    ctx.stroke();
    ctx.restore();

    if (label) {
      const mid = (a1 + a2) / 2;
      ctx.save();
      ctx.fillStyle = color;
      ctx.font = '600 11px "JetBrains Mono", Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, cx + Math.cos(mid) * R * 0.56, cy - Math.sin(mid) * R * 0.56);
      ctx.restore();
    }
  }

  /** 主体：偏振态 + 检偏器 */
  _drawPolarization(cx, cy, R, P) {
    const { ctx } = this;
    const s = this.state;

    // ── 1/4 波片快轴 / 慢轴（仅波片模式）
    if (s.mode === 'waveplate') {
      this._drawAxisLine(cx, cy, R, s.qwpAngle, C.qwpFast,
        { width: 1.6, dashed: true, len: 0.96, arrow: false });
      this._drawAxisLine(cx, cy, R, s.qwpAngle + Math.PI / 2, C.qwpSlow,
        { width: 1.2, dashed: true, len: 0.96, arrow: false });
      this._tag(cx, cy, R, s.qwpAngle, '快轴', C.qwpFast, 0.98, -10);
    }

    // ── 起偏器方向
    this._drawAxisLine(cx, cy, R, s.polarizerAngle, C.polarizer, { width: 2.2, len: 1.24 });
    this._tag(cx, cy, R, s.polarizerAngle, '起偏器 P', C.polarizer, 1.24, 13);

    // ── 偏振椭圆
    if (s.traceFn) {
      const pts = [];
      const N = 180;
      for (let i = 0; i <= N; i++) {
        const t = (i / N) * Math.PI * 2;
        const { ex, ey } = s.traceFn(t);
        pts.push(P(ex, ey));
      }
      ctx.save();
      ctx.strokeStyle = C.ellipse;
      ctx.lineWidth = 2.2;
      ctx.shadowColor = C.ellipse;
      ctx.shadowBlur = 12;
      ctx.beginPath();
      pts.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
      ctx.stroke();
      ctx.restore();

      // 动点：直观显示旋转方向与快慢
      const { ex, ey } = s.traceFn(this.t);
      const [dx, dy] = P(ex, ey);
      ctx.save();
      ctx.fillStyle = C.dot;
      ctx.shadowColor = C.ellipse;
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.arc(dx, dy, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 半轴（仅椭圆/圆）
      if (s.ellipse && s.ellipse.kind !== 'linear') {
        const { a, b, psi } = s.ellipse;
        ctx.save();
        ctx.strokeStyle = 'rgba(83,255,196,0.35)';
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 3]);
        for (const [len, ang] of [[a, psi], [b, psi + Math.PI / 2]]) {
          const [x1, y1] = P(Math.cos(ang) * len, Math.sin(ang) * len);
          const [x2, y2] = P(-Math.cos(ang) * len, -Math.sin(ang) * len);
          ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
        }
        ctx.restore();
      }
    }

    // ── 检偏器方向
    this._drawAxisLine(cx, cy, R, s.analyzerAngle, C.analyzer, { width: 2.2, len: 1.24 });
    this._tag(cx, cy, R, s.analyzerAngle, '检偏器 A', C.analyzer, 1.24, 13);

    // ── 夹角弧（起偏器 → 检偏器）
    this._drawArc(cx, cy, R, s.polarizerAngle, s.analyzerAngle, 'rgba(255,209,102,0.75)',
      `${Math.round(Math.abs(degDiff(s.analyzerAngle, s.polarizerAngle)))}°`);
  }

  /**
   * 布儒斯特模式：沿光束方向看「入射面」的截面。
   *   水平方向 = p（电矢量在入射面内，平行于导轨横向）
   *   竖直方向 = s（电矢量垂直于入射面）
   * 显示起偏器方位 α、反射光的 p/s 两个分量、合矢量，以及白屏上的光强。
   */
  _drawBrewster(cx, cy, R, P) {
    const { ctx } = this;
    const s = this.state;
    const alpha = s.alpha ?? 0;

    // ── p（水平，在入射面内）/ s（竖直，⊥入射面）参考轴
    this._drawAxisLine(cx, cy, R, 0, 'rgba(167,139,250,0.5)',
      { width: 1.3, dashed: true, len: 1.12, arrow: false });
    this._drawAxisLine(cx, cy, R, Math.PI / 2, 'rgba(167,139,250,0.5)',
      { width: 1.3, dashed: true, len: 1.12, arrow: false });

    ctx.save();
    ctx.font = '600 11px "Segoe UI", "PingFang SC", sans-serif';
    ctx.fillStyle = C.qwpFast;
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText('p', cx + R * 1.15, cy + 1);
    ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    ctx.fillText('s', cx, cy - R * 1.14);
    ctx.restore();

    // ── 起偏器透振方向（α 相对 p 轴）
    this._drawAxisLine(cx, cy, R, alpha, 'rgba(232,246,255,0.30)',
      { width: 1.4, dashed: true, len: 0.94, arrow: false });

    // ── 入射光的电矢量（单位长度）
    const [ix, iy] = P(Math.cos(alpha), Math.sin(alpha));
    this._vector(cx, cy, ix, iy, 'rgba(232,246,255,0.88)', 2.4);

    // ── 反射光：两个分量 → 合矢量
    const ampP = Math.sqrt(Math.max(0, s.Rp)) * Math.cos(alpha);
    const ampS = Math.sqrt(Math.max(0, s.Rs)) * Math.sin(alpha);
    // 以两个分量中较大者为 1 归一化，保证图形始终可见
    const ref = Math.max(Math.sqrt(Math.max(s.Rp, s.Rs, 0)), 1e-6);
    const k = 0.94 / ref;

    const [px, py] = P(ampP * k, 0);
    const [sx, sy] = P(0, ampS * k);

    // 分量（虚线）
    this._vector(cx, cy, px, py, 'rgba(109,91,208,0.95)', 2.2, true);
    this._vector(cx, cy, sx, sy, 'rgba(167,139,250,0.95)', 2.2, true);

    // 合矢量 = 白屏上反射光的电矢量
    const [rx, ry] = P(ampP * k, ampS * k);
    this._vector(cx, cy, rx, ry, C.ellipse, 3.0);

    // ── 左上角：角度读数
    ctx.save();
    ctx.font = '10px "JetBrains Mono", Consolas, monospace';
    ctx.fillStyle = 'rgba(143,169,184,0.9)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(`θᵢ = ${(s.thetaI ?? 0).toFixed(1)}°`, 8, 5);
    ctx.fillText(`θ_B = ${(s.thetaB ?? 0).toFixed(1)}°`, 8, 18);
    ctx.fillText(`α = ${(alpha * 180 / Math.PI).toFixed(1)}°`, 8, 31);
    ctx.restore();

    // ── 底部：白屏光强指示条
    const I = Math.max(0, Math.min(1, s.I ?? 0));
    const barW = R * 1.6, barH = 7;
    const bx = cx - barW / 2;
    const by = cy + R * 1.18;
    ctx.save();
    ctx.fillStyle = 'rgba(143,169,184,0.16)';
    ctx.fillRect(bx, by, barW, barH);
    if (I > 1e-4) {
      const grad = ctx.createLinearGradient(bx, 0, bx + barW * Math.sqrt(I), 0);
      grad.addColorStop(0, 'rgba(255,90,82,0.6)');
      grad.addColorStop(1, '#ff5a52');
      ctx.fillStyle = grad;
      ctx.shadowColor = '#ff5a52';
      ctx.shadowBlur = 10 * Math.sqrt(I) + 2;
      ctx.fillRect(bx, by, barW * Math.sqrt(I), barH);
      ctx.shadowBlur = 0;
    }
    ctx.fillStyle = C.text;
    ctx.font = '10.5px "Segoe UI", "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(`白屏光强 I / I₀ = ${I.toFixed(4)}`, cx, by + barH + 4);
    ctx.restore();
  }

  /** 从中心画一条矢量箭头（已是画布坐标） */
  _vector(x0, y0, x1, y1, color, width = 2.4, dashed = false) {
    const { ctx } = this;
    const dx = x1 - x0, dy = y1 - y0;
    if (Math.hypot(dx, dy) < 0.8) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    if (dashed) ctx.setLineDash([4, 4]);
    ctx.shadowColor = color;
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.shadowBlur = 0;

    if (!dashed) {
      const ang = Math.atan2(dy, dx);
      const L = 9;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x1 - Math.cos(ang - 0.4) * L, y1 - Math.sin(ang - 0.4) * L);
      ctx.moveTo(x1, y1);
      ctx.lineTo(x1 - Math.cos(ang + 0.4) * L, y1 - Math.sin(ang + 0.4) * L);
      ctx.stroke();
    }
    ctx.restore();
  }

  _tag(cx, cy, R, angle, text, color, len, dy) {
    const { ctx } = this;
    const x = cx + Math.cos(angle) * R * len;
    const y = cy - Math.sin(angle) * R * len;
    ctx.save();
    ctx.fillStyle = color;
    ctx.font = '600 10px "Segoe UI", "PingFang SC", sans-serif';
    ctx.textAlign = Math.abs(Math.cos(angle)) > 0.9 ? 'center' : 'left';
    ctx.textBaseline = 'middle';
    ctx.globalAlpha = 0.95;
    const tx = ctx.textAlign === 'center' ? x : (Math.cos(angle) > 0 ? x + 8 : x - 8);
    ctx.fillText(text, tx, y + dy);
    ctx.restore();
  }

  dispose() {
    cancelAnimationFrame(this._raf);
    this._ro?.disconnect();
    window.removeEventListener('resize', this._onResize);
  }
}

function degDiff(a, b) {
  let d = (a - b) * 180 / Math.PI;
  d = ((d % 360) + 360) % 360;
  return d > 180 ? d - 360 : d;
}
