/**
 * 夫兰克—赫兹实验仪 —— 3D 场景（three.js）
 * ════════════════════════════════════════════════════════════════
 * 坐标：台面顶面 y = 0，y 向上，z 朝观察者，仪器正面朝 +z。
 *
 * 装置（教材 图 5-19 的面板）：
 *   · 主机箱 0.46 × 0.20 × 0.30：电源 + 微电流计 + 电压表
 *   · 前面板：电压表 / 电流表两个数码窗、4 只旋钮（UH、UG1K、UG2A、UG2K）、
 *     量程切换、自动/手动、快/慢、电压指示切换、两个 Q9 输出端口
 *   · 箱顶左侧：氩管（玻璃管 + 阴极 K / 栅极 G2 / 板极 A）
 *   · 右侧：示波器，屏幕上实时画 IA–UG2K 曲线（X = UG2K/10）
 *   · 两根 Q9 电缆把 UG2K（X 轴）和 IA（Y 轴）接到示波器
 *
 * ★ 实物（箱体、铝件、玻璃）不跟主题；台面/地面/网格跟。
 * ★ 数码窗与示波器屏都是 CanvasTexture：**关 mipmap + 显示面比窗框外 0.8 mm**，
 *   否则小窗缩采样会逐帧跳级、共面会 z-fighting（本系列踩过的两个坑）。
 */
import * as THREE from 'three';
import { theme } from '../ui/theme.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { INSTR, rangeText } from '../core/fh.js';

// ★ 台面 1.36 × 0.72，整套装置要**在台面上居中**：主机箱原本在 x=0、示波器在 0.62，
//   示波器旋转后的右缘到 0.81 —— 已经探出桌面 0.13 m（截图里就是"示波器贴到边上了"）。
//   现在主机箱左移 0.22、示波器挪到 0.26，占位 −0.45…+0.45，两侧各留 0.23 m。
const BOX = { w: 0.46, h: 0.20, d: 0.30, x: -0.22 };
const FRONT = BOX.d / 2;          // 面板 z
const SCOPE = { w: 0.34, h: 0.24, d: 0.26, x: 0.26 };
const METER_KNOB = { x: 0.062, y: 0.082 };   // 电压指示四档旋钮（与四个电压旋钮同一排）
const KNOB_R = 0.018;                        // 电压调节旋钮半径（原来 24~26 mm，太大了）
const KNOB_X = [-0.192, -0.132, -0.072, -0.012];
const METER_KEYS = ['UH', 'UG1K', 'UG2A', 'UG2K'];

const D2R = Math.PI / 180;

export class FHBench {
  constructor(canvas) {
    this.canvas = canvas;
    this.disposed = false;
    this.time = 0;
    this.switchHits = [];
    this.scanPos = 0;          // 示波器扫描亮点的位置（0~1，由「快 / 慢」决定速度）
    this.onSwitch = null;      // 由 main.js 注入：点面板上的拨钮 → 改 state
    this.state = {
      on: true, warm: 1,
      UH: INSTR.UHdef, UG1K: INSTR.UG1K, UG2A: INSTR.UG2Adef, U: 12,
      range: INSTR.rangeDef, auto: false, fast: false, meter: 'UG2K',
      I: 0, trace: [], ionize: false, over: false, showGrid: true,
    };

    this._initRenderer();
    this._initScene();
    this._buildTable();
    this._buildBox();
    this._buildPanel();
    this._buildTube();
    this._buildScope();
    this._buildCables();
    this._bindPick();

    this.resize();
    this.animate();
  }

