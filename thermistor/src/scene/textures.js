/**
 * 单臂电桥测 NTC 热敏电阻 —— 程序化贴图（CanvasTexture，全部离线绘制，无外部图片）
 *
 *  · woodTexture()        木质实验台台面
 *  · brushedTexture()     金属拉丝（炉体 / 夹具）
 *  · topPlateTexture()    加热炉白色顶板（环形刻字 + 螺钉孔位留白）
 *  · stickerTexture()     底座铭牌（通用设备编号，无厂家）
 *  · drawDisplay()        四位七段数码管（支持固定小数点位置、倾斜、暗段残影）
 *  · roundRect / rng      画布工具（bench.js 画面板也要用）
 */
import * as THREE from 'three';

export const FONT = '"Microsoft YaHei", "Noto Sans SC", "PingFang SC", sans-serif';
export const MONO = 'ui-monospace, Consolas, "JetBrains Mono", monospace';

export function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

export function roundRect(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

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

// ═══════════════════════════════════════════ 木纹台面
export function woodTexture() {
  const [cv, c] = cv2(1024, 512);
  const R = rng(20261223);
  const g = c.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0, '#c58f54'); g.addColorStop(0.45, '#b77b42'); g.addColorStop(1, '#a76c36');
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
  const img = c.getImageData(0, 0, 1024, 512);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (R() - 0.5) * 10;
    img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n;
  }
  c.putImageData(img, 0, 0);
  return makeTex(cv, { repeat: [1, 1] });
}

