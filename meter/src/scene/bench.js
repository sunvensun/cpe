/**
 * 3D 电学仪器台场景（three.js）
 * ════════════════════════════════════════════════════════════════
 * 布局：台面上固定两排仪器
 *   后排（z ≈ −1.2）  电源 · 表头 · 标准数字表
 *   前排（z ≈ +0.9）  电阻箱① · 双掷开关 · 电阻箱②
 * 四个子实验共用同一套位置，只切换「哪几台仪器出现」「各自扮演什么角色」
 * 以及「接线方式」—— 这样每次切换都不会让人迷失方位。
 *
 * 读数面一律**平铺在箱体顶面**（法线朝上），看得见的刻度都是俯视读；
 * 接线柱留在箱体前面板上，顶面接线柱（开关）单独用 _addPost 立柱。
 * 指针、刻度盘、旋钮数字全部由 Canvas 纹理驱动；3D 指针/旋钮与画布
 * 共用 ui/instrument.js 里的同一套几何，所以针尖永远落在刻度线上。
 *
 * 导线走线：导线不能在仪器箱体里穿过去。做法是把「前排前面的通道 F」
 * 与「两排之间的通道 C」当作固定走廊，所有跨排导线都拆成轴向路段，
 * 并在一处「排间空档」处跨越前排 —— 见 EXP_SCENE 里的 via 参数。
 * 顶面接线柱（开关的三个柱）需要**高架引入**：先经 PF / PB 抬到柱顶高度，
 * 再从上方落到柱上，否则导线会从开关底座里穿过去。
 */
import * as THREE from 'three';
import { theme } from '../ui/theme.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  drawHeadDial, drawDigitalPanel, drawResBoxPanel, drawPsuPanel, drawSwitchLabel,
  dialGeometry, divToAngle, DIAL_CANVAS,
  psuDialGeometry, psuDiv, psuKnobGeometry, psuKnobAngle,
  RBOX_CANVAS, rboxDialLayout, rboxDigitAngle,
} from '../ui/instrument.js';
import { clamp, rboxDigits } from '../core/circuit.js';

// ═══════════════════════════════════════════ 常量
const TBL = -1.15;            // 台面高度
const TERM_Y = TBL + 0.15;    // 前面板接线柱高度
const PANEL_LIFT = 0.006;     // 顶面面板抬起一点，避免与箱体共面闪烁
const POST_H = 0.105;         // 顶面立式接线柱的高度

// 导线 / 指示色跟着主题走；外壳与金属件是**实物**，浅色下取同值。
const COL = theme.scene.colors;
const WIRE_COLORS = theme.scene.colors.wires;

/**
 * 仪器固定位置与尺寸。
 * 箱体高度都压到 0.3~0.62（仪表平放），深度按各自面板的宽高比给足，
 * 这样顶面能刚好放下整块面板、不留大片空白。
 */
const LAYOUT = {
  psu: { x: -2.32, z: -1.16, w: 1.34, h: 0.62, d: 0.88 },
  galv: { x: 0.10, z: -1.20, w: 1.00, h: 0.58, d: 0.80 },
  digi: { x: 2.16, z: -1.16, w: 1.00, h: 0.52, d: 0.60 },
  sw: { x: -0.95, z: 0.92, w: 0.74, h: 0.30, d: 0.58 },
  box1: { x: -2.58, z: 0.92, w: 1.14, h: 0.50, d: 0.50 },
  box2: { x: 0.82, z: 0.92, w: 1.14, h: 0.50, d: 0.50 },
};

// 画布尺寸（宽高比决定顶面面板能铺多大）
const CV = {
  dial: DIAL_CANVAS,
  digi: { w: 680, h: 380 },
  box: RBOX_CANVAS,
  psu: { w: 900, h: 560 },
  sw: { w: 520, h: 160 },
};

// ── 导线通道（世界坐标途经点）
const CH_Y = TBL + 0.055;
/** 前排之前 */
const F = (x) => [x, CH_Y, 1.42];
/** 两排之间 */
const C = (x) => [x, CH_Y, -0.10];
/** 后排之前的近通道 */
const S = (x) => [x, CH_Y, -0.52];
/** 前排左侧绕行 */
const L = (x) => [x, CH_Y, 1.42];
const L0 = (x) => [x, CH_Y, -0.52];
/**
 * 顶面接线柱的「高架引入点」：先抬到柱顶高度、停在箱体投影之外，
 * 再接上柱子。少了这一步，导线会从开关底座里穿过去。
 */
const PF = (x) => [x, TBL + 0.40, 1.30];   // 前排外侧（正面）
const PB = (x) => [x, TBL + 0.40, 0.46];   // 前排内侧（背面，开关背后）

