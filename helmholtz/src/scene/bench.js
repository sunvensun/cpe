/**
 * 3D 亥姆霍兹线圈磁场测量实验台（three.js）
 * ══════════════════════════════════════════════════════════════════════════
 * 台面布置（TBL = −1.15 为台面高度，x 向右、z 向前、y 向上）：
 *
 *        恒流源                       特斯拉计
 *    ┌───────────┐                ┌───────────┐
 *    └───┬───┬───┘                └─────┬─────┘   ← 接线柱（走线带 z = ZBUS 在机箱前脸之外）
 *  ┌──────────────────────────────────────────────────┐ ← 网格板（水平，穿过线圈公共轴线）
 *  │ · · · · · · · · ▼ · · · · · · · · · · · · · · · │    霍尔探头坐在板面上沿轴线移动
 *  └──────────────────────────────────────────────────┘
 *            │   ±1  ╭─┴─╮   ±1  ╭─┴─╮  ±1         ← 两个线圈（R = 100 mm，间距 = R）
 *            └───────│ ◯ │───────│ ◯ │───────      ← 每只线圈两个端子：进线 / 出线
 *                    ╰───╯       ╰───╯
 *
 * 五处需要特别说明的实现：
 *
 * ① **世界坐标 ↔ 物理坐标**：`XW(x) = x · WM`（WM = 12 世界单位/米）是全项目唯一的换算入口。
 *    线圈半径 100 mm → 1.20 世界单位，线圈位于 x = ±0.6（间距 = R ✓）。
 *    改显示比例只需改 WM 一个常数。
 *
 * ② **磁感线是数值追踪出来的**：用 Biot–Savart（core/magnet.js 的 pairVector）
 *    做 RK4 流线追踪，起点取在**该接线方式对应的对称轴**上 (x_c, ρ₀)，
 *    沿场方向积分直到闭合或越界，再镜像出另一半。
 *    换接线方式后场变了，必须整组重追（`_rebuildFieldLines`）—— 不重追就会画出
 *    "单线圈却长着亥姆霍兹的磁感线"这种错图。追踪结果静态缓存，不参与每帧更新。
 *
 * ③ **网格板是一块水平坐标板**：板面刚好托住霍尔探头，使探头**感应面的中心落在轴线上**
 *    （`PLATE_TOP = AXIS_Y − HEAD_H/2`）。板顶贴一张 1 万像素级的方格纹理，
 *    1/5/10/50 mm 分级、x 与 z 都标刻度，探头随位置横贯一条琥珀指示线 —— 板面刻度即读数。
 *    四条支腿把板撑到台面，板宽刻意收在 z = ±50 mm，落在两线圈圆环的空当里，不与线包相交。
 *
 * ④ **探头位置带一根会动的信号线**：那根线的一端固定在会移动的探头尾柄上，
 *    位置一变就要重拉（`reshapeTube`，内部必须先 dispose 旧几何，否则漏显存）。
 *
 * ⑤ **接线是真接上去的**：仪器端子取的是**世界坐标**（`_addPost().userData.top` 给的是
 *    父节点局部坐标，必须再加仪器组的位移），走线带 z 也必须落在两台仪器的前脸之外。
 *    四组线（串联 / 只左 / 只右 / 探头）按接线方式切换可见性 —— 换接线时"线也跟着换"。
 *
 * 读数面板一律**平铺在箱体顶面**（与「电表的改装与校准」「声速的测量」保持同一套读法）。
 * ══════════════════════════════════════════════════════════════════════════
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  drawSourcePanel, drawMeterPanel, SRC_CANVAS, MTR_CANVAS, SRC_KNOB, MTR_KNOB,
} from '../ui/panel.js';
import {
  clamp, TAU, pairField, pairVector, centerFieldOf, centerXOf,
  COIL_R, COIL_GAP, I_MAX, I_DEFAULT, WIRING,
} from '../core/magnet.js';
import { theme } from '../ui/theme.js';

// ═══════════════════════════════════════════ 几何常数
const TBL = -1.15;                     // 台面高度
const WM = 12;                         // 世界单位 / 米（全项目唯一比例）
const COIL_RW = COIL_R * WM;           // 线圈半径（世界）= 1.20
const COIL_CX = (COIL_GAP / 2) * WM;   // 线圈所在 x（世界）= ±0.60
const TUBE_R = 0.145;                  // 线包截面半径（世界）
const AXIS_Y = TBL + 1.62;             // 轴线高度（世界）= 0.47
const POST_Z = 0.50;                   // 线圈立柱的 z 偏移（让开中间的网格板）

// ── 网格板：水平放置、板面穿过两线圈的公共轴线
//    尺寸先按**毫米**定，再换成世界单位 —— 板面尺寸与纹理刻度共用这一对数，
//    免得两处单位打架（踩过一次：纹理收到世界坐标，mm 范围变成 ±1920）
const PLATE_XMM = 160;                 // x 半长（mm）→ 板面 320 mm
const PLATE_ZMM = 50;                  // z 半宽（mm）→ 板面 100 mm（落在圆环空当内）
const PLATE_HX = (PLATE_XMM / 1e3) * WM;   // 世界 x 半长 = 1.92
const PLATE_HZ = (PLATE_ZMM / 1e3) * WM;   // 世界 z 半宽 = 0.60
const PLATE_T = 0.055;                 // 板厚
const HEAD_H = 0.15;                   // 霍尔探头本体高
const HEAD_HX = 0.050, HEAD_HZ = 0.095;// 探头本体的 x / z 半尺寸
const PLATE_TOP = AXIS_Y - HEAD_H / 2; // 板顶面：探头坐上去后感应面中心正好在轴线上
const PLATE_Y = PLATE_TOP - PLATE_T / 2;
const PROBE_R = 0.030;                 // 探头尾柄半径
const XW = (x) => x * WM;              // 物理位置 / m → 世界 x

const SRC = { x: -2.55, z: -1.45, w: 1.40, h: 0.52, d: 0.88 };   // 恒流源
const MTR = { x: 2.45, z: -1.42, w: 1.30, h: 0.46, d: 0.82 };    // 特斯拉计
const WIRE = { coil: 0x8a6a44, probe: 0x6396a8, spare: 0x4a5a66 }; // 导线配色

// ── 线圈引线端子：两个端子相对线圈圆心各偏 ±TERM_DX（x 向）
const TERM_DX = 0.16;
const TERM_Z = 0.78;                    // 端子在 z 上的位置（立柱后方，走线从背后引）
// ── 走线带：必须在两台仪器的**前脸之外**，否则线会从机箱内部穿过去
//    （恒流源前脸 z = −1.01、特斯拉计前脸 z = −1.01，故取 −0.93）
const ZBUS = -0.93;
const YBUS = TBL + 0.38;                // 走线高度（≈ 仪器接线柱同高）

// B(x) 剖面带：基线在轴上方，高度 ∝ B，以 I = 500 mA 的中心场为满幅
const PROF_Y0 = AXIS_Y + 0.16;
const PROF_H = 0.52;
const PROF_N = 220;
const PROF_X0 = -1.75, PROF_X1 = 1.75;      // 世界 x 范围（±146 mm）

// 指示色跟着主题走；外壳 / 金属 / 玻璃是**实物**，浅色下取同值。
const COL = theme.scene.colors;

// 混合方式与不透明度必须**在创建材质处**按主题决定：磁感线这组材质
// 只在首次建场 / 换接线时重建，光在 applyTheme() 里 traverse 改一次是留不住的。
const fieldBlend = () => (theme.name === 'light' ? THREE.NormalBlending : THREE.AdditiveBlending);
// 浅色下光柱没了"加法发光"的膨胀感，只剩一条几像素宽的半透明线 —— 把不透明度抬上去
const fieldAlpha = (a) => (theme.name === 'light' ? Math.min(1, a * 2.6) : a);

export class HelmholtzBench {
  constructor(canvas) {
    this.canvas = canvas;
    this.disposed = false;
    this.mode = 'bi';              // 'bi'（B–I 关系）| 'bx'（B–x 分布）
    this.paused = false;
    this.time = 0;

    this.state = {
      I: I_DEFAULT, x: 0, B: 0, B0: centerFieldOf(WIRING.PAIR, { I: I_DEFAULT }),
      hold: false, probeLocked: false, wiring: WIRING.PAIR,
    };

    this._sig = {};                // 各面板的重绘签字
    this._probeCableX = null;

    this._initRenderer();
    this._initScene();
    this._buildCoils();
    this._buildGridPlate();
    this._buildSource();
    this._buildMeter();
    this._buildWires();
    this._buildFieldLines();
    this._buildProfile();
    this._buildProbeTag();

    this.setMode('bi');
    this.resize();
    this.setView('iso', { instant: true });
    this.animate();
  }

  // ═══════════════════════════════════════════ 基础设施
  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
  }

  _initScene() {
    const w = this.canvas.clientWidth || 900;
    const h = this.canvas.clientHeight || 640;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(42, w / h, 0.01, 140);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.62;
    this.controls.maxDistance = 26;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(0.0, AXIS_Y, -0.40);
    this.controls.update();

    this.hemi = new THREE.HemisphereLight(0xeaf4ff, 0x101a22, theme.scene.hemi);
    this.scene.add(this.hemi);

    const key = new THREE.DirectionalLight(0xffffff, theme.scene.key);
    key.position.set(4.0, 6.4, 5.0);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 28;
    const sc = key.shadow.camera;
    sc.left = -7; sc.right = 7; sc.top = 7; sc.bottom = -7;
    sc.updateProjectionMatrix();
    this.scene.add(key);
    this.keyLight = key;

    const rim = new THREE.DirectionalLight(0x35d6ff, theme.scene.rim);
    rim.position.set(-5.0, 2.8, -4.4);
    this.scene.add(rim);
    this.rimLight = rim;

    const fill = new THREE.PointLight(0x7aa6ff, 0.5, 20, 2);
    fill.position.set(0, -2.4, 3.6);
    this.scene.add(fill);

    const table = new THREE.Mesh(
      new THREE.BoxGeometry(9.0, 0.12, 5.6),
      new THREE.MeshStandardMaterial({ color: theme.scene.table, roughness: 0.9, metalness: 0.06 })
    );
    table.position.set(0, TBL - 0.06, -0.05);
    table.receiveShadow = true;
    this.scene.add(table);
    this.table = table;
    this.tableMat = table.material;

    this._makeGrid();
  }

  /**
   * 台面网格。`GridHelper` 把颜色**烘进顶点色**，改材质的 color 是无效的 ——
   * 所以切主题只能整块 dispose 重建，并把"台面网格"开关的可见状态接回去。
   */
  _makeGrid() {
    const S = theme.scene;
    const visible = this.grid ? this.grid.visible : true;
    if (this.grid) {
      this.scene.remove(this.grid);
      this.grid.geometry.dispose();
      this.grid.material.dispose();
    }
    const grid = new THREE.GridHelper(9.0, 24, S.gridMajor, S.gridMinor);
    grid.position.set(0, TBL + 0.003, -0.05);
    grid.material.transparent = true;
    grid.material.opacity = S.gridOpacity;
    grid.visible = visible;
    this.scene.add(grid);
    this.grid = grid;
  }

  /**
   * 切换主题：只动**环境层** —— 台面、网格、曝光与灯光强度。
   * 仪器外壳、线包、有机玻璃骨架是"实物"，颜色不换。
   */
  applyTheme() {
    const S = theme.scene;
    if (this.tableMat) this.tableMat.color.setHex(S.table);
    if (this.renderer) this.renderer.toneMappingExposure = S.exposure;
    if (this.hemi) this.hemi.intensity = S.hemi;
    if (this.keyLight) this.keyLight.intensity = S.key;
    if (this.rimLight) this.rimLight.intensity = S.rim;
    this._makeGrid();
    // 磁感线的颜色与混合方式是建材质时定死的，换主题必须整组重追
    this._rebuildFieldLines();
    // 剖面带只建一次，直接改材质即可（三角带的顶点色没有被烘进颜色）
    if (this.profileRibbon) {
      const m = this.profileRibbon.material;
      m.color.setHex(COL.amber);
      m.blending = fieldBlend();
      m.opacity = fieldAlpha(0.95);
      m.needsUpdate = true;
    }
  }

  // ═══════════════════════════════════════════ 通用零件
  _case(parent, { w, h, d, x = 0, y = 0, z = 0, color = COL.caseA, rough = 0.52, metal = 0.42 }) {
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
      new THREE.LineBasicMaterial({ color: 0x54646f, transparent: true, opacity: 0.5 })
    );
    edge.position.copy(body.position);
    parent.add(edge);
    return body;
  }

  /** 生成一块面板画布 + 纹理，返回句柄 */
  _makePanelCanvas(cv) {
    const canvas = document.createElement('canvas');
    canvas.width = cv.w; canvas.height = cv.h;
    const ctx = canvas.getContext('2d');
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return { canvas, ctx, tex, cv };
  }

  /** 顶面平铺面板（等比缩放，绝不拉伸） */
  _addTopPanel(parent, cv, { L, padX = 0.06, padZ = 0.045, lift = 0.006 }) {
    const p = this._makePanelCanvas(cv);
    const maxW = Math.max(0.24, L.w - padX * 2);
    const maxD = Math.max(0.18, L.d - padZ * 2);
    const s = Math.min(maxW / cv.w, maxD / cv.h);
    const pw = cv.w * s, ph = cv.h * s;
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(pw, ph),
      new THREE.MeshBasicMaterial({ map: p.tex })
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(0, TBL + L.h + lift, 0);
    parent.add(mesh);
    return { ...p, mesh, pw, ph };
  }

  /** 画布像素 → 顶面面板上的世界坐标 */
  _panelPos(panel, px, py, lift = 0) {
    return new THREE.Vector3(
      (px / panel.cv.w - 0.5) * panel.pw,
      panel.mesh.position.y + lift,
      (py / panel.cv.h - 0.5) * panel.ph
    );
  }

  /** 立式圆柱旋钮（axis 决定轴向） */
  _addKnob(parent, { x, y, z, r, h, axis = 'y', color = 0x2b3540 }) {
    const grp = new THREE.Group();
    grp.position.set(x, y, z);
    if (axis === 'z') grp.rotation.x = Math.PI / 2;
    if (axis === 'x') grp.rotation.z = Math.PI / 2;
    parent.add(grp);
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.55 });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.94, h, 28), mat);
    body.castShadow = true;
    grp.add(body);
    const ptr = new THREE.Mesh(
      new THREE.BoxGeometry(0.014, 0.010, r * 1.02),
      new THREE.MeshBasicMaterial({ color: COL.amber })
    );
    ptr.position.set(0, h / 2 + 0.004, -r * 0.5);
    grp.add(ptr);
    const hub = new THREE.Mesh(
      new THREE.CylinderGeometry(r * 0.20, r * 0.20, h + 0.012, 16),
      new THREE.MeshStandardMaterial({ color: 0x0f161c, roughness: 0.6, metalness: 0.4 })
    );
    grp.add(hub);
    return grp;
  }

  /** 接线柱：底座 + 铜柱 + 顶帽 */
  /**
   * 接线柱。返回的是 Group，`userData.top` 是**柱顶帽中心**。
   *
   * ⚠️ `userData.top` 用的是**父节点的局部坐标**！仪器都挂在自己的 Group 下
   *    （`g.position.set(SRC.x, 0, SRC.z)`），所以取出来必须再加上那个位移才是
   *    世界坐标 —— 走线是画在场景根节点上的，混用会让线头悬在半空、接不到柱子上。
   *    早期就是这么错的：线头落在场景中央，看上去"没接线"。
   */
  _addPost(parent, { x, y, z, h = 0.11, r = 0.028, color = COL.amber }) {
    const grp = new THREE.Group();
    grp.position.set(x, y, z);
    parent.add(grp);
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(r * 1.7, r * 1.9, 0.028, 18),
      new THREE.MeshStandardMaterial({ color: 0x1b2831, roughness: 0.6, metalness: 0.4 })
    );
    base.position.y = 0.014;
    base.castShadow = true;
    grp.add(base);
    const post = new THREE.Mesh(
      new THREE.CylinderGeometry(r, r, h, 16),
      new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.85 })
    );
    post.position.y = 0.028 + h / 2;
    post.castShadow = true;
    grp.add(post);
    const cap = new THREE.Mesh(
      new THREE.SphereGeometry(r * 1.25, 16, 12),
      new THREE.MeshStandardMaterial({ color, roughness: 0.3, metalness: 0.9 })
    );
    cap.position.y = 0.028 + h;
    grp.add(cap);
    grp.userData.top = new THREE.Vector3(x, y + 0.028 + h, z);
    return grp;
  }

  // ═══════════════════════════════════════════ 亥姆霍兹线圈
  /**
   * 两个完全相同的线圈，**各带两个引线端子**：
   *   termIn   电流从恒流源进来的一端（暖铜色）
   *   termOut  电流流回恒流源（或流向下一只线圈）的一端（冷灰色）
   * 两端相对线圈圆心的 x 偏移是 ±T2_TERM，于是
   *   串联时 A.out 与 B.in 正好面对面（连线最短）；
   *   单线圈时恒流源的正负两极就分别落在同一只线圈的两个端子上。
   * 未参与通电的那一只会整体变暗 —— 一眼看出"它没接进回路"。
   */
  _buildCoils() {
    const g = new THREE.Group();
    this.scene.add(g);
    this.coils = [];
    this.coilMats = [];
    this.coilParts = [];

    for (const sign of [-1, 1]) {
      const cx = sign * COIL_CX;
      const one = new THREE.Group();
      one.position.set(cx, AXIS_Y, 0);
      g.add(one);

      // ── 线包：三圈叠起来才像"绕组"而不是一个细圆环
      const mats = [];
      for (const [rr, col] of [[0, COL.copper], [0.055, 0x9c5f3c], [-0.055, 0xc07e52]]) {
        const mat = new THREE.MeshStandardMaterial({
          color: col, roughness: 0.42, metalness: 0.72,
          emissive: COL.copper, emissiveIntensity: 0.05,
        });
        mat.userData.baseColor = new THREE.Color(col);
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(COIL_RW, TUBE_R * 0.62, 14, 96),
          mat
        );
        ring.rotation.y = Math.PI / 2;             // 环平面 ⊥ x 轴
        ring.position.x = rr;
        ring.castShadow = true;
        ring.receiveShadow = true;
        one.add(ring);
        mats.push(mat);
        this.coilMats.push(mat);
      }

      // ── 骨架：线包外侧的一圈绝缘环
      const frameMat = new THREE.MeshStandardMaterial({
        color: 0x2d3a45, roughness: 0.62, metalness: 0.42,
        transparent: true, opacity: 0.30,
      });
      const frame = new THREE.Mesh(
        new THREE.TorusGeometry(COIL_RW, TUBE_R, 14, 96),
        frameMat
      );
      frame.rotation.y = Math.PI / 2;
      one.add(frame);

      // ── 两根立柱（z = ±POST_Z，让开中间的网格板）
      const topY = AXIS_Y - Math.sqrt(COIL_RW * COIL_RW - POST_Z * POST_Z);
      for (const zs of [-1, 1]) {
        const h = topY - TBL;
        this._case(g, {
          w: 0.17, h, d: 0.17, x: cx, y: TBL + h / 2, z: zs * POST_Z,
          color: 0x22303a, rough: 0.62, metal: 0.38,
        });
        // 顶部的橡胶托块
        this._case(g, {
          w: 0.22, h: 0.05, d: 0.22, x: cx, y: topY + 0.022, z: zs * POST_Z,
          color: 0x141d24, rough: 0.85, metal: 0.15,
        });
      }

      // ── 两个引线端子（在两只立柱之间、线圈正下方的 z 处）
      const tIn = this._addPost(g, {
        x: cx - TERM_DX, y: TBL + 0.42, z: -TERM_Z, h: 0.10, r: 0.026, color: COL.termIn,
      });
      const tOut = this._addPost(g, {
        x: cx + TERM_DX, y: TBL + 0.42, z: -TERM_Z, h: 0.10, r: 0.026, color: COL.termOut,
      });
      // 端子挂牌：用"线圈号 + 端子号"标注（颜色已经区分进/出，
      // 不要再写 +/− —— 串联时 A2 与 B1 之间是中间节点，不是正负极）
      const labIn = this._makeTermLabel(sign < 0 ? 'A1' : 'B1');
      labIn.position.set(cx - TERM_DX, TBL + 0.70, -TERM_Z);
      g.add(labIn);
      const labOut = this._makeTermLabel(sign < 0 ? 'A2' : 'B2');
      labOut.position.set(cx + TERM_DX, TBL + 0.70, -TERM_Z);
      g.add(labOut);

      one.userData.termIn = tIn.userData.top;
      one.userData.termOut = tOut.userData.top;
      one.userData.terminal = tIn.userData.top;      // 老字段保留，兼容旧探针
      one.userData.label = sign < 0 ? 'A' : 'B';

      this.coilParts.push({ group: one, mats, frameMat, cx });
      this.coils.push(one);
    }
    this.coilGroup = g;
  }

  /** 端子上的小字牌（Sprite），标出"进 / 出" */
  _makeTermLabel(text) {
    const cv = document.createElement('canvas');
    cv.width = 128; cv.height = 64;
    const c = cv.getContext('2d');
    c.fillStyle = 'rgba(9,17,23,0.82)';
    const r = 12, pad = 3;
    c.beginPath();
    if (c.roundRect) c.roundRect(pad, pad, cv.width - pad * 2, cv.height - pad * 2, r);
    else c.rect(pad, pad, cv.width - pad * 2, cv.height - pad * 2);
    c.fill();
    c.strokeStyle = 'rgba(53,214,255,0.5)';
    c.lineWidth = 3;
    c.stroke();
    c.font = '700 40px "JetBrains Mono", Consolas, monospace';
    c.fillStyle = '#cfe6f2';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(text, cv.width / 2, cv.height / 2 + 2);

    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex, transparent: true, depthWrite: false,
    }));
    sp.scale.set(0.30, 0.15, 1);
    sp.renderOrder = 998;
    return sp;
  }

  // ═══════════════════════════════════════════ 网格板 / 探头
  /**
   * 一块水平放置的坐标网格板，板面穿过两线圈的公共轴线，四条支腿撑到台面。
   * 霍尔探头坐在板面上、沿轴线移动；板顶印 1/5/10/50 mm 方格与 x、z 刻度，
   * 探头底下跟着一条横贯板面的琥珀指示线，位置直接读板上的刻度。
   */
  _buildGridPlate() {
    const g = new THREE.Group();
    this.scene.add(g);
    this.plateGroup = g;

    // ── 板体：顶面贴方格纹理（自发光，暗底上看得清），四周与底面是深色收边
    const gridTex = makeGridTexture(-PLATE_XMM, PLATE_XMM, -PLATE_ZMM, PLATE_ZMM);
    this.plateTex = gridTex;
    const edgeMat = new THREE.MeshStandardMaterial({
      color: 0x1a2630, roughness: 0.52, metalness: 0.28,
    });
    const faceMat = new THREE.MeshStandardMaterial({
      map: gridTex, roughness: 0.40, metalness: 0.16,
      emissiveMap: gridTex, emissive: 0xffffff, emissiveIntensity: 0.50,
    });
    // BoxGeometry 的材质顺序：+x, −x, +y, −y, +z, −z
    const plate = new THREE.Mesh(
      new THREE.BoxGeometry(PLATE_HX * 2, PLATE_T, PLATE_HZ * 2),
      [edgeMat, edgeMat, faceMat, edgeMat, edgeMat, edgeMat]
    );
    plate.position.set(0, PLATE_Y, 0);
    plate.castShadow = true;
    plate.receiveShadow = true;
    g.add(plate);
    this.plateMesh = plate;

    // ── 四条支腿（板底 → 台面）+ 脚垫
    const legH = PLATE_Y - PLATE_T / 2 - TBL;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const lx = sx * (PLATE_HX - 0.16);
        const lz = sz * (PLATE_HZ - 0.14);
        this._case(g, {
          w: 0.13, h: legH, d: 0.13, x: lx, y: TBL + legH / 2, z: lz,
          color: 0x22303a, rough: 0.58, metal: 0.40,
        });
        this._case(g, {
          w: 0.19, h: 0.035, d: 0.19, x: lx, y: TBL + 0.018, z: lz,
          color: 0x141d24, rough: 0.88, metal: 0.12,
        });
      }
    }

    // ── 探头总成（整体沿 x 平移，y 方向不动）
    const car = new THREE.Group();
    g.add(car);
    this.probeCar = car;

    // 本体：中心卡在轴线上，底面刚好落在板面
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(HEAD_HX * 2, HEAD_H, HEAD_HZ * 2),
      new THREE.MeshStandardMaterial({
        color: 0x141d26, roughness: 0.46, metalness: 0.42,
        emissive: COL.cyan, emissiveIntensity: 0.16,
      })
    );
    body.position.set(0, AXIS_Y, 0);
    body.castShadow = true;
    car.add(body);
    this.probeHead = body;

    // 两侧的感应面圆片（法线沿 x —— 要测的就是轴向磁场 B_x）
    for (const s of [-1, 1]) {
      const face = new THREE.Mesh(
        new THREE.CircleGeometry(0.055, 24),
        new THREE.MeshBasicMaterial({ color: COL.cyan, transparent: true, opacity: 0.55 })
      );
      face.rotation.y = (s * Math.PI) / 2;
      face.position.set(s * (HEAD_HX + 0.003), AXIS_Y, 0);
      car.add(face);
    }

    // 尾柄：信号线从这里引出
    const grip = new THREE.Mesh(
      new THREE.CylinderGeometry(PROBE_R, PROBE_R * 1.18, 0.11, 16),
      new THREE.MeshStandardMaterial({ color: 0x2b3843, roughness: 0.5, metalness: 0.5 })
    );
    grip.position.set(0, AXIS_Y + HEAD_H / 2 + 0.055, -0.035);
    grip.castShadow = true;
    car.add(grip);

    // 板面上的位置指示线：横贯板面，与两侧的 x 刻度相交即读出探头位置
    const cursor = new THREE.Mesh(
      new THREE.BoxGeometry(0.016, 0.008, PLATE_HZ * 2 - 0.06),
      new THREE.MeshBasicMaterial({ color: COL.amber, transparent: true, opacity: 0.8 })
    );
    cursor.position.set(0, PLATE_TOP + 0.007, 0);
    car.add(cursor);
    this.probeCursor = cursor;
  }

  // ═══════════════════════════════════════════ 恒流源
  _buildSource() {
    const g = new THREE.Group();
    g.position.set(SRC.x, 0, SRC.z);
    this.scene.add(g);
    this.srcGroup = g;

    this._case(g, { w: SRC.w, h: SRC.h, d: SRC.d, x: 0, y: TBL + SRC.h / 2, z: 0 });

    const panel = this._addTopPanel(g, SRC_CANVAS, { L: SRC, padX: 0.07, padZ: 0.05 });
    this.srcPanel = panel;

    // 电流调节旋钮 —— 落在面板上预留的那个圆孔里（同一个 _panelPos 换算）
    const kp = this._panelPos(panel, SRC_KNOB.px, SRC_KNOB.py, 0.036);
    this.srcKnob = this._addKnob(g, {
      x: kp.x, y: kp.y, z: kp.z, r: 0.105, h: 0.075, axis: 'y',
    });

    // 前面板两个输出接线柱（记世界坐标 —— 走线在场景根节点下画）
    const srcOff = new THREE.Vector3(SRC.x, 0, SRC.z);
    this.srcTerm = {};
    for (const [k, px] of [['pos', -0.40], ['neg', 0.40]]) {
      this.srcTerm[k] = this._addPost(g, {
        x: px, y: TBL + 0.30, z: SRC.d / 2 - 0.02, h: 0.085, r: 0.026,
      }).userData.top.clone().add(srcOff);
    }
    // 面板上标出"+" "−"，免得接线时靠猜
    this.srcTermPos = this.srcTerm.pos.clone();
  }

  // ═══════════════════════════════════════════ 特斯拉计
  _buildMeter() {
    const g = new THREE.Group();
    g.position.set(MTR.x, 0, MTR.z);
    this.scene.add(g);
    this.mtrGroup = g;

    this._case(g, { w: MTR.w, h: MTR.h, d: MTR.d, x: 0, y: TBL + MTR.h / 2, z: 0 });
    this.mtrPanel = this._addTopPanel(g, MTR_CANVAS, { L: MTR, padX: 0.07, padZ: 0.05 });

    const mk = this._panelPos(this.mtrPanel, MTR_KNOB.px, MTR_KNOB.py, 0.032);
    this.mtrKnob = this._addKnob(g, {
      x: mk.x, y: mk.y, z: mk.z, r: 0.090, h: 0.062, axis: 'y', color: 0x37474f,
    });

    // 探头信号输入接线柱（记世界坐标 —— 探头那根线在场景根节点下画）
    this.mtrTerm = this._addPost(g, {
      x: -0.38, y: TBL + 0.28, z: MTR.d / 2 - 0.02, h: 0.080, r: 0.026, color: COL.termOut,
    }).userData.top.clone().add(new THREE.Vector3(MTR.x, 0, MTR.z));
  }

  // ═══════════════════════════════════════════ 导线
  /**
   * 一共画四组线，按接线方式切换可见性 —— 换接线时线也跟着换，不是"画上去好看"：
   *
   *   pair   源「+」→ A 进线端 ；A 出线端 → B 进线端（串联）；B 出线端 → 源「−」
   *   left   源「+」→ A 进线端 ；A 出线端 → 源「−」
   *   right  源「+」→ B 进线端 ；B 出线端 → 源「−」
   *   探头线  探头尾柄 → 特斯拉计输入柱（常显；探头一动就重拉）
   *
   * 所有端点都取自仪器/线圈**真实接线柱的世界坐标** —— 早期版本把仪器组的
   * 局部坐标当世界坐标用，线头落在场景中央，看上去就是"根本没接线"。
   */
  _buildWires() {
    const g = new THREE.Group();
    this.scene.add(g);
    this.wireGroup = g;

    const sp = this.srcTerm.pos;            // 世界坐标
    const sn = this.srcTerm.neg;
    const A = this.coils[0].userData;       // 左线圈（x = −R/2）
    const B = this.coils[1].userData;       // 右线圈（x = +R/2）

    /**
     * 跨设备引线：端点 → 离开机箱前脸 → 落到走线带 → 沿走线带过去 → 上到目标端子。
     * 走线带 z 必须在两台仪器前脸之外，否则线会横穿机箱内部。
     */
    const lead = (from, to) => [
      from.clone(),
      new THREE.Vector3(from.x, from.y, from.z + 0.20),
      new THREE.Vector3(from.x, YBUS, ZBUS),
      new THREE.Vector3(from.x * 0.45 + to.x * 0.55, YBUS, ZBUS),
      new THREE.Vector3(to.x, YBUS, ZBUS),
      new THREE.Vector3(to.x, YBUS, to.z - 0.13),
      new THREE.Vector3(to.x, to.y - 0.055, to.z - 0.055),
      to.clone(),
    ];

    /** 短连接（同一台设备内部 / 两只线圈之间）：走一条自然的下垂弧 */
    const link = (from, to) => [
      from.clone(),
      new THREE.Vector3(from.x, from.y - 0.10, from.z - 0.06),
      new THREE.Vector3((from.x + to.x) / 2, YBUS - 0.10, from.z - 0.14),
      new THREE.Vector3(to.x, to.y - 0.10, to.z - 0.06),
      to.clone(),
    ];

    // 每组线是一个数组，切换接线时整组一起 visible
    this.wires = { pair: [], left: [], right: [] };
    const mk = (pts, bucket) => {
      const m = makeTube(pts, 0.017, WIRE.coil);
      g.add(m);
      this.wires[bucket].push(m);
      return m;
    };

    // ① 两线圈串联（亥姆霍兹）
    mk(lead(sp, A.termIn), 'pair');
    mk(link(A.termOut, B.termIn), 'pair');
    mk(lead(B.termOut, sn), 'pair');

    // ② 只给左线圈供电
    mk(lead(sp, A.termIn), 'left');
    mk(lead(A.termOut, sn), 'left');

    // ③ 只给右线圈供电
    mk(lead(sp, B.termIn), 'right');
    mk(lead(B.termOut, sn), 'right');

    // ④ 探头 → 特斯拉计（一端随探头移动，位置变了要重拉）
    this.wireProbe = makeTube(this._probeCablePoints(0), 0.011, WIRE.probe);
    g.add(this.wireProbe);
    this._probeCableX = 0;

    this.setWiring(WIRING.PAIR);
  }

  /**
   * 探头信号线的控制点（随探头位置 x 变化）：
   * 从尾柄出来 → 贴板面沿 z ≈ −0.45 的走线带向 +x 靠 → 越过板右端下台 → 特斯拉计输入柱。
   * 走线带刻意贴在板面上（y = PLATE_TOP + 0.024），不会从板里穿过去。
   */
  _probeCablePoints(x) {
    const wx = XW(x);
    const yOn = PLATE_TOP + 0.024;
    const xExit = PLATE_HX - 0.06;
    const t = this.mtrTerm || new THREE.Vector3(2.07, TBL + 0.31, -1.03);
    return [
      new THREE.Vector3(wx, AXIS_Y + HEAD_H / 2 + 0.11, -0.035),
      new THREE.Vector3(wx, AXIS_Y + HEAD_H / 2 + 0.01, -0.15),
      new THREE.Vector3(wx, yOn + 0.02, -0.30),
      new THREE.Vector3((wx + xExit) / 2, yOn, -0.45),
      new THREE.Vector3(xExit, yOn, -0.46),
      new THREE.Vector3(PLATE_HX + 0.10, PLATE_TOP - 0.16, -0.62),
      new THREE.Vector3(1.62, TBL + 0.42, -0.82),
      new THREE.Vector3(t.x - 0.26, t.y - 0.06, t.z + 0.26),
      t.clone(),
    ];
  }

  // ═══════════════════════════════════════════ 磁感线（数值追踪，静态）
  _buildFieldLines() {
    const g = new THREE.Group();
    this.scene.add(g);
    this.fieldLineGroup = g;

    const mat = new THREE.MeshBasicMaterial({
      color: COL.cyan, transparent: true, opacity: fieldAlpha(0.30),
      // ★ 加法混合在白底上直接饱和成白 —— 暗室里磁感线是"发光的青线"，
      //   浅色主题下不换混合方式就是一整组看不见的雾。
      depthWrite: false, blending: fieldBlend(),
    });
    this.fieldLineMat = mat;

    // 起点取在**轴线**上不同 ρ₀：靠内的向外散开、靠外的绕成闭合环。
    // 单线圈的对称轴在它自己的圆心（不是几何中心），起点 x 要跟着搬。
    const w = this.wiring || WIRING.PAIR;
    const xc = centerXOf(w, { gap: COIL_GAP });
    for (const r0 of [0.048, 0.072, 0.086, 0.093, 0.0975]) {
      const { pts, closed } = traceFieldLine(xc, r0, { wiring: w });
      if (pts.length < 8) continue;
      const full = closed ? pts : mirrorBack(pts, xc);   // 未闭合的补出另一半
      for (const zSign of [1, -1]) {
        const curve = resample(full, 150).map(([x, r]) => (
          new THREE.Vector3(XW(x), AXIS_Y, zSign * r * WM)
        ));
        const geo = new THREE.TubeGeometry(
          new THREE.CatmullRomCurve3(curve), Math.min(160, curve.length * 2), 0.009, 5, false
        );
        const m = new THREE.Mesh(geo, mat);
        m.frustumCulled = false;
        g.add(m);
      }
    }
  }

  // ═══════════════════════════════════════════ B(x) 剖面带
  _buildProfile() {
    const g = new THREE.Group();
    this.scene.add(g);
    this.profileGroup = g;

    // 基线
    const base = new THREE.Mesh(
      new THREE.BoxGeometry(PROF_X1 - PROF_X0 + 0.10, 0.012, 0.030),
      new THREE.MeshBasicMaterial({ color: 0x2b6f8f, transparent: true, opacity: 0.55 })
    );
    base.position.set((PROF_X0 + PROF_X1) / 2, PROF_Y0, 0);
    g.add(base);

    // 曲线带
    this.profileRibbon = makeRibbon(PROF_N, COL.amber);
    g.add(this.profileRibbon);

    // 中心竖线（x = 0）
    const mid = new THREE.Mesh(
      new THREE.BoxGeometry(0.012, PROF_H + 0.10, 0.030),
      new THREE.MeshBasicMaterial({ color: 0x2b6f8f, transparent: true, opacity: 0.35 })
    );
    mid.position.set(0, PROF_Y0 + (PROF_H + 0.10) / 2, 0);
    g.add(mid);
  }

  // ═══════════════════════════════════════════ 探头读数标签
  _buildProbeTag() {
    const cv = document.createElement('canvas');
    cv.width = 560; cv.height = 150;
    const ctx = cv.getContext('2d');
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex, transparent: true, depthTest: false, depthWrite: false,
    }));
    sp.scale.set(1.30, 0.348, 1);
    sp.renderOrder = 999;
    this.scene.add(sp);
    this.probeTag = { cv, ctx, tex, sp };
  }

  // ═══════════════════════════════════════════ 模式 / 接线 / 更新
  setMode(mode) {
    this.mode = mode;
    this.state.probeLocked = mode === 'bi';    // 实验 01 把探头固定在中心
  }

  /**
   * 切换接线方式：'helmholtz'（两线圈串联）/ 'left' / 'right'（单线圈）。
   * 走线组要换、磁感线要重追（场都变了），线圈明暗交给 update()。
   */
  setWiring(wiring) {
    if (!this.wires) return;
    this.wiring = wiring;
    this.state.wiring = wiring;
    for (const k of ['pair', 'left', 'right']) {
      const on = (wiring === WIRING.PAIR && k === 'pair')
        || (wiring === WIRING.LEFT && k === 'left')
        || (wiring === WIRING.RIGHT && k === 'right');
      for (const m of this.wires[k]) m.visible = on;
    }
    this._rebuildFieldLines();
  }

  /** 磁感线是静态几何，但一换接线场就变了，必须整组重追 */
  _rebuildFieldLines() {
    if (!this.fieldLineGroup) return;
    const wasVisible = this.fieldLineGroup.visible;
    this.fieldLineGroup.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    this.scene.remove(this.fieldLineGroup);
    this.fieldLineMat?.dispose();
    this.fieldLineGroup = null;
    this._buildFieldLines();
    this.fieldLineGroup.visible = wasVisible;
  }

  setPaused(p) { this.paused = p; }

  update(s = {}) {
    const st = this.state = {
      ...this.state,
      ...s,
    };
    const w = st.wiring || WIRING.PAIR;
    const lit = clamp(st.I / I_MAX, 0, 1);

    // ── 线圈：通电的越"热"越亮，没接进回路的那只整个压暗
    const glow = 0.05 + 0.55 * lit;
    for (let i = 0; i < this.coilParts.length; i++) {
      const part = this.coilParts[i];
      const on = w === WIRING.PAIR
        || (w === WIRING.LEFT && i === 0)
        || (w === WIRING.RIGHT && i === 1);
      for (const m of part.mats) {
        m.emissiveIntensity = on ? glow : 0.015;
        m.color.copy(m.userData.baseColor);
        if (!on) m.color.multiplyScalar(0.36);
      }
      part.frameMat.opacity = on ? 0.30 : 0.14;
    }

    // ── 探头总成沿板面平移
    const wx = XW(st.x);
    this.probeCar.position.x = wx;

    // ── 探头信号线：只有位置真的动了才重拉
    if (Math.abs(st.x - this._probeCableX) > 0.0008) {
      reshapeTube(this.wireProbe, this._probeCablePoints(st.x));
      this._probeCableX = st.x;
    }

    // ── 探头读数标签
    this._redrawProbeTag(st);
    this.probeTag.sp.position.set(wx, AXIS_Y + 0.86, 0);

    // ── B(x) 剖面带
    this._updateProfile(st);

    // ── 两块面板
    this._redrawSource(st);
    this._redrawMeter(st);
  }

  _updateProfile(st) {
    const y0 = PROF_Y0;
    // 满幅基准固定取"亥姆霍兹对 + 满量程电流"的中心场 ——
    // 换接线后曲线整体变矮才看得出一对线圈的倍增作用
    const bRef = centerFieldOf(WIRING.PAIR, { I: I_MAX });
    const xs = [], ys = [], zs = [];
    for (let i = 0; i < PROF_N; i++) {
      const xw = PROF_X0 + ((PROF_X1 - PROF_X0) * i) / (PROF_N - 1);
      const B = pairField(xw / WM, { I: st.I, wiring: st.wiring });
      xs.push(xw);
      ys.push(y0 + (PROF_H * B) / bRef);
      zs.push(0);
    }
    updateRibbon(this.profileRibbon, xs, ys, zs, 0.013);
  }

  _redrawProbeTag(st) {
    const { ctx, cv, tex } = this.probeTag;
    const sig = `${st.x.toFixed(5)}|${st.B.toExponential(6)}|${st.hold}|${st.probeLocked}`;
    if (this._sig.tag === sig) return;
    this._sig.tag = sig;

    ctx.clearRect(0, 0, cv.width, cv.height);
    // 圆角底板
    const r = 22, pad = 8;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(pad, pad, cv.width - pad * 2, cv.height - pad * 2, r);
    else ctx.rect(pad, pad, cv.width - pad * 2, cv.height - pad * 2);
    ctx.fillStyle = 'rgba(9,17,23,0.86)';
    ctx.fill();
    ctx.strokeStyle = st.hold ? 'rgba(83,255,196,0.85)' : 'rgba(53,214,255,0.55)';
    ctx.lineWidth = 3;
    ctx.stroke();

    const F = (size, w = 600) => `${w} ${size}px "JetBrains Mono", Consolas, monospace`;
    ctx.textBaseline = 'middle';
    ctx.font = F(40, 500);
    ctx.fillStyle = '#6b8899';
    ctx.textAlign = 'left';
    ctx.fillText('x', 34, 52);
    ctx.fillText('B', 34, 100);
    ctx.font = F(44, 650);
    ctx.fillStyle = '#e6f2f8';
    ctx.textAlign = 'right';
    ctx.fillText(`${(st.x * 1e3).toFixed(1)}`, 250, 52);
    ctx.fillStyle = st.hold ? '#53ffc4' : '#ffd166';
    ctx.fillText(`${(st.B * 1e3).toFixed(4)}`, 370, 100);
    ctx.font = F(30, 500);
    ctx.fillStyle = '#6b8899';
    ctx.textAlign = 'left';
    ctx.fillText('mm', 258, 52);
    ctx.fillText('mT', 378, 100);
    tex.needsUpdate = true;
  }

  _redrawSource(st) {
    const sig = `${st.I.toFixed(6)}|${st.mode}|${st.wiring}`;
    if (this._sig.src === sig) return;
    this._sig.src = sig;
    drawSourcePanel(this.srcPanel.ctx, this.srcPanel.cv.w, this.srcPanel.cv.h, {
      I: st.I, on: st.I > 0, wiring: st.wiring,
    });
    this.srcPanel.tex.needsUpdate = true;
  }

  _redrawMeter(st) {
    const sig = `${st.B.toExponential(6)}|${st.x.toFixed(5)}|${st.hold}|${st.mode}|${st.wiring}`;
    if (this._sig.mtr === sig) return;
    this._sig.mtr = sig;
    drawMeterPanel(this.mtrPanel.ctx, this.mtrPanel.cv.w, this.mtrPanel.cv.h, {
      B: st.B, x: st.x, hold: st.hold, mode: st.mode, wiring: st.wiring,
    });
    this.mtrPanel.tex.needsUpdate = true;
  }

  // ═══════════════════════════════════════════ 视角
  _frameBox(box, azDeg, elDeg, { pad = 1.08 } = {}) {
    const c = box.getCenter(new THREE.Vector3());
    const sz = box.getSize(new THREE.Vector3());
    const az = (azDeg * Math.PI) / 180, el = (elDeg * Math.PI) / 180;
    const dir = new THREE.Vector3(
      Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)
    ).normalize();
    const up0 = new THREE.Vector3(0, 1, 0);
    const xA = new THREE.Vector3().crossVectors(up0, dir);
    if (xA.lengthSq() < 1e-8) xA.set(1, 0, 0);
    xA.normalize();
    const yA = new THREE.Vector3().crossVectors(dir, xA).normalize();
    const half = (v) => (Math.abs(v.x) * sz.x + Math.abs(v.y) * sz.y + Math.abs(v.z) * sz.z) / 2;
    const hx = half(xA), hy = half(yA);
    const fovV = (this.camera.fov * Math.PI) / 180;
    const fovH = 2 * Math.atan(Math.tan(fovV / 2) * this.camera.aspect);
    const dist = Math.max(hy / Math.tan(fovV / 2), hx / Math.tan(fovH / 2)) * pad;
    this._tweenTo(c.clone().addScaledVector(dir, dist), c, this._viewOpts?.instant === true);
  }

  /** 相机视点补间（instant=true 或首帧时直接落位） */
  _tweenTo(to, tgt, instant = false) {
    if (instant || !this._raf) {
      this.camera.position.copy(to);
      this.controls.target.copy(tgt);
      this.controls.update();
      this._camTween = null;
      return;
    }
    this._camTween = {
      from: this.camera.position.clone(),
      to: to.clone(),
      tFrom: this.controls.target.clone(),
      tTo: tgt.clone(),
      start: performance.now(),
      dur: 620,
    };
  }

  _frameTargets(keys, az, el, { pad = 1.08 } = {}) {
    const box = new THREE.Box3();
    const P = {
      coils: new THREE.Box3(
        new THREE.Vector3(-COIL_CX - TUBE_R - 0.30, AXIS_Y - COIL_RW - 0.10, -COIL_RW - 0.34),
        new THREE.Vector3(COIL_CX + TUBE_R + 0.30, AXIS_Y + COIL_RW + 0.62, COIL_RW + 0.34)
      ),
      plate: new THREE.Box3(
        new THREE.Vector3(-PLATE_HX - 0.16, TBL, -PLATE_HZ - 0.24),
        new THREE.Vector3(PLATE_HX + 0.16, AXIS_Y + 0.26, PLATE_HZ + 0.24)
      ),
      src: new THREE.Box3(
        new THREE.Vector3(SRC.x - SRC.w / 2, TBL, SRC.z - SRC.d / 2),
        new THREE.Vector3(SRC.x + SRC.w / 2, TBL + SRC.h + 0.20, SRC.z + SRC.d / 2)
      ),
      mtr: new THREE.Box3(
        new THREE.Vector3(MTR.x - MTR.w / 2, TBL, MTR.z - MTR.d / 2),
        new THREE.Vector3(MTR.x + MTR.w / 2, TBL + MTR.h + 0.18, MTR.z + MTR.d / 2)
      ),
      field: new THREE.Box3(
        new THREE.Vector3(-COIL_CX - 0.9, AXIS_Y - COIL_RW - 0.10, -1.95),
        new THREE.Vector3(COIL_CX + 0.9, AXIS_Y + COIL_RW + 0.62, 1.95)
      ),
      profile: new THREE.Box3(
        new THREE.Vector3(PROF_X0 - 0.10, PROF_Y0 - 0.15, -0.35),
        new THREE.Vector3(PROF_X1 + 0.10, PROF_Y0 + PROF_H + 0.15, 0.35)
      ),
    };
    for (const k of keys) if (P[k]) box.union(P[k]);
    if (box.isEmpty()) box.set(new THREE.Vector3(-1, TBL, -1), new THREE.Vector3(1, TBL + 1, 1));
    this._frameBox(box, az, el, { pad });
  }

  _framePanel(mesh, { pad = 1.10, az = 0, el = 78 } = {}) {
    if (!mesh) return;
    this.scene.updateMatrixWorld(true);
    const g = mesh.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    const box = g.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
    box.expandByScalar(0.02);
    this._frameBox(box, az, el, { pad });
  }

  /** 探头当前位置附近的特写（连读数标签一起框进去） */
  _frameProbe(instant = false) {
    const wx = XW(this.state.x);
    const box = new THREE.Box3(
      new THREE.Vector3(wx - 0.48, TBL, -PLATE_HZ - 0.12),
      new THREE.Vector3(wx + 0.48, AXIS_Y + 1.06, PLATE_HZ + 0.12)
    );
    this._viewOpts = { instant };
    this._frameBox(box, 18, 20, { pad: 1.05 });
  }

  /** 机位：'iso' | 'front' | 'top' | 'coils' | 'field' | 'probe' | 'source' | 'meter' */
  setView(name, { instant = false } = {}) {
    this._viewOpts = { instant };
    switch (name) {
      case 'front': this._frameTargets(['coils', 'plate', 'src', 'mtr'], 0, 8); break;
      case 'top': this._frameTargets(['coils', 'plate', 'src', 'mtr'], 0, 78); break;
      case 'coils': this._frameTargets(['coils', 'profile'], 10, 22); break;
      case 'field': this._frameTargets(['field'], 16, 18); break;
      case 'probe': this._frameProbe(instant); break;
      case 'source': this._framePanel(this.srcPanel?.mesh, { pad: 1.12, az: 0, el: 74 }); break;
      case 'meter': this._framePanel(this.mtrPanel?.mesh, { pad: 1.12, az: 0, el: 74 }); break;
      default: this._frameTargets(['coils', 'plate', 'src', 'mtr', 'profile'], 13, 26, { pad: 1.02 });
    }
  }

  // ═══════════════════════════════════════════ 循环
  animate = () => {
    if (this.disposed) return;
    this._raf = requestAnimationFrame(this.animate);
    if (!this.paused) this.time += 0.028;

    if (this._camTween) {
      const c = this._camTween;
      c.t = Math.min(1, (performance.now() - c.start) / c.dur);
      const e = 1 - Math.pow(1 - c.t, 3);
      this.camera.position.lerpVectors(c.from, c.to, e);
      this.controls.target.lerpVectors(c.tFrom, c.tTo, e);
      if (c.t >= 1) this._camTween = null;
    }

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

// ═══════════════════════════════════════════ 软管（导线）
/**
 * 用 TubeGeometry 沿一串控制点拉一根软线，纯粹是"接线示意"，不参与物理。
 * 颜色比机箱提亮一档并按通道分色 —— 深色台面上"真实黑线"根本看不见。
 */
function makeTube(points, radius = 0.017, color = WIRE.coil) {
  const mesh = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 72, radius, 10, false),
    new THREE.MeshStandardMaterial({
      color, roughness: 0.66, metalness: 0.26,
      emissive: color, emissiveIntensity: 0.13,
    })
  );
  mesh.userData.radius = radius;
  return mesh;
}

