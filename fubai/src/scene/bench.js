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
 *  10 圆孔（沿摆杆分布，孔心距重心 h = ±4 ~ ±28 cm，步长 2 cm）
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
const HOLE_R = 0.0042;            // 圆孔半径（φ8.4 mm）
const KNIFE_H = 0.022;            // 刀口高

const BASE_Y = 0.0;               // 地面
const BASE_H = 0.040;             // 底座厚
const BASE_W = 0.46, BASE_D = 0.30;
const POST_H = 0.62;              // 立柱高：底座顶 → 刀口 O
const O_Y = BASE_H + POST_H;      // 悬点（刀口尖）高度 0.66
const O_Z = 0.0;                  // 立柱所在 z 平面
// ★ 摆杆挂在刀口上：摆杆要在**立柱前方**（z 更大）才能不跟立柱穿插 ——
//   实物是立柱顶端的刀口向**前**伸出，摆杆套在刀口上、在立柱前面摆动。
const ROD_Z = 0.042;              // 摆杆所在 z 平面（立柱前 42 mm）
const KNIFE_Z = ROD_Z;            // 刀口在摆杆平面（尖端对准悬点）

/** 默认孔位：h = +4 cm（重心上方 4 cm 处的孔挂到刀口） */
const H_DEF = 0.04;

