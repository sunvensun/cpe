/**
 * 多普勒效应的研究与应用 —— 三维装置（COC-DPL-F 反射式多普勒超声综合实验仪）
 *
 * 结构按实验室实拍照片复刻：
 *   ① 三根铝型材导轨（截面 30×30，长 1.42 m），前后各一根滑轨、最前一根是装饰导轨
 *   ② 两端**黑色铸铁端座**（三角斜面 + 后仰的立板），各带一个红色锁紧扳手；
 *      两端立板顶各装一只**端限位光电开关**（黑色方块、正面上两只圆形指示孔）
 *   ③ 左端座内侧：**电机**（黑色圆柱 + 减速箱 + 联轴器 → 丝杠/同步带），牵引小车
 *   ④ **小车**：铝型材滑块 + 竖直挡板，正面固定一块**白色铝板反射面**（正对换能器）
 *   ⑤ 右侧导轨上：**光电门**（黑色 U 形，跨在导轨上，挡光片从缺口里穿过）
 *   ⑥ 后方台面：**蓝色机箱**（左右散热孔是四条波纹 + 侧面把手）
 *   ⑦ 中部：**白色主机**，正面一块 LCD（菜单/参数/测量结果）+ 蓝色方向键（↑↓←→ / OK）
 *      + 一排四个蓝色旋钮 + 底部电源/复位键
 *   ⑧ 导轨末端（超声头一侧）：**超声换能器**（圆柱形，斜对着小车，高度 95 mm）
 *
 *   ★ 尺度 1:1（1 单位 = 1 m）。导轨 1.20 m，车 0.12 → 1.14，换能器在 x = 1.20。
 *   ★ 导轨允许摆歪 ±6°（`tilt`）：歪了以后声束与运动方向夹角变大，径向分量变小。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { INSTR, geom, deg } from '../core/doppler.js';
import { theme } from '../ui/theme.js';

const D2R = Math.PI / 180;
/** 整台仪器在台面上的斜放角（rad）：让 1.2 m 导轨在画面里斜穿而过 */
const BENCH_YAW = 22 * D2R;
/** 导轨中点 x（斜放时绕它转） */
const RAIL_CX = 0.60;

// ══════════════ 关键尺寸（米）
const TRACK = INSTR.track;              // 1.20 导轨有效长度
const RAIL_Y = 0.043;                   // 导轨顶面高度
// ★ 导轨是一根**宽体型材**（像照片里那样：一根亮银色导轨，前后各一条 T 型滑槽，
//   中间一条浅槽）。早先做成"三根细型材并排"，从任何角度看都像一排白色木条，
//   既不像照片、也看不出小车是在"跑一条轨道"。
const RAIL_W = 0.088;                   // 型材宽度（沿 z）
const RAIL_H = 0.050;                   // 型材高度
const SLOT_Z = 0.030;                   // 两条滑槽的 z（±）
const SLOT_W = 0.013;                   // 滑槽宽度
const VANE_Z = -0.060;                   // 挡光片所在 z（导轨后侧，光电门缺口处）
const RAIL_X0 = -0.10, RAIL_X1 = 1.30;   // 导轨横跨 x（两端伸进端座）
const TABLE_Y = 0;                       // 台面

// 端座（铸铁）
const END_W = 0.105, END_H = 0.108, END_D = 0.128;

// 主机
const BOX_X = 0.60, BOX_Z = -0.235, BOX_W = 0.235, BOX_D = 0.130, BOX_H = 0.170;

// 蓝色机箱
const BIG_X = 0.115, BIG_Z = -0.235, BIG_W = 0.300, BIG_H = 0.215, BIG_D = 0.130;

// 换能器
const HEAD_X = INSTR.track + 0.030;     // 1.230
const HEAD_Y = INSTR.hHead + RAIL_Y + 0.010;
const HEAD_Z = INSTR.dHead;   // +0.055：偏到导轨 +z 一侧，声束斜指光电门

