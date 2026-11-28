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
 *       50 mm × 50 mm 受光面，背面有引线；不用时**遮光罩**扣在上面。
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
  iso: { p: [0.24, 0.50, 1.34], t: [-0.09, 0.125, -0.03] },
  rail: { p: [-0.20, 0.30, 0.92], t: [-0.22, 0.13, -0.02] },
  panel: { p: [-0.40, 0.235, 0.235], t: [-0.205, 0.135, 0.0] },
  meter: { p: [0.50, 0.36, 0.58], t: [0.29, 0.13, -0.20] },
};

/** 台面（世界坐标，基准 y = 0） */
const TABLE_Y = 0;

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

    this.tableMat = new THREE.MeshStandardMaterial({ color: S.table, roughness: 0.80, metalness: 0.06 });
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
        new THREE.MeshBasicMaterial({ map: tex, transparent: true })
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

    // 灯罩：黑色金属圆筒，开口朝 +x
    const housing = new THREE.Mesh(
      new THREE.CylinderGeometry(0.032, 0.026, 0.062, 26, 1, true),
      new THREE.MeshStandardMaterial({ color: 0x23282c, roughness: 0.46, metalness: 0.55, side: THREE.DoubleSide })
    );
    housing.rotation.z = -Math.PI / 2;
    housing.position.set(-0.020, 0.128, 0);
    housing.castShadow = true;
    g.add(housing);
    this.lampHousing = housing;

    // 后盖
    const back = this._cyl(0.026, 0.008, this._plastic(0x1a1e21, 0.5), 'x', 22);
    back.position.set(-0.052, 0.128, 0);
    g.add(back);

    // 灯泡（发光球）+ 灯丝
    const bulbMat = new THREE.MeshStandardMaterial({
      color: 0xfff1cf, emissive: 0xffcf7a, emissiveIntensity: 0.0, roughness: 0.22, metalness: 0.0,
    });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.019, 20, 14), bulbMat);
    bulb.position.set(-0.006, 0.128, 0);
    g.add(bulb);
    this.bulbMat = bulbMat;
    this.bulb = bulb;

    // 散热孔（一圈小黑点）
    const holeMat = new THREE.MeshBasicMaterial({ color: 0x0a0c0e });
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const h = new THREE.Mesh(new THREE.CircleGeometry(0.0016, 8), holeMat);
      h.position.set(-0.040, 0.128 + Math.sin(a) * 0.026, Math.cos(a) * 0.026);
      h.rotation.y = Math.PI / 2;
      h.raycast = () => {};
      g.add(h);
    }

    // 光锥（半透明锥体，从灯口射向电池板）—— 只在灯亮时可见
    const coneMat = new THREE.MeshBasicMaterial({
      color: 0xffd98a, transparent: true, opacity: 0.055, side: THREE.DoubleSide, depthWrite: false,
    });
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.075, 1, 26, 1, true), coneMat);
    cone.rotation.z = Math.PI / 2;
    cone.position.set(0.30, 0.128, 0);
    cone.raycast = () => {};
    g.add(cone);
    this.coneMat = coneMat;
    this.cone = cone;

    // 点光：模拟灯光照亮电池板
    const pl = new THREE.PointLight(0xffd9a0, 0.0, 0.9, 2);
    pl.position.set(0.004, 0.128, 0);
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

    // 立柱
    const post = this._cyl(0.0085, 0.085, this._metal(0xb0bac2, 0.34), 'y', 18);
    post.position.set(0, RAIL.h + 0.024 + 0.0425, 0);
    g.add(post);
    this._pick(post, 'rail');

    // 板框：卡片本体是沿 x 叠片的薄块，受光面（plate）在 +x 侧、法线 +x。
    // ★ 要让受光面朝左（对着灯）就得 rot.y = π；再绕世界 y 偏 22° 让镜头也能看到面。
    const boardFrame = new THREE.Group();
    boardFrame.position.set(0, RAIL.h + 0.024 + 0.085, 0);
    boardFrame.rotation.order = 'YXZ';
    boardFrame.rotation.y = Math.PI - 4 * D2R;    // 受光面基本正对光源（偏 4° 只为避开高光）
    boardFrame.rotation.x = -5 * D2R;             // 略微后仰
    g.add(boardFrame);
    this.boardFrame = boardFrame;

    // 板托（在板后，不挡光）
    const cradle = this._box(0.010, 0.108, 0.108, this._plastic(0x2b333a, 0.6));
    cradle.position.set(-0.024, 0, 0);            // 在板的**背面**（rot.y=π 后落到世界 +x）
    boardFrame.add(cradle);

    // 三种电池板：并排挂在板托上（一次只显示一块）
    for (const c of CARDS) {
      this.cards[c.key] = this._makeCard(c.key);
      this.cards[c.key].position.set(0, 0, 0);
      boardFrame.add(this.cards[c.key]);
      this.cards[c.key].visible = c.key === 'mono';
    }

    // 遮光罩：包在一个 group 里 —— 收起时整组 visible=false，
    // 连拾取体一起失效（否则它会一直挡住电池片，换不了片子）
    const hoodMat = new THREE.MeshStandardMaterial({
      color: 0x3a4247, roughness: 0.55, metalness: 0.25, side: THREE.DoubleSide,
      transparent: true, opacity: 0.94,
    });
    const hoodG = new THREE.Group();
    hoodG.visible = false;
    boardFrame.add(hoodG);
    const hood = new THREE.Mesh(new THREE.CylinderGeometry(0.049, 0.049, 0.026, 22, 1, true), hoodMat);
    hood.rotation.z = Math.PI / 2;
    hood.position.set(-0.010, 0, 0);             // 扣上时从 −x 侧盖住受光面
    hoodG.add(hood);
    const hoodHit = new THREE.Mesh(
      new THREE.CylinderGeometry(0.052, 0.052, 0.050, 10),
      new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })
    );
    hoodHit.rotation.z = Math.PI / 2;
    hoodHit.position.set(-0.010, 0, 0);
    hoodG.add(hoodHit);
    this._pick(hoodHit, 'hood');
    this.hood = hoodG;
  }

  /** 一块电池板：蓝黑片 + 栅线 + 边框 */
  _makeCard(key) {
    const cell = CELLS[key];
    const g = new THREE.Group();
    // ★ 真实板 50×50 mm 在这个台面上太小，整体放大 1.7 倍才好观察（README 会写明比例夸张）
    g.scale.setScalar(1.7);

    const backMat = new THREE.MeshStandardMaterial({ color: 0x1b2024, roughness: 0.5, metalness: 0.3 });
    const back = this._box(0.006, 0.056, 0.056, backMat);
    g.add(back);

    const face = new THREE.MeshStandardMaterial({
      color: cell.color, roughness: key === 'amor' ? 0.55 : 0.30, metalness: key === 'amor' ? 0.12 : 0.42,
    });
    const plate = this._box(0.0016, 0.050, 0.050, face);
    plate.position.x = 0.0036;
    g.add(plate);

    // 栅线（细银线）：单晶 = 细密直栅；多晶 = 方格晶界；非晶 = 横向条纹
    const lineMat = new THREE.MeshBasicMaterial({ color: 0xb9c6d0, transparent: true, opacity: key === 'amor' ? 0.30 : 0.62 });
    if (key === 'poly') {
      for (let i = -2; i <= 2; i++) {
        const v = new THREE.Mesh(new THREE.PlaneGeometry(0.0012, 0.050), lineMat);
        v.position.set(0.0045, 0, i * 0.010);
        v.rotation.y = Math.PI / 2;
        v.raycast = () => {};
        g.add(v);
        const h = new THREE.Mesh(new THREE.PlaneGeometry(0.0012, 0.050), lineMat);
        h.position.set(0.0045, i * 0.010, 0);
        h.rotation.y = Math.PI / 2;
        h.rotation.x = Math.PI / 2;
        h.raycast = () => {};
        g.add(h);
      }
    } else if (key === 'amor') {
      for (let i = -4; i <= 4; i++) {
        const v = new THREE.Mesh(new THREE.PlaneGeometry(0.0008, 0.050), lineMat);
        v.position.set(0.0045, 0, i * 0.0055);
        v.rotation.y = Math.PI / 2;
        v.raycast = () => {};
        g.add(v);
      }
    } else {
      for (let i = -2; i <= 2; i++) {
        const v = new THREE.Mesh(new THREE.PlaneGeometry(0.0010, 0.050), lineMat);
        v.position.set(0.0045, 0, i * 0.0098);
        v.rotation.y = Math.PI / 2;
        v.raycast = () => {};
        g.add(v);
      }
      // 主栅（两条粗银带）
      for (const yy of [-0.006, 0.006]) {
        const bus = new THREE.Mesh(new THREE.PlaneGeometry(0.0034, 0.050), lineMat);
        bus.position.set(0.0046, yy, 0);
        bus.rotation.y = Math.PI / 2;
        bus.raycast = () => {};
        g.add(bus);
      }
    }

    // 边框
    const fr = new THREE.Mesh(
      new THREE.BoxGeometry(0.009, 0.058, 0.058),
      new THREE.MeshStandardMaterial({ color: cell.frame, roughness: 0.4, metalness: 0.5, wireframe: false, transparent: true, opacity: 0 })
    );
    g.add(fr);
    const frameLine = new THREE.Mesh(
      new THREE.BoxGeometry(0.0092, 0.058, 0.058),
      new THREE.MeshBasicMaterial({ color: cell.frame, wireframe: true, transparent: true, opacity: 0.7 })
    );
    frameLine.raycast = () => {};
    g.add(frameLine);

    // 引线端子（板背两根）
    for (const s of [-1, 1]) {
      const t = this._cyl(0.0022, 0.010, this._metal(0xc9d3da, 0.3), 'x', 10);
      t.position.set(-0.006, s * 0.018, -0.018);
      g.add(t);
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
  _buildHost() {
    const g = new THREE.Group();
    g.position.set(HOST.x, TABLE_Y, HOST.z);
    g.rotation.y = -0.10;
    this.scene.add(g);
    this.hostGroup = g;

    // 箱体（浅灰）
    const body = this._box(HOST.w, HOST.h, HOST.d, this._plastic(0xd3dae0, 0.62));
    body.position.set(0, HOST.h / 2, 0);
    g.add(body);
    this._edges(body, 0x8b969e, 0.28);

    // 面罩（略深一档，盖住后 2/3）
    const cover = this._box(HOST.w - 0.012, 0.10, HOST.d - 0.010, this._plastic(0xc4ccd3, 0.6));
    cover.position.set(0, HOST.h - 0.055, 0);
    g.add(cover);

    // 台面板（前面板，朝 +z）
    const face = new THREE.Mesh(
      new THREE.PlaneGeometry(HOST.w - 0.010, HOST.h - 0.008),
      new THREE.MeshStandardMaterial({ color: 0xe8edf1, roughness: 0.55, metalness: 0.1 })
    );
    face.position.set(0, HOST.h / 2, HOST.d / 2 + 0.0006);
    g.add(face);
    this.faceMesh = face;

    // 面板贴图（表头 + 丝印），每帧重画
    const cv = document.createElement('canvas');
    cv.width = 1024;
    cv.height = 780;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const panel = new THREE.Mesh(
      new THREE.PlaneGeometry(HOST.w - 0.010, HOST.h - 0.008),
      new THREE.MeshBasicMaterial({ map: tex })
    );
    panel.position.set(0, HOST.h / 2, HOST.d / 2 + 0.0012);
    g.add(panel);
    this.panelCv = cv;
    this.panelCtx = cv.getContext('2d');
    this.panelTex = tex;

    // 左上品牌条
    const brand = this._box(HOST.w - 0.016, 0.024, 0.002, this._plastic(0x2f6fa8, 0.5));
    brand.position.set(0, HOST.h - 0.014, HOST.d / 2 + 0.0018);
    g.add(brand);

    // 三个旋钮：测量转换 / 电压调节 / 光强量程
    this.knobs = [];
    const knobDefs = [
      { act: 'mode', x: -0.075, y: 0.150, r: 0.016, label: 'measure' },
      { act: 'volt', x: -0.010, y: 0.062, r: 0.021, label: 'volt' },
      { act: 'irange', x: -0.075, y: 0.062, r: 0.016, label: 'irange' },
    ];
    for (const k of knobDefs) {
      const kg = new THREE.Group();
      kg.position.set(k.x, k.y, HOST.d / 2 + 0.002);
      g.add(kg);

      const shank = this._cyl(k.r, 0.014, this._plastic(0x2b333a, 0.5), 'z', 26);
      shank.position.z = 0.007;
      kg.add(shank);

      const cap = this._cyl(k.r * 0.72, 0.016, this._plastic(0x3a4248, 0.42), 'z', 26);
      cap.position.z = 0.020;
      kg.add(cap);

      // 刻线（作为 cap 的子节点，跟着转）
      const mark = new THREE.Mesh(
        new THREE.PlaneGeometry(0.0018, k.r * 0.55),
        new THREE.MeshBasicMaterial({ color: 0xdfe7ee })
      );
      mark.position.set(0, k.r * 0.30, 0.0105);
      cap.add(mark);

      const hits = new THREE.Mesh(
        new THREE.CylinderGeometry(k.r + 0.006, k.r + 0.006, 0.030, 10),
        new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })
      );
      hits.rotation.x = Math.PI / 2;
      hits.position.z = 0.012;
      kg.add(hits);
      this._pick(hits, 'knob', { knob: k.label });

      this.knobs.push({ ...k, group: kg, cap, mark, hits });
    }

    // 右缘四组端子（红 + 黑）
    const termDefs = [
      { name: '电压输入', y: 0.205 },
      { name: '光强输入', y: 0.160 },
      { name: '电压源输出', y: 0.100 },
      { name: '电流输入', y: 0.048 },
    ];
    this.terms = [];
    for (const t of termDefs) {
      for (const [i, col] of [[0, 0xd93a26], [1, 0x1a1e21]]) {
        const x = 0.112 + i * 0.030;
        const ring = this._cyl(0.0092, 0.006, this._plastic(col, 0.45), 'z', 20);
        ring.position.set(x, t.y, HOST.d / 2 + 0.0035);
        g.add(ring);
        const nut = this._cyl(0.0052, 0.010, this._metal(0xd0d8de, 0.3), 'z', 16);
        nut.position.set(x, t.y, HOST.d / 2 + 0.008);
        g.add(nut);
      }
      this.terms.push(t);
    }

    // 量程按键（电流量程 / 电压量程）：小方块，可点
    for (const [i, name] of [['0', 'crange'], ['1', 'vrange']]) {
      const b = this._box(0.016, 0.010, 0.008, this._plastic(0x3b4a58, 0.5));
      b.position.set(-0.132, i === '0' ? 0.212 : 0.152, HOST.d / 2 + 0.004);
      g.add(b);
      this._pick(b, 'range', { range: name });
    }
  }

  // ══════════════════════════════════════════ 可变负载（电阻箱）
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

    const top = this._box(RBOX.w - 0.012, 0.006, RBOX.d - 0.012, this._plastic(0xc9d2d9, 0.6));
    top.position.y = RBOX.h + 0.002;
    g.add(top);

    // 顶部两只旋盘（粗调 / 细调）
    this.rDials = [];
    for (const [i, nm] of [[0, 'coarse'], [1, 'fine']]) {
      const kg = new THREE.Group();
      kg.position.set(-0.028 + i * 0.056, RBOX.h + 0.006, 0);
      kg.rotation.y = 0;
      g.add(kg);
      const cap = this._cyl(0.020, 0.016, this._plastic(0x2f3840, 0.42), 'y', 24);
      cap.position.y = 0.008;
      kg.add(cap);
      const mark = new THREE.Mesh(
        new THREE.PlaneGeometry(0.0020, 0.014),
        new THREE.MeshBasicMaterial({ color: 0xdfe7ee })
      );
      mark.rotation.x = -Math.PI / 2;
      mark.position.set(0, 0.0165, 0.010);
      cap.add(mark);
      const hits = new THREE.Mesh(
        new THREE.CylinderGeometry(0.026, 0.026, 0.030, 10),
        new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })
      );
      hits.position.y = 0.012;
      kg.add(hits);
      this._pick(hits, 'rdial', { dial: nm });
      this.rDials.push({ name: nm, group: kg, cap });
    }

    // 接线柱
    for (const [i, col] of [[0, 0xd93a26], [1, 0x1a1e21]]) {
      const t = this._cyl(0.0046, 0.010, this._plastic(col, 0.45), 'y', 16);
      t.position.set(-0.060 + i * 0.120, RBOX.h + 0.010, RBOX.d / 2 - 0.014);
      g.add(t);
    }
  }

  // ══════════════════════════════════════════ 导线（几条贝塞尔曲线，纯装饰）
  _buildCables() {
    const mk = (pts, color) => {
      const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)));
      const tube = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 32, 0.0032, 7, false),
        new THREE.MeshStandardMaterial({ color, roughness: 0.62, metalness: 0.08 })
      );
      tube.raycast = () => {};
      this.scene.add(tube);
      return tube;
    };
    this.cables = [
      mk([[-0.10, 0.030, 0.10], [-0.02, 0.020, 0.16], [0.10, 0.030, 0.10], [0.20, 0.055, -0.02], [0.22, 0.10, -0.11]], 0xd93a26),
      mk([[-0.09, 0.026, 0.11], [0.00, 0.016, 0.18], [0.14, 0.024, 0.14], [0.26, 0.045, 0.06]], 0x1a1e21),
      mk([[0.30, 0.030, 0.06], [0.34, 0.055, 0.02], [0.36, 0.070, -0.02]], 0xd93a26),
    ];
  }

  /* ══════════════════════════════════════════ 面板绘制 */

  _paintPanel(st) {
    const c = this.panelCtx;
    const W = this.panelCv.width;
    const H = this.panelCv.height;
    const px = (x) => (0.5 + x / HOST.w) * W;         // 面板局部 x(m) → px
    const py = (y) => (1 - y / HOST.h) * H;
    const FONT = 'ui-monospace, Consolas, "Microsoft YaHei", monospace';

    const g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#eef3f7');
    g.addColorStop(1, '#dde5eb');
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    c.strokeStyle = '#b3bfc8';
    c.lineWidth = 4;
    c.strokeRect(2, 2, W - 4, H - 4);

    // ── 品牌条
    c.fillStyle = '#2f6fa8';
    c.fillRect(px(-0.165), py(0.252), (0.33 / HOST.w) * W, (0.024 / HOST.h) * H);
    c.fillStyle = '#ffffff';
    c.font = `700 26px ${FONT}`;
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    c.fillText('ZKY-SAC-I  太阳能电池特性实验仪', px(-0.155), py(0.240));

    // ── 两块表头（7 段数码管）
    const ledBox = (x0, y0, w, h, value, unit, sub) => {
      const X = px(x0);
      const Y = py(y0);
      const Wp = (w / HOST.w) * W;
      const Hp = (h / HOST.h) * H;
      c.fillStyle = '#0b1418';
      c.fillRect(X, Y, Wp, Hp);
      c.strokeStyle = '#8b969e';
      c.lineWidth = 3;
      c.strokeRect(X, Y, Wp, Hp);
      c.font = `700 ${Math.round(Hp * 0.62)}px ${FONT}`;
      c.textAlign = 'right';
      c.textBaseline = 'middle';
      c.fillStyle = value.over ? '#ff5a3c' : '#ff3b30';
      c.fillText(value.text, X + Wp - Wp * 0.06, Y + Hp * 0.54);
      c.font = `600 ${Math.round(Hp * 0.22)}px ${FONT}`;
      c.textAlign = 'left';
      c.fillStyle = '#7d8c97';
      c.fillText(unit, X + Wp * 0.04, Y + Hp * 0.80);
      if (sub) {
        c.font = `600 ${Math.round(Hp * 0.20)}px ${FONT}`;
        c.fillStyle = '#5f7078';
        c.textAlign = 'left';
        c.fillText(sub, X + Wp * 0.04, Y + Hp * 0.20);
      }
    };

    ledBox(-0.160, 0.206, 0.150, 0.044, st.curShow, 'mA', st.curRangeTxt);
    ledBox(-0.160, 0.146, 0.150, 0.044, st.volShow, st.volUnit, st.volRangeTxt);

    // ── 丝印小字
    c.font = `600 15px ${FONT}`;
    c.fillStyle = '#4c5b66';
    c.textAlign = 'left';
    const lab = (txt, x, y) => c.fillText(txt, px(x), py(y));
    lab('电流表', -0.152, 0.226);
    lab('电压/光强表', -0.152, 0.166);
    lab('电流量程', -0.148, 0.212);
    lab('电压量程', -0.148, 0.152);
    lab('测量转换', -0.098, 0.128);
    lab('电压调节', -0.030, 0.036);
    lab('光强量程', -0.098, 0.036);
    lab('0~8 V', -0.024, 0.026);

    // 指示灯（测量转换的两个小圆：电压测量 / 光强测量）
    const dot = (x, y, on) => {
      c.beginPath();
      c.arc(px(x), py(y), 5, 0, Math.PI * 2);
      c.fillStyle = on ? '#ff3b30' : '#9aa8b2';
      c.fill();
    };
    dot(-0.062, 0.128, st.mode === 'volt');
    dot(-0.062, 0.118, st.mode === 'irr');

    // 端子标注
    c.font = `600 14px ${FONT}`;
    for (const t of this.terms) {
      c.fillStyle = '#3f4d58';
      c.textAlign = 'center';
      c.fillText(t.name, px(0.127), py(t.y + 0.017));
    }

    // 量程键标注
    c.textAlign = 'center';
    c.fillStyle = '#3f4d58';
    c.fillText(st.crTxt, px(-0.132), py(0.226));
    c.fillText(st.vrTxt, px(-0.132), py(0.166));

    this.panelTex.needsUpdate = true;
  }

  /* ══════════════════════════════════════════ 状态渲染 */

  render(st) {
    this._st = st;

    // 灯：亮 / 灭 + 光锥
    const lit = !!st.lampOn;
    this.bulbMat.emissiveIntensity = lit ? 1.6 : 0.0;
    this.bulbMat.color.setHex(lit ? 0xfff6e0 : 0x8e8a80);
    this.coneMat.opacity = lit ? 0.05 : 0;
    this.lampLight.intensity = lit ? 0.55 : 0;

    // 遮光罩
    if (this.hood) this.hood.visible = !!st.hooded;

    // 三种电池板：只显示当前那块
    for (const k of Object.keys(this.cards)) {
      this.cards[k].visible = k === st.cell;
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

    // 电阻箱旋盘
    if (this.rDials) {
      const R = st.Rbox ?? 10;
      const coarse = Math.log10(Math.max(1, R));
      for (const d of this.rDials) {
        const a = d.name === 'coarse' ? coarse * 1.4 : (coarse % 1) * Math.PI * 2;
        d.cap.rotation.y = a;
      }
    }

    this._paintPanel(st);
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
