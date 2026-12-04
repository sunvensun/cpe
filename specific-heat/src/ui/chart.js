/**
 * 轻量图表绘制（Canvas 2D，无第三方依赖）
 * 风格与仪器界面一致：网格 + 单色曲线；深浅两套配色由 `theme.chart` 给。
 */

import { theme } from './theme.js';

// 颜色全部来自主题令牌，`applyTokens()` 就地改写 theme.chart，
// 所以这里持引用即可 —— 切主题后下一次 render() 自然用上新色。
const C = theme.chart;
// 主色可以写成**令牌名**（'cyan' / 'mint' / …），渲染时再解析 ——
// 否则调用方把十六进制串传进来，切主题时还是那条亮青，在浅底上直接隐身。
// 传普通颜色串（'#35d6ff'）也照旧可用，不影响老调用。
const token = (c) => (typeof c === 'string' && Object.prototype.hasOwnProperty.call(C, c) ? C[c] : c);


export class MiniChart {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.opts = Object.assign({
      xLabel: '', yLabel: '',
      color: C.cyan,
      xMin: 0, xMax: 1, yMin: 0, yMax: 1,
      autoScale: true,
      xZero: false,
      // 数据点的画法：半径、屏幕上的最小间距（0 = 不限制）、密集时是否仍画点。
      // ★ 逐点记录型曲线（E–t 冷却曲线）需要"点"本身看得见：半径调小 + 按屏幕距离
      //   等间距取样，否则几百个点会连成一条粗毛带，或者在点数超过阈值时突然全消失。
      dotRadius: 3.2,
      dotGap: 0,
      dotsAlways: false,
      xTickFormat: (v) => v.toFixed(2),
      yTickFormat: (v) => v.toFixed(2),
    }, opts);
    this.points = [];
    this.curve = null;   // { fn, color, dash }
    this.extraSeries = [];  // [{ points, color, dash, width }] 附加曲线（如 R_p）
    this.vlines = [];       // [{ x, color, label }] 竖直标记线（如布儒斯特角）
    // xTicks: 显式刻度（不给就四等分）。数据本身就是整数时（√U = 5…10）很有用
    this.hlines = [];       // [{ y, color, label }] 水平标记线
    this.overlays = [];     // 画在实测点**之上**的附加线（切线等）
    this.w = 0;
    this.h = 0;

    this._resize();

