/**
 * 密立根油滴实验（MOD-9G）—— 三维装置
 *
 *   台面从左到右：
 *     **油滴盒**：三只调平螺丝 + 圆底盘 + 下极板 / 胶木圆环（5 mm 间隔）/ 上极板
 *                + 半透明防风罩 + 顶上的油雾室（带喷雾口与油雾孔开关）
 *     **测量显微镜**：水平镜筒从 +z 方向对准极板间隙，镜筒上有调焦手轮，尾部是 CCD
 *     **控制面板**：电源按钮、平衡/提升/下降三档 + 指示灯、计时/暂停、复位、
 *                  平衡电压旋钮、两块数码窗（电压 V / 时间 s）
 *     **喷雾器**：躺在台面前方
 *   极板间隙里能看见几颗发光的油滴，竖直地上下走 —— 与监视器里的分划板同步。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { INSTR, DROPS, clamp } from '../core/millikan.js';
import { theme } from '../ui/theme.js';

const D2R = Math.PI / 180;
const BOX = { x: -0.27, r: 0.046 };        // 油滴盒中心
const GAP = { y0: 0.0235, y1: 0.0285 };    // 极板间隙（d = 5 mm）
const PANEL = { x: 0.15, z: 0.02, w: 0.30, h: 0.10, d: 0.14 };

export class MillikanBench {
  constructor(canvas) {
    this.canvas = canvas;
    this.disposed = false;
    this.time = 0;
    this.onPower = null;
    this.state = {
      on: false, mode: 'balance', Vset: 0, V: 0,
      tShow: 0, lit: true, drops: [],
    };

    this._initRenderer();
    this._initScene();
    this._buildTable();
    this._buildBox();
    this._buildMicroscope();
    this._buildPanel();
    this._buildSpray();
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
    this.renderer.toneMappingExposure = 1.10;
  }

  _initScene() {
    const w = this.canvas.clientWidth || 900;
    const h = this.canvas.clientHeight || 620;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(36, w / h, 0.004, 40);
    this.camera.position.set(0.54, 0.42, 0.90);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 0.10;
    this.controls.maxDistance = 4;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(0.0, 0.055, 0.0);

    const S = theme.scene;
    this.hemi = new THREE.HemisphereLight(0xbfd8e8, 0x101820, S.hemi);
    this.scene.add(this.hemi);

    this.keyLight = new THREE.DirectionalLight(0xffffff, S.key);
    this.keyLight.position.set(0.9, 1.6, 1.1);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 0.2;
    this.keyLight.shadow.camera.far = 4;
    const d = 0.75;
    Object.assign(this.keyLight.shadow.camera, { left: -d, right: d, top: d, bottom: -d });
    this.keyLight.shadow.bias = -0.0012;
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(0x7fd8ff, S.rim);
    this.rimLight.position.set(-1.1, 0.8, -0.9);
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
    this._paintFace();
    this._paintScreens();
    if (this._labels) for (const rec of this._labels) this._paintLabel(rec);
  }

  // ═══════════════════════════════════════════ 材质小工具
  _metal(color = 0x39434c, rough = 0.5) {
    return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.72 });
  }
  _plastic(color = 0x232c33, rough = 0.72) {
    return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.18 });
  }
  _cyl(r, len, mat, axis = 'y', seg = 28) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, seg), mat);
    if (axis === 'x') m.rotation.z = Math.PI / 2;
    else if (axis === 'z') m.rotation.x = Math.PI / 2;
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  }
  _box(w, h, d, mat) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  }

  /** 3D 文字标签（canvas 贴图，颜色随主题重画） */
  _label(text, x, y, z, capH = 0.008, color = 0xcfe0ea) {
    const F = 40, H = 64;
    const probe = document.createElement('canvas').getContext('2d');
    probe.font = `700 ${F}px ui-sans-serif, system-ui, "Microsoft YaHei", sans-serif`;
    const tw = Math.ceil(probe.measureText(text).width) + 28;
    const cv = document.createElement('canvas');
    cv.width = Math.max(64, tw); cv.height = H;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
    const k = capH * (H / F);
    sp.scale.set(k * (cv.width / F), k, 1);
    sp.position.set(x, y, z);
    this.scene.add(sp);
    (this._labels || (this._labels = [])).push({ sp, text, capH, color, F });
    this._paintLabel(this._labels[this._labels.length - 1]);
    return sp;
  }
  _paintLabel(rec) {
    const cv = rec.sp.material.map.image;
    const c = cv.getContext('2d');
    const col = new THREE.Color(rec.color);
    if (theme.name === 'light') col.lerp(new THREE.Color(0x0b2230), 0.80);
    c.clearRect(0, 0, cv.width, cv.height);
    c.font = `700 ${rec.F}px ui-sans-serif, system-ui, "Microsoft YaHei", sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = '#' + col.getHexString();
    c.fillText(rec.text, cv.width / 2, 34);
    rec.sp.material.map.needsUpdate = true;
  }

  _buildTable() {
    const top = new THREE.Mesh(
      new THREE.BoxGeometry(1.06, 0.03, 0.62),
      new THREE.MeshStandardMaterial({ color: theme.scene.table, roughness: 0.88, metalness: 0.06 })
    );
    this.tableMat = top.material;
    top.position.y = -0.015;
    top.receiveShadow = true;
    this.scene.add(top);
    const skirt = new THREE.Mesh(
      new THREE.BoxGeometry(1.06, 0.02, 0.62),
      new THREE.MeshStandardMaterial({ color: 0x10171d, roughness: 0.9 })
    );
    skirt.position.y = -0.04;
    this.scene.add(skirt);
  }

  // ═══════════════════════════════════════════ 油滴盒
  _buildBox() {
    const g = new THREE.Group();
    g.position.set(BOX.x, 0, 0);
    this.scene.add(g);
    this.boxGroup = g;

    const metal = this._metal(0x596672, 0.42);
    const dark = this._metal(0x2b333a, 0.55);

    // 三只调平螺丝（底盘下面）
    for (let i = 0; i < 3; i++) {
      const a = (i * 120 + 30) * D2R;
      const foot = this._cyl(0.0055, 0.010, this._metal(0x9aa7b2, 0.35), 'y', 16);
      foot.position.set(Math.cos(a) * 0.062, 0.005, Math.sin(a) * 0.062);
      g.add(foot);
      const knob = this._cyl(0.0051, 0.004, this._plastic(0x1d262d, 0.6), 'y', 16);
      knob.position.set(Math.cos(a) * 0.062, 0.0025, Math.sin(a) * 0.062);
      g.add(knob);
    }

    // 圆底盘
    const base = this._cyl(0.085, 0.012, dark, 'y', 48);
    base.position.y = 0.016;
    g.add(base);
    const baseRim = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.0018, 8, 48), this._metal(0x7f8c98, 0.4));
    baseRim.rotation.x = Math.PI / 2;
    baseRim.position.y = 0.0222;
    g.add(baseRim);

    // 下极板（φ60）+ 胶木圆环 + 上极板
    const lower = this._cyl(0.030, 0.0045, metal, 'y', 48);
    lower.position.y = GAP.y0 - 0.00225;
    g.add(lower);

    const ringMat = this._plastic(0x241a12, 0.8);
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.0305, 0.0305, 0.0042, 48, 1, true), ringMat);
    ring.position.y = (GAP.y0 + GAP.y1) / 2;
    ring.material.side = THREE.DoubleSide;
    g.add(ring);
    // 观察孔：环上对着 +z 开一个方孔（显微镜从这里看进去）
    const holeFrame = this._box(0.012, 0.0044, 0.004, this._metal(0x8d9aa5, 0.35));
    holeFrame.position.set(0, (GAP.y0 + GAP.y1) / 2, 0.0305);
    g.add(holeFrame);

    // ★ 上极板做成半透明：真实仪器是不透光的金属板，但那样从外面根本看不见间隙里的油滴，
    //   所以这里给 32 % 的不透明度（和光电管暗盒"透视"是同一个处理）。
    const upperMat = this._metal(0x8fa0ad, 0.35);
    upperMat.transparent = true;
    upperMat.opacity = 0.32;
    upperMat.depthWrite = false;
    const upper = this._cyl(0.030, 0.0045, upperMat, 'y', 48);
    upper.position.y = GAP.y1 + 0.00225;
    upper.renderOrder = 2;
    g.add(upper);
    this.upperMat = upperMat;
    // 上极板中心的小孔（油雾从这里落进去）
    const bore = new THREE.Mesh(new THREE.CylinderGeometry(0.0016, 0.0016, 0.006, 16, 1, true), dark);
    bore.position.y = GAP.y1 + 0.002;
    g.add(bore);

    // 防风罩（半透明圆筒）
    const shieldMat = new THREE.MeshPhysicalMaterial({
      color: 0x86b4cc, roughness: 0.22, metalness: 0,
      transparent: true, opacity: 0.11, side: THREE.DoubleSide, depthWrite: false,
    });
    this.shieldMat = shieldMat;
    const shield = new THREE.Mesh(new THREE.CylinderGeometry(0.043, 0.043, 0.072, 44, 1, true), shieldMat);
    shield.position.y = 0.022 + 0.036;
    g.add(shield);
    // 上下两道细环：透明筒没有轮廓会"看不见"，油雾室就像悬空
    for (const yy of [0.0225, 0.0935]) {
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.043, 0.0016, 8, 44), this._metal(0x9fb0bd, 0.35));
      rim.rotation.x = Math.PI / 2;
      rim.position.y = yy;
      g.add(rim);
    }
    // 防风罩不封顶（油雾室盖在上面），否则从上往下看不到极板间隙

    // 油雾室（顶部小圆盒）
    const chamber = this._cyl(0.026, 0.020, this._metal(0x4b5865, 0.45), 'y', 40);
    chamber.position.y = 0.096;
    g.add(chamber);
    const chamberCap = this._cyl(0.026, 0.004, this._metal(0x8d9aa5, 0.35), 'y', 40);
    chamberCap.position.y = 0.108;
    g.add(chamberCap);
    // 喷雾口（侧向小管，接喷雾器）
    const inlet = this._cyl(0.0035, 0.020, this._metal(0xa8b4be, 0.32), 'z', 18);
    inlet.position.set(0, 0.094, 0.032);
    g.add(inlet);
    // 油雾孔开关（小拨片）
    const shutter = this._box(0.010, 0.003, 0.014, this._plastic(0x1d262d, 0.6));
    shutter.position.set(0.020, 0.104, 0.010);
    g.add(shutter);
    this.shutter = shutter;

    // 照明：从左侧斜照极板间隙的一盏小灯
    const lampBody = this._cyl(0.006, 0.014, this._metal(0x3b464f, 0.5), 'x', 20);
    lampBody.position.set(-0.062, 0.030, 0.012);
    g.add(lampBody);
    this.lampMat = new THREE.MeshStandardMaterial({
      color: 0xfff0c8, emissive: 0xffcf70, emissiveIntensity: 0.0, roughness: 0.4,
    });
    const lampFace = new THREE.Mesh(new THREE.CircleGeometry(0.0055, 20), this.lampMat);
    lampFace.rotation.y = Math.PI / 2;
    lampFace.position.set(-0.0545, 0.030, 0.012);
    g.add(lampFace);

    // 极板间隙里的油滴（3D 小球，位置由 setDrops 更新）
    this.dropMeshes = [];
    for (let i = 0; i < DROPS.length + 4; i++) {
      const m = new THREE.Mesh(
        new THREE.SphereGeometry(0.00055, 10, 8),
        new THREE.MeshBasicMaterial({ color: 0xfff3c4, transparent: true, opacity: 0.95 })
      );
      m.visible = false;
      m.renderOrder = 4;
      g.add(m);
      this.dropMeshes.push(m);
    }

    this._label('油滴盒', BOX.x + 0.010, 0.128, 0.010, 0.0058, 0x8fb4c8);
    this._label('极板 d = 5.00 mm', BOX.x - 0.030, 0.012, 0.062, 0.0044, 0x8fb4c8);
  }

  // ═══════════════════════════════════════════ 测量显微镜
  _buildMicroscope() {
    const g = new THREE.Group();
    g.position.set(BOX.x, 0, 0);
    this.scene.add(g);
    this.scopeGroup = g;

    const bodyMat = this._metal(0x64717d, 0.4);
    // 镜筒：从 +z 方向对准极板间隙
    const tube = this._cyl(0.0165, 0.135, bodyMat, 'z', 32);
    tube.position.set(0, 0.029, 0.108);
    g.add(tube);
    // 物镜（朝 -z 的一端）
    const obj = this._cyl(0.0135, 0.020, this._metal(0x2b333a, 0.5), 'z', 28);
    obj.position.set(0, 0.029, 0.038);
    g.add(obj);
    const objRing = new THREE.Mesh(new THREE.TorusGeometry(0.0135, 0.0016, 8, 28), this._metal(0x9aa7b2, 0.3));
    objRing.position.set(0, 0.029, 0.047);
    g.add(objRing);
    // 调焦手轮（镜筒上方两个）
    for (const dz of [-0.016, 0.016]) {
      const wheel = this._cyl(0.010, 0.006, this._plastic(0x1d262d, 0.55), 'y', 24);
      wheel.position.set(0, 0.047, 0.108 + dz);
      g.add(wheel);
      for (let i = 0; i < 12; i++) {
        const a = i * 30 * D2R;
        const rib = this._box(0.0012, 0.0012, 0.004, this._plastic(0x39434c, 0.6));
        rib.position.set(Math.cos(a) * 0.0095, 0.0505, 0.108 + dz + Math.sin(a) * 0.0095);
        rib.rotation.y = -a;
        g.add(rib);
      }
    }
    // CCD 相机（尾部小盒 + 视频线）
    const ccd = this._box(0.036, 0.036, 0.044, this._metal(0x39434c, 0.5));
    ccd.position.set(0, 0.029, 0.196);
    g.add(ccd);
    const lens = this._cyl(0.009, 0.010, this._plastic(0x11181e, 0.4), 'z', 22);
    lens.position.set(0, 0.029, 0.222);
    g.add(lens);
    // 支架
    const post = this._cyl(0.0075, 0.048, this._metal(0x4b5865, 0.45), 'y', 20);
    post.position.set(0, 0.012, 0.150);
    g.add(post);
    const saddle = this._box(0.034, 0.012, 0.026, this._metal(0x39434c, 0.5));
    saddle.position.set(0, 0.008, 0.150);
    g.add(saddle);

    this._label('测量显微镜', BOX.x + 0.062, 0.014, 0.170, 0.0052, 0x8fb4c8);

    // 照明灯的光锥（照进极板间隙）
    this.beamMat = new THREE.MeshBasicMaterial({
      color: 0xffe9b0, transparent: true, opacity: 0.0,
      blending: theme.name === 'light' ? THREE.NormalBlending : THREE.AdditiveBlending,
      depthWrite: false, side: THREE.DoubleSide,
    });
    const beam = new THREE.Mesh(new THREE.ConeGeometry(0.020, 0.055, 20, 1, true), this.beamMat);
    beam.rotation.z = -70 * D2R;
    beam.position.set(-0.062 + 0.026, 0.030, 0.012);
    this.scene.add(beam);
    this.beam = beam;
  }

  // ═══════════════════════════════════════════ 控制面板
  _buildPanel() {
    const g = new THREE.Group();
    g.position.set(PANEL.x, 0, PANEL.z);
    this.scene.add(g);
    this.panelGroup = g;

    const W = PANEL.w, H = PANEL.h, D = PANEL.d;
    const shell = this._box(W, H, D, this._metal(0x46525d, 0.5));
    shell.position.y = H / 2 + 0.006;
    g.add(shell);
    // 前面板：一块贴了丝印的面板（按钮名称直接印在上面，比 3D 文字干净）
    const front = D / 2 + 0.001;
    this.frontZ = front;
    const faceCv = document.createElement('canvas');
    faceCv.width = 640; faceCv.height = 200;
    const faceTex = new THREE.CanvasTexture(faceCv);
    faceTex.colorSpace = THREE.SRGBColorSpace;
    this.face = { cv: faceCv, tex: faceTex };
    const face = new THREE.Mesh(
      new THREE.PlaneGeometry(W - 0.006, H - 0.006),
      new THREE.MeshStandardMaterial({ map: faceTex, roughness: 0.72, metalness: 0.15 })
    );
    face.position.set(0, H / 2 + 0.006, front + 0.001);
    g.add(face);

    const ly = (y) => y;                       // 面板上的 y 就是世界高度（台面以上）

    // ── 电源按钮
    const swWell = this._cyl(0.0110, 0.006, this._plastic(0x0b1015, 0.9), 'z', 28);
    swWell.position.set(-0.126, 0.032, front + 0.002);
    g.add(swWell);
    this.swMat = new THREE.MeshStandardMaterial({ color: 0x333c44, roughness: 0.42, metalness: 0.3 });
    this.swBtn = this._cyl(0.0086, 0.010, this.swMat, 'z', 28);
    this.swBtn.position.set(-0.126, 0.032, front + 0.006);
    g.add(this.swBtn);
    const swRing = new THREE.Mesh(new THREE.TorusGeometry(0.0104, 0.0016, 8, 28), this._metal(0x6f7c87, 0.4));
    swRing.position.set(-0.126, 0.032, front + 0.0092);
    g.add(swRing);

    const swPick = new THREE.Mesh(
      new THREE.CylinderGeometry(0.014, 0.014, 0.016, 16),
      new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })
    );
    swPick.rotation.x = Math.PI / 2;
    swPick.position.set(-0.126, 0.032, front + 0.006);
    swPick.userData.pick = 'power';
    g.add(swPick);
    this.picks = [swPick];

    // ── 三档功能按钮 + 指示灯
    const defs = [
      { id: 'up', x: -0.066 },
      { id: 'balance', x: -0.016 },
      { id: 'down', x: 0.034 },
    ];
    this.modeLeds = [];
    for (const b of defs) {
      const btn = this._cyl(0.0084, 0.008, this._plastic(0x44515d, 0.45), 'z', 24);
      btn.position.set(b.x, 0.032, front + 0.003);
      g.add(btn);
      const ledMat = new THREE.MeshStandardMaterial({ color: 0x141d24, roughness: 0.3, metalness: 0.2 });
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.0032, 12, 10), ledMat);
      led.position.set(b.x, 0.052, front + 0.003);
      g.add(led);
      this.modeLeds.push(ledMat);
    }

    // ── 计时 / 复位
    for (const dx of [0.096, 0.128]) {
      const btn = this._cyl(0.0072, 0.008, this._plastic(0x44515d, 0.45), 'z', 24);
      btn.position.set(dx, 0.032, front + 0.003);
      g.add(btn);
    }

    // ── 平衡电压旋钮
    const knobBase = this._cyl(0.0190, 0.006, this._plastic(0x1b242c, 0.6), 'z', 36);
    knobBase.position.set(0.086, 0.080, front + 0.002);
    g.add(knobBase);
    const knob = this._cyl(0.0155, 0.014, this._metal(0xa8b4be, 0.35), 'z', 40);
    knob.position.set(0.086, 0.080, front + 0.010);
    g.add(knob);
    this.knobGroup = new THREE.Group();
    this.knobGroup.position.set(0.086, 0.080, front + 0.017);
    g.add(this.knobGroup);
    const mark = this._box(0.0016, 0.012, 0.0016, this._plastic(0x0b1015, 0.8));
    mark.position.set(0, 0.0085, 0);
    this.knobGroup.add(mark);
    // 旋钮刻度圈
    for (let i = 0; i <= 10; i++) {
      const a = (-150 + i * 30) * D2R;
      const tick = this._box(0.0012, 0.0035, 0.0012, this._plastic(0x8b98a4, 0.6));
      tick.position.set(0.086 + Math.sin(a) * 0.0205, 0.080 + Math.cos(a) * 0.0205, front + 0.003);
      g.add(tick);
    }

    // ── 两块数码窗
    this.dispV = this._makeScreen(-0.100, 0.080, front + 0.004, 0.058, 0.030);
    this.dispT = this._makeScreen(-0.032, 0.080, front + 0.004, 0.058, 0.030);

    this._paintFace();
    this._label('密立根油滴仪 MOD-9G', PANEL.x, 0.128, PANEL.z + 0.02, 0.0052, 0xa8c6d8);
  }

  /** 面板丝印：按钮名称、品牌、屏幕边框 */
  _paintFace() {
    if (!this.face) return;
    const { cv, tex } = this.face;
    const c = cv.getContext('2d');
    const W = cv.width, H = cv.height;
    const light = theme.name === 'light';
    // 底板
    const grd = c.createLinearGradient(0, 0, 0, H);
    grd.addColorStop(0, light ? '#dfe7ee' : '#39454f');
    grd.addColorStop(1, light ? '#c9d4dd' : '#2c363f');
    c.fillStyle = grd;
    c.fillRect(0, 0, W, H);
    c.strokeStyle = light ? 'rgba(30,60,80,0.25)' : 'rgba(180,210,230,0.16)';
    c.lineWidth = 3;
    c.strokeRect(4, 4, W - 8, H - 8);

    // 面板局部坐标 → 贴图坐标（面片宽 W-0.006、高 H-0.006，覆盖 0.006~0.106）
    const PW = PANEL.w - 0.006, PH = PANEL.h - 0.006;
    const ux = (x) => (x + PW / 2) / PW * W;
    const uy = (y) => (1 - (y - 0.003) / PH) * H;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const label = (txt, x, y, size = 17, col = light ? '#2b4a5e' : '#c3d6e2') => {
      c.font = `600 ${size}px ui-sans-serif, system-ui, "Microsoft YaHei", sans-serif`;
      c.fillStyle = col;
      c.fillText(txt, ux(x), uy(y));
    };

    label('电源', -0.126, 0.015);
    label('提升', -0.066, 0.015);
    label('平衡', -0.016, 0.015);
    label('下降', 0.034, 0.015);
    label('计时/暂停', 0.096, 0.015, 15);
    label('复位', 0.128, 0.015, 15);
    label('U / V', -0.100, 0.060, 15);
    label('t / s', -0.032, 0.060, 15);
    label('平衡电压', 0.086, 0.052, 15);

    tex.needsUpdate = true;
  }


  _makeScreen(x, y, z, w, h) {
    const cv = document.createElement('canvas');
    cv.width = 320; cv.height = 160;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true });
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    plane.position.set(x, y, z);
    this.panelGroup.add(plane);
    const frame = this._box(w + 0.006, h + 0.006, 0.003, this._plastic(0x0b1015, 0.9));
    frame.position.set(x, y, z - 0.0025);
    this.panelGroup.add(frame);
    return { cv, tex, mat, plane };
  }

  _paintScreens() {
    const draw = (scr, text, unit, on) => {
      if (!scr) return;
      const c = scr.cv.getContext('2d');
      const W = scr.cv.width, H = scr.cv.height;
      c.fillStyle = '#08131a';
      c.fillRect(0, 0, W, H);
      c.strokeStyle = 'rgba(90,200,220,0.35)';
      c.lineWidth = 3;
      c.strokeRect(2, 2, W - 4, H - 4);
      c.font = '700 86px ui-monospace, Consolas, monospace';
      c.textAlign = 'right';
      c.textBaseline = 'middle';
      c.fillStyle = on ? '#7ff0d8' : '#123b3d';
      c.fillText(text, W - 62, H / 2 - 4);
      c.font = '700 34px ui-sans-serif, system-ui, sans-serif';
      c.textAlign = 'left';
      c.fillStyle = on ? '#4fd8c0' : '#123b3d';
      c.fillText(unit, W - 56, H / 2 + 2);
      scr.tex.needsUpdate = true;
    };
    const st = this.state;
    draw(this.dispV, Math.round(st.V).toString().padStart(3, ' '), 'V', st.on);
    draw(this.dispT, (st.tShow || 0).toFixed(2), 's', st.on);
  }

  // ═══════════════════════════════════════════ 喷雾器
  _buildSpray() {
    const g = new THREE.Group();
    // 横躺在台面上：瓶身沿 x，喷嘴朝 -x（对着油滴盒），尾部是红色橡皮球
    g.position.set(0.395, 0.016, 0.150);
    g.rotation.z = Math.PI / 2;
    this.scene.add(g);
    const body = this._cyl(0.0155, 0.090, this._plastic(0x2b333a, 0.55), 'y', 28);
    g.add(body);
    const neck = this._cyl(0.0075, 0.022, this._metal(0xa8b4be, 0.35), 'y', 20);
    neck.position.y = 0.054;
    g.add(neck);
    const nozzle = this._cyl(0.0032, 0.014, this._metal(0xc2ccd4, 0.3), 'y', 14);
    nozzle.position.y = 0.070;
    g.add(nozzle);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.020, 20, 14), this._plastic(0x8d2b22, 0.5));
    bulb.position.y = -0.058;
    bulb.scale.set(1, 1.15, 1);
    g.add(bulb);
    this.sprayGroup = g;
    this._label('喷雾器', 0.395, 0.014, 0.196, 0.0046, 0x8fb4c8);
  }

  // ═══════════════════════════════════════════ 状态更新
  update(s = {}) {
    Object.assign(this.state, s);
    const st = this.state;

    // 电源 / 指示灯
    if (this.swMat) {
      this.swMat.color.setHex(st.on ? 0xbe3a2a : 0x333c44);
      this.swMat.emissive.setHex(st.on ? 0x5e1408 : 0x000000);
    }
    const ledColor = { up: 0xffc24a, balance: 0x53ffc4, down: 0x6fb6ff };
    this.modeLeds?.forEach((mat, i) => {
      const id = ['up', 'balance', 'down'][i];
      const on = st.on && st.mode === id;
      mat.color.setHex(on ? ledColor[id] : 0x1b242c);
      mat.emissive.setHex(on ? ledColor[id] : 0x000000);
      mat.emissiveIntensity = on ? 1.0 : 0;
    });
    if (this.knobGroup) this.knobGroup.rotation.z = -st.Vset / INSTR.Vmax * 300 * D2R;
    // 照明灯
    if (this.lampMat) {
      this.lampMat.emissiveIntensity = st.lit ? 1.4 : 0.0;
      this.lampMat.color.setHex(st.lit ? 0xfff0c8 : 0x333c44);
    }
    if (this.beamMat) this.beamMat.opacity = st.lit ? 0.10 : 0;
    // 数码窗
    this._paintScreens();
  }

  /** 油滴在极板间隙里的位置：s 是分划板读数（mm，0 线以下为正） */
  setDrops(list) {
    const F0 = INSTR.fovTop, F1 = INSTR.fovBottom;
    const yTop = GAP.y1 - 0.0004, yBot = GAP.y0 + 0.0004;
    list.forEach((d, i) => {
      const m = this.dropMeshes[i];
      if (!m) return;
      m.visible = d.visible !== false;
      if (!m.visible) return;
      const k = clamp((d.s - F0) / (F1 - F0), 0, 1);
      m.position.set(d.x * 1e-3, yTop + (yBot - yTop) * k, 0);
      const r = clamp(d.a * 1e6 * 0.00028, 0.00030, 0.00085);
      m.scale.setScalar(r / 0.00055);
      m.material.opacity = d.selected ? 1.0 : 0.72;
      m.material.color.setHex(d.selected ? 0xfff9d8 : 0xdfe8ee);
    });
  }

  setView(name) {
    const V = {
      iso: { p: [0.54, 0.42, 0.90], t: [-0.02, 0.055, 0.01] },
      bench: { p: [0.16, 0.22, 0.46], t: [-0.14, 0.05, 0.04] },
      cell: { p: [-0.075, 0.135, 0.225], t: [-0.255, 0.045, 0.020] },
    }[name];
    if (!V) return;
    // ★ 标签是世界尺寸：贴近看会变成巨大的字挡住装置 → 特写视角一律隐藏
    if (this._labels) for (const rec of this._labels) rec.sp.visible = name !== 'cell';
    this.camAnim = {
      from: this.camera.position.clone(),
      to: new THREE.Vector3(...V.p),
      tFrom: this.controls.target.clone(),
      tTo: new THREE.Vector3(...V.t),
      f: 0, dur: 42,
    };
  }

  _bindPick() {
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    let dx = 0, dy = 0, armed = false;
    const hitAt = (e) => {
      const r = this.canvas.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, this.camera);
      const hits = ray.intersectObjects(this.picks || [], false);
      return hits.length ? hits[0] : null;
    };
    this.canvas.addEventListener('pointerdown', (e) => { dx = e.clientX; dy = e.clientY; armed = true; });
    this.canvas.addEventListener('pointerup', (e) => {
      if (!armed) return;
      armed = false;
      if (Math.hypot(e.clientX - dx, e.clientY - dy) > 6) return;
      const h = hitAt(e);
      if (!h) return;
      this.onPower?.(h.object.userData.pick);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      this.canvas.style.cursor = hitAt(e) ? 'pointer' : '';
    });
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
    // 油滴偶尔"闪"一下（照明下的散射光）
    if (this.dropMeshes) {
      for (const m of this.dropMeshes) {
        if (!m.visible) continue;
        const k = 0.85 + 0.15 * Math.sin(this.time * 6 + m.position.x * 300);
        m.material.opacity *= 1;      // 透明度由 setDrops 给，这里只做轻微呼吸
        m.scale.multiplyScalar(1);
        m.material.opacity = m.material.opacity * 0.96 + (m.userData.base ?? m.material.opacity) * 0.04;
      }
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this._raf);
    this.renderer.dispose();
  }
}
