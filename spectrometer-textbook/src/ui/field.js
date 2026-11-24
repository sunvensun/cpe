/**
 * 望远镜目镜视场（Canvas 2D）
 * ════════════════════════════════════════════════════════════════
 * 这是本实验里"看得见什么"的全部来源。真实分光计的所有判据都发生在这一小块视场里：
 *   · 目镜调焦 → 十字叉丝**本身**清不清晰；
 *   · 望远镜调焦（自准直）→ 反射回来的**绿十字像**清不清晰；
 *   · 望远镜光轴垂直于中心轴 → 绿十字像与**上叉丝**是否重合（各半调节）；
 *   · 平行光管调焦 → **狭缝像 / 钠黄谱线**的宽窄与锐利程度；
 *   · 找最小偏向角 → 谱线随载物台转动而移动，并在最小偏向处**反向**。
 *
 * 视场角映射：望远镜视场约 ±0.6°（36′），所以 1′ ≈ R/36 像素 —— 只有 0.5~1 px，
 * 因此"像偏了几个角分"在视觉上是很细微的位移，这正是真实实验里要反复微调的原因。
 * 为了教学可读，`zoom` 参数可以临时放大横向位移（只影响显示，不影响读数）。
 */

import { theme } from './theme.js';

const TAU = Math.PI * 2;

