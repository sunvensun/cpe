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

    // ★ 灯罩：**背面封死**、只有前面一道出光口
    //   早版本用 `openEnded: true` 的圆筒，前后都是通的 → 从背后看能透出光来（"光源背面有光"）。
    //   现在做成：后端一只实心封盖 + 前端口径收窄的出光窗（透镜），筒身只在前面开口。
    const housingMat = new THREE.MeshStandardMaterial({
      color: 0x23282c, roughness: 0.46, metalness: 0.55, side: THREE.DoubleSide,
    });
    // 前端（+x，出光侧）大、后端小 —— 喇叭口朝前，从背后看只会看到小口径的封盖
    const housing = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.024, 0.062, 26, 1, true), housingMat);
    housing.rotation.z = -Math.PI / 2;
    housing.position.set(-0.020, 0.128, 0);
    housing.castShadow = true;
    g.add(housing);
    this.lampHousing = housing;

    // 后端封盖（两层：一块平盖 + 一圈凸起的圆台）
    const backCap = this._cyl(0.0245, 0.005, this._plastic(0x1a1e21, 0.5), 'x', 26);
    backCap.position.set(-0.054, 0.128, 0);
    g.add(backCap);
    const backDome = this._cyl(0.017, 0.008, this._plastic(0x1a1e21, 0.5), 'x', 22);
    backDome.position.set(-0.060, 0.128, 0);
    g.add(backDome);

    // 出光窗：一圈内收的圆环（不透明）+ 中央毛玻璃（透明但只朝前）
    const bezel = new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.0022, 8, 26), housingMat);
    bezel.rotation.y = Math.PI / 2;
    bezel.position.set(0.0115, 0.128, 0);
    g.add(bezel);
    // 灯泡
    const bulbMat = new THREE.MeshStandardMaterial({
      color: 0xfff1cf, emissive: 0xffcf7a, emissiveIntensity: 0.0, roughness: 0.22, metalness: 0.0,
    });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.0145, 20, 14), bulbMat);
    bulb.position.set(-0.008, 0.128, 0);
    g.add(bulb);
    this.bulbMat = bulbMat;
    this.bulb = bulb;

    // 散热孔（一圈小黑点，只在筒身上）
    const holeMat = new THREE.MeshBasicMaterial({ color: 0x0a0c0e });
    for (let i = 0; i < 12; i++) {
      const a2 = (i / 12) * Math.PI * 2;
      const h = new THREE.Mesh(new THREE.CircleGeometry(0.0016, 8), holeMat);
      h.position.set(-0.042, 0.128 + Math.sin(a2) * 0.029, Math.cos(a2) * 0.029);
      h.rotation.y = -Math.PI / 2;
      h.raycast = () => {};
      g.add(h);
    }

    // 光锥：锥尖在出光口、**只朝 +x 方向张开**（背面不会有光）
    const coneMat = new THREE.MeshBasicMaterial({
      color: 0xffd98a, transparent: true, opacity: 0.055, side: THREE.DoubleSide, depthWrite: false,
    });
    const coneLen = 0.9;
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.075, coneLen, 26, 1, true), coneMat);
    cone.rotation.z = Math.PI / 2;                       // 锥尖朝 −x
    cone.position.set(0.013 + coneLen / 2, 0.128, 0);    // 锥尖落在出光口
    cone.raycast = () => {};
    g.add(cone);
    this.coneMat = coneMat;
    this.cone = cone;

    // 点光：放在出光口**前面**，只照亮 +x 一侧（背面照不到）
    const pl = new THREE.PointLight(0xffd9a0, 0.0, 0.55, 2.4);
    pl.position.set(0.030, 0.128, 0);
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

    // ★ 立柱立在板的**背后**（世界 +x 一侧），不挡受光面、不穿过板身
    const POST_H = 0.118;
    const POST_X = 0.030;                       // 板背后 3 cm
    const post = this._cyl(0.0085, POST_H, this._metal(0xb0bac2, 0.34), 'y', 18);
    post.position.set(POST_X, RAIL.h + 0.024 + POST_H / 2, 0);
    g.add(post);
    this._pick(post, 'rail');
    // 立柱顶端 → 板背的短横臂
    const arm = this._box(0.030, 0.010, 0.014, this._plastic(0x2b333a, 0.6));
    arm.position.set(POST_X - 0.013, RAIL.h + 0.024 + POST_H + 0.005, 0);
    g.add(arm);
    this._pick(arm, 'rail');
    this.armY = RAIL.h + 0.024 + POST_H + 0.005;
    // 立柱底部的小底座
    const foot = this._box(0.040, 0.008, 0.040, this._plastic(0x2b333a, 0.6));
    foot.position.set(POST_X, RAIL.h + 0.024 + 0.004, 0);
    g.add(foot);

    // 板框：卡片本体是沿 x 叠片的薄块，受光面（plate）在 +x 侧、法线 +x。
    // ★ 要让受光面朝左（对着灯）就得 rot.y = π；再绕世界 y 偏 22° 让镜头也能看到面。
    const boardFrame = new THREE.Group();
    // 板心抬高到立柱顶端稍上方：立柱托住板的下缘，不再从板面中间穿过去
    boardFrame.position.set(0, RAIL.h + 0.024 + 0.118 + 0.005 + 0.052, 0);
    boardFrame.rotation.order = 'YXZ';
    // ★ 严格"正对光源"：绕 y 正好 180°（受光面法线 +x → −x），**不做后仰**。
    //   早版本偏了 4°、又后仰 5°，看上去就是"板子装歪了"。
    boardFrame.rotation.y = Math.PI;
    boardFrame.rotation.x = 0;
    g.add(boardFrame);
    this.boardFrame = boardFrame;

    // 板托：**背面**两根细压条（局部 −x 侧 = 世界 +x，也就是背对光源那一面）
    for (const yy of [-0.030, 0.030]) {
      const bar = this._box(0.004, 0.007, 0.100, this._plastic(0x2b333a, 0.6));
      bar.position.set(-0.0040, yy, 0);
      boardFrame.add(bar);
    }

    // 三种电池板：并排挂在板托上（一次只显示一块）
    for (const c of CARDS) {
      this.cards[c.key] = this._makeCard(c.key);
      this.cards[c.key].position.set(0, 0, 0);
      boardFrame.add(this.cards[c.key]);
      this.cards[c.key].visible = c.key === 'mono';
    }

    // 遮光罩：**套在电池板外面的方壳**
    //   正面（−x）封口挡光；背面敞开，只在四周留窄边框，下缘让出两个接线柱的过孔
    const hoodMat = new THREE.MeshStandardMaterial({
      color: 0x2f353a, roughness: 0.62, metalness: 0.18, side: THREE.DoubleSide,
    });
    const hoodG = new THREE.Group();
    hoodG.visible = false;
    boardFrame.add(hoodG);

    const HW = 0.134;      // z 方向宽（板含缩放约 0.118 见方，罩子每边再多留 8 mm）
    const HH = 0.134;      // y 方向高
    const HD = 0.070;      // 沿 x 的进深（要盖过整块板 + 前面的接线柱）
    const T = 0.0035;      // 壁厚
    const part = (w, h, d, x, y, z) => {
      const m = this._box(w, h, d, hoodMat);
      m.position.set(x, y, z);
      hoodG.add(m);
      return m;
    };
    // 正面封口（挡光的那一面）
    part(T, HH, HW, -HD / 2 + T / 2 - 0.020, 0, 0);   // 往前多伸 20 mm，把板完全盖住
    // 四面侧壁
    part(HD, T, HW, 0, HH / 2 - T / 2, 0);          // 上
    part(HD, T, HW, 0, -HH / 2 + T / 2, 0);         // 下
    part(HD, HH, T, 0, 0, HW / 2 - T / 2);          // 前（z+）
    part(HD, HH, T, 0, 0, -HW / 2 + T / 2);         // 后（z−）
    // 背面只留一圈窄边框（背面是空的）
    part(T, HH, 0.010, HD / 2 - T / 2, 0, HW / 2 - 0.005);
    part(T, HH, 0.010, HD / 2 - T / 2, 0, -HW / 2 + 0.005);
    part(T, 0.010, HW, HD / 2 - T / 2, HH / 2 - 0.005, 0);
    // 下缘那条边框断开成两段，中间留出接线柱的过孔（接线柱在板靠下的位置、横向排列）
    part(T, 0.010, 0.030, HD / 2 - T / 2, -HH / 2 + 0.005, HW / 2 - 0.015);
    part(T, 0.010, 0.030, HD / 2 - T / 2, -HH / 2 + 0.005, -HW / 2 + 0.015);

    // 拾取体（整块罩子）
    const hoodHit = new THREE.Mesh(
      new THREE.BoxGeometry(HD + 0.046, HH + 0.006, HW + 0.006),
      new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })
    );
    hoodHit.position.x = -0.020;
    hoodG.add(hoodHit);
    this._pick(hoodHit, 'hood');
    this.hood = hoodG;
    // 调试：记录罩子与板沿 x 的位置关系
    this._hoodDbg = { HD, HH, HW, frontX: -HD / 2 + T / 2 - 0.020 };
  }

  /** 一块电池板：蓝黑片 + 栅线 + 边框 */
  _makeCard(key) {
    const cell = CELLS[key];
    const g = new THREE.Group();
    // ★ 真实板 40×40 mm 在这个台面上太小，整体放大 2.1 倍才好观察（README 会写明比例夸张）
    g.scale.setScalar(2.1);

    // 基板：做薄（0.0022），再叠 0.0010 的受光面 → 总厚约 3 mm（真实板约 3~4 mm）
    const backMat = new THREE.MeshStandardMaterial({ color: 0x1b2024, roughness: 0.5, metalness: 0.3 });
    const back = this._box(0.0022, 0.056, 0.056, backMat);
    g.add(back);

    const face = new THREE.MeshStandardMaterial({
      color: cell.color, roughness: key === 'amor' ? 0.55 : 0.30, metalness: key === 'amor' ? 0.12 : 0.42,
    });
    const plate = this._box(0.0010, 0.050, 0.050, face);
    plate.position.x = 0.0016;
    g.add(plate);

    // 栅线（细银线）：单晶 = 细密直栅；多晶 = 方格晶界；非晶 = 横向条纹
    const lineMat = new THREE.MeshBasicMaterial({ color: 0xb9c6d0, transparent: true, opacity: key === 'amor' ? 0.30 : 0.62 });
    if (key === 'poly') {
      for (let i = -2; i <= 2; i++) {
        const v = new THREE.Mesh(new THREE.PlaneGeometry(0.0012, 0.050), lineMat);
        v.position.set(0.0022, 0, i * 0.010);
        v.rotation.y = Math.PI / 2;
        v.raycast = () => {};
        g.add(v);
        const h = new THREE.Mesh(new THREE.PlaneGeometry(0.0012, 0.050), lineMat);
        h.position.set(0.0022, i * 0.010, 0);
        h.rotation.y = Math.PI / 2;
        h.rotation.x = Math.PI / 2;
        h.raycast = () => {};
        g.add(h);
      }
    } else if (key === 'amor') {
      for (let i = -4; i <= 4; i++) {
        const v = new THREE.Mesh(new THREE.PlaneGeometry(0.0008, 0.050), lineMat);
        v.position.set(0.0022, 0, i * 0.0055);
        v.rotation.y = Math.PI / 2;
        v.raycast = () => {};
        g.add(v);
      }
    } else {
      for (let i = -2; i <= 2; i++) {
        const v = new THREE.Mesh(new THREE.PlaneGeometry(0.0010, 0.050), lineMat);
        v.position.set(0.0022, 0, i * 0.0098);
        v.rotation.y = Math.PI / 2;
        v.raycast = () => {};
        g.add(v);
      }
      // 主栅（两条粗银带）
      for (const yy of [-0.006, 0.006]) {
        const bus = new THREE.Mesh(new THREE.PlaneGeometry(0.0034, 0.050), lineMat);
        bus.position.set(0.0023, yy, 0);
        bus.rotation.y = Math.PI / 2;
        bus.raycast = () => {};
        g.add(bus);
      }
    }

    // 边框：只画一圈**细**金属包边（原来用 wireframe 的 Box 会看成一块玻璃罩）
    const frameMat = new THREE.MeshStandardMaterial({ color: cell.frame, roughness: 0.42, metalness: 0.55 });
    for (const [w, h, d, x, y, z] of [
      [0.0042, 0.0022, 0.054, 0.0004, 0.0272, 0],    // 上
      [0.0042, 0.0022, 0.054, 0.0004, -0.0272, 0],   // 下
      [0.0042, 0.054, 0.0022, 0.0004, 0, 0.0272],    // 前
      [0.0042, 0.054, 0.0022, 0.0004, 0, -0.0272],   // 后
    ]) {
      const bar = this._box(w, h, d, frameMat);
      bar.position.set(x, y, z);
      bar.raycast = () => {};
      g.add(bar);
    }

    // ★ 背面两个接线柱：**横向（沿 z）排列、在板靠下的位置**（实机就是这样）
    //   受光面朝光源，这两根从背面伸出接主机。
    const TERM_Y = -0.0170;          // 靠下
    const TERM_Z = 0.0150;           // 左右各 ±15 mm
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
   * 主机 = **四个独立模块**（实机就是这样：电流表、电压表、光强表、直流源各一台小机箱）
   *   后排（从左到右）：电压表模块 | 光强表模块 | 直流源模块
   *   前排（左）：电流表模块（靠电池板一侧，便于串进回路）
   * 每台模块：浅灰箱体 + 前面板（黑色数码窗 + 蓝钮 + 一组红黑端子）+ 顶部把手槽
   */
  _buildHost() {
    const mods = [
      { key: 'volt', label: '电压表', sub: 'VOLTMETER', w: 0.125, d: 0.105, x: -0.055, z: -0.250, digits: 4 },
      { key: 'irr', label: '光强表', sub: 'LIGHT METER', w: 0.105, d: 0.105, x: 0.085, z: -0.250, digits: 4 },
      { key: 'src', label: '直流源', sub: 'DC SOURCE 0~8V', w: 0.105, d: 0.105, x: 0.205, z: -0.250, digits: 1 },
      { key: 'cur', label: '电流表', sub: 'AMMETER', w: 0.125, d: 0.105, x: 0.045, z: -0.112, digits: 4 },
    ];
    this.modules = {};
    this.picks = this.picks || [];

    for (const m of mods) {
      const g = new THREE.Group();
      g.position.set(m.x, TABLE_Y, m.z);
      g.rotation.y = -0.06;
      this.scene.add(g);

      const H = 0.094;
      const body = this._box(m.w, H, m.d, this._plastic(0xd3dae0, 0.62));
      body.position.y = H / 2;
      g.add(body);
      this._edges(body, 0x8b969e, 0.28);

      // 顶部把手槽
      const slot = this._box(m.w * 0.42, 0.006, 0.020, this._plastic(0xb9c2c9, 0.6));
      slot.position.set(0, H + 0.001, -m.d * 0.22);
      g.add(slot);

      // 前面板（画布贴图）
      const cv = document.createElement('canvas');
      cv.width = Math.round(m.w * 4200);
      cv.height = Math.round(H * 4200);
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      const panel = new THREE.Mesh(
        new THREE.PlaneGeometry(m.w - 0.004, H - 0.004),
        new THREE.MeshBasicMaterial({ map: tex })
      );
      panel.position.set(0, H / 2, m.d / 2 + 0.0012);
      g.add(panel);

      this.modules[m.key] = { ...m, group: g, h: H, cv, ctx: cv.getContext('2d'), tex, panel };

      // 量程蓝钮（可点）
      if (m.key === 'cur' || m.key === 'volt' || m.key === 'irr') {
        const b = this._cyl(0.0050, 0.007, this._plastic(0x2f7fc4, 0.42), 'z', 20);
        b.position.set(m.w * 0.10, H * 0.62, m.d / 2 + 0.004);
        g.add(b);
        this._pick(b, 'range', { range: m.key === 'cur' ? 'crange' : m.key === 'volt' ? 'vrange' : 'irange' });
      }
      // 端子（红黑）
      if (m.key !== 'src') {
        for (const [i, col] of [[0, 0xd93a26], [1, 0x1a1e21]]) {
          const t = this._cyl(0.0056, 0.005, this._plastic(col, 0.45), 'z', 18);
          t.position.set(m.w * (0.20 + i * 0.16), H * 0.52, m.d / 2 + 0.0035);
          g.add(t);
          const nut = this._cyl(0.0030, 0.007, this._metal(0xd0d8de, 0.3), 'z', 14);
          nut.position.set(m.w * (0.20 + i * 0.16), H * 0.52, m.d / 2 + 0.007);
          g.add(nut);
        }
      }
    }

    // 直流源的电压调节旋钮（大灰钮，带刻度点）
    const src = this.modules.src;
    const kg = new THREE.Group();
    kg.position.set(src.w * 0.14, src.h * 0.40, src.d / 2 + 0.002);
    src.group.add(kg);
    const cap = this._cyl(0.0125, 0.012, this._plastic(0x9aa4ab, 0.40), 'z', 24);
    cap.position.z = 0.008;
    kg.add(cap);
    const mark = new THREE.Mesh(new THREE.PlaneGeometry(0.0020, 0.0090), new THREE.MeshBasicMaterial({ color: 0x2b3238 }));
    mark.position.set(0, 0.0050, 0.0142);
    cap.add(mark);
    const hits = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.024, 10),
      new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
    hits.rotation.x = Math.PI / 2;
    hits.position.z = 0.010;
    kg.add(hits);
    this._pick(hits, 'knob', { knob: 'volt' });
    this.srcKnob = { group: kg, cap, mark };

    // 光强表的测量转换小钮
    const irrM = this.modules.irr;
    const mb = this._cyl(0.0050, 0.007, this._plastic(0x2f7fc4, 0.42), 'z', 20);
    mb.position.set(-irrM.w * 0.30, irrM.h * 0.30, irrM.d / 2 + 0.004);
    irrM.group.add(mb);
    this._pick(mb, 'knob', { knob: 'measure' });

    this.knobs = [];
  }

  /** 四个模块面板的绘制 */
  _paintModules(st) {
    const draw = (m, win, opts) => {
      const c = m.ctx;
      const W = m.cv.width;
      const H = m.cv.height;
      c.fillStyle = '#e9ecef';
      c.fillRect(0, 0, W, H);
      c.strokeStyle = '#c9ced3';
      c.lineWidth = 3;
      c.strokeRect(1.5, 1.5, W - 3, H - 3);

      // 模块名（左上）
      c.fillStyle = '#1a1a1a';
      c.font = `700 ${Math.round(H * 0.135)}px "Microsoft YaHei", sans-serif`;
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.fillText(m.label, W * 0.035, H * 0.13);
      c.font = `500 ${Math.round(H * 0.070)}px "Segoe UI", sans-serif`;
      c.fillStyle = '#7a848c';
      c.fillText(m.sub, W * 0.035, H * 0.235);

      // 数码窗
      const x0 = W * 0.05;
      const y0 = H * 0.32;
      const w0 = W * 0.52;
      const h0 = H * 0.42;
      c.strokeStyle = '#a9c6d8';
      c.lineWidth = 4;
      c.strokeRect(x0 - 3, y0 - 3, w0 + 6, h0 + 6);
      c.fillStyle = '#20262a';
      c.fillRect(x0, y0, w0, h0);
      c.font = `600 ${Math.round(h0 * 0.78)}px ui-monospace, Consolas, monospace`;
      c.textAlign = 'right';
      c.textBaseline = 'middle';
      c.fillStyle = 'rgba(255,255,255,0.05)';
      const ghost = opts.ghost || '8888';
      c.fillText(ghost, x0 + w0 - w0 * 0.05, y0 + h0 * 0.54);
      c.fillStyle = win.over ? '#ff6a4d' : '#c8402e';
      c.fillText(win.text, x0 + w0 - w0 * 0.05, y0 + h0 * 0.54);

      // 单位
      c.font = `600 ${Math.round(H * 0.085)}px "Segoe UI", sans-serif`;
      c.fillStyle = '#5d666d';
      c.textAlign = 'left';
      c.fillText(opts.unit, x0, y0 + h0 + H * 0.10);

      // 量程标注
      if (opts.rangeTxt) {
        c.font = `500 ${Math.round(H * 0.070)}px "Segoe UI", sans-serif`;
        c.fillStyle = '#4c5b66';
        c.fillText(opts.rangeTxt, W * 0.20, H * 0.62);
      }
      // 端子标注
      if (opts.terms) {
        c.font = `500 ${Math.round(H * 0.065)}px "Microsoft YaHei", sans-serif`;
        c.fillStyle = '#3f4d58';
        c.textAlign = 'center';
        c.fillText(opts.terms, W * 0.72, H * 0.30);
        c.fillText('+', W * 0.66, H * 0.46);
        c.fillText('−', W * 0.78, H * 0.46);
      }
      // 旋钮标注
      if (opts.knobTxt) {
        c.font = `500 ${Math.round(H * 0.062)}px "Microsoft YaHei", sans-serif`;
        c.fillStyle = '#3f4d58';
        c.textAlign = 'center';
        c.fillText(opts.knobTxt, W * 0.14, H * 0.30);
        c.fillText('0V', W * 0.03, H * 0.44);
        c.fillText('8V', W * 0.26, H * 0.44);
      }
      if (opts.modeTxt) {
        c.font = `500 ${Math.round(H * 0.060)}px "Microsoft YaHei", sans-serif`;
        c.fillStyle = st.mode === 'irr' ? '#c8342a' : '#8e979d';
        c.textAlign = 'center';
        c.fillText('● 光强', W * 0.20, H * 0.86);
        c.fillStyle = st.mode === 'volt' ? '#c8342a' : '#8e979d';
        c.fillText('● 电压', W * 0.34, H * 0.86);
      }
      m.tex.needsUpdate = true;
    };

    const unitCur = 'mA';
    if (this.modules.cur) {
      draw(this.modules.cur, st.curShow, {
        unit: unitCur, rangeTxt: st.crIdx === 0 ? '◀ 200mA' : '◀ 2mA',
        terms: '电流输入', ghost: '8888.8',
      });
    }
    if (this.modules.volt) {
      draw(this.modules.volt, st.volShow, {
        unit: st.mode === 'irr' ? 'W/m²' : 'V',
        rangeTxt: st.mode === 'irr' ? (st.irIdx === 0 ? '◀ 2000' : '◀ 200') : (st.vrIdx === 0 ? '◀ 20V' : '◀ 2V'),
        terms: '电压输入', ghost: '8888.8', modeTxt: true,
      });
    }
    if (this.modules.irr) {
      // 光强表：本机是独立一台（探头直读），显示光强
      draw(this.modules.irr, st.irrShow, {
        unit: 'W/m²', rangeTxt: st.irIdx === 0 ? '◀ 2000' : '◀ 200', terms: '光强输入', ghost: '8888',
      });
    }
    if (this.modules.src) {
      // 直流源：显示输出的伏特数（0~8 V，一位小数）
      draw(this.modules.src, st.srcShow, {
        unit: 'V', knobTxt: '电压调节', ghost: '8.8',
      });
    }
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

    // 顶面小面板（画 4 位数字）
    const cv = document.createElement('canvas');
    cv.width = 512;
    cv.height = 160;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const face = new THREE.Mesh(
      new THREE.PlaneGeometry(RBOX.w - 0.016, 0.026),
      new THREE.MeshBasicMaterial({ map: tex })
    );
    face.rotation.x = -Math.PI / 2;
    face.position.set(0, RBOX.h + 0.0055, RBOX.d / 2 - 0.022);
    g.add(face);
    this.rboxCv = cv;
    this.rboxCtx = cv.getContext('2d');
    this.rboxTex = tex;

    // 4 个旋钮（从右到左：个、十、百、千 —— 实物从左到右是千→个）
    this.rDials = [];
    const names = ['k', 'h', 't', 'o'];      // 千 百 十 个
    for (let i = 0; i < 4; i++) {
      const x = -0.048 + i * 0.032;
      const kg = new THREE.Group();
      kg.position.set(x, RBOX.h + 0.006, -0.012);
      g.add(kg);
      const cap = this._cyl(0.0125, 0.012, this._plastic(0x2f3840, 0.42), 'y', 22);
      cap.position.y = 0.006;
      kg.add(cap);
      // 指针
      const mark = new THREE.Mesh(
        new THREE.PlaneGeometry(0.0022, 0.0090),
        new THREE.MeshBasicMaterial({ color: 0xdfe7ee })
      );
      mark.rotation.x = -Math.PI / 2;
      mark.position.set(0, 0.0125, 0.0052);
      cap.add(mark);
      // 刻度（0~9 一圈小点）
      for (let d2 = 0; d2 < 10; d2++) {
        const a2 = (d2 / 10) * Math.PI * 2;
        const dot = new THREE.Mesh(new THREE.CircleGeometry(0.0011, 6),
          new THREE.MeshBasicMaterial({ color: 0x55606a }));
        dot.rotation.x = -Math.PI / 2;
        dot.position.set(x + Math.cos(a2) * 0.0165, RBOX.h + 0.0055, -0.012 + Math.sin(a2) * 0.0165);
        dot.raycast = () => {};
        g.add(dot);
      }
      const hits = new THREE.Mesh(
        new THREE.CylinderGeometry(0.017, 0.017, 0.024, 10),
        new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })
      );
      hits.position.y = 0.008;
      kg.add(hits);
      this._pick(hits, 'rdial', { dial: names[i] });
      this.rDials.push({ name: names[i], group: kg, cap });
    }

    // 接线柱
    for (const [i, col] of [[0, 0xd93a26], [1, 0x1a1e21]]) {
      const t = this._cyl(0.0046, 0.010, this._plastic(col, 0.45), 'y', 16);
      t.position.set(-0.060 + i * 0.120, RBOX.h + 0.010, RBOX.d / 2 - 0.010);
      g.add(t);
    }
  }

  /** 电阻箱面板上的 4 位数字 */
  _paintRbox(R) {
    const c = this.rboxCtx;
    const W = this.rboxCv.width;
    const H = this.rboxCv.height;
    c.fillStyle = '#20262a';
    c.fillRect(0, 0, W, H);
    c.strokeStyle = '#8b969e';
    c.lineWidth = 4;
    c.strokeRect(2, 2, W - 4, H - 4);
    c.font = '600 84px ui-monospace, Consolas, monospace';
    c.fillStyle = '#c8402e';
    c.textAlign = 'right';
    c.textBaseline = 'middle';
    c.fillText(String(Math.round(R)).padStart(4, ' '), W - 24, H / 2 + 4);
    c.font = '600 40px ui-monospace, Consolas, monospace';
    c.fillStyle = '#7d8c97';
    c.textAlign = 'left';
    c.fillText('Ω', 20, H / 2 + 4);
    this.rboxTex.needsUpdate = true;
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
    this.bulbMat.emissiveIntensity = lit ? 0.25 + 1.6 * wp : 0.0;
    // 颜色：暗红 → 暖黄 → 白
    const c = new THREE.Color(0x8e8a80);
    if (lit) c.setRGB(1.0, 0.42 + 0.56 * wp, 0.18 + 0.74 * wp);
    this.bulbMat.color.copy(c);
    this.coneMat.opacity = lit ? 0.012 + 0.045 * wp : 0;
    this.lampLight.intensity = lit ? 0.06 + 0.52 * wp : 0;

    // 遮光罩
    if (this.hood) this.hood.visible = !!st.hooded;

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

    // 电阻箱：4 个旋钮各转各自的数位，面板显示总阻值
    if (this.rDials) {
      const R = Math.max(0, Math.min(9999, Math.round(st.Rbox ?? 10)));
      const digits = { k: Math.floor(R / 1000), h: Math.floor(R / 100) % 10, t: Math.floor(R / 10) % 10, o: R % 10 };
      for (const d of this.rDials) d.cap.rotation.y = (digits[d.name] / 10) * Math.PI * 2;
      this._paintRbox(R);
    }

    this._paintModules(st);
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
