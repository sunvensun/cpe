/**
 * 多普勒效应的研究与应用 —— 三维装置（COC-DPL-F 反射式多普勒超声综合实验仪）
 *
 * 结构按实验室实拍 + 作者 2D 参考版重做（v2）：
 *   ① **一根导轨**（铝型材，长 1.50 m），两端**铸铁端座**，左端座装**电机**
 *   ② 导轨上一条**同步带**（闭环），电机正反转 → 带子左右走
 *   ③ **小车固定在带上**：底板 + 侧立柱 + 竖直**反射挡板**（正对右端换能器）
 *      + 侧面伸出的 **5.0 cm 挡光片**（穿过中间那个光电门的缺口）
 *   ④ 导轨**后侧面 3 个光电门**：左限位 / 测速（中间）/ 右限位
 *   ⑤ 右端座向前伸一段横臂，装**超声发射 / 接收换能器**，与导轨同轴、正对挡板
 *   ⑥ 台面后方：**白色主机**（LCD + 菜单键 + 旋钮）+ **蓝色机箱**
 *
 *   ★ 尺度 1:1（1 单位 = 1 m）。导轨 1.50 m，车 0.175 → 1.325（两个限位之间）。
 *   ★ 换能器与挡板**同轴**，声束就是导轨轴线 —— 与物理模型（cosθ = 1）一致。
 *   ★ 整机斜放 24°（BENCH_YAW）：1.5 m 长的导轨若正对相机必被压成一条灰边。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { INSTR } from '../core/doppler.js';
import { theme } from '../ui/theme.js';

const D2R = Math.PI / 180;
/** 整台仪器在台面上的斜放角（让导轨斜穿画面） */
const BENCH_YAW = 15 * D2R;

// ══════════════ 关键尺寸（米）
const RAIL_Y = 0.052;                 // 导轨顶面高度
const RAIL_W = 0.045;                 // 导轨宽度
const RAIL_H = 0.038;                 // 导轨高度（型材本体）
const RAIL_X0 = -0.055, RAIL_X1 = 1.555;   // 导轨横跨 x（两端伸进端座）
const RAIL_CX = (RAIL_X0 + RAIL_X1) / 2;

// 端座
const END_W = 0.085, END_H = 0.105, END_D = 0.120;

// 电机（左端座内侧）
const MOTOR_X = 0.075;
// 带轮（两端各一只，带子绕它们转）
const PULLEY_L = 0.055, PULLEY_R = 1.455;
const PULLEY_R_RAD = 0.022;

// 小车
const VANE_LEN = INSTR.vane;          // 5.0 cm 挡光片
const VANE_Z = -0.072;                // 挡光片所在 z（导轨后侧，光电门缺口处）

// 换能器（右端，与导轨同轴）
const HEAD_X = 1.505;
const HEAD_Y = RAIL_Y + 0.055;

// 主机 / 机箱
const BOX_X = 0.52, BOX_Z = -0.245;
const BOX_W = 0.240, BOX_D = 0.130, BOX_H = 0.170;
const BIG_X = 0.155, BIG_Z = -0.255, BIG_W = 0.280, BIG_H = 0.200, BIG_D = 0.120;

export class DopplerBench {
  constructor(canvas) {
    this.canvas = canvas;
    this.state = {
      x: INSTR.x0,          // 挡光片中心位置（m）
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
    this.camera = new THREE.PerspectiveCamera(42, w / h, 0.01, 60);
    this.camera.position.set(0.691, 0.9, 1.134);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 0.20;
    this.controls.maxDistance = 5;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(0.745, 0.045, -0.019);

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
    if (this.beamMat) this.beamMat.color.set(light ? 0x0a7fa3 : 0x35d6ff);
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
  /** 两点之间摆一根圆柱 */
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
    const tableMat = this._plastic(theme.scene.table, 0.86, 0.04);
    this.tableMat = tableMat;
    const top = this._box(2.00, 0.026, 0.68, tableMat);
    top.position.set(0.72, -0.013, -0.085);
    this.scene.add(top);
    const band = this._box(2.00, 0.012, 0.006, this._metal(0x3d474f, 0.6, 0.4));
    band.position.set(0.72, -0.006, 0.243);
    this.scene.add(band);
    const legMat = this._metal(0x4a545c, 0.55, 0.5);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const leg = this._box(0.034, 0.72, 0.034, legMat);
      leg.position.set(0.72 + sx * 0.84, -0.39, -0.085 + sz * 0.25);
      this.scene.add(leg);
    }
  }