export class MeterBench {
  constructor(canvas) {
    this.canvas = canvas;
    this.disposed = false;
    this.mode = 'subst';
    this.paused = false;
    this.time = 0;

    this.state = {
      E: 1.5,
      galvMode: 'head',
      galvDiv: 0,
      digi: { title: '标准电流表', symbol: 'A', readout: '0.000', unit: 'μA', foot: '' },
      box1: { title: '电阻箱', R: 0 },
      box2: { title: '电阻箱', R: 0 },
      swLabel: { title: '开关 K', sub: '' },
      swPos: 0,
      flow: 0,
    };

    this.wires = [];
    this._wireSpecs = [];

    this._initRenderer();
    this._initScene();
    this._buildInstruments();
    this.setMode('subst');

    this.resize();
    this.setView('iso', { instant: true });   // 首帧就要站在正确机位上，不能停在原点
    this.animate();
  }

  // ═══════════════════════════════════════════ 基础设施
  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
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
    this.controls.minDistance = 0.62;   // 小面板特写要能靠得比 1.0 更近，否则会被推远
    this.controls.maxDistance = 18;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(0.05, -0.58, -0.10);
    this.controls.update();

    // 三盏灯都留引用：切主题时要调强度
    this.hemi = new THREE.HemisphereLight(0xeaf4ff, 0x101a22, theme.scene.hemi);
    this.scene.add(this.hemi);

    const key = new THREE.DirectionalLight(0xffffff, theme.scene.key);
    key.position.set(3.4, 5.4, 4.2);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 22;
    const sc = key.shadow.camera;
    sc.left = -5; sc.right = 5; sc.top = 5; sc.bottom = -5;
    sc.updateProjectionMatrix();
    this.scene.add(key);
    this.keyLight = key;

    const rim = new THREE.DirectionalLight(0x35d6ff, theme.scene.rim);
    rim.position.set(-4.4, 2.4, -3.8);
    this.scene.add(rim);
    this.rimLight = rim;

    const fill = new THREE.PointLight(0x7aa6ff, 0.55, 16, 2);
    fill.position.set(0, -2.4, 3.2);
    this.scene.add(fill);

