/**
 * 太阳能电池特性实验 —— 程序化贴图（CanvasTexture）
 * 面板丝印、数码屏、刻度尺、木纹、遮光罩、电池片、光源反光碗等全部离线绘制。
 */
import * as THREE from 'three';

const FONT = '"Microsoft YaHei", "Noto Sans SC", "PingFang SC", sans-serif';
const MONO = 'ui-monospace, Consolas, "JetBrains Mono", monospace';

function makeTex(cv, { srgb = true, repeat = null, aniso = 8 } = {}) {
  const tex = new THREE.CanvasTexture(cv);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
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
  const R = rng(20261214);
  const g = c.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0, '#b97c46'); g.addColorStop(0.45, '#ae7038'); g.addColorStop(1, '#9f6230');
  c.fillStyle = g; c.fillRect(0, 0, 1024, 512);
  // 暖色晒斑
  for (let i = 0; i < 16; i++) {
    const x = R() * 1024, y = R() * 512, r = 80 + R() * 220;
    const rg = c.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, `rgba(${190 + R() * 30},${120 + R() * 30},${60 + R() * 20},0.10)`);
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = rg; c.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // 木纹：沿长边（x）的波浪线
  for (let i = 0; i < 170; i++) {
    const y0 = R() * 512;
    const amp = 2 + R() * 7, freq = 0.008 + R() * 0.02, ph = R() * 6.28;
    c.strokeStyle = `rgba(${55 + R() * 45},${28 + R() * 22},${8 + R() * 14},${0.05 + R() * 0.13})`;
    c.lineWidth = 0.6 + R() * 2.6;
    c.beginPath();
    for (let x = -10; x <= 1034; x += 14) {
      const y = y0 + Math.sin(x * freq + ph) * amp + Math.sin(x * freq * 2.7 + ph) * amp * 0.28;
      x === -10 ? c.moveTo(x, y) : c.lineTo(x, y);
    }
    c.stroke();
  }
  // 木节
  for (let k = 0; k < 4; k++) {
    const x = 120 + R() * 800, y = 60 + R() * 390;
    for (let r = 4; r < 26; r += 4) {
      c.strokeStyle = `rgba(62,34,12,${0.16 - r * 0.004})`;
      c.lineWidth = 1.4;
      c.beginPath(); c.ellipse(x, y, r * 1.7, r * 0.75, 0.1, 0, Math.PI * 2); c.stroke();
    }
    c.fillStyle = 'rgba(60,32,10,0.28)';
    c.beginPath(); c.ellipse(x, y, 5, 3, 0.1, 0, Math.PI * 2); c.fill();
  }
  // 细颗粒
  const img = c.getImageData(0, 0, 1024, 512);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (R() - 0.5) * 12;
    img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n;
  }
  c.putImageData(img, 0, 0);
  return makeTex(cv, { repeat: [1.0, 1.0] });
}

// ═══════════════════════════════════════════ 光具座刻度尺（0~100 cm，毫米刻线）
export function rulerTexture() {
  const [cv, c] = cv2(2048, 76);
  c.fillStyle = '#171b1f'; c.fillRect(0, 0, 2048, 76);
  const x0 = 26, x1 = 2022;
  c.strokeStyle = 'rgba(232,236,232,0.30)'; c.lineWidth = 1.5;
  c.beginPath(); c.moveTo(x0, 71); c.lineTo(x1, 71); c.stroke();
  for (let mm = 0; mm <= 1000; mm++) {
    const x = x0 + (mm / 1000) * (x1 - x0);
    const major = mm % 10 === 0, mid = mm % 5 === 0;
    const len = major ? 30 : mid ? 21 : 9;
    c.strokeStyle = major ? '#f4f2e8' : mid ? 'rgba(232,236,232,0.80)' : 'rgba(232,236,232,0.40)';
    c.lineWidth = major ? 2.2 : mid ? 1.6 : 1;
    c.beginPath(); c.moveTo(x, 71); c.lineTo(x, 71 - len); c.stroke();
    if (major) {
      const cm = mm / 10;
      // 整十写全（0,10,20…100），其余厘米只写个位（1…9），与实物丝印一致
      const label = cm % 10 === 0 ? String(cm) : String(cm % 10);
      c.fillStyle = '#f2f0e6';
      c.font = `700 19px ${MONO}`;
      c.textAlign = 'center'; c.textBaseline = 'top';
      c.fillText(label, cm % 10 === 0 ? x : x + 1, 4);
    }
  }
  return makeTex(cv);
}

// ═══════════════════════════════════════════ ZKY 椭圆标贴（光源底座前缘）
export function zkyBadgeTexture() {
  const [cv, c] = cv2(320, 88);
  c.clearRect(0, 0, 320, 88);
  roundRect(c, 6, 14, 308, 60, 30); c.fillStyle = '#1d2b45'; c.fill();
  roundRect(c, 6, 14, 308, 60, 30); c.strokeStyle = 'rgba(240,244,246,0.92)'; c.lineWidth = 4; c.stroke();
  c.fillStyle = '#f3f6f8'; c.textBaseline = 'middle'; c.textAlign = 'center';
  c.font = `800 34px ${MONO}`; c.fillText('ZKY', 96, 46);
  c.font = `700 26px ${FONT}`; c.fillText('世纪中科', 216, 46);
  return makeTex(cv);
}