  // ═══════════════════════════════════════ ① 导轨（一根）
  _buildRails() {
    const alu = this._metal(0xa8b4be, 0.30, 0.88);
    // ★ 导轨组绕左端转（摆歪/整机斜放都用它），所以先平移到左端
    this.railGroup = new THREE.Group();
    this.railGroup.position.set(-RAIL_X0, 0, 0);
    this.scene.add(this.railGroup);

    const len = RAIL_X1 - RAIL_X0;
    const cx = (RAIL_X0 + RAIL_X1) / 2;

    const body = this._box(len, RAIL_H, RAIL_W, alu);
    body.position.set(cx, RAIL_Y - RAIL_H / 2, 0);
    this.railGroup.add(body);
    this._edges(body, 0x2c3841, 0.4);

    // 顶面中央 T 型槽（小车滑块骑在上面）+ 两侧亮棱
    const slot = this._box(len - 0.004, 0.0065, 0.014, this._plastic(0x141c23, 0.9));
    slot.position.set(cx, RAIL_Y - 0.0032, 0);
    this.railGroup.add(slot);
    for (const dz of [-1, 1]) {
      const lip = this._box(len - 0.004, 0.0022, 0.0018, this._metal(0xd6dfe7, 0.22, 0.9));
      lip.position.set(cx, RAIL_Y + 0.0002, dz * 0.0088);
      this.railGroup.add(lip);
    }
    // 两侧面的纵向槽
    for (const dz of [-1, 1]) {
      const sideSlot = this._box(len - 0.004, 0.009, 0.0022, this._plastic(0x1b242c, 0.88));
      sideSlot.position.set(cx, RAIL_Y - RAIL_H * 0.52, dz * (RAIL_W / 2 + 0.0003));
      this.railGroup.add(sideSlot);
    }
    // 前侧面细暗缝（不是白贴条 —— 白条在暗光下像贴了张纸）
    const faceSlot = this._box(len, 0.0035, 0.0018, this._plastic(0x1b242c, 0.88));
    faceSlot.position.set(cx, RAIL_Y - RAIL_H * 0.30, RAIL_W / 2 + 0.0002);
    this.railGroup.add(faceSlot);
  }

  // ═══════════════════════════════════════ ② 两端端座
  _buildEndPosts() {
    const iron = this._plastic(0x1b2024, 0.62, 0.35);
    const ironTop = this._metal(0x2c343b, 0.5, 0.55);
    const red = this._plastic(0xc0392b, 0.45, 0.15);

    const make = (x, faceSign, withHeadArm) => {
      const g = new THREE.Group();
      g.position.set(x, 0, 0);

      const base = this._box(END_W + 0.02, 0.016, END_D, iron);
      base.position.set(0, 0.008, 0);
      g.add(base);
      this._edges(base, 0x05080a, 0.6);

      // 三角斜块
      const sh = new THREE.Shape();
      sh.moveTo(-END_W / 2, 0);
      sh.lineTo(END_W / 2, 0);
      sh.lineTo(END_W / 2, END_H - 0.016);
      sh.lineTo(-END_W / 2, 0.020);
      sh.closePath();
      const geo = new THREE.ExtrudeGeometry(sh, { depth: END_D - 0.004, bevelEnabled: false });
      geo.translate(0, 0, -(END_D - 0.004) / 2);
      const wedge = new THREE.Mesh(geo, iron);
      wedge.castShadow = true; wedge.receiveShadow = true;
      wedge.position.y = 0.016;
      g.add(wedge);
      this._edges(wedge, 0x05080a, 0.5);

      const shelf = this._box(END_W, 0.010, END_D - 0.006, ironTop);
      shelf.position.set(0, 0.016 + END_H - 0.016, 0);
      g.add(shelf);

      // 后仰立板
      const pillar = this._box(0.022, 0.100, 0.026, iron);
      pillar.position.set(faceSign * 0.022, 0.016 + 0.050, -END_D / 2 + 0.022);
      g.add(pillar);
      this._edges(pillar, 0x05080a, 0.5);

      // 红色锁紧扳手
      const lever = new THREE.Group();
      const arm = this._box(0.011, 0.042, 0.009, red);
      arm.position.y = 0.019;
      lever.add(arm);
      const knob = this._cyl(0.008, 0.015, red, 'x', 16);
      knob.position.set(0, 0.042, 0);
      lever.add(knob);
      lever.position.set(-faceSign * 0.024, 0.020 + 0.058, END_D / 2 - 0.018);
      lever.rotation.z = -faceSign * 0.30;
      g.add(lever);

      // 右端座：向前（−x）伸一段横臂，把换能器架到导轨轴线上
      if (withHeadArm) {
        const armLen = 0.075;
        const hArm = this._box(armLen, 0.030, 0.034, this._metal(0x3d454c, 0.5, 0.6));
        hArm.position.set(-faceSign * (END_W / 2 + armLen / 2 - 0.004), HEAD_Y, 0);
        g.add(hArm);
        this._edges(hArm, 0x05080a, 0.45);
      }
      this.scene.add(g);
      return g;
    };

    make(RAIL_X0 + 0.010, 1, false);
    this.postRight = make(RAIL_X1 - 0.010, -1, true);
  }

