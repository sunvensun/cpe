/**
 * 塞曼效应 · 三维装置（three.js）
 * ════════════════════════════════════════════════════════════════
 * 光路是一条**直线**（不像牛顿环那样折 90°）：
 *
 *   汞灯 ─→ 聚光镜 ─→ 546 nm 滤光片 ─→ ┃标准具┃ ─→ 成像物镜 ─→ CCD
 *                                        ┃      ┃
 *                                     [电磁铁极头]   ← 磁场沿 z，光沿 x
 *
 * ★ 观察方向与磁场方向垂直，这是"横向塞曼效应"：能看到 π（中间三条）与
 *   σ（两侧六条）全部 9 条分裂线。若沿磁场方向看（纵向），π 线会消失。
 *
 * 两处"视觉尺度脱钩"，都在代码里同源处理：
 *   ① 标准具倾角只有几度，画出来看不出 → 3D 里按 6 倍夸张（VISMUL），
 *      而环心偏移仍按 f·tanα 精确计算（在 fpView 里）。
 *   ② 极头缝隙 70 mm、标准具 φ30 mm，按真实比例画。
 */

import * as THREE from 'three';
import { theme } from '../ui/theme.js';
import { INSTR } from '../core/zeeman.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const TAU = Math.PI * 2;

/* ── 布局（世界单位；1 单位 ≈ 1 m）
 * 光轴沿 +x，磁场沿 ±z（两个极头沿 z 相对）。
 *
 * ★★ 塞曼效应的**横向观察**：发光体（汞灯）必须**处在磁场里** —— 原子是在极头
 *    缝隙之间发光的，我们垂直于 B 取光。所以汞灯**竖直**吊在两级头缝隙中央
 *    （发光毛细管跨过光轴），灯体本身不穿过极头，由后侧支架夹住。
 *    标准具只是把谱线铺成同心环的**分析元件**，它在磁场之外的光路上 ——
 *    把标准具塞进极头缝隙是常见误解（标准具不需要、也不该在磁场里）。
 */
const TBL = -1.05;
const H = TBL + 0.34;             // 光轴高度
const X_MAG = -0.360;             // 电磁铁中心 = 汞灯位置（磁场区）
const X_COLL = -0.252;            // 聚光镜 f = 100 mm（收光用，**不是准直镜**）
const X_FILT = -0.182;            // 546 nm 滤光片
const X_POL = -0.108;             // 偏振片（可拔出、可绕光轴旋转）
const X_ETAL = 0.002;             // F–P 标准具（磁场之外）
const X_OBJ = 0.112;              // 成像物镜 f = 180 mm
const X_CCD = 0.292;              // CCD 靶面 = 焦面（★ 必须在物镜后一个焦距处：0.112 + 0.180）
const GAP = 0.052;                // 极头缝隙（半宽 0.026）
const LAMP_L = 0.116;             // 汞灯玻璃管长（★ 竖直，跨过光轴 ±58 mm）
const VISMUL = 6;                 // 标准具倾角的视觉夸张倍数
const MAG_SLIDE = 0.145;          // 永磁铁拉开时沿 −x 的行程（汞灯完全离开极头缝隙）

const COL = () => theme.scene.colors;
const beamBlend = () => (theme.name === 'light' ? THREE.NormalBlending : THREE.AdditiveBlending);
const beamAlpha = (a) => (theme.name === 'light' ? Math.min(1, a * 1.9) : a);