// ═══════════════════════════════════════════ 导轨品牌丝印
export function railBrandTexture() {
  const [cv, c] = cv2(768, 72);
  c.clearRect(0, 0, 768, 72);
  c.fillStyle = 'rgba(233,238,235,0.9)';
  c.font = `700 28px ${FONT}`;
  c.textAlign = 'left'; c.textBaseline = 'middle';
  c.fillText('ZKY 世纪中科', 10, 34);
  c.font = `500 23px ${FONT}`;
  c.fillStyle = 'rgba(220,228,226,0.82)';
  c.fillText('太阳能电池特性实验仪导轨', 238, 35);
  c.strokeStyle = 'rgba(230,235,232,0.35)'; c.lineWidth = 2;
  c.beginPath(); c.moveTo(10, 60); c.lineTo(752, 60); c.stroke();
  return makeTex(cv);
}

// ═══════════════════════════════════════════ 卤钨灯反光碗
export function reflectorTexture() {
  const [cv, c] = cv2(512, 512);
  c.fillStyle = '#0d1011'; c.fillRect(0, 0, 512, 512);
  const R = rng(77);
  // 反光碗底色：中心暖白，边缘银灰
  const g = c.createRadialGradient(256, 248, 10, 256, 248, 300);
  g.addColorStop(0, '#fff6d2'); g.addColorStop(0.20, '#f1e3a8');
  g.addColorStop(0.52, '#d2c9aa'); g.addColorStop(0.82, '#9d9e97'); g.addColorStop(1, '#5e676a');
  c.fillStyle = g; c.fillRect(18, 18, 476, 476);
  // 压花小棱面（菱形网格）
  c.save();
  c.beginPath(); c.rect(18, 18, 476, 476); c.clip();
  c.lineWidth = 2;
  for (let k = -520; k < 560; k += 26) {
    c.strokeStyle = `rgba(255,255,255,${0.10 + R() * 0.10})`;
    c.beginPath(); c.moveTo(k, 0); c.lineTo(k + 512, 512); c.stroke();
    c.strokeStyle = `rgba(70,76,78,${0.12 + R() * 0.10})`;
    c.beginPath(); c.moveTo(k + 512, 0); c.lineTo(k, 512); c.stroke();
  }
  // 碗边暗角
  const vg = c.createRadialGradient(256, 250, 150, 256, 250, 300);
  vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(18,22,24,0.58)');
  c.fillStyle = vg; c.fillRect(0, 0, 512, 512);
  c.restore();
  // 反光碗的折边：左右两个梯形侧壁
  c.strokeStyle = 'rgba(40,46,48,0.55)'; c.lineWidth = 6;
  c.beginPath(); c.moveTo(52, 44); c.lineTo(112, 156); c.lineTo(112, 390); c.lineTo(52, 468); c.stroke();
  c.beginPath(); c.moveTo(460, 44); c.lineTo(400, 156); c.lineTo(400, 390); c.lineTo(460, 468); c.stroke();
  c.strokeStyle = 'rgba(255,255,255,0.28)'; c.lineWidth = 2;
  c.beginPath(); c.moveTo(60, 52); c.lineTo(120, 160); c.stroke();
  c.beginPath(); c.moveTo(452, 52); c.lineTo(392, 160); c.stroke();
  // 中央横置卤钨灯管 + 瓷座
  const bg = c.createRadialGradient(256, 250, 2, 256, 250, 150);
  bg.addColorStop(0, 'rgba(255,255,245,1)'); bg.addColorStop(0.3, 'rgba(255,238,180,0.9)');
  bg.addColorStop(0.65, 'rgba(255,205,110,0.35)'); bg.addColorStop(1, 'rgba(255,190,90,0)');
  c.fillStyle = bg; c.fillRect(70, 90, 372, 320);
  roundRect(c, 186, 226, 140, 46, 20); c.fillStyle = '#fff7dc'; c.fill();
  const tg = c.createLinearGradient(0, 226, 0, 272);
  tg.addColorStop(0, '#ffffff'); tg.addColorStop(0.55, '#fff0b4'); tg.addColorStop(1, '#e7a63f');
  roundRect(c, 186, 226, 140, 46, 20); c.fillStyle = tg; c.fill();
  for (const sx of [168, 334]) {
    roundRect(c, sx, 218, 30, 62, 5); c.fillStyle = '#d7d2c6'; c.fill();
    c.fillStyle = '#8d918f'; c.fillRect(sx + 4, 224, 22, 6);
    c.fillStyle = '#6d7474'; c.fillRect(sx + 8, 236, 14, 4);
  }
  // 灯管两端电极亮斑
  for (const sx of [191, 321]) {
    const eg = c.createRadialGradient(sx, 249, 1, sx, 249, 22);
    eg.addColorStop(0, 'rgba(255,255,255,0.95)'); eg.addColorStop(1, 'rgba(255,230,150,0)');
    c.fillStyle = eg; c.beginPath(); c.arc(sx, 249, 22, 0, Math.PI * 2); c.fill();
  }
  // 外框
  c.strokeStyle = '#14181a'; c.lineWidth = 26; c.strokeRect(9, 9, 494, 494);
  c.strokeStyle = '#3d4548'; c.lineWidth = 4; c.strokeRect(20, 20, 472, 472);
  return makeTex(cv);
}

// ═══════════════════════════════════════════ 暖光晕
export function glowTexture() {
  const [cv, c] = cv2(128, 128);
  const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,246,214,1)');
  g.addColorStop(0.22, 'rgba(255,224,150,0.85)');
  g.addColorStop(0.5, 'rgba(255,175,80,0.32)');
  g.addColorStop(1, 'rgba(255,150,50,0)');
  c.fillStyle = g; c.fillRect(0, 0, 128, 128);
  return makeTex(cv);
}

