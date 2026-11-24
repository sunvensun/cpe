/**
 * 仪器面板绘制（Canvas 2D）
 * ════════════════════════════════════════════════════════════════════════
 * 示波器屏幕在 ui/screen.js，这里放另外两块：
 *   drawGeneratorPanel  信号发生器（频率 / 幅度 / 波形 / 输出指示）
 *   drawCarriagePanel   S₂ 游标（主尺 + 鼓轮）的读数窗
 *
 * 读数一律**量化到仪器的实际分辨力**后再显示 —— 学生记的就是屏幕上这个数，
 * 页面里做比较、算误差也用这个数，两边不可能分叉。
 * ════════════════════════════════════════════════════════════════════════ */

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

export const GEN_CANVAS = { w: 800, h: 460 };
export const CARR_CANVAS = { w: 480, h: 230 };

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

/** 面板底：深色面板 + 一圈内描边，和电表项目的仪器是同一套观感 */
function panelBase(ctx, w, h, title, sub) {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, C.panelBg);
  g.addColorStop(1, C.panelBg2);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = 'rgba(53,214,255,0.16)';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, w - 4, h - 4);

  // 标题栏
  ctx.fillStyle = 'rgba(53,214,255,0.06)';
  ctx.fillRect(0, 0, w, 74);
  ctx.strokeStyle = 'rgba(53,214,255,0.20)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(0, 74); ctx.lineTo(w, 74); ctx.stroke();
  txt(ctx, title, 24, 38, { size: 30, color: C.txt, weight: 650 });
  if (sub) txt(ctx, sub, w - 24, 40, { size: 20, color: C.txtDim, align: 'right' });
}

/** 一段 LED 数码管风格的大数字（等宽 + 微微发光的底色块） */
function readout(ctx, s, x, y, w, h, {
  color = C.amber, size = 62, bg = C.dialBg,
} = {}) {
  ctx.save();
  ctx.fillStyle = bg;
  roundRect(ctx, x, y, w, h, 8);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,209,102,0.28)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
  // 淡淡的内发光
  const rg = ctx.createRadialGradient(x + w / 2, y + h / 2, 4, x + w / 2, y + h / 2, w * 0.62);
  rg.addColorStop(0, 'rgba(255,209,102,0.10)');
  rg.addColorStop(1, 'rgba(255,209,102,0)');
  ctx.save();
  roundRect(ctx, x, y, w, h, 8);
  ctx.clip();
  ctx.fillStyle = rg; ctx.fillRect(x, y, w, h);
  ctx.restore();

  txt(ctx, s, x + w / 2, y + h / 2 + 2, {
    size, color, align: 'center', mono: true, weight: 600,
  });
}

/** 正弦波形小图标 */
function waveIcon(ctx, x, y, w, h, color, phase = 0) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  const N = 60;
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const px = x + t * w;
    const py = y + h / 2 - (Math.sin(t * Math.PI * 2 * 1.5 + phase) * h) / 2 * 0.8;
    i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
  }
  ctx.stroke();
  ctx.restore();
}

// ═══════════════════════════════════════════ 信号发生器
/**
 * @param {object} s
 *   f      频率 / Hz（已量化到 10 Hz）
 *   amp    输出电压幅度 / V（峰峰）
 *   on     输出是否打开
 *   f0     换能器谐振频率 / Hz（用于给一个"谐振"提示灯，不是必须的）
 *   resp   当前频率处的换能器响应 0~1（画一根小柱条）
 */