    const table = new THREE.Mesh(
      new THREE.BoxGeometry(8.6, 0.12, 4.8),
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

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(26, 26),
      new THREE.MeshStandardMaterial({
        color: theme.scene.floor, roughness: 0.96, metalness: 0.03,
      })
    );
    this.floorMat = floor.material;
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -1.24;
    this.scene.add(floor);
    this.floor = floor;
  }

  // ═══════════════════════════════════════════ 仪器构造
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
    const grid = new THREE.GridHelper(8.6, 22, S.gridMajor, S.gridMinor);
    grid.position.set(0, TBL + 0.003, -0.05);
    grid.material.transparent = true;
    grid.material.opacity = S.gridOpacity;
    grid.visible = visible;
    this.scene.add(grid);
    this.grid = grid;
  }

  /**
   * 切换主题：只动**环境层** —— 台面、地面、网格、曝光与灯光强度。
   * 仪器外壳、表盘是"实物"，颜色不换。
   *
   * ⚠ 导线要重建：线的颜色是 `MeshStandardMaterial({ color })` **建材质时拷进去**的，
   *   只改 `WIRE_COLORS` 数组元素没有用 —— 浅底上仍留着深色主题的荧光黄
   *   （`#ffd166` 在浅灰台面上是一根发白的奶油色管子，几乎看不见）。
   */
  applyTheme() {
    const S = theme.scene;
    if (this.tableMat) this.tableMat.color.setHex(S.table);
    if (this.floorMat) this.floorMat.color.setHex(S.floor);
    if (this.renderer) this.renderer.toneMappingExposure = S.exposure;
    if (this.hemi) this.hemi.intensity = S.hemi;
    if (this.keyLight) this.keyLight.intensity = S.key;
    if (this.rimLight) this.rimLight.intensity = S.rim;
    this._makeGrid();
    if (this._wireSpecs) this._rebuildWires(this._wireSpecs);
  }

  _makeInstrument(key) {
    const L = LAYOUT[key];
    const g = new THREE.Group();
    g.position.set(L.x, 0, L.z);
    this.scene.add(g);

    const body = new THREE.Mesh(
      new THREE.BoxGeometry(L.w, L.h, L.d),
      new THREE.MeshStandardMaterial({
        color: key === 'psu' ? 0x2a3540 : 0x25313c,
        roughness: 0.52, metalness: 0.42,
      })
    );
    body.position.y = TBL + L.h / 2;
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);

    const edge = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(L.w, L.h, L.d)),
      new THREE.LineBasicMaterial({ color: 0x54646f, transparent: true, opacity: 0.5 })
    );
    edge.position.copy(body.position);
    g.add(edge);

    g.userData = { L, body, terminals: {} };
    return g;
  }

  /**
   * 仪表显示面板。
   *   side='top'   平铺在箱体顶面，法线朝上（本项目所有仪表都用这一种）
   *   side='front' 竖在前面板上（双掷开关的铭牌）
   * 顶面面板按画布宽高比**等比**缩放到刚好放得下，绝不拉伸。
   */
  _addPanel(inst, cv, o = {}) {
    const { side = 'top', scaleW = 0.92, yFrac = 0.55, padX = 0.06, padZ = 0.045 } = o;
    const L = inst.userData.L;

    const canvas = document.createElement('canvas');
    canvas.width = cv.w; canvas.height = cv.h;
    const ctx = canvas.getContext('2d');
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;

    let pw, ph, mesh;
    if (side === 'top') {
      const maxW = Math.max(0.24, L.w - padX * 2);
      const maxD = Math.max(0.18, L.d - padZ * 2);
      const s = Math.min(maxW / cv.w, maxD / cv.h);
      pw = cv.w * s; ph = cv.h * s;
      mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(pw, ph),
        new THREE.MeshBasicMaterial({ map: tex })
      );
      // 绕 x 轴 −90°：局部 +y → 世界 −z（画布上方朝向箱体后沿），法线转向 +y
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(0, TBL + L.h + PANEL_LIFT, 0);
    } else {
      pw = L.w * scaleW;
      ph = pw * (cv.h / cv.w);
      mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(pw, ph),
        new THREE.MeshBasicMaterial({ map: tex })
      );
      mesh.position.set(0, TBL + L.h * yFrac, L.d / 2 + 0.006);
    }
    inst.add(mesh);

    inst.userData.panel = { canvas, ctx, tex, mesh, pw, ph, cv, side };
    return inst.userData.panel;
  }

  /**
   * 画布像素 → 仪器局部坐标（顶面面板上的一点）。
   * 面板平面高度为 TBL + L.h + PANEL_LIFT，lift 用来把指针/旋钮抬起来一点。
   */
  _panelPos(inst, px, py, lift = 0) {
    const L = inst.userData.L;
    const p = inst.userData.panel;
    return new THREE.Vector3(
      (px / p.cv.w - 0.5) * p.pw,
      TBL + L.h + PANEL_LIFT + lift,
      (py / p.cv.h - 0.5) * p.ph
    );
  }

  /** 前面板水平接线柱（电源 / 表头 / 数字表 / 电阻箱） */
  _addTerminal(inst, name, lx) {
    const L = inst.userData.L;
    const z = L.d / 2 + 0.055;
    const grp = new THREE.Group();
    grp.position.set(lx, TERM_Y, z);

    const post = new THREE.Mesh(
      new THREE.CylinderGeometry(0.034, 0.036, 0.105, 14),
      new THREE.MeshStandardMaterial({ color: 0xc9a24a, roughness: 0.32, metalness: 0.95 })
    );
    post.rotation.x = Math.PI / 2;
    grp.add(post);

    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.044, 0.044, 0.030, 16),
      new THREE.MeshStandardMaterial({ color: 0xd8b45c, roughness: 0.3, metalness: 0.9 })
    );
    cap.rotation.x = Math.PI / 2;
    cap.position.z = 0.055;
    grp.add(cap);

    inst.add(grp);
    inst.userData.terminals[name] = { group: grp, local: grp.position.clone(), cap };
    return grp;
  }

  /**
   * 顶面立式接线柱（双掷开关用）。
   * grp.position 取在**柱顶**——刀闸的刀尖与导线都接在这里，
   * 位置一致才谈得上「到位」。
   */
  _addPost(inst, name, lx, lz) {
    const L = inst.userData.L;
    const grp = new THREE.Group();
    grp.position.set(lx, TBL + L.h + POST_H, lz);

    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(0.044, 0.048, 0.012, 16),
      new THREE.MeshStandardMaterial({ color: 0x1a232b, roughness: 0.75, metalness: 0.2 })
    );
    base.position.y = -POST_H + 0.004;
    grp.add(base);

    const post = new THREE.Mesh(
      new THREE.CylinderGeometry(0.026, 0.028, POST_H, 14),
      new THREE.MeshStandardMaterial({ color: 0xc9a24a, roughness: 0.32, metalness: 0.95 })
    );
    post.position.y = -POST_H / 2;
    post.castShadow = true;
    grp.add(post);

    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.036, 0.036, 0.026, 16),
      new THREE.MeshStandardMaterial({
        color: 0xd8b45c, roughness: 0.3, metalness: 0.9,
        emissive: 0x000000, emissiveIntensity: 0,
      })
    );
    cap.position.y = -0.006;
    grp.add(cap);

    inst.add(grp);
    inst.userData.terminals[name] = { group: grp, local: grp.position.clone(), cap };
    return grp;
  }

  /** 旋钮上的指针条：自轴心指向 −z（面板上的 0 位），随旋钮绕 +y 转 */
  _addKnobPointer(knob, kr, len = 1.12) {
    const plen = kr * len;
    const ptr = new THREE.Mesh(
      new THREE.BoxGeometry(0.013, 0.010, plen),
      new THREE.MeshBasicMaterial({ color: COL.amber })
    );
    ptr.position.set(0, 0.031, -plen / 2 + 0.004);
    knob.add(ptr);
    const hub = new THREE.Mesh(
      new THREE.CylinderGeometry(kr * 0.20, kr * 0.20, 0.014, 14),
      new THREE.MeshStandardMaterial({ color: 0x111a21, roughness: 0.5, metalness: 0.3 })
    );
    hub.position.y = 0.030;
    knob.add(hub);
    return ptr;
  }

  /** 平铺在顶面面板上的指针（绕竖直轴摆动，转角由外部按格数/电压写入） */
  _addFlatNeedle(inst, len, w, color, d, pivotY) {
    const g = new THREE.Group();
    g.rotation.x = -Math.PI / 2;            // 局部 +y → 世界 −z（指向刻度）
    g.position.copy(pivotY);
    const needle = makeNeedle(len, w, color, d);
    g.add(needle);
    inst.add(g);
    return needle;
  }

  _buildInstruments() {
    this.inst = {};

    // ── 电源（0~2 V 可调，输出由面板上的指针电压表显示）
    const psu = this._makeInstrument('psu');
    this.inst.psu = psu;
    this._addPanel(psu, CV.psu);
    this._addTerminal(psu, '+', -0.40);
    this._addTerminal(psu, '-', 0.40);
    {
      // 指针电压表
      const dg = psuDialGeometry(CV.psu.w, CV.psu.h);
      const pivot = this._panelPos(psu, dg.cx, dg.cy, 0.018);
      const nl = (dg.r * 0.88 / CV.psu.w) * psu.userData.panel.pw;
      psu.userData.needle = this._addFlatNeedle(psu, nl, 0.014, 0x1b2228, 0.010, pivot);
      psu.userData.needleAngle = dg.half;
      const cap = new THREE.Mesh(
        new THREE.CylinderGeometry(0.030, 0.030, 0.030, 16),
        new THREE.MeshStandardMaterial({ color: 0x1b2228, roughness: 0.45, metalness: 0.4 })
      );
      cap.position.set(pivot.x, pivot.y - 0.020, pivot.z);
      psu.add(cap);

      // 电压调节旋钮（真实 3D 旋钮，画布上只印刻度环）
      const p = psu.userData.panel;
      const kb = psuKnobGeometry(CV.psu.w, CV.psu.h);
      const kc = this._panelPos(psu, kb.cx, kb.cy);
      const kr = (kb.rKnob / CV.psu.w) * p.pw;
      const knob = new THREE.Mesh(
        new THREE.CylinderGeometry(kr, kr * 0.94, 0.056, 28),
        new THREE.MeshStandardMaterial({ color: 0x2c3742, roughness: 0.4, metalness: 0.6 })
      );
      knob.position.set(kc.x, kc.y + 0.028, kc.z);
      knob.castShadow = true;
      psu.add(knob);
      this._addKnobPointer(knob, kr, 1.06);
      psu.userData.knob = knob;
    }

    // ── 表头（指针表，100 格，电流为 0 时指针在最左）
    const galv = this._makeInstrument('galv');
    this.inst.galv = galv;
    this._addPanel(galv, CV.dial);
    this._addTerminal(galv, '+', -0.30);
    this._addTerminal(galv, '-', 0.30);
    {
      const p = galv.userData.panel;
      const dg = dialGeometry(CV.dial.w, CV.dial.h);
      const pivot = this._panelPos(galv, dg.cx, dg.cy, 0.018);
      const L = (dg.r * 0.955 / CV.dial.w) * p.pw;
      const needle = this._addFlatNeedle(galv, L, 0.016, 0x14191e, 0.012, pivot);
      const tip = new THREE.Mesh(
        new THREE.BoxGeometry(0.013, L * 0.17, 0.014),
        new THREE.MeshBasicMaterial({ color: 0xc0392b })
      );
      tip.position.set(0, L * 0.915, 0);
      needle.add(tip);
      const tail = new THREE.Mesh(
        new THREE.BoxGeometry(0.018, L * 0.20, 0.014),
        new THREE.MeshStandardMaterial({ color: 0x2a3138, roughness: 0.5 })
      );
      tail.position.set(0, -L * 0.08, 0);
      needle.add(tail);
      galv.userData.needle = needle;

      const cap = new THREE.Mesh(
        new THREE.CylinderGeometry(0.034, 0.034, 0.030, 18),
        new THREE.MeshStandardMaterial({ color: 0x22292f, roughness: 0.45, metalness: 0.5 })
      );
      cap.position.set(pivot.x, pivot.y - 0.020, pivot.z);
      galv.add(cap);
    }

    // ── 标准数字表（电流表 / 电压表共用一台，按实验换面板）
    const digi = this._makeInstrument('digi');
    this.inst.digi = digi;
    this._addPanel(digi, CV.digi);
    this._addTerminal(digi, '+', -0.30);
    this._addTerminal(digi, '-', 0.30);

    // ── 电阻箱 ×2：6 只十进制旋钮（读数靠旋钮指针，不是数字显示表）
    for (const key of ['box1', 'box2']) {
      const b = this._makeInstrument(key);
      this.inst[key] = b;
      const p = this._addPanel(b, CV.box);
      this._addTerminal(b, 'a', -0.34);
      this._addTerminal(b, 'b', 0.34);

      // 旋钮位置与画布里的刻度盘一一对应（共用 rboxDialLayout）
      const dl = rboxDialLayout(CV.box.w, CV.box.h);
      const knobs = [];
      for (let i = 0; i < dl.n; i++) {
        const c = this._panelPos(b, dl.cx[i], dl.cy);
        const kr = (dl.rKnob / CV.box.w) * p.pw;
        const knob = new THREE.Mesh(
          new THREE.CylinderGeometry(kr, kr * 0.95, 0.052, 26),
          new THREE.MeshStandardMaterial({ color: 0x2c3742, roughness: 0.4, metalness: 0.58 })
        );
        knob.position.set(c.x, c.y + 0.026, c.z);
        knob.castShadow = true;
        b.add(knob);
        this._addKnobPointer(knob, kr, 1.10);
        knobs.push(knob);
      }
      b.userData.knobs = knobs;
    }

    // ── 单刀双掷开关：顶面三根立柱 + 绕公共端摆动的刀闸
    const sw = this._makeInstrument('sw');
    this.inst.sw = sw;
    this._addPanel(sw, CV.sw, { side: 'front', scaleW: 0.86, yFrac: 0.50 });

    // 公共端在后、两个触点在前的对称布置 → 刀闸左右各摆约 32°
    const SW = { cz: -0.185, px: 0.235, pz: 0.185 };
    // 刀闸长度与摆角都必须按「公共端 → 触点」的真实位移算：
    // 公共端与触点不在同一 z 上，漏掉 Δz 会让刀尖差着一截落不到柱心上。
    const dz = SW.pz - SW.cz;
    const bladeAngle = Math.atan2(SW.px, dz);            // 两档的摆角（rad）
    const bladeLen = Math.hypot(SW.px, dz);              // 刀闸长度：正好够到触点
    this._addPost(sw, 'c', 0, SW.cz);
    this._addPost(sw, 'p1', -SW.px, SW.pz);
    this._addPost(sw, 'p2', SW.px, SW.pz);
    {
      const postY = TBL + LAYOUT.sw.h + POST_H;
      const blade = new THREE.Group();
      blade.position.set(0, postY, SW.cz);
      const bar = new THREE.Mesh(
        new THREE.BoxGeometry(0.030, 0.022, bladeLen),
        new THREE.MeshStandardMaterial({
          color: 0xc9a24a, roughness: 0.28, metalness: 0.92,
          emissive: 0x6b5420, emissiveIntensity: 0.4,
        })
      );
      bar.position.z = bladeLen / 2;                    // 沿 +z 伸出，刀尖正好落在柱心
      bar.castShadow = true;
      blade.add(bar);
      const grip = new THREE.Mesh(
        new THREE.SphereGeometry(0.028, 14, 12),
        new THREE.MeshStandardMaterial({ color: 0xd8b45c, roughness: 0.35, metalness: 0.7 })
      );
      grip.position.z = bladeLen + 0.022;
      blade.add(grip);
      sw.add(blade);
      sw.userData.blade = blade;
      sw.userData.bladeAngle = bladeAngle;
    }
  }

  // ═══════════════════════════════════════════ 接线
  _terminalWorld(key, name) {
    const inst = this.inst[key];
    return inst.userData.terminals[name].local.clone().add(inst.position);
  }

  _rebuildWires(list) {
    for (const w of this.wires) {
      this.scene.remove(w.mesh);
      w.mesh.geometry.dispose();
      w.mesh.material.dispose();
    }
    this.wires = [];
    this._wireSpecs = list;

    list.forEach((spec, i) => {
      const p1 = this._terminalWorld(spec[0], spec[1]);
      const p2 = this._terminalWorld(spec[2], spec[3]);
      const color = WIRE_COLORS[spec[4] ?? 0];
      const pts = buildWirePoints(p1, p2, spec[5], i);
      const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.35);
      const geo = new THREE.TubeGeometry(curve, 64, 0.017, 8, false);
      const mat = new THREE.MeshStandardMaterial({
        color, roughness: 0.55, metalness: 0.2,
        emissive: color, emissiveIntensity: 0.12,
      });
      const mesh = new THREE.Mesh(geo, mat);
      this.scene.add(mesh);
      this.wires.push({ mesh, base: color });
    });
  }

  // ═══════════════════════════════════════════ 面板纹理（按需重绘）
  _panel(key) { return this.inst[key].userData.panel; }

  _maybeRedraw(key, sig, fn) {
    const inst = this.inst[key];
    if (inst.userData.sig === sig) return;
    inst.userData.sig = sig;
    fn(this._panel(key).ctx);
    this._panel(key).tex.needsUpdate = true;
  }

  // ═══════════════════════════════════════════ 模式
  setMode(mode) {
    this.mode = mode;
    const cfg = EXP_SCENE[mode] || EXP_SCENE.subst;

    for (const key of ['psu', 'galv', 'digi', 'box1', 'box2', 'sw']) {
      this.inst[key].visible = cfg.show.includes(key);
    }
    for (const key of ['box1', 'box2']) {
      for (const k of this.inst[key].userData.knobs) k.visible = this.inst[key].visible;
    }

    this.state.galvMode = cfg.galvMode;
    this._rebuildWires(cfg.wires);
  }

  // ═══════════════════════════════════════════ 状态更新
  update(s) {
    Object.assign(this.state, s);
    const st = this.state;

    // ── 表头表盘（刻度模式改变时才重画）
    if (this.inst.galv.visible) {
      this._maybeRedraw('galv', 'dial:' + st.galvMode,
        (ctx) => drawHeadDial(ctx, { mode: st.galvMode, w: CV.dial.w, h: CV.dial.h }));
      if (this.inst.galv.userData.needle) {
        this.inst.galv.userData.needle.rotation.z = -divToAngle(clamp(st.galvDiv, 0, 102));
      }
    }

    // ── 标准数字表
    if (this.inst.digi.visible) {
      const d = st.digi || {};
      this._maybeRedraw('digi', `d|${d.title}|${d.symbol}|${d.readout}|${d.unit}|${d.foot}`,
        (ctx) => drawDigitalPanel(ctx, {
          w: CV.digi.w, h: CV.digi.h,
          title: d.title || '', symbol: d.symbol || 'A',
          readout: d.readout ?? '0.000', unit: d.unit || 'μA', foot: d.foot || '',
        }));
    }

    // ── 电源面板 + 指针电压表 + 调节旋钮
    if (this.inst.psu.visible) {
      this._maybeRedraw('psu', `p|${st.E.toFixed(4)}`,
        (ctx) => drawPsuPanel(ctx, { w: CV.psu.w, h: CV.psu.h, U: st.E }));
      if (this.inst.psu.userData.needle) {
        const a = (-1 + (psuDiv(st.E) / 100) * 2) * this.inst.psu.userData.needleAngle;
        this.inst.psu.userData.needle.rotation.z = -a;
      }
      if (this.inst.psu.userData.knob) {
        this.inst.psu.userData.knob.rotation.y = -psuKnobAngle(st.E);
      }
    }

    // ── 电阻箱：旋钮转到对应档位（与画布上的高亮数字同一套角度）
    for (const key of ['box1', 'box2']) {
      if (!this.inst[key].visible) continue;
      const b = st[key] || { title: '电阻箱', R: 0 };
      this._maybeRedraw(key, `b|${b.title}|${b.R.toFixed(1)}`,
        (ctx) => drawResBoxPanel(ctx, { w: CV.box.w, h: CV.box.h, title: b.title, R: b.R }));
      const digits = rboxDigits(b.R);
      this.inst[key].userData.knobs.forEach((k, i) => {
        k.rotation.y = -rboxDigitAngle(digits[i]);
      });
    }

    // ── 开关：刀闸必须真正落到触点上，落上的那个触点亮起来
    if (this.inst.sw.visible) {
      const sl = st.swLabel || { title: '开关 K', sub: '' };
      this._maybeRedraw('sw', `s|${sl.title}|${sl.sub}`,
        (ctx) => drawSwitchLabel(ctx, { w: CV.sw.w, h: CV.sw.h, title: sl.title, sub: sl.sub }));
      const A = this.inst.sw.userData.bladeAngle;
      const toP1 = st.swPos === 0;                        // 0 档 → 打在 p1 上
      this.inst.sw.userData.blade.rotation.y = (toP1 ? -1 : 1) * A;
      const t = this.inst.sw.userData.terminals;
      for (const k of ['p1', 'p2']) {
        const on = (k === 'p1') === toP1;
        const m = t[k].cap.material;
        m.emissive.setHex(on ? 0x53ffc4 : 0x000000);
        m.emissiveIntensity = on ? 0.7 : 0;
      }
    }

    // ── 导线亮度随电流变化（√ 感知映射）
    const vis = clamp(Math.sqrt(Math.abs(st.flow || 0)), 0, 1);
    for (const w of this.wires) {
      w.mesh.material.emissiveIntensity = 0.10 + 0.85 * vis;
      const c = new THREE.Color(w.base).multiplyScalar(0.5 + 0.5 * vis);
      w.mesh.material.color.copy(c);
    }
  }

  // ═══════════════════════════════════════════ 视角
  /** 把任意世界包围盒按视线方向框进画面（az/el 为相机相对目标的方位/仰角） */
  _frameBox(box, azDeg, elDeg, { pad = 1.08 } = {}) {
    const c = box.getCenter(new THREE.Vector3());
    const sz = box.getSize(new THREE.Vector3());
    const az = azDeg * Math.PI / 180, el = elDeg * Math.PI / 180;
    // dir：由目标指向相机的单位向量
    const dir = new THREE.Vector3(
      Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)
    ).normalize();

    // 相机基向量（与 three.js lookAt 一致：z 轴背离目标，x = up × z，y = z × x）
    const up0 = new THREE.Vector3(0, 1, 0);
    const xA = new THREE.Vector3().crossVectors(up0, dir);
    if (xA.lengthSq() < 1e-8) xA.set(1, 0, 0);
    xA.normalize();
    const yA = new THREE.Vector3().crossVectors(dir, xA).normalize();

    const half = (v) => Math.abs(v.x) * sz.x / 2 + Math.abs(v.y) * sz.y / 2 + Math.abs(v.z) * sz.z / 2;
    const hx = half(xA), hy = half(yA);
    const fovV = (this.camera.fov * Math.PI) / 180;
    const fovH = 2 * Math.atan(Math.tan(fovV / 2) * this.camera.aspect);
    const d = Math.max(hy / Math.tan(fovV / 2), hx / Math.tan(fovH / 2)) * pad;

    this._tweenTo(c.clone().addScaledVector(dir, d), c, this._viewOpts?.instant === true);
  }

  /**
   * 按"当前可见仪器（含导线）的并集包围盒"自动取景。
   * 不硬编码坐标 —— 每个子实验露出的仪器数不同（4~6 台），包围盒随之变化，
   * 这样任何子实验都能被完整框进画面，也不会留大片空白。
   */
  _frameContent(azDeg, elDeg, { pad = 1.08, wirePad = 0.42 } = {}) {
    const instBox = new THREE.Box3();
    let any = false;
    for (const key of Object.keys(this.inst)) {
      const inst = this.inst[key];
      if (!inst.visible) continue;
      const L = inst.userData.L;
      instBox.union(new THREE.Box3(
        new THREE.Vector3(L.x - L.w / 2, TBL, L.z - L.d / 2),
        new THREE.Vector3(L.x + L.w / 2, TBL + L.h + 0.11, L.z + L.d / 2)
      ));
      any = true;
    }
    if (!any) instBox.set(new THREE.Vector3(-1, TBL, -1), new THREE.Vector3(1, TBL + 1, 1));

    // 导线只允许把画面外扩 wirePad：绕行走廊常在 x=−3.5 和 z=1.42，
    // 若全额计入会把整个仪器台拉远变小，所以超出部分裁掉。
    const all = instBox.clone();
    for (const w of this.wires) {
      const g = w.mesh.geometry;
      if (!g.boundingBox) g.computeBoundingBox();
      if (g.boundingBox) all.union(g.boundingBox);
    }
    const box = new THREE.Box3(
      new THREE.Vector3(
        Math.max(all.min.x, instBox.min.x - wirePad),
        Math.max(all.min.y, instBox.min.y - wirePad),
        Math.max(all.min.z, instBox.min.z - wirePad)
      ),
      new THREE.Vector3(
        Math.min(all.max.x, instBox.max.x + wirePad),
        Math.min(all.max.y, instBox.max.y + wirePad),
        Math.min(all.max.z, instBox.max.z + wirePad)
      )
    );

    this._frameBox(box, azDeg, elDeg, { pad });
  }

  /** 把若干仪器的面板框进画面（近俯视特写；面板平铺在顶面，所以从上方看） */
  _framePanels(keys, { pad = 1.12, az = 0, el = 78 } = {}) {
    this.scene.updateMatrixWorld(true);
    const box = new THREE.Box3();
    for (const key of keys) {
      const inst = this.inst[key];
      if (!inst.visible) continue;
      const p = inst.userData.panel;
      const g = p.mesh.geometry;
      if (!g.boundingBox) g.computeBoundingBox();
      box.union(g.boundingBox.clone().applyMatrix4(p.mesh.matrixWorld));
    }
    if (box.isEmpty()) { this._frameContent(0, 24); return; }
    box.max.y += 0.03;                     // 给竖起的指针留一点余量
    this._frameBox(box, az, el, { pad });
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

  /** 视角：'iso' | 'front' | 'top' | 'left' | 'right' | 'head' | 'boxes' */
  setView(name, { instant = false } = {}) {
    this._viewOpts = { instant };
    switch (name) {
      case 'front': this._frameContent(0, 16); break;                 // 正视（看前面板接线柱）
      case 'top': this._frameContent(0, 80); break;                   // 俯视
      case 'left': this._frameContent(-52, 30); break;
      case 'right': this._frameContent(52, 30); break;
      case 'head': {                                                  // 表头特写
        const k = ['galv', 'psu', 'digi'].find((x) => this.inst[x].visible);
        this._framePanels([k || 'galv'], { pad: 1.16 });
        break;
      }
      case 'boxes': {                                                 // 电阻箱特写
        const ks = ['box1', 'box2'].filter((x) => this.inst[x].visible);
        this._framePanels(ks.length ? ks : ['box1'], { pad: 1.10 });
        break;
      }
      default: this._frameContent(16, 40, { pad: 1.04 });              // 立体（面板在顶面，仰角给足才看得清读数）
    }
  }

  // ═══════════════════════════════════════════ 循环
  animate = () => {
    if (this.disposed) return;
    this._raf = requestAnimationFrame(this.animate);
    if (!this.paused) this.time += 0.03;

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

// ═══════════════════════════════════════════ 工具
/** 细长指针：几何向上平移，使旋转中心落在底部（枢轴） */
function makeNeedle(len, w, color, d) {
  const geo = new THREE.BoxGeometry(w, len, d);
  geo.translate(0, len / 2, 0);
  return new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color }));
}

