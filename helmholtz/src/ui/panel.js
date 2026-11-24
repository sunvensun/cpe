/**
 * 仪器面板绘制（Canvas 2D）
 * ════════════════════════════════════════════════════════════════════════
 * 两块面板，都平铺在仪器箱体的顶面上：
 *   drawSourcePanel  直流恒流源（电流设定值 / 输出指示 / 负载说明）
 *   drawMeterPanel   数字特斯拉计（磁感应强度读数 / 探头位置）
 *
 * 读数是**量化过的**：特斯拉计分辨力 1 μT，屏上只出现 0.0001 mT 的整数倍，
 * 页面里做拟合、算误差也一律用这个数（见 core/magnet.js 的 displayedB）。
 * ════════════════════════════════════════════════════════════════════════
 */

const C = {
  panelBg: '#111c25',
  panelBg2: '#0b141b',
  caseEdge: '#243541',
  txt: '#e6f2f8',
  txtDim: '#6b8899',
  cyan: '#35d6ff',
  amber: '#ffd166',
  mint: '#53ffc4',
  rose: '#ff6b8a',
  led: '#4fe08a',
  dialBg: '#0a1218',
};

export const SRC_CANVAS = { w: 800, h: 500 };
export const MTR_CANVAS = { w: 800, h: 505 };

/**
 * 顶面旋钮的安装位（画布像素坐标）。
 * 3D 场景里的旋钮网格就用 `_panelPos(panel, px, py)` 摆到这些位置上 ——
 * 于是"画布上留的孔"和"真实立在那儿的旋钮"必然是同一个位置。
 */
export const SRC_KNOB = { px: 669, py: 391, r: 67 };
export const MTR_KNOB = { px: 666, py: 421, r: 63 };

function txt(ctx, s, x, y, {
  size = 22, color = C.txt, align = 'left', baseline = 'middle', weight = 600, mono = false, halo = 0,
} = {}) {
  ctx.font = `${weight} ${size}px ${mono
    ? '"JetBrains Mono", Consolas, monospace'
    : '"Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif'}`;
  if (halo) {
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.lineWidth = halo; ctx.strokeStyle = C.panelBg;
    ctx.strokeText(s, x, y);
  }
  ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = baseline;
  ctx.fillText(s, x, y);
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) { ctx.roundRect(x, y, w, h, r); return; }
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** 面板底：深色面板 + 一圈内描边，与另外几个实验的仪器同一套观感 */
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

/** 旋钮安装位：一个暗色圆孔 + 一圈刻度 */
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
  // 标签放在**刻度环上方**：放在下方会被画布底边裁掉（h 只有 500/505，
  // py + r*1.30 + 26 早就越界了），而且还会撞上底部的说明文字。
  if (label) txt(ctx, label, px, py - r * 1.30 - 18, { size: 19, color: C.txtDim, align: 'center' });
}

// ═══════════════════════════════════════════ 直流恒流源
/**
 * @param {object} s
 *   I    设定电流 / A
 *   on   输出是否打开
 */
export function drawSourcePanel(ctx, w, h, s = {}) {
  const { I = 0, on = true, wiring = 'helmholtz' } = s;
  panelBase(ctx, w, h, '直流恒流源', 'HS-500 型');

  // ── 电流大字（mA，1 位小数）
  readout(ctx, (I * 1e3).toFixed(1), 34, 112, 420, 118, { size: 74, unit: 'mA' });
  txt(ctx, '输出电流设定', 34, 254, { size: 20, color: C.txtDim });

  // ── 负载：接成什么样，面板上就写什么样（换接线时这块字会跟着变）
  const single = wiring === 'left' || wiring === 'right';
  txt(ctx, single
    ? `负载：单线圈（仅线圈 ${wiring === 'left' ? 1 : 2} 接入）`
    : '负载：亥姆霍兹线圈 ×2 串联',
  34, 300, { size: 21, color: single ? C.amber : C.txtDim });
  txt(ctx, single
    ? '500 匝 / 半径 100 mm · 中心场 ≈ 对的一半'
    : '500 匝 / 半径 100 mm / 间距 = R',
  34, 336, { size: 21, color: C.txtDim });

  // ── 输出指示
  const lx = 60, ly = 420;
  ctx.save();
  ctx.shadowColor = on ? C.led : '#000';
  ctx.shadowBlur = on ? 20 : 0;
  ctx.fillStyle = on ? C.led : '#2c3a3f';
  ctx.beginPath(); ctx.arc(lx, ly, 15, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  txt(ctx, on ? 'OUTPUT ON' : 'OUTPUT OFF', lx + 30, ly,
    { size: 22, color: on ? C.led : C.txtDim });

  // ── 恒流精度说明
  txt(ctx, '恒流精度 0.5 %　·　输出 0 ~ 500 mA 连续可调', 34, h - 26, { size: 19, color: C.txtDim });

  knobSeat(ctx, SRC_KNOB, '电流调节');
}

// ═══════════════════════════════════════════ 数字特斯拉计
/**
 * @param {object} s
 *   B     磁感应强度 / T（已量化到 1 μT）
 *   x     探头位置 / m
 *   hold  是否刚记录 / 保持
 *   mode  'bi' | 'bx'
 */
export function drawMeterPanel(ctx, w, h, s = {}) {
  const { B = 0, x = 0, hold = false, mode = 'bi', wiring = 'helmholtz' } = s;
  panelBase(ctx, w, h, '数字特斯拉计', hold ? '● 已记录' : 'TM-2A 型');

  // ── 磁场大字（mT，4 位小数 = 0.1 μT）
  readout(ctx, (B * 1e3).toFixed(4), 32, 104, 500, 132, {
    color: hold ? C.mint : C.amber, size: 84, unit: 'mT',
  });
  txt(ctx, '磁感应强度 B', 32, 256, { size: 21, color: C.txtDim });

  // ── 探头位置（网格板刻度读数）
  readout(ctx, (x * 1e3).toFixed(1), 32, 292, 330, 88, { color: C.cyan, size: 62, unit: 'mm' });
  txt(ctx, '探头位置 x（几何中心为零点）', 32, 400, { size: 20, color: C.txtDim });

  // ── 输入 / 量程 / 分辨力 / 模式：三行左对齐竖排
  //    （曾经把"量程"和"模式"挤在同一行、一个左对齐一个右对齐，长文案必然糊在一起）
  txt(ctx, 'INPUT 霍尔探头 ✓ 已连接', 32, 428, { size: 20, color: C.lead });
  txt(ctx, '量程 0 ~ 3 mT · 分辨力 1 μT', 32, 456, { size: 20, color: C.txtDim });
  const single = wiring === 'left' || wiring === 'right';
  txt(ctx, mode === 'bi'
    ? `模式：测${single ? '线圈' : '几何'}中心场 · 改变电流`
    : `模式：测轴线分布 · 移动探头（${single ? '单线圈' : '串联'}）`,
  32, 484, { size: 19, color: 'rgba(53,214,255,0.72)' });

  knobSeat(ctx, MTR_KNOB, '量程选择');
}