/** 重新给一根软线塑形（旧几何必须显式释放，否则拖动探头会一直漏显存） */
function reshapeTube(mesh, points) {
  mesh.geometry.dispose();
  mesh.geometry = new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3(points), 72, mesh.userData.radius, 10, false
  );
}

// ═══════════════════════════════════════════ 三角带（有厚度的曲线）
/**
 * WebGL 里 LineBasicMaterial 的 linewidth 基本无效，画出来只有 1 px。
 * 这里改成"沿曲线法向吐出两个顶点"的三角带，粗细可控、能调透明度。
 */
function makeRibbon(n, color) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(n * 2 * 3);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const idx = [];
  for (let i = 0; i < n - 1; i++) {
    const a = i * 2, b = i * 2 + 1, c = (i + 1) * 2, d = (i + 1) * 2 + 1;
    idx.push(a, b, c, b, d, c);
  }
  geo.setIndex(idx);
  geo.setDrawRange(0, (n - 1) * 6);
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
    color, transparent: true, opacity: fieldAlpha(0.95), side: THREE.DoubleSide,
    // 剖面带也是"发光曲线"：加法混合铺在白底上会整条褪成极浅的黄
    depthWrite: false, blending: fieldBlend(),
  }));
  mesh.frustumCulled = false;
  mesh.userData.n = n;
  return mesh;
}

