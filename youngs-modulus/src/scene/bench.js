/**
 * 拉伸法测金属丝的杨氏模量 —— 三维装置（照教材图 5-1 的构造）
 *
 *   上端：**横梁 + 上夹头**夹住钢丝上端（钢丝吊在横梁正中）
 *   下端：**下夹头**，下面挂砝码盘，托盘里叠砝码
 *   光杠杆：**三足支架**坐在下夹头的托板上，后足顶在下夹头上、前两足坐在平台上
 *           → 钢丝伸长时后足随之下沉，平面镜绕前两足连线转过 φ
 *   平面镜背面立着，镜面正对**标尺**；标尺挂在远处的**立杆**上
 *   标尺旁边架**望远镜**，望远镜目镜里看得到标尺像
 *
 *   ★ 渲染尺度：真实装置约 1.7 m 高，这里按 1:1 米制建模（台面 y=0），
 *     望远镜-标尺拉得稍近一点，便于一屏看全 —— 所有读数仍按真实 H 计算。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { INSTR } from '../core/youngs.js';
import { theme } from '../ui/theme.js';

// ══════════════ 关键位置（米）
const WIRE_X = 0;                 // 钢丝所在的竖直线
const BEAM_Y = 1.42;              // 横梁高度
const BEAM_W = 0.34;
const UPPER_CLAMP_Y = BEAM_Y - 0.028;

const L_MM = INSTR.L * 1000;      // 750
const L_M = INSTR.L;

const LOWER_CLAMP_Y = UPPER_CLAMP_Y - L_M;      // 下夹头（钢丝下端）
const PLATE_Y = LOWER_CLAMP_Y - 0.030;          // 下夹头下面的托板（光杠杆后足坐这）
const PAN_Y = PLATE_Y - 0.026;                  // 砝码盘
const TABLE_Y = 0;                              // 台面

// 光杠杆三足：后足在 (0, z=−D)，前两足在 z=+…（等距分开）
const LEVER_D = INSTR.D;          // 后足到前两足连线的距离（= 光杠杆常数）
const LEVER_HALF_W = 0.026;       // 前两足左右各 26 mm
const LEVER_H = 0.070;            // 镜面中心到三足平面的高度

// 平面镜与标尺
const MIRROR_Z = -0.045;          // 镜面所在的 z
const MIRROR_Y = PLATE_Y + LEVER_H;
const SCALE_DIST = 0.62;          // 镜到标尺的渲染距离（真实 H=0.660，视觉略近）
const SCALE_X = 0.30;             // 标尺偏在一侧，便于同时看到镜与尺
const SCALE_Y0 = 0.52, SCALE_LEN = 0.30;

const TABLE_W = 0.96, TABLE_D = 0.72;

const D2R = Math.PI / 180;

export class YoungsBench {
  constructor(canvas) {
    this.canvas = canvas;
    this.time = 0;
    this.state = {
      n: 0,                        // 砝码只数 0~7
      dir: 'up',                   // up = 加力程，down = 减力程
      dx: 0,                       // 当前标尺位移（m），由 main 传入
      tilt: 0,                     // 镜面转角（rad）
      view: 'iso',
    };
    this._initRenderer();
    this._initScene();
    this._buildTable();
    this._buildRig();
    this._buildWire();
    this._buildLever();
    this._buildOptics();
    this._buildWeights();
    this.resize();
    this.animate();
  }

  // ═══════════════════════════════════════ 基础
  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.10;
  }

  _initScene() {
    const w = this.canvas.clientWidth || 900;
    const h = this.canvas.clientHeight || 620;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, w / h, 0.01, 60);
    this.camera.position.set(1.45, 1.45, 2.35);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 0.35;
    this.controls.maxDistance = 9;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(0.03, 0.80, -0.03);

    const S = theme.scene;
    this.hemi = new THREE.HemisphereLight(0xbfd8e8, 0x101820, S.hemi);
    this.scene.add(this.hemi);

    this.keyLight = new THREE.DirectionalLight(0xffffff, S.key);
    this.keyLight.position.set(1.2, 2.2, 1.4);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 0.5;
    this.keyLight.shadow.camera.far = 6;
    const d = 1.2;
    Object.assign(this.keyLight.shadow.camera, { left: -d, right: d, top: d, bottom: -d });
    this.keyLight.shadow.bias = -0.0015;
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(0x7fd8ff, S.rim);
    this.rimLight.position.set(-1.4, 1.0, -1.2);
    this.scene.add(this.rimLight);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(8, 8),
      new THREE.MeshStandardMaterial({ color: S.floor, roughness: 0.95, metalness: 0.05 })
    );
    this.floorMat = floor.material;
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.001;
    floor.receiveShadow = true;
    this.scene.add(floor);
    this._makeGrid();
  }

  _makeGrid() {
    const S = theme.scene;
    const visible = this.grid ? this.grid.visible : true;
    if (this.grid) { this.scene.remove(this.grid); this.grid.geometry.dispose(); this.grid.material.dispose(); }
    const grid = new THREE.GridHelper(6, 60, S.gridMajor, S.gridMinor);
    grid.position.y = -0.0005;
    grid.material.transparent = true;
    grid.material.opacity = S.gridOpacity;
    grid.visible = visible;
    this.scene.add(grid);
    this.grid = grid;
  }

  applyTheme() {
    const S = theme.scene;
    this.hemi.intensity = S.hemi;
    this.keyLight.intensity = S.key;
    this.rimLight.intensity = S.rim;
    this.floorMat.color.set(S.floor);
    if (this.tableMat) this.tableMat.color.set(S.table);
    // ★ 浅色主题：实物提亮一档（白底 + 暗金属 = 剪影，看不清结构）
    // ★ 浅色主题：实物既要提亮、也要**降金属度**（金属材质在白底上只剩环境反射 → 发黑）
    const light = document.documentElement.getAttribute('data-theme') === 'light';
    const k = light ? 2.6 : 1.0;
    for (const { mat, base } of (this._mats || [])) {
      mat.color.copy(base).multiplyScalar(k).convertSRGBToLinear().convertLinearToSRGB();
      if (mat._m0 === undefined) mat._m0 = mat.metalness;
      mat.metalness = light ? mat._m0 * 0.45 : mat._m0;
    }
    this._makeGrid();
    this._paintScale();
  }

  // ═══════════════════════════════════════ 材质小工具
  /** 实物材质登记表：切浅色主题时要整体提亮（否则深色金属在白底上成了剪影） */
  _reg(mat, baseHex) {
    (this._mats = this._mats || []).push({ mat, base: new THREE.Color(baseHex) });
    return mat;
  }
  _metal(color = 0x39434c, rough = 0.5) {
    return this._reg(new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.75 }), color);
  }
  _plastic(color = 0x232c33, rough = 0.72) {
    return this._reg(new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.18 }), color);
  }
  _cyl(r, len, mat, axis = 'y', seg = 24) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, seg), mat);
    if (axis === 'x') m.rotation.z = Math.PI / 2;
    else if (axis === 'z') m.rotation.x = Math.PI / 2;
    m.castShadow = true; m.receiveShadow = true;
    return m;
  }
  _box(w, h, d, mat) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.castShadow = true; m.receiveShadow = true;
    return m;
  }
  _edges(mesh, color = 0x1b2228, opacity = 0.45) {
    const e = new THREE.LineSegments(
      new THREE.EdgesGeometry(mesh.geometry),
      new THREE.LineBasicMaterial({ color, transparent: true, opacity })
    );
    mesh.add(e);          // ★ 挂成子节点，跟着父件走
    return e;
  }

  // ═══════════════════════════════════════ 实验台
  _buildTable() {
    const S = theme.scene;
    const mat = new THREE.MeshStandardMaterial({ color: S.table, roughness: 0.88, metalness: 0.04 });
    this.tableMat = mat;
    const top = this._box(TABLE_W, 0.030, TABLE_D, mat);
    top.position.set(0, -0.015, -0.02);
    this.scene.add(top);
    // 四条腿
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const leg = this._box(0.036, 0.70, 0.036, this._metal(0x3c464e, 0.7));
      leg.position.set(sx * (TABLE_W / 2 - 0.05), -0.36, -0.02 + sz * (TABLE_D / 2 - 0.05));
      this.scene.add(leg);
    }
  }

  // ═══════════════════════════════════════ 立柱、横梁、夹头
  _buildRig() {
    // 底座
    const base = this._box(0.20, 0.022, 0.16, this._metal(0x2f383f, 0.55));
    base.position.set(0, 0.011, -0.02);
    this.scene.add(base);
    this._edges(base);

    // 主立柱（在钢丝后面一点，不挡视线）
    const col = this._cyl(0.011, BEAM_Y + 0.02, this._metal(0x4a555e, 0.42), 'y', 20);
    col.position.set(0, (BEAM_Y + 0.02) / 2 + 0.022, -0.055);
    this.scene.add(col);

    // 横梁
    const beam = this._box(BEAM_W, 0.022, 0.030, this._metal(0x3d474f, 0.5));
    beam.position.set(0, BEAM_Y, -0.055);
    this.scene.add(beam);
    this._edges(beam);
    // 横梁与立柱的连接套
    const boss = this._cyl(0.018, 0.026, this._metal(0x4f5a63, 0.4), 'y', 18);
    boss.position.set(0, BEAM_Y, -0.055);
    this.scene.add(boss);

    // 上夹头（夹住钢丝上端）
    const uc = this._box(0.040, 0.026, 0.036, this._metal(0x5a666f, 0.38));
    uc.position.set(WIRE_X, UPPER_CLAMP_Y, -0.055);
    this.scene.add(uc);
    this._edges(uc);
    // 夹紧螺钉
    const screw = this._cyl(0.0045, 0.030, this._metal(0x8f9aa3, 0.3), 'x', 12);
    screw.position.set(0.026, UPPER_CLAMP_Y, -0.055);
    this.scene.add(screw);
    this.upperClamp = uc;

    // 下夹头（可动）
    const lc = new THREE.Group();
    lc.position.set(WIRE_X, LOWER_CLAMP_Y, -0.055);
    const body = this._box(0.044, 0.028, 0.038, this._metal(0x5a666f, 0.38));
    lc.add(body);
    this._edges(body);
    // 托板（光杠杆后足坐在上面）
    const plate = this._box(0.070, 0.005, 0.052, this._metal(0x8a959e, 0.32));
    plate.position.set(0, -0.016, 0.010);
    lc.add(plate);
    this.scene.add(lc);
    this.lowerClamp = lc;
  }

  // ═══════════════════════════════════════ 钢丝
  _buildWire() {
    const mat = new THREE.MeshStandardMaterial({
      color: 0xc8d2da, roughness: 0.34, metalness: 0.88,
    });
    // ★ 真实钢丝 φ0.525 mm，1:1 渲染几乎看不见 → 按 2.2 倍（φ≈1.2 mm）画，README 注明
    this._reg(mat, 0xc8d2da);
    const wire = new THREE.Mesh(new THREE.CylinderGeometry(0.00058, 0.00058, L_M, 10), mat);
    wire.castShadow = true;
    this.wire = wire;
    this.scene.add(wire);
    this._placeWire(0);
  }

  /** 按当前伸长量把钢丝摆好（伸长的是上下夹头之间那一段） */
  _placeWire(dL) {
    const top = UPPER_CLAMP_Y - 0.014;
    const bottom = LOWER_CLAMP_Y - 0.014 + dL;
    const len = Math.max(0.01, top - bottom);
    this.wire.scale.y = len / L_M;
    this.wire.position.set(WIRE_X, (top + bottom) / 2, -0.055);
    if (this.lowerClamp) this.lowerClamp.position.y = LOWER_CLAMP_Y + dL;
    if (this.panGroup) this.panGroup.position.y = PAN_Y + dL;
  }

  // ═══════════════════════════════════════ 光杠杆
  /**
   * 三足支架：后足顶在下夹头托板上（随钢丝下沉），前两足坐在台面上的平台
   * → 镜面绕前两足连线转动，转角 φ ≈ ΔL / D（tanφ = ΔL/D）
   */
  _buildLever() {
    const g = new THREE.Group();
    // 支点在**前两足连线**上（z = 0），镜面在后足与前足之间
    g.position.set(WIRE_X, PLATE_Y, -0.02);   // 前两足坐在平台面 PLATE_Y 附近
    g.scale.setScalar(1.7);                    // ★ 光杠杆整体放大 1.7 倍（真实尺寸在整机里太小看不见）
    this.scene.add(g);
    this.leverGroup = g;

    // 三足三角板（俯视看是个等腰三角形：后足在 −z，前两足在 +z 左右分开）
    const triShape = new THREE.Shape();
    triShape.moveTo(0, -LEVER_D);
    triShape.lineTo(LEVER_HALF_W, 0.010);
    triShape.lineTo(-LEVER_HALF_W, 0.010);
    triShape.closePath();
    const triGeo = new THREE.ExtrudeGeometry(triShape, { depth: 0.0035, bevelEnabled: false });
    triGeo.rotateX(-Math.PI / 2);           // 摊平到 xz 平面（y 向上）
    const tri = new THREE.Mesh(triGeo, this._metal(0x8f9aa3, 0.35));
    tri.castShadow = true;
    tri.position.y = 0.0035;
    g.add(tri);

    // 三只足（细圆柱，往下伸到支承面）
    const footMat = this._metal(0x6f7a83, 0.3);
    const foot = (x, z) => {
      const f = this._cyl(0.0018, 0.0035, footMat, 'y', 10);
      f.position.set(x, 0.0018, z);
      g.add(f);
    };
    foot(0, -LEVER_D);
    foot(LEVER_HALF_W, 0.010);
    foot(-LEVER_HALF_W, 0.010);

    // 镜面组：绕**前两足连线**（z = 0.010 那条边）转
    const mg = new THREE.Group();
    mg.position.set(0, 0, 0.010);
    g.add(mg);
    this.mirrorPivot = mg;

    // 镜板：立着的薄板，镜面朝 +z（对着标尺）
    const H = 0.052, W = 0.040;
    const mirrorBoard = this._box(W, H, 0.0035, this._metal(0x3a434b, 0.45));
    mirrorBoard.position.set(0, LEVER_H, 0);
    mg.add(mirrorBoard);
    this._edges(mirrorBoard);
    // 镜面（高反光）
    const face = new THREE.Mesh(
      new THREE.PlaneGeometry(W - 0.003, H - 0.003),
      new THREE.MeshStandardMaterial({ color: 0xd7e6f0, roughness: 0.05, metalness: 1.0 })
    );
    face.position.set(0, LEVER_H, 0.0019);
    mg.add(face);
    this.mirrorFace = face;
    // 竖杆：从三足板连到镜板
    const stem = this._cyl(0.0022, LEVER_H - 0.006, this._metal(0x6f7a83, 0.35), 'y', 12);
    stem.position.set(0, (LEVER_H) / 2, 0);
    mg.add(stem);
  }

  // ═══════════════════════════════════════ 标尺 + 望远镜
  _buildOptics() {
    // ── 标尺：挂在一根立杆上，尺面朝 −z（朝着镜子）
    const post = this._cyl(0.007, SCALE_Y0 + SCALE_LEN + 0.02, this._metal(0x39434c, 0.5), 'y', 16);
    post.position.set(SCALE_X, (SCALE_Y0 + SCALE_LEN + 0.02) / 2, SCALE_DIST);
    this.scene.add(post);
    const postBase = this._box(0.10, 0.014, 0.08, this._metal(0x2f383f, 0.55));
    postBase.position.set(SCALE_X, 0.007 + TABLE_Y, SCALE_DIST);
    this.scene.add(postBase);

    // 尺身
    const board = this._box(0.070, SCALE_LEN, 0.004, this._plastic(0xe8e2d2, 0.85));
    board.position.set(SCALE_X, SCALE_Y0 + SCALE_LEN / 2, SCALE_DIST);
    this.scene.add(board);
    this.scaleBoard = board;

    // 尺面贴图（cm 刻度 + 数字）
    const cv = document.createElement('canvas');
    cv.width = 256; cv.height = 1024;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const faceMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.066, SCALE_LEN - 0.004),
      // ★ 用 DoubleSide：PlaneGeometry 只画正面，rotate.y=π 之后正面背对观众，会整面看不见
      new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide })
    );
    // ★ 尺面板厚 0.004（z 方向 ±0.002），贴图面要落在 −z 面**外面**，否则被板面挡住
    faceMesh.position.set(SCALE_X, SCALE_Y0 + SCALE_LEN / 2, SCALE_DIST + 0.0024);
    faceMesh.rotation.y = Math.PI;          // 尺面朝 −z（朝镜子、朝观众）
    this.scene.add(faceMesh);
    this.scaleCv = cv; this.scaleCtx = cv.getContext('2d'); this.scaleTex = tex;
    this._paintScale();

    // ── 望远镜：架在三脚架上，镜头朝着镜子
    const teleX = SCALE_X + 0.16, teleZ = 0.30;
    const legMat = this._metal(0x3a444c, 0.55);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.4;
      const leg = this._cyl(0.0035, 0.42, legMat, 'y', 10);
      leg.position.set(teleX + Math.cos(a) * 0.055, 0.21, teleZ + Math.sin(a) * 0.055);
      leg.rotation.z = Math.cos(a) * 0.16;
      leg.rotation.x = -Math.sin(a) * 0.16;
      this.scene.add(leg);
    }
    const tube = new THREE.Group();
    tube.position.set(teleX, 0.44, teleZ);
    tube.lookAt(new THREE.Vector3(WIRE_X, MIRROR_Y, MIRROR_Z));   // 对准镜心
    this.scene.add(tube);
    const barrel = this._cyl(0.026, 0.26, this._metal(0x2b333a, 0.42), 'z', 22);
    tube.add(barrel);
    const objRing = this._cyl(0.030, 0.020, this._metal(0x4c565e, 0.35), 'z', 22);
    objRing.position.z = -0.125;
    tube.add(objRing);
    const eye = this._cyl(0.017, 0.045, this._metal(0x4c565e, 0.35), 'z', 18);
    eye.position.z = 0.145;
    tube.add(eye);
    this.telescope = tube;
  }

  /** 标尺面贴图：cm 分度 + 每 cm 数字 */
  _paintScale() {
    const c = this.scaleCtx;
    const W = this.scaleCv.width, H = this.scaleCv.height;
    c.fillStyle = '#efe9da';
    c.fillRect(0, 0, W, H);
    c.strokeStyle = '#b9b2a2';
    c.lineWidth = 3;
    c.strokeRect(1.5, 1.5, W - 3, H - 3);

    // 量程 0~30 cm 对应整条尺
    const cmTotal = 30;
    const pxPerCm = H / cmTotal;
    c.strokeStyle = '#1a1a1a';
    c.fillStyle = '#1a1a1a';
    c.textBaseline = 'middle';
    for (let i = 0; i <= cmTotal * 10; i++) {
      const y = H - (i / (cmTotal * 10)) * H;
      const isCm = i % 10 === 0;
      const isHalf = i % 5 === 0;
      const len = isCm ? 0.40 : isHalf ? 0.26 : 0.16;
      c.lineWidth = isCm ? 3 : 1.6;
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(W * len, y);
      c.stroke();
      if (isCm) {
        c.font = `700 ${Math.round(H * 0.028)}px "Segoe UI", sans-serif`;
        c.textAlign = 'right';
        c.fillText(String(i / 10), W * 0.94, y);
      }
    }
    this.scaleTex.needsUpdate = true;
  }

  // ═══════════════════════════════════════ 砝码
  _buildWeights() {
    const g = new THREE.Group();
    g.position.set(WIRE_X, PAN_Y, -0.055);
    this.scene.add(g);
    this.panGroup = g;

    // 盘（圆盘 + 三根吊杆）
    const pan = this._cyl(0.052, 0.004, this._metal(0x8d99a3, 0.32), 'y', 28);
    pan.position.y = 0;
    g.add(pan);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const rod = this._cyl(0.0016, 0.090, this._metal(0x6f7a83, 0.4), 'y', 8);
      rod.position.set(Math.cos(a) * 0.040, 0.046, Math.sin(a) * 0.040);
      g.add(rod);
    }
    const hook = new THREE.Mesh(new THREE.TorusGeometry(0.008, 0.0016, 8, 20, Math.PI * 1.4), this._metal(0x6f7a83, 0.4));
    hook.position.y = 0.094;
    hook.rotation.x = Math.PI / 2;
    g.add(hook);

    // 砝码（1 kg 圆盘状，叠放）
    this.weightMeshes = [];
    const wMat = this._metal(0x6b767f, 0.4);
    for (let i = 0; i < INSTR.nMax; i++) {
      const w = this._cyl(0.042, 0.016, wMat, 'y', 26);
      w.position.y = 0.010 + i * 0.017;
      w.visible = false;
      g.add(w);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.012, 0.0018, 8, 20), this._metal(0x4c565e, 0.35));
      ring.position.copy(w.position);
      ring.position.y += 0.009;
      ring.rotation.x = Math.PI / 2;
      ring.visible = false;
      g.add(ring);
      this.weightMeshes.push({ w, ring });
    }
  }

  // ═══════════════════════════════════════ 状态 → 场景
  /** dx：标尺位移（m，可为负）；n：砝码只数 */
  update(st) {
    this.state = { ...this.state, ...st };
    const dL = INSTR.D * (st.dx || 0) / (2 * INSTR.H);     // 光杠杆反推伸长
    this._placeWire(dL);

    // 镜面转角：tanφ = ΔL / D
    const phi = Math.atan(dL / INSTR.D);
    if (this.mirrorPivot) this.mirrorPivot.rotation.x = -phi;

    // 砝码显示
    const n = Math.max(0, Math.min(INSTR.nMax, st.n || 0));
    for (let i = 0; i < this.weightMeshes.length; i++) {
      const on = i < n;
      this.weightMeshes[i].w.visible = on;
      this.weightMeshes[i].ring.visible = on;
    }
  }

  // ═══════════════════════════════════════ 视角
  setView(name) {
    const V = {
      iso: { p: [1.55, 1.50, 2.45], t: [0.03, 0.80, -0.03] },
      lever: { p: [0.34, 0.76, 0.46], t: [0.0, 0.60, -0.02] },
      wire: { p: [0.85, 1.15, 1.20], t: [0.0, 0.95, -0.04] },
      scale: { p: [1.05, 0.92, 1.35], t: [0.20, 0.70, 0.28] },
      weight: { p: [0.95, 0.86, 1.30], t: [0.06, 0.50, 0.02] },
    }[name] || null;
    if (!V) return;
    this._camAnim = { t: 0, dur: 0.6, p0: this.camera.position.clone(), t0: this.controls.target.clone(), p1: new THREE.Vector3(...V.p), t1: new THREE.Vector3(...V.t) };
    this.state.view = name;
  }

  _stepCam(dt) {
    const a = this._camAnim;
    if (!a) return;
    a.t = Math.min(1, a.t + dt / a.dur);
    const e = a.t * a.t * (3 - 2 * a.t);
    this.camera.position.lerpVectors(a.p0, a.p1, e);
    this.controls.target.lerpVectors(a.t0, a.t1, e);
    if (a.t >= 1) this._camAnim = null;
  }

  // ═══════════════════════════════════════ 尺寸 / 帧
  resize() {
    const w = this.canvas.clientWidth || 900;
    const h = this.canvas.clientHeight || 620;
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
    this._stepCam(dt);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  dispose() { this._stopped = true; }
}
