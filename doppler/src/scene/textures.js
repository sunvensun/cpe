/**
 * 多普勒效应实验 —— 程序化贴图（CanvasTexture，全部离线绘制，无外部图片）
 *
 *  · woodTexture()        木质实验台台面
 *  · panelTexture()       主机前面板丝印（标题、功能区边框、按键/BNC 标注，无品牌与型号）
 *  · transducerTexture()  超声换能器端面（金属网罩）
 *  · ribbedTexture()      电机外壳散热筋（vertical = true 时画竖向筋）
 *  · brushedTexture()     铝板拉丝
 */
import * as THREE from 'three';

const FONT = '"Microsoft YaHei", "Noto Sans SC", "PingFang SC", sans-serif';
const MONO = 'ui-monospace, Consolas, "JetBrains Mono", monospace';

function makeTex(cv, { repeat = null, aniso = 8 } = {}) {
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = aniso;
  if (repeat) {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeat[0], repeat[1]);
  }
  return tex;
}

function cv2(w, h) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  return [cv, cv.getContext('2d')];
}

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

function roundRect(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

// ═══════════════════════════════════════════ 木纹台面
export function woodTexture() {
  const [cv, c] = cv2(1024, 512);
  const R = rng(20261222);
  const g = c.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0, '#c08a52'); g.addColorStop(0.45, '#b57a42'); g.addColorStop(1, '#a56b36');
  c.fillStyle = g; c.fillRect(0, 0, 1024, 512);
  for (let i = 0; i < 14; i++) {
    const x = R() * 1024, y = R() * 512, r = 80 + R() * 210;
    const rg = c.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, `rgba(${200 + R() * 30},${135 + R() * 25},${70 + R() * 20},0.10)`);
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = rg; c.fillRect(x - r, y - r, r * 2, r * 2);
  }
  for (let i = 0; i < 190; i++) {
    const y0 = R() * 512;
    const amp = 2 + R() * 7, freq = 0.008 + R() * 0.02, ph = R() * 6.28;
    c.strokeStyle = `rgba(${62 + R() * 40},${32 + R() * 22},${10 + R() * 14},${0.05 + R() * 0.12})`;
    c.lineWidth = 0.6 + R() * 2.4;
    c.beginPath();
    for (let x = -10; x <= 1034; x += 14) {
      const y = y0 + Math.sin(x * freq + ph) * amp + Math.sin(x * freq * 2.7 + ph) * amp * 0.28;
      x === -10 ? c.moveTo(x, y) : c.lineTo(x, y);
    }
    c.stroke();
  }
  for (let k = 0; k < 4; k++) {
    const x = 120 + R() * 800, y = 60 + R() * 390;
    for (let r = 4; r < 26; r += 4) {
      c.strokeStyle = `rgba(66,36,12,${0.15 - r * 0.004})`;
      c.lineWidth = 1.4;
      c.beginPath(); c.ellipse(x, y, r * 1.7, r * 0.75, 0.1, 0, Math.PI * 2); c.stroke();
    }
  }
  // 细颗粒
  const img = c.getImageData(0, 0, 1024, 512);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (R() - 0.5) * 10;
    img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n;
  }
  c.putImageData(img, 0, 0);
  return makeTex(cv, { repeat: [1, 1] });
}

