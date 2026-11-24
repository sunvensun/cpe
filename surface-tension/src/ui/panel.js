/**
 * 仪器面板绘制（Canvas 2D）
 * ════════════════════════════════════════════════════════════════════════
 * 台面上只剩**一块**面板（力敏传感器显示仪，平铺在箱体顶面）：
 *   drawSensorPanel  输出 U / mV、量程、标称灵敏度
 * 温度不另设仪器：水温和室温一致，由左栏「室温」设定，读数直接显示在左栏与 HUD 上。
 *
 * 读数一律**量化过的**：显示仪分辨力 0.01 mV，屏上只出现 0.01 mV 的整数倍，
 * 页面里做拟合、算 α 也全部用这个数（见 core/tension.js 的 displayedU）。
 *
 * 排版三条硬规矩（踩过坑）：
 *   ① 旋钮的标签放在**刻度环上方**，放下方会被画布底边裁掉；
 *   ② 底栏信息**一行一件事**，绝不把长文案一个左对齐一个右对齐挤在同一 y 上；
 *   ③ 面板逻辑尺寸 800×500，所有 y 都要留够下边距。
 * ════════════════════════════════════════════════════════════════════════
 */

const C = {
  panelBg: '#111c25',
  panelBg2: '#0b141b',
  txt: '#e6f2f8',
  txtDim: '#6b8899',
  cyan: '#35d6ff',
  amber: '#ffd166',
  mint: '#53ffc4',
  rose: '#ff6b8a',
  lead: '#7fd4c0',
  led: '#4fe08a',
  dialBg: '#0a1218',
};

export const SNR_CANVAS = { w: 800, h: 500 };

/** 顶面旋钮的安装位（画布像素坐标）；3D 场景用 _panelPos() 摆到同一位置 */
export const SNR_KNOB = { px: 662, py: 388, r: 64 };

function txt(ctx, s, x, y, {
  size = 22, color = C.txt, align = 'left', baseline = 'middle', weight = 600, mono = false,
} = {}) {
  ctx.font = `${weight} ${size}px ${mono
    ? '"JetBrains Mono", Consolas, monospace'
    : '"Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif'}`;
  ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = baseline;
  ctx.fillText(s, x, y);
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) { ctx.roundRect(x, y, w, h, r); return; }
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x + w, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** 面板底：深色面板 + 一圈内描边，与系列其他实验同一套观感 */
function panelBase(ctx, w, h, title, sub) {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, C.panelBg);
  g.addColorStop(1, C.panelBg2);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = 'rgba(53,214,255,0.16)';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, w - 4, h - 4);

  ctx.fillStyle = 'rgba(53,214,255,0.06)';
  ctx.fillRect(0, 0, w, 78);
  ctx.strokeStyle = 'rgba(53,214,255,0.20)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(0, 78); ctx.lineTo(w, 78); ctx.stroke();
  txt(ctx, title, 26, 40, { size: 31, color: C.txt, weight: 650 });
  if (sub) txt(ctx, sub, w - 26, 42, { size: 20, color: C.txtDim, align: 'right' });
}

/** 一段 LED 数码管风格的大数字 */
function readout(ctx, s, x, y, w, h, { color = C.amber, size = 62, unit = '' } = {}) {
  ctx.save();
  ctx.fillStyle = C.dialBg;
  roundRect(ctx, x, y, w, h, 8);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,209,102,0.28)';
  ctx.lineWidth = 2;
  ctx.stroke();
  const rg = ctx.createRadialGradient(x + w / 2, y + h / 2, 4, x + w / 2, y + h / 2, w * 0.62);
  rg.addColorStop(0, 'rgba(255,209,102,0.10)');
  rg.addColorStop(1, 'rgba(255,209,102,0)');
  ctx.save();
  roundRect(ctx, x, y, w, h, 8);
  ctx.clip();
  ctx.fillStyle = rg; ctx.fillRect(x, y, w, h);
  ctx.restore();
  ctx.restore();
  txt(ctx, s, x + w / 2 - (unit ? 26 : 0), y + h / 2 + 2, {
    size, color, align: 'center', mono: true, weight: 600,
  });
  if (unit) txt(ctx, unit, x + w - 16, y + h - 18, { size: 20, color: C.txtDim, align: 'right' });
}