/**
 * 生成一条导线的控制点。
 * p1 → p1 引出 → …via… → p2 引出 → p2
 * 同一对端子之间的多条线用 seed 在 z 上错开一点，避免完全重叠。
 */
function buildWirePoints(p1, p2, via, seed) {
  const off = 0.030 + (seed % 5) * 0.014;
  const lead = (p) => p.clone().add(new THREE.Vector3(0, -0.020, off));
  const pts = [p1.clone(), lead(p1)];

  if (via && via.length) {
    for (const v of via) pts.push(new THREE.Vector3(v[0], v[1], v[2] + off));
  } else {
    const mid = p1.clone().add(p2).multiplyScalar(0.5);
    mid.y -= 0.040; mid.z += off;
    pts.push(mid);
  }
  pts.push(lead(p2), p2.clone());
  return pts;
}

// ═══════════════════════════════════════════ 场景配置（每个子实验一套）
/**
 * 前排箱体在 x 上占据：电阻箱①[−3.15,−2.01]、开关[−1.32,−0.58]、电阻箱②[0.25,1.39]
 * 于是「排间空档」取 x = −1.665 / −0.165 / 1.72 三处，跨排导线统一从空档穿过。
 */
const GAP_L = -1.665;
const GAP_M = -0.165;
const GAP_R = 1.72;