  // ═══════════════════════════════════════ ③ 电机（左端）
  _buildMotor() {
    const g = new THREE.Group();
    g.position.set(MOTOR_X, 0, 0);
    this.scene.add(g);
    this.motorGroup = g;

    const black = this._metal(0x1b2025, 0.44, 0.6);
    const steel = this._metal(0x8d99a3, 0.32, 0.9);

    // 电机轴沿 z，带轮在导轨平面内 → 带子沿 x 走
    const body = this._cyl(0.028, 0.070, black, 'z', 26);
    body.position.set(0, RAIL_Y + 0.030, -0.055);
    g.add(body);
    this._edges(body, 0x05080a, 0.45);
    const gear = this._box(0.046, 0.048, 0.044, black);
    gear.position.set(0.004, RAIL_Y + 0.030, -0.012);
    g.add(gear);
    this._edges(gear, 0x05080a, 0.45);
    const shaft = this._cyl(0.006, 0.030, steel, 'z', 14);
    shaft.position.set(0, RAIL_Y + 0.030, 0.008);
    g.add(shaft);
    const saddle = this._box(0.052, 0.014, 0.080, this._metal(0x2b3238, 0.6, 0.4));
    saddle.position.set(0, 0.007, -0.028);
    g.add(saddle);
    const plate = this._box(0.030, 0.014, 0.002, this._plastic(0x2a3641, 0.8));
    plate.position.set(0, RAIL_Y + 0.030, -0.091);
    g.add(plate);
    this.motorBody = body;
  }

  // ═══════════════════════════════════════ ④ 同步带（闭环 + 两端带轮）
  _buildBelt() {
    const beltMat = this._plastic(0x14191d, 0.82, 0.10);
    const pulleyMat = this._metal(0xb9c4ce, 0.28, 0.9);
    const beltY = RAIL_Y + 0.014;         // 带子中心（略高于导轨顶面）
    const beltZ = -0.008;                 // 带子在导轨顶面浅槽里

    // 带轮（两端，φ44）
    this.pulleys = [];
    for (const px of [PULLEY_L, PULLEY_R]) {
      const p = this._cyl(PULLEY_R_RAD, 0.012, pulleyMat, 'z', 27);
      p.position.set(px, beltY, beltZ);
      this.scene.add(p);
      // 轮辐：跟着带轮一起转，看得出电机在转
      const spoke = this._box(PULLEY_R_RAD * 1.7, 0.0035, 0.0028, this._metal(0x6b767f, 0.4, 0.7));
      spoke.position.set(px, beltY, beltZ - 0.0075);
      this.scene.add(spoke);
      this.pulleys.push({ mesh: p, spoke, x: px });
    }

    // 上下两条带子
    const bLen = PULLEY_R - PULLEY_L;
    const up = this._box(bLen, 0.0055, 0.010, beltMat);
    up.position.set((PULLEY_L + PULLEY_R) / 2, beltY + PULLEY_R_RAD, beltZ);
    this.scene.add(up);
    const dn = this._box(bLen, 0.0055, 0.010, beltMat);
    dn.position.set((PULLEY_L + PULLEY_R) / 2, beltY - PULLEY_R_RAD, beltZ);
    this.scene.add(dn);

    // 带子上的横向齿纹（走起来才有"带子在动"的感觉）
    this.beltTicks = [];
    const tickMat = this._plastic(0x1d262e, 0.88, 0.08);
    const NT = 46;
    for (let i = 0; i < NT; i++) {
      const t = this._box(0.0035, 0.0060, 0.0104, tickMat);
      t.position.set(PULLEY_L + (i + 0.5) * bLen / NT, beltY + PULLEY_R_RAD, beltZ);
      this.scene.add(t);
      this.beltTicks.push(t);
    }
    this.beltGeo = { bLen, beltY: beltY + PULLEY_R_RAD, beltZ };
  }