export class DopplerBench {
  constructor(canvas) {
    this.canvas = canvas;
    this.time = 0;
    this.state = {
      x: INSTR.x0,          // 小车挡光片位置（m）
      tilt: 0,              // 导轨歪斜（rad，+ 表示远端偏向 +z）
      dir: 'near',          // 本次运行方向：near 朝换能器 / far 朝电机
      running: false,
      pct: 40,
      df: 0,                // 当前频差（Hz，用来点亮换能器呼吸灯）
      view: 'iso',
    };
    this._initRenderer();
    this._initScene();
    this._buildTable();
    this._buildRails();
    this._buildEndPosts();
    this._buildMotor();
    this._buildCarriage();
    this._buildGate();
    this._buildHead();
    this._buildConsole();
    this._buildBlueBox();
    this._buildBeam();
    this._applyYaw();          // ★ 必须在全部零件建好之后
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
    // ★ 38° 竖视场 + 俯 40° 的机位：整条 1.2 m 导轨要落在画面里，
    //   太低会被桌面挡、太正会被主机挡 —— 俯视 40° 同时看得到导轨顶面与主机面板
    this.camera = new THREE.PerspectiveCamera(38, w / h, 0.01, 60);
    this.camera.position.set(0.00, 0.62, 0.70);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 0.25;
    this.controls.maxDistance = 5;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(0.62, 0.050, -0.05);

    this._makeEnv();

    const S = theme.scene;
    this.hemi = new THREE.HemisphereLight(0xbfd8e8, 0x101820, S.hemi);
    this.scene.add(this.hemi);

    this.keyLight = new THREE.DirectionalLight(0xffffff, S.key);
    this.keyLight.position.set(1.0, 1.6, 1.1);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 0.3;
    this.keyLight.shadow.camera.far = 5;
    const d = 1.1;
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

  /**
   * 整台仪器绕自身中心转 BENCH_YAW（见常量注释）—— 场景里所有零件一起转，
   * 这样"世界坐标"保持简单，机位也能正对着看。
   */
  _applyYaw() {
    if (this._yawGroup) return;
    // ★ 枢轴就放在世界原点，**不要**再平移子件：`railGroup` 自己在构建时已经
    //   设过 position(-RAIL_X0)，再给每个 child 减一次 cx 会把导轨推出画面
    //   （第二版就是"导轨飞了、主机留在原地"）。
    const g = new THREE.Group();
    g.position.set(0, 0, 0);
    this.scene.add(g);
    for (const child of [...this.scene.children]) {
      if (child === g || child.isLight) continue;
      if (child === this.floor || child === this.grid) continue;
      g.add(child);          // add 会保留世界变换，不会跳位
    }
    g.position.set(RAIL_CX, 0, 0);
    for (const child of g.children) child.position.x -= RAIL_CX;
    g.rotation.y = BENCH_YAW;
    this._yawGroup = g;
  }

  /** 环境贴图：纯金属（铝型材、扳手）没有 envMap 会反成一片黑 */
  _makeEnv() {
    const cv = document.createElement('canvas');
    cv.width = 128; cv.height = 256;
    const c = cv.getContext('2d');
    const light = theme.name === 'light';
    const g = c.createLinearGradient(0, 0, 0, 256);
    if (light) {
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.40, '#eef4f8');
      g.addColorStop(0.48, '#ffffff');
      g.addColorStop(0.55, '#d3dde4');
      g.addColorStop(0.70, '#a8b5bf');
      g.addColorStop(1, '#8b98a3');
    } else {
      g.addColorStop(0, '#dceaf5');
      g.addColorStop(0.38, '#93a6b5');
      g.addColorStop(0.47, '#eef6fb');
      g.addColorStop(0.53, '#bccbd6');
      g.addColorStop(0.64, '#586674');
      g.addColorStop(1, '#28323b');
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
    // ★ 浅色主题按基色明度分流：深色件 ×2.6 提亮、浅色件 ×0.62 压暗，
    //   否则白色主机、银白铝型材在白底上直接消失。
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
  /** 两点之间摆一根圆柱（斜腿、连杆、声束示意都用它） */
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
    // ★ 台面用**不透明**材质：早先写成 transparent + 薄板，从低机位看过去整块桌面把
    //   导轨挡成一片灰、只能透过它隐约看见型材轮廓（第一版截图就是这样）。
    const tableMat = this._plastic(theme.scene.table, 0.86, 0.04);
    this.tableMat = tableMat;
    const top = this._box(1.92, 0.026, 0.72, tableMat);
    top.position.set(0.58, -0.013, -0.10);
    this.scene.add(top);
    // 桌面前沿的封边（浅一档，看出厚度）
    const band = this._box(1.92, 0.012, 0.006, this._metal(0x3d474f, 0.6, 0.4));
    band.position.set(0.58, -0.006, 0.256);
    this.scene.add(band);
    // 桌腿（四角，缩进一点）
    const legMat = this._metal(0x4a545c, 0.55, 0.5);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const leg = this._box(0.034, 0.72, 0.034, legMat);
      leg.position.set(0.58 + sx * 0.80, -0.39, -0.10 + sz * 0.27);
      this.scene.add(leg);
    }
  }

  // ═══════════════════════════════════════ ① 导轨
  _buildRails() {
    const alu = this._metal(0x9fabb6, 0.30, 0.88);
    // ★ 型材零件是按**世界坐标**（x≈0.6）加进这组的，所以整组必须先平移到
    //   左端（RAIL_X0）再绕原点转 —— 否则 rotation 一给，整条导轨绕着世界原点
    //   扫出去 3 cm，2.6° 的偏差直接把导轨甩到画面外面（第一版就是这么"消失"的）。
    this.railGroup = new THREE.Group();
    this.railGroup.position.set(-RAIL_X0, 0, 0);
    this.scene.add(this.railGroup);

    const len = RAIL_X1 - RAIL_X0;
    const cx = (RAIL_X0 + RAIL_X1) / 2;

    // 主型材：一根整块 —— 顶面、两条侧面、底面各一块，中间一条浅槽
    const body = this._box(len, RAIL_H, RAIL_W, alu);
    body.position.set(cx, RAIL_Y - RAIL_H / 2, 0);
    this.railGroup.add(body);
    this._edges(body, 0x2c3841, 0.4);

    // 顶面：前后两条 T 型滑槽（槽里一道黑缝，滑块骑在这两条槽上）
    for (const sz of [-1, 1]) {
      const groove = this._box(len - 0.004, 0.0075, SLOT_W, this._plastic(0x141c23, 0.9));
      groove.position.set(cx, RAIL_Y - 0.0038, sz * SLOT_Z);
      this.railGroup.add(groove);
      // 槽口两侧的亮棱（型材的折边，照片里是细白线）
      for (const dz of [-1, 1]) {
        const lip = this._box(len - 0.004, 0.0022, 0.0016, this._metal(0xd9e2ea, 0.22, 0.9));
        lip.position.set(cx, RAIL_Y + 0.0002, sz * SLOT_Z + dz * (SLOT_W / 2 + 0.0011));
        this.railGroup.add(lip);
      }
    }
    // 中间浅槽（装饰，也是照片里导轨正中那条暗线）
    const midSlot = this._box(len - 0.004, 0.0022, 0.007, this._plastic(0x1b242c, 0.9));
    midSlot.position.set(cx, RAIL_Y + 0.0003, 0);
    this.railGroup.add(midSlot);

    // 两侧面：各一道纵向凹槽（型材侧面的 T 槽，增加"金属型材"的层次）
    for (const dz of [-1, 1]) {
      const sideSlot = this._box(len - 0.004, 0.010, 0.0022, this._plastic(0x1b242c, 0.88));
      sideSlot.position.set(cx, RAIL_Y - RAIL_H * 0.52, dz * (RAIL_W / 2 + 0.0003));
      this.railGroup.add(sideSlot);
    }

    // 前侧面：一条细暗缝（照片里导轨前脸也是型材的侧槽，不是白条）
    const faceSlot = this._box(TRACK, 0.004, 0.0018, this._plastic(0x1b242c, 0.88));
    faceSlot.position.set(TRACK / 2, RAIL_Y - 0.030, RAIL_W / 2 + 0.0002);
    this.railGroup.add(faceSlot);
  }

