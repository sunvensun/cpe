/**
 * 波尔共振仪 —— 三维装置（1:1 尺度，1 单位 = 1 m）
 *
 * ★ 摆轮（左侧）按**仪器实物图**重画，不再照教材示意图：
 *   · 实心黑盘，盘面 6 个**白色盲孔**（指拨孔，不是通孔）
 *   · 盘面同心圆纹（轧制纹理），**没有十字辐条**
 *   · 指针是**细黑灰锥形针**，从轮心向外、端部带尖，落在刻度带缺口里
 *   · 外刻度带：0° 在正上方、±140° 向下，每 20° 标数字、每 2° 一道刻线
 *   · 蜗卷弹簧在**盘前**（盘心附近的小发条，外端锁在摇杆上）
 *   · 阻尼线圈在**盘正下方**、紧贴轮缘，侧面丝印「电磁线圈」
 *   · 摇杆下端横向伸出**连杆**，一路接到电机前面板转盘的偏心销（没有中间横梁）
 *
 * ★ 摆轮**竖立**，轴线沿 z（垂直于仪器正面），正面看到的是整个圆盘。
 * ★ 连杆把电机的偏心轮运动变成小角度往复摆动，通过蜗卷弹簧施加**简谐力矩**。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { INSTR } from '../core/instr.js';
import { theme } from '../ui/theme.js';

const D2R = Math.PI / 180;

// ══════════════ 关键尺寸（m）
const BASE_W = 0.78, BASE_D = 0.38, BASE_H = 0.045;
const WHEEL_R = 0.150;                    // 摆轮半径（φ300）
const WHEEL_T = 0.004;                    // 摆轮厚度（薄盘，与刻度环同厚）★ 6→4 mm（用户要求再薄一点）
const WHEEL_Y = BASE_H + 0.185;           // 轮心高度
const WHEEL_Z = -0.015;                   // 轮面所在 z（略靠后）
const WHEEL_X = -0.055;                   // 摆轮偏左，右侧留给电机与传感器（实物布置）

// 支撑架
const POST_H = WHEEL_Y - BASE_H;

// 阻尼线圈（U 形，夹住轮缘正下方）
const COIL_Y = BASE_H + 0.030;
const COIL_R = 0.030;

// 外刻度盘（贴在摆轮正面之前，固定不动）
const DIAL_R = WHEEL_R * 1.28;                     // 刻度环外径
const SPRING_R1 = 0.046;                          // 蜗卷弹簧外半径（盘心附近，外圈盘面留给指针）
// ★ 偏心量 = 摇杆臂长 × tan(θ₀) = 157 mm × tan11° ≈ 30.5 mm
//   （曾一度误把摇杆臂长当成 202 mm —— 那是把轮心高度记成 275 mm 造成的，实际 WHEEL_Y=230 mm）
const CRANK_E = 0.0305;
const DIAL_Z = WHEEL_Z;                              // ★ 与摆轮**同一平面**（实物：刻度环套在摆轮外，共面）

// 电机与连杆（驱动）
const MOTOR_X = 0.315, MOTOR_Z = -0.0255; // 底板右端；z 前移使**偏心盘表面**几乎与摇杆端同平面（销只需露出 12 mm）
// ★ 电机中心不能与摇杆下端等高（0.073）：摇杆下端离底座只有 28 mm，电机（半径 24 mm）会撞底座。
//   实物里连杆本来就是**略微上倾**的：从摇杆下端(0.073)连到电机销(0.105)，倾角仅 ≈5°。
const MOTOR_Y = 0.105;
const ROD_Y = BASE_H + 0.028;             // 连杆横段的高度（穿过阻尼线圈下方）
const ARM_LEN = WHEEL_Y - ROD_Y;         // 摇杆长臂：轮心 → 摇杆下端 = 157 mm（真实几何）
const ROD_Z = WHEEL_Z + WHEEL_T / 2 + 0.006;    // 连杆贴着盘前

// 传感器
const SENS_X = 0.360, SENS_Z = -0.062;   // 右侧；★ 往内收，砝码(右侧 +30mm)才落在底板内、不被浮窗挡住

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
    this._unit = new THREE.SphereGeometry(1, 14, 10);   // 球体单位几何（缩放成椭球画"阴影"）
    this._initRenderer();
    this._initScene();
    this._applyYaw();                                   // ★ 先建旋转组，后续部件直接挂进去
    this._buildBase();
    this._buildStand();
    this._buildWheel();
    this._buildDial();
    this._buildCoil();
    this._buildSpring();
    this._buildRod();
    this._buildDrive();
    this._buildSensor();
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
    this.camera.position.set(0.700, 1.040, 0.810);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 0.15;
    this.controls.maxDistance = 3;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(0.020, 0.200, 0.000);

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
      // ★ 三种档位：noAdjust = 原样不动（弹簧等必须保色的件）、nolight = 浅色略提、
      //   其余按明度分流（深色 ×2.6 / 浅色 ×0.62）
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
  litBasic(hex, mix = 0.25) {
    const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(1 - mix) });
    this._reg(m, hex);
    return m;
  }

  // ═══════════════════════════════════════ ① 底座
  _buildBase() {
    const g = new THREE.Group();
    this._yawGroup.add(g);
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
    this._yawGroup.add(g);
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

  // ═══════════════════════════════════════ ⑦ 摆轮（+ ⑥ 指拨孔）—— 按实物图重画
  _buildWheel() {
    // ★ 摆轮是**绕 z 轴转**的圆盘：用 Group 包住，pivot 在轮心
    const pivot = new THREE.Group();
    pivot.position.set(WHEEL_X, WHEEL_Y, WHEEL_Z);
    this._yawGroup.add(pivot);
    this.wheelPivot = pivot;

    // 轮体（黑色金属盘）—— ★ 盘面上挖 6 个**真正的通孔**
    // ★ 浅色主题下这个盘**要保持深色**（真实摆轮就是黑色阳极氧化盘）。
    //   主题的"按明度分流"规则会把暗色件 ×2.6 提亮，直接把它提成白色 → 盘面看不见。
    const wheelMat = this._metal(0x23282d, 0.52, 0.35);
    wheelMat.userData.nolight = true;

    // ★★ 通孔必须用 **Shape + 孔 Path + Extrude**：用实心圆柱再贴一张"白圆片"来假装，
    //    透过去看到的永远是那块白片（上一版就是这么错的），孔后面有什么全看不见。
    const HOLE_R = 0.0355, HOLE_YZ = WHEEL_R * 0.636;
    const discShape = new THREE.Shape();
    discShape.absarc(0, 0, WHEEL_R, 0, Math.PI * 2, false);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + Math.PI / 2;
      const cx = Math.cos(a) * HOLE_YZ, cy = Math.sin(a) * HOLE_YZ;
      const hole = new THREE.Path();
      hole.absarc(cx, cy, HOLE_R, 0, Math.PI * 2, true);   // true = 反向，挖洞
      discShape.holes.push(hole);
    }
    const discGeo = new THREE.ExtrudeGeometry(discShape, {
      depth: WHEEL_T, bevelEnabled: false, curveSegments: 48, steps: 1,
    });
    discGeo.translate(0, 0, -WHEEL_T / 2);
    const disc = new THREE.Mesh(discGeo, wheelMat);
    disc.castShadow = true; disc.receiveShadow = true;
    pivot.add(disc);
    // 轮廓线（外圆 + 6 个孔的圆边都有，EdgesGeometry 会按 30° 折角挑出来）
    const discEdges = new THREE.LineSegments(
      new THREE.EdgesGeometry(discGeo, 30),
      new THREE.LineBasicMaterial({ color: 0x0a0e11, transparent: true, opacity: 0.55 })
    );
    pivot.add(discEdges);

    // 轮缘（亮边，实物图上盘缘有一圈抛光带）
    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(WHEEL_R - 0.004, 0.0045, 10, 72),
      this._metal(0xd6dde3, 0.26, 0.9)
    );
    rim.position.z = WHEEL_T / 2;
    pivot.add(rim);
    const rim2 = rim.clone();
    rim2.position.z = -WHEEL_T / 2;
    pivot.add(rim2);

    // ★ 盘面不再画同心圆周线 —— 那几圈纯装饰、没有物理含义，实物盘面是平的。
    //   （原先为了"仿真轧制纹理"加过 4 个 TorusGeometry，已删）

    // ★ ⑥ 6 个孔：**已经是真的洞了**（ExtrudeGeometry 挖出来的），
    //   只需在孔壁加一圈深色内衬，让孔的"厚度"看得出来（否则从侧面看像是没有孔壁）。
    const holeWallMat = this._metal(0x39434a, 0.55, 0.55);   // 薄盘孔壁：中灰，不要近黑（否则一圈黑箍）
    holeWallMat.userData.nolight = true;
    this._reg(holeWallMat, 0x39434a);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + Math.PI / 2;
      const cx = Math.cos(a) * HOLE_YZ, cy = Math.sin(a) * HOLE_YZ;
      const wall = new THREE.Mesh(
        new THREE.CylinderGeometry(HOLE_R, HOLE_R, WHEEL_T + 0.0004, 40, 1, true), holeWallMat
      );
      wall.rotation.x = Math.PI / 2;
      wall.position.set(cx, cy, 0);
      wall.material.side = THREE.DoubleSide;
      pivot.add(wall);
      // 孔口的细暗边（正面看孔壁就是一圈暗色；没有它孔缘会显得"发白、不像洞"）
      for (const zz of [WHEEL_T / 2, -WHEEL_T / 2]) {
        const lip = new THREE.Mesh(
          new THREE.RingGeometry(HOLE_R * 1.0, HOLE_R * 1.06, 40),
          new THREE.MeshBasicMaterial({ color: 0x0d1114, transparent: true, opacity: 0.45, depthWrite: false })
        );
        lip.position.set(cx, cy, zz + (zz > 0 ? 0.0005 : -0.0005));
        pivot.add(lip);
      }
    }

    // 中心轴套（盘心被弹簧盖住一半，做成深色小凸台即可）
    const hub = this._cyl(0.024, WHEEL_T + 0.008, this._metal(0x555f67, 0.42, 0.72), 'z', 28);
    hub.position.z = 0.001;
    pivot.add(hub);

    // ⑨ 转轴（伸出到支撑架两侧）
    const shaft = this._cyl(0.007, 0.080, this._metal(0x8d99a3, 0.3, 0.9), 'z', 16);
    pivot.add(shaft);

    // ★ 指针：**白色、直接画在摆轮盘面上**（不是悬空的深色金属针）
    //   白色在黑色阳极氧化盘上对比最强，实物就是白色丝印指针。
    //   ★ 针沿 **+y**（正上方）指向 0°，随摆轮一起转 —— 静止时指针正好指刻度 0°。
    const ptrMat = new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.96,
      side: THREE.DoubleSide, depthWrite: false,
    });
    ptrMat.userData.noAdjust = true;              // 白色不参与主题提亮/压暗
    this._reg(ptrMat, 0xffffff);
    const PH = 0.0030;                     // 针半宽 6 mm（画在盘上，比金属针略宽才看得清）
    const P0 = 0.006;                       // 起于轮心旁
    const P1 = WHEEL_R * 1.05;              // ★ 针尖**超出摆轮一点**（1.05R，仍在刻度环 1.10R 内侧）
    const s = new THREE.Shape();
    s.moveTo(-PH, P0);
    s.lineTo(PH, P0);
    s.lineTo(PH * 0.75, P1 - 0.030);
    s.lineTo(0.0004, P1);                   // 针尖（正上方 = 刻度 0°）
    s.lineTo(-PH * 0.75, P1 - 0.030);
    s.closePath();
    const ptrGeo = new THREE.ShapeGeometry(s, 12);   // 平面图形，不挤出
    // ★ 贴面：抬到盘面之上 0.6 mm 避免 z-fighting；针是"画在盘上"的，不要浮高
    const ptr = new THREE.Mesh(ptrGeo, ptrMat);
    ptr.position.set(0, 0, WHEEL_T / 2 + 0.0006);
    ptr.renderOrder = 3;
    pivot.add(ptr);
    // 针根一个白色小圆盘（遮住轮心轴套，让指针"长"在中心）
    const boss = new THREE.Mesh(new THREE.CircleGeometry(0.012, 28), ptrMat);
    boss.position.set(0, 0, WHEEL_T / 2 + 0.0007);
    boss.renderOrder = 3;
    pivot.add(boss);
  }

  // ═══════════════════════════════════════ ④ 外刻度盘（固定不动）—— 按实物图：0° 在正上方、±140° 向下
  _buildDial() {
    const g = new THREE.Group();
    g.position.set(WHEEL_X, WHEEL_Y, DIAL_Z);
    this._yawGroup.add(g);
    this.dialGroup = g;

    const cv = document.createElement('canvas');
    cv.width = 1024; cv.height = 1024;
    this._dialCv = cv;
    this._dialTex = this._tex(cv);

    // ★ 刻度盘是**一圈真正的圆环**（外圈刻度环），不是贴在轮缘上的窄刻线：
    //   内径 1.02R（与摆轮之间留缝）、外径 1.19R，环面带底色、内外各一道金属护圈。
    const R_IN = WHEEL_R * 1.10, R_OUT = WHEEL_R * 1.28;
    this._dialRIn = R_IN; this._dialROut = R_OUT;

    const mat = new THREE.MeshBasicMaterial({ map: this._dialTex, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const ringGeo = new THREE.RingGeometry(R_IN, R_OUT, 160, 1);
    const band = new THREE.Mesh(ringGeo, mat);
    g.add(band);
    // RingGeometry 的 UV 是"极坐标展开"，要用对齐圆环的贴图映射
    this._fixRingUV(ringGeo, R_OUT);
    this._repaintDial();

    // 内外两道金属护圈（刻度环的边）
    for (const rr of [R_IN, R_OUT]) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(rr, 0.0028, 8, 160),
        this._metal(0x9aa3ab, 0.35, 0.85)
      );
      g.add(ring);
    }
    // 环背面的托板（让刻度环看起来是实体，不是一片纸）
    //   ★ 厚度跟随摆轮：共面后若用厚板，从侧面看会比轮子还厚，就不像"同一块玻璃上的一圈刻度"了
    const backing = new THREE.Mesh(
      new THREE.RingGeometry(R_IN * 0.995, R_OUT * 1.005, 160, 1),
      new THREE.MeshStandardMaterial({ color: 0x1b2126, roughness: 0.75, metalness: 0.25, side: THREE.DoubleSide })
    );
    backing.material.userData.nolight = true;
    this._reg(backing.material, 0x1b2126);
    backing.position.z = -0.0012;     // 紧贴刻度面之后（薄片）
    g.add(backing);
  }

  /** RingGeometry 默认 UV 是 0~1 的方形映射，直接贴图会错位；这里按世界坐标重算成圆盘 UV */
  _fixRingUV(geo, rOut) {
    const pos = geo.attributes.position;
    const uv = geo.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i);
      // 映射到以圆盘中心为原点的 [0,1]² （与 CircleGeometry 的 UV 约定一致）
      uv.setXY(i, (x / rOut + 1) / 2, (y / rOut + 1) / 2);
    }
    uv.needsUpdate = true;
  }

  /** 画刻度环：0° 在正上方，向左右各 140°，每 20° 标数字、每 2° 一道刻线 */
  _repaintDial() {
    const cv = this._dialCv;
    if (!cv) return;
    const c = cv.getContext('2d');
    const S = cv.width, R = S / 2;
    c.clearRect(0, 0, S, S);

    const light = theme.name === 'light';
    const R_IN = this._dialRIn / this._dialROut, R_OUT = 1.0;   // 归一化到贴图半径
    // ★ 刻度环**有底色**（圆环状刻度盘就是一个实体环）：浅色奶白、深色石墨灰
    c.beginPath();
    c.arc(R, R, R * R_OUT * 0.998, 0, Math.PI * 2);
    c.arc(R, R, R * R_IN * 1.002, 0, Math.PI * 2, true);
    c.closePath();
    c.fillStyle = light ? 'rgba(252, 250, 246, 0.99)' : 'rgba(46, 54, 60, 0.94)';
    c.fill();
    // 内外沿的细边
    c.lineWidth = R * 0.004;
    c.strokeStyle = light ? 'rgba(96,86,72,0.85)' : 'rgba(170,182,192,0.55)';
    for (const rr of [R_IN * 1.002, R_OUT * 0.998]) {
      c.beginPath(); c.arc(R, R, R * rr, 0, Math.PI * 2); c.stroke();
    }

    const ink = light ? '#211d16' : '#eef0ee';
    const inkDim = light ? 'rgba(33,29,22,0.92)' : 'rgba(238,240,238,0.70)';
    const rIn = R * R_IN, rOut = R * R_OUT;
    const band = rOut - rIn;

    // 刻度：0° 在正上方（canvas 的 −y），左右对称、顺时针为 +
    // ★ 每 **2° 一道**（原来 5°）。三级：20° 长+标数、10° 中、2° 短。
    for (let d = -140; d <= 140; d += 2) {
      const a = (d * Math.PI) / 180;
      const major = d % 20 === 0;
      const mid = !major && d % 10 === 0;
      const len = major ? band * 0.36 : mid ? band * 0.26 : band * 0.15;
      c.strokeStyle = major ? ink : inkDim;
      c.lineWidth = major ? R * 0.0050 : mid ? R * 0.0032 : R * 0.0022;
      c.beginPath();
      c.moveTo(R + Math.sin(a) * rIn, R - Math.cos(a) * rIn);
      c.lineTo(R + Math.sin(a) * (rIn + len), R - Math.cos(a) * (rIn + len));
      c.stroke();

      if (major) {
        const rr = rIn + band * 0.60;
        c.save();
        c.translate(R + Math.sin(a) * rr, R - Math.cos(a) * rr);
        c.rotate(a);                       // 数字按半径方向转（实物图就是这样排的）
        c.fillStyle = ink;
        c.font = `600 ${Math.round(band * 0.34)}px "Segoe UI", "Microsoft YaHei", sans-serif`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(String(d), 0, 0);
        c.restore();
      }
    }

    this._dialTex.needsUpdate = true;
  }

  // ═══════════════════════════════════════ ② 阻尼线圈（U 形铁芯，夹住轮缘正下方）
  _buildCoil() {
    const g = new THREE.Group();
    g.position.set(WHEEL_X, COIL_Y, WHEEL_Z);
    this._yawGroup.add(g);
    this.coilGroup = g;

    const iron = this._metal(0x6f7a84, 0.5, 0.55);
    const copper = this._metal(0xb8762c, 0.42, 0.75);

    // U 形铁芯：两根竖立的极柱夹住轮缘（轮子在 z 方向有厚度，极柱沿 z 排布）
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
      const wind = this._cyl(0.008, 0.026, mat, 'y', 16);
      wind.position.set(0, -COIL_R * 0.95, dz * 0.028);
      g.add(wind);
    }

    // （「电磁线圈」丝印牌已按用户要求去掉）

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
    g.add(lead);
  }

  // ═══════════════════════════════════════ ⑤ 蜗卷弹簧（盘后）+ ⑱ 连杆
  _buildSpring() {
    const g = new THREE.Group();
    this._yawGroup.add(g);
    this.springGroup = g;

    // ★ 弹簧在盘前、要压在白底上：浅色主题下亮银会糊成背景 → 用暗钢色 + noAdjust 原样不动
    const steel = this._metal(0x5b6672, 0.30, 0.92);
    steel.userData.noAdjust = true;

    // ⑤ 蜗卷弹簧（★ 在**盘前**）：内端固定在**转轴**上、外端固定在**摇杆**上
    //   ★ 螺线要绕够圈数才有"发条"的样子；只画 1 圈多会看成同心圆环。
    //   ★ 外端半径要留在摇杆箭头能插进去的位置（r1≈0.104），这样"摇杆扭弹簧"看得懂。
    // ★★ 蜗卷弹簧是**会扭的**：内端固定在转轴上、外端固定在摇杆上。
    //   所以不能整盘刚性跟着摆轮转（那就没有"扭转"了）——
    //   这里每帧按两端的角**重建螺旋线**：
    //     内端(t=0) 随 θ（转轴）、外端(t=1) 随 φ（摇杆），中间按半径线性插值。
    //   这样夹持块（挂在摇杆上）永远夹在弹簧外端上。
    // ★★ a0 要选得让**末端(t=1)落在正上方 90°**（那里才是夹持块的位置）——
    //   原来 a0=90° 时末端 = 90° + 3.2×360° = 162°，与夹块(90°) 差 72° → 根本没夹住。
    //   令 a0 + turns·2π = π/2 → a0 = π/2 − turns·2π。
    const springTurns = 3.2;
    this._spring = { turns: springTurns, r0: 0.014, r1: SPRING_R1, N: 120,
                     a0: Math.PI * 0.5 - springTurns * Math.PI * 2 };
    const { r0, r1, a0 } = this._spring;      // 局部别名（下面还要用）
    const pts = [];
    const S = this._spring;
    for (let i = 0; i <= S.N; i++) {
      const t = i / S.N;
      const a = S.a0 + t * S.turns * Math.PI * 2;   // 向外旋
      const r = S.r0 + (S.r1 - S.r0) * t;
      pts.push(new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, 0));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 160, 0.0018, 6, false), steel);
    tube.castShadow = true;
    this.springMesh = tube;

    // ★ 弹簧在**盘前**（实物图正面就看得见一整盘发条），压在摆轮前面 18 mm
    this.springPivot = new THREE.Group();
    this.springPivot.position.set(WHEEL_X, WHEEL_Y, WHEEL_Z + WHEEL_T / 2 + 0.018);
    this.springPivot.add(tube);
    this._yawGroup.add(this.springPivot);

    // 内端固定块（压在转轴上，随轴转）
    const hubClamp = this._box(0.020, 0.008, 0.008, this._metal(0x6f7a84, 0.45, 0.6));
    hubClamp.position.set(r0 * 0.6, 0, 0.002);
    this.springPivot.add(hubClamp);
    this._hubClamp = hubClamp;   // ★ 内端固定块：它在转轴上，要跟 theta 转（见 _updateSpring）

    // ★★ 外端固定块（弹簧夹持块）：**必须挂在摇杆 armPivot 上**，与摆杆相对固定 ——
    //   摆杆不动它不动、摆杆摆动它跟着动（用户强调）。
    //   原来挂在 springPivot（弹簧）上 → 它随**摆轮角 th** 转（自由振动时摇杆不动、它也转），
    //   与摇杆不同步 —— 看起来就不像"夹在摇杆上"。
    //   位置与弹簧外端重合（y=+46 mm），z 保持原世界 0.007（armPivot 局部 −0.011）。
    this._springClampLocal = new THREE.Vector3(Math.cos(a0) * r1, Math.sin(a0) * r1, 0);
    this._springEndLocal = this._springClampLocal.clone();
  }

  // ═══════════════════════════════════════ 弹簧扭转（内端随 θ、外端随 φ）
  /**
   * 重建蜗卷弹簧的螺旋线：
   *   内端（t=0）转角 = theta（转轴/摆轮），外端（t=1）转角 = armTh（摇杆）
   *   中间按半径线性插值 → 摆轮与摇杆的相对角 φ−θ 就表现为"被扭了多少"。
   * ★ 只在角度变化明显时重建（>0.1°），避免每帧无谓刷新几何。
   */
  _updateSpring(theta, armTh) {
    const S = this._spring;
    if (!S || !this.springMesh) return;
    const prev = this._springPrev;
    if (prev && Math.abs(prev[0] - theta) < 0.0017 && Math.abs(prev[1] - armTh) < 0.0017) return;
    this._springPrev = [theta, armTh];
    const pts = [];
    for (let i = 0; i <= S.N; i++) {
      const t = i / S.N;
      // 基础角（外端在 t=1 时 = a0+turns·2π，正好在 +y 方向）
      const a = S.a0 + t * S.turns * Math.PI * 2;
      const r = S.r0 + (S.r1 - S.r0) * t;
      // ★ 两端各自的角度贡献：内端（t=0）加 theta，外端（t=1）加 armTh
      //   等价于：整体绕 armTh 转 + 内端相对扭转 (theta−armTh)*(1−t)
      const rot = armTh + (theta - armTh) * (1 - t);
      const ca = Math.cos(a + rot), sa = Math.sin(a + rot);
      pts.push(new THREE.Vector3(ca * r, sa * r, 0));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const old = this.springMesh.geometry;
    this.springMesh.geometry = new THREE.TubeGeometry(curve, 160, 0.0018, 6, false);
    if (old && old.dispose) old.dispose();
    // 内端固定块（压在转轴上）随 theta 转
    if (this._hubClamp) this._hubClamp.rotation.z = theta;
  }

  // ═══════════════════════════════════════ ⑱ 连杆（实物图：盘下这根深灰横梁）
  _buildRod() {
    const g = new THREE.Group();
    this._yawGroup.add(g);
    this.rodGroup = g;

    const dark = this._plastic(0x3b4249, 0.55, 0.45);
    const metal = this._metal(0x9aa3ab, 0.32, 0.88);

    // ① 摇杆（图上 20）：**与摆轮同轴**，从轴心**向下**一路伸到连杆高度
    //   实物形状：**上尖下宽的长锥形/箭羽状** —— 尖端顶到转轴（9），
    //   越往下越宽，最宽处在中部，下端收成一块铰座接连杆（18），旁边还有松紧螺钉（19）。
    //   ★ 我上一版做反了（上箭头上短臂），实际是"下宽上尖的长摇杆"。
    this.armPivot = new THREE.Group();
    const ARM_Z = WHEEL_Z + WHEEL_T / 2 + 0.030;   // 盘前 30 mm（弹簧也在盘前）
    this.armPivot.position.set(WHEEL_X, WHEEL_Y, ARM_Z);
    this._yawGroup.add(this.armPivot);

    //   ★ 尖端只到轮心略上方（8 mm），不伸到盘心上半 —— 否则会盖住白色的 0° 指针
    // ★ 摇杆向**上**加长到 +130 mm（摆轮半径 150 mm，差不多一样高）。
    //   上段做成细尖片（宽 5 mm），避开画在盘面上的白色 0° 指针。
    const ARM_TOP = 0.130;
    //   ★★ 下端必须**严格**落在连杆轴线上（−157 mm = 轮心到 ROD_Y）。
    //      原来写 `+0.012`（−190 mm），摇杆比连杆端短 12 mm，视觉上连杆像"挂空"。
    const ARM_BOT = -ARM_LEN;                      // −157 mm：与连杆左端重合
    const armLen = ARM_TOP - ARM_BOT;

    // 摇杆本体：上尖下宽的长条（用 Shape 画出锥形轮廓再挤出，比 Box 更像实物）
    //   ★ 宽度收窄（中部 18→11 mm）：白色指针画在盘心正上方，摇杆立在它前面，
    //     摇杆太宽会把 0° 那条指针整根盖住。细长箭羽才让指针从两侧露出来。
    const rockerShape = new THREE.Shape();
    rockerShape.moveTo(0, ARM_TOP);                 // 顶尖（+130 mm，接近摆轮上缘）
    rockerShape.lineTo(0.0026, ARM_TOP - 0.020);
    rockerShape.lineTo(0.0030, 0.030);              // 上段细（仅 6 mm 宽，让开指针）
    rockerShape.lineTo(0.0115, -0.010);             // 中部最宽 23 mm
    rockerShape.lineTo(0.0085, ARM_BOT + 0.020);
    rockerShape.lineTo(0.0085, ARM_BOT);            // 下端铰座
    rockerShape.lineTo(-0.0085, ARM_BOT);
    rockerShape.lineTo(-0.0085, ARM_BOT + 0.020);
    rockerShape.lineTo(-0.0115, -0.010);
    rockerShape.lineTo(-0.0030, 0.030);
    rockerShape.lineTo(-0.0026, ARM_TOP - 0.020);
    rockerShape.closePath();
    const rockerGeo = new THREE.ExtrudeGeometry(rockerShape, { depth: 0.005, bevelEnabled: false });
    rockerGeo.translate(0, 0, -0.0025);
    const arm = new THREE.Mesh(rockerGeo, this._metal(0xc9d0d6, 0.42, 0.6));
    this.armPivot.add(arm);
    this._edges(arm, 0x4a545c, 0.55);

    // ★★ 弹簧外端的**夹持方块**（用户指的"方块"）：与摇杆**相对固定** —— 挂在 armPivot 上。
    //   位置与弹簧外端圆角重合：y=+46 mm（正上方）、z 局部 −0.011（= 原 springPivot 世界 0.007）。
    const clampBlock = this._box(0.014, 0.010, 0.009, this._metal(0x9aa3ab, 0.4, 0.7));
    clampBlock.position.set(0, SPRING_R1, -0.011);
    this.armPivot.add(clampBlock);

    // ★★ 弹簧夹持螺钉（图上 19）：把**蜗卷弹簧的外端**与**摇杆**夹在一起。
    //   ★ 原来放在 ARM_BOT+42 mm（摇杆最下方 −115 mm）—— 那里根本没有弹簧。
    //     弹簧外端在 `(cos a0·r1, sin a0·r1)` = 正上方 **+46 mm**，所以螺钉要放在
    //     摇杆 y ≈ +46 mm 处（摇杆上段），才真的"夹住弹簧"。
    const SCREW_Y = SPRING_R1;                 // +46 mm：弹簧外端在正上方
    //   ★★ 螺钉是**夹持弹簧用的**：必须同时穿过「蜗卷弹簧(z≈−0.012)」和「摇杆(z≈±0.0025)」。
    //      原来杆心 z=0.009 在摇杆前方 → 弹簧（在摇杆后 12 mm）彻底够不着，"夹持"名不副实。
    //      现在：杆长 23 mm、中心局部 z=−0.002 → 世界 z 0.004~0.027，
    //      从弹簧(0.006)穿到摇杆前表面(0.0205)，头压在摇杆正面。
    const screw = this._cyl(0.0040, 0.023, this._metal(0x8d99a3, 0.3, 0.9), 'z', 12);
    screw.position.set(0, SCREW_Y, -0.002);
    this.armPivot.add(screw);
    const screwHead = this._cyl(0.0075, 0.004, this._metal(0xb9c1c8, 0.3, 0.85), 'z', 14);
    screwHead.position.set(0, SCREW_Y, 0.010);
    this.armPivot.add(screwHead);

    // 下端铰座（连杆套环套在这里）
    const hinge = this._box(0.026, 0.014, 0.016, this._metal(0x6f7a84, 0.45, 0.6));
    hinge.position.set(0, ARM_BOT + 0.006, 0);
    this.armPivot.add(hinge);

    // ② 连杆直接从摇杆下端横向接到电机转盘（**不随摆轮转**，两端每帧重算）
    //   ★ 原来这里还有一条带丝印「该连杆右侧连接电机」的横梁 + 连接段 + 销轴，
    //     实物上并没有这根梁，连杆本身就是那段横向件 —— 全部删掉。

    // ⑤ 横梁右端与电机偏心盘之间的短连杆（每帧更新两端点）
    //   ★★ 两端点算的是**世界坐标**，所以这两个 mesh 必须挂在 scene 根上，
    //      不能挂进 _yawGroup（整机斜放 16°）—— 挂进去会被多转 16°，看起来"连杆飘到一边"。
    const rodMat = this._metal(0xb0b8bf, 0.35, 0.8);
    this.rod = new THREE.Mesh(new THREE.CylinderGeometry(0.0050, 0.0050, 0.1, 12), rodMat);   // Ø10 连杆（200 mm 长，太细不像杆）
    this.rod.castShadow = true;
    this.scene.add(this.rod);
    this.rodEnd = new THREE.Mesh(new THREE.TorusGeometry(0.0095, 0.0030, 8, 18), rodMat);
    this.scene.add(this.rodEnd);
    // 横梁右端的套环（这一端不随偏心盘动）
    // （连杆与摆杆连接处的小圆环已按用户要求去掉 —— 摆杆下端直接插在连杆端头）
    this.rodEnd2 = null;
  }

  // ═══════════════════════════════════════ ⑪⑫⑱ 驱动电机 + 偏心轮 + 连杆
  _buildDrive() {
    // ★ 连杆定长在**构造期**就算定（不能等 _rockerAngleFromCrank 首次调用 —— 
    //   自由振动时它根本不会被调用，_rodLen 会一直是 undefined）
    // ★★ 连杆长度必须**按设计摆角自洽求解**：取"销在最左（a=π）、摇杆到 +11°"这一装配位姿，
    //    |销 − 摇杆下端| 就是定长 L。原来直接用 |销(a=0) − 摇杆下端正下方|（413 mm）是错的
    //    → 各角度的连杆方程不自洽，摇杆摆动中心被推到 +11°。
    {
      const phi = 11 * Math.PI / 180;
      const px = MOTOR_X + CRANK_E, py = MOTOR_Y;                       // a = 0：销在电机右侧
      // ★ 新约定（与 rotation.z 同向）：B = (WHEEL_X + armR·sinφ, WHEEL_Y − armR·cosφ)
      const bx = WHEEL_X + ARM_LEN * Math.sin(phi);                     // 摇杆下端（+11°）
      const by = WHEEL_Y - ARM_LEN * Math.cos(phi);
      this._rodLen = Math.hypot(px - bx, py - by);
    }
    const g = new THREE.Group();
    g.position.set(MOTOR_X, MOTOR_Y - 0.030, MOTOR_Z);   // ★ 电机中心 = 摇杆下端高度 → 连杆水平
    this._yawGroup.add(g);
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
    // 电机座（直接坐在底座上）
    //   ★ 原来 mount 高 32 mm、底边世界 y=0.047，而底座顶面是 0.045 → **几乎贴死/穿模**。
    //     改成 16 mm 高、底边正好压在底座顶面（组内 −0.010），上沿顶住机体底（组内 +0.006）。
    // 座高 36 mm：从底座顶面（组内 y = 0.045−0.075 = −0.030）到机体底（组内 0.006）
    const mount = this._box(0.034, 0.036, 0.062, this._metal(0x8d99a3, 0.45, 0.55));
    mount.position.set(0, -0.012, 0);
    g.add(mount);
    this._edges(mount, 0x5d666e, 0.4);

    // ⑫ 偏心圆盘（★ 连杆就接在它上面 —— 盘要够大、销要露出来）
    //   偏心量 = 11 mm，正好是摆幅 θ₀ 的来源：连杆行程 2×11 = 22 mm。
    this.crank = new THREE.Group();
    this.crank.position.set(0, 0.030, 0.0315);  // ★ 就是**电机前面板**上那个转盘（12），销在偏心处
    g.add(this.crank);
    // 盘体：φ44（比电机 φ48 略小），带一圈刻度便于看出在转
    const disc = this._cyl(0.044, 0.006, metal, 'z', 48);   // 薄盘 φ88（偏心 30.5 mm）
    this.crank.add(disc);
    const discRim = new THREE.Mesh(
      new THREE.TorusGeometry(0.0430, 0.0018, 6, 48), this._metal(0xc9d1d8, 0.3, 0.9)
    );
    discRim.position.z = 0.0034;
    this.crank.add(discRim);
    // 盘面上的三条辐条（看得出转动）
    for (let i = 0; i < 3; i++) {
      const sp = this._box(0.070, 0.0024, 0.0016, this._metal(0x6f7a84, 0.45, 0.6));
      sp.position.z = 0.0034;
      sp.rotation.z = (i / 3) * Math.PI * 2;
      this.crank.add(sp);
    }
    // 偏心销：偏 **30 mm**（摇杆长臂 157 mm，要 30 mm 偏心才对应 11° 摆角）
    //   ★ 销只露出 **12 mm**：连杆套环直接坐在**盘面上**，而不是套在一根 64 mm 长杆的末端
    //     （原来销伸 65 mm，视觉上连杆像"悬在盘外"，看着根本没接上转盘）。
    const pin = this._cyl(0.0050, 0.012, this._metal(0xd6dde3, 0.25, 0.9), 'z', 20);
    pin.position.set(CRANK_E, 0, 0.0095);   // 盘面(0.0035) → 12 mm 处
    this.crank.add(pin);
    // 销端头的挡圈（挡住连杆套环，不脱出）
    const pinCap = this._cyl(0.0075, 0.0022, this._metal(0xb9c1c8, 0.3, 0.85), 'z', 18);
    pinCap.position.set(CRANK_E, 0, 0.0155);
    this.crank.add(pinCap);

    // ⑫ 有机玻璃转盘（带刻线，读相位差 φ 用）
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x9fc6de, transparent: true, opacity: 0.30, roughness: 0.15, metalness: 0.1,
      depthWrite: false, side: THREE.DoubleSide,
    });
    this._reg(glassMat, 0x9fc6de);
    // ★ 相位转盘（12）在电机**前端**、比偏心盘更大，刻度朝外
    const pl = this._cyl(0.062, 0.004, glassMat, 'z', 48);
    pl.position.set(0, 0.030, 0.0285);
    g.add(pl);
    // 转盘刻度（一圈细线 + 一个标记点）
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      const tick = this._box(i % 9 === 0 ? 0.0055 : 0.0030, 0.0012, 0.0010,
        this._plastic(0x1d4c7d, 0.6, 0.1));
      tick.position.set(Math.cos(a) * 0.0585, 0.030 + Math.sin(a) * 0.0585, 0.0332);
      tick.rotation.z = a;
      g.add(tick);
    }
    const mark = this._box(0.0070, 0.0040, 0.0012, this._plastic(0xd8452f, 0.5, 0.15));
    mark.position.set(0, 0.030 + 0.0585, 0.0334);
    g.add(mark);

    // ⑱ 短连杆在 _buildRod 里建（横梁右端 ←→ 偏心销）
  }

  // ═══════════════════════════════════════ ⑬⑭⑮⑯ 转动传感器 + 棉线 + 砝码
  _buildSensor() {
    const g = new THREE.Group();
    g.position.set(SENS_X, BASE_H, SENS_Z);
    this._yawGroup.add(g);
    this.sensorGroup = g;

    const metal = this._metal(0x9aa3ab, 0.34, 0.85);
    const dark = this._plastic(0x2b3238, 0.6, 0.3);

    // ⑮ 传感器支撑柱
    // ★ 立柱高 190 mm：转盘中心降到 220 mm，使**滑轮槽与轴顶齐平**（左侧棉线才水平）
    const post = this._cyl(0.010, 0.190, metal, 'y', 16);
    post.position.set(0, 0.095, 0);
    g.add(post);
    // 柱顶的平台
    // ★★ 原来 0.060×0.070（x ±0.030）比吊线 x=0.026 还宽 → 吊线与平台**穿模**。
    //   缩小到 0.044×0.060（x ±0.022）：吊线在平台外侧 4 mm，不再穿插；
    //   仍能托住 φ20 的立柱（半宽 22 mm > 柱半径 10 mm）。
    const top = this._box(0.044, 0.008, 0.060, dark);
    top.position.set(0, 0.192, 0);
    g.add(top);

    // ⑬ 转动传感器本体（立式，轴沿 z）
    const body = this._cyl(0.022, 0.030, dark, 'z', 24);
    body.position.set(0, 0.2245, -0.006);
    this.sensorGroup.add(body);
    this._edges(body, 0x0a0e11, 0.5);

    // ⑭ 传感器转盘 = **带凹槽的槽轮（pulley）**，棉线嵌在槽底
    //   ★ 原来是一个光圆柱 + 一圈细环，棉线看着像"贴在轮面上"。实物是**两侧轮缘凸起、中间凹槽**。
    this.sensWheel = new THREE.Group();
    this.sensWheel.position.set(0, 0.2245, 0.014);
    g.add(this.sensWheel);
    const pulMetal = this._metal(0xd6dde3, 0.3, 0.85);
    // 槽底（细芯，半径 26 mm）
    const hub = this._cyl(0.026, 0.010, this._metal(0x8d99a3, 0.4, 0.8), 'z', 32);
    this.sensWheel.add(hub);
    // 两侧轮缘（半径 30 mm，各 3 mm 厚）→ 中间形成 4 mm 宽的凹槽
    for (const dz of [-0.0032, 0.0032]) {
      const fl = this._cyl(0.030, 0.0032, pulMetal, 'z', 36);
      fl.position.z = dz;
      this.sensWheel.add(fl);
      this._edges(fl, 0x5d666e, 0.45);
    }
    this._grooveR = 0.026;       // 槽底半径（棉线嵌在这里）
    this._grooveOuter = 0.030;   // 轮缘外半径
    // 一根辐条，看得出它在转
    const spoke = this._box(0.056, 0.005, 0.003, this._plastic(0xd8452f, 0.55, 0.15));
    spoke.position.z = 0.0055;
    this.sensWheel.add(spoke);

    // ⑯ 砝码（约 20 g，吊在传感器转盘下方，把棉线拉紧）
    //   ★ 砝码是**用线吊着的重物 → 只能上下移动，不会转**。
    //     原来写了 `weight.rotation.z = -th*7.5`，砝码会跟着转盘自转（像一个旋转的圆柱），
    //     数学上对（也是绳子绕轴的自然结果）但**视觉上完全违反实物**：吊在线上的砝码永远竖直。
    // ★ 砝码做大且做成**圆盘叠片**造型：原来 φ26×26 的小圆柱，在 900 mm 的场景里只有几个像素，
    //   混在立柱里根本看不出"是个吊着的重物"。
    this.weight = new THREE.Group();
    g.add(this.weight);
    const wMetal = this._metal(0x6f7a86, 0.34, 0.9);
    const wTop = this._metal(0xb9c2ca, 0.30, 0.92);
    // ★★ 用户要求：**圆柱形金属物体即可，不需要条纹**（原来是三层盘片叠的"条纹状"，去掉）。
    //   单层实心圆柱：φ28（半径 14 mm）、高 22 mm、顶面在 y = 0。
    //   ★ 不加 _edges（那正是"条纹"的来源）。
    const wBody = this._cyl(0.014, 0.022, wMetal, 'y', 26);
    wBody.position.y = -0.011;              // 顶面 y=0、底面 y=−0.022
    this.weight.add(wBody);
    // ★★ 挂钩（吊线连在这里）：必须是**下半圆**（朝下开）才"挂"在圆柱顶面上。
    //   TorusGeometry 的 arc=π 画的是**上半圆**（0→180°）→ 两端在 y=hook.position.y，
    //   端点悬在盘顶上方 4.5 mm → 图上就是"挂钩与砝码断开"。
    //   改成 arc 从 π 到 2π（下半圆）：两端在顶面(y=0)、弧底在 y=−0.004。
    //   用一个 Group 绕 x 转 180° 得到下半圆，位置放到 y=0.002 使两端埋进顶面。
    const hook = new THREE.Group();
    const tor = new THREE.Mesh(new THREE.TorusGeometry(0.004, 0.0012, 6, 14, Math.PI), metal);
    hook.add(tor);
    hook.rotation.x = Math.PI;              // 上半圆 → 下半圆（两端在顶面，弧往下垂）
    hook.position.set(0, 0.0, 0);           // 端点在 y=0 = 圆柱顶面 → 真正接上（弧往下垂到 −4 mm）
    this.weight.add(hook);
    // ★ 砝码挂在转盘的**右侧切点**（x=+R），吊线从轮缘右下竖直垂下 ——
    //   原来挂在正下方，看着像"粘在轮心下面"，看不出是绕在滑轮上的。
    //   转盘半径 30 mm，吊线从**前侧**的轮缘槽竖直垂下（z 再往前 44 mm），
    //   这样吊线既不穿支撑柱、也确实"绕在轮上"。
    this._weightX = 0.026;      // ★ 砝码挂在滑轮**右侧**切点下方（槽底半径 26 mm）
    // ★ 砝码放在滑轮的**右前方**（z 再前移 30 mm）：正右方会被右下角的浮窗/立柱挡住，
    //   前移后从立体视角能清楚看到"线绕过滑轮、垂下、吊着砝码"。
    this._weightZ = 0.014;      // 与滑轮槽同一平面（不再前移）
    // 砝码的吊线（从转盘右侧切点垂下来；两端每帧更新，砝码怎么上下都连着）
    // ★★ 吊线与绕在滑轮上的棉线是**同一根线** → 必须**同色同粗细**（原来 0xe8dfc8 奶白、
    //   直径 0.6 mm，与棉线 0x8d7f63 棕色、1.0 mm 不一致）。这里用同一个 threadMat。
    this.weightLine = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0010, 0.0010, 0.1, 6),
      null   // 材质在下面建 threadMat 后赋值（见下）
    );
    this.weightLine.frustumCulled = false;
    g.add(this.weightLine);
    // 砝码基准高度（吊线长度 9.8 cm）
    this._weightY0 = 0.2245 - 0.090;          // 右切点(中心 224.5) − 吊线长 90 mm

    // ⑩ 棉线：**在转轴上绕两圈** → 从上方拉到滑轮 → 垂下吊砝码
    //   ★ 原来只有一段直圆柱（轴下切点 → 滑轮），看不出"绕在轴上"。
    //   现在拆三段：① 轴上的螺旋线圈（2 圈）②轴顶 → 滑轮顶 的悬线 ③滑轮外侧垂下到砝码
    // ★ 棉线在画面里只有 1 m 宽的画面像素，直径 0.7 mm 的柱子几乎看不见 → 加粗到 2 mm，看得清走向
    //   ★ 浅色主题下奶油白会融进白背景 → 加 noAdjust 并换个中间灰调，两主题都能看清
    //   ★ **不注册进 _reg**：applyTheme 会改写已注册材质，浅色下又把它提亮成奶白 → 两主题都看不见
    const threadMat = new THREE.MeshBasicMaterial({ color: 0x8d7f63, transparent: false });
    // ★ 吊线与棉线共用同一材质（同色同粗细 → 看起来是一根线）
    if (this.weightLine) this.weightLine.material = threadMat;

    // 摆轮侧的**绕线轴**（★ 装在转轴**后端**，棉线绕在它上面）
    this._drumZ = WHEEL_Z - WHEEL_T / 2 - 0.030;   // 轴中心 z（盘后 30 mm）
    const drum = this._cyl(0.020, 0.030, this._metal(0x9aa3ab, 0.35, 0.85), 'z', 24);
    drum.position.set(WHEEL_X, WHEEL_Y, this._drumZ);
    this._yawGroup.add(drum);
    this.drum = drum;
    // 绕线轴外端的挡边（线不会滑脱）
    const flange = this._cyl(0.026, 0.004, this._metal(0xb9c1c8, 0.3, 0.85), 'z', 24);
    flange.position.set(WHEEL_X, WHEEL_Y, this._drumZ - 0.016);
    this._yawGroup.add(flange);
    this._drumCoilZ0 = this._drumZ;                          // 绕线圈对齐**轴中心平面**
    this._drumFaceZ = this._drumZ;                           // 悬线也从轴中心平面引出（与滑轮同 z）

    // ① 绕在轴上的两圈（两个环，贴在轴面上；挂在转轴组里，随摆轮一起转）
    this.threadCoils = new THREE.Group();
    this.threadCoils.position.set(WHEEL_X, WHEEL_Y, 0);
    this._yawGroup.add(this.threadCoils);
    for (let i = 0; i < 2; i++) {
      const t = new THREE.Mesh(new THREE.TorusGeometry(0.0205, 0.0010, 6, 36), threadMat);
      t.position.set(0, 0, this._drumCoilZ0 - i * 0.006);
      t.frustumCulled = false;
      this.threadCoils.add(t);
    }

    // ② 轴顶 → 滑轮顶 的悬线（每帧按端点重算）
    this.thread = new THREE.Mesh(new THREE.CylinderGeometry(0.0010, 0.0010, 0.6, 6), threadMat);   // 标称 0.6 m（实际跨度约 0.42 m）
    this.thread.frustumCulled = false;
    this._yawGroup.add(this.thread);

    // ③ 绕过轮顶的那一小段（轮顶切点 → 右侧切点）
    this.threadOver = new THREE.Mesh(new THREE.CylinderGeometry(0.0010, 0.0010, 0.1, 6), threadMat);
    this.threadOver.frustumCulled = false;
    this._yawGroup.add(this.threadOver);
  }

  // ═══════════════════════════════════════ 曲柄-连杆-摇杆 运动学
  /**
   * 由**偏心盘转角** a 反算**摇杆角** φ（弧度）。
   * ★ 这是"摇杆为什么不能等于摆轮角"的核心：
   *   偏心销在电机前板上转（半径 e），通过连杆（定长 L）推拉摇杆下端，
   *   摇杆绕摆轮轴心转，其下端轨迹是半径 armR 的圆弧。
   *   给 a 求 φ 就是"圆-圆求交"，解析解：
   *     销 P = (mx + e·cos a, my + e·sin a)
   *     摇杆下端 B = (wx − armR·sin φ, wy − armR·cos φ)，满足 |P − B| = L
   *   展开后是 A·cos φ + Bc·sin φ = C 的形式 → φ = atan2 解。
   */
  _rockerAngleFromCrank(a) {
    const mx = MOTOR_X, my = MOTOR_Y;                 // 电机（偏心盘）中心
    const wx = WHEEL_X, wy = WHEEL_Y, armR = ARM_LEN;
    const px = mx + Math.cos(a) * CRANK_E;
    const py = my + Math.sin(a) * CRANK_E;
    // ★ 连杆定长在 **_buildDrive() 里按设计摆角自洽算定**，这里直接用（不要再重算）
    const L = this._rodLen;
    // 设 φ 为摇杆角（与 Three.js rotation.z 同向），则 B = (wx + armR sinφ, wy − armR cosφ)
    //   ★ 原来是 `wx − armR sinφ`（镜像约定），与渲染的 rotation.z 方向相反 →
    //     摇杆和连杆端分居两侧。现统一为 **+sin**（与右手系一致）。
    // 令 u = sinφ, v = cosφ（u²+v²=1）：
    //   (wx + armR·u − px)² + (wy − armR·v − py)² = L²
    // 展开：2armR[(wx−px)u] − 2armR[(wy−py)v] + ... → 整理成  a·u + b·v = c
    const ax = wx - px, ay = wy - py;
    const rhs = (L * L - armR * armR - ax * ax - ay * ay) / (2 * armR) + 0; // 见下方推导
    //  展开： (ax+armR u)² + (ay−armR v)² = L²
    //  = ax² + 2ax·armR·u + armR²u² + ay² − 2ay·armR·v + armR²v²
    //  记 u²+v²=1： 2ax·armR·u − 2ay·armR·v + armR² + ax²+ay² = L²
    //  → ax·u − ay·v = (L² − armR² − ax² − ay²)/(2 armR)  = : K
    const K = (L * L - armR * armR - ax * ax - ay * ay) / (2 * armR);
    // 方程： ax·u − ay·v = K， 且 u² + v² = 1
    //   向量 (ax, −ay) 与 (u, v) 的点积 = K
    //   |(ax,−ay)| = R2， 方向 t0 = atan2(−ay, ax) → 解得 (u,v) = R2 方向 ± d
    const R2 = Math.hypot(ax, ay);
    if (R2 < 1e-9) return 0;
    const t0 = Math.atan2(-ay, ax);
    const cosd = Math.max(-1, Math.min(1, K / R2));
    const d = Math.acos(cosd);
    // (u, v) = (cos t, sin t) 的两个解；φ = atan2(u, v)（u=sinφ, v=cosφ）
    const cand = [t0 + d, t0 - d].map((t) => Math.atan2(Math.cos(t), Math.sin(t)));
    // ★★ 连续跟踪上一个解（两解会随偏心角在两支间跳变）
    const prev = this._armThPrev;
    let best;
    if (prev === undefined) {
      // ★ 首帧：cand 已经是 φ 值，不能再对它做 cos/sin（那是把 φ 当 t 用了！）。
      //   "杆最朝下" = cos φ 最大。
      best = cand[0];
      if (Math.cos(cand[1]) > Math.cos(cand[0])) best = cand[1];
    } else {
      best = Math.abs(cand[0] - prev) <= Math.abs(cand[1] - prev) ? cand[0] : cand[1];
    }
    this._armThPrev = best;
    return best;
  }

  // ═══════════════════════════════════════ 整机水平朝向
  /** ★ 必须在建部件**之前**调用，后续部件直接挂进这个组（原来的"搬子件"做法会把子件坐标搞乱） */
  _applyYaw() {
    if (this._yawGroup) return;
    const g = new THREE.Group();
    // ★★ 原来这里绕竖直轴转了 16°（"斜放好看"），结果**棉线和连杆在世界坐标里全斜了 16°**：
    //    俯视时底板是正的、两根杆却斜穿过去。改成 0° → 杆件与底板轴线完全对齐。
    g.rotation.y = 0;
    this.scene.add(g);
    this._yawGroup = g;
  }

  // ═══════════════════════════════════════ 状态 → 场景
  /** st: { theta, running, mode, pwm, current, power, view } */
  update(st) {
    this.state = { ...this.state, ...st };
    const th = this.state.theta;

    // 摆轮转（指针跟着）
    if (this.wheelPivot) this.wheelPivot.rotation.z = th;

    // 蜗卷弹簧：待算完 armTh 再更新（见下方）—— 内端随 th、外端随 armTh

    const driveA = this.state.driveAngle || 0;

    // ★★ 只有**电机在转（受迫/拍频）**时，摇杆和连杆才动 —— 这是机械事实：
    //    自由振动、阻尼振动时电机断电停转，偏心盘不动 → 连杆不动 → 摇杆不动，
    //    摇杆外端（箭头）也就一直顶着弹簧外圈。摆轮是**靠弹簧自身扭转**在振。
    //    ★ 原来无条件写 armPivot.rotation.z = th，等于把摇杆焊在摆轮上，自由振动时也在摆。
    const driving = this.state.mode === 'forced' || this.state.mode === 'beat';

    // ★★★ 摆轮与摇杆**不是同步的**！
    //   真实机构：电机偏心盘 → 连杆 → **摇杆**（被强制按偏心角摆）
    //            摇杆外端 → 涡卷弹簧 → 摆轮（摆轮角由动力学决定）
    //   所以摇杆角完全由**连杆几何**决定（与摆轮角 th 无关），摆轮角才是 th。
    //   两者在受迫振动中**存在相位差 δ**（滞后），这正是相频曲线要测的量。
    //   原来写 `armPivot.rotation.z = th` 是把摇杆焊死在摆轮上 → 永远同步、相位差恒为 0。
    const armTh = driving ? this._rockerAngleFromCrank(driveA) : 0;

    // 摇杆：由连杆几何反算出的角度（受迫时随偏心角摆，自由/阻尼时静止）
    if (this.armPivot) this.armPivot.rotation.z = armTh;

    // ★ 弹簧按两端角**重建**：内端跟 th（转轴）、外端跟 armTh（摇杆）→ 看得见扭转
    this._updateSpring(th, armTh);

    // 偏心盘转
    if (this.crank) this.crank.rotation.z = driving ? driveA : 0;

    // 连杆：偏心销 → **摇杆下端**（两端每帧重算；不驱动时两端都不动，杆自然静止）
    if (this.rod && this.crank) {
      const pinR = CRANK_E;
      const a = driving ? driveA : 0;
      // ★★ 连杆**两端必须共面**（同一个 z）：原来 p1 的 z 是死值 0.0215，
      //   而摇杆下端 armZ = WHEEL_Z + WHEEL_T/2 + 0.030 随摆轮厚度变 →
      //   两者差 3.5 mm（WHEEL_T=6）→ 摆轮减薄后差到 4.5 mm，连杆会斜着走。
      //   现在 p1.z 直接用 armZ，两端严格同平面。
      const armZ = WHEEL_Z + WHEEL_T / 2 + 0.030;
      const p1 = new THREE.Vector3(
        MOTOR_X + Math.cos(a) * pinR,
        MOTOR_Y + Math.sin(a) * pinR,          // 电机（偏心盘）中心高度
        armZ                                 // ★ 与摇杆下端同 z（连杆两端共面）
      );
      // 摇杆下端铰点：绕轮心转 armTh —— ★ 用上面**由偏心角反算**的那个 armTh，
      //   绝不能再写 `th`（那是摆轮角，两者不同步）。
      //   ★★ 臂长必须正好等于"轮心 → 摇杆下端"（WHEEL_Y − ROD_Y = 157 mm）。
      const armR = ARM_LEN;                    // 157 mm：轮心到摇杆下端（严格重合）
      // ★★ 符号必须与 Three.js 的 rotation.z 一致！
      //    rotation.z = +armTh 把局部 (0, −L) 转到 **(+L·sin, −L·cos)**（右手系）。
      //    原来写 `WHEEL_X − armR·sin` 得到 −x 侧，与摇杆实际位置**镜像相反**，
      //    两者相差 2L·sinθ ≈ 59 mm → 截图上就是两个红圈之间的那道缝。
      const rodBottom = new THREE.Vector3(
        WHEEL_X + armR * Math.sin(armTh),
        WHEEL_Y - armR * Math.cos(armTh),
        armZ
      );
      const dir = new THREE.Vector3().subVectors(rodBottom, p1);
      const len = dir.length();
      this.rod.position.copy(p1).addScaledVector(dir, 0.5);
      // ★ 连杆是**刚体**：长度必须固定，只允许平移 + 转向。
      //   原来写 scale.y = len/0.1 会让杆"拉长"到 3 倍（端点几何不闭合时就露馅）。
      // ★ 长度已在 _rockerAngleFromCrank 里按几何算定，这里**不要再改**
      this.rod.scale.set(1, this._rodLen / 0.1, 1);
      this.rod.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
      this.rodEnd.position.copy(p1);
      // 摇杆端的套环跟着摇杆下端走
      /* rodEnd2（连接处小圆环）已删除 */
    }

    // 传感器转盘：绕**自己的轴**被棉线带动，转速与摆轮不同轴
    if (this.sensWheel) this.sensWheel.rotation.z = th * 7.5;

    // ★ 砝码：**只上下移动，绝不转动**（吊在线上的重物永远竖直）
    //   升降量 = 转盘放出的线长 = r·Δθ（转盘半径 30 mm，转角 th×7.5）
    if (this.weight) {
      // ★★ 方向：摆轮**向左摆（θ>0，绕 +z 逆时针）→ 砝码升高**；向右摆（θ<0）→ 下降。
      //   原来写 wy = _weightY0 − dy（θ>0 时下降）→ 与实物相反。改成 +dy。
      //   物理：摆轮逆时针 → 绕线轴收线 → 线被拉上去 → 砝码升高。
      const dy = Math.max(-0.030, Math.min(0.030, 0.030 * th * 7.5));
      const wy = this._weightY0 + dy;
      this.weight.position.set(this._weightX, wy, this._weightZ);
      this.weight.rotation.set(0, 0, 0);          // 明确清零，杜绝任何自转残留
      // ★ 吊线从滑轮**正下方**（轮缘最低点）竖直垂下到砝码挂钩
      //   （图上红圈：砝码就在传感器正下方；原来挂在右切点，位置偏右）
      if (this.weightLine) {
        const top = 0.2245;                        // 右侧切点（与中心等高）
        const bot = wy;                           // ★ 挂钩端点就在 y=0（= 圆柱顶面）→ 吊线直接连到挂钩
        const len = Math.max(0.002, top - bot);
        this.weightLine.position.set(this._weightX, (top + bot) / 2, this._weightZ);
        this.weightLine.scale.set(1, len / 0.1, 1);
      }
    }

    // 棉线：**轴顶 → 滑轮顶**，再从**滑轮右侧**垂下接砝码（三段，真的"绕过滑轮"）
    //   ★ 原来只有"轴 → 滑轮上切点"一段，看着像线穿过轮子就断了。
    if (this.thread) {
      const a = new THREE.Vector3(WHEEL_X, WHEEL_Y + 0.0205, this._drumFaceZ);   // 轴面顶部
      const b = new THREE.Vector3(SENS_X, BASE_H + 0.2245 + 0.026, SENS_Z + 0.014);   // **槽底**最高点（与轴顶等高 → 左侧水平）
      const dir = new THREE.Vector3().subVectors(b, a);
      const len = dir.length();
      this.thread.position.copy(a).addScaledVector(dir, 0.5);
      this.thread.scale.set(1, len / 0.6, 1);
      this.thread.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    }
    // ② 贴着滑轮**外缘**从轮顶绕到正下方（图上蓝线：线是在轮子外侧包过去的，不是直线斜切）
    //   ★ 用半圆弧 Tube：圆心=转盘轴心、半径=轮缘半径+0.5 mm，从 +90°(顶) 到 −90°(底)。
    //     原来是直线斜连 → 视觉上像"斜着穿过轮子"，与实物绕法不符。
    //     圆弧几何是**静态**的（传感器位置不变），只在首帧建一次。
    if (this.threadOver && !this.threadOver.userData.built) {
      const cy = BASE_H + 0.2245, Rg = 0.0265, zz = SENS_Z + 0.014;   // 槽底半径（线在凹槽里）
      const pts = [];
      for (let i = 0; i <= 24; i++) {
        const a = (Math.PI / 2) - (Math.PI * i / 24);          // +90° → −90°
        pts.push(new THREE.Vector3(SENS_X + Math.cos(a) * Rg, cy + Math.sin(a) * Rg, zz));
      }
      this.threadOver.geometry.dispose();
      this.threadOver.geometry = new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3(pts), 24, 0.0010, 6, false);
      this.threadOver.position.set(0, 0, 0);
      this.threadOver.scale.set(1, 1, 1);
      this.threadOver.quaternion.set(0, 0, 0, 1);
      this.threadOver.userData.built = true;
    }
    // 绕在轴上的两圈：跟着转轴一起转（挂在 _yawGroup 外的独立组里，只用 z 不变）
    if (this.threadCoils) this.threadCoils.rotation.z = th;

    // 阻尼线圈：通电时极面之间的磁场光晕变亮，看得出"线圈在工作"
    const i = this.state.current || 0;
    if (this.fieldMat) this.fieldMat.opacity = this.state.power ? Math.min(0.5, i * 1.6) : 0;
  }

  // ═══════════════════════════════════════ 视角
  setView(name) {
    // ★ 坐标是**整机斜放（16°）之后**的世界坐标
    const V = {
      iso: { p: [0.700, 1.040, 0.810], t: [0.020, 0.200, 0.000] },
      wheel: { p: [0.063, 0.234, 0.806], t: [0.024, 0.219, 0.028] },
      dial: { p: [0.040, 0.260, 0.660], t: [0.010, 0.230, 0.070] },
      coil: { p: [0.070, 0.150, 0.560], t: [0.010, 0.100, 0.010] },
      drive: { p: [0.560, 0.330, 0.520], t: [0.230, 0.090, -0.010] },
      // ★ 传感器视角要**同时框住滑轮和下方砝码**：原来目标点 y=0.22 太高，砝码落在视口下缘外
      sensor: { p: [0.620, 0.400, 0.400], t: [0.330, 0.240, -0.055] },
      // ★ 俯视机位要**拉远**：底板长 780 mm，原来 p.x=0.12 太近，只看到摆轮一块。
      //   相机放在 x 轴正上方偏后一点，正交感更强，整机连杆/棉线走向一目了然。
      top: { p: [0.150, 1.420, 0.060], t: [0.150, 0.090, -0.010] },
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
