/**
 * 示波器屏幕绘制（Canvas 2D）
 * ════════════════════════════════════════════════════════════════════════
 * 两种显示方式，对应两个子实验：
 *
 *   Y–T 模式（驻波法）
 *     横轴时间、纵轴电压。CH1 显示信号发生器的驱动电压（幅度恒定），
 *     CH2 显示接收换能器 S2 的输出。移动 S2 时 CH2 的**幅度**起伏，
 *     极大值处即谐振点。屏幕上给 CH2 画一条零电平虚线与一个峰峰括号，
 *     让"幅度"这件事是读得出来的，而不是靠眼睛估。
 *
 *   X–Y 模式（相位法）
 *     X 接 CH1、Y 接 CH2，画李萨如图形。相位差 Δφ 由接收信号滞后
 *     传播时间 d/v 决定：Δφ ≡ 0 (mod 2π) 时是一条**正斜率直线**，
 *     Δφ ≡ π 时是**负斜率直线**，Δφ ≡ π/2 时是圆/正椭圆。
 *     d 每增加一个 λ，图形完全复原。
 *
 * 屏幕布局按真机来：10 格 × 8 格，一格 90 px，中心十字线，细刻度 0.2 格。
 * ════════════════════════════════════════════════════════════════════════ */

const TAU = Math.PI * 2;

const C = {
  bg0: '#050a0e',
  bg1: '#08131a',
  grid: 'rgba(53, 214, 255, 0.13)',
  grid5: 'rgba(53, 214, 255, 0.26)',
  axis: 'rgba(53, 214, 255, 0.42)',
  tick: 'rgba(53, 214, 255, 0.5)',
  ch1: '#35d6ff',
  ch2: '#ffd166',
  ghost: 'rgba(255, 209, 102, 0.20)',
  txt: '#a8c2d1',
  txtDim: '#5b7688',
  accent: '#53ffc4',
  rose: '#ff6b8a',
  halo: 'rgba(53,214,255,0.10)',
};

/** 屏幕画布尺寸：正好 10 格宽 × 8 格高，一格 90 px */
export const SCOPE_CANVAS = { w: 900, h: 720 };
export const SCOPE_DIV = { cols: 10, rows: 8, px: 90 };

// ═══════════════════════════════════════════ 网格
/**
 * 网格层缓存。
 * 网格要画径向渐变 + 近百条刻度，若每次刷新都重画，拖动滑杆时会明显掉帧。
 * 它只跟画布尺寸有关，于是渲染一次进离屏画布，之后每帧只做一次 drawImage。
 */
let _gridCache = null;
function gridLayer(w, h) {
  if (_gridCache && _gridCache.w === w && _gridCache.h === h) return _gridCache.cv;
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  paintGrid(cv.getContext('2d'), w, h);
  _gridCache = { w, h, cv };
  return cv;
}

function paintGrid(ctx, w, h) {
  const { cols, rows, px } = SCOPE_DIV;

  // 底色（中心略亮的荧光感）
  const g = ctx.createRadialGradient(w / 2, h / 2, 40, w / 2, h / 2, w * 0.62);
  g.addColorStop(0, '#0a1a22');
  g.addColorStop(1, C.bg0);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // 细刻度（每 0.2 格一小段，只画在中心十字线上）
  ctx.strokeStyle = C.tick;
  ctx.lineWidth = 1.4;
  const sub = px / 5;
  for (let i = 0; i <= cols * 5; i++) {
    const x = i * sub;
    const major = i % 5 === 0;
    const len = major ? px * 0.10 : (i % 5 === 0 ? px * 0.06 : px * 0.035);
    if (!major) continue;
    ctx.beginPath(); ctx.moveTo(x, h / 2 - len); ctx.lineTo(x, h / 2 + len); ctx.stroke();
  }
  for (let i = 0; i <= rows * 5; i++) {
    const y = i * sub;
    if (i % 5 !== 0) continue;
    const len = px * 0.10;
    ctx.beginPath(); ctx.moveTo(w / 2 - len, y); ctx.lineTo(w / 2 + len, y); ctx.stroke();
  }

  // 主网格
  ctx.lineWidth = 1;
  ctx.strokeStyle = C.grid;
  for (let i = 0; i <= cols; i++) {
    const x = i * px;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
  }
  for (let i = 0; i <= rows; i++) {
    const y = i * px;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }

  // 中心十字（更亮）
  ctx.strokeStyle = C.axis;
  ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(w / 2, 0); ctx.lineTo(w / 2, h); ctx.stroke();

  // 每 1 格的短刻度落在边框上，像真机的档位标记
  ctx.strokeStyle = C.grid5;
  ctx.lineWidth = 2;
  for (let i = 1; i < cols; i++) {
    const x = i * px;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 12); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x, h - 12); ctx.lineTo(x, h); ctx.stroke();
  }
  for (let i = 1; i < rows; i++) {
    const y = i * px;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(12, y); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(w - 12, y); ctx.lineTo(w, y); ctx.stroke();
  }

  // 边框
  ctx.strokeStyle = 'rgba(53,214,255,0.30)';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, w - 2, h - 2);
}