  // ═══════════════════════════════════════ ② 两端铸铁端座
  _buildEndPosts() {
    const iron = this._plastic(0x191d21, 0.62, 0.35);
    const ironTop = this._metal(0x2a3138, 0.5, 0.55);
    const red = this._plastic(0xc0392b, 0.45, 0.15);

    /** 一只端座：三角斜面座 + 后仰立板 + 红色扳手 + 限位光电开关 */
    const make = (x, faceSign) => {
      const g = new THREE.Group();
      g.position.set(x, 0, 0);

      // 底板
      const base = this._box(END_W + 0.02, 0.016, END_D, iron);
      base.position.set(0, 0.008, 0);
      g.add(base);
      this._edges(base, 0x05080a, 0.6);

      // 三角斜块（用 ExtrudeGeometry 拉一个直角三角）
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

      // 顶面小台（导轨压在它上面）
      const shelf = this._box(END_W, 0.010, END_D - 0.006, ironTop);
      shelf.position.set(0, 0.016 + END_H - 0.016, 0);
      g.add(shelf);

      // 后仰立板（限位开关装在上面）
      const pillar = this._box(0.024, 0.112, 0.028, iron);
      pillar.position.set(faceSign * 0.026, 0.016 + 0.056, -END_D / 2 + 0.024);
      g.add(pillar);
      this._edges(pillar, 0x05080a, 0.5);

      // 立板正面：**限位传感头**（黑色小盒，正面两只圆孔 —— 实拍照片两端都有）
      const sensor = this._box(0.024, 0.038, 0.016, this._plastic(0x101417, 0.55, 0.2));
      sensor.position.set(faceSign * 0.026, 0.016 + 0.124, -END_D / 2 + 0.030);
      g.add(sensor);
      for (const dx of [-0.0055, 0.0055]) {
        const eye = this._cyl(0.004, 0.0022, this._plastic(0x05080a, 0.35), 'z', 14);
        eye.position.set(faceSign * 0.026 + dx, 0.016 + 0.128, -END_D / 2 + 0.0385);
        g.add(eye);
      }
      // 传感器顶部出线
      const wire = this._cyl(0.0021, 0.045, this._plastic(0x0d1114, 0.8), 'y', 8);
      wire.position.set(faceSign * 0.026, 0.016 + 0.165, -END_D / 2 + 0.022);
      g.add(wire);

      // 红色锁紧扳手（立在端座前侧的斜面上）
      const lever = new THREE.Group();
      const arm = this._box(0.012, 0.046, 0.010, red);
      arm.position.y = 0.021;
      lever.add(arm);
      const knob = this._cyl(0.009, 0.016, red, 'x', 16);
      knob.position.set(0, 0.046, 0);
      lever.add(knob);
      lever.position.set(-faceSign * 0.028, 0.020 + 0.060, END_D / 2 - 0.020);
      lever.rotation.z = -faceSign * 0.30;
      g.add(lever);

      this.scene.add(g);
      return g;
    };

    this.postLeft = make(RAIL_X0 + 0.012, 1);
    this.postRight = make(RAIL_X1 - 0.012, -1);
  }