export function drawGeneratorPanel(ctx, w, h, s = {}) {
  const { f = 40000, amp = 5, on = true, resp = 1 } = s;
  panelBase(ctx, w, h, '函数信号发生器', 'FG-40 型');

  // ── 左：波形选择
  const bx = 34, by = 108, bw = 250, bh = 104;
  ctx.save();
  ctx.fillStyle = C.dialBg;
  roundRect(ctx, bx, by, bw, bh, 8); ctx.fill();
  ctx.strokeStyle = 'rgba(53,214,255,0.35)'; ctx.lineWidth = 2.4; ctx.stroke();
  ctx.restore();
  waveIcon(ctx, bx + 26, by + 22, bw - 52, 60, C.cyan);
  txt(ctx, '正弦波 SIN', bx + bw / 2, by + bh + 26, { size: 22, color: C.cyan, align: 'center' });

  // ── 右：频率读数
  readout(ctx, (f / 1000).toFixed(2), w - 452, by - 6, 300, 92, { size: 58 });
  txt(ctx, '输出频率', w - 452 + 300, by - 22, { size: 20, color: C.txtDim, align: 'right' });
  txt(ctx, 'kHz', w - 24, by + 40, { size: 26, color: C.txtDim, align: 'right' });

  // ── 幅度
  txt(ctx, '输出幅度', 34, 292, { size: 21, color: C.txtDim });
  readout(ctx, amp.toFixed(1), 34, 312, 210, 82, { color: C.cyan, size: 50 });
  txt(ctx, 'Vpp', 262, 356, { size: 22, color: C.txtDim });

  // ── 谐振响应小柱条：调频时很直观（真机上就是靠示波器看幅度）
  const gx = 400, gy = 300, gw = 150, gh = 26;
  txt(ctx, '换能器谐振', gx, 292, { size: 19, color: C.txtDim });
  ctx.save();
  ctx.fillStyle = C.dialBg;
  roundRect(ctx, gx, gy, gw, gh, 6); ctx.fill();
  ctx.strokeStyle = 'rgba(53,214,255,0.25)'; ctx.lineWidth = 1.6; ctx.stroke();
  ctx.beginPath();
  roundRect(ctx, gx + 3, gy + 3, Math.max(0, (gw - 6) * Math.max(0, Math.min(1, resp))), gh - 6, 4);
  const rg = ctx.createLinearGradient(gx, 0, gx + gw, 0);
  rg.addColorStop(0, 'rgba(53,214,255,0.55)');
  rg.addColorStop(1, resp > 0.9 ? C.mint : C.cyan);
  ctx.fillStyle = rg; ctx.fill();
  ctx.restore();
  // 45° 斜线：谐振点的位置
  ctx.save();
  ctx.strokeStyle = 'rgba(83,255,196,0.6)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(gx + gw / 2, gy - 2); ctx.lineTo(gx + gw / 2, gy + gh + 2); ctx.stroke();
  ctx.restore();

  // ── 输出状态灯
  const lx = 596, ly = 316;
  ctx.save();
  ctx.shadowColor = on ? C.led : '#000';
  ctx.shadowBlur = on ? 18 : 0;
  ctx.fillStyle = on ? C.led : '#2c3a3f';
  ctx.beginPath(); ctx.arc(lx, ly, 14, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  txt(ctx, on ? 'OUTPUT ON' : 'OUTPUT OFF', lx + 28, ly,
    { size: 20, color: on ? C.led : C.txtDim });

  txt(ctx, '输出阻抗 50 Ω　·　幅度可调　·　带载指示', 34, h - 34, { size: 19, color: C.txtDim });
}

// ═══════════════════════════════════════════ S₂ 游标读数窗
/**
 * @param {object} s
 *   d       间距 / m
 *   mainMm  主尺整数读数 / mm
 *   drum    鼓轮分度（0~49.9）
 *   step    鼓轮最小分度 / mm（0.01）
 *   hold    是否"已锁定记录"高亮
 */
export function drawCarriagePanel(ctx, w, h, s = {}) {
  const { d = 0, drum = 0, step = 0.01, hold = false } = s;
  panelBase(ctx, w, h, 'S₂ 位置读数', hold ? '● 已记录' : '');

  const mm = d * 1e3;
  const mainMm = Math.floor(mm + 1e-9);
  readout(ctx, mm.toFixed(2), 30, 102, 300, 96, {
    color: hold ? C.mint : C.amber, size: 60,
  });
  txt(ctx, 'mm', w - 30, 152, { size: 28, color: C.txtDim, align: 'right' });

  txt(ctx, `主尺 ${mainMm} mm　+　鼓轮 ${drum.toFixed(1)} × ${step} mm`,
    30, 218, { size: 20, color: C.txtDim });
  return { mainMm };
}
