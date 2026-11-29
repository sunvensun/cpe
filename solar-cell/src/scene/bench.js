/**
 * 太阳能电池特性实验（教材 4.21）—— 三维仪器（three.js）
 * ════════════════════════════════════════════════════════════════
 * 按实物照片复刻（教材图 4-93 / 4-94）：
 *
 *   左：**光源** —— 碘钨灯装在灯罩里，坐在导轨最左端的固定滑座上，
 *       灯口朝右；灯罩外壳很烫（课本专门嘱咐别碰），所以做成深色金属罩 + 散热孔。
 *   中：**导轨** —— 长 1.1 m 的铝型材，导轨上有刻度（cm），
 *       **滑动支架**带着电池板在导轨上滑，改变灯到电池的距离。
 *       支架底部有一圈锁紧螺钉，拧紧后距离固定。
 *   右：**电池板** —— 三种可换：单晶硅（深蓝）、多晶硅（蓝＋晶界）、非晶硅（紫褐薄膜），
 *       40 mm × 40 mm 受光面，**正面朝光源、背面接线**；不用时**遮光罩**从前面扣住。
 *   右后：**测试仪主机** —— ZKY-SAC-I 造型：上方电流表、下方电压/光强表，
 *       各配量程键；右下是「测量转换」「电压调节 0~8 V」「光强量程」三个旋钮，
 *       右缘四组红黑接线端子（电压输入 / 光强输入 / 电压源输出 / 电流输入）。
 *   右前：**可变负载**（电阻箱）—— 方形箱体，顶部两只旋钮式旋盘 + 接线柱。
 *
 * ★ 实物不跟主题：仪器外壳、导轨、电池板在深浅主题下都不变，变的只有台面 / 地面 / 背景。
 * ★ 可点件：光源灯罩、滑动支架、三种电池板、遮光罩、主机上的几个旋钮与端子。
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { theme } from '../ui/theme.js';
import { CELLS, INSTR } from '../core/solar.js';

const D2R = Math.PI / 180;

export const VIEWS = {
  // ★ 取景对齐其它实验：装置占满视口、导轨横向排开，不要缩在远处一角
  iso: { p: [0.26, 0.50, 1.30], t: [-0.10, 0.125, -0.06] },
  rail: { p: [-0.22, 0.28, 0.86], t: [-0.22, 0.13, -0.02] },
  panel: { p: [-0.36, 0.215, 0.26], t: [-0.20, 0.128, 0.0] },
  meter: { p: [0.46, 0.30, 0.50], t: [0.29, 0.105, -0.215] },
};

/** 台面（世界坐标，基准 y = 0） */
const TABLE_Y = 0;
/** 光轴高度（灯口中心 = 电池板中心），实机也是等高的 */
const AXIS_Y = 0.128;

/** 导轨：从 x = −0.62 到 +0.10，灯座固定在 −0.56，电池支架在 −0.10 ~ +0.06 上滑 */
const RAIL = { x0: -0.62, x1: 0.10, w: 0.075, h: 0.020, y: TABLE_Y + 0.020 };
/** 导轨刻度：0 cm 在灯口处 */
const RAIL_ZERO = -0.50;

/** 三种电池板装在同一个支架上，卡片位置（世界坐标） */
const CARDS = [
  { key: 'mono', x: 0.030, z: -0.030 },
  { key: 'poly', x: 0.140, z: -0.030 },
  { key: 'amor', x: 0.030, z: 0.075 },
];