  // ═══════════════════════════════════════ ③ 电机（左端座内侧）
  _buildMotor() {
    const g = new THREE.Group();
    g.position.set(RAIL_X0 + 0.120, 0, -0.118);   // 放在导轨后侧的台面上（不占导轨）
    this.scene.add(g);

    const black = this._metal(0x1b2025, 0.44, 0.6);
    const steel = this._metal(0x8d99a3, 0.32, 0.9);
    // 电机机身（卧式圆柱，轴沿 x）
    const body = this._cyl(0.031, 0.086, black, 'x', 26);
    body.position.set(0, RAIL_Y + 0.034, 0);
    g.add(body);
    this._edges(body, 0x05080a, 0.45);
    // 后端散热罩
    const cap = this._cyl(0.029, 0.014, this._metal(0x262d33, 0.55, 0.5), 'x', 20);
    cap.position.set(-0.050, RAIL_Y + 0.034, 0);
    g.add(cap);
    // 减速箱（方箱）
    const gear = this._box(0.042, 0.056, 0.052, black);
    gear.position.set(0.064, RAIL_Y + 0.034, 0);
    g.add(gear);
    this._edges(gear, 0x05080a, 0.45);
    // 出轴 + 联轴器
    const shaft = this._cyl(0.0055, 0.030, steel, 'x', 14);
    shaft.position.set(0.098, RAIL_Y + 0.034, 0);
    g.add(shaft);
    const coup = this._cyl(0.011, 0.016, this._metal(0xd8a548, 0.35, 0.9), 'x', 16);
    coup.position.set(0.118, RAIL_Y + 0.034, 0);
    g.add(coup);
    // 电机底座（托住圆筒的小鞍座）
    const saddle = this._box(0.070, 0.014, 0.050, this._metal(0x2b3238, 0.6, 0.4));
    saddle.position.set(0.006, RAIL_Y + 0.008, 0);
    g.add(saddle);

    // 同步带轮（电机侧）—— 沿导轨平行拉一根带子到右端
    const pulley = this._cyl(0.020, 0.010, steel, 'z', 22);
    pulley.position.set(0.118, RAIL_Y + 0.034, 0.018);
    g.add(pulley);
    // 带子：薄扁条，从电机侧拉到右端座
    const beltMat = this._plastic(0x14191d, 0.8, 0.1);
    const beltLen = (RAIL_X1 - 0.012) - (RAIL_X0 + 0.135 + 0.118);
    const belt = this._box(beltLen, 0.006, 0.0035, beltMat);
    belt.position.set((RAIL_X0 + 0.120 + 0.118 + RAIL_X1 - 0.012) / 2, RAIL_Y + 0.014, -0.118 + 0.010);
    this.scene.add(belt);

    // 电机电源线（弯到后方，别挡视线）
    const cableMat = this._plastic(0x101418, 0.85);
    const c1 = this._cyl(0.0035, 0.11, cableMat, 'z', 8);
    c1.position.set(-0.030, RAIL_Y + 0.010, -0.030);
    g.add(c1);
    this.motorBody = body;
  }

  // ═══════════════════════════════════════ ④ 小车（反射体）
  _buildCarriage() {
    const g = new THREE.Group();
    g.position.set(INSTR.x0, 0, 0);
    this.scene.add(g);
    this.carriage = g;

    const black = this._metal(0x1d2328, 0.48, 0.55);
    const alu = this._metal(0xaab6c0, 0.30, 0.9);

    // ★ 滑块：两块，分别骑在导轨顶面的两条 T 型滑槽上（照片里就是这种"双滑块"小车）
    for (const sz of [-1, 1]) {
      const block = this._box(0.070, 0.030, 0.034, black);
      block.position.set(0, RAIL_Y + 0.015, sz * SLOT_Z);
      g.add(block);
      this._edges(block, 0x05080a, 0.5);
      // 滑块侧面的压紧螺钉
      const set = this._cyl(0.0032, 0.012, this._metal(0x8f9aa3, 0.3), 'y', 8);
      set.position.set(0.020, RAIL_Y + 0.032, sz * SLOT_Z);
      g.add(set);
    }
    // 两块滑块之间的横梁（在小车身后，低于立柱）
    const beam = this._box(0.026, 0.012, 2 * SLOT_Z + 0.030, alu);
    beam.position.set(-0.016, RAIL_Y + 0.028, 0);
    g.add(beam);
    // 立柱（挡光片 + 铝板都装在这根立柱上），立在横梁正中
    const post = this._box(0.022, 0.118, 0.022, alu);
    post.position.set(0.002, RAIL_Y + 0.088, 0);
    g.add(post);
    this._edges(post, 0x2c3841, 0.35);
    // 立柱顶的小夹块（铝板用它压住）
    const jaw = this._box(0.030, 0.014, 0.030, black);
    jaw.position.set(0.006, RAIL_Y + 0.148, 0);
    g.add(jaw);

    // ★ 白色铝板反射面：正对换能器（+x），略向前倾 8°（实拍照片里就是这样）
    const plateMat = this._metal(0xe8edf1, 0.28, 0.42);
    const plate = this._box(0.006, 0.088, 0.078, plateMat);
    plate.position.set(0.032, RAIL_Y + 0.104, 0);
    plate.rotation.z = -8 * D2R;
    g.add(plate);
    this._edges(plate, 0x7d8a94, 0.5);
    // 铝板背后的加强筋
    const rib = this._box(0.010, 0.012, 0.064, alu);
    rib.position.set(0.014, RAIL_Y + 0.140, 0);
    g.add(rib);
    this.plateMesh = plate;

    // ★ 挡光片（黑色薄片，沿运动方向 12 mm）—— 从立柱侧面横伸出去，
    //   正好从光电门的 U 形缺口里穿过（缺口在 z = VANE_Z）
    const vane = this._box(INSTR.vane, 0.026, 0.0018, this._plastic(0x0e1216, 0.85));
    vane.position.set(-0.002, RAIL_Y + 0.120, VANE_Z);
    g.add(vane);
    // 挡光片支臂（立柱 → 挡光片）
    const vaneArm = this._box(0.010, 0.008, Math.abs(VANE_Z) - 0.010, black);
    vaneArm.position.set(-0.002, RAIL_Y + 0.134, (VANE_Z - 0.012) / 2);
    g.add(vaneArm);
    this.vaneMesh = vane;
  }

