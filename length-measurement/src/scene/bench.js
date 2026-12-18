/**
 * 长度测量 · 三维仪器台（1 单位 = 1 m）
 *
 * 桌面上并排放三台量具，同一时刻只显示当前选中的一台：
 *   01 米尺        钢直尺 + 被测块，端点对齐零刻线
 *   02 游标卡尺    尺身 + 游标框（50 分度）+ 外量爪夹工件
 *   03 螺旋测微器  C 形尺架 + 测砧 + 螺杆 + 套筒 + 微分筒（50 格）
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
    c.font = `600 ${Math.round(pxPerMm * 1.25)}px "JetBrains Mono", Consolas, monospace`;
    for (let mm = 0; mm <= totalMm; mm++) {
      const x = mm * pxPerMm;
      const big = mm % 10 === 0, mid = mm % 5 === 0;
      c.lineWidth = big ? 2.2 : mid ? 1.6 : 1;
      c.beginPath(); c.moveTo(x, 0); c.lineTo(x, big ? h * 0.42 : mid ? h * 0.30 : h * 0.20); c.stroke();
      if (big) c.fillText(String(mm), x, h * 0.46);
    }
    c.font = `600 ${Math.round(pxPerMm * 1.05)}px sans-serif`;
    c.fillText(unitLabel, w - pxPerMm * 9, h * 0.80);
  });
}

/** 游标：50 格 × 0.98 mm，每 5 格标 0…10（×0.02 mm 后就是 0…0.20 mm） */
function vernierTexture() {
  const px = 20;
  return canvasTex(INSTR.caliper.vernierDivs * 0.98 * px, 150, (c, w, h) => {
    c.fillStyle = '#b9c5ce'; c.fillRect(0, 0, w, h);
    c.strokeStyle = '#16232b'; c.fillStyle = '#16232b';
    c.textAlign = 'center'; c.textBaseline = 'top';
    c.font = '600 20px "JetBrains Mono", Consolas, monospace';
    for (let i = 0; i <= 50; i++) {
      const x = i * 0.98 * px;
      const big = i % 5 === 0;
      c.lineWidth = big ? 2.4 : 1.4;
      c.beginPath(); c.moveTo(x, 0); c.lineTo(x, big ? 62 : 40); c.stroke();
      if (big && i < 50) c.fillText(String(i / 5), x, 70);
    }
    c.font = '600 22px sans-serif';
    c.fillText('0.02 mm', w * 0.5, 112);
  });
}

/** 套筒刻度窗：上排整毫米、下排半毫米，基线在中间 */
function sleeveTexture() {
  return canvasTex(1200, 260, (c, w, h) => {
    c.fillStyle = '#c8d2da'; c.fillRect(0, 0, w, h);
    const base = h * 0.52;
    c.strokeStyle = '#16232b'; c.lineWidth = 3;
    c.beginPath(); c.moveTo(0, base); c.lineTo(w, base); c.stroke();
    c.fillStyle = '#16232b'; c.textAlign = 'center';
    c.font = '600 34px "JetBrains Mono", Consolas, monospace';
    const px = 48;   // 1 mm = 48 px（贴图覆盖 25 mm）
    for (let mm = 0; mm <= 25; mm++) {
      const x = mm * px;
      c.lineWidth = 2.6;
      c.beginPath(); c.moveTo(x, base); c.lineTo(x, base - 62); c.stroke();
      c.fillText(String(mm), x, base - 104);
      if (mm < 25) {
        c.lineWidth = 2;
        c.beginPath(); c.moveTo(x + px / 2, base); c.lineTo(x + px / 2, base + 48); c.stroke();
      }
    }
    c.font = '600 26px sans-serif';
    c.fillText('mm', w - 70, h - 16);
  });
}