export class ScopeField {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.w = 0;
    this.h = 0;
    this.dpr = 1;
    this.state = {
      mode: 'adjust',
      reticleBlur: 0,
      green: null,          // { dx, dy, blur, alpha }   dx/dy 单位 = 角分
      slit: null,           // { dx, w, blur, alpha }    w 单位 = 角分
      lines: null,          // [{ dx, w, alpha, color }] 谱线（可多条）
      badge: '',
      hint: '',
      lamp: false,
      target: true,         // 是否画"上叉丝"目标位
    };
    this.resize();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const w = Math.max(80, Math.round(r.width || 236));
    const h = Math.max(60, Math.round(r.height || 168));
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.w = w;
    this.h = h;
    this.draw();
  }

  setState(patch) {
    Object.assign(this.state, patch);
    this.draw();
  }

  /** 以 CSS 像素为单位重设变换（每次绘制都回一次，防止 resize 后错位） */
  _begin() {
    const c = this.ctx;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, this.w, this.h);
    return c;
  }

  draw() {
    const c = this._begin();
    const C = theme.diagram;
    const S = this.state;
    const W = this.w;
    const H = this.h;
    const cx = W / 2;
    const cy = H / 2;
    // ★ 光阑半径取 1.16R，所以 R 必须留足余量：R = 0.51H 的老写法会把圆顶、圆底
    //   切在画布外，视场看着就是一块"暗矩形"，连目镜的圆形视场边界都看不见。
    //   0.40H → 1.16R = 0.464H，上下各留 6% 边距。
    const R = Math.min(W * 0.42, H * 0.40);

    // ── 视场底：暗场 + 边缘渐暗（目镜里的视场是圆的，四角本来就黑）
    c.fillStyle = C.bg;
    c.fillRect(0, 0, W, H);
    const g = c.createRadialGradient(cx, cy, R * 0.35, cx, cy, R * 1.55);
    g.addColorStop(0, 'rgba(40,58,70,0.30)');
    g.addColorStop(0.72, 'rgba(12,20,26,0.16)');
    g.addColorStop(1, 'rgba(0,0,0,0.55)');
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);

    // ── 视场光阑（一个圆）
    c.save();
    c.beginPath();
    c.arc(cx, cy, R * 1.16, 0, TAU);
    c.clip();

    // 内部再铺一层极暗的底色，模拟筒壁
    c.fillStyle = 'rgba(4,8,11,0.72)';
    c.fillRect(0, 0, W, H);

    // 每角分多少像素
    const pxPerMin = R / 36;
    const off = (min) => min * pxPerMin * (S.zoom || 1);

    // ── 钠黄谱线 / 狭缝像（在叉丝后面，先画）
    const drawLine = (dx, wMin, alpha, color, blur) => {
      c.save();
      if (blur) c.filter = `blur(${blur.toFixed(2)}px)`;
      const x = cx + off(dx);
      const halfW = Math.max(0.6, (wMin * pxPerMin * (S.zoom || 1)) / 2);
      const halfH = R * 0.92;
      const lg = c.createLinearGradient(0, cy - halfH, 0, cy + halfH);
      lg.addColorStop(0, 'rgba(0,0,0,0)');
      lg.addColorStop(0.14, color);
      lg.addColorStop(0.86, color);
      lg.addColorStop(1, 'rgba(0,0,0,0)');
      c.globalAlpha = alpha;
      c.fillStyle = lg;
      c.fillRect(x - halfW, cy - halfH, halfW * 2, halfH * 2);
      // 辉光（暗场里的谱线是"亮线"）
      //   ★ shadowBlur 会被**光栅化成以线宽为基准的一圈大光斑**：11 px 时一条
      //     1.5′ 的细线会被糊成 4~5′ 宽的黄带子。给 5 px 只是提亮边缘。
      if (S.glow !== false) {
        c.shadowColor = color;
        c.shadowBlur = 5;
        c.fillRect(x - halfW * 0.5, cy - halfH, halfW, halfH * 2);
      }
      c.restore();
    };

    if (S.lines && S.lines.length) {
      for (const ln of S.lines) {
        drawLine(ln.dx, ln.w, ln.alpha ?? 1, ln.color || C.sodium, ln.blur || 0);
      }
    } else if (S.slit) {
      drawLine(S.slit.dx, S.slit.w, S.slit.alpha ?? 1, C.sodium, S.slit.blur || 0);
    }

    // ── 自准直绿十字像（照明小灯照亮的叉丝像）
    if (S.green && S.green.alpha > 0.01) {
      const G = S.green;
      const gx = cx + off(G.dx || 0);
      // dy 为正 = 像偏上。anchor='upper' 时基准落在**上叉丝**上（实验 01 的目标位），
      // 此时 dy 表示"相对上叉丝的偏差"，dy = 0 就是完全重合。
      const gyBase = S.greenAnchor === 'upper' ? cy - R * 0.46 : cy;
      const gy = gyBase + off(-(G.dy || 0));
      const arm = R * 0.26;
      c.save();
      if (G.blur) c.filter = `blur(${(G.blur * this.dpr).toFixed(2)}px)`;
      c.globalAlpha = G.alpha;
      c.strokeStyle = C.green;
      c.lineWidth = 1.7;
      c.shadowColor = C.greenGlow;
      c.shadowBlur = 12;
      c.beginPath();
      c.moveTo(gx - arm, gy); c.lineTo(gx + arm, gy);
      c.moveTo(gx, gy - arm * 0.8); c.lineTo(gx, gy + arm * 0.8);
      c.stroke();
      // 像的"中心亮点"
      c.fillStyle = C.green;
      c.beginPath();
      c.arc(gx, gy, 1.6, 0, TAU);
      c.fill();
      c.restore();
    }

    // ── 分划板：十字叉丝 + 上下叉丝
    const blurPx = (S.reticleBlur || 0) * this.dpr;
    c.save();
    if (blurPx > 0.05) c.filter = `blur(${blurPx.toFixed(2)}px)`;
    c.strokeStyle = C.reticle;
    c.lineWidth = 1.05;
    c.globalAlpha = blurPx > 2 ? 0.75 : 0.95;

    // 主十字
    c.beginPath();
    c.moveTo(cx - R * 0.98, cy); c.lineTo(cx + R * 0.98, cy);
    c.moveTo(cx, cy - R * 0.98); c.lineTo(cx, cy + R * 0.98);
    c.stroke();

    // 上下叉丝（短横线）：自准直时绿十字像要压在**上叉丝**上
    const tickY = R * 0.46;
    c.lineWidth = 1.15;
    c.strokeStyle = C.reticleSoft;
    c.beginPath();
    for (const s of [-1, 1]) {
      c.moveTo(cx - R * 0.30, cy + s * tickY);
      c.lineTo(cx + R * 0.30, cy + s * tickY);
    }
    c.stroke();
    c.restore();

    // ── 上叉丝目标位的强调（实验 01 用）
    if (S.target && S.mode === 'adjust') {
      c.save();
      c.strokeStyle = C.sodiumDim;
      c.lineWidth = 1;
      c.setLineDash([3, 3]);
      c.beginPath();
      c.arc(cx, cy - tickY, 7, 0, TAU);
      c.stroke();
      c.restore();
    }

    c.restore(); // 解除圆形裁剪

    // ── 视场圆环
    c.save();
    c.strokeStyle = C.frame;
    c.lineWidth = 1.2;
    c.beginPath();
    c.arc(cx, cy, R * 1.16, 0, TAU);
    c.stroke();
    c.restore();

    // ── 角标文字
    if (S.badge) {
      c.save();
      c.font = '600 9px ui-monospace, SFMono-Regular, Menlo, monospace';
      c.fillStyle = C.text;
      c.textAlign = 'center';
      c.fillText(S.badge, cx, H - 5);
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
}

/* ═══════════════════════════════════════════════════════════════
   度盘读数显微镜（游标盘）
   ═══════════════════════════════════════════════════════════════
   度盘 0.5° 一格，游标 30 分度、跨 29 格 → 精度 1′。
   读数 = 游标零线越过的度盘格 + 与度盘刻线**对齐**的那一条游标线的格号 × 1′。
   这块画布就是让学生练这个：对齐线会高亮，但读数仍要自己数。
*/
export class VernierDial {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.w = 0; this.h = 0; this.dpr = 1;
    this.state = { theta: 0, plateStep: 0.5, div: 30, showAlign: true };
    this.resize();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const w = Math.max(120, Math.round(r.width || 268));
    const h = Math.max(50, Math.round(r.height || 108));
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
    const W = this.w;
    const H = this.h;
    const { theta, plateStep, div } = this.state;

    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.fillStyle = C.bg;
    c.fillRect(0, 0, W, H);