/** 铺底：优先用缓存，缓存不可用时（非浏览器环境）退回直接画 */
function drawGrid(ctx, w, h) {
  const layer = gridLayer(w, h);
  if (layer) ctx.drawImage(layer, 0, 0, w, h);
  else paintGrid(ctx, w, h);
}

// ═══════════════════════════════════════════ 文字小工具
function label(ctx, text, x, y, {
  size = 22, color = C.txt, weight = 600, align = 'left', baseline = 'middle',
  mono = false, halo = 0,
} = {}) {
  ctx.font = `${weight} ${size}px ${mono
    ? '"JetBrains Mono", Consolas, monospace'
    : '"Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif'}`;
  if (halo) {
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.lineWidth = halo; ctx.strokeStyle = C.bg0;
    ctx.strokeText(text, x, y);
  }
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.fillText(text, x, y);
}

/** 带辉光的曲线 */
function glowStroke(ctx, color, width, fn) {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.shadowColor = color;
  ctx.shadowBlur = 14;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  fn(ctx);
  ctx.stroke();
  ctx.restore();
}

// ═══════════════════════════════════════════ Y–T 双踪
/** 在屏幕内画一条正弦：amp 用"格"为单位（峰值），dphi 为相对相位（rad） */
function traceYT(ctx, w, h, { amp, dphi, cycles = 3, samples = 560 }) {
  const { px } = SCOPE_DIV;
  const y0 = h / 2;
  ctx.moveTo(0, y0 - amp * px * Math.cos(dphi));
  for (let i = 1; i <= samples; i++) {
    const t = i / samples;                       // 0 → 1 横向铺满
    const ph = TAU * cycles * (t - 0.5) - dphi;  // 中心处相位为 0
    ctx.lineTo(t * w, y0 - amp * px * Math.cos(ph));
  }
}

// ═══════════════════════════════════════════ 主入口
/**
 * 绘制示波器屏幕。
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w 画布宽（像素，通常 900）
 * @param {number} h 画布高（像素，通常 720）
 * @param {object} s 场景描述：
 *   mode      'yt' | 'xy'
 *   ch1       { amp:格数, dphi:rad, on:bool }   驱动信号
 *   ch2       { amp:格数, dphi:rad, on:bool }   接收信号
 *   cycles    Y–T 显示几个周期（默认 3）
 *   dphiDeg   相位差（角度，用于读数）
 *   shape     lissajousShape() 的返回值（X–Y 模式用）
 *   readout   { ch, value, unit, text, kind }   屏幕下方的测量读数
 *   settings  { ch1Vdiv, ch2Vdiv, timeDiv }     面板档位文字
 *   hint      右上角提示文字
 *   warn      是否用告警色（例如超出量程）
 */
