/**
 * 多普勒效应的研究与应用 —— 三维装置（COC-DPL-F 反射式多普勒超声综合实验仪）
 *
 * ★ v3：**完全照 `D:\ggg\fz\doppler.html`（作者的 2D 版）的结构与比例重建**。
 *   2D 版给的布局（导轨俯视图）：
 *
 *       电机                       光电门            发射/接收探头
 *      ┌──┐   ┌───────────────────────┃┏━━┓━━━━━━┫  ┃
 *      │M │═══╡  ←—— 小车（黄）———   ┃┃  ┃        ┃  ┃
 *      └──┘   └───────────────────────┃┗━━┓━━━━━━┫  ┃
 *      (左端)  左限位 ┈┈ 中：光电门 ┈┈ 右限位    (右端)
 *
 *   ① 一根导轨，两端端座；左端**电机**，右端**超声探头（上"发"下"收"两只）**
 *   ② 一条**牵引带（同步带）** 从电机牵到右端，小车骑在带上 —— 电机转 → 带子走 → 车走
 *   ③ **小车**：黄铜车身 + 右侧**铝板反射面（朝探头）** + 车身背侧**两片挡光片**，
 *      两片间距 **5.0 cm**（2D 版里就是画在车身上的两小片，不是挂在后侧的一长条）
 *   ④ **三个光电门**：左限位 / 中间测速 / 右限位。2D 版的画法是**骑跨在导轨上**
 *      （上下两条绿臂夹住导轨），不是挂在导轨后侧面 —— 这一版改正过来
 *   ⑤ 台面后方：白色主机（LCD + 菜单键 + 旋钮）+ 蓝色机箱（电源/驱动器）
 *
 *   ★ 尺度 1:1（1 单位 = 1 m）：导轨 1.50 m、车 0.175 → 1.325、挡光片 50 mm。
 *   ★ 换能器与挡板同轴 → 声束就是导轨轴线（与物理模型 cosθ = 1 一致）。
 *   ★ 整机斜放 15°（BENCH_YAW）：1.5 m 的导轨正对相机必被压成一条灰边。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { INSTR } from '../core/doppler.js';
import { theme } from '../ui/theme.js';

const D2R = Math.PI / 180;
/** 整台仪器在台面上的斜放角（让导轨斜穿画面，两端都进得来） */
const BENCH_YAW = 7 * D2R;

// ══════════════ 关键尺寸（米）—— 与 2D 版的比例一一对应
const RAIL_Y = 0.052;                       // 导轨顶面高度
const RAIL_W = 0.046;                       // 导轨宽度（2D 图里导轨是窄长条）
const RAIL_H = 0.034;                       // 型材本体高度
const RAIL_X0 = -0.030, RAIL_X1 = 1.530;    // 导轨横跨 x（两端伸进端座）
const RAIL_CX = (RAIL_X0 + RAIL_X1) / 2;

// 端座（2D 图里两端是小块铸铁）
const END_W = 0.072, END_H = 0.052, END_D = 0.100;

// 电机（导轨左端）
const MOTOR_X = 0.040;

// 带轮（两端各一只：左端挂电机、右端在端座上）
const PULLEY_L = 0.008, PULLEY_R = 1.492;
const PULLEY_RAD = 0.0155;
/** 带子平面（在导轨**侧面**、与导轨顶面齐平 —— 2D 版画在导轨中线上下各一条虚线） */
const BELT_Y = RAIL_Y + 0.004;   // 带子平面：略高于导轨顶面，俯视/侧视都看得见
const BELT_Z = 0.0;

// 小车（2D 版：车身宽 44 / 高 24 的相对单位 → 实物 0.090 × 0.048）
const CAR_W = 0.090, CAR_H = 0.048, CAR_D = 0.052;
/** 两片挡光片间距 = 5.0 cm（2D 版车身顶部两小片挡板，间距标 5.0cm） */
const VANE_LEN = INSTR.vane;
/** 挡光片所在 z —— 就在车身**侧面**（光电门骑跨在导轨上，两臂在 ±z） */
const VANE_Z = CAR_D / 2;

// 超声探头（右端，与导轨同轴）
const HEAD_X = 1.462;
/** 探头组件中心高度 = 导轨顶面 + 半高（2D 版："发"在上、"收"在下，关于轴线对称） */
const HEAD_Y = RAIL_Y + 0.046;   // 探头组中心（两只换能器在 ±0.022，都高于导轨顶面）

// 主机 / 机箱（台面后方）
const BOX_X = 0.62, BOX_Z = -0.285;
const BOX_W = 0.220, BOX_D = 0.115, BOX_H = 0.150;
const BIG_X = 0.235, BIG_Z = -0.300, BIG_W = 0.250, BIG_H = 0.160, BIG_D = 0.105;

export class DopplerBench {
  constructor(canvas) {
    this.canvas = canvas;
    this.state = {
      x: INSTR.x0,          // 小车（挡光片中心）位置（m）
      dir: 'near',
      running: false,
      pct: 40,
      df: 0,
      power: true,
      view: 'iso',
      atGate: false,        // 挡光片此刻是否正在测速光电门里
    };
    this._initRenderer();
    this._initScene();
    this._buildTable();
    this._buildRails();
    this._buildEndPosts();
    this._buildMotor();
    this._buildBelt();
    this._buildCarriage();
    this._buildGates();
    this._buildHead();
    this._buildConsole();
    this._buildBlueBox();
    this._buildBeam();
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
    this.renderer.toneMappingExposure = theme.scene.exposure || 1.10;
  }

