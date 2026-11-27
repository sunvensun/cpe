/**
 * 密立根油滴实验 —— 三维仪器（three.js）
 * ════════════════════════════════════════════════════════════════
 * 仪器主体是两台设备，并排放在实验台上：
 *
 *   左：CRT 显示器 —— 屏幕上显示的是**测量显微镜的视野**：
 *       橄榄绿荧光屏、0~6 线分划板（每格 0.2 mm）、白色油滴、右上角 OSD。
 *       在屏幕上点一下就能选中油滴（射线求交 → uv → 视场坐标）。
 *
 *   右：主机 —— 前面板是可点的真三维按钮：
 *       电源 / 喷油 / 计时 / 确认、提升·平衡·下降三档、复位，
 *       中间一只**可拖动的电压旋钮**（按住上下拖，滚轮微调），
 *       左侧两块数码窗显示 U 与 t。
 *
 * ★ 屏幕是 CanvasTexture，每帧重画；按钮是隐形拾取柱（colorWrite:false）。
 * ★ 实物外壳不跟主题（深浅主题只动台面/地面/背景）。
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { theme } from '../ui/theme.js';
import { INSTR } from '../core/millikan.js';

const D2R = Math.PI / 180;

/** 视场范围（分划板坐标，mm）：0 线上方留一点、6 线下方留一点 */
export const FOV = { top: -0.35, bottom: 1.75 };

/** 两台设备的摆放（米，相对台面中心） */
const LAY = {
  mon: { x: -0.250, z: -0.020, ry: 0.30 },
  con: { x: 0.215, z: 0.005, ry: -0.10 },
};

/** 面板尺寸（相对主机中心） */
const FACE = { w: 0.480, h: 0.155, y: 0.0875, z: 0.120 };

/**
 * 面板上的按钮表（面板局部坐标，原点 = 面板中心）
 * act = 'mode' 时用 mode 区分档位
 */
const BTNS = [
  { act: 'power', x: 0.036, y: 0.045, r: 0.0116, col: 0x9c3226, label: '电源' },
  { act: 'spray', x: 0.091, y: 0.045, r: 0.0116, col: 0x2f5d78, label: '喷油' },
  { act: 'timer', x: 0.146, y: 0.045, r: 0.0116, col: 0x2f5d78, label: '计时' },
  { act: 'record', x: 0.201, y: 0.045, r: 0.0116, col: 0x2c6a52, label: '确认' },
  { act: 'mode', mode: 'up', x: 0.036, y: -0.036, r: 0.0104, col: 0x5d6c78, label: '提升' },
  { act: 'mode', mode: 'balance', x: 0.091, y: -0.036, r: 0.0104, col: 0x5d6c78, label: '平衡' },
  { act: 'mode', mode: 'down', x: 0.146, y: -0.036, r: 0.0104, col: 0x5d6c78, label: '下降' },
  { act: 'reset', x: 0.201, y: -0.036, r: 0.0104, col: 0x5d6c78, label: '复位' },
];