function updateRibbon(mesh, xs, ys, zs, halfW) {
  const pos = mesh.geometry.attributes.position.array;
  const n = mesh.userData.n;
  const count = Math.min(n, xs.length);
  for (let i = 0; i < count; i++) {
    const i0 = Math.max(0, i - 1), i1 = Math.min(count - 1, i + 1);
    let tx = xs[i1] - xs[i0], ty = ys[i1] - ys[i0];
    const L = Math.hypot(tx, ty) || 1;
    tx /= L; ty /= L;
    const nx = -ty, ny = tx;
    const o = i * 6;
    pos[o] = xs[i] + nx * halfW; pos[o + 1] = ys[i] + ny * halfW; pos[o + 2] = zs[i];
    pos[o + 3] = xs[i] - nx * halfW; pos[o + 4] = ys[i] - ny * halfW; pos[o + 5] = zs[i];
  }
  mesh.geometry.attributes.position.needsUpdate = true;
  mesh.geometry.setDrawRange(0, Math.max(0, (count - 1) * 6));
}

// ═══════════════════════════════════════════ 磁感线追踪
/**
 * 从 (x₀, ρ₀) 出发沿磁场方向用 RK4 做弧长积分，得到一条磁感线在 xz 剖面内的投影。
 * 追踪到回到起点（闭合）或越界为止；结果静态缓存，不进每帧循环。
 * 场取自 pairVector，所以换接线方式后形状会跟着变。
 */
