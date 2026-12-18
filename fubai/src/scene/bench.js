/**
 * 复摆的研究 —— 三维装置（1:1 尺度，1 单位 = 1 m）
 *
 * 按教材「图 3-8 复摆结构图」：
 *   1 立柱（竖直圆柱）
 *   2 T 形座架（底座 + 后伸臂 + 平衡铁块）
 *   3 三角形刀口（立柱顶，尖端朝上）
 *   4 固定螺丝
 *   5 调节螺丝（底座四角）
 *   6 平衡铁块
 *   7 V 形刀承
 *   8 摆杆（带圆孔的长条，重心 G 在中心）
 *   9 挡光针
 *  10 圆孔（沿摆杆分布，孔心距重心 h = ±2 ~ ±28 cm，步长 2 cm）
 *
 * 运动：摆杆绕刀口 O 在竖直平面（x-y）内做小角度摆动：
 *   x 方向是"摆出"的方向，θ 是摆角（弧度）。
 *   摆杆整体 = 一个绕 O 旋转的刚体：选孔即改变「G 相对 O 的偏移 h」。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { INSTR, TAU, periodOf } from '../core/fubai.js';
import { theme } from '../ui/theme.js';

const D2R = Math.PI / 180;

// ══════════════ 关键尺寸（m）
const ROD_L = INSTR.rodL;          // 0.60
const ROD_W = 0.046;              // 摆杆宽
const ROD_T = 0.006;              // 摆杆厚
/** ★ 正向调节螺钉（小配重）：从 +x 侧面沿杆宽方向**径向**拧入，位置 y = ROD_L/2 − 10 mm 附近（正向端） */
const SCREW_Y = ROD_L / 2 - 0.012;   // 螺钉轴线 y（离正向端 12 mm）
const SCREW_R = 0.0022;              // 螺钉半径（M4 级）
const SCREW_LEN0 = 0.010;            // 默认拧入长度（0~10 mm 可调 → 沿 +x 伸出 ROD_W/2 的可见段）
const HOLE_R = 0.006;              // 圆孔半径（φ12 mm）★ 刀口托在孔的上边缘
const KNIFE_H = 0.022;            // 刀口高（旧，保留）

const BASE_Y = 0.0;               // 地面
const BASE_H = 0.040;             // 底座厚
const BASE_W = 0.46, BASE_D = 0.30;
const POST_H = 0.62;              // 立柱高：底座顶 → 刀口 O
const TABLE_TOP = 0.0;            // ★ 桌面高度（仪器都放在桌面上；地面 = 桌下 −TBL 深度）
const O_Y = TABLE_TOP + BASE_H + POST_H;   // 悬点（刀口尖）高度（桌面起 0.66）
const O_Z = 0.0;                  // 立柱所在 z 平面
// ★ 摆杆挂在刀口上：摆杆要在**立柱前方**（z 更大）才能不跟立柱穿插 ——
//   实物是立柱顶端的刀口向**前**伸出，摆杆套在刀口上、在立柱前面摆动。
const ROD_Z = 0.042;              // 摆杆所在 z 平面（立柱前 42 mm）
const KNIFE_Z = ROD_Z;            // 刀口在摆杆平面（尖端对准悬点）

/** 默认孔位：h = +4 cm（重心上方 4 cm 处的孔挂到刀口） */
const H_DEF = 0.04;

/** ★ 实验台面（桌面）：整个装置 + 计数器都摆在上面 */
const TABLE_W = 1.40, TABLE_D = 0.86, TABLE_TH = 0.030;
const LEG_H = 0.36;                         // 桌腿高
const FLOOR_Y = -TABLE_TH - LEG_H - 0.004;  // 地面（桌腿底部之下）
/** ★ 桌面 4 个底角：左右 × 前后（4 条腿） */
const TABLE_FEET = [
  [-0.60, -0.35], [0.60, -0.35], [-0.60, 0.35], [0.60, 0.35],
];
/** 光电门默认位置常数（固定，不随 h 自动变 —— 高度是手动调的） */
const GATE_Y0 = O_Y - (H_DEF + HOLE_R) - ROD_L / 2 + 0.020;   // 默认光束高度（摆杆下端往上 20 mm）
/**
 * ★ 光束默认 x = 摆杆下端在**最大摆角 θ₀** 处的中心再退回 4 mm（杆宽 46 mm 的一半 23 mm → 杆边缘留 19 mm 余量）。
 *   公式：sinθ₀·(h+R+L/2) − 0.004 = 0.02616 → 光束在 θ=0..+θ₀ 之间被摆杆挡住。
 *   （原公式 sinθ₀·(…+0.010)=0.03103 正好落在杆边缘上 → 一释放就碰/挡不到，已改）
 */
const GATE_X0 = Math.sin(INSTR.ampDeg * Math.PI / 180) * (H_DEF + HOLE_R + ROD_L / 2) - 0.005;   // ≈ 0.0252
/** ★ 光电门整体向后（−z）挪一点（相对摆杆平面） */
const GATE_Z0 = ROD_Z - 0.008;              // ★ 相对摆杆平面 −8 mm（两臂门：此 z 下摆幅内不误判碰撞，gateZ −12..+8 均不撞）
/** 光电门几何（_buildGate 与挡光/碰撞判定共用） */
const GATE_GAPZ = 0.030;   // ★ 两臂间距（半宽 15 mm）：摆杆 z∈[0.039,0.045] 在两臂之间的空隙里穿过
                           //   +z 臂中心 = gz+gapZ/2+armZ/2 = 0.024+0.015+0.0025 = 0.0415 → 臂 z∈[0.039,0.044]（与杆同高，不碰：杆在两臂之间的空隙）
const GATE_ARMH = 0.007, GATE_ARMZ = 0.005, GATE_ARMLEN = 0.038;   // ★ 再缩小一档：臂高 7、臂厚 5、臂长 38（原 9/6/48）
const GATE_BACKW = 0.008;
const GATE_ARMX0 = -0.004;   // 臂的起端 x（从光束中心向 −x 伸 4 mm）
const GATE_BACKH = 0.004;    // 背板比臂高出的余量（上下各 2 mm）

/**
 * ★ 立柱顶座（3 / A）：中心**位于立柱顶部**（x=0, z=O_Z 柱轴线上；y = 柱顶）；
 *   水平方向（x 左右、z 前后）各 **2 倍**（原 50×30 → 100×60 mm）。
 */
const HEAD_W = 0.100, HEAD_H = 0.018, HEAD_D = 0.060;
const HEAD_Z = O_Z;                            // ★ 中心 = 柱轴（z=0）
const HEAD_FWD = HEAD_Z + HEAD_D / 2;          // A 的前端 z（世界）= +30 mm
const HEAD_BACK = HEAD_Z - HEAD_D / 2;         // A 的后端 z（世界）= −30 mm
const COL_TOP = BASE_H + POST_H - 0.012;       // 立柱可见顶（收在顶座内）
const HEAD_Y = COL_TOP;                        // ★ 顶座中心 y = 立柱顶部

/**
 * ★ 三棱柱刀口长条（4）：总长使 **悬点 O 在中间**，且**后端接顶座 A 的前端中间**：
 *   A 前端 = HEAD_FWD(+30 mm)；O = KNIFE_Z(42 mm) → 长条 = 2×(42−30) = 24 mm
 *   即 [HEAD_FWD, 2·KNIFE_Z − HEAD_FWD] = [30 mm, 54 mm]
 */
const KNIFE_BACK = HEAD_FWD;                   // 长条后端 z（世界）
const KNIFE_FWD = 2 * KNIFE_Z - HEAD_FWD;      // 长条前端 z（世界）
const KNIFE_LEN = KNIFE_FWD - KNIFE_BACK;      // 24 mm

