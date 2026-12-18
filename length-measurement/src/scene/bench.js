/**
 * 长度测量 · 三维仪器台（1 单位 = 1 m）
 *
 * 桌面上并排放三台量具，同一时刻只显示当前选中的一台：
 *   01 米尺        钢直尺（上）+ 被测薄板（下），薄板左边缘对准零刻线
 *   02 游标卡尺    尺身 + 游标框（50 分度）；外量爪在 +z（俯视下侧）、内量爪在 −z（俯视上侧，刀口朝外）；
 *                  测深杆随游标框伸出右端 = 读数
 *   03 螺旋测微器  C 形尺架 + 测砧 + 螺杆 + 套筒 + 微分筒（50 格）；试件夹在测砧与螺杆之间（0~10 mm）
 *
 * ★ 精细读数靠「放大读数窗」（ui/gauges.js）；这里负责仪器外观与可动部件联动。
 * ★ 刻度贴图在 Canvas 上画，实物不随主题变色（只换台面/背景/强调色）。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { theme } from '../ui/theme.js';
import { INSTR, caliperParts, microParts } from '../core/length.js';

const TABLE_W = 1.40, TABLE_D = 0.86, TABLE_TH = 0.030;
const LEG_H = 0.36;
const FLOOR_Y = -TABLE_TH - LEG_H - 0.004;
const FEET = [[-0.60, -0.35], [0.60, -0.35], [-0.60, 0.35], [0.60, 0.35]];

const ORIGIN = {
  ruler: [-0.34, 0, 0.10],
  caliper: [0.02, 0, 0.10],
  micro: [0.38, 0, 0.06],
};

/** 钢件配色（不跟主题） */
const STEEL = 0xb9c4cc, STEEL_D = 0x7c8994, DARK = 0x39444f, BRASS = 0xc6a45c;

/* ══════════════════════════ 刻度贴图 */

function canvasTex(w, h, draw) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const c = cv.getContext('2d');
  draw(c, w, h);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** 米尺 / 卡尺主尺：钢灰底，每毫米刻线，每 10 mm 数字 */
function scaleTexture(totalMm, pxPerMm, height, unitLabel) {
  return canvasTex(totalMm * pxPerMm, height, (c, w, h) => {
    c.fillStyle = '#cdd6dc'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#aab7c0'; c.fillRect(0, h - 6, w, 6);
    c.strokeStyle = '#1c2a33'; c.fillStyle = '#16232b';
    c.textAlign = 'center'; c.textBaseline = 'top';
    c.font = `600 ${Math.round(pxPerMm * 2.0)}px "JetBrains Mono", Consolas, monospace`;
    for (let mm = 0; mm <= totalMm; mm++) {
      const x = mm * pxPerMm;
      const big = mm % 10 === 0, mid = mm % 5 === 0;
      c.lineWidth = big ? 2.2 : mid ? 1.6 : 1;
      c.beginPath(); c.moveTo(x, h * 0.03); c.lineTo(x, big ? h * 0.44 : mid ? h * 0.32 : h * 0.21); c.stroke();
      if (big) c.fillText(String(mm), x, h * 0.47);
    }
    c.font = `600 ${Math.round(pxPerMm * 1.05)}px sans-serif`;
    c.fillText(unitLabel, w - pxPerMm * 9, h * 0.80);
  });
}

/** 钢件拉丝底 */
function brushed(c, w, h, top, mid, bot) {
  const g = c.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, top); g.addColorStop(0.55, mid); g.addColorStop(1, bot);
  c.fillStyle = g; c.fillRect(0, 0, w, h);
  c.globalAlpha = 0.05; c.strokeStyle = '#ffffff'; c.lineWidth = 1;
  for (let y = 2; y < h; y += 5) { c.beginPath(); c.moveTo(0, y + 0.5); c.lineTo(w, y + 0.5); c.stroke(); }
  c.globalAlpha = 1;
}

/**
 * 游标卡尺主尺（贴图 16 mm 宽 ↔ 尺身 z 向 16 mm）：
 * 数字在上方（远侧），刻线从靠观察者的基线向上伸——长线 10 mm、中线 5 mm、短线 1 mm。
 */
function caliperScaleTexture(totalMm, pxPerMm, height) {
  return canvasTex(totalMm * pxPerMm, height, (c, w, h) => {
    brushed(c, w, h, '#bcc8d1', '#aebbc5', '#9aa8b3');
    c.strokeStyle = '#16232b'; c.fillStyle = '#16232b';
    c.textAlign = 'center'; c.textBaseline = 'middle';
    const base = h * 0.88;
    for (let mm = 0; mm <= totalMm; mm++) {
      const x = Math.max(1.6, Math.min(w - 1.6, mm * pxPerMm));
      const big = mm % 10 === 0, mid = mm % 5 === 0;
      c.lineWidth = big ? 2.5 : mid ? 1.7 : 1.05;
      c.beginPath(); c.moveTo(x, base); c.lineTo(x, base - (big ? h * 0.36 : mid ? h * 0.24 : h * 0.15)); c.stroke();
      if (big) {
        c.font = `600 ${Math.round(pxPerMm * 1.85)}px "JetBrains Mono", Consolas, monospace`;
        c.fillText(String(mm / 10), x, h * 0.29);
      }
    }
    c.font = `600 ${Math.round(pxPerMm * 1.25)}px sans-serif`;
    c.textAlign = 'right';
    c.fillText('cm  0.02 mm', w - pxPerMm * 5, h * 0.2);
  });
}

/** 游标：50 格 × 0.98 mm；贴图 50 mm 宽，左右各留 0.5 mm，0 刻线在 0.5 mm 处 */
function vernierTexture() {
  const px = 20, W = 50 * px, H = 120;
  return canvasTex(W, H, (c, w, h) => {
    brushed(c, w, h, '#b9c5ce', '#aab7c1', '#96a4b0');
    c.strokeStyle = '#16232b'; c.fillStyle = '#16232b';
    c.textAlign = 'center'; c.textBaseline = 'top';
    c.font = `600 ${Math.round(px * 1.3)}px "JetBrains Mono", Consolas, monospace`;
    for (let i = 0; i <= 50; i++) {
      const x = (0.5 + i * 0.98) * px;
      const big = i % 5 === 0;
      c.lineWidth = big ? 2.4 : 1.5;
      c.beginPath(); c.moveTo(x, 0); c.lineTo(x, big ? 38 : 24); c.stroke();
      if (big) c.fillText(i === 50 ? '0' : String(i / 5), x, 45);
    }
  });
}