function traceFieldLine(x0, r0, {
  wiring = 'helmholtz', h = 0.004, maxSteps = 9000, xLim = 0.34, rLim = 0.158,
} = {}) {
  const dir = (x, r) => {
    const v = pairVector(x, r, { I: 1, wiring });
    const n = Math.hypot(v.bx, v.brho) || 1;
    return [v.bx / n, v.brho / n];
  };
  const pts = [[x0, r0]];
  let x = x0, r = r0, closed = false;
  for (let i = 0; i < maxSteps; i++) {
    const k1 = dir(x, r);
    const k2 = dir(x + (h / 2) * k1[0], r + (h / 2) * k1[1]);
    const k3 = dir(x + (h / 2) * k2[0], r + (h / 2) * k2[1]);
    const k4 = dir(x + h * k3[0], r + h * k3[1]);
    x += (h / 6) * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]);
    r += (h / 6) * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]);
    pts.push([x, r]);
    if (i > 40 && Math.hypot(x - x0, r - r0) < h * 2) { closed = true; break; }
    // 越界判据以**起点**为参考（起点就在该接线的对称轴上）：
    // 亥姆霍兹时 x0 = 0，等价于原来的 |x| > xLim
    if (Math.abs(x - x0) > xLim || r > rLim) break;
  }
  return { pts, closed };
}