export class FubaiBench {
  constructor(canvas) {
    this.canvas = canvas;
    this.state = {
      theta: 0,           // 当前摆角（rad）
      hung: false,        // ★ 摆杆是否挂在刀口上（false = 默认平放在台面上）
      rotZ: Math.PI / 2,  // 当前 rodPivot.rotation.z（平放=π/2，挂上=θ）
      running: false,
      mode: 'idle',       // idle | running
      h: H_DEF,           // 当前悬点 → 重心 的距离（带符号：正=重心在悬点下方）
      gateX: 0.0,         // 光电门光束的 x（左右可调，m）
      gateY: 0.0,         // 上下可调：**相对默认（挡光针高度）的偏移**（m）
      gateZ: 0.0,         // 光电门相对摆杆平面的 z 偏移（前后可调，m）
      gateOn: true,
      view: 'iso',
    };
    this._initRenderer();
    this._initScene();
    this._buildTable();
    this._buildBase();
    this._buildStand();
    this._buildKnife();
    this._buildRod();
    this._buildGate();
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
    this.camera = new THREE.PerspectiveCamera(34, w / h, 0.01, 30);
    this.camera.position.set(1.05, 1.25, 2.30);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 0.25;
    this.controls.maxDistance = 4;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(0.0, 0.18, 0.03);

    this._makeEnv();

    const S = theme.scene;
    this.hemi = new THREE.HemisphereLight(0xbfd8e8, 0x101820, S.hemi);
    this.scene.add(this.hemi);

    this.keyLight = new THREE.DirectionalLight(0xffffff, S.key);
    this.keyLight.position.set(0.6, 1.2, 0.9);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 0.05;
    this.keyLight.shadow.camera.far = 4;
    const d = 0.9;
    this.keyLight.shadow.camera.left = -d; this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d; this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.bias = -0.0008;
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(0x7fd8ff, S.rim);
    this.rimLight.position.set(-0.8, 0.6, -0.7);
    this.scene.add(this.rimLight);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(8, 8),
      new THREE.MeshStandardMaterial({ color: S.floor, roughness: 0.95, metalness: 0.05 })
    );
    this.floorMat = floor.material;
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
    grid.position.y = FLOOR_Y + 0.0005;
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
      const k = !light ? 1.0
        : (mat.userData.noAdjust ? 1.0
          : (mat.userData.nolight ? 1.55 : (lum > 0.30 ? 0.62 : 2.6)));
      mat.color.copy(base).multiplyScalar(k).convertSRGBToLinear().convertLinearToSRGB();
      if (mat._m0 === undefined) mat._m0 = mat.metalness;
      mat.metalness = light ? mat._m0 * 0.45 : mat._m0;
    }
    if (this.renderer) this.renderer.toneMappingExposure = S.exposure || 1.12;
    this._makeEnv();
    this._makeGrid();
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
  _edges(mesh, color = 0x1b2228, opacity = 0.45) {
    const e = new THREE.LineSegments(
      new THREE.EdgesGeometry(mesh.geometry),
      new THREE.LineBasicMaterial({ color, transparent: true, opacity })
    );
    mesh.add(e);
    return e;
  }
  _tex(cv) {
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = this.renderer.capabilities.getMaxAnisotropy?.() || 1;
    return t;
  }

  // ═══════════════════════════════════════ ② T 形座架（底座 + 平衡铁块 + 调节螺丝）
  _buildBase() {
    const g = new THREE.Group();
    this.scene.add(g);

    const darkMat = this._metal(0x3b444d, 0.5, 0.55);
    const ironMat = this._metal(0x2f363d, 0.65, 0.45);

    // 主横梁（左右向）
    const beam = this._box(BASE_W, BASE_H, 0.09, darkMat);
    beam.position.set(0, BASE_H / 2, 0.0);
    g.add(beam); this._edges(beam, 0x0a0e11, 0.5);

    // 后伸臂（T 的竖，朝 −z 伸）
    const arm = this._box(0.09, BASE_H, BASE_D, darkMat);
    arm.position.set(0, BASE_H / 2, -BASE_D / 2 + 0.05);
    g.add(arm); this._edges(arm, 0x0a0e11, 0.5);

    // ★ 配重块（压在后部，让仪器稳定）：**一体的门框截面**（倒 U / ∩ 形）
    //   ★ 水平旋转 90°：门框平面 = **x–y**（正面看是横跨左右的"门"），沿 z 拉伸 160 mm 为厚。
    //   截面轮廓（x 左右 / y 上下）：顶梁贴在后伸臂上表面，左右两条竖腿压到台面（腿底坐台面），
    //   中间留出门洞（后伸臂从门洞里穿过）→ **正视（沿 z 看，即斜视/后视）就是"门框"**。
    // ★ 本轮：左右加宽 → 总宽 WD = 160 mm（x ∈ [−0.08, 0.08]），腿间距 GAP = 132 mm（两腿跨在底座/后伸臂两侧）；
    //   两侧腿改短 → 腿长 HL = 44 mm，腿底 = **支架底座顶面**（y = BASE_H = 0.040）→ 整个配重块"盖"在底座上。
    //   顶梁厚 WT=14、腿厚 WT=14；位置：中心 z = −0.235（z ∈ [−0.315, −0.155]，前后厚 160 mm）
    // ★ 本轮（用户）：左右加宽（x ∈ ±0.08，总宽 160）、两侧腿改短 → 腿长 HL = 44 mm、
    //   腿底 = **底座顶面** y = BASE_H = 0.040（整个配重块"盖"在支架底座上，不再落到台面）；
    //   顶梁底 yb = 腿顶 = yLeg + HL = 0.084，顶梁顶 yt = yb + WT = 0.098；门洞 y ∈ [y0, yb]。
    //   GAP = 132：两腿在 x≈±0.073，跨在底座（x∈±0.045）左右外侧 → 门洞宽，透过门洞能看到后伸臂/桌面
    // ★ 本轮（用户："配重块要下移，盖在底座上"）：腿底 = 台面 y0 = 0；腿高 HL = 54 → 顶梁底 yb = 0.054，
    //   门洞 y ∈ [0, 0.054] 正好"罩"住高 40 mm 的底座 → 整个配重块下移并盖在底座上（原来腿底停在底座顶面 0.040，
    //   看起来像悬在底座上面）。顶梁顶 yt = yb + WT = 0.068。
    // ★ 本轮（用户）：前后改短（WW 160→**120** mm）、支撑腿改短（HL 54→**34** mm）并**压在底座上**：
    //   腿底 = 底座顶面 y0 = BASE_H = 0.040（不再落到台面）→ 顶梁底 yb = y0+HL = 0.074、顶梁顶 yt = 0.088。
    //   腿宽/腿距不变（GAP=132、WT=14）→ 两腿坐在后伸臂上表面、跨在底座两侧。
    // ★ 本轮（用户："前后改短一点，高度（支撑腿）改短一些，压在底座上"）：
    //   WW 160→120（前后厚）；腿高 HL 54→**34**；腿底 = 台面 y0 = 0（腿短了之后仍落到台面），
    //   顶梁底 yb = 0.034、顶梁顶 yt = 0.048；后伸臂高 40 mm → 顶梁正好"压"在后伸臂/底座上表面（y=0.040 处，
    //   顶梁下表面 yb=0.034 比 0.040 略低 → 有 6 mm 嵌入，视觉上紧贴并压在底座上）。
    const WW = 0.120, WT = 0.014, HL = 0.034, GAP = 0.132;
    const WD = GAP + 2 * WT;                    // 160 mm（x 方向总宽）
    const wz = -BASE_D + 0.065;                 // 中心 z = −0.235（仅注释/对照）
    const y0 = 0;                               // ★ 腿底 = 台面（0）
    const yb = y0 + HL;                         // 顶梁底 = 0.034
    const yt = yb + WT;                         // 顶梁顶 = 0.048
    // 截面轮廓（x 右为正，y 上为正）：外轮廓 ∩ 形 —— 顶梁在 y∈[yb,yt]、两腿在 x∈[±(WD/2−WT), ±WD/2] 一直下到 y0；
    //   门洞：x∈[−(WD/2−WT), WD/2−WT]、y∈[y0, yb]。
    const shp = new THREE.Shape();
    shp.moveTo(-WD / 2, yt);
    shp.lineTo(WD / 2, yt);
    shp.lineTo(WD / 2, y0);
    shp.lineTo(WD / 2 - WT, y0);
    shp.lineTo(WD / 2 - WT, yb);
    shp.lineTo(-WD / 2 + WT, yb);
    shp.lineTo(-WD / 2 + WT, y0);
    shp.lineTo(-WD / 2, y0);
    shp.lineTo(-WD / 2, yt);
    const wGeo = new THREE.ExtrudeGeometry(shp, { depth: WW, bevelEnabled: false });
    // ★ 水平旋转 90°：门框平面由 y–z（沿 x 拉伸）改为 **x–y**（沿 z 拉伸）——
    //   Shape 的 u（两腿方向）→ 世界 x（左右），v → 世界 y，挤出 → 世界 z（前后厚 WW=160）。
    wGeo.translate(0, 0, -WW / 2);               // 厚度沿 z 居中（−WW/2..WW/2）
    // Shape 坐标即 (x, y)；无需再绕 Y 旋转（u 直接就是 x）
    // ★ 平移：整体沿 z 挪到 wz（中心 z = −0.235 → z ∈ [−0.235−0.08, −0.235+0.08] = [−0.315, −0.155]）
    //   translate 参数实测须用**字面量**（传变量 wz 在浏览器里不生效），改位置时两处一起改（wz 仅文字/判定用）
    wGeo.translate(0, 0, -0.235);
    const wt = new THREE.Mesh(wGeo, ironMat);
    wt.castShadow = true; wt.receiveShadow = true;
    g.add(wt);
    this._edges(wt, 0x0a0e11, 0.5);
    this._weight = wt;
    // ★ 透视投影下"截面"要读得清：给门框棱线加粗一点的边线（原 0.5 太淡）
    this._weightEdges = wt.children[0];

    // ★ 去掉底脚（原来 4 个调节螺丝）—— 底座直接坐在实验台面上

    // 立柱座（中央）
    const collar = this._cyl(0.030, 0.016, darkMat, 'y', 22);
    collar.position.set(0, BASE_H + 0.008, 0);
    g.add(collar); this._edges(collar, 0x0a0e11, 0.45);
  }

  // ═══════════════════════════════════════ ⓪ 实验台面（桌面 + 3 个底角）
  _buildTable() {
    const g = new THREE.Group();
    this.scene.add(g);
    this.tableGroup = g;

    const topMat = this._metal(0x28313a, 0.62, 0.25);
    const top = this._box(TABLE_W, TABLE_TH, TABLE_D, topMat);
    top.position.set(0, -TABLE_TH / 2, 0);
    g.add(top); this._edges(top, 0x0a0e11, 0.45);

    // 3 个底角（桌子腿）：左后 / 右后 / 左前（见用户草图红圈）
    const legMat = this._metal(0x59636d, 0.5, 0.5);
    for (const [lx, lz] of TABLE_FEET) {
      const leg = this._box(0.045, LEG_H, 0.045, legMat);
      leg.position.set(lx, -TABLE_TH - LEG_H / 2, lz);
      g.add(leg); this._edges(leg, 0x0a0e11, 0.45);
      // 脚垫
      const pad = this._cyl(0.024, 0.010, this._metal(0x2a323a, 0.6, 0.3), 'y', 16);
      pad.position.set(lx, -TABLE_TH - LEG_H - 0.005, lz);
      g.add(pad);
    }
  }

  // ═══════════════════════════════════════ ① 立柱
  _buildStand() {
    const g = new THREE.Group();
    this.scene.add(g);
    const mat = this._metal(0x8a949e, 0.35, 0.85);
    // 立柱：顶端收在顶座 A 里面（不探到刀口高度上）
    const POST_VIS = COL_TOP - BASE_H;          // = POST_H − 12 mm（柱顶收在顶座内）
    const post = this._cyl(0.014, POST_VIS, mat, 'y', 24);
    post.position.set(0, BASE_H + POST_VIS / 2, O_Z);
    g.add(post); this._edges(post, 0x0a0e11, 0.35);

    // ★ 立柱顶部托座（A）：上移一点；水平方向（左右 x、前后 z）各扩到 **2 倍**：
    //   原来 50 × 18 × 30 mm → 现 100 × 18 × 60 mm；中心比原来上移 8 mm
    //   三棱柱长条的后端接在它的**前端中间**（z = 前端 = 下面 HEAD_FWD 计算里）
    const head = this._box(HEAD_W, HEAD_H, HEAD_D, this._metal(0x555f67, 0.45, 0.7));
    head.position.set(0, HEAD_Y, HEAD_Z);
    g.add(head); this._edges(head, 0x0a0e11, 0.45);
    this._headBox = head;

    // ★ 已去掉柱身侧面的螺钉/旋钮（图上的 2）
  }

  // ═══════════════════════════════════════ ③ 三角形刀口（等边三角形）
  _buildKnife() {
    const g = new THREE.Group();
    g.position.set(0, O_Y, KNIFE_Z);
    this.scene.add(g);
    this.knifeGroup = g;

    // ★ 已去掉「物块2」（图上的 1）—— 现在 4 直接接到顶座 3（A）的前端中间。

    // ★ 三棱柱长条（4）：总长 KNIFE_LEN，悬点 O 在中点 → 跨 [KNIFE_BACK, KNIFE_FWD]
    //   后端（KNIFE_BACK）接顶座 3（A）的前端中间（HEAD_FWD = HEAD_Z + HEAD_D/2）
    const S = 0.0064;                      // 等边三角形边长
    const HS = S * Math.sqrt(3) / 2;       // 三角形的高
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);                    // 尖 = 悬点 O
    shape.lineTo(S / 2, -HS);
    shape.lineTo(-S / 2, -HS);
    shape.lineTo(0, 0);
    const KNIFE_DY = -0.0015;              // 稍微下移（m）
    // ★ 三棱柱长条：总长 KNIFE_LEN，**悬点 O 在中间**（摆杆挂中间）
    //   后端 = KNIFE_BACK（= 物块2 前端 / A 前端），前端 = KNIFE_FWD
    const kBack = KNIFE_BACK - KNIFE_Z;    // 局部 z（组原点 z = KNIFE_Z）
    const kFwd = KNIFE_FWD - KNIFE_Z;
    const DEPTH = KNIFE_LEN;
    const geo = new THREE.ExtrudeGeometry(shape, { depth: DEPTH, bevelEnabled: false });
    geo.translate(0, KNIFE_DY, -DEPTH / 2);   // 局部 z 居中 → [kBack, kFwd]
    const mat = this._metal(0xc9d1d8, 0.25, 0.95);
    const knife = new THREE.Mesh(geo, mat);
    knife.castShadow = true; knife.receiveShadow = true;
    g.add(knife);
    this._edges(knife, 0x0a0e11, 0.4);

    // 刀口尖点高亮（悬点标记）—— 跟着三棱柱一起下移
    const tip = new THREE.Mesh(
      new THREE.SphereGeometry(0.0018, 10, 8),
      new THREE.MeshBasicMaterial({ color: 0xffd166 })
    );
    tip.position.set(0, KNIFE_DY, 0);
    g.add(tip);
    this._knifeDy = KNIFE_DY;
  }

  // ═══════════════════════════════════════ ⑧⑨⑩ 摆杆（含 28 孔 + 挡光针）
  _buildRod() {
    // rodPivot 是绕悬点 O 旋转的组
    const pivot = new THREE.Group();
    pivot.position.set(0, O_Y, ROD_Z);
    this.scene.add(pivot);
    this.rodPivot = pivot;

    // 摆杆本体：中心在"重心 G"，长度沿 y
    const rodGroup = new THREE.Group();
    pivot.add(rodGroup);
    this.rodGroup = rodGroup;

    const rodMat = this._metal(0xd8dee4, 0.32, 0.9);
    this.rodMat = rodMat;
    // 摆杆是金属长条，顶部带圆角；直接用盒体
    const body = this._box(ROD_W, ROD_L, ROD_T, rodMat);
    body.position.set(0, 0, 0);         // 本组原点 = 重心 G
    rodGroup.add(body);
    this._edges(body, 0x0a0e11, 0.4);

    // ★ 摆杆刻度尺：每 2 cm 一个孔，对应一条刻线 + 数字（从重心 G 向上下两侧数）
    //   用一张 CanvasTexture 贴在摆杆两面（不是独立 mesh，省 draw call）
    this._addRodScale(rodGroup);

    // 圆孔：在摆杆两面画深色小圆片（孔心距 G 为 h）
    const holeMat = new THREE.MeshBasicMaterial({
      color: 0x11171c, transparent: true, opacity: 0.92,
      side: THREE.DoubleSide, depthWrite: false,
    });
    holeMat.userData.noAdjust = true;
    const holeGeo = new THREE.CircleGeometry(HOLE_R, 20);
    this._holeMeshes = [];
    const holes = [];
    for (let i = 0; i < INSTR.nHolesSide; i++) {
      const v = INSTR.holeMin + i * INSTR.holeStep;
      holes.push(v); holes.push(-v);
    }
    holes.sort((a, b) => a - b);
    for (const hv of holes) {
      // 前表面（+z）和后表面（-z）各一个圆片，看起来像穿孔
      for (const sz of [1, -1]) {
        const m = new THREE.Mesh(holeGeo, holeMat);
        m.position.set(0, hv, sz * (ROD_T / 2 + 0.0004));
        m.renderOrder = 2;
        if (sz < 0) m.rotation.y = Math.PI;
        rodGroup.add(m);
      }
      // 把孔位记下来，供"当前悬点孔高亮"用
      this._holeMeshes.push({ h: hv });
    }

    // 重心标记（小十字 / 红点，在 G 处）—— 便于"重心 G"对照
    const gc = new THREE.Mesh(
      new THREE.CircleGeometry(0.0055, 16),
      new THREE.MeshBasicMaterial({ color: 0xff5a52, transparent: true, opacity: 0.85, depthWrite: false })
    );
    gc.position.set(0, 0, ROD_T / 2 + 0.0006);
    gc.renderOrder = 3;
    this.gcMark = gc;
    rodGroup.add(gc);

    // ★ 正向调节螺钉（径向拧入 +x 侧面，y ≈ ROD_L/2−12mm）：可调 0~10 mm
    const scrMat = this._metal(0xc8a44a, 0.4, 0.85);       // 黄铜色
    const scrHeadMat = this._metal(0xa8873a, 0.45, 0.8);
    const scrG = new THREE.Group();
    scrG.position.set(0, SCREW_Y, 0);
    // 螺杆沿 x（从 −x 穿入 → +x 伸出）；长度 = ROD_W/2 + 伸出量
    // 螺杆：沿 x 从杆内(−ROD_W/2 附近)穿到杆外；默认伸出 5 mm → 外端在 +ROD_W/2+5mm
    const scrRod = new THREE.Mesh(new THREE.CylinderGeometry(SCREW_R, SCREW_R, 0.030, 12), scrMat);
    scrRod.rotation.z = Math.PI / 2;
    scrRod.position.set(0, 0, 0);
    scrRod.castShadow = true; scrRod.receiveShadow = true;
    scrG.add(scrRod);
    const scrHead = new THREE.Mesh(new THREE.CylinderGeometry(0.0042, 0.0042, 0.0026, 16), scrHeadMat);
    const scrWasher = new THREE.Mesh(new THREE.CylinderGeometry(0.0052, 0.0052, 0.0008, 16), this._metal(0x8a949e, 0.4, 0.7));
    scrWasher.rotation.z = Math.PI / 2;
    scrHead.rotation.z = Math.PI / 2;
    scrHead.position.set(0, 0, 0);
    scrHead.castShadow = true;
    scrG.add(scrHead);
    scrWasher.position.set(0, 0, 0);
    scrWasher.castShadow = true;
    scrG.add(scrWasher);
    rodGroup.add(scrG);
    this._screwGroup = scrG; this._screwRod = scrRod; this._screwHead = scrHead; this._screwWasher = scrWasher;
    this.setScrewPos(5);

    // ★ 已去掉挡光针（图上摆杆一端的黑色小圆柱）：摆杆本身摆过来挡住光电门光束即可

    // ★ 已去掉悬点孔的黄色高亮环（图中的黄圈）

    // 初始状态：按 h = H_DEF 摆放（默认**平放在台面上**，见 _applyHang）
    this.setH(this.state.h);
    this._applyHang();
    this.state.rotZ = this.rodPivot.rotation.z;
  }

  /**
   * 选孔：h 带符号。|h| = 悬点 O 到重心 G 的距离（m）。
   *   h > 0：悬点在**重心上方**（挂重心以上的某孔）；
   *   h < 0：把**摆杆倒转 180°**再用另一侧的孔（教材："将摆杆倒转过来，用相同的方法测试"）
   *          —— 倒转后重心仍在悬点下方 |h| 处（稳定的摆），只是摆杆的朝向反过来。
   * 所以 3D 里：重心始终在悬点下方 |h|；h<0 时把摆杆组绕 z 转 π。
   */
  /** ★ 摆杆刻度：每 2 cm 一个孔 → 一条刻线 + 数字（CanvasTexture 贴两面） */
  _addRodScale(rodGroup) {
    const CW = 256, CH = 1024;            // 贴图像素（宽:高 = ROD_W:ROD_L）
    const cv = document.createElement('canvas');
    cv.width = CW; cv.height = CH;
    const c = cv.getContext('2d');
    c.clearRect(0, 0, CW, CH);

    // 纵向映射：画布 y=0 对应摆杆顶（+ROD_L/2），y=CH 对应底（−ROD_L/2）
    const mmPerPxY = (ROD_L * 1000) / CH;   // mm/px（≈0.586）
    const yOf = (hmm) => CH / 2 - hmm / mmPerPxY;   // hmm：相对重心 G 的 mm（+上 / −下）

    c.imageSmoothingEnabled = true;
    // 摆杆底色（与金属色接近，避免"白条")
    c.fillStyle = '#d8dee4';
    c.fillRect(0, 0, CW, CH);

    // 刻线 + 数字：从重心起 ±2 → ±28 cm，每 2 cm 一格
    const xTick0 = 6, xTick1 = 30;        // 左侧刻线 x 范围（px）
    const xNum = 34;                       // 数字起点
    c.strokeStyle = '#5a6672';
    c.fillStyle = '#4a5560';
    c.font = 'bold 19px "Microsoft YaHei", Arial, sans-serif';
    c.textBaseline = 'middle';
    c.lineWidth = 2.2;

    // 最短的刻度线在 j = 0 处（h=0）也可画：只画刻线不写字
    // 重心 G 处：一条细横线 + 标「G」
    {
      const y = yOf(0);
      c.beginPath();
      c.moveTo(xTick0, y); c.lineTo(CW - xTick0, y);
      c.strokeStyle = '#8a96a2';
      c.lineWidth = 1.6;
      c.stroke();
      c.fillStyle = '#8a96a2';
      c.font = 'bold 17px "Microsoft YaHei", Arial, sans-serif';
      c.fillText('G', CW / 2 - 6, y - 16);
      c.font = 'bold 19px "Microsoft YaHei", Arial, sans-serif';
      c.fillStyle = '#4a5560';
    }

    for (let i = 0; i < INSTR.nHolesSide; i++) {
      const hmm = (INSTR.holeMin + i * INSTR.holeStep) * 1000;   // mm（正）
      for (const sgn of [1, -1]) {
        const y = yOf(sgn * hmm);
        // 刻线（短横线，从左边伸到孔边）
        c.beginPath();
        c.moveTo(xTick0, y);
        c.lineTo(xTick1 + 8, y);
        c.lineWidth = 2.4;
        c.strokeStyle = '#5a6672';
        c.stroke();
        // 数字（cm，两位）
        const cmv = Math.round(hmm / 10);
        const txt = String(cmv);
        // 数字放在刻线右方（靠近孔的那侧）；孔在中央 x=128，所以数字要在孔左边
        c.fillText(txt, xNum, y);
      }
    }

    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy?.() || 1;

    // ★ 背面（−z）用**镜像翻转的同一张图**：rotation.y=π 会把贴图左右镜像，
    //   所以先把图在 canvas 里水平翻转一份，两面数字都正着读
    const cv2 = document.createElement('canvas');
    cv2.width = CW; cv2.height = CH;
    const c2 = cv2.getContext('2d');
    c2.translate(CW, 0); c2.scale(-1, 1);
    c2.drawImage(cv, 0, 0);
    const tex2 = new THREE.CanvasTexture(cv2);
    tex2.colorSpace = THREE.SRGBColorSpace;
    tex2.anisotropy = this.renderer.capabilities.getMaxAnisotropy?.() || 1;

    // 贴两面（+z 用 tex，−z 用镜像 tex2）：PlaneGeometry + MeshBasicMaterial（不受光照）
    for (const sz of [1, -1]) {
      const mat = new THREE.MeshBasicMaterial({ map: sz > 0 ? tex : tex2, transparent: false, depthWrite: false });
      mat.userData.noAdjust = true;
      const pl = new THREE.Mesh(new THREE.PlaneGeometry(ROD_W, ROD_L), mat);
      pl.position.set(0, 0, sz * (ROD_T / 2 + 0.0002));
      pl.renderOrder = 1;
      if (sz < 0) pl.rotation.y = Math.PI;
      rodGroup.add(pl);
      this._scaleTexMats = this._scaleTexMats || [];
      this._scaleTexMats.push(mat);
    }
  }

  /** 悬点 O 到重心 G 的距离：|h| + HOLE_R（刀口托在圆孔上边缘，不是孔心） */
  _hungA() { return Math.abs(this.state.h || 0) + HOLE_R; }

  /** ★ 挂到刀口上：pivot 在悬点 O；rodGroup 的 G 在 O 下方 a=H+HOLE_R；h<0 时倒转 180° */
  _hungTransforms() {
    const a = this._hungA();
    return {
      px: 0, py: O_Y, pz: ROD_Z,
      prx: 0, prz: 0,               // pivot 旋转（挂上时由 update() 用摆角 θ 覆盖）
      gx: 0, gy: -a, gz: 0,
      grz: this.state.h < 0 ? Math.PI : 0,   // rodGroup 倒转
    };
  }

  /** ★ 平放在台面上：摆杆躺平（pivot 绕 z 转 90°→杆长沿 x），G 贴着桌面 */
  _tableTransforms() {
    // ★ 平放：杆的**大面 (46×600) 朝上**、厚 6 mm 竖直向上贴桌面（不再嵌进桌面）
    //   euler (−π/2, 0, π/2)：局部 y(长)→−x, 局部 z(厚)→+y, 局部 x(宽)→−z
    //   → rod 中心在 pivot 原点；pivot.y = ROD_T/2 = 3 mm → 底面正贴桌面 y=0
    return {
      px: 0.06, py: ROD_T / 2, pz: 0.30,
      prx: -Math.PI / 2, prz: Math.PI / 2,
      gx: 0, gy: 0, gz: 0,
      grz: 0,
    };
  }

  _applyTf(t) {
    this.rodPivot.position.set(t.px, t.py, t.pz);
    this.rodPivot.rotation.set(t.prx || 0, 0, t.prz || 0);
    this.state.rotZ = t.prz || 0;
    this.rodGroup.position.set(t.gx, t.gy, t.gz);
    this.rodGroup.rotation.z = t.grz || 0;
  }

  /** 当前变换（动画中取插值） */
  _curTf() {
    if (this._hangAnim) {
      const a = this._hangAnim, e = a.t * a.t * (3 - 2 * a.t);
      const L = (k) => a.from[k] + (a.to[k] - a.from[k]) * e;
      const hangAmt = a.to.prz === 0 ? e : 1 - e;   // 0=平放 1=挂上（prz: π/2→0 是挂上）
      return { px: L('px'), py: L('py'), pz: L('pz'), prx: L('prx'), prz: L('prz'),
               gx: L('gx'), gy: L('gy'), gz: L('gz'), grz: L('grz'), hangAmt };
    }
    return { ...(this.state.hung ? this._hungTransforms() : this._tableTransforms()),
             hangAmt: this.state.hung ? 1 : 0 };
  }

  /** ★ 状态：hung=true 挂到刀口；false 平放台面 */
  _applyHang() {
    this._hangAnim = null;
    this._applyTf(this.state.hung ? this._hungTransforms() : this._tableTransforms());
  }

  /**
   * 把摆杆挂到刀口上 / 放下到台面（动画 0.55 s）
   */
  setHung(on, animate = true) {
    on = !!on;
    if (this.state.hung === on && !this._hangAnim) return;
    const from = this._curTf();
    this.state.hung = on;
    const to = on ? this._hungTransforms() : this._tableTransforms();
    if (!animate) { this._hangAnim = null; this._applyTf(to); return; }
    this._hangAnim = { t: 0, dur: 0.55, from, to, th0: this.state.theta || 0 };
  }

  /** 每帧推进"挂杆"动画 */
  _stepHang(dt) {
    const a = this._hangAnim;
    if (!a) return;
    a.t = Math.min(1, a.t + dt / a.dur);
    const e = a.t * a.t * (3 - 2 * a.t);
    const tf = this._curTf();
    // pivot 的 z 转角：平放 π/2 ↔ 挂上 θ（按 e 插值）
    const rotS = a.th0 * e + (Math.PI / 2) * (1 - e);
    tf.prz = a.to.prz === 0 ? rotS : (Math.PI / 2) * e + a.th0 * (1 - e);
    this._applyTf(tf);
    if (a.t >= 1) {
      this._hangAnim = null;
      this._applyTf(this.state.hung ? this._hungTransforms() : this._tableTransforms());
    }
  }

  setH(h) {
    this.state.h = h;
    // ★ 刀口托在圆孔的**上边缘**（不是孔心）：悬点 O 到重心 G 的距离 = |h| + HOLE_R
    if (this.state.hung) {
      const t = this._hungTransforms();          // 挂上：立即按新 h 重新定位（θ 由下一帧 update 设置）
      this._applyTf(t);
    }
    // 平放：只更新 state.h（挂上时生效）
  }

  _updateRodVisual() {
    if (!this.rodGroup) return;
  }

  /** ★ 调节螺钉位置 s（mm，0~10）：改变螺杆/钉头沿 +x 的伸出量（0 → 几乎与杆面平，10 → 伸出 10 mm 一侧） */
  setScrewPos(mm) {
    if (!this._screwGroup) return;
    const s = Math.min(10, Math.max(0, mm)) / 1000;
    // 杆半宽 = ROD_W/2（0.023）；钉头外端 = ROD_W/2 + s（s=0 → 平齐）
    const headX = ROD_W / 2 + s;
    this._screwHead.position.x = headX;
    if (this._screwWasher) this._screwWasher.position.x = headX - 0.0016;
    // 螺杆长 0.030，右端 = headX − 0.0012（埋进头里）→ 中心 = 右端 − 0.015
    this._screwRod.position.x = headX - 0.0012 - 0.015;
  }

  // ═══════════════════════════════════════ 光电门（摆杆侧面，开口朝摆杆，检测处水平，三向可调）
  _buildGate() {
    // gateGroup 的原点 = **光束中心**
    const g = new THREE.Group();
    g.position.set(GATE_X0, GATE_Y0, GATE_Z0);
    this.scene.add(g);
    this.gateGroup = g;

    const bodyMat = this._metal(0x232c33, 0.65, 0.2);
    const armLen = GATE_ARMLEN;   // 臂长（x 方向，从光束向 +x 伸）
    const armH = GATE_ARMH;       // 臂高（y）
    const armZ = GATE_ARMZ;       // 臂厚（z）
    // ★ **恢复两臂门（U 形）**：前后两臂各一（z = ±(gapZ/2+armZ/2)），沿 x 从 x=−0.004 伸到 +armLen，
    //   背板把两臂连起来。门体是"叉"形，摆杆从两臂之间穿过 —— 摆杆若碰臂/背板就是**碰撞**（物理解算：停下 + 提示）。
    const gapZ = GATE_GAPZ;
    for (const sz of [1, -1]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(armLen - GATE_ARMX0, armH, armZ), bodyMat);
      arm.position.set((armLen + GATE_ARMX0) / 2, 0, sz * (gapZ / 2 + armZ / 2));
      arm.castShadow = true; arm.receiveShadow = true;
      g.add(arm); this._edges(arm, 0x0a0e11, 0.5);
    }
    // 背板（竖直，把两臂连起来）在 x = armLen 端
    const back = this._box(GATE_BACKW, armH + GATE_BACKH, gapZ + 2 * armZ + 2 * GATE_BACKH, bodyMat);
    back.position.set(armLen, 0, 0);
    g.add(back); this._edges(back, 0x0a0e11, 0.5);
    // 背板外侧的小轴（连杆的接点）
    this._gateKnob = new THREE.Mesh(new THREE.SphereGeometry(0.004, 10, 8), this._metal(0x8a949e, 0.3, 0.9));
    this._gateKnob.position.set(armLen + GATE_BACKW / 2, 0, 0);
    g.add(this._gateKnob);

    // ★ 红外光束：**水平**（沿 z），穿在前后两臂之间（x=0, y=0），长度 = 两臂内侧面间距
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0006, 0.0006, gapZ, 6),
      new THREE.MeshBasicMaterial({ color: 0xff5a52 })
    );
    beam.rotation.x = Math.PI / 2;       // 沿 z 水平
    beam.position.set(0, 0, 0);
    this.gateBeam = beam;
    g.add(beam);

    // ★ 光电门连杆 = **三根杆**（立柱 → 右 → 前 → 左 → 光电门），每帧按门位置重算：
    //    杆1：立柱向右（+x）伸出
    //    杆2：再向前（+z）伸出
    //    杆3：再向左（−x）伸出，连到光电门背板
    const rodMat = this._metal(0x8a949e, 0.4, 0.8);
    const mkArm = () => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 0.1, 10), rodMat);
      m.castShadow = true;
      this.scene.add(m);
      return m;
    };
    this._gateArm1 = mkArm();
    this._gateArm2 = mkArm();
    this._gateArm3 = mkArm();
    // 立柱上的夹块（抱在立柱上，随 gateY 上下）
    this._gateClamp = this._box(0.040, 0.020, 0.036, bodyMat);
    this.scene.add(this._gateClamp);
    // 杆2 与杆3 的接头小方块（拐角处）
    this._gateJ1 = this._box(0.012, 0.012, 0.012, bodyMat);
    this.scene.add(this._gateJ1);
    this._gateJ2 = this._box(0.012, 0.012, 0.012, bodyMat);
    this.scene.add(this._gateJ2);

    // ★ 信号线：从光电门 → 桌面上的**计数器**（自然弯曲的线，每次门移动后重算样条 + 管）
    this._wireMat = new THREE.MeshStandardMaterial({ color: 0x1a1d20, roughness: 0.8, metalness: 0.1 });
    this._gateWire = null;
    // 计数器（放在底座旁、桌面右侧）
    this._buildCounter();

    this._placeGate();
  }

  /** 桌面上的计数器盒（接收光电门信号） */
  _buildCounter() {
    const cg = new THREE.Group();
    this.scene.add(cg);
    this.counterGroup = cg;

    const x0 = 0.30, y0 = 0.0, z0 = 0.16;     // 桌面（底座旁）—— ★ 方向修正：回到最初位置
    const bodyMat = this._metal(0x2b343b, 0.6, 0.3);
    const W = 0.135, H = 0.075, D = 0.105;
    const box = this._box(W, H, D, bodyMat);
    box.position.set(x0, H / 2, z0);
    cg.add(box); this._edges(box, 0x0a0e11, 0.5);

    // 屏幕（深色，发光数字用 canvas 贴图绘制）
    this._counterCv = document.createElement('canvas');
    this._counterCv.width = 256; this._counterCv.height = 96;
    const c = this._counterCv.getContext('2d');
    c.fillStyle = '#0a1418'; c.fillRect(0, 0, 256, 96);
    c.fillStyle = '#53ffc4'; c.font = 'bold 46px Consolas, monospace';
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('--/10', 128, 50);
    this._counterTex = new THREE.CanvasTexture(this._counterCv);
    this._counterTex.colorSpace = THREE.SRGBColorSpace;
    const scr = new THREE.Mesh(
      new THREE.PlaneGeometry(0.085, 0.032),
      new THREE.MeshBasicMaterial({ map: this._counterTex })
    );
    scr.position.set(x0 - 0.008, H * 0.62, z0 + D / 2 + 0.0006);
    cg.add(scr);
    this._counterScreen = scr;

    // 两个按钮（小球/圆柱突起）：「次数」「测量」
    const btnMat = this._metal(0x8a949e, 0.4, 0.7);
    const mkBtn = (bx, label) => {
      const b = this._cyl(0.008, 0.007, btnMat, 'z', 18);
      b.position.set(x0 + bx, H * 0.22, z0 + D / 2 + 0.0035);
      cg.add(b);
      this._edges(b, 0x0a0e11, 0.5);
    };
    mkBtn(-0.035, '次数');
    mkBtn(0.015, '测量');
  }

  /** 把计数器 3D 屏的字改成当前显示 */
  setCounterText(txt) {
    if (!this._counterCv) return;
    const c = this._counterCv.getContext('2d');
    c.fillStyle = '#0a1418'; c.fillRect(0, 0, 256, 96);
    c.fillStyle = '#53ffc4'; c.font = 'bold 44px Consolas, monospace';
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(txt, 128, 50);
    if (this._counterTex) this._counterTex.needsUpdate = true;
  }

  /**
   * 把光电门摆到 (GATE_X0 + gateX, GATE_Y0 + gateY, ROD_Z + gateZ) 并更新连杆 + 信号线。
   */
  _placeGate() {
    if (!this.gateGroup) return;
    const gx = GATE_X0 + (this.state.gateX || 0);
    const gy = GATE_Y0 + (this.state.gateY || 0);
    const gz = GATE_Z0 + (this.state.gateZ || 0);   // ★ 默认在摆杆平面后方 18 mm
    this._gateAbsX = gx;
    this.gateGroup.position.set(gx, gy, gz);

    // ★ 三根连杆：
    //   杆1：立柱 (0, gy, O_Z) → 向右到 (ex, gy, O_Z)
    //   杆2：→ 向前到 (ex, gy, gz)
    //   杆3：→ 向左到门背板接点 (gx+0.060, gy, gz)
    const ex = gx + GATE_ARMLEN + 0.030; // 右侧拐点的 x（比门背板更右 30 mm）
    const P = (x, y, z) => new THREE.Vector3(x, y, z);
    const A1 = P(0, gy, O_Z), B1 = P(ex, gy, O_Z);
    const B2 = P(ex, gy, gz);
    const B3 = P(gx + GATE_ARMLEN, gy, gz);
    const seg = (m, a, b) => {
      if (!m) return;
      const d = new THREE.Vector3().subVectors(b, a);
      const L = Math.max(0.005, d.length());
      m.scale.set(1, L / 0.1, 1);
      m.position.copy(a).addScaledVector(d, 0.5);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
      m.visible = L > 0.006;
    };
    seg(this._gateArm1, A1, B1);
    seg(this._gateArm2, B1, B2);
    seg(this._gateArm3, B2, B3);
    if (this._gateClamp) this._gateClamp.position.set(0, gy, O_Z);
    if (this._gateJ1) this._gateJ1.position.copy(B1);
    if (this._gateJ2) this._gateJ2.position.copy(B2);

    // ★ 信号线：门背板 → 桌面计数器（自然弯曲）
    this._updateWire(gx + GATE_ARMLEN + GATE_BACKW / 2, gy, gz);
  }

  /** ★ 自然弯曲的信号线：门背板 → 计数器左侧面（CatmullRomCurve3 + TubeGeometry） */
  _updateWire(wx, wy, wz) {
    if (!this._wireMat) return;
    // ★ 端点落在计数器盒的**左侧面**上（x = x0 − W/2 = 0.30 − 0.0675 = 0.2325）
    const x0 = 0.30, z0 = 0.16;   // ★ 与 _buildCounter 同源
    const Wc = 0.135, Hc = 0.075, Dc = 0.105;
    const c0 = new THREE.Vector3(x0 - Wc / 2 - 0.001, Hc * 0.45, z0);   // 计数器左侧面插口
    this._counterJack = c0;
    const w1 = new THREE.Vector3(wx, wy, wz);
    if (!this.counterGroup) return;
    // 控制点：从门背板出来 → 下垂靠近桌面 → 弯到计数器
    const mid = new THREE.Vector3(
      (w1.x + c0.x) / 2 + 0.02,
      0.012 + 0.012 * Math.abs(Math.sin(w1.x * 37)),      // 最低点略高于桌面
      (w1.z + c0.z) / 2 + 0.03,
    );
    const p1 = new THREE.Vector3(w1.x + 0.012, w1.y - 0.030, w1.z + 0.012);
    const p2 = new THREE.Vector3((w1.x + mid.x) / 2 + 0.01, 0.06, (w1.z + mid.z) / 2 + 0.04);
    const p3 = new THREE.Vector3(mid.x, 0.014, mid.z);
    const p4 = new THREE.Vector3(c0.x - 0.045, 0.03, c0.z + 0.012);
    const curve = new THREE.CatmullRomCurve3([w1, p1, p2, p3, p4, c0], false, 'catmullrom', 0.5);
    const geo = new THREE.TubeGeometry(curve, 64, 0.0016, 6, false);
    if (this._gateWire) {
      this._gateWire.geometry.dispose();
      this._gateWire.geometry = geo;
    } else {
      this._gateWire = new THREE.Mesh(geo, this._wireMat);
      this.scene.add(this._gateWire);
    }
  }

  /** 移动光电门到指定 x（相对立柱） */
  setGateX(x) {
    this.state.gateX = x;
    this._placeGate();
  }
  setGate(x, y, z) {
    if (x !== undefined) this.state.gateX = x;
    if (y !== undefined) this.state.gateY = y;
    if (z !== undefined) this.state.gateZ = z;
    this._placeGate();
  }

  // ═══════════════════════════════════════ ★ 几何判定（挡光 / 碰撞）
  /** 摆杆四个角（世界 x-y，绕悬点 O 转 θ） */
  _rodCorners(th) {
    const a = this._hungA();
    const hw = ROD_W / 2, hl = ROD_L / 2;
    const ly = [ -a - hl, -a + hl ];
    const pts = [];
    for (const y of ly) for (const x of [-hw, hw]) {
      pts.push([ x * Math.cos(th) - y * Math.sin(th), O_Y + x * Math.sin(th) + y * Math.cos(th) ]);
    }
    return pts;
  }

  /**
   * ★ 穿模判定（几何全量）：杆(4 角 OBB) 与 门体（梁 x∈[gx+ARMX0, gx+ARMLEN]、y∈gy±ARMH/2；
   *   背板 x∈[gx+ARMLEN−BACKW, gx+ARMLEN]、y∈gy±(ARMH+BACKH)/2）是否**真的重叠**——z 向严格重叠。
   *   ★ 只算"杆的实体"（宽 ROD_W=46mm、厚 6mm）；不取 ARM 起点后的"检测处"，避免误报正常挡光。
   *   返回空 = 不穿模；返回矩形列表 = 穿模位置。
   */
  _gateSolidRects() {
    if (!this.gateGroup) return [];
    const p = this.gateGroup.position;
    const zr0 = ROD_Z - ROD_T / 2, zr1 = ROD_Z + ROD_T / 2;
    const zOv = (a, b) => a < zr1 && b > zr0;          // 严格重叠（含边界相等不算）
    const out = [];
    // ★ 碰撞体 = 门体实体（两臂 + 背板），逐个判断其 z 范围与摆杆 z 是否重叠：
    //   臂：z ∈ gz±(gapZ/2+armZ/2) 两侧，厚 armZ；背板：z ∈ gz±(gapZ/2+armZ)。
    //   默认 gateZ=−8（gz=0.024）时两臂 z 不重叠 → 不判撞、挡光正常（0.42°~5°）；
    //   推近（gateZ −14..−4）或推远（+20..+28）时门体 z 与杆重叠 → 判撞停。
    const ac = GATE_GAPZ / 2 + GATE_ARMZ / 2;
    const armY0 = p.y - GATE_ARMH / 2, armY1 = p.y + GATE_ARMH / 2;
    if (zOv(p.z + ac - GATE_ARMZ / 2, p.z + ac + GATE_ARMZ / 2)) {
      out.push({ x0: p.x + GATE_ARMX0, x1: p.x + GATE_ARMLEN, y0: armY0, y1: armY1 });
    }
    if (zOv(p.z - ac - GATE_ARMZ / 2, p.z - ac + GATE_ARMZ / 2)) {
      out.push({ x0: p.x + GATE_ARMX0, x1: p.x + GATE_ARMLEN, y0: armY0, y1: armY1 });
    }
    const bh = (GATE_ARMH + GATE_BACKH) / 2, bz = (GATE_GAPZ + 2 * GATE_ARMZ + 2 * GATE_BACKH) / 2;
    if (zOv(p.z - bz, p.z + bz)) {
      out.push({ x0: p.x + GATE_ARMLEN - GATE_BACKW, x1: p.x + GATE_ARMLEN, y0: p.y - bh, y1: p.y + bh });
    }
    return out;
  }

  /** 杆实体是否与门体相交（全量、不做检测处豁免）—— 用来保证"任何位置都不穿模" */
  rodPenetratesGate(th) {
    if (!this.state.hung) return false;
    const c = this._rodCorners(th);
    for (const r of this._gateSolidRects()) if (this._obbAabb(c, r)) return true;
    return false;
  }
  /** 门位置是否与摆杆过近（会在摆幅内穿模）—— 用最大摆角 ±θ₀ 与 θ=0 三点检查 */
  gateTooClose() {
    if (!this.state.hung) return false;
    const a = this._amp();
    for (const th of [-a, 0, a]) if (this.rodPenetratesGate(th)) return true;
    return false;
  }

  /** OBB(4 角) 与 AABB 是否相交（分离轴：x、y 轴 + OBB 自身两轴 e1、e2） */
  _obbAabb(c, b) {
    const e1 = [c[1][0] - c[0][0], c[1][1] - c[0][1]];
    const e2 = [c[2][0] - c[1][0], c[2][1] - c[1][1]];
    const n1 = Math.hypot(e1[0], e1[1]) || 1, n2 = Math.hypot(e2[0], e2[1]) || 1;
    const ax = [[1, 0], [0, 1], [e1[0] / n1, e1[1] / n1], [e2[0] / n2, e2[1] / n2]];
    const bc = [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]];
    for (const [ux, uy] of ax) {
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const [x, y] of c) { const t = x * ux + y * uy; if (t < a0) a0 = t; if (t > a1) a1 = t; }
      for (const [x, y] of bc) { const t = x * ux + y * uy; if (t < b0) b0 = t; if (t > b1) b1 = t; }
      if (a1 < b0 || b1 < a0) return false;
    }
    return true;
  }

  /** ★ 摆杆在摆角 θ 时是否**碰到光电门**（杆实体与门体真的重叠 = 穿模 → 立即停摆提示"位置不合适"） */
  rodHitsGate(th) {
    return this.rodPenetratesGate(th);
  }
  /** 最大摆角 θ₀（rad） */
  _amp() { return INSTR.ampDeg * Math.PI / 180; }
  /**
   * ★ 碰撞判据（精简版，避免误报）：**只在摆杆摆到最大摆角 θ₀ 处**检查是否压到门体——
   *   · 杆在摆幅内（|θ| ≤ θ₀）部分覆盖检测区属正常挡光（不算撞）；
   *   · 只有杆**到达 θ₀** 还压到门体（门被推近到杆扫过的范围内）才判撞 → 停下提示。
   *   比"杆实体与门体任意重叠即撞"更保守：默认门（门在杆后 −8mm，z 不重叠）永不误报；
   *   实测 gateZ ≤ −14（门被推到杆后 z 重叠）或 gateZ ≥ +28 时判撞。
   */
  rodAmplitudeHits() {
    if (!this.state.hung) return false;
    const a = this._amp();
    return this.rodPenetratesGate(a) || this.rodPenetratesGate(-a);
  }

  /**
   * ★ 挡光"余量"（>0 被挡）：0.023 − |lx|，lx 为光束点在摆杆宽度方向上的偏移。
   *   用于上升沿时刻的线性插值（提高 t_cross 精度）。不挡/不满足 z 时返回 −1。
   */
  gateBlockScore(th) {
    if (!this.state.hung || !this.gateGroup) return -1;
    const p = this.gateGroup.position;
    // ★ 两臂门：光束沿 z 跨 gz±(gapZ/2)；与摆杆 z∈[ROD_Z±ROD_T/2] 重叠才可能被挡
    const zb = GATE_GAPZ / 2 + 0.001;
    if (!(p.z - zb < ROD_Z + ROD_T / 2 && p.z + zb > ROD_Z - ROD_T / 2)) return -1;
    const dx = p.x, dy = p.y - O_Y;
    const lx = dx * Math.cos(th) + dy * Math.sin(th);
    const ly = -dx * Math.sin(th) + dy * Math.cos(th);
    const yy = ly + this._hungA();
    if (Math.abs(yy) > ROD_L / 2) return -1;
    // 在杆长范围内：返回带符号余量（正=已挡；负=尚未挡，但仍在杆的 y 范围里）→ 供上升沿插值
    return Math.max(-0.5, ROD_W / 2 - Math.abs(lx));
  }

  /** ★ 摆杆在摆角 θ 时是否**挡住光电门的光束**（光束点在摆杆矩形内 + z 上重叠） */
  gateBlockedAt(th) {
    if (!this.state.hung || !this.gateGroup) return false;
    const p = this.gateGroup.position;
    // ★ 两臂门：光束沿 z 跨 gz±(gapZ/2)；与摆杆 z 重叠才可能被挡
    const zb = GATE_GAPZ / 2 + 0.001;
    if (!(p.z - zb < ROD_Z + ROD_T / 2 && p.z + zb > ROD_Z - ROD_T / 2)) return false;
    // 把光束点（x=p.x, y=p.y）逆旋转到摆杆坐标
    const dx = p.x, dy = p.y - O_Y;
    const lx = dx * Math.cos(th) + dy * Math.sin(th);
    const ly = -dx * Math.sin(th) + dy * Math.cos(th);
    const yy = ly + this._hungA();       // rodGroup 偏移 −a → 杆内局部
    return Math.abs(lx) <= ROD_W / 2 && Math.abs(yy) <= ROD_L / 2;
  }

  // ═══════════════════════════════════════ 状态 → 场景
  update(st) {
    this.state = { ...this.state, ...st };
    const th = this.state.theta || 0;
    // ★ 挂上时才按摆角 θ 转；平放时 pivot 转 π/2（躺）；挂杆动画期间由 _stepHang 控制
    if (this.rodPivot && !this._hangAnim) {
      if (this.state.hung) this.rodPivot.rotation.set(0, 0, th);
      else this.rodPivot.rotation.set(-Math.PI / 2, 0, Math.PI / 2);
      this.state.rotZ = this.rodPivot.rotation.z;
    }
    // 光电门光束：摆杆挡住时变亮（几何判定：光束点是否落在摆杆矩形内）
    if (this.gateBeam) {
      const blocked = this.gateBlockedAt(th);
      this.gateBeam.material.color.setHex(blocked ? 0x53ffc4 : 0xff5a52);
    }
  }

  /** 摆杆下端（原挡光针处）的世界 x（供判断是否过门） */
  pinX() {
    // 取摆杆下端处 (rodGroup 局部 y = -ROD_L/2 - 0.010)，rodGroup 再偏移 (0, −h)；
    // 绕 z 转 θ 后：x' = 0·cosθ − y·sinθ = −y·sinθ
    const th = this.state.rotZ || 0;   // 用状态里的旋转（不依赖 three 的 matrix 是否已更新）
    const yRelO = (this.rodGroup ? this.rodGroup.position.y : 0) + (-ROD_L / 2 - 0.010);
    return -Math.sin(th) * yRelO;
  }

  // ═══════════════════════════════════════ 视角
  setView(name) {
    // ★ 光电门视角：目标点 = 门的实际位置（随 gateY 调节走）
    const gy = this.gateGroup ? this.gateGroup.position.y : GATE_Y0;
    const V = {
      iso:   { p: [1.05, 1.25, 2.30], t: [0.00, 0.18, 0.03] },
      rod:   { p: [0.34, 0.46, 0.92], t: [0.00, 0.38, 0.042] },
      knife: { p: [0.18, 0.82, 0.34], t: [0.00, 0.66, 0.042] },
      gate:  { p: [0.30, gy + 0.16, 0.42], t: [0.02, gy, 0.042] },
      top:   { p: [0.04, 1.90, 0.40], t: [0.00, 0.36, 0.042] },
    }[name] || null;
    if (!V) return;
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
    this._stepHang(dt);
    this._stepCam(dt);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  dispose() { this._stopped = true; }
}