  // ═══════════════════════════════════════ ⑤ 光电门
  _buildGate() {
    const g = new THREE.Group();
    g.position.set(INSTR.gate, 0, VANE_Z);
    this.scene.add(g);

    const black = this._metal(0x15191d, 0.5, 0.5);
    // 底座：一个横向支臂，把 U 形头挂到挡光片所在的位置
    const arm = this._box(0.032, 0.016, 0.030, this._metal(0x2a3138, 0.55, 0.5));
    arm.position.set(0, RAIL_Y + 0.008, 0.012);
    g.add(arm);
    // U 形头：两臂在 x 方向分开，挡光片从中间穿过（开口朝上）
    for (const dx of [-0.016, 0.016]) {
      const leg = this._box(0.011, 0.070, 0.014, black);
      leg.position.set(dx, RAIL_Y + 0.040, 0);
      g.add(leg);
      this._edges(leg, 0x05080a, 0.55);
    }
    const bridge = this._box(0.043, 0.013, 0.014, black);
    bridge.position.set(0, RAIL_Y + 0.013, 0);
    g.add(bridge);
    // 两臂内侧的发光/受光窗（一小块深红 + 一小块深蓝，指示这是光电门）
    const led = this._box(0.0028, 0.006, 0.006, this._plastic(0x6a1414, 0.5, 0.2));
    led.position.set(-0.0105, RAIL_Y + 0.052, 0);
    g.add(led);
    this.gateLed = led;
    const ir = this._box(0.0028, 0.006, 0.006, this._plastic(0x142a5c, 0.5, 0.2));
    ir.position.set(0.0105, RAIL_Y + 0.052, 0);
    g.add(ir);
    // 顶部横梁（把两臂连起来，挡光片从横梁下方通过）
    const cap = this._box(0.043, 0.010, 0.014, black);
    cap.position.set(0, RAIL_Y + 0.078, 0);
    g.add(cap);
    // 出线
    const cable = this._cyl(0.0026, 0.055, this._plastic(0x0d1114, 0.85), 'z', 8);
    cable.position.set(0.016, RAIL_Y + 0.030, 0.030);
    g.add(cable);
  }

  // ═══════════════════════════════════════ ⑥ 超声换能器
  _buildHead() {
    const g = new THREE.Group();
    // 换能器装在导轨末端的立柱上，**斜对小车**：轴线指向光电门附近
    const target = new THREE.Vector3(INSTR.gate, RAIL_Y + 0.10, 0);
    const pos = new THREE.Vector3(HEAD_X, HEAD_Y, HEAD_Z);
    const dir = target.clone().sub(pos).normalize();

    g.position.copy(pos);
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
    this.scene.add(g);
    this.headGroup = g;

    const shell = this._metal(0x2b3238, 0.5, 0.55);
    const metal = this._metal(0xc3ccd4, 0.28, 0.9);
    // 壳体
    const body = this._cyl(0.024, 0.058, shell, 'z', 26);
    body.position.z = -0.020;
    g.add(body);
    this._edges(body, 0x05080a, 0.4);
    // 前端喇叭口（声窗）
    const horn = this._cyl(0.026, 0.012, metal, 'z', 26, 0.020);
    horn.position.z = 0.013;
    g.add(horn);
    // 声窗（深灰片）
    const face = this._cyl(0.021, 0.004, this._plastic(0x0d1114, 0.3, 0.2), 'z', 26);
    face.position.z = 0.020;
    g.add(face);
    // 呼吸灯：频差越大越亮（`update` 里改 emissiveIntensity）
    this.headLampMat = new THREE.MeshStandardMaterial({
      color: 0x155a7a, emissive: 0x35d6ff, emissiveIntensity: 0.0, roughness: 0.4, metalness: 0.2,
    });
    const lamp = new THREE.Mesh(new THREE.TorusGeometry(0.0235, 0.0022, 8, 30), this.headLampMat);
    lamp.position.z = 0.020;
    g.add(lamp);
    // 后端出线
    const cable = this._cyl(0.004, 0.10, this._plastic(0x101418, 0.85), 'y', 8);
    cable.position.set(0, -0.055, -0.030);
    g.add(cable);

    // 立柱 + 斜臂：换能器本身悬在导轨上方，靠一根后立柱挑着
    const stemMat = this._metal(0x3d454c, 0.5, 0.6);
    const post = this._box(0.026, HEAD_Y + 0.02, 0.026, stemMat);
    post.position.set(HEAD_X + 0.070, (HEAD_Y + 0.02) / 2, -0.150);
    this.scene.add(post);
    this._edges(post, 0x05080a, 0.5);
    // 柱脚（坐在台面上）
    const foot = this._box(0.070, 0.014, 0.070, this._metal(0x2b3238, 0.6, 0.45));
    foot.position.set(HEAD_X + 0.070, 0.007, -0.150);
    this.scene.add(foot);
    // 斜臂：柱顶 → 换能器后端（两点连线，别用欧拉角凑）
    const armA = new THREE.Vector3(HEAD_X + 0.070, HEAD_Y + 0.006, -0.150);
    const armB = new THREE.Vector3(HEAD_X, HEAD_Y, HEAD_Z - 0.032);
    this.scene.add(this._strut(armA, armB, 0.007, 0.007, stemMat, 10));
    // 抱箍
    const clamp = new THREE.Mesh(new THREE.TorusGeometry(0.026, 0.004, 8, 24), stemMat);
    clamp.position.copy(armB);
    clamp.quaternion.copy(g.quaternion);
    this.scene.add(clamp);
  }