/** 三个机位 */
const VIEWS = {
  iso: { p: [0.452, 0.585, 1.380], t: [0.038, 0.196, 0.010] },
  screen: { p: [-0.052, 0.288, 0.645], t: [-0.232, 0.246, 0.040] },
  panel: { p: [0.252, 0.176, 0.880], t: [0.208, 0.088, 0.120] },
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
    this.controls.minDistance = 0.28;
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
    const d = 0.60;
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

    // 正面补光：别让面板掉进阴影里
    const fill = new THREE.DirectionalLight(0xbfd6e6, S.rim);
    fill.position.set(-0.35, 0.45, 0.95);
    this.scene.add(fill);
    this.fill = fill;

    // 屏幕的冷光溢出来一点到台面上
    const spill = new THREE.PointLight(0x9fd8c0, 0.40, 0.42, 2);
    spill.position.set(LAY.mon.x, 0.245, LAY.mon.z + 0.135);
    this.scene.add(spill);
    this.spill = spill;
  }

  _buildTable() {
    const S = theme.scene;
    this.scene.background = new THREE.Color(S.floor);

    this.tableMat = new THREE.MeshStandardMaterial({ color: S.table, roughness: 0.80, metalness: 0.06 });
    const top = new THREE.Mesh(new THREE.BoxGeometry(1.14, 0.026, 0.60), this.tableMat);
    top.position.y = -0.013;
    top.receiveShadow = true;
    top.castShadow = true;
    this.scene.add(top);
    this.table = top;

    // 台面后沿挡条（给一点"实验室台面"的层次）
    const back = new THREE.Mesh(new THREE.BoxGeometry(1.14, 0.030, 0.014), this.tableMat);
    back.position.set(0, 0.013, -0.305);
    back.receiveShadow = true;
    this.scene.add(back);

    this._makeGrid();
  }

  _makeGrid() {
    if (this.grid) {
      this.scene.remove(this.grid);
      this.grid.geometry.dispose();
      this.grid.material.dispose();
    }
    const S = theme.scene;
    const g = new THREE.GridHelper(1.30, 26, S.gridMajor, S.gridMinor);
    g.position.y = -0.0265;
    g.material.transparent = true;
    g.material.opacity = S.gridOpacity;
    g.material.depthWrite = false;
    this.scene.add(g);
    this.grid = g;
  }

  // ══════════════════════════════════════════ 显示器
  _buildMonitor() {
    const g = new THREE.Group();
    g.position.set(LAY.mon.x, 0, LAY.mon.z);
    g.rotation.y = LAY.mon.ry;
    this.scene.add(g);
    this.monGroup = g;

    const shell = this._plastic(0x39424a, 0.66);

    // 底座 + 支柱
    const base = this._cyl(0.082, 0.014, shell, 'y', 40);
    base.position.y = 0.007;
    g.add(base);
    const baseRim = new THREE.Mesh(new THREE.TorusGeometry(0.082, 0.0022, 8, 40), this._metal(0x9aa7b2, 0.35));
    baseRim.rotation.x = Math.PI / 2;
    baseRim.position.y = 0.0145;
    g.add(baseRim);

    const neck = this._box(0.052, 0.098, 0.038, shell);
    neck.position.set(0, 0.062, -0.012);
    g.add(neck);

    // 机身
    // ★ 机身要"短"一点：屏幕面片必须落在机身前面**之外**，
    //   否则整块屏幕被机身 Box 的前表面挡住，看到的是一块被灯照亮的塑料板。
    const BODY = { w: 0.402, h: 0.302, d: 0.190, y: 0.252 };
    const body = this._box(BODY.w, BODY.h, BODY.d, shell);
    body.position.set(0, BODY.y, -0.045);       // z: −0.140 ~ +0.050
    g.add(body);
    this._edges(body, 0x05080a, 0.18);

    // 后壳散热栅
    for (let i = 0; i < 5; i++) {
      const slot = this._box(0.24, 0.0055, 0.004, this._plastic(0x1b2228, 0.85));
      slot.position.set(0, BODY.y - 0.06 + i * 0.020, -0.1425);
      g.add(slot);
    }

    // 前面框（四边，形成内凹）
    const fz = 0.062;                     // 屏幕所在平面
    const bez = 0.028;
    const frameMat = this._plastic(0x323a41, 0.72);
    const top = this._box(BODY.w, bez, 0.036, frameMat);
    top.position.set(0, BODY.y + BODY.h / 2 - bez / 2, fz + 0.006);
    g.add(top);
    const bot = this._box(BODY.w, bez, 0.036, frameMat);
    bot.position.set(0, BODY.y - BODY.h / 2 + bez / 2, fz + 0.006);
    g.add(bot);
    for (const sx of [-1, 1]) {
      const side = this._box(bez, BODY.h, 0.036, frameMat);
      side.position.set(sx * (BODY.w / 2 - bez / 2), BODY.y, fz + 0.006);
      g.add(side);
    }

    // ── 屏幕（CanvasTexture，每帧重画）
    const SW = 0.318, SH = 0.2385;        // 4:3
    const cv = document.createElement('canvas');
    cv.width = 512;
    cv.height = 384;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    const screenMat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(SW, SH), screenMat);
    screen.position.set(0, BODY.y, fz);
    screen.userData.pick = 'screen';
    g.add(screen);
    this.screenMesh = screen;
    this.picks.push(screen);
    this.scr = { cv, ctx: cv.getContext('2d'), tex, w: SW, h: SH };

    // 屏幕四周的暗边（管壳内壁）
    const wellMat = new THREE.MeshStandardMaterial({ color: 0x0a0f12, roughness: 0.9, metalness: 0.1 });
    for (const [w, h, px, py] of [
      [SW + 0.016, 0.008, 0, SH / 2 + 0.004],
      [SW + 0.016, 0.008, 0, -SH / 2 - 0.004],
      [0.008, SH + 0.016, -SW / 2 - 0.004, 0],
      [0.008, SH + 0.016, SW / 2 + 0.004, 0],
    ]) {
      const m = this._box(w, h, 0.010, wellMat);
      m.position.set(px, BODY.y + py, fz + 0.001);
      g.add(m);
    }

    // 品牌丝印
    const cv2 = document.createElement('canvas');
    cv2.width = 512;
    cv2.height = 64;
    this.monBrand = { cv: cv2, tex: new THREE.CanvasTexture(cv2) };
    this.monBrand.tex.colorSpace = THREE.SRGBColorSpace;
    const brand = new THREE.Mesh(
      new THREE.PlaneGeometry(0.20, 0.025),
      new THREE.MeshBasicMaterial({ map: this.monBrand.tex, transparent: true, toneMapped: false })
    );
    brand.position.set(0, BODY.y - BODY.h / 2 + 0.014, fz + 0.026);
    g.add(brand);

    // 电源指示灯（屏幕右下角那颗小灯）
    this.monLedMat = new THREE.MeshStandardMaterial({ color: 0x1a2228, emissive: 0x000000, roughness: 0.4 });
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.0032, 12, 10), this.monLedMat);
    led.position.set(BODY.w / 2 - 0.030, BODY.y - BODY.h / 2 + 0.011, fz + 0.027);
    g.add(led);
    this._paintBrand();
  }

  _paintBrand() {
    const { cv, tex } = this.monBrand;
    const c = cv.getContext('2d');
    c.clearRect(0, 0, cv.width, cv.height);
    c.fillStyle = '#93a3ae';
    c.font = '600 34px ui-sans-serif, system-ui, "Microsoft YaHei", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('CCD 监视器  MOD-9G', cv.width / 2, cv.height / 2 + 1);
    tex.needsUpdate = true;
  }

  // ══════════════════════════════════════════ 主机
  _buildConsole() {
    const g = new THREE.Group();
    g.position.set(LAY.con.x, 0, LAY.con.z);
    g.rotation.y = LAY.con.ry;
    this.scene.add(g);
    this.conGroup = g;

    const shell = this._plastic(0x3d4750, 0.62);
    const H = 0.155, D = 0.240, W = 0.480;

    const body = this._box(W, H, D, shell);
    body.position.y = 0.010 + H / 2;
    g.add(body);
    this._edges(body, 0x05080a, 0.20);

    // 四只脚
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const foot = this._cyl(0.008, 0.010, this._plastic(0x14191d, 0.8), 'y', 12);
      foot.position.set(sx * (W / 2 - 0.030), 0.005, sz * (D / 2 - 0.030));
      g.add(foot);
    }

    // 面板丝印
    const cv = document.createElement('canvas');
    cv.width = 1024;
    cv.height = 310;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    this.face = { cv, ctx: cv.getContext('2d'), tex };
    const face = new THREE.Mesh(
      new THREE.PlaneGeometry(FACE.w - 0.008, FACE.h - 0.008),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.66, metalness: 0.14 })
    );
    face.position.set(0, FACE.y, FACE.z + 0.0012);
    face.receiveShadow = true;
    g.add(face);
    this.faceMesh = face;

    // ── 两块数码窗
    this.dispU = this._makeDisp(-0.170, FACE.y + 0.022, 0.104, 0.034);
    this.dispT = this._makeDisp(-0.170, FACE.y - 0.032, 0.104, 0.034);
    g.add(this.dispU.mesh);
    g.add(this.dispT.mesh);

    // ── 电压旋钮
    const kx = -0.045, ky = FACE.y, kz = FACE.z + 0.001;
    const well = this._cyl(0.034, 0.010, this._plastic(0x151b20, 0.85), 'z', 40);
    well.position.set(kx, ky, kz);
    g.add(well);
    const knob = this._cyl(0.0285, 0.020, this._metal(0xb2bec8, 0.30), 'z', 44);
    knob.position.set(kx, ky, kz + 0.010);
    g.add(knob);
    // 旋钮的滚花
    for (let i = 0; i < 36; i++) {
      const a = i * 10 * D2R;
      const rib = this._box(0.0014, 0.0026, 0.016, this._plastic(0x6b757e, 0.55));
      rib.position.set(kx + Math.cos(a) * 0.0285, ky + Math.sin(a) * 0.0285, kz + 0.010);
      rib.rotation.z = a;
      g.add(rib);
    }
    // 指针 + 刻线（整组转）
    this.knobTurn = new THREE.Group();
    this.knobTurn.position.set(kx, ky, kz + 0.021);
    g.add(this.knobTurn);
    const needle = this._box(0.0030, 0.014, 0.0026, this._plastic(0x12181c, 0.9));
    needle.position.set(0, 0.0155, 0);
    this.knobTurn.add(needle);
    for (let i = 0; i <= 10; i++) {
      const a = (-150 + i * 30) * D2R;
      const tick = this._box(0.0016, i % 5 === 0 ? 0.0075 : 0.0045, 0.0014, this._plastic(0x9aa7b2, 0.6));
      tick.position.set(kx + Math.sin(a) * 0.0405, ky + Math.cos(a) * 0.0405, kz + 0.001);
      g.add(tick);
    }
    // 旋钮拾取盒（比旋钮略大，好点）
    const kPick = new THREE.Mesh(
      new THREE.CylinderGeometry(0.036, 0.036, 0.026, 16),
      new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })
    );
    kPick.rotation.x = Math.PI / 2;
    kPick.position.set(kx, ky, kz + 0.012);
    kPick.userData.pick = 'knob';
    g.add(kPick);
    this.picks.push(kPick);
    this.knobPick = kPick;

    // ── 按钮
    for (const b of BTNS) {
      const btn = this._makeButton(g, b);
      this.buttons.push(btn);
    }

    this._paintFace();
  }

  /** 一块数码窗：深底 + 发光数字 */
  _makeDisp(lx, ly, w, h) {
    const cv = document.createElement('canvas');
    cv.width = 220;
    cv.height = 72;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    mesh.position.set(lx, ly, FACE.z + 0.0048);
    // 窗框
    const frame = this._box(w + 0.008, h + 0.008, 0.004, this._plastic(0x0a0f12, 0.9));
    frame.position.set(lx, ly, FACE.z + 0.0010);
    const holder = new THREE.Group();
    holder.add(frame);
    holder.add(mesh);
    return { mesh: holder, plane: mesh, cv, ctx: cv.getContext('2d'), tex, w, h };
  }

  /** 一个可点的圆按钮 + 一圈 LED */
  _makeButton(parent, b) {
    const mat = new THREE.MeshStandardMaterial({
      color: b.col, roughness: 0.42, metalness: 0.30,
      emissive: 0x000000, emissiveIntensity: 1,
    });
    const by = FACE.y + b.y;              // 面板局部 y → 主机局部 y
    const cap = this._cyl(b.r, 0.012, mat, 'z', 26);
    cap.position.set(b.x, by, FACE.z + 0.0075);
    parent.add(cap);
    // 帽上的浅色识别点
    const dot = this._cyl(b.r * 0.32, 0.003, this._plastic(0xd8e2ea, 0.5), 'z', 16);
    dot.position.set(b.x, by, FACE.z + 0.0142);
    parent.add(dot);
    // 底圈
    const ring = new THREE.Mesh(new THREE.TorusGeometry(b.r + 0.0016, 0.0016, 8, 26), this._metal(0x8b98a4, 0.4));
    ring.position.set(b.x, by, FACE.z + 0.0035);
    parent.add(ring);

    // LED（上排按钮放在下方，下排放在上方）
    const ledMat = new THREE.MeshStandardMaterial({ color: 0x182026, emissive: 0x000000, roughness: 0.35 });
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.0026, 12, 10), ledMat);
    led.position.set(b.x, by + 0.0168, FACE.z + 0.004);
    parent.add(led);

    // 拾取柱
    const pick = new THREE.Mesh(
      new THREE.CylinderGeometry(b.r + 0.006, b.r + 0.006, 0.020, 12),
      new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })
    );
    pick.rotation.x = Math.PI / 2;
    pick.position.set(b.x, by, FACE.z + 0.008);
    pick.userData.pick = 'button';
    pick.userData.act = b.act;
    pick.userData.mode = b.mode || null;
    parent.add(pick);
    this.picks.push(pick);

    const rec = { ...b, cap, mat, led, ledMat, pick };
    if (b.act === 'mode') this.leds.push(rec);
    return rec;
  }

  /** 面板丝印（跟着主题重画底板颜色，实物件本身不变） */
  _paintFace() {
    if (!this.face) return;
    const { cv, ctx: c, tex } = this.face;
    const W = cv.width, H = cv.height;
    const light = theme.name === 'light';

    // ★ 面板用浅灰 + 深字：深色面板在暗场景里"糊成一片"，字根本读不出来
    const g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, light ? '#eaf0f4' : '#d3dde4');
    g.addColorStop(1, light ? '#dae3ea' : '#bcc9d2');
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    c.strokeStyle = 'rgba(40,70,90,0.28)';
    c.lineWidth = 3;
    c.strokeRect(5, 5, W - 10, H - 10);

    // 面板局部坐标 → 贴图坐标
    const PW = FACE.w - 0.008, PH = FACE.h - 0.008;
    const ux = (x) => (x + PW / 2) / PW * W;
    const uy = (y) => (1 - (y + PH / 2) / PH) * H;

    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const text = (txt, x, y, size, col) => {
      c.font = `600 ${size}px ui-sans-serif, system-ui, "Microsoft YaHei", sans-serif`;
      c.fillStyle = col;
      c.fillText(txt, ux(x), uy(y));
    };
    const ink = '#2b4452';
    const ink2 = '#4f6a7a';

    // 品牌
    text('密立根油滴实验仪  MOD-9G', -0.036, 0.0645, 17, '#9c3226');
    // 窗标签
    text('U / V', -0.170, 0.046, 18, ink2);
    text('t / s', -0.170, -0.008, 18, ink2);
    // 旋钮
    text('电压调节', -0.045, -0.052, 18, ink2);
    text('0 – 500 V', -0.045, -0.069, 15, '#6b8494');
    // 按钮
    for (const b of BTNS) {
      text(b.label, b.x, b.y - 0.0225, 18, ink);
    }
    // 分区细线
    c.strokeStyle = 'rgba(60,90,110,0.22)';
    c.lineWidth = 1.4;
    c.beginPath();
    c.moveTo(ux(-0.105), uy(0.070));
    c.lineTo(ux(-0.105), uy(-0.070));
    c.moveTo(ux(0.008), uy(0.070));
    c.lineTo(ux(0.008), uy(-0.070));
    c.moveTo(ux(0.012), uy(0.006));
    c.lineTo(ux(0.245), uy(0.006));
    c.stroke();

    tex.needsUpdate = true;
  }

  // ══════════════════════════════════════════ 连线
  _buildCable() {
    // 主机背面 → 显示器背面（视频线），绕到台面后方
    const a = new THREE.Vector3(LAY.con.x - 0.14, 0.10, LAY.con.z - 0.115);
    const b = new THREE.Vector3(LAY.mon.x + 0.06, 0.20, LAY.mon.z - 0.135);
    const pts = [
      a,
      new THREE.Vector3(a.x - 0.02, 0.075, -0.175),
      new THREE.Vector3(-0.02, 0.045, -0.215),
      new THREE.Vector3(b.x + 0.06, 0.060, -0.205),
      new THREE.Vector3(b.x, 0.130, -0.165),
      b,
    ];
    const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.4);
    const tube = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 64, 0.0042, 10, false),
      new THREE.MeshStandardMaterial({ color: 0x1d2429, roughness: 0.88, metalness: 0.05 })
    );
    tube.castShadow = true;
    this.scene.add(tube);

    // 两端的插头
    for (const [p, dir] of [[a, 1], [b, -1]]) {
      const boot = this._cyl(0.0062, 0.016, this._plastic(0x151b20, 0.7), 'z', 16);
      boot.position.copy(p);
      boot.position.z += dir * -0.006;
      this.scene.add(boot);
    }
  }

  // ══════════════════════════════════════════ 屏幕绘制
  /** 画显示器屏幕（每帧） */
  draw(st, world) {
    this._st = st;
    const { cv, ctx: c } = this.scr;
    const W = cv.width, H = cv.height;
    const px = (xmm) => W * (0.5 + xmm / 1.1 * 0.86);
    const py = (s) => (s - FOV.top) / (FOV.bottom - FOV.top) * H;

    // 关机：黑屏 + 一条待机线
    if (!st.on) {
      c.fillStyle = '#070b0c';
      c.fillRect(0, 0, W, H);
      c.fillStyle = 'rgba(120,160,140,0.30)';
      c.font = '600 15px ui-monospace, Consolas, monospace';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('NO SIGNAL', W / 2, H / 2);
      this.scr.tex.needsUpdate = true;
      return;
    }

    // 荧光屏底色
    const g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#7c8a44');
    g.addColorStop(0.5, '#6f7c3b');
    g.addColorStop(1, '#5c682f');
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);

    // 暗角
    const vg = c.createRadialGradient(W / 2, H / 2, H * 0.20, W / 2, H / 2, H * 0.88);
    vg.addColorStop(0, 'rgba(255,255,210,0.06)');
    vg.addColorStop(1, 'rgba(0,0,0,0.34)');
    c.fillStyle = vg;
    c.fillRect(0, 0, W, H);

    // 扫描线
    c.globalAlpha = 0.055;
    c.fillStyle = '#000';
    for (let y = 0; y < H; y += 3) c.fillRect(0, y, W, 1);
    c.globalAlpha = 1;

    // ── 分划板：0~6 线
    c.textBaseline = 'middle';
    for (let k = 0; k <= 6; k++) {
      const y = Math.round(py(k * 0.2)) + 0.5;
      c.strokeStyle = 'rgba(248,250,228,0.95)';
      c.lineWidth = k === 0 || k === 6 ? 2.4 : 1.7;
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(W, y);
      c.stroke();
      c.fillStyle = '#20260f';
      c.font = '700 12px ui-monospace, Consolas, monospace';
      c.textAlign = 'left';
      c.fillText(String(k), 5, y + 1);
    }
    // 竖向短刻度（每 0.25 mm 一根，帮学生估横向位置）
    c.strokeStyle = 'rgba(248,250,228,0.45)';
    c.lineWidth = 1.2;
    for (let i = -4; i <= 4; i++) {
      const x = Math.round(W * (0.5 + i * 0.25 / 1.1 * 0.86)) + 0.5;
      c.beginPath();
      c.moveTo(x, py(0) - 22);
      c.lineTo(x, py(0));
      c.stroke();
    }
    // 中央十字（对焦点）
    c.strokeStyle = 'rgba(248,250,228,0.70)';
    c.beginPath();
    c.moveTo(W / 2 - 9, py(0.6));
    c.lineTo(W / 2 + 9, py(0.6));
    c.moveTo(W / 2, py(0.6) - 9);
    c.lineTo(W / 2, py(0.6) + 9);
    c.stroke();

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
        const alpha = (d === sel ? 1 : 0.9) * (1 - blur * 0.55);
        const gl = c.createRadialGradient(x, y, 0, x, y, r * 1.9);
        gl.addColorStop(0, `rgba(255,255,255,${alpha})`);
        gl.addColorStop(0.35, `rgba(255,255,235,${alpha * 0.6})`);
        gl.addColorStop(1, 'rgba(255,255,225,0)');
        c.fillStyle = gl;
        c.beginPath();
        c.arc(x, y, r * 1.9, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = `rgba(255,255,252,${alpha})`;
        c.beginPath();
        c.arc(x, y, Math.max(1, r * 0.62), 0, Math.PI * 2);
        c.fill();
        if (d === sel) {
          c.strokeStyle = 'rgba(255,214,80,0.95)';
          c.lineWidth = 1.8;
          c.beginPath();
          c.arc(x, y, Math.max(9, r * 2.6), 0, Math.PI * 2);
          c.stroke();
          c.beginPath();
          c.moveTo(x - 14, y); c.lineTo(x - 8, y);
          c.moveTo(x + 8, y); c.lineTo(x + 14, y);
          c.stroke();
        }
      }
    } else {
      c.fillStyle = 'rgba(30,40,16,0.55)';
      c.font = '600 14px ui-sans-serif, system-ui, "Microsoft YaHei", sans-serif';
      c.textAlign = 'center';
      c.fillText('视场里没有油滴 —— 按主机上的「喷油」', W / 2, H * 0.55);
    }

    // ── OSD
    c.textAlign = 'right';
    c.font = '700 19px ui-monospace, Consolas, monospace';
    c.fillStyle = 'rgba(248,250,232,0.96)';
    c.fillText('V' + String(Math.round(st.V || 0)).padStart(3, '0'), W - 12, 24);
    c.fillText('t' + (st.tShow || 0).toFixed(1), W - 12, 48);
    c.fillText('N' + String(st.nDrops || 0).padStart(3, '0'), W - 12, H - 20);

    c.textAlign = 'left';
    c.font = '600 12px ui-monospace, Consolas, monospace';
    c.fillStyle = 'rgba(248,250,232,0.72)';
    const mV = st.on ? (st.mode === 'balance' ? 'BALANCE' : st.mode === 'up' ? 'UP' : 'DOWN') : 'OFF';
    c.fillText(mV, 10, H - 16);

    this.scr.tex.needsUpdate = true;
  }

  // ══════════════════════════════════════════ 状态同步
  render(st) {
    this._st = st;
    this._V = st.Vset;
    // 电源：红钮按下时发光；显示器指示灯
    const pw = this.buttons.find((b) => b.act === 'power');
    if (pw) {
      pw.mat.emissive.setHex(st.on ? 0x5e1408 : 0x000000);
      pw.mat.color.setHex(st.on ? 0xc0392b : 0x7a2b22);
    }
    if (this.monLedMat) {
      this.monLedMat.color.setHex(st.on ? 0x3ad98c : 0x1a2228);
      this.monLedMat.emissive.setHex(st.on ? 0x1f8a5a : 0x000000);
    }
    // 三档 LED
    for (const rec of this.leds) {
      const on = st.on && st.mode === rec.mode;
      rec.ledMat.emissive.setHex(on
        ? (rec.mode === 'up' ? 0xffb340 : rec.mode === 'balance' ? 0x3ad98c : 0x5aa8ff)
        : 0x000000);
      rec.ledMat.color.setHex(on ? 0xf2f7fa : 0x182026);
    }
    // 旋钮指针：−150° → +150°
    if (this.knobTurn) {
      this.knobTurn.rotation.z = -(-150 + (st.Vset / INSTR.Vmax) * 300) * D2R;
    }
    // 数码窗
    this._paintDisp(this.dispU, String(Math.round(st.V || 0)).padStart(3, ' '), 'U');
    this._paintDisp(this.dispT, (st.tShow || 0).toFixed(2).padStart(5, ' '), 't');
  }

  _paintDisp(disp, txt, tag) {
    const { cv, ctx: c, tex } = disp;
    if (disp._last === txt && disp._tag === tag) return;
    disp._last = txt;
    disp._tag = tag;
    c.fillStyle = '#04100d';
    c.fillRect(0, 0, cv.width, cv.height);
    c.strokeStyle = 'rgba(60,150,120,0.35)';
    c.lineWidth = 2;
    c.strokeRect(2, 2, cv.width - 4, cv.height - 4);
    c.shadowColor = '#2fe8b0';
    c.shadowBlur = 12;
    c.fillStyle = '#84ffd8';
    c.font = '700 54px ui-monospace, Consolas, monospace';
    c.textAlign = 'right';
    c.textBaseline = 'middle';
    c.fillText(txt, cv.width - 12, cv.height / 2 + 2);
    c.shadowBlur = 0;
    c.fillStyle = 'rgba(120,220,190,0.55)';
    c.font = '600 16px ui-monospace, Consolas, monospace';
    c.textAlign = 'left';
    c.fillText(tag, 9, 16);
    tex.needsUpdate = true;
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
      }
    });

    el.addEventListener('pointermove', (e) => {
      if (!down) {
        // 悬停在可点物体上时换手型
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

    const end = (e) => {
      if (!down) return;
      if (down.knob) {
        this.controls.enabled = true;
        el.style.cursor = 'grab';
      } else if (!down.moved && down.hit) {
        const h = down.hit;
        if (h.kind === 'button') this.on[h.act]?.(h.mode);
        else if (h.kind === 'screen') this.on.pick?.(h.u, h.v);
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
    this.spill.intensity = light ? 0.16 : 0.55;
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
    this._stepCam(dt);
    if (!this.camAnim) this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
