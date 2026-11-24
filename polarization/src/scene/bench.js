/**
 * 3D 光学平台场景（three.js）
 * ════════════════════════════════════════════════════════════════
 * 坐标约定：光沿 +z 传播，x 向右，y 向上。
 * 「迎着光看」= 相机位于 +z 朝 −z 方向观察，看到的就是 xOy 平面。
 *
 * 三种工作模式：
 *   'malus'      起偏器 + 检偏器
 *   'brewster'   玻璃界面（平面入射、反射、折射）
 *   'waveplate'  起偏器 + 1/4 波片 + 检偏器
 */
import * as THREE from 'three';
import { theme } from '../ui/theme.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const TAU = Math.PI * 2;

/** 元件在 z 轴上的位置 */
const Z = {
  source: -2.6,
  polarizer: -1.25,
  qwp: 0.0,
  analyzer: 1.35,
  detector: 2.45,
};

// 光束 / 标记色跟着主题走（深色下是"发光"，浅色下压深）；
// 金属、深色件、玻璃是**实物**，浅色下取同值（不换色）。
const COL = theme.scene.colors;

// 光束的混合方式必须**在创建时就按主题定**：这些材质每次重算都会重建，
// 只在 applyTheme() 里 traverse 改一次是不够的 —— 下一次 recompute 又变回加法混合。
const beamBlend = () => (theme.name === 'light' ? THREE.NormalBlending : THREE.AdditiveBlending);

// 浅色下光柱没了"加法发光"的膨胀感，只剩几像素宽的半透明线 —— 必须把不透明度抬上去，
// 不然整条光路在白底上等于消失（出图才发现：断言全绿但肉眼看不见）。
const beamAlpha = (a) => (theme.name === 'light' ? Math.min(1, a * 1.7) : a);

/* ── 布儒斯特实验（导轨 + 白屏）的几何常量 ──────────────────
 * 本实验把光路放在水平面内：光沿 +z 传播、光束高度 y = 0，
 * 玻璃片绕竖直轴转动，反射光在水平面内偏折 2θᵢ。
 * 于是「入射面」就是 xOz 平面，p 分量沿 x（水平）、s 分量沿 y（竖直）。
 */
const ZB = {
  laser: -2.80,       // 激光器出射端附近
  polarizer: -1.55,   // 起偏器
};                    // 玻璃片转轴固定在 z = 0
const BEAM_Y = 0;          // 光束高度
const RAIL_TOP = -1.015;   // 导轨上表面
const FLOOR_Y = -1.15;     // 台面
const STAGE_Y = -0.78;     // 玻璃转台台面（摇臂所在高度）
const GLASS_W = 1.50;      // 玻璃片宽（水平）
const GLASS_H = 1.15;      // 玻璃片高（竖直）
const GLASS_T = 0.14;      // 玻璃片厚
const SCR_HALF = 0.60;     // 白屏半高

export class PolarBench {
  constructor(canvas) {
    this.canvas = canvas;
    this.disposed = false;
    this.mode = 'malus';
    this.paused = false;
    this.time = 0;

    // 当前状态（由外部 update 注入）
    this.state = {
      polarizerAngle: 0,      // rad
      analyzerAngle: 0,
      qwpAngle: 0,
      intensity: [1, 0.5, 0.5, 0.5], // 源 / 经起偏器 / 经波片 / 经检偏器
      jones: null,
      showEField: true,
      showHelix: true,
      // 布儒斯特（导轨 + 玻璃转台 + 白屏）
      thetaI: 0.6,
      thetaT: 0.4,
      Rs: 0.1,
      Rp: 0.05,
      n1: 1, n2: 1.5,
      brewAlpha: 0,        // 起偏器方位角（rad，0 = p 偏振）
      screenDist: 2.0,     // 白屏到玻璃转轴的距离
      reflectI: 0.3,       // 白屏上的相对光强
    };

    this._initRenderer();
    this._initScene();
    this._buildRail();
    this._buildStraightBench();
    this._buildBrewsterBench();
    this._applyMode();

    this.resize();
    this.animate();
  }