export class ZeemanBench {
  constructor(canvas) {
    this.canvas = canvas;
    this.paused = false;
    this.time = 0;
    this.state = {
      magnetIn: true,    // 永磁铁是否推到位（汞灯在极头之间）
      lampOn: true,
      showBeam: true,
      showField: true,
      ax: 0, ay: 0,      // 标准具倾角 / °
      litX: 0,           // 聚光镜偏心 / mm
      focus: 0,
      polOn: false,      // 偏振片是否插进光路
      theta: 0,          // 偏振片刻线与 B 的夹角 / °
    };
    this.polSlide = 1;   // 偏振片的升降进度：0 = 在光路中，1 = 已拔出（缓动）
    this.magSlide = 0;   // 磁铁滑车的推拉进度：0 = 推到位，1 = 已拉开

    this._initRenderer();
    this._initScene();
    this._buildTable();
    this._buildRail();
    this._buildMagnet();     // ★ 先建永磁铁（汞灯要装在它的极头缝隙里）
    this._buildLamp();
    this._buildOptics();
    this._buildPolarizer();
    this._buildCamera();
    this._buildGaussMeter(); // 特斯拉计（B 的唯一来源）
    this._buildBeams();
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
    this.camera.position.set(-0.70, 0.06, 0.95);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.20;
    this.controls.maxDistance = 6;
    this.controls.target.set(-0.28, H + 0.02, 0);
    this.controls.update();

    this.hemi = new THREE.HemisphereLight(0xeaf4ff, 0x101a22, theme.scene.hemi);
    this.scene.add(this.hemi);

    const key = new THREE.DirectionalLight(0xffffff, theme.scene.key);
    key.position.set(2.2, 4.2, 2.8);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 16;
    const sc = key.shadow.camera;
    sc.left = -2.6; sc.right = 2.6; sc.top = 2.6; sc.bottom = -2.6;
    sc.updateProjectionMatrix();
    this.scene.add(key);
    this.keyLight = key;

    const rim = new THREE.DirectionalLight(0x35d6ff, theme.scene.rim);
    rim.position.set(-3.0, 1.8, -2.6);
    this.scene.add(rim);
    this.rimLight = rim;

    const fill = new THREE.PointLight(0x7aa6ff, 0.35, 12, 2);
    fill.position.set(0, -1.6, 2.4);
    this.scene.add(fill);

    this._makeGrid();

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(12, 12),
      new THREE.MeshStandardMaterial({ color: theme.scene.floor, roughness: 0.94, metalness: 0.04 })
    );
    this.floorMat = floor.material;
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = TBL - 0.004;
    floor.receiveShadow = true;
    this.scene.add(floor);
  }

  _makeGrid() {
    const S = theme.scene;
    const visible = this.grid ? this.grid.visible : true;
    if (this.grid) {
      this.scene.remove(this.grid);
      this.grid.geometry.dispose();
      this.grid.material.dispose();
    }
    const grid = new THREE.GridHelper(12, 24, S.gridMajor, S.gridMinor);
    grid.position.y = TBL;
    grid.material.transparent = true;
    grid.material.opacity = S.gridOpacity;
    grid.visible = visible;
    this.scene.add(grid);
    this.grid = grid;
  }

  applyTheme() {
    const S = theme.scene;
    const light = theme.name === 'light';
    if (this.floorMat) this.floorMat.color.setHex(S.floor);
    if (this.renderer) this.renderer.toneMappingExposure = S.exposure;
    if (this.hemi) this.hemi.intensity = S.hemi;
    if (this.keyLight) this.keyLight.intensity = S.key;
    if (this.rimLight) this.rimLight.intensity = S.rim;
    this._makeGrid();
    this._rebuildGlow();
    this._rebuildBeams();
    this._rebuildField();
    // ★ 汞灯辉光：additive 的 ×1.7 会让它在浅色主题下变成一根**实心绿棒**（灯管全被糊住），
    //   所以它标了 __soft（traverse 里只翻 blending 不改透明度），透明度在这里按主题给。
    if (this.lampHalo) this.lampHalo.material.opacity = light ? 0.26 : 0.34;
    this._rebuildLabels();

    this.scene.traverse((o) => {
      const m = o.material;
      if (!m || Array.isArray(m)) return;
      if (m.userData.__additive === undefined) m.userData.__additive = m.blending === THREE.AdditiveBlending;
      if (!m.userData.__additive) return;
      if (m.userData.__soft) {
        // 光束：透明度在 _makeBeam 里按主题算好了，别被这里的 ×1.7 抬成实心
        m.blending = light ? THREE.NormalBlending : THREE.AdditiveBlending;
        m.needsUpdate = true;
        return;
      }
      if (m.userData.__opacity === undefined) m.userData.__opacity = m.opacity;
      m.blending = light ? THREE.NormalBlending : THREE.AdditiveBlending;
      m.opacity = light ? Math.min(1, m.userData.__opacity * 1.7) : m.userData.__opacity;
      m.needsUpdate = true;
    });
  }

  // ═══════════════════════════════════════════ 纹理 / 零件
  _tex(w, h, draw) {
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    draw(cv.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }

  _tableTexture() {
    return this._tex(512, 512, (c, W, Hh) => {
      c.fillStyle = '#2b333a';
      c.fillRect(0, 0, W, Hh);
      const g = c.createLinearGradient(0, 0, W, Hh);
      g.addColorStop(0, 'rgba(255,255,255,0.05)');
      g.addColorStop(0.5, 'rgba(0,0,0,0.10)');
      g.addColorStop(1, 'rgba(255,255,255,0.03)');
      c.fillStyle = g;
      c.fillRect(0, 0, W, Hh);
      const step = 32;
      for (let y = step / 2; y < Hh; y += step) {
        for (let x = step / 2; x < W; x += step) {
          c.beginPath();
          c.arc(x, y, 4.2, 0, TAU);
          c.fillStyle = 'rgba(0,0,0,0.30)';
          c.fill();
          c.beginPath();
          c.arc(x, y - 1, 4.2, Math.PI, TAU);
          c.strokeStyle = 'rgba(255,255,255,0.05)';
          c.lineWidth = 1;
          c.stroke();
        }
      }
    });
  }

  _case(parent, { w, h, d, x = 0, y = 0, z = 0, color = COL().metalDark, rough = 0.52, metal = 0.42 }) {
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
      new THREE.LineBasicMaterial({ color: 0x54646f, transparent: true, opacity: 0.45 })
    );
    body.add(edge);     // ★ 描边必须是子节点，否则箱体一移动描边留在原点
    return body;
  }

  _cyl(parent, { r, h, x = 0, y = 0, z = 0, axis = 'y', color = COL().metalDark, rough = 0.42, metal = 0.7, seg = 28 }) {
    const m = new THREE.Mesh(
      new THREE.CylinderGeometry(r, r, h, seg),
      new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal })
    );
    if (axis === 'x') m.rotation.z = Math.PI / 2;
    if (axis === 'z') m.rotation.x = Math.PI / 2;
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  /**
   * 光学元件立柱：底座 + **柱夹**（post holder，坐在底座上）+ 立柱 + 可选托板。
   *
   * ★★ `bedY` 是**元件外壳的底面高度**，立柱一定要往上多插 `overlap`
   *    进外壳里，**不能**正好停在底面下方 —— 停在下方会留一条缝，
   *    看上去元件整个悬在空中（标准具 23 mm、物镜 16 mm、CCD 6 mm 都踩过）。
   * ★ 柱夹放在**底座上**（真实光具座就是这样：底板 → 柱夹 → 长立柱 → 元件架），
   *    别放在元件下面 —— 放上面会变成一个"托着元件的粗鼓"，比例很难看。
   */
  _post(parent, x, z, bedY, {
    r = 0.014, baseR = 0.048, color = COL().metalDark,
    overlap = 0.006, collar = true, knob = true, plate = null, collarH = 0.048,
  } = {}) {
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.65 });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(baseR, baseR * 1.05, 0.018, 24), mat);
    base.position.set(x, TBL + 0.010, z);
    base.castShadow = true;
    base.receiveShadow = true;
    parent.add(base);

    // 立柱：顶端插进元件外壳里（overlap）
    const topY = bedY + overlap;
    const h = Math.max(0.02, topY - TBL - 0.016);
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 20), mat);
    rod.position.set(x, TBL + 0.016 + h / 2, z);
    rod.castShadow = true;
    parent.add(rod);

    // 托板（可选）：顶面贴住元件底面，像一块安装底板
    if (plate) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(plate.w, plate.h, plate.d), mat);
      p.position.set(x, bedY - plate.h / 2, z);
      p.castShadow = true;
      p.receiveShadow = true;
      parent.add(p);
    }

    // 柱夹 + 锁紧旋钮（坐在底座上，立柱从它顶面穿出）
    if (collar) {
      const ch = Math.min(collarH, h * 0.55);
      const collarR = r * 1.62;
      const cy = TBL + 0.019 + ch / 2;
      const col = new THREE.Mesh(
        new THREE.CylinderGeometry(collarR, collarR, ch, 22), mat
      );
      col.position.set(x, cy, z);
      col.castShadow = true;
      parent.add(col);

      if (knob) {
        const kMat = new THREE.MeshStandardMaterial({ color: COL().brass, roughness: 0.36, metalness: 0.85 });
        const kb = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 0.011, 12), kMat);
        kb.rotation.z = Math.PI / 2;
        kb.position.set(x - collarR - 0.004, cy - ch * 0.22, z);
        kb.castShadow = true;
        parent.add(kb);
      }
    }
    return rod;
  }

  // ═══════════════════════════════════════════ 光学平台
  _buildTable() {
    const g = new THREE.Group();
    this.scene.add(g);

    const mat = new THREE.MeshStandardMaterial({
      map: this._tableTexture(), roughness: 0.62, metalness: 0.55,
    });
    mat.map.repeat.set(2.0, 1.8);
    mat.map.wrapS = mat.map.wrapT = THREE.RepeatWrapping;
    const top = new THREE.Mesh(new THREE.BoxGeometry(2.10, 0.055, 1.75), mat);
    top.position.set(-0.10, TBL - 0.0275, -0.05);
    top.receiveShadow = true;
    top.castShadow = true;
    g.add(top);

    const rimMat = new THREE.MeshStandardMaterial({ color: COL().castIron, roughness: 0.7, metalness: 0.4 });
    const rim = new THREE.Mesh(new THREE.BoxGeometry(2.11, 0.05, 1.76), rimMat);
    rim.position.set(-0.10, TBL - 0.062, -0.05);
    g.add(rim);

    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.033, 0.033, 0.55, 16),
          new THREE.MeshStandardMaterial({ color: COL().metalDark, roughness: 0.5, metalness: 0.6 }));
        leg.position.set(-0.10 + sx * 0.90, TBL - 0.36, -0.05 + sz * 0.72);
        leg.castShadow = true;
        g.add(leg);
      }
    }
    this.tableGroup = g;
  }

  /** 光学导轨：所有器件坐在同一条燕尾导轨上（从磁铁一直到 CCD） */
  _buildRail() {
    const g = new THREE.Group();
    this.scene.add(g);
    const y = TBL + 0.014;
    // ★ 长度要够到 CCD 的安装底板（靶面 0.292 + 机身/底板到 ~0.39），
    //   否则最后一块底板悬在导轨外
    const len = 0.88;
    const cx = -0.04;
    const mat = new THREE.MeshStandardMaterial({ color: COL().metalDark, roughness: 0.38, metalness: 0.72 });
    const rail = new THREE.Mesh(new THREE.BoxGeometry(len, 0.016, 0.062), mat);
    rail.position.set(cx, y, 0);
    rail.castShadow = true;
    rail.receiveShadow = true;
    g.add(rail);
    // 燕尾槽
    const groove = new THREE.Mesh(new THREE.BoxGeometry(len, 0.006, 0.020), new THREE.MeshStandardMaterial({ color: 0x1b232b, roughness: 0.7, metalness: 0.3 }));
    groove.position.set(cx, y + 0.009, 0);
    g.add(groove);
    this.railGroup = g;
  }

  // ═══════════════════════════════════════════ 汞灯（★ 竖直灯体，吊夹在极头缝隙里）
  /**
   * 毛细管放电汞灯：灯体**竖直**（轴 ∥ y），放电毛细管的中段正好落在极头缝隙中心
   * （x = X_MAG、y = H、z = 0），所以**发光体仍然在磁场里** —— 这是塞曼分裂的前提，
   * 我们沿 +x（⊥ B）把它取出来，才是"横向观察"。
   *
   * ★ 不再把灯管穿过极头上的通孔、两头各塞一个瓷座（那样看着像被两个极头夹住的签字笔）。
   *   现在灯体由**后侧立杆 + 悬臂 + 卡箍**吊住：支架立在台面上、与磁铁无关，
   *   磁铁沿导轨拉开 145 mm 时灯不动，正好演"发光体离开磁场"。
   */
  _buildLamp() {
    const g = new THREE.Group();
    this.scene.add(g);
    const S = COL();

    const R = 0.0070;              // 玻璃管半径（φ14 毛细管）
    const topY = H + LAMP_L / 2;   // 玻璃管顶端
    const LAMP_Z = -0.190;         // ★ 支架底座在**后侧**（远离默认机位），不挡视线
    const armY = H + 0.115;        // 悬臂高度：越过极头顶（H+0.030）与 N/S 标牌

    // 玻璃外壳（圆头毛细管，竖直）
    const glass = new THREE.Mesh(
      new THREE.CapsuleGeometry(R, LAMP_L - 2 * R, 8, 24),
      new THREE.MeshPhysicalMaterial({
        color: 0xd8ecf4, transparent: true, opacity: 0.18, roughness: 0.05,
        metalness: 0, side: THREE.DoubleSide, depthWrite: false,
      })
    );
    glass.position.set(X_MAG, H, 0);
    g.add(glass);
    this.lampGlass = glass;

    // 发光柱：毛细管里的放电通道（竖直，跨过光轴）
    const core = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0042, 0.0042, LAMP_L * 0.78, 18),
      new THREE.MeshBasicMaterial({ color: S.mercury, transparent: true, opacity: beamAlpha(0.98) })
    );
    core.position.set(X_MAG, H, 0);
    core.userData.__additive = true;
    core.userData.__opacity = 0.98;
    g.add(core);
    this.lampCore = core;

    // 放电辉光（暗室里最显眼的东西）
    const halo = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0135, 0.0135, LAMP_L * 0.86, 20),
      new THREE.MeshBasicMaterial({
        color: S.mercury, transparent: true, opacity: theme.name === 'light' ? 0.26 : 0.34,
        blending: beamBlend(), depthWrite: false,
      })
    );
    halo.position.set(X_MAG, H, 0);
    halo.userData.__additive = true;
    halo.userData.__opacity = 0.34;
    // ★ __soft 必须写在 **material.userData** 上：applyTheme 的 traverse 读的是 o.material.userData
    //   （写在 mesh.userData 只有 _rebuildGlow 的 bead() 看得到，traverse 会照样 ×1.7）
    halo.material.userData.__soft = true;
    g.add(halo);
    this.lampHalo = halo;

    // 灯头（陶瓷灯座，在玻璃管顶上）
    const socket = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0105, 0.0113, 0.026, 20),
      new THREE.MeshStandardMaterial({ color: 0xd9d2c4, roughness: 0.72, metalness: 0.08 })
    );
    socket.position.set(X_MAG, topY + 0.010, 0);
    socket.castShadow = true;
    g.add(socket);

    // ── 支架：底座（后侧台面）→ 立杆 → 悬臂（越过极头顶）→ 竖杆 → 卡箍
    const standMat = new THREE.MeshStandardMaterial({ color: 0x2a333b, roughness: 0.5, metalness: 0.62 });
    // 卡箍用浅一号的钢色：和深色立杆分开，特写下才看得出是"夹子"而不是灯头上扣了个黑方块
    const clampMat = new THREE.MeshStandardMaterial({ color: 0x6b7783, roughness: 0.42, metalness: 0.68 });
    const baseY = TBL + 0.006;
    const clampY = topY + 0.016;

    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.046, 0.012, 28), standMat);
    base.position.set(X_MAG, baseY, LAMP_Z);
    base.castShadow = true;
    base.receiveShadow = true;
    g.add(base);

    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.016, 0.028, 18), standMat);
    hub.position.set(X_MAG, baseY + 0.020, LAMP_Z);
    g.add(hub);

    const postH = armY - (baseY + 0.026);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.0060, 0.0068, postH, 16), standMat);
    post.position.set(X_MAG, baseY + 0.026 + postH / 2, LAMP_Z);
    post.castShadow = true;
    g.add(post);

    // 悬臂：沿 +z 从立杆伸到灯的中轴（z = 0）
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0055, -LAMP_Z, 14), standMat);
    arm.rotation.x = Math.PI / 2;
    arm.position.set(X_MAG, armY, LAMP_Z / 2);
    arm.castShadow = true;
    g.add(arm);

    // 卡箍（抱在灯座上）+ 一颗滚花压紧螺钉
    const clamp = new THREE.Mesh(new THREE.BoxGeometry(0.023, 0.015, 0.023), clampMat);
    clamp.position.set(X_MAG, clampY, 0);
    clamp.castShadow = true;
    g.add(clamp);

    const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0045, 0.009, 12), clampMat);
    knob.rotation.z = Math.PI / 2;
    knob.position.set(X_MAG + 0.0145, clampY, 0);
    g.add(knob);

    const dropH = armY - (clampY + 0.0075);
    const drop = new THREE.Mesh(new THREE.CylinderGeometry(0.0048, 0.0048, dropH, 12), standMat);
    drop.position.set(X_MAG, clampY + 0.0075 + dropH / 2, 0);
    g.add(drop);

    this.lampGroup = g;
  }

  // ═══════════════════════════════════════════ 聚光镜 / 滤光片 / 标准具 / 物镜
  _buildOptics() {
    const g = new THREE.Group();
    this.scene.add(g);
    const S = COL();
    const ringMat = new THREE.MeshStandardMaterial({ color: S.metalDark, roughness: 0.4, metalness: 0.7 });

    // ── 聚光镜（φ48 双凸透镜 f = 100：把毛细管的发散锥形光再多收一点进来）
    // ★ 它不是"准直镜"：等倾环要靠**一整段入射角**才形成（2d·cosθ = kλ）。
    //   真把光准直成平行光，标准具只看到一个角度，焦面上就是一个斑，没有环。
    // ★ 镜座只留两道薄唇边：原来的实心圆柱（r = 28 mm）把玻璃整个包在里面，
    //   3D 里只剩一个"黑筒" —— 学生根本看不出那是透镜，也是"像是两片透镜"的来源。
    const lensR = 0.024, lensH = 0.0052, lensRim = 0.0012;
    const lipR = 0.0014, lipTube = 0.0024;
    // 立柱顶到**唇边外沿**（lensR + lipR + lipTube）再往上插 4 mm，穿过唇边接住镜片
    this._post(g, X_COLL, 0, H - (lensR + lipR + lipTube), {
      r: 0.011, baseR: 0.040, overlap: 0.004,
    });
    const lensProf = [];
    for (let i = 0; i <= 22; i++) {
      const t = i / 22;
      lensProf.push(new THREE.Vector2(lensR * t, lensRim + (lensH - lensRim) * Math.sqrt(Math.max(0, 1 - t * t))));
    }
    for (let i = 22; i >= 0; i--) {
      const t = i / 22;
      lensProf.push(new THREE.Vector2(lensR * t, -(lensRim + (lensH - lensRim) * Math.sqrt(Math.max(0, 1 - t * t)))));
    }
    const collLens = new THREE.Mesh(
      new THREE.LatheGeometry(lensProf, 40),
      new THREE.MeshPhysicalMaterial({
        color: 0xdff2ff, transparent: true, opacity: 0.46, roughness: 0.03,
        metalness: 0, transmission: 0.72, side: THREE.DoubleSide, depthWrite: false,
        clearcoat: 1, clearcoatRoughness: 0.03,
      })
    );
    collLens.rotation.z = Math.PI / 2;
    collLens.position.set(X_COLL, H, 0);
    g.add(collLens);
    this.collLens = collLens;
    for (const sx of [-1, 1]) {
      const lip = new THREE.Mesh(new THREE.TorusGeometry(lensR + 0.0014, 0.0024, 10, 36), ringMat);
      lip.rotation.y = Math.PI / 2;
      lip.position.set(X_COLL + sx * 0.0018, H, 0);
      lip.castShadow = true;
      g.add(lip);
    }

    // ── 546 nm 滤光片（绿色玻璃，同样装在一道薄唇边里，别用实心镜筒包住）
    // 立柱顶到唇边外沿（0.0206 + 0.0022）再插 3 mm
    this._post(g, X_FILT, 0, H - 0.0228, {
      r: 0.010, baseR: 0.038, overlap: 0.003,
    });
    const filt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.019, 0.019, 0.0055, 30),
      new THREE.MeshStandardMaterial({
        color: S.filter, transparent: true, opacity: beamAlpha(0.62),
        roughness: 0.12, metalness: 0.1,
      })
    );
    filt.rotation.z = Math.PI / 2;
    filt.position.set(X_FILT, H, 0);
    filt.userData.__additive = true;
    filt.userData.__opacity = 0.55;
    g.add(filt);
    this.filterMesh = filt;
    for (const sx of [-1, 1]) {
      const lip = new THREE.Mesh(new THREE.TorusGeometry(0.0206, 0.0022, 10, 36), ringMat);
      lip.rotation.y = Math.PI / 2;
      lip.position.set(X_FILT + sx * 0.0028, H, 0);
      lip.castShadow = true;
      g.add(lip);
    }

    // ── F–P 标准具（★ 在磁场之外：它只负责把谱线铺成同心环）
    // ★ 结构：透明圆筒外壳（恒温罩）里装着**两片平板 + 中间的隔离环**，
    //   前端面接一个法兰调整架 —— 外壳做成玻璃的，才能看见里面那两片镜片。
    // ★ 立柱要**对准标准具的中段**：原来顶在筒后 33 mm 的法兰环上，重心明显偏后，
    //   看着像"托着支架尾巴"。现在立柱正对筒中心，顶端加一段**鞍座抱瓦**从下方托住筒。
    // ★ 鞍座固定在台架上（不随倾角转）：筒在瓦里转过 12° 时底点半径不变，仍坐在瓦里。
    const SADDLE_R_OUT = 0.0298;
    const SADDLE_X = 0;          // 鞍座抱在**筒中段**
    const ET_MOUNT_X = -0.033;   // 调整架法兰贴在**筒前端面**（★ 别再放回中段，理由见下）
    this._post(g, X_ETAL + SADDLE_X, 0, H - SADDLE_R_OUT, {
      r: 0.011, baseR: 0.042, overlap: 0.0032,
    });
    const saddle = new THREE.Mesh(
      // 开口圆柱只取底部 ±46°：局部 x=r·sinθ、z=r·cosθ，绕 z 转 90° 后 y=r·sinθ，
      // 底部就是 θ = 3π/2 两侧
      new THREE.CylinderGeometry(SADDLE_R_OUT, SADDLE_R_OUT, 0.030, 40, 1, true,
        Math.PI * 1.5 - 0.80, 1.60),
      new THREE.MeshStandardMaterial({
        color: S.metalDark, roughness: 0.42, metalness: 0.7, side: THREE.DoubleSide,
      })
    );
    saddle.rotation.z = Math.PI / 2;
    saddle.position.set(X_ETAL + SADDLE_X, H, 0);
    saddle.castShadow = true;
    g.add(saddle);
    this.etalonSaddle = saddle;
    const et = new THREE.Group();
    et.position.set(X_ETAL, H, 0);
    g.add(et);
    this.etalon = et;

    // ── 透明圆筒外壳（φ52 × 58，壁厚 2）——开口筒，两侧看得进去
    // ★★ 千万别用 `transmission` 做这个筒：three.js 的透射材质走单独的透射通道，
    //    会被当成不透明物体渲染，加多少 opacity 都是一根**灰白实心管**（里面全看不见）。
    //    要"看得进去"只能用朴素透明 + DoubleSide：双层壁在轮廓处自然加浓，像玻璃管。
    const HOUSING_R = 0.026, HOUSING_L = 0.058;
    const housing = new THREE.Mesh(
      new THREE.CylinderGeometry(HOUSING_R, HOUSING_R, HOUSING_L, 48, 1, true),
      new THREE.MeshPhysicalMaterial({
        color: 0xa6d4ec, transparent: true, opacity: 0.15, roughness: 0.05,
        metalness: 0.0, side: THREE.DoubleSide, depthWrite: false,
        clearcoat: 1, clearcoatRoughness: 0.04,
      })
    );
    housing.rotation.z = Math.PI / 2;
    et.add(housing);
    this.etalonHousing = housing;
    // 两端的金属端盖（短套筒 + 开孔端面）
    const capMat = new THREE.MeshStandardMaterial({ color: S.metalDark, roughness: 0.4, metalness: 0.7 });
    for (const sx of [-1, 1]) {
      const barrel = new THREE.Mesh(
        new THREE.CylinderGeometry(HOUSING_R + 0.0008, HOUSING_R + 0.0008, 0.009, 44, 1, true), capMat
      );
      barrel.rotation.z = Math.PI / 2;
      barrel.position.x = sx * (HOUSING_L / 2 - 0.0045);
      barrel.castShadow = true;
      et.add(barrel);
      const face = new THREE.Mesh(
        new THREE.RingGeometry(0.020, HOUSING_R + 0.0008, 44), capMat.clone()
      );
      face.material.side = THREE.DoubleSide;
      face.rotation.y = Math.PI / 2;
      face.position.x = sx * (HOUSING_L / 2 + 0.0002);
      et.add(face);
    }

    // ── 两片厚平板（φ34 × 10）+ 中间 d = 2.000 mm 的隔离环
    // ★ 平板给 10 mm 实厚才看得出"两块玻璃"；真标准具也是厚板、内表面镀高反膜，
    //   中间只隔一个很矮的 spacer —— 把它们画成 4 mm 薄片就只剩一片"玻璃纸"。
    // ★ 平板用**透射**（transmission）：厚玻璃就该是"实心、能折射背景"的样子，
    //   给 0.4 的普通透明反而只剩几道亮边，整组看着像一根弹簧。
    const plateMat = new THREE.MeshPhysicalMaterial({
      color: 0xcfe9f7, transparent: true, opacity: 0.62, roughness: 0.06,
      metalness: 0, side: THREE.FrontSide, depthWrite: false,
      clearcoat: 1, clearcoatRoughness: 0.05,
    });
    const plateH = 0.010;
    for (const sx of [-1, 1]) {
      const px = sx * ((INSTR.dMM * 1e-3) / 2 + plateH / 2);
      const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, plateH, 36), plateMat);
      plate.rotation.z = Math.PI / 2;
      plate.position.x = px;
      et.add(plate);
      // 极细的磨边线（0.6 mm）：只用来勾出玻璃板的轮廓。
      // ★ 别给粗金属箍 —— 两道亮环叠上 spacer 就是一圈圈"环肋"，像弹簧不像玻璃。
      const edge = new THREE.Mesh(
        new THREE.TorusGeometry(0.017, 0.0006, 5, 36),
        new THREE.MeshStandardMaterial({ color: 0x9fd0e2, roughness: 0.3, metalness: 0.4 })
      );
      edge.rotation.y = Math.PI / 2;
      edge.position.x = px;
      et.add(edge);
    }
    // spacer：一个很矮的圆筒（内表面之间就是那 2 mm 的空气隙）
    const spacer = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0168, 0.0168, INSTR.dMM * 1e-3, 36, 1, true),
      new THREE.MeshStandardMaterial({ color: S.metalDark, roughness: 0.4, metalness: 0.8, side: THREE.DoubleSide })
    );
    spacer.rotation.z = Math.PI / 2;
    et.add(spacer);

    // ── 调整架：法兰**环**（★ 不能画成实心圆盘 —— 实心盘会挡在镜片前面截光）
    // ★★ 调整架必须装在**筒的前端面**（进光侧，x = −33 mm），不能装在筒中段：
    //    ① 中段已经有立柱 + 鞍座抱瓦（r 29.8、跨 x ±15 mm），法兰环（r 19~32、跨 ±3.5 mm）
    //       叠在同一段会**互相穿插** —— 俯视能看见瓦壳从法兰外缘穿出来；
    //    ② 调节螺钉在 r = 25 mm，而筒壁才 26 mm：装在中段时钉子实际**嵌在玻璃壁里**，
    //       轴向 −12~0 mm 又正好骑在前平板（−11~−1 mm）那一段，看着像从镜片两侧穿出来的铜棒；
    //    ③ 两颗斜下的螺钉（210°/330°）紧贴抱瓦上缘（瓦张角 224°~316°），被瓦吃掉半截。
    //    挪到前端后：**托在中间、调在前端**，各司其职；iso 机位（左前 3/4）正好迎着三颗钉头。
    const mount = new THREE.Group();
    mount.position.x = ET_MOUNT_X;
    et.add(mount);
    const FL_R = 0.032, FL_T = 0.007, FL_IN = 0.019;
    const flangeMat = new THREE.MeshStandardMaterial({ color: S.metalDark, roughness: 0.45, metalness: 0.65 });
    const flangeShell = new THREE.Mesh(
      new THREE.CylinderGeometry(FL_R, FL_R, FL_T, 36, 1, true), flangeMat
    );
    flangeShell.rotation.z = Math.PI / 2;
    flangeShell.castShadow = true;
    mount.add(flangeShell);
    for (const sx of [-1, 1]) {
      const face = new THREE.Mesh(new THREE.RingGeometry(FL_IN, FL_R, 36), flangeMat.clone());
      face.material.side = THREE.DoubleSide;
      face.rotation.y = Math.PI / 2;
      face.position.x = (sx * FL_T) / 2;
      mount.add(face);
    }
    // ── 三颗平行度调节螺钉（三点顶压里面的 cell，就是界面上的"两板平行 γ"）
    // ★ 尺寸要落在法兰环带里：环带 r 19~32，钉头 φ9.6（r 4.8）放在 r 25 上 → 20.2~29.8，居中；
    //   杆 φ5.5 穿过法兰朝光源侧总共露 5.8 mm（杆 4 + 头 1.8）。头要**比杆粗一倍**、带平面着色，
    //   才在缩放后像"滚花旋钮"；光杆小圆柱在这个尺寸下只会看成一根铜棒。
    //   ★ 头太大太亮会变成"金蘑菇"抢戏：roughness 0.5 / metalness 0.65 的哑铜才像仪器五金件。
    const knobMat = new THREE.MeshStandardMaterial({ color: S.brass, roughness: 0.5, metalness: 0.65 });
    const knobHeadMat = new THREE.MeshStandardMaterial({
      color: S.brass, roughness: 0.5, metalness: 0.62, flatShading: true,
    });
    const slotMat = new THREE.MeshStandardMaterial({ color: 0x33291a, roughness: 0.68, metalness: 0.4 });
    const SCREW_R = 0.0250;
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + Math.PI / 2;   // 90°/210°/330°：一颗正上、两颗斜下
      const sy = Math.sin(a) * SCREW_R, sz = Math.cos(a) * SCREW_R;
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.00275, 0.00275, 0.010, 14), knobMat);
      rod.rotation.z = Math.PI / 2;
      rod.position.set(-0.0025, sy, sz);
      mount.add(rod);
      // 滚花头：18 边形 + 平面着色，缩到这个尺度才看得出是一粒旋钮
      const head = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0048, 0.0048, 0.0018, 18), knobHeadMat
      );
      head.rotation.z = Math.PI / 2;
      head.position.set(-0.0084, sy, sz);
      mount.add(head);
      // 一字槽：一条薄暗片骑在钉头外端面上，比真挖一道槽省事、看上去一样
      const slot = new THREE.Mesh(new THREE.BoxGeometry(0.0006, 0.0080, 0.0014), slotMat);
      slot.position.set(-0.0094, sy, sz);
      mount.add(slot);
    }
    this.etalonMount = mount;

    // ── 成像物镜（f = 180 mm 镜筒）
    // ★ 镜筒由**抱箍**（下面的 torus 环）夹住，立柱顶到抱箍外沿再插 3.5 mm；
    //   原来柱顶停在镜筒下方 16 mm，镜筒整个悬在半空。
    // ★ 抱箍放在**镜筒正中**（原来偏在右端 24 mm，看着重心歪）
    const objClampX = X_OBJ;
    const objClampR = 0.0205, objClampTube = 0.0030;
    this._post(g, objClampX, 0, H - (objClampR + objClampTube), {
      r: 0.012, baseR: 0.042, overlap: 0.0035,
    });
    const objClamp = new THREE.Mesh(
      new THREE.TorusGeometry(objClampR, objClampTube, 10, 30), ringMat
    );
    objClamp.rotation.y = Math.PI / 2;
    objClamp.position.set(objClampX, H, 0);
    objClamp.castShadow = true;
    g.add(objClamp);
    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.019, 0.019, 0.070, 30),
      new THREE.MeshStandardMaterial({ color: S.metalDark, roughness: 0.34, metalness: 0.76 })
    );
    barrel.rotation.z = Math.PI / 2;
    barrel.position.set(X_OBJ, H, 0);
    barrel.castShadow = true;
    g.add(barrel);
    const focusRing = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0215, 0.0215, 0.012, 30),
      new THREE.MeshStandardMaterial({ color: S.brass, roughness: 0.36, metalness: 0.82 })
    );
    focusRing.rotation.z = Math.PI / 2;
    focusRing.position.set(X_OBJ - 0.010, H, 0);
    g.add(focusRing);
    this.focusRing = focusRing;

    this.opticsGroup = g;
  }

  // ═══════════════════════════════════════════ 永磁铁（极头之间就是汞灯）
  /**
   * 教材用的是**永磁铁**（不是电磁铁）：磁场固定，只能拿特斯拉计去测。
   * 要观察"分裂前"的圆环，就沿导轨把整块磁铁**拉开**，让汞灯离开极头缝隙 ——
   * 这正是教材第 1 步"汞灯先不要进入磁场两极"和第 3 步"推拉永磁铁"的做法。
   */
  _buildMagnet() {
    const g = new THREE.Group();
    this.scene.add(g);
    const S = COL();

    const poleR = 0.030;
    const poleLen = 0.075;
    const poleZ = GAP / 2 + poleLen / 2;
    const ironMat = new THREE.MeshStandardMaterial({ color: 0x6d767e, roughness: 0.44, metalness: 0.74 });
    // 磁路本体用深蓝涂装，和两端的软铁极头分开看
    const yokeMat = new THREE.MeshStandardMaterial({ color: 0x35495e, roughness: 0.5, metalness: 0.58 });

    // 磁轭：底部横梁 + 两根竖臂（U 形），从下方绕过去 —— 不挡光路
    const beamY = TBL + 0.055;
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.070, 0.310), yokeMat);
    beam.position.set(X_MAG, beamY, 0);
    beam.castShadow = true;
    beam.receiveShadow = true;
    g.add(beam);

    for (const sz of [-1, 1]) {
      const armZ = sz * (poleZ + poleLen / 2 + 0.026);
      const armH = H - beamY;
      const armR = 0.028;
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(armR, armR, armH, 28), yokeMat);
      arm.position.set(X_MAG, beamY + armH / 2, armZ);
      arm.castShadow = true;
      g.add(arm);

      // 极头（沿 z 伸向中心，端面相对，中间留 52 mm 缝隙给汞灯）
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(poleR, poleR, poleLen, 30), ironMat);
      pole.rotation.x = Math.PI / 2;
      pole.position.set(X_MAG, H, sz * poleZ);
      pole.castShadow = true;
      pole.receiveShadow = true;
      g.add(pole);

      // 极头根部（短套筒，把极头接到铁芯上）
      // ★ 别做成"上细下粗"的锥：粗端比铁芯还大就会顶进磁路
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(armR, poleR, 0.042, 28), ironMat);
      neck.rotation.x = Math.PI / 2;
      neck.position.set(X_MAG, H, sz * (GAP / 2 + poleLen + 0.021));
      g.add(neck);

      // 极头端面：整块软铁，**不再开灯管穿孔**（灯是竖直吊在缝隙里的，不穿过极头）

      // 磁极标记：磁场从 N 极（−z）穿过缝隙指向 S 极（+z）
      const tag = this._labelSprite(sz < 0 ? 'N' : 'S',
        sz < 0 ? '#ff9d7a' : '#8fd6ff', 'rgba(10,18,24,0.82)', 0.00040);
      tag.position.set(X_MAG, H + 0.046, sz * (GAP / 2 + 0.034));
      g.add(tag);
    }

    // ── 滑车：整块磁铁坐在滑车上（两块侧板夹住导轨），沿导轨推拉
    const carMat = new THREE.MeshStandardMaterial({ color: S.metalDark, roughness: 0.44, metalness: 0.66 });
    for (const sz of [-1, 1]) {
      const side = new THREE.Mesh(new THREE.BoxGeometry(0.215, 0.020, 0.100), carMat);
      side.position.set(X_MAG, TBL + 0.010, sz * 0.086);
      side.castShadow = true;
      side.receiveShadow = true;
      g.add(side);
    }
    // 拉杆 + 滚花手柄
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0055, 0.088, 14), carMat);
    rod.rotation.z = Math.PI / 2;
    rod.position.set(X_MAG - 0.098, beamY + 0.006, 0);
    g.add(rod);
    const grip = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0105, 0.0105, 0.080, 20),
      new THREE.MeshStandardMaterial({ color: 0x1d262e, roughness: 0.66, metalness: 0.28 })
    );
    grip.rotation.x = Math.PI / 2;
    grip.position.set(X_MAG - 0.142, beamY + 0.006, 0);
    grip.castShadow = true;
    g.add(grip);

    this.magnetGroup = g;
  }

  // ═══════════════════════════════════════════ 特斯拉计（B 的唯一来源）
  /**
   * 教材："H（= B）为汞灯处的磁场强度，用特斯拉计测量"。
   * 场是永磁铁给的，读数就是 B 的唯一来源 —— 面板是一张 canvas 纹理，
   * 磁铁推入 / 拉开时数字跟着变（1.042 T ↔ 0.003 T）。
   */
  _buildGaussMeter() {
    const g = new THREE.Group();
    this.scene.add(g);
    this.gaussGroup = g;

    const X = -0.560;
    const Z = 0.250;
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(0.150, 0.082, 0.104),
      new THREE.MeshStandardMaterial({ color: 0xcfcabb, roughness: 0.66, metalness: 0.10 })
    );
    body.position.set(X, TBL + 0.041, Z);
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);

    // 面板（朝 +z，稍稍外移 0.5 mm 避免 z-fighting）
    const cv = document.createElement('canvas');
    cv.width = 288;
    cv.height = 150;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.gaussCanvas = cv;
    this.gaussTex = tex;
    this._paintGauss();
    const panel = new THREE.Mesh(
      new THREE.PlaneGeometry(0.134, 0.070),
      new THREE.MeshBasicMaterial({ map: tex })
    );
    panel.position.set(X, TBL + 0.045, Z + 0.0525);
    g.add(panel);

    // 探头：立杆 + 水平探杆（朝 −x 指向极头缝隙），外加一段引线
    const postMat = new THREE.MeshStandardMaterial({ color: 0x3a444c, roughness: 0.5, metalness: 0.6 });
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.062, 14), postMat);
    post.position.set(X_MAG + 0.115, TBL + 0.031, 0.150);
    g.add(post);
    const probe = new THREE.Mesh(new THREE.CylinderGeometry(0.0028, 0.0028, 0.082, 12),
      new THREE.MeshStandardMaterial({ color: 0x8b949c, roughness: 0.34, metalness: 0.82 }));
    probe.rotation.z = Math.PI / 2;
    probe.position.set(X_MAG + 0.079, TBL + 0.062, 0.150);
    g.add(probe);
    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.0045, 0.009, 0.009),
      new THREE.MeshStandardMaterial({ color: 0x1c242b, roughness: 0.6, metalness: 0.3 }));
    tip.position.set(X_MAG + 0.036, TBL + 0.062, 0.150);
    g.add(tip);

    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(X + 0.030, TBL + 0.030, Z + 0.050),
      new THREE.Vector3(X + 0.070, TBL + 0.008, Z + 0.020),
      new THREE.Vector3(X_MAG + 0.090, TBL + 0.008, 0.170),
      new THREE.Vector3(X_MAG + 0.115, TBL + 0.020, 0.156),
    ]);
    const cable = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 20, 0.0026, 8, false),
      new THREE.MeshStandardMaterial({ color: 0x1b232a, roughness: 0.82, metalness: 0.1 })
    );
    g.add(cable);
  }

  /** 重画特斯拉计面板（磁铁推入 / 拉开时数字要变） */
  _paintGauss() {
    const cv = this.gaussCanvas;
    if (!cv) return;
    const c = cv.getContext('2d');
    const W = cv.width;
    const Hh = cv.height;
    c.fillStyle = '#0c1216';
    c.fillRect(0, 0, W, Hh);
    c.fillStyle = '#7fe0b0';
    c.font = '600 17px ui-monospace, Menlo, monospace';
    c.textAlign = 'left';
    c.fillText('TESLA  METER', 12, 26);
    c.fillStyle = '#9fb4c2';
    c.font = '500 12px ui-monospace, Menlo, monospace';
    c.textAlign = 'right';
    c.fillText('HALL', W - 12, 26);

    const inField = this.state?.magnetIn;
    const B = inField ? INSTR.B0 : 0.003;
    c.fillStyle = inField ? '#8dffa8' : '#5c7484';
    c.font = '600 62px ui-monospace, Menlo, monospace';
    c.textAlign = 'left';
    c.fillText(B.toFixed(3), 12, 100);
    c.font = '600 26px ui-monospace, Menlo, monospace';
    c.fillText('T', W - 34, 100);

    c.fillStyle = '#7f93a1';
    c.font = '500 12px ui-sans-serif, system-ui, "Microsoft YaHei", sans-serif';
    c.fillText(inField ? '探头在两极之间 · B 稳定' : '磁铁已拉开 · 无磁场', 12, 128);
    if (this.gaussTex) this.gaussTex.needsUpdate = true;
  }

  // ═══════════════════════════════════════════ 偏振片（可插入 / 可旋转）
  /**
   * 实物是"可升起的检偏器"：一块 φ60 的偏振膜嵌在滚花圆环里，
   * 圆环上有一个手柄 —— 拧手柄就是绕光轴转透振方向。
   * 刻度盘固定不动，膜上的**双箭头**指示当前透振方向；
   * 刻度盘上那条青色短刻线标的是 **B 的方向**（θ 就从这里量起）。
   *
   * polOn = false：整个圆盘沿立柱降下去，让开光路。
   */
  _buildPolarizer() {
    const g = new THREE.Group();
    this.scene.add(g);
    const S = COL();

    // ── 固定件：底座 + 升降导轨
    // ★★ 导轨必须整根待在**光轴后侧（z < 0）**：原来立柱立在 z = 0 也就是光轴上，
    //    还一直顶到光轴上方 4 mm —— 从侧面看就是一根黑柱**横穿光束**，
    //    观感上"偏振片把光挡住了"就是这个来的（真实光学升降台也是把导轨放在光路背后，
    //    再用一根横臂从下方托住镜架）。
    const RAIL_Z = -0.058;
    const RAIL_X = X_POL - 0.012;
    const RAIL_TOP = H + 0.026;   // 露出光轴 26 mm 就够（滑车顶 H−0.028）；太高像根旗杆
    this._cyl(g, { r: 0.040, h: 0.018, x: RAIL_X, y: TBL + 0.010, z: RAIL_Z, color: S.metalDark });
    const railH = RAIL_TOP - (TBL + 0.016);
    this._case(g, {
      w: 0.016, h: railH, d: 0.016, x: RAIL_X, y: TBL + 0.016 + railH / 2, z: RAIL_Z,
      color: S.metalDark, rough: 0.38, metal: 0.72,
    });

    // 升降滑车（初始跟在"拔出"位置，避免首帧从光路里弹下去）
    const car = new THREE.Group();
    car.position.set(X_POL, H - 0.086 * this.polSlide, 0);
    g.add(car);
    this.polCar = car;

    // 滑车抱住导轨 → 横臂 → 竖臂 → 抱箍（★ 全部在光轴**下方/后方**，不进光束）
    const SLIDE_Y = -0.052;
    this._case(car, {
      w: 0.030, h: 0.048, d: 0.028, x: RAIL_X - X_POL, y: SLIDE_Y, z: RAIL_Z,
      color: S.metalDark, rough: 0.4, metal: 0.72,
    });
    // 横臂：从导轨横着伸到镜架正下方（z 从导轨到镜架后缘）
    this._case(car, {
      w: 0.012, h: 0.012, d: 0.052, x: RAIL_X - X_POL, y: SLIDE_Y, z: RAIL_Z / 2 - 0.002,
      color: S.metalDark, rough: 0.4, metal: 0.72,
    });
    // 竖臂：把横臂接到托座
    this._case(car, {
      w: 0.012, h: 0.024, d: 0.012, x: RAIL_X - X_POL, y: -0.045, z: -0.008,
      color: S.metalDark, rough: 0.4, metal: 0.72,
    });
    // 托座：把滚花环**从下面托住**（像个马鞍，顶面压进环底 2 mm）
    // ★ 不用"整圈抱箍"：抱箍会在圆盘外再套一圈，看着像双环；托座只在下方，
    //   孔径方向完全空着，光路清清楚楚。
    this._case(car, {
      w: 0.028, h: 0.016, d: 0.030, x: -0.001, y: -0.0425, z: 0,
      color: S.metalDark, rough: 0.4, metal: 0.72,
    });

    // 滚花外环
    const ring = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0356, 0.0356, 0.013, 48),
      new THREE.MeshStandardMaterial({ color: 0x2b343c, roughness: 0.44, metalness: 0.74 })
    );
    ring.rotation.z = Math.PI / 2;
    ring.castShadow = true;
    car.add(ring);
    // 滚花：一圈小凸棱
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * TAU;
      const knurl = new THREE.Mesh(
        new THREE.BoxGeometry(0.0132, 0.0016, 0.0022),
        new THREE.MeshStandardMaterial({ color: 0x3c4750, roughness: 0.5, metalness: 0.7 })
      );
      knurl.position.set(0, Math.sin(a) * 0.0356, Math.cos(a) * 0.0356);
      knurl.rotation.x = -a;
      car.add(knurl);
    }

    // ── 刻度盘（固定）：刻线 + "B" 基准线
    const dialTex = this._tex(512, 512, (c, W) => {
      const cx = W / 2;
      const rOut = 254;
      const rIn = 204;
      c.clearRect(0, 0, W, W);
      // 环底
      c.beginPath();
      c.arc(cx, cx, rOut, 0, TAU);
      c.arc(cx, cx, rIn, 0, TAU, true);
      c.fillStyle = '#141b21';
      c.fill();
      // 刻线：每 15° 一条，主刻度（每 45°）更长更亮
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * TAU;
        const major = i % 3 === 0;
        const r1 = major ? 212 : 232;
        const r2 = rOut - 5;
        c.beginPath();
        c.moveTo(cx + Math.cos(a) * r1, cx - Math.sin(a) * r1);
        c.lineTo(cx + Math.cos(a) * r2, cx - Math.sin(a) * r2);
        c.strokeStyle = major ? 'rgba(214,232,244,0.86)' : 'rgba(160,182,196,0.5)';
        c.lineWidth = major ? 5 : 3;
        c.stroke();
      }
      // 内圈细环
      c.beginPath();
      c.arc(cx, cx, rIn + 4, 0, TAU);
      c.strokeStyle = 'rgba(180,200,214,0.35)';
      c.lineWidth = 2;
      c.stroke();
      // ★ B 方向基准：画布左侧 = 局部 −x = 磁场方向（画在环带里，别超出内缘）
      c.beginPath();
      c.moveTo(cx - 210, cx);
      c.lineTo(cx - 250, cx);
      c.strokeStyle = '#4fd1ff';
      c.lineWidth = 11;
      c.lineCap = 'round';
      c.stroke();
      c.beginPath();
      c.moveTo(cx - 252, cx);
      c.lineTo(cx - 234, cx - 11);
      c.lineTo(cx - 234, cx + 11);
      c.closePath();
      c.fillStyle = '#4fd1ff';
      c.fill();
    });
    const dial = new THREE.Mesh(
      new THREE.RingGeometry(0.0286, 0.0353, 64),
      new THREE.MeshBasicMaterial({ map: dialTex, transparent: true, side: THREE.DoubleSide, depthWrite: false })
    );
    dial.rotation.y = Math.PI / 2;
    dial.position.x = 0.0069;
    car.add(dial);
    this.polDial = dial;

    // ★ B 方向指示臂（青色，**固定不动**）
    //   与铜色手柄同尺寸、同半径：θ = 0 时两根杆重合，转过 θ 后两杆的夹角就是 θ。
    //   刻度盘画布左侧（局部 −x）经 rotation.y=90° 后指向世界 +z = B 的方向。
    const bArm = new THREE.Group();
    bArm.position.set(0.0069, 0, 0);
    car.add(bArm);
    const bMat = new THREE.MeshBasicMaterial({ color: COL().fieldArrow });
    const bRod = new THREE.Mesh(new THREE.CylinderGeometry(0.0030, 0.0030, 0.020, 12), bMat);
    bRod.rotation.x = Math.PI / 2;
    bRod.position.set(0, 0, 0.0445);
    bRod.userData.__additive = true;
    bArm.add(bRod);
    const bBall = new THREE.Mesh(new THREE.SphereGeometry(0.0046, 14, 10), bMat);
    bBall.position.set(0, 0, 0.0555);
    bArm.add(bBall);
    this.polBMark = bArm;

    // ── 偏振膜 + 透振轴双箭头（绕光轴自转）
    const spin = new THREE.Group();
    car.add(spin);
    this.polSpin = spin;

    const filmTex = this._tex(512, 512, (c, W) => {
      const cx = W / 2;
      const R = 252;
      c.clearRect(0, 0, W, W);
      const grd = c.createRadialGradient(cx, cx, 20, cx, cx, R);
      grd.addColorStop(0, '#33485a');
      grd.addColorStop(0.72, '#1d2f3c');
      grd.addColorStop(1, '#152129');
      c.beginPath();
      c.arc(cx, cx, R, 0, TAU);
      c.fillStyle = grd;
      c.fill();
      // 同心细圈（偏振膜的分区标记）
      for (let r = 60; r < R; r += 46) {
        c.beginPath();
        c.arc(cx, cx, r, 0, TAU);
        c.strokeStyle = 'rgba(150,190,210,0.13)';
        c.lineWidth = 1.6;
        c.stroke();
      }
      // 透振方向双箭头（画布"上" = 局部 +y）
      const amber = '#ffc35a';
      c.strokeStyle = amber;
      c.fillStyle = amber;
      c.lineWidth = 13;
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(cx, 96);
      c.lineTo(cx, 416);
      c.stroke();
      c.beginPath();
      c.moveTo(cx, 44); c.lineTo(cx - 30, 106); c.lineTo(cx + 30, 106);
      c.closePath(); c.fill();
      c.beginPath();
      c.moveTo(cx, 468); c.lineTo(cx - 30, 406); c.lineTo(cx + 30, 406);
      c.closePath(); c.fill();
      // 中心十字（光轴）
      c.strokeStyle = 'rgba(226,242,250,0.75)';
      c.lineWidth = 4;
      c.beginPath(); c.moveTo(cx - 26, cx); c.lineTo(cx + 26, cx); c.stroke();
    });
    // ★ 膜必须是**半透明**的：偏振片本来就是"能透光的片"，画成一个不透明的深色圆盘，
    //   光束会在盘面处被整段吃掉 —— 观感上就是"光到偏振片就断了、右边那段不贴着它"。
    //   给 0.5 的透明度 + depthWrite false，additive 的光束才能从膜里透出来、连成一条。
    const film = new THREE.Mesh(
      new THREE.CircleGeometry(0.0286, 64),
      new THREE.MeshStandardMaterial({
        map: filmTex, transparent: true, opacity: 0.44, roughness: 0.34, metalness: 0.22,
        side: THREE.DoubleSide, depthWrite: false,
      })
    );
    film.rotation.y = Math.PI / 2;
    film.position.x = 0.0074;
    spin.add(film);
    this.polFilm = film;

    // 手柄（★ 一眼看出它在转：手柄跟着透振轴一起绕光轴走）
    const grip = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0044, 0.0044, 0.018, 14),
      new THREE.MeshStandardMaterial({ color: S.brass, roughness: 0.34, metalness: 0.86 })
    );
    grip.position.set(0.0055, 0.0358, 0);
    grip.castShadow = true;
    spin.add(grip);
    // 手柄末端的小球
    const ball = new THREE.Mesh(
      new THREE.SphereGeometry(0.0052, 14, 10),
      new THREE.MeshStandardMaterial({ color: S.brass, roughness: 0.3, metalness: 0.88 })
    );
    ball.position.set(0.0055, 0.0465, 0);
    spin.add(ball);
    this.polGrip = grip;

    this.polarizerGroup = g;
  }

  // ═══════════════════════════════════════════ CCD
  _buildCamera() {
    const g = new THREE.Group();
    this.scene.add(g);
    const S = COL();

    // ★ 相机先坐在一块**安装底板**上，立柱穿过底板插进机身 8 mm：
    //   原来柱顶比机壳底低 6 mm，相机凭空浮着。
    const ccdX = X_CCD + 0.048;
    this._post(g, ccdX, 0, H - 0.039, {
      r: 0.013, baseR: 0.045, overlap: 0.008,
      plate: { w: 0.100, h: 0.012, d: 0.092 },
    });

    this._case(g, { w: 0.075, h: 0.078, d: 0.078, x: ccdX, y: H, color: S.metalDark, rough: 0.45, metal: 0.55 });

    // 镜头接口（朝 −x）
    const mount = new THREE.Mesh(
      new THREE.CylinderGeometry(0.019, 0.019, 0.014, 26),
      new THREE.MeshStandardMaterial({ color: S.metal, roughness: 0.35, metalness: 0.8 })
    );
    mount.rotation.z = Math.PI / 2;
    mount.position.set(X_CCD + 0.0075, H, 0);   // 卡口端面在靶面后 0.5 mm
    g.add(mount);

    // 靶面（前端，朝 −x）：CCD 芯片，暗红发亮
    const chip = new THREE.Mesh(
      new THREE.CircleGeometry(0.011, 26),
      new THREE.MeshBasicMaterial({ color: S.mercury, transparent: true, opacity: beamAlpha(0.18) })
    );
    chip.rotation.y = -Math.PI / 2;
    chip.position.set(X_CCD, H, 0);             // ★ 靶面本身就是焦面，别再往里缩 3.5 mm
    chip.userData.__additive = true;
    chip.userData.__opacity = 0.18;
    g.add(chip);
    this.chipGlow = chip;

    // 目镜筒（后端）+ 螺旋测微器：教材第 6 步"在测微目镜后端旋动手轮，
    // 监视器里十字刻度线随之移动"—— 手轮就在筒的侧面
    const tube = new THREE.Mesh(
      new THREE.CylinderGeometry(0.017, 0.017, 0.052, 22),
      new THREE.MeshStandardMaterial({ color: S.metalDark, roughness: 0.5, metalness: 0.55 })
    );
    tube.rotation.z = Math.PI / 2;
    tube.position.set(X_CCD + 0.088, H, 0);
    g.add(tube);

    // 测微器本体（沿 z 伸出机壳）+ 滚花鼓轮 + 手轮
    const micMat = new THREE.MeshStandardMaterial({ color: 0x3b454d, roughness: 0.42, metalness: 0.66 });
    const mic = new THREE.Mesh(new THREE.CylinderGeometry(0.0085, 0.0085, 0.030, 20), micMat);
    mic.rotation.x = Math.PI / 2;
    mic.position.set(X_CCD + 0.050, H - 0.010, 0.050);
    g.add(mic);
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.0125, 0.0125, 0.016, 24),
      new THREE.MeshStandardMaterial({ color: 0x9aa3ab, roughness: 0.34, metalness: 0.86 }));
    drum.rotation.x = Math.PI / 2;
    drum.position.set(X_CCD + 0.050, H - 0.010, 0.072);
    g.add(drum);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const line = new THREE.Mesh(
        new THREE.BoxGeometry(0.0016, 0.0016, 0.014),
        new THREE.MeshBasicMaterial({ color: 0x11181d })
      );
      line.position.set(X_CCD + 0.050 + Math.cos(a) * 0.0122, H - 0.010 + Math.sin(a) * 0.0122, 0.0795);
      g.add(line);
    }
    const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.0105, 0.0105, 0.009, 20),
      new THREE.MeshStandardMaterial({ color: 0x1e262d, roughness: 0.7, metalness: 0.2 }));
    knob.rotation.x = Math.PI / 2;
    knob.position.set(X_CCD + 0.050, H - 0.010, 0.0845);
    g.add(knob);
    this.micDrum = drum;

    const led = new THREE.Mesh(
      new THREE.SphereGeometry(0.0028, 10, 8),
      new THREE.MeshBasicMaterial({ color: S.mint })
    );
    led.position.set(X_CCD + 0.040, H + 0.044, 0.028);
    led.userData.__additive = true;
    led.userData.__opacity = 1;
    g.add(led);

    this.cameraGroup = g;
  }

  // ═══════════════════════════════════════════ 光束
  /** r1 = 起点半径，r2 = 终点半径（可做锥形发散光） */
  _makeBeam(color, r1, opacity, r2 = r1) {
    const geo = new THREE.CylinderGeometry(r2, r1, 1, 12, 1, true);
    geo.translate(0, 0.5, 0);
    // 浅色主题下光束走 NormalBlending，透明度必须压住 —— 否则白底上变成一条实心绿塑料
    const mat = new THREE.MeshBasicMaterial({
      color, transparent: true,
      opacity: theme.name === 'light' ? Math.min(0.20, opacity * 0.62) : opacity,
      blending: beamBlend(), depthWrite: false, side: THREE.DoubleSide,
    });
    mat.userData.__additive = true;
    mat.userData.__soft = true;          // 见 applyTheme：透明度自己管，不要 ×1.7
    mat.userData.__opacity = opacity;
    // ★ 光束（additive）要排在透明件**之后**画：否则偏振膜、玻璃片先画、光后过不来，
    //   视觉上就是"光到偏振片就断了、右边那段接不上"。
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
    // 浅色主题下光束用浅绿：深绿在浅灰台面上会糊成一条实心色带
    const col = theme.name === 'light' ? 0x8adfb0 : COL().mercury;
    // 灯 → 聚光镜：从毛细管侧面发出来的发散光
    const b1 = this._makeBeam(col, 0.0042, 0.26, 0.0110);
    // 聚光镜 → 滤光片 → 偏振片 → 标准具：收拢后的锥形光（含一组入射角）
    const b2 = this._makeBeam(col, 0.0095, 0.34, 0.0080);
    // 标准具 → 物镜 → CCD：成像光束
    const b3 = this._makeBeam(col, 0.0075, 0.26, 0.0042);
    this.beams = [b1, b2, b3];
    for (const b of this.beams) this.beamGroup.add(b);
    this._layoutBeams();
  }

  _layoutBeams() {
    if (!this.beams) return;
    const [b1, b2, b3] = this.beams;
    const on = this.state.showBeam && this.state.lampOn;
    // ★ 聚光镜处两段必须**穿过镜片搭接**：原来 b1 停在镜前 11 mm、b2 从镜后 11 mm 起，
    //   中间 22 mm 完全没有光柱，从侧面看就是"光在聚光镜两侧被截断"。
    //   现在 b1 伸进玻璃 3 mm、b2 从镜前 7 mm 起（重叠 4 mm），光柱在镜片里是连着的。
    this._orientBeam(b1, [X_MAG + 0.007, H, 0], [X_COLL - 0.0040, H, 0]);
    // ★ 接缝取**同一个 x**（且落在镜片玻璃里）：重叠会在 additive 下叠成一块惨白亮斑，
    //   留缝又成黑带 —— 同点相接两样都没有，接缝被玻璃和唇边挡住看不见。
    this._orientBeam(b2, [X_COLL - 0.0040, H, 0], [X_ETAL - 0.029, H, 0]);
    this._orientBeam(b3, [X_ETAL + 0.029, H, 0], [X_CCD, H, 0]);
    this.beamGroup.visible = on;
  }

  // ═══════════════════════════════════════════ 磁场方向箭头
  _buildField() {
    this.fieldGroup = new THREE.Group();
    this.scene.add(this.fieldGroup);
    this._rebuildField();
  }

  _rebuildField() {
    const g = this.fieldGroup;
    if (!g) return;
    while (g.children.length) {
      const m = g.children.pop();
      if (m.geometry) m.geometry.dispose();
      if (m.material) m.material.dispose();
    }
    const col = COL().fieldArrow;
    const y = H + 0.056;               // 在极头上方一点，不跟缝隙里的灯打架
    const z0 = -0.150;
    const z1 = 0.150;
    for (const dx of [-0.024, 0.024]) {
      // 杆
      const len = (z1 - z0) - 0.013;
      const rod = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0015, 0.0015, len, 8),
        new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: beamAlpha(0.62), blending: beamBlend(), depthWrite: false })
      );
      rod.rotation.x = Math.PI / 2;
      rod.position.set(X_MAG + dx, y, (z0 + z1) / 2);
      rod.userData.__additive = true;
      rod.userData.__opacity = 0.62;
      g.add(rod);

      // 箭头（指向 +z）
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(0.0042, 0.014, 10),
        new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: beamAlpha(0.82), blending: beamBlend(), depthWrite: false })
      );
      cone.rotation.x = Math.PI / 2;
      cone.position.set(X_MAG + dx, y, z1 - 0.006);
      cone.userData.__additive = true;
      cone.userData.__opacity = 0.82;
      g.add(cone);
    }
    g.visible = !!this.state.showField && !!this.state.magnetIn;
  }

  // ═══════════════════════════════════════════ 状态 → 场景
  setState(patch) {
    Object.assign(this.state, patch);
    const S = this.state;

    // 标准具倾角：真实值只有几度，画出来看不出 → 视觉放大（真值仍在物理里）
    // ★★ 光轴沿 x、筒轴线也是 x，所以两个倾角各对应一条**横向**轴，别再用 x 轴：
    //    ① αx（水平，环心右移）→ 法线要在 x-z 平面内偏 → 绕 **y**（x̂ 绕 +y 转到 −z，
    //       故正 αx 取 −y 角，环心才朝 +z 即视场右侧走）；
    //    ② αy（竖直，环心上下）→ 法线在 x-y 平面内偏 → 绕 **z**（+z 角把 x̂ 抬向 +y）。
    //       视场里 my = cy − S.cy·pxMM（屏幕 y 向下），所以 **cy>0 是向上**；
    //       环心朝哪，法线就朝哪偏（光沿法线方向入射才正中透射峰）→ 正 αy 取 **+z** 角。
    //       ★ 旧代码在这里取了 −z（注释里错写成"cy>0 是向下"），结果拖 αy 时筒身点头
    //         方向与环心位移相反 —— 只看数值永远发现不了，得盯筒身。
    //    ③ 绕 **x** 只是整根筒绕光轴自转（法线原地不动，环心不动），永远不要拿来当倾角。
    //    ★ 别只看数值对不对：这条错了图上看不出（2D 环图由 cx/cy 独立算），
    //      只有盯筒身才会发现「拖 αy 筒只自转、拖 αx 筒在上下点头」。
    if (this.etalon) {
      const k = (Math.PI / 180) * VISMUL;
      this.etalon.rotation.y = -S.ax * k;
      this.etalon.rotation.z = S.ay * k;
      this.etalon.rotation.x = 0;      // 自转留给"两板楔角方位"，不跟倾角混
    }
    // 物镜调焦环转一点
    if (this.focusRing) this.focusRing.position.x = X_OBJ - 0.010 + S.focus * 0.004;

    // ★ 偏振片：θ 绕光轴自转（双箭头 + 手柄一起走），插入/拔出靠升降
    if (this.polSpin) this.polSpin.rotation.x = ((90 - S.theta) * Math.PI) / 180;
    this._updateLabel('pol', S.polOn
      ? `偏振片 ${Math.round(S.theta)}°`
      : '偏振片（移出）');
    this._updateLabel('lamp', S.magnetIn ? '汞灯（在磁场中）' : '汞灯（不在磁场中）');
    this._updateLabel('mag', S.magnetIn ? '永磁铁（推到位）' : '永磁铁（已拉开）');

    // 电流 → 线圈发热发亮（教材版没有线包，改成"磁铁推入到位"才让磁场箭头出现）
    const wasIn = this._gaussShown;
    if (wasIn !== !!S.magnetIn) {
      this._gaussShown = !!S.magnetIn;
      this._paintGauss();
    }
    if (this.fieldGroup) this.fieldGroup.visible = S.showField && !!S.magnetIn;

    if (this.lampCore) this.lampCore.visible = S.lampOn;
    if (this.lampHalo) this.lampHalo.visible = S.lampOn;
    if (this.chipGlow) this.chipGlow.visible = S.lampOn;
    if (this.beamGroup) this.beamGroup.visible = S.showBeam && S.lampOn;
    this._layoutBeams();
  }

  _rebuildGlow() {
    const S = COL();
    const bead = (mesh, hex) => {
      if (!mesh) return;
      mesh.material.color.setHex(hex);
      mesh.material.opacity = beamAlpha(mesh.userData.__opacity ?? 1);
      mesh.material.blending = beamBlend();
      mesh.material.needsUpdate = true;
    };
    bead(this.lampCore, S.mercury);
    bead(this.lampHalo, S.mercury);
    bead(this.filterMesh, S.filter);
    bead(this.chipGlow, S.mercury);
  }

  // ═══════════════════════════════════════════ 标签
  /** 标签精灵；返回的 sprite 上挂了 redraw(txt)，用于 θ 这种会变的文字 */
  _labelSprite(text, colorFg, colorBg, k = 0.00058) {
    const cv = document.createElement('canvas');
    cv.width = 16; cv.height = 54;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex, transparent: true, depthTest: false, depthWrite: false,
    }));

    const paint = (txt) => {
      const font = '600 30px ui-sans-serif, system-ui, "Microsoft YaHei", sans-serif';
      const probe = cv.getContext('2d');
      probe.font = font;
      const w = Math.ceil(probe.measureText(txt).width) + 20;
      cv.width = w;
      cv.height = 54;
      const c = cv.getContext('2d');
      c.font = font;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = colorBg;
      const r = 14;
      c.beginPath();
      c.moveTo(r, 2); c.lineTo(w - r, 2); c.quadraticCurveTo(w - 2, 2, w - 2, r);
      c.lineTo(w - 2, 52 - r); c.quadraticCurveTo(w - 2, 52, w - r, 52);
      c.lineTo(r, 52); c.quadraticCurveTo(2, 52, 2, 52 - r);
      c.lineTo(2, r); c.quadraticCurveTo(2, 2, r, 2);
      c.closePath();
      c.fill();
      c.strokeStyle = colorFg;
      c.globalAlpha = 0.35;
      c.lineWidth = 2;
      c.stroke();
      c.globalAlpha = 1;
      c.fillStyle = colorFg;
      c.fillText(txt, w / 2, 28);

      tex.needsUpdate = true;
      spr.scale.set(w * k, 54 * k, 1);
      spr.userData.text = txt;
    };
    spr.userData.paint = paint;
    paint(text);
    return spr;
  }

  _buildLabels() {
    // [key, 文字（函数形式 = 会变）, x, y, z]
    this.labelSpecs = [
      ['lamp', () => (this.state.magnetIn ? '汞灯（在磁场中）' : '汞灯（不在磁场中）'), X_MAG, H + 0.150, 0],
      ['coll', '聚光镜 f = 100', X_COLL - 0.022, H - 0.126, 0],
      ['filt', '546 nm 滤光片', X_FILT, H + 0.146, 0],
      // ★ 标签放在 H−0.152：偏振片拔出去以后圆盘底在 H−0.122，label 再高就会压在盘面上
      ['pol', () => (this.state.polOn ? `偏振片 ${Math.round(this.state.theta)}°` : '偏振片（移出）'), X_POL, H - 0.152, 0],
      ['etalon', 'F–P 标准具 d = 2.000 mm', X_ETAL, H + 0.146, 0],
      ['obj', '成像物镜 f = 180 mm', X_OBJ, H + 0.084, 0],
      ['ccd', '测微目镜', X_CCD + 0.058, H + 0.140, 0],
      ['mag', () => (this.state.magnetIn ? '永磁铁（推到位）' : '永磁铁（已拉开）'), X_MAG, H - 0.196, 0],
      ['gauss', '特斯拉计', -0.560, TBL + 0.096, 0.250],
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

  /** 只更新某个标签的文字（不重建 sprite，拖滑杆时不闪） */
  _updateLabel(key, text) {
    const s = this.labelByKey?.[key];
    if (!s) return;
    if (s.userData.text === text) return;
    s.userData.paint(text);
  }

  // ═══════════════════════════════════════════ 视图 / 循环
  /**
   * 自动取景：把 8 个角投影到 NDC，按最大偏离迭代缩放距离。
   * ★ 只框仪器，不框台面（2.1×1.75 的台面会把相机逼到 4 m 外）。
   */
  _frameContent(azDeg, elDeg, pad = 0.84, biasY = 0, groups = null) {
    const box = new THREE.Box3();
    for (const g of groups || [this.lampGroup, this.opticsGroup, this.magnetGroup, this.polarizerGroup, this.cameraGroup]) {
      if (!g) continue;
      g.updateMatrixWorld(true);
      box.expandByObject(g);
    }
    if (box.isEmpty() || !Number.isFinite(box.min.x)) {
      box.set(new THREE.Vector3(-0.45, -1.05, -0.18), new THREE.Vector3(0.40, -0.65, 0.18));
    }
    const c = box.getCenter(new THREE.Vector3());
    const tgt = c.clone().add(new THREE.Vector3(0, biasY, 0));

    const az = (azDeg * Math.PI) / 180;
    const el = (elDeg * Math.PI) / 180;
    const dir = new THREE.Vector3(
      Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)
    ).normalize();

    const v = new THREE.Vector3();
    let d = 1.6;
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
      // 全景：从左前方的 3/4 视角看整条光路；biasY 让装置上移避开左下浮窗
      iso: () => this._frameContent(30, 24, 0.68, 0.10),
      // 俯视：看清"光轴 ⊥ B"（汞灯竖直吊在极头之间，光横向取出）
      top: () => this._frameContent(4, 70, 0.72, 0),
      // 永磁铁特写：从左后上方斜看 —— 缝里的汞灯 + 左右极头 + N/S 标记
      // ★ 不沿极头轴线（z）看：那样两个极头会叠成一根"管"，看不出缝隙
      magnet: () => this._frameContent(-38, 20, 0.72, 0, [this.magnetGroup, this.lampGroup]),
      // 偏振片特写：目标跟着滑车走（升起 / 降下都框得住），从进光侧斜看
      polar: () => {
        const y = this.polCar ? this.polCar.position.y : H;
        // ★ 必须"偏得多、离得近"：标准具就在下游 110 mm（φ52），
        //   机位太正对光轴时它会顶在镜头前、把偏振片整个框进它的端盖里。
        return { pos: [X_POL + 0.205, y + 0.115, 0.195], tgt: [X_POL, y, 0] };
      },
      // CCD 特写：从**进光侧**斜看镜头接口与靶面（从背后看只能看到机壳）
      cam: { pos: [X_CCD - 0.21, H + 0.12, 0.17], tgt: [X_CCD + 0.02, H, 0] },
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
  }

  setView(name) {
    const r = this._viewDef(name);
    this.currentView = name;
    this._syncLabelVisibility();
    this._camTween = {
      from: this.camera.position.clone(),
      to: r.pos,
      fromT: this.controls.target.clone(),
      toT: r.tgt,
      t: 0,
    };
  }

  _syncLabelVisibility() {
    if (!this.labels) return;
    const close = this.currentView === 'magnet' || this.currentView === 'cam' || this.currentView === 'polar';
    for (const l of this.labels) l.visible = !close;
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

    // 偏振片升降（插入 / 移出光路）—— 缓动，看得出是"滑进去"的
    if (this.polCar) {
      const tgt = this.state.polOn ? 0 : 1;
      if (Math.abs(this.polSlide - tgt) > 0.002) {
        this.polSlide += (tgt - this.polSlide) * 0.16;
      } else {
        this.polSlide = tgt;
      }
      this.polCar.position.y = H - 0.086 * this.polSlide;
      // 正在看偏振片特写时，镜头跟着它一起升降
      if (this.currentView === 'polar') {
        const dy = (this.polCar.position.y - this.controls.target.y) * 0.22;
        this.controls.target.y += dy;
        this.camera.position.y += dy;
      }
    }

    // 永磁铁推拉（沿导轨）—— 缓动，看得出是"整块磁铁滑开"
    // ★ 整组位移：子件坐标仍是绝对世界坐标，改 group.position 即可
    if (this.magnetGroup) {
      const tgtM = this.state.magnetIn ? 0 : 1;
      if (Math.abs(this.magSlide - tgtM) > 0.002) {
        this.magSlide += (tgtM - this.magSlide) * 0.16;
      } else {
        this.magSlide = tgtM;
      }
      this.magnetGroup.position.x = -MAG_SLIDE * this.magSlide;
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
  dispose() {
    this.disposed = true;
    this.renderer.dispose();
  }
}

export { X_ETAL, H as AXIS_H };