/** 旋钮安装位：一个暗色圆孔 + 一圈刻度；标签放**刻度环上方** */
function knobSeat(ctx, { px, py, r }, label) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(px, py, r * 1.30, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(53,214,255,0.05)';
  ctx.fill();
  for (let i = 0; i <= 10; i++) {
    const a = -Math.PI * 0.75 + (i / 10) * Math.PI * 1.5;
    const r0 = r * 1.12, r1 = r * 1.30;
    ctx.strokeStyle = i % 5 === 0 ? 'rgba(53,214,255,0.75)' : 'rgba(53,214,255,0.32)';
    ctx.lineWidth = i % 5 === 0 ? 3 : 2;
    ctx.beginPath();
    ctx.moveTo(px + Math.cos(a) * r0, py + Math.sin(a) * r0);
    ctx.lineTo(px + Math.cos(a) * r1, py + Math.sin(a) * r1);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(px, py, r, 0, Math.PI * 2);
  ctx.fillStyle = '#0e181f';
  ctx.fill();
  ctx.strokeStyle = 'rgba(53,214,255,0.30)';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.restore();
  if (label) txt(ctx, label, px, py - r * 1.30 - 18, { size: 19, color: C.txtDim, align: 'center' });
}

// ═══════════════════════════════════════════ 力敏传感器显示仪
/**
 * @param {object} s
 *   U       传感器输出 / mV（已量化到 0.01 mV）
 *   mode    'calib'（砝码定标）| 'pull'（拉脱法）
 *   k      当前采用的灵敏度 / (mV/g)
 *   kFrom   'calib' | 'nominal'
 *   hold    刚记录
 *   over    超量程
 */
export function drawSensorPanel(ctx, w, h, s = {}) {
  const { U = 0, mode = 'calib', k = 1.9, kFrom = 'nominal', hold = false, over = false } = s;
  panelBase(ctx, w, h, '力敏传感器显示仪', 'FS-2A 型');

  readout(ctx, U.toFixed(2), 34, 108, 430, 122, {
    color: over ? C.rose : (hold ? C.mint : C.amber), size: 78, unit: 'mV',
  });
  txt(ctx, '传感器输出 U', 34, 254, { size: 20, color: C.txtDim });

  // ── 左列：一行一件事，竖排
  txt(ctx, '调零：空砝码盘已置零 ✓ 0.00 mV', 34, 292, { size: 20, color: C.lead });
  txt(ctx, '量程 0 ~ 20.00 mV · 分辨力 0.01 mV', 34, 326, { size: 20, color: C.txtDim });
  txt(ctx, '铭牌灵敏度 k₀ = 1.900 mV/g（±2 %，须自行定标）', 34, 360, { size: 20, color: C.txtDim });
  txt(ctx,
    `当前换算灵敏度 k = ${k.toFixed(4)} mV/g（${kFrom === 'calib' ? '来自实验 01 定标' : '铭牌标称值，未定标'}）`,
    34, 394, { size: 20, color: kFrom === 'calib' ? C.mint : C.amber });
  txt(ctx, mode === 'calib'
    ? '模式：砝码定标 · 逐片加载 0.50 ~ 5.00 g'
    : '模式：拉脱法 · 环重 U₁ 与峰值 U_max 两次读数',
  34, 430, { size: 19, color: 'rgba(53,214,255,0.78)' });
  txt(ctx, '⚠ 读数已按 0.01 mV 量化 · 数据/拟合/比对一律用它', 34, h - 20,
    { size: 17, color: C.txtDim });

  knobSeat(ctx, SNR_KNOB, '调零 / 量程选择');
}