// ═══════════════════════════════════════════ 主机前面板丝印
// 面板局部坐标（m）：x ∈ [-0.165, 0.165]，y ∈ [0.011, 0.291]；画布 990×840（3000 px/m）
// 所有标注位置与 bench.js 中的按键 / BNC 实体一一对应。
export function panelTexture() {
  const W = 990, H = 840;
  const [cv, c] = cv2(W, H);
  const px = (x) => (x + 0.165) * 3000;
  const py = (y) => (0.291 - y) * 3000;

  // 底色：奶白面板，略带旧塑料的纵向渐变
  const g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#efede6'); g.addColorStop(0.55, '#e9e6dd'); g.addColorStop(1, '#e1ded4');
  c.fillStyle = g; c.fillRect(0, 0, W, H);
  // 极淡的细颗粒
  const R = rng(77);
  for (let i = 0; i < 9000; i++) {
    const x = R() * W, y = R() * H;
    c.fillStyle = `rgba(${R() > 0.5 ? 255 : 90},${R() > 0.5 ? 255 : 90},${R() > 0.5 ? 255 : 80},0.018)`;
    c.fillRect(x, y, 1.4, 1.4);
  }
  // 外框细线
  c.strokeStyle = 'rgba(120,116,106,0.42)';
  c.lineWidth = 2.4;
  roundRect(c, 12, 12, W - 24, H - 24, 16); c.stroke();

  // 标题行（不写厂家与型号）
  c.fillStyle = '#b23a2c';
  c.fillRect(px(-0.154), py(0.281) + 2, 7, 26);
  c.fillStyle = '#2c3238';
  c.font = `700 27px ${FONT}`;
  c.textAlign = 'left'; c.textBaseline = 'middle';
  c.fillText('反射式多普勒超声综合实验仪', px(-0.1435), py(0.2805));
  c.font = `600 17px ${MONO}`;
  c.fillStyle = 'rgba(90,98,106,0.82)';
  c.textAlign = 'right';
  c.fillText('40 kHz', px(0.152), py(0.2805));

  // 屏幕外框（凹陷）
  c.fillStyle = 'rgba(120,116,106,0.10)';
  roundRect(c, px(-0.096), py(0.279), 0.192 * 3000, 0.130 * 3000, 16); c.fill();
  c.strokeStyle = 'rgba(128,124,114,0.62)';
  c.lineWidth = 2.6;
  roundRect(c, px(-0.096), py(0.279), 0.192 * 3000, 0.130 * 3000, 16); c.stroke();

  // 按键区边框
  c.strokeStyle = 'rgba(132,128,118,0.55)';
  c.lineWidth = 2.6;
  roundRect(c, px(-0.150), py(0.149), 0.300 * 3000, 0.076 * 3000, 14); c.stroke();
  // 十字键的圆形装饰环（底板丝印，与照片一致）
  c.strokeStyle = 'rgba(120,124,128,0.45)';
  c.lineWidth = 2.2;
  c.beginPath();
  c.arc(px(0), py(0.110), 0.029 * 3000, 0, Math.PI * 2);
  c.stroke();

  // 按键文字
  c.fillStyle = '#343a40';
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.font = `700 22px ${FONT}`;
  c.fillText('复位', px(-0.112), py(0.127));
  c.fillText('返回', px(0.112), py(0.127));
  c.font = `700 15px ${FONT}`;
  c.fillText('OK', px(0), py(0.1232));

  // BNC 区边框
  c.strokeStyle = 'rgba(132,128,118,0.50)';
  c.lineWidth = 2.2;
  roundRect(c, px(-0.150), py(0.070), 0.300 * 3000, 0.046 * 3000, 10); c.stroke();

  // BNC 标注
  const bnc = [['发射', -0.106], ['接收', -0.036], ['频率', 0.036], ['参考', 0.106]];
  c.fillStyle = '#343a40';
  c.font = `700 21px ${FONT}`;
  for (const [label, x] of bnc) c.fillText(label, px(x), py(0.034));

  // 底部小字（去品牌）
  c.fillStyle = 'rgba(105,108,108,0.78)';
  c.font = `500 15px ${FONT}`;
  c.fillText('超声发射 · 接收 · 混频 · 频差计数', px(0), py(0.0185));

  return makeTex(cv, { aniso: 8 });
}

