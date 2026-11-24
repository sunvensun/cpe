/**
 * 3D 声速测量实验台（three.js）
 * ════════════════════════════════════════════════════════════════════════
 * 台面布置（TBL = −1.15 为台面高度）：
 *
 *              信号发生器            示波器           温度计
 *        ┌──────────────┐   ┌──────────────────┐   ┌──┐
 *        └──────────────┘   └──────────────────┘   └──┘
 *   ═══════════╤═════════════════════════╤═══════════════════════════
 *              S₁                        S₂  ← 游标 ── 鼓轮
 *   └────────────────── 声速测量仪导轨（0~120 mm 刻度）────────────────┘
 *
 * 三处需要特别说明的实现：
 *
 * ① **世界坐标 ↔ 读数**：导轨上 S₁ 端面固定在 x = X_START，S₂ 端面位置
 *    x = XW(d)。_XW 是唯一的换算入口，换能器、波形、节点标记、游标读数窗
 *    全部走它，改行程只需改 RAIL_MAX / TRAVEL 两个常数。
 *
 * ② **波形是一条有厚度的"带"**（ribbon），不是 THREE.Line。
 *    WebGL 里 LineBasicMaterial 的 linewidth 在多数平台被忽略，画出来只有 1 px，
 *    在三维场景里几乎看不见。做法是每个采样点沿曲线法向吐出两个顶点，
 *    连成三角带；颜色、透明度、深度都按正常材质走。见 makeRibbon/updateRibbon。
 *
 * ③ **示波器屏幕是一块后仰的板**：铰链在箱体前沿，把板身向后抬起 α 角。
 *    group.rotation.x = +α 时，板的法线从 +y 转向 +z，正好朝上又朝观察者，
 *    与默认机位（仰角约 35°）接近正视。屏幕纹理由 ui/screen.js 绘制，
 *    只在状态真的变化时才重画（签字比对），否则拖动画布会掉帧。
 *
 * 读数面板一律**平铺在箱体顶面**（与「电表的改装与校准」保持同一套读法）。
 * ════════════════════════════════════════════════════════════════════════
 */
import * as THREE from 'three';
import { theme } from '../ui/theme.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { drawScope, drawScopeSweep, SCOPE_CANVAS } from '../ui/screen.js';
import { drawGeneratorPanel, drawCarriagePanel, GEN_CANVAS, CARR_CANVAS } from '../ui/panel.js';
import { clamp, TAU, RAIL_MAX, standingProfile, travelingProfile } from '../core/acoustics.js';

// ═══════════════════════════════════════════ 几何常数
const TBL = -1.15;                  // 台面高度
const RAIL_BASE_H = 0.16;           // 导轨底座厚度
const RAIL_TOP = TBL + RAIL_BASE_H;
const AXIS_Y = TBL + 0.42;          // 换能器声轴高度
const X_START = -1.80;              // S₁ 端面（也是 d = 0 时 S₂ 端面）的世界 x
const TRAVEL = 3.20;                // 0 ~ 120 mm 行程对应的世界长度
const X_END = X_START + TRAVEL;     // 1.40
const TC_R = 0.112;                 // 换能器半径
const TC_L = 0.20;                  // 换能器长度
const S1_CX = X_START - TC_L / 2 - 0.10;  // S₁ 中心 x（固定不动，尾部在 S1_CX − TC_L/2）
const S1_TAIL = S1_CX - TC_L / 2;         // S₁ 尾端（接驱动电缆的地方）
const WAVE_A = 0.086;               // 波形显示的振幅（世界单位）
const RIBBON_W = 0.0105;            // 波形线的半宽
const N_SAMP = 420;

/** 距离（米）→ 世界 x。全项目唯一的换算入口 */
const XW = (dm) => X_START + TRAVEL * (clamp(dm, -0.02, RAIL_MAX + 0.02) / RAIL_MAX);

const SCOPE = { x: 0.56, z: -1.46, w: 1.50, h: 0.34, d: 0.70 };
const SCOPE_TILT = 0.80;            // 屏幕抬起角（rad ≈ 46°）
const SCOPE_PW = 1.28;              // 屏幕板尺寸（宽高比与画布一致，绝不拉伸）
const SCOPE_PH = SCOPE_PW * (SCOPE_CANVAS.h / SCOPE_CANVAS.w);

const GEN = { x: -1.82, z: -1.42, w: 1.34, h: 0.46, d: 0.76 };
const THM = { x: 1.70, z: -1.18 };
const CABLE_COL = { drive: 0x7c8894, ch1: 0x6396a8, ch2: 0xa89468 };  // 三根连线：驱动 / CH1 / CH2
const TH_Y0 = TBL + 0.13;           // 0 ℃ 对应的世界高度
const TH_Y1 = TBL + 0.97;           // 40 ℃ 对应的世界高度
const TH_TMAX = 40;

// 指示色跟着主题走；外壳 / 金属 / 玻璃是**实物**，浅色下取同值。
const COL = theme.scene.colors;

export class SoundBench {
  constructor(canvas) {
    this.canvas = canvas;
    this.disposed = false;
    this.mode = 'standing';       // 'standing' | 'phase'
    this.paused = false;
    this.time = 0;

    this.state = {
      d: 0.030, lambda: 0.0086, amp: 0.6, f: 40000, tC: 20,
      dphiDeg: 0, shape: null, hold: false,
      scopeKind: 'yt',
    };

    this._sig = {};               // 各纹理的重绘签字
    this._inst = {};

    this._initRenderer();
    this._initScene();
    this._buildRail();
    this._buildScope();
    this._buildGenerator();
    this._buildThermometer();
    this._buildField();

    this.setMode('standing');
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
    this.camera = new THREE.PerspectiveCamera(42, w / h, 0.01, 120);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.55;
    this.controls.maxDistance = 20;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(0.0, AXIS_Y, -0.35);
    this.controls.update();

    // 三盏灯都留引用：切主题时要调强度
    this.hemi = new THREE.HemisphereLight(0xeaf4ff, 0x101a22, theme.scene.hemi);
    this.scene.add(this.hemi);

    const key = new THREE.DirectionalLight(0xffffff, theme.scene.key);
    key.position.set(3.6, 5.6, 4.4);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 24;
    const sc = key.shadow.camera;
    sc.left = -6; sc.right = 6; sc.top = 6; sc.bottom = -6;
    sc.updateProjectionMatrix();
    this.scene.add(key);

    const rim = new THREE.DirectionalLight(0x35d6ff, 0.85);
    rim.position.set(-4.6, 2.6, -4.0);
    this.scene.add(rim);

    const fill = new THREE.PointLight(0x7aa6ff, 0.5, 18, 2);
    fill.position.set(0, -2.4, 3.4);
    this.scene.add(fill);

    const table = new THREE.Mesh(
      new THREE.BoxGeometry(9.4, 0.12, 5.0),
      new THREE.MeshStandardMaterial({
        color: theme.scene.table, roughness: 0.9, metalness: 0.06,
      })
    );
    table.position.set(0, TBL - 0.06, -0.05);
    table.receiveShadow = true;
    this.scene.add(table);
    this.table = table;
    this.tableMat = table.material;

    this._makeGrid();
  }

