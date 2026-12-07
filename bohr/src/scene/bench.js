/**
 * 波尔共振仪 —— 三维装置（1:1 尺度，1 单位 = 1 m）
 *
 * 结构照教材图 4-19「波尔摆前视图」（对照编号）：
 *  ① 底座（铸铁箱体，四角可调脚）        ② 阻尼线圈（U 形铁芯夹住摆轮下缘）
 *  ③ 支撑架（三角立柱，托住摆轮转轴）    ④ 外刻度盘（0~180°，指针随摆轮转）
 *  ⑤ 蜗卷弹簧（摆轮轴 ↔ 摇杆）          ⑥ 摆轮指拨孔（6 个圆孔）
 *  ⑦ 圆形摆轮（黑色，轮缘带刻度环）      ⑧ 弹簧夹持螺钉
 *  ⑨ 摆轮转轴                          ⑩ 棉线（摆轮 ↔ 传感器转盘）
 *  ⑪ 驱动电机（在外壳内）                ⑫ 有机玻璃转盘（读相位差 φ）
 *  ⑬ 转动传感器                         ⑭ 传感器转盘
 *  ⑮ 传感器支撑柱                       ⑯ 砝码（约 20 g，拉紧棉线）
 *  ⑰ PWM 控制面板                       ⑱ 连杆
 *  ⑲ 摇杆松紧调节螺丝                   ⑳ 摇杆
 *
 * ★ 摆轮**竖立**在支撑架上，轴线沿 z（垂直于仪器正面），所以正面看到的是整个圆盘。
 * ★ 遥杆把电机的偏心轮运动变成小角度往复摆动，通过蜗卷弹簧施加**简谐力矩**。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { INSTR } from '../core/instr.js';
import { theme } from '../ui/theme.js';

const D2R = Math.PI / 180;

// ══════════════ 关键尺寸（m）
const BASE_W = 0.66, BASE_D = 0.38, BASE_H = 0.045;
const WHEEL_R = 0.150;                    // 摆轮半径（φ300）
const WHEEL_T = 0.016;                    // 摆轮厚度
const WHEEL_Y = BASE_H + 0.185;           // 轮心高度
const WHEEL_Z = -0.015;                   // 轮面所在 z（略靠后）
const WHEEL_X = -0.075;                   // 轮心 x（整体偏左，右侧留给驱动与传感器）

// 支撑架
const POST_H = WHEEL_Y - BASE_H;

// 阻尼线圈（U 形，夹住轮缘下方）
const COIL_Y = BASE_H + 0.030;
const COIL_X = 0;                          // 在轮正下方
const COIL_R = 0.030;

// 外刻度盘（贴在摆轮正面之前，固定不动）
const DIAL_R = WHEEL_R * 1.13;
const DIAL_Z = WHEEL_Z + WHEEL_T / 2 + 0.012;

// 电机与摇杆
const MOTOR_X = 0.238, MOTOR_Z = 0.012;   // 摆轮右前方，从立体视角能看到
const ROCKER_Y = BASE_H + 0.072;
const ROCKER_X = 0.163;   // 摇杆贴着摆轮右缘之外，不遮刻度

// 传感器
const SENS_X = 0.252, SENS_Z = -0.055;   // 右后方，与电机错开

export class BohrBench {
  constructor(canvas) {
    this.canvas = canvas;
    this.state = {
      theta: 0,          // 当前摆角（rad）
      running: false,
      mode: 'idle',      // idle | released | forced
      pwm: 900,
      current: 0,        // 阻尼电流（A）
      power: true,
      view: 'iso',
    };
    this._initRenderer();
    this._initScene();
    this._buildBase();
    this._buildStand();
    this._buildWheel();
    this._buildDial();
    this._buildCoil();
    this._buildSpring();
    this._buildDrive();
    this._buildSensor();
    this._applyYaw();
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
    this.renderer.toneMappingExposure = theme.scene.exposure || 1.12;
  }

  _initScene() {
    const w = this.canvas.clientWidth || 900;
    const h = this.canvas.clientHeight || 620;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(36, w / h, 0.005, 20);
    this.camera.position.set(0.568, 0.804, 0.987);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 0.15;
    this.controls.maxDistance = 3;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(0.087, 0.200, -0.008);

    this._makeEnv();

    const S = theme.scene;
    this.hemi = new THREE.HemisphereLight(0xbfd8e8, 0x101820, S.hemi);
    this.scene.add(this.hemi);

    this.keyLight = new THREE.DirectionalLight(0xffffff, S.key);
    this.keyLight.position.set(0.5, 0.9, 0.7);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 0.05;
    this.keyLight.shadow.camera.far = 3;
    const d = 0.55;
    Object.assign(this.keyLight.shadow.camera, { left: -d, right: d, top: d, bottom: -d });
    this.keyLight.shadow.bias = -0.0008;
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(0x7fd8ff, S.rim);
    this.rimLight.position.set(-0.8, 0.5, -0.6);
    this.scene.add(this.rimLight);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(6, 6),
      new THREE.MeshStandardMaterial({ color: S.floor, roughness: 0.95, metalness: 0.05 })
    );
    this.floorMat = floor.material;
    this.floor = floor;                 // ★ 存成成员，_applyYaw 要排除它
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.002;
    floor.receiveShadow = true;
    this.scene.add(floor);
    this._makeGrid();
  }

  _makeEnv() {
    const cv = document.createElement('canvas');
    cv.width = 128; cv.height = 256;
    const c = cv.getContext('2d');
    const light = theme.name === 'light';
    const g = c.createLinearGradient(0, 0, 0, 256);
    if (light) {
      g.addColorStop(0, '#ffffff'); g.addColorStop(0.40, '#eef4f8');
      g.addColorStop(0.48, '#ffffff'); g.addColorStop(0.55, '#d3dde4');
      g.addColorStop(0.70, '#a8b5bf'); g.addColorStop(1, '#8b98a3');
    } else {
      g.addColorStop(0, '#dceaf5'); g.addColorStop(0.38, '#93a6b5');
      g.addColorStop(0.47, '#eef6fb'); g.addColorStop(0.53, '#bccbd6');
      g.addColorStop(0.64, '#586674'); g.addColorStop(1, '#28323b');
    }
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 256);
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
    const grid = new THREE.GridHelper(4, 40, S.gridMajor, S.gridMinor);
    grid.position.y = -0.0015;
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
    const light = document.documentElement.getAttribute('data-theme') === 'light';
    for (const { mat, base } of (this._mats || [])) {
      const lum = 0.2126 * base.r + 0.7152 * base.g + 0.0722 * base.b;
      // 标了 nolight 的件（黑色摆轮、刻度盘底）不参与提亮，否则在白底上整块消失
      const k = !light ? 1.0 : (mat.userData.nolight ? 1.55 : (lum > 0.30 ? 0.62 : 2.6));
      mat.color.copy(base).multiplyScalar(k).convertSRGBToLinear().convertLinearToSRGB();
      if (mat._m0 === undefined) mat._m0 = mat.metalness;
      mat.metalness = light ? mat._m0 * 0.45 : mat._m0;
    }
    if (this.renderer) this.renderer.toneMappingExposure = S.exposure || 1.12;
    this._makeEnv();
    this._makeGrid();
    this._repaintDial();
  }

  // ═══════════════════════════════════════ 小工具
  _reg(mat, baseHex) {
    (this._mats = this._mats || []).push({ mat, base: new THREE.Color(baseHex) });
    return mat;
  }
  _metal(color = 0x8e9aa6, rough = 0.38, metalness = 0.85) {
    return this._reg(new THREE.MeshStandardMaterial({ color, roughness: rough, metalness }), color);
  }
  _plastic(color = 0x232c33, rough = 0.72, metalness = 0.10) {
    return this._reg(new THREE.MeshStandardMaterial({ color, roughness: rough, metalness }), color);
  }
  _box(w, h, d, mat) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.castShadow = true; m.receiveShadow = true;
    return m;
  }
  _cyl(r, len, mat, axis = 'y', seg = 24, r2 = null) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r2 === null ? r : r2, len, seg), mat);
    if (axis === 'x') m.rotation.z = Math.PI / 2;
    else if (axis === 'z') m.rotation.x = Math.PI / 2;
    m.castShadow = true; m.receiveShadow = true;
    return m;
  }
  _strut(a, b, rTop, rBot, mat, seg = 10) {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = Math.max(0.001, dir.length());
    const m = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, len, seg), mat);
    m.position.copy(a).addScaledVector(dir, 0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    m.castShadow = true; m.receiveShadow = true;
    return m;
  }
  _edges(mesh, color = 0x1b2228, opacity = 0.45) {
    const e = new THREE.LineSegments(
      new THREE.EdgesGeometry(mesh.geometry),
      new THREE.LineBasicMaterial({ color, transparent: true, opacity })
    );
    mesh.add(e);
    return e;
  }
  /** 画一张 canvas 贴图（丝印、刻度盘、屏幕都用它） */
  _tex(cv) {
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = this.renderer.capabilities.getMaxAnisotropy?.() || 1;
    return t;
  }

  // ═══════════════════════════════════════ ① 底座
  _buildBase() {
    const g = new THREE.Group();
    this.scene.add(g);
    this.baseGroup = g;

    // 铸铁箱体（浅灰，正面一块丝印板）
    const iron = this._metal(0xb8bfc6, 0.62, 0.28);
    const body = this._box(BASE_W, BASE_H, BASE_D, iron);
    body.position.set(0.055, BASE_H / 2, -0.005);
    g.add(body);
    this._edges(body, 0x5d666e, 0.45);

    // 顶面折边
    const lip = this._box(BASE_W + 0.006, 0.008, BASE_D + 0.006, this._metal(0x9aa3ab, 0.55, 0.4));
    lip.position.set(0.055, BASE_H + 0.002, -0.005);
    g.add(lip);

    // 四角可调脚
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const foot = this._cyl(0.012, 0.010, this._plastic(0x2a3138, 0.7), 'y', 14);
      foot.position.set(0.055 + sx * (BASE_W / 2 - 0.030), 0.005, -0.005 + sz * (BASE_D / 2 - 0.026));
      g.add(foot);
    }

    // 正面丝印
    const cv = document.createElement('canvas');
    cv.width = 640; cv.height = 96;
    const c = cv.getContext('2d');
    c.fillStyle = '#e8ecef'; c.fillRect(0, 0, 640, 96);
    c.fillStyle = '#586670';
    c.font = '700 30px "Microsoft YaHei", sans-serif';
    c.fillText('波尔共振仪', 18, 40);
    c.font = '16px "Segoe UI", sans-serif';
    c.fillStyle = '#7b8892';
    c.fillText('BOHR  RESONANCE  APPARATUS   ·   Model BR-1', 18, 70);
    const plate = new THREE.Mesh(
      new THREE.PlaneGeometry(0.200, 0.030),
      new THREE.MeshBasicMaterial({ map: this._tex(cv), transparent: true })
    );
    plate.position.set(0.055, BASE_H * 0.52, -0.005 + BASE_D / 2 + 0.0022);
    g.add(plate);
  }

  // ═══════════════════════════════════════ ③ 支撑架（三角立柱）
  _buildStand() {
    const g = new THREE.Group();
    this.scene.add(g);
    this.standGroup = g;

    const alu = this._metal(0xc3cad1, 0.42, 0.62);

    // ★ 支撑架成"人"字：两片斜板从底座升到轮心两侧，夹住转轴 —— 正面看是一个三角形
    //   （教材图 4-19 的 ③ 就是这样一块带孔的三角板）
    const shape = new THREE.Shape();
    const halfBase = 0.085, topW = 0.020;
    shape.moveTo(-halfBase, 0);
    shape.lineTo(halfBase, 0);
    shape.lineTo(topW, POST_H);
    shape.lineTo(-topW, POST_H);
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.030, bevelEnabled: false });
    geo.translate(0, 0, -0.015);
    const tri = new THREE.Mesh(geo, alu);
    tri.position.set(WHEEL_X, BASE_H, WHEEL_Z - WHEEL_T / 2 - 0.020);
    tri.castShadow = true; tri.receiveShadow = true;
    g.add(tri);
    this._edges(tri, 0x6b757e, 0.4);

    // 三角板中间的减重孔（三只）
    for (const [dx, dy] of [[0, 0.055], [-0.038, 0.030], [0.038, 0.030]]) {
      const hole = this._cyl(0.011, 0.034, this._plastic(0x171d22, 0.9), 'z', 20);
      hole.position.set(WHEEL_X + dx, BASE_H + dy + 0.020, WHEEL_Z - WHEEL_T / 2 - 0.020);
      g.add(hole);
    }

    // 底部压板
    const pad = this._box(0.190, 0.008, 0.062, this._metal(0x9aa3ab, 0.55, 0.4));
    pad.position.set(WHEEL_X, BASE_H + 0.004, WHEEL_Z - WHEEL_T / 2 - 0.020);
    g.add(pad);

    // 轴座（托住转轴的两只轴承座）
    for (const dz of [-1, 1]) {
      const brg = this._cyl(0.017, 0.014, this._metal(0x8d99a3, 0.3, 0.9), 'z', 20);
      brg.position.set(WHEEL_X, WHEEL_Y, WHEEL_Z + dz * (WHEEL_T / 2 + 0.016));
      g.add(brg);
    }
  }

  // ═══════════════════════════════════════ ⑦ 摆轮（+ ⑥ 指拨孔）
  _buildWheel() {
    // ★ 摆轮是**绕 z 轴转**的圆盘：用 Group 包住，pivot 在轮心
    const pivot = new THREE.Group();
    pivot.position.set(WHEEL_X, WHEEL_Y, WHEEL_Z);
    this.scene.add(pivot);
    this.wheelPivot = pivot;

    // 轮体（黑色金属盘）
    // ★ 浅色主题下这个盘**要保持深色**（真实摆轮就是黑色阳极氧化盘）。
    //   主题的"按明度分流"规则会把暗色件 ×2.6 提亮，直接把它提成白色 → 盘面看不见。
    const wheelMat = this._metal(0x23282d, 0.52, 0.35);
    wheelMat.userData.nolight = true;
    const disc = this._cyl(WHEEL_R, WHEEL_T, wheelMat, 'z', 64);
    pivot.add(disc);
    this._edges(disc, 0x0a0e11, 0.55);

    // 轮缘（亮边）
    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(WHEEL_R - 0.004, 0.0045, 10, 64),
      this._metal(0xd6dde3, 0.26, 0.9)
    );
    rim.position.z = WHEEL_T / 2;
    pivot.add(rim);
    const rim2 = rim.clone();
    rim2.position.z = -WHEEL_T / 2;
    pivot.add(rim2);

    // ★ ⑥ 6 个圆孔（教材图里"摆轮指拨孔"）
    const holeMat = this._plastic(0x0d1114, 0.9, 0.1);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
      const r = WHEEL_R * 0.55;
      const hole = this._cyl(0.026, WHEEL_T + 0.004, holeMat, 'z', 24);
      hole.position.set(Math.cos(a) * r, Math.sin(a) * r, 0);
      pivot.add(hole);
      // 孔边亮圈
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.026, 0.0018, 6, 24), this._metal(0xb9c1c8, 0.3, 0.85));
      ring.position.set(Math.cos(a) * r, Math.sin(a) * r, WHEEL_T / 2 + 0.001);
      pivot.add(ring);
    }

    // 轮面上的十字辐条（视觉）
    const spokeMat = this._metal(0x3a434b, 0.5, 0.4);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const sp = this._box(WHEEL_R * 1.05, 0.010, 0.004, spokeMat);
      sp.position.z = WHEEL_T / 2 - 0.001;
      sp.rotation.z = a;
      pivot.add(sp);
    }

    // 中心轴套
    const hub = this._cyl(0.020, WHEEL_T + 0.030, this._metal(0x9aa3ab, 0.32, 0.9), 'z', 24);
    pivot.add(hub);

    // ⑨ 转轴（伸出到支撑架两侧）
    const shaft = this._cyl(0.007, 0.080, this._metal(0x8d99a3, 0.3, 0.9), 'z', 16);
    pivot.add(shaft);

    // ★ 指针：从轮心指向轮缘（外刻度盘的读数就靠它）
    const ptrMat = this._plastic(0xd8452f, 0.5, 0.15);
    const ptr = this._box(WHEEL_R * 1.02, 0.0065, 0.004, ptrMat);
    ptr.position.set(WHEEL_R * 0.51, 0, WHEEL_T / 2 + 0.006);
    // 指针作为 pivot 的子节点：轮一转它就跟着转（读的就是摆角）
    const ptrGrp = new THREE.Group();
    ptrGrp.add(ptr);
    pivot.add(ptrGrp);
    // 指针头上的小三角（更醒目）
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.012, 0.026, 3), ptrMat);
    tip.rotation.z = -Math.PI / 2;
    tip.position.set(WHEEL_R * 1.00, 0, WHEEL_T / 2 + 0.006);
    ptrGrp.add(tip);
  }

  // ═══════════════════════════════════════ ④ 外刻度盘（固定不动）
  _buildDial() {
    const g = new THREE.Group();
    g.position.set(WHEEL_X, WHEEL_Y, DIAL_Z);
    this.scene.add(g);
    this.dialGroup = g;

    const cv = document.createElement('canvas');
    cv.width = 1024; cv.height = 1024;
    this._dialCv = cv;
    this._dialTex = this._tex(cv);

    // ★ 用**圆环**（RingGeometry）而不是整块圆盘：盘心必须透空，否则黑色摆轮被盖住，
    //   浅色主题下还会变成一块白饼。真实仪器的刻度盘就是外圈一圈有机玻璃刻度带。
    const mat = new THREE.MeshBasicMaterial({ map: this._dialTex, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const ringGeo = new THREE.RingGeometry(DIAL_R * 0.80, DIAL_R, 128, 1);
    const band = new THREE.Mesh(ringGeo, mat);
    g.add(band);
    // RingGeometry 的 UV 是"极坐标展开"，要用对齐圆环的贴图映射
    this._fixRingUV(ringGeo, DIAL_R * 0.80, DIAL_R);
    this._repaintDial();

    // 刻度盘外圈金属环
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(DIAL_R, 0.005, 8, 96),
      this._metal(0x9aa3ab, 0.35, 0.85)
    );
    g.add(ring);
  }

  /** RingGeometry 默认 UV 是 0~1 的方形映射，直接贴图会错位；这里按世界坐标重算成圆盘 UV */
  _fixRingUV(geo, rIn, rOut) {
    const pos = geo.attributes.position;
    const uv = geo.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i);
      // 映射到以圆盘中心为原点的 [0,1]² （与 CircleGeometry 的 UV 约定一致）
      uv.setXY(i, (x / rOut + 1) / 2, (y / rOut + 1) / 2);
    }
    uv.needsUpdate = true;
  }

  /** 画刻度盘：0° 在正上方，±180° 在正下方，红色指针侧的读数 = |θ| */
  _repaintDial() {
    const cv = this._dialCv;
    if (!cv) return;
    const c = cv.getContext('2d');
    const S = cv.width, R = S / 2;
    c.clearRect(0, 0, S, S);

    const light = theme.name === 'light';
    // 只填**外圈刻度带**（内径 0.80R 之外），中心留空好看见摆轮
    c.beginPath();
    c.arc(R, R, R * 0.995, 0, Math.PI * 2);
    c.arc(R, R, R * 0.80, 0, Math.PI * 2, true);
    c.closePath();
    c.fillStyle = light ? 'rgba(252, 249, 240, 0.94)' : 'rgba(238, 235, 226, 0.16)';
    c.fill();
    c.lineWidth = R * 0.012;
    c.strokeStyle = light ? 'rgba(120,110,95,0.55)' : 'rgba(255, 226, 160, 0.45)';
    c.beginPath(); c.arc(R, R, R * 0.995, 0, Math.PI * 2); c.stroke();

    const ink = light ? '#3d3226' : '#f3e6c8';
    const inkDim = light ? 'rgba(61,50,38,0.70)' : 'rgba(243,230,200,0.55)';

    // 刻度：0° 在正上方（canvas 的 −y），顺时针为 +
    const tickOuter = R * 0.985, tickLong = R * 0.062, tickShort = R * 0.034;
    for (let d = -180; d <= 180; d += 5) {
      const a = (d * Math.PI) / 180;
      const sx = R + Math.sin(a) * tickOuter;
      const sy = R - Math.cos(a) * tickOuter;
      const major = d % 30 === 0;
      const mid = d % 10 === 0;
      const len = major ? tickLong : (mid ? tickLong * 0.72 : tickShort);
      c.strokeStyle = major ? ink : inkDim;
      c.lineWidth = major ? R * 0.011 : (mid ? R * 0.007 : R * 0.0045);
      c.beginPath();
      c.moveTo(sx, sy);
      c.lineTo(R + Math.sin(a) * (tickOuter - len), R - Math.cos(a) * (tickOuter - len));
      c.stroke();

      if (major) {
        const rr = tickOuter - tickLong - R * 0.055;
        c.save();
        c.translate(R + Math.sin(a) * rr, R - Math.cos(a) * rr);
        c.rotate(a);
        c.fillStyle = ink;
        c.font = `700 ${Math.round(R * 0.105)}px "Segoe UI", "Microsoft YaHei", sans-serif`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(String(Math.abs(d)), 0, 0);
        c.restore();
      }
    }

    this._dialTex.needsUpdate = true;
  }

  // ═══════════════════════════════════════ ② 阻尼线圈（U 形铁芯）
  _buildCoil() {
    const g = new THREE.Group();
    g.position.set(WHEEL_X + COIL_X, COIL_Y, WHEEL_Z);
    this.scene.add(g);
    this.coilGroup = g;

    const iron = this._metal(0x6f7a84, 0.5, 0.55);
    const copper = this._metal(0xb8762c, 0.42, 0.75);

    // U 形铁芯：两根竖立的极柱夹住轮缘（ω 轮子在 z 方向有厚度，极柱沿 z 排布）
    for (const dz of [-1, 1]) {
      const pole = this._box(0.030, COIL_R * 1.9, 0.020, iron);
      pole.position.set(0, 0, dz * (WHEEL_T / 2 + 0.016));
      g.add(pole);
      this._edges(pole, 0x333a40, 0.45);
      // 极面（朝向轮缘的一面）
      const face = this._box(0.026, COIL_R * 1.6, 0.004, this._metal(0x8b969f, 0.4, 0.7));
      face.position.set(0, 0, dz * (WHEEL_T / 2 + 0.006));
      g.add(face);
    }
    // 底部横轭（把两根极柱连起来）
    const yoke = this._box(0.030, 0.024, WHEEL_T + 0.072, iron);
    yoke.position.set(0, -COIL_R * 0.95, 0);
    g.add(yoke);
    this._edges(yoke, 0x333a40, 0.45);

    // 绕在横轭上的两组漆包线（铜色）
    this.coilMats = [];
    for (const dz of [-1, 0, 1]) {
      const mat = this._metal(0xb8762c, 0.45, 0.7);
      this.coilMats.push(mat);
      const wind = this._cyl(0.011, 0.026, mat, 'y', 16);
      wind.position.set(0, -COIL_R * 0.95, dz * 0.028);
      g.add(wind);
    }

    // 通电时的磁场光晕（emissive 随电流变亮）
    this.fieldMat = new THREE.MeshBasicMaterial({
      color: 0x35d6ff, transparent: true, opacity: 0.0, depthWrite: false,
    });
    for (const dz of [-1, 1]) {
      const halo = new THREE.Mesh(new THREE.PlaneGeometry(0.030, COIL_R * 1.6), this.fieldMat);
      halo.position.set(0, 0, dz * (WHEEL_T / 2 + 0.004));
      g.add(halo);
    }

    // 引线（从线圈走到后面）
    const lead = this._cyl(0.0022, 0.090, this._plastic(0x101418, 0.85), 'z', 8);
    lead.position.set(-0.020, -COIL_R * 0.95, -0.060);
    lead.rotation.z = 0;
    g.add(lead);
  }

  // ═══════════════════════════════════════ ⑤ 蜗卷弹簧 + ⑳ 摇杆
  _buildSpring() {
    const g = new THREE.Group();
    this.scene.add(g);
    this.springGroup = g;

    const steel = this._metal(0xd0d7dd, 0.28, 0.9);

    // ⑤ 蜗卷弹簧：平面螺线，一端连在转轴上、另一端连在摇杆上
    //   ★ 螺线要**绕够圈数**（2.6 圈）才有"发条"的样子；只画 1 圈多会看成同心圆环。
    //     起点从摇杆方向开始，终点落在轮心上，视觉上"一端固定、一端随轴转"。
    const pts = [];
    const turns = 1.9, r0 = 0.013, r1 = 0.055;
    const N = 220;
    const a0 = Math.PI * 0.62;                 // 起始角（朝向摇杆那一侧）
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const a = a0 - t * turns * Math.PI * 2;   // 向内旋
      const r = r1 + (r0 - r1) * t;
      pts.push(new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, 0));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 260, 0.0018, 6, false), steel);
    tube.castShadow = true;
    this.springMesh = tube;

    // 弹簧放在"摆轮前方"的一个独立枢轴：内端随轮转、外端固定在摇杆上
    this.springPivot = new THREE.Group();
    this.springPivot.position.set(WHEEL_X, WHEEL_Y, WHEEL_Z + WHEEL_T / 2 + 0.026);
    this.springPivot.add(tube);
    this.scene.add(this.springPivot);

    // ⑧ 弹簧夹持螺钉（把弹簧外端压在摇杆上）
    const clamp = this._box(0.016, 0.014, 0.010, this._metal(0x6f7a84, 0.45, 0.6));
    clamp.position.set(Math.cos(a0) * r1, Math.sin(a0) * r1, 0.004);
    this.springPivot.add(clamp);
    const screw = this._cyl(0.0028, 0.012, this._metal(0x9aa3ab, 0.3, 0.9), 'z', 10);
    screw.position.set(Math.cos(a0) * r1, Math.sin(a0) * r1, 0.012);
    this.springPivot.add(screw);

    // ⑳ 摇杆（竖向的铝条，绕底部铰点小幅摆动）
    const rk = new THREE.Group();
    rk.position.set(WHEEL_X + ROCKER_X, ROCKER_Y, WHEEL_Z + WHEEL_T / 2 + 0.026);
    this.scene.add(rk);
    this.rocker = rk;

    const armLen = WHEEL_Y - ROCKER_Y - 0.030;
    const arm = this._box(0.014, armLen, 0.010, this._metal(0xc3cad1, 0.4, 0.65));
    arm.position.set(0, armLen / 2, 0);
    rk.add(arm);
    this._edges(arm, 0x6b757e, 0.4);
    // 顶端夹头（弹簧外端就卡在这里）
    const jaw = this._box(0.020, 0.016, 0.012, this._metal(0x8d99a3, 0.4, 0.7));
    jaw.position.set(0, armLen, 0);
    rk.add(jaw);

    // ⑲ 摇杆松紧调节螺丝
    const adj = this._cyl(0.0055, 0.018, this._metal(0x9aa3ab, 0.32, 0.9), 'x', 14);
    adj.position.set(0.016, armLen - 0.028, 0);
    rk.add(adj);

    // 铰点座（固定在底座上）
    const hinge = this._box(0.030, 0.020, 0.026, this._metal(0x8d99a3, 0.45, 0.6));
    hinge.position.set(WHEEL_X + ROCKER_X, ROCKER_Y - 0.008, WHEEL_Z + WHEEL_T / 2 + 0.026);
    this.scene.add(hinge);
    // 铰点座底下的支柱（落到台面）
    const leg = this._box(0.020, ROCKER_Y - 0.018, 0.020, this._metal(0x9aa3ab, 0.45, 0.55));
    leg.position.set(WHEEL_X + ROCKER_X, (ROCKER_Y - 0.018) / 2, WHEEL_Z + WHEEL_T / 2 + 0.026);
    this.scene.add(leg);
  }

  // ═══════════════════════════════════════ ⑪⑫⑱ 驱动电机 + 偏心轮 + 连杆
  _buildDrive() {
    const g = new THREE.Group();
    g.position.set(MOTOR_X, BASE_H, MOTOR_Z);
    this.scene.add(g);
    this.driveGroup = g;

    const shell = this._metal(0x2f363d, 0.5, 0.5);
    const metal = this._metal(0x9aa3ab, 0.32, 0.88);

    // ⑪ 电机外壳（圆柱，轴沿 z）
    const body = this._cyl(0.024, 0.062, shell, 'z', 28);
    body.position.set(0, 0.030, 0);
    g.add(body);
    this._edges(body, 0x0a0e11, 0.45);
    // 后端盖 + 散热筋
    for (let i = 0; i < 5; i++) {
      const fin = this._cyl(0.026, 0.0035, this._metal(0x454e56, 0.5, 0.5), 'z', 28);
      fin.position.set(0, 0.030, -0.032 + i * 0.006);
      g.add(fin);
    }
    // 电机座（落在底座上）
    const mount = this._box(0.030, 0.026, 0.062, this._metal(0x8d99a3, 0.45, 0.55));
    mount.position.set(0, 0.013, 0);
    g.add(mount);

    // ⑫ 偏心轮（转盘上带一个销）
    this.crank = new THREE.Group();
    this.crank.position.set(0, 0.030, 0.036);
    g.add(this.crank);
    const disc = this._cyl(0.018, 0.005, metal, 'z', 28);
    this.crank.add(disc);
    const pin = this._cyl(0.0042, 0.010, this._metal(0xd6dde3, 0.25, 0.9), 'z', 12);
    pin.position.set(0.011, 0, 0.005);
    this.crank.add(pin);
    // ⑫ 有机玻璃转盘（带刻线，读相位差 φ 用）
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x9fc6de, transparent: true, opacity: 0.30, roughness: 0.15, metalness: 0.1,
      depthWrite: false, side: THREE.DoubleSide,
    });
    this._reg(glassMat, 0x9fc6de);
    const pl = this._cyl(0.036, 0.003, glassMat, 'z', 40);
    pl.position.set(0, 0.030, 0.046);
    g.add(pl);
    // 转盘刻度（一圈细线 + 一个标记点）
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      const tick = this._box(i % 9 === 0 ? 0.0060 : 0.0034, 0.0012, 0.0010,
        this._plastic(0x1d4c7d, 0.6, 0.1));
      tick.position.set(Math.cos(a) * 0.031, 0.030 + Math.sin(a) * 0.031, 0.0484);
      tick.rotation.z = a;
      g.add(tick);
    }
    const mark = this._box(0.0070, 0.0040, 0.0012, this._plastic(0xd8452f, 0.5, 0.15));
    mark.position.set(0, 0.030 + 0.031, 0.0486);
    g.add(mark);

    // ⑱ 连杆：偏心轮销 → 摇杆下端（每帧更新两端点）
    const rodMat = this._metal(0xb0b8bf, 0.35, 0.8);
    this.rod = new THREE.Mesh(new THREE.CylinderGeometry(0.0032, 0.0032, 0.1, 8), rodMat);
    this.rod.castShadow = true;
    this.scene.add(this.rod);
    // 连杆一端的套环
    this.rodEnd = new THREE.Mesh(new THREE.TorusGeometry(0.0062, 0.0020, 6, 14), rodMat);
    this.scene.add(this.rodEnd);
  }

  // ═══════════════════════════════════════ ⑬⑭⑮⑯ 转动传感器 + 棉线 + 砝码
  _buildSensor() {
    const g = new THREE.Group();
    g.position.set(SENS_X, BASE_H, SENS_Z);
    this.scene.add(g);
    this.sensorGroup = g;

    const metal = this._metal(0x9aa3ab, 0.34, 0.85);
    const dark = this._plastic(0x2b3238, 0.6, 0.3);

    // ⑮ 传感器支撑柱
    const post = this._cyl(0.010, 0.150, metal, 'y', 16);
    post.position.set(0, 0.075, 0);
    g.add(post);
    // 柱顶的平台
    const top = this._box(0.060, 0.008, 0.070, dark);
    top.position.set(0, 0.152, 0);
    g.add(top);

    // ⑬ 转动传感器本体（立式，轴沿 z）
    const body = this._cyl(0.022, 0.030, dark, 'z', 24);
    body.position.set(0, 0.182, -0.006);
    this.sensorGroup.add(body);
    this._edges(body, 0x0a0e11, 0.5);

    // ⑭ 传感器转盘（细轮，棉线绕在它的槽里）
    this.sensWheel = new THREE.Group();
    this.sensWheel.position.set(0, 0.182, 0.014);
    g.add(this.sensWheel);
    const w = this._cyl(0.030, 0.010, this._metal(0xd6dde3, 0.3, 0.85), 'z', 36);
    this.sensWheel.add(w);
    // 轮缘的槽
    const groove = new THREE.Mesh(new THREE.TorusGeometry(0.030, 0.0018, 6, 36), this._metal(0x6f7a84, 0.5, 0.6));
    this.sensWheel.add(groove);
    // 一根辐条，看得出它在转
    const spoke = this._box(0.056, 0.005, 0.003, this._plastic(0xd8452f, 0.55, 0.15));
    spoke.position.z = 0.0055;
    this.sensWheel.add(spoke);

    // ⑯ 砝码（约 20 g，挂在传感器转盘下方，把棉线拉紧）
    this.weight = new THREE.Group();
    g.add(this.weight);
    const wt = this._cyl(0.013, 0.026, this._metal(0x8d99a3, 0.35, 0.85), 'y', 16);
    this.weight.add(wt);
    const hook = new THREE.Mesh(new THREE.TorusGeometry(0.005, 0.0014, 6, 12, Math.PI), metal);
    hook.position.set(0, 0.016, 0);
    this.weight.add(hook);

    // ⑩ 棉线：摆轮（绕在轮缘的小鼓上）→ 传感器转盘
    //   ★ 用一根细圆柱（Line 没有粗细，远看不清），两端每帧更新
    const threadMat = new THREE.MeshBasicMaterial({ color: 0xe8dfc8, transparent: true, opacity: 0.85 });
    this.thread = new THREE.Mesh(new THREE.CylinderGeometry(0.0007, 0.0007, 0.3, 5), threadMat);
    this.thread.frustumCulled = false;
    this.scene.add(this.thread);
    // 摆轮侧的绕线鼓（与转轴同轴、半径小，把摆角按比例传给传感器）
    const drum = this._cyl(0.020, 0.008, this._metal(0x9aa3ab, 0.35, 0.85), 'z', 20);
    drum.position.set(WHEEL_X, WHEEL_Y, WHEEL_Z - WHEEL_T / 2 - 0.020);
    this.scene.add(drum);
    this.drum = drum;
  }

  // ═══════════════════════════════════════ 整机极小的水平摆角（照 2D 版：不要斜放太多）
  _applyYaw() {
    if (this._yawGroup) return;
    const g = new THREE.Group();
    this.scene.add(g);
    for (const child of [...this.scene.children]) {
      if (child === g || child.isLight) continue;
      if (child === this.floor || child === this.grid) continue;
      g.add(child);
    }
    g.rotation.y = 16 * D2R;
    this._yawGroup = g;
  }

  // ═══════════════════════════════════════ 状态 → 场景
  /** st: { theta, running, mode, pwm, current, power, view } */
  update(st) {
    this.state = { ...this.state, ...st };
    const th = this.state.theta;

    // 摆轮转（指针、辐条、弹簧内端都跟着）
    if (this.wheelPivot) this.wheelPivot.rotation.z = th;

    // 蜗卷弹簧：外端固定在摇杆上，内端随摆轮转 —— 用整体轻微扭转近似
    if (this.springMesh) {
      const maxT = 0.021;
      this.springMesh.scale.set(1, 1, 1);
      this.springPivot.rotation.z = th * maxT;
    }

    // 摇杆：由电机偏心轮驱动，绕铰点小幅摆动（角度跟随驱动相位）
    const driveA = this.state.driveAngle || 0;
    if (this.rocker) this.rocker.rotation.z = 0.012 * Math.sin(driveA);

    // 偏心轮转
    if (this.crank) this.crank.rotation.z = driveA;

    // 连杆：偏心轮销 → 摇杆下端
    if (this.rod && this.crank) {
      const pinR = 0.011;
      const a = driveA;
      const p1 = new THREE.Vector3(
        MOTOR_X + Math.cos(a) * pinR,
        BASE_H + 0.030 + Math.sin(a) * pinR,
        MOTOR_Z + 0.041
      );
      const rockerBottom = new THREE.Vector3(WHEEL_X + ROCKER_X, ROCKER_Y - 0.004, WHEEL_Z + WHEEL_T / 2 + 0.026);
      const dir = new THREE.Vector3().subVectors(rockerBottom, p1);
      const len = dir.length();
      this.rod.position.copy(p1).addScaledVector(dir, 0.5);
      this.rod.scale.set(1, len / 0.1, 1);
      this.rod.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
      this.rodEnd.position.copy(p1);
    }

    // 传感器转盘：按传动比跟摆轮同步（棉线把摆角放大约 2 倍转到转盘上）
    if (this.sensWheel) this.sensWheel.rotation.z = th * 7.5;

    // 砝码：吊在传感器转盘下方，随转盘转动略有升降
    if (this.weight) {
      this.weight.position.set(0, 0.182 - 0.098, 0.026);
      this.weight.rotation.z = -th * 7.5;
    }

    // 棉线：从摆轮绕线鼓上方切点 → 传感器转盘切点
    if (this.thread) {
      const a = new THREE.Vector3(WHEEL_X + 0.020, WHEEL_Y - 0.070, WHEEL_Z - WHEEL_T / 2 - 0.020);
      const b = new THREE.Vector3(SENS_X, BASE_H + 0.182 + 0.030, SENS_Z + 0.014);
      const dir = new THREE.Vector3().subVectors(b, a);
      const len = dir.length();
      this.thread.position.copy(a).addScaledVector(dir, 0.5);
      this.thread.scale.set(1, len / 0.3, 1);
      this.thread.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    }

    // 阻尼线圈：通电时极面之间的磁场光晕变亮，看得出"线圈在工作"
    const i = this.state.current || 0;
    if (this.fieldMat) this.fieldMat.opacity = this.state.power ? Math.min(0.5, i * 1.6) : 0;
  }

  // ═══════════════════════════════════════ 视角
  setView(name) {
    // ★ 坐标是**整机斜放（16°）之后**的世界坐标
    const V = {
      iso: { p: [0.568, 0.804, 0.987], t: [0.087, 0.200, -0.008] },
      wheel: { p: [0.02, 0.20, 0.42], t: [0.00, 0.185, -0.010] },
      dial: { p: [0.04, 0.22, 0.34], t: [0.00, 0.185, 0.005] },
      coil: { p: [0.10, 0.10, 0.30], t: [0.00, 0.082, -0.010] },
      drive: { p: [0.34, 0.14, 0.30], t: [0.26, 0.085, -0.040] },
      sensor: { p: [0.44, 0.20, 0.34], t: [0.32, 0.190, 0.030] },
      top: { p: [0.08, 0.62, 0.24], t: [0.06, 0.10, -0.010] },
    }[name] || null;
    if (!V) return;
    this.controls.maxPolarAngle = Math.PI * (name === 'top' ? 0.80 : 0.495);
    this._camAnim = {
      t: 0, dur: 0.6,
      p0: this.camera.position.clone(), t0: this.controls.target.clone(),
      p1: new THREE.Vector3(...V.p), t1: new THREE.Vector3(...V.t),
    };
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