/** 主机（测试仪）箱体 */
const HOST = { w: 0.30, h: 0.225, d: 0.20, x: 0.295, z: -0.215 };
/** 电阻箱 */
const RBOX = { w: 0.14, h: 0.080, d: 0.105, x: 0.235, z: 0.115 };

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
    this.camera = new THREE.PerspectiveCamera(36, W / H, 0.01, 12);
    this.camera.position.fromArray(VIEWS.iso.p);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.target.fromArray(VIEWS.iso.t);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.085;
    this.controls.minDistance = 0.30;
    this.controls.maxDistance = 2.6;
    this.controls.maxPolarAngle = 1.46;
    this.controls.update();

    this.ray = new THREE.Raycaster();
    this.picks = [];
    this.knobs = [];
    this.cards = {};

    this._lights();
    this._buildTable();
    this._buildRail();
    this._buildLamp();
    this._buildCarriage();
    this._buildHost();
    this._buildRbox();
    this._buildCables();
    this._bindPointer();

    this._st = {};
    this.camAnim = null;
    this.viewName = 'iso';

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

  _edges(mesh, color = 0x000000, opacity = 0.22) {
    const e = new THREE.LineSegments(
      new THREE.EdgesGeometry(mesh.geometry),
      new THREE.LineBasicMaterial({ color, transparent: true, opacity })
    );
    e.raycast = () => {};
    mesh.add(e);
    return e;
  }

  _pick(mesh, act, extra = {}) {
    mesh.userData.pick = act;
    Object.assign(mesh.userData, extra);
    this.picks.push(mesh);
    return mesh;
  }

  // ══════════════════════════════════════════ 灯光 / 台面
  _lights() {
    const S = theme.scene;
    this.hemi = new THREE.HemisphereLight(0xdfeaf2, 0x0d141a, S.hemi);
    this.scene.add(this.hemi);

    const key = new THREE.DirectionalLight(0xffffff, S.key);
    key.position.set(0.55, 1.00, 0.75);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    const d = 0.72;
    key.shadow.camera.left = -d;
    key.shadow.camera.right = d;
    key.shadow.camera.top = d;
    key.shadow.camera.bottom = -d;
    key.shadow.camera.near = 0.2;
    key.shadow.camera.far = 2.8;
    key.shadow.bias = -0.0016;
    key.shadow.normalBias = 0.008;
    this.scene.add(key);
    this.key = key;

    const fill = new THREE.DirectionalLight(0xbfd6e6, S.rim);
    fill.position.set(-0.40, 0.45, 0.95);
    this.scene.add(fill);
    this.fill = fill;
  }

  _buildTable() {
    const S = theme.scene;
    this.scene.background = new THREE.Color(S.floor);

    this.tableMat = new THREE.MeshStandardMaterial({ color: S.table, roughness: 0.92, metalness: 0.04 });
    const top = new THREE.Mesh(new THREE.BoxGeometry(1.30, 0.026, 0.62), this.tableMat);
    top.position.set(-0.09, -0.013, 0);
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
    const g = new THREE.GridHelper(1.44, 24, S.gridMajor, S.gridMinor);
    g.position.set(-0.09, -0.0265, 0);
    g.material.transparent = true;
    g.material.opacity = S.gridOpacity;
    g.material.depthWrite = false;
    this.scene.add(g);
    this.grid = g;
  }

  // ══════════════════════════════════════════ 导轨
  _buildRail() {
    const g = new THREE.Group();
    this.scene.add(g);
    this.railGroup = g;

    const len = RAIL.x1 - RAIL.x0;
    const cx = (RAIL.x0 + RAIL.x1) / 2;

    // 轨身（铝型材）
    const body = this._box(len, RAIL.h, RAIL.w, this._metal(0xb9c3ca, 0.36));
    body.position.set(cx, TABLE_Y + RAIL.h / 2, 0);
    g.add(body);

    // 两侧凸出的滑道
    for (const s of [-1, 1]) {
      const lip = this._box(len, 0.006, 0.010, this._metal(0xa3aeb6, 0.30));
      lip.position.set(cx, TABLE_Y + RAIL.h + 0.003, s * (RAIL.w / 2 - 0.004));
      g.add(lip);
    }

    // 刻度（每 5 cm 一道长线，每 1 cm 一道短线），贴在轨的正前面
    const tickMat = new THREE.MeshBasicMaterial({ color: 0x2a3138 });
    const zf = RAIL.w / 2 + 0.0006;
    for (let cm = 0; cm <= 60; cm += 1) {
      const x = RAIL_ZERO + cm / 100;
      if (x < RAIL.x0 + 0.004 || x > RAIL.x1 - 0.004) continue;
      const long = cm % 5 === 0;
      const t = new THREE.Mesh(
        new THREE.PlaneGeometry(0.0008, long ? 0.010 : 0.005),
        tickMat
      );
      t.position.set(x, TABLE_Y + 0.006, zf);
      t.raycast = () => {};
      g.add(t);
    }

    // 刻度数字用贴图（每 10 cm 一个）
    this._paintRailScale(g);
  }

  _paintRailScale(parent) {
    for (let cm = 0; cm <= 60; cm += 10) {
      const x = RAIL_ZERO + cm / 100;
      if (x < RAIL.x0 + 0.01 || x > RAIL.x1 - 0.01) continue;
      const cv = document.createElement('canvas');
      cv.width = 64;
      cv.height = 32;
      const c = cv.getContext('2d');
      c.fillStyle = 'rgba(0,0,0,0)';
      c.fillRect(0, 0, 64, 32);
      c.fillStyle = '#2a3138';
      c.font = '700 22px ui-monospace, Consolas, monospace';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(String(cm), 32, 17);
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      const sp = new THREE.Mesh(
        new THREE.PlaneGeometry(0.016, 0.008),
        new THREE.MeshBasicMaterial({ map: tex })
      );
      sp.position.set(x, TABLE_Y + 0.0165, RAIL.w / 2 + 0.0008);
      sp.raycast = () => {};
      parent.add(sp);
    }
  }

  /** 灯口（= 导轨 0 cm 处）的世界 x */
  get lampX() { return RAIL_ZERO - 0.052; }

  // ══════════════════════════════════════════ 光源（碘钨灯）
  _buildLamp() {
    const g = new THREE.Group();
    g.position.set(RAIL_ZERO, TABLE_Y, 0);
    this.scene.add(g);
    this.lampGroup = g;

    // 灯座（坐在导轨上，可沿轨道微调，本实验固定在 0 刻度）
    const base = this._box(0.075, 0.030, 0.062, this._plastic(0x2b333a, 0.55));
    base.position.set(0, RAIL.h + 0.015, 0);
    g.add(base);

    // 立柱
    const post = this._cyl(0.0075, 0.10, this._metal(0x8e9aa6, 0.34), 'y', 18);
    post.position.set(0, 0.070, 0);
    g.add(post);

    // ★ 光源是**面光源**：一只宽口灯罩（口径 ~100 mm），前面一块磨砂出光面。
    //   背面封死（不会从背后漏光），出光面朝 +x，光斑比电池板还大。
    const housingMat = new THREE.MeshStandardMaterial({
      color: 0x23282c, roughness: 0.5, metalness: 0.5, side: THREE.DoubleSide,
    });
    // 灯罩本体：宽口（前 Ø0.104 → 后 Ø0.060），长 0.075
    const housing = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.030, 0.075, 28, 1, true), housingMat);
    housing.rotation.z = -Math.PI / 2;
    housing.position.set(-0.024, AXIS_Y, 0);
    housing.castShadow = true;
    g.add(housing);
    this.lampHousing = housing;

    // 后端封盖（完全封死）
    const backCap = this._cyl(0.031, 0.005, this._plastic(0x1a1e21, 0.5), 'x', 26);
    backCap.position.set(-0.062, AXIS_Y, 0);
    g.add(backCap);
    const backDome = this._cyl(0.020, 0.009, this._plastic(0x1a1e21, 0.5), 'x', 22);
    backDome.position.set(-0.068, AXIS_Y, 0);
    g.add(backDome);

    // 出光面：一整块磨砂发光圆盘（面光源的核心）
    const emitMat = new THREE.MeshStandardMaterial({
      color: 0xfff4dd, emissive: 0xffdca0, emissiveIntensity: 0.0, roughness: 0.9, metalness: 0.0,
    });
    const emit = new THREE.Mesh(new THREE.CircleGeometry(0.050, 32), emitMat);
    emit.rotation.y = Math.PI / 2;
    emit.position.set(0.0138, AXIS_Y, 0);
    g.add(emit);
    this.bulbMat = emitMat;
    this.bulb = emit;
    // 出光圈边
    const bezel = new THREE.Mesh(new THREE.TorusGeometry(0.051, 0.0026, 8, 30), housingMat);
    bezel.rotation.y = Math.PI / 2;
    bezel.position.set(0.0138, AXIS_Y, 0);
    g.add(bezel);

    // 散热孔
    const holeMat = new THREE.MeshBasicMaterial({ color: 0x0a0c0e });
    for (let i = 0; i < 12; i++) {
      const a2 = (i / 12) * Math.PI * 2;
      const h = new THREE.Mesh(new THREE.CircleGeometry(0.0016, 8), holeMat);
      h.position.set(-0.048, AXIS_Y + Math.sin(a2) * 0.034, Math.cos(a2) * 0.034);
      h.rotation.y = -Math.PI / 2;
      h.raycast = () => {};
      g.add(h);
    }

    // 光束：**从大出光面平行射出**的宽光柱（棱台），截面比电池板还大
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xffd98a, transparent: true, opacity: 0.05, side: THREE.DoubleSide, depthWrite: false,
    });
    const beamLen = 1.0;
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.075, beamLen, 32, 1, true), beamMat);
    beam.rotation.z = Math.PI / 2;                       // 沿 x 轴
    beam.position.set(0.0138 + beamLen / 2, AXIS_Y, 0);
    beam.raycast = () => {};
    g.add(beam);
    this.coneMat = beamMat;
    this.cone = beam;

    // 面光源用「矩形面光」不合适，这里用一盏近距离的点光模拟发散
    const pl = new THREE.PointLight(0xffd9a0, 0.0, 0.85, 2.0);
    pl.position.set(0.030, AXIS_Y, 0);
    g.add(pl);
    this.lampLight = pl;

    // 可点：灯罩
    this._pick(housing, 'lamp');
  }

  // ══════════════════════════════════════════ 滑动支架（带电池板）
  _buildCarriage() {
    const g = new THREE.Group();
    g.position.set(0.03, 0, 0);
    this.scene.add(g);
    this.carriage = g;

    // 滑块
    const slider = this._box(0.062, 0.024, RAIL.w + 0.006, this._metal(0x6f7b84, 0.42));
    slider.position.set(0, RAIL.h + 0.012, 0);
    g.add(slider);
    this._pick(slider, 'rail');

    // ★ 结构（照实物）：**电池片装在一个方形框架里**，框架由下面一根立柱托住。
    //   立柱、框架、电池片三者同轴（都在 x=0 的竖直线上）。
    const POST_BASE = RAIL.h + 0.024;            // 滑块顶面
    const FRAME_S = 0.086;                       // 框架外边长（电池片约 0.067 见方，框架包住它）
    const FRAME_H = 0.010;                       // 框架厚度（沿 x）
    const BOARD_BOTTOM = AXIS_Y - FRAME_S / 2;    // 框架底
    const POST_H = BOARD_BOTTOM - POST_BASE;
    const post = this._cyl(0.0070, POST_H, this._metal(0xb0bac2, 0.34), 'y', 18);
    post.position.set(0, POST_BASE + POST_H / 2, 0);
    g.add(post);
    this._pick(post, 'rail');
    // 立柱底座
    const foot = this._box(0.050, 0.008, 0.044, this._plastic(0x2b333a, 0.6));
    foot.position.set(0, POST_BASE + 0.004, 0);
    g.add(foot);
    // 立柱顶端的托座（与框架底同宽）
    const yoke = this._box(0.030, 0.010, 0.040, this._plastic(0x2b333a, 0.6));
    yoke.position.set(0, BOARD_BOTTOM + 0.005, 0);
    g.add(yoke);
    this._pick(yoke, 'rail');
    this.armY = BOARD_BOTTOM;
    this.FRAME_S = FRAME_S;
    this.FRAME_H = FRAME_H;

    // 板框：卡片本体沿 x 叠片，受光面在 +x 侧、法线 +x。
    // ★ 受光面朝左（对着灯）→ 绕 y 正好 180°；不做后仰，避免"装歪"的观感。
    const boardFrame = new THREE.Group();
    boardFrame.position.set(0, AXIS_Y, 0);
    boardFrame.rotation.order = 'YXZ';
    boardFrame.rotation.y = Math.PI;
    boardFrame.rotation.x = 0;
    g.add(boardFrame);
    this.boardFrame = boardFrame;

    // 方形框架（银色铝框，板嵌在里面）
    const fm = new THREE.MeshStandardMaterial({ color: 0xaeb8c0, roughness: 0.38, metalness: 0.62 });
    for (const [w, h, d, x, y, z] of [
      [FRAME_H, 0.008, FRAME_S, 0, FRAME_S / 2 - 0.004, 0],       // 上梁
      [FRAME_H, 0.008, FRAME_S, 0, -FRAME_S / 2 + 0.004, 0],      // 下梁
      [FRAME_H, FRAME_S, 0.008, 0, 0, FRAME_S / 2 - 0.004],       // 前梁
      [FRAME_H, FRAME_S, 0.008, 0, 0, -FRAME_S / 2 + 0.004],      // 后梁
    ]) {
      const bar = this._box(w, h, d, fm);
      bar.position.set(x, y, z);
      bar.raycast = () => {};
      boardFrame.add(bar);
    }
    // 框架背板（防止从背后看穿）
    // 背板只比电池片略大一点，不能比框架还大（否则看着像外面还有一层壳）
    const backPlate = this._box(0.003, 0.066, 0.066, this._plastic(0x2b333a, 0.66));
    backPlate.position.set(-FRAME_H / 2 - 0.0015, 0, 0);
    boardFrame.add(backPlate);


    // 三种电池板：并排挂在板托上（一次只显示一块）
    for (const c of CARDS) {
      this.cards[c.key] = this._makeCard(c.key);
      this.cards[c.key].position.set(0, 0, 0);
      boardFrame.add(this.cards[c.key]);
      this.cards[c.key].visible = c.key === 'mono';
    }

    // 遮光罩：**一块罩板 + 一圈翻边**，从上方落下来盖住受光面（就是"挡光的一片壳子"）
    const hoodMat = new THREE.MeshStandardMaterial({
      color: 0x394148, roughness: 0.66, metalness: 0.14, side: THREE.DoubleSide,
    });
    const hoodG = new THREE.Group();
    hoodG.visible = false;
    boardFrame.add(hoodG);

    const HW = FRAME_S + 0.006;      // 比框架略大一圈
    const HD = 0.012;                // 罩板很薄（是一片壳子，不是箱子）
    const LIP = 0.010;               // 翻边
    // 正面罩板
    const plateM = this._box(0.0035, HW, HW, hoodMat);
    plateM.position.set(-HD / 2, 0, 0);
    hoodG.add(plateM);
    // 四周翻边（只往前伸出一点，背面不开——因为罩板本身就把光挡住了）
    for (const [w, h, d, x, y, z] of [
      [HD, 0.0035, HW, -HD / 2 + HD / 2, HW / 2, 0],          // 上翻边
      [HD, 0.0035, HW, -HD / 2 + HD / 2, -HW / 2, 0],         // 下翻边
      [HD, HW, 0.0035, -HD / 2 + HD / 2, 0, HW / 2],          // 前翻边
      [HD, HW, 0.0035, -HD / 2 + HD / 2, 0, -HW / 2],         // 后翻边
    ]) {
      const m2 = this._box(w, h, d, hoodMat);
      m2.position.set(x, y, z);
      hoodG.add(m2);
    }
    // 顶部一只小提手（说明"从上往下套"）
    const handle = this._box(0.016, 0.005, 0.030, this._plastic(0x2b333a, 0.6));
    handle.position.set(-HD / 2 - 0.004, HW / 2 + 0.006, 0);
    hoodG.add(handle);

    // 拾取体
    const hoodHit = new THREE.Mesh(
      new THREE.BoxGeometry(HD + 0.020, HW + 0.020, HW + 0.020),
      new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })
    );
    hoodHit.position.x = -0.006;
    hoodG.add(hoodHit);
    this._pick(hoodHit, 'hood');
    this.hood = hoodG;
    this.LIP = LIP;

    // 「从上方下来」的动画进度：0 = 抬起、1 = 落下扣好（在 render 里按 hoodP 或 hooded 设置）
    hoodG.position.y = 0.0;

  }

  /** 一块电池板：蓝黑片 + 栅线 + 边框 */
  _makeCard(key) {
    const cell = CELLS[key];
    const g = new THREE.Group();
    // ★ 真实板 40×40 mm 在这个台面上太小，整体放大 2.1 倍才好观察（README 会写明比例夸张）
    g.scale.setScalar(1.45);

    // 基板：做薄（0.0022），再叠 0.0010 的受光面 → 总厚约 3 mm（真实板约 3~4 mm）
    const backMat = new THREE.MeshStandardMaterial({ color: 0x1b2024, roughness: 0.5, metalness: 0.3 });
    const back = this._box(0.0022, 0.046, 0.046, backMat);
    g.add(back);

    const face = new THREE.MeshStandardMaterial({
      color: cell.color, roughness: key === 'amor' ? 0.55 : 0.30, metalness: key === 'amor' ? 0.12 : 0.42,
    });
    const plate = this._box(0.0010, 0.042, 0.042, face);
    plate.position.x = 0.0016;
    g.add(plate);

    // 栅线（细银线）：单晶 = 细密直栅；多晶 = 方格晶界；非晶 = 横向条纹
    const lineMat = new THREE.MeshBasicMaterial({ color: 0xb9c6d0, transparent: true, opacity: key === 'amor' ? 0.30 : 0.62 });
    if (key === 'poly') {
      for (let i = -2; i <= 2; i++) {
        const v = new THREE.Mesh(new THREE.PlaneGeometry(0.0012, 0.042), lineMat);
        v.position.set(0.0022, 0, i * 0.0084);
        v.rotation.y = Math.PI / 2;
        v.raycast = () => {};
        g.add(v);
        const h = new THREE.Mesh(new THREE.PlaneGeometry(0.0012, 0.042), lineMat);
        h.position.set(0.0022, i * 0.010, 0);
        h.rotation.y = Math.PI / 2;
        h.rotation.x = Math.PI / 2;
        h.raycast = () => {};
        g.add(h);
      }
    } else if (key === 'amor') {
      for (let i = -4; i <= 4; i++) {
        const v = new THREE.Mesh(new THREE.PlaneGeometry(0.0008, 0.042), lineMat);
        v.position.set(0.0022, 0, i * 0.0046);
        v.rotation.y = Math.PI / 2;
        v.raycast = () => {};
        g.add(v);
      }
    } else {
      for (let i = -2; i <= 2; i++) {
        const v = new THREE.Mesh(new THREE.PlaneGeometry(0.0010, 0.042), lineMat);
        v.position.set(0.0022, 0, i * 0.0082);
        v.rotation.y = Math.PI / 2;
        v.raycast = () => {};
        g.add(v);
      }
      // 主栅（两条粗银带）
      for (const yy of [-0.006, 0.006]) {
        const bus = new THREE.Mesh(new THREE.PlaneGeometry(0.0030, 0.042), lineMat);
        bus.position.set(0.0023, yy, 0);
        bus.rotation.y = Math.PI / 2;
        bus.raycast = () => {};
        g.add(bus);
      }
    }

    // 边框：只画一圈**细**金属包边（原来用 wireframe 的 Box 会看成一块玻璃罩）
    const frameMat = new THREE.MeshStandardMaterial({ color: cell.frame, roughness: 0.42, metalness: 0.55 });
    for (const [w, h, d, x, y, z] of [
      [0.0040, 0.0020, 0.046, 0.0006, 0.0230, 0],    // 上
      [0.0040, 0.0020, 0.046, 0.0006, -0.0230, 0],   // 下
      [0.0040, 0.046, 0.0020, 0.0006, 0, 0.0230],    // 前
      [0.0040, 0.046, 0.0020, 0.0006, 0, -0.0230],   // 后
    ]) {
      const bar = this._box(w, h, d, frameMat);
      bar.position.set(x, y, z);
      bar.raycast = () => {};
      g.add(bar);
    }

    // ★ 背面两个接线柱：**横向（沿 z）排列、在板靠下的位置**（实机就是这样）
    //   受光面朝光源，这两根从背面伸出接主机。
    const TERM_Y = -0.0190;          // 靠下（板高 0.046，下限约 −0.023）
    const TERM_Z = 0.0120;           // 左右各 ±12 mm
    for (const [zz, col] of [[TERM_Z, 0xd93a26], [-TERM_Z, 0x1a1e21]]) {
      // 柱身
      const post = this._cyl(0.0026, 0.014, this._metal(0xc9d3da, 0.28), 'x', 12);
      post.position.set(-0.0075, TERM_Y, zz);
      g.add(post);
      // 接线环（红 / 黑）
      const nut = this._cyl(0.0040, 0.0034, this._plastic(col, 0.45), 'x', 14);
      nut.position.set(-0.0125, TERM_Y, zz);
      g.add(nut);
      // 螺母端头
      const cap = this._cyl(0.0022, 0.0030, this._metal(0xd8e0e6, 0.26), 'x', 12);
      cap.position.set(-0.0158, TERM_Y, zz);
      g.add(cap);
      // 外露的一小段导线（从柱端直接引出，给引线一个可见的接头）
      const stub = this._cyl(0.0022, 0.026, this._plastic(col, 0.55), 'x', 10);
      stub.position.set(-0.0285, TERM_Y, zz);
      g.add(stub);
    }

    this._pick(g, 'card', { cellKey: key });
    // 拾取体（把整块板做成一个可点面）
    const hit = new THREE.Mesh(
      new THREE.BoxGeometry(0.014, 0.060, 0.060),
      new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })
    );
    hit.position.x = 0.002;
    g.add(hit);
    this._pick(hit, 'card', { cellKey: key });
    return g;
  }

  // ══════════════════════════════════════════ 测试仪主机
  /**
   * 主机：**一台仪器箱，面板上分成 4 个模块区**
   *   左上「电流表」｜右上「电压表」
   *   中左「光强表」｜中右「直流源」
   * 每个区：模块名 + 黑色数码窗 + 蓝色圆钮选量程 + 该模块的红黑端子；直流源另有 0~8 V 大旋钮。
   * （整体仍是 ZKY-SAC-I 那种一台机器，不再拆成 4 只小箱子）
   */
  _buildHost() {
    const g = new THREE.Group();
    g.position.set(HOST.x, TABLE_Y, HOST.z);
    g.rotation.y = -0.08;
    this.scene.add(g);
    this.hostGroup = g;

    const H = HOST.h;
    const body = this._box(HOST.w, H, HOST.d, this._plastic(0xd3dae0, 0.62));
    body.position.y = H / 2;
    g.add(body);
    this._edges(body, 0x8b969e, 0.28);

    // 面板（画布贴图，一次画四个模块区）
    const cv = document.createElement('canvas');
    cv.width = 1200;
    cv.height = Math.round(1200 * (H - 0.006) / (HOST.w - 0.006));
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const panel = new THREE.Mesh(
      new THREE.PlaneGeometry(HOST.w - 0.006, H - 0.006),
      new THREE.MeshBasicMaterial({ map: tex })
    );
    panel.position.set(0, H / 2, HOST.d / 2 + 0.0012);
    g.add(panel);
    this.hostCv = cv;
    this.hostCtx = cv.getContext('2d');
    this.hostTex = tex;

    // 顶部把手槽
    const slot = this._box(HOST.w * 0.30, 0.006, 0.018, this._plastic(0xb9c2c9, 0.6));
    slot.position.set(0, H + 0.001, -HOST.d * 0.28);
    g.add(slot);

    // 面板坐标系：x ∈ [−w/2, w/2]，y ∈ [0, H]
    const W = HOST.w;
    const P = (fx, fy) => [(-W / 2 + fx) , fy];     // fx、fy 都是 0~1 的归一化

    // 四个模块区（左列 x 0~0.5，右列 0.5~1；上排 y 0.52~0.98，下排 0.04~0.50）
    this.zones = {
      cur: { x0: 0.02, x1: 0.49, y0: 0.53, y1: 0.97, label: '电流表', sub: 'AMMETER' },
      volt: { x0: 0.51, x1: 0.98, y0: 0.53, y1: 0.97, label: '电压表', sub: 'VOLTMETER' },
      irr: { x0: 0.02, x1: 0.49, y0: 0.05, y1: 0.49, label: '光强表', sub: 'LIGHT METER' },
      src: { x0: 0.51, x1: 0.98, y0: 0.05, y1: 0.49, label: '直流源', sub: 'DC SOURCE 0~8V' },
    };

    // 量程蓝钮（电流 / 电压 / 光强各一只）
    const mkKnobBtn = (key, fx, fy, act) => {
      const [x, y] = P(fx * W, fy * H);
      const b = this._cyl(0.0046, 0.007, this._plastic(0x2f7fc4, 0.42), 'z', 20);
      b.position.set(x, y, HOST.d / 2 + 0.004);
      g.add(b);
      this._pick(b, 'range', { range: act });
    };
    mkKnobBtn('cur', 0.30, 0.62, 'crange');
    mkKnobBtn('volt', 0.79, 0.62, 'vrange');
    // 光强模块上：量程键 + 测量转换键
    mkKnobBtn('irr', 0.30, 0.14, 'irange');
    // 电压表的「测量转换」（光强 / 电压）小钮
    const mb = this._cyl(0.0046, 0.007, this._plastic(0x2f7fc4, 0.42), 'z', 20);
    mb.position.set(P(0.79 * W, 0.28 * H)[0], 0.28 * H, HOST.d / 2 + 0.004);
    g.add(mb);
    this._pick(mb, 'knob', { knob: 'measure' });

    // 直流源大旋钮（带刻度点）
    const kg = new THREE.Group();
    const [kx, ky] = P(0.637 * W, 0.226 * H);
    kg.position.set(kx, ky, HOST.d / 2 + 0.002);
    g.add(kg);
    const cap = this._cyl(0.0130, 0.013, this._plastic(0x9aa4ab, 0.40), 'z', 24);
    cap.position.z = 0.0085;
    kg.add(cap);
    const mark = new THREE.Mesh(new THREE.PlaneGeometry(0.0018, 0.0075), new THREE.MeshBasicMaterial({ color: 0x2b3238 }));
    mark.position.set(0, 0.0042, 0.0142);
    cap.add(mark);
    const hits = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.024, 10),
      new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
    hits.rotation.x = Math.PI / 2;
    hits.position.z = 0.010;
    kg.add(hits);
    this._pick(hits, 'knob', { knob: 'volt' });
    this.srcKnob = { group: kg, cap, mark };

    // 端子（每个模块一组红黑）
    this.termPos = {};
    const mkTerm = (key, fx, fy) => {
      const [x, y] = P(fx * W, fy * H);
      const parts = [];
      for (const [i, col] of [[0, 0xd93a26], [1, 0x1a1e21]]) {
        const px2 = x + (i - 0.5) * 0.020;
        const t = this._cyl(0.0054, 0.005, this._plastic(col, 0.45), 'z', 18);
        t.position.set(px2, y, HOST.d / 2 + 0.0035);
        g.add(t);
        const nut = this._cyl(0.0030, 0.008, this._metal(0xd0d8de, 0.3), 'z', 14);
        nut.position.set(px2, y, HOST.d / 2 + 0.0075);
        g.add(nut);
        parts.push(t, nut);
      }
      this.termPos[key] = { x, y };
    };
    // 接线柱位置严格对齐面板上画的两个圆圈（面板归一化坐标 × 箱体尺寸）
    // ★ 接线柱的世界坐标要记下来：三维导线的线端就吸附在这里（不穿模、不断头）
    this.termWorld = this.termWorld || {};
    const termAt = (key, fxA, fyA, fxB, fyB) => {
      const xa = P(fxA * W, fyA * H)[0];
      const xb = P(fxB * W, fyB * H)[0];
      const yA = fyA * H;
      const yB = fyB * H;
      const mk = (x, y, col) => {
        const t = this._cyl(0.0062, 0.006, this._plastic(col, 0.45), 'z', 20);
        t.position.set(x, y, HOST.d / 2 + 0.0032);
        g.add(t);
        const nut = this._cyl(0.0034, 0.009, this._metal(0xd0d8de, 0.3), 'z', 14);
        nut.position.set(x, y, HOST.d / 2 + 0.0078);
        g.add(nut);
        return new THREE.Vector3(x, y, HOST.d / 2 + 0.0124);   // 螺母端面
      };
      // 世界坐标 = 箱体位置 + 局部（箱体只绕 y 少量偏转，这里用 matrixWorld 精确换算）
      g.updateWorldMatrix(true, false);   // ★ 必须带上父级（场景）的变换，否则世界坐标差一个箱体位移
      const pa = mk(xa, yA, 0xd93a26).clone().applyMatrix4(g.matrixWorld);
      const pb = mk(xb, yB, 0x1a1e21).clone().applyMatrix4(g.matrixWorld);
      this.termWorld[key] = { pos: pa, neg: pb };
    };
    const Z = this.zones;
    const tz = (z, fx = 0.80) => z.x0 + (z.x1 - z.x0) * fx;
    termAt('cur', tz(Z.cur), Z.cur.y0 + (Z.cur.y1 - Z.cur.y0) * 0.62, tz(Z.cur), Z.cur.y0 + (Z.cur.y1 - Z.cur.y0) * 0.28);
    termAt('volt', tz(Z.volt), Z.volt.y0 + (Z.volt.y1 - Z.volt.y0) * 0.62, tz(Z.volt), Z.volt.y0 + (Z.volt.y1 - Z.volt.y0) * 0.28);
    termAt('irr', tz(Z.irr), Z.irr.y0 + (Z.irr.y1 - Z.irr.y0) * 0.62, tz(Z.irr), Z.irr.y0 + (Z.irr.y1 - Z.irr.y0) * 0.28);
    termAt('src', Z.src.x0 + (Z.src.x1 - Z.src.x0) * 0.32, Z.src.y0 + (Z.src.y1 - Z.src.y0) * 0.34,
      Z.src.x0 + (Z.src.x1 - Z.src.x0) * 0.32, Z.src.y0 + (Z.src.y1 - Z.src.y0) * 0.14);

    this.knobs = [];
  }

  /** 主机面板：四个模块区 + 数码窗 + 丝印 */
  _paintHost(st) {
    const c = this.hostCtx;
    const W = this.hostCv.width;
    const H = this.hostCv.height;
    const px = (fx) => fx * W;
    const py = (fy) => (1 - fy) * H;      // fy: 0 底部 → 1 顶部
    const U = (k) => Math.round(W * k);

    c.fillStyle = '#e9ecef';
    c.fillRect(0, 0, W, H);
    c.strokeStyle = '#c9ced3';
    c.lineWidth = 4;
    c.strokeRect(2, 2, W - 4, H - 4);

    // 模块分隔线
    c.strokeStyle = '#b9c2c9';
    c.lineWidth = 3;
    c.setLineDash([10, 8]);
    for (const z of Object.values(this.zones)) {
      c.strokeRect(px(z.x0), py(z.y1), px(z.x1 - z.x0), py(z.y0) - py(z.y1));
    }
    c.setLineDash([]);

    const text = (s2, fx, fy, size, color = '#1a1a1a', align = 'left', bold = false) => {
      c.font = `${bold ? 700 : 500} ${size}px "Microsoft YaHei", sans-serif`;
      c.fillStyle = color;
      c.textAlign = align;
      c.textBaseline = 'middle';
      c.fillText(s2, px(fx), py(fy));
    };

    /**
     * 三块表统一版式：左边一个不大的数码窗，右边两个接线柱（+ / −）。
     *   z      ：模块区（归一化 0~1）
     *   win    ：{text, over}
     *   unit   ：单位
     *   range  ：量程文字
     */
    const meterModule = (z, title, sub, win, unit, range, termLabel) => {
      const zx0 = px(z.x0), zx1 = px(z.x1);
      const zw = zx1 - zx0;
      const zy0 = py(z.y1), zy1 = py(z.y0);       // 顶边、底边
      const zh = zy1 - zy0;

      // 标题（左上）
      text(title, z.x0 + 0.030, z.y1 - 0.055, U(0.030), '#1a1a1a', 'left', true);
      text(sub, z.x0 + 0.030, z.y1 - 0.108, U(0.015), '#8a939a');

      // 数码窗：只占左侧约 52% 宽、约 40% 高，**不铺满**
      const wx = zx0 + zw * 0.07;
      const ww = zw * 0.50;
      const wh = zh * 0.34;
      const wy = zy0 + zh * 0.34;                 // 顶边
      c.strokeStyle = '#a9c6d8';
      c.lineWidth = 4;
      c.strokeRect(wx - 3, wy - 3, ww + 6, wh + 6);
      c.fillStyle = '#20262a';
      c.fillRect(wx, wy, ww, wh);
      // ★ 按窗口宽度与位数自适应：先把字宽压到不超过窗口 92%
      const txtLen = Math.max(5, String(win.text).length);
      const byW = (ww * 0.92) / (txtLen * 0.62);
      const fs = Math.round(Math.min(wh * 0.62, byW));
      c.font = `600 ${fs}px ui-monospace, Consolas, monospace`;
      c.textAlign = 'right';
      c.textBaseline = 'middle';
      c.fillStyle = win.over ? '#ff6a4d' : '#c8402e';
      c.fillText(win.text, wx + ww - ww * 0.05, wy + wh * 0.54);
      // 量程（窗上沿之上）
      const fyRange = 1 - (wy - 0.02 * H) / H;
      text('量程 ' + range, z.x0 + 0.030, fyRange, U(0.016), '#5d6a73');
      // 单位（窗下沿之下）
      const fyUnit = 1 - (wy + wh + 0.045 * H) / H;
      text(unit, z.x0 + 0.030, fyUnit, U(0.018), '#4c5b66');

      // 接线柱（右侧，两个）：红 + / 黑 −
      const tx = zx0 + zw * 0.80;
      const ty0 = zy0 + zh * 0.62;
      const ty1 = zy0 + zh * 0.28;
      const R = zw * 0.055;
      for (const [cy, col, sign] of [[ty0, '#c0271c', '+'], [ty1, '#20242a', '−']]) {
        c.beginPath();
        c.arc(tx, cy, R, 0, Math.PI * 2);
        c.fillStyle = col;
        c.fill();
        c.strokeStyle = '#5d666d';
        c.lineWidth = 2;
        c.stroke();
        c.beginPath();
        c.arc(tx, cy, R * 0.42, 0, Math.PI * 2);
        c.fillStyle = '#1c2024';
        c.fill();
        text(sign, tx / W, 1 - (cy - R * 1.75) / H, U(0.016), '#333', 'center', true);
      }
      // 接线柱下方标注
      text(termLabel, (tx / W), z.y1 - 0.108, U(0.014), '#4c5b66', 'center');
    };

    // 三个区：左上 / 右上 / 左下
    meterModule(this.zones.cur, '电流表', 'AMMETER', st.curShow, 'mA',
      st.crIdx === 0 ? '200mA' : '2mA', '电流输入');
    meterModule(this.zones.volt, '电压表', 'VOLTMETER', st.volShow,
      st.mode === 'irr' ? 'W/m²' : 'V',
      st.mode === 'irr' ? (st.irIdx === 0 ? '2000' : '200') : (st.vrIdx === 0 ? '20V' : '2V'),
      st.mode === 'irr' ? '光强输入' : '电压输入');
    meterModule(this.zones.irr, '光强表', 'LIGHT METER', st.irrShow, 'W/m²',
      st.irIdx === 0 ? '2000' : '200', '光强输入');

    // ── 直流源（右下）：**一个电压调节旋钮 + 两个接线柱，没有数字窗**
    {
      const z = this.zones.src;
      text('直流源', z.x0 + 0.022, z.y1 - 0.055, U(0.030), '#1a1a1a', 'left', true);
      text('DC SOURCE 0~8V', z.x0 + 0.022, z.y1 - 0.108, U(0.015), '#8a939a');
      // 旋钮刻度圈 + 标注
      const kx = px(z.x0 + (z.x1 - z.x0) * 0.27), ky = py(z.y0 + 0.40);
      const kr = px(z.x1 - z.x0) * 0.20;
      c.strokeStyle = '#b6bfc6';
      c.lineWidth = 2;
      c.beginPath(); c.arc(kx, ky, kr, 0, Math.PI * 2); c.stroke();
      for (let i = 0; i <= 10; i++) {
        const a = Math.PI * (1.18 - (i / 10) * 0.86);
        const r1 = kr * 1.02, r2 = kr * 1.18;
        c.beginPath();
        c.moveTo(kx + Math.cos(a) * r1, ky - Math.sin(a) * r1);
        c.lineTo(kx + Math.cos(a) * r2, ky - Math.sin(a) * r2);
        c.strokeStyle = '#5d6a73'; c.lineWidth = 2; c.stroke();
      }
      text('电压调节', z.x0 + (z.x1 - z.x0) * 0.27, z.y0 + 0.048, U(0.017), '#3f4d58', 'center');
      text('0V', z.x0 + (z.x1 - z.x0) * 0.07, z.y0 + 0.030, U(0.014), '#5d6a73', 'center');
      text('8V', z.x0 + (z.x1 - z.x0) * 0.47, z.y0 + 0.030, U(0.014), '#5d6a73', 'center');
      // 接线柱
      const tx = px(z.x0 + 0.32);
      const R = px(z.x1 - z.x0) * 0.055;
      for (const [cy, col, sign] of [[py(z.y0 + 0.34), '#c0271c', '+'], [py(z.y0 + 0.14), '#20242a', '−']]) {
        c.beginPath(); c.arc(tx, cy, R, 0, Math.PI * 2); c.fillStyle = col; c.fill();
        c.strokeStyle = '#5d666d'; c.lineWidth = 2; c.stroke();
        c.beginPath(); c.arc(tx, cy, R * 0.42, 0, Math.PI * 2); c.fillStyle = '#1c2024'; c.fill();
        text(sign, tx / W, 1 - (cy - R * 1.75) / H, U(0.016), '#333', 'center', true);
      }
      text('电压源输出', z.x0 + 0.32, z.y0 + 0.052, U(0.014), '#4c5b66', 'center');
    }

    this.hostTex.needsUpdate = true;
  }

  /**
   * 可变负载：**4 个旋钮的电阻箱**（实物就是这样：千位 / 百位 / 十位 / 个位各一个旋钮）
   * 每个旋钮 0~9，总阻值 = 1000·a + 100·b + 10·c + d，量程 0~9999 Ω。
   * 面板上印一行 4 位数字显示当前值。
   */
  _buildRbox() {
    const g = new THREE.Group();
    g.position.set(RBOX.x, TABLE_Y, RBOX.z);
    g.rotation.y = -0.14;
    this.scene.add(g);
    this.rboxGroup = g;

    const body = this._box(RBOX.w, RBOX.h, RBOX.d, this._plastic(0x6d7b88, 0.55));
    body.position.y = RBOX.h / 2;
    g.add(body);
    this._edges(body, 0x39444c, 0.3);

    const top = this._box(RBOX.w - 0.010, 0.006, RBOX.d - 0.010, this._plastic(0xc9d2d9, 0.6));
    top.position.y = RBOX.h + 0.002;
    g.add(top);

    // ★ 顶面丝印：只写每只旋钮的倍率（×1 / ×10 / ×100 / ×1000 Ω），**不做数字窗口**
    const cv = document.createElement('canvas');
    cv.width = 768;
    cv.height = 200;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const face = new THREE.Mesh(
      new THREE.PlaneGeometry(RBOX.w - 0.012, 0.034),
      new THREE.MeshBasicMaterial({ map: tex })
    );
    face.rotation.x = -Math.PI / 2;
    face.position.set(0, RBOX.h + 0.0054, RBOX.d / 2 - 0.023);
    g.add(face);
    this.rboxCv = cv;
    this.rboxCtx = cv.getContext('2d');
    this.rboxTex = tex;
    // ★ 必须等 rboxTex 赋好再画（_paintRbox 末尾要用 rboxTex.needsUpdate）
    this._paintRbox();

    // 4 只旋钮：从左到右 ×1 / ×10 / ×100 / ×1000
    this.rDials = [];
    const names = ['o', 't', 'h', 'k'];       // ×1 ×10 ×100 ×1000
    const labels = ['×1', '×10', '×100', '×1000'];
    for (let i = 0; i < 4; i++) {
      const x = -0.051 + i * 0.034;
      const kg = new THREE.Group();
      kg.position.set(x, RBOX.h + 0.006, -0.004);
      g.add(kg);
      const cap = this._cyl(0.0120, 0.012, this._plastic(0x2f3840, 0.42), 'y', 22);
      cap.position.y = 0.006;
      kg.add(cap);
      // 指针
      const mark = new THREE.Mesh(
        new THREE.PlaneGeometry(0.0022, 0.0086),
        new THREE.MeshBasicMaterial({ color: 0xdfe7ee })
      );
      mark.rotation.x = -Math.PI / 2;
      mark.position.set(0, 0.0124, 0.0050);
      cap.add(mark);
      // 0~9 刻度小点
      for (let d2 = 0; d2 < 10; d2++) {
        const a2 = (d2 / 10) * Math.PI * 2 - Math.PI / 2;
        const dot = new THREE.Mesh(new THREE.CircleGeometry(0.0011, 6),
          new THREE.MeshBasicMaterial({ color: 0x55606a }));
        dot.rotation.x = -Math.PI / 2;
        dot.position.set(x + Math.cos(a2) * 0.0160, RBOX.h + 0.0052, -0.004 + Math.sin(a2) * 0.0160);
        dot.raycast = () => {};
        g.add(dot);
      }
      const hits = new THREE.Mesh(
        new THREE.CylinderGeometry(0.017, 0.017, 0.026, 10),
        new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })
      );
      hits.position.y = 0.008;
      kg.add(hits);
      this._pick(hits, 'rdial', { dial: names[i] });
      this.rDials.push({ name: names[i], label: labels[i], group: kg, cap });
    }

    // 接线柱（两只，在电阻箱前侧）
    for (const [i, col] of [[0, 0xd93a26], [1, 0x1a1e21]]) {
      const t = this._cyl(0.0046, 0.010, this._plastic(col, 0.45), 'y', 16);
      t.position.set(-0.062 + i * 0.124, RBOX.h + 0.010, RBOX.d / 2 - 0.010);
      g.add(t);
    }
  }

  /** 电阻箱顶面丝印：四只旋钮的倍率（没有数字窗口） */
  _paintRbox() {
    const c = this.rboxCtx;
    const W = this.rboxCv.width;
    const H = this.rboxCv.height;
    c.fillStyle = '#dfe5ea';
    c.fillRect(0, 0, W, H);

    // 左上角标题
    c.fillStyle = '#2c363f';
    c.font = `700 ${Math.round(H * 0.20)}px "Microsoft YaHei", sans-serif`;
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    c.fillText('电阻箱  Ω', W * 0.025, H * 0.16);

    // 四个倍率，与旋钮 x 对齐（旋钮 x = −0.051 + i·0.034，箱宽 0.14 → 归一化 0.5 + x/0.14）
    const labels = ['×1', '×10', '×100', '×1000'];
    c.textAlign = 'center';
    c.fillStyle = '#1f2830';
    for (let i = 0; i < 4; i++) {
      const nx = 0.5 + (-0.051 + i * 0.034) / RBOX.w;
      c.font = `600 ${Math.round(H * 0.19)}px "Segoe UI", sans-serif`;
      c.fillText(labels[i], W * nx, H * 0.62);
    }
    this.rboxTex.needsUpdate = true;
  }

  // ══════════════════════════════════════════ 导线（几条贝塞尔曲线，纯装饰）
  /**
   * 三维导线 —— **按接线图真实走线**（不再是一堆装饰曲线）
   *
   *   01 暗伏安：直流源(+) → 50 Ω → 电池板(+) ；电池板(−) → 电流表 → 直流源(−)；
   *             电压表并到电池板两端。
   *   03 输出特性：电池板 → 电流表 → 电阻箱 → 回电池板；电压表并到电阻箱两端。
   *
   * ★ 线端必须落在接线柱的**螺母端面**上（txyz 里存的就是那个点），
   *   中间的控制点走"出柱 → 抬离 → 沿台面绕开导轨 → 落到对端"，避免穿过导轨/立柱/箱体。
   * ★ 每条线一根 Tube，几何在 _updateCables() 里按当前板位置重建。
   */
  _buildCables() {
    this.cableList = [];
    const add = (key, color) => {
      const mesh = new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.LineCurve3(new THREE.Vector3(), new THREE.Vector3(0, 0, 0.01)), 8, 0.0030, 7, false),
        new THREE.MeshStandardMaterial({ color, roughness: 0.60, metalness: 0.06 })
      );
      mesh.raycast = () => {};
      this.scene.add(mesh);
      this.cableList.push({ key, mesh });
    };
    // 暗伏安：4 根
    add('d1', 0xd93a26);   // 电源(+) → 电阻(50 Ω) → 电池板(+)
    add('d2', 0x1a1e21);   // 电池板(−) → 电流表 → 电源(−)
    add('d3', 0x2f7fc4);   // 电压表(+) → 电池板(+)
    add('d4', 0x2f7fc4);   // 电压表(−) → 电池板(−)
    // 输出特性：4 根
    add('o1', 0xd93a26);   // 电池板(+) → 电流表
    add('o2', 0xd93a26);   // 电流表 → 电阻箱
    add('o3', 0x1a1e21);   // 电阻箱 → 电池板(−)
    add('o4', 0x2f7fc4);   // 电压表并到电阻箱两端
  }

  /**
   * 三维走线：按当前子实验的接线图，把 4 根线画出来。
   *   端点 = 接线柱螺母端面（termWorld）或电池板背面接线柱；
   *   中间用「出柱 → 抬高 → 沿台面绕开导轨 → 抬高 → 入柱」的控制点，保证不穿过导轨与装置。
   */
  _updateCables() {
    if (!this.cableList || !this.termWorld) return;
    const st = this._st || {};
    const on = st.wireOn || {};
    const dark = (st.exp || 'dark') === 'dark';

    // 电池板背面两个接线柱的世界坐标（卡局部 → 世界）
    const card = this.cards[st.cell] || this.cards.mono;
    card.updateWorldMatrix(true, false);
    const sc = card.scale.x;
    const termRed = new THREE.Vector3(-0.0220 * sc, -0.0190 * sc, -0.0120 * sc);
    const termBlk = new THREE.Vector3(-0.0220 * sc, -0.0190 * sc, 0.0120 * sc);
    card.localToWorld(termRed);
    card.localToWorld(termBlk);

    // 电阻箱的接线柱
    const rbox = this.rboxGroup;
    let rRed = null; let rBlk = null;
    if (rbox) {
      rbox.updateMatrixWorld(true);
      rRed = new THREE.Vector3(-0.062, RBOX.h + 0.014, RBOX.d / 2 - 0.010).applyMatrix4(rbox.matrixWorld);
      rBlk = new THREE.Vector3(0.062, RBOX.h + 0.014, RBOX.d / 2 - 0.010).applyMatrix4(rbox.matrixWorld);
    }

    const T = this.termWorld;
    if (!T.cur || !T.src || !T.volt) return;

    /** 出柱/入柱的引导点：沿柱子法线方向（+z 朝机外）先离柱一点，再抬高 */
    // ★ 线从柱子里出来先"向前"再"向下"，不要向上（向上会压过面板挡读数）
    const off = (p, dz = 0.018, dy = -0.008) => new THREE.Vector3(p.x, p.y + dy, p.z + dz);
    // 出柱后的第二点：几乎垂直落到台面上方，避免拉起弧线扫过面板
    const drop = (p, dz = 0.030) => new THREE.Vector3(p.x, TABLE_Y + 0.032, p.z + dz);
    /** 台面上方的一个过渡点 */
    const mid = (x, z, y = TABLE_Y + 0.035) => new THREE.Vector3(x, y, z);

    const setCable = (key, pts, visible) => {
      const c = this.cableList.find((c2) => c2.key === key);
      if (!c) return;
      c.mesh.visible = !!visible;
      if (!visible) return;
      // ★ 两端各沿"线外方向"补 6 mm，保证管头压进接线柱里（不出现断头）
      const p0 = pts[0];
      const p1 = pts[1] || p0;
      const d0 = p0.clone().sub(p1).normalize().multiplyScalar(0.006);
      const pn = pts[pts.length - 1];
      const pm = pts[pts.length - 2] || pn;
      const dn = pn.clone().sub(pm).normalize().multiplyScalar(0.006);
      const all = [p0.clone().add(d0), ...pts, pn.clone().add(dn)];
      const curve = this._roundedPath(all, 0.030);
      c.mesh.geometry.dispose();
      c.mesh.geometry = new THREE.TubeGeometry(curve, 56, 0.0030, 7, false);
    };

    if (dark) {
      // ① 直流源(+) → 50 Ω → 电池板(+)  （50 Ω 用一根短套管表示在线的中段）
      setCable('d1', [
        T.src.pos, off(T.src.pos), drop(T.src.pos), mid(T.src.pos.x - 0.02, T.src.pos.z + 0.06, TABLE_Y + 0.030),
        mid(-0.10, -0.06, TABLE_Y + 0.050), mid(-0.14, 0.02, TABLE_Y + 0.045),
        off(termRed, 0.030, -0.014), termRed,
      ], on.dark1 !== false);
      // ② 电池板(−) → 电流表 → 直流源(−)
      setCable('d2', [
        termBlk, off(termBlk, 0.030, -0.012), drop(termBlk, 0.045),
        mid(-0.09, 0.175, TABLE_Y + 0.024), mid(0.09, 0.215, TABLE_Y + 0.022),
        mid(T.cur.pos.x, T.cur.pos.z + 0.060, TABLE_Y + 0.030), drop(T.cur.pos), off(T.cur.pos),
        T.cur.pos,
      ], on.dark2 !== false);
      // ③④ 电压表并到电池板两端
      // ★ 电压表两根线：从电池板左右两侧分别绕，避免在板前交叉
      setCable('d3', [
        T.volt.pos, off(T.volt.pos, 0.042, -0.026), drop(T.volt.pos, 0.050),
        mid(T.volt.pos.x - 0.01, 0.115, TABLE_Y + 0.052),
        mid(-0.115, 0.085, TABLE_Y + 0.048),
        mid(-0.165, 0.045, TABLE_Y + 0.040),
        off(termRed, 0.030, -0.014), termRed,
      ], on.dark3 !== false);
      setCable('d4', [
        T.volt.neg, off(T.volt.neg, 0.042, -0.028), drop(T.volt.neg, 0.052),
        mid(T.volt.neg.x - 0.02, 0.105, TABLE_Y + 0.058),
        mid(-0.135, 0.100, TABLE_Y + 0.052),
        mid(-0.170, 0.075, TABLE_Y + 0.042),
        off(termBlk, 0.030, -0.014), termBlk,
      ], on.dark4 !== false);
      // 输出特性的 4 根不显示
      for (const k of ['o1', 'o2', 'o3', 'o4']) setCable(k, [], false);
    } else {
      // 03 输出特性：电池板 → 电流表 → 电阻箱 → 回电池板；电压表并到电阻箱两端
      setCable('d1', [], false); setCable('d2', [], false);
      setCable('d3', [], false); setCable('d4', [], false);
      setCable('o1', [
        termRed, off(termRed),
        mid(-0.10, 0.10, TABLE_Y + 0.030), mid(T.cur.pos.x - 0.02, T.cur.pos.z + 0.07, TABLE_Y + 0.042),
        off(T.cur.pos), T.cur.pos,
      ], on.out1 !== false);
      setCable('o2', rRed ? [
        T.cur.neg, off(T.cur.neg),
        mid(T.cur.neg.x + 0.05, T.cur.neg.z + 0.08, TABLE_Y + 0.040),
        mid(rRed.x - 0.02, rRed.z + 0.02, TABLE_Y + 0.045), rRed,
      ] : [], on.out2 !== false && !!rRed);
      setCable('o3', rBlk ? [
        rBlk, mid(rBlk.x + 0.02, rBlk.z + 0.01, TABLE_Y + 0.045),
        mid(-0.06, 0.14, TABLE_Y + 0.030), off(termBlk), termBlk,
      ] : [], on.out3 !== false && !!rBlk);
      setCable('o4', (rRed && rBlk) ? [
        T.volt.pos, off(T.volt.pos),
        mid(T.volt.pos.x - 0.02, T.volt.pos.z + 0.06, TABLE_Y + 0.060),
        mid(rRed.x, rRed.z + 0.03, TABLE_Y + 0.050), rRed,
      ] : [], on.out4 !== false && !!rRed);
    }
  }

  /**
   * 折线 + 圆角（每个拐点切掉一段、用二次贝塞尔过渡）
   * ★ 直接用 CatmullRom 会让线在拐点"外鼓"，贴着面板/装置扫过去；
   *   直接用直线段又太硬。这里取中点折角，既贴路线又自然。
   */
  _roundedPath(pts, r = 0.03) {
    const path = new THREE.CurvePath();
    if (pts.length < 2) return path;
    path.add(new THREE.LineCurve3(pts[0], pts[1]));
    for (let i = 1; i < pts.length - 1; i++) {
      const a = pts[i - 1]; const b = pts[i]; const c = pts[i + 1];
      const v1 = b.clone().sub(a); const v2 = c.clone().sub(b);
      const l1 = v1.length(); const l2 = v2.length();
      if (l1 < 1e-6 || l2 < 1e-6) continue;
      const rr = Math.min(r, l1 * 0.45, l2 * 0.45);
      const p1 = b.clone().sub(v1.clone().normalize().multiplyScalar(rr));
      const p2 = b.clone().add(v2.clone().normalize().multiplyScalar(rr));
      path.add(new THREE.LineCurve3(path.curves.length ? path.curves[path.curves.length - 1].v2 : p1, p1));
      path.add(new THREE.QuadraticBezierCurve3(p1, b, p2));
    }
    const last = pts[pts.length - 1];
    path.add(new THREE.LineCurve3(path.curves[path.curves.length - 1].v2, last));
    return path;
  }

  /* ══════════════════════════════════════════ 面板绘制 */

  /**
   * 面板绘制（按实机照片：ZKY-SAC-I）
   *   上区「电流表」：黑底数码窗 + 电流量程（200 mA / 2 mA 两个红点）+ 电流输入 ±
   *   下区「电压/光强表」：数码窗 + 电压量程（20 V / 2 V）+ 测量转换（光强/电压两灯 + 蓝按钮）
   *   下方：光强量程（200 W/m² / 2000 W/m²）旋钮 + 电压调节（0~8 V）旋钮
   *   右缘：电压输入 ± / 光强输入 ± / 电压源输出 ±
   *   ★ 实机是浅灰面板、黑色数码窗、蓝色小圆按钮、灰色大旋钮；不用红色数字（那是老版主机）
   */
  _paintPanel(st) {
    const c = this.panelCtx;
    const W = this.panelCv.width;
    const H = this.panelCv.height;
    const px = (x) => (0.5 + x / HOST.w) * W;
    const py = (y) => (1 - y / HOST.h) * H;
    const L = (x0, y0, x1, y1) => [(x1 - x0) / HOST.w * W, (y1 - y0) / HOST.h * H];
    const FONT = '"Segoe UI", "Microsoft YaHei", sans-serif';
    const MONO = 'ui-monospace, Consolas, monospace';

    // 面板底色：浅灰，两组各有一圈细描边（实机就是这样分的两栏）
    c.fillStyle = '#eceef0';
    c.fillRect(0, 0, W, H);
    c.strokeStyle = '#c9ced3';
    c.lineWidth = 2;
    c.strokeRect(1, 1, W - 2, H - 2);

    const band = (y0, y1) => {
      c.strokeStyle = '#d5dade';
      c.lineWidth = 2;
      const [bw, bh] = L(-0.148, y0, 0.148, y1);
      c.strokeRect(px(-0.148), py(y1), bw, bh);
    };
    band(0.212, 0.258);   // 电流表栏
    band(0.004, 0.196);   // 电压/光强表栏

    // ── 数码窗
    // ★ 窗口用"左上角 + 宽高"直接算，别用 py(底边)−H 那种写法（会把字画到窗口外面）
    const ledBox = (x0, yTop, w, h, value) => {
      const [Wp, Hp] = L(x0, yTop - h, x0 + w, yTop);   // 高度换算
      const X = px(x0);
      const Y = py(yTop);                                // 顶边的 y 像素
      const HH = Hp;
      // 淡蓝外框
      c.strokeStyle = '#a9c6d8';
      c.lineWidth = 3;
      c.strokeRect(X - 3, Y - 3, Wp + 6, HH + 6);
      // 黑色数码窗
      c.fillStyle = '#20262a';
      c.fillRect(X, Y, Wp, HH);
      const cy = Y + HH * 0.54;
      c.font = `600 ${Math.round(HH * 0.72)}px ${MONO}`;
      c.textAlign = 'right';
      c.textBaseline = 'middle';
      // 未点亮的段影
      c.fillStyle = 'rgba(255,255,255,0.05)';
      c.fillText('8888.8', X + Wp - Wp * 0.04, cy);
      // 读数
      c.fillStyle = value.over ? '#ff6a4d' : '#c8402e';
      c.fillText(value.text, X + Wp - Wp * 0.04, cy);
    };
    ledBox(-0.142, 0.252, 0.132, 0.030, st.curShow);
    ledBox(-0.142, 0.132, 0.132, 0.030, st.volShow);

    // ── 标题文字（黑体，实机是宋体感更正式）
    const txt = (s2, x, y, size, color = '#222', align = 'left', bold = false) => {
      c.font = `${bold ? 700 : 500} ${size}px ${FONT}`;
      c.fillStyle = color;
      c.textAlign = align;
      c.textBaseline = 'middle';
      c.fillText(s2, x, y);
    };
    txt('电  流  表', px(-0.076), py(0.242), 19, '#1a1a1a', 'center', true);
    txt('电 压 / 光 强 表', px(-0.060), py(0.194), 19, '#1a1a1a', 'center', true);

    // ── 量程 / 转换（蓝色小圆钮 + 红点指示）
    const blueBtn = (x, y, r = 0.0055) => {
      c.beginPath();
      c.arc(px(x), py(y), (r / HOST.w) * W, 0, Math.PI * 2);
      c.fillStyle = '#2f7fc4';
      c.fill();
      c.strokeStyle = '#1d5b93';
      c.lineWidth = 2;
      c.stroke();
    };
    const redDot = (x, y, on) => {
      c.beginPath();
      c.arc(px(x), py(y), (0.0022 / HOST.w) * W, 0, Math.PI * 2);
      c.fillStyle = on ? '#c8342a' : '#8e979d';
      c.fill();
    };

    // 电流量程（标题在上，蓝钮 + 数值在下）
    txt('电流量程', px(0.030), py(0.250), 12, '#333', 'center');
    blueBtn(0.014, 0.236);
    txt(st.crIdx === 0 ? '200mA' : '2mA', px(0.046), py(0.236), 12, '#333');
    // 电压量程
    txt('电压量程', px(0.030), py(0.178), 12, '#333', 'center');
    blueBtn(0.014, 0.164);
    txt(st.vrIdx === 0 ? '20V' : '2V', px(0.046), py(0.164), 12, '#333');
    // 测量转换：两个指示灯在上、蓝钮在下
    txt('测量转换', px(0.030), py(0.146), 12, '#333', 'center');
    redDot(-0.020, 0.136, st.mode === 'irr');
    txt('光强测量', px(-0.010), py(0.136), 10.5, '#444');
    redDot(0.030, 0.136, st.mode === 'volt');
    txt('电压测量', px(0.040), py(0.136), 10.5, '#444');
    blueBtn(0.006, 0.122);

    // ── 两个大旋钮的刻度盘与丝印
    txt('光强量程', px(-0.088), py(0.052), 13, '#333', 'center');
    txt('200W/m²', px(-0.124), py(0.030), 10.5, '#444', 'center');
    txt('2000W/m²', px(-0.052), py(0.030), 10.5, '#444', 'center');
    txt('电压调节', px(0.004), py(0.052), 13, '#333', 'center');
    txt('0V', px(-0.034), py(0.036), 10.5, '#444', 'center');
    txt('8V', px(0.042), py(0.036), 10.5, '#444', 'center');
    // 刻度点（电压调节是一圈点）
    for (let i = 0; i <= 12; i++) {
      const a = Math.PI * (1.15 - (i / 12) * 0.95);
      c.beginPath();
      c.arc(px(0.004) + Math.cos(a) * (0.026 / HOST.w) * W, py(0.014) - Math.sin(a) * (0.026 / HOST.h) * H, 2.2, 0, Math.PI * 2);
      c.fillStyle = '#2a2a2a';
      c.fill();
    }

    // ── 端子区（右缘三组 + 电流输入）
    const term = (label, y, colTop, colBot) => {
      txt(label, px(0.098), py(y + 0.020), 11, '#333', 'center');
      for (const [dx, col] of [[-0.012, colTop], [0.012, colBot]]) {
        c.beginPath();
        c.arc(px(0.098 + dx), py(y), (0.0090 / HOST.w) * W, 0, Math.PI * 2);
        c.fillStyle = col;
        c.fill();
        c.strokeStyle = '#6d757a';
        c.lineWidth = 1.5;
        c.stroke();
        c.beginPath();
        c.arc(px(0.098 + dx), py(y), (0.0042 / HOST.w) * W, 0, Math.PI * 2);
        c.fillStyle = '#2b2f33';
        c.fill();
      }
      txt('+', px(0.086), py(y + 0.010), 11, '#222', 'center');
      txt('−', px(0.110), py(y + 0.010), 11, '#222', 'center');
    };
    term('电流输入', 0.244, '#c0271c', '#20242a');
    term('电压输入', 0.170, '#c0271c', '#20242a');
    term('光强输入', 0.126, '#c0271c', '#20242a');
    term('电压源输出', 0.036, '#c0271c', '#20242a');

    // 单位
    txt(st.curUnit || 'mA', px(-0.128), py(0.222), 11, '#666');
    txt(st.volUnit, px(-0.128), py(0.102), 11, '#666');

    this.panelTex.needsUpdate = true;
  }

  /* ══════════════════════════════════════════ 状态渲染 */

  render(st) {
    this._st = st;

    // 灯：**随预热进度逐渐变亮**（实测 5 min 才稳，这里加速到 25 s）
    //   0 → 灭；0~1 → 由暗红到亮黄白；1 → 稳定
    const lit = !!st.lampOn;
    const wp = lit ? Math.max(0, Math.min(1, st.lampP ?? 1)) : 0;
    this.bulbMat.emissiveIntensity = lit ? 0.20 + 1.5 * wp : 0.0;
    // 颜色：暗红 → 暖黄 → 白
    const c = new THREE.Color(0x8e8a80);
    if (lit) c.setRGB(1.0, 0.42 + 0.56 * wp, 0.18 + 0.74 * wp);
    this.bulbMat.color.copy(c);
    this.coneMat.opacity = lit ? 0.012 + 0.045 * wp : 0;
    this.lampLight.intensity = lit ? 0.06 + 0.52 * wp : 0;

    // 遮光罩：扣上时"从上往下落"（hoodT 0→1 平滑插值），取下时抬回去
    if (this.hood) {
      const target = st.hooded ? 1 : 0;
      this._hoodT = this._hoodT == null ? target : this._hoodT + (target - this._hoodT) * 0.32;
      // 收得足够干净（否则会留一截挂在板上，看着像"还有一层壳"）
      if (Math.abs(this._hoodT - target) < 0.004) this._hoodT = target;
      const t = this._hoodT;
      // ★ 取下后**立即**隐藏（实机上是把罩子拿到一边），不留半透明的"第二层壳"
      this.hood.visible = t > 0.5;
      // 从板上方 6 cm 落到位
      this.hood.position.y = (1 - t) * 0.085;
      // 落下过程中略微张开（更自然）
      this.hood.scale.setScalar(1 + (1 - t) * 0.06);
    }

    // 三种电池板：只显示当前那块
    // ★ 扣上遮光罩时**整块电池片一起隐藏**：罩子背面是敞开的，
    //   不隐藏的话会从背面的框洞里看到里面的蓝色片，看着像"罩子没盖住"。
    for (const k of Object.keys(this.cards)) {
      this.cards[k].visible = (k === st.cell) && !st.hooded;
    }

    // 滑动支架位置：距离 → x
    if (this.carriage) {
      const d = st.dist ?? 30;
      this.carriage.position.x = RAIL_ZERO + d / 100;
    }

    // 旋钮：按状态转角
    const ang = {
      measure: st.mode === 'irr' ? -0.9 : 0.9,
      volt: (st.Vsrc / INSTR.VsrcMax) * Math.PI * 1.5 - Math.PI * 0.75,
      irange: st.irIdx === 1 ? -0.9 : 0.9,
    };
    for (const k of this.knobs) {
      const a = ang[k.label] ?? 0;
      k.cap.rotation.z = a;      // 整组只绕局部 z（圆柱已朝 z，刻线是子节点才跟着转）
    }

    // 电阻箱：4 只旋钮各转各自的数位（×1 ×10 ×100 ×1000）
    if (this.rDials) {
      const R = Math.max(0, Math.min(9999, Math.round(st.Rbox ?? 10)));
      const digits = { o: R % 10, t: Math.floor(R / 10) % 10, h: Math.floor(R / 100) % 10, k: Math.floor(R / 1000) };
      for (const d of this.rDials) d.cap.rotation.y = -(digits[d.name] / 10) * Math.PI * 2;
      this._lastR = R;
    }

    this._paintHost(st);
    this._st = st;
    this._updateCables();
  }

  /* ══════════════════════════════════════════ 视图 */

  setView(name, instant = false) {
    const v = VIEWS[name] || VIEWS.iso;
    this.viewName = v === VIEWS.iso ? 'iso' : name;
    if (instant) {
      this.camera.position.fromArray(v.p);
      this.controls.target.fromArray(v.t);
      this.controls.update();
      return;
    }
    this.camAnim = {
      t: 0,
      dur: 0.75,
      p0: this.camera.position.clone(),
      t0: this.controls.target.clone(),
      p1: new THREE.Vector3().fromArray(v.p),
      t1: new THREE.Vector3().fromArray(v.t),
    };
  }

  _stepCam(dt) {
    const a = this.camAnim;
    if (!a) return;
    a.t = Math.min(1, a.t + dt / a.dur);
    const e = a.t * a.t * (3 - 2 * a.t);
    this.camera.position.lerpVectors(a.p0, a.p1, e);
    this.controls.target.lerpVectors(a.t0, a.t1, e);
    this.controls.update();
    if (a.t >= 1) this.camAnim = null;
  }

  /* ══════════════════════════════════════════ 指针交互 */

  _raycast(e) {
    const r = this.canvas.getBoundingClientRect();
    const nx = ((e.clientX - r.left) / r.width) * 2 - 1;
    const ny = -((e.clientY - r.top) / r.height) * 2 + 1;
    this.ray.setFromCamera(new THREE.Vector2(nx, ny), this.camera);
    const hits = this.ray.intersectObjects(this.picks, true);
    for (const h of hits) {
      // 不可见的对象不参与拾取（遮光罩收起时不该挡住电池片）
      let vis = true;
      for (let o = h.object; o; o = o.parent) if (o.visible === false) { vis = false; break; }
      if (!vis) continue;
      let o = h.object;
      while (o && !o.userData.pick) o = o.parent;
      if (o?.userData.pick) {
        return { kind: o.userData.pick, ...o.userData, point: h.point, object: o };
      }
    }
    return null;
  }

  _bindPointer() {
    const el = this.canvas;
    let down = null;

    el.addEventListener('pointerdown', (e) => {
      const hit = this._raycast(e);
      down = { x: e.clientX, y: e.clientY, hit, moved: false, knob: hit?.kind === 'knob' };
      if (down.knob) {
        this.controls.enabled = false;
        el.setPointerCapture?.(e.pointerId);
        el.style.cursor = 'ns-resize';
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
      if (down.knob) this.on.knobDrag?.(down.hit.knob, dx, dy);
    });

    const end = () => {
      if (!down) return;
      if (down.knob) {
        this.controls.enabled = true;
        el.style.cursor = 'grab';
      } else if (!down.moved && down.hit) {
        const h = down.hit;
        if (h.kind === 'card') this.on.chooseCell?.(h.cellKey);
        else if (h.kind === 'rail') this.on.railClick?.();
        else if (h.kind === 'hood') this.on.hoodClick?.();
        else if (h.kind === 'lamp') this.on.lampClick?.();
        else if (h.kind === 'range') this.on.rangeClick?.(h.range);
        else if (h.kind === 'rdial') this.on.rdial?.(h.dial);
      }
      down = null;
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('pointerleave', () => { if (down && !down.knob) down = null; });
  }

  /* ══════════════════════════════════════════ 主题 / 尺寸 / 帧 */

  applyTheme(name) {
    const S = theme.scene;
    this.scene.background = new THREE.Color(S.floor);
    if (this.tableMat) this.tableMat.color.setHex(S.table);
    this._makeGrid();
  }

  resize() {
    const W = this.mount.clientWidth || 820;
    const H = this.mount.clientHeight || 620;
    this.camera.aspect = W / H;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(W, H);
  }

  frame(dt) {
    this._stepCam(dt);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