// ═══════════════════════════════════════════ 三块太阳能电池片
export function cellTexture(type) {
  const [cv, c] = cv2(256, 256);
  const R = rng(type === 'mono' ? 11 : type === 'poly' ? 23 : 37);
  c.fillStyle = '#07100e'; c.fillRect(0, 0, 256, 256);
  const x0 = 7, y0 = 7, w = 242, h = 242;
  if (type === 'mono') {
    const g = c.createLinearGradient(x0, y0, x0 + w, y0 + h);
    g.addColorStop(0, '#0c1a2e'); g.addColorStop(0.45, '#0b1424'); g.addColorStop(1, '#10233c');
    c.fillStyle = g; c.fillRect(x0, y0, w, h);
    // 细栅线（水平）
    c.strokeStyle = 'rgba(170,190,205,0.20)'; c.lineWidth = 1;
    for (let y = y0 + 5; y < y0 + h; y += 4.5) {
      c.beginPath(); c.moveTo(x0, y); c.lineTo(x0 + w, y); c.stroke();
    }
    // 主栅（两条竖银线）
    for (const bx of [82, 174]) {
      c.fillStyle = 'rgba(196,208,216,0.82)'; c.fillRect(bx - 2, y0, 4, h);
      c.fillStyle = 'rgba(235,242,246,0.55)'; c.fillRect(bx - 0.8, y0, 1.2, h);
    }
    // 四角斜切与蓝膜反光
    const sh = c.createLinearGradient(0, 0, 256, 256);
    sh.addColorStop(0, 'rgba(70,120,200,0.18)'); sh.addColorStop(0.4, 'rgba(0,0,0,0)');
    sh.addColorStop(0.75, 'rgba(40,90,170,0.12)'); sh.addColorStop(1, 'rgba(0,0,0,0.25)');
    c.fillStyle = sh; c.fillRect(x0, y0, w, h);
  } else if (type === 'poly') {
    const g = c.createLinearGradient(x0, y0, x0 + w, y0 + h);
    g.addColorStop(0, '#1a2a58'); g.addColorStop(0.5, '#20346c'); g.addColorStop(1, '#161f49');
    c.fillStyle = g; c.fillRect(x0, y0, w, h);
    // 多晶晶粒：随机四边形拼块
    const cols = 8, rows = 8, cw = w / cols, ch = h / rows;
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      const px = x0 + i * cw, py = y0 + j * ch;
      const tint = R();
      c.fillStyle = tint > 0.66 ? `rgba(92,90,170,${0.35 + R() * 0.25})`
        : tint > 0.33 ? `rgba(58,104,180,${0.28 + R() * 0.22})`
          : `rgba(26,38,88,${0.45 + R() * 0.25})`;
      c.beginPath();
      c.moveTo(px + R() * 8 - 4, py + R() * 8 - 4);
      c.lineTo(px + cw + R() * 8 - 4, py + R() * 8 - 4);
      c.lineTo(px + cw + R() * 8 - 4, py + ch + R() * 8 - 4);
      c.lineTo(px + R() * 8 - 4, py + ch + R() * 8 - 4);
      c.closePath(); c.fill();
      c.strokeStyle = 'rgba(150,175,225,0.12)'; c.lineWidth = 1; c.stroke();
    }
    c.strokeStyle = 'rgba(190,210,235,0.24)'; c.lineWidth = 1;
    for (let y = y0 + 6; y < y0 + h; y += 6) {
      c.beginPath(); c.moveTo(x0, y); c.lineTo(x0 + w, y); c.stroke();
    }
    for (const bx of [76, 180]) {
      c.fillStyle = 'rgba(188,200,214,0.72)'; c.fillRect(bx - 1.6, y0, 3.2, h);
    }
    // 多晶特有的碎冰反光
    for (let i = 0; i < 36; i++) {
      const x = x0 + R() * w, y = y0 + R() * h, r = 6 + R() * 16;
      c.fillStyle = `rgba(170,200,255,${0.03 + R() * 0.05})`;
      c.beginPath(); c.moveTo(x, y - r); c.lineTo(x + r * 0.7, y + r * 0.4); c.lineTo(x - r * 0.5, y + r * 0.6); c.closePath(); c.fill();
    }
  } else {
    // 非晶硅薄膜：暗红褐底 + 横向条带
    const g = c.createLinearGradient(x0, y0, x0, y0 + h);
    g.addColorStop(0, '#34160e'); g.addColorStop(0.5, '#2a120d'); g.addColorStop(1, '#1d0e0b');
    c.fillStyle = g; c.fillRect(x0, y0, w, h);
    const n = 16, sh = h / n;
    for (let i = 0; i < n; i++) {
      const y = y0 + i * sh;
      const t = 0.5 + 0.5 * Math.sin(i * 1.7);
      c.fillStyle = i % 2 ? `rgba(85,38,26,${0.55 + t * 0.25})` : `rgba(36,16,12,${0.55 + t * 0.2})`;
      c.fillRect(x0 + 3, y + 1.5, w - 6, sh - 3);
      c.fillStyle = 'rgba(150,74,48,0.28)';
      c.fillRect(x0 + 3, y + 1.5, w - 6, 1.4);
    }
    // 两条细竖分隔（薄膜组件分段）
    for (const bx of [42, 214]) {
      c.fillStyle = 'rgba(10,7,6,0.85)'; c.fillRect(bx - 2, y0, 4, h);
      c.fillStyle = 'rgba(200,190,180,0.40)'; c.fillRect(bx + 2, y0, 1, h);
    }
    const sh2 = c.createLinearGradient(0, 0, 256, 256);
    sh2.addColorStop(0, 'rgba(120,60,40,0.12)'); sh2.addColorStop(0.6, 'rgba(0,0,0,0)');
    sh2.addColorStop(1, 'rgba(0,0,0,0.28)');
    c.fillStyle = sh2; c.fillRect(x0, y0, w, h);
  }
  c.strokeStyle = 'rgba(130,145,150,0.25)'; c.lineWidth = 2; c.strokeRect(x0, y0, w, h);
  return makeTex(cv);
}

