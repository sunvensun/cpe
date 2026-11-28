/**
 * 密立根油滴实验 —— 三维仪器（three.js）
 * ════════════════════════════════════════════════════════════════
 * 按实物照片复刻：一台**整体台座式油滴仪** + 一台**薄液晶显示器**。
 *
 *   左：显示器 —— 屏幕上是 CCD 监视器的暗场视野：
 *       分划板 −2~8 格（0/6 线为绿色，每格 0.2 mm）、白色油滴、右下角模式提示。
 *       在屏幕上点一下就能选中油滴（射线求交 → uv → 视场坐标）。
 *
 *   右：油滴仪台座 —— 台面上集成：
 *       喷雾器（玻璃瓶 + 弯管）、测量显微镜（黑目镜 + 青镜筒 + 银物镜）、
 *       油滴盒（深色透明圆筒）、水准泡，前沿一排黄色按钮
 *       （电源 / 提升 / 平衡 / 下降 / 计时 / 确认 / 复位），台面前沿正中一颗红色电源指示灯，
 *       右侧一只黑色电压调节旋钮。台面左前沿丝印红字「密立根油滴实验仪」。
 *       调焦手轮转动时，显微镜镜筒沿光轴左右微调。
 *
 * ★ 屏幕是 CanvasTexture，每帧重画；按钮是隐形拾取柱（colorWrite:false）。
 * ★ 实物不跟主题：台座、显示器、按钮在深浅主题下都不变，变的只有台面/地面/背景。
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { theme } from '../ui/theme.js';
import { INSTR } from '../core/millikan.js';

const D2R = Math.PI / 180;

/** 视场范围（分划板坐标，mm）：−0.4 ~ 1.6 mm 对应 −2 ~ 8 格 */
export const FOV = { top: -0.4, bottom: 1.6 };

/** 两台设备的摆放（米，相对台面中心） */
const LAY = {
  mon: { x: -0.385, z: -0.055, ry: 0.34 },
  con: { x: 0.108, z: 0.015, ry: -0.08 },
};

/** 台座尺寸 */
const BOX = { w: 0.520, d: 0.400, h: 0.095, foot: 0.012 };

/**
 * 台面上的按钮（台面局部坐标：x 左右、z 前后，y 用台面高度）
 * act = 'mode' 时用 mode 区分档位
 */
// ★ 间距 0.050（原来 0.060）：7 个按钮往里收，给右侧「电压调节」旋钮腾出空当
const BTN_DX = 0.050, BTN_Z = 0.078, BTN_X0 = -0.146;
/** 电源键比别的键大一号，而且往外（左）挪开一截，跟那一排区分开 */
const BTN_R = 0.0105, PWR_R = 0.0142;
const PWR_X = -0.192, PWR_Z = 0.074;
const BTNS = [
  { act: 'power', x: PWR_X, z: PWR_Z, label: '电源', r: PWR_R },
  { act: 'mode', mode: 'up', x: BTN_X0 + BTN_DX * 1, z: BTN_Z, label: '提升' },
  { act: 'mode', mode: 'balance', x: BTN_X0 + BTN_DX * 2, z: BTN_Z, label: '平衡' },
  { act: 'mode', mode: 'down', x: BTN_X0 + BTN_DX * 3, z: BTN_Z, label: '下降' },
  { act: 'timer', x: BTN_X0 + BTN_DX * 4, z: BTN_Z, label: '计时' },
  { act: 'record', x: BTN_X0 + BTN_DX * 5, z: BTN_Z, label: '确认' },
  { act: 'reset', x: BTN_X0 + BTN_DX * 6, z: BTN_Z, label: '复位' },
];

const KNOB = { x: 0.206, z: 0.088, r: 0.024 };
/** 水准泡：挪到按钮排右侧（左前沿的字与指示灯都在左边） */
const BUB = { x: 0.102, z: 0.014 };

/** 三个机位 */
const VIEWS = {
  iso: { p: [0.310, 0.590, 1.600], t: [-0.035, 0.152, 0.005] },
  screen: { p: [-0.164, 0.470, 0.556], t: [-0.376, 0.238, -0.045] },
  panel: { p: [0.135, 0.520, 0.930], t: [0.100, 0.098, 0.020] },
};

export class Bench {
  constructor({ mount, on = {} }) {
    this.mount = mount;
    this.on = on;

    const W = mount.clientWidth || 820;
    const H = mount.clientHeight || 620;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(W, H);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.canvas = this.renderer.domElement;
    mount.appendChild(this.canvas);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, W / H, 0.01, 12);
    this.camera.position.fromArray(VIEWS.iso.p);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.target.fromArray(VIEWS.iso.t);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.085;
    this.controls.minDistance = 0.26;
    this.controls.maxDistance = 2.4;
    this.controls.maxPolarAngle = 1.46;
    this.controls.update();

    this.ray = new THREE.Raycaster();
    this.picks = [];
    this.buttons = [];
    this.leds = [];

    this._lights();
    this._buildTable();
    this._buildMonitor();
    this._buildConsole();
    this._buildCable();
    this._bindPointer();

    this._V = 0;
    this._st = {};
    this.camAnim = null;
    this.sprayPhase = null;
    this.sprayT = 0;
    this._buildPuffs();

    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
    this._ro = new ResizeObserver(() => this.resize());
    this._ro.observe(mount);

