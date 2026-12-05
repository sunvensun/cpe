/**
 * 望远镜目镜视场（画中画）
 *
 * 真实实验中读数就发生在这里：平面镜把标尺的像送进望远镜，
 * 叉丝横线对准哪一格，就记哪个读数。
 *
 * 所以这里画的是「标尺的像」而不是标尺本身：
 *   · 标尺条始终竖着（镜面 45°，把水平的尺子折成竖直的像）
 *   · 叉丝固定不动，标尺像整体平移 —— 叉丝处的刻度就是读数
 *   · 镜面没对准时像整体偏出叉丝，调焦没到位时一团糊
 */
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export class TelescopeView {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.resize();
  }

  /** 画中画尺寸跟着 CSS 走（窗口变化时也要重算，否则位图被拉伸） */
  resize() {
    const c = this.canvas;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const r = c.getBoundingClientRect();
    const size = Math.max(96, Math.round(r.width || 152));
    c.width = Math.round(size * dpr);
    c.height = Math.round(size * dpr);
    this.size = size;
    this.dpr = dpr;
    this.pxPerMm = size / 18;      // 视场约 ±9 mm（约 2 cm 量程，接近真实望远镜的放大）
  }

  /**
   * @param {number} readingMm 叉丝处的读数（mm）
   * @param {number} focus     调焦 0~1（默认 50 %）
   * @param {number} aim       镜面俯仰残余偏差（标尺 mm，范围 ±3；+ 表示像偏上）
   * @param {boolean} placed   光杠杆是否就位
   * @param {boolean} aligned  俯仰是否已严格归零（+0.0 mm）
   */
  draw({ readingMm = 10, focus = 0.5, aim = 0, placed = false, aligned = false }) {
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

    if (!placed) {
      // 光杠杆还没放上去：一片散光，看不到标尺像
      c.save();
      c.beginPath();
      c.arc(W / 2, H / 2, W / 2, 0, Math.PI * 2);
      c.clip();
      c.filter = 'blur(7px)';
      const g = c.createRadialGradient(W * 0.5, H * 0.46, 4, W * 0.5, H * 0.5, W * 0.56);
      g.addColorStop(0, 'rgba(255,255,255,0.95)');
      g.addColorStop(1, 'rgba(150,168,180,0.55)');
      c.fillStyle = g;
      c.fillRect(0, 0, W, H);
      c.restore();
      this._vignette();
      return;
    }

    const px = this.pxPerMm;
    const aimMm = clamp(aim, -40, 40);
    // ★ 模糊量用平方：线性的 (0.92−focus)*30 在 55 % 就把 1 mm 刻线糊成一片奶白，
    //   学生看不到"越来越清楚"的过程。平方后 85 % 几乎无模糊、50 % 仍看得出刻度。
    const blurPx = Math.pow(Math.max(0, 0.90 - focus), 2) * 28;
    // ★ 模糊会把细线"摊薄"到看不见（canvas 的 blur 是对 alpha 做高斯），
    //   真实离焦是"线变粗、还是同样多的墨" → 按模糊量把线宽补回来，才看得出渐变。
    const soft = 1 + Math.min(5, blurPx * 0.6);

    c.save();
    c.beginPath();
    c.arc(W / 2, H / 2, W / 2, 0, Math.PI * 2);
    c.clip();
    if (blurPx > 0.3) c.filter = `blur(${blurPx.toFixed(2)}px)`;

    // ── 标尺的像（竖条，比视场宽）
    const barW = W * 0.46;
    const barX = W / 2 - barW / 2;
    c.fillStyle = '#f4ead0';
    c.fillRect(barX, -20, barW, H + 40);
    c.strokeStyle = '#9b7f47';
    c.lineWidth = 1.4;
    c.strokeRect(barX, -20, barW, H + 40);

    // 刻度：**reading 这一格落在 yBase**；aim>0 时整条像往上跑
    const yBase = H / 2 - aimMm * px;
    const lo = Math.floor(readingMm - aimMm - (H / 2) / px) - 2;
    const hi = Math.ceil(readingMm - aimMm + (H / 2) / px) + 2;
    c.strokeStyle = 'rgba(24,24,24,0.92)';
    c.fillStyle = '#1b1b1b';
    c.textBaseline = 'middle';
    for (let i = lo; i <= hi; i++) {
      const y = yBase + (i - readingMm) * px;
      if (y < -10 || y > H + 10) continue;
      const isTen = i % 10 === 0;
      const isFive = i % 5 === 0;
      c.lineWidth = (isTen ? 1.9 : isFive ? 1.25 : 0.8) * soft;
      c.beginPath();
      c.moveTo(barX + 1.5, y);
      c.lineTo(barX + (isTen ? barW * 0.40 : isFive ? barW * 0.28 : barW * 0.17), y);
      c.stroke();
      if (isTen) {
        c.font = `600 ${Math.round(S * 0.088)}px "JetBrains Mono", Consolas, monospace`;
        c.textAlign = 'left';
        c.fillText(String(i / 10), barX + barW * 0.68, y);
      }
    }
    c.filter = 'none';

    // 标尺条以外的区域压暗（望远镜视场只有中间清楚）
    c.fillStyle = 'rgba(64,78,88,0.34)';
    c.fillRect(0, 0, barX, H);
    c.fillRect(barX + barW, 0, W - barX - barW, H);
    c.restore();

    // ── 叉丝（横线就是读数线）
    c.strokeStyle = aligned ? 'rgba(18,22,24,0.80)' : 'rgba(180,60,50,0.85)';
    c.lineWidth = 1.15;
    c.beginPath();
    c.moveTo(W * 0.08, H / 2); c.lineTo(W * 0.92, H / 2);
    c.moveTo(W / 2, H * 0.08); c.lineTo(W / 2, H * 0.92);
    c.stroke();
    // 中心小缺口（读数点）
    c.beginPath();
    c.arc(W / 2, H / 2, 2.6, 0, Math.PI * 2);
    c.fillStyle = aligned ? 'rgba(18,22,24,0.9)' : 'rgba(180,60,50,0.9)';
    c.fill();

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