// ═══════════════════════════════════════════ 光探头面板
export function probeTexture() {
  const [cv, c] = cv2(256, 256);
  // 绿色阻焊 PCB
  const g = c.createLinearGradient(0, 0, 256, 256);
  g.addColorStop(0, '#1f9a6c'); g.addColorStop(0.55, '#158359'); g.addColorStop(1, '#0e6846');
  c.fillStyle = g; c.fillRect(0, 0, 256, 256);
  // 走线
  c.strokeStyle = 'rgba(110,220,170,0.22)'; c.lineWidth = 1.5;
  for (let i = 0; i < 8; i++) {
    const x = 24 + i * 28;
    c.beginPath(); c.moveTo(x, 20); c.lineTo(x, 70); c.lineTo(x + 12, 86); c.stroke();
  }
  // 四角安装孔
  for (const [x, y] of [[18, 18], [238, 18], [18, 238], [238, 238]]) {
    c.fillStyle = '#0a1612'; c.beginPath(); c.arc(x, y, 8.5, 0, 6.3); c.fill();
    c.strokeStyle = 'rgba(230,240,235,0.82)'; c.lineWidth = 3; c.beginPath(); c.arc(x, y, 8.5, 0, 6.3); c.stroke();
  }
  // 丝印
  c.fillStyle = 'rgba(240,248,244,0.96)';
  c.font = `700 34px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText('光探头', 128, 42);
  c.font = `600 13px ${MONO}`; c.fillStyle = 'rgba(225,240,232,0.8)';
  c.fillText('ZKY-SAC-I · TS-201', 128, 69);
  // 感光窗
  roundRect(c, 58, 92, 140, 128, 8);
  c.fillStyle = '#0d1a17'; c.fill();
  c.strokeStyle = 'rgba(214,226,220,0.75)'; c.lineWidth = 2; c.stroke();
  // 内部桥式电极（4 条暗栅 + 上下汇流）
  c.fillStyle = '#1c3a31';
  c.fillRect(74, 104, 108, 12); c.fillRect(74, 198, 108, 10);
  for (const x of [88, 116, 144, 172]) {
    c.fillStyle = '#060c0a'; c.fillRect(x - 6, 116, 12, 82);
    c.fillStyle = 'rgba(70,120,100,0.45)'; c.fillRect(x - 2, 120, 4, 74);
  }
  // 焊盘
  for (const x of [76, 128, 180]) {
    c.fillStyle = '#c9a94a'; c.beginPath(); c.arc(x, 112, 4, 0, 6.3); c.fill();
  }
  return makeTex(cv);
}

// ═══════════════════════════════════════════ 遮光罩背面（哑光黑 + 竖排型号小字）
// 画布 420×476 对应罩面 0.120(z) × 0.136(y)；罩面中心 y=0.232、输出插孔在 y=0.196、z=±0.020
export function coverBackTexture() {
  const [cv, c] = cv2(420, 476);
  const g = c.createLinearGradient(0, 0, 420, 476);
  g.addColorStop(0, '#22272b'); g.addColorStop(0.5, '#1b2024'); g.addColorStop(1, '#14181b');
  c.fillStyle = g; c.fillRect(0, 0, 420, 476);
  // 细皮纹颗粒
  const R = rng(682);
  for (let i = 0; i < 1400; i++) {
    c.fillStyle = R() > 0.5 ? 'rgba(255,255,255,0.022)' : 'rgba(0,0,0,0.05)';
    c.fillRect(R() * 420, R() * 476, 2, 2);
  }
  // 左上椭圆标（小、低对比）
  c.strokeStyle = 'rgba(214,222,226,0.78)'; c.lineWidth = 2.2;
  c.beginPath(); c.ellipse(74, 52, 50, 21, 0, 0, Math.PI * 2); c.stroke();
  c.fillStyle = 'rgba(214,222,226,0.78)'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.font = `700 17px ${FONT}`; c.fillText('ZKY 世纪中科', 74, 53);
  // 右侧竖排型号字（自上而下，与实物一致）
  c.save();
  c.translate(383, 56);
  c.rotate(Math.PI / 2);
  c.fillStyle = 'rgba(226,232,234,0.82)';
  c.font = `700 25px ${MONO}`; c.textAlign = 'left'; c.textBaseline = 'middle';
  c.fillText('ZKY-682', 0, -8);
  c.font = `700 27px ${FONT}`; c.fillText('遮光罩', 0, 20);
  c.restore();
  // 顶边细亮点线
  c.fillStyle = 'rgba(220,228,232,0.35)';
  for (let x = 34; x < 330; x += 18) c.fillRect(x, 92, 9, 2);
  // 输出插孔极性标记（对应 z=-0.020 → x=140，z=+0.020 → x=280；y=0.196 → 画布 y≈364）
  c.fillStyle = 'rgba(228,233,236,0.86)';
  c.font = `800 30px ${MONO}`; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText('+', 140, 322);
  c.fillText('−', 280, 322);
  c.font = `600 20px ${FONT}`;
  c.fillStyle = 'rgba(214,222,226,0.72)';
  c.fillText('电池输出', 210, 436);
  // 四角小螺钉
  for (const [x, y] of [[22, 22], [398, 22], [22, 454], [398, 454]]) {
    c.fillStyle = '#4a5359'; c.beginPath(); c.arc(x, y, 5, 0, 6.3); c.fill();
    c.strokeStyle = 'rgba(0,0,0,0.6)'; c.lineWidth = 1.5; c.beginPath(); c.moveTo(x - 3, y); c.lineTo(x + 3, y); c.stroke();
  }
  return makeTex(cv);
}

// ═══════════════════════════════════════════ 实验主机前面板
export function consolePanelTexture() {
  const [cv, c] = cv2(1024, 700);
  const W = 1024, H = 700;
  const px = (lx) => ((lx + 0.202) / 0.404) * W;
  const py = (ly) => ((0.138 - ly) / 0.276) * H;
  const fs = (mm) => (mm / 1000 / 0.404) * W;

  c.fillStyle = '#e8e9e4'; c.fillRect(0, 0, W, H);
  // 面板微渐变与细边框
  const bg = c.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, 'rgba(255,255,255,0.55)'); bg.addColorStop(1, 'rgba(190,196,194,0.22)');
  c.fillStyle = bg; c.fillRect(0, 0, W, H);
  c.strokeStyle = '#8a989e'; c.lineWidth = 4; c.strokeRect(8, 8, W - 16, H - 16);
  c.strokeStyle = '#c5cdce'; c.lineWidth = 2; c.strokeRect(18, 18, W - 36, H - 36);

  const txt = (s, lx, ly, mm, opt = {}) => {
    c.save();
    c.font = `${opt.weight || 600} ${fs(mm)}px ${opt.mono ? MONO : FONT}`;
    c.fillStyle = opt.color || '#25323c';
    c.textAlign = opt.align || 'center';
    c.textBaseline = opt.base || 'middle';
    c.fillText(s, px(lx), py(ly));
    c.restore();
  };

  // ── 顶部：品牌 + 型号
  // ZKY 椭圆标
  const ex = px(-.166), ey = py(.120);
  c.save();
  c.strokeStyle = '#24323d'; c.lineWidth = 2.6;
  c.beginPath(); c.ellipse(ex, ey, 42, 20, 0, 0, Math.PI * 2); c.stroke();
  c.fillStyle = '#b3261e'; c.font = `800 ${fs(7.6)}px ${MONO}`; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText('ZKY', ex - 16, ey - 2);
  c.fillStyle = '#1c2a34'; c.font = `700 ${fs(3.6)}px ${FONT}`;
  c.fillText('世纪中科', ex + 14, ey + 6);
  c.restore();
  txt('ZKY-SAC-I  太阳能电池特性实验仪', .040, .121, 10.2, { weight: 800, color: '#1c2b37', align: 'center' });
  // 标题下划线：橙色点块 + 蓝线
  c.fillStyle = '#e0882b';
  for (let i = 0; i < 8; i++) c.fillRect(px(-.120) + i * 17, py(.108) - 3, 10, 7);
  c.fillStyle = '#1c6ea4'; c.fillRect(px(-.052), py(.108) - 3, px(.193) - px(-.052), 6);

  // ── 两个显示窗的暗色边框（数码屏本体是 3D 动态画布）
  for (const cy of [.058, -.022]) {
    c.fillStyle = '#9db3c0';
    roundRect(c, px(-.188), py(cy + .029), px(-.020) - px(-.188), py(cy - .029) - py(cy + .029), 9); c.fill();
    c.fillStyle = '#c3d2da';
    roundRect(c, px(-.187), py(cy + .028), px(-.021) - px(-.187), py(cy - .028) - py(cy + .028), 7); c.fill();
    c.fillStyle = '#070c0f';
    roundRect(c, px(-.184), py(cy + .0265), px(-.024) - px(-.184), py(cy - .0265) - py(cy + .0265), 4); c.fill();
  }
  txt('电流表', -.104, .094, 6.2, { weight: 700 });
  txt('电压 / 光强表', -.104, .013, 6.2, { weight: 700 });

  // ── 上排右侧：电流量程 + 电流输入
  txt('电流量程', .010, .083, 4.7, { weight: 700 });
  txt('电流输入', .120, .083, 4.7, { weight: 700 });
  txt('+', .100, .070, 6.2, { weight: 700 });
  txt('−', .138, .070, 6.2, { weight: 700 });
  txt('200mA', .040, .069, 3.9, { align: 'left' });
  txt('2mA', .040, .049, 3.9, { align: 'left' });
  // 量程小图标（阶梯折线）
  c.strokeStyle = '#3a4852'; c.lineWidth = 2;
  for (const [ly, n] of [[.076, 2], [.055, 1]]) {
    for (let i = 0; i < n; i++) {
      const x = px(.018) + i * 7, y = py(ly) + 2;
      c.beginPath(); c.moveTo(x, y); c.lineTo(x + 4, y); c.lineTo(x + 4, y + 4); c.lineTo(x + 7, y + 4); c.stroke();
    }
  }

  // ── 中排右侧：电压量程 + 电压输入
  txt('电压量程', .010, .024, 4.7, { weight: 700 });
  txt('电压输入', .120, .024, 4.7, { weight: 700 });
  txt('+', .100, .011, 6.2, { weight: 700 });
  txt('−', .138, .011, 6.2, { weight: 700 });
  txt('20V', .040, .010, 3.9, { align: 'left' });
  txt('2V', .040, -.010, 3.9, { align: 'left' });

  // ── 指示灯标签 + 测量转换 + 光强输入
  txt('光强测量', -.146, -.055, 4.2, { weight: 600, align: 'left' });
  txt('电压测量', -.082, -.055, 4.2, { weight: 600, align: 'left' });
  txt('测量转换', .012, -.031, 4.7, { weight: 700 });
  txt('光强输入', .120, -.028, 4.7, { weight: 700 });
  txt('+', .100, -.041, 6.2, { weight: 700 });
  txt('−', .138, -.041, 6.2, { weight: 700 });

  // ── 底部左侧：光强量程旋钮 + 电压调节旋钮
  txt('光强量程', -.150, -.074, 4.6, { weight: 700 });
  txt('电压调节', -.070, -.074, 4.6, { weight: 700 });
  txt('200W/m²', -.174, -.122, 3.2);
  txt('2000W/m²', -.127, -.122, 3.2);
  // 光强量程定位点
  for (const [lx, ly] of [[-.170, -.094], [-.130, -.094]]) {
    c.fillStyle = '#4b5b66'; c.beginPath(); c.arc(px(lx), py(ly), 3.2, 0, 6.3); c.fill();
  }
  // 电压调节刻度弧（0V → 8V，点状）
  for (let i = 0; i <= 14; i++) {
    const a = (210 - (270 * i) / 14) * Math.PI / 180;
    const x = px(-.070) + Math.cos(a) * fs(24), y = py(-.100) - Math.sin(a) * fs(24);
    c.fillStyle = i === 0 || i === 14 ? '#2b3944' : '#51606a';
    c.beginPath(); c.arc(x, y, i === 0 || i === 14 ? 4.2 : 3.0, 0, 6.3); c.fill();
  }
  txt('0V', -.097, -.122, 4.2, { weight: 700 });
  txt('8V', -.039, -.122, 4.2, { weight: 700 });

  // ── 底部右侧：电压源输出
  txt('电压源输出', .120, -.076, 4.7, { weight: 700 });
  txt('+', .100, -.087, 6.2, { weight: 700 });
  txt('−', .138, -.087, 6.2, { weight: 700 });
  txt('成都世纪中科仪器有限公司', .118, -.129, 4.0, { weight: 600, color: '#34424c' });

  return makeTex(cv);
}

// ═══════════════════════════════════════════ 可变负载箱面板
export function loadPanelTexture() {
  const [cv, c] = cv2(960, 658);
  const W = 960, H = 658;
  const px = (lx) => ((lx + 0.129) / 0.258) * W;
  const py = (lz) => ((lz + 0.0865) / 0.173) * H;
  const fs = (mm) => (mm / 1000 / 0.258) * W;
  c.fillStyle = '#e9e7dd'; c.fillRect(0, 0, W, H);
  c.strokeStyle = '#1d2a45'; c.lineWidth = 10; c.strokeRect(5, 5, W - 10, H - 10);
  c.strokeStyle = 'rgba(255,255,255,0.6)'; c.lineWidth = 2; c.strokeRect(16, 16, W - 32, H - 32);
  const txt = (s, lx, lz, mm, opt = {}) => {
    c.save();
    c.font = `${opt.weight || 600} ${fs(mm)}px ${opt.mono ? MONO : FONT}`;
    c.fillStyle = opt.color || '#222d38';
    c.textAlign = opt.align || 'center'; c.textBaseline = 'middle';
    c.fillText(s, px(lx), py(lz));
    c.restore();
  };
  // 左上品牌
  const bx = px(-.103), by = py(-.064);
  c.strokeStyle = '#26323c'; c.lineWidth = 2.4;
  c.beginPath(); c.ellipse(bx, by, 33, 15, 0, 0, 6.3); c.stroke();
  c.fillStyle = '#b3261e'; c.font = `800 ${fs(7.2)}px ${MONO}`; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText('ZKY', bx - 11, by - 1);
  c.fillStyle = '#1c2a34'; c.font = `700 ${fs(3.4)}px ${FONT}`; c.fillText('世纪中科', bx + 13, by + 1);

  // 左下标题
  txt('ZKY-SAC-I-S4  可变负载', -.064, .074, 8.6, { weight: 800, color: '#1d2a38' });
  c.save();
  c.fillStyle = '#de7d20';
  for (let i = 0; i < 7; i++) c.fillRect(px(-.117) + i * 12, py(.083), 7, 5);
  c.fillStyle = '#1c76a8'; c.fillRect(px(-.058), py(.083), px(.066) - px(-.058), 5);
  c.restore();

  // 左侧可变电阻符号（红色 + 端子、黑色 − 端子之间）
  const sx = px(-.096);
  c.strokeStyle = '#2a3640'; c.lineWidth = 2.6;
  c.beginPath(); c.moveTo(sx, py(-.026)); c.lineTo(sx, py(-.019)); c.stroke();
  c.strokeRect(sx - 12, py(-.019), 24, py(0.001) - py(-.019));
  c.beginPath(); c.moveTo(sx, py(.001)); c.lineTo(sx, py(.010)); c.stroke();
  // 斜箭头（由左下指向右上）
  c.beginPath(); c.moveTo(sx - 20, py(.010)); c.lineTo(sx + 21, py(-.026)); c.stroke();
  c.beginPath(); c.moveTo(sx + 21, py(-.026)); c.lineTo(sx + 10, py(-.024)); c.lineTo(sx + 16, py(-.016)); c.closePath();
  c.fillStyle = '#2a3640'; c.fill();
  txt('Ω', -.064, -.012, 6.4, { weight: 700, color: '#2a3640' });

  // 四个旋钮的刻度盘
  const knobs = [
    { key: '1000', lx: -.024, lz: -.050, label: 'X1000' },
    { key: '100', lx: .063, lz: -.050, label: 'X100' },
    { key: '10', lx: -.024, lz: .020, label: 'X10' },
    { key: '1', lx: .063, lz: .020, label: 'X1' },
  ];
  for (const k of knobs) {
    const cx = px(k.lx), cy = py(k.lz);
    // 蓝色档位标签
    const pillX = cx - 86, pillY = cy - 92;
    c.fillStyle = '#1f76a8';
    roundRect(c, pillX, pillY, 78, 25, 5); c.fill();
    c.fillStyle = '#f2f8fb'; c.font = `700 ${fs(5.0)}px ${MONO}`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(k.label.replace('X', 'X'), pillX + 39, pillY + 13);
    // 0~9 刻度：0 在左下，顺时针到 9 在右下（留出底部缺口）
    for (let d = 0; d <= 9; d++) {
      const a = (-135 - 36 * d) * Math.PI / 180;
      const dx = cx + Math.cos(a) * 88, dy = cy - Math.sin(a) * 88;
      c.fillStyle = '#2a7ea8'; c.beginPath(); c.arc(dx, dy, 4.2, 0, 6.3); c.fill();
      const tx = cx + Math.cos(a) * 110, ty = cy - Math.sin(a) * 110;
      c.fillStyle = '#25323d'; c.font = `700 ${fs(5.6)}px ${MONO}`;
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(String(d), tx, ty);
    }
  }
  return makeTex(cv);
}

// ═══════════════════════════════════════════ 机箱散热槽
export function ventTexture() {
  const [cv, c] = cv2(256, 160);
  c.fillStyle = '#2c3252'; c.fillRect(0, 0, 256, 160);
  for (let g = 0; g < 3; g++) {
    const y0 = 18 + g * 46;
    for (let j = 0; j < 3; j++) {
      for (let i = 0; i < 9; i++) {
        c.save();
        c.translate(24 + i * 26, y0 + j * 9);
        c.rotate(-0.35);
        roundRect(c, 0, 0, 17, 5, 2.5);
        c.fillStyle = 'rgba(5,8,12,0.92)'; c.fill();
        c.restore();
      }
    }
  }
  return makeTex(cv);
}

// ═══════════════════════════════════════════ 小标贴（光源高温 / 支架铭牌）
export function warningStickerTexture() {
  const [cv, c] = cv2(512, 128);
  c.clearRect(0, 0, 512, 128);
  c.fillStyle = '#d9b33c'; roundRect(c, 4, 4, 504, 120, 8); c.fill();
  c.strokeStyle = '#a2241c'; c.lineWidth = 6; roundRect(c, 10, 10, 492, 108, 6); c.stroke();
  c.fillStyle = '#a2241c'; c.font = `800 44px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText('光源高温  请勿触摸', 256, 48);
  c.font = `700 22px ${MONO}`; c.fillStyle = '#8a1b15';
  c.fillText('CAUTION · HOT SURFACE', 256, 94);
  return makeTex(cv);
}