/**
 * 套筒轴向刻度（贴在套筒朝观察者的上半圈曲面片 a ∈ [-0.2, 1.4] rad，基准线在 0.6 rad 朝上前方）：
 * canvas x = 轴向 30 mm（80 px/mm，贴图左端 = 套筒 x 0.0345 → 0 刻线在 1 mm 处）；
 * canvas y 上 = 筒顶侧、下 = 朝观察者下侧；整毫米线向上伸、半毫米线向下伸。
 */
function sleeveScaleTexture() {
  // 面片弧长 1.6 rad × r 6.92 mm = 11.07 mm ↔ 高 886 px，与轴向 80 px/mm 等比
  const px = 80, W = 30 * px, H = 886;
  return canvasTex(W, H, (c, w, h) => {
    brushed(c, w, h, '#bcc6cf', '#d2dbe1', '#9fabb6');
    const datum = Math.round(h * 0.5);
    c.strokeStyle = '#16232b'; c.fillStyle = '#16232b';
    c.lineWidth = 12;
    c.beginPath(); c.moveTo(0, datum); c.lineTo(w, datum); c.stroke();
    c.textAlign = 'center'; c.textBaseline = 'alphabetic';
    c.font = '600 112px "JetBrains Mono", Consolas, monospace';
    for (let mm = 0; mm <= 27; mm++) {
      const x = (mm + 1) * px;
      const big = mm % 5 === 0;
      c.lineWidth = big ? 13 : 9;
      c.beginPath(); c.moveTo(x, datum); c.lineTo(x, datum - (big ? 208 : 132)); c.stroke();
      if (big) c.fillText(String(mm), x, datum - 232);
      if (mm <= 26) {
        c.lineWidth = 9;
        c.beginPath(); c.moveTo(x + px / 2, datum); c.lineTo(x + px / 2, datum + 124); c.stroke();
      }
    }
  });
}

/**
 * 微分筒斜切面刻度（整圈 50 格）：canvas x = 轴向（斜面宽 6 mm），canvas y = 圆周；
 * y = 0.5h 处是「朝正上方」的第 0 格，往下 y 增大 = 往观察者一侧（格号递增）。
 */
function drumScaleTexture() {
  // 斜面斜宽 7.57 mm × 周长 53.4 mm ↔ 480×3400（≈64 px/mm 等比；原先横向仅 14 px/mm，数字被拉长）
  const W = 480, H = 3400;
  return canvasTex(W, H, (c, w, h) => {
    brushed(c, w, h, '#b6c1ca', '#d5dde3', '#98a5b0');
    c.strokeStyle = '#16232b'; c.fillStyle = '#16232b';
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.font = '700 176px "JetBrains Mono", Consolas, monospace';
    for (let i = 0; i < 50; i++) {
      const big = i % 5 === 0;
      for (const dy of [0, -h]) {
        const y = (0.5 + i / 50) * h + dy;
        if (y < -80 || y > h + 80) continue;
        c.lineWidth = big ? 3.6 : 2.2;
        c.beginPath(); c.moveTo(8, y); c.lineTo(big ? 160 : 112, y); c.stroke();
        if (big) c.fillText(String(i), 316, y);
      }
    }
  });
}

/** 微分筒滚花 / 棘轮滚花：480×240 可无缝平铺的斜交网纹 */
function knurlTexture() {
  return canvasTex(480, 240, (c, w, h) => {
    c.fillStyle = '#8f9ca7'; c.fillRect(0, 0, w, h);
    c.strokeStyle = '#43505b'; c.lineWidth = 2.8;
    for (let i = -h; i < w + h; i += 16) {
      c.beginPath(); c.moveTo(i, 0); c.lineTo(i + h, h); c.stroke();
      c.beginPath(); c.moveTo(i, h); c.lineTo(i + h, 0); c.stroke();
    }
    c.fillStyle = 'rgba(255,255,255,0.10)'; c.fillRect(0, 0, w, h * 0.45);
  });
}

/** 千分尺铸钢尺架的细密麻点表面 */
function castTexture() {
  return canvasTex(256, 256, (c, w, h) => {
    c.fillStyle = '#7f8a94'; c.fillRect(0, 0, w, h);
    let seed = 20261218;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let i = 0; i < 2600; i++) {
      c.fillStyle = rnd() > 0.5 ? 'rgba(60,72,82,0.34)' : 'rgba(235,242,246,0.26)';
      c.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 1.6, 1 + rnd() * 1.6);
    }
  });
}

/** 卡尺固定量爪上的品牌丝印（不照抄原厂图形，只做小徽标 + 字条） */
function brandTexture() {
  return canvasTex(300, 160, (c, w, h) => {
    c.clearRect(0, 0, w, h);
    c.strokeStyle = '#18222a'; c.lineWidth = 10; c.lineCap = 'round';
    c.beginPath(); c.ellipse(w * 0.5, h * 0.34, 44, 28, -0.5, 0.5, Math.PI * 1.7); c.stroke();
    c.beginPath(); c.moveTo(w * 0.5 - 34, h * 0.52); c.lineTo(w * 0.5 + 28, h * 0.2); c.stroke();
    c.fillStyle = '#18222a'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.font = '700 30px "Microsoft YaHei", sans-serif';
    c.fillText('卡夫威尔', w * 0.5, h * 0.8);
  });
}

