/**
 * 拉伸法测金属丝的杨氏模量 —— 三维装置
 *
 * 结构按参考版 yang.html 复刻（龙门架式）：
 *   ① 铸铁底座 + 三只调平螺钉
 *   ② **两根立柱 + 顶横梁**（龙门架），钢丝吊在横梁正中
 *   ③ 横梁里面藏着**上夹头**（只露出夹紧螺钉），钢丝从横梁底面中央垂下
 *   ④ 立柱中部固定**台板**，中心开孔；**下夹头**（φ40 圆柱）坐在台板孔上，
 *      顶面比台板高 34 mm，钢丝从它中心穿过
 *   ⑤ 下夹头下面挂吊杆 → **砝码盘** → 盘上叠 7 只 φ100 圆盘砝码（都在台板下方）
 *   ⑥ **光杠杆**：后足顶在下夹头顶面、前两足坐在台板面上 → 钢丝伸长时后足下沉、
 *      镜面绕前两足连线转过 φ；镜面**倾斜 45°**，正上方 660 mm 处挂着**水平标尺**
 *      （刻度朝下），镜面把竖直光路折成水平送进**望远镜**
 *   ⑦ **望远镜**三脚架放在装置正前方，镜筒水平对着镜心
 *
 *   ★ 三个尺度同源：标尺刻度 1 mm = 3D 里 1 mm；读数位移 dx 就是光路在标尺上
 *     滑过的距离；镜面转角 φ = atan(ΔL/D) 也是真实角度（1.7 kg 才 0.4°，肉眼几乎
 *     看不出——所以望远镜才是读数的地方，这跟真实验一模一样）。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { INSTR } from '../core/youngs.js';
import { theme } from '../ui/theme.js';

// ══════════════ 关键位置（米）
const Z_RIG = -0.020;              // 立柱 / 钢丝 / 夹头所在 z
const L_M = INSTR.L;               // 0.750 钢丝原长

// 底座、立柱、横梁
const BASE_W = 0.440, BASE_D = 0.300, BASE_T = 0.030;
const COL_X = 0.150, COL_W = 0.032, COL_H = 1.062;
const BEAM_Y = 1.098, BEAM_H = 0.048, BEAM_W = 0.352, BEAM_D = 0.056;
const BEAM_BOT = BEAM_Y - BEAM_H / 2;        // 1.074 = 钢丝上端

// 钢丝 / 夹头 / 台板
const WIRE_TOP = BEAM_BOT;                   // 1.074
const LC_Y = WIRE_TOP - L_M;                 // 0.324 下夹头中心
const LC_R = 0.020, LC_H = 0.034;
const LC_TOP = LC_Y + LC_H / 2;              // 0.341 光杠杆后足支承面
const PLATE_Y = LC_Y - LC_H / 2 - 0.007;     // 0.300 台板中心
const PLATE_T = 0.014, PLATE_W = 0.300, PLATE_D = 0.200;
const PLATE_TOP = PLATE_Y + PLATE_T / 2;     // 0.307 台板面

// 砝码
const PAN_Y = 0.080;                         // 盘面
const W_R = 0.050, W_T = 0.025;              // 砝码 φ100 × 25

// 光杠杆（三足）
const LEVER_D = INSTR.D;                     // 0.0386 后足到前两足连线
const FOOT_HALF_W = 0.026;
const FOOT_FRONT_Z = Z_RIG + LEVER_D;        // 前两足 z
const LEVER_H = 0.050;                       // 镜心比后足支承面高
const MIRROR_Y = LC_TOP + LEVER_H;           // 0.391
const MIRROR_Z = Z_RIG + LEVER_D * 0.42;     // 镜心 z（前后足之间）

// 标尺：水平挂在横梁下面，刻度朝下；镜心正上方 H = 660 mm
const SCALE_T = 0.009;
const SCALE_Y = MIRROR_Y + INSTR.H + SCALE_T / 2;   // 板中心（板底 = 镜心 + H）
const SCALE_LEN = 0.090;                     // 沿 z：0~90 mm 刻度
const SCALE_W = 0.042;
const SCALE_Z0 = MIRROR_Z - SCALE_LEN / 2;   // 0 mm 刻度的 z
const SCALE_MM = SCALE_LEN * 1000;           // 90 mm 量程

// 望远镜
const TELE_Y = MIRROR_Y;
const TELE_X = 0.265;               // 望远镜偏右，免得挡住装置正面的标尺与镜
const TELE_Z = 0.400;

const TABLE_W = 0.980, TABLE_D = 0.860;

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
    this._buildBase();
    this._buildFrame();
    this._buildWorkTable();
    this._buildWire();
    this._buildLever();
    this._buildScale();
    this._buildTelescope();
    this._buildWeights();
    this._buildSight();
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
    this.renderer.toneMappingExposure = theme.scene.exposure || 1.10;
  }

  _initScene() {
    const w = this.canvas.clientWidth || 900;
    const h = this.canvas.clientHeight || 620;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, w / h, 0.01, 60);
    this.camera.position.set(1.30, 0.95, 1.95);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 0.22;
    this.controls.maxDistance = 8;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(0, 0.60, Z_RIG);

    // ★ 没有 envMap 时 metalness 高的件会反成一团黑（只剩两个方向光的硬高光）
    //   → 用一张竖直渐变当环境（等价于房间上下光），PMREM 预滤一遍给反射用
    this._makeEnv();

    const S = theme.scene;
    this.hemi = new THREE.HemisphereLight(0xbfd8e8, 0x101820, S.hemi);
    this.scene.add(this.hemi);

    this.keyLight = new THREE.DirectionalLight(0xffffff, S.key);
    this.keyLight.position.set(1.2, 2.2, 1.4);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 0.5;
    this.keyLight.shadow.camera.far = 6;
    const d = 1.0;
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

  _makeEnv() {
    const cv = document.createElement('canvas');
    cv.width = 64; cv.height = 128;
    const c = cv.getContext('2d');
    const S = theme.name === 'light';
    const g = c.createLinearGradient(0, 0, 0, 128);
    if (S) {
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.55, '#d7dee5');
      g.addColorStop(1, '#8b959e');
    } else {
      g.addColorStop(0, '#d6e6f2');
      g.addColorStop(0.42, '#7b8d9c');
      g.addColorStop(1, '#1a232a');
    }
    c.fillStyle = g;
    c.fillRect(0, 0, 64, 128);
    const tex = new THREE.CanvasTexture(cv);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.colorSpace = THREE.SRGBColorSpace;

    if (!this._pmrem) this._pmrem = new THREE.PMREMGenerator(this.renderer);
    if (this.envRT) this.envRT.dispose();
    this.envRT = this._pmrem.fromEquirectangular(tex);
    this.scene.environment = this.envRT.texture;
    this.envTex = tex;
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
    // ★ 浅色主题：深色件提亮并降金属度（金属在白底上只剩环境反射 → 发黑）
    //   ★ 但**浅色件要压暗**：一刀 2.6 倍会把 φ1.2 mm 的钢丝、标尺板打成一片白，
    //     白底上直接消失。按基色明度分流（线性空间亮度）。
    const light = document.documentElement.getAttribute('data-theme') === 'light';
    for (const { mat, base } of (this._mats || [])) {
      const lum = 0.2126 * base.r + 0.7152 * base.g + 0.0722 * base.b;
      const k = light ? (lum > 0.30 ? 0.62 : 2.6) : 1.0;
      mat.color.copy(base).multiplyScalar(k).convertSRGBToLinear().convertLinearToSRGB();
      if (mat._m0 === undefined) mat._m0 = mat.metalness;
      mat.metalness = light ? mat._m0 * 0.45 : mat._m0;
    }
    if (this.mirrorFaceMat) this.mirrorFaceMat.metalness = light ? 0.10 : 0.18;
    if (this.renderer) this.renderer.toneMappingExposure = S.exposure || 1.10;
    this._makeEnv();
    this._makeGrid();
    this._paintScale();
  }

  // ═══════════════════════════════════════ 材质小工具
  _reg(mat, baseHex) {
    (this._mats = this._mats || []).push({ mat, base: new THREE.Color(baseHex) });
    return mat;
  }
  _metal(color = 0x39434c, rough = 0.5) {
    return this._reg(new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.62 }), color);
  }
  _plastic(color = 0x232c33, rough = 0.72) {
    return this._reg(new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.18 }), color);
  }
  _brass(color = 0x8f8158, rough = 0.42) {
    return this._reg(new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.9 }), color);
  }
  _cyl(r, len, mat, axis = 'y', seg = 24, r2 = null) {
    // r2 给了就是锥形：r 在 +y 端（顶）、r2 在 −y 端（底）
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r2 === null ? r : r2, len, seg), mat);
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
    top.position.set(0, -0.015, 0);
    this.scene.add(top);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const leg = this._box(0.036, 0.70, 0.036, this._metal(0x3c464e, 0.7));
      leg.position.set(sx * (TABLE_W / 2 - 0.05), -0.36, sz * (TABLE_D / 2 - 0.05));
      this.scene.add(leg);
    }
  }

  // ═══════════════════════════════════════ ① 底座 + 调平脚
  _buildBase() {
    const iron = this._metal(0x3d474f, 0.58);
    const base = this._box(BASE_W, BASE_T, BASE_D, iron);
    base.position.set(0, BASE_T / 2, Z_RIG);
    this.scene.add(base);
    this._edges(base, 0x0d1216, 0.55);
    // 底座上表面倒角板（视觉分层）
    const topPlate = this._box(BASE_W - 0.024, 0.006, BASE_D - 0.024, this._metal(0x4a545c, 0.52));
    topPlate.position.set(0, BASE_T + 0.003, Z_RIG);
    this.scene.add(topPlate);

    // 三只调平螺钉（两前一后）
    const footMat = this._metal(0x6b757e, 0.4);
    const feet = [
      [-0.175, Z_RIG - 0.095],
      [0.175, Z_RIG - 0.095],
      [0, Z_RIG + 0.112],
    ];
    for (const [fx, fz] of feet) {
      const pad = this._cyl(0.017, 0.008, footMat, 'y', 16);
      pad.position.set(fx, 0.004, fz);
      this.scene.add(pad);
      const screw = this._cyl(0.006, 0.032, this._metal(0x8a949c, 0.3), 'y', 12);
      screw.position.set(fx, 0.020, fz);
      this.scene.add(screw);
    }

    // 铭牌
    const plate = this._box(0.070, 0.018, 0.004, this._plastic(0x1d242a, 0.8));
    plate.position.set(-0.135, 0.018, Z_RIG + BASE_D / 2 - 0.002);
    this.scene.add(plate);
  }

  // ═══════════════════════════════════════ ② 双立柱 + 顶横梁
  _buildFrame() {
    const colMat = this._metal(0x59646d, 0.42);
    const edgeCol = 0x10161b;

    for (const sx of [-1, 1]) {
      const col = this._box(COL_W, COL_H, COL_W, colMat);
      col.position.set(sx * COL_X, BASE_T + COL_H / 2, Z_RIG);
      this.scene.add(col);
      this._edges(col, edgeCol, 0.5);
      // 根部法兰
      const flange = this._cyl(0.030, 0.014, this._metal(0x4a555e, 0.4), 'y', 6);
      flange.position.set(sx * COL_X, BASE_T + 0.007, Z_RIG);
      this.scene.add(flange);
      // 柱顶盖帽（不让方柱顶端露白口）
      const cap = this._box(COL_W + 0.008, 0.012, COL_W + 0.008, this._metal(0x505b64, 0.4));
      cap.position.set(sx * COL_X, BASE_T + COL_H + 0.006, Z_RIG);
      this.scene.add(cap);
    }

    // 顶横梁
    const beam = this._box(BEAM_W, BEAM_H, BEAM_D, this._metal(0x5c676f, 0.40));
    beam.position.set(0, BEAM_Y, Z_RIG);
    this.scene.add(beam);
    this._edges(beam, edgeCol, 0.5);

    // 横梁两端的套箍
    for (const sx of [-1, 1]) {
      const collar = this._box(COL_W + 0.016, BEAM_H + 0.012, BEAM_D + 0.010, this._metal(0x6b767f, 0.38));
      collar.position.set(sx * COL_X, BEAM_Y, Z_RIG);
      this.scene.add(collar);
      this._edges(collar, edgeCol, 0.45);
    }

    // 横梁中央：上夹头的夹紧手柄（上夹头藏在横梁里，只露这一个螺钉 + 底面小孔）
    const knob = this._cyl(0.011, 0.026, this._brass(0x9a8a5e), 'z', 14);
    knob.position.set(0, BEAM_Y + 0.004, Z_RIG + BEAM_D / 2 - 0.008);
    this.scene.add(knob);
    // 底面出丝口（小铜环）
    const port = new THREE.Mesh(
      new THREE.TorusGeometry(0.0055, 0.0018, 8, 20),
      this._brass(0x8c7d52)
    );
    port.rotation.x = Math.PI / 2;
    port.position.set(0, BEAM_BOT - 0.001, Z_RIG);
    this.scene.add(port);
  }

  // ═══════════════════════════════════════ ③ 台板 + 下夹头
  _buildWorkTable() {
    // 台板：矩形板中心开 φ48 孔（用 Shape + hole 挤出）
    const shape = new THREE.Shape();
    const hw = PLATE_W / 2, hd = PLATE_D / 2;
    shape.moveTo(-hw, -hd); shape.lineTo(hw, -hd); shape.lineTo(hw, hd); shape.lineTo(-hw, hd);
    shape.closePath();
    const hole = new THREE.Path();
    hole.absarc(0, 0, 0.024, 0, Math.PI * 2, true);
    shape.holes.push(hole);

    const geo = new THREE.ExtrudeGeometry(shape, { depth: PLATE_T, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);                 // 摊平到 xz 平面，厚度朝 +y
    const plate = new THREE.Mesh(geo, this._metal(0x606c76, 0.46));
    plate.castShadow = true; plate.receiveShadow = true;
    plate.position.set(0, PLATE_Y - PLATE_T / 2, Z_RIG);
    this.scene.add(plate);
    this._edges(plate, 0x10161b, 0.4);
    this.workPlate = plate;

    // 台板与立柱之间的抱箍
    for (const sx of [-1, 1]) {
      const clamp = this._box(COL_W + 0.018, PLATE_T + 0.020, COL_W + 0.018, this._metal(0x6a757e, 0.40));
      clamp.position.set(sx * COL_X, PLATE_Y, Z_RIG);
      this.scene.add(clamp);
      this._edges(clamp, 0x10161b, 0.45);
      const bolt = this._cyl(0.0032, 0.026, this._metal(0x8f9aa3, 0.3), 'x', 10);
      bolt.position.set(sx * COL_X, PLATE_Y, Z_RIG + COL_W / 2 + 0.010);
      this.scene.add(bolt);
    }

    // 下夹头（可动）：圆柱，坐在台板孔上，顶面带托板
    const lc = new THREE.Group();
    lc.position.set(0, LC_Y, Z_RIG);
    this.lowerClamp = lc;

    const body = this._cyl(LC_R, LC_H, this._brass(0x8f8158), 'y', 26);
    lc.add(body);
    this._edges(body, 0x151a10, 0.35);
    // 顶面托板（光杠杆后足落在这）
    const cap = this._cyl(LC_R + 0.006, 0.005, this._metal(0x9aa4ac, 0.28), 'y', 26);
    cap.position.y = LC_H / 2 + 0.0025;
    lc.add(cap);
    // 中心出丝孔（深色小孔）
    const bore = this._cyl(0.0032, 0.008, this._plastic(0x14191e, 0.9), 'y', 12);
    bore.position.y = LC_H / 2 + 0.004;
    lc.add(bore);
    // 侧面夹紧螺钉
    const screw = this._cyl(0.0035, 0.026, this._metal(0x8f9aa3, 0.3), 'x', 10);
    screw.position.set(LC_R + 0.008, 0, 0);
    lc.add(screw);
    this.scene.add(lc);

    // 下夹头下沿的挡圈（防止穿进台板孔里看不见）
    const skirt = this._cyl(LC_R + 0.004, 0.010, this._metal(0x5c6771, 0.45), 'y', 26);
    skirt.position.y = -LC_H / 2 + 0.005;
    lc.add(skirt);
  }

  // ═══════════════════════════════════════ ④ 钢丝
  _buildWire() {
    const mat = new THREE.MeshStandardMaterial({ color: 0xc9d3db, roughness: 0.30, metalness: 0.92 });
    this._reg(mat, 0xc9d3db);
    // ★ 真实 φ0.525 mm 在 1:1 场景里几乎看不见 → 画成 φ1.8 mm（README 注明），
    //   长度、位置、伸长量全部 1:1。
    const wire = new THREE.Mesh(new THREE.CylinderGeometry(0.0012, 0.0012, L_M, 10), mat);
    wire.castShadow = true;
    this.wire = wire;
    this.scene.add(wire);

    // 台板以下到砝码盘的吊杆（同材质，略粗）
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.0012, 0.0012, 1, 8), mat.clone());
    rod.castShadow = true;
    this.rod = rod;
    this.scene.add(rod);

    this._placeWire(0);
  }

  /** 按当前伸长把钢丝、下夹头、吊杆、砝码盘一起摆好 */
  _placeWire(dL) {
    const top = WIRE_TOP;
    const bottom = WIRE_TOP - (L_M + dL);
    const len = Math.max(0.01, top - bottom);
    this.wire.scale.y = len / L_M;
    this.wire.position.set(0, (top + bottom) / 2, Z_RIG);

    const lcY = LC_Y - dL;                     // 下夹头整体下沉
    this.lowerClamp.position.y = lcY;

    // 吊杆：下夹头底下 → 砝码盘
    const rodTop = lcY - LC_H / 2;
    const rodBot = PAN_Y + 0.012;
    this.rod.scale.y = Math.max(0.001, rodTop - rodBot);
    this.rod.position.set(0, (rodTop + rodBot) / 2, Z_RIG);

    if (this.panGroup) this.panGroup.position.y = PAN_Y - dL;
  }

  // ═══════════════════════════════════════ ⑤ 光杠杆（三足 + 45° 镜）
  _buildLever() {
    const g = new THREE.Group();
    g.position.set(0, 0, 0);
    this.scene.add(g);
    this.leverGroup = g;

    const brass = this._brass(0x9a8a5e);

    // 三角板：后足 (0, Z_RIG) → 前两足 (±FOOT_HALF_W, FOOT_FRONT_Z)
    //   后足坐在下夹头顶（LC_TOP），前两足坐在台板面（PLATE_TOP）→ 板是斜的
    const dy = LC_TOP - PLATE_TOP;             // 0.034
    const dz = LEVER_D;
    // 板中点
    const midY = (LC_TOP + PLATE_TOP) / 2 + 0.004;
    const midZ = Z_RIG + dz / 2;

    // 直接构造一块斜板（box 绕 x 转）
    const boardLen = Math.hypot(dz, dy);
    const board = this._box(2 * FOOT_HALF_W + 0.004, 0.0035, boardLen, this._metal(0x7f8992, 0.44));
    board.position.set(0, midY, midZ);
    board.rotation.x = Math.atan2(dy, dz);     // 后端翘起
    g.add(board);
    this._edges(board, 0x151a10, 0.35);

    // 三只足（尖端朝下，尖点落在支承面上）
    const footMat = this._metal(0x9aa4ac, 0.3);
    const footAt = (x, y, z) => {
      const f = this._cyl(0.0024, 0.011, footMat, 'y', 10, 0.0009);
      f.position.set(x, y + 0.0055, z);
      g.add(f);
    };
    footAt(0, LC_TOP, Z_RIG);                                  // 后足
    footAt(FOOT_HALF_W, PLATE_TOP, FOOT_FRONT_Z);
    footAt(-FOOT_HALF_W, PLATE_TOP, FOOT_FRONT_Z);

    // 镜架立柱：从三角板中心升到镜心
    const stemBase = midY + 0.006;
    const stem = this._cyl(0.0035, MIRROR_Y - stemBase, brass, 'y', 14);
    stem.position.set(0, (stemBase + MIRROR_Y) / 2, MIRROR_Z);
    g.add(stem);

    // 镜面组：支点就取镜心（镜心离前足连线只有 22 mm，转角 1.7° 时位移 0.6 mm，可忽略）
    const pivot = new THREE.Group();
    pivot.position.set(0, MIRROR_Y, MIRROR_Z);
    g.add(pivot);
    this.mirrorPivot = pivot;

    // 镜框（黄铜）与镜面，整体倾斜 45°（法线朝上偏 +z）
    const MG = new THREE.Group();
    MG.rotation.x = -Math.PI / 4;                     // 45°
    pivot.add(MG);
    this.mirrorTiltGroup = MG;

    const bw = 0.062, bh = 0.062;
    const frame = this._box(bw, bh, 0.004, brass);
    MG.add(frame);
    this._edges(frame, 0x151a10, 0.35);

    // 镜面本身：没有环境贴图，纯 metalness=1 会反成一团黑 → 用一张"标尺的像"贴图
    //   （真实实验里镜中看到的正是标尺的像，这里直接画出来，随 dx 滚动）
    const mcv = document.createElement('canvas');
    mcv.width = 256; mcv.height = 256;
    const mctx = mcv.getContext('2d');
    const mtex = new THREE.CanvasTexture(mcv);
    mtex.colorSpace = THREE.SRGBColorSpace;
    mtex.anisotropy = 8;
    this.mirrorCv = mcv; this.mirrorCtx = mctx; this.mirrorTex = mtex;
    this._paintMirror();

    const faceMat = new THREE.MeshStandardMaterial({
      map: mtex,
      color: 0xffffff,
      roughness: 0.10,
      metalness: 0.18,
      emissive: 0x3a4c58,
      emissiveMap: mtex,
      emissiveIntensity: 0.30,
    });
    this.mirrorFaceMat = faceMat;
    const face = new THREE.Mesh(new THREE.PlaneGeometry(bw - 0.008, bh - 0.008), faceMat);
    face.position.z = 0.0024;
    MG.add(face);
    this.mirrorFace = face;

    // 镜背面加强筋
    const rib = this._box(bw - 0.010, 0.004, 0.008, brass);
    rib.position.z = -0.006;
    MG.add(rib);
  }

  /** 镜中"标尺的像"：亮底 + 竖向刻度，范围 ±22 mm（随读数滚动） */
  _paintMirror() {
    const c = this.mirrorCtx;
    if (!c) return;
    const W = this.mirrorCv.width, H = this.mirrorCv.height;
    const g = c.createLinearGradient(0, 0, W, 0);
    g.addColorStop(0, '#c9d7e0');
    g.addColorStop(0.42, '#eef6fa');
    g.addColorStop(1, '#b9c8d2');
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);

    // 刻度：±22 mm，1 mm 一格（镜面 54 mm 宽 → 视场约 44 mm）
    const span = 44, pxPerMm = H / span;
    c.strokeStyle = '#22303a';
    c.fillStyle = '#22303a';
    c.textBaseline = 'middle';
    for (let i = -22; i <= 22; i++) {
      const y = H / 2 + i * pxPerMm;
      const isTen = i % 10 === 0;
      const isFive = i % 5 === 0;
      c.lineWidth = isTen ? 3 : 1.4;
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(W * (isTen ? 0.46 : isFive ? 0.30 : 0.19), y);
      c.stroke();
      if (isTen) {
        c.font = '700 26px "Segoe UI", sans-serif';
        c.textAlign = 'left';
        c.fillText(String(Math.abs(i / 10)), W * 0.54, y);
      }
    }
    this.mirrorTex.needsUpdate = true;
  }

  // ═══════════════════════════════════════ ⑥ 水平标尺（刻度朝下）
  _buildScale() {
    // 尺板
    const boardMat = this._plastic(0xe9e2cf, 0.85);
    const sideMat = this._plastic(0xd8d0bb, 0.85);
    const cv = document.createElement('canvas');
    // ★ 画布横过来：BoxGeometry 的 −Y 面 UV 转了 90°（u 沿 −z、v 沿 −x），
    //   所以「尺长」画在 canvas x 上（1024 kx / 90 mm），「尺宽」画在 y 上（256 / 60 mm）。
    cv.width = 1536; cv.height = 512;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    // ★ 贴图的 v 方向恰好满足"0 在远端、90 在近端"（SCALE_Z0 = MIRROR_Z − 45 mm），
    //   别再加 repeat.y = −1 —— 那样尺号会整条反过来（实测 5…0，与视线落点差了 32 mm）。
    this.scaleCv = cv; this.scaleCtx = cv.getContext('2d'); this.scaleTex = tex;

    const faceMat = new THREE.MeshBasicMaterial({ map: tex });
    // BoxGeometry 面序：+X, −X, +Y, −Y, +Z, −Z → 刻度贴在下表面（−Y）
    const mats = [sideMat, sideMat, boardMat, faceMat, sideMat, sideMat];
    const board = new THREE.Mesh(new THREE.BoxGeometry(SCALE_W, SCALE_T, SCALE_LEN), mats);
    board.castShadow = true; board.receiveShadow = true;
    board.position.set(0, SCALE_Y, MIRROR_Z);
    this.scene.add(board);
    this.scaleBoard = board;
    this._paintScale();

    // 两根吊杆：横梁底 → 尺板顶面
    const hangLen = Math.max(0.004, BEAM_BOT - (SCALE_Y + SCALE_T / 2));
    for (const sx of [-1, 1]) {
      const rod = this._cyl(0.0016, hangLen + 0.004, this._metal(0x8f9aa3, 0.35), 'y', 8);
      rod.position.set(sx * (SCALE_W / 2 - 0.008), SCALE_Y + SCALE_T / 2 + hangLen / 2, MIRROR_Z);
      this.scene.add(rod);
    }
    // 吊杆与横梁之间的小吊耳
    const ear = this._box(SCALE_W - 0.014, 0.006, 0.010, this._metal(0x6b757e, 0.45));
    ear.position.set(0, BEAM_BOT - 0.004, MIRROR_Z);
    this.scene.add(ear);
  }

  /**
   * 标尺面贴图：0~90 mm，1 mm 一格
   *   canvas x ↔ 尺长（0 在 z=SCALE_Z0 远端 → canvas 右端），canvas y ↔ 尺宽
   *   canvas **下边**（y=H）是靠近观众的那条边 → 刻线从下边往里画
   */
  _paintScale() {
    const c = this.scaleCtx;
    if (!c) return;
    const W = this.scaleCv.width, H = this.scaleCv.height;
    const total = SCALE_MM;              // 90 mm
    const pxMm = W / total;              // 沿尺长：11.4 px/mm
    const pxW = H / (SCALE_W * 1000);    // 沿尺宽：4.27 px/mm
    c.fillStyle = '#efe9d8';
    c.fillRect(0, 0, W, H);

    c.strokeStyle = '#1a1a1a';
    c.fillStyle = '#1a1a1a';
    c.textBaseline = 'middle';
    for (let i = 0; i <= total; i++) {
      const x = W - i * pxMm;            // i=0 在 canvas 右端 = 远端
      const isCm = i % 10 === 0;
      const isHalf = i % 5 === 0;
      const lenMm = isCm ? 12 : isHalf ? 7 : 4;
      c.lineWidth = isCm ? 2.4 : 1.4;
      c.beginPath();
      c.moveTo(x, H);                    // 靠观众一侧的尺边
      c.lineTo(x, H - lenMm * pxW);
      c.stroke();
      if (isCm) {
        // 数字排在长刻线内侧：字高约 4 mm，从尺边 10 mm 处起
        c.font = `700 ${Math.round(5 * pxW)}px "Segoe UI", sans-serif`;
        c.textAlign = 'left';
        c.fillText(String(i / 10), x + 2.4 * pxMm, H - 19 * pxW);
      }
    }
    this.scaleTex.needsUpdate = true;
  }

  // ═══════════════════════════════════════ ⑦ 望远镜
  _buildTelescope() {
    // 镜筒（会 lookAt 镜心 → 单独一组，免得三脚架跟着歪）
    const tele = new THREE.Group();
    tele.position.set(TELE_X, TELE_Y, TELE_Z);
    tele.lookAt(new THREE.Vector3(0, MIRROR_Y, MIRROR_Z));
    this.scene.add(tele);
    this.telescope = tele;

    // 镜筒（沿局部 −z 朝镜子）
    const barrel = this._cyl(0.024, 0.20, this._metal(0x2b333a, 0.42), 'z', 24);
    tele.add(barrel);
    const objRing = this._cyl(0.0275, 0.020, this._metal(0x4c565e, 0.35), 'z', 24);
    objRing.position.z = -0.098;
    tele.add(objRing);
    const eye = this._cyl(0.0155, 0.040, this._metal(0x4c565e, 0.35), 'z', 20);
    eye.position.z = 0.108;
    tele.add(eye);
    const diopter = this._cyl(0.0175, 0.012, this._metal(0x333c44, 0.45), 'z', 20);
    diopter.position.z = 0.132;
    tele.add(diopter);

    // 调焦手轮（镜筒侧面）
    const wheel = this._cyl(0.011, 0.008, this._brass(0x8f8158), 'x', 16);
    wheel.position.set(0.028, 0.004, 0.020);
    tele.add(wheel);

    // 抱箍（镜筒下方）
    const saddle = this._box(0.030, 0.024, 0.020, this._metal(0x5a646d, 0.42));
    saddle.position.set(0, -0.028, 0);
    tele.add(saddle);

    // 三脚架（世界坐标，不随镜筒旋转）
    const stand = new THREE.Group();
    stand.position.set(TELE_X, 0, TELE_Z);
    this.scene.add(stand);

    const headY = TELE_Y - 0.040;              // 云台高度
    const legMat = this._metal(0x3a444c, 0.55);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + Math.PI / 2;
      const leg = this._cyl(0.0044, headY, legMat, 'y', 10, 0.0032);
      const cx = Math.cos(a) * 0.085, cz = Math.sin(a) * 0.085;
      leg.position.set(cx * 0.55, headY / 2, cz * 0.55);
      leg.rotation.z = -Math.cos(a) * 0.12;
      leg.rotation.x = Math.sin(a) * 0.12;
      stand.add(leg);
    }
    // 云台 + 中心升降柱
    const head = this._cyl(0.026, 0.030, this._metal(0x4c565e, 0.45), 'y', 20);
    head.position.y = headY;
    stand.add(head);
    const column = this._cyl(0.009, 0.05, this._metal(0x6b757e, 0.4), 'y', 14);
    column.position.y = headY + 0.030;
    stand.add(column);
    // 脚垫
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + Math.PI / 2;
      const pad = this._cyl(0.012, 0.008, this._metal(0x2c343b, 0.7), 'y', 12);
      pad.position.set(Math.cos(a) * 0.085, 0.004, Math.sin(a) * 0.085);
      stand.add(pad);
    }
  }

  // ═══════════════════════════════════════ ⑧ 砝码盘 + 砝码
  _buildWeights() {
    const g = new THREE.Group();
    g.position.set(0, PAN_Y, Z_RIG);
    this.scene.add(g);
    this.panGroup = g;

    // 盘：φ160 圆盘 + 上翻边
    const pan = this._cyl(0.080, 0.006, this._metal(0x8d99a3, 0.32), 'y', 40);
    g.add(pan);
    this._edges(pan, 0x14191e, 0.3);
    const lip = new THREE.Mesh(
      new THREE.TorusGeometry(0.079, 0.004, 8, 40),
      this._metal(0x7d8892, 0.34)
    );
    lip.rotation.x = Math.PI / 2;
    lip.position.y = 0.004;
    g.add(lip);

    // 三根吊链（盘面 → 下夹头底）+ 中间承力杆 + 挂钩
    const hangLen = (LC_Y - LC_H / 2) - PAN_Y;   // 0.227
    const stemRod = this._cyl(0.0032, hangLen, this._metal(0x8a949c, 0.34), 'y', 12);
    stemRod.position.y = hangLen / 2;
    g.add(stemRod);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.5;
      const rod = this._cyl(0.0012, hangLen - 0.03, this._metal(0x6f7a83, 0.4), 'y', 6);
      rod.position.set(Math.cos(a) * 0.050, (hangLen - 0.03) / 2, Math.sin(a) * 0.050);
      g.add(rod);
    }
    const hook = new THREE.Mesh(
      new THREE.TorusGeometry(0.008, 0.0022, 8, 20, Math.PI * 1.4),
      this._metal(0x8a949c, 0.34)
    );
    hook.position.y = hangLen - 0.004;
    hook.rotation.x = Math.PI / 2;
    g.add(hook);

    // 砝码：φ100 × 25，叠在盘上
    this.weightMeshes = [];
    const wMat = this._metal(0x6b767f, 0.38);
    const wTop = this._metal(0x7c878f, 0.32);
    for (let i = 0; i < INSTR.nMax; i++) {
      const grp = new THREE.Group();
      grp.position.y = 0.004 + i * (W_T + 0.001);
      grp.visible = false;
      const body = this._cyl(W_R, W_T, wMat, 'y', 36);
      grp.add(body);
      this._edges(body, 0x14191e, 0.28);
      // 中间凹槽与提手
      const groove = this._cyl(0.014, W_T + 0.001, this._plastic(0x242b31, 0.85), 'y', 20);
      grp.add(groove);
      const handle = new THREE.Mesh(
        new THREE.TorusGeometry(0.020, 0.0022, 8, 24, Math.PI),
        wTop
      );
      handle.rotation.x = Math.PI / 2;
      handle.position.y = W_T / 2;
      grp.add(handle);
      g.add(grp);
      this.weightMeshes.push(grp);
    }
  }

  // ═══════════════════════════════════════ ⑨ 光路示意（镜心 → 标尺 / 望远镜）
  _buildSight() {
    const mat = new THREE.LineBasicMaterial({ color: 0x53ffc4, transparent: true, opacity: 0.0 });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(6), 3));
    const line = new THREE.Line(g, mat);
    line.frustumCulled = false;
    this.scene.add(line);
    this.sightLine = line;
    this.sightMat = mat;

    // 标尺上的读数指示点（小圆环，贴在尺面下方）
    const dotMat = new THREE.MeshBasicMaterial({ color: 0x53ffc4, transparent: true, opacity: 0 });
    const dot = new THREE.Mesh(new THREE.CircleGeometry(0.0035, 16), dotMat);
    dot.rotation.x = Math.PI / 2;             // 平躺，朝下可见
    this.scene.add(dot);
    this.sightDot = dot;
    this.sightDotMat = dotMat;
  }

  /** 更新光路：镜心 → 标尺上当前读数位置 */
  _updateSight(dx) {
    if (!this.sightLine) return;
    const mm = 12.5 + dx * 1000;                      // 标尺读数（mm），零点 12.5
    const z = SCALE_Z0 + Math.min(SCALE_LEN, Math.max(0, mm / 1000));
    const pos = this.sightLine.geometry.attributes.position;
    pos.setXYZ(0, 0, MIRROR_Y, MIRROR_Z);
    pos.setXYZ(1, 0, SCALE_Y - SCALE_T / 2 - 0.001, z);
    pos.needsUpdate = true;

    this.sightDot.position.set(0, SCALE_Y - SCALE_T / 2 - 0.0018, z);
    const show = this.state.view === 'lever' || this.state.view === 'scale';
    this.sightMat.opacity = show ? 0.80 : 0.0;
    this.sightDotMat.opacity = show ? 0.85 : 0.0;

    // 镜中的像跟着读数走（镜面视场约 44 mm）
    if (this.mirrorTex) this.mirrorTex.offset.y = -(dx * 1000) / 44;
  }

  // ═══════════════════════════════════════ 状态 → 场景
  /** dx：标尺位移（m，可为负）；n：砝码只数 */
  update(st) {
    this.state = { ...this.state, ...st };
    const dL = INSTR.D * (st.dx || 0) / (2 * INSTR.H);     // 光杠杆反推伸长
    this._placeWire(dL);

    // 镜面转角：tanφ = ΔL / D（真实角度，很微小）；后足下沉 → 镜面上端后仰
    const phi = Math.atan(dL / INSTR.D);
    this.state.tilt = phi;
    if (this.mirrorPivot) this.mirrorPivot.rotation.x = -phi;

    // 砝码
    const n = Math.max(0, Math.min(INSTR.nMax, st.n || 0));
    for (let i = 0; i < this.weightMeshes.length; i++) {
      this.weightMeshes[i].visible = i < n;
    }

    this._updateSight(st.dx || 0);
  }

  // ═══════════════════════════════════════ 视角
  setView(name) {
    const V = {
      iso: { p: [1.62, 1.04, 1.34], t: [0.00, 0.55, Z_RIG] },
      lever: { p: [0.20, 0.52, 0.42], t: [0.00, 0.37, Z_RIG + 0.01] },
      wire: { p: [0.48, 0.92, 0.86], t: [0.00, 0.72, Z_RIG] },
      scale: { p: [0.10, 0.82, 0.22], t: [0.00, 1.02, Z_RIG] },
      weight: { p: [0.62, 0.40, 1.02], t: [0.00, 0.20, Z_RIG] },
    }[name] || null;
    if (!V) return;
    // ★ 标尺的刻度面朝下，只能仰着头看 —— 而轨道默认 maxPolarAngle≈89° 把相机
    //   锁在目标点水平面以上，相机与板面永远同高，刻度被压成一条线（实测 40 px/90 mm）。
    //   这一视角单独放开到 0.80π，其余视角维持原限位，免得能钻到台面下。
    this.controls.maxPolarAngle = Math.PI * (name === 'scale' ? 0.80 : 0.495);
    this._camAnim = {
      t: 0, dur: 0.6,
      p0: this.camera.position.clone(), t0: this.controls.target.clone(),
      p1: new THREE.Vector3(...V.p), t1: new THREE.Vector3(...V.t),
    };
    this.state.view = name;
    if (this.sightLine) this._updateSight(this.state.dx || 0);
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