/**
 * 把"只追踪了半边"的曲线补成完整的对称曲线。
 * 对称轴 = axisX（亥姆霍兹是 0，单线圈是它自己的圆心 ±R/2）。
 */
function mirrorBack(pts, axisX = 0) {
  const out = [];
  for (let i = pts.length - 1; i >= 0; i--) out.push([2 * axisX - pts[i][0], pts[i][1]]);
  for (let i = 1; i < pts.length; i++) out.push(pts[i]);
  return out;
}

/** 按弧长均匀重采样到 n 个点 */
function resample(pts, n) {
  if (pts.length <= 2) return pts;
  const cum = [0];
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  }
  const total = cum[cum.length - 1] || 1;
  const out = [];
  let j = 0;
  for (let k = 0; k < n; k++) {
    const s = (k / (n - 1)) * total;
    while (j < cum.length - 2 && cum[j + 1] < s) j++;
    const t = (s - cum[j]) / ((cum[j + 1] - cum[j]) || 1);
    out.push([
      pts[j][0] + t * (pts[j + 1][0] - pts[j][0]),
      pts[j][1] + t * (pts[j + 1][1] - pts[j][1]),
    ]);
  }
  return out;
}

// ═══════════════════════════════════════════ 网格板纹理
/**
 * 板面的方格坐标纸：以两线圈的几何中心为原点，x 沿轴线、z 横向。
 * 5 mm 细线 / 10 mm 中线 / 50 mm 亮线，x 每 20 mm、z 每 20 mm 标数字（mm）；
 * x = 0 与 z = 0 两条轴线用琥珀色单独点亮。
 * 纹理像素与毫米严格等比例（W/H = 板长/板宽），方格才是正方形。
 *
 * ⚠ 入参一律是**毫米**（不是世界单位、也不是米）—— 单位混过一次，
 *   mm 范围被当成 ±1920，格子密一倍、数字糊成一条带。
 */