export function sourcePlateTexture() {
  const [cv, c] = cv2(360, 220);
  c.fillStyle = '#e7e5db'; c.fillRect(0, 0, 360, 220);
  c.strokeStyle = '#7c868a'; c.lineWidth = 6; c.strokeRect(3, 3, 354, 214);
  c.fillStyle = '#28343d'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.font = `700 30px ${FONT}`; c.fillText('光源组件', 180, 38);
  c.font = `600 23px ${FONT}`; c.fillText('TS-D01', 180, 80);
  c.font = `500 19px ${FONT}`; c.fillStyle = '#46535c';
  c.fillText('额定功率 100 W', 180, 120);
  c.fillText('上海世纪中科仪器有限公司', 180, 162);
  c.font = `500 16px ${MONO}`; c.fillStyle = '#66747c';
  c.fillText('AC 220 V  50 Hz', 180, 196);
  return makeTex(cv);
}

// ═══════════════════════════════════════════ 数码屏（七段数码管，动态重绘）
const SEGS = {
  '0': 'abcdef', '1': 'bc', '2': 'abged', '3': 'abgcd', '4': 'fgbc',
  '5': 'afgcd', '6': 'afgedc', '7': 'abc', '8': 'abcdefg', '9': 'abcdfg',
  '-': 'g', 'o': 'cdeg', 'L': 'def', ' ': '',
};