const WIRE_SUBST = [
  ['psu', '+', 'box1', 'a', 0, [L0(-3.50), L(-3.50)]],
  ['box1', 'b', 'sw', 'c', 0, [F(-2.24), F(GAP_L), PB(GAP_L), PB(-0.95)]],
  ['sw', 'p1', 'galv', '+', 2, [PF(-1.185), F(-1.185), F(GAP_M), C(GAP_M)]],
  ['sw', 'p2', 'box2', 'a', 2, [PF(-0.715), F(-0.715), F(0.48)]],
  ['galv', '-', 'digi', '+', 1],
  ['box2', 'b', 'digi', '+', 3, [F(1.16), F(GAP_R), C(GAP_R)]],
  ['digi', '-', 'psu', '-', 1],
];

const WIRE_AMMETER = [
  ['psu', '+', 'box1', 'a', 0, [L0(-3.50), L(-3.50)]],
  ['box1', 'b', 'galv', '+', 0, [F(-2.24), F(GAP_M), C(GAP_M)]],
  ['box1', 'b', 'box2', 'a', 3, [F(-2.24), F(0.48)]],   // 分流电阻并联在表头两端
  ['galv', '-', 'digi', '+', 1],
  ['box2', 'b', 'digi', '+', 1, [F(1.16), F(GAP_R), C(GAP_R)]],
  ['digi', '-', 'psu', '-', 1],
];