function makeGridTexture(x0mm, x1mm, z0mm, z1mm) {
  const W = 2048;
  const H = Math.max(64, Math.round((W * (z1mm - z0mm)) / (x1mm - x0mm)));
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const c = cv.getContext('2d');

  // ── 板底：深青灰，微微透出一点冷调，便于衬托发光格线
  c.fillStyle = '#131e27';
  c.fillRect(0, 0, W, H);

  const px = (mm) => ((mm - x0mm) / (x1mm - x0mm)) * W;
  const py = (mm) => ((mm - z0mm) / (z1mm - z0mm)) * H;

  // ── 方格：5 mm 细、10 mm 中、50 mm 亮
  const line = (isX, mm, style, lw) => {
    c.strokeStyle = style;
    c.lineWidth = lw;
    c.beginPath();
    if (isX) { c.moveTo(px(mm), 0); c.lineTo(px(mm), H); }
    else { c.moveTo(0, py(mm)); c.lineTo(W, py(mm)); }
    c.stroke();
  };
  for (let mm = Math.ceil(x0mm / 5) * 5; mm <= x1mm; mm += 5) {
    line(true, mm, mm % 10 === 0 ? 'rgba(53,214,255,0.32)' : 'rgba(53,214,255,0.13)',
      mm % 10 === 0 ? 1.6 : 1);
  }
  for (let mm = Math.ceil(z0mm / 5) * 5; mm <= z1mm; mm += 5) {
    line(false, mm, mm % 10 === 0 ? 'rgba(53,214,255,0.32)' : 'rgba(53,214,255,0.13)',
      mm % 10 === 0 ? 1.6 : 1);
  }
  for (let mm = Math.ceil(x0mm / 50) * 50; mm <= x1mm; mm += 50) {
    if (mm !== 0) line(true, mm, 'rgba(53,214,255,0.72)', 3);
  }
  for (let mm = Math.ceil(z0mm / 50) * 50; mm <= z1mm; mm += 50) {
    if (mm !== 0) line(false, mm, 'rgba(53,214,255,0.72)', 3);
  }

  // ── 两条轴线（x = 0 是线圈组中心，z = 0 是轴线的板面投影）
  c.strokeStyle = 'rgba(255,209,102,0.92)';
  c.lineWidth = 4;
  c.beginPath(); c.moveTo(px(0), 0); c.lineTo(px(0), H); c.stroke();
  c.beginPath(); c.moveTo(0, py(0)); c.lineTo(W, py(0)); c.stroke();

  // ── 刻度数字：先描一圈板底色的粗边当 halo，免得被格线糊掉
  const label = (text, cx, cy, size, color) => {
    c.font = `600 ${size}px "JetBrains Mono", Consolas, monospace`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.strokeStyle = 'rgba(19,30,39,0.85)';
    c.lineWidth = 6;
    c.strokeText(text, cx, cy);
    c.fillStyle = color;
    c.fillText(text, cx, cy);
  };
  const INSET = 6;                              // 数字带离板边 6 mm
  // x 向：两条长边内侧，每 20 mm 一个（0 由琥珀轴线与单独的琥珀 0 代表）
  for (let mm = Math.ceil(x0mm / 20) * 20; mm <= x1mm; mm += 20) {
    if (mm === 0) continue;
    const cx = Math.min(Math.max(px(mm), 40), W - 40);
    label(String(mm), cx, py(z1mm - INSET), 28, 'rgba(196,231,245,0.95)');
    label(String(mm), cx, py(z0mm + INSET), 28, 'rgba(196,231,245,0.95)');
  }
  // z 向：两条短边内侧，每 20 mm 一个
  for (let mm = Math.ceil(z0mm / 20) * 20; mm <= z1mm; mm += 20) {
    if (mm === 0) continue;
    label(String(mm), px(x0mm + INSET), py(mm), 26, 'rgba(196,231,245,0.82)');
    label(String(mm), px(x1mm - INSET), py(mm), 26, 'rgba(196,231,245,0.82)');
  }
  // 原点单独用琥珀色标出（x 刻度里的 0 槽）
  label('0', px(0), py(z1mm - INSET), 30, 'rgba(255,209,102,1)');
  label('0', px(x0mm + INSET), py(0), 28, 'rgba(255,209,102,1)');

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}
