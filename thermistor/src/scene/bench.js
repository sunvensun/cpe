/**
 * 单臂电桥测 NTC 热敏电阻温度特性 —— 三维实验台（按实拍面板与装置布局复刻，丝印去品牌 / 型号）
 *
 *   · 木质台面
 *   · 左：热学实验仪 —— 奶白面板 + 双色四位显示（测量值绿 / 设置值红 / 加热电流红）、
 *         ▲▼S 三键、加热电流旋钮、左右拨动的加热开关（左开 / 右关，默认关）；下排 热电偶 / 热敏电阻 接线柱 + 信号 / 风扇 / 加热电流 BNC
 *   · 右：桌面卧式直流电阻电桥 —— 前低后高楔形灰壳，奶白面板在倾斜的顶面上（朝观察者倾斜约 13°）：
 *         检流计（表盘丝印 + 实体指针 + 玻璃）、比例旋钮、电源选择旋钮（断 / 3V / 9V / 15V）与电源指示灯、
 *         四级比较臂度盘（×1000 / ×100 / ×10 / ×1）、B / G 按钮、灵敏度 / 调零旋钮、右前 Rx 接线柱
 *         （面板不画外接 / 内接切换与四角螺钉）
 *   · 后：恒温电阻炉（DHT-2A 外形）—— 黑色底座 + 铭牌、抛光炉体、白色炉顶板、
 *         镀铬立柱 + 横臂 + 夹具悬着测温探头组件（三层杆、红黑绞线、顶帽与压帽）；
 *         三处 BNC 插座：炉顶压帽（信号）、夹具块前面（加热电流）、炉座上表面（风扇）
 *   · 线缆：热学仪面板右端三只 BNC（信号 / 风扇 / 加热电流）各用一根黑线分别接到上述三处；
 *         热敏电阻 ⇄ Rx 两根测量线（红 / 黑，默认接好；可点接线柱或左栏按钮取下重接）
 *
 * 坐标：台面 y = 0；x 向右，z 朝观察者。面板画布坐标 px / py 与实体按键位置一一对应。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { clamp } from '../core/thermistor.js';
import { theme } from '../ui/theme.js';
import {
  FONT, MONO, roundRect, rng, woodTexture, brushedTexture, topPlateTexture, stickerTexture,
  drawDisplay, digits4,
} from './textures.js';

const D2R = Math.PI / 180;

// ── 热学实验仪（丝印去品牌 / 型号）
const DHT = {
  x: -0.445, z: 0.075, w: 0.42, h: 0.255, d: 0.30, foot: 0.015,
  pw: 0.398, ph: 0.2405, cy: 0.145, pz: 0.228, W: 1000, H: 604,
};
// ── 直流电阻电桥（桌面卧式：面板在朝观察者倾斜的顶面上）
const QJ = {
  x: 0.405, z: 0.135, w: 0.386, d: 0.318, foot: 0.006, hFront: 0.064, hBack: 0.136,
  pw: 0.350, ph: 0.205, W: 1000, H: 586,
};
const QJ_TILT = Math.atan2(QJ.hBack - QJ.hFront, QJ.d);   // 顶面倾角 ≈ 12.8°
// ── 加热炉与测试架
const FUR = { x: 0.055, z: -0.190, baseX: 0.035, baseZ: -0.185, baseW: 0.25, baseD: 0.28, baseTop: 0.034, r: 0.082, topY: 0.200 };
const PILLAR = { x: -0.060, z: -0.190, top: 0.352, armY: 0.325 };

// 面板 px 坐标（与 _paint* 中丝印一致）
const DHT_PX = {
  pv: [258, 166, 226, 74], sv: [258, 260, 226, 74], cur: [708, 164, 200, 78],
  btnUp: [556, 200], btnDown: [556, 258], btnS: [556, 316],
  knob: [730, 364], heatBtn: [894, 350],
  thJacks: [[116, 486], [186, 486], [300, 486], [370, 486]],
  bnc: [[620, 486], [720, 486], [820, 486]],
};
const QJ_PX = {
  pivot: [132, 166], meter: [52, 22, 160, 154],
  ratio: [355, 130], power: [558, 140], led: [795, 82],
  digits: [[140, 310], [322, 310], [504, 310], [686, 310]],
  B: [148, 486], G: [286, 486], sens: [448, 482], zero: [610, 482],
  rx: [[825, 486], [918, 486]],
};
const RATIO_ANG = [150, 180, 215, 270, 325, 360, 390];
const POWER_ANG = [210, 250, 290, 330];
const SENS_ANG = [150, 110, 70, 30];   // 与丝印双箭头弧（旋钮上方）一致：×1 左上 → ×8 右上
const DIAL_ANG0 = 225;

export class ThermistorBench {
  constructor(canvas) {
    this.canvas = canvas;
    this.disposed = false;
    this.time = 0;
    this.viewName = 'iso';
    this.onPick = null;
    this.pickables = [];
    this.dhtBtns = {};
    this.qjBtns = {};
    this.knobs = {};
    this._rotTargets = {};
    this._dialLocal = [];
    this.camAnim = null;
    this._press = null;
    this._dhtKey = '';
    this._lastBlink = null;
    this._meter = 0;
    this._meterTarget = 0;
    this._heat = 0;
    this._heatTarget = 0;
    this._pendingKey = null;

    this.state = {
      dht: { pv: 22.0, sv: 30.0, current: 0.0, heatOn: false, editing: false },
      qj: { ratioIdx: 4, digits: [1, 0, 0, 0], powerIdx: 0, B: false, G: false, sensIdx: 1 },
      wires: { black: true, red: true },
      pending: null,
    };

    this._initRenderer();
    this._initScene();
    this._buildTable();
    this._buildFurnace();
    this._buildDht();
    this._buildQj();
    this._buildCables();
    this._buildMeasureWires();
    this._bindPick();

    this.resize();
    this.update({});
    this._syncKnobRotations(1);
    this._syncDhtPanel(true);
    this.animate();
  }

  // ═══════════════════════════════════════════ 基础
  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setClearColor(0x000000, 0);
    this.aniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
  }

  _initScene() {
    const w = this.canvas.clientWidth || 900;
    const h = this.canvas.clientHeight || 620;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, w / h, 0.01, 30);
    this.camera.position.set(0.58, 0.68, 1.48);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.075;
    this.controls.minDistance = 0.2;
    this.controls.maxDistance = 5;
    this.controls.maxPolarAngle = Math.PI * 0.492;
    this.controls.target.set(0.0, 0.19, 0.0);

    const S = theme.scene;
    this.hemi = new THREE.HemisphereLight(0xdbe9f5, 0x2c241c, S.hemi);
    this.scene.add(this.hemi);

    this.keyLight = new THREE.DirectionalLight(0xfff4e6, S.key);
    this.keyLight.position.set(0.72, 1.65, 1.25);
    this.keyLight.target.position.set(0.0, 0.08, 0.05);
    this.scene.add(this.keyLight.target);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.camera.near = 0.2;
    this.keyLight.shadow.camera.far = 5.5;
    Object.assign(this.keyLight.shadow.camera, { left: -1.25, right: 1.25, top: 1.25, bottom: -0.95 });
    this.keyLight.shadow.bias = -0.0007;
    this.keyLight.shadow.normalBias = 0.006;
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(0x9fd8ff, S.rim);
    this.rimLight.position.set(-1.2, 0.9, -0.9);
    this.scene.add(this.rimLight);

    // 左前补光：让电桥奶白面板与热学仪面板在深色主题下也读得清
    this.fillLight = new THREE.DirectionalLight(0xfff8ee, 0.55);
    this.fillLight.position.set(-0.6, 0.7, 1.6);
    this.scene.add(this.fillLight);

    this.floorMat = new THREE.MeshStandardMaterial({ color: S.floor, roughness: 0.96, metalness: 0.02 });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(14, 12), this.floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.66;
    floor.receiveShadow = true;
    this.scene.add(floor);
    this._makeGrid();
    this._makeEnv();
  }

  _makeGrid() {
    const S = theme.scene;
    const visible = this.grid ? this.grid.visible : true;
    if (this.grid) { this.scene.remove(this.grid); this.grid.geometry.dispose(); this.grid.material.dispose(); }
    const grid = new THREE.GridHelper(4.6, 46, S.gridMajor, S.gridMinor);
    grid.position.set(0.0, -0.655, 0.0);
    grid.material.transparent = true;
    grid.material.opacity = S.gridOpacity;
    grid.visible = visible;
    this.scene.add(grid);
    this.grid = grid;
  }

  _makeEnv() {
    const cv = document.createElement('canvas');
    cv.width = 512; cv.height = 256;
    const c = cv.getContext('2d');
    const g = c.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, '#e4edf4');
    g.addColorStop(0.42, '#a6b9c8');
    g.addColorStop(0.50, '#71828f');
    g.addColorStop(0.54, '#3b434b');
    g.addColorStop(0.72, '#6b5a48');
    g.addColorStop(1, '#3a2e24');
    c.fillStyle = g; c.fillRect(0, 0, 512, 256);
    const boxes = [[70, 35, 90, 40, 0.95], [250, 22, 120, 46, 0.85], [420, 40, 60, 32, 0.8], [160, 96, 42, 22, 0.45], [350, 102, 46, 22, 0.45]];
    for (const [x, y, w, h, a] of boxes) {
      const rg = c.createRadialGradient(x + w / 2, y + h / 2, 2, x + w / 2, y + h / 2, Math.max(w, h) * 0.7);
      rg.addColorStop(0, `rgba(255,250,240,${a})`);
      rg.addColorStop(1, 'rgba(255,250,240,0)');
      c.fillStyle = rg; c.fillRect(x - 20, y - 20, w + 40, h + 40);
    }
    c.fillStyle = 'rgba(255,236,205,0.25)';
    c.fillRect(0, 122, 512, 10);
    const tex = new THREE.CanvasTexture(cv);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const rt = pmrem.fromEquirectangular(tex);
    this.scene.environment = rt.texture;
    this.envRT = rt;
    tex.dispose();
    pmrem.dispose();
  }

  applyTheme() {
    const S = theme.scene;
    this.hemi.intensity = S.hemi;
    this.keyLight.intensity = S.key;
    this.rimLight.intensity = S.rim;
    if (this.floorMat) this.floorMat.color.setHex(S.floor);
    if (this.tableMat) this.tableMat.color.setHex(theme.name === 'light' ? 0xffffff : 0xc6bab0);
    this._makeGrid();
    this.renderer.toneMappingExposure = S.exposure;
    this._dhtKey = '';
    this._syncDhtPanel(true);
  }

  // ── 网格 / 材质工具
  _std(color, rough = 0.6, metal = 0.1, extra = {}) {
    return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra });
  }
  _box(w, h, d, mat) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.castShadow = true; m.receiveShadow = true;
    return m;
  }
  _cyl(rt, rb, h, mat, axis = 'y', seg = 28, open = false) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg, 1, open), mat);
    if (axis === 'x') m.rotation.z = -Math.PI / 2;
    else if (axis === 'z') m.rotation.x = Math.PI / 2;
    m.castShadow = true; m.receiveShadow = true;
    return m;
  }
  _torus(R, r, mat, axis = 'z', seg = 36) {
    const m = new THREE.Mesh(new THREE.TorusGeometry(R, r, 10, seg), mat);
    if (axis === 'x') m.rotation.y = Math.PI / 2;
    else if (axis === 'y') m.rotation.x = Math.PI / 2;
    m.castShadow = true; m.receiveShadow = true;
    return m;
  }
  _edges(mesh, color = 0x05080a, opacity = 0.45) {
    const e = new THREE.LineSegments(
      new THREE.EdgesGeometry(mesh.geometry, 26),
      new THREE.LineBasicMaterial({ color, transparent: true, opacity })
    );
    mesh.add(e);
    return e;
  }
  _tube(pts, r, color, opts = {}) {
    const uniq = [];
    for (const p of pts) {
      const q = uniq[uniq.length - 1];
      if (!q || Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) > 1.5e-4) uniq.push(p);
    }
    const V = uniq.map((p) => new THREE.Vector3(...p));
    const curve = new THREE.CatmullRomCurve3(V, false, 'centripetal', 0.5);
    const seg = opts.seg || Math.max(36, Math.min(180, Math.round(curve.getLength() / 0.008)));
    const mat = new THREE.MeshStandardMaterial({
      color, roughness: opts.rough ?? 0.58, metalness: opts.metal ?? 0.08,
    });
    const m = new THREE.Mesh(new THREE.TubeGeometry(curve, seg, r, 8, false), mat);
    m.castShadow = true;
    (opts.parent || this.scene).add(m);
    return m;
  }
  _screw(x, y, z, mat, axis = 'z', r = 0.0026, h = 0.0018) {
    const s = this._cyl(r, r, h, mat, axis, 14);
    s.position.set(x, y, z);
    return s;
  }
  _invisiblePick(radius, pick, parent, pos) {
    const mat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false });
    const m = new THREE.Mesh(new THREE.CircleGeometry(radius, 20), mat);
    m.position.set(pos[0], pos[1], pos[2]);
    m.userData.pick = pick;
    parent.add(m);
    this.pickables.push(m);
    return m;
  }

  // ═══════════════════════════════════════════ 实验台
  _buildTable() {
    const wood = woodTexture();
    wood.anisotropy = this.aniso;
    this.tableMat = new THREE.MeshStandardMaterial({ map: wood, color: 0xffffff, roughness: 0.68, metalness: 0.02 });
    const top = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.040, 0.90), this.tableMat);
    top.position.set(0.0, -0.020, 0.035);
    top.receiveShadow = true; top.castShadow = true;
    this.scene.add(top);

    const edgeMat = this._std(0x5c3b1e, 0.74, 0.04);
    const addEdge = (w, h, d, x, y, z) => {
      const m = this._box(w, h, d, edgeMat);
      m.position.set(x, y, z);
      this.scene.add(m);
    };
    addEdge(1.764, 0.046, 0.020, 0.0, -0.062, 0.485);
    addEdge(1.764, 0.046, 0.020, 0.0, -0.062, -0.415);
    addEdge(0.020, 0.046, 0.90, -0.882, -0.062, 0.035);
    addEdge(0.020, 0.046, 0.90, 0.882, -0.062, 0.035);

    const legMat = this._std(0x1a1c1e, 0.82, 0.08);
    for (const [lx, lz] of [[-0.835, -0.365], [0.835, -0.365], [-0.835, 0.435], [0.835, 0.435]]) {
      const leg = this._box(0.060, 0.61, 0.060, legMat);
      leg.position.set(lx, -0.36, lz);
      this.scene.add(leg);
    }
  }

  // ═══════════════════════════════════════════ 恒温电阻炉 + 测试架
  _buildFurnace() {
    const g = new THREE.Group();
    this.scene.add(g);
    this.furnaceGroup = g;

    const black = this._std(0x15181b, 0.48, 0.28);
    const rubber = this._std(0x0e1012, 0.86, 0.05);
    const chrome = this._std(0xd2d9de, 0.12, 0.97);
    const steel = this._std(0x9ca6ae, 0.26, 0.9);
    const brushed = new THREE.MeshStandardMaterial({ map: brushedTexture(), color: 0xe6ebee, roughness: 0.3, metalness: 0.86 });
    const white = this._std(0xf0eee6, 0.5, 0.05);

    // 底座 + 脚
    const base = this._box(FUR.baseW, 0.028, FUR.baseD, black);
    base.position.set(FUR.baseX, 0.020, FUR.baseZ);
    this._edges(base, 0x030405, 0.55);
    g.add(base);
    for (const [fx, fz] of [[-0.075, 0.085], [0.135, 0.085], [-0.075, -0.265], [0.135, -0.265]]) {
      const foot = this._cyl(0.018, 0.019, 0.010, rubber, 'y', 20);
      foot.position.set(FUR.baseX + fx, 0.005, FUR.baseZ + fz);
      g.add(foot);
    }
    // 底座通用铭牌（前左）
    const sticker = new THREE.Mesh(
      new THREE.PlaneGeometry(0.064, 0.0274),
      new THREE.MeshStandardMaterial({ map: stickerTexture(), roughness: 0.5, metalness: 0.02 })
    );
    sticker.rotation.x = -Math.PI / 2;
    sticker.rotation.z = 0.035;
    sticker.position.set(-0.043, 0.0346, -0.068);
    g.add(sticker);

    // 炉体：抛光不锈钢圆筒 + 底部法兰 + 顶沿
    const body = this._cyl(FUR.r, FUR.r * 1.005, 0.168, chrome, 'y', 64);
    body.position.set(FUR.x, FUR.topY - 0.084, FUR.z);
    g.add(body);
    const band = this._cyl(FUR.r + 0.0015, FUR.r + 0.0015, 0.012, steel, 'y', 64, true);
    band.position.set(FUR.x, FUR.topY - 0.016, FUR.z);
    g.add(band);
    const skirt = this._cyl(FUR.r + 0.006, FUR.r + 0.008, 0.014, black, 'y', 64);
    skirt.position.set(FUR.x, 0.041, FUR.z);
    g.add(skirt);
    const rim = this._torus(FUR.r + 0.002, 0.0026, chrome, 'y', 64);
    rim.position.set(FUR.x, FUR.topY, FUR.z);
    g.add(rim);
    // 炉口缝隙里的暖光
    const glowMat = new THREE.MeshBasicMaterial({ color: 0xff7b2e, transparent: true, opacity: 0, depthWrite: false });
    const glowRing = this._torus(FUR.r - 0.0045, 0.0042, glowMat, 'y', 64);
    glowRing.position.set(FUR.x, FUR.topY + 0.0018, FUR.z);
    g.add(glowRing);
    this.heatGlow = glowRing;
    this.heatLight = new THREE.PointLight(0xff8a3a, 0, 0.7, 2);
    this.heatLight.position.set(FUR.x, FUR.topY + 0.08, FUR.z);
    g.add(this.heatLight);

    // 炉顶白色圆板
    const plateTex = topPlateTexture();
    plateTex.anisotropy = this.aniso;
    this.plateMat = new THREE.MeshStandardMaterial({
      map: plateTex, roughness: 0.48, metalness: 0.04,
      emissive: 0xff6a22, emissiveIntensity: 0,
    });
    const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.086, 0.086, 0.006, 64), white);
    plate.position.set(FUR.x, FUR.topY + 0.004, FUR.z);
    plate.castShadow = true;
    g.add(plate);
    const plateTop = new THREE.Mesh(new THREE.CircleGeometry(0.0855, 64), this.plateMat);
    plateTop.rotation.x = -Math.PI / 2;
    plateTop.position.set(FUR.x, FUR.topY + 0.0072, FUR.z);
    g.add(plateTop);
    // 顶板螺钉
    for (const a of [45, 135, 225, 315]) {
      const ar = a * D2R;
      const sc = this._screw(FUR.x + Math.cos(ar) * 0.072, FUR.topY + 0.0102, FUR.z - Math.sin(ar) * 0.072, steel, 'y', 0.0042, 0.0022);
      g.add(sc);
    }

    // 立柱 + 底座法兰 + 横臂
    const pillar = this._cyl(0.0105, 0.0105, PILLAR.top - 0.044, chrome, 'y', 28);
    pillar.position.set(PILLAR.x, (PILLAR.top + 0.044) / 2, PILLAR.z);
    g.add(pillar);
    const pfl = this._cyl(0.021, 0.024, 0.010, steel, 'y', 28);
    pfl.position.set(PILLAR.x, 0.039, PILLAR.z);
    g.add(pfl);
    const ptop = this._cyl(0.014, 0.014, 0.012, steel, 'y', 24);
    ptop.position.set(PILLAR.x, PILLAR.top, PILLAR.z);
    g.add(ptop);
    const armLen = FUR.x + 0.012 - PILLAR.x + 0.02;
    const arm = this._cyl(0.0105, 0.0105, armLen, chrome, 'x', 28);
    arm.position.set((PILLAR.x + FUR.x + 0.012) / 2, PILLAR.armY, FUR.z);
    g.add(arm);
    const joint = this._cyl(0.0155, 0.0155, 0.028, steel, 'x', 28);
    joint.position.set(PILLAR.x + 0.010, PILLAR.armY, FUR.z);
    g.add(joint);
    const armEnd = this._cyl(0.0125, 0.0125, 0.008, steel, 'x', 24);
    armEnd.position.set(FUR.x + 0.010, PILLAR.armY, FUR.z);
    g.add(armEnd);

    // 炉顶中心法兰 + 3 根支撑杆（左右两根细杆 + 中间套管）
    const flange = this._box(0.034, 0.004, 0.034, steel);
    flange.position.set(FUR.x, FUR.topY + 0.010, FUR.z);
    g.add(flange);
    for (const [sx, sz] of [[-0.012, -0.012], [0.012, -0.012], [-0.012, 0.012], [0.012, 0.012]]) {
      g.add(this._screw(FUR.x + sx, FUR.topY + 0.0128, FUR.z + sz, chrome, 'y', 0.0022, 0.0018));
    }
    for (const sx of [-0.034, 0.034]) {
      const rod = this._cyl(0.0038, 0.0038, 0.106, chrome, 'y', 20);
      rod.position.set(FUR.x + sx, FUR.topY + 0.010 + 0.053, FUR.z);
      g.add(rod);
      const foot = this._cyl(0.0055, 0.0055, 0.006, steel, 'y', 20);
      foot.position.set(FUR.x + sx, FUR.topY + 0.010, FUR.z);
      g.add(foot);
    }
    const sleeve = this._cyl(0.0105, 0.0105, 0.080, chrome, 'y', 28);
    sleeve.position.set(FUR.x, FUR.topY + 0.010 + 0.040, FUR.z);
    g.add(sleeve);
    const sleeveCap = this._cyl(0.0125, 0.0125, 0.008, steel, 'y', 28);
    sleeveCap.position.set(FUR.x, FUR.topY + 0.094, FUR.z);
    g.add(sleeveCap);
    // 红黑绞线：从中间套管顶端到夹具底面
    const helix = (phase, color) => {
      const pts = [];
      for (let i = 0; i <= 22; i++) {
        const u = i / 22;
        const a = phase + u * Math.PI * 2 * 1.6;
        pts.push([FUR.x + Math.cos(a) * 0.0042, FUR.topY + 0.010 + 0.086 + u * 0.022, FUR.z + Math.sin(a) * 0.0042]);
      }
      const m = this._tube(pts, 0.0015, color, { rough: 0.52, seg: 48, parent: g });
      return m;
    };
    helix(0, 0x9f2424);
    helix(Math.PI, 0x16181b);

    // 夹具块（横臂末端夹住探头）
    const clampY = PILLAR.armY + 0.006;
    const clamp = this._box(0.068, 0.036, 0.048, brushed);
    clamp.position.set(FUR.x, clampY, FUR.z);
    this._edges(clamp, 0x1d2429, 0.4);
    g.add(clamp);
    for (const sx of [-0.022, 0.022]) {
      g.add(this._screw(FUR.x + sx, clampY + 0.0206, FUR.z + 0.002, steel, 'y', 0.0034, 0.0016));
    }
    // 夹具块前面的加热电流插座（蓝圈处）：轴朝 +z
    this.bncOutClamp = this._bncSocket(g, FUR.x, clampY, FUR.z + 0.024, 'z');
    // 夹具上方三根杆 + 顶帽
    for (const [sx, rr] of [[-0.024, 0.0040], [0.0, 0.0068], [0.024, 0.0040]]) {
      const rod = this._cyl(rr, rr, 0.050, chrome, 'y', 24);
      rod.position.set(FUR.x + sx, clampY + 0.018 + 0.025, FUR.z);
      g.add(rod);
    }
    const capBot = new THREE.Group();
    const capY = clampY + 0.018 + 0.050 + 0.014;
    const capMain = this._cyl(0.034, 0.034, 0.028, brushed, 'y', 44);
    capMain.position.set(0, 0, 0);
    capBot.add(capMain);
    const capRim = this._torus(0.0338, 0.002, steel, 'y', 44);
    capRim.position.y = -0.012;
    capBot.add(capRim);
    const boss = this._cyl(0.0145, 0.016, 0.022, steel, 'y', 32);
    boss.position.y = 0.024;
    capBot.add(boss);
    const gland = this._cyl(0.0105, 0.0115, 0.030, steel, 'y', 32);
    gland.position.y = 0.047;
    capBot.add(gland);
    const nut = this._cyl(0.0132, 0.0132, 0.010, chrome, 'y', 6);
    nut.position.y = 0.066;
    capBot.add(nut);
    capBot.position.set(FUR.x, capY, FUR.z);
    g.add(capBot);
    this.probeTopY = capY + 0.071;
    // 炉顶压帽上的信号插座（红圈处）：压帽上方加耦合套 + 护套，信号线由顶端插入
    const couple = this._cyl(0.0086, 0.0078, 0.010, steel, 'y', 6);
    couple.position.set(FUR.x, this.probeTopY + 0.004, FUR.z);
    g.add(couple);
    const sigBoot = this._cyl(0.0052, 0.0070, 0.024, this._std(0x17191b, 0.5, 0.15), 'y', 20);
    sigBoot.position.set(FUR.x, this.probeTopY + 0.008 + 0.012, FUR.z);
    g.add(sigBoot);
    this.bncOutSig = [FUR.x, this.probeTopY + 0.031, FUR.z];

    // 炉座上表面的风扇插座（绿圈处）：轴朝 +y
    this.bncOutBase = this._bncSocket(g, 0.048, 0.034, -0.072, 'y');

    // 底座上的拨动开关与小指示灯（右前）
    const swBase = this._box(0.026, 0.010, 0.036, black);
    swBase.position.set(0.122, 0.039, -0.072);
    g.add(swBase);
    const sw = this._box(0.008, 0.012, 0.018, steel);
    sw.position.set(0.122, 0.048, -0.072);
    sw.rotation.x = 0.35;
    g.add(sw);
    this.furnaceLedMat = this._std(0x40110d, 0.35, 0.2, { emissive: 0x1a0504, emissiveIntensity: 0.3 });
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.0042, 14, 12), this.furnaceLedMat);
    led.position.set(0.146, 0.037, -0.070);
    g.add(led);

    // 炉体底脚橡胶
    for (let i = 0; i < 3; i++) {
      const a = (i * 120 + 30) * D2R;
      const ft = this._cyl(0.012, 0.013, 0.010, rubber, 'y', 16);
      ft.position.set(FUR.x + Math.cos(a) * 0.068, 0.034, FUR.z + Math.sin(a) * 0.068);
      g.add(ft);
    }
  }

  // ═══════════════════════════════════════════ 热学实验仪（左）
  _dhtXY(px, py) {
    return [(px - 500) * 0.000398, (302 - py) * (DHT.ph / DHT.H)];
  }

  _buildDht() {
    // 机箱与脚
    const caseMat = this._std(0xb4ae9f, 0.62, 0.22);
    const caseBody = this._box(DHT.w, DHT.h, DHT.d, caseMat);
    caseBody.position.set(DHT.x, DHT.foot + DHT.h / 2, DHT.z);
    this._edges(caseBody, 0x1b1a16, 0.45);
    this.scene.add(caseBody);
    const topMat = this._std(0xc5bfb0, 0.6, 0.2);
    const lid = this._box(DHT.w - 0.008, 0.007, DHT.d - 0.008, topMat);
    lid.position.set(DHT.x, DHT.foot + DHT.h + 0.003, DHT.z);
    this.scene.add(lid);
    const rubber = this._std(0x121416, 0.86, 0.04);
    for (const [fx, fz] of [[-0.18, 0.12], [0.18, 0.12], [-0.18, -0.12], [0.18, -0.12]]) {
      const foot = this._cyl(0.012, 0.013, DHT.foot, rubber, 'y', 20);
      foot.position.set(DHT.x + fx, DHT.foot / 2, DHT.z + fz);
      this.scene.add(foot);
    }
    // 前面板薄边框（深色）
    const frame = this._box(DHT.pw + 0.014, DHT.ph + 0.014, 0.008, this._std(0x2c2923, 0.55, 0.25));
    frame.position.set(DHT.x, DHT.cy, DHT.pz - 0.004);
    this.scene.add(frame);

    // 面板组
    const g = new THREE.Group();
    g.position.set(DHT.x, DHT.cy, DHT.pz);
    this.scene.add(g);
    this.dhtGroup = g;

    // 画布：静态底图 + 动态数字（叠加）
    this._dhtCv = document.createElement('canvas');
    this._dhtCv.width = 1400; this._dhtCv.height = 846;
    const ctx = this._dhtCv.getContext('2d');
    ctx.setTransform(1.4, 0, 0, 1.4, 0, 0);
    this._paintDhtBg(ctx);
    this._dhtBg = document.createElement('canvas');
    this._dhtBg.width = 1400; this._dhtBg.height = 846;
    this._dhtBg.getContext('2d').drawImage(this._dhtCv, 0, 0);
    this._dhtCtx = ctx;

    this.dhtTex = new THREE.CanvasTexture(this._dhtCv);
    this.dhtTex.colorSpace = THREE.SRGBColorSpace;
    this.dhtTex.anisotropy = this.aniso;
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(DHT.pw, DHT.ph), new THREE.MeshStandardMaterial({
      map: this.dhtTex, roughness: 0.52, metalness: 0.08,
    }));
    panel.receiveShadow = true;
    panel.position.z = 0.0015;   // 浮在深色边框前 1.5 mm，避免与边框前表面共面闪烁
    g.add(panel);

    const greyBtn = this._std(0xd6d4cd, 0.5, 0.2);
    const glyphUp = this._glyphTex('▲', { bg: '#d8d6cf', fg: '#3a3a35', size: 34 });
    const glyphDn = this._glyphTex('▼', { bg: '#d8d6cf', fg: '#3a3a35', size: 34 });
    const glyphS = this._glyphTex('S', { bg: '#d8d6cf', fg: '#3a3a35', size: 40, mono: true });
    const mkBtn = (key, px, py, rPx, glyphTex, pick, capMat = greyBtn) => {
      const [lx, ly] = this._dhtXY(px, py);
      const r = rPx * 0.000398;
      const ret = this._makePushBtn(g, lx, ly, r, 0.0050, capMat, glyphTex, pick);
      this.dhtBtns[key] = ret;
      return ret;
    };
    // 按键位置：静态底图上已画深色圆环
    mkBtn('up', DHT_PX.btnUp[0], DHT_PX.btnUp[1], 22, glyphUp, { type: 'dht-key', key: 'up' });
    mkBtn('down', DHT_PX.btnDown[0], DHT_PX.btnDown[1], 22, glyphDn, { type: 'dht-key', key: 'down' });
    mkBtn('set', DHT_PX.btnS[0], DHT_PX.btnS[1], 22, glyphS, { type: 'dht-key', key: 'set' });

    // 加热电流调节旋钮（实体）
    const [kx, ky] = this._dhtXY(DHT_PX.knob[0], DHT_PX.knob[1]);
    const hk = this._makeKnob(g, kx, ky, 0.0108, 0.012, { pick: { type: 'dht-knob' } });
    hk.g.rotation.z = 0;
    this.knobs.dhtKnob = hk;
    this._rotTargets.dhtKnob = -0.55;

    // 加热电流开关：左右拨动开关（拨到左侧 = 开、右侧 = 关；默认停在右侧「关」）
    const [bx, by] = this._dhtXY(DHT_PX.heatBtn[0], DHT_PX.heatBtn[1]);
    this.heatSw = this._makeHeatSwitch(g, bx, by);
    this._swTarget = this.heatSw.xOff;
    this._swX = this.heatSw.xOff;

    // 下排 4 个香蕉插座（两个热电偶 + 两个热敏电阻）
    const rings = [0x1c1e21, 0xb02525, 0x1c1e21, 0xb02525];
    const names = ['tc-black', 'tc-red', 'th-black', 'th-red'];
    this.dhtJacks = {};
    DHT_PX.thJacks.forEach(([px, py], i) => {
      const [lx, ly] = this._dhtXY(px, py);
      const tip = this._makeJack(g, lx, ly, rings[i], 'nut', { type: 'dht-jack', id: names[i] });
      this.dhtJacks[names[i]] = { tip, lx, ly };
    });

    // 3 个 BNC 插座 + 预插好的插头（信号 / 风扇 / 加热电流）
    const metal = this._std(0xb9c2c9, 0.28, 0.9);
    const dark = this._std(0x24282c, 0.5, 0.3);
    this.dhtBncTips = [];
    DHT_PX.bnc.forEach(([px, py], i) => {
      const [lx, ly] = this._dhtXY(px, py);
      const hex = this._cyl(0.0092, 0.0092, 0.005, metal, 'z', 6);
      hex.position.set(lx, ly, 0.0025);
      g.add(hex);
      const barrel = this._cyl(0.0062, 0.0062, 0.016, metal, 'z', 20);
      barrel.position.set(lx, ly, 0.013);
      g.add(barrel);
      const nutb = this._cyl(0.0078, 0.0078, 0.008, metal, 'z', 12);
      nutb.position.set(lx, ly, 0.025);
      g.add(nutb);
      const plug = this._cyl(0.0058, 0.0052, 0.020, dark, 'z', 18);
      plug.position.set(lx, ly, 0.019);
      g.add(plug);
      // 护套：靠插头端粗、出线端细（信号线较粗，出线口略大）
      const boot = this._cyl([0.0052, 0.0042, 0.0042][i], 0.0058, 0.024, dark, 'z', 16);
      boot.position.set(lx, ly, 0.035);
      g.add(boot);
      this.dhtBncTips.push([DHT.x + lx, DHT.cy + ly, DHT.pz + 0.047]);
    });
  }

  _paintDhtBg(c) {
    const W = DHT.W, H = DHT.H;
    const R = rng(512);
    // 奶白略带旧色的面板
    const g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#d9d2bf'); g.addColorStop(0.5, '#d0c8b3'); g.addColorStop(1, '#c4bba4');
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    for (let i = 0; i < 1700; i++) {
      const x = R() * W, y = R() * H;
      c.fillStyle = R() > 0.5 ? `rgba(255,250,235,${0.02 + R() * 0.04})` : `rgba(70,60,40,${0.015 + R() * 0.035})`;
      c.fillRect(x, y, 1 + R() * 2.2, 1 + R() * 2.2);
    }
    // 外框深线
    c.strokeStyle = '#3a352b'; c.lineWidth = 3.2;
    roundRect(c, 8, 8, W - 16, H - 16, 10); c.stroke();
    c.strokeStyle = 'rgba(255,250,235,0.35)'; c.lineWidth = 1.2;
    roundRect(c, 13, 13, W - 26, H - 26, 8); c.stroke();

    // 标题
    c.fillStyle = '#262a29'; c.textAlign = 'left'; c.textBaseline = 'alphabetic';
    c.font = `700 34px ${FONT}`;
    c.fillText('热学实验仪', 46, 62);
    c.fillStyle = '#a62a24'; c.fillRect(46, 73, 6, 20);
    c.fillStyle = '#655d4c'; c.font = `500 14px ${FONT}`;
    c.fillText('恒温控温  ·  加热电流  ·  热敏电阻特性测试', 62, 89);
    c.textAlign = 'right'; c.fillStyle = '#6b6250'; c.font = `600 15px ${FONT}`;
    c.fillText('物理实验仪器', 954, 58);
    c.fillStyle = 'rgba(107,98,80,0.55)'; c.font = `500 12px ${MONO}`;
    c.fillText('THERMAL CONTROL · NTC', 954, 78);

    // ── 左显示窗
    roundRect(c, 162, 146, 436, 242, 11);
    const wg = c.createLinearGradient(0, 146, 0, 388);
    wg.addColorStop(0, '#75745f'); wg.addColorStop(0.5, '#66654f'); wg.addColorStop(1, '#5b5a45');
    c.fillStyle = wg; c.fill();
    c.strokeStyle = '#3f3e30'; c.lineWidth = 3; c.stroke();
    roundRect(c, 171, 155, 418, 224, 7); c.strokeStyle = 'rgba(28,28,20,0.42)'; c.lineWidth = 1.2; c.stroke();
    // 数码管暗底
    roundRect(c, 252, 158, 238, 86, 5); c.fillStyle = 'rgba(20,23,12,0.55)'; c.fill();
    roundRect(c, 252, 252, 238, 86, 5); c.fillStyle = 'rgba(26,15,12,0.62)'; c.fill();
    // 标牌
    c.fillStyle = '#d8d5b8'; c.font = `600 21px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'middle';
    c.fillText('测量值', 181, 198);
    c.fillText('设置值', 181, 290);
    c.fillStyle = '#d7e0b6'; c.font = `600 18px ${FONT}`;
    c.fillText('°C', 492, 180);
    // 三个薄膜键的底环
    for (const [px, py] of [DHT_PX.btnUp, DHT_PX.btnDown, DHT_PX.btnS]) {
      c.beginPath(); c.arc(px, py, 25, 0, Math.PI * 2);
      c.fillStyle = 'rgba(42,40,32,0.62)'; c.fill();
      c.strokeStyle = 'rgba(190,186,160,0.35)'; c.lineWidth = 2; c.stroke();
    }

    // ── 右显示窗（加热电流）
    roundRect(c, 690, 146, 246, 132, 9);
    const cg = c.createLinearGradient(0, 146, 0, 278);
    cg.addColorStop(0, '#49332b'); cg.addColorStop(0.55, '#35231d'); cg.addColorStop(1, '#281a16');
    c.fillStyle = cg; c.fill();
    c.strokeStyle = '#1e1612'; c.lineWidth = 3; c.stroke();
    roundRect(c, 702, 156, 214, 94, 5); c.fillStyle = 'rgba(12,8,6,0.45)'; c.fill();
    c.fillStyle = '#d9c9bb'; c.font = `700 20px ${MONO}`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('A', 816, 268);

    // 加热电流调节：药丸形标注
    roundRect(c, 660, 404, 144, 25, 12.5);
    c.fillStyle = 'rgba(206,197,176,0.75)'; c.fill();
    c.strokeStyle = 'rgba(116,107,88,0.75)'; c.lineWidth = 1.6; c.stroke();
    c.fillStyle = '#3a342a'; c.font = `600 15px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('加热电流调节', 732, 417);
    // 开 / 关 标注
    for (const [txt, x] of [['开', 866], ['关', 922]]) {
      roundRect(c, x - 22, 386, 44, 25, 12.5);
      c.fillStyle = 'rgba(206,197,176,0.7)'; c.fill();
      c.strokeStyle = 'rgba(116,107,88,0.72)'; c.lineWidth = 1.6; c.stroke();
      c.fillStyle = '#3a342a'; c.font = `600 16px ${FONT}`;
      c.fillText(txt, x, 399);
    }
    // 加热电流旋钮底环
    c.beginPath(); c.arc(DHT_PX.knob[0], DHT_PX.knob[1], 31, 0, Math.PI * 2);
    c.fillStyle = 'rgba(52,48,38,0.42)'; c.fill();
    // 加热开关（左右拨动式）的矩形底座凹槽：与三维底座 0.0264 × 0.0154 m（≈ 66 × 39 px）一致
    roundRect(c, DHT_PX.heatBtn[0] - 35, DHT_PX.heatBtn[1] - 21, 70, 42, 9);
    c.fillStyle = 'rgba(46,42,33,0.46)'; c.fill();
    c.strokeStyle = 'rgba(196,190,166,0.40)'; c.lineWidth = 2; c.stroke();
    // 槽线（拨钮左右滑轨）
    roundRect(c, DHT_PX.heatBtn[0] - 23, DHT_PX.heatBtn[1] - 3, 46, 6, 3);
    c.fillStyle = 'rgba(18,17,13,0.62)'; c.fill();

    // 分隔细线
    c.strokeStyle = 'rgba(70,62,46,0.22)'; c.lineWidth = 1.2;
    c.beginPath(); c.moveTo(36, 444); c.lineTo(964, 444); c.stroke();

    // 下排接线柱底环（3D 螺母会盖在上面）
    const jackLabels = [
      { txt: '热电偶', cx: 150, x0: 88, w: 124 },
      { txt: '热敏电阻', cx: 333, x0: 266, w: 134 },
    ];
    for (const [px, py] of DHT_PX.thJacks) {
      c.beginPath(); c.arc(px, py, 26, 0, Math.PI * 2);
      c.fillStyle = 'rgba(48,43,34,0.34)'; c.fill();
    }
    for (const L of jackLabels) {
      roundRect(c, L.x0, 548, L.w, 27, 13.5);
      c.fillStyle = 'rgba(214,207,190,0.55)'; c.fill();
      c.strokeStyle = 'rgba(110,101,82,0.7)'; c.lineWidth = 1.5; c.stroke();
      c.fillStyle = '#3a342a'; c.font = `600 16px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(L.txt, L.cx, 562);
    }
    const bncLabels = ['信号', '风扇', '加热电流'];
    DHT_PX.bnc.forEach(([px, py], i) => {
      c.beginPath(); c.arc(px, py, 28, 0, Math.PI * 2);
      c.fillStyle = 'rgba(48,43,34,0.30)'; c.fill();
      c.fillStyle = '#3a342a'; c.font = `600 16px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(bncLabels[i], px, 563);
    });

    // 旧仪器的浅色磨痕
    for (let i = 0; i < 7; i++) {
      const x = 60 + R() * 880, y = 100 + R() * 470, r = 14 + R() * 36;
      const rg = c.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, `rgba(245,238,220,${0.05 + R() * 0.05})`);
      rg.addColorStop(1, 'rgba(245,238,220,0)');
      c.fillStyle = rg; c.fillRect(x - r, y - r, r * 2, r * 2);
    }
  }

  /** 动态数字层：重画静态底图 + 四位数码管 */
  _paintDhtDynamic(blinkOn) {
    const cv = this._dhtCv, c = this._dhtCtx;
    const st = this.state.dht;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.drawImage(this._dhtBg, 0, 0);
    c.setTransform(1.4, 0, 0, 1.4, 0, 0);

    const pv = digits4(st.pv, 1);
    drawDisplay(c, DHT_PX.pv[0], DHT_PX.pv[1], DHT_PX.pv[2], DHT_PX.pv[3], pv, {
      color: '#b8ff78', dim: 'rgba(56,82,26,0.46)', decPos: 3, glow: 15, slant: 0.11,
    });
    // 设定值：进入设定时以「亮 ↔ 暗」两种亮度闪烁（数字始终画出，不会整组熄灭 → 任何时刻都能读出设定值）
    const svDim = st.editing && !blinkOn;
    drawDisplay(c, DHT_PX.sv[0], DHT_PX.sv[1], DHT_PX.sv[2], DHT_PX.sv[3], digits4(st.sv, 1), {
      color: svDim ? '#b23a2e' : '#ff5146',
      dim: svDim ? 'rgba(74,27,18,0.42)' : 'rgba(92,34,24,0.52)',
      decPos: 3, glow: svDim ? 3 : 16, slant: 0.11,
    });
    const cur = digits4(st.current, 3);
    drawDisplay(c, DHT_PX.cur[0], DHT_PX.cur[1], DHT_PX.cur[2], DHT_PX.cur[3], cur, {
      color: '#ff4f44', dim: 'rgba(88,30,20,0.52)', decPos: 1, glow: 16, slant: 0.10,
    });
    this.dhtTex.needsUpdate = true;
  }

  _syncDhtPanel(blinkOn, force = false) {
    const st = this.state.dht;
    const key = `${st.pv.toFixed(1)}|${st.sv.toFixed(1)}|${st.current.toFixed(3)}|${st.editing ? (blinkOn ? 1 : 0) : 1}`;
    if (!force && key === this._dhtKey) return;
    this._dhtKey = key;
    this._paintDhtDynamic(blinkOn);
  }

  // ═══════════════════════════════════════════ 直流电阻电桥（右）
  _qjXY(px, py) {
    return [(px - 500) * 0.00035, (293 - py) * (QJ.ph / QJ.H)];
  }

  _buildQj() {
    const rubber = this._std(0x121416, 0.86, 0.04);
    const caseMat = this._std(0x6c7373, 0.56, 0.30);
    const darkMat = this._std(0x1b1f21, 0.55, 0.25);
    const steel = this._std(0xb9c2c9, 0.3, 0.9);
    const { w, d, foot, hFront, hBack } = QJ;

    // 桌面卧式机箱：前低后高的楔形截面（模板从 y=0 标高拉出 w 宽）
    const shape = new THREE.Shape();
    shape.moveTo(-d / 2, 0); shape.lineTo(d / 2, 0);
    shape.lineTo(d / 2, hBack); shape.lineTo(-d / 2, hFront);
    shape.closePath();
    const bodyGeo = new THREE.ExtrudeGeometry(shape, { depth: w, bevelEnabled: false, curveSegments: 1, steps: 1 });
    bodyGeo.rotateY(Math.PI / 2);          // 挤出方向（局部 +z）→ 世界 +x，截面 x（= −worldZ）→ 前后
    bodyGeo.translate(-w / 2, foot, 0);
    const body = new THREE.Mesh(bodyGeo, caseMat);
    body.position.set(QJ.x, 0, QJ.z);
    body.castShadow = true; body.receiveShadow = true;
    this._edges(body, 0x15191b, 0.5);
    this.scene.add(body);
    // 垫脚
    for (const [fx, fz] of [[-0.150, -0.108], [0.150, -0.108], [-0.150, 0.108], [0.150, 0.108]]) {
      const ft = this._cyl(0.011, 0.012, foot, rubber, 'y', 20);
      ft.position.set(QJ.x + fx, foot / 2, QJ.z + fz);
      this.scene.add(ft);
    }
    // 前面拉手 / 侧面锁扣（小细节）
    for (const sx of [-1, 1]) {
      const latch = this._box(0.050, 0.014, 0.006, this._std(0x9aa0a2, 0.36, 0.75));
      latch.position.set(QJ.x + sx * 0.118, foot + hFront * 0.55, QJ.z + d / 2 + 0.0025);
      this.scene.add(latch);
      const sideCap = this._box(0.004, 0.016, 0.050, darkMat);
      sideCap.position.set(QJ.x + sx * (w / 2 + 0.0018), foot + 0.028, QJ.z - 0.02);
      this.scene.add(sideCap);
    }

    // 面板组：局部 xy 即面板平面（+y 朝后），局部 +z 为面板法线（朝上并偏向观察者）
    const tilt = QJ_TILT;
    const midY = foot + (hFront + hBack) / 2;
    const lift = 0.0020;   // 面板平面高出楔形顶面 2 mm，避免共面闪烁
    const g = new THREE.Group();
    g.position.set(QJ.x, midY + Math.cos(tilt) * lift, QJ.z + Math.sin(tilt) * lift);
    g.rotation.x = -Math.PI / 2 + tilt;
    this.scene.add(g);
    this.qjGroup = g;

    // 面板贴图
    this._qjCv = document.createElement('canvas');
    this._qjCv.width = 1400; this._qjCv.height = 821;
    const c = this._qjCv.getContext('2d');
    c.setTransform(1.4, 0, 0, 1.4, 0, 0);
    this._paintQjBg(c);
    this.qjTex = new THREE.CanvasTexture(this._qjCv);
    this.qjTex.colorSpace = THREE.SRGBColorSpace;
    this.qjTex.anisotropy = this.aniso;
    // 深色边框背板（面板后 1 mm）
    const rim = new THREE.Mesh(new THREE.PlaneGeometry(QJ.pw + 0.016, QJ.ph + 0.016), this._std(0x22272a, 0.52, 0.3));
    rim.position.z = -0.0010;
    rim.receiveShadow = true;
    g.add(rim);
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(QJ.pw, QJ.ph), new THREE.MeshStandardMaterial({
      map: this.qjTex, roughness: 0.5, metalness: 0.08,
    }));
    panel.receiveShadow = true;
    g.add(panel);

    // 检流计：表盘玻璃 + 指针
    const [mx, my] = this._qjXY(QJ_PX.meter[0] + QJ_PX.meter[2] / 2, QJ_PX.meter[1] + QJ_PX.meter[3] / 2);
    const mw = (QJ_PX.meter[2] - 12) * 0.00035, mh = (QJ_PX.meter[3] - 12) * 0.00035;
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(mw, mh), new THREE.MeshPhysicalMaterial({
      color: 0xffffff, transparent: true, opacity: 0.10, roughness: 0.06, metalness: 0.0,
      clearcoat: 1, clearcoatRoughness: 0.05, depthWrite: false,
    }));
    glass.position.set(mx, my, 0.0102);
    glass.renderOrder = 3;
    g.add(glass);
    const [px, py] = this._qjXY(QJ_PX.pivot[0], QJ_PX.pivot[1]);
    const needle = new THREE.Group();
    needle.position.set(px, py, 0.0088);
    const nMat = new THREE.MeshBasicMaterial({ color: 0x151515 });
    const nBar = new THREE.Mesh(new THREE.BoxGeometry(0.0010, 0.0320, 0.0005), nMat);
    nBar.position.y = 0.0160;
    needle.add(nBar);
    const nTip = new THREE.Mesh(new THREE.ConeGeometry(0.0010, 0.0034, 6), nMat);
    nTip.position.y = 0.0336;
    needle.add(nTip);
    const nHub = new THREE.Mesh(new THREE.CylinderGeometry(0.0022, 0.0022, 0.0012, 16), new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.4, metalness: 0.5 }));
    nHub.rotation.x = Math.PI / 2;
    nHub.position.z = 0.0005;
    needle.add(nHub);
    g.add(needle);
    this.qjNeedle = needle;

    // 旋钮：比例臂 / 电源选择 / 四个度盘 / 灵敏度 / 调零
    const mk = (key, px, py, rPx, h, pick, baseAngle = 0) => {
      const [lx, ly] = this._qjXY(px, py);
      const k = this._makeKnob(g, lx, ly, rPx * 0.00035, h, { pick });
      k.g.rotation.z = baseAngle;
      this.knobs[key] = k;
      return k;
    };
    mk('ratio', QJ_PX.ratio[0], QJ_PX.ratio[1], 43, 0.012, { type: 'qj-ratio' }, RATIO_ANG[4] * D2R - Math.PI / 2);
    mk('power', QJ_PX.power[0], QJ_PX.power[1], 43, 0.013, { type: 'qj-power' }, POWER_ANG[0] * D2R - Math.PI / 2);
    QJ_PX.digits.forEach(([px, py], i) => {
      const [lx, ly] = this._qjXY(px, py);
      this._dialLocal[i] = new THREE.Vector2(lx, ly);
      mk(`d${i}`, px, py, 48, 0.011, { type: 'qj-digit', idx: i }, (DIAL_ANG0 + 30 * [1, 0, 0, 0][i]) * D2R - Math.PI / 2);
    });
    mk('sens', QJ_PX.sens[0], QJ_PX.sens[1], 39, 0.011, { type: 'qj-sens' }, SENS_ANG[1] * D2R - Math.PI / 2);
    mk('zero', QJ_PX.zero[0], QJ_PX.zero[1], 39, 0.010, { type: 'qj-zero' }, Math.PI * 0.5 - Math.PI / 2 + 0.4);

    // B / G 按钮（银色圆帽，带字）：弹起时明显高出一截（帽高 6.8 mm、护圈 3.2 mm），
    // 按下时下沉 4.8 mm —— 弹起 / 按下高度差接近一倍，俯视与斜视都看得出
    const silver = this._std(0xd4d7d6, 0.32, 0.55);
    for (const [key, px, py] of [['B', QJ_PX.B[0], QJ_PX.B[1]], ['G', QJ_PX.G[0], QJ_PX.G[1]]]) {
      const [lx, ly] = this._qjXY(px, py);
      const gt = this._glyphTex(key, { bg: '#d6d8d6', fg: '#232524', size: 42, mono: true });
      const ret = this._makePushBtn(g, lx, ly, 0.0062, 0.0068, silver, gt,
        { type: 'qj-' + key.toLowerCase() }, { baseZ: 0.0032, travel: 0.0048, ringH: 0.0034 });
      this.qjBtns[key] = ret;
    }

    // 电源指示灯（红色 LED + 银色灯座）
    const [lx, ly] = this._qjXY(QJ_PX.led[0], QJ_PX.led[1]);
    const bezel = this._cyl(0.0052, 0.0062, 0.004, steel, 'z', 24);
    bezel.position.set(lx, ly, 0.002);
    g.add(bezel);
    this.ledMat = new THREE.MeshStandardMaterial({ color: 0x4a1411, roughness: 0.25, metalness: 0.1, emissive: 0x2a0605, emissiveIntensity: 0.35 });
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.0044, 18, 14), this.ledMat);
    led.position.set(lx, ly, 0.0062);
    led.scale.z = 0.8;
    g.add(led);
    this.powerLed = led;

    // Rx 接线柱（黑 / 红各一）
    this.qjRx = {};
    const rxNames = ['rx-black', 'rx-red'];
    const rxRings = [0x1c1e21, 0xb02525];
    QJ_PX.rx.forEach(([px, py], i) => {
      const [jx, jy] = this._qjXY(px, py);
      const tip = this._makeJack(g, jx, jy, rxRings[i], 'post', { type: 'qj-rx', id: rxNames[i] });
      this.qjRx[rxNames[i]] = { tip, lx: jx, ly: jy };
    });
  }

  _paintQjBg(c) {
    const W = QJ.W, H = QJ.H;
    const R = rng(924);
    const g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#eae7d8'); g.addColorStop(0.5, '#e2dece'); g.addColorStop(1, '#d5d0bf');
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    for (let i = 0; i < 1800; i++) {
      const x = R() * W, y = R() * H;
      c.fillStyle = R() > 0.5 ? `rgba(255,252,240,${0.02 + R() * 0.04})` : `rgba(86,78,60,${0.02 + R() * 0.04})`;
      c.fillRect(x, y, 1 + R() * 2.2, 1 + R() * 2.2);
    }
    // 使用痕迹：左下角掉漆浅斑
    for (let i = 0; i < 12; i++) {
      const x = 70 + R() * 330, y = 470 + R() * 100, r = 10 + R() * 34;
      const rg = c.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, `rgba(247,244,233,${0.18 + R() * 0.2})`);
      rg.addColorStop(1, 'rgba(247,244,233,0)');
      c.fillStyle = rg; c.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
    // 外缘线
    c.strokeStyle = 'rgba(52,54,52,0.55)'; c.lineWidth = 5;
    roundRect(c, 6, 6, W - 12, H - 12, 22); c.stroke();

    // 标题
    c.fillStyle = '#a52c25'; c.fillRect(388, 34, 6, 34);
    c.fillStyle = '#25292b'; c.textAlign = 'left'; c.textBaseline = 'alphabetic';
    c.font = `700 35px ${FONT}`;
    c.fillText('直流电阻电桥', 406, 60);
    c.fillStyle = '#786f5f'; c.font = `500 12px ${MONO}`;
    c.fillText('DC WHEATSTONE BRIDGE  ·  比例臂 × 比较臂', 407, 82);

    // ── 检流计表盘
    const [bx, by, bw, bh] = QJ_PX.meter;
    roundRect(c, bx, by, bw, bh, 9);
    c.fillStyle = '#70726c'; c.fill();
    c.strokeStyle = '#3f413e'; c.lineWidth = 2.5; c.stroke();
    const wx = bx + 10, wy = by + 10, ww = bw - 20, wh = bh - 20;
    c.save();
    roundRect(c, wx, wy, ww, wh, 3); c.clip();
    const faceG = c.createLinearGradient(wx, wy, wx + ww, wy + wh);
    faceG.addColorStop(0, '#f6f2e4'); faceG.addColorStop(1, '#e5dfcd');
    c.fillStyle = faceG; c.fillRect(wx, wy, ww, wh);
    // 刻度：以表窗底部中点为圆心
    const px = QJ_PX.pivot[0], py = QJ_PX.pivot[1];
    const RR = 94;
    c.strokeStyle = '#2e302e'; c.lineWidth = 2.2;
    c.beginPath(); c.arc(px, py, RR, -142 * D2R, -38 * D2R); c.stroke();
    for (let i = -6; i <= 6; i++) {
      const a = (-90 + i * 8.4) * D2R;
      const major = i % 2 === 0;
      c.strokeStyle = '#2e302e'; c.lineWidth = major ? 2.4 : 1.3;
      c.beginPath();
      c.moveTo(px + Math.cos(a) * (RR - (major ? 12 : 7)), py + Math.sin(a) * (RR - (major ? 12 : 7)));
      c.lineTo(px + Math.cos(a) * RR, py + Math.sin(a) * RR);
      c.stroke();
    }
    c.fillStyle = '#2a2c2b'; c.font = `700 12px ${MONO}`; c.textAlign = 'center'; c.textBaseline = 'middle';
    for (let i = -6; i <= 6; i += 2) {
      const a = (-90 + i * 8.4) * D2R;
      c.fillText(String(i / 2), px + Math.cos(a) * (RR - 24), py + Math.sin(a) * (RR - 24));
    }
    c.fillStyle = '#34373a'; c.font = `700 16px ${FONT}`; c.textAlign = 'center';
    c.fillText('检 流 计', px, 66);
    c.fillStyle = '#6a655a'; c.font = `600 12px ${MONO}`;
    c.fillText('GALVANOMETER', px, 84);
    // 高光
    const refl = c.createLinearGradient(wx, wy, wx + ww * 0.7, wy + wh);
    refl.addColorStop(0, 'rgba(255,255,255,0.30)'); refl.addColorStop(0.35, 'rgba(255,255,255,0.02)'); refl.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = refl; c.fillRect(wx, wy, ww, wh);
    c.restore();
    // 调零螺钉
    c.beginPath(); c.arc(132, 191, 8.5, 0, Math.PI * 2);
    c.fillStyle = '#5b5d59'; c.fill(); c.strokeStyle = '#393b38'; c.lineWidth = 1.5; c.stroke();
    c.strokeStyle = '#d9d5c6'; c.lineWidth = 2;
    c.beginPath(); c.moveTo(126, 194); c.lineTo(138, 188); c.stroke();

    // ── 比例臂旋钮
    const ratioLabels = ['×10⁻³', '×10⁻²', '×10⁻¹', '×1', '×10', '×10²', '×10³'];
    this._paintKnobRing(c, QJ_PX.ratio[0], QJ_PX.ratio[1], 45, 50, RATIO_ANG, ratioLabels, 63, 13.5, true);
    // ── 电源选择
    const powerLabels = ['断', '3V', '9V', '15V'];
    this._paintKnobRing(c, QJ_PX.power[0], QJ_PX.power[1], 45, 50, POWER_ANG, powerLabels, 63, 15, true);
    c.fillStyle = '#3f3a31'; c.font = `600 16px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('电源选择', 558, 228);

    // 电源指示灯座 + 文字
    c.beginPath(); c.arc(QJ_PX.led[0], QJ_PX.led[1], 16, 0, Math.PI * 2);
    c.fillStyle = '#c5c3b8'; c.fill(); c.strokeStyle = '#89877d'; c.lineWidth = 1.5; c.stroke();
    c.fillStyle = '#3f3a31'; c.font = `600 16px ${FONT}`; c.textAlign = 'center';
    c.fillText('电源指示', QJ_PX.led[0], 118);

    // ── 四个比较臂度盘
    const dialNames = ['×1000', '×100', '×10', '×1'];
    QJ_PX.digits.forEach(([px, py], i) => {
      // 度盘下的黑色底盘阴影
      c.beginPath(); c.arc(px, py, 52, 0, Math.PI * 2);
      c.fillStyle = 'rgba(26,28,28,0.92)'; c.fill();
      c.beginPath(); c.arc(px, py, 54.5, 0, Math.PI * 2);
      c.strokeStyle = 'rgba(120,118,108,0.5)'; c.lineWidth = 1.2; c.stroke();
      c.fillStyle = '#282b2d'; c.font = `700 13px ${MONO}`; c.textAlign = 'center'; c.textBaseline = 'middle';
      for (let d = 0; d < 10; d++) {
        const a = (DIAL_ANG0 + 30 * d) * D2R;
        c.fillText(String(d), px + Math.cos(a) * 64, py - Math.sin(a) * 64 + 0.5);
      }
      // 指示三角 + 名称
      c.fillStyle = '#3d3932';
      c.beginPath(); c.moveTo(px, 372); c.lineTo(px - 7, 384); c.lineTo(px + 7, 384); c.closePath(); c.fill();
      c.font = `700 17px ${FONT}`; c.fillText(dialNames[i], px, 401);
    });

    // ── 下排：B / G / 灵敏度 / 调零 / Rx
    for (const [key, px, py, screws] of [['B', 148, 486, [112, 184]], ['G', 286, 486, [250, 322]]]) {
      c.beginPath(); c.arc(px, py, 22, 0, Math.PI * 2);
      c.fillStyle = 'rgba(80,80,72,0.35)'; c.fill();
      for (const sx of screws) {
        c.beginPath(); c.arc(sx, py, 5.2, 0, Math.PI * 2);
        c.fillStyle = '#b0ada0'; c.fill(); c.strokeStyle = '#858176'; c.lineWidth = 1.3; c.stroke();
      }
      c.fillStyle = '#2f2f2c'; c.font = `700 21px ${MONO}`; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(key, px, 534);
    }
    // 灵敏度 / 调零 弧箭头 + 底盘
    for (const [px, py, label] of [[QJ_PX.sens[0], QJ_PX.sens[1], '灵敏度'], [QJ_PX.zero[0], QJ_PX.zero[1], '调零']]) {
      c.beginPath(); c.arc(px, py, 45, 0, Math.PI * 2);
      c.fillStyle = 'rgba(26,28,28,0.92)'; c.fill();
      c.strokeStyle = '#353837'; c.lineWidth = 3.2;
      c.beginPath(); c.arc(px, py + 2, 51, Math.PI * 1.16, Math.PI * 1.84); c.stroke();
      for (const s of [-1, 1]) {
        const a = Math.PI * (s < 0 ? 1.16 : 1.84);
        const ax = px + Math.cos(a) * 51, ay = py + 2 + Math.sin(a) * 51;
        c.save(); c.translate(ax, ay); c.rotate(a + (s < 0 ? 1.57 : -1.57));
        c.fillStyle = '#353837'; c.beginPath(); c.moveTo(0, -5); c.lineTo(8, 4); c.lineTo(-5, 3); c.closePath(); c.fill();
        c.restore();
      }
      c.fillStyle = '#2f2f2c'; c.font = `700 17px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(label, px, 542);
    }
    // 灵敏度档位标记（×1 ×2 ×4 ×8，沿旋钮上方弧线）
    ['×1', '×2', '×4', '×8'].forEach((lab, i) => {
      const a = SENS_ANG[i] * D2R;
      c.fillStyle = '#2b2d2c'; c.font = `700 13px ${MONO}`; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(lab, QJ_PX.sens[0] + Math.cos(a) * 65, QJ_PX.sens[1] - Math.sin(a) * 65);
    });
    // Rx
    c.fillStyle = '#2f302d'; c.font = `700 21px ${MONO}`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('Rx', 872, 424);
    for (const [px, py] of QJ_PX.rx) {
      c.beginPath(); c.arc(px, py, 22, 0, Math.PI * 2);
      c.fillStyle = 'rgba(50,50,44,0.3)'; c.fill();
    }
    c.fillStyle = '#4a4438'; c.font = `600 16px ${FONT}`; c.textAlign = 'center';
    c.fillText('接热敏电阻', 872, 540);
  }

  _paintKnobRing(c, cx, cy, rIn, rOut, angles, labels, radius, fontPx, bold) {
    c.beginPath(); c.arc(cx, cy, rOut - 4, 0, Math.PI * 2);
    c.fillStyle = 'rgba(26,28,28,0.92)'; c.fill();
    c.textAlign = 'center'; c.textBaseline = 'middle';
    angles.forEach((deg, i) => {
      const a = deg * D2R;
      const ca = Math.cos(a), sa = Math.sin(a);
      c.strokeStyle = '#3a3c3a'; c.lineWidth = 2.2;
      c.beginPath(); c.moveTo(cx + ca * (rOut - 6), cy - sa * (rOut - 6)); c.lineTo(cx + ca * (rOut + 4), cy - sa * (rOut + 4)); c.stroke();
      c.fillStyle = '#2d302f'; c.font = `${bold ? 700 : 600} ${fontPx}px ${FONT}`;
      c.fillText(labels[i], cx + ca * radius, cy - sa * radius);
    });
  }

  /**
   * 加热开关：左右拨动开关（滑钮在水平长槽里左右滑动）。
   * 左 = 开（xOn < 0）、右 = 关（xOff > 0）；返回 { g, knob, xOn, xOff }。
   */
  _makeHeatSwitch(parent, lx, ly) {
    const g = new THREE.Group();
    g.position.set(lx, ly, 0.0006);
    parent.add(g);
    const pick = { type: 'dht-heat' };
    const bodyMat = this._std(0x2b2a26, 0.55, 0.25);
    const faceMat = this._std(0x4a463c, 0.5, 0.3);
    const knobMat = this._std(0xece8dc, 0.42, 0.18);
    const ribMat = this._std(0xcfcabd, 0.5, 0.15);
    const dark = this._std(0x0b0c0d, 0.85, 0.05);
    // 底座（深色塑料座）
    const baseW = 0.0264, baseH = 0.0154, baseD = 0.0040;
    const base = this._box(baseW, baseH, baseD, bodyMat);
    base.position.z = baseD / 2;
    base.userData.pick = pick;
    g.add(base);
    this.pickables.push(base);
    // 面板上的浅色凸台
    const face = this._box(baseW - 0.0032, baseH - 0.0032, 0.0010, faceMat);
    face.position.z = baseD + 0.0002;
    g.add(face);
    // 滑槽（黑色凹槽）
    const slot = this._box(0.0188, 0.0030, 0.0010, dark);
    slot.position.z = baseD + 0.0010;
    g.add(slot);
    // 拨钮（沿 x 滑动）
    const knob = new THREE.Group();
    knob.position.set(0.0074, 0, baseD + 0.0006);
    g.add(knob);
    const kW = 0.0096, kH = 0.0114, kD = 0.0058;
    const kbody = this._box(kW, kH, kD, knobMat);
    kbody.position.z = kD / 2;
    kbody.userData.pick = pick;
    knob.add(kbody);
    this.pickables.push(kbody);
    // 顶面防滑竖棱
    for (const dx of [-0.0026, 0, 0.0026]) {
      const rib = this._box(0.0012, kH - 0.0034, 0.0010, ribMat);
      rib.position.set(dx, 0, kD + 0.0002);
      rib.userData.pick = pick;
      knob.add(rib);
      this.pickables.push(rib);
    }
    // 拨钮上的红色位置标线
    const mark = this._box(kW - 0.0024, 0.0014, 0.0005, this._std(0xb5352c, 0.5, 0.1));
    mark.position.set(0, kH * 0.30, kD + 0.0006);
    knob.add(mark);
    return { g, knob, xOn: -0.0074, xOff: 0.0074 };
  }

  /** 白色丝印圆帽按键（DHT ▲▼S、QJ B/G）。返回 { g, capG, baseZ, travel, cap, pick } */
  _makePushBtn(parent, lx, ly, r, h, capMat, glyphTex, pick, opts = {}) {
    const g = new THREE.Group();
    g.position.set(lx, ly, 0.0008);
    parent.add(g);
    const baseZ = opts.baseZ ?? 0.0020;      // 弹起时帽底离面板的高度
    const travel = opts.travel ?? 0.0018;    // 按下时下沉量
    const ringH = opts.ringH ?? 0.0022;      // 底座护圈高度
    const ring = this._cyl(r * 1.28, r * 1.34, ringH, this._std(0x25231f, 0.55, 0.25), 'z', 28);
    ring.position.z = ringH / 2;
    g.add(ring);
    const capG = new THREE.Group();
    capG.position.z = baseZ;
    g.add(capG);
    const cap = this._cyl(r, r * 1.04, h, capMat, 'z', 28);
    cap.position.z = h / 2;
    capG.add(cap);
    let glyph = null;
    if (glyphTex) {
      glyph = new THREE.Mesh(new THREE.CircleGeometry(r * 0.84, 28), new THREE.MeshStandardMaterial({
        map: glyphTex, roughness: 0.5, metalness: 0.1,
      }));
      glyph.position.z = h + 0.0003;
      capG.add(glyph);
    }
    if (pick) {
      cap.userData.pick = pick;
      this.pickables.push(cap);
      if (glyph) { glyph.userData.pick = pick; this.pickables.push(glyph); }
    }
    return { g, capG, cap, glyph, baseZ, travel };
  }

  /** 旋钮：底盘 + 银色帽 + 指针（默认指向上方，rotation.z 从 0 起算） */
  _makeKnob(parent, lx, ly, r, h, { pick } = {}) {
    const g = new THREE.Group();
    g.position.set(lx, ly, 0.0010);
    parent.add(g);
    const skirtMat = new THREE.MeshStandardMaterial({ color: 0x15181b, roughness: 0.4, metalness: 0.25 });
    const capMat = new THREE.MeshStandardMaterial({ color: 0xc9cfd4, roughness: 0.24, metalness: 0.92 });
    const skirt = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.93, r * 1.02, h, 40, 1, false), skirtMat);
    skirt.rotation.x = Math.PI / 2;
    skirt.position.z = h / 2;
    skirt.castShadow = true; skirt.receiveShadow = true;
    g.add(skirt);
    // 防滑竖纹环
    const knurl = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.005, r * 1.02, h * 0.42, 40, 1, true), this._std(0x0b0d0f, 0.55, 0.3));
    knurl.rotation.x = Math.PI / 2;
    knurl.position.z = h * 0.3;
    g.add(knurl);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.69, r * 0.74, h * 0.42, 36), capMat);
    cap.rotation.x = Math.PI / 2;
    cap.position.z = h + h * 0.10;
    cap.castShadow = true;
    g.add(cap);
    const ptrMat = new THREE.MeshBasicMaterial({ color: 0xf2eedf });
    const ptr = new THREE.Mesh(new THREE.BoxGeometry(r * 0.14, r * 0.36, 0.0009), ptrMat);
    ptr.position.set(0, r * 0.77, h + 0.0008);
    g.add(ptr);
    if (pick) {
      skirt.userData.pick = pick; cap.userData.pick = pick;
      this.pickables.push(skirt, cap);
    }
    return { g, skirt, cap, ptr };
  }

  /** 接线柱：'nut' = 奶白滚花螺母（热学仪）；'post' = 黑色塑料接线柱（电桥 Rx） */
  _makeJack(parent, lx, ly, ringColor, style, pick) {
    const g = new THREE.Group();
    g.position.set(lx, ly, 0.0008);
    parent.add(g);
    const ringMat = this._std(ringColor, 0.42, 0.18);
    if (style === 'nut') {
      const ivory = this._std(0xdedacb, 0.55, 0.12);
      const nut = this._cyl(0.0079, 0.0084, 0.0080, ivory, 'z', 24);
      nut.position.z = 0.0040;
      g.add(nut);
      // 滚花棱
      for (let i = 0; i < 12; i++) {
        const a = i / 12 * Math.PI * 2;
        const rib = this._box(0.0010, 0.0016, 0.0072, ivory);
        rib.position.set(Math.cos(a) * 0.0083, Math.sin(a) * 0.0083, 0.0040);
        rib.rotation.z = a + Math.PI / 2;
        g.add(rib);
      }
      const collar = this._cyl(0.0062, 0.0062, 0.0030, ringMat, 'z', 22);
      collar.position.z = 0.0092;
      g.add(collar);
      const holeM = this._std(0x050607, 0.9, 0.0);
      const hole = this._cyl(0.0036, 0.0036, 0.0034, holeM, 'z', 20);
      hole.position.z = 0.0100;
      g.add(hole);
    } else {
      const postMat = this._std(0x1b1d20, 0.42, 0.22);
      const baseR = this._cyl(0.0115, 0.0122, 0.0040, postMat, 'z', 24);
      baseR.position.z = 0.0020;
      g.add(baseR);
      const post = this._cyl(0.0086, 0.0092, 0.0110, postMat, 'z', 24);
      post.position.z = 0.0095;
      g.add(post);
      const collar = this._cyl(0.0064, 0.0064, 0.0030, ringMat, 'z', 22);
      collar.position.z = 0.0160;
      g.add(collar);
      const holeM = this._std(0x050607, 0.9, 0.0);
      const hole = this._cyl(0.0034, 0.0034, 0.0034, holeM, 'z', 20);
      hole.position.z = 0.0170;
      g.add(hole);
    }
    // 插线锚点（世界坐标由调用方用 getWorldPosition 取）：螺母式在孔口，柱式在柱顶
    const anchor = new THREE.Object3D();
    anchor.position.set(0, 0, style === 'nut' ? 0.0112 : 0.0182);
    g.add(anchor);
    // 拾取圆片（悬在插孔上方 1~2 mm，俯视与正视都能点到）
    this._invisiblePick(style === 'nut' ? 0.0140 : 0.0160, pick, g, [0, 0, style === 'nut' ? 0.0134 : 0.0206]);
    return anchor;
  }

  /** 面板安装 BNC 插座 + 预插好的插头 / 护套（与热学仪面板同一套尺寸）；局部 +z 为表面外法线，返回出线点世界坐标 */
  _bncSocket(parent, x, y, z, axis = 'z', { tipR = 0.0040, bootR = 0.0058 } = {}) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    if (axis === 'y') g.rotation.x = -Math.PI / 2;
    else if (axis === 'x') g.rotation.y = Math.PI / 2;
    parent.add(g);
    const metal = this._std(0xb9c2c9, 0.28, 0.9);
    const dark = this._std(0x24282c, 0.5, 0.3);
    const hex = this._cyl(0.0092, 0.0092, 0.005, metal, 'z', 6);
    hex.position.z = 0.0025;
    g.add(hex);
    const barrel = this._cyl(0.0062, 0.0062, 0.016, metal, 'z', 20);
    barrel.position.z = 0.013;
    g.add(barrel);
    const nutb = this._cyl(0.0078, 0.0078, 0.008, metal, 'z', 12);
    nutb.position.z = 0.025;
    g.add(nutb);
    const plug = this._cyl(0.0058, 0.0052, 0.020, dark, 'z', 18);
    plug.position.z = 0.019;
    g.add(plug);
    const boot = this._cyl(tipR, bootR, 0.024, dark, 'z', 16);   // 靠插头一端粗、出线端细
    boot.position.z = 0.035;
    g.add(boot);
    return new THREE.Vector3(0, 0, 0.047).applyQuaternion(g.quaternion).add(g.position).toArray();
  }

  _glyphTex(ch, { bg = '#d8d6cf', fg = '#2b2b28', size = 38, mono = false } = {}) {
    const cv = document.createElement('canvas');
    cv.width = 96; cv.height = 96;
    const c = cv.getContext('2d');
    c.fillStyle = bg;
    c.beginPath(); c.arc(48, 48, 47, 0, Math.PI * 2); c.fill();
    // 中心略亮
    const g = c.createRadialGradient(40, 36, 4, 48, 48, 46);
    g.addColorStop(0, 'rgba(255,255,255,0.25)'); g.addColorStop(1, 'rgba(0,0,0,0.06)');
    c.fillStyle = g; c.beginPath(); c.arc(48, 48, 47, 0, Math.PI * 2); c.fill();
    c.fillStyle = fg; c.font = `700 ${size}px ${mono ? MONO : FONT}`;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(ch, 48, 51);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.aniso;
    return tex;
  }

  // ═══════════════════════════════════════════ 预置线缆
  _buildCables() {
    // 热学仪面板右端三只 BNC（信号 / 风扇 / 加热电流）各一根黑线，分别接到炉上三处插座：
    //   信号 → 炉顶压帽（红圈）；风扇 → 炉座上表面（绿圈）；加热电流 → 夹具块前面（蓝圈）
    // 走线：出面板 → 垂落台面 → 沿台面前侧（两仪之间、测量线后方）横走 → 分流到各插座；全程不穿越机箱 / 炉体 / 立柱
    const rubber = 0x151719;
    const [sigA, fanA, heatA] = this.dhtBncTips;
    const sigB = this.bncOutSig, clampB = this.bncOutClamp, baseB = this.bncOutBase;
    const ys = 0.0038;   // 信号线半径 0.0044：中心略沉 0.6 mm 贴合台面
    const yT = 0.0028;   // 风扇 / 加热电流线半径 0.0034

    // ── 信号：热学仪「信号」BNC → 炉顶探头压帽（从两仪之间绕到炉后左侧上行，再拱到炉顶上方垂插入座）
    const sig = this._tube([
      [sigA[0], sigA[1], sigA[2] - 0.003],
      [sigA[0], sigA[1] - 0.006, sigA[2] + 0.015],
      [sigA[0], sigA[1] - 0.030, sigA[2] + 0.024],
      [sigA[0] - 0.002, 0.024, sigA[2] + 0.022],
      [sigA[0] - 0.004, ys, sigA[2] + 0.013],
      [-0.385, ys, 0.287],
      [-0.340, ys, 0.286],
      [-0.280, ys, 0.286],
      [-0.220, ys, 0.286],
      [-0.186, ys, 0.280],
      [-0.166, ys, 0.256],
      [-0.155, ys, 0.204],
      [-0.151, ys, 0.110],
      [-0.152, ys, -0.010],
      [-0.155, ys, -0.110],
      [-0.160, 0.016, -0.185],
      [-0.169, 0.090, -0.213],
      [-0.172, 0.205, -0.221],
      [-0.170, 0.325, -0.219],
      [-0.165, 0.428, -0.211],
      [-0.149, 0.496, -0.203],
      [-0.107, 0.541, -0.196],
      [-0.053, 0.556, -0.191],
      [0.008, 0.557, -0.190],
      [0.040, 0.550, -0.190],
      [0.053, 0.538, -0.190],
      [sigB[0], sigB[1] + 0.008, sigB[2]],
      [sigB[0], sigB[1] - 0.002, sigB[2]],
    ], 0.0044, rubber, { rough: 0.48, seg: 200 });

    // ── 风扇：热学仪「风扇」BNC → 两仪之间垂直上行 → 翻过炉座前面、从上方垂插炉座上表面的风扇插座（绿圈）
    const fan = this._tube([
      [fanA[0], fanA[1], fanA[2] - 0.003],
      [fanA[0] + 0.001, fanA[1] - 0.006, fanA[2] + 0.014],
      [fanA[0] + 0.003, fanA[1] - 0.026, fanA[2] + 0.028],
      [fanA[0] + 0.008, 0.024, fanA[2] + 0.030],
      [fanA[0] + 0.016, 0.008, fanA[2] + 0.028],
      [fanA[0] + 0.026, yT, 0.306],
      [-0.290, yT, 0.3055],
      [-0.200, yT, 0.305],
      [-0.100, yT, 0.305],
      [-0.010, yT, 0.304],
      [0.014, yT, 0.300],
      [0.026, 0.005, 0.286],
      [0.031, 0.014, 0.258],
      [0.033, 0.030, 0.220],
      [0.033, 0.055, 0.175],
      [0.033, 0.085, 0.130],
      [0.034, 0.114, 0.088],
      [0.036, 0.138, 0.048],
      [0.040, 0.150, 0.008],
      [0.045, 0.150, -0.034],
      [0.048, 0.138, -0.060],
      [0.048, 0.118, -0.070],
      [0.048, 0.100, -0.072],
      [0.048, 0.088, -0.072],
      [baseB[0], baseB[1] + 0.002, baseB[2]],
    ], 0.0034, rubber, { rough: 0.5, seg: 190 });

    // ── 加热电流：热学仪「加热电流」BNC → 台面前侧 → 炉前右侧上行 → 拱入夹具块前面的加热电流插座（蓝圈）
    const heat = this._tube([
      [heatA[0], heatA[1], heatA[2] - 0.003],
      [heatA[0] + 0.001, heatA[1] - 0.006, heatA[2] + 0.014],
      [heatA[0] + 0.004, heatA[1] - 0.026, heatA[2] + 0.030],
      [heatA[0] + 0.012, 0.024, heatA[2] + 0.044],
      [heatA[0] + 0.022, 0.008, heatA[2] + 0.046],
      [heatA[0] + 0.040, yT, 0.324],
      [-0.240, yT, 0.324],
      [-0.160, yT, 0.3235],
      [-0.070, yT, 0.3235],
      [0.020, yT, 0.322],
      [0.048, 0.005, 0.310],
      [0.064, 0.013, 0.280],
      [0.071, 0.026, 0.240],
      [0.074, 0.048, 0.196],
      [0.074, 0.075, 0.152],
      [0.073, 0.108, 0.106],
      [0.071, 0.145, 0.060],
      [0.068, 0.185, 0.015],
      [0.065, 0.228, -0.030],
      [0.062, 0.268, -0.066],
      [0.059, 0.300, -0.092],
      [0.056, 0.320, -0.108],
      [0.055, 0.331, -0.116],
      [clampB[0], clampB[1], clampB[2] + 0.003],
    ], 0.0034, rubber, { rough: 0.5, seg: 190 });
    this.powerCables = { sig, fan, heat };
  }

  _buildMeasureWires() {
    // 热学实验仪「热敏电阻」黑 / 红柱 → 电桥顶面 Rx 黑 / 红柱（默认接好；可点接线柱取下重接）
    this.scene.updateMatrixWorld(true);
    const wpt = (j) => j.tip.getWorldPosition(new THREE.Vector3()).toArray();
    const dhtL = this.dhtJacks['th-black'], dhtR = this.dhtJacks['th-red'];
    const rxL = this.qjRx['rx-black'], rxR = this.qjRx['rx-red'];
    const mk = (color, aArr, bArr, lane) => {
      const a = new THREE.Vector3(...aArr), b = new THREE.Vector3(...bArr);
      const zT = lane;                    // 两线在桌面走线带的前后错位（红在前、黑在后）
      const yT = 0.0028;                  // 落在台面上（线半径 2 mm，微嵌入式接触）
      const xr = b.x;                      // 沿电桥前侧上行的 x（正对 Rx 柱）
      const pts = [
        [a.x, a.y, a.z],
        [a.x, a.y - 0.004, a.z + 0.018],
        [a.x - 0.001, a.y - 0.030, a.z + 0.042],
        [a.x + 0.002, 0.022, a.z + 0.068],
        [a.x + 0.016, yT + 0.002, 0.330 + zT],
        [a.x + 0.060, yT, 0.334 + zT],
        [-0.260, yT, 0.352 + zT],
        [-0.040, yT, 0.366 + zT],
        [0.190, yT, 0.372 + zT],
        [0.380, yT, 0.366 + zT],
        [xr - 0.030, yT + 0.001, 0.340 + zT],
        [xr - 0.004, 0.012, 0.326 + zT * 0.5],
        [xr, 0.046, 0.314],
        [xr, 0.082, 0.296],
        [xr, 0.100, 0.268],
        [xr, b.y + 0.026, b.z + 0.024],
        [xr, b.y + 0.020, b.z + 0.008],
        [xr, b.y + 0.004, b.z + 0.0005],
        [xr, b.y, b.z],
      ];
      return this._tube(pts, 0.0020, color, { rough: 0.5, metal: 0.05, seg: 190 });
    };
    this.measureWires = {
      black: mk(0x16181a, wpt(dhtL), wpt(rxL), 0),
      red: mk(0xa42626, wpt(dhtR), wpt(rxR), 0.011),
    };
    this._applyDht();
  }

  // ═══════════════════════════════════════════ 交互拾取
  _bindPick() {
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    let dx = 0, dy = 0, armed = false;
    const hitAt = (e) => {
      const r = this.canvas.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, this.camera);
      const hits = ray.intersectObjects(this.pickables, false);
      return hits.length ? hits[0] : null;
    };
    this.canvas.addEventListener('pointerdown', (e) => { dx = e.clientX; dy = e.clientY; armed = true; });
    this.canvas.addEventListener('pointerup', (e) => {
      if (!armed) return;
      armed = false;
      if (Math.hypot(e.clientX - dx, e.clientY - dy) > 7) return;
      const h = hitAt(e);
      if (!h) return;
      const p = h.object.userData.pick;
      if (!p) return;
      const ev = { ...p };
      if (p.type === 'qj-digit') {
        // 面板是倾斜的顶面：转到面板局部坐标比较，局部 +y（朝面板后方）为上半 → +1
        const cl = this._dialLocal[p.idx];
        const lp = this.qjGroup.worldToLocal(h.point.clone());
        ev.dir = lp.y >= cl.y ? 1 : -1;
      }
      if (p.type === 'dht-key') {
        const b = this.dhtBtns[p.key];
        if (b) {
          if (this._press) { const old = this.dhtBtns[this._press.key]; if (old) old.capG.position.z = old.baseZ; }
          this._press = { key: p.key, until: performance.now() + 150 };
        }
      }
      this.onPick?.(ev);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      this.canvas.style.cursor = hitAt(e) ? 'pointer' : '';
    });
  }

  // ═══════════════════════════════════════════ 状态更新
  update(s = {}) {
    if (s.dht) Object.assign(this.state.dht, s.dht);
    if (s.qj) Object.assign(this.state.qj, s.qj);
    if (s.wires) Object.assign(this.state.wires, s.wires);
    if (s.meter !== undefined) this._meterTarget = clamp(s.meter, -1, 1);
    if (s.heat !== undefined) this._heatTarget = clamp(s.heat, 0, 1);
    if (s.pending !== undefined) this.setPending(s.pending);
    this._applyQj();
    this._applyDht();
  }

  _applyQj() {
    const q = this.state.qj;
    this._rotTargets.ratio = RATIO_ANG[clamp(q.ratioIdx, 0, 6)] * D2R - Math.PI / 2;
    this._rotTargets.power = POWER_ANG[clamp(q.powerIdx, 0, 3)] * D2R - Math.PI / 2;
    for (let i = 0; i < 4; i++) this._rotTargets['d' + i] = (DIAL_ANG0 + 30 * (q.digits[i] % 10)) * D2R - Math.PI / 2;
    this._rotTargets.sens = SENS_ANG[clamp(q.sensIdx, 0, 3)] * D2R - Math.PI / 2;
    for (const [key, on] of [['B', q.B], ['G', q.G]]) {
      const b = this.qjBtns[key];
      if (b) b.capG.position.z = b.baseZ - (on ? b.travel : 0);
    }
    const on = q.powerIdx > 0;
    this.ledMat.color.setHex(on ? 0xff3a2a : 0x431512);
    this.ledMat.emissive.setHex(on ? 0xff2a1a : 0x1a0605);
    this.ledMat.emissiveIntensity = on ? 2.4 : 0.35;
  }

  _applyDht() {
    const d = this.state.dht;
    if (this.heatSw) this._swTarget = d.heatOn ? this.heatSw.xOn : this.heatSw.xOff;
    if (this.measureWires) {
      this.measureWires.black.visible = !!this.state.wires.black;
      this.measureWires.red.visible = !!this.state.wires.red;
    }
    if (this.furnaceLedMat) {
      const on = d.heatOn;
      this.furnaceLedMat.color.setHex(on ? 0xff3b2b : 0x40110d);
      this.furnaceLedMat.emissive.setHex(on ? 0xff2a1a : 0x1a0504);
      this.furnaceLedMat.emissiveIntensity = on ? 2.0 : 0.3;
    }
  }

  /** 高亮待接线的一对端点（红线 / 黑线） */
  setPending(p) {
    this.state.pending = p;
    if (p === this._pendingKey) return;
    this._pendingKey = p;
    // 未接线的一侧保持常亮提示：用一个小的悬浮光环；简单起见直接旋转对应插头环? 这里只记录状态
  }

  _syncKnobRotations(k) {
    for (const key of Object.keys(this.knobs)) {
      const g = this.knobs[key].g;
      const target = key === 'dhtKnob' ? this._rotTargets.dhtKnob : this._rotTargets[key];
      if (target === undefined) continue;
      if (key === 'dhtKnob') { g.rotation.z += (target - g.rotation.z) * k; continue; }
      let d = target - g.rotation.z;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      g.rotation.z += d * k;
      if (Math.abs(d) < 0.0005) g.rotation.z = target;
    }
  }

  // ════════════════════════ 视角
  _fitView(target, dir, halfW, halfH, pad) {
    const th = Math.tan((this.camera.fov * D2R) / 2);
    const aspect = this.camera.aspect || 1;
    const d = new THREE.Vector3(dir[0], dir[1], dir[2]).normalize();
    const dist = Math.max(halfW / (th * aspect), halfH / th) + pad;
    const p = new THREE.Vector3(target[0], target[1], target[2]).addScaledVector(d, dist);
    return { p: [p.x, p.y, p.z], t: target };
  }

  setView(name) {
    const V = name === 'iso'
      ? this._fitView([0.0, 0.205, 0.0], [0.36, 0.52, 0.86], 0.72, 0.335, 0.10)
      : name === 'controller'
        ? { p: [-0.445, 0.208, 0.912], t: [-0.445, 0.132, 0.228] }
        : name === 'bridge'
          ? { p: [0.405, 0.690, 0.690], t: [0.405, 0.100, 0.148] }
          : name === 'furnace'
            ? { p: [0.015, 0.620, 0.640], t: [0.000, 0.245, -0.190] }
            : null;
    if (!V) return;
    this.viewName = name;
    this.camAnim = {
      from: this.camera.position.clone(),
      to: new THREE.Vector3(...V.p),
      tFrom: this.controls.target.clone(),
      tTo: new THREE.Vector3(...V.t),
      f: 0, dur: 44,
    };
  }

  resize() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  animate = () => {
    if (this.disposed) return;
    this._raf = requestAnimationFrame(this.animate);
    this.time += 1 / 60;
    const dt = Math.min(0.05, 1 / 60);
    if (this.camAnim) {
      const a = this.camAnim;
      a.f += 1;
      const k = Math.min(1, a.f / a.dur);
      const e = 1 - Math.pow(1 - k, 3);
      this.camera.position.lerpVectors(a.from, a.to, e);
      this.controls.target.lerpVectors(a.tFrom, a.tTo, e);
      if (k >= 1) this.camAnim = null;
    }
    // 旋钮缓动
    this._syncKnobRotations(Math.min(1, dt * 13));
    // 加热开关拨钮：左右滑动到 开（左）/ 关（右）
    if (this.heatSw) {
      this._swX += (this._swTarget - this._swX) * Math.min(1, dt * 16);
      this.heatSw.knob.position.x = this._swX;
    }
    // 按键瞬按
    if (this._press) {
      const now = performance.now();
      const b = this.dhtBtns[this._press.key];
      if (b) b.capG.position.z = b.baseZ - (now < this._press.until ? (b.travel ?? 0.0018) : 0);
      if (now >= this._press.until) this._press = null;
    }
    // 检流计指针（平滑）
    this._meter += (this._meterTarget - this._meter) * Math.min(1, dt * 11);
    if (this.qjNeedle) this.qjNeedle.rotation.z = -this._meter * 54 * D2R;
    // 炉体热光
    this._heat += (this._heatTarget - this._heat) * Math.min(1, dt * 3.2);
    if (this.heatGlow) this.heatGlow.material.opacity = this._heat * 0.82;
    if (this.heatLight) this.heatLight.intensity = this._heat * (theme.name === 'light' ? 0.45 : 1.3);
    if (this.plateMat) this.plateMat.emissiveIntensity = this._heat * (theme.name === 'light' ? 0.05 : 0.09);
    // DHT 数码管：编辑时设定值以明暗闪烁（周期 0.9 s，按墙钟计时；数字始终显示）；
    // _syncDhtPanel 内部按 key 去重
    const blinkOn = Math.floor(performance.now() / 450) % 2 === 0;
    this._syncDhtPanel(blinkOn);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this._raf);
    this.controls.dispose();
    this.renderer.dispose();
  }
}