export class FubaiBench {
  constructor(canvas) {
    this.canvas = canvas;
    this.state = {
      theta: 0,           // 当前摆角（rad）
      running: false,
      mode: 'idle',       // idle | running
      h: H_DEF,           // 当前悬点 → 重心 的距离（带符号：正=重心在悬点下方）
      gateX: 0.0,         // 光电门中心的 x 位置（可拖）
      gateOn: true,
      view: 'iso',
    };
    this._initRenderer();
    this._initScene();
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
    this.camera.position.set(0.80, 1.16, 1.80);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 0.25;
    this.controls.maxDistance = 4;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(0.0, 0.42, 0.03);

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

    // 平衡铁块（压在后部，让仪器稳定）
    const weight = this._box(0.15, 0.022, 0.10, ironMat);
    weight.position.set(0, BASE_H + 0.011, -BASE_D / 2 + 0.08);
    g.add(weight); this._edges(weight, 0x0a0e11, 0.5);

    // 四个调节螺丝（底脚）
    const footMat = this._metal(0x9aa3ab, 0.35, 0.85);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const foot = this._cyl(0.012, 0.020, footMat, 'y', 18);
      foot.position.set(sx * (BASE_W / 2 - 0.035), -0.010, sz * (BASE_D / 2 - 0.035) * 0.6 + 0.02);
      g.add(foot);
    }
    // 立柱座（中央）
    const collar = this._cyl(0.030, 0.016, darkMat, 'y', 22);
    collar.position.set(0, BASE_H + 0.008, 0);
    g.add(collar); this._edges(collar, 0x0a0e11, 0.45);
  }

  // ═══════════════════════════════════════ ① 立柱
  _buildStand() {
    const g = new THREE.Group();
    this.scene.add(g);
    const mat = this._metal(0x8a949e, 0.35, 0.85);
    const post = this._cyl(0.014, POST_H, mat, 'y', 24);
    post.position.set(0, BASE_H + POST_H / 2, O_Z);
    g.add(post); this._edges(post, 0x0a0e11, 0.35);

    // 立柱顶部托座（承刀口）
    const head = this._box(0.050, 0.018, 0.030, this._metal(0x555f67, 0.45, 0.7));
    head.position.set(0, O_Y - 0.014 - 0.009, O_Z);
    g.add(head); this._edges(head, 0x0a0e11, 0.45);

    // 固定螺丝（柱身侧）
    const screw = this._cyl(0.006, 0.022, this._metal(0xb9c1c8, 0.3, 0.9), 'x', 14);
    screw.position.set(0.022, O_Y - 0.075, O_Z);
    g.add(screw);
    const knob = this._cyl(0.011, 0.008, this._metal(0x8a949e, 0.3, 0.85), 'x', 18);
    knob.position.set(0.037, O_Y - 0.075, O_Z);
    g.add(knob);
  }

  // ═══════════════════════════════════════ ③ 三角形刀口
  _buildKnife() {
    const g = new THREE.Group();
    g.position.set(0, O_Y, KNIFE_Z);
    this.scene.add(g);
    this.knifeGroup = g;

    // 刀口支架：从立柱顶（z=O_Z）向前伸到刀口（z=KNIFE_Z）
    const armMat = this._metal(0x8a949e, 0.4, 0.8);
    const arm = this._box(0.030, 0.014, KNIFE_Z - O_Z, armMat);
    arm.position.set(0, -0.012, (O_Z - KNIFE_Z) / 2 - 0.0);
    g.add(arm); this._edges(arm, 0x0a0e11, 0.4);

    // 三角形棱柱（尖端朝上）：用自定义几何拉出三棱柱
    // 截面三角：尖端在 (0, +KNIFE_H/2)，底边 (-0.018, -KNIFE_H/2) → (0.018, -KNIFE_H/2)
    const shape = new THREE.Shape();
    shape.moveTo(-0.020, -KNIFE_H / 2);
    shape.lineTo(0.020, -KNIFE_H / 2);
    shape.lineTo(0.0, KNIFE_H / 2);
    shape.lineTo(-0.020, -KNIFE_H / 2);
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.026, bevelEnabled: false });
    geo.translate(0, -KNIFE_H / 2 - 0.002, -0.013);
    const mat = this._metal(0xc9d1d8, 0.25, 0.95);
    const knife = new THREE.Mesh(geo, mat);
    knife.castShadow = true; knife.receiveShadow = true;
    g.add(knife);
    this._edges(knife, 0x0a0e11, 0.4);

    // 刀口尖点高亮（悬点标记）
    const tip = new THREE.Mesh(
      new THREE.SphereGeometry(0.0024, 10, 8),
      new THREE.MeshBasicMaterial({ color: 0xffd166 })
    );
    tip.position.set(0, 0, 0);
    g.add(tip);
  }

  // ═══════════════════════════════════════ ⑧⑨⑩ 摆杆（含 26 孔 + 挡光针）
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

    // 挡光针（摆杆下端，**沿 z 向前**伸出）：摆杆摆动时它在 x 方向扫过光电门的光束
    const pinMat = this._metal(0x2a3238, 0.5, 0.5);
    const pin = this._cyl(0.0026, 0.030, pinMat, 'z', 12);
    pin.position.set(0.0, -ROD_L / 2 - 0.010, 0.022);
    rodGroup.add(pin);

    // 悬点孔高亮环（当前套在刀口上的孔）—— 挂在 pivot 原点（=悬点 O，恒在刀口处）
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(HOLE_R + 0.0015, HOLE_R + 0.0045, 22),
      new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false })
    );
    ring.renderOrder = 4;
    ring.position.set(0, 0, ROD_T / 2 + 0.0008);
    this._holeRing = ring;
    pivot.add(ring);

    // 初始状态：按 h = H_DEF 摆放
    this.setH(this.state.h);
  }

  /**
   * 选孔：h 带符号。|h| = 悬点 O 到重心 G 的距离（m）。
   *   h > 0：悬点在**重心上方**（挂重心以上的某孔）；
   *   h < 0：把**摆杆倒转 180°**再用另一侧的孔（教材："将摆杆倒转过来，用相同的方法测试"）
   *          —— 倒转后重心仍在悬点下方 |h| 处（稳定的摆），只是摆杆的朝向反过来。
   * 所以 3D 里：重心始终在悬点下方 |h|；h<0 时把摆杆组绕 z 转 π。
   */
  setH(h) {
    this.state.h = h;
    const a = Math.abs(h);
    this.rodGroup.position.set(0, -a, 0);
    this.rodGroup.rotation.z = h < 0 ? Math.PI : 0;
    this._updateRodVisual();
    this._placeGate();
  }

  /** 光电门高度随挂孔变化：门的光束对准「摆杆下端挡光针」的高度 */
  _placeGate() {
    if (!this.gateGroup) return;
    const yPin = O_Y - Math.abs(this.state.h) - ROD_L / 2 - 0.010;
    this.gateGroup.position.y = Math.max(0.062, yPin);
  }

  _updateRodVisual() {
    if (!this.rodGroup) return;
    if (this._holeRing) this._holeRing.visible = true;
  }

  // ═══════════════════════════════════════ 光电门
  _buildGate() {
    const g = new THREE.Group();
    g.position.set(this.state.gateX, O_Y - 0.55, ROD_Z);
    this.scene.add(g);
    this.gateGroup = g;

    const bodyMat = this._metal(0x232c33, 0.65, 0.2);
    // U 形门：左右两根立柱 + 顶部横梁，一个口朝下的门
    const W = 0.070, H = 0.060;
    for (const sx of [-1, 1]) {
      const p = this._box(0.012, H, 0.022, bodyMat);
      p.position.set(sx * W / 2, 0, 0);
      g.add(p); this._edges(p, 0x0a0e11, 0.5);
    }
    const top = this._box(W + 0.012, 0.012, 0.022, bodyMat);
    top.position.set(0, H / 2, 0);
    g.add(top); this._edges(top, 0x0a0e11, 0.5);

    // 红外对射线（红色细线，横跨门内）
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0008, 0.0008, W, 6),
      new THREE.MeshBasicMaterial({ color: 0xff5a52 })
    );
    beam.rotation.z = Math.PI / 2;
    beam.position.set(0, 0, 0);
    this.gateBeam = beam;
    g.add(beam);
    this._placeGate();     // 门高对准当前挂孔的挡光针
  }

  /** 移动光电门到指定 x（相对立柱） */
  setGateX(x) {
    this.state.gateX = x;
    if (this.gateGroup) this.gateGroup.position.x = x;
  }

  // ═══════════════════════════════════════ 状态 → 场景
  update(st) {
    this.state = { ...this.state, ...st };
    const th = this.state.theta || 0;
    if (this.rodPivot) this.rodPivot.rotation.z = th;
    // 光电门光束：被挡光针遮住时变亮/变暗
    if (this.gateBeam) {
      const xPin = this.pinX ? this.pinX() : 0;
      const dx = Math.abs(xPin - this.state.gateX);
      const blocked = dx < 0.012;
      this.gateBeam.material.color.setHex(blocked ? 0x53ffc4 : 0xff5a52);
    }
  }

  /** 当前挡光针的世界 x（供判断是否过门） */
  pinX() {
    // 挡光针在 rodGroup 局部 (0, -ROD_L/2 - 0.010)，rodGroup 再偏移 (0, −h)；
    // 绕 z 转 θ 后：x' = 0·cosθ − y·sinθ = −y·sinθ
    const th = this.rodPivot ? this.rodPivot.rotation.z : 0;
    const yRelO = (this.rodGroup ? this.rodGroup.position.y : 0) + (-ROD_L / 2 - 0.010);
    return -Math.sin(th) * yRelO;
  }

  // ═══════════════════════════════════════ 视角
  setView(name) {
    const V = {
      iso:   { p: [0.80, 1.16, 1.80], t: [0.00, 0.42, 0.03] },
      rod:   { p: [0.34, 0.46, 0.92], t: [0.00, 0.38, 0.042] },
      knife: { p: [0.18, 0.82, 0.34], t: [0.00, 0.66, 0.042] },
      gate:  { p: [0.30, 0.24, 0.48], t: [0.00, 0.16, 0.042] },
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
    this._stepCam(dt);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  dispose() { this._stopped = true; }
}