function hseg(c, x0, x1, y, t) {
  const k = t * 0.5;
  c.beginPath();
  c.moveTo(x0 + k, y); c.lineTo(x1 - k, y);
  c.lineTo(x1, y + k); c.lineTo(x1 - k, y + t); c.lineTo(x0 + k, y + t);
  c.lineTo(x0, y + k); c.closePath(); c.fill();
}
function vseg(c, x, y0, y1, t) {
  const k = t * 0.5;
  c.beginPath();
  c.moveTo(x, y0 + k); c.lineTo(x + k, y0);
  c.lineTo(x + t, y0 + k); c.lineTo(x + t, y1 - k); c.lineTo(x + k, y1);
  c.lineTo(x, y1 - k); c.closePath(); c.fill();
}
function segPath(c, x, y, w, h, ch, t) {
  const on = SEGS[ch] || '';
  const lit = (s) => on.includes(s);
  const onOnly = (s) => { if (!lit(s)) return; };
  // 上横 a
  if (lit('a')) hseg(c, x + t * 0.9, x + w - t * 0.9, y, t);
  // 中横 g
  if (lit('g')) hseg(c, x + t * 0.9, x + w - t * 0.9, y + h / 2 - t / 2, t);
  // 下横 d
  if (lit('d')) hseg(c, x + t * 0.9, x + w - t * 0.9, y + h - t, t);
  // 左上 f / 左下 e / 右上 b / 右下 c
  if (lit('f')) vseg(c, x, y + t * 0.9, y + h / 2 - t * 0.35, t);
  if (lit('e')) vseg(c, x, y + h / 2 + t * 0.35, y + h - t * 0.9, t);
  if (lit('b')) vseg(c, x + w - t, y + t * 0.9, y + h / 2 - t * 0.35, t);
  if (lit('c')) vseg(c, x + w - t, y + h / 2 + t * 0.35, y + h - t * 0.9, t);
}

