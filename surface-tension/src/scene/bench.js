/**
 * 3D 液体表面张力系数测量实验台（three.js）—— 拉脱法
 * ══════════════════════════════════════════════════════════════════════════
 * 台面布置（TBL = −1.15 为台面高度，x 向右、z 向前、y 向上）：
 *
 *      ╭──────────╮  ← 横臂（十字夹夹在立柱上）
 *      │ 立柱      ├───────────────┐
 *      │          │               ┆  ← 竖直吊杆
 *      │          │            ┌──┴──┐
 *      │          │        ════╡ 薄片 ╞  ← 力敏传感器：一块水平悬臂薄片 + 夹持块
 *      │          │            └──┬──┘
 *      │          │              ⌐┘      ← 前端的挂钩（下半圆弯钩）
 *      │          │              │       ← 单股吊丝（三股在此并成一股）
 *      │          │             ╱ ╲      ← 三根吊丝
 *      │          │          ┌──┴──┐     ← 金属吊环：薄壁圆筒（35 / 33 / 壁厚 1 / 高 5 mm）
 *      │          │          └──┬──┘
 *  ┌───┴───┐     │          ▒▒▒▒▒▒▒    ← 液膜（筒底与液面之间的收腰曲面）
 *  │ 底座   │     │          ~~~~~~~    ← 自由液面
 *  │        │     │         ┌───────┐   ← 玻璃皿
 *  │        │   ⚙ │         │ 升降台 │
 *  └────────┘     │         └───────┘
 *                 │        ┌──────────┐
 *                 └────────┤ 力敏显示仪│
 *                          └──────────┘
 *
 * 四处需要特别说明的实现：
 *
 * ① **世界坐标 ↔ 物理坐标**：`XW(x) = x · WM`（WM = 12 世界单位/米）是全项目唯一的
 *    换算入口。吊环外径 35 mm → 0.42 世界单位，**筒壁厚 1 mm → 0.012 世界单位按真实比例画**
 *    （不像原来那根"丝"需要放大：筒有 5 mm 高，壁厚天然看得见）。
 *
 * ② **升降台抬的是液面，不是环**：环挂在传感器下面**不动**，变的只有皿（连同水）的高度。
 *    h 的定义是"**环底面**（筒的下沿）高出自由液面多少"，于是皿的位移就是 `dy = −h·WM` ——
 *    液面往下走 = h 变大 = 液膜被拉长。这条对应关系错了，"拉脱"方向就整个反了。
 *
 * ③ **液膜是一条"收腰"的旋转曲面**，不是直筒：上端挂在筒壁下沿的两条接触线上，
 *    中下部随 `filmNeck` 向内收腰，下端回到接触线半径、与液面的润湿环相接；
 *    顶点色做成上亮下暗，才看得出"被拉薄"的过程。断裂后环上留一圈残水。
 *    窗口只有几个毫米，所以另配一根 mm 刻度尺（纹理按 mm 画，1 mm = 0.012 世界单位）。
 *
 * ④ **接线是真接上去的**：仪器端子取的是**世界坐标**（`_addPost().userData.top` 给的是
 *    父节点局部坐标，必须再加仪器组的位移），走线带 z 也必须落在仪器的前脸之外，
 *    否则线会从机箱内部穿过去。
 *
 * 实验 01（定标）**不出现水与容器**：皿、水、升降台整组隐藏，只剩砝码盘挂在前端的挂钩上。
 * 本实验也**不做恒温加热**：一杯静置的水，水温就等于室温（由左栏「室温」设定，不另设温度计）。
 *
 * 读数面板一律**平铺在箱体顶面**（与「电表的改装与校准」「声速的测量」「亥姆霍兹」同一套读法）。
 * ══════════════════════════════════════════════════════════════════════════
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { theme, applyTokens } from '../ui/theme.js';
import {
  drawSensorPanel, SNR_CANVAS, SNR_KNOB,
} from '../ui/panel.js';
import {
  clamp, RING_D_OUT, RING_D_IN, RING_D_MEAN, RING_H, RING_MASS,
  H_MIN, H_MAX, FILM_BREAK_H, filmRamp, filmNeck,
  SENSOR_K_NOMINAL, T_DEFAULT, T_MIN, T_MAX,
} from '../core/tension.js';

// ═══════════════════════════════════════════ 几何常数
const TBL = -1.15;                     // 台面高度
const WM = 12;                         // 世界单位 / 米（全项目唯一比例，1 mm = 0.012）
const XW = (x) => x * WM;              // 物理位置 / m → 世界坐标

// ── 铁架台
const STAND = { x: -1.92, z: -0.10 };
const BASE_W = 0.62, BASE_D = 0.50, BASE_H = 0.06;
const ROD = 0.16;
const ROD_TOP = TBL + 2.00;            // = 0.85
const ARM_Y = TBL + 1.88;              // = 0.73
const ARM_T = 0.13;
const AX = -0.92;                      // 垂线（传感器 / 圆环 / 皿）的 x
const AZ = -0.10;                      // 垂线的 z

// ── 力敏传感器：一块**水平悬臂薄片**（弹性梁）+ 前端（自由端）的挂钩
//    旧版画成一个大机箱，观感上"传感器比环还大"；真实的教学装置是一枚薄铝梁，
//    一端夹在竖直吊杆上、另一端悬空挂着砝码盘或圆环。
const SENS_ROD = 0.046;                 // 竖直吊杆半径
const BLADE_LEN = 0.44;                 // 薄片长度（沿 x，自由端在 AX）
const BLADE_W = 0.125;                  // 薄片宽度（沿 z）
const BLADE_TH = 0.020;                 // 薄片厚度 —— "薄"就薄在这里
const BLADE_Y = 0.053;                  // 薄片中线高度
const BLADE_TOP = BLADE_Y + BLADE_TH / 2;   // 0.063
const BLADE_BOT = BLADE_Y - BLADE_TH / 2;   // 0.043
const BLADE_CLAMP_X = AX + BLADE_LEN - 0.06;  // 夹持块中心
// ── 前端挂钩：**直柄 + 下半圆弯钩，两者在切点处相接**
//   ⚠ 这里踩过坑：旧版把直柄长度写成 0.045，于是杆底停在 y = −0.002，
//     而弯钩的圆心在 −0.036 —— 中间空出 0.034 的断口，看着就是"挂钩断成两截"。
//     现在的写法：直柄**一直伸到弯钩圆心的高度**，并落在弯钩的**右端切点**（x = AX + R）上。
//     切点处圆弧的切线是竖直的，与直柄同向 → 杆与钩光滑连续，不是硬怼上去的。
const HOOK_R = 0.034, HOOK_T = 0.009;   // 弯钩（下半圆）半径 / 线径
const HOOK_CY = -0.036;                 // 弯钩圆心高度（下游 HOOK_BOT 依赖它，别动）
const HOOK_SHANK_L = BLADE_BOT - HOOK_CY;  // 0.079 直柄长 = 薄片底面 → 弯钩圆心
const HOOK_BOT = HOOK_CY - HOOK_R - HOOK_T;  // = −0.079 弯钩最低点（外表面）

// ── 金属圆环（悬挂）：**薄壁圆筒**，D₁ 35 / D₂ 33 / 壁厚 1 / 筒高 5 mm
const RING_RO = (RING_D_OUT / 2) * WM;       // 0.210 外半径
const RING_RI = (RING_D_IN / 2) * WM;        // 0.198 内半径（筒壁厚 1 mm = 0.012，真实比例）
const RING_MAJOR = (RING_D_MEAN / 2) * WM;   // 0.204 平均半径（液膜画在这个半径上）
const RING_HW = (RING_H / 2) * WM;           // 0.030 半筒高（筒高 5 mm → 0.060）
const RING_CY = -0.34;                       // 筒中平面高度（固定不动）
const RING_BOT = RING_CY - RING_HW;          // −0.370 环底：**h = 0 的基准面**
const RING_TOP_Y = RING_CY + RING_HW;        // −0.310 筒上沿（三根吊丝的起点）
const CONV_CY = RING_TOP_Y + 0.115;          // −0.195 三根丝并成一股的位置
const CONV_R = 0.014;                        // 并股处的半径

// ── 玻璃皿 + 升降台（都挂在 dishCar 上，随液面升降）
//    本实验不做恒温，所以**没有夹套、没有循环水管**。
const DISH_R = 0.62;                   // 玻璃外半径
const WATER_R = 0.575;                 // 水柱半径
const WATER_H = 0.215;                 // 水深（筒下沿到皿内底）
const DISH_T = 0.03;

// ── 刻度尺：1 mm = 0.012 世界单位；量程 h ∈ [−6, +10] mm
const MM = 0.012;
/**
 * 竖直行程的**视觉放大**（只放大 h 的绘制，不动任何物体的真实尺寸）。
 *
 * 真实装置里环外径 35 mm、液膜最高才 4 mm —— 膜只有环直径的 1/9。按真比例画，
 * 平台段（h = 1.0 ~ 3.0 mm）的膜只有 0.012 ~ 0.036 世界单位高，被筒壁一遮就剩一条线，
 * "把水膜拉出来"这件事根本读不出来（这正是用户提的第 4 条意见）。
 *
 * 所以把 **皿的位移 / 液膜高度 / 刻度尺的毫米间距** 三者**同比例**放大 HX 倍 ——
 * 三者一致，刻度尺读出来的 h 仍然是准的；环、皿、仪器的真实尺寸一律不动。
 * 唯一的"代价"是环相对行程看着偏小（33 mm 环 vs 8 mm 行程），示意性教具里可接受。
 */
