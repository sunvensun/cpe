/**
 * 光磁共振 · 三维装置（three.js）
 * ════════════════════════════════════════════════════════════════
 * 光路是一条直线（沿 +x），磁场**也沿光轴**——这是"纵向"光抽运：
 *
 *   铷灯 → 准直透镜 → 794.8 nm 滤光片 → 偏振片 → λ/4 波片 → ┃吸收泡┃ → 聚光镜 → 光电探测器
 *                                                          ┃      ┃
 *                                                    [射频线圈] [轴向亥姆霍兹]
 *
 * ★ 为什么滤光片 + 偏振片 + λ/4 一个都不能少：
 *   ① 滤光片只放 D₁（794.8 nm）—— D₂ 会抽运到另一个能级、把极化抵消掉；
 *   ② 偏振片 + λ/4 = **圆偏振光**，光子带 ±ħ 角动量，才能把原子抽运到某个 M_F；
 *   ③ 磁场沿光轴，抽运出来的极化方向才和磁场同轴，射频才能让它"翻下马来"。
 *
 * ★ 视觉尺度：射频频率（MHz）与扫场（50 Hz）都太快，三维里看不见；
 *   能看见的是"线圈有没有通电流、吸收泡有没有亮起来"，波形一律画在示波器里。
 */

import * as THREE from 'three';
import { theme } from '../ui/theme.js';
import { INSTR, SWEEP_COIL } from '../core/omr.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const TAU = Math.PI * 2;

/* ── 布局（世界单位；1 单位 ≈ 1 m，光轴沿 +x） */
const TBL = -1.05;
const H = TBL + 0.34;              // 光轴高度 = −0.710

const X_LAMP = -0.520;             // 铷光谱灯（金属炉 + 玻璃泡）
const X_L1 = -0.428;               // 准直透镜 f = 77 mm（教材）
const X_FILT = -0.358;             // 794.8 nm 干涉滤光片
const X_POL = -0.296;              // 偏振片（可绕光轴转）
const X_WP = -0.240;               // λ/4 波片
const X_CELL = 0.000;              // 铷吸收泡（在恒温炉里）
const X_L2 = 0.152;                // 聚光镜 f = 77 mm（教材；到探测器正好一个焦距）
const X_PD = 0.236;                // 光电探测器

// ★ 线圈尺寸取教材附录：水平场 R = 0.2402 m（两只并联）、垂直场 R = 0.1530 m。
//   ★ 扫场**不是**大线圈的第二个绕组 —— 实物是绕在吸收池（恒温炉）上的一只螺线管
//     （107 匝、长 100 mm、平均半径 52 mm → 9.32 G/A），见 SWEEP_COIL。
const COIL_R = 0.2402;             // 水平场（两只并联，250 匝）
const COIL_DX = COIL_R / 2;        // 间距 = 半径
const VCOIL_R = 0.1530;            // 垂直场（两只串联，100 匝）
const VCOIL_DY = VCOIL_R / 2;

const CELL_R = 0.026, CELL_L = 0.082;   // 铷泡 φ52 mm（教材）
const OVEN_R = 0.048, OVEN_L = 0.108;
const RF_R = 0.036, RF_GAP = 0.062, RF_TURNS = 6;   // 泡两侧一对小射频线圈

const COL = () => theme.scene.colors;
const beamBlend = () => (theme.name === 'light' ? THREE.NormalBlending : THREE.AdditiveBlending);
const beamAlpha = (a) => (theme.name === 'light' ? Math.min(1, a * 1.9) : a);

export class OMRBench {
  constructor(canvas) {
    this.canvas = canvas;
    this.paused = false;
    this.time = 0;
    this.state = {
      lampOn: true,
      temp: 30,            // ℃
      current: 0,          // A —— 主磁场
      compH: 0,            // A —— 水平补偿
      compV: 0,            // A —— 垂直补偿
      sweep: 0,            // G —— 扫场幅度
      sweepSign: 1,
      rfOn: false,
      rfAmp: 0.6,
      rf: 3.5,             // MHz
      polAngle: 0,         // °
      showBeam: true,
      showField: true,
    };

    this._initRenderer();
    this._initScene();
    this._buildTable();
    this._buildCoils();
    this._buildCell();
    this._buildSweepCoil();
    this._buildLamp();
    this._buildOptics();
    this._buildDetector();
    this._buildElectronics();
    this._buildBeams();
    this._buildField();
    this._buildLabels();

    this.resize();
    this._applyView('iso');
    this.animate();
  }