  _initScene() {
    const w = this.canvas.clientWidth || 900;
    const h = this.canvas.clientHeight || 620;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(50, w / h, 0.01, 60);
    this.camera.position.set(0.94, 1.45, 1.59);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 0.20;
    this.controls.maxDistance = 5;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(0.774, 0.055, -0.053);

    this._makeEnv();

    const S = theme.scene;
    this.hemi = new THREE.HemisphereLight(0xbfd8e8, 0x101820, S.hemi);
    this.scene.add(this.hemi);

    this.keyLight = new THREE.DirectionalLight(0xffffff, S.key);
    this.keyLight.position.set(0.9, 1.6, 1.0);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 0.3;
    this.keyLight.shadow.camera.far = 5;
    const d = 1.2;
    Object.assign(this.keyLight.shadow.camera, { left: -d, right: d, top: d, bottom: -d });
    this.keyLight.shadow.bias = -0.0012;
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(0x7fd8ff, S.rim);
    this.rimLight.position.set(-1.2, 0.9, -1.0);
    this.scene.add(this.rimLight);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(8, 8),
      new THREE.MeshStandardMaterial({ color: S.floor, roughness: 0.95, metalness: 0.05 })
    );
    this.floorMat = floor.material;
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.002;
    floor.receiveShadow = true;
    this.scene.add(floor);
    this._makeGrid();
  }

  /** 环境贴图：纯金属（型材、带轮）没有 envMap 会反成一片黑 */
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
    const grid = new THREE.GridHelper(6, 60, S.gridMajor, S.gridMinor);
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
    // ★ 浅色主题按基色明度分流：深色件 ×2.6 提亮、浅色件 ×0.62 压暗（否则白色主机在白底上消失）
    for (const { mat, base } of (this._mats || [])) {
      const lum = 0.2126 * base.r + 0.7152 * base.g + 0.0722 * base.b;
      const k = light ? (lum > 0.30 ? 0.62 : 2.6) : 1.0;
      mat.color.copy(base).multiplyScalar(k).convertSRGBToLinear().convertLinearToSRGB();
      if (mat._m0 === undefined) mat._m0 = mat.metalness;
      mat.metalness = light ? mat._m0 * 0.45 : mat._m0;
    }
    if (this.screenMat) this.screenMat.emissiveIntensity = light ? 0.25 : 0.62;
    if (this.beamMat) {
      this.beamMat.color.set(light ? 0x0a7fa3 : 0x35d6ff);
      this.beamBackMat.color.set(light ? 0xa5691a : 0xff8a3d);
    }
    if (this.renderer) this.renderer.toneMappingExposure = S.exposure || 1.10;
    this._makeEnv();
    this._makeGrid();
    this._paintScreen();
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
  /** 两点之间摆一根圆柱（斜腿、斜臂一律用它，别拿欧拉角凑） */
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

  // ═══════════════════════════════════════ 台面
  _buildTable() {
    const top = this._box(2.02, 0.030, 0.66, this._metal(0x333c44, 0.62, 0.30));
    top.position.set(0.75, -0.015, -0.075);
    this.scene.add(top);
    const legMat = this._metal(0x4a545c, 0.55, 0.5);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const leg = this._box(0.034, 0.72, 0.034, legMat);
      leg.position.set(0.75 + sx * 0.88, -0.39, -0.075 + sz * 0.22);
      this.scene.add(leg);
    }
  }

  // ═══════════════════════════════════════ ① 导轨（一根，窄长型材）
  _buildRails() {
    const alu = this._metal(0xa8b4be, 0.30, 0.88);
    // ★ 这组绕左端转（整机斜放用它），所以先平移到左端
    this.railGroup = new THREE.Group();
    this.railGroup.position.set(-RAIL_X0, 0, 0);
    this.scene.add(this.railGroup);

    const len = RAIL_X1 - RAIL_X0;
    const cx = (RAIL_X0 + RAIL_X1) / 2;

    const body = this._box(len, RAIL_H, RAIL_W, alu);
    body.position.set(cx, RAIL_Y - RAIL_H / 2, 0);
    this.railGroup.add(body);
    this._edges(body, 0x2c3841, 0.4);

    // 顶面中央的浅槽（小车底板骑在上面）
    const slot = this._box(len - 0.004, 0.0055, 0.012, this._plastic(0x141c23, 0.9));
    slot.position.set(cx, RAIL_Y - 0.0028, 0);
    this.railGroup.add(slot);
    // 两侧亮棱
    for (const dz of [-1, 1]) {
      const lip = this._box(len - 0.004, 0.0018, 0.0016, this._metal(0xd6dfe7, 0.22, 0.9));
      lip.position.set(cx, RAIL_Y + 0.0002, dz * 0.0080);
      this.railGroup.add(lip);
    }
    // 侧面纵向槽（2D 图里导轨两侧也各有一道线）
    for (const dz of [-1, 1]) {
      const sideSlot = this._box(len - 0.004, 0.008, 0.0018, this._plastic(0x1b242c, 0.88));
      sideSlot.position.set(cx, RAIL_Y - RAIL_H * 0.55, dz * (RAIL_W / 2 + 0.0002));
      this.railGroup.add(sideSlot);
    }
  }

  // ═══════════════════════════════════════ ② 两端端座
  _buildEndPosts() {
    const iron = this._plastic(0x1b2024, 0.62, 0.35);
    const ironTop = this._metal(0x2c343b, 0.5, 0.55);

    const make = (x) => {
      const g = new THREE.Group();
      g.position.set(x, 0, 0);

      const base = this._box(END_W, 0.014, END_D, iron);
      base.position.set(0, 0.007, 0);
      g.add(base);
      this._edges(base, 0x05080a, 0.6);

      // 梯形柱体（2D 图里两端是矮而厚的小座子，不是高三角）
      const col = this._box(END_W - 0.008, END_H - 0.014, END_D - 0.008, iron);
      col.position.set(0, 0.014 + (END_H - 0.014) / 2, 0);
      g.add(col);
      this._edges(col, 0x05080a, 0.5);

      const shelf = this._box(END_W, 0.008, END_D, ironTop);
      shelf.position.set(0, END_H + 0.002, 0);
      g.add(shelf);
      this.scene.add(g);
      return g;
    };

    this.postLeft = make(RAIL_X0 - 0.006);
    this.postRight = make(RAIL_X1 + 0.098);
  }

  // ═══════════════════════════════════════ ③ 电机（导轨左端）
  _buildMotor() {
    const g = new THREE.Group();
    g.position.set(MOTOR_X, 0, 0);
    this.scene.add(g);
    this.motorGroup = g;

    const black = this._metal(0x1b2025, 0.44, 0.6);
    const steel = this._metal(0x8d99a3, 0.32, 0.9);

    // 电机本体：轴沿 z（带轮在 z 平面内转 → 带子沿 x 走）
    const body = this._cyl(0.030, 0.078, black, 'z', 26);
    body.position.set(0, RAIL_Y + 0.034, -0.052);
    g.add(body);
    this._edges(body, 0x05080a, 0.45);
    // 减速箱（方块）
    const gear = this._box(0.048, 0.050, 0.042, black);
    gear.position.set(0.002, RAIL_Y + 0.030, -0.008);
    g.add(gear);
    this._edges(gear, 0x05080a, 0.45);
    // 输出轴 → 带轮
    const shaft = this._cyl(0.006, 0.030, steel, 'z', 14);
    shaft.position.set(0, BELT_Y, 0.014);
    g.add(shaft);
    // 电机座（贴台面）
    const saddle = this._box(0.058, 0.014, 0.086, this._metal(0x2b3238, 0.6, 0.4));
    saddle.position.set(0, 0.007, -0.030);
    g.add(saddle);
    // 接线盒
    const jbox = this._box(0.020, 0.014, 0.018, this._plastic(0x2a3641, 0.8));
    jbox.position.set(0, RAIL_Y + 0.068, -0.058);
    g.add(jbox);
    this.motorBody = body;
  }

  // ═══════════════════════════════════════ ④ 牵引带（同步带 + 两端带轮）
  _buildBelt() {
    const beltMat = this._plastic(0x14191d, 0.80, 0.10);
    const pulleyMat = this._metal(0xb9c4ce, 0.28, 0.9);
    // ★ 带子走在导轨外侧 —— 必须先声明，带轮要用同一个 z
    const beltZ = RAIL_W / 2 + 0.010;

    // 带轮（两端，φ31）：左端挂在电机轴上、右端在端座里
    this.pulleys = [];
    for (const px of [PULLEY_L, PULLEY_R]) {
      const p = this._cyl(PULLEY_RAD, 0.010, pulleyMat, 'z', 24);
      p.position.set(px, BELT_Y, beltZ);
      this.scene.add(p);
      // 轮辐：跟着带轮一起转，看得出电机在转
      const spoke = this._box(PULLEY_RAD * 1.7, 0.0030, 0.0024, this._metal(0x6b767f, 0.4, 0.7));
      spoke.position.set(px, BELT_Y, beltZ - 0.0062);
      this.scene.add(spoke);
      this.pulleys.push({ mesh: p, spoke, x: px });
    }

    // ★ 上下两段带子走在导轨**外侧**（|z| 略大于半宽），才不会被型材挡掉。
    //   2D 图里这两条就是画在导轨上下的两条平行虚线。
    const bLen = PULLEY_R - PULLEY_L;
    for (const s of [+1, -1]) {
      const seg = this._box(bLen, 0.0050, 0.010, beltMat);
      seg.position.set((PULLEY_L + PULLEY_R) / 2, BELT_Y + s * PULLEY_RAD, s * beltZ);
      this.scene.add(seg);
    }

    // 带上的横向齿纹（走起来才有"带子在动"的感觉）
    this.beltTicks = [];
    const tickMat = this._plastic(0x1d262e, 0.88, 0.08);
    const NT = 48;
    for (let i = 0; i < NT; i++) {
      const t = this._box(0.0034, 0.0058, 0.0106, tickMat);
      t.position.set(PULLEY_L + (i + 0.5) * bLen / NT, BELT_Y + PULLEY_RAD, beltZ);
      this.scene.add(t);
      this.beltTicks.push(t);
    }
    this.beltGeo = { bLen, beltY: BELT_Y + PULLEY_RAD, beltZ: beltZ };
  }

  // ═══════════════════════════════════════ ⑤ 小车（骑在带上，车身黄铜 + 右侧铝板 + 顶部两片挡光片）
  _buildCarriage() {
    const g = new THREE.Group();
    g.position.set(INSTR.x0, 0, 0);
    this.scene.add(g);
    this.carriage = g;

    const black = this._metal(0x1d2328, 0.48, 0.55);
    const brass = this._metal(0xc9a227, 0.34, 0.72);     // 2D 版的黄铜车身
    const alu = this._metal(0xaab6c0, 0.30, 0.9);

    // 底板（骑在导轨顶面的槽上）
    const base = this._box(CAR_W + 0.012, 0.012, RAIL_W + 0.014, black);
    base.position.set(0, RAIL_Y + 0.006, 0);
    g.add(base);
    this._edges(base, 0x05080a, 0.5);

    // 车身（黄铜正方体，2D 版那块带"小车"字样的方块）
    const body = this._box(CAR_W, CAR_H, CAR_D, brass);
    body.position.set(0, RAIL_Y + 0.012 + CAR_H / 2, 0);
    g.add(body);
    this._edges(body, 0x6b5410, 0.45);

    // ★ 铝板反射面：贴在车身**朝探头那一面（+x）**，2D 版右侧那条浅色竖条
    const plateMat = this._metal(0xe8edf1, 0.28, 0.30);
    const plate = this._box(0.005, CAR_H - 0.008, CAR_D - 0.008, plateMat);
    plate.position.set(CAR_W / 2 + 0.0025, RAIL_Y + 0.012 + CAR_H / 2, 0);
    g.add(plate);
    this._edges(plate, 0x7d8a94, 0.45);
    this.plateMesh = plate;

    // ★ 两片挡光片：立在车身顶部，沿**运动方向**相距 5.0 cm（2D 版车身顶部那两小片）
    const vaneMat = this._plastic(0x2b3340, 0.78, 0.20);
    const vaneY = RAIL_Y + 0.012 + CAR_H + 0.013;
    // ★ 两片薄片沿运动方向相距 5.0 cm，各**横跨车身宽度**（2D 版车身顶部那两小片）。
    //   片高 26 mm —— 正视图里是两条竖直细线，不会被看成提手。
    for (const sg of [-1, 1]) {
      const vane = this._box(0.0030, 0.026, CAR_D + 0.010, vaneMat);
      vane.position.set(sg * VANE_LEN / 2, vaneY, 0);
      g.add(vane);
      this._edges(vane, 0x0e1216, 0.55);
    }
    // 两片之间的底座（连成"5.0 cm 一个整体"，但不高于片顶）
    const vaneBase = this._box(VANE_LEN, 0.004, CAR_D + 0.010, vaneMat);
    vaneBase.position.set(0, RAIL_Y + 0.012 + CAR_H + 0.002, 0);
    g.add(vaneBase);
    this.vaneMesh = vaneBase;

    // 带夹（把车身压在上段带子上）
    const clip = this._box(0.024, 0.010, 0.016, black);
    clip.position.set(-0.020, BELT_Y + PULLEY_RAD + 0.004, this.beltGeo ? this.beltGeo.beltZ : 0.029);
    g.add(clip);

    // 车下四只小轮（2D 版画了车轮）—— 只做视觉，不参与物理
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const w = this._cyl(0.0062, 0.006, this._plastic(0x2a2a3a, 0.6, 0.2), 'z', 12);
      w.position.set(sx * (CAR_W / 2 - 0.010), RAIL_Y - 0.002, sz * (RAIL_W / 2 + 0.004));
      g.add(w);
    }
  }

  // ═══════════════════════════════════════ ⑥ 三个光电门（骑跨在导轨上）
  _buildGates() {
    this.gateLampMats = [];
    this.gateGroups = [];
    const specs = [
      { x: INSTR.gateL, kind: 'limit' },
      { x: INSTR.gate, kind: 'speed' },
      { x: INSTR.gateR, kind: 'limit' },
    ];
    const ARM_Y = RAIL_Y + 0.011;      // 挡光片所在这层
    for (const sp of specs) {
      const g = new THREE.Group();
      g.position.set(sp.x, 0, 0);
      this.scene.add(g);
      this.gateGroups.push(g);

      const dark = this._metal(0x1a2026, 0.55, 0.45);
      // ★ 骑跨式：两根立柱立在导轨**两侧**，用一根横梁在导轨上方连起来，
      //   挡光片从横梁与导轨顶面之间的缝里穿过（2D 版就是这样画的）。
      const legH = RAIL_Y + 0.046;
      for (const sz of [-1, 1]) {
        const z = sz * (RAIL_W / 2 + 0.013);
        const leg = this._box(0.012, legH, 0.011, dark);
        leg.position.set(0, legH / 2, z);
        g.add(leg);
        this._edges(leg, 0x05080a, 0.55);
        // 立柱底部的夹脚（压在台面/导轨两侧）
        const foot = this._box(0.020, 0.008, 0.018, dark);
        foot.position.set(0, 0.004, z);
        g.add(foot);
      }
      // 顶部横梁
      const top = this._box(0.012, 0.010, RAIL_W + 0.037, dark);
      top.position.set(0, RAIL_Y + 0.051, 0);
      g.add(top);
      this._edges(top, 0x05080a, 0.5);

      // 车身侧（+z）立柱上的发光器 / 另一侧的受光器 —— 挡光片正是从两者之间穿过
      const lampMat = new THREE.MeshStandardMaterial({
        color: sp.kind === 'speed' ? 0x0a4a2a : 0x4a1010,
        emissive: sp.kind === 'speed' ? 0x53ffc4 : 0xff5a52,
        emissiveIntensity: 0.9, roughness: 0.5, metalness: 0.1,
      });
      this.gateLampMats.push(lampMat);
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.0030, 10, 8), lampMat);
      lamp.position.set(0, ARM_Y, RAIL_W / 2 + 0.013);
      g.add(lamp);
      const recv = this._box(0.0032, 0.005, 0.005, this._plastic(0x142a5c, 0.5, 0.2));
      recv.position.set(0, ARM_Y, -(RAIL_W / 2 + 0.013));
      g.add(recv);

      // 出线（往台面后方走）
      const cable = this._cyl(0.0022, 0.055, this._plastic(0x0d1114, 0.85), 'z', 8);
      cable.position.set(0, RAIL_Y + 0.020, -(RAIL_W / 2 + 0.040));
      g.add(cable);
    }
  }

  // ═══════════════════════════════════════ ⑦ 超声探头（右端，上"发"下"收"）
  _buildHead() {
    // ★ 照 2D 版：一块**竖直面板**上装上下两只换能器（上面"发"、下面"收"），
    //   面板正对小车、中心落在导轨轴线上 —— 声束就是导轨轴线，与物理模型一致。
    //   支架从面板**后方**立一根短柱挑住，立柱落在端座之前的台面上。
    const g = new THREE.Group();
    g.position.set(HEAD_X, HEAD_Y, 0);
    this.scene.add(g);
    this.headGroup = g;

    const shell = this._metal(0x2b3238, 0.5, 0.55);
    const metal = this._metal(0xc3ccd4, 0.28, 0.88);

    // 竖直面板（法线沿 −x，正对小车）
    const panel = this._box(0.010, 0.086, 0.054, shell);
    panel.position.set(0.008, 0, 0);
    g.add(panel);
    this._edges(panel, 0x05080a, 0.5);

    // 上下两只换能器（φ30），从面板朝 −x 伸出
    const mkXdcr = (dy, emis) => {
      const horn = this._cyl(0.0155, 0.020, metal, 'x', 26, 0.0135);
      horn.position.set(-0.014, dy, 0);
      g.add(horn);
      const face = this._cyl(0.0135, 0.0028, this._plastic(0x121719, 0.45, 0.15), 'x', 26);
      face.position.set(-0.0245, dy, 0);
      g.add(face);
      // 工作灯环（贴着喇叭口）
      const mat = new THREE.MeshStandardMaterial({
        color: 0x155a7a, emissive: emis, emissiveIntensity: 0.15, roughness: 0.4, metalness: 0.2,
      });
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.0152, 0.0018, 8, 26), mat);
      ring.rotation.y = Math.PI / 2;
      ring.position.set(-0.0235, dy, 0);
      g.add(ring);
      return mat;
    };
    this.headLampMat = mkXdcr(+0.022, 0x35d6ff);    // 上：发射
    this.headLampMat2 = mkXdcr(-0.022, 0xff8a3d);   // 下：接收

    // 面板正面丝印：发 / 收
    const cv = document.createElement('canvas');
    cv.width = 96; cv.height = 160;
    const c = cv.getContext('2d');
    c.fillStyle = '#2b3238'; c.fillRect(0, 0, 96, 160);
    c.fillStyle = '#7fe3ff'; c.font = '700 40px "Microsoft YaHei", sans-serif'; c.textAlign = 'center';
    c.fillText('发', 48, 44);
    c.fillStyle = '#ffb780';
    c.fillText('收', 48, 140);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const tag = new THREE.Mesh(
      new THREE.PlaneGeometry(0.014, 0.024),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true })
    );
    tag.position.set(0.0132, 0, 0.028);
    tag.rotation.y = Math.PI / 2;
    g.add(tag);

    // ★ 支架：面板后方一根立柱（台面上）+ 一根横臂从前侧夹住面板上下
    const stem = this._metal(0x3d454c, 0.5, 0.6);
    const postX = HEAD_X + 0.046, postZ = -0.052;
    const postH = HEAD_Y + 0.048;
    const post = this._box(0.022, postH, 0.022, stem);
    post.position.set(postX, postH / 2, postZ);
    this.scene.add(post);
    this._edges(post, 0x05080a, 0.5);
    const foot = this._box(0.050, 0.012, 0.050, this._metal(0x2b3238, 0.6, 0.45));
    foot.position.set(postX, 0.006, postZ);
    this.scene.add(foot);
    // 横臂：柱顶 → 面板背面（两点连线）
    const armA = new THREE.Vector3(postX, postH - 0.010, postZ);
    const armB = new THREE.Vector3(HEAD_X + 0.016, HEAD_Y + 0.004, postZ + 0.006);
    this.scene.add(this._strut(armA, armB, 0.0060, 0.0060, stem, 10));
    const armC = new THREE.Vector3(HEAD_X + 0.016, HEAD_Y + 0.004, postZ + 0.006);
    const armD = new THREE.Vector3(HEAD_X + 0.016, HEAD_Y + 0.004, 0.006);
    this.scene.add(this._strut(armC, armD, 0.0055, 0.0055, stem, 10));
  }

  // ═══════════════════════════════════════ ⑧ 白色主机
  _buildConsole() {
    const g = new THREE.Group();
    g.position.set(BOX_X, 0, BOX_Z);
    this.scene.add(g);
    this.consoleGroup = g;

    const shell = this._plastic(0xdde3e8, 0.62, 0.06);
    const shellDark = this._plastic(0xc6ced5, 0.65, 0.10);
    const body = this._box(BOX_W, BOX_H, BOX_D, shell);
    body.position.y = BOX_H / 2;
    g.add(body);
    this._edges(body, 0x8b98a2, 0.5);
    const lid = this._box(BOX_W + 0.004, 0.008, BOX_D + 0.004, shellDark);
    lid.position.y = BOX_H + 0.003;
    g.add(lid);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const foot = this._cyl(0.010, 0.008, this._plastic(0x2a3138, 0.7), 'y', 12);
      foot.position.set(sx * (BOX_W / 2 - 0.022), 0.004, sz * (BOX_D / 2 - 0.020));
      g.add(foot);
    }

    const face = this._box(BOX_W - 0.014, BOX_H - 0.018, 0.004, this._plastic(0xe9eef2, 0.7, 0.03));
    face.position.set(0, BOX_H / 2, BOX_D / 2 + 0.001);
    g.add(face);

    // LCD（菜单 + 参数）
    const screenW = 0.124, screenH = 0.072;
    const bezel = this._box(screenW + 0.014, screenH + 0.014, 0.004, this._plastic(0x232a30, 0.55, 0.15));
    bezel.position.set(0, BOX_H - 0.036, BOX_D / 2 + 0.004);
    g.add(bezel);
    const cv = document.createElement('canvas');
    cv.width = 400; cv.height = 234;
    this._screenCv = cv;
    this._screenTex = new THREE.CanvasTexture(cv);
    this._screenTex.colorSpace = THREE.SRGBColorSpace;
    this.screenMat = new THREE.MeshStandardMaterial({
      map: this._screenTex, emissiveMap: this._screenTex,
      emissive: 0xffffff, emissiveIntensity: 0.62, roughness: 0.35, metalness: 0.0,
    });
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(screenW, screenH), this.screenMat);
    screen.position.set(0, BOX_H - 0.036, BOX_D / 2 + 0.0062);
    g.add(screen);
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x8fb4c8, transparent: true, opacity: 0.10, roughness: 0.06, metalness: 0.2, depthWrite: false,
    });
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(screenW, screenH), glassMat);
    glass.position.set(0, BOX_H - 0.036, BOX_D / 2 + 0.0068);
    g.add(glass);

    // 型号丝印
    const labelCv = document.createElement('canvas');
    labelCv.width = 512; labelCv.height = 40;
    const lc = labelCv.getContext('2d');
    lc.fillStyle = '#eef2f5'; lc.fillRect(0, 0, 512, 40);
    lc.fillStyle = '#5b6873';
    lc.font = '700 19px "Segoe UI", sans-serif';
    lc.fillText('COC-DPL-F  多普勒超声综合实验仪', 8, 27);
    const labelTex = new THREE.CanvasTexture(labelCv);
    labelTex.colorSpace = THREE.SRGBColorSpace;
    const label = new THREE.Mesh(
      new THREE.PlaneGeometry(0.122, 0.0096),
      new THREE.MeshBasicMaterial({ map: labelTex, transparent: true })
    );
    label.position.set(0, BOX_H - 0.0065, BOX_D / 2 + 0.0038);
    g.add(label);

    // 键区：蓝色方向键簇 + OK
    const keyBlue = this._plastic(0x1f6fb2, 0.5, 0.15);
    const keyDark = this._plastic(0x2a3238, 0.55, 0.15);
    const keyGrp = new THREE.Group();
    keyGrp.position.set(0, 0.040, BOX_D / 2 + 0.005);
    g.add(keyGrp);
    const pad = 0.0200;
    for (const [kx, ky, name] of [[0, pad, 'up'], [0, -pad, 'down'], [-pad, 0, 'left'], [pad, 0, 'right']]) {
      const k = this._cyl(0.0078, 0.006, keyBlue, 'z', 18);
      k.position.set(kx, ky, 0);
      keyGrp.add(k);
      const arrow = this._box(0.0068, 0.0020, 0.0016, this._plastic(0x0e2233, 0.6));
      if (name === 'up' || name === 'down') arrow.rotation.z = Math.PI / 2;
      arrow.position.set(kx, ky, 0.0034);
      keyGrp.add(arrow);
    }
    const ok = this._cyl(0.0095, 0.0065, this._plastic(0x14405f, 0.45, 0.2), 'z', 20);
    ok.position.set(0, 0, 0);
    keyGrp.add(ok);

    for (const sx of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const k = this._cyl(0.0050, 0.005, keyDark, 'z', 14);
        k.position.set(sx * 0.064, 0.010 - i * 0.017, -0.0005);
        keyGrp.add(k);
      }
    }
    // 底部两只旋钮（转速 / 温度）
    for (let i = 0; i < 2; i++) {
      const kx = -0.042 + i * 0.048;
      const knob = this._cyl(0.0098, 0.010, this._plastic(0x9fc6de, 0.45, 0.15), 'z', 20);
      knob.position.set(kx, 0.012, BOX_D / 2 + 0.006);
      g.add(knob);
      const ptr = this._box(0.0016, 0.0078, 0.0014, this._plastic(0x1d2830, 0.6));
      ptr.position.set(kx, 0.016, BOX_D / 2 + 0.0108);
      g.add(ptr);
    }
    // 面板下方的航空插座（接探头、光电门）
    for (let i = 0; i < 3; i++) {
      const sock = this._cyl(0.0058, 0.006, this._metal(0x8d99a3, 0.35, 0.85), 'z', 14);
      sock.position.set(-0.070 + i * 0.026, 0.014, BOX_D / 2 + 0.004);
      g.add(sock);
    }
  }

  // ═══════════════════════════════════════ ⑨ 蓝色机箱（电源 / 驱动器）
  _buildBlueBox() {
    const g = new THREE.Group();
    g.position.set(BIG_X, 0, BIG_Z);
    this.scene.add(g);

    const blue = this._plastic(0x2f6fb0, 0.58, 0.10);
    const box = this._box(BIG_W, BIG_H, BIG_D, blue);
    box.position.y = BIG_H / 2;
    g.add(box);
    this._edges(box, 0x14314f, 0.55);
    const lid = this._box(BIG_W + 0.005, 0.010, BIG_D + 0.005, this._plastic(0x27619c, 0.6, 0.1));
    lid.position.y = BIG_H + 0.004;
    g.add(lid);

    const cv = document.createElement('canvas');
    cv.width = 256; cv.height = 256;
    const c = cv.getContext('2d');
    c.fillStyle = '#2f6fb0'; c.fillRect(0, 0, 256, 256);
    for (let r = 0; r < 4; r++) {
      const y = 58 + r * 42;
      c.strokeStyle = '#1d4c7d'; c.lineWidth = 7;
      c.beginPath();
      for (let x = 26; x <= 230; x += 2) {
        const yy = y + Math.sin((x - 26) / 14) * 5.5;
        if (x === 26) c.moveTo(x, yy); else c.lineTo(x, yy);
      }
      c.stroke();
      c.strokeStyle = 'rgba(160,205,240,0.35)'; c.lineWidth = 1.6;
      c.beginPath();
      for (let x = 26; x <= 230; x += 2) {
        const yy = y + 5 + Math.sin((x - 26) / 14) * 5.5;
        if (x === 26) c.moveTo(x, yy); else c.lineTo(x, yy);
      }
      c.stroke();
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const faceMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.58, metalness: 0.1 });
    this._reg(faceMat, 0x2f6fb0);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(BIG_W - 0.02, BIG_H - 0.02), faceMat);
    face.position.set(0, BIG_H / 2, BIG_D / 2 + 0.0012);
    g.add(face);

    const handleMat = this._metal(0x9fb0bd, 0.35, 0.8);
    const h = new THREE.Mesh(new THREE.TorusGeometry(0.024, 0.0040, 8, 20, Math.PI), handleMat);
    h.rotation.y = Math.PI / 2;
    h.rotation.z = Math.PI / 2;
    h.position.set(BIG_W / 2 + 0.002, BIG_H * 0.62, 0);
    g.add(h);
  }

  // ═══════════════════════════════════════ ⑩ 声束示意（去程 + 回程）
  _buildBeam() {
    const mk = (color) => {
      const mat = new THREE.LineDashedMaterial({
        color, dashSize: 0.012, gapSize: 0.008, transparent: true, opacity: 0.0,
      });
      const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, 1)]);
      const line = new THREE.Line(geo, mat);
      line.frustumCulled = false;
      this.scene.add(line);
      return { line, mat };
    };
    const go = mk(0x35d6ff);
    const back = mk(0xff8a3d);
    this.beamLine = go.line;
    this.beamMat = go.mat;
    this.beamBackLine = back.line;
    this.beamBackMat = back.mat;

    const dotMat = new THREE.MeshBasicMaterial({ color: 0x53ffc4, transparent: true, opacity: 0.9 });
    const dot = new THREE.Mesh(new THREE.RingGeometry(0.005, 0.008, 20), dotMat);
    this.scene.add(dot);
    this.beamDot = dot;
  }

  // ═══════════════════════════════════════ LCD
  /** 屏幕内容：{ title, tag, lines[], foot, ready } */
  setScreen(info) {
    this.screenInfo = info;
    this._paintScreen();
  }

  _paintScreen() {
    const cv = this._screenCv;
    if (!cv) return;
    const c = cv.getContext('2d');
    const W = cv.width, H = cv.height;
    c.fillStyle = '#0a1418';
    c.fillRect(0, 0, W, H);
    c.strokeStyle = 'rgba(53,214,255,0.055)';
    c.lineWidth = 1;
    for (let x = 0; x < W; x += 24) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke(); }
    for (let y = 0; y < H; y += 24) { c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke(); }

    const s = this.screenInfo || { title: '主菜单', lines: [] };
    c.fillStyle = 'rgba(53,214,255,0.13)';
    c.fillRect(0, 0, W, 36);
    c.fillStyle = '#7fe3ff';
    c.font = '600 19px "Segoe UI", "Microsoft YaHei", sans-serif';
    c.fillText(s.title || '', 12, 25);
    if (s.tag) {
      c.fillStyle = '#4a6b7b';
      c.font = '13px "JetBrains Mono", Consolas, monospace';
      c.textAlign = 'right';
      c.fillText(s.tag, W - 12, 24);
      c.textAlign = 'left';
    }

    const lines = s.lines || [];
    c.font = '600 16px "JetBrains Mono", Consolas, monospace';
    for (let i = 0; i < lines.length && i < 5; i++) {
      const y = 64 + i * 31;
      const ln = lines[i];
      if (ln.active) {
        c.fillStyle = 'rgba(53,214,255,0.20)';
        c.fillRect(6, y - 21, W - 12, 28);
        c.fillStyle = '#53ffc4';
        c.fillText('▶', 14, y);
      }
      c.fillStyle = ln.active ? '#d8f6ff' : '#6f96a8';
      c.fillText(ln.text, ln.active ? 46 : 30, y);
      if (ln.value !== undefined) {
        c.textAlign = 'right';
        c.fillStyle = ln.active ? '#ffd166' : '#8fb3c2';
        c.fillText(String(ln.value), W - 14, y);
        c.textAlign = 'left';
      }
    }

    c.fillStyle = 'rgba(53,214,255,0.08)';
    c.fillRect(0, H - 27, W, 27);
    c.fillStyle = '#5b8296';
    c.font = '13px "Segoe UI", "Microsoft YaHei", sans-serif';
    c.fillText(s.foot || '↑↓ 选择    OK 确认', 12, H - 9);
    if (s.ready) {
      c.fillStyle = '#53ffc4';
      c.textAlign = 'right';
      c.fillText(s.ready, W - 12, H - 9);
      c.textAlign = 'left';
    }
    this._screenTex.needsUpdate = true;
  }

  // ═══════════════════════════════════════ 整机斜放
  /**
   * 整台仪器斜放 BENCH_YAW。★ 枢轴放世界原点：railGroup 自身已平移到左端，
   *   不要再给子件减一次 cx（那样导轨会飞出画面）。
   */
  _applyYaw() {
    if (this._yawGroup) return;
    const g = new THREE.Group();
    g.position.set(0, 0, 0);
    this.scene.add(g);
    for (const child of [...this.scene.children]) {
      if (child === g || child.isLight) continue;
      if (child === this.floor || child === this.grid) continue;
      g.add(child);
    }
    g.position.set(RAIL_CX, 0, 0);
    for (const child of g.children) child.position.x -= RAIL_CX;
    g.rotation.y = BENCH_YAW;
    this._yawGroup = g;
  }

  // ═══════════════════════════════════════ 状态 → 场景
  /** st: { x, dir, running, pct, df, power, view, atGate } */
  update(st) {
    this.state = { ...this.state, ...st };
    const x = this.state.x;

    // 小车骑在带上：车一动，齿纹跟着平移、带轮跟着转
    if (this.carriage) this.carriage.position.set(x, 0, 0);
    if (this.beltTicks) {
      const dx = x - INSTR.x0;
      const { bLen } = this.beltGeo;
      const spacing = bLen / this.beltTicks.length;
      for (let i = 0; i < this.beltTicks.length; i++) {
        const rel = ((i + 0.5) * spacing - dx) % bLen;
        this.beltTicks[i].position.x = PULLEY_L + ((rel % bLen) + bLen) % bLen;
      }
      const ang = dx / PULLEY_RAD;
      for (const p of this.pulleys) {
        p.mesh.rotation.z = ang;
        p.spoke.rotation.z = ang;
      }
    }

    // 发射 // 接收 两只探头的灯：工作时随频差变亮
    const on = this.state.running && this.state.power;
    const k = on ? 0.5 + Math.min(1.4, this.state.df / 160) : 0.12;
    if (this.headLampMat) this.headLampMat.emissiveIntensity = k;
    if (this.headLampMat2) this.headLampMat2.emissiveIntensity = k * 0.85;

    // 测速光电门的灯：挡光片正在里面时变亮
    if (this.gateLampMats && this.gateLampMats[1]) {
      this.gateLampMats[1].emissiveIntensity = this.state.atGate ? 2.6 : 0.9;
    }

    this._updateBeam();
  }

  /** 声束：发射头 → 铝板（去程），铝板 → 接收头（回程） */
  _updateBeam() {
    if (!this.beamLine) return;
    const px = this.carriage ? this.carriage.position.x : this.state.x;
    const plateX = px + CAR_W / 2 + 0.005;
    // ★ 声束走换能器的实际高度（发射头在上面那只、接收头在下面那只）
    const yTop = HEAD_Y + 0.022;
    const yBot = HEAD_Y - 0.022;

    const set = (line, a, b) => {
      const g = line.geometry;
      g.setFromPoints([a, b]);
      g.attributes.position.needsUpdate = true;
      line.computeLineDistances();
    };
    set(this.beamLine, new THREE.Vector3(HEAD_X - 0.020, yTop, 0), new THREE.Vector3(plateX, yTop, 0));
    set(this.beamBackLine, new THREE.Vector3(plateX, yBot, 0), new THREE.Vector3(HEAD_X - 0.020, yBot, 0));
    this.beamDot.position.set(plateX, yTop, 0);
    this.beamDot.lookAt(new THREE.Vector3(HEAD_X, yTop, 0));

    const show = (this.state.view === 'beam' || this.state.view === 'iso') && this.state.power;
    this.beamMat.opacity = show ? 0.75 : 0.0;
    this.beamBackMat.opacity = show ? 0.62 : 0.0;
    this.beamDot.visible = show;
  }

  // ═══════════════════════════════════════ 视角
  setView(name) {
    // ★ 这些坐标是**斜放之后的世界坐标**（用包围盒实测），不要再拿斜放前的局部坐标
    const V = {
      iso: { p: [0.94, 1.45, 1.59], t: [0.774, 0.055, -0.053] },
      rail: { p: [0.62, 0.66, 0.92], t: [0.76, 0.03, -0.010] },
      car: { p: [1.02, 0.30, 0.30], t: [0.924, 0.091, -0.021] },
      gate: { p: [0.68, 0.16, 0.20], t: [0.750, 0.056, -0.020] },
      head: { p: [1.30, 0.13, 0.20], t: [1.452, 0.052, -0.078] },
      console: { p: [0.60, 0.28, 0.02], t: [0.586, 0.078, -0.266] },
      beam: { p: [0.60, 0.50, 0.52], t: [0.76, 0.05, -0.010] },
      top: { p: [0.66, 1.24, 0.62], t: [0.76, 0.02, -0.010] },
    }[name] || null;
    if (!V) return;
    this.controls.maxPolarAngle = Math.PI * (name === 'top' ? 0.80 : 0.495);
    this._camAnim = {
      t: 0, dur: 0.6,
      p0: this.camera.position.clone(), t0: this.controls.target.clone(),
      p1: new THREE.Vector3(...V.p), t1: new THREE.Vector3(...V.t),
    };
    this.state.view = name;
    this._updateBeam();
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