const HX = 1.9;
const MMH = MM * HX;                                   // 刻度尺上 1 mm 对应的世界位移
const RULER_MM_TOP = -6, RULER_MM_BOT = 10;
const RULER_W = 0.24;
const RULER_TOP_Y = RING_BOT + (-RULER_MM_TOP) * MMH;   // = RING_BOT + 0.137
const RULER_BOT_Y = RING_BOT - RULER_MM_BOT * MMH;
const RULER_CY = (RULER_TOP_Y + RULER_BOT_Y) / 2;
const RULER_X = AX + 0.95;

// ── 两台仪器
const MTR = { x: 1.00, z: -1.42, w: 1.30, h: 0.50, d: 0.82 };      // 力敏传感器显示仪
// ── 走线带：必须在仪器的**前脸之外**（前脸在 z = −1.01，故取 −0.93）
const ZBUS = -0.93;
const YBUS = TBL + 0.38;

const WIRE = { signal: 0x6396a8 };
const TAU_THIRD = (Math.PI * 2) / 3;   // 三根吊丝 / 三根盘丝的方位间隔

const COL = {
  caseA: 0x25313c,
  caseB: 0x1d2730,
  metal: 0x8b98a5,
  steel: 0x9fb0be,
  dark: 0x161f27,
  cyan: 0x35d6ff,
  amber: 0xffd166,
  mint: 0x53ffc4,
  rose: 0xff6b8a,
  violet: 0xa78bfa,
  glass: 0xbfe6f2,
  water: 0x2f8fd0,
  ring: 0xd8e2ec,       // 铂金环
  brass: 0xc9a227,      // 砝码
};

export class SurfaceTensionBench {
  constructor(canvas) {
    this.canvas = canvas;
    this.disposed = false;
    this.mode = 'pull';                 // 'calib'（砝码定标）| 'pull'（拉脱法）
    this.paused = false;

    this.state = {
      mode: 'pull', h: H_MIN, mass: 0, T: T_DEFAULT,
      U: 0, k: SENSOR_K_NOMINAL, kFrom: 'nominal',
      hold: false, Uring: null, uMax: 0,
    };

    this._sig = {};                     // 各面板 / 标签的重绘签字
    this._filmSig = '';

    this._initRenderer();
    this._initScene();
    this._buildStand();
    this._buildSensor();
    this._buildRing();
    this._buildPan();
    this._buildDish();
    this._buildRuler();
    this._buildFilm();
    this._buildMeter();
    this._buildWires();
    this._buildReadTag();

    this.setMode('pull', { instant: true });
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
    this.camera = new THREE.PerspectiveCamera(42, w / h, 0.01, 160);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.30;
    this.controls.maxDistance = 26;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(-0.30, RING_CY + 0.55, -0.30);
    this.controls.update();

    this.hemi = new THREE.HemisphereLight(0xeaf4ff, 0x101a22, 1.10);
    this.scene.add(this.hemi);

    const key = new THREE.DirectionalLight(0xffffff, 1.72);
    this.keyLight = key;
    key.position.set(4.0, 6.4, 5.0);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 28;
    const sc = key.shadow.camera;
    sc.left = -7; sc.right = 7; sc.top = 7; sc.bottom = -7;
    sc.updateProjectionMatrix();
    this.scene.add(key);

    const rim = new THREE.DirectionalLight(0x35d6ff, 0.82);
    rim.position.set(-5.0, 2.8, -4.4);
    this.rimLight = rim;
    this.scene.add(rim);

    const fill = new THREE.PointLight(0x7aa6ff, 0.5, 20, 2);
    fill.position.set(0, -2.4, 3.6);
    this.scene.add(fill);

    const table = new THREE.Mesh(
      new THREE.BoxGeometry(9.0, 0.12, 5.6),
      new THREE.MeshStandardMaterial({
        color: theme.scene.table, roughness: 0.9, metalness: 0.06,
      })
    );
    table.position.set(0, TBL - 0.06, -0.05);
    table.receiveShadow = true;
    this.scene.add(table);
    this.table = table;

    this._makeGrid();
  }

  /**
   * 地面网格。`GridHelper` 把颜色**烘进顶点色**，改材质没用 → 换主题时整块重建。
   * 重建后要把当前的"显示 / 隐藏"状态接回去（左栏有"台面网格"开关）。
   */
  _makeGrid() {
    if (this.grid) {
      this.scene.remove(this.grid);
      this.grid.geometry.dispose();
      this.grid.material.dispose();
    }
    const S = theme.scene;
    const grid = new THREE.GridHelper(9.0, 24, S.gridMajor, S.gridMinor);
    grid.position.set(0, TBL + 0.003, -0.05);
    grid.material.transparent = true;
    grid.material.opacity = S.gridOpacity;
    grid.visible = this._gridOn !== false;
    this.scene.add(grid);
    this.grid = grid;
  }