  // ═══════════════════════════════════════════ 基础
  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
  }

  _initScene() {
    const w = this.canvas.clientWidth || 900;
    const h = this.canvas.clientHeight || 620;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, w / h, 0.02, 60);
    this.camera.position.set(0.55, 0.55, 0.88);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 0.35;
    this.controls.maxDistance = 6;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(0.0, 0.14, 0);

    const S = theme.scene;
    this.hemi = new THREE.HemisphereLight(0xbfd8e8, 0x101820, S.hemi);
    this.scene.add(this.hemi);

    this.keyLight = new THREE.DirectionalLight(0xffffff, S.key);
    this.keyLight.position.set(0.9, 1.5, 1.1);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 0.2;
    this.keyLight.shadow.camera.far = 4;
    const d = 0.85;
    Object.assign(this.keyLight.shadow.camera, { left: -d, right: d, top: d, bottom: -d });
    this.keyLight.shadow.bias = -0.0012;
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(0x7fd8ff, S.rim);
    this.rimLight.position.set(-1.1, 0.7, -0.9);
    this.scene.add(this.rimLight);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(6, 6),
      new THREE.MeshStandardMaterial({ color: S.floor, roughness: 0.95, metalness: 0.05 })
    );
    this.floorMat = floor.material;
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.032;
    floor.receiveShadow = true;
    this.scene.add(floor);
    this._makeGrid();
  }

  _makeGrid() {
    const S = theme.scene;
    const visible = this.grid ? this.grid.visible : true;
    if (this.grid) { this.scene.remove(this.grid); this.grid.geometry.dispose(); this.grid.material.dispose(); }
    const grid = new THREE.GridHelper(3.2, 32, S.gridMajor, S.gridMinor);
    grid.position.y = -0.0315;
    grid.material.transparent = true;
    grid.material.opacity = S.gridOpacity;
    grid.visible = visible;
    this.scene.add(grid);
    this.grid = grid;
  }

  applyTheme() {
    const S = theme.scene;
    this.hemi.intensity = S.hemi;
    this.keyLight.intensity = S.key;
    this.rimLight.intensity = S.rim;
    this.floorMat.color.set(S.floor);
    if (this.tableMat) this.tableMat.color.set(S.table);
    this._makeGrid();
    this.grid.visible = this.state.showGrid;
    this._paintPanel();
    this._paintScope();
  }

  // ═══════════════════════════════════════════ 材质小工具
  _metal(color = 0x39434c, rough = 0.55) {
    return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.72 });
  }

  _plastic(color = 0x232c33, rough = 0.72) {
    return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.18 });
  }

  _roundedBox(w, h, d, mat, edgeColor = 0x0e1418) {
    const g = new THREE.Group();
    const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    box.castShadow = true;
    box.receiveShadow = true;
    g.add(box);
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(w, h, d)),
      new THREE.LineBasicMaterial({ color: edgeColor, transparent: true, opacity: 0.55 })
    );
    g.add(edges);
    return g;
  }

  _cyl(r, len, mat, axis = 'y', seg = 28) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, seg), mat);
    if (axis === 'x') m.rotation.z = Math.PI / 2;
    else if (axis === 'z') m.rotation.x = Math.PI / 2;
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  }

  /** 丝印文字（sprite，按字高给尺寸） */
  _label(text, x, y, z, capH = 0.008, color = 0xcfe0ea) {
    const cv = document.createElement('canvas');
    cv.width = 256; cv.height = 64;
    const c = cv.getContext('2d');
    c.clearRect(0, 0, 256, 64);
    c.font = '700 40px ui-sans-serif, system-ui, "Microsoft YaHei", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = '#' + new THREE.Color(color).getHexString();
    c.fillText(text, 128, 34);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
    const k = capH * (64 / 40);
    sp.scale.set(k * 4, k, 1);
    sp.position.set(x, y, z);
    sp.userData.__additive = false;
    this.scene.add(sp);
    return sp;
  }

  // ═══════════════════════════════════════════ 台面
  _buildTable() {
    const top = new THREE.Mesh(
      new THREE.BoxGeometry(1.36, 0.03, 0.72),
      new THREE.MeshStandardMaterial({ color: theme.scene.table, roughness: 0.88, metalness: 0.06 })
    );
    this.tableMat = top.material;
    top.position.y = -0.015;
    top.receiveShadow = true;
    this.scene.add(top);

    const skirt = new THREE.Mesh(
      new THREE.BoxGeometry(1.36, 0.02, 0.72),
      new THREE.MeshStandardMaterial({ color: 0x10171d, roughness: 0.9 })
    );
    skirt.position.y = -0.04;
    this.scene.add(skirt);
  }

  // ═══════════════════════════════════════════ 主机箱
  _buildBox() {
    const g = new THREE.Group();
    g.position.set(BOX.x, BOX.h / 2, 0);
    this.scene.add(g);
    this.boxGroup = g;

    const shell = this._roundedBox(BOX.w, BOX.h, BOX.d, this._plastic(0x2b353d));
    g.add(shell);

    // 前面板（略凸的一块，颜色比箱体浅一档）
    const face = new THREE.Mesh(
      new THREE.BoxGeometry(BOX.w - 0.012, BOX.h - 0.012, 0.006),
      new THREE.MeshStandardMaterial({ color: 0x39454e, roughness: 0.62, metalness: 0.35 })
    );
    face.position.z = FRONT + 0.001;
    g.add(face);

    // 面板贴图（文字、刻度、分区）
    const cvs = document.createElement('canvas');
    cvs.width = 1024; cvs.height = 448;
    this.panelCvs = cvs;
    const tex = new THREE.CanvasTexture(cvs);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(BOX.w - 0.014, BOX.h - 0.014),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true })
    );
    plane.position.z = FRONT + 0.0042;
    g.add(plane);
    this.panelPlane = plane;
  }

  /** 面板丝印：图 5-19 的分区与标注 */
  _paintPanel() {
    const c = this.panelCvs.getContext('2d');
    const W = 1024, H = 448;
    c.clearRect(0, 0, W, H);

    // ★ 贴图平面比箱体小 14 mm（四边各缩 7 mm），映射必须按**平面尺寸**算，不能按 BOX：
    //   原来用 BOX 算，画到 0.014 的标签实际落在 0.020 —— 正好钻到拨钮底座底下，只剩半个字。
    const PW = BOX.w - 0.014;
    const PH = BOX.h - 0.014;
    const PXO = 0.007;                     // 平面下边缘的世界 y
    const PX = (x) => ((x + PW / 2) / PW) * W;
    const PY = (y) => (1 - (y - PXO) / PH) * H;
    const T = (txt, x, y, size = 15, color = 'rgba(214,232,242,0.86)', align = 'center') => {
      c.fillStyle = color;
      c.font = `600 ${size}px ui-sans-serif, system-ui, "Microsoft YaHei", sans-serif`;
      c.textAlign = align;
      c.textBaseline = 'middle';
      c.fillText(txt, PX(x), PY(y));
    };

    // 两条分区线：显示区 | 旋钮区 | 开关区
    c.strokeStyle = 'rgba(140,170,190,0.16)';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(0, PY(0.112)); c.lineTo(W, PY(0.112));
    c.moveTo(0, PY(0.046)); c.lineTo(W, PY(0.046));
    c.stroke();

    T('FV-1 夫兰克—赫兹实验仪', -0.205, 0.188, 15, 'rgba(120,225,255,0.9)', 'left');

    // ★ 数码窗上边框在 y=0.162，标题得再往上 10 mm —— 丝印映射改成按贴图平面算以后，
    //   0.162 正好压在窗框上沿（原来被"压缩"到 0.158，看着像贴在框内）。
    T('电压 / V', -0.150, 0.172, 12, 'rgba(180,205,220,0.72)');
    T('电流 / A', -0.030, 0.172, 12, 'rgba(180,205,220,0.72)');

    // 旋钮（与 _buildPanel 的坐标严格一致）
    const KNOBS = [['UH', KNOB_X[0]], ['UG1K', KNOB_X[1]], ['UG2A', KNOB_X[2]], ['UG2K', KNOB_X[3]]];
    for (const [name, x] of KNOBS) T(name, x, 0.048, 11.5, 'rgba(200,222,235,0.8)');
    T('电压指示', METER_KNOB.x, 0.048, 11, 'rgba(200,222,235,0.8)');

    // ★ 三只拨钮的标签原来写在 y=0.012，正好被拨钮本体（0.012~0.032）压住 ——
    //   现在放到拨钮**下方**的 0.004（面板底边留 2 mm），和右边的 UG2K / IA 排成一行。
    //   放到上方 0.0395 会撞上旋钮标签（UH/UG1K/… 在 0.048）。
    T('自动 / 手动', -0.168, 0.0145, 12, 'rgba(206,224,236,0.88)');
    T('快 / 慢', -0.086, 0.0145, 12, 'rgba(206,224,236,0.88)');
    // 电压指示四档：档位名围在旋钮四周（半径 28 mm，横向朝外排），刻线指到哪档就是哪档
    for (let i = 0; i < 4; i++) {
      const a = (135 - i * 90) * D2R;      // 顺时针：UH→UG1K→UG2A→UG2K
      const sx = -Math.sin(a);
      const sy = Math.cos(a);
      T(METER_KEYS[i], METER_KNOB.x + sx * 0.028, METER_KNOB.y + sy * 0.028, 10.5,
        'rgba(206,224,236,0.9)', sx > 0.01 ? 'left' : (sx < -0.01 ? 'right' : 'center'));
      c.strokeStyle = 'rgba(170,195,210,0.6)';
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(PX(METER_KNOB.x + sx * 0.022), PY(METER_KNOB.y + sy * 0.022));
      c.lineTo(PX(METER_KNOB.x + sx * 0.028), PY(METER_KNOB.y + sy * 0.028));
      c.stroke();
    }
    T('UG2K', 0.146, 0.0145, 11, 'rgba(255,209,102,0.86)');
    T('IA', 0.196, 0.0145, 11, 'rgba(255,209,102,0.86)');

    // ★ 量程四档：按旋钮的四个定位角排在旋钮周围（与 knobRange.rotation.z 同一套角），
    //   旋钮刻线指到哪个数字就是哪一档。原来四个数字横排成一行、y 正好落在旋钮半径内，
    //   等于印在旋钮底下 —— 屏幕上只能看见被压掉一半的"10⁻⁶"和"10⁻⁹"。
    //   （不再单独写"量程"两个字：四个数字围着旋钮已经够清楚，写上去反而挤。）
    const rng = ['10⁻⁶', '10⁻⁷', '10⁻⁸', '10⁻⁹'];
    const KX = 0.163; const KY = 0.082;
    for (let i = 0; i < 4; i++) {
      const a = (135 - i * 90) * D2R;  // 顺时针：10⁻⁶→10⁻⁷→10⁻⁸→10⁻⁹
      const sx = -Math.sin(a);        // 刻线指向（世界 x 分量）
      const sy = Math.cos(a);         // 刻线指向（世界 y 分量）
      T(rng[i], KX + sx * 0.028, KY + sy * 0.028, 11.5, 'rgba(206,224,236,0.9)',
        sx > 0.01 ? 'left' : (sx < -0.01 ? 'right' : 'center'));
      c.strokeStyle = 'rgba(170,195,210,0.6)';
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(PX(KX + sx * 0.021), PY(KY + sy * 0.021));
      c.lineTo(PX(KX + sx * 0.027), PY(KY + sy * 0.027));
      c.stroke();
    }

    if (this.panelPlane) this.panelPlane.material.map.needsUpdate = true;
  }

  // ═══════════════════════════════════════════ 面板零件
  _makeDisplay(x, y, w, h, color) {
    const cvs = document.createElement('canvas');
    cvs.width = 512; cvs.height = 160;
    const tex = new THREE.CanvasTexture(cvs);
    tex.colorSpace = THREE.SRGBColorSpace;
    // ★ 小窗缩采样：关 mipmap，否则数字逐帧跳级（看着像频闪）
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;

    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(w + 0.008, h + 0.008, 0.004),
      this._metal(0x1b242a, 0.5)
    );
    frame.position.set(x, y, FRONT + 0.006);
    this.boxGroup.add(frame);

    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({
        map: tex, transparent: true,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      })
    );
    // ★ 显示面要比窗框前表面再外 0.8 mm，否则共面 → 深度打架
    mesh.position.set(x, y, FRONT + 0.006 + 0.002 + 0.0008);
    this.boxGroup.add(mesh);
    return { mesh, cvs, tex, color, w, h };
  }

  _drawDisplay(d, big, small = '') {
    const c = d.cvs.getContext('2d');
    const W = d.cvs.width, H = d.cvs.height;
    c.clearRect(0, 0, W, H);
    c.fillStyle = 'rgba(6,12,16,0.96)';
    c.fillRect(0, 0, W, H);
    c.strokeStyle = 'rgba(90,120,130,0.35)';
    c.lineWidth = 6;
    c.strokeRect(3, 3, W - 6, H - 6);

    // ★ fillStyle 只认 CSS 颜色字符串；直接给 0xff7a5c 会被忽略，
    //   于是数字沿用了上一句背景色（近黑）→ 窗里只剩一片黑
    c.fillStyle = '#' + d.color.toString(16).padStart(6, '0');
    c.textBaseline = 'middle';
    c.textAlign = 'right';
    c.font = '600 86px ui-monospace, Consolas, monospace';
    c.fillText(big, W - 24, H * 0.52);

    if (small) {
      c.textAlign = 'left';
      c.font = '600 30px ui-monospace, Consolas, monospace';
      c.fillStyle = 'rgba(180,210,225,0.75)';
      c.fillText(small, 18, H * 0.22);
    }
    d.tex.needsUpdate = true;
  }

  /** 旋钮：本体 + 刻线成组转（★ 别只转圆柱的 rotation.z） */
  _makeKnob(x, y, r = 0.027, color = 0xd8e2ea) {
    const g = new THREE.Group();
    g.position.set(x, y, FRONT + 0.012);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.04, 0.016, 28), this._metal(0x1a2228, 0.42));
    body.rotation.x = Math.PI / 2;
    g.add(body);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.82, r * 0.82, 0.004, 28), this._metal(0x2c3841, 0.4));
    cap.rotation.x = Math.PI / 2;
    cap.position.z = 0.009;
    g.add(cap);
    const mark = new THREE.Mesh(
      new THREE.BoxGeometry(0.0035, r * 0.82, 0.003),
      new THREE.MeshBasicMaterial({ color })
    );
    mark.position.z = 0.0115;
    mark.position.y = r * 0.34;
    g.add(mark);
    this.boxGroup.add(g);
    return g;
  }

  /** 小拨钮开关（lever 绕底部转一点）+ 一块不可见的拾取盒（鼠标点它就能扳） */
  _makeSwitch(x, y, key) {
    const g = new THREE.Group();
    g.position.set(x, y, FRONT + 0.008);
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.020, 0.008), this._metal(0x1a2228, 0.5));
    g.add(base);
    const lever = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.020, 0.008), this._metal(0x9aa8b3, 0.35));
    lever.position.z = 0.007;
    lever.position.y = 0.002;
    g.add(lever);
    this.boxGroup.add(g);

    this._addPickBox(x, y, 0.022, key);
    return { g, lever };
  }

  /**
   * 不可见拾取盒（colorWrite=false，完全不画）。
   * @param {number} x,y  箱体局部坐标
   * @param {number} half 半边长
   * @param {string} key  'auto' / 'fast' / 'meter' / 'range'
   * @param {boolean} angular 旋钮：按点击方向取档位，而不是简单切换
   */
  _addPickBox(x, y, half, key, angular = false) {
    const hit = new THREE.Mesh(
      new THREE.BoxGeometry(half * 2, half * 2, 0.022),
      new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })
    );
    hit.position.set(x, y, FRONT + 0.012);
    hit.userData.switchKey = key;
    hit.userData.angular = angular;
    hit.userData.pivot = { x, y };
    this.boxGroup.add(hit);
    this.switchHits.push({ key, hit });
    return hit;
  }

  _buildPanel() {
    const panelY = BOX.h / 2;
    const y = (wy) => wy - panelY;

    // ① 显示区：两个数码窗（中心 y=0.140）
    this.vDisp = this._makeDisplay(-0.150, y(0.140), 0.100, 0.036, 0xff7a5c);
    this.aDisp = this._makeDisplay(-0.030, y(0.140), 0.100, 0.036, 0x5cffb0);

    // ② 旋钮区（中心 y=0.082）：半径从 24 mm 缩到 18 mm、间距 60 mm，
    //    腾出的位置给「电压指示」四档旋钮，五个旋钮排成整齐的一排。
    this.knobUH = this._makeKnob(KNOB_X[0], y(0.082), KNOB_R);
    this.knobUG1K = this._makeKnob(KNOB_X[1], y(0.082), KNOB_R);
    this.knobUG2A = this._makeKnob(KNOB_X[2], y(0.082), KNOB_R);
    this.knobUG2K = this._makeKnob(KNOB_X[3], y(0.082), KNOB_R, 0xffd166);

    // 电压指示四档旋钮（紧挨 UG2K，标签围在四周）
    this.knobMeter = this._makeKnob(METER_KNOB.x, y(METER_KNOB.y), 0.017, 0x7fe3ff);
    this._addPickBox(METER_KNOB.x, y(METER_KNOB.y), 0.034, 'meter', true);

    // 量程旋钮（同一排最右）
    this.knobRange = this._makeKnob(0.163, y(0.082), 0.016, 0x9be8ff);
    this._addPickBox(0.163, y(0.082), 0.032, 'range', true);
    this._addPickBox(0.170, y(0.078), 0.038, 'range', true);

    // ③ 开关区（y=0.022）
    this.swAuto = this._makeSwitch(-0.168, y(0.030), 'auto');
    this.swFast = this._makeSwitch(-0.086, y(0.030), 'fast');

    // 电源指示灯
    const led = new THREE.Mesh(
      new THREE.CircleGeometry(0.0045, 16),
      new THREE.MeshBasicMaterial({ color: 0x53ffc4 })
    );
    led.position.set(0.213, y(0.140), FRONT + 0.006);
    this.boxGroup.add(led);
    this.powerLed = led;

    // 两个 Q9 输出端口（开关区右端，避开 UG2K 旋钮）
    for (const [px, lab] of [[0.146, 0], [0.196, 1]]) {
      const ring = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0075, 0.0075, 0.012, 16),
        this._metal(0xc9a227, 0.32)
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.set(px, y(0.030), FRONT + 0.008);
      this.boxGroup.add(ring);
      const pin = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0024, 0.0024, 0.016, 10),
        this._metal(0xdfe8ee, 0.25)
      );
      pin.rotation.x = Math.PI / 2;
      pin.position.set(px, y(0.030), FRONT + 0.012);
      this.boxGroup.add(pin);
      if (lab === 0) this.portX = new THREE.Vector3(px, y(0.030), FRONT + 0.012);
      else this.portY = new THREE.Vector3(px, y(0.030), FRONT + 0.012);
    }

    this._paintPanel();
  }

  // ═══════════════════════════════════════════ 氩管
  _buildTube() {
    const g = new THREE.Group();
    g.position.set(BOX.x - 0.13, BOX.h, -0.03);
    this.scene.add(g);
    this.tubeGroup = g;

    // 陶瓷管座
    const sock = new THREE.Mesh(
      new THREE.CylinderGeometry(0.028, 0.031, 0.020, 32),
      new THREE.MeshStandardMaterial({ color: 0x8c857a, roughness: 0.84, metalness: 0.05 })
    );
    sock.position.y = 0.011;
    sock.castShadow = true;
    sock.receiveShadow = true;
    g.add(sock);

    const collar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.028, 0.028, 0.012, 28),
      this._metal(0x8a97a3, 0.4)
    );
    collar.position.y = 0.030;
    g.add(collar);

    // 玻璃管：透明用 opacity（不用 transmission，否则会渲成灰白实心管）
    const glass = new THREE.Mesh(
      new THREE.CylinderGeometry(0.024, 0.024, 0.150, 32, 1, true),
      new THREE.MeshPhysicalMaterial({
        // ★ 白玻璃的 opacity 别给太大：0.18 的白色叠在暗背景上就是一层灰雾（像磨砂塑料）。
        //   真实玻璃靠的是"边缘高光 + 一点点透射"，主体几乎是空的。
        //   ★ 所以改用 clearcoat 提供那道竖直高光 —— 有高光才读得出"这是玻璃"。
        color: 0xcfe9f5, roughness: 0.04, metalness: 0,
        clearcoat: 1, clearcoatRoughness: 0.04,
        transparent: true, opacity: 0.07, side: THREE.DoubleSide,
        ior: 1.5, depthWrite: false,
      })
    );
    glass.position.y = 0.098;   // 底端坐在管座上
    g.add(glass);
    this.tubeGlass = glass;

    // 管顶封口
    // ★ 与筒身**共用同一个材质**：原来圆顶单独给了 opacity 0.10（筒身 0.07），
    //   加上球面 DoubleSide 要叠两层，结果圆顶比筒身暗一档，看着像扣了个烟色盖子。
    const cap = new THREE.Mesh(
      new THREE.SphereGeometry(0.024, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2),
      glass.material
    );
    cap.position.y = 0.173;   // ★ 正好接在筒身顶沿（原来 0.176，中间 3 mm 的缝把"盖沿环"衬了出来）
    g.add(cap);

    // 玻璃的上下口各压一道细环：给管壁一条清晰的轮廓线
    // ★ 只留**下口**：上口原来也压了一道，正好落在圆顶与筒身的接缝上，
    //   读起来像"盖子扣在筒上"（氩管特写里就是一圈金属沿）。上口靠圆顶自己的高光收边。
    const rimMat = new THREE.MeshBasicMaterial({
      color: 0xbfe4f5, transparent: true, opacity: 0.34, depthWrite: false,
    });
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.024, 0.0009, 6, 32), rimMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.026;
    g.add(rim);

    // 三只电极：阴极 K（丝）、栅极 G2（网）、板极 A（筒）
    const wireMat = this._metal(0xbfc8d0, 0.4);
    // ★ 阴极筒直接坐到管座上（原来只到 y=0.047，离座还有 11 mm，近看就是"悬在空中"）
    const k = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 0.044, 8), wireMat);
    k.position.y = 0.058;
    g.add(k);
    this.filament = k;

    // 栅极：两圈细环
    for (const yy of [0.086, 0.100]) {
      const r = new THREE.Mesh(
        new THREE.TorusGeometry(0.013, 0.0014, 6, 24),
        new THREE.MeshStandardMaterial({ color: 0xaeb9c2, roughness: 0.35, metalness: 0.85 })
      );
      r.rotation.x = Math.PI / 2;
      r.position.y = yy;
      g.add(r);
    }

    // 板极：一段开口圆筒
    // ★ 金属件别给高 metalness：场景没有环境贴图，metalness 0.7 会渲成一截近黑的铁筒，
    //   隔着玻璃看像把管子塞住了。低金属度 + 中灰才像拉丝不锈钢。
    const anode = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0165, 0.0165, 0.036, 24, 1, true),
      new THREE.MeshStandardMaterial({
        // 颜色再压一档：0xbccbd6 在暗场里被灯一照就白成塑料杯，看不见筒口
        color: 0xa3b0bc, roughness: 0.46, metalness: 0.42, side: THREE.DoubleSide,
      })
    );
    anode.position.y = 0.124;
    g.add(anode);

    // ★ 电极不能悬空：两根钼杆从管座一直吊到板极上沿（原来 K/G2/A 三件都"贴"在玻璃里，
    //   氩管特写一看就是浮着的）。杆走在板极外侧（r 0.0185 > 板极 0.0165），不挡筒口。
    const rodMat = this._metal(0x95a2ae, 0.44);
    for (const sx of [-0.0185, 0.0185]) {
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.0007, 0.0007, 0.120, 6), rodMat);
      rod.position.set(sx, 0.096, 0);
      g.add(rod);
      // 短横臂：杆 → 板极筒壁（0.0155~0.0195，正好把两侧接上）
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.0006, 0.0006, 0.0040, 6), rodMat);
      arm.rotation.z = Math.PI / 2;
      arm.position.set(Math.sign(sx) * 0.0175, 0.138, 0);
      g.add(arm);
    }

    // 栅极同样挂到左侧那根杆上（两小段横臂，0.013 环缘 ↔ 0.0185 杆）
    for (const yy of [0.086, 0.100]) {
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.0005, 0.0005, 0.0060, 6), rodMat);
      arm.rotation.z = Math.PI / 2;
      arm.position.set(-0.0158, yy, 0);
      g.add(arm);
    }

    // 灯丝辉光（浅色主题下不能是实心亮棒 → 标 __soft）
    const glowMat = new THREE.MeshBasicMaterial({
      color: 0xffb45c, transparent: true, opacity: 0.55,
      blending: theme.name === 'light' ? THREE.NormalBlending : THREE.AdditiveBlending,
      depthWrite: false,
    });
    glowMat.userData.__soft = true;
    const glow = new THREE.Mesh(new THREE.SphereGeometry(0.009, 16, 12), glowMat);
    glow.position.y = 0.062;
    g.add(glow);
    this.filamentGlow = glow;

    // 管壁上的阴极辉光（通电时管内有淡橙光柱）
    const colMat = new THREE.MeshBasicMaterial({
      color: 0xff9a4a, transparent: true, opacity: 0.10,
      blending: theme.name === 'light' ? THREE.NormalBlending : THREE.AdditiveBlending,
      depthWrite: false,
    });
    colMat.userData.__soft = true;
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.09, 16), colMat);
    col.position.y = 0.096;
    g.add(col);
    this.columnGlow = col;

    this._label('Ar', BOX.x - 0.13, BOX.h + 0.20, -0.03, 0.009, 0x9be8ff);
  }

  // ═══════════════════════════════════════════ 示波器
  _buildScope() {
    const g = new THREE.Group();
    g.position.set(SCOPE.x, SCOPE.h / 2, 0.02);
    g.rotation.y = -0.22;
    this.scene.add(g);
    this.scopeGroup = g;

    g.add(this._roundedBox(SCOPE.w, SCOPE.h, SCOPE.d, this._plastic(0x222a31)));

    // 屏幕（canvas 贴图）
    const cvs = document.createElement('canvas');
    cvs.width = 640; cvs.height = 480;
    this.scopeCvs = cvs;
    const tex = new THREE.CanvasTexture(cvs);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;

    const bezel = new THREE.Mesh(
      new THREE.BoxGeometry(0.245, 0.185, 0.006),
      this._metal(0x151c22, 0.55)
    );
    bezel.position.set(0, 0.026, SCOPE.d / 2 + 0.004);
    g.add(bezel);

    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.225, 0.165),
      new THREE.MeshBasicMaterial({ map: tex })
    );
    screen.position.set(0, 0.026, SCOPE.d / 2 + 0.0102);
    g.add(screen);
    this.scopeScreen = screen;

    // 屏幕下的旋钮
    for (const [px, r] of [[-0.075, 0.019], [-0.025, 0.019], [0.035, 0.015], [0.085, 0.015]]) {
      const knob = new THREE.Group();
      knob.position.set(px, -0.078, SCOPE.d / 2 + 0.012);
      const b = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.012, 20), this._metal(0x1b242a, 0.45));
      b.rotation.x = Math.PI / 2;
      knob.add(b);
      const mk = new THREE.Mesh(new THREE.BoxGeometry(0.0025, r * 0.9, 0.002), new THREE.MeshBasicMaterial({ color: 0xd8e2ea }));
      mk.position.z = 0.008;
      mk.position.y = r * 0.3;
      knob.add(mk);
      g.add(knob);
    }

    // 左侧两个输入插孔（接 Q9）
    this.scopeJacks = [];
    for (const lx of [-0.135, -0.098]) {
      const jack = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0075, 0.0075, 0.010, 14),
        this._metal(0xc9a227, 0.32)
      );
      jack.rotation.x = Math.PI / 2;
      jack.position.set(lx, -0.085, SCOPE.d / 2 + 0.006);
      g.add(jack);
      this.scopeJacks.push(new THREE.Vector3(lx, -0.085, SCOPE.d / 2 + 0.012));
    }

    // 底座
    for (const sx of [-1, 1]) {
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.016, 0.012, 12), this._plastic(0x11181d));
      foot.position.set(sx * 0.13, -SCOPE.h / 2 + 0.006, 0.08);
      g.add(foot);
    }

    this._paintScope();
  }

  /** 示波器屏幕：网格 + IA–UG2K 轨迹（X = UG2K/10，Y = IA 归一化） */
  _paintScope() {
    const c = this.scopeCvs.getContext('2d');
    const W = this.scopeCvs.width, H = this.scopeCvs.height;
    c.fillStyle = '#04120c';
    c.fillRect(0, 0, W, H);

    // 网格 10×8
    c.strokeStyle = 'rgba(80,220,150,0.14)';
    c.lineWidth = 1.5;
    for (let i = 1; i < 10; i++) {
      const x = (i / 10) * W;
      c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke();
    }
    for (let i = 1; i < 8; i++) {
      const y = (i / 8) * H;
      c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke();
    }
    c.strokeStyle = 'rgba(90,235,165,0.34)';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(0, H / 2); c.lineTo(W, H / 2);
    c.moveTo(W / 2, 0); c.lineTo(W / 2, H);
    c.stroke();

    const tr = this.state.trace || [];
    if (tr.length > 2) {
      const Uspan = Math.max(10, (this.state.scopeSpan || INSTR.Umax) / 10);  // X 轴 1 格 = 10 V
      const imax = Math.max(...tr.map((p) => p.I), 1e-9) * 1.18;
      const path = new Path2D();
      tr.forEach((p, i) => {
        const x = Math.min(1, (p.U / 10) / Uspan) * (W - 6) + 3;
        const y = H - 8 - (p.I / imax) * (H - 20);
        if (i === 0) path.moveTo(x, y); else path.lineTo(x, y);
      });
      // 荧光：宽而淡 → 窄而亮，三层描边。★ 不用 shadowBlur：850 点的长路径每帧投影
      // 既慢又会把细部糊成一团（浅色主题下更明显）。
      c.lineJoin = 'round';
      c.lineCap = 'round';
      c.strokeStyle = 'rgba(92,255,176,0.10)';
      c.lineWidth = 9;
      c.stroke(path);
      c.strokeStyle = 'rgba(92,255,176,0.30)';
      c.lineWidth = 5;
      c.stroke(path);
      c.strokeStyle = '#8dffc6';
      c.lineWidth = 2.4;
      c.stroke(path);

      // ★ 扫描亮点：模拟"电子束打到荧光屏上"那一处亮斑。
      //   这也是「快 / 慢」拨钮唯一看得见的后果（原来的拨钮只翻了下 3D 拉杆，
      //   屏幕上一点变化都没有，等于假控件）。慢扫 ≈ 6 s 跑完一遍，快扫 ≈ 2 s。
      if (this.state.on) {
        const idx = Math.min(tr.length - 1, Math.round((this.scanPos || 0) * (tr.length - 1)));
        const q = tr[idx];
        const sx = Math.min(1, (q.U / 10) / Uspan) * (W - 6) + 3;
        const sy = H - 8 - (q.I / imax) * (H - 20);
        c.beginPath(); c.arc(sx, sy, 8, 0, Math.PI * 2);
        c.fillStyle = 'rgba(170,255,214,0.16)'; c.fill();
        c.beginPath(); c.arc(sx, sy, 3.4, 0, Math.PI * 2);
        c.fillStyle = '#eafff4'; c.fill();
      }
    }

    // 角落标注（画在屏幕里，别在 DOM 上再叠一遍）
    c.fillStyle = 'rgba(150,240,190,0.7)';
    c.font = '600 22px ui-monospace, Consolas, monospace';
    c.textAlign = 'left';
    c.fillText('Y: IA', 12, 28);
    c.textAlign = 'right';
    c.fillText('X: UG2K/10', W - 12, H - 14);

    if (this.scopeScreen) this.scopeScreen.material.map.needsUpdate = true;
  }

  /** 面板拨钮的点击拾取：拖轨道不算，位移 > 6 px 就放弃 */
  _bindPick() {
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    let dx = 0; let dy = 0; let armed = false;

    const hitAt = (e) => {
      const r = this.canvas.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, this.camera);
      const hits = ray.intersectObjects(this.switchHits.map((s) => s.hit), false);
      return hits.length ? hits[0] : null;
    };

    /** 旋钮：把点击点换算成"刻线角"，再取最近的档位（0~3） */
    const detentAt = (h) => {
      const p = this.boxGroup.worldToLocal(h.point.clone());
      const { x: cx, y: cy } = h.object.userData.pivot;
      const deg = (Math.atan2(-(p.x - cx), p.y - cy) * 180) / Math.PI;
      return Math.min(3, Math.max(0, Math.round((135 - deg) / 90)));
    };

    this.canvas.addEventListener('pointerdown', (e) => {
      dx = e.clientX; dy = e.clientY; armed = true;
    });
    this.canvas.addEventListener('pointerup', (e) => {
      if (!armed) return;
      armed = false;
      if (Math.hypot(e.clientX - dx, e.clientY - dy) > 6) return;
      const h = hitAt(e);
      if (!h) return;
      const key = h.object.userData.switchKey;
      this.onSwitch?.(key, h.object.userData.angular ? detentAt(h) : null);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.onSwitch) return;
      this.canvas.style.cursor = hitAt(e) ? 'pointer' : '';
    });
  }

  // ═══════════════════════════════════════════ Q9 电缆
  _buildCables() {
    const mat = new THREE.MeshStandardMaterial({ color: 0x141a1f, roughness: 0.72, metalness: 0.15 });
    this.scopeGroup.updateMatrixWorld(true);

    const mk = (fromBoxLocal, toScopeLocal, bow) => {
      const a = fromBoxLocal.clone().add(new THREE.Vector3(BOX.x, BOX.h / 2, 0));
      const b = this.scopeGroup.localToWorld(toScopeLocal.clone());
      // ★ 控制点往下压、只往前带一点点：原来 +0.03/+0.055 的 y 加 0.10 的 z，
      //   电缆会从面板前面拱起一大圈，把面板右下角挡掉。现在贴着台面走。
      const m1 = a.clone().lerp(b, 0.30).add(new THREE.Vector3(0.006, -0.012, 0.028 + bow));
      const m2 = a.clone().lerp(b, 0.70).add(new THREE.Vector3(0.0, -0.006, 0.020 + bow));
      const curve = new THREE.CatmullRomCurve3([a, m1, m2, b]);
      const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 56, 0.0055, 8, false), mat);
      mesh.castShadow = true;
      this.scene.add(mesh);
      return mesh;
    };

    this.cableX = mk(this.portX, this.scopeJacks[0], 0.02);
    this.cableY = mk(this.portY, this.scopeJacks[1], 0);
  }

  // ═══════════════════════════════════════════ 状态
  update(s) {
    const st = this.state;
    Object.assign(st, s);
    if (s.trace) st.trace = s.trace;

    // 数码窗：电压表按"电压指示切换"显示，电流表按量程换算
    const voltMap = { UH: st.UH, UG1K: st.UG1K, UG2A: st.UG2A, UG2K: st.U };
    const v = voltMap[st.meter] ?? st.U;
    const vTxt = st.on ? v.toFixed(1) : ' --.-';
    const vSmall = st.meter === 'UG2K' ? 'UG2K' : st.meter;
    this._drawDisplay(this.vDisp, vTxt, vSmall);

    const read = (st.I / st.range) * 100;
    const over = read > INSTR.meterFull;
    const aTxt = !st.on ? ' --.-'
      : over ? '1.‥‥'
        : read.toFixed(1);
    this._drawDisplay(this.aDisp, aTxt, rangeText(st.range));

    // 旋钮角度：UH 3~6.3 → −135°~+135°；UG1K 1.3~5；UG2A 1.3~15；UG2K 0~100
    const ang = (val, lo, hi) => ((-135 + 270 * Math.min(1, Math.max(0, (val - lo) / (hi - lo)))) * D2R);
    this.knobUH.rotation.z = ang(st.UH, INSTR.UHmin, INSTR.UHmax);
    this.knobUG1K.rotation.z = ang(st.UG1K, 1.3, 5);
    this.knobUG2A.rotation.z = ang(st.UG2A, INSTR.UG2Amin, INSTR.UG2Amax);
    this.knobUG2K.rotation.z = ang(st.U, 0, INSTR.Umax);
    const ri = Math.max(0, INSTR.ranges.indexOf(st.range));
    this.knobRange.rotation.z = (135 - ri * 90) * D2R;

    // 拨钮
    this.swAuto.lever.rotation.x = st.auto ? -0.32 : 0.32;
    this.swFast.lever.rotation.x = st.fast ? -0.32 : 0.32;
    // 电压指示四档旋钮：UH 在最左（−135°），顺时针 UG1K → UG2A → UG2K
    const mi = Math.max(0, METER_KEYS.indexOf(st.meter));
    this.knobMeter.rotation.z = (135 - mi * 90) * D2R;

    // 电源与灯丝
    const on = !!st.on;
    this.powerLed.material.color.setHex(on ? 0x53ffc4 : 0x2a3a44);
    const warm = on ? Math.min(1, Math.max(0, st.warm ?? 1)) : 0;
    this._glowBase = 0.08 + 0.55 * warm;
    this.filamentGlow.material.opacity = this._glowBase;
    this.columnGlow.material.opacity = 0.02 + 0.12 * warm;
    this.filamentGlow.visible = on;
    this.columnGlow.visible = on;
    this.tubeGlass.material.opacity = on ? 0.07 : 0.05;

    this._paintScope();
  }

  setTrace(trace, span) {
    this.state.trace = trace;
    this.state.scopeSpan = span;
    this._paintScope();
  }

  // ═══════════════════════════════════════════ 视角
  setView(name) {
    const V = {
      iso: { p: [0.60, 0.62, 1.02], t: [0.0, 0.13, 0] },
      // 面板：0.63 m —— 面板宽 0.46，再近就会左右被切（画幅宽高比 1.19）
      panel: { p: [BOX.x, 0.155, 0.78], t: [BOX.x, 0.105, 0.15] },
      // 氩管：退到 0.57 m，整支管 + 管座都在框内（原来贴太近，管顶被切）
      tube: { p: [BOX.x - 0.06, 0.40, 0.52], t: [BOX.x - 0.13, 0.27, -0.03] },
      scope: { p: [SCOPE.x - 0.14, 0.31, 0.72], t: [SCOPE.x, 0.146, 0.16] },
    }[name];
    if (!V) return;
    this.camAnim = {
      from: this.camera.position.clone(),
      to: new THREE.Vector3(...V.p),
      tFrom: this.controls.target.clone(),
      tTo: new THREE.Vector3(...V.t),
      f: 0, dur: 42,
    };
  }

  resize() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  animate = () => {
    if (this.disposed) return;
    this._raf = requestAnimationFrame(this.animate);
    this.time += 1 / 60;

    if (this.camAnim) {
      const a = this.camAnim;
      a.f += 1;
      const k = Math.min(1, a.f / a.dur);
      const e = 1 - Math.pow(1 - k, 3);
      this.camera.position.lerpVectors(a.from, a.to, e);
      this.controls.target.lerpVectors(a.tFrom, a.tTo, e);
      if (k >= 1) this.camAnim = null;
    }

    // 扫描亮点：按「快 / 慢」推进（0.005/帧 ≈ 6 s 一圈，0.017/帧 ≈ 2 s 一圈）。
    // 贴图 640×480，每 3 帧重绘一次（≈20 fps）就够了，不必每帧上传。
    if (this.state.on && this.state.trace && this.state.trace.length > 2) {
      this.scanPos = ((this.scanPos || 0) + (this.state.fast ? 0.017 : 0.005)) % 1;
      this._scanTick = (this._scanTick || 0) + 1;
      if (this._scanTick % 3 === 0) this._paintScope();
    }

    // 灯丝微微呼吸（只是让"通电"看得出来，不影响读数）
    if (this.filamentGlow && this.state.on) {
      const t = Math.sin(this.time * 3.1);
      this.filamentGlow.material.opacity = (this._glowBase || 0.5) * (0.97 + 0.03 * t);
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this._raf);
    this.controls.dispose();
    this.renderer.dispose();
  }
}