  // ═══════════════════════════════════════ ⑤ 小车（固定在带上）
  _buildCarriage() {
    const g = new THREE.Group();
    g.position.set(INSTR.x0, 0, 0);
    this.scene.add(g);
    this.carriage = g;

    const black = this._metal(0x1d2328, 0.48, 0.55);
    const alu = this._metal(0xaab6c0, 0.30, 0.9);
    const beltY = this.beltGeo.beltY;

    // 滑块（骑在导轨顶面的槽上）
    const block = this._box(0.084, 0.026, 0.036, black);
    block.position.set(0, RAIL_Y + 0.013, 0);
    g.add(block);
    this._edges(block, 0x05080a, 0.5);
    // 带夹（把滑块压在带子上）
    const clip = this._box(0.030, 0.012, 0.020, black);
    clip.position.set(0, beltY + 0.006, -0.010);
    g.add(clip);

    // 立柱 + 竖直反射挡板
    const post = this._box(0.020, 0.090, 0.020, alu);
    post.position.set(-0.012, RAIL_Y + 0.072, 0);
    g.add(post);
    this._edges(post, 0x2c3841, 0.35);

    const plateMat = this._metal(0xe8edf1, 0.30, 0.35);
    const plate = this._box(0.006, 0.082, 0.088, plateMat);   // 竖直，法线沿 +x
    plate.position.set(0.020, RAIL_Y + 0.088, 0);
    g.add(plate);
    this._edges(plate, 0x7d8a94, 0.45);
    const rib = this._box(0.008, 0.012, 0.070, alu);
    rib.position.set(0.006, RAIL_Y + 0.132, 0);
    g.add(rib);
    this.plateMesh = plate;

    // ★ 5.0 cm 挡光片：从滑块后侧面伸出，穿过三个光电门的缺口
    const vane = this._box(VANE_LEN, 0.020, 0.0018, this._plastic(0x0e1216, 0.85));
    vane.position.set(0, RAIL_Y + 0.100, VANE_Z);
    g.add(vane);
    const vaneArm = this._box(0.008, 0.008, Math.abs(VANE_Z) - 0.014, black);
    vaneArm.position.set(0, RAIL_Y + 0.112, (VANE_Z - 0.018) / 2);
    g.add(vaneArm);
    this.vaneMesh = vane;
    for (const dx of [-VANE_LEN / 2 + 0.004, VANE_LEN / 2 - 0.004]) {
      const mk = this._box(0.004, 0.021, 0.0022, this._plastic(0x3d8fbf, 0.6, 0.1));
      mk.position.set(dx, RAIL_Y + 0.100, VANE_Z);
      g.add(mk);
    }
  }