/** 微分筒圆周：横向 50 格，纵向是轴向；每 5 格标数 */
function drumTexture() {
  return canvasTex(1024, 320, (c, w, h) => {
    c.fillStyle = '#b7c2cb'; c.fillRect(0, 0, w, h);
    c.strokeStyle = '#16232b'; c.fillStyle = '#16232b';
    c.textAlign = 'center'; c.textBaseline = 'middle';
    const sx = w / 50;
    for (let i = 0; i < 50; i++) {
      const x = (i + 0.5) * sx;
      const big = i % 5 === 0;
      c.lineWidth = big ? 3.2 : 1.8;
      c.beginPath(); c.moveTo(x, 0); c.lineTo(x, big ? h * 0.30 : h * 0.18); c.stroke();
      if (big) {
        c.font = '600 38px "JetBrains Mono", Consolas, monospace';
        c.fillText(String(i), x, h * 0.52);
      }
    }
    c.fillStyle = '#8c99a3'; c.fillRect(0, h * 0.78, w, 3);
  });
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

  _buildTable() {
    const S = theme.scene;
    this.tableMat = new THREE.MeshStandardMaterial({ color: S.table, roughness: 0.78, metalness: 0.06 });
    this.table = this._mesh(new THREE.BoxGeometry(TABLE_W, TABLE_TH, TABLE_D), this.tableMat, this.scene, 0, -TABLE_TH / 2, 0);
    const legMat = new THREE.MeshStandardMaterial({ color: DARK, roughness: 0.6, metalness: 0.4 });
    for (const [x, z] of FEET) {
      this._mesh(new THREE.BoxGeometry(0.045, LEG_H, 0.045), legMat, this.scene, x, -TABLE_TH - LEG_H / 2, z);
    }
  }

  // ─────────────────────── 01 米尺
  _buildRuler() {
    const g = new THREE.Group();
    g.position.set(...ORIGIN.ruler);
    this.scene.add(g);
    this.rulerGroup = g;

    const steel = new THREE.MeshStandardMaterial({ color: STEEL, roughness: 0.34, metalness: 0.82 });
    this._mesh(new THREE.BoxGeometry(0.225, 0.005, 0.032), steel, g, 0.105, 0.0025, 0);
    // 刻度面（贴图 0~200 mm，左端 x=0 对准零刻线）
    const face = new THREE.Mesh(
      new THREE.PlaneGeometry(0.20, 0.029),
      new THREE.MeshBasicMaterial({ map: scaleTexture(200, 10, 170, 'mm') }),
    );
    face.rotation.x = -Math.PI / 2;
    face.position.set(0.10, 0.0052, 0);
    g.add(face);
    // 零点标记
    const zero = new THREE.Mesh(
      new THREE.BoxGeometry(0.0012, 0.001, 0.035),
      new THREE.MeshBasicMaterial({ color: theme.scene.colors.cyan }),
    );
    zero.position.set(0, 0.0056, 0); g.add(zero);
    this.rulerZero = zero;

    // 被测块（左端贴零刻线，右端位置即读数）
    const blockMat = new THREE.MeshStandardMaterial({ color: STEEL_D, roughness: 0.3, metalness: 0.85 });
    this.rulerBlock = this._mesh(new THREE.BoxGeometry(0.05, 0.010, 0.013), blockMat, g, 0.025, 0.0102, 0.002);
    this.rulerEdge = new THREE.Mesh(
      new THREE.BoxGeometry(0.0012, 0.011, 0.014),
      new THREE.MeshBasicMaterial({ color: theme.scene.colors.rose }),
    );
    this.rulerEdge.position.set(0.05, 0.0102, 0.002); g.add(this.rulerEdge);
  }

  // ─────────────────────── 02 游标卡尺
  _buildCaliper() {
    const g = new THREE.Group();
    g.position.set(...ORIGIN.caliper);
    this.scene.add(g);
    this.caliperGroup = g;

    const steel = new THREE.MeshStandardMaterial({ color: STEEL, roughness: 0.32, metalness: 0.85 });
    const dark = new THREE.MeshStandardMaterial({ color: STEEL_D, roughness: 0.4, metalness: 0.8 });
    // 尺身
    this._mesh(new THREE.BoxGeometry(0.215, 0.009, 0.024), steel, g, 0.105, 0.0045, 0);
    const face = new THREE.Mesh(
      new THREE.PlaneGeometry(0.20, 0.022),
      new THREE.MeshBasicMaterial({ map: scaleTexture(200, 10, 150, 'mm') }),
    );
    face.rotation.x = -Math.PI / 2;
    face.position.set(0.10, 0.0092, 0);
    g.add(face);

    // 固定外量爪（测量面 x = 0.010）+ 内量爪
    this._mesh(new THREE.BoxGeometry(0.006, 0.034, 0.018), dark, g, 0.007, 0.026, 0);
    this._mesh(new THREE.BoxGeometry(0.005, 0.016, 0.009), dark, g, -0.002, 0.055, 0.004);
    // 活动量爪 + 游标框（随读数移动）
    const mv = new THREE.Group();
    g.add(mv);
    this.caliperMove = mv;
    this._mesh(new THREE.BoxGeometry(0.006, 0.034, 0.018), dark, mv, 0.013, 0.026, 0);
    this._mesh(new THREE.BoxGeometry(0.005, 0.016, 0.009), dark, mv, 0.006, 0.055, 0.004);
    this._mesh(new THREE.BoxGeometry(0.062, 0.014, 0.030), steel, mv, 0.046, 0.013, 0);
    const vern = new THREE.Mesh(
      new THREE.PlaneGeometry(INSTR.caliper.vernierSpan / 1000, 0.020),
      new THREE.MeshBasicMaterial({ map: vernierTexture() }),
    );
    vern.rotation.x = -Math.PI / 2;
    vern.position.set(0.0345, 0.0202, 0);
    mv.add(vern);
    // 紧固螺钉
    const scr = this._mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.012, 20), dark, mv, 0.056, 0.024, 0.010);
    scr.rotation.x = Math.PI / 2;

    // 工件（夹在两外量爪之间）
    this.caliperBlock = this._mesh(
      new THREE.BoxGeometry(0.02, 0.014, 0.015),
      new THREE.MeshStandardMaterial({ color: 0x9fb0bd, roughness: 0.28, metalness: 0.9 }),
      g, 0.020, 0.017, 0,
    );
  }

  // ─────────────────────── 03 螺旋测微器
  _buildMicro() {
    const g = new THREE.Group();
    g.position.set(...ORIGIN.micro);
    this.scene.add(g);
    this.microGroup = g;

    const frame = new THREE.MeshStandardMaterial({ color: DARK, roughness: 0.55, metalness: 0.55 });
    const steel = new THREE.MeshStandardMaterial({ color: STEEL, roughness: 0.30, metalness: 0.86 });
    // C 形尺架（三段梁，开口朝 +x）
    this._mesh(new THREE.BoxGeometry(0.014, 0.110, 0.024), frame, g, -0.034, 0.055, 0);
    this._mesh(new THREE.BoxGeometry(0.100, 0.016, 0.024), frame, g, 0.011, 0.102, 0);
    this._mesh(new THREE.BoxGeometry(0.100, 0.016, 0.024), frame, g, 0.011, 0.010, 0);
    // 绝热护板
    const pad = new THREE.MeshStandardMaterial({ color: 0x222d35, roughness: 0.9, metalness: 0.1 });
    this._mesh(new THREE.BoxGeometry(0.020, 0.090, 0.027), pad, g, -0.034, 0.055, 0);

    // 测砧：右端面 x = 0
    const anvil = this._mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.016, 32), steel, g, -0.008, 0.053, 0);
    anvil.rotation.z = Math.PI / 2;
    // 被测件（夹在 x=0 与 x=pos 之间）
    this.microBlock = this._mesh(
      new THREE.BoxGeometry(0.008, 0.013, 0.013),
      new THREE.MeshStandardMaterial({ color: 0xa6b6c2, roughness: 0.28, metalness: 0.9 }),
      g, 0.004, 0.053, 0,
    );

    // 测微螺杆：随位置平移，端面 x = pos/1000
    const spindle = new THREE.Group(); g.add(spindle);
    this.microSpindle = spindle;
    const rod = this._mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.080, 32), steel, spindle, 0.040, 0.053, 0);
    rod.rotation.z = Math.PI / 2;

    // 固定套筒：圆柱 + 正对相机的刻度窗
    const sleeve = this._mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.032, 40), steel, g, 0.050, 0.053, 0);
    sleeve.rotation.z = Math.PI / 2;
    const win = new THREE.Mesh(
      new THREE.PlaneGeometry(0.030, 0.016),
      new THREE.MeshBasicMaterial({ map: sleeveTexture(), side: THREE.DoubleSide }),
    );
    win.position.set(0.050, 0.053, 0.0112);
    g.add(win);
    // 基准线（固定，不随微分筒转）
    this.microIndex = new THREE.Mesh(
      new THREE.BoxGeometry(0.031, 0.0009, 0.0009),
      new THREE.MeshBasicMaterial({ color: theme.scene.colors.cyan }),
    );
    this.microIndex.position.set(0.050, 0.053, 0.0122);
    g.add(this.microIndex);

    // 微分筒：Group 绕 x 轴整体转（★ 不直接改圆柱 rotation.z，避免欧拉轴倾斜）
    const drumPivot = new THREE.Group();
    drumPivot.position.set(0.081, 0.053, 0);
    g.add(drumPivot);
    this.microDrum = drumPivot;
    const drum = this._mesh(
      new THREE.CylinderGeometry(0.013, 0.013, 0.030, 64),
      new THREE.MeshStandardMaterial({ map: drumTexture(), color: 0xffffff, roughness: 0.38, metalness: 0.6 }),
      drumPivot, 0, 0, 0,
    );
    drum.rotation.z = -Math.PI / 2;
    // 棘轮
    const ratchet = this._mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.014, 24), frame, g, 0.104, 0.053, 0);
    ratchet.rotation.z = Math.PI / 2;
  }

  // ═══════════════════════ 状态 → 三维

  setKind(kind) {
    if (!['ruler', 'caliper', 'micro'].includes(kind)) return;
    this.state.kind = kind;
    this.rulerGroup.visible = kind === 'ruler';
    this.caliperGroup.visible = kind === 'caliper';
    this.microGroup.visible = kind === 'micro';
    this.setPos(kind, this.state.pos);
  }

  /** 设置当前仪器的量值（mm），联动全部可动部件 */
  setPos(kind, mm) {
    this.state.pos = mm;
    if (kind === 'ruler') {
      const L = mm / 1000;
      this.rulerBlock.scale.x = Math.max(0.02, L) / 0.05;
      this.rulerBlock.position.x = L / 2;
      this.rulerEdge.position.x = L;
    } else if (kind === 'caliper') {
      const p = caliperParts(mm);
      this.caliperMove.position.x = p.value / 1000;
      this.caliperBlock.scale.x = Math.max(0.008, p.value / 1000) / 0.02;
      this.caliperBlock.position.x = 0.010 + p.value / 2000;
    } else {
      const p = microParts(mm);
      const x = p.value / 1000;
      this.microSpindle.position.x = x;
      this.microBlock.scale.x = Math.max(0.004, x) / 0.008;
      this.microBlock.position.x = x / 2;
      // 微分筒转一圈 = 0.5 mm；50 格 → 每格 2π/50
      this.microDrum.rotation.x = -(p.drum / INSTR.micro.drumDivs) * Math.PI * 2;
    }
  }

  setView(name) {
    const k = this.state.kind;
    const O = ORIGIN[k];
    const V = {
      iso: { p: [0.18, 0.72, 1.05], t: [0, 0.02, 0.05] },
      ruler: { p: [O[0] + 0.05, 0.30, O[2] + 0.32], t: [O[0] + 0.10, 0.012, O[2]] },
      caliper: { p: [O[0] + 0.12, 0.28, O[2] + 0.30], t: [O[0] + 0.06, 0.022, O[2]] },
      micro: { p: [O[0] + 0.15, 0.20, O[2] + 0.26], t: [O[0] + 0.045, 0.055, O[2]] },
    }[name] || null;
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
    if (this.microIndex) this.microIndex.material.color.setHex(S.colors.cyan);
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
