/**
 * 拉伸法测金属丝的杨氏模量 —— 三维装置
 *
 * 龙门架式杨氏模量仪（结构按参考版 yang.html 复刻并细化）：
 *   ① 铸铁底座 + 三只调平螺钉，**整机直接立在实验室地面上**（高 1.1 m）
 *   ② **两根立柱 + 顶横梁**（龙门架），钢丝吊在横梁正中
 *   ③ 横梁里藏着**上夹头**（只露夹紧螺钉 + 底面出丝口）
 *   ④ 立柱中部固定**台板**，中心开 φ48 孔；**下夹头**穿过孔吊在钢丝下端，
 *      顶面只比台板高 3 mm —— 这正是真实仪器的样子（夹头主体在台面以下）
 *   ⑤ 下夹头下面挂吊杆 → **砝码盘** → 盘上叠 7 只 φ100 圆盘砝码
 *   ⑥ **光杠杆**：一只三足小支架。后足尖落进下夹头顶面的凹槽、前两足踩在台板面上，
 *      支架随钢丝伸长整体下沉一点，镜面就绕**前两足连线（x 轴）**转过 φ。
 *      镜面装在与水平成 45° 的镜架上，靠后面的微调螺钉调俯仰（对准望远镜）
 *   ⑦ **水平标尺**由横梁底下的**悬臂支架**挂着，刻度朝下；刻度沿前后方向排
 *      （0 刻度在**后端**、90 mm 在**前端**），因为镜面转动时反射光点正是沿
 *      前后方向扫过标尺。尺板整体排在钢丝**前面**，钢丝从板后擦过、不穿板
 *   ⑧ **望远镜**三脚架放在右前方，镜筒水平对着镜心
 *
 *   ★ 尺度同源：标尺 1 mm = 3D 里 1 mm；光点移动量就是标尺读数变化；镜面转角
 *     φ = atan(ΔL/D) 是真实角度（7 kg 才 2.8°，肉眼几乎看不出——所以读数只能
 *     在望远镜视场里进行，这跟真实验一模一样）。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { INSTR, ZERO_MM } from '../core/youngs.js';
import { theme } from '../ui/theme.js';

// ══════════════ 关键位置（米）
const Z_RIG = -0.020;              // 立柱 / 钢丝 / 夹头所在 z
const L_M = INSTR.L;               // 0.750 钢丝原长

// 底座、立柱、横梁
const BASE_W = 0.440, BASE_D = 0.300, BASE_T = 0.030;
const COL_X = 0.150, COL_W = 0.032, COL_H = 1.062;
const BEAM_Y = 1.098, BEAM_H = 0.048, BEAM_W = 0.352, BEAM_D = 0.110;
const BEAM_BOT = BEAM_Y - BEAM_H / 2;        // 1.074 = 钢丝上端

// 钢丝 / 夹头 / 台板
const WIRE_TOP = BEAM_BOT;                   // 1.074
const WIRE_BOT = WIRE_TOP - L_M;             // 0.324 钢丝下端（夹持点）
const LC_TOP = WIRE_BOT + 0.006;             // 0.330 下夹头顶面 = 后足支承面
const LC_BOT = LC_TOP - 0.068;               // 0.262 下夹头底面（悬在台板下面）
const LC_Y = (LC_TOP + LC_BOT) / 2;          // 0.296
const LC_R = 0.019, LC_H = LC_TOP - LC_BOT;
// ★ 台板面只比夹头顶低 3 mm：真实仪器上光杠杆三足几乎是平的（倾角 4.4°），
//   早先写成低 10 mm（倾角 14.5°）时后足得"埋进"夹头里才够得着，前两足又翘起来。
const PLATE_TOP = LC_TOP - 0.003;            // 0.327 台板面
const PLATE_T = 0.014, PLATE_W = 0.300, PLATE_D = 0.200;
const PLATE_Y = PLATE_TOP - PLATE_T / 2;     // 0.313 台板中心

// 砝码
const PAN_Y = 0.080;                         // 盘面
const W_R = 0.050, W_T = 0.018;              // 砝码 φ100 × 18

// 光杠杆（三足）
const LEVER_D = INSTR.D;                     // 0.0386 后足到前两足连线
const FOOT_HALF_W = 0.030;
const FOOT_FRONT_Z = Z_RIG + LEVER_D;        // 0.0186 前两足 z
const FOOT_H = 0.010;                        // 足高（锥形足）
const LEVER_TILT = Math.atan2(LC_TOP - PLATE_TOP, LEVER_D);   // 4.4° 支架倾角
const LEVER_SPAN = Math.hypot(LC_TOP - PLATE_TOP, LEVER_D);   // 0.0399 后足→前足连线
const LEVER_H = 0.050;                       // 镜心比后足支承面高
const MIRROR_Y = LC_TOP + LEVER_H;           // 0.380
const MIRROR_Z = Z_RIG + LEVER_D * 0.42;     // -0.0038 镜心 z（落在后足与前足之间）

// 标尺：水平吊在横梁下面，刻度朝下；刻度沿 z（0 在后端、90 mm 在前端）
const SCALE_T = 0.009;
const SCALE_Y = MIRROR_Y + INSTR.H + SCALE_T / 2;   // 板中心（板底 = 镜心 + H）
const SCALE_LEN = 0.090;                     // 沿 z：0~90 mm
const SCALE_W = 0.042;
const SCALE_BOT = SCALE_Y - SCALE_T / 2;     // 刻度面（朝下）
const SCALE_MM = Math.round(SCALE_LEN * 1000);   // 量程的分度格数：90
// ★ 空盘时的初始读数（mm）。这个值不是"板中点 45 mm"想当然定的：
//   钢丝在 z = Z_RIG（尺板后端之**后**），尺板必须整体往前让开，否则钢丝会
//   从板里穿过去。所以 0 刻度只能落在离镜心几毫米处 —— 光点从这里起、
//   一路向前扫到 50 mm 左右（7 kg），这也是真实仪器"从近端往远端走"的样子。
//   ★ 零点由 core 里的 ZERO_MM 给出（每次装夹在 8~12.5 mm 之间随机）：尺板装夹
//     的位置随之平移同样的量，所以"当前读数"这个物理量始终自洽。
//     ZERO_MM 只在这里和 main 的 state.zero 用到，别在别处再写死 10。

// 望远镜：正对仪器（x=0），水平看镜心
//   ★ 放在 x=0 之后，入射方向 D_IN 就在 y-z 平面里，镜面法线 N45 = (0,1,0)−D_IN
//     自动成为 (0,1,1)/√2 —— 镜子正好与水平面成 45°、正面朝上前方，把标尺的光
//     水平折进望远镜。这就是真实光杠杆"望远镜摆在仪器正前方"的样子。
const TELE_Y = MIRROR_Y;
const TELE_X = 0;
const TELE_Z = 0.440;

const D2R = Math.PI / 180;

// ── 光路几何：镜面法线让它把"望远镜→镜心"的光折成竖直向上
const V_MIRROR = new THREE.Vector3(0, MIRROR_Y, MIRROR_Z);
const V_TELE = new THREE.Vector3(TELE_X, TELE_Y, TELE_Z);
const D_IN = V_MIRROR.clone().sub(V_TELE).normalize();          // 入射方向（望远镜→镜心）
const N45 = new THREE.Vector3(0, 1, 0).sub(D_IN).normalize();   // 45° 镜法线（平分入射与竖直）
const Z_AXIS = new THREE.Vector3(0, 0, 1);

/** 镜面法线：基准方向再绕世界 x 轴（前两足连线）转 phi */
function normalAt(phi) {
  const c = Math.cos(phi), s = Math.sin(phi);
  return new THREE.Vector3(N45.x, N45.y * c - N45.z * s, N45.y * s + N45.z * c);
}
/** 反射光点落在标尺刻度面上的 z（米） */
function spotZ(phi) {
  const n = normalAt(phi);
  const r = D_IN.clone().sub(n.clone().multiplyScalar(2 * D_IN.dot(n)));
  const t = (SCALE_BOT - MIRROR_Y) / r.y;
  return MIRROR_Z + r.z * t;
}
/** 读数 r（mm）对应的刻度 z（米）：0 mm 在后端 */
const SCALE_Z0 = spotZ(0) - ZERO_MM * 1e-3;    // 0 刻度 z
const SCALE_ZC = SCALE_Z0 + SCALE_LEN / 2;     // 板中心 z（≈ 镜心正上方）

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
    cv.width = 128; cv.height = 256;
    const c = cv.getContext('2d');
    const S = theme.name === 'light';
    const g = c.createLinearGradient(0, 0, 0, 128);
    // ★ 加一条"地平线"亮带：镜面是纯金属（metalness 1），反射的就是这张环境图，
    //   没有地平线时 45° 镜面反出来是一整块均匀的白 → 看着像白卡纸，不像镜子。
    if (S) {
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.38, '#e8eff5');
      g.addColorStop(0.47, '#ffffff');
      g.addColorStop(0.53, '#dde6ec');
      g.addColorStop(0.64, '#9aa7b1');
      g.addColorStop(1, '#77848f');
    } else {
      g.addColorStop(0, '#dceaf5');
      g.addColorStop(0.38, '#95a8b7');
      g.addColorStop(0.47, '#eef6fb');
      g.addColorStop(0.52, '#c2d0da');
      g.addColorStop(0.62, '#5a6875');
      g.addColorStop(1, '#2b353e');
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
    // 镜面：浅色主题下环境更亮，压低一点反射强度，免得糊成一片白
    if (this.mirrorFaceMat) this.mirrorFaceMat.envMapIntensity = light ? 1.15 : 1.60;
    // 标尺刻度面：暗背景靠一点自发光提亮，白背景就别发光了
    if (this.scaleFaceMat) this.scaleFaceMat.emissiveIntensity = light ? 0.05 : 0.30;
    if (this.mirrorGlareMat) this.mirrorGlareMat.opacity = light ? 0.45 : 0.85;
    // 光路示意线：亮青绿在白底上几乎看不见 → 浅色换成深绿
    if (this.sightMat) this.sightMat.color.set(light ? 0x0c8a62 : 0x53ffc4);
    if (this.sightDotMat) this.sightDotMat.color.set(light ? 0x0a7d58 : 0x53ffc4);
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
  /** 透镜/镜片：深色、低粗糙，靠 scene.environment 反出一点"玻璃"的层次 */
  _glassMat(color = 0x101c24) {
    return this._reg(new THREE.MeshStandardMaterial({
      color, roughness: 0.12, metalness: 0.55, envMapIntensity: 1.4,
    }), color);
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
  /**
   * 在两点之间摆一根圆柱（斜腿、连杆专用）
   *   ★ 别再用"竖直圆柱 + 拧一点欧拉角"去凑斜面：长度、角度都得手算，
   *     稍不留神下端就悬在半空（旧三脚架就是这样，腿根本没落到脚垫上）。
   */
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
    mesh.add(e);          // ★ 挂成子节点，跟着父件走
    return e;
  }

  // ═══════════════════════════════════════ ① 底座 + 调平脚
  //   ★ 早先这里还有一张 0.98×0.86 的"实验台"：台面在 y=0 下面 3 cm、四条腿
  //     又插到地面以下 0.7 m —— 整块都被地板挡住，纯属白画的几何。本仪器 1.1 m
  //     高、自带铸铁底座和三只调平脚，**直接立在实验室地面上**。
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
    const plate = new THREE.Mesh(geo, this._metal(0x515c66, 0.48));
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

    // 下夹头（可动）：主体吊在台板孔里，顶面只高出台板面 3 mm
    const lc = new THREE.Group();
    lc.position.set(0, LC_Y, Z_RIG);
    this.lowerClamp = lc;

    const body = this._cyl(LC_R, LC_H, this._brass(0x8f8158), 'y', 26);
    lc.add(body);
    this._edges(body, 0x151a10, 0.35);
    // 顶面托板（光杠杆后足落在这）—— ★ 顶面必须**正好**在 LC_TOP：
    //   早先 cap 中心写 +0.0025、groove 再往上摞，实际顶面比 LC_TOP 高 8 mm，
    //   结果后足尖埋进夹头里、底板也被压穿。现在 cap 做成套在柱顶的一圈箍，
    //   上表面与 LC_TOP 齐平。
    const cap = this._cyl(LC_R + 0.007, 0.008, this._metal(0x9aa4ac, 0.28), 'y', 26);
    cap.position.y = LC_H / 2 - 0.004;
    lc.add(cap);
    // 后足凹槽（V 形，让光杠杆后足自己找正）：**沉在顶面以下**，不是凸起的方块
    const groove = this._box(0.009, 0.0035, 0.009, this._plastic(0x1b2228, 0.85));
    groove.position.y = LC_H / 2 - 0.0022;
    groove.rotation.y = Math.PI / 4;
    lc.add(groove);
    // 侧面夹紧螺钉
    const screw = this._cyl(0.0035, 0.026, this._metal(0x8f9aa3, 0.3), 'x', 10);
    screw.position.set(LC_R + 0.008, -0.012, 0);
    lc.add(screw);
    this.scene.add(lc);

    // ★ 原来这里还有一个"孔口导向套"圆环（r 0.0245）—— 顶面托板改齐平以后
    //   cap（r 0.026）整个把它罩住了，留着只是白画的几何，删掉。
  }

  // ═══════════════════════════════════════ ④ 钢丝
  _buildWire() {
    const mat = new THREE.MeshStandardMaterial({ color: 0xc9d3db, roughness: 0.30, metalness: 0.92 });
    this._reg(mat, 0xc9d3db);
    // ★ 真实 φ0.525 mm 在 1:1 场景里不足一个像素 → 画成 φ1.8 mm（README 注明），
    //   长度、位置、伸长量全部 1:1。
    const wire = new THREE.Mesh(new THREE.CylinderGeometry(0.0009, 0.0009, L_M, 10), mat);
    wire.castShadow = true;
    this.wire = wire;
    this.scene.add(wire);

    // 台板以下到砝码盘的吊杆（同材质，略粗）
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.0016, 0.0016, 1, 8), mat.clone());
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
    this.scene.add(g);
    this.leverGroup = g;
    this._lift = 1;                 // 1 = 悬空待放，0 = 已就位（动画量）

    const brass = this._brass(0x9a8a5e);
    const plateMat = this._metal(0x8d97a0, 0.40);
    const footMat = this._metal(0xb4bec6, 0.24);

    // ── 三足底板：局部原点 = 后足尖，局部 +z 指向前足
    const plate = new THREE.Group();
    plate.position.set(0, LC_TOP, Z_RIG);
    plate.rotation.x = LEVER_TILT;          // 后足高、前两足低 → 板面前低后高
    g.add(plate);
    this.leverPlate = plate;

    // 三只锥形足：尖在下（局部 y=0），往上收粗到底板（y=FOOT_H）
    const footAt = (x, z) => {
      const f = this._cyl(0.0024, FOOT_H, footMat, 'y', 12, 0.0004);
      f.position.set(x, FOOT_H / 2, z);
      plate.add(f);
      return f;
    };
    footAt(0, 0);                                   // 后足 → 下夹头顶面凹槽
    footAt(FOOT_HALF_W, LEVER_SPAN);                // 前两足 → 台板面
    footAt(-FOOT_HALF_W, LEVER_SPAN);

    // 三角底板（三个足位为顶点），板面就压在足顶上
    const sh = new THREE.Shape();
    sh.moveTo(0, -0.009);
    sh.lineTo(-FOOT_HALF_W - 0.006, LEVER_SPAN + 0.008);
    sh.lineTo(FOOT_HALF_W + 0.006, LEVER_SPAN + 0.008);
    sh.closePath();
    const pg = new THREE.ExtrudeGeometry(sh, {
      depth: 0.0035, bevelEnabled: true, bevelThickness: 0.0006, bevelSize: 0.0006, bevelSegments: 1,
    });
    pg.rotateX(Math.PI / 2);        // 形状的 y → 世界 z；挤出方向 → 世界 −y
    const board = new THREE.Mesh(pg, plateMat);
    board.position.y = FOOT_H + 0.0035;
    board.castShadow = true; board.receiveShadow = true;
    plate.add(board);
    this._edges(board, 0x151a10, 0.35);

    // ── 镜架立柱：从底板上表面升到镜框下沿（世界竖直）
    const z0 = (MIRROR_Z - Z_RIG) / Math.cos(LEVER_TILT);          // 镜心在板上的局部 z
    const postBaseY = LC_TOP - z0 * Math.sin(LEVER_TILT) + FOOT_H + 0.0035;
    const mirBotY = MIRROR_Y - 0.021;
    const postH = Math.max(0.008, mirBotY - postBaseY);
    const post = this._cyl(0.0042, postH, brass, 'y', 14);
    post.position.set(0, postBaseY + postH / 2, MIRROR_Z);
    g.add(post);
    // 立柱根部的加强碗
    const bowl = this._cyl(0.0075, 0.007, brass, 'y', 14, 0.0055);
    bowl.position.set(0, postBaseY + 0.004, MIRROR_Z);
    g.add(bowl);

    // ── 镜框（可绕 x 轴转，靠后面两颗微调螺钉调俯仰）
    const pivot = new THREE.Group();
    pivot.position.set(0, MIRROR_Y, MIRROR_Z);
    g.add(pivot);
    this.mirrorPivot = pivot;

    // 镜框（黄铜）：先一块黑色衬垫，再压上镜面 → 看着像"玻璃装在框里"
    const frame = this._box(0.034, 0.042, 0.0035, this._brass(0x8a7b52));
    pivot.add(frame);
    this._edges(frame, 0x151a10, 0.40);
    const bezel = this._box(0.0305, 0.0385, 0.002, this._plastic(0x1a2026, 0.7));
    bezel.position.z = 0.0022;
    pivot.add(bezel);

    // 镜面：真镜面（金属 + 清漆），靠环境反射出"镜子的样子"；
    //   ★ 不在镜面上画刻度：标尺的像只在望远镜视场里看得到
    const faceMat = new THREE.MeshPhysicalMaterial({
      color: 0xd6e2ea,
      metalness: 1.0,
      roughness: 0.10,
      envMapIntensity: 1.7,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
    });
    this.mirrorFaceMat = faceMat;
    const face = new THREE.Mesh(new THREE.PlaneGeometry(0.0295, 0.0375), faceMat);
    face.position.z = 0.0029;
    pivot.add(face);
    this.mirrorFace = face;

    // 一点镜面反光（强光在玻璃上的一道斜抹），让"这是玻璃"一眼看得到
    const glareCv = document.createElement('canvas');
    glareCv.width = 128; glareCv.height = 128;
    const gc = glareCv.getContext('2d');
    const gg = gc.createLinearGradient(0, 128, 128, 0);
    gg.addColorStop(0, 'rgba(255,255,255,0)');
    gg.addColorStop(0.46, 'rgba(255,255,255,0.10)');
    gg.addColorStop(0.5, 'rgba(255,255,255,0.55)');
    gg.addColorStop(0.54, 'rgba(255,255,255,0.10)');
    gg.addColorStop(1, 'rgba(255,255,255,0)');
    gc.fillStyle = gg;
    gc.fillRect(0, 0, 128, 128);
    const glareTex = new THREE.CanvasTexture(glareCv);
    glareTex.colorSpace = THREE.SRGBColorSpace;
    const glare = new THREE.Mesh(
      new THREE.PlaneGeometry(0.0295, 0.0375),
      new THREE.MeshBasicMaterial({
        map: glareTex, transparent: true, opacity: 0.85, depthWrite: false,
        depthTest: false,   // ★ 与镜面只差 0.3 mm → 深度打架出斜条纹，直接关掉深度测试
      })
    );
    glare.position.z = 0.0032;
    glare.renderOrder = 3;
    pivot.add(glare);
    this.mirrorGlareMat = glare.material;

    // 背面加强筋 + 两颗微调螺钉（俯仰/方位）
    const rib = this._box(0.026, 0.004, 0.006, this._brass(0x8a7b52));
    rib.position.set(0, 0.010, -0.005);
    pivot.add(rib);
    for (const sx of [-1, 1]) {
      const adj = this._cyl(0.0026, 0.010, this._metal(0xc4ccd3, 0.28), 'z', 10);
      adj.position.set(sx * 0.011, -0.013, -0.007);
      pivot.add(adj);
      const knob = this._cyl(0.0032, 0.004, this._brass(0x9a8a5e), 'z', 12);
      knob.position.set(sx * 0.011, -0.013, -0.012);
      pivot.add(knob);
    }

    // 两侧支臂 + 轴销（把镜框"抱"在立柱上，看起来真能转）
    for (const sx of [-1, 1]) {
      const arm = this._box(0.004, 0.007, 0.005, brass);
      arm.position.set(sx * 0.0185, MIRROR_Y - 0.004, MIRROR_Z);
      g.add(arm);
      const pin = this._cyl(0.0018, 0.005, this._metal(0x7e8892, 0.30), 'x', 10);
      pin.position.set(sx * 0.0205, MIRROR_Y - 0.004, MIRROR_Z);
      g.add(pin);
    }
  }

  /**
   * 光杠杆"放上去 / 拿下来"
   *   ★ 取下来时**整组平移到台板左侧放稳**（x −95 mm，前两足正落在台板面上），
   *     中途只做一个 45 mm 的抬升弧。早先是"往上飘 75 mm、往后转 20°"——
   *     结果光杠杆悬在半空，看着像 bug。
   *   ★ 不动旋转：三足的姿态（后足比前两足高 3 mm）与就位时完全一样，
   *     所以放在台板上也是后足微翘、前两足贴面，肉眼看不出差别。
   */
  _stepLever(dt) {
    const target = this.state.foot === 'on' ? 0 : 1;
    const k = Math.min(1, dt * 9);
    this._lift += (target - this._lift) * k;
    if (Math.abs(target - this._lift) < 0.002) this._lift = target;
    const l = this._lift;
    this.leverGroup.position.set(-0.095 * l, 0.045 * Math.sin(Math.PI * l), 0);
  }

  // ═══════════════════════════════════════ ⑥ 水平标尺（刻度朝下，刻度沿前后）
  _buildScale() {
    // 尺板
    const boardMat = this._plastic(0xe9e2cf, 0.85);
    const sideMat = this._plastic(0xd8d0bb, 0.85);
    const cv = document.createElement('canvas');
    // ★ BoxGeometry 的 −Y 面 UV 实测：**u ↔ x（尺宽 42 mm）、v ↔ z（尺长 90 mm）**，
    //   没有旋转。所以"刻度沿前后排"必须画在 canvas 高度上（90 mm = 1536 px），
    //   刻线画在 canvas 宽度上（42 mm = 512 px）。画反了就是"刻度朝左右"。
    cv.width = 512; cv.height = 1536;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 16;
    this.scaleCv = cv; this.scaleCtx = cv.getContext('2d'); this.scaleTex = tex;

    const faceMat = new THREE.MeshStandardMaterial({
      map: tex, roughness: 0.86, metalness: 0.0,
      emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.30,
    });
    this.scaleFaceMat = faceMat;
    // BoxGeometry 面序：+X, −X, +Y, −Y, +Z, −Z → 刻度贴在下表面（mat 3 = −Y）
    const mats = [sideMat, sideMat, boardMat, faceMat, sideMat, sideMat];
    const board = new THREE.Mesh(new THREE.BoxGeometry(SCALE_W, SCALE_T, SCALE_LEN), mats);
    board.castShadow = true; board.receiveShadow = true;
    board.position.set(0, SCALE_Y, SCALE_ZC);
    this.scene.add(board);
    this.scaleBoard = board;
    this._paintScale();

    // ── 标尺吊架：从横梁下表面伸出的**悬臂**，前端两根吊杆挂住尺板
    //   ★ 尺板整体排在钢丝**前面**（钢丝在 z = Z_RIG = −20 mm，尺板后缘在 −12 mm），
    //     所以悬臂必须从横梁底下往前伸过去，不能直接垂直往下吊 —— 早先就是直接
    //     垂直吊，结果钢丝从尺板中间穿了过去。
    const armZ0 = Z_RIG + 0.012;               // −8 mm：让开钢丝
    const armZ1 = SCALE_ZC + 0.006;
    const arm = this._box(0.036, 0.008, armZ1 - armZ0, this._metal(0x6b757e, 0.45));
    arm.position.set(0, BEAM_BOT - 0.004, (armZ0 + armZ1) / 2);
    this.scene.add(arm);
    this._edges(arm, 0x10161b, 0.4);
    // 悬臂前端两根吊杆：悬臂下表面 → 尺板顶面
    const hangLen = Math.max(0.004, (BEAM_BOT - 0.008) - (SCALE_Y + SCALE_T / 2));
    for (const sx of [-1, 1]) {
      const rod = this._cyl(0.0016, hangLen, this._metal(0x8f9aa3, 0.35), 'y', 8);
      rod.position.set(sx * 0.014, SCALE_Y + SCALE_T / 2 + hangLen / 2, SCALE_ZC);
      this.scene.add(rod);
    }
  }

  /**
   * 标尺面贴图：0~90 mm，1 mm 一格；**刻度沿 z 排**
   *   canvas x ↔ x（尺宽，刻线从这里往里画）
   *   canvas y ↔ z（尺长）：canvas 底边 y=H ↔ v=0 ↔ 0 刻度（后端），
   *   canvas 顶边 y=0 ↔ v=1 ↔ 90 刻度（前端）
   */
  _paintScale() {
    const c = this.scaleCtx;
    if (!c) return;
    const W = this.scaleCv.width, H = this.scaleCv.height;
    const total = SCALE_MM;                   // 90 格 = 90 mm
    const pxMm = H / total;                   // 沿尺长 17.07 px/mm
    const pxW = W / (SCALE_W * 1000);         // 沿尺宽 12.19 px/mm
    c.fillStyle = '#efe9d8';
    c.fillRect(0, 0, W, H);

    c.strokeStyle = '#1a1a1a';
    c.fillStyle = '#1a1a1a';
    c.textBaseline = 'middle';
    for (let i = 0; i <= total; i++) {
      // ★ v=0 在 canvas 底边（CanvasTexture 默认 flipY），而 v=0 ↔ z 的后端
      //   → 0 刻度画在 canvas **底边**、刻度值往顶边长，正好是"后端 0、前端 90"。
      //   （从下面仰视标尺时前端在上、后端在下，实测投影 rear y=429 / front y=217）
      const y = H - i * pxMm;
      const isCm = i % 10 === 0;
      const isHalf = i % 5 === 0;
      const lenMm = isCm ? 13 : isHalf ? 8 : 4.5;
      c.lineWidth = isCm ? 2.4 : 1.5;
      c.beginPath();
      c.moveTo(W, y);                          // 刻线从一侧长边往里画
      c.lineTo(W - lenMm * pxW, y);
      c.stroke();
      if (isCm) {
        // 厘米数字排在刻线内侧，字高约 5 mm（42 mm 宽的尺面上能放下）
        c.font = `700 ${Math.round(5.2 * pxW)}px "Segoe UI", sans-serif`;
        c.textAlign = 'left';
        c.fillText(String(i / 10), W - 21 * pxW, y);
      }
    }
    this.scaleTex.needsUpdate = true;
  }

  // ═══════════════════════════════════════ ⑦ 望远镜
  _buildTelescope() {
    // 镜筒（会 lookAt 镜心 → 单独一组，免得三脚架跟着歪）
    //   ★ Object3D.lookAt 让**局部 +z** 指向目标 → 物镜在 +z 一侧、目镜在 −z 一侧
    const tele = new THREE.Group();
    tele.position.set(TELE_X, TELE_Y, TELE_Z);
    tele.lookAt(V_MIRROR);
    this.scene.add(tele);
    this.telescope = tele;

    // 镜筒
    const barrel = this._cyl(0.024, 0.20, this._metal(0x2b333a, 0.42), 'z', 24);
    tele.add(barrel);
    this._edges(barrel, 0x0d1216, 0.35);
    // 物镜端（朝镜子）
    const objRing = this._cyl(0.0275, 0.020, this._metal(0x4c565e, 0.35), 'z', 24);
    objRing.position.z = 0.098;
    tele.add(objRing);
    const objCap = this._cyl(0.0255, 0.003, this._glassMat(), 'z', 24);
    objCap.position.z = 0.1085;
    tele.add(objCap);

    // 目镜组（调焦时沿镜筒滑进滑出）
    const eyepiece = new THREE.Group();
    eyepiece.position.z = -0.104;
    tele.add(eyepiece);
    this.eyepiece = eyepiece;
    const eye = this._cyl(0.0155, 0.042, this._metal(0x4c565e, 0.35), 'z', 20);
    eyepiece.add(eye);
    const diopter = this._cyl(0.0178, 0.013, this._metal(0x333c44, 0.45), 'z', 20);
    diopter.position.z = -0.024;
    eyepiece.add(diopter);
    const eyeCap = this._cyl(0.0172, 0.010, this._plastic(0x0b1014, 0.85), 'z', 20);
    eyeCap.position.z = -0.034;
    eyepiece.add(eyeCap);

    // 调焦手轮（镜筒侧面，转起来能看到滚花）
    const wheelG = new THREE.Group();
    wheelG.position.set(0.030, 0.006, 0.030);
    wheelG.rotation.z = Math.PI / 2;          // 让子件的 y 轴朝 x（轴线横向）
    tele.add(wheelG);
    const wheel = this._cyl(0.012, 0.009, this._brass(0x8f8158), 'y', 20);
    wheelG.add(wheel);
    this.focusWheel = wheel;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const ridge = new THREE.Mesh(
        new THREE.BoxGeometry(0.0016, 0.0092, 0.0028),
        this._brass(0x7d7149)
      );
      ridge.position.set(Math.cos(a) * 0.0115, 0, Math.sin(a) * 0.0115);
      ridge.rotation.y = -a;
      wheel.add(ridge);
    }

    // 抱箍：镜筒上套一圈箍带，箍带下方是托座（三脚架云台就顶在这块托座上）
    const strap = new THREE.Mesh(
      new THREE.TorusGeometry(0.0250, 0.0028, 8, 32),
      this._metal(0x5a646d, 0.42)
    );
    strap.position.set(0, 0, 0.012);          // 环面在 xy 平面 → 轴线正好是镜筒轴（z）
    strap.castShadow = true;
    tele.add(strap);
    const saddle = this._box(0.030, 0.024, 0.022, this._metal(0x5a646d, 0.42));
    saddle.position.set(0, -0.028, 0.012);
    tele.add(saddle);
    this._edges(saddle, 0x10161b, 0.4);

    // ── 三脚架（世界坐标，不随镜筒旋转）
    // ★ 旧版这里"不太对"：三根腿是"立在云台附近的竖直圆柱 + 一点欧拉角倾斜"，
    //   下端半径只有 47 mm、脚垫却摆在 85 mm 处 —— 腿悬空，根本没踩到脚垫；
    //   中间的升降柱一路顶到镜筒上面，从镜筒里穿了出去；云台圆盘又跟抱箍错开一截。
    //   现在改成：腿按"云台边缘 → 脚垫"两点连线摆（_strut 直接算方向与长度），
    //   升降柱只顶到抱箍底面，抱箍位置就是竖轴的位置。
    const STAND_Z = TELE_Z - 0.012;            // 与抱箍同 z（镜筒局部 +z 朝镜子 → 世界 z 要减）
    const stand = new THREE.Group();
    stand.position.set(TELE_X, 0, STAND_Z);
    this.scene.add(stand);

    const headY = TELE_Y - 0.080;              // 云台面（0.300）
    const legMat = this._metal(0x3a444c, 0.55);
    const stemMat = this._metal(0x6b757e, 0.40);

    // 云台圆盘 + 升降柱 + 托板（托住抱箍）
    const head = this._cyl(0.0245, 0.016, this._metal(0x4c565e, 0.45), 'y', 20);
    head.position.y = headY - 0.008;
    stand.add(head);
    this._edges(head, 0x10161b, 0.35);
    const column = this._cyl(0.0095, 0.032, stemMat, 'y', 14);
    column.position.y = headY + 0.016;
    stand.add(column);
    const plate = this._box(0.036, 0.008, 0.036, this._metal(0x5a646d, 0.42));
    plate.position.y = headY + 0.036;           // 顶面 = 0.340 = 抱箍底面
    stand.add(plate);
    this._edges(plate, 0x10161b, 0.4);
    // 升降锁紧手轮
    const lock = this._cyl(0.0165, 0.007, this._brass(0x8f8158), 'y', 18);
    lock.position.y = headY + 0.022;
    stand.add(lock);
    // 云台微调螺钉（左右各一：一俯仰、一方位）
    for (const sx of [-1, 1]) {
      const knob = this._cyl(0.0052, 0.009, this._brass(0x9a8a5e), 'x', 12);
      knob.position.set(sx * 0.0205, headY + 0.038, 0);
      stand.add(knob);
    }

    // 三根斜腿：云台边缘 → 脚垫（两点连线，腿绝不会再悬空）
    const LEG_TOP_R = 0.017, LEG_FOOT_R = 0.104;
    const legTopY = headY - 0.008, padTopY = 0.010;
    /** 某根腿（方位角 a）从顶端往下走 t（0=云台边缘，1=脚垫）处的点 */
    const legPt = (a, t) => {
      const r = LEG_TOP_R + (LEG_FOOT_R - LEG_TOP_R) * t;
      return new THREE.Vector3(Math.cos(a) * r, legTopY - (legTopY - padTopY) * t, Math.sin(a) * r);
    };
    const LEG_ANGLES = [0, 1, 2].map((i) => (i / 3) * Math.PI * 2 + 0.55);
    for (const a of LEG_ANGLES) {
      // 转动 0.55 rad：三根腿避开"正对相机"的方位，立体视角下不挡镜筒
      stand.add(this._strut(legPt(a, 0), legPt(a, 1), 0.0036, 0.0052, legMat));
      // 脚垫（腿尖正好落在垫面上）
      const pad = this._cyl(0.0135, 0.010, this._metal(0x2c343b, 0.7), 'y', 14);
      pad.position.set(Math.cos(a) * LEG_FOOT_R, 0.005, Math.sin(a) * LEG_FOOT_R);
      stand.add(pad);
    }
    // 三根腿之间的三角连杆（一来看得出"张开"，二来整副架子显得稳）
    for (let i = 0; i < 3; i++) {
      const a0 = LEG_ANGLES[i], a1 = LEG_ANGLES[(i + 1) % 3];
      stand.add(this._strut(legPt(a0, 0.34), legPt(a1, 0.34), 0.0018, 0.0018, stemMat, 6));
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

    // ★ 吊盘三根竖杆贴着盘缘（r 72 mm）走，中间让开 φ100 的砝码垛（r 50 mm）。
    //   早先按 r 50 斜着拉向中心，砝码一叠上去就整段穿模；竖杆又只做到半高，
    //   上面 30 mm 悬空。
    const hangLen = (LC_Y - LC_H / 2) - PAN_Y;   // 0.182 盘面 → 夹头底
    const hangTop = hangLen - 0.020;
    const hangMat = this._metal(0x6f7a83, 0.4);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.5;
      const rod = this._cyl(0.0012, hangTop, hangMat, 'y', 6);
      rod.position.set(Math.cos(a) * 0.072, hangTop / 2, Math.sin(a) * 0.072);
      g.add(rod);
    }
    // 顶圈：三根竖杆收在一处，再由三根辐射筋连到中心吊杆
    const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.072, 0.0016, 6, 36), hangMat);
    hoop.rotation.x = Math.PI / 2;
    hoop.position.y = hangTop;
    g.add(hoop);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.5;
      const spoke = this._box(0.062, 0.0016, 0.0016, hangMat);
      spoke.position.set(Math.cos(a) * 0.041, hangTop, Math.sin(a) * 0.041);
      spoke.rotation.y = -a;
      g.add(spoke);
    }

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

  // ═══════════════════════════════════════ ⑨ 光路示意（望远镜 → 镜心 → 标尺光点）
  _buildSight() {
    const mat = new THREE.LineBasicMaterial({ color: 0x53ffc4, transparent: true, opacity: 0.0 });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(9), 3));
    const line = new THREE.Line(g, mat);
    line.frustumCulled = false;
    this.scene.add(line);
    this.sightLine = line;
    this.sightMat = mat;

    // 标尺上的光点（小圆环，贴在刻度面下方）
    const dotMat = new THREE.MeshBasicMaterial({ color: 0x53ffc4, transparent: true, opacity: 0 });
    const dot = new THREE.Mesh(new THREE.RingGeometry(0.0022, 0.0036, 20), dotMat);
    dot.rotation.x = Math.PI / 2;
    this.scene.add(dot);
    this.sightDot = dot;
    this.sightDotMat = dotMat;
  }

  /** 更新光路：物镜口 → 镜心 → 标尺上当前读数位置（readingMm，从 0 刻度起算） */
  _updateSight(readingMm) {
    if (!this.sightLine) return;
    const z = SCALE_Z0 + Math.max(0, Math.min(SCALE_MM, readingMm)) * 1e-3;
    const pos = this.sightLine.geometry.attributes.position;
    const obj = V_MIRROR.clone().sub(V_TELE).normalize().multiplyScalar(0.112).add(V_TELE);
    pos.setXYZ(0, obj.x, obj.y, obj.z);
    pos.setXYZ(1, 0, MIRROR_Y, MIRROR_Z);
    pos.setXYZ(2, 0, SCALE_BOT - 0.0012, z);
    pos.needsUpdate = true;
    this.sightLine.geometry.computeBoundingSphere();

    this.sightDot.position.set(0, SCALE_BOT - 0.002, z);
    // ★ 光杠杆没放上去时镜面根本不存在，光路也不该画（否则三段绿线聚在空气里）
    const on = this.state.foot === 'on';
    const show = on && (this.state.view === 'lever' || this.state.view === 'scale');

    // 望远镜到镜面这一段（只有俯视/立体视角才看得见，免得挡住）
    const showAll = on && (show || this.state.view === 'tele');
    this.sightMat.opacity = showAll ? 0.85 : 0.0;
    this.sightDotMat.opacity = show ? 0.95 : 0.0;
  }

  // ═══════════════════════════════════════ 状态 → 场景
  /** st: { dx 标尺位移(m), n 砝码只数, aim 镜面微调(mm), focus 调焦 0~1, foot 是否就位 } */
  update(st) {
    this.state = { ...this.state, ...st };
    const dx = st.dx || 0;
    const dL = INSTR.D * dx / (2 * INSTR.H);     // 光杠杆反推伸长
    this._placeWire(dL);

    const phi = Math.atan(dL / INSTR.D);         // 镜面转角（真实角度，极小）
    this.state.tilt = phi;

    // 光杠杆三足：后足随下夹头下沉 → 整块底板多倾 φ（前两足仍贴在台板面上）
    if (this.leverPlate) {
      this.leverPlate.position.y = LC_TOP - dL;
      this.leverPlate.rotation.x = Math.atan2(LC_TOP - dL - PLATE_TOP, LEVER_D);
    }
    // 镜面法线：45° 基准 + 杠杆转角 + 俯仰微调（aim 以标尺上的毫米数给出）
    const aimRad = (st.aim || 0) * 1e-3 / INSTR.H / 2;
    if (this.mirrorPivot) {
      this.mirrorPivot.quaternion.setFromUnitVectors(Z_AXIS, normalAt(phi + aimRad));
    }

    // 调焦：手轮转起来、目镜沿镜筒滑
    const f = st.focus ?? 0;
    if (this.focusWheel) this.focusWheel.rotation.y = f * 18;
    if (this.eyepiece) this.eyepiece.position.z = -0.104 - (f - 0.5) * 0.016;

    // 砝码
    const n = Math.max(0, Math.min(INSTR.nMax, st.n || 0));
    for (let i = 0; i < this.weightMeshes.length; i++) {
      this.weightMeshes[i].visible = i < n;
    }

    this._updateSight(ZERO_MM + dx * 1000);
  }

  // ═══════════════════════════════════════ 视角
  setView(name) {
    const V = {
      // 望远镜挪到正前方后，机位要往"正面"靠、并退远一点：
      // 否则望远镜（z=0.44，离相机最近）会被放大挤到画面边上、还压到读数浮窗
      iso: { p: [1.02, 0.94, 1.72], t: [0.00, 0.52, 0.10] },
      lever: { p: [0.185, 0.455, 0.295], t: [0.00, 0.348, -0.002] },
      tele: { p: [0.68, 0.62, 1.06], t: [0.00, 0.38, 0.30] },
      wire: { p: [0.46, 0.90, 0.80], t: [0.00, 0.70, Z_RIG] },
      scale: { p: [0.09, 0.80, 0.245], t: [0.00, 1.00, SCALE_ZC] },
      weight: { p: [0.58, 0.36, 0.92], t: [0.00, 0.18, Z_RIG] },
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
    if (this.sightLine) this._updateSight(ZERO_MM + (this.state.dx || 0) * 1000);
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
    this._stepLever(dt);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  dispose() { this._stopped = true; }
}