    // 视窗：横向显示约 18°（游标长 14.5°，再留点余量）
    const padL = 9;
    const padR = 9;
    const windowDeg = 19.6;
    const pxPerDeg = (W - padL - padR) / windowDeg;
    const leftDeg = theta - 2.4;
    const X = (deg) => padL + (deg - leftDeg) * pxPerDeg;

    const yPlate = 16;        // 度盘刻线基线
    const yVern = H - 30;     // 游标刻线基线
    const plateMajor = 15;    // 主刻线长
    const plateMinor = 8;
    const vernMajor = 14;
    const vernMinor = 7;

    // ── 度盘刻线（每 0.5° 一格，整数度加长 + 标数字每 2°）
    c.save();
    c.strokeStyle = C.tick;
    c.fillStyle = C.tick;
    c.lineWidth = 0.9;
    const d0 = Math.ceil(leftDeg / plateStep) * plateStep;
    const d1 = leftDeg + windowDeg;
    for (let d = d0; d <= d1 + 1e-6; d += plateStep) {
      const x = X(d);
      const isInt = Math.abs(d - Math.round(d)) < 1e-6;
      c.globalAlpha = isInt ? 0.95 : 0.55;
      c.strokeStyle = isInt ? C.tickMajor : C.tick;
      c.beginPath();
      c.moveTo(x, yPlate);
      c.lineTo(x, yPlate + (isInt ? plateMajor : plateMinor));
      c.stroke();
      if (isInt && Math.round(d) % 2 === 0) {
        c.globalAlpha = 0.9;
        c.font = '600 8.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        c.textAlign = 'center';
        c.fillStyle = C.text;
        c.fillText(String(((Math.round(d) % 360) + 360) % 360), x, yPlate - 4);
      }
    }
    // 度盘基线
    c.globalAlpha = 0.5;
    c.strokeStyle = C.tick;
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(padL - 4, yPlate);
    c.lineTo(W - padR + 4, yPlate);
    c.stroke();
    c.restore();

    // ── 游标：30 分度，总跨 29 × 0.5° = 14.5°
    const vernPer = (plateStep * (div - 1)) / div;    // 每格 = 0.4833°
    // 游标零线所在的真实角度 = theta；游标格号 k 的位置 = theta + k * vernPer
    // 与度盘刻线对齐的那一格：k = round(frac / (plateStep/div))
    const frac = ((theta % plateStep) + plateStep) % plateStep;
    const kAlign = Math.round(frac / (plateStep / div)) % div;

    c.save();
    for (let k = 0; k <= div; k++) {
      const x = X(theta + k * vernPer);
      if (x < padL - 2 || x > W - padR + 2) continue;
      const isAlign = this.state.showAlign && k === kAlign;
      const isZero = k === 0;
      c.strokeStyle = isAlign ? C.vernier : (isZero ? C.tickMajor : C.tick);
      c.globalAlpha = isAlign ? 1 : (isZero ? 0.95 : 0.62);
      c.lineWidth = isAlign ? 1.6 : (isZero ? 1.3 : 0.85);
      c.beginPath();
      c.moveTo(x, yVern);
      c.lineTo(x, yVern - (isAlign || isZero ? vernMajor : vernMinor));
      c.stroke();

      // 每 5 格标号
      if (k % 5 === 0) {
        c.globalAlpha = isAlign ? 1 : 0.55;
        c.fillStyle = isAlign ? C.vernier : C.text;
        c.font = '600 7.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        c.textAlign = 'center';
        c.fillText(String(k), x, yVern + 9);
      }
      if (isAlign) {
        // 对齐线：一道贯穿的琥珀色竖线 + 顶端小三角
        c.save();
        c.globalAlpha = 0.9;
        c.strokeStyle = C.vernier;
        c.lineWidth = 1;
        c.setLineDash([2, 2]);
        c.beginPath();
        c.moveTo(x, yPlate);
        c.lineTo(x, yVern - vernMajor - 3);
        c.stroke();
        c.restore();
      }
    }
    // 游标基线
    c.globalAlpha = 0.5;
    c.strokeStyle = C.tick;
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(padL - 4, yVern);
    c.lineTo(W - padR + 4, yVern);
    c.stroke();
    c.restore();

    // ── 游标零线指针（三角形，指向度盘）
    const xZero = X(theta);
    c.save();
    c.fillStyle = C.vernier;
    c.globalAlpha = 0.95;
    c.beginPath();
    c.moveTo(xZero, yVern - vernMajor - 1);
    c.lineTo(xZero - 3.4, yVern - vernMajor - 6.5);
    c.lineTo(xZero + 3.4, yVern - vernMajor - 6.5);
    c.closePath();
    c.fill();
    c.restore();
  }
}