const WIRE_VOLTMETER = [
  ['psu', '+', 'box1', 'a', 0, [L0(-3.50), L(-3.50)]],
  ['box1', 'b', 'galv', '+', 0, [F(-2.24), F(GAP_M), C(GAP_M)]],
  ['galv', '-', 'psu', '-', 1],
  ['psu', '+', 'digi', '+', 3, [C(-2.68), C(GAP_R)]],
  ['psu', '-', 'digi', '-', 1],
];

// 欧姆表回路：电源 → R_z → 表头 → 双掷开关（作为"测量端子"）→ ①短接 / ②待测 R_x → 电源
const WIRE_OHMMETER = [
  ['psu', '+', 'box1', 'a', 0, [L0(-3.50), L(-3.50)]],
  ['box1', 'b', 'galv', '+', 0, [F(-2.24), F(GAP_M), C(GAP_M)]],
  ['galv', '-', 'sw', 'c', 2, [C(0.40), C(GAP_M), C(-0.95), PB(-0.95)]],
  ['sw', 'p1', 'psu', '-', 1, [PF(-1.185), F(-1.185), F(GAP_L), C(GAP_L), C(-1.98)]],
  ['sw', 'p2', 'box2', 'a', 3, [PF(-0.715), F(-0.715), F(0.48)]],
  ['box2', 'b', 'psu', '-', 1, [F(1.16), F(GAP_R), C(GAP_R), C(-1.98)]],
];

export const EXP_SCENE = {
  subst: { show: ['psu', 'galv', 'digi', 'box1', 'box2', 'sw'], galvMode: 'head', wires: WIRE_SUBST },
  ammeter: { show: ['psu', 'galv', 'digi', 'box1', 'box2'], galvMode: 'mA', wires: WIRE_AMMETER },
  voltmeter: { show: ['psu', 'galv', 'digi', 'box1'], galvMode: 'V', wires: WIRE_VOLTMETER },
  // 欧姆表必须有"测量端子"这个开关（①短接调零 / ②接待测 R_x），否则刀闸不动、回路断不开
  ohmmeter: { show: ['psu', 'galv', 'box1', 'box2', 'sw'], galvMode: 'ohm', wires: WIRE_OHMMETER },
};

export { LAYOUT as METER_LAYOUT, CV as METER_CANVAS };
