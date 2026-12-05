/**
 * 望远镜目镜视场（画中画）
 *
 * 真实实验中读数就发生在这里：平面镜把标尺的像送进望远镜，
 * 叉丝横线对准哪一格，就记哪个读数。
 *
 * 所以这里画的是「标尺的像」而不是标尺本身：
 *   · 标尺条始终竖着（镜面 45°，把水平的尺子折成竖直的像）
 *   · 叉丝固定不动，标尺像随钢丝伸长整体平移 —— 叉丝处的刻度就是读数
 *   · 没找到像 / 没调焦时是一团糊，和真望远镜一样
 */
export class TelescopeView {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const r = canvas.getBoundingClientRect();
    const size = Math.max(120, r.width || 148);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    this.size = size;
    this.dpr = dpr;
    this.pxPerMm = size / 26;      // 视场约 ±13 mm（1 mm 一格仍能分开）
  }

  /**
   * @param {number} readingMm 叉丝处的读数（mm）
   * @param {number} focus     调焦 0~1
   * @param {boolean} found    是否已找到标尺像
   */
  draw({ readingMm = 12.5, focus = 0, found = false }) {
    const c = this.ctx;
    const S = this.size, dpr = this.dpr;
    const W = S, H = S;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, W, H);

    // 筒内视场底：偏冷灰
    c.fillStyle = '#c9d2d8';
    c.beginPath();
    c.arc(W / 2, H / 2, W / 2, 0, Math.PI * 2);
    c.fill();

    if (!found) {
      // 还没找到像：一片散光
      c.filter = 'blur(6px)';
      const g = c.createRadialGradient(W * 0.5, H * 0.46, 4, W * 0.5, H * 0.5, W * 0.55);
      g.addColorStop(0, 'rgba(255,255,255,0.92)');
      g.addColorStop(1, 'rgba(150,168,180,0.55)');
      c.fillStyle = g;
      c.fillRect(0, 0, W, H);
      c.filter = 'none';
      this._vignette();
      return;
    }

    const blurPx = Math.max(0, 0.86 - focus) * 26;
    if (blurPx > 0.3) c.filter = `blur(${blurPx.toFixed(2)}px)`;

    // ── 标尺的像（竖条）
    const barW = W * 0.44;
    const barX = W / 2 - barW / 2;
    c.fillStyle = '#f2e7c6';
    c.fillRect(barX, -10, barW, H + 20);
    c.strokeStyle = '#8a6f3c';
    c.lineWidth = 1.5;
    c.strokeRect(barX, -10, barW, H + 20);

    // 刻度：视场中心 = readingMm
    const px = this.pxPerMm;
    const lo = Math.floor(readingMm - (H / 2) / px) - 2;
    const hi = Math.ceil(readingMm + (H / 2) / px) + 2;
    c.strokeStyle = 'rgba(24,24,24,0.92)';
    c.fillStyle = '#1b1b1b';
    c.textBaseline = 'middle';
    for (let i = lo; i <= hi; i++) {
      const y = H / 2 - (i - readingMm) * px;
      if (y < -8 || y > H + 8) continue;
      const isTen = i % 10 === 0;
      const isFive = i % 5 === 0;
      c.lineWidth = isTen ? 2.0 : isFive ? 1.3 : 0.85;
      c.beginPath();
      c.moveTo(barX + 2, y);
      c.lineTo(barX + (isTen ? barW * 0.40 : isFive ? barW * 0.28 : barW * 0.18), y);
      c.stroke();
      if (isTen) {
        c.font = `600 ${Math.round(S * 0.085)}px "JetBrains Mono", Consolas, monospace`;
        c.textAlign = 'left';
        c.fillText(String(i / 10), barX + barW * 0.70, y);
      }
    }

    c.filter = 'none';

    // 标尺条以外的区域压暗一点（望远镜视场只有中间清楚）
    c.fillStyle = 'rgba(70,84,94,0.30)';
    c.fillRect(0, 0, barX, H);
    c.fillRect(barX + barW, 0, W - barX - barW, H);

    // ── 叉丝（十字，横线就是读数线）
    c.strokeStyle = 'rgba(20,24,26,0.78)';
    c.lineWidth = 1.1;
    c.beginPath();
    c.moveTo(W * 0.10, H / 2); c.lineTo(W * 0.90, H / 2);
    c.moveTo(W / 2, H * 0.10); c.lineTo(W / 2, H * 0.90);
    c.stroke();

    this._vignette();
  }

  _vignette() {
    const c = this.ctx, S = this.size;
    const g = c.createRadialGradient(S / 2, S / 2, S * 0.26, S / 2, S / 2, S * 0.52);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.72, 'rgba(0,0,0,0.12)');
    g.addColorStop(1, 'rgba(0,0,0,0.62)');
    c.fillStyle = g;
    c.beginPath();
    c.arc(S / 2, S / 2, S / 2, 0, Math.PI * 2);
    c.fill();
  }
}