    // 用 ResizeObserver 监听画布尺寸变化。
    // 关键：图表初始处于隐藏的 Tab 中，尺寸为 0；切到该 Tab 时
    // 容器尺寸从 0 变为实际值，只有 ResizeObserver 能捕获这次变化
    // （window.resize 不会触发），否则画布永远停在未初始化状态。
    if (typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(() => this.refresh());
      this._ro.observe(this.canvas);
    }
    this._onResize = () => this.refresh();
    window.addEventListener('resize', this._onResize);
  }

  /** 重新测量尺寸并重绘（切换 Tab / 容器尺寸变化时调用） */
  refresh() {
    this._resize();
    this.render();
  }

  /**
   * 同步画布像素尺寸。
   * @returns {boolean} 是否获得了有效尺寸
   */
  _resize() {
    const r = this.canvas.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) {
      this.w = 0;
      this.h = 0;
      return false;
    }
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const bw = Math.round(r.width * dpr);
    const bh = Math.round(r.height * dpr);

    // 仅在尺寸真正变化时重设，避免每次重绘都清空画布
    if (this.canvas.width !== bw || this.canvas.height !== bh) {
      this.canvas.width = bw;
      this.canvas.height = bh;
    }
    // 注意：CSS 已用 width/height:100% 控制布局尺寸，
    // 因此改动 width/height 属性不会再次触发 ResizeObserver，无循环风险。
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.w = r.width;
    this.h = r.height;
    return true;
  }

  setPoints(pts) {
    this.points = pts;
    if (this.opts.autoScale) this._autoScale();
    this.render();
  }

  setCurve(fn, color = C.amber, dash = [4, 4]) {
    this.curve = fn ? { fn, color, dash } : null;
    if (this.opts.autoScale) this._autoScale();
    this.render();
  }

  /** 附加数据序列，例如在 R_s 曲线上叠加 R_p */
  setExtraSeries(series = []) {
    this.extraSeries = series;
    if (this.opts.autoScale) this._autoScale();
    this.render();
  }

  /** 画在实测点之上的线（切线、辅助线）—— 否则会被数据点盖住 */
  setOverlays(series = []) { this.overlays = series; this.render(); }

  /** 竖直标记线，例如布儒斯特角位置 */
  setVLines(lines = []) { this.vlines = lines; this.render(); }
  /** 水平标记线，例如强度基准 */
  setHLines(lines = []) { this.hlines = lines; this.render(); }

  _autoScale() {
    const xs = this.points.map((p) => p.x);
    const ys = this.points.map((p) => p.y);
    for (const s of this.extraSeries) {
      for (const p of s.points || []) { xs.push(p.x); ys.push(p.y); }
    }
    if (this.curve) {
      const n = 60;
      for (let i = 0; i <= n; i++) {
        const x = this.opts.xMin + (i / n) * (this.opts.xMax - this.opts.xMin);
        xs.push(x); ys.push(this.curve.fn(x));
      }
    }
    if (!xs.length) return;
    const xMin = Math.min(...xs), xMax = Math.max(...xs);
    const yMin = Math.min(...ys), yMax = Math.max(...ys);
    const xPad = (xMax - xMin) * 0.08 || 1;
    const yPad = (yMax - yMin) * 0.14 || 1;
    // ★ xZero：物理量从 0 起（电压/角度），留白只给右端，否则坐标轴会多出一截负轴
    this.opts.xMin = this.opts.xZero ? 0 : xMin - xPad;
    this.opts.xMax = xMax + xPad;
    // ★ yMin 不能一律夹到 0：lg(I/T²) 这类负数数据会被拉成"0 到 −11"的空图
    if (Array.isArray(this.opts.yFixed)) {
      // 温度这类上下界有物理意义的量：固定坐标域，刻度才是 20/40/60/80/100 这种整数
      [this.opts.yMin, this.opts.yMax] = this.opts.yFixed;
    } else {
      this.opts.yMin = yMin >= 0 ? Math.max(0, yMin - yPad) : yMin - yPad;
      this.opts.yMax = yMax + yPad;
    }
  }

  render() {
    // 兜底：若尺寸尚未获取（例如在隐藏 Tab 中创建），这里再试一次
    if (!this.w || !this.h) this._resize();
    const { ctx, w, h } = this;
    if (!w || !h) return;
    const { xMin, xMax, yMin, yMax, xLabel, yLabel } = this.opts;

    // ★ 左边距不能写死 42：刻度是 "2.238" 这种四位数时，刻度文字会顶到纵轴标题 "T / s" 上。
    //   先量一下最宽的那条刻度再决定（纵轴标题占 ~12 px + 6 px 间距）。
    ctx.font = '9px "JetBrains Mono", Consolas, monospace';
    let tickW = 0;
    for (let i = 0; i <= 4; i++) {
      const v = yMax - ((yMax - yMin) * i) / 4;
      tickW = Math.max(tickW, ctx.measureText(this.opts.yTickFormat(v)).width);
    }
    const padL = Math.max(44, Math.ceil(tickW) + 26);
    const padR = 12, padT = 12, padB = 26;
    const iw = w - padL - padR;
    const ih = h - padT - padB;
    if (iw <= 0 || ih <= 0) return;

    const X = (v) => padL + ((v - xMin) / (xMax - xMin || 1)) * iw;
    const Y = (v) => padT + ih - ((v - yMin) / (yMax - yMin || 1)) * ih;

    ctx.clearRect(0, 0, w, h);

    // ---- 网格
    ctx.strokeStyle = C.grid;
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const y = padT + (ih * i) / 4;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + iw, y); ctx.stroke();
    }
    if (Array.isArray(this.opts.xTicks) && this.opts.xTicks.length) {
      for (const v of this.opts.xTicks) {
        if (v < xMin - 1e-9 || v > xMax + 1e-9) continue;
        const x = X(v);
        ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + ih); ctx.stroke();
      }
    } else {
      for (let i = 0; i <= 4; i++) {
        const x = padL + (iw * i) / 4;
        ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + ih); ctx.stroke();
      }
    }

    // ---- 坐标轴
    ctx.strokeStyle = C.axis;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(padL, padT); ctx.lineTo(padL, padT + ih); ctx.lineTo(padL + iw, padT + ih);
    ctx.stroke();

    // ---- 刻度文字
    ctx.fillStyle = C.label;
    ctx.font = '9px "JetBrains Mono", Consolas, monospace';
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (let i = 0; i <= 4; i++) {
      const v = yMax - ((yMax - yMin) * i) / 4;
      ctx.fillText(this.opts.yTickFormat(v), padL - 6, padT + (ih * i) / 4);
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    if (Array.isArray(this.opts.xTicks) && this.opts.xTicks.length) {
      for (const v of this.opts.xTicks) {
        if (v < xMin - 1e-9 || v > xMax + 1e-9) continue;
        const px = X(v);
        ctx.fillText(this.opts.xTickFormat(v), px, padT + ih + 6);
      }
    } else {
      for (let i = 0; i <= 4; i++) {
        const v = xMin + ((xMax - xMin) * i) / 4;
        ctx.fillText(this.opts.xTickFormat(v), padL + (iw * i) / 4, padT + ih + 6);
      }
    }

    // ---- 轴标题
    ctx.fillStyle = C.label;
    ctx.font = '9.5px "Segoe UI", sans-serif';
    ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
    if (xLabel) ctx.fillText(xLabel, padL + iw, h - 1);
    if (yLabel) {
      ctx.save();
      ctx.translate(6, padT);
      ctx.rotate(-Math.PI / 2);
      ctx.textAlign = 'right'; ctx.textBaseline = 'top';
      ctx.fillText(yLabel, 0, 0);
      ctx.restore();
    }

    // ---- 标记线（先画，置于曲线之下）
    for (const l of this.vlines) {
      const px = X(l.x);
      if (px < padL - 1 || px > padL + iw + 1) continue;
      ctx.save();
      ctx.strokeStyle = token(l.color) || C.rose;
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 3]);
      ctx.globalAlpha = 0.85;
      ctx.beginPath(); ctx.moveTo(px, padT); ctx.lineTo(px, padT + ih); ctx.stroke();
      if (l.label) {
        ctx.setLineDash([]);
        ctx.fillStyle = token(l.color) || C.rose;
        ctx.font = '9px "JetBrains Mono", Consolas, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        // dy：两条标记线挨得很近时（E₁/E₂ 只差 Δt）标签会叠在一起，各自错开一行
        ctx.fillText(l.label, Math.min(px + 4, padL + iw - 52), padT + 2 + (l.dy || 0));
      }
      ctx.restore();
    }
    for (const l of this.hlines) {
      const py = Y(l.y);
      if (py < padT - 1 || py > padT + ih + 1) continue;
      ctx.save();
      ctx.strokeStyle = token(l.color) || C.label;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 4]);
      ctx.globalAlpha = 0.7;
      ctx.beginPath(); ctx.moveTo(padL, py); ctx.lineTo(padL + iw, py); ctx.stroke();
      ctx.restore();
    }

    // ---- 附加序列（如 R_p）
    for (const s of this.extraSeries) {
      const pts = s.points || [];
      if (!pts.length) continue;
      ctx.save();
      ctx.strokeStyle = token(s.color) || C.mint;
      ctx.lineWidth = s.width || 1.7;
      ctx.globalAlpha = 0.92;
      if (s.dash) ctx.setLineDash(s.dash);
      ctx.beginPath();
      pts.forEach((p, i) => {
        const px = X(p.x), py = Y(p.y);
        i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
      });
      ctx.stroke();

      // ★ 附加序列也画点（原来只有线）：同一张图上比较两组数据时，
      //   "线 + 点"才对得上主序列的样式，否则第二组像一根孤零零的折线。
      if (s.dots !== false && pts.length <= 40) {
        ctx.globalAlpha = 1;
        for (const p of pts) {
          ctx.beginPath();
          ctx.arc(X(p.x), Y(p.y), 3.0, 0, Math.PI * 2);
          ctx.fillStyle = token(s.color);
          ctx.shadowColor = token(s.color);
          ctx.shadowBlur = C.glow;
          ctx.fill();
          ctx.shadowBlur = 0;
        }
      }
      ctx.restore();
    }

    // ---- 理论曲线
    if (this.curve) {
      ctx.save();
      ctx.strokeStyle = token(this.curve.color);
      ctx.lineWidth = 1.4;
      ctx.setLineDash(this.curve.dash);
      ctx.globalAlpha = 0.8;
      ctx.beginPath();
      const N = 120;
      for (let i = 0; i <= N; i++) {
        const x = xMin + (i / N) * (xMax - xMin);
        const y = this.curve.fn(x);
        if (!isFinite(y)) continue;
        const px = X(x), py = Y(y);
        i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.restore();
    }

    // ---- 实测点
    if (this.points.length) {
      // 连线
      if (this.points.length > 1) {
        ctx.strokeStyle = token(this.opts.color);
        ctx.lineWidth = this.opts.lineWidth || 1.6;
        ctx.globalAlpha = 0.85;
        ctx.beginPath();
        this.points.forEach((p, i) => {
          const px = X(p.x), py = Y(p.y);
          i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
        });
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      // 点：★ 曲线密采样（850 点）时**不画点**，否则 6.4 px 的圆点连成一坨粗带，
      //   把旁边做对比的细虚线全盖住了。1 V 逐点数据（91 点）才画点。
      //   逐点记录型曲线用 dotsAlways + dotGap：点小、按屏幕间距等距落点，点数再多也不糊。
      const dense = this.points.length > 160;
      const r = this.opts.dotRadius;
      const gap = this.opts.dotGap;
      if (!dense || this.opts.dotsAlways) {
        let lx = Infinity, ly = Infinity;
        for (const p of this.points) {
          const px = X(p.x), py = Y(p.y);
          if (gap > 0) {
            if (Math.hypot(px - lx, py - ly) < gap) continue;
            lx = px; ly = py;
          }
          ctx.beginPath();
          ctx.arc(px, py, r, 0, Math.PI * 2);
          ctx.fillStyle = token(this.opts.color);
          // ★ 小点别加辉光：shadowBlur 会把 r≈2 的点糊成一个亮团
          if (r >= 2.6) { ctx.shadowColor = token(this.opts.color); ctx.shadowBlur = C.glow; }
          ctx.fill();
          ctx.shadowBlur = 0;
        }
      }
    }

    // ---- 覆盖层（切线）：最后画，压在数据点上面
    for (const s of this.overlays) {
      const pts = s.points || [];
      if (pts.length < 2) continue;
      ctx.save();
      ctx.strokeStyle = token(s.color) || C.rose;
      ctx.lineWidth = s.width || 2;
      ctx.globalAlpha = 0.95;
      if (s.dash) ctx.setLineDash(s.dash);
      ctx.beginPath();
      pts.forEach((p, i) => {
        const px = X(p.x), py = Y(p.y);
        i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
      });
      ctx.stroke();
      // 切点：画一个小圆，标出"就在这个温度上取的斜率"
      if (s.mark && pts.length) {
        const mid = pts[Math.floor(pts.length / 2)];
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(X(mid.x), Y(mid.y), 4.0, 0, Math.PI * 2);
        ctx.fillStyle = token(s.color) || C.rose;
        ctx.fill();
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = C.axis;
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  clear() {
    this.overlays = [];
    this.points = [];
    this.curve = null;
    this.extraSeries = [];
    this.vlines = [];
    this.hlines = [];
    // 复位坐标范围，避免清空后仍显示旧刻度
    Object.assign(this.opts, { xMin: 0, xMax: 1, yMin: 0, yMax: 1 });
    this.render();
  }

  dispose() {
    window.removeEventListener('resize', this._onResize);
    if (this._ro) this._ro.disconnect();
  }
}

/** 最小二乘线性拟合 y = a x + b，返回 {a, b, r2} */
export function linearFit(points) {
  const n = points.length;
  if (n < 2) return null;
  let sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0;
  for (const p of points) {
    sx += p.x; sy += p.y;
    sxx += p.x * p.x; sxy += p.x * p.y; syy += p.y * p.y;
  }
  const denom = n * sxx - sx * sx;
  if (Math.abs(denom) < 1e-12) return null;
  const a = (n * sxy - sx * sy) / denom;
  const b = (sy - a * sx) / n;
  // 相关系数
  const rNum = n * sxy - sx * sy;
  const rDen = Math.sqrt((n * sxx - sx * sx) * (n * syy - sy * sy));
  const r = rDen === 0 ? 0 : rNum / rDen;
  return { a, b, r2: r * r, r };
}