// ═══════════════════════════════════════════ 金属拉丝
export function brushedTexture() {
  const S = 256;
  const [cv, c] = cv2(S, S);
  const g = c.createLinearGradient(0, 0, S, 0);
  g.addColorStop(0, '#c8d0d6'); g.addColorStop(0.24, '#e9edf0'); g.addColorStop(0.5, '#d2d9de');
  g.addColorStop(0.76, '#eff2f4'); g.addColorStop(1, '#c3ccd3');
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

// ═══════════════════════════════════════════ 炉顶白色圆板
export function topPlateTexture() {
  const S = 1024;
  const [cv, c] = cv2(S, S);
  const mid = S / 2;
  // 陶瓷白底
  const g = c.createRadialGradient(mid * 0.9, mid * 0.85, 30, mid, mid, S * 0.52);
  g.addColorStop(0, '#f7f5ee'); g.addColorStop(0.72, '#eceae1'); g.addColorStop(1, '#d9d6cc');
  c.fillStyle = g; c.fillRect(0, 0, S, S);
  // 同心细纹
  for (let r = 110; r < 495; r += 26) {
    c.strokeStyle = `rgba(120,116,104,${0.05 + (r % 52 === 6 ? 0.04 : 0)})`;
    c.lineWidth = 1.2;
    c.beginPath(); c.arc(mid, mid, r, 0, Math.PI * 2); c.stroke();
  }
  // 外缘双圈
  c.strokeStyle = 'rgba(96,94,86,0.38)'; c.lineWidth = 4;
  c.beginPath(); c.arc(mid, mid, 488, 0, Math.PI * 2); c.stroke();
  c.strokeStyle = 'rgba(96,94,86,0.20)'; c.lineWidth = 2;
  c.beginPath(); c.arc(mid, mid, 468, 0, Math.PI * 2); c.stroke();

  // 环形刻字（上半圈，从左到右正读）
  const arcText = (text, radius, a0, a1, font, color) => {
    c.save();
    c.font = font; c.fillStyle = color; c.textAlign = 'center'; c.textBaseline = 'middle';
    for (let i = 0; i < text.length; i++) {
      const a = a0 + (a1 - a0) * (i / Math.max(1, text.length - 1));
      c.save();
      c.translate(mid + Math.cos(a) * radius, mid + Math.sin(a) * radius);
      c.rotate(a + Math.PI / 2);
      c.fillText(text[i], 0, 0);
      c.restore();
    }
    c.restore();
  };
  arcText('热学实验仪 · 恒温电阻炉', 386, Math.PI + 0.62, Math.PI * 2 - 0.62, `600 42px ${FONT}`, 'rgba(46,50,54,0.86)');
  // 下半圈（正向水平字，避免倒读）
  c.fillStyle = 'rgba(46,50,54,0.82)';
  c.font = `600 40px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText('热敏电阻测试工位', mid, 800);
  c.font = `500 25px ${FONT}`; c.fillStyle = 'rgba(70,74,78,0.55)';
  c.fillText('请勿在加热时触碰炉体', mid, 852);

  // 4 个螺钉位（画成浅色空位，实体螺钉另建）
  for (const a of [45, 135, 225, 315]) {
    const x = mid + Math.cos(a * Math.PI / 180) * 430, y = mid + Math.sin(a * Math.PI / 180) * 430;
    c.fillStyle = 'rgba(150,148,140,0.25)';
    c.beginPath(); c.arc(x, y, 16, 0, Math.PI * 2); c.fill();
  }
  // 轻微旧痕
  const R = rng(99);
  for (let i = 0; i < 45; i++) {
    c.strokeStyle = `rgba(90,86,78,${0.03 + R() * 0.05})`;
    c.lineWidth = 1 + R() * 1.6;
    const x = 140 + R() * 744, y = 140 + R() * 744;
    c.beginPath(); c.moveTo(x, y); c.lineTo(x + (R() - 0.5) * 80, y + (R() - 0.5) * 40); c.stroke();
  }
  return makeTex(cv, { aniso: 8 });
}

// ═══════════════════════════════════════════ 底座通用铭牌
export function stickerTexture() {
  const W = 420, H = 180;
  const [cv, c] = cv2(W, H);
  c.fillStyle = '#f2efe6'; c.fillRect(0, 0, W, H);
  c.strokeStyle = '#5b3f86'; c.lineWidth = 7; c.strokeRect(4, 4, W - 8, H - 8);
  c.fillStyle = '#5b3f86'; c.fillRect(4, 4, W - 8, 48);
  c.fillStyle = '#f7f4ec'; c.font = `700 30px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText('物理实验中心', W / 2, 29);
  c.fillStyle = '#453b55'; c.font = `600 25px ${FONT}`; c.textAlign = 'left';
  c.fillText('设备名称  热学实验台', 24, 82);
  c.fillText('设备编号  0101', 24, 122);
  c.font = `500 19px ${FONT}`; c.fillStyle = 'rgba(70,60,88,0.72)';
  c.fillText('请爱护仪器 · 用毕复位', 24, 156);
  const tex = makeTex(cv, { aniso: 4 });
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

// ═══════════════════════════════════════════ 四位七段数码管
const SEG = {
  '0': 'abcdef', '1': 'bc', '2': 'abged', '3': 'abgcd', '4': 'fgbc',
  '5': 'afgcd', '6': 'afgecd', '7': 'abc', '8': 'abcdefg', '9': 'abfgcd',
};

/**
 * @param {CanvasRenderingContext2D} c
 * @param {number} x 左上角
 * @param {number} y
 * @param {number} W 总宽
 * @param {number} H 一位高
 * @param {string} digits 4 个字符（数字或空格）
 * @param {object} o { color, dim, decPos: 1..4 表示第几位后点亮小数点（0 = 无）, slant, glow, gap }
 */
export function drawDisplay(c, x, y, W, H, digits, o = {}) {
  const color = o.color || '#b9ff74';
  const dim = o.dim || 'rgba(70,44,26,0.42)';
  const decPos = o.decPos || 0;
  const slant = o.slant ?? 0.10;
  const gap = o.gap ?? 0.10;
  const cw = W / (4 + gap * 3);
  const segOn = (ch) => SEG[ch] || '';
  const drawOne = (ox, ch, isGhost) => {
    const w = cw;
    const lw = Math.max(2, w * 0.15);
    const xs = w * 0.16, xe = w * 0.84;
    const yt = H * 0.13, ym = H * 0.5, yb = H * 0.87;
    const off = lw * 0.48;
    const segs = {
      a: [xs + off, yt, xe - off, yt],
      b: [xe, yt + off, xe, ym - off * 0.8],
      c: [xe, ym + off * 0.8, xe, yb - off],
      d: [xs + off, yb, xe - off, yb],
      e: [xs, ym + off * 0.8, xs, yb - off],
      f: [xs, yt + off, xs, ym - off * 0.8],
      g: [xs + off, ym, xe - off, ym],
    };
    c.save();
    // ★ 必须带上 y：早先只 translate(ox, 0)，所有数码管都被画到画布顶边（y=0）
    c.translate(ox, y);
    c.transform(1, 0, -slant, 1, slant * H * 0.5, 0);
    c.lineCap = 'round';
    c.lineWidth = lw;
    const lit = isGhost ? '' : segOn(ch);
    // 暗段残影
    c.strokeStyle = dim; c.shadowBlur = 0;
    for (const k of Object.keys(segs)) {
      if (segOn(ch).includes(k)) continue;
      const s = segs[k];
      c.beginPath(); c.moveTo(s[0], s[1]); c.lineTo(s[2], s[3]); c.stroke();
    }
    if (lit) {
      c.strokeStyle = color; c.shadowColor = color; c.shadowBlur = o.glow ?? 14;
      for (const k of lit) {
        const s = segs[k];
        c.beginPath(); c.moveTo(s[0], s[1]); c.lineTo(s[2], s[3]); c.stroke();
      }
      c.shadowBlur = 0;
    }
    c.restore();
    // 小数点（不倾斜）
    if (decPos === 0) return;
    if (!isGhost && ch !== '.' && ch !== ' ' && ch !== undefined) {
      // 由调用方在 decPos 位后单独点
    }
  };
  let ox = x;
  for (let i = 0; i < 4; i++) {
    const ch = digits[i] ?? ' ';
    drawOne(ox, ch, ch === ' ');
    if (decPos === i + 1 && ch !== ' ') {
      c.fillStyle = color; c.shadowColor = color; c.shadowBlur = o.glow ?? 14;
      c.beginPath();
      c.arc(ox + cw * 0.96 + gap * cw * 0.3, y + H * 0.84, Math.max(1.8, cw * 0.085), 0, Math.PI * 2);
      c.fill();
      c.shadowBlur = 0;
    }
    ox += cw * (1 + gap);
  }
}

/** 把数值格式化为显示用 4 位数字串（去掉小数点，小数点位置由 decPos 决定） */
export function digits4(value, decimals) {
  const s = Number(value).toFixed(decimals).replace('.', '');
  return s.slice(-4).padStart(4, ' ');
}