// ═══════════════════════════════════════════ 换能器端面（金属网）
export function transducerTexture() {
  const S = 256;
  const [cv, c] = cv2(S, S);
  const mid = S / 2;
  const g = c.createRadialGradient(mid, mid, 4, mid, mid, 118);
  g.addColorStop(0, '#7a6558'); g.addColorStop(0.32, '#3d302b'); g.addColorStop(0.72, '#1a1514'); g.addColorStop(1, '#0a0808');
  c.fillStyle = g; c.fillRect(0, 0, S, S);
  // 同心圆环（压电网罩）
  for (let r = 12; r < 118; r += 7.2) {
    c.strokeStyle = `rgba(190,150,130,${0.20 + 0.10 * Math.sin(r)})`;
    c.lineWidth = 1.4;
    c.beginPath(); c.arc(mid, mid, r, 0, Math.PI * 2); c.stroke();
  }
  // 放射状细丝
  for (let a = 0; a < 48; a++) {
    const th = (a / 48) * Math.PI * 2;
    c.strokeStyle = 'rgba(210,170,150,0.12)';
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(mid + Math.cos(th) * 10, mid + Math.sin(th) * 10);
    c.lineTo(mid + Math.cos(th) * 116, mid + Math.sin(th) * 116);
    c.stroke();
  }
  // 中心亮点（换能器晶片反光）
  const hg = c.createRadialGradient(mid, mid, 0, mid, mid, 22);
  hg.addColorStop(0, 'rgba(255,236,220,0.92)');
  hg.addColorStop(0.4, 'rgba(240,180,150,0.38)');
  hg.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = hg; c.beginPath(); c.arc(mid, mid, 22, 0, Math.PI * 2); c.fill();
  // 圆边暗角
  c.strokeStyle = 'rgba(0,0,0,0.55)'; c.lineWidth = 6;
  c.beginPath(); c.arc(mid, mid, 123, 0, Math.PI * 2); c.stroke();
  return makeTex(cv, { aniso: 4 });
}

// ═══════════════════════════════════════════ 电机散热筋（细密凸筋）
// vertical = false：横向筋（沿 u 方向延伸，v 方向重复）；true：竖向筋（沿 v 方向延伸，u 方向重复）
export function ribbedTexture(vertical = false) {
  const S = 128;
  const [cv, c] = cv2(S, S);
  for (let i = 0; i < 8; i++) {
    const p = i * 16;
    const g = vertical ? c.createLinearGradient(p, 0, p + 16, 0) : c.createLinearGradient(0, p, 0, p + 16);
    g.addColorStop(0.00, '#0c0e11');
    g.addColorStop(0.14, '#2c3137');
    g.addColorStop(0.44, '#21252a');
    g.addColorStop(0.84, '#15181b');
    g.addColorStop(1.00, '#090b0d');
    c.fillStyle = g;
    if (vertical) c.fillRect(p, 0, 16, S);
    else c.fillRect(0, p, S, 16);
  }
  return makeTex(cv, { repeat: [1, 1] });
}

// ═══════════════════════════════════════════ 铝板拉丝贴图（竖向细纹）
export function brushedTexture() {
  const S = 256;
  const [cv, c] = cv2(S, S);
  const g = c.createLinearGradient(0, 0, S, 0);
  g.addColorStop(0, '#cfd5da'); g.addColorStop(0.24, '#e6eaee'); g.addColorStop(0.5, '#d3d9de');
  g.addColorStop(0.76, '#eceff2'); g.addColorStop(1, '#c9d0d6');
  c.fillStyle = g; c.fillRect(0, 0, S, S);
  const R = rng(31);
  for (let i = 0; i < 420; i++) {
    const y = R() * S;
    c.strokeStyle = `rgba(${R() > 0.5 ? 255 : 90},${R() > 0.5 ? 255 : 100},${R() > 0.5 ? 255 : 110},${0.04 + R() * 0.06})`;
    c.lineWidth = 0.6 + R() * 1.4;
    c.beginPath(); c.moveTo(0, y); c.lineTo(S, y + (R() - 0.5) * 6); c.stroke();
  }
  return makeTex(cv, { aniso: 4 });
}