  // ═══════════════════════════════════════ ⑥ 三个光电门（导轨后侧面）
  _buildGates() {
    this.gateLampMats = [];
    this.gateGroups = [];
    const specs = [
      { x: INSTR.gateL, kind: 'limit', label: '左限位' },
      { x: INSTR.gate, kind: 'speed', label: '测速' },
      { x: INSTR.gateR, kind: 'limit', label: '右限位' },
    ];
    for (const sp of specs) {
      const g = new THREE.Group();
      g.position.set(sp.x, 0, VANE_Z);
      this.scene.add(g);
      this.gateGroups.push(g);

      const black = this._metal(0x15191d, 0.5, 0.5);
      // 底座（抱在导轨后侧面）
      // 抱箍式底座：从 U 形头一直连到导轨后侧面，看不到"悬空的腿"
      const base = this._box(0.036, 0.020, 0.052, this._metal(0x2a3138, 0.55, 0.5));
      base.position.set(0, RAIL_Y + 0.010, 0.024);
      g.add(base);
      const band = this._box(0.040, 0.030, 0.008, this._metal(0x3a4249, 0.5, 0.6));
      band.position.set(0, RAIL_Y - 0.004, 0.0035);
      g.add(band);
      // U 形头（两臂在 x 方向分开，挡光片从中间穿过）
      for (const dx of [-0.016, 0.016]) {
        const leg = this._box(0.011, 0.064, 0.013, black);
        leg.position.set(dx, RAIL_Y + 0.038, 0);
        g.add(leg);
        this._edges(leg, 0x05080a, 0.55);
      }
      const bridge = this._box(0.043, 0.012, 0.013, black);
      bridge.position.set(0, RAIL_Y + 0.012, 0);
      g.add(bridge);
      const cap = this._box(0.043, 0.010, 0.013, black);
      cap.position.set(0, RAIL_Y + 0.072, 0);
      g.add(cap);

      // 一侧发光、一侧受光
      const lampMat = new THREE.MeshStandardMaterial({
        color: sp.kind === 'speed' ? 0x0a4a2a : 0x4a1010,
        emissive: sp.kind === 'speed' ? 0x53ffc4 : 0xff5a52,
        emissiveIntensity: 0.9, roughness: 0.5, metalness: 0.1,
      });
      this.gateLampMats.push(lampMat);
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.0034, 10, 8), lampMat);
      lamp.position.set(-0.0105, RAIL_Y + 0.050, 0);
      g.add(lamp);
      const recv = this._box(0.0034, 0.006, 0.006, this._plastic(0x142a5c, 0.5, 0.2));
      recv.position.set(0.0105, RAIL_Y + 0.050, 0);
      g.add(recv);