  // ═══════════════════════════════════════ ⑦ 白色主机（控制台）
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
    // 顶盖（浅一档）
    const lid = this._box(BOX_W + 0.004, 0.008, BOX_D + 0.004, shellDark);
    lid.position.y = BOX_H + 0.003;
    g.add(lid);
    // 机脚
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const foot = this._cyl(0.010, 0.008, this._plastic(0x2a3138, 0.7), 'y', 12);
      foot.position.set(sx * (BOX_W / 2 - 0.022), 0.004, sz * (BOX_D / 2 - 0.022));
      g.add(foot);
    }

    // 前面板（略凹进）
    const face = this._box(BOX_W - 0.014, BOX_H - 0.020, 0.004, this._plastic(0xe9eef2, 0.7, 0.03));
    face.position.set(0, BOX_H / 2, BOX_D / 2 + 0.001);
    g.add(face);

    // ★ LCD：黑底 + Canvas 画菜单
    const screenW = 0.118, screenH = 0.064;
    const bezel = this._box(screenW + 0.016, screenH + 0.016, 0.004, this._plastic(0x232a30, 0.55, 0.15));
    bezel.position.set(0, BOX_H - 0.044, BOX_D / 2 + 0.004);
    g.add(bezel);
    const cv = document.createElement('canvas');
    cv.width = 384; cv.height = 208;
    this._screenCv = cv;
    this._screenTex = new THREE.CanvasTexture(cv);
    this._screenTex.colorSpace = THREE.SRGBColorSpace;
    this.screenMat = new THREE.MeshStandardMaterial({
      map: this._screenTex, emissiveMap: this._screenTex,
      emissive: 0xffffff, emissiveIntensity: 0.62,
      roughness: 0.35, metalness: 0.0,
    });
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(screenW, screenH), this.screenMat);
    screen.position.set(0, BOX_H - 0.044, BOX_D / 2 + 0.0064);
    g.add(screen);
    // 屏幕保护玻璃（薄薄一层，别用 transmission —— 会变灰白实心板）
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x8fb4c8, transparent: true, opacity: 0.10, roughness: 0.06, metalness: 0.2,
      depthWrite: false,
    });
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(screenW, screenH), glassMat);
    glass.position.set(0, BOX_H - 0.044, BOX_D / 2 + 0.0070);
    g.add(glass);

    // 屏上方的型号丝印（一行小字，用 CanvasTexture 画在一块薄片上）
    const labelCv = document.createElement('canvas');
    labelCv.width = 512; labelCv.height = 40;
    const lc = labelCv.getContext('2d');
    lc.fillStyle = '#eef2f5'; lc.fillRect(0, 0, 512, 40);
    lc.fillStyle = '#5b6873';
    lc.font = '700 20px "Segoe UI", sans-serif';
    lc.fillText('COC-DPL-F  反射式多普勒超声综合实验仪', 8, 27);
    const labelTex = new THREE.CanvasTexture(labelCv);
    labelTex.colorSpace = THREE.SRGBColorSpace;
    const label = new THREE.Mesh(
      new THREE.PlaneGeometry(0.132, 0.0103),
      new THREE.MeshBasicMaterial({ map: labelTex, transparent: true })
    );
    label.position.set(0, BOX_H - 0.0105, BOX_D / 2 + 0.0038);
    g.add(label);

    // ★ 键区：蓝色方向键簇（上/下/左/右 + 中间 OK）+ 左右两组小键
    const keyBlue = this._plastic(0x1f6fb2, 0.5, 0.15);
    const keyDark = this._plastic(0x2a3238, 0.55, 0.15);
    const keyGrp = new THREE.Group();
    keyGrp.position.set(0, 0.052, BOX_D / 2 + 0.005);
    g.add(keyGrp);
    // 十字排布（间隔 0.021）
    const pad = 0.0225;
    const keys = [
      [0, pad, 'up'], [0, -pad, 'down'], [-pad, 0, 'left'], [pad, 0, 'right'],
    ];
    this.keyMeshes = {};
    for (const [kx, ky, name] of keys) {
      const k = this._cyl(0.0085, 0.006, keyBlue, 'z', 18);
      k.position.set(kx, ky, 0);
      keyGrp.add(k);
      this.keyMeshes[name] = k;
      // 键上的箭头（黑色细三角，用扁盒子拼一下，太小的几何不必精致）
      const arrow = this._box(0.0075, 0.0022, 0.0016, this._plastic(0x0e2233, 0.6));
      if (name === 'up' || name === 'down') arrow.rotation.z = Math.PI / 2;
      arrow.position.set(kx, ky, 0.0034);
      keyGrp.add(arrow);
    }
    // 中间 OK 键（略大，深蓝）
    const ok = this._cyl(0.0105, 0.0065, this._plastic(0x14405f, 0.45, 0.2), 'z', 20);
    ok.position.set(0, 0, 0);
    keyGrp.add(ok);
    this.keyMeshes.ok = ok;

    // 两侧各三只小按键（左：菜单/返回/复位；右：↑↓/确认）
    for (const sx of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const k = this._cyl(0.0055, 0.005, keyDark, 'z', 14);
        k.position.set(sx * 0.070, 0.020 - i * 0.019, -0.0005);
        keyGrp.add(k);
      }
    }

    // ★ 底部一排旋钮（四个，浅蓝塑料旋钮 + 银色指针）
    for (let i = 0; i < 4; i++) {
      const kx = -0.072 + i * 0.048;
      const knob = this._cyl(0.0105, 0.010, this._plastic(0x9fc6de, 0.45, 0.15), 'z', 20);
      knob.position.set(kx, 0.014, BOX_D / 2 + 0.006);
      g.add(knob);
      const ptr = this._box(0.0016, 0.0085, 0.0014, this._plastic(0x1d2830, 0.6));
      ptr.position.set(kx, 0.018, BOX_D / 2 + 0.0115);
      g.add(ptr);
    }

    // 电源/复位键（左下角两只方键）
    const pwr = this._box(0.020, 0.012, 0.006, this._plastic(0x2a3238, 0.6));
    pwr.position.set(-0.088, 0.014, BOX_D / 2 + 0.005);
    g.add(pwr);

    // 后面板出线（超声头 / 光电门 / 电机 三根）
    const cableMat = this._plastic(0x0f1317, 0.85);
    for (let i = 0; i < 3; i++) {
      const c = this._cyl(0.0035, 0.075, cableMat, 'z', 8);
      c.position.set(-0.06 + i * 0.055, 0.030, -BOX_D / 2 - 0.030);
      g.add(c);
    }
    this._paintScreen();
  }

  // ═══════════════════════════════════════ ⑧ 蓝色机箱
  _buildBlueBox() {
    const g = new THREE.Group();
    g.position.set(BIG_X, 0, BIG_Z);
    this.scene.add(g);

    const blue = this._plastic(0x2f6fb0, 0.58, 0.10);
    const box = this._box(BIG_W, BIG_H, BIG_D, blue);
    box.position.y = BIG_H / 2;
    g.add(box);
    this._edges(box, 0x14314f, 0.55);

    // 顶盖
    const lid = this._box(BIG_W + 0.005, 0.010, BIG_D + 0.005, this._plastic(0x27619c, 0.6, 0.1));
    lid.position.y = BIG_H + 0.004;
    g.add(lid);

    // ★ 侧面散热孔：四条波纹，用 CanvasTexture 画（正面朝 +z 的那面也要）
    const cv = document.createElement('canvas');
    cv.width = 256; cv.height = 256;
    const c = cv.getContext('2d');
    c.fillStyle = '#2f6fb0';
    c.fillRect(0, 0, 256, 256);
    // 四道通风格栅
    for (let r = 0; r < 4; r++) {
      const y = 52 + r * 44;
      c.strokeStyle = '#1d4c7d';
      c.lineWidth = 7;
      c.beginPath();
      for (let x = 26; x <= 230; x += 2) {
        const yy = y + Math.sin((x - 26) / 14) * 5.5;
        if (x === 26) c.moveTo(x, yy); else c.lineTo(x, yy);
      }
      c.stroke();
      // 高光（格子之间的亮边）
      c.strokeStyle = 'rgba(160,205,240,0.35)';
      c.lineWidth = 1.6;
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
    // 贴在 +z 面（正对相机）
    const face = new THREE.Mesh(new THREE.PlaneGeometry(BIG_W - 0.02, BIG_H - 0.02), faceMat);
    face.position.set(0, BIG_H / 2, BIG_D / 2 + 0.0012);
    g.add(face);

    // 侧面把手（右侧）
    const handleMat = this._metal(0x9fb0bd, 0.35, 0.8);
    const h = new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.0042, 8, 20, Math.PI), handleMat);
    h.rotation.y = Math.PI / 2;
    h.rotation.z = Math.PI / 2;
    h.position.set(BIG_W / 2 + 0.002, BIG_H * 0.62, 0);
    g.add(h);
  }

  // ═══════════════════════════════════════ ⑨ 声束示意
  _buildBeam() {
    // 一道从换能器指向小车的虚线（只在"声束"视角显示）
    const mat = new THREE.LineDashedMaterial({
      color: 0x35d6ff, dashSize: 0.012, gapSize: 0.008, transparent: true, opacity: 0.85,
    });
    const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, 1)]);
    const line = new THREE.Line(geo, mat);
    line.frustumCulled = false;
    this.scene.add(line);
    this.beamLine = line;
    this.beamMat = mat;

    // 铝板上的"照射点"
    const dotMat = new THREE.MeshBasicMaterial({ color: 0x53ffc4, transparent: true, opacity: 0.9 });
    const dot = new THREE.Mesh(new THREE.RingGeometry(0.005, 0.008, 20), dotMat);
    this.scene.add(dot);
    this.beamDot = dot;
  }

  // ═══════════════════════════════════════ LCD 绘制
  /**
   * 屏幕内容由主控每帧/每次状态变化时通过 setScreen() 传入
   *   { mode: 'menu'|'set'|'ready'|'run'|'done', title, lines[], df, v, badge }
   */
  setScreen(info) {
    this.screenInfo = info;
    this._paintScreen();
  }

  _paintScreen() {
    const cv = this._screenCv;
    if (!cv) return;
    const c = cv.getContext('2d');
    const W = cv.width, H = cv.height;
    const light = theme.name === 'light';
    // 屏幕本身不跟主题（实物屏幕关灯也不会变白），只在浅色主题下把整体调亮一点点边缘
    c.fillStyle = '#0a1418';
    c.fillRect(0, 0, W, H);
    // 背景网格（暗纹）
    c.strokeStyle = 'rgba(53,214,255,0.055)';
    c.lineWidth = 1;
    for (let x = 0; x < W; x += 24) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke(); }
    for (let y = 0; y < H; y += 24) { c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke(); }

    const s = this.screenInfo || { mode: 'menu', title: '主菜单', lines: [] };
    // 标题栏
    c.fillStyle = 'rgba(53,214,255,0.13)';
    c.fillRect(0, 0, W, 34);
    c.fillStyle = '#7fe3ff';
    c.font = '600 19px "Segoe UI", "Microsoft YaHei", sans-serif';
    c.fillText(s.title || '', 12, 24);
    // 右上角的小标记（如 "频率 / 硬件")
    if (s.tag) {
      c.fillStyle = '#4a6b7b';
      c.font = '13px "JetBrains Mono", Consolas, monospace';
      c.textAlign = 'right';
      c.fillText(s.tag, W - 12, 23);
      c.textAlign = 'left';
    }

    // 内容：左边菜单 / 右边测量值
    const lines = s.lines || [];
    c.font = '600 17px "JetBrains Mono", Consolas, monospace';
    for (let i = 0; i < lines.length && i < 5; i++) {
      const y = 60 + i * 30;
      const ln = lines[i];
      const active = ln.active;
      if (active) {
        c.fillStyle = 'rgba(53,214,255,0.20)';
        c.fillRect(6, y - 20, W - 12, 27);
        c.fillStyle = '#53ffc4';
        c.fillText('▶', 14, y);
      }
      c.fillStyle = active ? '#d8f6ff' : '#6f96a8';
      c.fillText(ln.text, active ? 44 : 30, y);
      if (ln.value !== undefined) {
        c.textAlign = 'right';
        c.fillStyle = active ? '#ffd166' : '#8fb3c2';
        c.fillText(String(ln.value), W - 14, y);
        c.textAlign = 'left';
      }
    }

    // 底部状态条
    c.fillStyle = 'rgba(53,214,255,0.08)';
    c.fillRect(0, H - 26, W, 26);
    c.fillStyle = '#5b8296';
    c.font = '13px "Segoe UI", "Microsoft YaHei", sans-serif';
    c.fillText(s.foot || '↑↓ 选择    OK 确认', 12, H - 8);
    if (s.ready) {
      c.fillStyle = '#53ffc4';
      c.textAlign = 'right';
      c.fillText(s.ready, W - 12, H - 8);
      c.textAlign = 'left';
    }
    this._screenTex.needsUpdate = true;
  }

  // ═══════════════════════════════════════ 状态 → 场景
  /** st: { x, tilt, dir, running, pct, df, view, stamp } */
  update(st) {
    this.state = { ...this.state, ...st };
    const x = this.state.x;
    const tilt = this.state.tilt || 0;

    // ★ 导轨绕**左端座（x = RAIL_X0）**在水平面内摆歪：+tilt 让远端偏向 +z。
    //   小车也按同一个枢轴换算位置，两者才不会脱开。
    // ★ 导轨在台面上是**斜放**的（BENCH_YAW ≈ 22°）：1.2 m 的导轨若正对相机，
    //   不管从哪个高度看都会被压成一条灰边（试了 6 个机位都不行）。斜放以后
    //   它在画面里是一条真正的斜线，两端都进得来，跟实验室摆法也一致。
    const piv = RAIL_X0;
    const dx = x - piv;
    if (this.carriage) {
      this.carriage.position.set(piv + dx * Math.cos(tilt), 0, -dx * Math.sin(tilt));
      this.carriage.rotation.y = -tilt;
    }
    if (this.railGroup) this.railGroup.rotation.y = -tilt;
    // ★ 光电门、换能器立柱都装在后导轨 / 台面上，也要跟着转
    if (this.gateGroup2) this.gateGroup2.rotation.y = -tilt;

    // 频差 → 换能器呼吸灯亮度
    if (this.headLampMat) {
      const on = this.state.running;
      this.headLampMat.emissiveIntensity = on ? 0.5 + Math.min(1.4, this.state.df / 160) : 0.10;
    }

    this._updateBeam();
  }

  /** 声束：换能器 → 小车铝板；只有"声束"视角/立体视角显示 */
  _updateBeam() {
    if (!this.beamLine) return;
    const pos = this.headGroup ? this.headGroup.position.clone() : new THREE.Vector3(HEAD_X, HEAD_Y, HEAD_Z);
    // 小车铝板中心的世界坐标
    const px = this.carriage ? this.carriage.position.x : this.state.x;
    const pz = this.carriage ? this.carriage.position.z : 0;
    const target = new THREE.Vector3(px + 0.034, RAIL_Y + 0.104, pz);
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
      iso: { p: [0.00, 0.62, 0.70], t: [0.62, 0.050, -0.05] },
      rail: { p: [0.30, 0.34, 0.62], t: [0.62, 0.045, -0.06] },
      carriage: { p: [0.30, 0.26, 0.34], t: [0.34, 0.12, -0.02] },
      gate: { p: [0.46, 0.20, 0.26], t: [INSTR.gate, 0.100, -0.03] },
      head: { p: [0.90, 0.28, 0.30], t: [1.16, 0.130, 0.02] },
      console: { p: [0.46, 0.26, 0.30], t: [BOX_X - 0.03, 0.12, BOX_Z + 0.04] },
      beam: { p: [0.16, 0.70, 0.72], t: [0.66, 0.07, -0.04] },
      top: { p: [0.44, 1.10, 0.46], t: [0.60, 0.02, -0.04] },
    }[name] || null;
    if (!V) return;
    // ★ 俯视图需要放开仰角限制，否则相机被锁在目标点水平面以上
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
