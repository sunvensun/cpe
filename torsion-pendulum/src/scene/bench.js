/**
 * 扭摆法测转动惯量 —— 三维装置
 *   三脚底座（三只调平脚 + 水准泡） → 立柱 → 横臂 → 涡卷弹簧 → 载物圆盘
 *   垂直轴穿出圆盘，轴顶是挡光杆；光电门挂在台面立架上
 *   待测物体：塑料圆柱 / 金属圆筒 / 塑料球 / 金属细杆 + 两滑块
 *   光电计时计数器（数码窗 + 四个按键）
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { INSTR } from '../core/torsion.js';
import { theme } from '../ui/theme.js';

// ★ 台面 1.10 × 0.66：扭摆轴 x = −0.17，计时器 x = +0.34
const PX = -0.17;
const BASE_H = 0.034;          // 圆盘形底座的顶面高度
const COL_X = 0.080;           // 立柱位置（底座边缘内侧，要让开圆盘）
const PLATE_Y = 0.249;         // 载物圆盘上表面
const PLATE_R = 0.062;
const FLAG_Y = 0.330;          // 挡光杆高度（高过所有试件）
const ROD_Y = 0.262;           // 细杆高度（装杆时圆盘已卸下）
const GATE_R = 0.098;          // 光电门缺口的默认半径
// ★ 光电门支架放在台面上、斜后方：r ≈ 0.36 > 细杆扫掠半径 0.31，
//   否则装杆时 0.62 m 的细杆会从立柱里穿过去
const STAND = { x: 0.34, z: -0.12, h: 0.400 };
const BOX = { w: 0.26, h: 0.150, d: 0.170, x: 0.30, z: 0.02 };
const D2R = Math.PI / 180;

export class TorsionBench {
  constructor(canvas) {
    this.canvas = canvas;
    this.disposed = false;
    this.time = 0;
    this.onSwitch = null;
    this.state = {
      mount: 'disk',
      theta: 0,
      gate: 30,                    // 0~60 mm，30 = 对准 GATE_R
      level: { x: 0, y: 0 },
      on: false,
      running: false,
      display: '  0.000',
      displayLabel: 't / s',
      mode: 'double',
      N: 10,
      x: INSTR.xs[0],
    };

    this._initRenderer();
    this._initScene();
    this._buildTable();
    this._buildBase();
    this._buildStand();
    this._buildFrame();
    this._buildSpinner();
    this._buildObjects();
    this._buildGate();
    this._buildCounter();
    this._bindPick();

    this.resize();
    this.animate();
  }

  // ═══════════════════════════════════════════ 基础
  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.14;
  }

  _initScene() {
    const w = this.canvas.clientWidth || 900;
    const h = this.canvas.clientHeight || 620;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, w / h, 0.01, 60);
    this.camera.position.set(0.52, 0.58, 1.06);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 0.28;
    this.controls.maxDistance = 5;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(-0.02, 0.19, 0);

    const S = theme.scene;
    this.hemi = new THREE.HemisphereLight(0xbfd8e8, 0x101820, S.hemi);
    this.scene.add(this.hemi);

    this.keyLight = new THREE.DirectionalLight(0xffffff, S.key);
    this.keyLight.position.set(0.9, 1.6, 1.1);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 0.2;
    this.keyLight.shadow.camera.far = 4;
    const d = 0.75;
    Object.assign(this.keyLight.shadow.camera, { left: -d, right: d, top: d, bottom: -d });
    this.keyLight.shadow.bias = -0.0012;
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(0x7fd8ff, S.rim);
    this.rimLight.position.set(-1.1, 0.8, -0.9);
    this.scene.add(this.rimLight);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(6, 6),
      new THREE.MeshStandardMaterial({ color: S.floor, roughness: 0.95, metalness: 0.05 })
    );
    this.floorMat = floor.material;
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.032;
    floor.receiveShadow = true;
    this.scene.add(floor);
    this._makeGrid();
  }

  _makeGrid() {
    const S = theme.scene;
    const visible = this.grid ? this.grid.visible : true;
    if (this.grid) { this.scene.remove(this.grid); this.grid.geometry.dispose(); this.grid.material.dispose(); }
    const grid = new THREE.GridHelper(3.2, 32, S.gridMajor, S.gridMinor);
    grid.position.y = -0.0315;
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
    if (this.tableMat) this.tableMat.color.set(S.table);
    this._makeGrid();
    this._paintDisplay();
  }

  // ═══════════════════════════════════════════ 材质小工具
  _metal(color = 0x39434c, rough = 0.55) {
    return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.72 });
  }

  _plastic(color = 0x232c33, rough = 0.72) {
    return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.18 });
  }

  _cyl(r, len, mat, axis = 'y', seg = 28) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, seg), mat);
    if (axis === 'x') m.rotation.z = Math.PI / 2;
    else if (axis === 'z') m.rotation.x = Math.PI / 2;
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  }

  _box(w, h, d, mat) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  }

  _label(text, x, y, z, capH = 0.008, color = 0xcfe0ea) {
    const cv = document.createElement('canvas');
    cv.width = 256; cv.height = 64;
    const c = cv.getContext('2d');
    c.clearRect(0, 0, 256, 64);
    c.font = '700 40px ui-sans-serif, system-ui, "Microsoft YaHei", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = '#' + new THREE.Color(color).getHexString();
    c.fillText(text, 128, 34);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
    const k = capH * (64 / 40);
    sp.scale.set(k * 4, k, 1);
    sp.position.set(x, y, z);
    this.scene.add(sp);
    return sp;
  }

  _buildTable() {
    const top = new THREE.Mesh(
      new THREE.BoxGeometry(1.10, 0.03, 0.66),
      new THREE.MeshStandardMaterial({ color: theme.scene.table, roughness: 0.88, metalness: 0.06 })
    );
    this.tableMat = top.material;
    top.position.y = -0.015;
    top.receiveShadow = true;
    this.scene.add(top);

    const skirt = new THREE.Mesh(
      new THREE.BoxGeometry(1.10, 0.02, 0.66),
      new THREE.MeshStandardMaterial({ color: 0x10171d, roughness: 0.9 })
    );
    skirt.position.y = -0.04;
    this.scene.add(skirt);
  }

  // ═══════════════════════════════════════════ 底座（圆盘 + 三只调平脚）
  _buildBase() {
    const g = new THREE.Group();
    g.position.set(PX, 0, 0);
    this.scene.add(g);
    this.baseGroup = g;

    // 三只调平脚：藏在底座下面，只露出滚花旋钮
    this.feet = [];
    for (let i = 0; i < 3; i++) {
      const a = (90 + i * 120) * D2R;
      const dx = Math.cos(a), dz = -Math.sin(a);
      const foot = new THREE.Group();
      foot.position.set(dx * 0.068, 0, dz * 0.068);
      const pad = this._cyl(0.0125, 0.014, this._metal(0x2b343b, 0.6), 'y', 24);
      pad.position.y = 0.007;
      foot.add(pad);
      const knob = this._cyl(0.0155, 0.010, this._metal(0xb9c4cd, 0.34), 'y', 32);
      knob.position.y = 0.019;
      foot.add(knob);
      for (let k = 0; k < 12; k++) {
        const kk = (k / 12) * Math.PI * 2;
        const rib = this._box(0.0020, 0.008, 0.0020, this._metal(0xd7e0e7, 0.3));
        rib.position.set(Math.cos(kk) * 0.0157, 0.019, Math.sin(kk) * 0.0157);
        foot.add(rib);
      }
      g.add(foot);
      this.feet.push(foot);
    }

    // 底座主体（铸铁圆盘）
    const base = this._cyl(0.086, 0.026, this._metal(0x39434b, 0.5), 'y', 56);
    base.position.y = BASE_H - 0.013;
    g.add(base);
    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(0.0858, 0.0022, 8, 60),
      this._metal(0x6b7883, 0.35)
    );
    rim.rotation.x = Math.PI / 2;
    rim.position.y = BASE_H - 0.002;
    g.add(rim);

    // 水准泡：底座顶面靠前
    const lv = new THREE.Group();
    lv.position.set(0, BASE_H, 0.048);
    g.add(lv);
    const ring = this._cyl(0.0135, 0.004, this._metal(0x9aa8b3, 0.4), 'y', 28);
    ring.position.y = 0.002;
    lv.add(ring);
    const glass = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0122, 0.0122, 0.003, 28),
      new THREE.MeshPhysicalMaterial({
        color: 0xdff0ff, roughness: 0.05, metalness: 0,
        transparent: true, opacity: 0.20, clearcoat: 1,
      })
    );
    glass.position.y = 0.0055;
    lv.add(glass);
    const cring = new THREE.Mesh(
      new THREE.TorusGeometry(0.0056, 0.0004, 6, 24),
      new THREE.MeshBasicMaterial({ color: 0x86d8ff, transparent: true, opacity: 0.75 })
    );
    cring.rotation.x = Math.PI / 2;
    cring.position.y = 0.0072;
    lv.add(cring);
    const bubble = new THREE.Mesh(
      new THREE.CircleGeometry(0.0045, 20),
      new THREE.MeshBasicMaterial({ color: 0xd8f6ff, transparent: true, opacity: 0.92, depthWrite: false })
    );
    bubble.rotation.x = -Math.PI / 2;
    bubble.position.set(0, 0.0076, 0);
    lv.add(bubble);
    this.bubble = bubble;

    this._label('水准泡', PX, BASE_H + 0.006, 0.100, 0.0075, 0x8fb4c6);
  }

  // 台面上的光电门支架（斜后方，避开细杆的扫掠圆）
  _buildStand() {
    const g = new THREE.Group();
    g.position.set(STAND.x, 0, STAND.z);
    this.scene.add(g);
    this.gateStand = g;

    const foot = this._cyl(0.028, 0.014, this._metal(0x2b343b, 0.55), 'y', 36);
    foot.position.y = 0.008;
    g.add(foot);
    const col = this._cyl(0.0065, STAND.h, this._metal(0x5a6771, 0.42), 'y', 24);
    col.position.y = STAND.h / 2;
    g.add(col);
  }

  // 立柱 + 横臂 + 涡卷弹簧
  _buildFrame() {
    const g = new THREE.Group();
    g.position.set(PX, 0, 0);
    this.scene.add(g);
    this.frameGroup = g;

    // ★ 立柱只到横臂（教材图 4-1 的短立柱）：再高就会穿过细杆（杆在 y 0.262 扫掠）
    const col = this._cyl(0.0095, 0.166, this._metal(0x4a555e, 0.45), 'y', 28);
    col.position.set(COL_X, BASE_H + 0.083, -0.008);
    g.add(col);
    const flange = this._cyl(0.018, 0.010, this._metal(0x2b343b, 0.55), 'y', 28);
    flange.position.set(COL_X, BASE_H + 0.005, -0.008);
    g.add(flange);

    const arm = this._box(COL_X + 0.014, 0.014, 0.032, this._metal(0x4a555e, 0.45));
    arm.position.set(COL_X / 2, 0.196, -0.006);
    g.add(arm);

    const drum = this._cyl(0.028, 0.034, this._metal(0x4a555e, 0.42), 'y', 36);
    drum.position.set(0, 0.220, 0);
    g.add(drum);
    for (const yy of [-0.010, 0.002, 0.014]) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.0302, 0.0006, 4, 40),
        new THREE.MeshBasicMaterial({ color: 0x8d9aa5, transparent: true, opacity: 0.55 })
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.set(0, 0.220 + yy, 0);
      g.add(ring);
    }
    this._label('涡卷弹簧', PX + 0.070, 0.226, 0.030, 0.0075, 0x9fc0d2);
  }

  // ═══════════════════════════════════════════ 转动部分
  _buildSpinner() {
    const spin = new THREE.Group();
    spin.position.set(PX, 0, 0);
    this.scene.add(spin);
    this.spin = spin;

    const shaft = this._cyl(0.0055, 0.092, this._metal(0xc4ced6, 0.3), 'y', 20);
    shaft.position.y = PLATE_Y + 0.046;
    spin.add(shaft);

    // 载物圆盘整组（卸盘时连螺母、沉孔、凹槽一起收起）
    const plate = new THREE.Group();
    spin.add(plate);
    this.plateGroup = plate;

    const disc = this._cyl(PLATE_R, 0.012, this._metal(0x9fadb9, 0.36), 'y', 60);
    disc.position.y = PLATE_Y - 0.006;
    plate.add(disc);

    const groove = new THREE.Mesh(
      new THREE.TorusGeometry(0.053, 0.0012, 6, 64),
      new THREE.MeshBasicMaterial({ color: 0x6d7d8a, transparent: true, opacity: 0.55 })
    );
    groove.rotation.x = Math.PI / 2;
    groove.position.y = PLATE_Y + 0.0002;
    plate.add(groove);

    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.5;
      const hole = this._cyl(0.0034, 0.0012, this._plastic(0x2b343b), 'y', 14);
      hole.position.set(Math.cos(a) * 0.040, PLATE_Y + 0.0004, Math.sin(a) * 0.040);
      plate.add(hole);
    }

    const nut = this._cyl(0.0095, 0.010, this._metal(0xb7c2cb, 0.34), 'y', 20);
    nut.position.y = PLATE_Y + 0.006;
    plate.add(nut);

    // 挡光杆（轴顶，径向伸出）
    const flag = new THREE.Group();
    flag.position.y = FLAG_Y;
    spin.add(flag);
    this.flagGroup = flag;
    const barMat = this._metal(0xd8e2ea, 0.3);
    const bar = this._box(0.086, 0.005, 0.005, barMat);
    bar.position.x = 0.068;
    flag.add(bar);
    // 杆端的小挡光片（光电门就是卡住它）
    const tab = this._box(0.016, 0.012, 0.005, barMat);
    tab.position.set(0.106, 0.002, 0);
    flag.add(tab);
    const boss = this._cyl(0.009, 0.012, barMat, 'y', 20);
    flag.add(boss);

    this.mount = new THREE.Group();
    this.mount.position.y = PLATE_Y;
    spin.add(this.mount);
  }

  // ═══════════════════════════════════════════ 待测物体
  _buildObjects() {
    const M = this.mount;

    this.objCyl = new THREE.Group();
    const cBody = this._cyl(0.040, 0.060, this._plastic(0xb9c6cf, 0.62), 'y', 40);
    cBody.position.y = 0.030;
    this.objCyl.add(cBody);
    const cTop = new THREE.Mesh(
      new THREE.CircleGeometry(0.040, 40),
      new THREE.MeshStandardMaterial({ color: 0xd3dde4, roughness: 0.55, metalness: 0.1 })
    );
    cTop.rotation.x = -Math.PI / 2;
    cTop.position.y = 0.0601;
    this.objCyl.add(cTop);
    M.add(this.objCyl);

    this.objTube = new THREE.Group();
    const tOuter = new THREE.Mesh(
      new THREE.CylinderGeometry(0.050, 0.050, 0.070, 48, 1, true),
      new THREE.MeshStandardMaterial({ color: 0xa8b6c2, roughness: 0.36, metalness: 0.62, side: THREE.DoubleSide })
    );
    tOuter.position.y = 0.035;
    this.objTube.add(tOuter);
    const tInner = new THREE.Mesh(
      new THREE.CylinderGeometry(0.043, 0.043, 0.070, 40, 1, true),
      new THREE.MeshStandardMaterial({ color: 0x6d7a86, roughness: 0.5, metalness: 0.5, side: THREE.DoubleSide })
    );
    tInner.position.y = 0.035;
    this.objTube.add(tInner);
    const tRim = new THREE.Mesh(
      new THREE.RingGeometry(0.043, 0.050, 48),
      new THREE.MeshStandardMaterial({ color: 0xc3cfd9, roughness: 0.3, metalness: 0.7, side: THREE.DoubleSide })
    );
    tRim.rotation.x = -Math.PI / 2;
    tRim.position.y = 0.0701;
    this.objTube.add(tRim);
    M.add(this.objTube);

    this.objSphere = new THREE.Group();
    const cradle = this._cyl(0.018, 0.012, this._metal(0x8d9aa5, 0.42), 'y', 24);
    cradle.position.y = 0.006;
    this.objSphere.add(cradle);
    const ball = new THREE.Mesh(
      new THREE.SphereGeometry(0.040, 40, 28),
      new THREE.MeshStandardMaterial({ color: 0xd9e3ea, roughness: 0.45, metalness: 0.08 })
    );
    ball.position.y = 0.052;
    ball.castShadow = true;
    this.objSphere.add(ball);
    M.add(this.objSphere);

    // 金属细杆 + 两只滑块（装在轴顶，圆盘已卸下）
    this.objRod = new THREE.Group();
    this.objRod.position.y = ROD_Y - PLATE_Y;
    const rod = this._cyl(0.0070, INSTR.rod.L, this._metal(0xdde5ec, 0.3), 'x', 20);
    this.objRod.add(rod);
    const connector = this._box(0.026, 0.030, 0.026, this._metal(0xb3c0cb, 0.4));
    this.objRod.add(connector);
    for (const xx of INSTR.xs) {
      for (const s of [-1, 1]) {
        const slot = new THREE.Mesh(
          new THREE.TorusGeometry(0.0056, 0.0005, 4, 14),
          new THREE.MeshBasicMaterial({ color: 0x5d6b77 })
        );
        slot.rotation.y = Math.PI / 2;
        slot.position.set(s * xx, 0, 0);
        this.objRod.add(slot);
      }
    }
    this.rodBlocks = [];
    for (let i = 0; i < 2; i++) {
      const b = new THREE.Group();
      const body = this._box(0.030, 0.024, 0.026, this._metal(0x7b8894, 0.42));
      b.add(body);
      const screw = this._cyl(0.0035, 0.008, this._metal(0xd0d9e0, 0.3), 'y', 12);
      screw.position.y = 0.016;
      b.add(screw);
      this.objRod.add(b);
      this.rodBlocks.push(b);
    }
    M.add(this.objRod);

    this.objs = { cyl: this.objCyl, tube: this.objTube, sphere: this.objSphere, rod: this.objRod };
    for (const k of Object.keys(this.objs)) this.objs[k].visible = false;
  }

  // ═══════════════════════════════════════════ 光电门（挂在立柱伸出的横梁上）
  _buildGate() {
    const g = new THREE.Group();
    g.position.set(PX, 0, 0);
    this.scene.add(g);
    this.gateGroup = g;

    // 斜拉臂：从立架顶伸到光电门正上方（长度/方位每帧按叉的位置算）
    this.boom = this._box(1, 0.008, 0.012, this._metal(0x5a6771, 0.42));
    g.add(this.boom);

    // 挂杆（长度随光电门高度变化）
    this.hanger = this._cyl(0.0035, 0.05, this._metal(0x8d9aa5, 0.4), 'y', 12);
    g.add(this.hanger);

    const slide = new THREE.Group();
    g.add(slide);
    this.gateSlide = slide;

    for (const sz of [-1, 1]) {
      const jaw = this._box(0.011, 0.042, 0.011, this._metal(0x2f3941, 0.5));
      jaw.position.set(0, 0, sz * 0.012);
      slide.add(jaw);
      const win = new THREE.Mesh(
        new THREE.CircleGeometry(0.0036, 16),
        new THREE.MeshBasicMaterial({ color: sz < 0 ? 0xff5a52 : 0x53ffc4 })
      );
      win.rotation.y = sz < 0 ? Math.PI / 2 : -Math.PI / 2;
      win.position.set(0, 0, sz * 0.0070);
      slide.add(win);
    }
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0009, 0.0009, 0.015, 6),
      new THREE.MeshBasicMaterial({ color: 0xff6b5c, transparent: true, opacity: 0.85 })
    );
    beam.rotation.x = Math.PI / 2;
    slide.add(beam);
    this.gateBeam = beam;
  }

  // ═══════════════════════════════════════════ 光电计时计数器
  _buildCounter() {
    const g = new THREE.Group();
    g.position.set(BOX.x, 0, BOX.z);
    this.scene.add(g);
    this.counterGroup = g;

    const shell = this._box(BOX.w, BOX.h, BOX.d, this._plastic(0x252e36, 0.68));
    shell.position.y = BOX.h / 2;
    g.add(shell);
    const edge = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(BOX.w, BOX.h, BOX.d)),
      new THREE.LineBasicMaterial({ color: 0x0d141a, transparent: true, opacity: 0.6 })
    );
    edge.position.y = BOX.h / 2;
    g.add(edge);

    const face = this._box(BOX.w - 0.012, BOX.h - 0.012, 0.004, this._plastic(0x1e262d, 0.66));
    face.position.set(0, BOX.h / 2, BOX.d / 2 + 0.001);
    g.add(face);

    const dCv = document.createElement('canvas');
    dCv.width = 512; dCv.height = 192;
    const dTex = new THREE.CanvasTexture(dCv);
    dTex.colorSpace = THREE.SRGBColorSpace;
    dTex.generateMipmaps = false;
    dTex.minFilter = THREE.LinearFilter;
    const dPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(0.150, 0.056),
      new THREE.MeshBasicMaterial({ map: dTex })
    );
    dPlane.position.set(-0.006, BOX.h * 0.66, BOX.d / 2 + 0.0045);
    g.add(dPlane);
    this.dispCvs = dCv;
    this.dispTex = dTex;

    const frame = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.PlaneGeometry(0.154, 0.060)),
      new THREE.LineBasicMaterial({ color: 0x0a1014 })
    );
    frame.position.copy(dPlane.position);
    frame.position.z += 0.0004;
    g.add(frame);

    this.buttons = [];
    const labels = ['模式', '周期', '开始', '回查'];
    labels.forEach((txt, i) => {
      const bx = -0.086 + i * 0.052;
      const b = this._box(0.026, 0.015, 0.010, this._plastic(0x39434b, 0.6));
      b.position.set(bx, BOX.h * 0.24, BOX.d / 2 + 0.006);
      g.add(b);
      this._label(txt, BOX.x + bx, BOX.h * 0.24 - 0.017, BOX.z + BOX.d / 2 + 0.012, 0.0055, 0x9fb2c0);
      if (txt === '开始') { b.userData.pick = 'start'; this.startBtn = b; }
      this.buttons.push(b);
    });

    const led = new THREE.Mesh(
      new THREE.CircleGeometry(0.0032, 14),
      new THREE.MeshBasicMaterial({ color: 0x2a3a44 })
    );
    led.position.set(0.104, BOX.h * 0.80, BOX.d / 2 + 0.0045);
    g.add(led);
    this.led = led;

    this._label('光电计时计数器', BOX.x, BOX.h + 0.012, BOX.z, 0.0072, 0xa8c6d8);
  }

  _paintDisplay() {
    const key = `${this.state.display}|${this.state.displayLabel}`;
    if (key === this._dispKey) return;
    this._dispKey = key;
    const c = this.dispCvs.getContext('2d');
    const W = this.dispCvs.width, H = this.dispCvs.height;
    c.fillStyle = '#04120c';
    c.fillRect(0, 0, W, H);
    c.fillStyle = 'rgba(60,180,120,0.06)';
    for (let y = 0; y < H; y += 6) c.fillRect(0, y, W, 2);

    const txt = String(this.state.display ?? '0.000');
    c.fillStyle = '#7dffc0';
    c.font = '700 88px ui-monospace, Consolas, monospace';
    c.textAlign = 'right';
    c.textBaseline = 'middle';
    c.fillText(txt, W - 26, H * 0.60);

    const lab = this.state.displayLabel || '';
    if (lab) {
      c.fillStyle = 'rgba(140,240,190,0.8)';
      c.font = '600 30px ui-monospace, Consolas, monospace';
      c.textAlign = 'left';
      c.fillText(lab, 22, 34);
    }
    this.dispTex.needsUpdate = true;
  }

  // ═══════════════════════════════════════════ 交互
  _bindPick() {
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    let dx = 0, dy = 0, armed = false;
    const hitAt = (e) => {
      const r = this.canvas.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, this.camera);
      const hits = ray.intersectObjects(this.buttons, false);
      return hits.length ? hits[0] : null;
    };
    this.canvas.addEventListener('pointerdown', (e) => { dx = e.clientX; dy = e.clientY; armed = true; });
    this.canvas.addEventListener('pointerup', (e) => {
      if (!armed) return;
      armed = false;
      if (Math.hypot(e.clientX - dx, e.clientY - dy) > 6) return;
      const h = hitAt(e);
      if (!h) return;
      this.onSwitch?.(h.object.userData.pick);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      this.canvas.style.cursor = hitAt(e) ? 'pointer' : '';
    });
  }

  animate = () => {
    if (this.disposed) return;
    this._raf = requestAnimationFrame(this.animate);
    this.time += 1 / 60;

    if (this.camAnim) {
      const a = this.camAnim;
      a.f += 1;
      const k = Math.min(1, a.f / a.dur);
      const e = 1 - Math.pow(1 - k, 3);
      this.camera.position.lerpVectors(a.from, a.to, e);
      this.controls.target.lerpVectors(a.tFrom, a.tTo, e);
      if (k >= 1) this.camAnim = null;
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  // ═══════════════════════════════════════════ 状态更新
  update(s = {}) {
    const st = this.state;
    Object.assign(st, s);
    const m = st.mount;

    const hasPlate = m !== 'sphere' && m !== 'rod';
    if (this.plateGroup) this.plateGroup.visible = hasPlate;
    this.objCyl.visible = m === 'cyl';
    this.objTube.visible = m === 'tube';
    this.objSphere.visible = m === 'sphere';
    this.objRod.visible = m === 'rod';
    this.flagGroup.visible = m !== 'rod';
    // ★ mount 是 objRod 的父节点：不能把 mount 本身藏掉，否则细杆也跟着消失
    this.mount.visible = true;

    if (m === 'rod') {
      const x = st.x ?? INSTR.xs[0];
      this.rodBlocks[0].position.x = -x;
      this.rodBlocks[1].position.x = x;
    }

    this.spin.rotation.y = st.theta || 0;

    // 光电门：半径由滑杆决定；装细杆时门挪到杆的外段（杆扫到 0.31）
    const isRod = m === 'rod';
    const gx = isRod
      ? 0.285
      : 0.068 + (Math.max(0, Math.min(60, st.gate)) / 60) * 0.060;
    const gy = isRod ? ROD_Y : FLAG_Y;

    this.gateSlide.position.set(gx, gy, 0);

    // 挂杆：横梁下沿（0.428）垂到叉顶（gy + 0.021）
    const boomY = 0.386;
    const topOfFork = gy + 0.021;
    const hangerLen = Math.max(0.015, boomY - topOfFork);
    this.hanger.scale.y = hangerLen / 0.05;
    this.hanger.position.set(gx, topOfFork + hangerLen / 2, 0);

    // 斜拉臂：立架顶（局部 x = STAND.x − PX, z = STAND.z）→ 叉正上方
    const sx = STAND.x - PX;
    const sz = STAND.z;
    const dx = gx - sx;
    const dz = 0 - sz;
    const span = Math.max(0.03, Math.hypot(dx, dz));
    this.boom.scale.x = span;
    this.boom.position.set((gx + sx) / 2, 0.392, sz / 2);
    this.boom.rotation.y = Math.atan2(-dz, dx);

    // 挡光判定
    const theta = Math.abs(st.theta || 0);
    const reach = isRod ? true : (gx >= 0.030 && gx <= 0.110);
    const blocked = reach && theta < 5.2 * D2R;
    this.gateBeam.visible = !blocked;
    this.gateBeam.material.opacity = st.on ? 0.85 : 0.35;

    // 气泡
    const bx = Math.max(-1, Math.min(1, st.level?.x || 0));
    const bz = Math.max(-1, Math.min(1, st.level?.y || 0));
    this.bubble.position.x = bx * 0.0056;
    this.bubble.position.z = bz * 0.0056;

    // 计时器
    this.state.display = s.display ?? this.state.display;
    this.state.displayLabel = s.displayLabel ?? this.state.displayLabel;
    this._paintDisplay();
    this.led.material.color.setHex(st.running ? 0x53ffc4 : (st.on ? 0x1d8f63 : 0x2a3a44));
    this.startBtn.material.color.setHex(st.running ? 0x2f5f4c : 0x39434b);
  }

  setDisplay(text, label) {
    this.state.display = text;
    this.state.displayLabel = label;
    this._paintDisplay();
  }

  // ═══════════════════════════════════════════ 视角
  setView(name) {
    const V = {
      iso: { p: [0.52, 0.58, 1.06], t: [-0.02, 0.19, 0] },
      pend: { p: [PX + 0.30, 0.36, 0.50], t: [PX, 0.22, 0] },
      gate: { p: [PX + 0.30, 0.40, 0.30], t: [PX + 0.08, 0.31, 0] },
      meter: { p: [BOX.x + 0.04, 0.26, 0.46], t: [BOX.x, 0.09, BOX.z + 0.06] },
    }[name];
    if (!V) return;
    this.camAnim = {
      from: this.camera.position.clone(),
      to: new THREE.Vector3(...V.p),
      tFrom: this.controls.target.clone(),
      tTo: new THREE.Vector3(...V.t),
      f: 0, dur: 42,
    };
  }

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
