/**
 * 多普勒效应的研究与应用 —— 三维装置（按实拍仪器与教材图复刻，去品牌 / 型号）
 *
 *   · 木质台面
 *   · 导轨组件：黑色型材梁 + 两根镀铬光轴 + 中央丝杠；两端橙色缓冲块
 *       - 左端：步进电机 + 减速箱 + 立式安装板（黑色）
 *       - 右端：黑色底座 + 立颈 + 超声发射 / 接收头（端面两个圆形换能器）
 *       - 三个槽型光电门（蓝色小板 + 黑色 U 型槽）：左限位 / 中间测速 / 右限位
 *   · 小车：黑色滑块 + 银色 L 形铝反射板（竖板正对换能器）+ 挡光片（1.2 cm）
 *   · 主机：蓝灰机箱 + 奶白前面板（LCD 屏、蓝色按键：复位 / 十字 / 返回、
 *           四个 BNC：发射 / 接收 / 频率 / 参考）；面板丝印不含品牌与型号
 *   · 线缆：电机 2 根、光电门 3 根、换能器 2 根同轴线，各走各的车道，不穿模
 *
 * 坐标：台面 y = 0；导轨沿 x，位于 z = RAIL_Z；小车中心 x ∈ [INSTR.xL, INSTR.xR]。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { INSTR, clamp } from '../core/doppler.js';
import { theme } from '../ui/theme.js';
import { woodTexture, panelTexture, transducerTexture, brushedTexture } from './textures.js';

const D2R = Math.PI / 180;
const RAIL_Z = 0.150;
const X_L = INSTR.xL;             // −0.400
const X_R = INSTR.xR;             // +0.280

// 主机（局部坐标：组原点在机身底面中心，y 向上，z 朝前）
const BOX = { w: 0.360, h: 0.292, d: 0.280, x: 0.0, y0: 0.010, z: -0.150 };
const FRONT_Z = BOX.d / 2;        // 0.140
const PANEL = { w: 0.330, h: 0.280, cy: 0.151, z: FRONT_Z + 0.0038 };
const SCREEN = { cy: 0.214, w: 0.168, h: 0.105 };
const KEYS = {
  reset: [-0.112, 0.110], back: [0.112, 0.110],
  up: [0, 0.136], down: [0, 0.084], left: [-0.034, 0.110], right: [0.034, 0.110], ok: [0, 0.110],
};
const KEY_LABEL = { reset: '复位', back: '返回', up: '', down: '', left: '', right: '', ok: 'OK' };
const BNC_X = [-0.106, -0.036, 0.036, 0.106];
const BNC_Y = 0.053;

const REFLECT_X = 0.0385;         // 反射板前表面相对小车中心的偏移（m）
const HEAD_FACE_X = 0.461;        // 换能器端面（世界 x）

export class DopplerBench {
  constructor(canvas) {
    this.canvas = canvas;
    this.disposed = false;
    this.time = 0;
    this.viewName = 'iso';
    this.onPick = null;
    this.buttons = [];
    this.gateLeds = {};
    this._press = null;
    this._screenKey = '';
    this.camAnim = null;

    this.state = {
      cartX: X_L,
      moving: false,
      temp: INSTR.tempDef,
      screen: { type: 'menu', sel: 0, items: ['多普勒效应验证（测声速）', '超声测速', '绘制速度曲线'] },
    };

    this._initRenderer();
    this._initScene();
    this._buildTable();
    this._buildRail();
    this._buildMotor();
    this._buildCart();
    this._buildGates();
    this._buildHead();
    this._buildConsole();
    this._buildCables();
    this._bindPick();

    this.resize();
    this.update({});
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
    this.camera.position.set(0.62, 0.64, 1.42);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.075;
    this.controls.minDistance = 0.22;
    this.controls.maxDistance = 5;
    this.controls.maxPolarAngle = Math.PI * 0.492;
    this.controls.target.set(0.0, 0.15, 0.02);

    const S = theme.scene;
    this.hemi = new THREE.HemisphereLight(0xdbe9f5, 0x2c241c, S.hemi);
    this.scene.add(this.hemi);

    this.keyLight = new THREE.DirectionalLight(0xfff4e6, S.key);
    this.keyLight.position.set(0.72, 1.65, 1.25);
    this.keyLight.target.position.set(0.0, 0.06, 0.05);
    this.scene.add(this.keyLight.target);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.camera.near = 0.2;
    this.keyLight.shadow.camera.far = 5.5;
    Object.assign(this.keyLight.shadow.camera, { left: -1.25, right: 1.25, top: 1.05, bottom: -0.95 });
    this.keyLight.shadow.bias = -0.0007;
    this.keyLight.shadow.normalBias = 0.006;
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(0x9fd8ff, S.rim);
    this.rimLight.position.set(-1.2, 0.9, -0.9);
    this.scene.add(this.rimLight);

    // 地面（随主题）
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

  /** 环境反射（室内摄影棚：顶部柔光 + 地平线亮带），否则镀铬轴与铝板会发黑 */
  _makeEnv() {
    const cv = document.createElement('canvas');
    cv.width = 512; cv.height = 256;
    const c = cv.getContext('2d');
    const g = c.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, '#dfeaf2');
    g.addColorStop(0.42, '#9fb3c2');
    g.addColorStop(0.50, '#6c7d89');
    g.addColorStop(0.54, '#3b434b');
    g.addColorStop(0.72, '#6b5a48');
    g.addColorStop(1, '#3a2e24');
    c.fillStyle = g; c.fillRect(0, 0, 512, 256);
    // 顶部几块柔光箱
    const boxes = [[70, 35, 90, 40, 0.95], [250, 22, 120, 46, 0.85], [420, 40, 60, 32, 0.8], [160, 96, 42, 22, 0.45], [350, 102, 46, 22, 0.45]];
    for (const [x, y, w, h, a] of boxes) {
      const rg = c.createRadialGradient(x + w / 2, y + h / 2, 2, x + w / 2, y + h / 2, Math.max(w, h) * 0.7);
      rg.addColorStop(0, `rgba(255,250,240,${a})`);
      rg.addColorStop(1, 'rgba(255,250,240,0)');
      c.fillStyle = rg; c.fillRect(x - 20, y - 20, w + 40, h + 40);
    }
    // 地平线亮带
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
    this._screenKey = '';
    this.update({});
  }

  // ── 材质 / 网格工具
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
  _torus(R, r, mat, axis = 'z', seg = 32) {
    const m = new THREE.Mesh(new THREE.TorusGeometry(R, r, 10, seg), mat);
    if (axis === 'x') m.rotation.y = Math.PI / 2;
    m.castShadow = true; m.receiveShadow = true;
    return m;
  }
  _edges(mesh, color = 0x05080a, opacity = 0.55) {
    const e = new THREE.LineSegments(
      new THREE.EdgesGeometry(mesh.geometry, 24),
      new THREE.LineBasicMaterial({ color, transparent: true, opacity })
    );
    mesh.add(e);
    return e;
  }
  _tube(pts, r, color, opts = {}) {
    const V = pts.map((p) => new THREE.Vector3(...p));
    const curve = new THREE.CatmullRomCurve3(V, false, 'centripetal', 0.5);
    const seg = opts.seg || Math.max(36, Math.min(160, Math.round(curve.getLength() / 0.008)));
    const mat = new THREE.MeshStandardMaterial({
      color, roughness: opts.rough ?? 0.72, metalness: opts.metal ?? 0.05,
    });
    const m = new THREE.Mesh(new THREE.TubeGeometry(curve, seg, r, 8, false), mat);
    m.castShadow = true;
    this.scene.add(m);
    return m;
  }
  _screw(x, y, z, mat, axis = 'y', r = 0.0034, h = 0.003) {
    const s = this._cyl(r, r, h, mat, axis, 16);
    s.position.set(x, y, z);
    return s;
  }

  // ═══════════════════════════════════════════ 实验台
  _buildTable() {
    const wood = woodTexture();
    wood.anisotropy = this.aniso;
    this.tableMat = new THREE.MeshStandardMaterial({ map: wood, color: 0xffffff, roughness: 0.68, metalness: 0.02 });
    const top = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.038, 0.70), this.tableMat);
    top.position.set(-0.03, -0.019, -0.02);
    top.receiveShadow = true; top.castShadow = true;
    this.scene.add(top);

    const edgeMat = this._std(0x5c3b1e, 0.74, 0.04);
    const addEdge = (w, h, d, x, y, z) => {
      const m = this._box(w, h, d, edgeMat);
      m.position.set(x, y, z);
      this.scene.add(m);
    };
    addEdge(1.524, 0.044, 0.020, -0.03, -0.060, 0.320);
    addEdge(1.524, 0.044, 0.020, -0.03, -0.060, -0.360);
    addEdge(0.020, 0.044, 0.70, -0.780, -0.060, -0.020);
    addEdge(0.020, 0.044, 0.70, 0.720, -0.060, -0.020);

    const legMat = this._std(0x1a1c1e, 0.82, 0.08);
    for (const [lx, lz] of [[-0.735, -0.300], [0.675, -0.300], [-0.735, 0.265], [0.675, 0.265]]) {
      const leg = this._box(0.060, 0.61, 0.060, legMat);
      leg.position.set(lx, -0.36, lz);
      this.scene.add(leg);
    }
  }

  // ═══════════════════════════════════════════ 导轨
  _buildRail() {
    const g = new THREE.Group();
    g.position.set(0, 0, RAIL_Z);
    this.scene.add(g);
    this.railGroup = g;

    const black = this._std(0x171a1d, 0.52, 0.35);
    const dark = this._std(0x0c0e10, 0.62, 0.28);
    const chrome = this._std(0xcbd3d9, 0.16, 0.96);
    const screw = this._std(0xb9c4cc, 0.3, 0.9);
    const steel = this._std(0x6c757d, 0.3, 0.88);

    // 黑色型材梁：x −0.510 … +0.484
    const beamX0 = -0.510, beamX1 = 0.484;
    const beamLen = beamX1 - beamX0;
    const beam = this._box(beamLen, 0.034, 0.060, black);
    beam.position.set((beamX0 + beamX1) / 2, 0.037, 0);
    this._edges(beam, 0x040607, 0.65);
    g.add(beam);
    // 中央凸台（两根光轴之间的黑色槽梁）
    const spine = this._box(beamLen - 0.03, 0.006, 0.026, dark);
    spine.position.set((beamX0 + beamX1) / 2, 0.0555, 0);
    g.add(spine);
    // 梁底橡胶脚
    for (const fx of [-0.44, -0.15, 0.16, 0.42]) {
      const foot = this._box(0.030, 0.020, 0.070, dark);
      foot.position.set(fx, 0.010, 0.001);
      g.add(foot);
    }
    // 两根镀铬光轴
    const rodX0 = -0.506, rodX1 = 0.462;
    const rodLen = rodX1 - rodX0;
    for (const rz of [-0.0205, 0.0205]) {
      const rod = this._cyl(0.0042, 0.0042, rodLen, chrome, 'x', 24);
      rod.position.set((rodX0 + rodX1) / 2, 0.060, rz);
      g.add(rod);
      // 两端的橙色缓冲块
      for (const bx of [-0.492, 0.443]) {
        const bump = this._box(0.013, 0.013, 0.013, this._std(0xf06a2a, 0.55, 0.05));
        bump.position.set(bx, 0.060, rz);
        bump.geometry.translate(0, 0, 0);
        g.add(bump);
      }
    }
    // 中央丝杠（深色钢）
    const scr = this._cyl(0.0038, 0.0038, rodLen - 0.004, steel, 'x', 20);
    scr.position.set((rodX0 + rodX1) / 2, 0.060, 0);
    g.add(scr);
    // 梁侧亮边（铝型材侧壁）
    for (const sz of [-0.0302, 0.0302]) {
      const strip = this._box(beamLen - 0.012, 0.0030, 0.0018, this._std(0xb7c0c7, 0.34, 0.85));
      strip.position.set((beamX0 + beamX1) / 2, 0.040, sz);
      g.add(strip);
    }
    // 梁两端封盖
    for (const [sx, sz] of [[beamX0 - 0.004, 0], [beamX1 + 0.004, 0]]) {
      const cap = this._box(0.008, 0.030, 0.058, dark);
      cap.position.set(sx, 0.037, sz);
      g.add(cap);
    }
    this.rodMat = chrome;
    this.screwHeads = screw;
  }

  // ═══════════════════════════════════════════ 步进电机（左端）
  _buildMotor() {
    const g = new THREE.Group();
    g.position.set(0, 0, RAIL_Z);
    this.scene.add(g);
    this.motorGroup = g;

    const black = this._std(0x15181b, 0.56, 0.30);
    const dark = this._std(0x0d0f11, 0.68, 0.22);
    const rib = this._std(0x24282d, 0.5, 0.4);
    const metal = this._std(0xb9c3cb, 0.3, 0.9);

    // 底座 + 垫块
    const base = this._box(0.150, 0.014, 0.142, black);
    base.position.set(-0.590, 0.007, 0);
    this._edges(base, 0x040607, 0.5);
    g.add(base);
    const pad = this._box(0.112, 0.032, 0.100, black);
    pad.position.set(-0.574, 0.030, 0);
    g.add(pad);

    // 立式安装板（光轴从这里伸出）
    const plate = this._box(0.012, 0.072, 0.104, black);
    plate.position.set(-0.509, 0.068, 0);
    this._edges(plate, 0x040607, 0.5);
    g.add(plate);

    // 减速箱（下）
    const gear = this._box(0.080, 0.058, 0.068, dark);
    gear.position.set(-0.556, 0.070, 0);
    g.add(gear);
    // 电机主体（上）
    const body = this._box(0.082, 0.086, 0.064, black);
    body.position.set(-0.563, 0.140, 0);
    this._edges(body, 0x040607, 0.55);
    g.add(body);
    // 顶部 / 侧面散热筋
    for (const yy of [0.160, 0.176]) {
      const r = this._box(0.070, 0.005, 0.066, rib);
      r.position.set(-0.563, yy, 0);
      g.add(r);
    }
    for (const sx of [-0.596, -0.580, -0.564]) {
      const r = this._box(0.006, 0.072, 0.066, rib);
      r.position.set(sx, 0.120, 0);
      g.add(r);
    }
    // 前端法兰 / 后端盖
    const flange = this._box(0.010, 0.092, 0.070, dark);
    flange.position.set(-0.518, 0.140, 0);
    g.add(flange);
    const rear = this._box(0.018, 0.070, 0.052, dark);
    rear.position.set(-0.614, 0.140, 0);
    g.add(rear);
    // 联轴器
    const collar = this._cyl(0.0062, 0.0062, 0.016, metal, 'x', 18);
    collar.position.set(-0.500, 0.060, 0);
    g.add(collar);
    // 安装螺钉
    for (const [sy, sz] of [[0.058, 0.038], [0.058, -0.038], [0.092, 0.038], [0.092, -0.038]]) {
      const s = this._screw(-0.5025, sy, sz, metal, 'x', 0.0030, 0.004);
      g.add(s);
    }
    // 电机状态灯（运行中亮琥珀）
    this.motorLed = new THREE.Mesh(
      new THREE.CircleGeometry(0.0024, 12),
      new THREE.MeshBasicMaterial({ color: 0x243038 })
    );
    this.motorLed.position.set(-0.5172, 0.170, 0.020);
    this.motorLed.rotation.y = Math.PI / 2;
    g.add(this.motorLed);
  }

  // ═══════════════════════════════════════════ 小车 + 铝反射板
  _buildCart() {
    const g = new THREE.Group();
    g.position.set(X_L, 0, RAIL_Z);
    this.scene.add(g);
    this.cart = g;

    const black = this._std(0x14171a, 0.52, 0.36);
    const dark = this._std(0x0c0e10, 0.62, 0.25);
    const metal = this._std(0xbcc6ce, 0.28, 0.92);
    const aluTex = brushedTexture();
    const alu = new THREE.MeshStandardMaterial({
      map: aluTex, color: 0xf2f5f7, roughness: 0.30, metalness: 0.78, envMapIntensity: 1.15,
    });
    const aluEdge = new THREE.MeshStandardMaterial({ color: 0xc9d1d7, roughness: 0.34, metalness: 0.85 });

    // 滑块：两侧轴承板 + 顶板 + 两端端盖
    for (const sz of [-0.031, 0.031]) {
      const side = this._box(0.098, 0.034, 0.018, black);
      side.position.set(0, 0.070, sz);
      this._edges(side, 0x040607, 0.55);
      g.add(side);
    }
    const top = this._box(0.106, 0.010, 0.078, black);
    top.position.set(0, 0.092, 0);
    g.add(top);
    for (const sx of [-0.052, 0.052]) {
      const cap = this._box(0.014, 0.040, 0.078, dark);
      cap.position.set(sx, 0.070, 0);
      g.add(cap);
    }
    // 侧面螺钉
    for (const sx of [-0.034, 0.034]) {
      for (const sy of [0.064, 0.080]) {
        g.add(this._screw(sx, sy, 0.0405, metal, 'z', 0.0034, 0.003));
      }
    }
    for (const sx of [-0.018, 0.018]) {
      g.add(this._screw(sx, 0.060, 0.0405, metal, 'z', 0.0040, 0.003));
    }

    // 铝反射板：水平安装板 + 竖直反射板（L 形）
    const base = this._box(0.090, 0.0032, 0.080, alu);
    base.position.set(-0.0075, 0.0988, 0);
    g.add(base);
    const plate = this._box(0.003, 0.172, 0.080, alu);
    plate.position.set(0.037, 0.1855, 0);       // x 0.0355~0.0385, y 0.0995~0.2715
    g.add(plate);
    // 竖板边缘的细亮棱
    const edgeLine = new THREE.Mesh(
      new THREE.BoxGeometry(0.0034, 0.172, 0.0012),
      aluEdge
    );
    edgeLine.position.set(0.037, 0.1855, 0.0403);
    g.add(edgeLine);
    // 安装板上的 4 颗内六角螺钉
    for (const sx of [-0.041, 0.023]) {
      for (const sz of [-0.029, 0.029]) {
        const s = this._cyl(0.0044, 0.0044, 0.0032, metal, 'y', 18);
        s.position.set(sx, 0.1020, sz);
        g.add(s);
        const hole = new THREE.Mesh(new THREE.CylinderGeometry(0.0016, 0.0016, 0.0010, 6), dark);
        hole.position.set(sx, 0.1038, sz);
        g.add(hole);
      }
    }
    // 挡光片（宽 12 mm，伸向近侧穿过光电门 U 型槽）
    const flag = this._box(0.012, 0.012, 0.030, dark);
    flag.position.set(0, 0.081, 0.043);
    g.add(flag);
    // 挡光片根部的小筋
    const flagRoot = this._box(0.014, 0.016, 0.010, dark);
    flagRoot.position.set(0, 0.078, 0.026);
    g.add(flagRoot);
  }

  // ═══════════════════════════════════════════ 三个槽型光电门
  _buildGates() {
    const blue = this._std(0x1a62bd, 0.46, 0.16);
    const black = this._std(0x111417, 0.62, 0.18);
    const metal = this._std(0xb8c1c8, 0.32, 0.9);
    const defs = [
      { id: 'L', x: INSTR.gateLX },
      { id: 'M', x: INSTR.gateMidX },
      { id: 'R', x: INSTR.gateRX },
    ];
    for (const d of defs) {
      const g = new THREE.Group();
      g.position.set(d.x, 0, RAIL_Z);
      this.scene.add(g);
      // 蓝色 PCB 竖板
      const pcb = this._box(0.014, 0.037, 0.0032, blue);
      pcb.position.set(0, 0.082, 0.032);
      this._edges(pcb, 0x071018, 0.5);
      g.add(pcb);
      // U 型槽背板 + 上下两臂（开口朝 +z）
      const back = this._box(0.010, 0.026, 0.004, black);
      back.position.set(0, 0.081, 0.0355);
      g.add(back);
      for (const ay of [0.0725, 0.0895]) {
        const arm = this._box(0.010, 0.004, 0.024, black);
        arm.position.set(0, ay, 0.046);
        g.add(arm);
      }
      // 固定座（连到导轨侧面）
      const mount = this._box(0.018, 0.018, 0.016, black);
      mount.position.set(0, 0.056, 0.0265);
      g.add(mount);
      g.add(this._screw(0, 0.058, 0.0348, metal, 'z', 0.0026, 0.0026));
      // 状态灯
      const led = new THREE.Mesh(
        new THREE.CircleGeometry(0.0023, 12),
        new THREE.MeshBasicMaterial({ color: 0x2a4a42 })
      );
      led.position.set(0, 0.094, 0.0338);
      g.add(led);
      this.gateLeds[d.id] = led;
      d.group = g;
    }
    this.gates = defs;
  }

  // ═══════════════════════════════════════════ 超声发射 / 接收头（右端）
  _buildHead() {
    const g = new THREE.Group();
    g.position.set(0, 0, RAIL_Z);
    this.scene.add(g);
    this.headGroup = g;

    const black = this._std(0x1b1f23, 0.52, 0.30);
    const dark = this._std(0x101316, 0.62, 0.24);
    const chrome = this._std(0xc9d1d8, 0.18, 0.95);
    const metal = this._std(0xb6c0c8, 0.32, 0.9);

    // 底座：底板 + 垫台
    const base = this._box(0.156, 0.016, 0.132, black);
    base.position.set(0.522, 0.008, 0);
    this._edges(base, 0x040607, 0.5);
    g.add(base);
    const pad = this._box(0.094, 0.040, 0.086, black);
    pad.position.set(0.520, 0.036, 0);
    g.add(pad);
    // 导轨端夹块
    const clampBlk = this._box(0.026, 0.042, 0.078, dark);
    clampBlk.position.set(0.472, 0.074, 0);
    this._edges(clampBlk, 0x040607, 0.5);
    g.add(clampBlk);
    for (const sz of [-0.024, 0.024]) {
      g.add(this._screw(0.472, 0.052, 0.0392, metal, 'z', 0.0034, 0.003));
    }
    // 立颈
    const neck = this._box(0.072, 0.074, 0.064, black);
    neck.position.set(0.500, 0.123, 0);
    this._edges(neck, 0x040607, 0.45);
    g.add(neck);
    // 头部方盒（前脸 x = 0.461）
    const head = this._box(0.094, 0.112, 0.114, black);
    head.position.set(0.508, 0.214, 0);
    this._edges(head, 0x040607, 0.55);
    g.add(head);
    // 前脸微凹的面板
    const face = this._box(0.0026, 0.102, 0.104, dark);
    face.position.set(0.4594, 0.214, 0);
    g.add(face);
    // 两个换能器：外圈镀铬环 + 内圈网罩
    const tex = transducerTexture();
    for (const tz of [-0.025, 0.025]) {
      const ring = this._torus(0.0182, 0.0024, chrome, 'x', 40);
      ring.position.set(0.458, 0.228, tz);
      g.add(ring);
      const barrel = this._cyl(0.0176, 0.0176, 0.008, this._std(0x2a2320, 0.5, 0.5), 'x', 32);
      barrel.position.set(0.462, 0.228, tz);
      g.add(barrel);
      const disc = new THREE.Mesh(
        new THREE.CircleGeometry(0.0158, 40),
        new THREE.MeshStandardMaterial({ map: tex, roughness: 0.48, metalness: 0.42, envMapIntensity: 0.8 })
      );
      disc.rotation.y = -Math.PI / 2;
      disc.position.set(0.4574, 0.228, tz);
      g.add(disc);
    }
    // 背面两只 BNC 座（同轴线从背后引出）
    this.headBack = [];
    for (const [yy, zz] of [[0.232, 0.0], [0.196, 0.0]]) {
      const nut = this._cyl(0.0088, 0.0088, 0.0032, metal, 'x', 6);
      nut.position.set(0.555, yy, zz);
      g.add(nut);
      const barrel = this._cyl(0.0062, 0.0062, 0.014, metal, 'x', 20);
      barrel.position.set(0.562, yy, zz);
      g.add(barrel);
      this.headBack.push([0.570, yy, RAIL_Z + zz]);
    }
    // 顶盖细边
    const capLine = this._box(0.094, 0.002, 0.114, this._std(0x22262a, 0.5, 0.35));
    capLine.position.set(0.508, 0.2705, 0);
    g.add(capLine);
  }

  // ═══════════════════════════════════════════ 主机
  _buildConsole() {
    const g = new THREE.Group();
    g.position.set(BOX.x, BOX.y0, BOX.z);
    this.scene.add(g);
    this.consoleGroup = g;

    const blue = this._std(0x6f90b4, 0.52, 0.10);
    const blueDark = this._std(0x547496, 0.56, 0.12);
    const cream = this._std(0xe5e2d9, 0.62, 0.03);
    const dark = this._std(0x101316, 0.55, 0.22);
    const metal = this._std(0xb9c3cb, 0.30, 0.92);

    // 橡胶脚
    for (const [fx, fz] of [[-0.150, -0.110], [0.150, -0.110], [-0.150, 0.110], [0.150, 0.110]]) {
      const foot = this._cyl(0.014, 0.016, BOX.y0, this._std(0x111315, 0.85, 0.05), 'y', 18);
      foot.position.set(fx, -BOX.y0 / 2, fz);
      g.add(foot);
      foot.castShadow = false;
    }

    // 蓝灰机箱
    const shell = this._box(BOX.w, BOX.h, BOX.d, blue);
    shell.position.set(0, BOX.h / 2, 0);
    this._edges(shell, 0x1b2a38, 0.5);
    g.add(shell);
    // 顶部细边 / 箱盖缝
    for (const [w, d, x, z] of [[BOX.w + 0.004, 0.006, 0, BOX.d / 2 - 0.003], [BOX.w + 0.004, 0.006, 0, -BOX.d / 2 + 0.003]]) {
      const trim = this._box(w, 0.010, d, blueDark);
      trim.position.set(x, BOX.h - 0.005, z);
      g.add(trim);
    }
    // 顶盖水平缝
    const seam = this._box(BOX.w + 0.002, 0.002, 0.002, dark);
    seam.position.set(0, BOX.h * 0.70, BOX.d / 2 + 0.0004);
    g.add(seam);
    const seam2 = seam.clone();
    seam2.position.set(BOX.w / 2 + 0.0004, BOX.h * 0.70, 0);
    seam2.rotation.y = Math.PI / 2;
    seam2.scale.set(BOX.d / BOX.w, 1, 1);
    g.add(seam2);

    // 奶白前面板（薄板 + 丝印贴图）
    const panelBoard = this._box(PANEL.w, PANEL.h, 0.004, cream);
    panelBoard.position.set(0, PANEL.cy, FRONT_Z + 0.0015);
    g.add(panelBoard);
    const panelTex = panelTexture();
    panelTex.anisotropy = this.aniso;
    const panel = new THREE.Mesh(
      new THREE.PlaneGeometry(PANEL.w, PANEL.h),
      new THREE.MeshStandardMaterial({ map: panelTex, roughness: 0.58, metalness: 0.02 })
    );
    panel.position.set(0, PANEL.cy, PANEL.z);
    g.add(panel);
    this.panelMesh = panel;

    // LCD 屏：黑色边框 + 动态画布
    const bezel = this._box(SCREEN.w + 0.014, SCREEN.h + 0.014, 0.004, this._std(0x0b0d0f, 0.5, 0.25));
    bezel.position.set(0, SCREEN.cy, PANEL.z + 0.0006);
    g.add(bezel);
    const scv = document.createElement('canvas');
    scv.width = 560; scv.height = 350;
    const stex = new THREE.CanvasTexture(scv);
    stex.colorSpace = THREE.SRGBColorSpace;
    stex.generateMipmaps = false;
    stex.minFilter = THREE.LinearFilter;
    stex.magFilter = THREE.LinearFilter;
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(SCREEN.w, SCREEN.h),
      new THREE.MeshBasicMaterial({ map: stex, toneMapped: false })
    );
    screen.position.set(0, SCREEN.cy, PANEL.z + 0.0030);
    g.add(screen);
    this.scrCvs = scv;
    this.scrCtx = scv.getContext('2d');
    this.scrTex = stex;

    // 蓝色按键（底板 + 按键帽）
    const blueKey = new THREE.MeshStandardMaterial({ color: 0x1c6ed6, roughness: 0.32, metalness: 0.12, envMapIntensity: 0.8 });
    const ringMat = this._std(0x30363c, 0.55, 0.45);
    this.buttonCaps = {};
    for (const [action, [kx, ky]] of Object.entries(KEYS)) {
      const ring = this._cyl(0.0094, 0.0098, 0.0026, ringMat, 'z', 26);
      ring.position.set(kx, ky, PANEL.z + 0.0020);
      g.add(ring);
      const cap = this._cyl(0.0074, 0.0078, 0.0040, blueKey, 'z', 28);
      cap.position.set(kx, ky, PANEL.z + 0.0044);
      cap.userData.pick = action;
      cap.userData.baseZ = cap.position.z;
      g.add(cap);
      this.buttons.push(cap);
      this.buttonCaps[action] = cap;
    }

    // 四个 BNC 座：六角螺母 + 外筒 + 白色介质 + 中心针
    for (const bx of BNC_X) {
      const nut = new THREE.Mesh(new THREE.CylinderGeometry(0.0092, 0.0092, 0.0032, 6), metal);
      nut.rotation.x = Math.PI / 2;
      nut.position.set(bx, BNC_Y, PANEL.z + 0.0016);
      nut.castShadow = true;
      g.add(nut);
      const barrel = this._cyl(0.0062, 0.0062, 0.014, metal, 'z', 20);
      barrel.position.set(bx, BNC_Y, PANEL.z + 0.0085);
      g.add(barrel);
      const collar = this._torus(0.0070, 0.0014, this._std(0xc8d0d6, 0.25, 0.95), 'z', 22);
      collar.position.set(bx, BNC_Y, PANEL.z + 0.0155);
      g.add(collar);
      const diel = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0040, 0.0040, 0.0012, 20),
        this._std(0xe9e7e0, 0.6, 0.02)
      );
      diel.rotation.x = Math.PI / 2;
      diel.position.set(bx, BNC_Y, PANEL.z + 0.0158);
      g.add(diel);
      const pin = this._cyl(0.0010, 0.0010, 0.0034, this._std(0xd9b570, 0.3, 0.92), 'z', 10);
      pin.position.set(bx, BNC_Y, PANEL.z + 0.0168);
      g.add(pin);
    }

    // 机箱左右两侧的细长散热缝
    for (const sx of [-BOX.w / 2 - 0.0004, BOX.w / 2 + 0.0004]) {
      for (let i = 0; i < 5; i++) {
        const slot = this._box(0.0012, 0.005, 0.11, dark);
        slot.position.set(sx, 0.060 + i * 0.016, -0.02);
        g.add(slot);
      }
    }
  }

  // ═══════════════════════════════════════════ 线缆
  _buildCables() {
    const cableBlack = 0x16191c;
    const cableMat = new THREE.MeshStandardMaterial({ color: cableBlack, roughness: 0.7, metalness: 0.05 });

    // ── 换能器 2 根同轴线：从头部背后 BNC 出来，向外绕下桌面，沿台面前侧回到主机右侧
    const headCable = (start, laneZ, xTurn, sideX) => {
      const pts = [
        start,
        [0.584, start[1] + 0.002, RAIL_Z + 0.004],
        [0.624, start[1] - 0.020, RAIL_Z + 0.030],
        [0.640, 0.120, RAIL_Z + 0.070],
        [0.630, 0.036, laneZ + 0.012],
        [0.615, 0.0048, laneZ],
        [0.470, 0.0046, laneZ],
        [0.330, 0.0046, laneZ - 0.004],
        [0.250, 0.0046, laneZ - 0.024],
        [xTurn, 0.0046, 0.070],
        [sideX, 0.0080, -0.040],
        [sideX, 0.045, -0.105],
        [sideX, 0.100, -0.150],
        [sideX - 0.006, 0.150, -0.182],
      ];
      const m = this._tube(pts, 0.0030, cableBlack, { rough: 0.68 });
      m.material = cableMat;
      return m;
    };
    headCable(this.headBack[0], 0.242, 0.200, 0.206);
    headCable(this.headBack[1], 0.229, 0.196, 0.214);

    // ── 三个光电门的细线：向下贴桌面 → 从导轨底下穿到后侧 → 沿各自车道回主机右侧
    const gateCable = (gx, laneZ, sideX) => {
      const pts = [
        [gx, 0.064, RAIL_Z + 0.036],
        [gx + 0.006, 0.044, RAIL_Z + 0.044],
        [gx + 0.012, 0.016, RAIL_Z + 0.054],
        [gx + 0.016, 0.0040, RAIL_Z + 0.030],
        [gx + 0.018, 0.0034, RAIL_Z - 0.006],
        [gx + 0.016, 0.0034, laneZ],
        [gx + 0.075, 0.0034, laneZ],
        [0.190, 0.0034, laneZ],
        [sideX - 0.010, 0.0034, laneZ - 0.020],
        [sideX, 0.0060, -0.020],
        [sideX, 0.040, -0.105],
        [sideX, 0.105, -0.160],
        [sideX - 0.004, 0.150, -0.185],
      ];
      const m = this._tube(pts, 0.0017, 0x1a1d20, { rough: 0.72, seg: 120 });
      return m;
    };
    gateCable(INSTR.gateRX, 0.098, 0.198);
    gateCable(INSTR.gateMidX, 0.107, 0.203);
    gateCable(INSTR.gateLX, 0.116, 0.208);

    // ── 电机 2 根线：从电机尾部向左侧绕下桌面，沿台面后侧回主机左侧
    const motorCable = (dy, dz, dx) => {
      const pts = [
        [-0.618, 0.140 + dy, RAIL_Z + dz],
        [-0.646, 0.120 + dy, RAIL_Z + dz + 0.020],
        [-0.690, 0.070 + dy, RAIL_Z + 0.050],
        [-0.728, 0.018 + dy, RAIL_Z + 0.058],
        [-0.742, 0.0046, 0.165],
        [-0.736, 0.0044, 0.080],
        [-0.716, 0.0044, 0.015],
        [-0.672, 0.0044, -0.030],
        [-0.560, 0.0044, -0.050],
        [-0.380, 0.0044, -0.055],
        [-0.240, 0.0044, -0.060],
        [dx - 0.012, 0.0050, -0.090],
        [dx, 0.045, -0.140],
        [dx + 0.004, 0.110, -0.180],
        [dx + 0.010, 0.155, -0.195],
      ];
      const m = this._tube(pts, 0.0026, cableBlack, { rough: 0.68 });
      m.material = cableMat;
      return m;
    };
    motorCable(0.012, -0.008, -0.190);
    motorCable(0.000, 0.012, -0.198);

    // 线头卡箍（主机背后看不见，略）
  }

  // ═══════════════════════════════════════════ LCD 屏绘制
  _paintScreen(sp) {
    const c = this.scrCtx;
    const W = 560, H = 350;
    const FONT = '"Microsoft YaHei", "Noto Sans SC", sans-serif';
    const MONO = 'ui-monospace, Consolas, "JetBrains Mono", monospace';
    const C = {
      bg: '#06131c', bg2: '#0a1d2a', line: 'rgba(80,170,205,0.35)',
      txt: '#e8f6ff', dim: '#7fa6ba', cyan: '#57e6ff', amber: '#ffd166', mint: '#7dffc4', rose: '#ff8a9a',
    };
    // 背景 + 扫描线
    const g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#0a1d2a'); g.addColorStop(0.5, C.bg); g.addColorStop(1, '#04101a');
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    c.fillStyle = 'rgba(80,180,220,0.035)';
    for (let y = 0; y < H; y += 4) c.fillRect(0, y, W, 1.4);

    const roundRect = (x, y, w, h, r) => {
      c.beginPath();
      c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r);
      c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r);
      c.arcTo(x, y, x + w, y, r); c.closePath();
    };
    const header = (title, right = '40.00 kHz') => {
      c.fillStyle = 'rgba(87,230,255,0.12)';
      c.fillRect(0, 0, W, 40);
      c.strokeStyle = C.line; c.lineWidth = 1.5;
      c.beginPath(); c.moveTo(0, 40.5); c.lineTo(W, 40.5); c.stroke();
      c.fillStyle = C.cyan; c.beginPath(); c.arc(20, 20, 4, 0, Math.PI * 2); c.fill();
      c.fillStyle = C.txt; c.textAlign = 'left'; c.textBaseline = 'middle';
      c.font = `700 21px ${FONT}`;
      c.fillText(title, 34, 21);
      c.fillStyle = C.dim; c.textAlign = 'right'; c.font = `600 14px ${MONO}`;
      c.fillText(right, W - 16, 21);
    };
    const footer = (hint) => {
      c.fillStyle = 'rgba(6,19,28,0.9)'; c.fillRect(0, H - 28, W, 28);
      c.fillStyle = C.dim; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.font = `500 13px ${FONT}`;
      c.fillText(hint || '↑↓ 选择    ←→ 调节    OK 确认', W / 2, H - 13);
    };

    const t = sp.type || 'menu';
    if (t === 'menu') {
      header('主菜单');
      c.fillStyle = C.dim; c.font = `600 13px ${FONT}`; c.textAlign = 'left';
      c.fillText('反射式多普勒超声 · 实验模式', 20, 62);
      const items = sp.items || ['多普勒效应验证（测声速）', '超声测速', '绘制速度曲线'];
      const sel = sp.sel ?? 0;
      items.forEach((txt, i) => {
        const y = 88 + i * 56;
        const on = i === sel;
        if (on) {
          c.fillStyle = 'rgba(87,230,255,0.16)';
          roundRect(18, y, W - 36, 46, 8); c.fill();
          c.strokeStyle = 'rgba(87,230,255,0.75)'; c.lineWidth = 1.8;
          roundRect(18, y, W - 36, 46, 8); c.stroke();
        }
        c.fillStyle = on ? C.cyan : C.dim;
        c.font = `700 22px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'middle';
        c.fillText(`${i + 1}`, 36, y + 24);
        c.fillStyle = on ? C.txt : 'rgba(190,215,228,0.78)';
        c.font = `${on ? 700 : 500} 21px ${FONT}`;
        c.fillText(txt, 70, y + 24);
        if (on) {
          c.fillStyle = C.cyan;
          c.beginPath(); c.moveTo(W - 44, y + 16); c.lineTo(W - 32, y + 23); c.lineTo(W - 44, y + 30); c.closePath(); c.fill();
        }
      });
      footer('↑↓ 选择    OK 进入');
      c.font = `500 12px ${MONO}`; c.fillStyle = C.dim; c.textAlign = 'right';
      c.fillText(sp.version || 'DPL-40', W - 16, 62);
    } else if (t === 'set') {
      header(sp.title || '', sp.right || '40.00 kHz');
      if (sp.sub) {
        c.fillStyle = sp.subColor === 'warn' ? C.amber : C.cyan;
        c.font = `600 14px ${MONO}`; c.textAlign = 'left'; c.textBaseline = 'middle';
        c.fillText(sp.sub, 20, 64);
      }
      const rows = sp.rows || [];
      rows.forEach((r, i) => {
        const y = 88 + i * 50;
        const on = i === (sp.focus ?? 0);
        if (on) {
          c.fillStyle = 'rgba(87,230,255,0.15)';
          roundRect(16, y, W - 32, 42, 7); c.fill();
          c.strokeStyle = 'rgba(87,230,255,0.65)'; c.lineWidth = 1.6;
          roundRect(16, y, W - 32, 42, 7); c.stroke();
        }
        c.fillStyle = on ? C.txt : 'rgba(190,215,228,0.78)';
        c.font = `${on ? 700 : 500} 20px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'middle';
        c.fillText(r.label, 34, y + 22);
        if (r.value) {
          c.fillStyle = r.valueColor || (on ? C.cyan : C.txt);
          c.font = `700 21px ${MONO}`; c.textAlign = 'right';
          c.fillText(r.value, W - 46, y + 22);
          if (on && r.adjust) {
            c.fillStyle = C.amber; c.font = `700 16px ${FONT}`;
            c.textAlign = 'left'; c.fillText('◀', 28, y + 22);
          }
        }
      });
      if (sp.status) {
        c.fillStyle = sp.statusColor || C.dim; c.font = `600 13px ${MONO}`;
        c.textAlign = 'left'; c.textBaseline = 'middle';
        c.fillText(sp.status, 20, H - 46);
      }
      footer(sp.hint);
    } else if (t === 'run') {
      header(sp.title || '测量中', sp.right || '40.00 kHz');
      c.fillStyle = C.cyan; c.font = `700 22px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'middle';
      c.fillText(sp.line1 || '', 22, 72);
      c.fillStyle = C.txt; c.font = `600 17px ${MONO}`; c.textAlign = 'left';
      c.fillText(sp.line2 || '', 22, 103);

      // 进度条
      const bx = 22, by = H - 78, bw = W - 44, bh = 18;
      c.fillStyle = 'rgba(87,230,255,0.10)'; roundRect(bx, by, bw, bh, 6); c.fill();
      c.strokeStyle = C.line; c.lineWidth = 1.4; roundRect(bx, by, bw, bh, 6); c.stroke();
      const p = clamp(sp.progress ?? 0, 0, 1);
      c.fillStyle = 'rgba(87,230,255,0.8)';
      if (p > 0.01) { roundRect(bx + 2, by + 2, Math.max(6, (bw - 4) * p), bh - 4, 4); c.fill(); }
      c.fillStyle = C.dim; c.font = `600 12px ${MONO}`; c.textAlign = 'right'; c.textBaseline = 'middle';
      c.fillText(`${Math.round(p * 100)} %`, W - 26, by + bh / 2);

      // 读数区
      if (sp.phase === 'after') {
        const items = [
          ['Δf', sp.df != null ? `${sp.df.toFixed(0)} Hz` : '—', C.amber],
          ['v', sp.v != null ? `${sp.v.toFixed(4)} m/s` : '—', C.mint],
          ['k', sp.k != null ? sp.k.toExponential(3) : '—', C.cyan],
        ];
        items.forEach(([lab, val, col], i) => {
          const x = 22 + i * 176;
          c.fillStyle = 'rgba(8,26,38,0.85)'; roundRect(x, 138, 164, 88, 8); c.fill();
          c.strokeStyle = C.line; c.lineWidth = 1.2; roundRect(x, 138, 164, 88, 8); c.stroke();
          c.fillStyle = C.dim; c.font = `600 14px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
          c.fillText(lab, x + 82, 158);
          c.fillStyle = col; c.font = `700 21px ${MONO}`;
          c.fillText(val, x + 82, 195);
        });
      } else {
        c.fillStyle = 'rgba(8,26,38,0.8)'; roundRect(22, 138, W - 44, 88, 8); c.fill();
        c.strokeStyle = C.line; c.lineWidth = 1.2; roundRect(22, 138, W - 44, 88, 8); c.stroke();
        c.fillStyle = C.dim; c.font = `600 18px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillText(sp.waitText || '小车运行中，经过中间光电门后给出读数…', W / 2, 182);
      }
      footer(sp.hint || '复位 可中止并回到左限位');
    } else if (t === 'result') {
      header(sp.title || '测量完成', sp.right || '40.00 kHz');
      c.fillStyle = C.mint; c.font = `700 20px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'middle';
      c.fillText(sp.label || '测量完成', 22, 68);
      c.fillStyle = C.cyan; c.font = `600 15px ${MONO}`; c.textAlign = 'right';
      c.fillText(sp.tag || '', W - 20, 68);
      const lines = sp.lines || [];
      lines.forEach((ln, i) => {
        const y = 108 + i * 58;
        c.fillStyle = 'rgba(8,26,38,0.85)';
        roundRect(22, y - 25, W - 44, 48, 7); c.fill();
        c.strokeStyle = 'rgba(80,170,205,0.28)'; c.lineWidth = 1.2; roundRect(22, y - 25, W - 44, 48, 7); c.stroke();
        c.fillStyle = C.dim; c.font = `600 17px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'middle';
        c.fillText(ln.label, 38, y);
        c.fillStyle = ln.color || C.txt; c.font = `700 23px ${MONO}`; c.textAlign = 'right';
        c.fillText(ln.value, W - 38, y);
      });
      footer(sp.hint || 'OK 返回设置    复位 回左限位');
    } else if (t === 'curve') {
      header(sp.title || '绘制速度曲线', sp.right || 'v–t');
      c.fillStyle = sp.phaseColor || C.cyan; c.font = `700 18px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'middle';
      c.fillText(sp.modeLabel || '', 20, 64);
      c.fillStyle = C.dim; c.font = `600 13px ${MONO}`; c.textAlign = 'right';
      c.fillText(sp.params || '', W - 20, 64);

      // 绘图区
      const px0 = 52, py0 = 82, pw = W - 76, ph = 188;
      c.fillStyle = 'rgba(5,16,24,0.9)'; roundRect(px0, py0, pw, ph, 6); c.fill();
      c.strokeStyle = C.line; c.lineWidth = 1.2; roundRect(px0, py0, pw, ph, 6); c.stroke();
      const xMax = sp.xMax || 4, yMax = sp.yMax || 0.9;
      // 网格
      for (let i = 0; i <= 4; i++) {
        const gy = py0 + (ph * i) / 4;
        c.strokeStyle = 'rgba(80,170,205,0.14)'; c.lineWidth = 1;
        c.beginPath(); c.moveTo(px0, gy); c.lineTo(px0 + pw, gy); c.stroke();
        c.fillStyle = C.dim; c.font = `500 11px ${MONO}`; c.textAlign = 'right'; c.textBaseline = 'middle';
        c.fillText((yMax * (1 - i / 4)).toFixed(2), px0 - 6, gy);
      }
      for (let i = 0; i <= 4; i++) {
        const gx = px0 + (pw * i) / 4;
        c.strokeStyle = 'rgba(80,170,205,0.14)'; c.lineWidth = 1;
        c.beginPath(); c.moveTo(gx, py0); c.lineTo(gx, py0 + ph); c.stroke();
        c.fillStyle = C.dim; c.textAlign = 'center'; c.textBaseline = 'top';
        c.fillText((xMax * i / 4).toFixed(1), gx, py0 + ph + 5);
      }
      c.fillStyle = C.dim; c.font = `500 11px ${MONO}`; c.textAlign = 'right';
      c.fillText('t / s', px0 + pw, py0 + ph + 20);
      c.save();
      c.translate(14, py0 + 2); c.rotate(-Math.PI / 2);
      c.textAlign = 'right'; c.textBaseline = 'top'; c.fillText('v / m·s⁻¹', 0, 0);
      c.restore();

      const pts = sp.pts || [];
      if (pts.length > 1) {
        c.strokeStyle = sp.running ? C.amber : C.cyan;
        c.lineWidth = 2.4; c.lineJoin = 'round';
        c.beginPath();
        pts.forEach((p, i) => {
          const X = px0 + clamp(p.x / xMax, 0, 1) * pw;
          const Y = py0 + ph - clamp(p.y / yMax, 0, 1) * ph;
          i === 0 ? c.moveTo(X, Y) : c.lineTo(X, Y);
        });
        c.stroke();
        const last = pts[pts.length - 1];
        const LX = px0 + clamp(last.x / xMax, 0, 1) * pw;
        const LY = py0 + ph - clamp(last.y / yMax, 0, 1) * ph;
        c.fillStyle = sp.running ? C.amber : C.mint;
        c.beginPath(); c.arc(LX, LY, 4.5, 0, Math.PI * 2); c.fill();
      } else if (!sp.running) {
        c.fillStyle = 'rgba(160,190,205,0.55)'; c.font = `500 16px ${FONT}`;
        c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillText('点「开始绘制」观察小车速度曲线', px0 + pw / 2, py0 + ph / 2);
      }

      // 底部读数
      c.fillStyle = C.txt; c.font = `700 17px ${MONO}`; c.textAlign = 'left'; c.textBaseline = 'middle';
      c.fillText(`t = ${(sp.t ?? 0).toFixed(2)} s`, 22, H - 44);
      c.fillStyle = C.mint; c.textAlign = 'center';
      c.fillText(`v = ${(sp.v ?? 0).toFixed(3)} m/s`, W / 2, H - 44);
      c.fillStyle = C.dim; c.textAlign = 'right';
      c.fillText(sp.note || '', W - 22, H - 44);
      footer(sp.hint || 'OK 开始 / 复位 回左限位');
    }
    this.scrTex.needsUpdate = true;
  }

  // ═══════════════════════════════════════════ 交互
  _bindPick() {
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    let dx = 0, dy = 0, armed = false;
    const hitAt = (e) => {
      const r = this.canvas.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, this.camera);
      const hits = ray.intersectObjects(this.buttons, false);
      return hits.length ? hits[0] : null;
    };
    this.canvas.addEventListener('pointerdown', (e) => { dx = e.clientX; dy = e.clientY; armed = true; });
    this.canvas.addEventListener('pointerup', (e) => {
      if (!armed) return;
      armed = false;
      if (Math.hypot(e.clientX - dx, e.clientY - dy) > 6) return;
      const h = hitAt(e);
      if (!h) return;
      const act = h.object.userData.pick;
      this._press = { action: act, until: performance.now() + 130 };
      this.onPick?.(act);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      this.canvas.style.cursor = hitAt(e) ? 'pointer' : '';
    });
  }

  animate = () => {
    if (this.disposed) return;
    this._raf = requestAnimationFrame(this.animate);
    this.time += 1 / 60;
    if (this.camAnim) {
      const a = this.camAnim;
      a.f += 1;
      const k = Math.min(1, a.f / a.dur);
      const e = 1 - Math.pow(1 - k, 3);
      this.camera.position.lerpVectors(a.from, a.to, e);
      this.controls.target.lerpVectors(a.tFrom, a.tTo, e);
      if (k >= 1) this.camAnim = null;
    }
    // 按键按下动画
    if (this._press) {
      const now = performance.now();
      const cap = this.buttonCaps[this._press.action];
      if (cap) cap.position.z = cap.userData.baseZ - (now < this._press.until ? 0.0018 : 0);
      if (now >= this._press.until) {
        if (cap) cap.position.z = cap.userData.baseZ;
        this._press = null;
      }
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  // ═══════════════════════════════════════════ 状态更新
  update(s = {}) {
    const st = this.state;
    Object.assign(st, s);
    if (this.cart) this.cart.position.x = st.cartX;

    // 光电门状态灯：挡光时亮琥珀
    if (this.gates) {
      for (const gate of this.gates) {
        const blocked = Math.abs(st.cartX - gate.x) < 0.0068;
        const led = this.gateLeds[gate.id];
        if (led) led.material.color.setHex(blocked ? 0xffb347 : 0x2a4a42);
      }
    }
    // 电机运行灯 + 轮盘旋转（看不见内部，仅状态灯）
    if (this.motorLed) {
      this.motorLed.material.color.setHex(st.moving ? 0xffc46b : 0x243038);
    }

    // LCD
    if (st.screen) {
      const key = JSON.stringify(st.screen);
      if (key !== this._screenKey) {
        this._screenKey = key;
        this._paintScreen(st.screen);
      }
    }
  }

  // ═══════════════════════════════════════════ 视角
  /** 按当前视口宽高比把整台仪器收进画面：半宽 halfW、半高 halfH（米）+ 进深余量 pad */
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
      ? this._fitView([0.0, 0.135, 0.02], [0.34, 0.50, 0.80], 0.70, 0.29, 0.10)
      : name === 'rail'
        ? this._fitView([-0.085, 0.095, 0.135], [0.34, 0.42, 0.84], 0.405, 0.205, 0.04)
        : name === 'console'
          ? { p: [-0.005, 0.230, 0.640], t: [0.000, 0.160, -0.010] }
          : name === 'head'
            ? { p: [0.205, 0.330, 0.585], t: [0.445, 0.198, 0.150] }
            : null;
    if (!V) return;
    this.viewName = name;
    this.camAnim = {
      from: this.camera.position.clone(),
      to: new THREE.Vector3(...V.p),
      tFrom: this.controls.target.clone(),
      tTo: new THREE.Vector3(...V.t),
      f: 0, dur: 42,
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

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this._raf);
    this.controls.dispose();
    this.renderer.dispose();
  }
}