  /**
   * 台面网格。`GridHelper` 把颜色**烘进顶点色**，改材质无效 → 换主题时整块重建，
   * 并把当前的"显示 / 隐藏"状态接回去（左栏有「台面网格」开关）。
   */
  _makeGrid() {
    const S = theme.scene;
    const visible = this.grid ? this.grid.visible : true;
    if (this.grid) {
      this.scene.remove(this.grid);
      this.grid.geometry.dispose();
      this.grid.material.dispose();
    }
    const grid = new THREE.GridHelper(9.4, 24, S.gridMajor, S.gridMinor);
    grid.position.set(0, TBL + 0.003, -0.05);
    grid.material.transparent = true;
    grid.material.opacity = S.gridOpacity;
    grid.visible = visible;
    this.scene.add(grid);
    this.grid = grid;
  }

  /**
   * 切换主题：只动**环境层** —— 台面、网格、曝光与灯光强度。
   * 仪器外壳、换能器、玻璃水槽是"实物"，颜色不换。
   */
  applyTheme() {
    const S = theme.scene;
    if (this.tableMat) this.tableMat.color.setHex(S.table);
    if (this.renderer) this.renderer.toneMappingExposure = S.exposure;
    if (this.hemi) this.hemi.intensity = S.hemi;
    if (this.keyLight) this.keyLight.intensity = S.key;
    if (this.rimLight) this.rimLight.intensity = S.rim;
    this._makeGrid();
  }