  /**
   * 切换主题（'dark' | 'light'）：只动"环境"那一层 —— 台面、网格、曝光、灯光强度。
   * 仪器外壳 / 环 / 水的材质**不跟着变**：那些是"实物"，不会因为开灯就换颜色。
   */
  applyTheme(name) {
    applyTokens(name);
    const S = theme.scene;
    this._gridOn = this.grid ? this.grid.visible : this._gridOn;
    this.table.material.color.setHex(S.table);
    this.renderer.toneMappingExposure = S.exposure;
    if (this.hemi) this.hemi.intensity = S.hemi;
    if (this.keyLight) this.keyLight.intensity = S.key;
    if (this.rimLight) this.rimLight.intensity = S.rim;
    this._makeGrid();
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

  _cyl(parent, { r0, r1 = r0, h, x = 0, y = 0, z = 0, seg = 32, color = COL.metal, rough = 0.45, metal = 0.6, open = false }) {
    const m = new THREE.Mesh(
      new THREE.CylinderGeometry(r0, r1, h, seg, 1, open),
      new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal })
    );
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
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
    return { ...p, mesh, pw, ph, s };
  }

  /** 画布像素 → 顶面面板上的世界坐标 */
  _panelPos(panel, px, py, lift = 0) {
    return new THREE.Vector3(
      (px / panel.cv.w - 0.5) * panel.pw,
      panel.mesh.position.y + lift,
      (py / panel.cv.h - 0.5) * panel.ph
    );
  }

  /** 立式圆柱旋钮 */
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

  /**
   * 接线柱。返回 Group，`userData.top` 是**柱顶帽中心**。
   *
   * ⚠️ `userData.top` 用的是**父节点的局部坐标**！仪器都挂在自己的 Group 下
   *    （`g.position.set(MTR.x, 0, MTR.z)`），所以取出来必须再加上那个位移才是
   *    世界坐标 —— 走线是画在场景根节点上的，混用会让线头悬在半空、接不到柱子上。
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

  // ═══════════════════════════════════════════ 铁架台
  _buildStand() {
    const g = new THREE.Group();
    this.scene.add(g);
    this.standGroup = g;

    // 铸铁底座
    this._case(g, {
      w: BASE_W, h: BASE_H, d: BASE_D, x: STAND.x, y: TBL + BASE_H / 2, z: STAND.z,
      color: 0x1a2530, rough: 0.78, metal: 0.22,
    });
    // 立柱
    const rodH = ROD_TOP - (TBL + BASE_H);
    this._case(g, {
      w: ROD, h: rodH, d: ROD, x: STAND.x, y: TBL + BASE_H + rodH / 2, z: STAND.z,
      color: 0x9aa7b3, rough: 0.34, metal: 0.86,
    });
    // 横臂 + 十字夹：夹在立柱上，一直伸到传感器夹持块的上方
    const armX0 = STAND.x - ROD / 2 - 0.02, armX1 = AX + 0.52;
    this._case(g, {
      w: armX1 - armX0, h: ARM_T, d: ARM_T,
      x: (armX0 + armX1) / 2, y: ARM_Y, z: AZ,
      color: 0x8f9ca8, rough: 0.36, metal: 0.84,
    });
    this._case(g, {
      w: 0.24, h: 0.21, d: 0.24, x: STAND.x, y: ARM_Y, z: AZ,
      color: 0x243039, rough: 0.6, metal: 0.45,
    });
    // 挂杆夹（bosshead）：夹住横臂、吊下一根竖直杆，传感器的薄片就夹在这根杆的下端
    this._case(g, {
      w: 0.19, h: 0.17, d: 0.19, x: BLADE_CLAMP_X, y: ARM_Y, z: AZ,
      color: 0x2b3843, rough: 0.5, metal: 0.6,
    });
    const rodTop = ARM_Y - 0.085;
    const rodBot = BLADE_Y + 0.067;
    this._cyl(g, {
      r0: SENS_ROD, h: rodTop - rodBot, x: BLADE_CLAMP_X, y: (rodTop + rodBot) / 2, z: AZ,
      color: 0x9aa7b3, rough: 0.34, metal: 0.86,
    });
  }

  // ═══════════════════════════════════════════ 力敏传感器（薄片 + 前端挂钩）
  /**
   * 一块**水平悬臂薄片**（弹性梁）：右端被夹持块夹住、左端（前端）悬空，
   * 前端垂下一根短柄 + 一个下半圆弯钩 —— 砝码盘和金属圆环都挂在这同一个弯钩上。
   */
  _buildSensor() {
    const g = new THREE.Group();
    this.scene.add(g);
    this.sensorGroup = g;

    // ── 夹持块（把薄片的固定端压住）
    const clampBlock = this._case(g, {
      w: 0.16, h: 0.09, d: 0.17, x: BLADE_CLAMP_X, y: BLADE_Y + 0.022, z: AZ,
      color: 0x222f3a, rough: 0.46, metal: 0.48,
    });
    this.sensorBody = clampBlock;

    // ── 薄片本体（这就是"传感器"）
    //    金属度别给太高：0.86 那种"镜面金属"在深色环境里几乎全黑，
    //    读不出"这是一片薄铝梁"。0.6 + 一点自发光，暗部也能看出轮廓。
    const bladeMat = new THREE.MeshStandardMaterial({
      color: 0xd7e3ee, roughness: 0.30, metalness: 0.62,
      emissive: new THREE.Color(COL.cyan), emissiveIntensity: 0.06,
    });
    const blade = new THREE.Mesh(
      new THREE.BoxGeometry(BLADE_LEN, BLADE_TH, BLADE_W), bladeMat
    );
    blade.position.set(AX + BLADE_LEN / 2, BLADE_Y, AZ);
    blade.castShadow = true;
    blade.receiveShadow = true;
    g.add(blade);
    this.bladeMesh = blade;

    // ── 应变片：薄片根部（应力最大处）贴的两小片
    const sgMat = new THREE.MeshStandardMaterial({
      color: 0x2f6f5e, roughness: 0.5, metalness: 0.3,
      emissive: new THREE.Color(COL.mint), emissiveIntensity: 0.16,
    });
    for (const dx of [-0.055, 0.055]) {
      const sg = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.004, 0.070), sgMat);
      sg.position.set(BLADE_CLAMP_X - 0.10 + dx, BLADE_TOP + 0.002, AZ);
      g.add(sg);
    }

    // ── 前端的挂钩：直柄 + 下半圆弯钩（开口朝上，正好托住吊环 / 盘丝）
    // ⚠ 金属度别拉满：挂在薄片下沿的直柄大半在阴影里，metalness 0.9 又没有环境贴图时
    //   会渲染成**一截纯黑的杆**，与旁边亮银色的弯钩接在一起像两种材料。
    //   现在挂钩三件（直柄 / 弯钩 / 端头球）共用一份 metalness 0.5 的材质，
    //   再给一点自发光垫底，阴影里也保得住"是钢"这个读法。
    const hookMat = new THREE.MeshStandardMaterial({
      color: 0xcfd9e3, roughness: 0.36, metalness: 0.5,
      emissive: 0x141c22, emissiveIntensity: 0.5,
    });
    const shank = new THREE.Mesh(
      new THREE.CylinderGeometry(0.011, 0.011, HOOK_SHANK_L, 24, 1),
      hookMat
    );
    shank.position.set(AX + HOOK_R, BLADE_BOT - HOOK_SHANK_L / 2, AZ);
    shank.castShadow = true;
    g.add(shank);
    const bend = new THREE.Mesh(
      new THREE.TorusGeometry(HOOK_R, HOOK_T, 12, 30, Math.PI),
      hookMat
    );
    bend.rotation.z = Math.PI;            // 上半圆 → 翻成下半圆（U 形钩）
    bend.position.set(AX, HOOK_CY, AZ);
    bend.castShadow = true;
    g.add(bend);
    this.hook = bend;

    // 弯钩左端是**自由端**（右端接直柄），管口会露出一个平截面 —— 补个小球把它收圆，
    // 否则特写里那根钩子看着像被斜着切了一刀。
    const tip = new THREE.Mesh(new THREE.SphereGeometry(HOOK_T, 14, 10), hookMat);
    tip.position.set(AX - HOOK_R, HOOK_CY, AZ);
    tip.castShadow = true;
    g.add(tip);

    // ── 工作指示 LED（贴在夹持块前面）
    const led = new THREE.Mesh(
      new THREE.CircleGeometry(0.014, 16),
      new THREE.MeshBasicMaterial({ color: COL.mint, transparent: true, opacity: 0.85 })
    );
    led.position.set(BLADE_CLAMP_X - 0.045, BLADE_Y + 0.022, AZ - 0.086);
    led.rotation.y = Math.PI;
    g.add(led);
    this.sensorLed = led;
  }

  // ═══════════════════════════════════════════ 吊环（薄壁圆筒 + 三根吊丝）
  /**
   * 吊环是一只**薄壁圆筒**：外径 35 mm / 内径 33 mm / 壁厚 1 mm / 筒高 5 mm。
   * 筒的上沿挂三根金属丝，三根丝升到 `CONV_CY` 处**并成一股**，
   * 这一股再往上挂进薄片前端的 U 形弯钩里 —— 与真实装置一致。
   *
   * ⚠ 筒壁厚在渲染里是**真实比例**（1 mm = 0.012 世界单位），不做任何放大。
   *   要让人一眼看出"这是个筒、不是个圆盘"，靠的是四条边线：
   *   外壁圆柱、内壁圆柱、上端环面、下端环面。少画内壁或端面，它就变成一张纸片了。
   *   这也直接关系到物理：**液膜同时贴住内壁和外壁，才有 π(D₁+D₂) 那么长的接触线**。
   */
  _buildRing() {
    const g = new THREE.Group();
    g.position.set(AX, 0, AZ);
    this.scene.add(g);
    this.ringGroup = g;

    const wallMat = new THREE.MeshStandardMaterial({
      color: COL.ring, roughness: 0.22, metalness: 0.95,
      emissive: 0x223040, emissiveIntensity: 0.25,
      side: THREE.DoubleSide,          // 内外壁共用：从侧面透过筒口也能看到内壁
    });

    // ── 筒壁：外圆柱 + 内圆柱（都是开口圆筒，端面另画）
    const shellGeo = new THREE.CylinderGeometry(RING_RO, RING_RO, RING_HW * 2, 96, 1, true);
    const outer = new THREE.Mesh(shellGeo, wallMat);
    outer.position.y = RING_CY;
    outer.castShadow = true;
    g.add(outer);
    const inner = new THREE.Mesh(
      new THREE.CylinderGeometry(RING_RI, RING_RI, RING_HW * 2, 96, 1, true), wallMat
    );
    inner.position.y = RING_CY;
    g.add(inner);

    // ── 上下端面：环形（RingGeometry），把 1 mm 的壁厚"封口"
    const capGeo = new THREE.RingGeometry(RING_RI, RING_RO, 96, 1);
    const capTop = new THREE.Mesh(capGeo, wallMat);
    capTop.rotation.x = -Math.PI / 2;
    capTop.position.y = RING_TOP_Y;
    g.add(capTop);
    const capBot = new THREE.Mesh(capGeo, wallMat);
    capBot.rotation.x = Math.PI / 2;
    capBot.position.y = RING_BOT;
    capBot.castShadow = true;
    g.add(capBot);
    this.ringMesh = outer;

    // ── 三根吊丝：筒上沿 → 并股点
    const wireMat = new THREE.MeshStandardMaterial({
      color: 0xb9c6d2, roughness: 0.35, metalness: 0.85,
    });
    const strut = (p0, p1, r) => {
      const len = p0.distanceTo(p1);
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 10), wireMat);
      m.position.copy(p0.clone().add(p1).multiplyScalar(0.5));
      m.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0), p1.clone().sub(p0).normalize()
      );
      g.add(m);
    };
    for (let i = 0; i < 3; i++) {
      const a = (Math.PI / 2) + (i * TAU_THIRD);
      strut(
        new THREE.Vector3(Math.cos(a) * RING_MAJOR, RING_TOP_Y, Math.sin(a) * RING_MAJOR),
        new THREE.Vector3(Math.cos(a) * CONV_R, CONV_CY, Math.sin(a) * CONV_R),
        0.0045
      );
    }

    // ── 并股接头：短短一节套管，看着就是"三股绞成一股"
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(CONV_R * 1.35, CONV_R * 1.05, 0.026, 16), wireMat);
    collar.position.y = CONV_CY + 0.006;
    g.add(collar);

    // ── 单股吊丝：接头 → 弯钩最低点（吊丝正是从 U 形钩的最低处托住的）
    strut(
      new THREE.Vector3(0, CONV_CY + 0.004, 0),
      // 收在弯钩**中心线**上（不是外表面）：吊丝端头埋进钩管里，接缝处才不会漏出一条缝
      new THREE.Vector3(0, HOOK_CY - HOOK_R, 0),
      0.006
    );
  }

  // ═══════════════════════════════════════════ 砝码盘（定标用）
  _buildPan() {
    // 局部原点 = 挂钩中心所在高度（y = 0 对应 HOOK_CY）
    const g = new THREE.Group();
    g.position.set(AX, HOOK_CY, AZ);
    this.scene.add(g);
    this.panGroup = g;

    const PAN_Y = -0.37;                // 盘面（相对挂钩中心）
    const wireMat = new THREE.MeshStandardMaterial({ color: 0xb9c6d2, roughness: 0.35, metalness: 0.85 });
    for (let i = 0; i < 3; i++) {
      const a = (Math.PI / 2) + (i * TAU_THIRD);
      // 盘丝从弯钩的**下沿**出发（弯钩是下半圆，下沿就是 HOOK_CY − HOOK_R − HOOK_T）
      const p0 = new THREE.Vector3(0, -HOOK_R, 0);   // 从钩管中心线出发，接缝藏进管壁里
      const p1 = new THREE.Vector3(Math.cos(a) * 0.20, PAN_Y, Math.sin(a) * 0.20);
      const len = p0.distanceTo(p1);
      const wire = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, len, 8), wireMat);
      wire.position.copy(p0.clone().add(p1).multiplyScalar(0.5));
      wire.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), p1.clone().sub(p0).normalize());
      g.add(wire);
    }

    // 盘：薄圆盘 + 一圈翻边
    this._cyl(g, { r0: 0.21, h: 0.016, y: PAN_Y, color: 0xc3ced9, rough: 0.3, metal: 0.88 });
    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(0.21, 0.010, 10, 36),
      new THREE.MeshStandardMaterial({ color: 0xaebbc7, roughness: 0.3, metalness: 0.88 })
    );
    rim.rotation.x = Math.PI / 2;
    rim.position.y = PAN_Y + 0.008;
    g.add(rim);
    this.panY = PAN_Y;

    // 砝码：0.5 g 一片，最多 10 片
    const wMat = (i) => new THREE.MeshStandardMaterial({
      color: i % 2 ? COL.brass : 0xaab6c0, roughness: 0.35, metalness: 0.7,
    });
    this.weights = [];
    for (let i = 0; i < 10; i++) {
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.020, 24), wMat(i));
      w.position.set(0, PAN_Y + 0.018 + i * 0.021, 0);
      w.castShadow = true;
      w.visible = false;
      g.add(w);
      this.weights.push(w);
    }
  }

  // ═══════════════════════════════════════════ 玻璃皿 + 升降台
  /**
   * `dishCar` 的**局部原点放在"自由液面"上**：水柱顶面 = y 0，皿底在 y ≈ −0.245。
   * 于是一整组（玻璃、水、台面）随 `dishCar.position.y` 整体升降，
   * `dishCar.position.y = RING_CY − h·WM` 就是"液面往下走 = h 变大"。
   *
   * 本实验不做恒温，所以这里**没有恒温夹套、没有循环水管** —— 就是一只敞口的玻璃皿。
   */
  _buildDish() {
    // ⚠ 这一组的**位移必须在这里定死**（x = AX、z = AZ），否则皿会落在场景原点，
    //   与吊在 AX 处的圆环错开 —— 看起来就是"环没有对准液面"。
    //   局部原点是**自由液面**；y 取 RING_BOT，因为 h = 0 的定义就是"液面与筒下沿齐平"。
    const g = new THREE.Group();
    g.position.set(AX, RING_BOT, AZ);
    this.scene.add(g);
    this.dishCar = g;

    // ── 玻璃皿：开口侧壁 + 底板
    const glassMat = new THREE.MeshStandardMaterial({
      color: COL.glass, roughness: 0.12, metalness: 0.05,
      transparent: true, opacity: 0.22, side: THREE.DoubleSide,
    });
    const side = new THREE.Mesh(new THREE.CylinderGeometry(DISH_R, DISH_R, 0.27, 48, 1, true), glassMat);
    side.position.y = -0.11;
    g.add(side);
    const bot = new THREE.Mesh(new THREE.CylinderGeometry(DISH_R, DISH_R, DISH_T, 48), glassMat);
    bot.position.y = -0.245 + DISH_T / 2;
    g.add(bot);
    // 皿口翻边（让"敞口"这件事看得见）
    const lip = new THREE.Mesh(
      new THREE.TorusGeometry(DISH_R, 0.010, 8, 48),
      new THREE.MeshStandardMaterial({
        color: COL.glass, roughness: 0.12, metalness: 0.05,
        transparent: true, opacity: 0.34, side: THREE.DoubleSide,
      })
    );
    lip.rotation.x = Math.PI / 2;
    lip.position.y = 0.025;
    g.add(lip);

    // ── 水柱（顶面正好是自由液面）
    const water = new THREE.Mesh(
      new THREE.CylinderGeometry(WATER_R, WATER_R, WATER_H, 48),
      new THREE.MeshStandardMaterial({
        color: COL.water, roughness: 0.15, metalness: 0.0,
        transparent: true, opacity: 0.52,
        emissive: 0x0d3a58, emissiveIntensity: 0.45,
      })
    );
    water.position.y = -WATER_H / 2;
    g.add(water);
    this.waterMesh = water;

    // 自由液面高光
    const surf = new THREE.Mesh(
      new THREE.CircleGeometry(WATER_R, 48),
      new THREE.MeshBasicMaterial({ color: 0x7fe2ff, transparent: true, opacity: 0.30, side: THREE.DoubleSide })
    );
    surf.rotation.x = -Math.PI / 2;
    surf.position.y = 0.0015;
    g.add(surf);

    // ── 升降台面（随皿一起动）
    this._cyl(g, { r0: 0.68, h: 0.045, y: -0.2675, color: 0x2b3843, rough: 0.55, metal: 0.5, seg: 40 });

    // ── 液面指针：从皿沿外侧水平伸到刻度尺，尖端指着"液面高度"
    const ptrX0 = DISH_R + 0.01, ptrX1 = RULER_X - AX + 0.21;
    const ptr = new THREE.Mesh(
      new THREE.BoxGeometry(ptrX1 - ptrX0, 0.014, 0.024),
      new THREE.MeshBasicMaterial({ color: COL.amber })
    );
    ptr.position.set((ptrX0 + ptrX1) / 2, 0.004, 0);
    g.add(ptr);

    // ── 升降台固定部分：底座 + 螺杆 + 手轮
    const fix = new THREE.Group();
    this.scene.add(fix);
    this.liftFixed = fix;
    this._cyl(fix, { r0: 0.60, h: 0.05, x: AX, y: TBL + 0.025, z: AZ, color: 0x1f2a33, rough: 0.7, metal: 0.3, seg: 40 });
    this.liftColumn = this._cyl(fix, {
      r0: 0.19, h: 1, x: AX, y: TBL + 0.05 + 0.5, z: AZ, color: 0x8f9ca8, rough: 0.35, metal: 0.86,
    });

    // 手轮：轴沿 x，转一圈 = 升降台走一格
    const wheel = new THREE.Group();
    wheel.position.set(AX + 0.40, TBL + 0.30, AZ);
    wheel.rotation.y = Math.PI / 2;
    fix.add(wheel);
    const wm = new THREE.MeshStandardMaterial({ color: 0x2b3843, roughness: 0.45, metalness: 0.6 });
    const tor = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.016, 10, 36), wm);
    wheel.add(tor);
    for (let i = 0; i < 3; i++) {
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.22, 0.012), wm);
      spoke.rotation.z = Math.PI / 2;
      spoke.rotation.x = (i * Math.PI) / 3;
      wheel.add(spoke);
    }
    this.wheel = wheel;
    // 传动轴
    this._cyl(fix, { r0: 0.030, h: 0.42, x: AX + 0.20, y: TBL + 0.30, z: AZ, color: 0x2b3843, rough: 0.5, metal: 0.6 });
  }

  // ═══════════════════════════════════════════ 刻度尺（读 h）
  /**
   * 刻度尺固定在台面上（表座 + 立柱），立在玻璃皿旁边 ——
   * 不加底座它就是一块"凭空浮着的板子"，屏幕上一眼就看得出不对。
   */
  _buildRuler() {
    const tex = this._makeRulerTexture();
    const h = RULER_TOP_Y - RULER_BOT_Y;
    const g = new THREE.Group();
    this.scene.add(g);

    // 表座
    this._case(g, {
      w: 0.30, h: 0.045, d: 0.26, x: RULER_X, y: TBL + 0.0225, z: AZ,
      color: 0x1a2530, rough: 0.78, metal: 0.22,
    });
    // 立柱：从座面顶到尺的下沿
    const postTop = RULER_BOT_Y + 0.02;
    const postBot = TBL + 0.045;
    this._cyl(g, {
      r0: 0.026, h: postTop - postBot, x: RULER_X, y: (postTop + postBot) / 2, z: AZ,
      color: 0x8f9ca8, rough: 0.36, metal: 0.84,
    });

    // BoxGeometry 材质顺序：+x, −x, +y, −y, +z, −z —— 只有 +z（正面）贴刻度
    const blank = () => new THREE.MeshStandardMaterial({ color: 0x1a2630, roughness: 0.6, metalness: 0.2 });
    const plate = new THREE.Mesh(
      new THREE.BoxGeometry(RULER_W, h, 0.014),
      [
        blank(), blank(), blank(), blank(),
        new THREE.MeshStandardMaterial({
          map: tex, roughness: 0.5, metalness: 0.12,
          emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.45,
        }),
        blank(),
      ]
    );
    plate.position.set(RULER_X, RULER_CY, AZ);
    plate.castShadow = true;
    g.add(plate);
    this.ruler = g;
  }

  /**
   * 刻度尺纹理。**按毫米画**（1 mm = 10 px），竖直方向按 `MMH` 折算世界尺寸 ——
   * 刻度间距与皿的位移必须用同一个比例，否则刻度读数和实际位移对不上
   * （亥姆霍兹的网格板就在这里栽过一次：纹理按 mm、几何按世界坐标，格线密了一倍）。
   * 纹理的横向 mm 只是画布宽度单位，与竖直比例无关。
   */
  _makeRulerTexture() {
    const PPMM = 10;                                  // 纹理像素 / 毫米
    const W = Math.round(RULER_W / MM);              // 尺宽（mm）= 20
    const Hmm = RULER_MM_BOT - RULER_MM_TOP;          // = 16 mm
    const cv = document.createElement('canvas');
    cv.width = W * PPMM; cv.height = Hmm * PPMM;
    const c = cv.getContext('2d');
    c.fillStyle = '#131e27';
    c.fillRect(0, 0, cv.width, cv.height);

    // h 值 → 画布 y：h = RULER_MM_TOP 在最上面
    const py = (hmm) => ((hmm - RULER_MM_TOP) / Hmm) * cv.height;

    // 刻度线
    for (let mm = RULER_MM_TOP; mm <= RULER_MM_BOT; mm++) {
      const y = py(mm);
      const major = mm % 5 === 0;
      const mid = mm % 2 === 0;
      c.strokeStyle = mm === 0 ? 'rgba(255,209,102,0.95)'
        : (major ? 'rgba(53,214,255,0.85)' : (mid ? 'rgba(53,214,255,0.5)' : 'rgba(53,214,255,0.26)'));
      c.lineWidth = mm === 0 ? 3 : (major ? 2.4 : (mid ? 1.8 : 1.2));
      c.beginPath();
      c.moveTo(4, y); c.lineTo(major ? W * PPMM - 4 : W * PPMM * 0.62, y);
      c.stroke();
    }
    // 数字（每 2 mm）
    c.font = '600 30px "JetBrains Mono", Consolas, monospace';
    c.textAlign = 'right'; c.textBaseline = 'middle';
    for (let mm = RULER_MM_TOP; mm <= RULER_MM_BOT; mm += 2) {
      const y = py(mm);
      c.strokeStyle = 'rgba(19,30,39,0.9)'; c.lineWidth = 6;
      c.strokeText(String(mm), W * PPMM - 8, y);
      c.fillStyle = mm === 0 ? 'rgba(255,209,102,1)' : 'rgba(196,231,245,0.92)';
      c.fillText(String(mm), W * PPMM - 8, y);
    }
    // 竖排标题
    c.save();
    c.translate(18, cv.height / 2);
    c.rotate(-Math.PI / 2);
    c.font = '600 26px "Segoe UI", sans-serif';
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillStyle = 'rgba(107,136,153,0.95)';
    c.fillText('h / mm', 0, 0);
    c.restore();

    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    return tex;
  }

  // ═══════════════════════════════════════════ 液膜
  /**
   * 液膜**不是直筒**，而是一条"上宽—收腰—再回到接触线"的旋转曲面：
   *   · 上端（j = 0/1）略微外撇，视觉上包住环的内外两条接触线；
   *   · 中下部按 `filmNeck` 收腰（平台段几乎不收，临近断裂收得很厉害）；
   *   · 下端回到接触线半径，与自由液面上的**润湿环**相接。
   * 顶点色做成"上亮下暗、贴液面处再提一点"，才看得出膜被拉薄的过程。
   *
   * 另外两样小东西让"拉脱"这件事读得出来：
   *   · `meniscus` 润湿环 —— 液面被环拉起来的一圈隆起，随拉升变粗、随缩颈变细；
   *   · `wetRing`  残水环 —— 环一离开液面，环壁上就挂着一圈水（膜断了它也还在）。
   */
  _buildFilm() {
    // 液膜是**双面**渲染的薄面（正反两层叠加），所以 opacity 必须压得比直觉低：
    // 0.80 时两层叠起来就是一只不透光的白桶，收腰完全看不见。
    //
    // ⚠ 但也**不能用 MeshBasicMaterial**：basic 不受光照，整片膜就是一团均匀白雾，
    //   在同样偏亮的液面上对比度≈0，远看像"筒底挂了个虚边"。必须用受光材质，
    //   靠 key 光 + 青色轮廓光在曲面上打出明暗过渡 —— 收腰那条内凹的轮廓才立得住。
    //   clearcoat 给一层水膜特有的高光，roughness 压到 0.08 才像"水"而不是"塑料袋"。
    this.filmMat = new THREE.MeshPhysicalMaterial({
      // 颜色**偏冷偏暗**（0x86c3dc）而不是纯白：真实水膜靠全反射成像，比它背后那片
      // 被顶灯打亮的液面**暗**，轮廓才浮得出来。纯白 + 高不透明度只会糊进液面里。
      color: 0x86c3dc, vertexColors: true, transparent: true, opacity: 0.58,
      roughness: 0.05, metalness: 0.30,
      clearcoat: 1.0, clearcoatRoughness: 0.04,
      emissive: 0x0a2330, emissiveIntensity: 0.26,
      side: THREE.DoubleSide, depthWrite: false,
    });
    this.meniscusMat = new THREE.MeshBasicMaterial({
      color: 0x9fe8ff, transparent: true, opacity: 0.82, depthWrite: false,
    });
    this.meniscus = new THREE.Mesh(new THREE.TorusGeometry(RING_MAJOR, 0.007, 8, 56), this.meniscusMat);
    this.meniscus.rotation.x = Math.PI / 2;
    this.meniscus.visible = false;
    this.scene.add(this.meniscus);

    // 筒壁下沿的残水：一圈比筒壁略胖的润湿水膜，膜断了它还在
    this.wetMat = new THREE.MeshBasicMaterial({
      color: 0xa8e8ff, transparent: true, opacity: 0.42, depthWrite: false,
    });
    this.wetRing = new THREE.Mesh(
      new THREE.TorusGeometry(RING_MAJOR, 0.008, 10, 56), this.wetMat
    );
    this.wetRing.rotation.x = Math.PI / 2;
    this.wetRing.position.set(AX, RING_BOT, AZ);
    this.wetRing.visible = false;
    this.scene.add(this.wetRing);

    this.filmMesh = null;
    this._filmSig = '';
  }

  /**
   * 液膜的旋转轮廓。局部坐标：**y = 0 是筒下沿**（不是筒中平面！），向下到 y = −Hf。
   * 起点直接放在筒下沿是关键：膜本来就只有几毫米高，从筒中平面起画会有半截藏在筒壁里，
   * 剩下的一截贴着水面，读不出"膜被拉出来"这件事。
   */
  _filmProfile(Hf, neck) {
    const R = RING_MAJOR;                              // 膜挂在环的平均直径上
    // 收腰强度：平台段只带一点点腰（≈ 0.085），越接近断裂腰越细。
    // ⚠ 这里可以比 `filmNeck` 更"戏剧化"一点 —— 读数不变靠的是 neck 因子，
    //   轮廓只负责把它画出来，而实际能渲染到的最后一帧是 h = 3.5 mm（neck ≈ 0.71），
    //   所以指数取 0.85（而不是 1.6）才能让那一帧的缩颈肉眼可见。
    const waist = 0.085 + 0.46 * (1 - neck) ** 0.85;
    const N = 24;
    const pts = [];
    for (let j = 0; j <= N; j++) {
      const u = j / N;
      let r = R * (1 - waist * Math.sin(Math.PI * Math.pow(u, 1.35)));
      // 头两点略往里收，膜才是"从筒下沿长出来"的，而不是在筒壁外糊一圈领子
      if (j === 0) r = R * 0.995;
      else if (j === 1) r = R * 0.975;
      pts.push(new THREE.Vector2(Math.max(0.005, r), -u * Hf));
    }
    return pts;
  }

  /** 液膜每帧重建，但只在 h 真的变了才动手（旧几何必须 dispose，否则一直漏显存） */
  _updateFilm(h) {
    const ramp = filmRamp(h);
    const neck = filmNeck(h);
    const on = h > 0 && neck > 0;
    // 环一旦离开液面，环壁上就挂着一圈残水（膜断了也还在）
    this.wetRing.visible = h > 0;
    if (!on) {
      if (this.filmMesh) this.filmMesh.visible = false;
      this.meniscus.visible = false;
      return;
    }
    const sig = `${h.toFixed(5)}|${neck.toFixed(4)}|${ramp.toFixed(3)}`;
    if (sig === this._filmSig && this.filmMesh) {
      this.filmMesh.visible = true;
      this.meniscus.visible = true;
      return;
    }
    this._filmSig = sig;

    // 液面相对**筒中平面**的 y。h = 0 时液面正好落在筒的下沿，所以先减掉半筒高；
    // 之后 h 每涨 1 mm，液面就往下走 1 mm（× 竖直放大的 HX）。
    const ySurf = -RING_HW - h * WM * HX;
    const yTop = -RING_HW;                          // 膜的顶边贴着筒的下沿
    const Hf = Math.max(yTop - ySurf, 0.002);       // 膜高 = h·WM·HX（膜长就是 h）
    const H = -ySurf;                               // 液面到筒中平面的距离（润湿环用）
    const geo = new THREE.LatheGeometry(this._filmProfile(Hf, neck), 56);
    // 顶点色：顶边近白、往下**渐变到水色** —— 筒壁和水面都偏冷色，
    // 只有"上白下渐隐"这个梯度才能把几毫米的膜从水面上摘出来；
    // 下端收到水色而不是压暗，否则膜底那一圈会亮成一个"喇叭口/水碗"。
    const pos = geo.attributes.position;
    const col = new Float32Array(pos.count * 3);
    const lerp = (a, b, t) => a + (b - a) * t;
    for (let i = 0; i < pos.count; i++) {
      const t = Hf > 1e-6 ? clamp(-pos.getY(i) / Hf, 0, 1) : 0;
      col[i * 3] = lerp(0.92, 0.14, t);
      col[i * 3 + 1] = lerp(0.99, 0.46, t);
      col[i * 3 + 2] = lerp(1.00, 0.75, t);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));

    if (!this.filmMesh) {
      this.filmMesh = new THREE.Mesh(geo, this.filmMat);
      this.scene.add(this.filmMesh);
    } else {
      this.filmMesh.geometry.dispose();
      this.filmMesh.geometry = geo;
    }
    // 轮廓自带 y 偏移（y = 0 在筒下沿），所以原点钉在"筒中平面 + yTop"（= RING_BOT）
    this.filmMesh.position.set(AX, RING_CY + yTop, AZ);
    this.filmMesh.visible = true;

    // 润湿环：下接触线。它在液面上、**随环固定不动**（缩颈发生在膜的中部，
    // 上下两条接触线都还在原地），所以半径只随缩颈略收一点点，不能跟着腰一起缩 ——
    // 否则膜底（半径 R）会比润湿环宽出一圈，看着像个喇叭口。
    const mr = RING_MAJOR * (1 - 0.07 * (1 - neck));
    const mt = 0.005 + 0.005 * ramp;
    this.meniscus.geometry.dispose();
    this.meniscus.geometry = new THREE.TorusGeometry(mr, mt, 8, 56);
    this.meniscus.material.opacity = 0.45 + 0.37 * ramp;
    this.meniscus.position.set(AX, RING_CY - H, AZ);
    this.meniscus.visible = true;
  }

  // ═══════════════════════════════════════════ 力敏传感器显示仪
  _buildMeter() {
    const g = new THREE.Group();
    g.position.set(MTR.x, 0, MTR.z);
    this.scene.add(g);
    this.mtrGroup = g;

    this._case(g, { w: MTR.w, h: MTR.h, d: MTR.d, x: 0, y: TBL + MTR.h / 2, z: 0 });
    this.mtrPanel = this._addTopPanel(g, SNR_CANVAS, { L: MTR, padX: 0.07, padZ: 0.05 });

    // 旋钮半径按面板缩放比折算，才与画布上那个圆孔严格对齐
    const kp = this._panelPos(this.mtrPanel, SNR_KNOB.px, SNR_KNOB.py, 0.036);
    this._addKnob(g, {
      x: kp.x, y: kp.y, z: kp.z, r: SNR_KNOB.r * this.mtrPanel.s, h: 0.070, axis: 'y',
    });

    // 信号输入接线柱（记世界坐标 —— 那根线在场景根节点下画）
    this.mtrTerm = this._addPost(g, {
      x: -0.42, y: TBL + 0.30, z: MTR.d / 2 - 0.02, h: 0.085, r: 0.026, color: 0x7f96a6,
    }).userData.top.clone().add(new THREE.Vector3(MTR.x, 0, MTR.z));
  }

  // ═══════════════════════════════════════════ 导线
  /**
   * 只有一根线：**力敏传感器 → 力敏传感器显示仪**。
   * （本实验不做恒温，所以没有循环水管；温度由控制台的室温滑杆设定，台面上不另设温度计。）
   *
   * 端点取自仪器**真实接线柱的世界坐标**。走线带 z = ZBUS 在仪器前脸（z = −1.01）
   * 之外，否则线会从机箱内部穿过去。
   */
  _buildWires() {
    const g = new THREE.Group();
    this.scene.add(g);
    this.wireGroup = g;

    // 信号线：薄片固定端（夹持块后方）出来 → 沿吊杆往上 → 上台面走线带 → 显示仪输入柱
    const sRear = new THREE.Vector3(BLADE_CLAMP_X + 0.075, BLADE_Y, AZ - BLADE_W / 2);
    this.sigCable = makeTube([
      sRear.clone(),
      new THREE.Vector3(BLADE_CLAMP_X + 0.10, BLADE_Y + 0.07, AZ - BLADE_W / 2 - 0.10),
      new THREE.Vector3(AX + 0.02, ARM_Y - 0.34, AZ - 0.46),
      new THREE.Vector3(AX + 0.38, TBL + 0.86, -0.72),
      new THREE.Vector3(MTR.x - 0.72, TBL + 0.60, -0.88),
      new THREE.Vector3(this.mtrTerm.x, YBUS, ZBUS),
      new THREE.Vector3(this.mtrTerm.x, YBUS, this.mtrTerm.z - 0.10),
      this.mtrTerm.clone(),
    ], 0.011, WIRE.signal);
    g.add(this.sigCable);
  }

  // ═══════════════════════════════════════════ 读数标签（跟着环走）
  _buildReadTag() {
    const cv = document.createElement('canvas');
    cv.width = 620; cv.height = 176;
    const ctx = cv.getContext('2d');
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex, transparent: true, depthTest: false, depthWrite: false,
    }));
    // ── 读数标签（必须显式摆位 —— 默认在场景原点，会飘在画面正中间挡住仪器）
    sp.scale.set(0.80, 0.227, 1);
    sp.renderOrder = 999;
    this.scene.add(sp);
    this.readTag = { cv, ctx, tex, sp };
  }

  // ═══════════════════════════════════════════ 模式切换
  /**
   * 'calib'：只挂砝码盘 —— **水与容器整组撤走**（玻璃皿、水、升降台全部隐藏）。
   * 'pull' ：挂金属圆环，玻璃皿在环的正下方。
   *
   * ⚠ 旧实现是把皿横移到一边（`position.x = AX + 0.95`），结果画面里仍旧摆着一只空皿
   *   和一台升降台，观感上"容器还在场"。定标本来就不需要水，直接隐藏才对。
   */
  setMode(mode, { instant = false } = {}) {
    this.mode = mode;
    this.state.mode = mode;
    const calib = mode === 'calib';
    this.ringGroup.visible = !calib;
    this.panGroup.visible = calib;
    this.dishCar.visible = !calib;
    this.liftFixed.visible = !calib;
    this.ruler.visible = !calib;
    // 液膜 / 润湿环 / 残水环交给 _updateFilm 按 h 决定，这里只在切到定标时先收掉
    if (calib) {
      if (this.filmMesh) this.filmMesh.visible = false;
      this.meniscus.visible = false;
      this.wetRing.visible = false;
    }
    void instant;
  }

  // ═══════════════════════════════════════════ 每帧更新
  update(s = {}) {
    const st = this.state = { ...this.state, ...s };
    const calib = st.mode === 'calib';
    const h = calib ? 0 : st.h;

    // ── 液面 / 皿高度：dy = −h·WM·HX（液面往下走 = h 变大；HX 见文件头的竖直放大说明）
    //    h = 0 时液面与**筒下沿**齐平，所以基线是 RING_BOT 而不是 RING_CY。
    const dy = -h * WM * HX;
    this.dishCar.position.y = RING_BOT + dy;

    // ── 升降台伸缩柱 + 手轮
    const platBot = this.dishCar.position.y - 0.29;
    const colH = Math.max(0.05, platBot - (TBL + 0.05));
    this.liftColumn.scale.y = colH;
    this.liftColumn.position.y = TBL + 0.05 + colH / 2;
    this.wheel.rotation.x = -h * WM * 3.2;

    // ── 液膜
    this._updateFilm(h);

    // ── 砝码片
    const n = clamp(Math.round((st.mass || 0) * 1e3 / 0.5), 0, this.weights.length);
    for (let i = 0; i < this.weights.length; i++) this.weights[i].visible = i < n;

    // ── 传感器指示灯随受力变化
    if (this.sensorLed) {
      const lit = clamp(Math.abs(st.U || 0) / 10, 0, 1);
      this.sensorLed.material.opacity = 0.35 + 0.6 * lit;
    }

    // ── 读数标签（定标时贴着砝码盘，拉脱时跟着环走）
    this._redrawReadTag(st, h, calib);
    // ⚠ 位置别放到"仪器正前方"：它是 Sprite，永远正对相机、且世界尺寸固定，
    //   摆在 x ≈ 0 处会把显示仪的面板整块糊住（旧位置 AX + 1.00 正好在那儿）。
    //   现在贴着被测物（盘 / 环）的右上方，既近又不会压住两台仪器的面板。
    this.readTag.sp.position.set(
      calib ? AX + 0.46 : AX + 0.72,
      calib ? BLADE_Y - 0.30 : RING_CY + 0.46,
      calib ? AZ + 0.34 : AZ + 0.06
    );

    // ── 两块面板
    this._redrawSensor(st, calib);
  }

  _redrawReadTag(st, h, calib) {
    const { ctx, cv, tex } = this.readTag;
    const sig = calib
      ? `c|${(st.mass || 0).toFixed(6)}|${(st.U || 0).toFixed(3)}|${st.hold}`
      : `p|${h.toFixed(6)}|${(st.U || 0).toFixed(3)}|${st.hold}|${st.Uring ?? -1}|${st.uMax || 0}`;
    if (this._sig.tag === sig) return;
    this._sig.tag = sig;

    ctx.clearRect(0, 0, cv.width, cv.height);
    const r = 26, pad = 8;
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

    if (calib) {
      ctx.font = F(40, 500); ctx.fillStyle = '#6b8899'; ctx.textAlign = 'left';
      ctx.fillText('m', 36, 60);
      ctx.fillText('U', 36, 118);
      ctx.font = F(44, 650); ctx.fillStyle = '#e6f2f8'; ctx.textAlign = 'right';
      ctx.fillText(((st.mass || 0) * 1e3).toFixed(2), 350, 60);
      ctx.fillStyle = st.hold ? '#53ffc4' : '#ffd166';
      ctx.fillText((st.U || 0).toFixed(2), 440, 118);
      ctx.font = F(30, 500); ctx.fillStyle = '#6b8899'; ctx.textAlign = 'left';
      ctx.fillText('g', 358, 60);
      ctx.fillText('mV', 448, 118);
    } else {
      ctx.font = F(40, 500); ctx.fillStyle = '#6b8899'; ctx.textAlign = 'left';
      ctx.fillText('h', 36, 60);
      ctx.fillText('U', 36, 118);
      ctx.font = F(44, 650); ctx.fillStyle = '#e6f2f8'; ctx.textAlign = 'right';
      ctx.fillText((h * 1e3).toFixed(1), 300, 60);
      ctx.fillStyle = st.hold ? '#53ffc4' : '#ffd166';
      ctx.fillText((st.U || 0).toFixed(2), 460, 118);
      ctx.font = F(30, 500); ctx.fillStyle = '#6b8899'; ctx.textAlign = 'left';
      ctx.fillText('mm', 308, 60);
      ctx.fillText('mV', 468, 118);
    }
    tex.needsUpdate = true;
  }

  _redrawSensor(st, calib) {
    const sig = `${(st.U || 0).toFixed(3)}|${st.mode}|${(st.k || 0).toFixed(5)}|${st.kFrom}|${st.hold}`;
    if (this._sig.sensor === sig) return;
    this._sig.sensor = sig;
    drawSensorPanel(this.mtrPanel.ctx, this.mtrPanel.cv.w, this.mtrPanel.cv.h, {
      U: st.U || 0, mode: calib ? 'calib' : 'pull',
      k: st.k || SENSOR_K_NOMINAL, kFrom: st.kFrom || 'nominal',
      hold: !!st.hold, over: (st.U || 0) > 19.995,
    });
    this.mtrPanel.tex.needsUpdate = true;
  }

  setPaused(p) { this.paused = p; }

  // ═══════════════════════════════════════════ 视角
  /**
   * 把相机挪到"刚好框住 box"的位置。
   * `dropY`：整块画面**向下平移**多少（相机与目标点一起降），用来把主体的位置抬高一点 ——
   * 这套装置"又宽又矮"（5.2 × 2.8），按宽度贴合后竖直方向必然剩一片空背景，
   * 往下一压就能让台面填满下半幅、主体育到中间。
   */
  _frameBox(box, azDeg, elDeg, { pad = 1.08, dropY = 0 } = {}) {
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
    const tgt = c.clone();
    const pos = c.clone().addScaledVector(dir, dist);
    if (dropY) { tgt.y -= dropY; pos.y -= dropY; }
    this._tweenTo(pos, tgt, this._viewOpts?.instant === true);
  }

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

  _boxes() {
    // 皿本体的最高点：h = −5 mm 时皿顶会升到筒下沿之上（含竖直放大 HX）
    const dishTopY = RING_BOT + 5e-3 * WM * HX + 0.10;
    return {
      stand: new THREE.Box3(
        new THREE.Vector3(STAND.x - 0.45, TBL, STAND.z - 0.40),
        new THREE.Vector3(STAND.x + 0.45, ROD_TOP + 0.08, STAND.z + 0.40)
      ),
      // 薄片 + 吊杆 + 挂钩 一整块
      sensor: new THREE.Box3(
        new THREE.Vector3(AX - 0.10, HOOK_BOT - 0.06, AZ - 0.26),
        new THREE.Vector3(AX + 0.58, ARM_Y + 0.08, AZ + 0.26)
      ),
      // 环 + 液膜 + 皿 + 升降台 一块儿框
      ring: new THREE.Box3(
        new THREE.Vector3(AX - 1.00, TBL, AZ - 0.86),
        new THREE.Vector3(AX + 1.10, dishTopY, AZ + 0.82)
      ),
      mtr: new THREE.Box3(
        new THREE.Vector3(MTR.x - MTR.w / 2, TBL, MTR.z - MTR.d / 2),
        new THREE.Vector3(MTR.x + MTR.w / 2, TBL + MTR.h + 0.20, MTR.z + MTR.d / 2)
      ),
      wires: new THREE.Box3(
        new THREE.Vector3(AX - 0.30, TBL, -1.05),
        new THREE.Vector3(MTR.x + 0.70, ARM_Y, 0.20)
      ),
    };
  }

  _frameTargets(keys, az, el, { pad = 1.08, dropY = 0 } = {}) {
    const box = new THREE.Box3();
    const P = this._boxes();
    for (const k of keys) if (P[k]) box.union(P[k]);
    if (box.isEmpty()) box.set(new THREE.Vector3(-1, TBL, -1), new THREE.Vector3(1, TBL + 1, 1));
    this._frameBox(box, az, el, { pad, dropY });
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

  /** 机位：'iso' | 'front' | 'top' | 'ring' | 'film' | 'sensor' | 'meter' */
  setView(name, { instant = false } = {}) {
    this._viewOpts = { instant };
    // 读数标签是给"全景视角"看的：特写时它在画面里能占掉三分之一，把仪器整个挡住。
    if (this.readTag) {
      this.readTag.sp.visible = !['ring', 'film', 'sensor', 'meter'].includes(name);
    }
    switch (name) {
      // ⚠ 仰角别太小：两台仪器的面板是**平铺在箱顶**的，el = 7° 时它们只是一排黑盒子，
      //   而且这套装置的包络"又宽又矮"，俯角小的时候竖直方向会剩一大片空背景。
      case 'front': this._frameTargets(['stand', 'sensor', 'ring', 'mtr'], 0, 26, { dropY: 0.55 }); break;
      case 'top': this._frameTargets(['stand', 'ring', 'mtr'], 0, 78, { dropY: 0.10 }); break;
      case 'ring': {
        // 环 + 液膜 + 皿的特写（把刻度尺和读数标签一起框进去）
        const box = new THREE.Box3(
          new THREE.Vector3(AX - 0.78, RING_CY - 0.62, AZ - 0.62),
          new THREE.Vector3(AX + 1.10, ARM_Y - 0.22, AZ + 0.56)
        );
        this._frameBox(box, 11, 15, { pad: 1.02 });
        break;
      }
      case 'film': {
        // 液膜特写：**只框"筒下沿 + 膜 + 液面"这一小块**。
        // 4 mm 的膜在 35 mm 的筒旁边只有 1/8 直径，框得稍宽一点就只剩几个像素了。
        // ⚠ 下界只放到筒底以下 0.11：膜是**从筒底往上长**的，框底再往下就是空水 + 皿底，
        //   格子盒把这些也算进去以后，整段膜被顶到画面上部五分之一，看着像"没有膜"。
        //   上界只到筒上沿 +0.03 —— 再往上（吊丝、挂钩）全是黑背景，会把环挤成一条。
        const box = new THREE.Box3(
          new THREE.Vector3(AX - 0.26, RING_BOT - 0.11, AZ - 0.26),
          new THREE.Vector3(AX + 0.26, RING_TOP_Y + 0.03, AZ + 0.26)
        );
        this._frameBox(box, 26, 14, { pad: 1.00 });
        break;
      }
      case 'sensor': {
        // 样件特写：整片薄片 + 弯钩 + 挂在钩上的盘（或环）。
        // ⚠ 框太小会把相机贴到横臂上 —— 横臂伸到画面里像一堵墙，薄片反而被裁掉。
        const box = new THREE.Box3(
          new THREE.Vector3(AX - 0.36, HOOK_BOT - 0.42, AZ - 0.38),
          new THREE.Vector3(AX + 0.62, ARM_Y - 0.06, AZ + 0.38)
        );
        this._frameBox(box, 32, 20, { pad: 1.22 });
        break;
      }
      case 'meter': this._framePanel(this.mtrPanel?.mesh, { pad: 1.12, az: 0, el: 74 }); break;
      default: this._frameTargets(['stand', 'sensor', 'ring', 'mtr'], 16, 40,
        { pad: 1.00, dropY: 0.45 });
    }
  }

  // ═══════════════════════════════════════════ 循环
  animate = () => {
    if (this.disposed) return;
    this._raf = requestAnimationFrame(this.animate);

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

// ═══════════════════════════════════════════ 软管（导线 / 水管）
/**
 * 用 TubeGeometry 沿一串控制点拉一根软线，纯粹是"接线示意"，不参与物理。
 * 颜色比机箱提亮一档并按通道分色 —— 深色台面上"真实黑线"根本看不见。
 */
function makeTube(points, radius = 0.014, color = WIRE.signal) {
  const mesh = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 84, radius, 10, false),
    new THREE.MeshStandardMaterial({
      color, roughness: 0.62, metalness: 0.24,
      emissive: color, emissiveIntensity: 0.14,
    })
  );
  mesh.userData.radius = radius;
  return mesh;
}