/** 将 {value, range, over, dec} 格式化成四位数码管字符串 */
export function meterCells(kind, value, range, over) {
  // kind: 'I' (mA) / 'V' (V) / 'P' (W/m²)
  if (over) return { chars: ['o', 'L', ' ', ' '], dots: [false, false, false, false], neg: false, over: true };
  let dec = kind === 'I' ? (range === 2 ? 3 : 1) : kind === 'V' ? (range === 2 ? 3 : 2) : (range === 200 ? 1 : 0);
  let v = Number.isFinite(value) ? value : 0;
  let neg = v < -0.5 * 10 ** (-dec);
  let s = Math.abs(v).toFixed(dec);
  let digits = s.replace('.', '');
  // 不常见的大数：减少小数位以保证 4 位
  while (digits.length > 4 && dec > 0) {
    dec -= 1;
    s = Math.abs(v).toFixed(dec);
    digits = s.replace('.', '');
  }
  if (digits.length > 4) digits = '9999';
  const cells = 4;
  const out = Array.from({ length: cells }, () => ' ');
  const dots = Array.from({ length: cells }, () => false);
  const start = cells - digits.length;
  for (let i = 0; i < digits.length; i++) out[start + i] = digits[i];
  if (dec > 0) dots[start + digits.length - dec - 1] = true;
  return { chars: out, dots, neg, over: false };
}