  // ═══════════════════════════════════════════ 通用零件
  /**
   * 一只带描边的箱体。
   * ★ 描边是箱体的**子节点**（局部坐标 0），不是兄弟节点。
   *   挂成兄弟时只 copy 一次位置 —— 之后谁把箱体移走（游标立柱每帧都在动），
   *   描边就孤零零留在原点，场景中央飘出一个"只有棱、没有面"的透明长方体。
   */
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
    body.add(edge);
    return body;
  }

  /** 生成一块面板画布 + 纹理 + 网格，返回句柄 */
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
    mesh.rotation.x = -Math.PI / 2;            // 局部 +y → 世界 −z，法线朝上
    mesh.position.set(0, TBL + L.h + lift, 0);
    parent.add(mesh);
    return { ...p, mesh, pw, ph };
  }

  /** 画布像素 → 顶面面板上的仪器局部坐标 */
  _panelPos(panel, px, py, lift = 0) {
    return new THREE.Vector3(
      (px / panel.cv.w - 0.5) * panel.pw,
      panel.mesh.position.y + lift,
      (py / panel.cv.h - 0.5) * panel.ph
    );
  }

  /** 立式圆柱旋钮（axis 决定轴向） */
  _addKnob(parent, { x, y, z, r, h, axis = 'z', color = 0x2b3540 }) {
    const grp = new THREE.Group();
    grp.position.set(x, y, z);
    if (axis === 'z') grp.rotation.x = Math.PI / 2;
    if (axis === 'x') grp.rotation.z = Math.PI / 2;
    parent.add(grp);
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.55 });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.94, h, 28), mat);
    body.castShadow = true;
    grp.add(body);
    // 指针：从中心指向 −z（局部），让学生看得出转了没
    const ptr = new THREE.Mesh(
      new THREE.BoxGeometry(0.012, 0.008, r * 1.02),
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

  // ═══════════════════════════════════════════ 导轨与换能器
  _buildRail() {
    const g = new THREE.Group();
    this.scene.add(g);
    this.railGroup = g;

    const baseW = (X_END - X_START) + 0.90;
    const baseCx = (X_START + X_END) / 2 - 0.02;
    this._case(g, {
      w: baseW, h: RAIL_BASE_H, d: 0.36,
      x: baseCx, y: TBL + RAIL_BASE_H / 2, z: 0,
      color: COL.caseB, rough: 0.45, metal: 0.5,
    });

    // ── 刻度尺：贴在底座顶面靠后一侧
    {
      const tex = makeRulerTexture();
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(X_END - X_START, 0.17),
        new THREE.MeshBasicMaterial({ map: tex })
      );
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set((X_START + X_END) / 2, RAIL_TOP + 0.004, -0.055);
      g.add(mesh);
    }

    // ── 丝杠（S₂ 靠它移动）
    const screw = new THREE.Mesh(
      new THREE.CylinderGeometry(0.021, 0.021, X_END - X_START + 0.70, 20),
      new THREE.MeshStandardMaterial({ color: COL.metal, roughness: 0.35, metalness: 0.9 })
    );
    screw.rotation.z = Math.PI / 2;
    screw.position.set(baseCx + 0.06, RAIL_TOP + 0.055, 0.125);
    g.add(screw);

    // ── 右端手轮 + 鼓轮（50 分度 = 0.5 mm 导程）
    {
      const hx = X_END + 0.30;
      const wheel = new THREE.Mesh(
        new THREE.CylinderGeometry(0.115, 0.115, 0.026, 32, 1, false),
        new THREE.MeshStandardMaterial({ color: 0x2e3a45, roughness: 0.5, metalness: 0.5 })
      );
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(hx, RAIL_TOP + 0.055, 0.125);
      wheel.castShadow = true;
      g.add(wheel);
      // 轮辐：让手轮转起来看得见
      for (let i = 0; i < 3; i++) {
        const spoke = new THREE.Mesh(
          new THREE.BoxGeometry(0.022, 0.20, 0.016),
          new THREE.MeshStandardMaterial({ color: 0x9aa7b2, roughness: 0.4, metalness: 0.7 })
        );
        spoke.rotation.x = (i * Math.PI) / 3;
        spoke.position.set(hx, RAIL_TOP + 0.055, 0.125);
        g.add(spoke);
      }
      // 鼓轮（读数用，50 分度）
      const drumTex = makeDrumTexture();
      const drumGrp = new THREE.Group();
      drumGrp.position.set(hx - 0.155, RAIL_TOP + 0.055, 0.125);
      drumGrp.rotation.z = Math.PI / 2;
      g.add(drumGrp);
      const drum = new THREE.Mesh(
        new THREE.CylinderGeometry(0.082, 0.082, 0.15, 40, 1, true),
        new THREE.MeshBasicMaterial({ map: drumTex, side: THREE.DoubleSide })
      );
      drumGrp.add(drum);
      this.drum = drum;
      this.drumGroup = drumGrp;
    }

    // ── S₁（固定）
    {
      const grp = new THREE.Group();
      grp.position.set(S1_CX, AXIS_Y, 0);
      g.add(grp);
      const body = new THREE.Mesh(
        new THREE.CylinderGeometry(TC_R, TC_R, TC_L, 36),
        new THREE.MeshStandardMaterial({ color: 0x33414e, roughness: 0.42, metalness: 0.6 })
      );
      body.rotation.z = Math.PI / 2;
      body.castShadow = true;
      grp.add(body);
      // 端面（金属亮面）
      const face = new THREE.Mesh(
        new THREE.CircleGeometry(TC_R * 0.97, 36),
        new THREE.MeshStandardMaterial({ color: 0xb9c7d2, roughness: 0.28, metalness: 0.85 })
      );
      face.rotation.y = Math.PI / 2;
      face.position.x = TC_L / 2 + 0.001;
      grp.add(face);
      // 支架
      this._case(g, {
        w: 0.13, h: AXIS_Y - TC_R - RAIL_TOP, d: 0.24,
        x: S1_CX, y: (RAIL_TOP + AXIS_Y - TC_R) / 2, z: 0,
        color: 0x2a343e, rough: 0.5, metal: 0.5,
      });
      this.s1Group = grp;
    }

    // ── S₂（随游标移动）
    {
      const grp = new THREE.Group();
      g.add(grp);
      const body = new THREE.Mesh(
        new THREE.CylinderGeometry(TC_R, TC_R, TC_L, 36),
        new THREE.MeshStandardMaterial({ color: 0x33414e, roughness: 0.42, metalness: 0.6 })
      );
      body.rotation.z = Math.PI / 2;
      body.castShadow = true;
      grp.add(body);
      const face = new THREE.Mesh(
        new THREE.CircleGeometry(TC_R * 0.97, 36),
        new THREE.MeshStandardMaterial({ color: 0xb9c7d2, roughness: 0.28, metalness: 0.85 })
      );
      face.rotation.y = -Math.PI / 2;
      face.position.x = -TC_L / 2 - 0.001;
      grp.add(face);
      // 接收指示灯：幅度越大越亮
      const led = new THREE.Mesh(
        new THREE.SphereGeometry(0.022, 16, 12),
        new THREE.MeshStandardMaterial({ color: 0x2c3a3f, emissive: 0x000000 })
      );
      led.position.set(0, TC_R + 0.045, 0);
      grp.add(led);
      this.s2Led = led;
      this.s2Group = grp;
      // 标签挂在 S₂ 自己身上，才会跟着游标一起走
      this._label(grp, 'S₂ 接收换能器', 0, TC_R + 0.24, 0, COL.violet);

      // ── 游标座（自成一组：组原点 = 座中心，面板才挂得对）
      const carGrp = new THREE.Group();
      g.add(carGrp);
      this.carriage = carGrp;
      this._case(carGrp, { w: 0.30, h: 0.17, d: 0.30, color: 0x2b3540, rough: 0.45, metal: 0.55 });
      // 读数窗（顶面）
      this.carrPanel = this._makePanelCanvas(CARR_CANVAS);
      {
        const maxW = 0.30 - 0.035, maxD = 0.30 - 0.035;
        const s = Math.min(maxW / CARR_CANVAS.w, maxD / CARR_CANVAS.h);
        const pw = CARR_CANVAS.w * s, ph = CARR_CANVAS.h * s;
        const mesh = new THREE.Mesh(
          new THREE.PlaneGeometry(pw, ph),
          new THREE.MeshBasicMaterial({ map: this.carrPanel.tex })
        );
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.set(0, 0.085 + 0.004, 0);
        carGrp.add(mesh);
        this.carrPanel.mesh = mesh;
        this.carrPanel.pw = pw;
        this.carrPanel.ph = ph;
      }

      // 立柱（连接游标与 S₂）
      const post = this._case(g, {
        w: 0.11, h: AXIS_Y - TC_R - RAIL_TOP - 0.08, d: 0.20,
        color: 0x2a343e, rough: 0.5, metal: 0.5,
      });
      this.carriagePost = post;
    }

    // ── 标签
    this._label(g, 'S₁ 发射换能器', X_START - 0.20, AXIS_Y + TC_R + 0.24, 0);
  }

  /** 悬浮文字标签（Sprite） */
  _label(parent, text, x, y, z, color = COL.cyan, w = 0.62) {
    const cv = document.createElement('canvas');
    cv.width = 512; cv.height = 96;
    const c = cv.getContext('2d');
    c.fillStyle = 'rgba(7,14,20,0.82)';
    c.beginPath();
    if (c.roundRect) c.roundRect(4, 16, 504, 64, 12); else c.rect(4, 16, 504, 64);
    c.fill();
    c.strokeStyle = `#${color.toString(16).padStart(6, '0')}`;
    c.lineWidth = 2; c.stroke();
    c.font = '600 40px "Segoe UI", "PingFang SC", sans-serif';
    c.fillStyle = '#e6f2f8';
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(text, 256, 49);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
    sp.scale.set(w, w * (96 / 512), 1);
    sp.position.set(x, y, z);
    parent.add(sp);
    return sp;
  }

  // ═══════════════════════════════════════════ 示波器
  _buildScope() {
    const g = new THREE.Group();
    g.position.set(SCOPE.x, 0, SCOPE.z);
    this.scene.add(g);
    this.scopeGroup = g;

    this._case(g, {
      w: SCOPE.w, h: SCOPE.h, d: SCOPE.d,
      y: TBL + SCOPE.h / 2, color: 0x232e38, rough: 0.48, metal: 0.46,
    });

    // 后仰的屏幕板：铰链在箱体前沿，板身向 −z 展开
    const hingeY = TBL + SCOPE.h;
    const hingeZ = SCOPE.d / 2;
    const hinge = new THREE.Group();
    hinge.position.set(0, hingeY, hingeZ);
    hinge.rotation.x = SCOPE_TILT;           // 把后沿抬起 → 法线由 +y 转向 +z
    g.add(hinge);
    this.scopeHinge = hinge;

    // 边框（在屏幕下方一点，避免把屏幕盖住）
    const bezel = new THREE.Mesh(
      new THREE.BoxGeometry(SCOPE_PW + 0.07, 0.022, SCOPE_PH + 0.07),
      new THREE.MeshStandardMaterial({ color: 0x1a232c, roughness: 0.55, metalness: 0.4 })
    );
    bezel.position.set(0, 0.004, -(SCOPE_PH / 2) - 0.06);
    bezel.castShadow = true;
    hinge.add(bezel);

    // 屏幕：绕 x 轴 −90° 把平面扳平到板面上，法线由 +z 转到铰链系的 +y
    // （+90° 会把法线转到 −y，屏幕朝下 —— 那才是"看得见背板看不见字"的原因）
    this.scopePanel = this._makePanelCanvas(SCOPE_CANVAS);
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(SCOPE_PW, SCOPE_PH),
      new THREE.MeshBasicMaterial({ map: this.scopePanel.tex })
    );
    screen.rotation.x = -Math.PI / 2;
    screen.position.set(0, 0.019, -(SCOPE_PH / 2) - 0.06);
    hinge.add(screen);
    this.scopeScreen = screen;

    // 前面板上的几个小旋钮，让它像台真仪器
    this.scopeKnob = this._addKnob(g, {
      x: -0.58, y: TBL + 0.20, z: SCOPE.d / 2 + 0.03, r: 0.055, h: 0.045, axis: 'z',
    });
    this.scopeKnob2 = this._addKnob(g, {
      x: -0.40, y: TBL + 0.20, z: SCOPE.d / 2 + 0.03, r: 0.055, h: 0.045, axis: 'z',
    });

    // 前面板输入端：CH1 接信号发生器的输出（参考信号），CH2 接 S₂ 的接收信号。
    // 两种方法接线完全一样，只是显示方式从 Y–T 换成 X–Y —— 这正是相位法的做法。
    this.scopeIn = {};
    [['ch1', 0.08, COL.cyan], ['ch2', 0.26, COL.amber]].forEach(([key, lx, tint]) => {
      const s = new THREE.Mesh(
        new THREE.CylinderGeometry(0.026, 0.026, 0.03, 16),
        new THREE.MeshStandardMaterial({ color: 0x9aa7b4, roughness: 0.4, metalness: 0.8 })
      );
      s.rotation.x = Math.PI / 2;
      s.position.set(lx, TBL + 0.20, SCOPE.d / 2 + 0.012);
      g.add(s);
      // 插座外套一圈色环，一眼分得清哪路是哪路
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.033, 0.0058, 8, 24),
        new THREE.MeshStandardMaterial({ color: tint, roughness: 0.55, metalness: 0.3 })
      );
      ring.position.set(lx, TBL + 0.20, SCOPE.d / 2 + 0.017);
      g.add(ring);
      // 铭牌放插座上方：电缆是从插座往下垂的，放下面会被线压住
      this._label(g, key.toUpperCase(), lx, TBL + 0.265, SCOPE.d / 2 + 0.02, tint, 0.18);
      this.scopeIn[key] = new THREE.Vector3(SCOPE.x + lx, TBL + 0.20, SCOPE.z + SCOPE.d / 2 + 0.03);
    });

    // 标签放在屏幕顶沿之外，别压在屏幕上挡住读数
    this._label(g, '示波器', 0, TBL + SCOPE.h + SCOPE_PH * Math.sin(SCOPE_TILT) + 0.22, -(SCOPE.d / 2) - 0.06);
  }

  // ═══════════════════════════════════════════ 信号发生器
  _buildGenerator() {
    const g = new THREE.Group();
    g.position.set(GEN.x, 0, GEN.z);
    this.scene.add(g);
    this.genGroup = g;

    this._case(g, {
      w: GEN.w, h: GEN.h, d: GEN.d,
      y: TBL + GEN.h / 2, color: COL.caseA, rough: 0.5, metal: 0.44,
    });

    this.genPanel = this._addTopPanel(g, GEN_CANVAS, {
      L: { w: GEN.w, h: GEN.h, d: GEN.d }, padX: 0.06, padZ: 0.05,
    });

    // 前面板旋钮：调频
    this.genKnob = this._addKnob(g, {
      x: GEN.w / 2 - 0.20, y: TBL + 0.24, z: GEN.d / 2 + 0.025, r: 0.075, h: 0.05, axis: 'z',
    });
    // 输出插座
    for (let i = 0; i < 2; i++) {
      const sock = new THREE.Mesh(
        new THREE.CylinderGeometry(0.026, 0.026, 0.03, 16),
        new THREE.MeshStandardMaterial({ color: i === 0 ? 0xd4813a : 0x8b98a5, roughness: 0.4, metalness: 0.8 })
      );
      sock.rotation.x = Math.PI / 2;
      sock.position.set(GEN.w / 2 - 0.52 + i * 0.10, TBL + 0.20, GEN.d / 2 + 0.012);
      g.add(sock);
    }
    // 输出插座（左）与同步插座（右）；铭牌放插座上方，避开往下垂的电缆。
    // 两个插座的间距只有 0.10，铭牌宽 0.17 —— 必须左右各外推一点才不会叠在一起。
    this._label(g, '输出', GEN.w / 2 - 0.56, TBL + 0.275, GEN.d / 2 + 0.02, COL.amber, 0.17);
    this._label(g, '同步', GEN.w / 2 - 0.38, TBL + 0.275, GEN.d / 2 + 0.02, COL.metal, 0.17);

    // ═══ 接线（示意，不参与物理）═══
    // 信号发生器输出 → ① 驱动 S₁，② 同时送示波器 CH1 作参考信号；
    // S₂ 的接收信号 → 示波器 CH2。两种方法接线相同，相位法只是把显示换成 X–Y。
    const OUT = new THREE.Vector3(GEN.x + GEN.w / 2 - 0.52, TBL + 0.20, GEN.z + GEN.d / 2 + 0.03);
    this.genOut = OUT.clone();

    // ① 输出 → S₁ 尾部（向左绕过导轨，从后面插进去）
    this.cableS1 = makeCable([
      OUT.clone(),
      new THREE.Vector3(GEN.x - 0.20, TBL + 0.10, GEN.z + 0.46),
      new THREE.Vector3(S1_TAIL - 0.42, TBL + 0.13, -0.72),
      new THREE.Vector3(S1_TAIL - 0.40, AXIS_Y - 0.16, -0.26),
      new THREE.Vector3(S1_TAIL - 0.10, AXIS_Y - 0.03, -0.09),
      new THREE.Vector3(S1_TAIL + 0.02, AXIS_Y, 0.0),
    ], 0.016, CABLE_COL.drive);
    this.scene.add(this.cableS1);

    // ② 输出 → 示波器 CH1（与①同一点出发，读作"一路输出分两路走"）
    this.cableCh1 = makeCable([
      OUT.clone(),
      new THREE.Vector3(GEN.x + 0.64, TBL + 0.05, -0.80),
      new THREE.Vector3(-0.30, TBL + 0.04, -0.86),
      new THREE.Vector3(this.scopeIn.ch1.x - 0.20, TBL + 0.07, -0.80),
      new THREE.Vector3(this.scopeIn.ch1.x, TBL + 0.06, -0.94),
      this.scopeIn.ch1.clone(),
    ], 0.016, CABLE_COL.ch1);
    this.scene.add(this.cableCh1);

    // ③ S₂ 尾部 → 示波器 CH2（这根要跟着游标走，几何体按需重拉）
    this.cableCh2 = makeCable(this._s2CablePoints(XW(0.030)), 0.016, CABLE_COL.ch2);
    this._s2CableX = 0.030;
    this.scene.add(this.cableCh2);

    this._label(g, '信号发生器', -GEN.w / 2 + 0.32, TBL + GEN.h + 0.20, -0.1);
  }

  /**
   * S₂ → 示波器 CH2 那根线的走向。
   * S₂ 出线口随 x 移动，所以曲线要从 S₂ 尾部起算；中间几个控制点按
   * "从 S₂ 尾部垂下 → 落到台面 → 沿台面走向示波器" 排，x 方向始终单调，
   * 不会因为 S₂ 滑到右端而绕回来打结。
   */
  _s2CablePoints(x2) {
    const sx = x2 + TC_L / 2 + 0.02;          // S₂ 组原点 x
    const ch2 = this.scopeIn.ch2;
    const mix = (a, b, t) => a + (b - a) * t;
    const ax = sx + TC_L / 2 + 0.02;          // S₂ 尾端出线口
    return [
      new THREE.Vector3(ax, AXIS_Y - 0.03, -0.02),
      new THREE.Vector3(sx + 0.22, AXIS_Y - 0.22, -0.17),
      new THREE.Vector3(mix(ax, ch2.x, 0.42), TBL + 0.085, -0.48),
      new THREE.Vector3(mix(ax, ch2.x, 0.82), TBL + 0.055, -0.76),
      new THREE.Vector3(ch2.x, TBL + 0.075, -0.94),
      ch2.clone(),
    ];
  }

  // ═══════════════════════════════════════════ 温度计
  _buildThermometer() {
    const g = new THREE.Group();
    g.position.set(THM.x, 0, THM.z);
    this.scene.add(g);
    this.thmGroup = g;

    // 底座
    this._case(g, { w: 0.22, h: 0.07, d: 0.22, y: TBL + 0.035, color: 0x2a343e, rough: 0.5, metal: 0.5 });

    // 刻度板
    const tex = makeThermoTexture();
    const plate = new THREE.Mesh(
      new THREE.PlaneGeometry(0.30, 0.90),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true })
    );
    plate.position.set(0, TBL + 0.10 + 0.45, -0.03);
    g.add(plate);

    // 玻璃管
    const tube = new THREE.Mesh(
      new THREE.CylinderGeometry(0.023, 0.023, 0.94, 20, 1, true),
      new THREE.MeshPhysicalMaterial({
        color: 0xffffff, transparent: true, opacity: 0.22, roughness: 0.12,
        metalness: 0, side: THREE.DoubleSide, depthWrite: false,
      })
    );
    tube.position.set(0, TBL + 0.10 + 0.47, 0.035);
    g.add(tube);

    // 液柱（高度随温度）
    this.mercury = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0125, 0.0125, 1, 14),
      new THREE.MeshBasicMaterial({ color: 0xff5a52 })
    );
    g.add(this.mercury);

    // 玻璃泡
    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.037, 20, 16),
      new THREE.MeshBasicMaterial({ color: 0xff5a52 })
    );
    bulb.position.set(0, TBL + 0.105, 0.035);
    g.add(bulb);

    this._label(g, '温度计', 0, TBL + 1.16, 0, COL.amber);
  }

  // ═══════════════════════════════════════════ 声场可视化
  _buildField() {
    const g = new THREE.Group();
    this.scene.add(g);
    this.fieldGroup = g;

    // 波形带
    this.ribbon = makeRibbon(N_SAMP, COL.amber);
    g.add(this.ribbon);
    // 包络（虚线感的细带，用暗一些的颜色）
    this.envelope = makeRibbon(N_SAMP, 0x35d6ff);
    this.envelope.material.opacity = 0.22;
    g.add(this.envelope);

    // 声压节点标记
    this.nodes = [];
    for (let i = 0; i < 40; i++) {
      const m = new THREE.Mesh(
        new THREE.SphereGeometry(0.017, 12, 10),
        new THREE.MeshStandardMaterial({ color: 0x5a1f2c, emissive: COL.rose, emissiveIntensity: 0.9 })
      );
      m.visible = false;
      g.add(m);
      this.nodes.push(m);
    }

    // 相位法的"直线位置"标记（细竖条）。
    // 每 λ/2 就有一条，方向右倾/左倾交替 —— 所以颜色也交替
    // （青 = 右倾、琥珀 = 左倾），一眼看出"相邻两条方向不同、正好差半个波长"。
    this.marks = [];
    const mkMat = [
      new THREE.MeshStandardMaterial({ color: 0x144034, emissive: COL.mint, emissiveIntensity: 0.8 }),
      new THREE.MeshStandardMaterial({ color: 0x403214, emissive: COL.amber, emissiveIntensity: 0.8 }),
    ];
    for (let i = 0; i < 40; i++) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.011, 0.20, 0.011), mkMat[i % 2]);
      m.visible = false;
      g.add(m);
      this.marks.push(m);
    }
  }

  // ═══════════════════════════════════════════ 模式
  setMode(mode) {
    this.mode = mode;
    const standing = mode === 'standing';
    for (const n of this.nodes) n.visible = false;
    for (const m of this.marks) m.visible = false;
    this.ribbon.material.color.setHex(standing ? COL.amber : COL.cyan);
    this.envelope.visible = standing;
    this._sig = {};
  }

  setPaused(p) { this.paused = p; }

  // ═══════════════════════════════════════════ 每帧同步
  /**
   * @param {object} s
   *   mode, d, lambda, amp, f, tC, dphiDeg, shape,
   *   scope: { kind:'yt'|'xy'|'sweep', sweepAmp, sweepCurve, sweepPeak, fFrom, fTo },
   *   ch2Gain: CH2 显示增益（格数/满幅）
   */
  update(s = {}) {
    const st = Object.assign(this.state, s);
    const { d, lambda, amp, f, tC } = st;
    const standing = st.mode === 'standing';

    // ── S₂ 与游标跟随（唯一的换算入口是 XW）
    const x2 = XW(d);
    const carX = x2 + TC_L / 2 + 0.30;
    this.s2Group.position.set(x2 + TC_L / 2 + 0.02, AXIS_Y, 0);
    this.carriage.position.set(carX, RAIL_TOP + 0.085, 0.125);
    this.carriagePost.position.set(carX, (RAIL_TOP + AXIS_Y - TC_R - 0.08) / 2, 0.125);
    this.drum.rotation.y = (d / 0.0005) * TAU;      // 鼓轮 0.5 mm 转一圈

    // ── S₂ → CH2 那根线要跟着游标重拉。
    //     阈值 4 mm：拖滑杆时最多几十次重拉，自动测量只重拉 12 次，代价可以忽略；
    //     不设阈值的话每帧都要重建 TubeGeometry，白白扔掉显存。
    if (Math.abs(d - this._s2CableX) > 0.004) {
      this._s2CableX = d;
      reshapeCable(this.cableCh2, this._s2CablePoints(x2));
    }

    // ── 温度计液柱
    {
      const yTop = TH_Y0 + (TH_Y1 - TH_Y0) * (clamp(tC, 0, TH_TMAX) / TH_TMAX);
      const base = TBL + 0.105;
      const hgt = Math.max(0.004, yTop - base);
      this.mercury.scale.y = hgt;
      this.mercury.position.set(0, base + hgt / 2, 0.035);
    }

    // ── 接收指示灯
    const lit = clamp(Math.sqrt(amp), 0, 1);
    this.s2Led.material.emissive.setHex(0x53ffc4);
    this.s2Led.material.emissiveIntensity = 0.15 + 1.5 * lit;
    this.s2Led.material.color.setRGB(0.16 + 0.30 * lit, 0.22 + 0.55 * lit, 0.24 + 0.45 * lit);

    // ── 波形
    this._updateWave(st);
    this._updateNodes(st);
    this._updateMarks(st);

    // ── 面板纹理（签字变了才重画）
    this._redrawCarriage(st);
    this._redrawGenerator(st);
    this._redrawScope(st);
  }

  _updateWave(st) {
    const { d, lambda, amp } = st;
    const standing = st.mode === 'standing';
    const xs = new Array(N_SAMP), ys = new Array(N_SAMP), zs = new Array(N_SAMP);
    const y0 = AXIS_Y;

    // 驻波：形状固定（节与腹不随时间跑），幅度由腔谐振因子决定 ——
    //       所以用包络乘 cos(ωt) 的慢放相位，让学生看见"节不动、腹在振"。
    // 行波：整体向右推移，幅值恒定（相位法的看点是相位，不是幅度）。
    const ph = this.time * 0.55;
    const A = standing ? WAVE_A * clamp(amp, 0.03, 1) * Math.cos(ph) : WAVE_A;

    for (let i = 0; i < N_SAMP; i++) {
      const zm = (i / (N_SAMP - 1)) * d;
      const shape = standing
        ? standingProfile(zm, d, lambda)
        : travelingProfile(zm, lambda, ph);
      xs[i] = XW(zm);
      ys[i] = y0 + shape * A;
      zs[i] = 0;
    }
    updateRibbon(this.ribbon, xs, ys, zs, RIBBON_W);

    // 包络（只在驻波模式下，且用于显示"振幅分布"这条主旨）
    if (standing) {
      const ex = new Array(N_SAMP), ey = new Array(N_SAMP), ez = new Array(N_SAMP);
      for (let i = 0; i < N_SAMP; i++) {
        const zm = (i / (N_SAMP - 1)) * d;
        ex[i] = xs[i];
        ey[i] = y0 + Math.abs(standingProfile(zm, d, lambda)) * WAVE_A * clamp(amp, 0.03, 1);
        ez[i] = 0;
      }
      updateRibbon(this.envelope, ex, ey, ez, RIBBON_W * 0.45);
    }
  }

  _updateNodes(st) {
    if (st.mode !== 'standing') { for (const n of this.nodes) n.visible = false; return; }
    const { d, lambda } = st;
    let k = 0;
    for (let m = 0; ; m++) {
      const z = d - ((2 * m + 1) * lambda) / 4;
      if (z < -1e-9) break;
      if (k >= this.nodes.length) break;
      const n = this.nodes[k++];
      n.visible = true;
      n.position.set(XW(z), AXIS_Y, 0);
    }
    for (let i = k; i < this.nodes.length; i++) this.nodes[i].visible = false;
  }

  _updateMarks(st) {
    if (st.mode !== 'phase') { for (const m of this.marks) m.visible = false; return; }
    const { d, lambda } = st;
    // 每 λ/2 一条（Δφ = Nπ 都让李萨如退化成直线，方向由 N 的奇偶决定，
    // 颜色也在 _buildField 里按同一个奇偶配好了）
    let k = 0;
    for (let n = 0; ; n++) {
      const z = (n * lambda) / 2;
      if (z > d + 1e-9) break;
      if (k >= this.marks.length) break;
      const m = this.marks[k++];
      m.visible = true;
      m.position.set(XW(z), AXIS_Y, 0);
    }
    for (let i = k; i < this.marks.length; i++) this.marks[i].visible = false;
  }

  // ═══════════════════════════════════════════ 纹理刷新
  _redrawCarriage(st) {
    const sig = `c|${st.d.toFixed(5)}|${st.hold ? 1 : 0}`;
    if (this._sig.carriage === sig) return;
    this._sig.carriage = sig;
    const mm = st.d * 1e3;
    drawCarriagePanel(this.carrPanel.ctx, this.carrPanel.cv.w, this.carrPanel.cv.h, {
      d: st.d,
      drum: (mm % 0.5) / 0.01,
      step: 0.01,
      hold: !!st.hold,
    });
    this.carrPanel.tex.needsUpdate = true;
  }

  _redrawGenerator(st) {
    const sig = `g|${st.f}|${st.tC}`;
    if (this._sig.generator === sig) return;
    this._sig.generator = sig;
    drawGeneratorPanel(this.genPanel.ctx, this.genPanel.cv.w, this.genPanel.cv.h, {
      f: st.f, amp: 5.0, on: true, resp: st.resp ?? 1,
    });
    this.genPanel.tex.needsUpdate = true;
    this.genKnob.rotation.y = -((st.f - 36000) / 8000) * TAU * 1.6;
  }

  _redrawScope(st) {
    const sc = st.scope || {};
    const sig = [
      this.mode, sc.kind, st.f, st.tC,
      st.d.toFixed(5),
      (st.amp * 400).toFixed(0),
      (st.dphiDeg ?? 0).toFixed(0),
      (st.ch2Gain ?? 0).toFixed(3),
      (st.ch1Amp ?? 0).toFixed(3),
      (st.ch2Amp ?? 0).toFixed(3),
      (sc.sweepAmp ?? 0).toFixed(3),
    ].join('|');
    if (this._sig.scope === sig) return;
    this._sig.scope = sig;

    const cv = this.scopePanel.cv;
    const ctx = this.scopePanel.ctx;
    ctx.clearRect(0, 0, cv.w, cv.h);

    if (sc.kind === 'sweep') {
      drawScopeSweep(ctx, cv.w, cv.h, {
        amp: sc.sweepAmp ?? 0,
        fNow: st.f,
        fFrom: sc.fFrom ?? 36000,
        fTo: sc.fTo ?? 44000,
        curve: sc.sweepCurve ?? [],
        peakF: sc.sweepPeak ?? null,
      });
    } else if (sc.kind === 'xy') {
      // 两路同幅（由 main 的 xySize 给出）：图形形状才与原理页的直线/椭圆/圆对应
      const a = st.ch1Amp ?? 3.4;
      drawScope(ctx, cv.w, cv.h, {
        mode: 'xy',
        ch1: { amp: a, dphi: 0, on: true },
        ch2: { amp: st.ch2Amp ?? a, dphi: (st.dphiDeg * Math.PI) / 180, on: true },
        dphiDeg: st.dphiDeg ?? 0,
        shape: st.shape,
        hint: sc.hint || '',
        settings: { ch1Vdiv: '5.00 V/div', ch2Vdiv: '5.00 V/div' },
      });
    } else {
      const g = clamp(st.ch2Gain ?? 3.2, 0.02, 4.2);
      drawScope(ctx, cv.w, cv.h, {
        mode: 'yt',
        ch1: { amp: 3.2, dphi: 0, on: true },
        ch2: { amp: g, dphi: (st.dphiDeg * Math.PI) / 180, on: true },
        cycles: 3,
        readout: {
          ch: 'CH2', text: `${(g * 2).toFixed(2)} div`,
          note: sc.note || '', kind: sc.peak ? 'peak' : '',
        },
        hint: sc.hint || '',
        settings: { ch2Vdiv: sc.ch2Vdiv || '1.00 V/div', timeDiv: '10.0 μs/div' },
        warn: !!sc.warn,
      });
    }
    this.scopePanel.tex.needsUpdate = true;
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

  /** 若干台设备的并集包围盒取景 */
  _frameTargets(keys, az, el, { pad = 1.08 } = {}) {
    const box = new THREE.Box3();
    const P = {
      rail: new THREE.Box3(
        new THREE.Vector3(X_START - 0.55, TBL, -0.28),
        new THREE.Vector3(X_END + 0.45, AXIS_Y + TC_R + 0.20, 0.28)
      ),
      field: new THREE.Box3(
        new THREE.Vector3(X_START - 0.30, AXIS_Y - WAVE_A - 0.10, -0.20),
        new THREE.Vector3(X_END, AXIS_Y + WAVE_A + 0.10, 0.20)
      ),
      scope: new THREE.Box3(
        new THREE.Vector3(SCOPE.x - SCOPE.w / 2, TBL, SCOPE.z - SCOPE.d / 2),
        new THREE.Vector3(SCOPE.x + SCOPE.w / 2, TBL + SCOPE.h + SCOPE_PH * 0.78 + 0.10, SCOPE.z + SCOPE.d / 2)
      ),
      generator: new THREE.Box3(
        new THREE.Vector3(GEN.x - GEN.w / 2, TBL, GEN.z - GEN.d / 2),
        new THREE.Vector3(GEN.x + GEN.w / 2, TBL + GEN.h + 0.14, GEN.z + GEN.d / 2)
      ),
      thermometer: new THREE.Box3(
        new THREE.Vector3(THM.x - 0.20, TBL, THM.z - 0.16),
        new THREE.Vector3(THM.x + 0.20, TBL + 1.22, THM.z + 0.16)
      ),
    };
    for (const k of keys) if (P[k]) box.union(P[k]);
    if (box.isEmpty()) box.set(new THREE.Vector3(-1, TBL, -1), new THREE.Vector3(1, TBL + 1, 1));
    this._frameBox(box, az, el, { pad });
  }

  /** 把某块面板（或屏幕）框进画面 */
  _framePanel(mesh, { pad = 1.10, az = 0, el = 78 } = {}) {
    if (!mesh) return;
    this.scene.updateMatrixWorld(true);
    const g = mesh.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    const box = g.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
    box.expandByScalar(0.02);
    this._frameBox(box, az, el, { pad });
  }

  /** 当前 S₁–S₂ 之间的区域特写（波形看得最清楚） */
  _frameWave(instant = false) {
    const x2 = XW(this.state.d);
    const box = new THREE.Box3(
      new THREE.Vector3(X_START - 0.55, AXIS_Y - WAVE_A - 0.30, -0.30),
      new THREE.Vector3(Math.max(x2 + 0.55, X_START + 0.9), AXIS_Y + WAVE_A + 0.34, 0.30)
    );
    this._viewOpts = { instant };
    this._frameBox(box, 10, 22, { pad: 1.06 });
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

  /** 机位：'iso' | 'front' | 'top' | 'rail' | 'wave' | 'scope' | 'gen' */
  setView(name, { instant = false } = {}) {
    this._viewOpts = { instant };
    switch (name) {
      case 'front': this._frameTargets(['rail', 'scope', 'generator', 'thermometer'], 0, 10); break;
      case 'top': this._frameTargets(['rail', 'scope', 'generator', 'thermometer'], 0, 78); break;
      case 'rail': this._frameTargets(['rail'], 0, 62); break;
      case 'wave': this._frameWave(instant); break;
      case 'scope': this._framePanel(this.scopeScreen, { pad: 1.16, az: 0, el: 44 }); break;
      case 'gen': this._framePanel(this.genPanel.mesh, { pad: 1.10, az: 0, el: 74 }); break;
      default: this._frameTargets(['rail', 'scope', 'generator', 'thermometer'], 14, 34, { pad: 1.02 }); break;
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

// ═══════════════════════════════════════════ 仪器之间的连接电缆
/**
 * 用 TubeGeometry 沿一串控制点拉一根软线，纯粹是"接线示意"，不参与物理。
 * 之所以单独抽出来：到 S₂ 的那根线要随游标重拉（见 SoundBench._s2CablePoints）。
 *
 * 颜色刻意比机箱提亮一档（0x2a3238 那种"真实黑线"在深色台面上根本看不见），
 * 并按通道染一点色，跟示波器插座上的色环呼应，便于学生把线对上号。
 * 配色常量 CABLE_COL 与几何常数放在文件头部。
 */
function makeCable(points, radius = 0.016, color = CABLE_COL.drive) {
  const mesh = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 72, radius, 10, false),
    new THREE.MeshStandardMaterial({
      color, roughness: 0.66, metalness: 0.26,
      // 台面是深色的、线又在机箱阴影里，纯漫反射会糊成一片黑。
      // 加一点自发光把轮廓托出来，颜色还是按通道分（与插座色环呼应）。
      emissive: color, emissiveIntensity: 0.13,
    })
  );
  mesh.userData.radius = radius;
  mesh.userData.pts = points;
  return mesh;
}

/** 重新给一根电缆塑形（旧几何体必须显式释放，否则拖动游标会一直漏显存） */
function reshapeCable(mesh, points) {
  mesh.geometry.dispose();
  mesh.geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 72, mesh.userData.radius, 10, false);
  mesh.userData.pts = points;
}

// ═══════════════════════════════════════════ 三角带（有厚度的曲线）
/**
 * WebGL 里 LineBasicMaterial 的 linewidth 基本无效，画出来是一条 1 px 的细线。
 * 这里改成"沿曲线法向吐出两个顶点"的三角带，粗细可控、能受光、能调透明度。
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
    color, transparent: true, opacity: 0.95, side: THREE.DoubleSide,
    depthWrite: false, blending: THREE.AdditiveBlending,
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

// ═══════════════════════════════════════════ 纹理工具
/** 导轨刻度尺：0 ~ 120 mm，每 1 mm 一小格、5 mm 中格、10 mm 长格带数字 */
function makeRulerTexture() {
  const W = 4096, H = 224;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const x = cv.getContext('2d');

  const g = x.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#1b262f');
  g.addColorStop(1, '#141d25');
  x.fillStyle = g;
  x.fillRect(0, 0, W, H);

  const perMm = W / 120;
  for (let mm = 0; mm <= 120; mm++) {
    const px = mm * perMm;
    const major = mm % 10 === 0;
    const mid = mm % 5 === 0;
    x.strokeStyle = major ? '#cfe6f0' : mid ? '#9fc0cf' : '#6f8b99';
    x.lineWidth = major ? 3.4 : mid ? 2.4 : 1.6;
    const len = major ? 78 : mid ? 52 : 30;
    x.beginPath();
    x.moveTo(px, H - 8);
    x.lineTo(px, H - 8 - len);
    x.stroke();
    if (major) {
      x.font = '600 40px "JetBrains Mono", Consolas, monospace';
      x.fillStyle = '#dfeef6';
      x.textAlign = 'center';
      x.textBaseline = 'top';
      x.fillText(String(mm), Math.min(W - 26, Math.max(26, px)), 14);
    }
  }
  // 上下压边
  x.fillStyle = 'rgba(53,214,255,0.18)';
  x.fillRect(0, 0, W, 3);
  x.fillRect(0, H - 4, W, 4);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** 鼓轮圆周：0~49.9 分度，一圈 0.5 mm */
function makeDrumTexture() {
  const W = 2048, H = 128;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const x = cv.getContext('2d');
  x.fillStyle = '#c8d4dc';
  x.fillRect(0, 0, W, H);
  for (let i = 0; i < 50; i++) {
    const px = (i / 50) * W;
    const major = i % 10 === 0;
    x.strokeStyle = '#1c252c';
    x.lineWidth = major ? 5 : 2.2;
    x.beginPath();
    x.moveTo(px, 0);
    x.lineTo(px, major ? 46 : 26);
    x.stroke();
    if (major) {
      x.font = '700 34px "JetBrains Mono", Consolas, monospace';
      x.fillStyle = '#12202a';
      x.textAlign = 'center';
      x.textBaseline = 'top';
      x.fillText(String(i), px, 52);
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** 温度计划度板：0 ~ 40 ℃ */
function makeThermoTexture() {
  const W = 300, H = 900;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const x = cv.getContext('2d');

  x.clearRect(0, 0, W, H);
  // 刻度只画在中间一条带上
  const y0 = H - 30, y1 = 30;          // t = 0 在 y0，t = 40 在 y1
  const Y = (t) => y0 + (y1 - y0) * (t / TH_TMAX);

  x.fillStyle = 'rgba(14,22,29,0.86)';
  x.fillRect(40, 8, W - 80, H - 16);
  x.strokeStyle = 'rgba(53,214,255,0.22)';
  x.lineWidth = 3;
  x.strokeRect(40, 8, W - 80, H - 16);

  for (let t = 0; t <= TH_TMAX; t += 0.5) {
    const py = Y(t);
    const major = Number.isInteger(t) && t % 5 === 0;
    const mid = t % 1 === 0;
    x.strokeStyle = major ? '#dfeef6' : mid ? '#9fc0cf' : '#5f7b89';
    x.lineWidth = major ? 4 : mid ? 2.6 : 1.6;
    const len = major ? 74 : mid ? 46 : 24;
    x.beginPath();
    x.moveTo(60, py);
    x.lineTo(60 + len, py);
    x.stroke();
    if (major) {
      x.font = '700 40px "JetBrains Mono", Consolas, monospace';
      x.fillStyle = '#dfeef6';
      x.textAlign = 'left';
      x.textBaseline = 'middle';
      x.fillText(String(t), 60 + len + 14, py);
    }
  }
  x.font = '600 34px "Segoe UI", sans-serif';
  x.fillStyle = '#6b8899';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.save();
  x.translate(W - 26, H / 2);
  x.rotate(-Math.PI / 2);
  x.fillText('℃', 0, 0);
  x.restore();

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export { XW as SPEED_XW, X_START, X_END, AXIS_Y, TH_Y0, TH_Y1, TH_TMAX, SCOPE, GEN, THM, TBL };