  // ═══════════════════════════════════════════ 基础
  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas, antialias: true, alpha: true,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
  }

  _initScene() {
    const w = this.canvas.clientWidth || 800;
    const h = this.canvas.clientHeight || 600;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, w / h, 0.01, 100);
    this.camera.position.set(3.2, 2.3, 4.0);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.075;
    this.controls.minDistance = 1.2;
    this.controls.maxDistance = 14;
    this.controls.target.set(0, 0, 0);
    this.controls.update();

    // 光照
    // 三盏灯都留引用：切主题时要调强度（浅色背景需要更平的对比、更弱的轮廓光）
    this.hemi = new THREE.HemisphereLight(0xeaf4ff, 0x101a22, theme.scene.hemi);
    this.scene.add(this.hemi);

    const key = new THREE.DirectionalLight(0xffffff, theme.scene.key);
    key.position.set(3.5, 5, 4);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 20;
    const sc = key.shadow.camera;
    sc.left = -4; sc.right = 4; sc.top = 4; sc.bottom = -4;
    sc.updateProjectionMatrix();
    this.scene.add(key);
    this.keyLight = key;

    const rim = new THREE.DirectionalLight(0x35d6ff, theme.scene.rim);
    rim.position.set(-4, 2, -3.5);
    this.scene.add(rim);
    this.rimLight = rim;

    const fill = new THREE.PointLight(0x7aa6ff, 0.5, 14, 2);
    fill.position.set(0, -2.5, 3);
    this.scene.add(fill);

    // 地面（颜色由主题给，换主题时网格重建、地板改色）
    this._makeGrid();

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(14, 14),
      new THREE.MeshStandardMaterial({
        color: theme.scene.floor, roughness: 0.94, metalness: 0.04,
      })
    );
    this.floorMat = floor.material;
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -1.152;
    floor.receiveShadow = true;
    this.scene.add(floor);
    this.floor = floor;
  }

  /**
   * 地面网格。`GridHelper` 把颜色**烘进顶点色**，改材质无效 → 换主题时整块重建，
   * 并把当前的"显示 / 隐藏"状态接回去（左栏有「台面网格」开关）。
   */
  _makeGrid() {
    const S = theme.scene;
    const visible = this.grid ? this.grid.visible : true;
    if (this.grid) {
      this.scene.remove(this.grid);
      this.grid.geometry.dispose();
      this.grid.material.dispose();
    }
    const grid = new THREE.GridHelper(14, 28, S.gridMajor, S.gridMinor);
    grid.position.y = -1.15;
    grid.material.transparent = true;
    grid.material.opacity = S.gridOpacity;
    grid.visible = visible;
    this.scene.add(grid);
    this.grid = grid;
  }

  /**
   * 切换主题：环境层（地面 / 网格 / 曝光 / 灯光）+ **光束的混合方式**。
   *
   * ★ 光束必须动：全场景的激光都用 `AdditiveBlending`（加法混合），那是"在暗环境里发光"
   *   的画法 —— 白底上 `底色 + 光束色` 直接饱和成白色，整条光路会**彻底消失**。
   *   浅色主题下统一改成普通混合，并把描边的透明度抬一点（否则细线太淡）。
   *   原值记在材质 userData 里，切回深色可逆。
   */
  applyTheme() {
    const S = theme.scene;
    const light = theme.name === 'light';

    if (this.floorMat) this.floorMat.color.setHex(S.floor);
    if (this.renderer) this.renderer.toneMappingExposure = S.exposure;
    if (this.hemi) this.hemi.intensity = S.hemi;
    if (this.keyLight) this.keyLight.intensity = S.key;
    if (this.rimLight) this.rimLight.intensity = S.rim;
    this._makeGrid();

    // ★ 光束的**颜色**是建材质时定死的，切主题后必须整段重建，
    //   否则浅色下还留着深色版的淡蓝（0x9fc4e0）——在白底上就是一条看不见的雾。
    if (this._rebuildBeams && this.beamGroup) this._rebuildBeams();

    // ★ 光束的**颜色**是建材质时定死的，切主题后必须整段重建，
    //   否则浅色下还留着深色版的淡蓝（0x9fc4e0）——在白底上就是一条看不见的雾。
    if (this._rebuildBeams && this.beamGroup) this._rebuildBeams();

    this.scene.traverse((o) => {
      const m = o.material;
      if (!m) return;
      if (m.userData.__additive === undefined) {
        m.userData.__additive = m.blending === THREE.AdditiveBlending;
      }
      if (!m.userData.__additive) return;
      if (m.userData.__opacity === undefined) m.userData.__opacity = m.opacity;
      m.blending = light ? THREE.NormalBlending : THREE.AdditiveBlending;
      m.opacity = light
        ? Math.min(1, m.userData.__opacity * 1.6)
        : m.userData.__opacity;
      m.needsUpdate = true;
    });
  }

  _buildRail() {
    const railMat = new THREE.MeshStandardMaterial({
      color: COL.dark, roughness: 0.55, metalness: 0.7,
    });
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.07, 6.6), railMat);
    rail.position.set(0, -1.05, 0);
    rail.castShadow = true;
    rail.receiveShadow = true;
    this.scene.add(rail);
    this.rail = rail;
  }

  // ═══════════════════════════════════════════ 通用元件构造
  /** 圆形光学元件（薄圆盘）+ 透振/光轴指示线 */
  _makeDisc({ radius = 0.42, color = COL.cyan, axisColor = null, thickness = 0.035 } = {}) {
    const group = new THREE.Group();

    // 圆盘本体：半透明玻璃质感
    const disc = new THREE.Mesh(
      new THREE.CylinderGeometry(radius, radius, thickness, 48),
      new THREE.MeshStandardMaterial({
        color: 0x0e2632,
        emissive: color,
        emissiveIntensity: 0.28,
        roughness: 0.2,
        metalness: 0.3,
        transparent: true,
        opacity: 0.72,
      })
    );
    disc.rotation.x = Math.PI / 2;   // 轴向沿 z
    disc.castShadow = true;
    group.add(disc);
    group.userData.disc = disc;

    // 外圈
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(radius, 0.016, 12, 56),
      new THREE.MeshStandardMaterial({
        color: COL.metal, roughness: 0.3, metalness: 0.95,
      })
    );
    ring.position.z = 0;
    group.add(ring);
    group.userData.ring = ring;

    // 指示线（透振轴 / 快轴）
    const ac = axisColor ?? color;
    const axis = new THREE.Mesh(
      new THREE.BoxGeometry(radius * 1.86, 0.026, 0.026),
      new THREE.MeshBasicMaterial({ color: ac })
    );
    axis.position.z = thickness * 0.6;
    group.add(axis);
    group.userData.axis = axis;

    // 指示线的辉光
    const axisGlow = new THREE.Mesh(
      new THREE.BoxGeometry(radius * 1.86, 0.055, 0.055),
      new THREE.MeshBasicMaterial({
        color: ac, transparent: true, opacity: beamAlpha(0.3),
        blending: beamBlend(), depthWrite: false,
      })
    );
    axisGlow.position.z = thickness * 0.6;
    group.add(axisGlow);
    group.userData.axisGlow = axisGlow;

    // 支架
    const post = new THREE.Mesh(
      new THREE.CylinderGeometry(0.045, 0.06, 0.62, 16),
      new THREE.MeshStandardMaterial({ color: COL.metal, roughness: 0.35, metalness: 0.9 })
    );
    post.position.y = -radius - 0.26;
    post.castShadow = true;
    group.add(post);

    const base = new THREE.Mesh(
      new THREE.BoxGeometry(0.30, 0.05, 0.30),
      new THREE.MeshStandardMaterial({ color: COL.dark, roughness: 0.5, metalness: 0.75 })
    );
    base.position.y = -1.03;
    base.castShadow = true;
    group.add(base);

    return group;
  }

  /** 一段沿 z 的光束（圆柱） */
  _makeBeamSegment(z1, z2, color, radius = 0.055) {
    const len = Math.abs(z2 - z1);
    const geo = new THREE.CylinderGeometry(radius, radius, len, 20, 1, true);
    const mat = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: beamAlpha(0.55),
      blending: beamBlend(), depthWrite: false, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = Math.PI / 2;
    mesh.position.z = (z1 + z2) / 2;
    return mesh;
  }

  // ═══════════════════════════════════════════ 直线光路（模式 1 / 3）
  _buildStraightBench() {
    const g = new THREE.Group();
    this.straightGroup = g;
    this.scene.add(g);

    // ---- 光源
    const src = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.CylinderGeometry(0.17, 0.19, 0.7, 24),
      new THREE.MeshStandardMaterial({ color: 0x2a3947, roughness: 0.4, metalness: 0.85 })
    );
    body.rotation.x = Math.PI / 2;
    body.castShadow = true;
    src.add(body);
    const lens = new THREE.Mesh(
      new THREE.CylinderGeometry(0.1, 0.1, 0.04, 24),
      new THREE.MeshBasicMaterial({ color: 0xfff0c0 })
    );
    lens.rotation.x = Math.PI / 2;
    lens.position.z = 0.37;
    src.add(lens);
    const halo = new THREE.Mesh(
      new THREE.SphereGeometry(0.17, 20, 16),
      new THREE.MeshBasicMaterial({
        color: 0xffe9a8, transparent: true, opacity: beamAlpha(0.22),
        blending: beamBlend(), depthWrite: false,
      })
    );
    halo.position.z = 0.42;
    src.add(halo);
    src.position.z = Z.source;
    g.add(src);
    this.sourceGroup = src;

    // ---- 三个光学元件
    this.polarizer = this._makeDisc({ color: COL.cyan, axisColor: COL.cyan });
    this.polarizer.position.z = Z.polarizer;
    g.add(this.polarizer);

    this.qwp = this._makeDisc({ color: COL.violet, axisColor: COL.violet });
    this.qwp.position.z = Z.qwp;
    // 波片额外画一条慢轴（与快轴垂直）
    const slowAxis = new THREE.Mesh(
      new THREE.BoxGeometry(0.42 * 1.86, 0.014, 0.014),
      new THREE.MeshBasicMaterial({ color: 0x6d5bd0 })
    );
    slowAxis.position.z = 0.03;
    slowAxis.rotation.z = Math.PI / 2;
    this.qwp.add(slowAxis);
    this.qwp.userData.slowAxis = slowAxis;
    g.add(this.qwp);

    this.analyzer = this._makeDisc({ color: COL.amber, axisColor: COL.amber });
    this.analyzer.position.z = Z.analyzer;
    g.add(this.analyzer);

    // ---- 探测器
    const det = new THREE.Group();
    const screen = new THREE.Mesh(
      new THREE.BoxGeometry(0.75, 0.75, 0.05),
      new THREE.MeshStandardMaterial({ color: 0x16232c, roughness: 0.6, metalness: 0.3 })
    );
    screen.castShadow = true;
    det.add(screen);
    const frame = new THREE.Mesh(
      new THREE.TorusGeometry(0.53, 0.03, 10, 48),
      new THREE.MeshStandardMaterial({ color: COL.metal, roughness: 0.35, metalness: 0.9 })
    );
    det.add(frame);
    // 光斑（随强度变化）
    const spot = new THREE.Mesh(
      new THREE.CircleGeometry(0.3, 40),
      new THREE.MeshBasicMaterial({
        color: COL.cyan, transparent: true, opacity: beamAlpha(0.8),
        blending: beamBlend(), depthWrite: false,
      })
    );
    spot.position.z = -0.032;
    spot.rotation.y = Math.PI;
    det.add(spot);
    this.detectorSpot = spot;

    const spotGlow = new THREE.Mesh(
      new THREE.CircleGeometry(0.46, 40),
      new THREE.MeshBasicMaterial({
        color: COL.cyan, transparent: true, opacity: beamAlpha(0.2),
        blending: beamBlend(), depthWrite: false,
      })
    );
    spotGlow.position.z = -0.04;
    spotGlow.rotation.y = Math.PI;
    det.add(spotGlow);
    this.detectorGlow = spotGlow;

    det.position.z = Z.detector;
    g.add(det);
    this.detectorGroup = det;

    // ---- 光束段（动态重建）
    this.beamGroup = new THREE.Group();
    g.add(this.beamGroup);
    this.beamSegments = [];

    // ---- 电场矢量螺旋线
    this.eGroup = new THREE.Group();
    g.add(this.eGroup);

    this.helixLine = new THREE.Line(
      new THREE.BufferGeometry().setAttribute(
        'position', new THREE.BufferAttribute(new Float32Array(202 * 3), 3)
      ),
      new THREE.LineBasicMaterial({
        color: COL.violet, transparent: true, opacity: beamAlpha(0.95),
        blending: beamBlend(), depthWrite: false,
      })
    );
    this.eGroup.add(this.helixLine);

    // 一组电场矢量箭头（用线段表示）
    const NVEC = 26;
    this.eVecLine = new THREE.LineSegments(
      new THREE.BufferGeometry().setAttribute(
        'position', new THREE.BufferAttribute(new Float32Array(NVEC * 2 * 3), 3)
      ),
      new THREE.LineBasicMaterial({
        color: COL.eVec, transparent: true, opacity: beamAlpha(0.42),
        blending: beamBlend(), depthWrite: false,
      })
    );
    this.eVecCount = NVEC;
    this.eGroup.add(this.eVecLine);

    // 轴心参考线
    const axisGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, Z.polarizer), new THREE.Vector3(0, 0, Z.detector),
    ]);
    const axisLine = new THREE.Line(axisGeo, new THREE.LineDashedMaterial({
      color: 0x3f6b80, dashSize: 0.08, gapSize: 0.06,
      transparent: true, opacity: 0.55,
    }));
    axisLine.computeLineDistances();   // 虚线必须调用，否则不显示
    this.eGroup.add(axisLine);

    this._rebuildBeams();
  }

  /** 依据当前可见元件重建光束分段 */
  _rebuildBeams() {
    while (this.beamGroup.children.length) {
      const c = this.beamGroup.children.pop();
      c.geometry?.dispose();
      this.beamGroup.remove(c);
    }
    this.beamSegments = [];

    const chain = [{ z: Z.source, key: 'source' }];
    if (this.polarizer.visible) chain.push({ z: Z.polarizer, key: 'polarizer' });
    if (this.qwp.visible) chain.push({ z: Z.qwp, key: 'qwp' });
    if (this.analyzer.visible) chain.push({ z: Z.analyzer, key: 'analyzer' });
    chain.push({ z: Z.detector, key: 'detector' });

    for (let i = 0; i < chain.length - 1; i++) {
      const a = chain[i], b = chain[i + 1];
      let color = COL.beamUnpol;
      if (a.key === 'polarizer') color = COL.beamPol;
      if (a.key === 'qwp') color = COL.beamEllip;
      if (a.key === 'analyzer') color = COL.beamOut;

      const seg = this._makeBeamSegment(a.z, b.z, color);
      this.beamGroup.add(seg);
      this.beamSegments.push({ mesh: seg, from: a.key, to: b.key });
    }
  }

  // ═══════════════════════════════════════════ 布儒斯特光路（导轨 + 白屏）
  /**
   * 真实实验装置：
   *   激光器 ── 起偏器 ── 待测玻璃片（装在可转动的底座上）
   *                              └→ 反射光 → 白屏（随反射光摆动的摇臂上）
   * 调整「起偏器方位角 α」与「玻璃转台转角 θᵢ」，可使反射光在白屏上消光。
   */
  _buildBrewsterBench() {
    const g = new THREE.Group();
    this.brewsterGroup = g;
    this.scene.add(g);

    const metalMat = new THREE.MeshStandardMaterial({
      color: COL.metal, roughness: 0.32, metalness: 0.92,
    });
    const darkMat = new THREE.MeshStandardMaterial({
      color: COL.dark, roughness: 0.5, metalness: 0.75,
    });

    // ══════ 1. 激光器（氦氖激光）
    const laser = new THREE.Group();
    const lBody = new THREE.Mesh(
      new THREE.CylinderGeometry(0.135, 0.15, 1.05, 28),
      new THREE.MeshStandardMaterial({ color: 0x27333f, roughness: 0.35, metalness: 0.88 })
    );
    lBody.rotation.x = Math.PI / 2;
    lBody.castShadow = true;
    laser.add(lBody);

    const lBarrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.072, 0.09, 0.24, 24),
      new THREE.MeshStandardMaterial({ color: 0x18222b, roughness: 0.28, metalness: 0.92 })
    );
    lBarrel.rotation.x = Math.PI / 2;
    lBarrel.position.z = 0.62;
    lBarrel.castShadow = true;
    laser.add(lBarrel);

    // 出光口
    this.bLaserAperture = new THREE.Mesh(
      new THREE.CircleGeometry(0.042, 24),
      new THREE.MeshBasicMaterial({ color: COL.laser })
    );
    this.bLaserAperture.position.z = 0.745;
    laser.add(this.bLaserAperture);

    const lHalo = new THREE.Mesh(
      new THREE.SphereGeometry(0.15, 18, 14),
      new THREE.MeshBasicMaterial({
        color: COL.laser, transparent: true, opacity: beamAlpha(0.2),
        blending: beamBlend(), depthWrite: false,
      })
    );
    lHalo.position.z = 0.80;
    laser.add(lHalo);

    // 铭牌（“He-Ne LASER”位置的示意）
    const lPlate = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.07, 0.02), darkMat);
    lPlate.position.set(0, 0.155, 0);
    laser.add(lPlate);

    laser.add(this._makeStand(0.05, -0.15));
    laser.position.set(0, BEAM_Y, ZB.laser);
    g.add(laser);
    this.bLaser = laser;

    // ══════ 2. 起偏器（装在读数盘上，可绕光轴转动 α）
    this.bPolarizer = this._makeDisc({ color: COL.cyan, axisColor: COL.cyan, radius: 0.30 });
    this.bPolarizer.position.set(0, BEAM_Y, ZB.polarizer);
    g.add(this.bPolarizer);

    // 读数盘（不随偏振片转动，便于读取 α）
    const dial = new THREE.Mesh(
      new THREE.TorusGeometry(0.345, 0.012, 10, 56),
      new THREE.MeshStandardMaterial({ color: 0x6f8697, roughness: 0.4, metalness: 0.85 })
    );
    dial.position.set(0, BEAM_Y, ZB.polarizer + 0.012);
    g.add(dial);

    // ══════ 3. 玻璃片 + 转台
    // 随之转动的部分（绕竖直轴）
    this.bGlassStage = new THREE.Group();
    g.add(this.bGlassStage);

    const plateMat = new THREE.MeshPhysicalMaterial({
      color: 0xbfe4f5, metalness: 0.0, roughness: 0.05,
      transparent: true, opacity: 0.26,
      side: THREE.DoubleSide,
      // 说明：不使用 transmission。three.js 的 transmission 需要每帧把整个场景
      // 再渲染一遍到离屏缓冲，在弱显卡／软件渲染下会明显掉帧；本场景里玻璃片
      // 很薄，用半透明 + 高亮轮廓即可获得同样的观感。
    });
    this.bPlate = new THREE.Mesh(
      new THREE.BoxGeometry(GLASS_W, GLASS_H, GLASS_T), plateMat
    );
    this.bGlassStage.add(this.bPlate);

    // 玻璃片轮廓（让薄片在暗背景下也能看清）
    this.bPlateEdge = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(GLASS_W, GLASS_H, GLASS_T)),
      new THREE.LineBasicMaterial({ color: 0xa8ecff, transparent: true, opacity: 0.75 })
    );
    this.bGlassStage.add(this.bPlateEdge);

    // 夹具：把玻璃片夹在转台上
    const clamp = new THREE.Mesh(
      new THREE.BoxGeometry(0.34, 0.24, 0.20), darkMat
    );
    clamp.position.y = -GLASS_H / 2 - 0.05;
    clamp.castShadow = true;
    this.bGlassStage.add(clamp);

    // 转动台面
    const topDisc = new THREE.Mesh(
      new THREE.CylinderGeometry(0.46, 0.46, 0.05, 40),
      new THREE.MeshStandardMaterial({ color: 0x33414d, roughness: 0.4, metalness: 0.85 })
    );
    topDisc.position.y = STAGE_Y;
    topDisc.castShadow = true;
    this.bGlassStage.add(topDisc);

    // 固定底盘 + 刻度环
    const baseDisc = new THREE.Mesh(
      new THREE.CylinderGeometry(0.54, 0.58, 0.06, 44),
      darkMat
    );
    baseDisc.position.y = STAGE_Y - 0.06;
    baseDisc.castShadow = true;
    g.add(baseDisc);

    const scaleRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.545, 0.009, 8, 64),
      new THREE.MeshStandardMaterial({ color: COL.cyan, roughness: 0.35, metalness: 0.6 })
    );
    scaleRing.rotation.x = Math.PI / 2;
    scaleRing.position.y = STAGE_Y - 0.03;
    g.add(scaleRing);

    // 转台立柱 + 底座
    const stagePost = new THREE.Mesh(
      new THREE.CylinderGeometry(0.075, 0.095, 0.13, 18), metalMat
    );
    stagePost.position.y = STAGE_Y - 0.15;
    g.add(stagePost);

    const stageBase = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.05, 0.34), darkMat);
    stageBase.position.y = RAIL_TOP + 0.025;
    g.add(stageBase);

    // ══════ 4. 白屏（装在随反射光摆动的摇臂上）
    this.bScreen = new THREE.Group();
    const scrMesh = new THREE.Mesh(
      new THREE.BoxGeometry(SCR_HALF * 2, SCR_HALF * 2, 0.05),
      new THREE.MeshStandardMaterial({
        color: 0xf0f5f8, roughness: 0.95, metalness: 0.0,
        // 加一点自发光，使白屏正反两面都像真实的白色接收屏
        emissive: 0x4c565f, emissiveIntensity: 1.0,
      })
    );
    this.bScreen.add(scrMesh);
    this.bScreen.add(new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(SCR_HALF * 2 + 0.05, SCR_HALF * 2 + 0.05, 0.06)),
      new THREE.LineBasicMaterial({ color: 0x8fa9b8, transparent: true, opacity: 0.9 })
    ));

    // 光斑（正、反两面各一个，无论从哪侧观察都能看到）
    // 用普通混合而非加色混合：红光斑落在白屏幕上才会呈现真正的红色，
    // 亮度降低时自然变成淡粉色，完全消光时 opacity → 0 即彻底消失。
    this.bSpotGlow = new THREE.Mesh(
      new THREE.CircleGeometry(0.34, 40),
      new THREE.MeshBasicMaterial({
        color: COL.laser, transparent: true, opacity: 0.2, depthWrite: false,
      })
    );
    this.bSpotGlow.position.z = 0.028;
    this.bScreen.add(this.bSpotGlow);

    this.bSpot = new THREE.Mesh(
      new THREE.CircleGeometry(0.14, 40),
      new THREE.MeshBasicMaterial({
        color: 0xff3b30, transparent: true, opacity: 0.9, depthWrite: false,
      })
    );
    this.bSpot.position.z = 0.031;
    this.bScreen.add(this.bSpot);

    this.bSpotGlowBack = this.bSpotGlow.clone();
    this.bSpotGlowBack.position.z = -0.028;
    this.bSpotGlowBack.rotation.y = Math.PI;
    this.bScreen.add(this.bSpotGlowBack);

    this.bSpotBack = this.bSpot.clone();
    this.bSpotBack.position.z = -0.031;
    this.bSpotBack.rotation.y = Math.PI;
    this.bScreen.add(this.bSpotBack);

    g.add(this.bScreen);

    // 摇臂（从转轴水平伸出）与立柱
    this.bScreenArm = new THREE.Mesh(
      new THREE.BoxGeometry(1, 0.055, 0.055), metalMat
    );
    g.add(this.bScreenArm);

    this.bScreenStand = new THREE.Mesh(
      new THREE.CylinderGeometry(0.042, 0.05, 1, 14), metalMat
    );
    this.bScreenStand.castShadow = true;
    g.add(this.bScreenStand);

    // ══════ 5. 光线
    this.bRayIn = this._makeRay(COL.laser);        // 激光 → 玻璃
    this.bRayRefl = this._makeRay(COL.laser);      // 玻璃 → 白屏
    this.bRayInside = this._makeRay(0xff9a8f);     // 玻璃内部
    this.bRayOut = this._makeRay(0xff9a8f);        // 穿出玻璃
    g.add(this.bRayIn.group, this.bRayRefl.group, this.bRayInside.group, this.bRayOut.group);

    // ══════ 6. 界面法线（虚线）
    this.bNormal = new THREE.Line(
      new THREE.BufferGeometry().setAttribute(
        'position', new THREE.BufferAttribute(new Float32Array(6), 3)
      ),
      new THREE.LineDashedMaterial({
        color: 0x8fb0c4, dashSize: 0.09, gapSize: 0.07,
        transparent: true, opacity: 0.8,
      })
    );
    g.add(this.bNormal);

    g.visible = false;
  }

  /** 一条可动态更新的光线（细管 + 辉光）。材质开启透明，便于按光强调亮度 */
  _makeRay(color) {
    const group = new THREE.Group();
    const N = 2;
    const core = new THREE.Line(
      new THREE.BufferGeometry().setAttribute(
        'position', new THREE.BufferAttribute(new Float32Array(N * 3), 3)
      ),
      new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.9 })
    );
    const tube = new THREE.Mesh(
      new THREE.CylinderGeometry(0.018, 0.018, 1, 12, 1, true),
      new THREE.MeshBasicMaterial({
        color, transparent: true, opacity: beamAlpha(0.75),
        blending: beamBlend(), depthWrite: false, side: THREE.DoubleSide,
      })
    );
    group.add(core, tube);
    return { group, core, tube, color };
  }

  /** 光学元件支架：立柱 + 底座（默认落在导轨面上） */
  _makeStand(radius = 0.05, yTop = -0.15, bottomY = RAIL_TOP) {
    const grp = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({
      color: COL.metal, roughness: 0.35, metalness: 0.9,
    });
    const len = Math.max(0.05, yTop - bottomY);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius * 1.2, 1, 14), mat);
    post.scale.y = len;
    post.position.y = yTop - len / 2;
    post.castShadow = true;
    grp.add(post);

    const base = new THREE.Mesh(
      new THREE.BoxGeometry(0.30, 0.05, 0.30),
      new THREE.MeshStandardMaterial({ color: COL.dark, roughness: 0.5, metalness: 0.75 })
    );
    base.position.y = bottomY + 0.025;
    base.castShadow = true;
    grp.add(base);
    return grp;
  }

  /** 更新一条光线的两个端点 */
  _setRay(ray, p1, p2) {
    const pos = ray.core.geometry.attributes.position.array;
    pos[0] = p1.x; pos[1] = p1.y; pos[2] = p1.z;
    pos[3] = p2.x; pos[4] = p2.y; pos[5] = p2.z;
    ray.core.geometry.attributes.position.needsUpdate = true;
    ray.core.geometry.computeBoundingSphere();

    const mid = p1.clone().add(p2).multiplyScalar(0.5);
    const dir = p2.clone().sub(p1);
    const len = dir.length();
    ray.tube.position.copy(mid);
    ray.tube.scale.set(1, Math.max(len, 1e-4), 1);
    ray.tube.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0), dir.normalize()
    );
  }

  // ═══════════════════════════════════════════ 模式切换
  setMode(mode) {
    this.mode = mode;
    this._applyMode();
    if (mode === 'brewster') {
      this.controls.target.set(0, -0.15, 0);
    } else {
      this.controls.target.set(0, 0, 0);
    }
  }

  _applyMode() {
    const isBrew = this.mode === 'brewster';
    this.straightGroup.visible = !isBrew;
    this.brewsterGroup.visible = isBrew;
    this.rail.visible = true;

    if (!isBrew) {
      this.qwp.visible = this.mode === 'waveplate';
      this._rebuildBeams();
    }
  }

  // ═══════════════════════════════════════════ 状态更新
  update(state) {
    Object.assign(this.state, state);
    const s = this.state;

    if (this.mode !== 'brewster') {
      // 元件角度
      this.polarizer.userData.axis.rotation.z = s.polarizerAngle;
      this.polarizer.userData.axisGlow.rotation.z = s.polarizerAngle;
      this.analyzer.userData.axis.rotation.z = s.analyzerAngle;
      this.analyzer.userData.axisGlow.rotation.z = s.analyzerAngle;
      if (this.qwp.userData.axis) {
        this.qwp.userData.axis.rotation.z = s.qwpAngle;
        this.qwp.userData.axisGlow.rotation.z = s.qwpAngle;
        if (this.qwp.userData.slowAxis) {
          this.qwp.userData.slowAxis.rotation.z = s.qwpAngle + Math.PI / 2;
        }
      }

      // 光束各段亮度
      const I = s.intensity;
      const map = { source: I[0], polarizer: I[1], qwp: I[2], analyzer: I[3] };
      for (const seg of this.beamSegments) {
        const v = map[seg.from] ?? 0.5;
        // 亮度映射本身再套一层主题系数：浅色下没有"加法发光"的膨胀感，要抬不透明度
        seg.mesh.material.opacity = beamAlpha(0.1 + 0.72 * clamp01(v));
      }

      // 探测器光斑
      const out = clamp01(I[3]);
      this.detectorSpot.material.opacity = beamAlpha(0.12 + 0.85 * out);
      this.detectorGlow.material.opacity = beamAlpha(0.04 + 0.30 * out);
      this.detectorSpot.scale.setScalar(0.85 + 0.3 * out);

      // 电场矢量 / 螺旋线
      this.eGroup.visible = s.showEField && !!s.jones;
      if (this.eGroup.visible) this._updateEField();
    } else {
      this._updateBrewster();
    }
  }

  /** 电场矢量沿 z 的空间分布（含时间相位） */
  _updateEField() {
    const j = this.state.jones;
    if (!j) return;

    const z1 = this.mode === 'waveplate' ? Z.qwp : Z.polarizer;
    const z2 = Z.analyzer;
    const span = z2 - z1;
    // 让整个区间内大约出现 2 个波长的螺旋
    const k = (TAU * 2) / span;
    const wt = this.time;

    const pos = this.helixLine.geometry.attributes.position.array;
    const N = 100;
    for (let i = 0; i <= N; i++) {
      const z = z1 + (i / N) * span;
      const { ex, ey } = evalField(j, k, z, wt);
      const o = i * 3;
      pos[o] = ex * 0.42; pos[o + 1] = ey * 0.42; pos[o + 2] = z;
    }
    this.helixLine.geometry.attributes.position.needsUpdate = true;
    this.helixLine.geometry.computeBoundingSphere();

    // 电场矢量线段
    const vp = this.eVecLine.geometry.attributes.position.array;
    const NV = this.eVecCount;
    for (let i = 0; i < NV; i++) {
      const z = z1 + ((i + 0.5) / NV) * span;
      const { ex, ey } = evalField(j, k, z, wt);
      const o = i * 6;
      vp[o] = 0; vp[o + 1] = 0; vp[o + 2] = z;
      vp[o + 3] = ex * 0.42; vp[o + 4] = ey * 0.42; vp[o + 5] = z;
    }
    this.eVecLine.geometry.attributes.position.needsUpdate = true;
    this.eVecLine.geometry.computeBoundingSphere();

    // 颜色随偏振类型变化
    const kind = this.state.polarizationKind;
    const col = kind === 'circular' ? COL.mint
      : kind === 'linear' ? COL.cyan : COL.violet;
    this.helixLine.material.color.setHex(col);
  }

  /**
   * 布儒斯特几何更新。
   * 光沿 +z 入射到 z = 0 处的玻璃片；玻璃片绕竖直轴转 θᵢ，
   * 反射光方向为 (sin2θᵢ, 0, −cos2θᵢ)，白屏始终架在这条光线上。
   */
  _updateBrewster() {
    const s = this.state;
    const ti = s.thetaI;
    const tt = isFinite(s.thetaT) ? s.thetaT : Math.asin(
      Math.min(1, (s.n1 / s.n2) * Math.sin(ti))
    );

    const O = new THREE.Vector3(0, BEAM_Y, 0);
    const dIn = new THREE.Vector3(0, 0, 1);
    // 反射方向
    const dRefl = new THREE.Vector3(Math.sin(2 * ti), 0, -Math.cos(2 * ti)).normalize();
    // 折射方向（进入玻璃）
    const dTrans = new THREE.Vector3(Math.sin(tt - ti), 0, Math.cos(tt - ti)).normalize();
    // 界面法线（指向入射侧）
    const nrm = new THREE.Vector3(Math.sin(ti), 0, -Math.cos(ti)).normalize();

    // ── 起偏器透振方向随 α 转动（α = 0 时沿 x，即入射面内）
    const al = s.brewAlpha ?? 0;
    this.bPolarizer.userData.axis.rotation.z = al;
    this.bPolarizer.userData.axisGlow.rotation.z = al;

    // ── 玻璃片与转台一起转动
    this.bGlassStage.rotation.y = -ti;

    // ── 入射光：激光出光口 → 玻璃片
    const laserOut = new THREE.Vector3(0, BEAM_Y, ZB.laser + 0.75);
    this._setRay(this.bRayIn, laserOut, O);
    setRayOpacity(this.bRayIn, 0.85, 0.75);

    // ── 反射光：玻璃片 → 白屏
    const Ds = s.screenDist ?? 2.0;
    const screenPos = O.clone().add(dRefl.clone().multiplyScalar(Ds));
    this._setRay(this.bRayRefl, O, screenPos);

    // 真实反射率本来就不大（R_p 仅 1%~15%），直接按 I 画会觉得"几乎看不见"，
    // 这里用 √I 做感知映射；同时保证 I = 0 时亮度严格为 0，消光依然真实可见。
    const I = clamp01(s.reflectI ?? 0);
    const vis = Math.sqrt(I);
    setRayOpacity(this.bRayRefl, 0.98 * vis, 0.92 * vis);

    // ── 白屏：位置沿反射光走，正面朝向来的光
    this.bScreen.position.copy(screenPos);
    this.bScreen.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 0, 1), dRefl.clone().negate()
    );
    for (const sp of [this.bSpot, this.bSpotBack]) {
      sp.material.opacity = 0.95 * vis;
      sp.scale.setScalar(0.7 + 0.7 * vis);
      sp.visible = vis > 1e-4;
    }
    for (const gl of [this.bSpotGlow, this.bSpotGlowBack]) {
      gl.material.opacity = 0.34 * vis;
      gl.scale.setScalar(0.85 + 0.6 * vis);
      gl.visible = vis > 1e-4;
    }

    // ── 摇臂（水平）与立柱（竖直）
    const armLen = Math.hypot(screenPos.x, screenPos.z);
    this.bScreenArm.scale.x = Math.max(armLen, 0.02);
    this.bScreenArm.position.set(screenPos.x / 2, STAGE_Y, screenPos.z / 2);
    this.bScreenArm.rotation.y = Math.atan2(-screenPos.z, screenPos.x);

    const standTop = BEAM_Y - SCR_HALF;
    const standLen = Math.max(0.08, standTop - FLOOR_Y);
    this.bScreenStand.scale.y = standLen;
    this.bScreenStand.position.set(screenPos.x, standTop - standLen / 2, screenPos.z);

    // ── 玻璃内部的折射光 + 穿出玻璃的光
    const pathIn = GLASS_T / Math.max(Math.cos(tt), 1e-3);
    const exitPt = O.clone().add(dTrans.clone().multiplyScalar(pathIn));
    this._setRay(this.bRayInside, O, exitPt);
    const outEnd = exitPt.clone().add(dIn.clone().multiplyScalar(1.75));
    this._setRay(this.bRayOut, exitPt, outEnd);

    // 透射光强 T = 1 − I（无吸收）
    const T = clamp01(1 - I);
    setRayOpacity(this.bRayInside, 0.4 + 0.4 * T, 0.35 + 0.4 * T);
    setRayOpacity(this.bRayOut, 0.4 + 0.4 * T, 0.35 + 0.4 * T);

    // ── 法线（虚线，随玻璃片转动保持与界面垂直）
    const nPos = this.bNormal.geometry.attributes.position.array;
    nPos[0] = -nrm.x * 0.42; nPos[1] = -nrm.y * 0.42; nPos[2] = -nrm.z * 0.42;
    nPos[3] = nrm.x * 0.95; nPos[4] = nrm.y * 0.95; nPos[5] = nrm.z * 0.95;
    this.bNormal.geometry.attributes.position.needsUpdate = true;
    this.bNormal.geometry.computeBoundingSphere();
    this.bNormal.computeLineDistances();
  }

  // ═══════════════════════════════════════════ 视角
  setView(name) {
    const presets = {
      iso: [[3.2, 2.3, 4.0], [0, 0, 0]],
      front: [[0, 0.1, 6.0], [0, 0, 0]],      // 迎着光看
      alongBeam: [[0, 0.1, 6.0], [0, 0, 0]],
      side: [[6.2, 0.6, 0.02], [0, -0.1, 0]],
      top: [[0, 6.0, 0.02], [0, 0, 0]],
      // 布儒斯特（光路在水平面内；相机放在反射光对侧，才能看到白屏正面）
      brewster: [[-2.85, 2.55, 3.05], [0.62, -0.26, 0.05]],
      brewTop: [[0.55, 7.6, 0.75], [0.28, -0.25, -0.30]],
      brewAlong: [[0.35, 0.95, 6.8], [0.20, -0.15, 0.20]],
    };
    const p = presets[name] || presets.iso;
    this._camTween = {
      from: this.camera.position.clone(),
      to: new THREE.Vector3(...p[0]),
      tFrom: this.controls.target.clone(),
      tTo: new THREE.Vector3(...p[1]),
      // 用真实时间计时，避免帧率低时镜头移动拖很久
      start: performance.now(),
      dur: 620,
    };
  }

  // ═══════════════════════════════════════════ 循环
  animate = () => {
    if (this.disposed) return;
    this._raf = requestAnimationFrame(this.animate);

    if (!this.paused) this.time += 0.032;

    if (this._camTween) {
      const c = this._camTween;
      c.t = Math.min(1, (performance.now() - c.start) / c.dur);
      const e = 1 - Math.pow(1 - c.t, 3);
      this.camera.position.lerpVectors(c.from, c.to, e);
      this.controls.target.lerpVectors(c.tFrom, c.tTo, e);
      if (c.t >= 1) this._camTween = null;
    }

    if (this.eGroup?.visible && !this.paused) this._updateEField();

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  resize() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this._raf);
    this.controls.dispose();
    this.renderer.dispose();
  }
}

// ═══════════════════════════════════════════ 工具
function clamp01(v) { return Math.min(1, Math.max(0, v)); }

/** 同时设置一条光线的核心线与外管的不透明度 */
function setRayOpacity(ray, coreOp, tubeOp) {
  ray.core.material.transparent = true;
  ray.core.material.opacity = clamp01(coreOp);
  ray.tube.material.opacity = clamp01(tubeOp);
}

/**
 * 计算 z 处、时刻 ωt 的电场矢量（xOy 平面分量）
 * E(z,t) = Re[ (x, y)·e^{i(ωt − kz)} ]
 */
function evalField(jones, k, z, wt) {
  const phi = wt - k * z;
  const c = Math.cos(phi), s = Math.sin(phi);
  return {
    ex: jones.x.re * c - jones.x.im * s,
    ey: jones.y.re * c - jones.y.im * s,
  };
}

export { Z as BENCH_Z, COL as BENCH_COL };