/** 在给定 2D 画布上重绘四位数码屏（512×160 逻辑像素） */
export function drawMeter(canvas, info) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  // 深色玻璃
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#0b1112'); g.addColorStop(0.5, '#050808'); g.addColorStop(1, '#0a1011');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  const vg = ctx.createRadialGradient(W * 0.45, H * 0.4, 10, W * 0.5, H * 0.5, W * 0.65);
  vg.addColorStop(0, 'rgba(80,110,110,0.10)'); vg.addColorStop(1, 'rgba(0,0,0,0.25)');
  ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
  // 轻微扫描线
  ctx.fillStyle = 'rgba(255,255,255,0.018)';
  for (let y = 0; y < H; y += 4) ctx.fillRect(0, y, W, 1);
  ctx.strokeStyle = 'rgba(110,130,135,0.35)'; ctx.lineWidth = 3; ctx.strokeRect(3, 3, W - 6, H - 6);

  const digitW = 68, digitH = 112, gap = 26, t = 13;
  const totalW = digitW * 4 + gap * 3;
  const x0 = (W - totalW) / 2 + 12, y0 = (H - digitH) / 2;
  const drawSet = (ch, dx, lit) => {
    ctx.save();
    ctx.translate(dx, y0);
    if (lit) {
      ctx.fillStyle = '#ff5540';
      ctx.shadowColor = '#ff3b24'; ctx.shadowBlur = 14;
      segPath(ctx, 0, 0, digitW, digitH, ch, t);
    } else {
      ctx.fillStyle = '#1b1514';
      ctx.shadowBlur = 0;
      segPath(ctx, 0, 0, digitW, digitH, ch, t);
    }
    ctx.restore();
  };
  for (let i = 0; i < 4; i++) {
    const dx = x0 + i * (digitW + gap);
    // 熄灭段底影：用 '8' 的全部段，但只画非点亮段太复杂 → 先画所有段暗底，再画点亮段
    ctx.save();
    ctx.translate(dx, y0);
    ctx.fillStyle = '#181312';
    for (const s of 'abcdefg') segPath(ctx, 0, 0, digitW, digitH, s, t);
    ctx.restore();
    const ch = info.chars[i];
    if (ch && ch !== ' ') {
      ctx.save();
      ctx.translate(dx, y0);
      ctx.fillStyle = '#ff5a42';
      ctx.shadowColor = '#ff321e'; ctx.shadowBlur = 13;
      segPath(ctx, 0, 0, digitW, digitH, ch, t);
      ctx.restore();
    }
    // 小数点
    if (info.dots[i]) {
      ctx.save();
      ctx.fillStyle = '#ff5a42'; ctx.shadowColor = '#ff321e'; ctx.shadowBlur = 10;
      ctx.beginPath(); ctx.arc(dx + digitW - 3, y0 + digitH - 2, 7, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  }
  // 负号
  if (info.neg) {
    ctx.save();
    ctx.fillStyle = '#ff5a42'; ctx.shadowColor = '#ff321e'; ctx.shadowBlur = 10;
    hseg(ctx, x0 - 36, x0 - 10, y0 + digitH / 2 - t / 2, t + 1);
    ctx.restore();
  }
}