/** 千分尺黑色护板上的白色徽标 + 椭圆字牌 */
function emblemTexture() {
  return canvasTex(320, 200, (c, w, h) => {
    c.clearRect(0, 0, w, h);
    c.strokeStyle = '#eef3f6'; c.fillStyle = '#eef3f6';
    c.lineWidth = 11; c.lineCap = 'round';
    c.beginPath(); c.arc(w * 0.5, 62, 42, -2.5, 1.1); c.stroke();
    c.beginPath(); c.moveTo(w * 0.5 - 34, 88); c.lineTo(w * 0.5 + 28, 36); c.stroke();
    c.beginPath(); c.ellipse(w * 0.5, 154, 66, 22, 0, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#14191d'; c.font = '700 24px "Microsoft YaHei", sans-serif';
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('卡夫威尔', w * 0.5, 155);
  });
}

/**
 * 沿 x 轴的圆柱 / 圆锥面片（x0→x1 半径 r0→r1；圆周角 a0→a1）。
 * 角度 a 从 +y（正上方）向 +z（朝观察者）为正：点 = (x, r cos a, r sin a)。
 * uv：u 沿轴向（canvas x = 轴向），v=1−j/segA（flipY 后 canvas 顶部 = a0，底部 = a1）。
 */
function ringGeometry(x0, x1, r0, r1, a0, a1, segX = 1, segA = 64) {
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= segX; i++) {
    const u = i / segX, x = x0 + (x1 - x0) * u, r = r0 + (r1 - r0) * u;
    for (let j = 0; j <= segA; j++) {
      const v = j / segA, a = a0 + (a1 - a0) * v;
      pos.push(x, r * Math.cos(a), r * Math.sin(a));
      uv.push(u, 1 - v);
    }
  }
  const row = segA + 1;
  for (let i = 0; i < segX; i++) {
    for (let j = 0; j < segA; j++) {
      const a = i * row + j, b = a + row;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/* ══════════════════════════ 场景 */

export class LengthBench {
  constructor(canvas) {
    this.canvas = canvas;
    this.state = { kind: 'ruler', pos: 37.4, view: 'iso' };
    this._initRenderer();
    this._initScene();
    this._buildTable();
    this._buildRuler();
    this._buildCaliper();
    this._buildMicro();
    this.setKind('ruler');
    this.setPos('ruler', 37.4);
    this.resize();
    this.animate();
  }

  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = theme.scene.exposure;
  }

  _initScene() {
    const w = this.canvas.clientWidth || 900, h = this.canvas.clientHeight || 620;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(36, w / h, 0.01, 30);
    this.camera.position.set(0.18, 0.80, 1.35);
    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.12;
    this.controls.maxDistance = 4;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(0, 0.02, 0.05);

    this._makeEnv();
    const S = theme.scene;
    this.hemi = new THREE.HemisphereLight(0xbfd8e8, 0x101820, S.hemi);
    this.scene.add(this.hemi);
    this.keyLight = new THREE.DirectionalLight(0xffffff, S.key);
    this.keyLight.position.set(0.5, 1.3, 0.9);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 0.05;
    this.keyLight.shadow.camera.far = 4;
    const d = 1.0;
    this.keyLight.shadow.camera.left = -d; this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d; this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.bias = -0.0008;
    this.scene.add(this.keyLight);
    this.rimLight = new THREE.DirectionalLight(0x7fd8ff, S.rim);
    this.rimLight.position.set(-0.9, 0.7, -0.7);
    this.scene.add(this.rimLight);

    this.floorMat = new THREE.MeshStandardMaterial({ color: S.floor, roughness: 0.95, metalness: 0.05 });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), this.floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = FLOOR_Y;
    floor.receiveShadow = true;
    this.scene.add(floor);
    this._makeGrid();
  }

  _makeEnv() {
    const cv = document.createElement('canvas');
    cv.width = 128; cv.height = 256;
    const c = cv.getContext('2d');
    const g = c.createLinearGradient(0, 0, 0, 256);
    if (theme.name === 'light') {
      g.addColorStop(0, '#ffffff'); g.addColorStop(0.42, '#f1f6fa');
      g.addColorStop(0.52, '#ffffff'); g.addColorStop(0.57, '#c8d4dd');
      g.addColorStop(1, '#8999a6');
    } else {
      g.addColorStop(0, '#dceaf5'); g.addColorStop(0.44, '#9fb6c7');
      g.addColorStop(0.52, '#33444f'); g.addColorStop(0.58, '#131c24');
      g.addColorStop(1, '#070c11');
    }
    c.fillStyle = g; c.fillRect(0, 0, 128, 256);
    const tex = new THREE.CanvasTexture(cv);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envRT = pmrem.fromEquirectangular(tex);
    this.scene.environment = this.envRT.texture;
    tex.dispose(); pmrem.dispose();
  }

  _makeGrid() {
    const S = theme.scene;
    this.grid = new THREE.GridHelper(6, 60, S.gridMajor, S.gridMinor);
    this.grid.position.y = FLOOR_Y + 0.001;
    this.grid.material.transparent = true;
    this.grid.material.opacity = S.gridOpacity;
    this.scene.add(this.grid);
  }

  _mesh(geo, mat, parent, x = 0, y = 0, z = 0) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = true; m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  /** 任意 Shape 在 x–z 平面内沿 −y 挤出（底 = yTop − thickness） */
  _extrudeShape(shape, thickness, mat, parent, yTop) {
    const geo = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false });
    const m = new THREE.Mesh(geo, mat);
    m.rotation.x = Math.PI / 2;   // 局部 (x, y) → 世界 (x, z)，挤出方向 → −y
    m.position.y = yTop;
    m.castShadow = true; m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  /** 在 x–z 平面画多边形并沿 −y 挤出（C 形尺架、简单块体） */
  _plate(points, thickness, mat, parent, yTop) {
    const shape = new THREE.Shape();
    points.forEach(([x, z], i) => (i ? shape.lineTo(x, z) : shape.moveTo(x, z)));
    shape.closePath();
    return this._extrudeShape(shape, thickness, mat, parent, yTop);
  }

  /**
   * 楔形量爪：x–z 多边形挤出后按 thin(px, pz) ∈ (0,1] 绕中面收拢厚度 ——
   * 根部满厚、刃口逐渐压扁成薄刃（量爪不再是等厚平板）。
   * 局部坐标：形状 (x, z) 在局部 XY、挤出深度 ez 在局部 Z（0 = 顶面）；rotation.x = π/2 后世界 y = yTop − ez。
   */
  _wedgePlate(points, thickness, mat, parent, yTop, thin) {
    const shape = new THREE.Shape();
    points.forEach(([x, z], i) => (i ? shape.lineTo(x, z) : shape.moveTo(x, z)));
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false });
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i), pz = pos.getY(i), ez = pos.getZ(i);
      const k = Math.max(0.12, Math.min(1, thin(px, pz)));
      pos.setZ(i, thickness / 2 - (thickness / 2 - ez) * k);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, mat);
    m.rotation.x = Math.PI / 2;
    m.position.y = yTop;
    m.castShadow = true; m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  /** 沿 x 轴的圆柱 / 圆台：rRight 在 +x 端，rLeft 在 −x 端 */
  _cylX(parent, rRight, rLeft, len, mat, xCenter, y = 0, z = 0, seg = 40) {
    const m = this._mesh(new THREE.CylinderGeometry(rRight, rLeft, len, seg), mat, parent, xCenter, y, z);
    m.rotation.z = -Math.PI / 2;
    return m;
  }

  /** 十字槽盘头螺钉（顶面在 yTop） */
  _screw(parent, x, z, yTop, r = 0.0022, mat) {
    this._mesh(new THREE.CylinderGeometry(r, r, 0.0011, 20), mat, parent, x, yTop + 0.00055, z);
    const slot = new THREE.MeshStandardMaterial({ color: 0x10171d, roughness: 0.7, metalness: 0.3 });
    for (const a of [0.5, 0.5 + Math.PI / 2]) {
      const s = this._mesh(new THREE.BoxGeometry(r * 1.5, 0.00035, r * 0.34), slot, parent, x, yTop + 0.00116, z);
      s.rotation.y = a;
    }
  }

  _buildTable() {
    const S = theme.scene;
    this.tableMat = new THREE.MeshStandardMaterial({ color: S.table, roughness: 0.78, metalness: 0.06 });
    this.table = this._mesh(new THREE.BoxGeometry(TABLE_W, TABLE_TH, TABLE_D), this.tableMat, this.scene, 0, -TABLE_TH / 2, 0);
    const legMat = new THREE.MeshStandardMaterial({ color: DARK, roughness: 0.6, metalness: 0.4 });
    for (const [x, z] of FEET) {
      this._mesh(new THREE.BoxGeometry(0.045, LEG_H, 0.045), legMat, this.scene, x, -TABLE_TH - LEG_H / 2, z);
    }
  }

  // ─────────────────────── 01 米尺（薄板在下贴台面、米尺压在薄板之上；零刻线对薄板左边缘）
  _buildRuler() {
    const g = new THREE.Group();
    g.position.set(...ORIGIN.ruler);
    this.scene.add(g);
    this.rulerGroup = g;

    const T = 0.0025;                        // 薄板厚 2.5 mm（在下）
    const RW = 0.005;                        // 米尺厚 5 mm（在薄板之上）
    const steel = new THREE.MeshStandardMaterial({ color: STEEL, roughness: 0.34, metalness: 0.82 });
    const plateMat = new THREE.MeshStandardMaterial({ color: 0x4e5a66, roughness: 0.42, metalness: 0.80 });

    // 米尺：底面贴在薄板上表面（y = T），左端零刻线在 x = 0
    this._mesh(new THREE.BoxGeometry(0.225, RW, 0.032), steel, g, 0.105, T + RW / 2, 0);
    // 刻度面（贴图 0~200 mm，左端 x=0 对准零刻线）
    const face = new THREE.Mesh(
      new THREE.PlaneGeometry(0.20, 0.029),
      new THREE.MeshBasicMaterial({ map: scaleTexture(200, 10, 170, 'mm') }),
    );
    face.rotation.x = -Math.PI / 2;
    face.position.set(0.10, T + RW + 0.0002, 0);
    g.add(face);
    // 零点标记
    const zero = new THREE.Mesh(
      new THREE.BoxGeometry(0.0012, 0.001, 0.035),
      new THREE.MeshBasicMaterial({ color: theme.scene.colors.cyan }),
    );
    zero.position.set(0, T + RW + 0.0004, 0); g.add(zero);
    this.rulerZero = zero;

    // 被测薄板（在下，贴台面）：长 30~150 mm、宽 46 mm、厚 2.5 mm；左边缘在 x = 0
    this.rulerBlock = this._mesh(new THREE.BoxGeometry(1, T, 0.046), plateMat, g, 0.0374, T / 2, 0);
    // 薄板右端（被测边）：红色标记，薄板比米尺宽，两侧露出米尺之外可见
    this.rulerEdge = new THREE.Mesh(
      new THREE.BoxGeometry(0.0011, T + 0.0004, 0.047),
      new THREE.MeshBasicMaterial({ color: theme.scene.colors.rose }),
    );
    this.rulerEdge.position.set(0.0374, (T + 0.0004) / 2, 0); g.add(this.rulerEdge);
  }

  // ─────────────────────── 02 游标卡尺（平放台面；俯视下侧 +z = 外量爪，上侧 −z = 内量爪，测量面朝外）
  _buildCaliper() {
    const g = new THREE.Group();
    g.position.set(...ORIGIN.caliper);
    this.scene.add(g);
    this.caliperGroup = g;

    const steel = new THREE.MeshStandardMaterial({ color: 0xa7b3bd, roughness: 0.36, metalness: 0.84 });
    const frameMat = new THREE.MeshStandardMaterial({ color: 0xb4c0ca, roughness: 0.30, metalness: 0.88 });
    const jawMat = new THREE.MeshStandardMaterial({ color: 0x93a0ab, roughness: 0.40, metalness: 0.82 });
    const carbide = new THREE.MeshStandardMaterial({ color: 0xf1f4f6, roughness: 0.22, metalness: 0.30 });
    const screw = new THREE.MeshStandardMaterial({ color: 0x2c363f, roughness: 0.45, metalness: 0.85 });
    const knurl = (ru = 1, rv = 1) => {
      const t = knurlTexture();
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(ru, rv);
      return new THREE.MeshStandardMaterial({ map: t, color: 0xffffff, roughness: 0.48, metalness: 0.62 });
    };

    /* 尺身（16 mm 宽 × 5 mm 厚，底面贴台面 y = 0）——主尺 0 刻线在 x = 0.012 */
    this._mesh(new THREE.BoxGeometry(0.172, 0.005, 0.016), steel, g, 0.082, 0.0025, 0);
    const face = new THREE.Mesh(
      new THREE.PlaneGeometry(0.150, 0.016),
      new THREE.MeshBasicMaterial({ map: caliperScaleTexture(150, 10, 160) }),
    );
    face.rotation.x = -Math.PI / 2;
    face.position.set(0.087, 0.00515, 0);
    g.add(face);

    /* 固定部分：根部基板（略厚于尺身）+ 外量爪（白刃）+ 内量爪（尖叶） */
    this._plate([
      [-0.016, -0.011], [-0.014, -0.014], [0.012, -0.014], [0.012, 0.014],
      [-0.014, 0.014], [-0.016, 0.011],
    ], 0.0056, jawMat, g, 0.0056);
    const brand = new THREE.Mesh(
      new THREE.PlaneGeometry(0.0125, 0.0067),
      new THREE.MeshBasicMaterial({ map: brandTexture(), transparent: true }),
    );
    brand.rotation.x = -Math.PI / 2;
    brand.position.set(-0.0055, 0.00566, 0.0005);
    g.add(brand);

    // ★ 刃口渐变薄：外量爪沿 z 向爪尖（0.026 → 0.0605）由满厚 5 mm 压扁到约 1/3；内量爪向远端刀尖与测量面双向收拢
    const clamp01 = (u) => Math.min(1, Math.max(0, u));
    const thinOuter = (px, pz) => 1 - 0.66 * clamp01((pz - 0.026) / (0.0605 - 0.026));
    const thinInFixed = (px, pz) => 1 - 0.52 * clamp01((-0.011 - pz) / 0.021) - 0.26 * clamp01((0.0195 - px) / 0.0075);
    const thinInMove = (px, pz) => 1 - 0.52 * clamp01((-0.011 - pz) / 0.021) - 0.26 * clamp01((px - 0.0045) / 0.0075);

    // 固定内量爪（−z 侧 / 俯视上侧）：★ 测量面在 x = 0.012 朝 −x，与外量爪反向
    // 刀身向右伸出、内侧凹弧收向刀尖（与外量爪刀口相背；合拢时与活动内量爪背靠背成一枚叶片）
    this._wedgePlate([
      [0.012, -0.010], [0.012, -0.032], [0.0131, -0.031], [0.01395, -0.0295],
      [0.01499, -0.027], [0.0160, -0.024], [0.01688, -0.021], [0.01766, -0.018],
      [0.01839, -0.015], [0.01907, -0.012], [0.0195, -0.010],
    ], 0.004, jawMat, g, 0.0045, thinInFixed);
    // 固定外量爪（+z 侧 / 俯视下侧）：测量面 x = 0.012 朝 +x（朝活动爪），刃口向左斜收
    this._wedgePlate([
      [0.012, 0.008], [0.012, 0.058], [0.0108, 0.0605], [0.0040, 0.0605],
      [-0.0008, 0.046], [-0.0065, 0.031], [-0.0125, 0.018], [-0.016, 0.014],
    ], 0.005, jawMat, g, 0.005, thinOuter);
    // 硬质合金白刃（嵌在爪尖）：与爪体同一条楔面逐渐压扁，不再是等厚方块
    this._wedgePlate([
      [0.0065, 0.0435], [0.012, 0.0435], [0.012, 0.0608], [0.0065, 0.0608],
    ], 0.0054, carbide, g, 0.0054, thinOuter);

    /* 活动部分（随读数平移 L）：外量爪 / 内量爪 / 左端开口的游标框 */
    const mv = new THREE.Group();
    g.add(mv);
    this.caliperMove = mv;

    // 活动内量爪（−z 侧）：★ 测量面在局部 x = 0.012 朝 +x（朝外），刀身向左；较固定爪略高 1.5 mm，
    // 开口小时从上方看活动爪在前（两片刀叶上下错层，可像实物一样互相越过）
    this._wedgePlate([
      [0.012, -0.010], [0.012, -0.032], [0.0109, -0.031], [0.01005, -0.0295],
      [0.00901, -0.027], [0.0080, -0.024], [0.00712, -0.021], [0.00634, -0.018],
      [0.00561, -0.015], [0.00493, -0.012], [0.0045, -0.010],
    ], 0.004, jawMat, mv, 0.0065, thinInMove);
    // 活动外量爪（+z 侧）：测量面局部 x = 0.012 朝 −x，刃口向右斜收
    this._wedgePlate([
      [0.012, 0.008], [0.012, 0.058], [0.0132, 0.0605], [0.0200, 0.0605],
      [0.0248, 0.046], [0.0305, 0.031], [0.0365, 0.018], [0.040, 0.014], [0.040, 0.008],
    ], 0.005, jawMat, mv, 0.005, thinOuter);
    this._wedgePlate([
      [0.012, 0.0435], [0.0175, 0.0435], [0.0175, 0.0608], [0.012, 0.0608],
    ], 0.0054, carbide, mv, 0.0054, thinOuter);

    // 游标框：上/下横梁 + 右立板，**左端开口**（旧版左立板在俯视里是一条横在刻度上的边框，已去掉）；
    // 框宽 27 mm（只比 16 mm 尺身每侧宽出 5.5 mm，与实物一致），窗口里直接露出主尺
    const frameShape = new THREE.Shape();
    frameShape.moveTo(0.003, -0.0135); frameShape.lineTo(0.064, -0.0135);
    frameShape.lineTo(0.064, 0.0135); frameShape.lineTo(0.003, 0.0135);
    frameShape.lineTo(0.003, 0.0072); frameShape.lineTo(0.0615, 0.0072);
    frameShape.lineTo(0.0615, -0.0072); frameShape.lineTo(0.003, -0.0072);
    frameShape.closePath();
    this._extrudeShape(frameShape, 0.0075, frameMat, mv, 0.0075);
    // 上横梁外侧的发黑压条（实物照片里压在银框上方的深色钢条）
    const darkBar = new THREE.MeshStandardMaterial({ color: 0x4f5b66, roughness: 0.44, metalness: 0.82 });
    this._mesh(new THREE.BoxGeometry(0.0605, 0.0007, 0.0052), darkBar, mv, 0.0335, 0.00785, -0.0108);

    // 游标刻线（近侧横梁上表面；0 刻线在局部 x = 0.012，正是活动爪测量面）
    const vern = new THREE.Mesh(
      new THREE.PlaneGeometry(0.050, 0.006),
      new THREE.MeshBasicMaterial({ map: vernierTexture() }),
    );
    vern.rotation.x = -Math.PI / 2;
    vern.position.set(0.0365, 0.00756, 0.0099);
    mv.add(vern);

    // 上下横梁各三颗十字槽螺钉（上排钉在深色压条上，下排在银框上）
    for (const sx of [0.0135, 0.0335, 0.0535]) {
      this._screw(mv, sx, -0.0108, 0.0082, 0.0019, screw);
      this._screw(mv, sx, 0.0106, 0.0075, 0.0019, screw);
    }
    // ★ 上横梁中部滚花锁紧钮：装在框的**背面（−z 侧）**，轴线沿 z 向后伸出（旧版立在梁顶，已向后翻转 90°）
    const lockY = 0.0047, lockZ = -0.0135;
    this._mesh(new THREE.CylinderGeometry(0.0021, 0.0021, 0.0080, 16), screw, mv, 0.0335, lockY, lockZ - 0.0040)
      .rotation.x = Math.PI / 2;
    this._mesh(new THREE.CylinderGeometry(0.0060, 0.0060, 0.0052, 36), knurl(1, 1), mv, 0.0335, lockY, lockZ - 0.0106)
      .rotation.x = Math.PI / 2;
    // 钮外端面（朝 −z）与一字槽（细窄刻槽）
    const knobFace = new THREE.Mesh(new THREE.CircleGeometry(0.0060, 36), steel);
    knobFace.rotation.y = Math.PI; knobFace.position.set(0.0335, lockY, -0.02672); mv.add(knobFace);
    this._mesh(new THREE.BoxGeometry(0.0086, 0.0007, 0.00028),
      new THREE.MeshStandardMaterial({ color: 0x232c34, roughness: 0.7, metalness: 0.3 }),
      mv, 0.0335, lockY, -0.02686).rotation.z = 0.5;
    // 近侧右端滚花圆滚轮（平躺，轮缘露在框外）
    const rollerY = 0.0026;
    this._mesh(new THREE.CylinderGeometry(0.0078, 0.0078, 0.0052, 40, 1, true), knurl(2, 1), mv, 0.054, rollerY, 0.0175);
    const rollerTop = new THREE.Mesh(new THREE.CircleGeometry(0.0078, 40), steel);
    rollerTop.rotation.x = -Math.PI / 2; rollerTop.position.set(0.054, 0.00525, 0.0175); mv.add(rollerTop);
    this._mesh(new THREE.CylinderGeometry(0.0024, 0.0024, 0.0007, 20), screw, mv, 0.054, 0.00555, 0.0175);

    /* 右端挡板（两颗螺钉）与测深杆（挂在游标框上，随读数从挡板伸出 = 读数） */
    this._mesh(new THREE.BoxGeometry(0.008, 0.0052, 0.016), steel, g, 0.166, 0.0026, 0);
    for (const sz of [-0.0045, 0.0045]) this._screw(g, 0.166, sz, 0.0052, 0.0020, screw);
    this.caliperRodLen = 0.060;                // 杆长 60 mm，读数 0 时整根藏进尺身、端面与挡板齐平
    this.caliperRodEnd = 0.170;                // 挡板外端面 x
    this.caliperRod = this._mesh(
      new THREE.BoxGeometry(this.caliperRodLen, 0.0028, 0.0045), steel, g,
      this.caliperRodEnd - this.caliperRodLen / 2, 0.0022, -0.0015,
    );

    /* 被测工件：夹在固定/活动外量爪的测量面之间（x = 0.012 → 0.012 + L） */
    this.caliperBlock = this._mesh(
      new THREE.BoxGeometry(1, 0.006, 0.012),
      new THREE.MeshStandardMaterial({ color: 0xc2a26a, roughness: 0.34, metalness: 0.85 }),
      g, 0.02, 0.003, 0.050,
    );
  }

  // ─────────────────────── 03 螺旋测微器（平放台面，尺架弧在近侧、开口朝 −z，螺杆轴沿 x）
  _buildMicro() {
    const g = new THREE.Group();
    g.position.set(...ORIGIN.micro);
    this.scene.add(g);
    this.microGroup = g;

    const AXIS_Y = 0.0088, AXIS_Z = 0.0080;
    const SLEEVE_ZERO = 0.0355;               // 套筒 0 刻线的 x（棘轮端为 +x）
    const castMat = (ru = 28, rv = 28) => {
      const t = castTexture();
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(ru, rv);
      return new THREE.MeshStandardMaterial({ map: t, color: 0xffffff, roughness: 0.68, metalness: 0.36 });
    };
    const steel = new THREE.MeshStandardMaterial({ color: 0xaab6c0, roughness: 0.32, metalness: 0.86 });
    const darkSteel = new THREE.MeshStandardMaterial({ color: 0x7c8994, roughness: 0.40, metalness: 0.82 });
    const black = new THREE.MeshStandardMaterial({ color: 0x1a2025, roughness: 0.52, metalness: 0.35 });
    const plateMat = new THREE.MeshStandardMaterial({ color: 0x14171a, roughness: 0.58, metalness: 0.12 });
    const screwMat = new THREE.MeshStandardMaterial({ color: 0x39434c, roughness: 0.42, metalness: 0.86 });
    const knurl = (ru, rv) => {
      const t = knurlTexture();
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(ru, rv);
      return new THREE.MeshStandardMaterial({ map: t, color: 0xffffff, roughness: 0.46, metalness: 0.62 });
    };

    /* C 形尺架：左臂(持测砧) + 右臂(主轴套/锁紧扳手) + 下弧；宽 53 mm、高 49 mm、厚 11 mm */
    const innerU = [], outerU = [];
    for (let i = 0; i <= 22; i++) {
      const u = Math.PI + (Math.PI * i) / 22;
      innerU.push([0.0035 + 0.0115 * Math.cos(u), 0.022 - 0.0115 * Math.sin(u)]);
    }
    for (let i = 0; i <= 26; i++) {
      const v = (Math.PI * i) / 26;
      outerU.push([0.0045 + 0.0265 * Math.cos(v), 0.022 + 0.027 * Math.sin(v)]);
    }
    this._plate([
      [-0.022, -0.0005], [-0.008, -0.0005], ...innerU,
      [0.015, -0.001], [0.031, -0.001], ...outerU,
    ], 0.011, castMat(28, 28), g, 0.011);

    // 左臂顶块（略高，托住测砧套环）与右臂方形主轴座（略高、略突出）
    this._mesh(new THREE.BoxGeometry(0.0142, 0.0118, 0.012), castMat(3, 2), g, -0.0148, 0.0059, 0.0045);
    this._mesh(new THREE.BoxGeometry(0.0175, 0.0122, 0.0235), castMat(4, 4), g, 0.0228, 0.0061, 0.0095);

    /* 黑色护板（贴在下弧顶面，沿弧带）：外/内同为椭圆弧，两端斜边收口 */
    const plateShape = new THREE.Shape();
    const nP = 26;
    for (let i = 0; i <= nP; i++) {
      const v = 0.05 * Math.PI + (0.90 * Math.PI * i) / nP;
      const x = 0.0045 + 0.0225 * Math.cos(v), z = 0.022 + 0.0235 * Math.sin(v);
      i ? plateShape.lineTo(x, z) : plateShape.moveTo(x, z);
    }
    for (let i = nP; i >= 0; i--) {
      const v = 0.05 * Math.PI + (0.90 * Math.PI * i) / nP;
      plateShape.lineTo(0.0035 + 0.0135 * Math.cos(v), 0.022 + 0.0145 * Math.sin(v));
    }
    plateShape.closePath();
    this._extrudeShape(plateShape, 0.0012, plateMat, g, 0.0122);
    this._screw(g, -0.006, 0.037, 0.0122, 0.0028, screwMat);
    this._screw(g, 0.015, 0.037, 0.0122, 0.0028, screwMat);
    const emblem = new THREE.Mesh(
      new THREE.PlaneGeometry(0.012, 0.0075),
      new THREE.MeshBasicMaterial({ map: emblemTexture(), transparent: true }),
    );
    emblem.rotation.x = -Math.PI / 2;
    emblem.position.set(0.0045, 0.01226, 0.0410);
    g.add(emblem);

    /* 测砧（固定在左臂上，端面 x = 0）+ 套环 */
    this._cylX(g, 0.0023, 0.0023, 0.010, steel, -0.005, AXIS_Y, AXIS_Z);
    this._cylX(g, 0.0036, 0.0042, 0.0045, darkSteel, -0.0085, AXIS_Y, AXIS_Z);
    /* 右臂内侧主轴导套 */
    this._cylX(g, 0.0042, 0.0042, 0.0038, darkSteel, 0.014, AXIS_Y, AXIS_Z);

    /* 被测试件：夹在测砧端面 x=0 与螺杆端面 x=pos 之间（0~10 mm），★ 与螺杆同轴（y = AXIS_Y） */
    this.microBlock = this._mesh(
      new THREE.BoxGeometry(1, 0.007, 0.007),
      new THREE.MeshStandardMaterial({ color: 0xc2a26a, roughness: 0.34, metalness: 0.85 }),
      g, 0.004, AXIS_Y, AXIS_Z,
    );

    /* 测微螺杆：随读数沿 +x 平移，端面 x = 读数 */
    const spindle = new THREE.Group(); g.add(spindle);
    this.microSpindle = spindle;
    this._cylX(spindle, 0.0027, 0.0027, 0.034, steel, 0.017, AXIS_Y, AXIS_Z);

    /* 固定套筒（33.5 ~ 65 mm）+ 贴在上半圈的轴向刻度面片 */
    this._cylX(g, 0.0082, 0.0082, 0.0035, darkSteel, 0.0325, AXIS_Y, AXIS_Z);
    this._cylX(g, 0.0068, 0.0068, 0.0305, steel, 0.04925, AXIS_Y, AXIS_Z);
    const scalePatch = new THREE.Mesh(
      ringGeometry(0.0345, 0.0645, 0.00692, 0.00692, -0.2, 1.4, 1, 36),
      new THREE.MeshStandardMaterial({ map: sleeveScaleTexture(), roughness: 0.5, metalness: 0.32 }),
    );
    scalePatch.position.set(0, AXIS_Y, AXIS_Z);
    g.add(scalePatch);

    /* 锁紧扳手：右臂顶面的偏心圆座 + 斜向近侧的黑色扳杆 */
    const lockX = 0.0205, lockZ = 0.0055;
    this._mesh(new THREE.CylinderGeometry(0.0039, 0.0039, 0.003, 24), black, g, lockX, 0.0137, lockZ);
    this._screw(g, lockX, lockZ, 0.0152, 0.0017, darkSteel);
    const lever = this._mesh(new THREE.BoxGeometry(0.0036, 0.0032, 0.0165), black, g, 0.0243, 0.0141, 0.0108);
    lever.rotation.y = Math.atan2(0.009, 0.011);
    this._mesh(new THREE.SphereGeometry(0.0023, 16, 12), black, g, 0.0297, 0.0141, 0.0167);

    /* 微分筒组：随读数平移（x = SLEEVE_ZERO + 读数）并绕轴转动；斜切面刻度 + 滚花握柄 + 棘轮 */
    const drumPivot = new THREE.Group();
    drumPivot.position.set(SLEEVE_ZERO, AXIS_Y, AXIS_Z);
    g.add(drumPivot);
    this.microDrum = drumPivot;

    const bevel = new THREE.Mesh(
      ringGeometry(0, 0.0075, 0.0080, 0.0090, -Math.PI, Math.PI, 1, 120),
      new THREE.MeshStandardMaterial({ map: drumScaleTexture(), roughness: 0.36, metalness: 0.42 }),
    );
    drumPivot.add(bevel);
    this._cylX(drumPivot, 0.0090, 0.0090, 0.018, knurl(4, 2), 0.0165);
    this._cylX(drumPivot, 0.0086, 0.0090, 0.0016, steel, 0.0263);
    this._cylX(drumPivot, 0.0050, 0.0050, 0.007, darkSteel, 0.0306);
    this._cylX(drumPivot, 0.0058, 0.0058, 0.0095, knurl(1.6, 0.9), 0.03835);
    this._cylX(drumPivot, 0.0046, 0.0058, 0.0032, steel, 0.04465);
  }

  // ═══════════════════════ 状态 → 三维

  setKind(kind) {
    if (!['ruler', 'caliper', 'micro'].includes(kind)) return;
    this.state.kind = kind;
    this.rulerGroup.visible = kind === 'ruler';
    this.caliperGroup.visible = kind === 'caliper';
    this.microGroup.visible = kind === 'micro';
    // ★ 每台仪器各自记住自己的读数位置（切页签时不能拿上一台的位置）
    if (this.posMap) this.state.pos = this.posMap[kind];
    this.setPos(kind, this.state.pos);
  }

  /** 设置当前仪器的量值（mm），联动全部可动部件 */
  setPos(kind, mm) {
    if (!this.posMap) this.posMap = { ruler: 37.4, caliper: 12.34, micro: 5.000 };
    this.posMap[kind] = mm;
    this.state.pos = mm;
    if (kind === 'ruler') {
      const L = Math.max(0.03, mm / 1000);
      this.rulerBlock.scale.x = L;
      this.rulerBlock.position.x = L / 2;
      this.rulerEdge.position.x = L;
    } else if (kind === 'caliper') {
      const p = caliperParts(mm);
      const L = p.value / 1000;
      this.caliperMove.position.x = L;
      // 固定量爪测量面在 x=0.012，活动量爪测量面在 x=0.012+L（内、外量爪同一位移）
      this.caliperBlock.scale.x = Math.max(0.002, L);
      this.caliperBlock.position.x = 0.012 + L / 2;
      // 测深杆随游标框平移：右端伸出挡板外端面的长度 = 读数 L
      this.caliperRod.position.x = this.caliperRodEnd + L - this.caliperRodLen / 2;
    } else {
      const p = microParts(mm);
      const x = p.value / 1000;
      this.microSpindle.position.x = x;
      this.microBlock.visible = x > 0.0004;
      this.microBlock.scale.x = Math.max(0.0004, x);
      this.microBlock.position.x = x / 2;
      // 微分筒与螺杆一体：沿轴平移（露出的套筒刻度变长）+ 绕轴转动（每格 2π/50）
      this.microDrum.position.x = 0.0355 + x;
      // 套筒基准线在 a = 0.6 rad（套筒刻度面片中心，筒顶偏观察者）；a'(i) = θ + 2πi/50 → 令第 drum 格正对基准线
      this.microDrum.rotation.x = 0.6 - (p.drum / INSTR.micro.drumDivs) * Math.PI * 2;
    }
  }

  setView(name) {
    const k = this.state.kind;
    const O = ORIGIN[k];
    // 米尺：薄板长度可变（30~150 mm），特写/俯视按当前板长取景，水平方向刚好容纳 0 ~ L
    const tanH = Math.tan((this.camera.fov * Math.PI) / 360);
    const halfW = Math.max(0.2, tanH * (this.camera.aspect || 1));
    const Lr = Math.min(0.15, Math.max(0.03, (k === 'ruler' ? this.state.pos : 37.4) / 1000));
    const rCx = Lr / 2;
    const dTop = Math.max(0.15, (Lr + 0.055) / (2 * halfW * 0.96));
    const dClo = Math.max(0.16, (Lr + 0.055) / (2 * halfW));
    // 各仪器的特写机位与俯视机位（俯视取仪器平面中心）
    const CLOSE = {
      ruler: {
        p: [O[0] + rCx, 0.008 + 0.62 * dClo, O[2] + 0.76 * dClo],
        t: [O[0] + rCx, 0.006, O[2]],
      },
      caliper: { p: [O[0] + 0.075, 0.225, O[2] + 0.245], t: [O[0] + 0.072, 0.006, O[2] + 0.024] },
      micro: { p: [O[0] + 0.031, 0.155, O[2] + 0.165], t: [O[0] + 0.034, 0.007, O[2] + 0.026] },
    };
    const TOP = {
      ruler: { p: [O[0] + rCx, dTop, O[2] + 0.0005], t: [O[0] + rCx, 0, O[2]] },
      caliper: { p: [O[0] + 0.082, 0.36, O[2] + 0.023], t: [O[0] + 0.082, 0, O[2] + 0.022] },
      micro: { p: [O[0] + 0.034, 0.26, O[2] + 0.023], t: [O[0] + 0.034, 0, O[2] + 0.022] },
    };
    let V = null;
    if (name === 'iso') V = { p: [0.18, 0.72, 1.05], t: [0, 0.02, 0.05] };
    else if (name === 'top') V = TOP[k];
    else if (name === 'ruler') V = CLOSE[k];      // 旧按钮「特写」= 当前仪器特写
    else if (name === k) V = CLOSE[k];
    if (!V) return;
    // ★ 墙钟计时：低帧率（含无头浏览器）下逐帧累加 dt 会把 0.6 s 拖成几秒
    this._camAnim = {
      start: performance.now(), dur: 600,
      p0: this.camera.position.clone(), t0: this.controls.target.clone(),
      p1: new THREE.Vector3(...V.p), t1: new THREE.Vector3(...V.t),
    };
    this.state.view = name;
  }

  _stepCam() {
    const a = this._camAnim;
    if (!a) return;
    const u = Math.min(1, (performance.now() - a.start) / a.dur);
    const e = u * u * (3 - 2 * u);
    this.camera.position.lerpVectors(a.p0, a.p1, e);
    this.controls.target.lerpVectors(a.t0, a.t1, e);
    if (u >= 1) this._camAnim = null;
  }

  applyTheme() {
    const S = theme.scene;
    this.floorMat.color.setHex(S.floor);
    this.tableMat.color.setHex(S.table);
    this.grid.material.color.setHex(S.gridMajor);
    this.grid.material.opacity = S.gridOpacity;
    this.hemi.intensity = S.hemi;
    this.keyLight.intensity = S.key;
    this.rimLight.intensity = S.rim;
    this.renderer.toneMappingExposure = S.exposure;
    if (this.rulerZero) this.rulerZero.material.color.setHex(S.colors.cyan);
    if (this.rulerEdge) this.rulerEdge.material.color.setHex(S.colors.rose);
  }

  resize() {
    const w = this.canvas.clientWidth || 900, h = this.canvas.clientHeight || 620;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  _t0 = 0;
  animate() {
    if (this._stopped) return;
    requestAnimationFrame(() => this.animate());
    const now = performance.now();
    const dt = this._t0 ? Math.min(0.05, (now - this._t0) / 1000) : 0.016;
    this._t0 = now;
    this._stepCam();
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  dispose() { this._stopped = true; }
}