  // ═══════════════════════════════════════════ 基础
  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = theme.scene.exposure;
  }

  _initScene() {
    const w = this.canvas.clientWidth || 900;
    const h = this.canvas.clientHeight || 620;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, w / h, 0.01, 100);
    this.camera.position.set(-0.9, 0.1, 1.0);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.16;
    this.controls.maxDistance = 6;
    this.controls.target.set(-0.16, H + 0.02, 0);
    this.controls.update();

    this.hemi = new THREE.HemisphereLight(0xeaf4ff, 0x101a22, theme.scene.hemi * 0.5);
    this.scene.add(this.hemi);

    const key = new THREE.DirectionalLight(0xffffff, theme.scene.key * 0.72);
    key.position.set(2.2, 4.4, 2.6);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 16;
    const sc = key.shadow.camera;
    sc.left = -2.6; sc.right = 2.6; sc.top = 2.6; sc.bottom = -2.6;
    sc.updateProjectionMatrix();
    this.scene.add(key);

    const rim = new THREE.DirectionalLight(0x9fd8ff, theme.scene.rim * 0.7);
    rim.position.set(-3.0, 1.6, -2.4);
    this.scene.add(rim);

    const fill = new THREE.DirectionalLight(0xffe9c8, 0.42);
    fill.position.set(0.4, -1.2, 2.2);
    this.scene.add(fill);
  }

  // ═══════════════════════════════════════════ 台面
  _buildTable() {
    const g = new THREE.Group();
    this.scene.add(g);

    // ★ 台面不能给高 metalness：半球光一照就是一块发亮的浅蓝钢板，
    //   和"暗室里的光学平台"完全不搭。宁可哑光。
    const mat = new THREE.MeshStandardMaterial({
      map: this._tableTexture(), roughness: 0.78, metalness: 0.22,
      color: theme.name === 'light' ? 0xffffff : 0x39434d,
    });
    mat.map.repeat.set(1.4, 1.05);
    mat.map.wrapS = mat.map.wrapT = THREE.RepeatWrapping;
    const top = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.055, 1.02), mat);
    top.position.set(-0.15, TBL - 0.0275, -0.04);
    top.userData.__noFrame = true;
    top.receiveShadow = true;
    top.castShadow = true;
    g.add(top);
    this.tableMat = mat;

    // 台面边框
    const edge = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1.45, 0.055, 1.02)),
      new THREE.LineBasicMaterial({ color: 0x54646f, transparent: true, opacity: 0.35 })
    );
    edge.position.copy(top.position);
    edge.userData.__noFrame = true;
    top.add(edge);

    // 支腿
    const legMat = new THREE.MeshStandardMaterial({ color: COL().metalDark, roughness: 0.55, metalness: 0.6 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.030, 0.86, 16), legMat);
      leg.position.set(top.position.x + sx * 0.62, TBL - 0.055 - 0.43, top.position.z + sz * 0.40);
      leg.castShadow = true;
      leg.userData.__noFrame = true;
      g.add(leg);
    }

    // 地面网格
    this.floor = new THREE.GridHelper(7, 70, theme.scene.gridMajor, theme.scene.gridMinor);
    this.floor.position.set(-0.1, TBL - 0.90, -0.05);
    this.floor.material.transparent = true;
    this.floor.material.opacity = theme.scene.gridOpacity;
    this.scene.add(this.floor);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(7, 7),
      new THREE.MeshStandardMaterial({ color: theme.scene.floor, roughness: 0.92, metalness: 0.05 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(-0.1, TBL - 0.902, -0.05);
    floor.receiveShadow = true;
    this.floorPlane = floor;
    this.scene.add(floor);
  }

  _tableTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = theme.name === 'light' ? '#cfd8de' : '#1a232b';
    g.fillRect(0, 0, 256, 256);
    // 光学平台的 M6 螺孔阵列
    const r = theme.name === 'light' ? 'rgba(90,110,125,0.42)' : 'rgba(120,160,180,0.30)';
    g.fillStyle = r;
    for (let i = 0; i < 8; i++) {
      for (let j = 0; j < 8; j++) {
        g.beginPath();
        g.arc(16 + i * 32, 16 + j * 32, 3.1, 0, TAU);
        g.fill();
      }
    }
    const tex = new THREE.CanvasTexture(c);
    // ★ 不写 colorSpace，纹理会被当线性值用：深色台面会亮成浅灰蓝
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 4;
    return tex;
  }

  // ═══════════════════════════════════════════ 几何 helpers
  _case(parent, { w, h, d, x = 0, y = 0, z = 0, color = COL().metalDark, rough = 0.45, metal = 0.6 }) {
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal })
    );
    body.position.set(x, y, z);
    body.castShadow = true;
    body.receiveShadow = true;
    parent.add(body);
    const edge = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(w, h, d)),
      new THREE.LineBasicMaterial({ color: 0x54646f, transparent: true, opacity: 0.4 })
    );
    body.add(edge);            // ★ 描边是子节点，箱体移动不会掉队
    return body;
  }

  _cyl(parent, { r, h, x = 0, y = 0, z = 0, axis = 'y', color = COL().metalDark, rough = 0.42, metal = 0.7, seg = 28, open = false }) {
    const m = new THREE.Mesh(
      new THREE.CylinderGeometry(r, r, h, seg, 1, open),
      new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, side: open ? THREE.DoubleSide : THREE.FrontSide })
    );
    if (axis === 'x') m.rotation.z = Math.PI / 2;
    if (axis === 'z') m.rotation.x = Math.PI / 2;
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  _ring(parent, { R, r, x = 0, y = 0, z = 0, axis = 'x', color = COL().coil, rough = 0.38, metal = 0.8, seg = 18 }) {
    const m = new THREE.Mesh(
      new THREE.TorusGeometry(R, r, seg, 48),
      new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal })
    );
    // ★ TorusGeometry 默认躺在 x-y 平面、轴是 +z。
    //   'x' → 绕 y 转 90°（轴到 x）；'y' → 绕 x 转 90°（轴到 y，线圈变水平）；
    //   'z' → 什么都不用做。第一版把 'y' 漏了，垂直补偿线圈就站成了两个竖圆环。
    if (axis === 'x') m.rotation.y = Math.PI / 2;
    else if (axis === 'y') m.rotation.x = Math.PI / 2;
    m.position.set(x, y, z);
    m.castShadow = true;
    parent.add(m);
    return m;
  }

  _post(parent, x, z, bedY, { r = 0.012, baseR = 0.040, color = COL().metalDark, overlap = 0.005, collar = true } = {}) {
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.65 });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(baseR, baseR * 1.05, 0.016, 24), mat);
    base.position.set(x, TBL + 0.009, z);
    base.castShadow = true;
    base.receiveShadow = true;
    parent.add(base);

    const topY = bedY + overlap;
    const h = Math.max(0.02, topY - TBL - 0.014);
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 20), mat);
    rod.position.set(x, TBL + 0.014 + h / 2, z);
    rod.castShadow = true;
    parent.add(rod);

    if (collar) {
      const ch = Math.min(0.044, h * 0.5);
      const cr = r * 1.7;
      const cy = TBL + 0.017 + ch / 2;
      const col = new THREE.Mesh(new THREE.CylinderGeometry(cr, cr, ch, 20), mat);
      col.position.set(x, cy, z);
      col.castShadow = true;
      parent.add(col);
      const kb = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0032, 0.0032, 0.010, 12),
        new THREE.MeshStandardMaterial({ color: COL().brass, roughness: 0.4, metalness: 0.8 })
      );
      kb.rotation.z = Math.PI / 2;
      kb.position.set(x - cr - 0.004, cy - ch * 0.2, z);
      parent.add(kb);
    }
    return rod;
  }

  /** 光学镜片：薄圆柱 + 磨边 + 金属卡环，装在立柱上 */
  _lens(parent, { x, R, t, color = COL().glass, rough = 0.08, metal = 0.1, rimColor = COL().metalDark }) {
    const g = new THREE.Group();
    g.position.set(x, H, 0);
    parent.add(g);
    const glass = new THREE.Mesh(
      new THREE.CylinderGeometry(R, R, t, 40),
      new THREE.MeshPhysicalMaterial({
        color, roughness: rough, metalness: metal, transparent: true, opacity: 0.55,
        transmission: 0.55, thickness: t * 2, side: THREE.DoubleSide,
      })
    );
    glass.rotation.z = Math.PI / 2;
    g.add(glass);
    const rim = new THREE.Mesh(
      new THREE.CylinderGeometry(R * 1.16, R * 1.16, t * 1.5, 40, 1, true),
      new THREE.MeshStandardMaterial({ color: rimColor, roughness: 0.42, metalness: 0.7, side: THREE.DoubleSide })
    );
    rim.rotation.z = Math.PI / 2;
    g.add(rim);
    return g;
  }

  // ═══════════════════════════════════════════ 亥姆霍兹线圈（水平场/扫场 + 垂直场）
  _buildCoils() {
    const g = new THREE.Group();
    this.scene.add(g);
    this.coilGroup = g;
    // ★ 大线圈单独一组：吸收池特写时把它整组隐藏（剖面图），
    //   否则 0.48 m 的环会把 0.09 m 的炉子糊满屏。
    this.hCoilGroup = new THREE.Group();
    g.add(this.hCoilGroup);

    // 大线圈（只有水平场）：每侧一只 250 匝绕组，骨架是薄筒
    for (const sx of [-1, 1]) {
      const x = X_CELL + sx * COIL_DX;
      const ring = this._ring(this.hCoilGroup, { R: COIL_R, r: 0.0072, x, y: H, z: 0, axis: 'x' });
      ring.userData.__coil = true;
      ring.userData.winding = 'H';
      // 骨架：★ 只做一圈**薄卷边**（14 mm 宽、比线包大 4.5 mm）。
      //   原来是个 30 mm 长、半径大 11 mm 的开口筒 —— 从侧面看它的两条圆边
      //   比铜环还大，和铜环一起被看成"三个同心圆环"，像多余的线圈。
      const former = new THREE.Mesh(
        new THREE.CylinderGeometry(COIL_R + 0.0045, COIL_R + 0.0045, 0.014, 48, 1, true),
        new THREE.MeshStandardMaterial({ color: COL().metalDark, roughness: 0.5, metalness: 0.6, side: THREE.DoubleSide })
      );
      former.rotation.z = Math.PI / 2;
      former.position.set(x, H, 0);
      this.hCoilGroup.add(former);
      // ★ 不要辐条：辐条从中心往外拉时会横穿光轴，看起来像"一根杆把光挡住"
      // 支撑（台面 → 骨架底部）
      this._post(this.hCoilGroup, x, 0.002, H - COIL_R - 0.011, { r: 0.011, baseR: 0.042 });
    }

    // 小线圈（垂直场）：上下各一圈（轴沿 y）
    this.vCoils = [];
    for (const sy of [-1, 1]) {
      const ring = this._ring(g, {
        R: VCOIL_R, r: 0.0060, x: X_CELL, y: H + sy * VCOIL_DY, z: 0, axis: 'y',
      });
      ring.userData.__coil = true;
      this.vCoils.push(ring);
    }
    const bracketMat = new THREE.MeshStandardMaterial({ color: COL().metalDark, roughness: 0.5, metalness: 0.6 });

    // 下线圈：两根短柱支在环的外缘（x = ±VCOIL_R，z = 0）
    for (const sx of [-1, 1]) {
      const h = H - VCOIL_DY - TBL - 0.010;
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, h, 14), bracketMat);
      leg.position.set(X_CELL + sx * VCOIL_R, TBL + 0.005 + h / 2, 0);
      leg.castShadow = true;
      g.add(leg);
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.024, 0.010, 18), bracketMat);
      foot.position.set(X_CELL + sx * VCOIL_R, TBL + 0.005, 0);
      g.add(foot);
    }

    // 上线圈：两根立柱（在线圈外）＋横臂吊住
    for (const sz of [-1, 1]) {
      const postZ = sz * (VCOIL_R + 0.032);
      const h = H + VCOIL_DY - TBL - 0.012;
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, h, 16), bracketMat);
      rod.position.set(X_CELL + 0.098, TBL + 0.006 + h / 2, postZ);
      rod.castShadow = true;
      g.add(rod);
      const armLen = Math.abs(postZ) - VCOIL_R + 0.010;
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.009, armLen), bracketMat);
      arm.position.set(X_CELL + 0.098, H + VCOIL_DY, postZ - sz * armLen / 2);
      arm.castShadow = true;
      g.add(arm);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.030, 0.032, 0.012, 18), bracketMat);
      base.position.set(X_CELL + 0.098, TBL + 0.006, postZ);
      g.add(base);
      const clamp = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.016, 0.016), bracketMat);
      clamp.position.set(X_CELL + 0.098, H + VCOIL_DY, postZ - sz * 0.012);
      g.add(clamp);
    }
  }

  // ═══════════════════════════════════════════ 吸收泡 + 恒温炉 + 射频线圈
  _buildCell() {
    const g = new THREE.Group();
    this.scene.add(g);

    // 恒温炉：金属筒（两端开窗）+ 前后端盖
    // ★ 炉体不能是完整的筒：铷泡闷在金属里就什么也看不见了。
    //   留一道朝 +z（观察者）的 63° 开口，再盖一片玻璃窗 —— 真炉子也是这么做的。
    const GAP_A = 0.55;
    const ovenShell = new THREE.Mesh(
      new THREE.CylinderGeometry(OVEN_R, OVEN_R, OVEN_L, 40, 1, true, GAP_A, TAU - GAP_A * 2),
      new THREE.MeshStandardMaterial({ color: COL().metalDark, roughness: 0.48, metalness: 0.68, side: THREE.DoubleSide })
    );
    ovenShell.rotation.z = Math.PI / 2;
    ovenShell.position.set(X_CELL, H, 0);
    ovenShell.castShadow = true;
    g.add(ovenShell);
    this.ovenShell = ovenShell;

    // 观察窗玻璃（贴在开口外侧）
    const winGlass = new THREE.Mesh(
      new THREE.CylinderGeometry(OVEN_R + 0.001, OVEN_R + 0.001, OVEN_L * 0.86, 20, 1, true, -0.50, 1.00),
      new THREE.MeshPhysicalMaterial({
        color: 0xcfe6f4, roughness: 0.06, metalness: 0, transparent: true, opacity: 0.22,
        transmission: 0.6, thickness: 0.004, side: THREE.DoubleSide, depthWrite: false,
      })
    );
    winGlass.rotation.z = Math.PI / 2;
    winGlass.position.set(X_CELL, H, 0);
    g.add(winGlass);

    // 端盖（环形，留下通光孔）
    const capMat = new THREE.MeshStandardMaterial({ color: COL().metal, roughness: 0.42, metalness: 0.72 });
    for (const sx of [-1, 1]) {
      const cap = new THREE.Mesh(new THREE.RingGeometry(CELL_R * 0.62, OVEN_R, 40), capMat);
      cap.material = capMat.clone();
      cap.material.side = THREE.DoubleSide;
      cap.rotation.y = Math.PI / 2;
      cap.position.set(X_CELL + sx * (OVEN_L / 2 + 0.001), H, 0);
      g.add(cap);
      // 端盖的短筒
      const lip = new THREE.Mesh(new THREE.CylinderGeometry(OVEN_R, OVEN_R, 0.008, 40, 1, true), capMat);
      lip.rotation.z = Math.PI / 2;
      lip.position.set(X_CELL + sx * (OVEN_L / 2 - 0.003), H, 0);
      g.add(lip);
    }

    // 吸收泡（玻璃筒，两端球面封口 → 用胶囊近似）
    const cellGlass = new THREE.Mesh(
      new THREE.CylinderGeometry(CELL_R, CELL_R, CELL_L, 36, 1, true),
      new THREE.MeshPhysicalMaterial({
        color: 0xd8ecf8, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.30,
        transmission: 0.6, thickness: 0.02, side: THREE.DoubleSide, depthWrite: false,
      })
    );
    cellGlass.rotation.z = Math.PI / 2;
    cellGlass.position.set(X_CELL, H, 0);
    g.add(cellGlass);
    this.cellGlass = cellGlass;

    for (const sx of [-1, 1]) {
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(CELL_R, 24, 16, 0, TAU, 0, Math.PI / 2),
        new THREE.MeshPhysicalMaterial({
          color: 0xd8ecf8, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.28,
          transmission: 0.6, thickness: 0.02, side: THREE.DoubleSide, depthWrite: false,
        })
      );
      dome.rotation.z = sx * -Math.PI / 2;
      dome.position.set(X_CELL + sx * CELL_L / 2, H, 0);
      g.add(dome);
    }

    // 泡内的铷蒸气辉光（温度越高越亮）
    const vapor = new THREE.Mesh(
      new THREE.CylinderGeometry(CELL_R * 0.86, CELL_R * 0.86, CELL_L * 0.9, 24, 1, true),
      new THREE.MeshBasicMaterial({
        color: COL().sodium, transparent: true, opacity: 0.0,
        blending: beamBlend(), depthWrite: false, side: THREE.DoubleSide,
      })
    );
    vapor.rotation.z = Math.PI / 2;
    vapor.position.set(X_CELL, H, 0);
    vapor.renderOrder = 5;
    vapor.userData.__additive = true;
    vapor.userData.__soft = true;
    g.add(vapor);
    this.vapor = vapor;

    // ★ 教材："该铷泡两侧对称放置着一对小射频线圈" —— 不是套在炉外的螺线管。
    //   一对平面线圈分居泡的 ±z 两侧，轴线沿 z：射频场横向于静磁场（沿 x），
    //   才能驱动 ΔM_F = ±1 的跃迁。
    const rfMat = new THREE.MeshStandardMaterial({ color: COL().coil, roughness: 0.34, metalness: 0.86 });
    const rfForm = new THREE.MeshStandardMaterial({ color: 0x6b757d, roughness: 0.55, metalness: 0.45 });
    this.rfCoils = [];
    for (const sz of [-1, 1]) {
      const grp = new THREE.Group();
      grp.position.set(X_CELL, H, sz * RF_GAP);
      g.add(grp);
      // 骨架（薄环，紧贴线包外沿 —— 离远了又是一条"同心环"）
      const bob = new THREE.Mesh(new THREE.TorusGeometry(RF_R * 0.972, 0.0015, 8, 40), rfForm);
      grp.add(bob);
      // ★ 6 圈**同一直径**沿 z 叠绕（像一小段扁平线包）。
      //   原来是半径从 0.40R 递变到 R 的同心环 —— 正面看就是个靶心，
      //   在池两侧各挂一只，特别像"多余的同心圆环"；实物多圈线圈是同径叠起来的。
      for (let k = 0; k < RF_TURNS; k++) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(RF_R * 0.95, 0.0012, 6, 40), rfMat);
        ring.position.z = -sz * 0.0014 * (k - (RF_TURNS - 1) / 2);
        ring.castShadow = true;
        grp.add(ring);
      }
      // 接线柱（朝下）
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.0022, 0.0022, 0.012, 8), rfMat);
      stem.position.set(-RF_R * 0.72, -RF_R * 0.72, -sz * 0.004);
      grp.add(stem);
      // 记下原材质：吸收池特写时要把靠近相机那一只淡出（否则 0.072 m 的盘糊住泡）
      grp.traverse((o) => { if (o.isMesh) o.userData.__mat = o.material; });
      this.rfCoils.push(grp);
    }
    // 两只线圈之间的连接片（外面绕过去，不穿炉体）
    const link = new THREE.CatmullRomCurve3([
      new THREE.Vector3(X_CELL - RF_R * 0.72, H - RF_R * 0.72, -RF_GAP),
      new THREE.Vector3(X_CELL - RF_R * 0.86, H - RF_R * 0.86, 0),
      new THREE.Vector3(X_CELL - RF_R * 0.72, H - RF_R * 0.72, RF_GAP),
    ]);
    g.add(new THREE.Mesh(new THREE.TubeGeometry(link, 24, 0.0016, 6, false), rfMat));

    // 引线不在这里画：统一由 _buildElectronics 从振荡器接到线圈两端。
    // （原来这里画了一对、那里又画了一对，前面那一对还垂在台面外，成了多余的线头）

    // 炉子的支腿（两根，避开光轴）
    for (const sz of [-1, 1]) {
      this._post(g, X_CELL - 0.036, sz * 0.052, H - OVEN_R, { r: 0.010, baseR: 0.034 });
    }

    // 热电偶 + 加热引线（示意）—— ★ 放在扫场线圈轴向端点之外，别从线圈里穿出来
    const tc = new THREE.Mesh(new THREE.CylinderGeometry(0.0016, 0.0016, 0.05, 8),
      new THREE.MeshStandardMaterial({ color: 0xb8c4cc, roughness: 0.4, metalness: 0.8 }));
    tc.position.set(X_CELL + 0.062, H + OVEN_R + 0.024, 0.012);
    g.add(tc);
  }

  // ═══════════════════════════════════════════ 扫场线圈（绕在吸收池上）
  /**
   * ★ 实物：扫场绕组**不是**大亥姆霍兹线圈的第二组，而是绕在吸收池（恒温炉）外的
   *   一只螺线管 —— 107 匝、长 100 mm、平均半径 52 mm。
   *   三维里按视觉圈数画（20 圈、线径 1.1 mm）：真画 107 圈就是一根实心铜筒。
   *   轴线沿光轴（x），和水平场同轴，才能在 H 上叠加调制场。
   */
  _buildSweepCoil() {
    const g = new THREE.Group();
    this.scene.add(g);
    this.sweepGroup = g;

    const R = SWEEP_COIL.radius;   // 0.052
    const L = SWEEP_COIL.len;      // 0.100
    const TURNS = 20;              // 视觉圈数

    // 铜线是实物：不跟主题换色（浅色主题下也必须是铜色）
    const mat = new THREE.MeshStandardMaterial({ color: 0xb0703a, roughness: 0.34, metalness: 0.86 });
    this.sweepMat = mat;

    class Helix extends THREE.Curve {
      getPoint(t, target = new THREE.Vector3()) {
        const a = -Math.PI / 2 + t * TAU * TURNS;      // 两端都落在背后（z = −R）
        return target.set(X_CELL - L / 2 + L * t, H + R * Math.cos(a), R * Math.sin(a));
      }
    }
    const coil = new THREE.Mesh(new THREE.TubeGeometry(new Helix(), TURNS * 26, 0.0011, 6, false), mat);
    coil.castShadow = true;
    coil.userData.__coil = true;
    g.add(coil);
    this.sweepCoil = coil;

    // 两端向 −z 引出 16 mm，再由 _buildElectronics 接到电源箱
    for (const sx of [-1, 1]) {
      const lead = new THREE.Mesh(new THREE.CylinderGeometry(0.0011, 0.0011, 0.018, 8), mat);
      lead.rotation.x = Math.PI / 2;
      lead.position.set(X_CELL + sx * L / 2, H, -R - 0.009);
      g.add(lead);
    }
  }

  // ═══════════════════════════════════════════ 铷灯
  _buildLamp() {
    const g = new THREE.Group();
    this.scene.add(g);

    // 金属炉体
    const body = this._cyl(g, { r: 0.044, h: 0.098, x: X_LAMP, y: H, axis: 'x', color: COL().metalDark, rough: 0.5, metal: 0.65, seg: 32 });
    body.castShadow = true;
    // 炉体端盖 + 出光窗
    const cap = new THREE.Mesh(
      new THREE.RingGeometry(0.014, 0.044, 32),
      new THREE.MeshStandardMaterial({ color: COL().metal, roughness: 0.45, metalness: 0.7, side: THREE.DoubleSide })
    );
    cap.rotation.y = Math.PI / 2;
    cap.position.set(X_LAMP + 0.050, H, 0);
    g.add(cap);
    const window_ = new THREE.Mesh(
      new THREE.CircleGeometry(0.014, 28),
      new THREE.MeshPhysicalMaterial({ color: 0xffd9b0, transparent: true, opacity: 0.5, roughness: 0.05, transmission: 0.7, thickness: 0.004 })
    );
    window_.rotation.y = Math.PI / 2;
    window_.position.set(X_LAMP + 0.0505, H, 0);
    g.add(window_);

    // 玻璃泡 + 发光核心
    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.026, 28, 20),
      new THREE.MeshPhysicalMaterial({ color: 0xffe0c0, transparent: true, opacity: 0.28, roughness: 0.06, transmission: 0.7, thickness: 0.01 })
    );
    bulb.position.set(X_LAMP, H, 0);
    g.add(bulb);
    const core = new THREE.Mesh(
      new THREE.SphereGeometry(0.014, 20, 14),
      new THREE.MeshBasicMaterial({ color: COL().sodiumCore, transparent: true, opacity: 0.95, blending: beamBlend(), depthWrite: false })
    );
    core.position.set(X_LAMP, H, 0);
    core.userData.__additive = true;
    core.userData.__soft = true;
    g.add(core);
    this.lampCore = core;

    // 光晕
    const halo = new THREE.Mesh(
      new THREE.SphereGeometry(0.042, 24, 16),
      new THREE.MeshBasicMaterial({ color: COL().sodium, transparent: true, opacity: 0.16, blending: beamBlend(), depthWrite: false })
    );
    halo.position.set(X_LAMP, H, 0);
    halo.userData.__additive = true;
    halo.userData.__soft = true;
    g.add(halo);
    this.lampHalo = halo;

    // 灯座 + 立柱
    this._post(g, X_LAMP, 0, H - 0.044, { r: 0.012, baseR: 0.040 });
    // 灯电源（小机箱）+ 电源线：线要插进机箱，不能垂在台面上当线头
    const lampBoxX = X_LAMP - 0.020;
    const lampBoxY = TBL + 0.040;
    const lampBoxZ = -0.215;
    this._case(g, {
      w: 0.105, h: 0.070, d: 0.095,
      x: lampBoxX, y: lampBoxY, z: lampBoxZ, color: 0x2b3640, rough: 0.5, metal: 0.4,
    });
    const lampLed = new THREE.Mesh(new THREE.SphereGeometry(0.0022, 8, 6),
      new THREE.MeshBasicMaterial({ color: COL().sodium }));
    lampLed.position.set(lampBoxX + 0.036, lampBoxY, lampBoxZ + 0.049);
    g.add(lampLed);
    const wire = new THREE.CatmullRomCurve3([
      new THREE.Vector3(X_LAMP - 0.030, H - 0.048, -0.020),
      new THREE.Vector3(X_LAMP - 0.052, H - 0.110, -0.090),
      new THREE.Vector3(X_LAMP - 0.048, lampBoxY + 0.036, -0.170),
      new THREE.Vector3(lampBoxX, lampBoxY + 0.036, lampBoxZ + 0.010),
    ]);
    g.add(new THREE.Mesh(new THREE.TubeGeometry(wire, 30, 0.0022, 6, false),
      new THREE.MeshStandardMaterial({ color: 0x2c343c, roughness: 0.8, metalness: 0.1 })));
  }

  // ═══════════════════════════════════════════ 光学元件
  _buildOptics() {
    const g = new THREE.Group();
    this.scene.add(g);

    // 准直透镜
    this._lens(g, { x: X_L1, R: 0.020, t: 0.008 });
    this._post(g, X_L1, 0.0, H - 0.026, { r: 0.009, baseR: 0.030 });
    this._lensRing(g, X_L1, 0.020, 0.026);

    // 干涉滤光片（带旋转架）
    const filt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.016, 0.016, 0.005, 32),
      new THREE.MeshPhysicalMaterial({
        color: 0x7fe0b0, roughness: 0.12, metalness: 0.2, transparent: true, opacity: 0.72,
        transmission: 0.4, thickness: 0.005,
      })
    );
    filt.rotation.z = Math.PI / 2;
    filt.position.set(X_FILT, H, 0);
    g.add(filt);
    this._dialMount(g, X_FILT, 0.020, 0.0075, 'filt');
    this._post(g, X_FILT, 0.0, H - 0.022, { r: 0.009, baseR: 0.030 });

    // 偏振片：可绕光轴旋转的圆盘（半透明深色）+ 透振方向双箭头
    this.polSpin = new THREE.Group();
    this.polSpin.position.set(X_POL, H, 0);
    g.add(this.polSpin);
    const polDisc = new THREE.Mesh(
      new THREE.CylinderGeometry(0.017, 0.017, 0.0035, 36),
      new THREE.MeshStandardMaterial({ color: 0x223240, roughness: 0.35, metalness: 0.25, transparent: true, opacity: 0.62 })
    );
    polDisc.rotation.z = Math.PI / 2;
    polDisc.renderOrder = 3;
    this.polSpin.add(polDisc);
    const arrowMat = new THREE.MeshBasicMaterial({ color: COL().amber });
    for (const sy of [-1, 1]) {
      const bar = new THREE.Mesh(new THREE.PlaneGeometry(0.0045, 0.020), arrowMat);
      bar.position.set(0, sy * 0.0062, 0);
      bar.rotation.z = Math.PI / 2;
      this.polSpin.add(bar);
      const head = new THREE.Mesh(new THREE.ConeGeometry(0.0034, 0.006, 4), arrowMat);
      head.position.set(0, sy * 0.0172, 0);
      head.rotation.z = sy > 0 ? 0 : Math.PI;
      this.polSpin.add(head);
    }
    this._dialMount(g, X_POL, 0.0225, 0.009, 'pol');
    this._post(g, X_POL, 0.0, H - 0.026, { r: 0.009, baseR: 0.030 });

    // λ/4 波片：淡蓝圆盘 + 快轴刻线
    this.wpSpin = new THREE.Group();
    this.wpSpin.position.set(X_WP, H, 0);
    g.add(this.wpSpin);
    const wp = new THREE.Mesh(
      new THREE.CylinderGeometry(0.017, 0.017, 0.0035, 36),
      new THREE.MeshPhysicalMaterial({
        color: 0xa8d8f0, roughness: 0.1, metalness: 0.1, transparent: true, opacity: 0.5,
        transmission: 0.5, thickness: 0.004,
      })
    );
    wp.rotation.z = Math.PI / 2;
    this.wpSpin.add(wp);
    const mk = new THREE.Mesh(new THREE.PlaneGeometry(0.0018, 0.030),
      new THREE.MeshBasicMaterial({ color: COL().cyan, transparent: true, opacity: 0.85 }));
    mk.rotation.z = Math.PI / 2;
    mk.position.x = -0.002;
    this.wpSpin.add(mk);
    this._dialMount(g, X_WP, 0.0225, 0.009, 'wp');
    this._post(g, X_WP, 0.0, H - 0.026, { r: 0.009, baseR: 0.030 });

    // 聚光镜（把通过吸收泡的光收进探测器）
    this._lens(g, { x: X_L2, R: 0.016, t: 0.007 });
    this._lensRing(g, X_L2, 0.016, 0.021);
    this._post(g, X_L2, 0.0, H - 0.021, { r: 0.009, baseR: 0.028 });
  }

  /** 镜片外面的金属卡环（筒形，厚 6 mm） */
  _lensRing(g, x, R, Rout) {
    const ring = new THREE.Mesh(
      new THREE.CylinderGeometry(Rout, Rout, 0.008, 40, 1, true),
      new THREE.MeshStandardMaterial({ color: COL().metalDark, roughness: 0.42, metalness: 0.7, side: THREE.DoubleSide })
    );
    ring.rotation.z = Math.PI / 2;
    ring.position.set(x, H, 0);
    g.add(ring);
  }

  /** 带刻度盘的旋转架（偏振片 / 波片 / 滤光片共用） */
  _dialMount(g, x, R, t, key) {
    const ring = new THREE.Mesh(
      new THREE.CylinderGeometry(R, R, t, 40, 1, true),
      new THREE.MeshStandardMaterial({ color: COL().metalDark, roughness: 0.4, metalness: 0.72, side: THREE.DoubleSide })
    );
    ring.rotation.z = Math.PI / 2;
    ring.position.set(x, H, 0);
    g.add(ring);
    // 紧定螺钉
    const knob = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0032, 0.0032, 0.009, 12),
      new THREE.MeshStandardMaterial({ color: COL().brass, roughness: 0.38, metalness: 0.8 })
    );
    knob.rotation.z = Math.PI / 2;
    knob.position.set(x, H - R - 0.004, 0);
    g.add(knob);
    this[`mount_${key}`] = ring;
  }

  // ═══════════════════════════════════════════ 探测器 + 电子学
  _buildDetector() {
    const g = new THREE.Group();
    this.scene.add(g);

    const can = this._cyl(g, { r: 0.021, h: 0.052, x: X_PD, y: H, axis: 'x', color: COL().metalDark, rough: 0.42, metal: 0.7 });
    can.castShadow = true;
    // 前端窗口
    const win = new THREE.Mesh(
      new THREE.CircleGeometry(0.013, 28),
      new THREE.MeshPhysicalMaterial({ color: 0xbfe4ff, transparent: true, opacity: 0.45, roughness: 0.05, transmission: 0.6, thickness: 0.004 })
    );
    win.rotation.y = -Math.PI / 2;
    win.position.set(X_PD - 0.0265, H, 0);
    g.add(win);
    // BNC 接头
    const bnc = this._cyl(g, { r: 0.004, h: 0.014, x: X_PD + 0.030, y: H - 0.004, axis: 'x', color: COL().metal, rough: 0.3, metal: 0.85 });
    bnc.rotation.z = Math.PI / 2;
    this._post(g, X_PD + 0.006, 0, H - 0.021, { r: 0.010, baseR: 0.032 });
    // 信号线 → 放大器
    const c = new THREE.CatmullRomCurve3([
      new THREE.Vector3(X_PD + 0.036, H - 0.006, 0),
      new THREE.Vector3(X_PD + 0.070, H - 0.05, -0.06),
      new THREE.Vector3(0.232, TBL + 0.079, -0.175),
    ]);
    g.add(new THREE.Mesh(new THREE.TubeGeometry(c, 26, 0.0022, 6, false),
      new THREE.MeshStandardMaterial({ color: 0x242c34, roughness: 0.8, metalness: 0.1 })));
  }

  _buildElectronics() {
    const g = new THREE.Group();
    this.scene.add(g);

    // 射频振荡器（给线圈馈电）
    const rf = this._case(g, { w: 0.150, h: 0.070, d: 0.120, x: X_CELL + 0.02, y: TBL + 0.052, z: -0.235, color: 0x2b3640, rough: 0.5, metal: 0.4 });
    this._case(g, { w: 0.060, h: 0.026, d: 0.030, x: X_CELL + 0.02, y: TBL + 0.092, z: -0.235, color: 0x1e262e, rough: 0.5, metal: 0.4 });
    const rfLed = new THREE.Mesh(new THREE.SphereGeometry(0.0026, 10, 8),
      new THREE.MeshBasicMaterial({ color: COL().mint }));
    rfLed.position.set(X_CELL - 0.036, TBL + 0.070, -0.176);
    g.add(rfLed);
    this.rfLed = rfLed;

    // 放大器（探测器信号 → 示波器）
    this._case(g, { w: 0.130, h: 0.062, d: 0.110, x: 0.250, y: TBL + 0.048, z: -0.215, color: 0x2b3640, rough: 0.5, metal: 0.4 });
    const ampLed = new THREE.Mesh(new THREE.SphereGeometry(0.0024, 10, 8),
      new THREE.MeshBasicMaterial({ color: COL().cyan }));
    ampLed.position.set(0.196, TBL + 0.066, -0.162);
    g.add(ampLed);
    this.ampLed = ampLed;

    // 射频引线：振荡器 → 线圈两端（两端都在 z = +RF_R 这一侧）。
    // 走法：先向 +z 让开垂直补偿线圈，再贴着台面绕回机箱 —— 不许出现悬空的线头。
    const leadMat = new THREE.MeshStandardMaterial({ color: 0x8a4a2a, roughness: 0.7, metalness: 0.2 });
    // 从两只射频线圈下端的接线柱各引一根，贴台面绕回振荡器（不穿炉体、不留线头）
    for (const sz of [-1, 1]) {
      const c = new THREE.CatmullRomCurve3([
        new THREE.Vector3(X_CELL - RF_R * 0.72, H - RF_R * 0.72, sz * (RF_GAP - 0.004)),
        new THREE.Vector3(X_CELL - RF_R * 0.72, H - RF_R * 0.72 - 0.022, sz * (RF_GAP + 0.006)),
        new THREE.Vector3(X_CELL - 0.058, TBL + 0.118, sz * 0.100),
        new THREE.Vector3(X_CELL - 0.052, TBL + 0.032, sz * 0.040),
        new THREE.Vector3(X_CELL - 0.038, TBL + 0.028, -0.150),
        new THREE.Vector3(X_CELL - 0.030, TBL + 0.080, -0.230),
      ]);
      g.add(new THREE.Mesh(new THREE.TubeGeometry(c, 44, 0.0018, 6, false), leadMat));
    }

    // ── 线圈电源：主磁场/扫场 + 垂直补偿，各一对端子（★ 每个线圈都得有电源线）
    const psuX = X_CELL + 0.010;
    const psuY = TBL + 0.062;
    const psuZ = -0.300;
    this._case(g, { w: 0.205, h: 0.100, d: 0.130, x: psuX, y: psuY, z: psuZ, color: 0x2b3640, rough: 0.5, metal: 0.4 });
    // 面板旋钮
    for (const dx of [-0.070, -0.030]) {
      const kn = new THREE.Mesh(
        new THREE.CylinderGeometry(0.011, 0.011, 0.012, 18),
        new THREE.MeshStandardMaterial({ color: 0x1e262e, roughness: 0.45, metalness: 0.5 })
      );
      kn.rotation.x = Math.PI / 2;
      kn.position.set(psuX + dx, psuY, psuZ + 0.072);
      g.add(kn);
      const mk = new THREE.Mesh(new THREE.BoxGeometry(0.002, 0.016, 0.002),
        new THREE.MeshBasicMaterial({ color: COL().cyan }));
      mk.position.set(psuX + dx, psuY + 0.001, psuZ + 0.079);
      g.add(mk);
    }
    // 六个接线柱（红黑各三对）：主磁场、扫场、垂直场
    const postY = psuY + 0.056;
    const posts = [
      [psuX - 0.082, psuZ + 0.010, 0xc0392b],   // 0 主磁场 −
      [psuX - 0.052, psuZ + 0.010, 0x22262b],   // 1 主磁场 +
      [psuX - 0.012, psuZ + 0.010, 0xc0392b],   // 2 扫场 −
      [psuX + 0.018, psuZ + 0.010, 0x22262b],   // 3 扫场 +
      [psuX + 0.052, psuZ + 0.010, 0xc0392b],   // 4 垂直 −
      [psuX + 0.082, psuZ + 0.010, 0x22262b],   // 5 垂直 +
    ];
    for (const [px, pz, col] of posts) {
      const post = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0042, 0.0042, 0.014, 12),
        new THREE.MeshStandardMaterial({ color: col, roughness: 0.5, metalness: 0.35 })
      );
      post.position.set(px, postY, pz);
      g.add(post);
      const cap = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0055, 0.0055, 0.004, 12),
        new THREE.MeshStandardMaterial({ color: COL().brass, roughness: 0.35, metalness: 0.85 })
      );
      cap.position.set(px, postY + 0.008, pz);
      g.add(cap);
    }

    // 电源线：主磁场两只线圈 + 上下两只垂直线圈，各一根（从机箱背后绕上去）
    const cable = (pts, color, r = 0.0017) => {
      const curve = new THREE.CatmullRomCurve3(pts.map((q) => new THREE.Vector3(...q)));
      const mesh = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 46, r, 6, false),
        new THREE.MeshStandardMaterial({ color, roughness: 0.74, metalness: 0.12 })
      );
      mesh.castShadow = true;
      g.add(mesh);
      return mesh;
    };
    const coilTopY = H - COIL_R + 0.006;       // 主线圈底部（接在环上）
    // 近端主线圈
    cable([
      [posts[1][0], postY + 0.010, posts[1][1]],
      [X_CELL + 0.132, TBL + 0.150, -0.220],
      [X_CELL + 0.080, H - 0.200, -0.120],
      [X_CELL + COIL_DX, coilTopY - 0.004, -0.030],
      [X_CELL + COIL_DX, coilTopY, 0],
    ], 0x1d2228);
    // 远端主线圈
    cable([
      [posts[0][0], postY + 0.010, posts[0][1]],
      [X_CELL - 0.140, TBL + 0.140, -0.230],
      [X_CELL - 0.086, H - 0.205, -0.120],
      [X_CELL - COIL_DX, coilTopY - 0.004, -0.030],
      [X_CELL - COIL_DX, coilTopY, 0],
    ], 0x8a2a22);
    // 上垂直线圈（沿右侧立柱爬上去，从 +x 侧接到环的外缘）
    cable([
      [posts[5][0], postY + 0.010, posts[5][1]],
      [X_CELL + 0.128, TBL + 0.070, -0.300],
      [X_CELL + 0.100, H + 0.010, -0.128],
      [X_CELL + 0.060, H + VCOIL_DY - 0.006, -0.080],
      [X_CELL + 0.020, H + VCOIL_DY, -VCOIL_R + 0.004],
    ], 0x1d2228);
    // 下垂直线圈
    cable([
      [posts[4][0], postY + 0.010, posts[4][1]],
      [X_CELL - 0.120, TBL + 0.060, -0.300],
      [X_CELL - 0.104, H - 0.120, -0.110],
      [X_CELL - 0.060, H - VCOIL_DY + 0.004, -0.080],
      [X_CELL - 0.020, H - VCOIL_DY, -VCOIL_R + 0.004],
    ], 0x8a2a22);

    // ★ 扫场线圈（绕在吸收池上）：两端从背后引出，绕到电源箱的扫场端子上
    for (const [sx, pi, col] of [[-1, 2, 0x8a2a22], [1, 3, 0x1d2228]]) {
      cable([
        [X_CELL + sx * SWEEP_COIL.len / 2, H, -SWEEP_COIL.radius - 0.016],
        [X_CELL + sx * 0.064, H - 0.052, -0.118],
        [X_CELL + sx * 0.082, TBL + 0.152, -0.208],
        [X_CELL + sx * 0.070, TBL + 0.132, -0.288],
        [posts[pi][0], postY + 0.010, posts[pi][1]],
      ], col);
    }
  }

  // ═══════════════════════════════════════════ 光束
  _makeBeam(color, r1, opacity, r2 = r1) {
    const geo = new THREE.CylinderGeometry(r2, r1, 1, 12, 1, true);
    geo.translate(0, 0.5, 0);
    const mat = new THREE.MeshBasicMaterial({
      color, transparent: true,
      opacity: theme.name === 'light' ? Math.min(0.20, opacity * 0.62) : opacity,
      blending: beamBlend(), depthWrite: false, side: THREE.DoubleSide,
    });
    mat.userData.__additive = true;
    mat.userData.__soft = true;
    mat.userData.__opacity = opacity;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 6;
    return mesh;
  }

  _orientBeam(mesh, p1, p2) {
    const a = new THREE.Vector3(...p1);
    const b = new THREE.Vector3(...p2);
    const dir = b.clone().sub(a);
    const len = dir.length();
    mesh.position.copy(a);
    mesh.scale.set(1, len, 1);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  }

  _buildBeams() {
    this.beamGroup = new THREE.Group();
    this.scene.add(this.beamGroup);
    this._rebuildBeams();
  }

  _rebuildBeams() {
    if (!this.beamGroup) return;
    while (this.beamGroup.children.length) {
      const m = this.beamGroup.children.pop();
      m.geometry.dispose();
      m.material.dispose();
    }
    const col = theme.name === 'light' ? 0xd06a5a : COL().laser;
    // 灯 → 透镜：发散
    const b1 = this._makeBeam(col, 0.0032, 0.22, 0.0085);
    // 透镜 → 吸收泡：接近准直
    const b2 = this._makeBeam(col, 0.0080, 0.30, 0.0046);
    // 吸收泡 → 聚光镜 → 探测器
    const b3 = this._makeBeam(col, 0.0044, 0.24, 0.0032);
    this.beams = [b1, b2, b3];
    for (const b of this.beams) this.beamGroup.add(b);
    this._layoutBeams();
  }

  _layoutBeams() {
    if (!this.beams) return;
    const [b1, b2, b3] = this.beams;
    this._orientBeam(b1, [X_LAMP + 0.026, H, 0], [X_L1 - 0.003, H, 0]);
    this._orientBeam(b2, [X_L1 - 0.003, H, 0], [X_CELL - CELL_L / 2 - 0.004, H, 0]);
    this._orientBeam(b3, [X_CELL + CELL_L / 2 + 0.004, H, 0], [X_PD - 0.006, H, 0]);
    this.beamGroup.visible = !!this.state.showBeam && !!this.state.lampOn;
  }

  // ═══════════════════════════════════════════ 磁场箭头
  _buildField() {
    this._fieldSign = 1;
    this.fieldGroup = new THREE.Group();
    this.scene.add(this.fieldGroup);
    this._rebuildField();
  }

  _rebuildField() {
    const g = this.fieldGroup;
    if (!g) return;
    // 电流反向后，磁感线箭头要跟着掉头（正反场法里这是最直观的一条视觉反馈）
    const dir = this._fieldSign || 1;
    while (g.children.length) {
      const m = g.children.pop();
      m.geometry?.dispose();
      m.material?.dispose();
    }
    const col = COL().fieldArrow;
    const len = 0.055;
    for (const [dy, dz] of [[0.0, 0.0], [0.032, 0.0], [-0.032, 0.0], [0.0, 0.032], [0.0, -0.032]]) {
      const rod = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0014, 0.0014, len, 8),
        new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: beamAlpha(0.55), blending: beamBlend(), depthWrite: false })
      );
      rod.rotation.z = Math.PI / 2;
      rod.position.set(X_CELL, H + dy, dz);
      rod.userData.__additive = true;
      rod.userData.__soft = true;
      g.add(rod);
      const head = new THREE.Mesh(
        new THREE.ConeGeometry(0.0045, 0.013, 10),
        new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: beamAlpha(0.8), blending: beamBlend(), depthWrite: false })
      );
      head.rotation.z = dir > 0 ? -Math.PI / 2 : Math.PI / 2;
      head.position.set(X_CELL + dir * (len / 2 + 0.006), H + dy, dz);
      head.userData.__additive = true;
      head.userData.__soft = true;
      g.add(head);
    }
    g.visible = !!this.state.showField;
  }

  // ═══════════════════════════════════════════ 标签
  _labelSprite(text, fg, bg) {
    const k = 2;
    const pad = 12;
    const c = document.createElement('canvas');
    const g = c.getContext('2d');
    g.font = '600 24px "Segoe UI", "Microsoft YaHei", sans-serif';
    const w = Math.ceil(g.measureText(text).width + pad * 2);
    c.width = w * k;
    c.height = 54 * k;
    g.scale(k, k);
    g.fillStyle = bg;
    g.beginPath();
    g.roundRect(0, 0, w, 54, 12);
    g.fill();
    g.strokeStyle = fg;
    g.globalAlpha = 0.22;
    g.lineWidth = 1.4;
    g.stroke();
    g.globalAlpha = 1;
    g.fillStyle = fg;
    g.font = '600 24px "Segoe UI", "Microsoft YaHei", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, w / 2, 28);

    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 4;
    // ★ 标签必须 depthTest:false：大线圈有 0.24 m 半径，任何"贴在元件上"的标签
    //   都会被前面的铜环切掉半截（"吸收池（恒温 …C）"就是这么丢字的）。
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false, sizeAttenuation: false }));
    spr.renderOrder = 30;
    spr.scale.set((w / 54) * 0.030, 0.030, 1);

    const paint = (txt) => {
      const w2 = Math.ceil(g.measureText(txt).width + pad * 2);
      if (w2 !== c.width / k) { c.width = w2 * k; }
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, c.width, c.height);
      g.scale(k, k);
      g.fillStyle = bg;
      g.beginPath();
      g.roundRect(0, 0, w2, 54, 12);
      g.fill();
      g.strokeStyle = fg;
      g.globalAlpha = 0.22;
      g.lineWidth = 1.4;
      g.stroke();
      g.globalAlpha = 1;
      g.fillStyle = fg;
      g.font = '600 24px "Segoe UI", "Microsoft YaHei", sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(txt, w2 / 2, 28);
      tex.needsUpdate = true;
      spr.scale.set((w2 / 54) * 0.030, 0.030, 1);
      spr.userData.text = txt;
    };
    spr.userData.paint = paint;
    paint(text);
    return spr;
  }

  _buildLabels() {
    // ★ 标签要错开高度与 x：iso 机位下它们会叠成一摞（第一版全部堆在 H+0.1 附近）
    // ★ 标签只在 5 个关键件上，且高度错开：iso 里十几个标签会叠成一摞
    // ★ 标签一律浮在线圈**前面**（z > 0）再按高度错开：放在 z = 0 会被
    //   0.24 m 的大线圈切开、"标签压在线圈上"。
    this.labelSpecs = [
      ['lamp', '铷光谱灯', X_LAMP - 0.020, H + 0.158, 0.030],
      ['filt', '滤光片 7948 Å', X_FILT - 0.010, H + 0.115, 0.100],
      ['pol', '偏振片 + 1/4 波片', X_POL + 0.050, H + 0.005, 0.150],
      ['cell', '吸收池（恒温 55 ℃）', X_CELL + 0.070, H + 0.150, 0.060],
      ['sweep', '扫场线圈', X_CELL - 0.092, H + 0.074, 0.020],
      ['hcoil', '水平场线圈', X_CELL - COIL_DX - 0.060, H + 0.245, 0.020],
      ['vcoil', '垂直场线圈', X_CELL + 0.210, H - 0.055, 0.140],
      ['pd', '光电探测器', X_PD + 0.050, H + 0.070, 0.040],
    ];
    this._rebuildLabels();
  }

  _rebuildLabels() {
    if (this.labels) {
      for (const s of this.labels) {
        this.scene.remove(s);
        s.material.map?.dispose();
        s.material.dispose();
      }
    }
    this.labels = [];
    this.labelByKey = {};
    if (!this.labelSpecs) return;
    const light = theme.name === 'light';
    const fg = light ? '#16242e' : '#d9e9f3';
    const bg = light ? 'rgba(255,255,255,0.92)' : 'rgba(10,18,24,0.86)';
    for (const [key, txt, x, y, z] of this.labelSpecs) {
      const text = typeof txt === 'function' ? txt() : txt;
      const s = this._labelSprite(text, fg, bg);
      s.position.set(x, y, z);
      this.scene.add(s);
      this.labels.push(s);
      this.labelByKey[key] = s;
    }
    this._syncLabelVisibility();
  }

  _updateLabel(key, text) {
    const s = this.labelByKey?.[key];
    if (!s) return;
    if (s.userData.text === text) return;
    s.userData.paint(text);
  }

  // ═══════════════════════════════════════════ 视图
  _frameContent(azDeg, elDeg, pad = 0.76, biasY = 0) {
    const box = new THREE.Box3();
    this.scene.traverse((o) => {
      if (!o.isMesh || !o.visible) return;
      if (o === this.floorPlane) return;
      if (o.userData.__noFrame) return;
      if (o.parent?.userData?.__noFrame) return;
      if (o.parent === this.beamGroup) return;
      box.expandByObject(o);
    });
    const tgt = box.getCenter(new THREE.Vector3());
    tgt.y += biasY;
    const dir = new THREE.Vector3(
      Math.cos((elDeg * Math.PI) / 180) * Math.cos((azDeg * Math.PI) / 180),
      Math.sin((elDeg * Math.PI) / 180),
      Math.cos((elDeg * Math.PI) / 180) * Math.sin((azDeg * Math.PI) / 180)
    ).normalize();
    let d = 1.2;
    const v = new THREE.Vector3();
    for (let it = 0; it < 12; it++) {
      this.camera.position.copy(tgt).addScaledVector(dir, d);
      this.camera.lookAt(tgt);
      this.camera.updateMatrixWorld(true);
      let m = 0;
      for (let i = 0; i < 8; i++) {
        v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
        v.project(this.camera);
        m = Math.max(m, Math.abs(v.x), Math.abs(v.y));
      }
      if (m < 1e-6) break;
      d *= m / pad;
    }
    return { pos: this.camera.position.clone(), tgt };
  }

  _viewDef(name) {
    const views = {
      iso: () => this._frameContent(58, 22, 0.86, 0.01),
      top: () => this._frameContent(4, 72, 0.90, 0),
      // ★ 炉子的观察窗朝 +z，特写要站到 +z 侧才看得进泡里；但正对 +z 会被泡前那只
      //   0.072 m 的射频盘糊住，所以偏 −x 约 30°（45° 就只剩端盖了）。
      //   距离 0.35 m：再近，泡就占满画面、两端全被裁掉。
      cell: { pos: [X_CELL - 0.180, H + 0.108, 0.288], tgt: [X_CELL + 0.004, H - 0.002, 0] },
      optics: { pos: [X_POL + 0.140, H + 0.070, 0.150], tgt: [X_POL - 0.03, H, 0] },
      pd: { pos: [X_PD - 0.145, H + 0.075, 0.130], tgt: [X_PD, H, 0] },
    };
    const v = views[name] || views.iso;
    const r = typeof v === 'function' ? v() : v;
    const P = (o) => (o.isVector3 ? o.clone() : new THREE.Vector3(o[0], o[1], o[2]));
    return { pos: P(r.pos), tgt: P(r.tgt) };
  }

  _applyView(name) {
    const r = this._viewDef(name);
    this.currentView = name;
    this.camera.position.copy(r.pos);
    this.controls.target.copy(r.tgt);
    this.controls.update();
    this._syncLabelVisibility();
    this._syncCutaway();
  }

  /** 吸收池特写 = 剖面：水平场大线圈整组藏起来；池上的扫场线圈、近端射频盘淡出 */
  _syncCutaway() {
    const cut = this.currentView === 'cell';
    if (this.hCoilGroup) this.hCoilGroup.visible = !cut;
    if (this.sweepMat) {
      const a = cut ? 0.30 : 1;
      if (this.sweepMat.opacity !== a) {
        this.sweepMat.transparent = cut;
        this.sweepMat.opacity = a;
        this.sweepMat.depthWrite = !cut;
        this.sweepMat.needsUpdate = true;
      }
    }
    // 靠近相机那一只射频盘（rfCoils[1] 在 +z 侧）
    const near = this.rfCoils?.[1];
    if (near) {
      near.traverse((o) => {
        if (!o.isMesh || !o.userData.__mat) return;
        if (!cut) { o.material = o.userData.__mat; return; }
        if (!o.userData.__ghost) {
          const gm = o.userData.__mat.clone();
          gm.transparent = true;
          gm.opacity = 0.16;
          gm.depthWrite = false;
          o.userData.__ghost = gm;
        }
        o.material = o.userData.__ghost;
      });
    }
  }

  setView(name) {
    const r = this._viewDef(name);
    this.currentView = name;
    this._syncLabelVisibility();
    this._syncCutaway();
    this._camTween = {
      from: this.camera.position.clone(), to: r.pos,
      fromT: this.controls.target.clone(), toT: r.tgt, t: 0,
    };
  }

  _syncLabelVisibility() {
    if (!this.labels) return;
    const close = this.currentView === 'cell' || this.currentView === 'optics' || this.currentView === 'pd';
    for (const l of this.labels) l.visible = !close;
  }

  // ═══════════════════════════════════════════ 状态
  setState(patch) {
    Object.assign(this.state, patch);
    const S = this.state;

    if (this.lampCore) this.lampCore.visible = !!S.lampOn;
    if (this.lampHalo) this.lampHalo.visible = !!S.lampOn;
    if (this.beamGroup) this.beamGroup.visible = !!S.showBeam && !!S.lampOn;

    // 铷蒸气：温度越高越亮（30 ℃ 几乎看不见，50 ℃ 以上明显）
    const heat = Math.max(0, Math.min(1, (S.temp - 32) / 30));
    if (this.vapor) {
      this.vapor.material.opacity = (theme.name === 'light' ? 0.10 : 0.16) * heat;
      this.vapor.visible = heat > 0.02;
    }

    // 偏振片 / 波片绕光轴旋转
    if (this.polSpin) this.polSpin.rotation.x = (S.polAngle * Math.PI) / 180;
    if (this.wpSpin) this.wpSpin.rotation.x = 0;

    // 线圈通电：铜色略发亮（电流越大越热）
    const k = Math.min(1, Math.abs(S.current) / INSTR.I0max);
    if (this.coilGroup) {
      this.coilGroup.traverse((o) => {
        if (o.isMesh && o.userData.__coil) {
          o.material.emissive?.setHex(0x2a0d05);
          o.material.emissiveIntensity = k * 0.9;
        }
      });
    }
    // 扫场线圈（池上）：按扫场电流发亮
    if (this.sweepMat) {
      const ks = Math.min(1, Math.abs(S.sweep ?? 0) / Math.max(0.01, INSTR.sweepMax));
      this.sweepMat.emissive.setHex(0x2a0d05);
      this.sweepMat.emissiveIntensity = ks * 0.9;
    }

    // 射频振荡器指示灯
    if (this.rfLed) this.rfLed.material.color.setHex(S.rfOn ? COL().mint : 0x2a3a34);
    if (this.ampLed) this.ampLed.material.color.setHex(S.lampOn ? COL().cyan : 0x2a3a34);

    const fSign = Math.sign((S.current || 0) * (S.dir ?? 1)) || 1;
    if (fSign !== this._fieldSign) {
      this._fieldSign = fSign;
      this._rebuildField();
    }
    if (this.fieldGroup) this.fieldGroup.visible = !!S.showField && Math.abs(S.current || 0) > 0.004;
  }

  /** 主题切换后重建所有"颜色被拷进材质"的东西 */
  applyTheme() {
    this.renderer.toneMappingExposure = theme.scene.exposure;
    this.hemi.intensity = theme.scene.hemi * 0.5;
    this.tableMat.color.setHex(theme.name === 'light' ? 0xe4ebf1 : 0x39434d);
    this._rebuildBeams();
    this._rebuildField();
    this._rebuildLabels();
    this.setState({});
  }

  resize() {
    const w = this.canvas.clientWidth || 900;
    const h = this.canvas.clientHeight || 620;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.currentView === 'iso' || this.currentView === 'top') {
      this._applyView(this.currentView);
    }
  }

  animate() {
    if (this.disposed) return;
    requestAnimationFrame(() => this.animate());
    this.time += 0.016;

    if (this._camTween && !this.paused) {
      const tw = this._camTween;
      tw.t = Math.min(1, tw.t + 0.045);
      const e = 1 - Math.pow(1 - tw.t, 3);
      this.camera.position.lerpVectors(tw.from, tw.to, e);
      this.controls.target.lerpVectors(tw.fromT, tw.toT, e);
      if (tw.t >= 1) this._camTween = null;
    }

    // 灯的呼吸（镇流器纹波）+ 射频指示灯闪烁
    const S = this.state;
    if (this.lampCore && S.lampOn) {
      const p = 0.92 + 0.08 * Math.sin(this.time * 37);
      this.lampCore.material.opacity = 0.9 * p;
      this.lampHalo.material.opacity = (theme.name === 'light' ? 0.10 : 0.16) * p;
    }
    if (this.rfLed && S.rfOn) {
      this.rfLed.material.color.setHex(Math.sin(this.time * 9) > 0 ? COL().mint : 0x2a3a34);
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.disposed = true;
    this.renderer.dispose();
  }
}

export { H as AXIS_H };