      const cable = this._cyl(0.0024, 0.045, this._plastic(0x0d1114, 0.85), 'z', 8);
      cable.position.set(0.014, RAIL_Y + 0.020, 0.032);
      g.add(cable);
    }
  }

  // ═══════════════════════════════════════ ⑦ 超声换能器（右端，与导轨同轴）
  _buildHead() {
    const g = new THREE.Group();
    // 轴线沿 −x（指向小车）：圆柱默认沿 +y，绕 z 转 −90° 后朝 −x
    g.position.set(HEAD_X, HEAD_Y, 0);
    g.rotation.z = -Math.PI / 2;
    this.scene.add(g);
    this.headGroup = g;

    const shell = this._metal(0x2b3238, 0.5, 0.55);
    const metal = this._metal(0xc3ccd4, 0.28, 0.9);
    const body = this._cyl(0.022, 0.052, shell, 'y', 26);
    body.position.y = 0.012;
    g.add(body);
    this._edges(body, 0x05080a, 0.4);
    // 前端喇叭口（朝 −x）
    const horn = this._cyl(0.026, 0.014, metal, 'y', 26, 0.020);
    horn.position.y = -0.020;
    g.add(horn);
    const face = this._cyl(0.021, 0.004, this._plastic(0x0d1114, 0.3, 0.2), 'y', 26);
    face.position.y = -0.028;
    g.add(face);
    // 呼吸灯环
    this.headLampMat = new THREE.MeshStandardMaterial({
      color: 0x155a7a, emissive: 0x35d6ff, emissiveIntensity: 0.0, roughness: 0.4, metalness: 0.2,
    });
    const lamp = new THREE.Mesh(new THREE.TorusGeometry(0.0238, 0.0022, 8, 30), this.headLampMat);
    lamp.rotation.x = Math.PI / 2;
    lamp.position.y = -0.027;
    g.add(lamp);
    const cable = this._cyl(0.004, 0.10, this._plastic(0x101418, 0.85), 'y', 8);
    cable.position.y = 0.080;
    g.add(cable);

    // ★ 支架：台面上的立柱 + 两根斜臂夹住换能器后端（原来只有横臂，够不到 −x 方向，
    //   换能器看起来就"飘"在导轨上）。
    const stem = this._metal(0x3d454c, 0.5, 0.6);
    const postX = HEAD_X + 0.075, postZ = -0.085;
    const post = this._box(0.028, 0.150, 0.028, stem);
    post.position.set(postX, 0.075, postZ);
    this.scene.add(post);
    this._edges(post, 0x05080a, 0.5);
    const foot = this._box(0.066, 0.014, 0.066, this._metal(0x2b3238, 0.6, 0.45));
    foot.position.set(postX, 0.007, postZ);
    this.scene.add(foot);
    // 斜臂：柱顶 → 换能器后端两侧（两点连线，别用欧拉角凑）
    for (const dz of [-0.014, 0.014]) {
      const a = new THREE.Vector3(postX, 0.148, postZ);
      const b = new THREE.Vector3(HEAD_X + 0.030, HEAD_Y - 0.004, dz);
      this.scene.add(this._strut(a, b, 0.006, 0.006, stem, 10));
    }
    // 抱箍（套在换能器壳体上）
    const clamp = new THREE.Mesh(new THREE.TorusGeometry(0.0235, 0.0035, 8, 24), stem);
    clamp.rotation.y = Math.PI / 2;
    clamp.position.set(HEAD_X + 0.030, HEAD_Y, 0);
    this.scene.add(clamp);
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
      foot.position.set(sx * (BOX_W / 2 - 0.022), 0.004, sz * (BOX_D / 2 - 0.022));
      g.add(foot);
    }

    const face = this._box(BOX_W - 0.014, BOX_H - 0.020, 0.004, this._plastic(0xe9eef2, 0.7, 0.03));
    face.position.set(0, BOX_H / 2, BOX_D / 2 + 0.001);
    g.add(face);

    // LCD（菜单 + 参数）
    const screenW = 0.130, screenH = 0.076;
    const bezel = this._box(screenW + 0.016, screenH + 0.016, 0.004, this._plastic(0x232a30, 0.55, 0.15));
    bezel.position.set(0, BOX_H - 0.040, BOX_D / 2 + 0.004);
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
    screen.position.set(0, BOX_H - 0.040, BOX_D / 2 + 0.0064);
    g.add(screen);
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x8fb4c8, transparent: true, opacity: 0.10, roughness: 0.06, metalness: 0.2, depthWrite: false,
    });
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(screenW, screenH), glassMat);
    glass.position.set(0, BOX_H - 0.040, BOX_D / 2 + 0.0070);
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
      new THREE.PlaneGeometry(0.128, 0.0100),
      new THREE.MeshBasicMaterial({ map: labelTex, transparent: true })
    );
    label.position.set(0, BOX_H - 0.0075, BOX_D / 2 + 0.0038);
    g.add(label);

    // 键区：蓝色方向键簇 + OK
    const keyBlue = this._plastic(0x1f6fb2, 0.5, 0.15);
    const keyDark = this._plastic(0x2a3238, 0.55, 0.15);
    const keyGrp = new THREE.Group();
    keyGrp.position.set(0, 0.044, BOX_D / 2 + 0.005);
    g.add(keyGrp);
    const pad = 0.0215;
    for (const [kx, ky, name] of [[0, pad, 'up'], [0, -pad, 'down'], [-pad, 0, 'left'], [pad, 0, 'right']]) {
      const k = this._cyl(0.0082, 0.006, keyBlue, 'z', 18);
      k.position.set(kx, ky, 0);
      keyGrp.add(k);
      const arrow = this._box(0.0072, 0.0021, 0.0016, this._plastic(0x0e2233, 0.6));
      if (name === 'up' || name === 'down') arrow.rotation.z = Math.PI / 2;
      arrow.position.set(kx, ky, 0.0034);
      keyGrp.add(arrow);
    }
    const ok = this._cyl(0.0100, 0.0065, this._plastic(0x14405f, 0.45, 0.2), 'z', 20);
    ok.position.set(0, 0, 0);
    keyGrp.add(ok);

    for (const sx of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const k = this._cyl(0.0052, 0.005, keyDark, 'z', 14);
        k.position.set(sx * 0.068, 0.012 - i * 0.018, -0.0005);
        keyGrp.add(k);
      }
    }
    // 底部两只旋钮（转速 / 温度）
    for (let i = 0; i < 2; i++) {
      const kx = -0.045 + i * 0.050;
      const knob = this._cyl(0.0102, 0.010, this._plastic(0x9fc6de, 0.45, 0.15), 'z', 20);
      knob.position.set(kx, 0.013, BOX_D / 2 + 0.006);
      g.add(knob);
      const ptr = this._box(0.0016, 0.0082, 0.0014, this._plastic(0x1d2830, 0.6));
      ptr.position.set(kx, 0.017, BOX_D / 2 + 0.0112);
      g.add(ptr);
    }
    const pwr = this._box(0.020, 0.012, 0.006, this._plastic(0x2a3238, 0.6));
    pwr.position.set(0.078, 0.013, BOX_D / 2 + 0.005);
    g.add(pwr);

    const cableMat = this._plastic(0x0f1317, 0.85);
    for (let i = 0; i < 3; i++) {
      const c = this._cyl(0.0034, 0.070, cableMat, 'z', 8);
      c.position.set(-0.06 + i * 0.055, 0.030, -BOX_D / 2 - 0.028);
      g.add(c);
    }
    this._paintScreen();
  }

  // ═══════════════════════════════════════ ⑨ 蓝色机箱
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
    const h = new THREE.Mesh(new THREE.TorusGeometry(0.026, 0.0042, 8, 20, Math.PI), handleMat);
    h.rotation.y = Math.PI / 2;
    h.rotation.z = Math.PI / 2;
    h.position.set(BIG_W / 2 + 0.002, BIG_H * 0.62, 0);
    g.add(h);
  }

  // ═══════════════════════════════════════ ⑩ 声束示意
  _buildBeam() {
    const mat = new THREE.LineDashedMaterial({
      color: 0x35d6ff, dashSize: 0.014, gapSize: 0.009, transparent: true, opacity: 0.85,
    });
    const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, 1)]);
    const line = new THREE.Line(geo, mat);
    line.frustumCulled = false;
    this.scene.add(line);
    this.beamLine = line;
    this.beamMat = mat;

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

    // 小车固定在带子上：车一动，齿纹跟着平移、带轮跟着转
    if (this.carriage) this.carriage.position.set(x, 0, 0);
    if (this.beltTicks) {
      const dx = x - INSTR.x0;
      const { bLen } = this.beltGeo;
      const spacing = bLen / this.beltTicks.length;
      for (let i = 0; i < this.beltTicks.length; i++) {
        const rel = ((i + 0.5) * spacing - dx) % bLen;
        this.beltTicks[i].position.x = PULLEY_L + ((rel % bLen) + bLen) % bLen;
      }
      const ang = dx / PULLEY_R_RAD;
      for (const p of this.pulleys) {
        p.mesh.rotation.z = ang;
        p.spoke.rotation.z = ang;
      }
    }

    // 换能器呼吸灯
    if (this.headLampMat) {
      const on = this.state.running;
      this.headLampMat.emissiveIntensity = on ? 0.5 + Math.min(1.4, this.state.df / 160) : 0.10;
    }
    // 测速光电门的灯：挡光片正在里面时变亮
    if (this.gateLampMats && this.gateLampMats[1]) {
      this.gateLampMats[1].emissiveIntensity = this.state.atGate ? 2.6 : 0.9;
    }

    this._updateBeam();
  }

  /** 声束：换能器 → 挡板（沿导轨轴线） */
  _updateBeam() {
    if (!this.beamLine) return;
    const pos = new THREE.Vector3(HEAD_X, HEAD_Y, 0);
    const px = this.carriage ? this.carriage.position.x : this.state.x;
    const target = new THREE.Vector3(px + 0.024, RAIL_Y + 0.088, 0);
    const g = this.beamLine.geometry;
    g.setFromPoints([pos, target]);
    g.attributes.position.needsUpdate = true;
    this.beamLine.computeLineDistances();
    this.beamDot.position.copy(target);
    this.beamDot.lookAt(pos);

    const show = this.state.view === 'beam' || this.state.view === 'iso';
    this.beamMat.opacity = show ? 0.8 : 0.0;
    this.beamDot.visible = show;
  }

  // ═══════════════════════════════════════ 视角
  setView(name) {
    const V = {
      iso: { p: [0.691, 0.9, 1.134], t: [0.745, 0.05, -0.019] },
      rail: { p: [0.616, 0.6, 0.657], t: [0.745, 0.05, -0.019] },
      car: { p: [1.1, 0.42, 0.3], t: [0.919, 0.121, -0.065] },
      gate: { p: [0.92, 0.38, 0.22], t: [0.735, 0.081, -0.049] },
      head: { p: [1.68, 0.42, -0.02], t: [1.525, 0.107, -0.198] },
      console: { p: [0.56, 0.38, 0.02], t: [0.464, 0.088, -0.198] },
      beam: { p: [0.616, 0.77, 0.657], t: [0.745, 0.05, -0.019] },
      top: { p: [0.699, 1.07, 0.428], t: [0.745, 0.05, -0.019] },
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