export function drawScope(ctx, w, h, s = {}) {
  const {
    mode = 'yt',
    ch1 = { amp: 3.0, dphi: 0, on: true },
    ch2 = { amp: 2.0, dphi: 0, on: true },
    cycles = 3,
    dphiDeg = 0,
    shape = null,
    readout = null,
    settings = {},
    hint = '',
    warn = false,
  } = s;

  drawGrid(ctx, w, h);

  if (mode === 'yt') {
    // ── CH2 的零电平线与峰峰括号：让"幅度"看得见
    if (ch2.on && ch2.amp > 0.001) {
      ctx.save();
      ctx.setLineDash([10, 8]);
      ctx.strokeStyle = 'rgba(255,209,102,0.30)';
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
      ctx.restore();
    }

    if (ch1.on) glowStroke(ctx, C.ch1, 3.4, (c) => traceYT(c, w, h, { amp: ch1.amp, dphi: ch1.dphi, cycles }));
    if (ch2.on) glowStroke(ctx, C.ch2, 3.6, (c) => traceYT(c, w, h, { amp: ch2.amp, dphi: ch2.dphi, cycles }));

    // 峰峰括号（画在左侧，纵向跨越 ±amp）
    if (ch2.on && ch2.amp > 0.02) {
      const { px } = SCOPE_DIV;
      const x = 26;
      const yA = h / 2 - ch2.amp * px;
      const yB = h / 2 + ch2.amp * px;
      ctx.save();
      ctx.strokeStyle = C.ch2;
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, yA); ctx.lineTo(x + 16, yA);
      ctx.moveTo(x, yB); ctx.lineTo(x + 16, yB);
      ctx.moveTo(x + 8, yA); ctx.lineTo(x + 8, yB);
      ctx.stroke();
      ctx.restore();
      label(ctx, 'Up-p', x + 24, (yA + yB) / 2 - 14, { size: 17, color: C.ch2, mono: true, halo: 5 });
      label(ctx, `${(ch2.amp * 2).toFixed(2)} div`, x + 24, (yA + yB) / 2 + 10, { size: 17, color: C.ch2, mono: true, halo: 5 });
    }
  } else {
    // ── X–Y：李萨如图形
    const ax = (ch1.amp || 3.2);
    const ay = (ch2.amp || 3.2);
    const dphi = ch2.dphi || 0;
    const N = 720;

    // 参考方框 + 两条对角线。
    // Δφ = 0 与 Δφ = π 都让图形退化成直线，斜率正好相反 —— 相位法记录的就是
    // 这两族直线的位置（交替出现，间距 λ/2），所以两条对角线都画出来：
    // 哪一条亮，就说明"当前这条直线该是这个方向"。
    ctx.save();
    ctx.strokeStyle = 'rgba(53,214,255,0.16)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([8, 8]);
    // 方框取 3.5 div（屏幕半高是 4 div），两条对角线正好落在框内，
    // 不会被屏幕边缘切掉；轨迹的最大半幅 3.4 div 也刚好贴着框。
    const bx = 3.5 * SCOPE_DIV.px, by = 3.5 * SCOPE_DIV.px;
    ctx.beginPath(); ctx.rect(w / 2 - bx, h / 2 - by, bx * 2, by * 2); ctx.stroke();
    const isLine = !!(shape && shape.kind === 'line');
    const onPos = isLine && shape.slope > 0;
    const onNeg = isLine && shape.slope < 0;
    ctx.setLineDash([]);
    ctx.strokeStyle = `rgba(53,214,255,${onPos ? 0.5 : 0.17})`;
    ctx.lineWidth = onPos ? 2.6 : 1.4;
    ctx.beginPath();
    ctx.moveTo(w / 2 - bx, h / 2 + by); ctx.lineTo(w / 2 + bx, h / 2 - by);
    ctx.stroke();
    ctx.strokeStyle = `rgba(255,209,102,${onNeg ? 0.5 : 0.17})`;
    ctx.lineWidth = onNeg ? 2.6 : 1.4;
    ctx.beginPath();
    ctx.moveTo(w / 2 - bx, h / 2 - by); ctx.lineTo(w / 2 + bx, h / 2 + by);
    ctx.stroke();
    ctx.restore();

    // 椭圆轨迹
    glowStroke(ctx, C.accent, 3.4, (c) => {
      for (let i = 0; i <= N; i++) {
        const th = (i / N) * TAU;
        const x = ax * SCOPE_DIV.px * Math.cos(th);
        const y = ay * SCOPE_DIV.px * Math.cos(th - dphi);
        const pxX = w / 2 + x;
        const pxY = h / 2 - y;
        i === 0 ? c.moveTo(pxX, pxY) : c.lineTo(pxX, pxY);
      }
    });

    // 两个通道的"投影"参考线：X 轴上的 CH1 幅度、Y 轴上的 CH2 幅度
    ctx.save();
    ctx.strokeStyle = 'rgba(53,214,255,0.5)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(w / 2 - ax * SCOPE_DIV.px, h / 2); ctx.lineTo(w / 2 + ax * SCOPE_DIV.px, h / 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,209,102,0.5)';
    ctx.beginPath();
    ctx.moveTo(w / 2, h / 2 - ay * SCOPE_DIV.px); ctx.lineTo(w / 2, h / 2 + ay * SCOPE_DIV.px);
    ctx.stroke();
    ctx.restore();

    // 轴标
    label(ctx, 'X (CH1)', w - 18, h / 2 + 24, { size: 18, color: 'rgba(53,214,255,0.7)', align: 'right', mono: true });
    label(ctx, 'Y (CH2)', w / 2 + 14, 24, { size: 18, color: 'rgba(255,209,102,0.7)', mono: true });
  }

  // ── 左下角：档位与模式
  label(ctx, mode === 'yt' ? 'CH1 5.00 V/div' : 'X–Y 模式', 22, h - 46,
    { size: 19, color: 'rgba(53,214,255,0.72)', mono: true });
  if (mode === 'yt') {
    label(ctx, `CH2 ${settings.ch2Vdiv || '1.00 V/div'}`, 22, h - 20,
      { size: 19, color: 'rgba(255,209,102,0.72)', mono: true });
    label(ctx, `M ${settings.timeDiv || '10.0 μs/div'}`, w - 22, h - 20,
      { size: 19, color: C.txtDim, align: 'right', mono: true });
  } else {
    label(ctx, `Δφ = ${dphiDeg.toFixed(1)}°`, 22, h - 20,
      { size: 19, color: 'rgba(83,255,196,0.8)', mono: true });
    if (shape) {
      const name = shape.kind === 'line'
        ? (shape.slope > 0 ? '直线 · 右倾' : '直线 · 左倾')
        : shape.kind === 'circle' ? '圆' : '椭圆';
      label(ctx, name, w - 22, h - 20, { size: 19, color: C.txtDim, align: 'right', mono: false });
    }
  }

  // ── 右上角提示
  if (hint) {
    label(ctx, hint, w - 20, 26, {
      size: 20, color: warn ? C.rose : C.txtDim, align: 'right',
    });
  }

  // ── 读数框（屏幕中上部，像真机的自动测量结果）
  if (readout) {
    const bw = 340, bh = 74;
    const bx = w - bw - 16, by = 16;
    ctx.save();
    ctx.fillStyle = 'rgba(6,16,22,0.86)';
    ctx.strokeStyle = 'rgba(53,214,255,0.28)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(bx, by, bw, bh, 8);
    else ctx.rect(bx, by, bw, bh);
    ctx.fill(); ctx.stroke();
    ctx.restore();
    label(ctx, readout.ch || 'CH2', bx + 14, by + 24,
      { size: 18, color: C.ch2, mono: true });
    label(ctx, readout.text || '', bx + bw - 14, by + 26,
      { size: 30, color: readout.kind === 'peak' ? C.accent : C.txt, align: 'right', mono: true });
    label(ctx, readout.note || '', bx + 14, by + 54, { size: 16, color: C.txtDim, mono: false });
  }

  // ── 中上角：扫描/触发指示（装饰，让它像真机）
  ctx.save();
  ctx.fillStyle = 'rgba(53,214,255,0.55)';
  ctx.beginPath(); ctx.arc(w / 2, 22, 5, 0, TAU); ctx.fill();
  ctx.restore();
  label(ctx, 'RUN', w / 2 + 14, 22, { size: 16, color: C.txtDim, mono: true });
}