    this.applyTheme(theme.name);
    this.setView('iso', true);
  }

  // ══════════════════════════════════════════ 基础件
  _metal(color = 0x8e9aa6, rough = 0.42) {
    return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.62 });
  }

  _plastic(color = 0x2b333a, rough = 0.6) {
    return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.16 });
  }

  _box(w, h, d, mat) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  }

  _cyl(r, h, mat, axis = 'y', seg = 28) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), mat);
    m.castShadow = true;
    m.receiveShadow = true;
    if (axis === 'x') m.rotation.z = Math.PI / 2;
    if (axis === 'z') m.rotation.x = Math.PI / 2;
    return m;
  }

  /** 一圈细边（让箱体的棱角看得清） */
  _edges(mesh, color = 0x000000, opacity = 0.22) {
    const e = new THREE.LineSegments(
      new THREE.EdgesGeometry(mesh.geometry),
      new THREE.LineBasicMaterial({ color, transparent: true, opacity })
    );
    e.raycast = () => {};
    mesh.add(e);
    return e;
  }

  // ══════════════════════════════════════════ 灯光 / 台面
  _lights() {
    const S = theme.scene;
    this.hemi = new THREE.HemisphereLight(0xdfeaf2, 0x0d141a, S.hemi);
    this.scene.add(this.hemi);

    const key = new THREE.DirectionalLight(0xffffff, S.key);
    key.position.set(0.50, 0.95, 0.72);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    const d = 0.62;
    key.shadow.camera.left = -d;
    key.shadow.camera.right = d;
    key.shadow.camera.top = d;
    key.shadow.camera.bottom = -d;
    key.shadow.camera.near = 0.2;
    key.shadow.camera.far = 2.6;
    key.shadow.bias = -0.0016;
    key.shadow.normalBias = 0.008;
    this.scene.add(key);
    this.key = key;

    // 正面补光：别让台面掉进阴影里
    const fill = new THREE.DirectionalLight(0xbfd6e6, S.rim);
    fill.position.set(-0.35, 0.45, 0.95);
    this.scene.add(fill);
    this.fill = fill;

    // 屏幕的冷光溢出来一点到台面上
    const spill = new THREE.PointLight(0x9fd8c0, 0.34, 0.40, 2);
    spill.position.set(LAY.mon.x, 0.276, LAY.mon.z + 0.10);
    this.scene.add(spill);
    this.spill = spill;
  }

  _buildTable() {
    const S = theme.scene;
    this.scene.background = new THREE.Color(S.floor);

    this.tableMat = new THREE.MeshStandardMaterial({ color: S.table, roughness: 0.80, metalness: 0.06 });
    const top = new THREE.Mesh(new THREE.BoxGeometry(1.20, 0.026, 0.62), this.tableMat);
    top.position.y = -0.013;
    top.receiveShadow = true;
    top.castShadow = true;
    this.scene.add(top);
    this.table = top;

    this._makeGrid();
  }

  _makeGrid() {
    if (this.grid) {
      this.scene.remove(this.grid);
      this.grid.geometry.dispose();
      this.grid.material.dispose();
    }
    const S = theme.scene;
    const g = new THREE.GridHelper(1.34, 26, S.gridMajor, S.gridMinor);
    g.position.y = -0.0265;
    g.material.transparent = true;
    g.material.opacity = S.gridOpacity;
    g.material.depthWrite = false;
    this.scene.add(g);
    this.grid = g;
  }

  // ══════════════════════════════════════════ 显示器（薄液晶，上仰 20°）
  _buildMonitor() {
    const g = new THREE.Group();
    g.position.set(LAY.mon.x, 0, LAY.mon.z);
    g.rotation.y = LAY.mon.ry;
    this.scene.add(g);
    this.monGroup = g;

    const frameMat = this._plastic(0x191e23, 0.46);   // 黑色窄边框
    const backMat = this._plastic(0x2a3138, 0.62);
    const darkMat = this._plastic(0x11161a, 0.55);

    // ── 底座 + 立柱（矮立柱，屏幕就压在它上面）
    const base = this._box(0.208, 0.011, 0.146, this._plastic(0x1b2126, 0.48));
    base.position.set(0, 0.0055, 0.030);
    g.add(base);
    const gloss = this._box(0.202, 0.0016, 0.140, this._metal(0x6d787f, 0.30));
    gloss.position.set(0, 0.0118, 0.030);
    g.add(gloss);
    const neck = this._box(0.058, 0.080, 0.022, backMat);
    neck.position.set(0, 0.048, 0.004);
    g.add(neck);

    // ── 屏幕：整组上仰 20°（局部 +z 法线抬到上方）
    const tilt = new THREE.Group();
    tilt.position.set(0, 0.090, 0.004);
    tilt.rotation.x = -20 * D2R;
    g.add(tilt);
    this.monTilt = tilt;

    const W = 0.372, H = 0.262, T = 0.015;
    const bodyY = 0.128;                    // 相对 tilt 原点
    const shell = this._box(W, H, T, frameMat);
    shell.position.set(0, bodyY, 0);
    tilt.add(shell);
    this._edges(shell, 0x05080a, 0.45);

    // 背壳鼓包（薄薄一层，别做成 CRT 大屁股）
    const hump = this._box(0.150, 0.112, 0.022, backMat);
    hump.position.set(0, bodyY - 0.010, -T / 2 - 0.011);
    tilt.add(hump);
    for (let i = 0; i < 4; i++) {
      const slot = this._box(0.100, 0.0032, 0.003, this._plastic(0x12171b, 0.85));
      slot.position.set(0, bodyY + 0.016 - i * 0.011, -T / 2 - 0.0225);
      tilt.add(slot);
    }

    // ── 屏幕（CanvasTexture，每帧重画）
    const SW = 0.344, SH = 0.239;
    const cv = document.createElement('canvas');
    cv.width = 688;
    cv.height = 478;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    const screenMat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(SW, SH), screenMat);
    screen.position.set(0, bodyY, T / 2 + 0.0012);
    screen.userData.pick = 'screen';
    tilt.add(screen);
    this.screenMesh = screen;
    this.picks.push(screen);
    this.scr = { cv, ctx: cv.getContext('2d'), tex, w: SW, h: SH };

    // 屏幕下沿细亮线
    const lip = this._box(SW + 0.010, 0.0016, 0.002, this._metal(0x8e9aa6, 0.28));
    lip.position.set(0, bodyY - SH / 2 - 0.004, T / 2 + 0.0016);
    tilt.add(lip);

    // 铭牌
    const bcv = document.createElement('canvas');
    bcv.width = 512;
    bcv.height = 56;
    this.monBrand = { cv: bcv, tex: new THREE.CanvasTexture(bcv) };
    this.monBrand.tex.colorSpace = THREE.SRGBColorSpace;
    const brand = new THREE.Mesh(
      new THREE.PlaneGeometry(0.160, 0.0175),
      new THREE.MeshBasicMaterial({ map: this.monBrand.tex, transparent: true, toneMapped: false })
    );
    brand.position.set(0, bodyY - H / 2 + 0.017, T / 2 + 0.0018);
    tilt.add(brand);

    // 电源指示灯
    this.monLedMat = new THREE.MeshStandardMaterial({ color: 0x1a2228, emissive: 0x000000, roughness: 0.4 });
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.0026, 12, 10), this.monLedMat);
    led.position.set(W / 2 - 0.022, bodyY - H / 2 + 0.011, T / 2 + 0.0022);
    tilt.add(led);

    this._paintBrand();
  }

  _paintBrand() {
    const { cv, tex } = this.monBrand;
    const c = cv.getContext('2d');
    c.clearRect(0, 0, cv.width, cv.height);
    c.fillStyle = '#8b98a2';
    c.font = '600 30px ui-sans-serif, system-ui, "Microsoft YaHei", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('CCD 监视器', cv.width / 2, cv.height / 2 + 1);
    tex.needsUpdate = true;
  }

  // ══════════════════════════════════════════ 油滴仪台座
  _buildConsole() {
    const g = new THREE.Group();
    g.position.set(LAY.con.x, 0, LAY.con.z);
    g.rotation.y = LAY.con.ry;
    this.scene.add(g);
    this.conGroup = g;

    const shell = this._plastic(0xc4ccd1, 0.58);
    this.conShellMat = shell;      // 浅色主题下要压深一点，否则和白台面糊在一起
    const body = this._box(BOX.w, BOX.h, BOX.d, shell);
    body.position.y = BOX.foot + BOX.h / 2;
    g.add(body);
    this._edges(body, 0x2b343a, 0.30);

    // 箱体侧面的一圈分模线
    const groove = this._box(BOX.w + 0.002, 0.0035, BOX.d + 0.002, this._plastic(0x9aa5ac, 0.7));
    groove.position.y = BOX.foot + 0.014;
    g.add(groove);

    // 四只脚
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const foot = this._cyl(0.017, BOX.foot, this._plastic(0x14181c, 0.85), 'y', 18);
      foot.position.set(sx * 0.212, BOX.foot / 2, sz * 0.158);
      g.add(foot);
    }

    const TOP = BOX.foot + BOX.h;      // 台面高度 0.107
    this.topY = TOP;

    // ── 台面丝印
    const cv = document.createElement('canvas');
    cv.width = 1024;
    cv.height = 786;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    this.face = { cv, ctx: cv.getContext('2d'), tex };
    const face = new THREE.Mesh(
      new THREE.PlaneGeometry(BOX.w - 0.016, BOX.d - 0.016),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.66, metalness: 0.06 })
    );
    face.rotation.x = -Math.PI / 2;
    face.position.set(0, TOP + 0.0012, 0);
    face.receiveShadow = true;
    g.add(face);

    // ── 台面上的三件器件
    this._buildNebulizer(g, -0.185, -0.118, TOP);
    this._buildScope(g, 0.002, -0.102, TOP);
    this._buildChamber(g, 0.166, -0.098, TOP);

    // ── 水准泡
    {
      const ring = this._cyl(0.023, 0.008, this._metal(0xb8c3cb, 0.3), 'y', 30);
      ring.position.set(BUB.x, TOP + 0.004, BUB.z);
      g.add(ring);
      const glass = this._cyl(0.019, 0.006, new THREE.MeshStandardMaterial({
        color: 0xd9e6ea, roughness: 0.12, metalness: 0.05, transparent: true, opacity: 0.55,
      }), 'y', 28);
      glass.position.set(BUB.x, TOP + 0.0085, BUB.z);
      g.add(glass);
      this.bubbleMat = new THREE.MeshBasicMaterial({ color: 0x4ee08a, transparent: true, opacity: 0.9 });
      this.bubble = new THREE.Mesh(new THREE.SphereGeometry(0.0042, 12, 10), this.bubbleMat);
      this.bubble.position.set(BUB.x, TOP + 0.0088, BUB.z);
      g.add(this.bubble);
      this.bubbleBase = new THREE.Vector3(BUB.x, TOP + 0.0088, BUB.z);
    }

    // ── 电压调节旋钮（黑）
    const kp = KNOB;
    const well = this._cyl(kp.r + 0.006, 0.006, this._plastic(0x9aa5ac, 0.7), 'y', 34);
    well.position.set(kp.x, TOP + 0.003, kp.z);
    g.add(well);
    const knobMat = new THREE.MeshStandardMaterial({ color: 0x22282d, roughness: 0.52, metalness: 0.22 });
    const knob = this._cyl(kp.r, 0.030, knobMat, 'y', 40);
    knob.position.set(kp.x, TOP + 0.019, kp.z);
    g.add(knob);
    this.knobTurn = new THREE.Group();
    this.knobTurn.position.set(kp.x, TOP + 0.034, kp.z);
    g.add(this.knobTurn);
    const mark = this._box(0.0028, 0.0022, 0.012, this._plastic(0xe8eef2, 0.4));
    mark.position.set(0, 0, kp.r * 0.62);
    this.knobTurn.add(mark);
    const kPick = new THREE.Mesh(
      new THREE.CylinderGeometry(kp.r + 0.010, kp.r + 0.010, 0.040, 12),
      new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })
    );
    kPick.position.set(kp.x, TOP + 0.020, kp.z);
    kPick.userData.pick = 'knob';
    g.add(kPick);
    this.picks.push(kPick);
    this.knobPick = kPick;

    // ── 按钮
    for (const b of BTNS) this.buttons.push(this._makeButton(g, b, TOP));

    this._paintFace();
  }

  /** 喷雾器：玻璃瓶 + 弯管 */
  _buildNebulizer(parent, x, z, top) {
    const g = new THREE.Group();
    g.position.set(x, top, z);
    parent.add(g);
    this.nebGroup = g;
    // ★ nebHome / nebAir.pos 都是**台座局部坐标**（= 建组时传进来的 x, z），别混用世界坐标
    this.nebHome = new THREE.Vector3(x, top, z);

    // ★ 底座 φ52、瓶身 φ36：瓶身半径只有 18 mm，喷油时才能把囊口顶到油滴盒的圆孔前
    const foot = this._cyl(0.026, 0.010, this._plastic(0x1d2226, 0.7), 'y', 26);
    foot.position.y = 0.005;
    g.add(foot);

    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x9fc2b8, roughness: 0.16, metalness: 0.04,
      transparent: true, opacity: 0.52, side: THREE.DoubleSide, depthWrite: false,
    });
    const bottle = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.018, 0.052, 26, 1, true), glassMat);
    bottle.position.y = 0.036;
    bottle.castShadow = true;
    g.add(bottle);

    const oil = this._cyl(0.015, 0.028, new THREE.MeshStandardMaterial({
      color: 0x6b4a22, roughness: 0.4, metalness: 0.05, transparent: true, opacity: 0.75,
    }), 'y', 24);
    oil.position.y = 0.026;
    g.add(oil);

    const cap = this._cyl(0.010, 0.012, this._metal(0xc8d2d8, 0.28), 'y', 20);
    cap.position.y = 0.067;
    g.add(cap);

    // ── 喷雾囊（实机造型，即老式香水瓶 / 洗耳球的形状）：
    //   瓶口细管 → 竖直**橡皮囊**（下圆柱 + 上圆锥）→ 圆锥尖端向侧下方伸出**喷管**，
    //   管口朝 +x（转 90° 后朝 −x，正对油滴盒正前面的圆孔）。
    //   ★ 喷管 60 mm：喷孔在油滴盒**右侧面**，喷雾器贴着台座右沿站，
    //     瓶心到孔口水平距离只有 60 mm。
    const NOZ = { x: 0.060, y: 0.086 };
    const bulbMat = this._metal(0x59646c, 0.58);
    // 瓶口细管
    const stem = this._cyl(0.0036, 0.022, this._metal(0xc8d2d8, 0.28), 'y', 12);
    stem.position.set(0, 0.079, 0);
    g.add(stem);
    // 囊身：圆柱 + 圆锥（圆锥尖端朝上）
    const bodyC = this._cyl(0.0094, 0.014, bulbMat, 'y', 20);
    bodyC.position.set(0, 0.097, 0);
    bodyC.castShadow = true;
    g.add(bodyC);
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.0094, 0.018, 20), bulbMat);
    cone.position.set(0, 0.113, 0);
    cone.castShadow = true;
    g.add(cone);
    // 圆锥侧面斜向下的短颈 + 水平长喷管 + 管口箍
    const col = this._cyl(0.0034, 0.012, bulbMat, 'y', 12);
    col.position.set(0.002, 0.092, 0);
    col.rotation.z = -0.6;
    g.add(col);
    // ── 喷管：平时收在囊上（短），喷油时**伸长**到 NOZ.x
    // 喷管：**固定长度**（不再伸缩），喷油时整组翻到 −x 一侧伸向油滴盒
    const pipeG = new THREE.Group();
    g.add(pipeG);
    this.nebPipe = pipeG;
    const pipe = this._cyl(0.0032, NOZ.x, this._metal(0xbfc9d0, 0.28), 'x', 16);
    pipe.position.set(NOZ.x / 2, NOZ.y, 0);
    pipe.castShadow = true;
    pipeG.add(pipe);
    // 管口一段不锈钢针座 + 针头
    const col2 = this._cyl(0.0044, 0.012, this._metal(0xa8b2b9, 0.30), 'x', 14);
    col2.position.set(NOZ.x - 0.026, NOZ.y, 0);
    pipeG.add(col2);
    const needle = this._cyl(0.0016, 0.018, this._metal(0xeef4f8, 0.16), 'x', 10);
    needle.position.set(NOZ.x - 0.004, NOZ.y, 0);
    pipeG.add(needle);

    // 可点：瓶身 + 喷囊（喷油）
    const pick = new THREE.Mesh(
      new THREE.CylinderGeometry(0.032, 0.032, 0.120, 10),
      new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })
    );
    pick.position.y = 0.060;
    pick.userData.pick = 'button';
    pick.userData.act = 'spray';
    g.add(pick);
    this.picks.push(pick);

    // 喷口锚点：挂在**喷管组**里，喷管一翻（scale.x = −1）它就跟着到另一边
    this.nebNozzle = new THREE.Object3D();
    this.nebNozzle.position.set(NOZ.x - 0.004, NOZ.y, 0);
    pipeG.add(this.nebNozzle);
    this.nebNozzleY = NOZ.y;

    // ★ 飞到油滴盒右侧：**瓶身仍竖直**（不横躺），只把喷囊转到朝 −x 对准喷孔。
    //   ★ 位置不再手写，改成按**孔口实际位置反算**（孔在 worldToLocal 里会被 conGroup 的
    //     ry=−0.08 和位移带偏，手填坐标已经踩过两次坑）：
    //     瓶底 y = 孔心 y − 囊口高度(0.086)；瓶心 (x,z) = 孔心 − 囊口偏移(绕 y 转 90° 后是 (0, −0.022))。
    this.nebAir = {
      pos: new THREE.Vector3(x, top, z),          // 先给个初值（playSpray 里会重算）
      rot: new THREE.Euler(0, 0, 0),              // ★ 瓶身不转：转 180° 会让瓶身翻个面，观感很怪
    };
    this.nebNozzleLocal = new THREE.Vector3(NOZ.x, NOZ.y, 0);
  }

  /** 测量显微镜：黑目镜 + 青镜筒 + 银物镜，横躺在台面上；调焦手轮可让镜筒左右微调 */
  _buildScope(parent, x, z, top) {
    const g = new THREE.Group();
    g.position.set(x, top, z);
    parent.add(g);
    this.scopeGroup = g;

    const base = this._box(0.076, 0.012, 0.058, this._metal(0x9fa9b0, 0.38));
    base.position.y = 0.006;
    g.add(base);
    const post = this._box(0.026, 0.034, 0.036, this._plastic(0x2b333a, 0.55));
    post.position.set(-0.048, 0.028, 0);
    g.add(post);

    const eye = this._box(0.050, 0.062, 0.054, this._plastic(0x232a30, 0.48));
    eye.position.set(-0.050, 0.062, 0);
    g.add(eye);
    const eyeRing = this._cyl(0.019, 0.014, this._metal(0xb9c4cc, 0.3), 'x', 22);
    eyeRing.position.set(-0.078, 0.062, 0);
    g.add(eyeRing);

    // ── 可动部分：镜筒 + 物镜 + 托架，整组沿 x 平移（模拟调焦时镜筒伸缩）
    const slide = new THREE.Group();
    g.add(slide);
    this.scopeSlide = slide;

    const tube = this._cyl(0.038, 0.092, this._plastic(0x1c6f68, 0.42), 'x', 30);
    tube.position.set(0.012, 0.064, 0);
    slide.add(tube);
    const band = this._cyl(0.040, 0.010, this._plastic(0x14514c, 0.5), 'x', 30);
    band.position.set(-0.030, 0.064, 0);
    slide.add(band);

    // 调焦手轮：青镜筒上方一只滚花圆盘（绕 x 轴自转）
    const wheel = this._cyl(0.013, 0.007, this._metal(0xc8d2d8, 0.26), 'x', 24);
    wheel.position.set(-0.006, 0.105, 0);
    slide.add(wheel);
    const wknurl = this._cyl(0.008, 0.0092, this._plastic(0x3a444b, 0.6), 'x', 20);
    wknurl.position.set(-0.006, 0.105, 0);
    slide.add(wknurl);
    const wskirt = this._box(0.020, 0.006, 0.030, this._plastic(0x2b333a, 0.55));
    wskirt.position.set(-0.006, 0.098, 0);
    slide.add(wskirt);

    const obj = this._cyl(0.027, 0.034, this._metal(0xdae2e8, 0.24), 'x', 26);
    obj.position.set(0.074, 0.064, 0);
    slide.add(obj);
    const lens = this._cyl(0.018, 0.006, new THREE.MeshStandardMaterial({
      color: 0x223038, roughness: 0.1, metalness: 0.2,
    }), 'x', 22);
    lens.position.set(0.092, 0.064, 0);
    slide.add(lens);

    const cradle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.020, 0.020, 0.026, 20, 1, false, 0, Math.PI),
      this._metal(0xa8b2b9, 0.42)
    );
    cradle.rotation.z = Math.PI / 2;
    cradle.position.set(0.060, 0.030, 0);
    g.add(cradle);

    this._scopeRange = 0.012;      // 镜筒左右微调量（±12 mm）
  }

  /** 油滴盒：深色透明圆筒 + 顶盖 */
  _buildChamber(parent, x, z, top) {
    const g = new THREE.Group();
    g.position.set(x, top, z);
    parent.add(g);

    const base = this._cyl(0.046, 0.010, this._plastic(0x1d2226, 0.7), 'y', 34);
    base.position.y = 0.005;
    g.add(base);

    const wallMat = new THREE.MeshStandardMaterial({
      color: 0x4a565e, roughness: 0.20, metalness: 0.18,
      transparent: true, opacity: 0.42, side: THREE.DoubleSide,
    });
    const wall = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.074, 38, 1, true), wallMat);
    wall.position.y = 0.047;
    wall.castShadow = true;
    g.add(wall);

    for (const yy of [0.030, 0.052]) {
      const plate = this._cyl(0.038, 0.0035, this._metal(0x7d8a93, 0.4), 'y', 30);
      plate.position.y = yy;
      g.add(plate);
    }

    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.044, 0.0022, 8, 38), this._metal(0x9aa5ad, 0.36));
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.084;
    g.add(rim);

    const lid = this._cyl(0.046, 0.008, new THREE.MeshStandardMaterial({
      color: 0x3a4248, roughness: 0.3, metalness: 0.3, transparent: true, opacity: 0.82,
    }), 'y', 34);
    lid.position.y = 0.088;
    g.add(lid);
    const knob = this._cyl(0.008, 0.012, this._plastic(0x22282d, 0.6), 'y', 16);
    knob.position.y = 0.098;
    g.add(knob);

    // ★ **右侧面**开一个喷油圆孔（φ15）：一个环 + 短筒 + 孔口加强圈（面朝 +x）
    const HR = 0.0092, HOLE_Y = 0.064;   // 抬到两块极板之间，油雾才进得去
    this.holeMat = new THREE.MeshStandardMaterial({
      color: 0x9aa5ad, roughness: 0.34, metalness: 0.55, emissive: 0x000000,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(HR - 0.0012, HR + 0.0055, 28), this.holeMat);
    ring.rotation.y = Math.PI / 2;                 // 面朝 +x
    ring.position.set(0.0452, HOLE_Y, 0);
    ring.material.side = THREE.DoubleSide;
    g.add(ring);
    const bore = new THREE.Mesh(
      new THREE.CylinderGeometry(HR, HR, 0.016, 20, 1, true),
      new THREE.MeshStandardMaterial({ color: 0x0a0e12, roughness: 0.92, metalness: 0.08, side: THREE.DoubleSide })
    );
    bore.rotation.z = Math.PI / 2;                 // 筒轴沿 x
    bore.position.set(0.049, HOLE_Y, 0);
    g.add(bore);
    const holeRim = new THREE.Mesh(new THREE.TorusGeometry(HR + 0.0014, 0.0018, 8, 24), this.holeMat);
    holeRim.rotation.y = Math.PI / 2;
    holeRim.position.set(0.0565, HOLE_Y, 0);
    g.add(holeRim);

    // 孔口锚点（喷油粒子往这里飞）
    this.holeAnchor = new THREE.Object3D();
    this.holeAnchor.position.set(0.058, HOLE_Y, 0);
    g.add(this.holeAnchor);
  }

  /** 一个可点的圆钮：电源键是暗红→亮红的**整颗自发光键**，其余是米黄键 + 档位灯 */
  _makeButton(parent, b, top) {
    const isPower = b.act === 'power';
    const R = b.r || BTN_R;
    // ★ 电源键不带独立指示灯：断电时整颗键是暗红色，通电后整颗键亮红（emissive 直接给红色）
    const mat = new THREE.MeshStandardMaterial({
      color: isPower ? 0x5c120c : 0xd6c07c,      // 断电：暗红
      roughness: isPower ? 0.38 : 0.52,
      metalness: 0.10,
      emissive: 0x000000,
    });
    const capH = isPower ? 0.020 : 0.017;
    const cap = this._cyl(R, capH, mat, 'y', isPower ? 30 : 24);
    const capY = top + capH / 2 + 0.0005;
    cap.position.set(b.x, capY, b.z);
    parent.add(cap);

    const ring = this._cyl(R + 0.0022, 0.005, this._plastic(isPower ? 0x4a3a38 : 0x8f9aa2, 0.65), 'y', 24);
    ring.position.set(b.x, top + 0.0025, b.z);
    parent.add(ring);

    // 档位灯只在提升/平衡/下降键上用
    let led = null, ledMat = null;
    if (b.act === 'mode') {
      ledMat = new THREE.MeshStandardMaterial({ color: 0x2c343a, emissive: 0x000000, roughness: 0.35 });
      led = new THREE.Mesh(new THREE.SphereGeometry(0.0028, 12, 10), ledMat);
      led.position.set(b.x, top + 0.004, b.z - 0.020);
      parent.add(led);
    }

    const pick = new THREE.Mesh(
      new THREE.CylinderGeometry(R + 0.007, R + 0.007, 0.030, 10),
      new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })
    );
    pick.position.set(b.x, top + 0.010, b.z);
    pick.userData.pick = 'button';
    pick.userData.act = b.act;
    pick.userData.mode = b.mode || null;
    parent.add(pick);
    this.picks.push(pick);

    const rec = { ...b, cap, capY, mat, led, ledMat, pick, press: 0 };
    if (b.act === 'mode') this.leds.push(rec);
    return rec;
  }

  /** 台面丝印（红字 + 按钮标签） */
  _paintFace() {
    if (!this.face) return;
    const { cv, ctx: c, tex } = this.face;
    const W = cv.width, H = cv.height;
    const PW = BOX.w - 0.016, PD = BOX.d - 0.016;

    const light = theme.name === 'light';
    const g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, light ? '#dfe6ea' : '#cfd7dc');
    g.addColorStop(1, light ? '#d2dbe1' : '#bcc6cc');
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    c.strokeStyle = 'rgba(255,255,255,0.5)';
    c.lineWidth = 4;
    c.strokeRect(3, 3, W - 6, H - 6);

    // 台面局部 (x, z) → 贴图 (u, v)：z 越大（靠前）→ 贴图越靠下
    const ux = (x) => (x + PW / 2) / PW * W;
    const uz = (z) => (0.5 + z / PD) * H;

    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const red = light ? '#bf3a2c' : '#d64a3a';
    const text = (txt, x, z, size, col = red) => {
      c.font = `700 ${size}px ui-sans-serif, system-ui, "Microsoft YaHei", sans-serif`;
      c.fillStyle = col;
      c.fillText(txt, ux(x), uz(z));
    };

    // ★ 型号字样从前沿正中挪到**左前沿**（显微镜在中央，横跨 x −0.19~0.11，会把字压住）
    text('密立根油滴实验仪', -0.166, -0.062, 34, red);
    for (const b of BTNS) text(b.label, b.x, b.z + 0.028, 21, red);
    text('电压调节', KNOB.x, KNOB.z + 0.049, 21, red);

    tex.needsUpdate = true;
  }

  // ══════════════════════════════════════════ 喷油动画
  /** 油雾粒子：从喷雾器喷口飞向油滴盒的孔 */
  _buildPuffs() {
    // ★ PointsMaterial 不给 map 时画的是**方块**；用 canvas 画一个实心小珠（边缘只留 1~2 px 羽化），
    //   让每颗都是"小颗粒"而不是一团光斑。
    const cv = document.createElement('canvas');
    cv.width = 64;
    cv.height = 64;
    const cc = cv.getContext('2d');
    const rg = cc.createRadialGradient(32, 32, 0, 32, 32, 31);
    rg.addColorStop(0, 'rgba(255,251,238,1)');
    rg.addColorStop(0.62, 'rgba(255,238,196,0.96)');
    rg.addColorStop(0.86, 'rgba(255,214,150,0.55)');
    rg.addColorStop(1, 'rgba(255,205,140,0)');
    cc.fillStyle = rg;
    cc.beginPath();
    cc.arc(32, 32, 31, 0, Math.PI * 2);
    cc.fill();
    const puffTex = new THREE.CanvasTexture(cv);
    puffTex.colorSpace = THREE.SRGBColorSpace;

    // ★ 小颗粒靠"数量多 + 直径小 + 半透明"：200 颗、直径约 2 mm、不透明度 0.5，
    //   用 NormalBlending。之前 size 26 mm + AdditiveBlending 叠起来就是一坨火。
    const N = 200;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    const mat = new THREE.PointsMaterial({
      color: 0xfff6e0, size: 0.0042, map: puffTex, transparent: true, opacity: 0,
      // ★ depthTest:false —— 粒子从喷口射进油滴盒，全程贴着半透明的筒壁，
      //   开着深度测试几乎全被挡住（只喷 2 cm，看着像没喷）。
      depthTest: false, depthWrite: false, blending: THREE.NormalBlending, sizeAttenuation: true,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.visible = false;
    this.scene.add(pts);
    this.puffPts = pts;
    this.puffGeo = geo;
    this.puffMat = mat;
    // 每颗小颗粒：错开的发射延时 + 各自的横向抖动 + 不同的射程/大小（更像喷出来的雾滴）
    this.puffData = Array.from({ length: N }, () => ({
      delay: Math.random() * 0.62,
      jy: (Math.random() - 0.5) * 2.0,
      jz: (Math.random() - 0.5) * 2.0,
      spread: 0.35 + Math.random() * 0.9,
      reach: 0.45 + Math.random() * 0.55,
    }));
  }

  /**
   * 放一次喷油动画：喷雾器抬起 → 飞到油滴盒右侧、喷嘴朝左 → 喷出油雾 → 飞回原位。
   * 返回 false 表示正在播（不重复触发）。
   */
  playSpray() {
    if (this.sprayPhase) return false;
    // ★ 先把喷管翻到 −x 一侧，_aimNebulizer 读到的喷口位置才正确
    if (this.nebPipe) this.nebPipe.scale.x = -1;
    this._aimNebulizer();
    this.sprayPhase = 'run';
    this.sprayT = 0;
    return true;
  }

  /** 把喷雾器落点算在"喷囊口正对孔口、相距 6 mm"的位置（台座局部坐标） */
  _aimNebulizer() {
    // 孔口 → 台座局部坐标（conGroup 带 ry=−0.08 与位移，世界坐标不能直接用）
    const holeLocal = this.conGroup.worldToLocal(this.holeAnchor.getWorldPosition(new THREE.Vector3()));
    const nz = this.nebNozzleLocal;           // 喷管末端相对瓶心：(NOZ.x, NOZ.y, 0)
    const GAP = 0.006;                         // 针尖离孔口 6 mm
    // ★ 喷管在喷油时翻到 −x 一侧（nebPipe.scale.x = −1），所以喷口 = 瓶心 + (−NOZ.x, NOZ.y)：
    //   瓶心 x = 孔口 x + NOZ.x + GAP；瓶心 z = 孔口 z（不偏）
    //   瓶底 y 让喷管与孔心等高（−8 mm 略高一点）
    this.nebAir.pos.set(
      holeLocal.x + nz.x + GAP,
      holeLocal.y - nz.y - 0.008,
      holeLocal.z
    );
  }

  get spraying() {
    return !!this.sprayPhase;
  }

  /** 一帧：推进喷油动画 */
  _stepSpray(dt) {
    if (!this.sprayPhase || !this.nebGroup) return;
    this.sprayT += dt;
    const T = this.sprayT;
    const T_OUT = 0.95, T_PUFF = 1.85, T_BACK = 0.95;
    const total = T_OUT + T_PUFF + T_BACK;
    const ease = (x) => x * x * (3 - 2 * x);
    const g = this.nebGroup;

    if (T >= total) {
      this.sprayPhase = null;
      this.sprayT = 0;
      g.position.copy(this.nebHome);
      g.rotation.set(0, 0, 0);
      if (this.nebPipe) this.nebPipe.scale.x = 1;
      this.puffMat.opacity = 0;
      this.puffPts.visible = false;
      if (this.holeMat) this.holeMat.emissive.setHex(0x000000);
      return;
    }

    let k;
    if (T < T_OUT) k = ease(T / T_OUT);
    else if (T < T_OUT + T_PUFF) k = 1;
    else k = 1 - ease((T - T_OUT - T_PUFF) / T_BACK);

    g.position.lerpVectors(this.nebHome, this.nebAir.pos, k);
    // 喷管：飞出过程中伸长，并翻到 −x 一侧（瓶身不转）
    // 喷管固定长度、固定姿态（就竖在囊旁、喷油时翻到 −x 水平，不收起来）
    if (this.nebPipe) this.nebPipe.scale.x = k > 0.02 ? -1 : 1;
    g.position.y += Math.sin(Math.PI * k) * 0.026;      // 抬起弧线（别抬太高，瓶身始终竖直）
    g.rotation.set(
      this.nebAir.rot.x * k,
      this.nebAir.rot.y * k,
      this.nebAir.rot.z * k
    );

    // 粒子：喷口 → **穿过孔口射进盒内**，一直冲到对面筒壁附近才散开
    const puffing = T > T_OUT * 0.82 && T < T_OUT + T_PUFF * 0.95;
    if (puffing) {
      // 喷管翻到 −x 一侧：喷口世界位置 = 瓶心 − (NOZ.x, −NOZ.y)
      const from = this.nebGroup.getWorldPosition(new THREE.Vector3());
      from.y += this.nebNozzleY;
      from.x -= this.nebNozzleLocal.x;
      const hole = this.holeAnchor.getWorldPosition(new THREE.Vector3());
      const arr = this.puffGeo.attributes.position.array;
      // 喷口在孔口外侧 6 mm → 粒子要先走完这 6 mm，再沿孔轴深入**盒内 88 mm**（穿过整个筒）
      const dx = Math.sign(hole.x - from.x) || -1;
      const approach = Math.abs(hole.x - from.x);      // 约 6 mm
      for (let i = 0; i < this.puffData.length; i++) {
        const d = this.puffData[i];
        const u = Math.max(0, Math.min(1, (T - T_OUT * 0.82 - d.delay) / 0.78));
        const e = u * u * (3 - 2 * u);
        // 终点：孔口再往里 40~100 mm（按每颗的 reach 分散，覆盖整个极板区）
        const inside = 0.040 + 0.060 * d.reach;
        const dist = 0.002 + (approach + inside) * e;
        // 刚出管口时细，进盒后逐渐散开（横向 ±2 cm）
        const spread = Math.min(1, u * 1.35) ** 1.5 * 0.026 * d.spread;
        arr[i * 3] = from.x + dx * dist + d.jy * spread * 0.55;
        arr[i * 3 + 1] = hole.y + d.jz * spread;
        arr[i * 3 + 2] = hole.z + (from.z - hole.z) * Math.max(0, 1 - e * 4) + d.jy * spread * 0.55;
      }
      this.puffGeo.attributes.position.needsUpdate = true;
      this.puffPts.visible = true;
      this.puffMat.opacity = 0.9;
      if (this.holeMat) this.holeMat.emissive.setHex(0x3a2404);
    } else {
      this.puffMat.opacity = 0;
      this.puffPts.visible = false;
      if (this.holeMat) this.holeMat.emissive.setHex(0x000000);
    }
  }

  // ══════════════════════════════════════════ 连线
  _buildCable() {
    const a = new THREE.Vector3(LAY.mon.x + 0.06, 0.160, LAY.mon.z - 0.045);
    const b = new THREE.Vector3(LAY.con.x - 0.195, 0.070, LAY.con.z - 0.196);
    const pts = [
      a,
      new THREE.Vector3(a.x + 0.03, 0.095, a.z - 0.035),
      new THREE.Vector3(-0.235, 0.030, -0.210),
      new THREE.Vector3(-0.100, 0.026, -0.228),
      new THREE.Vector3(b.x - 0.03, 0.045, -0.220),
      b,
    ];
    const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.4);
    const tube = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 72, 0.0038, 10, false),
      new THREE.MeshStandardMaterial({ color: 0x1d2429, roughness: 0.88, metalness: 0.05 })
    );
    tube.castShadow = true;
    this.scene.add(tube);
  }

  // ══════════════════════════════════════════ 屏幕绘制（暗场 CCD 视野）
  draw(st, world) {
    this._st = st;
    const { cv, ctx: c } = this.scr;
    const W = cv.width, H = cv.height;
    const px = (xmm) => W * (0.5 + xmm / 1.1 * 0.86);
    const py = (s) => (s - FOV.top) / (FOV.bottom - FOV.top) * H;
    const FONT = 'ui-monospace, Consolas, "Microsoft YaHei", monospace';

    if (!st.on) {
      c.fillStyle = '#050608';
      c.fillRect(0, 0, W, H);
      c.fillStyle = 'rgba(110,140,165,0.55)';
      c.font = `600 22px ${FONT}`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('请开启电源', W / 2, H / 2);
      this.scr.tex.needsUpdate = true;
      return;
    }

    // ── 暗场背景
    const g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#080c14');
    g.addColorStop(0.5, '#0b1019');
    g.addColorStop(1, '#080c14');
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);

    // CCD 噪点
    for (let i = 0; i < 80; i++) {
      const nx = Math.random() * W;
      const ny = Math.random() * H;
      c.fillStyle = `rgba(200,220,255,${Math.random() * 0.05})`;
      c.fillRect(nx, ny, 1.4, 1.4);
    }

    // ── 分划板：−2 ~ 8 共 11 条横线（0 / 6 线是绿色）
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    for (let k = -2; k <= 8; k++) {
      const y = Math.round(py(k * 0.2)) + 0.5;
      const major = k === 0 || k === 6;
      c.strokeStyle = major ? 'rgba(92,210,132,0.85)' : 'rgba(176,190,180,0.42)';
      c.lineWidth = major ? 2.0 : 1.2;
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(W, y);
      c.stroke();
      if (k >= 0 && k <= 6) {
        c.fillStyle = major ? 'rgba(92,210,132,0.95)' : 'rgba(176,190,180,0.65)';
        c.font = `700 15px ${FONT}`;
        c.fillText(String(k), 6, y + 1);
      }
    }
    // 4 条竖参考线
    c.strokeStyle = 'rgba(176,190,180,0.32)';
    c.lineWidth = 1.2;
    for (let i = 0; i <= 3; i++) {
      const x = Math.round(W * i / 3) + 0.5;
      c.beginPath();
      c.moveTo(x, 0);
      c.lineTo(x, H);
      c.stroke();
    }

    // ── 油滴
    if (st.sprayed) {
      const blur = Math.min(1, Math.abs(st.focus - 55) / 45);
      const sel = world.sel;
      for (const d of world.drops) {
        if (d.s < FOV.top - 0.1 || d.s > FOV.bottom + 0.1) continue;
        const x = px(d.x);
        const y = py(d.s);
        const base = 1.5 + d.ref.a * 1e6 * 0.9;
        const r = base * (1 + blur * 2.2);
        const alpha = (d === sel ? 1 : 0.92) * (1 - blur * 0.5);
        const gl = c.createRadialGradient(x, y, 0, x, y, r * 2.1);
        gl.addColorStop(0, `rgba(255,255,255,${alpha})`);
        gl.addColorStop(0.3, `rgba(226,240,255,${alpha * 0.55})`);
        gl.addColorStop(1, 'rgba(180,210,255,0)');
        c.fillStyle = gl;
        c.beginPath();
        c.arc(x, y, r * 2.1, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = `rgba(255,255,255,${alpha})`;
        c.beginPath();
        c.arc(x, y, Math.max(1, r * 0.6), 0, Math.PI * 2);
        c.fill();
        if (d === sel) {
          c.strokeStyle = 'rgba(255,214,80,0.92)';
          c.lineWidth = 1.6;
          c.beginPath();
          c.arc(x, y, Math.max(9, r * 2.7), 0, Math.PI * 2);
          c.stroke();
          c.beginPath();
          c.moveTo(x - 14, y); c.lineTo(x - 8, y);
          c.moveTo(x + 8, y); c.lineTo(x + 14, y);
          c.stroke();
        }
      }
    } else {
      c.fillStyle = 'rgba(96,150,120,0.55)';
      c.font = `600 19px ${FONT}`;
      c.textAlign = 'center';
      c.fillText('请喷入油雾', W / 2, H / 2);
    }

    // ── OSD：电压 / 时间（右上）
    c.textAlign = 'right';
    c.textBaseline = 'top';
    c.font = `700 17px ${FONT}`;
    c.fillStyle = 'rgba(230,244,236,0.92)';
    c.fillText('V' + String(Math.round(st.V || 0)).padStart(3, '0'), W - 10, 8);
    c.fillText('t' + (st.tShow || 0).toFixed(1), W - 10, 28);

    // ── 模式提示（右下）
    const modeMap = {
      balance: { txt: '● 平衡模式  调节旋钮使油滴静止', col: 'rgba(255,110,100,0.85)' },
      up: { txt: '▲ 提升模式  油滴向上运动', col: 'rgba(90,160,255,0.85)' },
      down: { txt: '▼ 下降模式  计时中请注意油滴', col: 'rgba(90,220,120,0.85)' },
    };
    const m = modeMap[st.mode] || modeMap.balance;
    c.textAlign = 'right';
    c.textBaseline = 'bottom';
    c.font = `600 13px ${FONT}`;
    c.fillStyle = m.col;
    c.fillText(m.txt, W - 8, H - 8);

    this.scr.tex.needsUpdate = true;
  }

  // ══════════════════════════════════════════ 状态同步
  render(st) {
    this._st = st;
    this._V = st.Vset;

    // 电源：按钮发暖光（按下）+ 按钮上那盏小红灯变亮
    const pw = this.buttons.find((b) => b.act === 'power');
    if (pw) {
      // ★ 通电后靠自发光把它"点亮"（灯压得住漫反射，靠 color 是提不亮的）
      pw.mat.color.setHex(st.on ? 0xff5a3c : 0x5c120c);
      pw.mat.emissive.setHex(st.on ? 0xe8381c : 0x000000);
      pw.mat.emissiveIntensity = st.on ? 1.9 : 1;
    }
    if (this.monLedMat) {
      this.monLedMat.color.setHex(st.on ? 0x3ad98c : 0x1a2228);
      this.monLedMat.emissive.setHex(st.on ? 0x1f8a5a : 0x000000);
    }
    // 调焦手轮：镜筒沿 x 左右微调（0 % 在最左、100 % 在最右）
    if (this.scopeSlide) {
      const f = Math.max(0, Math.min(100, Number(st.focus) || 0)) / 100;
      this.scopeSlide.position.x = (f - 0.5) * 2 * this._scopeRange;
    }
    // ★ 电源键是**自锁开关**：通电就保持"按下去"的样子，断电才弹起来；
    //   其余档位键只在被点的那一下短暂下沉。
    for (const rec of this.buttons) {
      if (rec.act === 'power') {
        const p = st.on ? 1 : 0;
        rec.press = p;
        rec.cap.position.y = rec.capY - p * 0.0075;
        continue;
      }
      rec.cap.position.y = rec.capY - (rec.press ? rec.press * 0.0045 : 0);
    }

    // 三档 LED
    for (const rec of this.leds) {
      const on = st.on && st.mode === rec.mode;
      rec.ledMat.emissive.setHex(on
        ? (rec.mode === 'up' ? 0xffb340 : rec.mode === 'balance' ? 0x3ad98c : 0x5aa8ff)
        : 0x000000);
      rec.ledMat.color.setHex(on ? 0xf2f7fa : 0x2c343a);
    }
    // 旋钮指针（绕 y 转）
    if (this.knobTurn) {
      this.knobTurn.rotation.y = -(-150 + (st.Vset / INSTR.Vmax) * 300) * D2R;
    }
    // 水准泡：气泡随调平左右移动
    if (this.bubble) {
      const lv = Math.max(-3, Math.min(3, st.level || 0));
      this.bubble.position.x = this.bubbleBase.x + lv * 0.0042;
      this.bubbleMat.color.setHex(Math.abs(lv) <= 0.3 ? 0x4ee08a : 0xe0b84e);
    }
  }

  // ══════════════════════════════════════════ 交互
  _bindPointer() {
    const el = this.canvas;
    let down = null;

    el.addEventListener('pointerdown', (e) => {
      const hit = this._raycast(e);
      down = {
        x: e.clientX, y: e.clientY,
        hit, moved: false,
        v0: this._V,
        knob: hit?.kind === 'knob',
      };
      if (down.knob) {
        this.controls.enabled = false;
        el.setPointerCapture?.(e.pointerId);
        el.style.cursor = 'ns-resize';
      } else if (hit?.kind === 'button' && hit.act !== 'power') {
        // 档位键：按住的这段时间沉下去
        this._holdButton(hit.act, hit.mode, true);
      }
    });

    el.addEventListener('pointermove', (e) => {
      if (!down) {
        const hit = this._raycast(e);
        el.style.cursor = hit ? (hit.kind === 'knob' ? 'ns-resize' : 'pointer') : 'grab';
        return;
      }
      const dx = e.clientX - down.x;
      const dy = e.clientY - down.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) down.moved = true;
      if (down.knob) {
        const dv = (down.y - e.clientY) * 1.6;
        this.on.knob?.(Math.max(0, Math.min(INSTR.Vmax, Math.round(down.v0 + dv))));
      }
    });

    const end = () => {
      if (!down) return;
      if (down.knob) {
        this.controls.enabled = true;
        el.style.cursor = 'grab';
      } else if (!down.moved && down.hit) {
        const h = down.hit;
        if (h.kind === 'button') {
          if (h.act !== 'power') this._holdButton(h.act, h.mode, false);
          this.on[h.act]?.(h.mode);         // 电源：自锁切换（down 时沉、up 时弹，见 render）
        } else if (h.kind === 'screen') this.on.pick?.(h.u, h.v);
      } else if (down.hit?.kind === 'button' && down.hit.act !== 'power') {
        this._holdButton(down.hit.act, down.hit.mode, false);   // 拖走了也要弹起
      }
      down = null;
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);

    el.addEventListener('wheel', (e) => {
      const hit = this._raycast(e);
      if (hit?.kind !== 'knob') return;
      e.preventDefault();
      const d = e.deltaY < 0 ? 1 : -1;
      this.on.knob?.(Math.max(0, Math.min(INSTR.Vmax, Math.round(this._V + d))));
    }, { passive: false });
  }

  /** 按住/松开某个键：键帽随之下沉、弹起 */
  _holdButton(act, mode, on) {
    const rec = this.buttons.find((x) => x.act === act && (!mode || x.mode === mode));
    if (rec) rec.press = on ? 1 : 0;
  }

  /** 左栏点了按钮 / 键盘触发时，让台面对应的键也按一下（有反馈） */
  flashButton(act, mode) {
    this.pressButton(act, mode);
  }

  /** 别的入口（左栏按钮、键盘、调试）也让它按一下：沉 0.2 s 后弹回 */
  pressButton(act, mode) {
    if (act === 'power') return;                 // 电源键的高度由通断状态决定
    const rec = this.buttons.find((x) => x.act === act && (!mode || x.mode === mode));
    if (!rec) return;
    rec.press = 1;
    clearTimeout(rec._pressTimer);
    rec._pressTimer = setTimeout(() => { rec.press = 0; }, 200);
  }

  _raycast(e) {
    const r = this.canvas.getBoundingClientRect();
    const p = new THREE.Vector2(
      ((e.clientX - r.left) / r.width) * 2 - 1,
      -((e.clientY - r.top) / r.height) * 2 + 1
    );
    this.ray.setFromCamera(p, this.camera);
    const hits = this.ray.intersectObjects(this.picks, false);
    if (!hits.length) return null;
    const h = hits[0];
    const o = h.object;
    if (o.userData.pick === 'screen') {
      // uv 原点在左下，屏幕 canvas 原点在左上 → v 要翻
      return { kind: 'screen', u: h.uv.x, v: 1 - h.uv.y, object: o };
    }
    return { kind: o.userData.pick, act: o.userData.act, mode: o.userData.mode, object: o };
  }

  /** 屏幕 uv（0~1）→ 视场坐标（mm） */
  hitTest(u, v) {
    const xmm = (u - 0.5) / 0.86 * 1.1;
    return { xmm, s: FOV.top + v * (FOV.bottom - FOV.top) };
  }

  // ══════════════════════════════════════════ 视角 / 主题 / 尺寸
  setView(name, instant = false) {
    const V = VIEWS[name] || VIEWS.iso;
    this.viewName = name;
    if (instant) {
      this.camera.position.fromArray(V.p);
      this.controls.target.fromArray(V.t);
      this.controls.update();
      this.camAnim = null;
      return;
    }
    this.camAnim = {
      t: 0,
      p0: this.camera.position.clone(),
      t0: this.controls.target.clone(),
      p1: new THREE.Vector3().fromArray(V.p),
      t1: new THREE.Vector3().fromArray(V.t),
    };
  }

  _stepCam(dt) {
    const a = this.camAnim;
    if (!a) return;
    a.t = Math.min(1, a.t + dt * 1.55);
    const e = a.t * a.t * (3 - 2 * a.t);
    this.camera.position.lerpVectors(a.p0, a.p1, e);
    this.controls.target.lerpVectors(a.t0, a.t1, e);
    this.controls.update();
    if (a.t >= 1) this.camAnim = null;
  }

  applyTheme(name) {
    const light = name === 'light';
    const S = theme.scene;
    this.scene.background = new THREE.Color(S.floor);
    if (this.tableMat) this.tableMat.color.setHex(S.table);
    this.hemi.intensity = S.hemi;
    this.key.intensity = S.key;
    this.fill.intensity = S.rim;
    this.spill.intensity = light ? 0.14 : 0.34;
    if (this.conShellMat) this.conShellMat.color.setHex(light ? 0xa9b4bc : 0xc4ccd1);
    this._makeGrid();
    this._paintFace();
  }

  resize() {
    const w = this.mount.clientWidth || 1;
    const h = this.mount.clientHeight || 1;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** 每帧 */
  frame(dt) {
    this._stepSpray(dt);
    this._stepCam(dt);
    if (!this.camAnim) this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