/**
 * 扫频找谐振时用的专用屏：Y–T 显示接收波形，右侧叠一条幅频曲线。
 * 这是真机上"一边调频一边看幅度"的等价做法。
 * @param {object} s { amp, sweep: {f0,f1,a0,a1}, fNow, f0, q }
 */
export function drawScopeSweep(ctx, w, h, s = {}) {
  const { amp = 0, fNow = 40000, fFrom = 36000, fTo = 44000, curve = [], peakF = null } = s;
  drawGrid(ctx, w, h);

  // ── 左侧 2/3 画接收波形
  if (amp > 0.001) {
    glowStroke(ctx, C.ch2, 3.6, (c) => traceYT(c, w, h, { amp: Math.max(0.05, amp * 3.2), dphi: 0, cycles: 3 }));
  } else {
    label(ctx, '无信号', w / 2, h / 2, { size: 34, color: 'rgba(255,209,102,0.35)', align: 'center' });
  }

  // ── 右侧叠一条幅频特性曲线（横轴 36~44 kHz）
  const padR = 30, boxW = 300, boxX = w - boxW - padR, boxY = h - 250, boxH = 170;
  ctx.save();
  ctx.fillStyle = 'rgba(6,16,22,0.80)';
  ctx.strokeStyle = 'rgba(53,214,255,0.22)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(boxX, boxY, boxW, boxH, 6);
  else ctx.rect(boxX, boxY, boxW, boxH);
  ctx.fill(); ctx.stroke();
  ctx.restore();

  const X = (f) => boxX + 12 + ((f - fFrom) / (fTo - fFrom)) * (boxW - 24);
  const Y = (a) => boxY + boxH - 26 - a * (boxH - 48);

  ctx.save();
  ctx.strokeStyle = C.grid;
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = boxY + 22 + (i / 4) * (boxH - 48);
    ctx.beginPath(); ctx.moveTo(boxX + 12, y); ctx.lineTo(boxX + boxW - 12, y); ctx.stroke();
  }
  ctx.restore();

  if (curve.length > 1) {
    ctx.save();
    ctx.strokeStyle = C.cyan;
    ctx.lineWidth = 2;
    ctx.beginPath();
    curve.forEach((p, i) => (i === 0 ? ctx.moveTo(X(p.f), Y(p.a)) : ctx.lineTo(X(p.f), Y(p.a))));
    ctx.stroke();
    ctx.restore();
  }
  if (peakF != null) {
    ctx.save();
    ctx.setLineDash([6, 5]);
    ctx.strokeStyle = C.accent;
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(X(peakF), boxY + 12); ctx.lineTo(X(peakF), boxY + boxH - 20); ctx.stroke();
    ctx.restore();
    label(ctx, `f₀ = ${(peakF / 1000).toFixed(2)} kHz`, X(peakF) + 8, boxY + 20,
      { size: 17, color: C.accent, mono: true, halo: 5 });
  }
  label(ctx, '幅度 – 频率 特性', boxX + 12, boxY - 14, { size: 17, color: C.txtDim });

  // 当前频率的竖线
  ctx.save();
  ctx.strokeStyle = C.ch2;
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(X(fNow), boxY + 12); ctx.lineTo(X(fNow), boxY + boxH - 20); ctx.stroke();
  ctx.restore();

  label(ctx, 'CH2 5.00 V/div', 22, h - 20, { size: 19, color: 'rgba(255,209,102,0.72)', mono: true });
  label(ctx, `f = ${(fNow / 1000).toFixed(2)} kHz`, w - 22, h - 20, { size: 19, color: C.txtDim, align: 'right', mono: true });
}
