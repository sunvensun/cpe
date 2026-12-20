/**
 * 太阳能电池特性实验 —— 三维装置（按实拍仪器复刻，不带品牌/型号丝印）
 *
 *   · 木质实验台
 *   · 光具座：黑色导轨 + 0~55 cm 刻度尺（10 cm 起标注；0 刻线对齐光源出光面）
 *   · 100 W 卤钨灯：黑色投光灯外壳、压花反光碗、暖光与光束
 *   · 滑动支架：圆形底座（两只滚花锁钮）+ 镀铬立柱 + 开口夹槽（底托 + 左右夹块）
 *       - 电池板：单晶硅 / 多晶硅 / 非晶硅（绿色 PCB，正面朝光源），红黑接线柱装在电池板背面下方
 *       - 光探头：绿色 PCB「光探头」，接线柱同样装在探头背面
 *       - 遮光罩：黑色罩壳，背面丝印「电池输出」与极性标记；装上后罩背同一位置露出电池接线柱
 *   · 实验主机：蓝紫机箱 + 白色前面板（电流表 / 电压光强表两组数码屏）+ 四个接线对（靠台面右侧，左移留边）
 *   · 可变负载箱：白色面板、四个十进制旋钮（X1000/X100/X10/X1）+ 红黑接线柱
 *   · 动态接线：随子实验（暗伏安 / 光强 / 开路 / 短路 / 输出）自动改接，端点落在插孔上
 *
 * 坐标：台面 y=0；导轨沿 x；光源出光面在 x = -0.50，滑动支架 x = -0.50 + d(cm)/100。
 * 背面定义：电池板 +x 面（背向光源）；站在背后（+x 朝 −x 看）时左侧是 +z、右侧是 −z。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { clamp } from '../core/solar.js';
import { theme } from '../ui/theme.js';
import {
  woodTexture, rulerTexture, RULER, reflectorTexture, glowTexture,
  cellTexture, probeTexture, coverBackTexture, consolePanelTexture, loadPanelTexture,
  ventTexture, warningStickerTexture,
  meterCells, drawMeter,
} from './textures.js';

const CARRIER_X0 = -0.50;
const RAIL_TOP = 0.028;
const BEAM_X = -0.500;
const LAMP_Y = 0.215;           // 灯头/光束轴线高度（与试件中心 0.238 同高段）
const CX = 0.66, CZ = -0.02, CW = 0.42, CH = 0.29, CD = 0.31;
const PANEL_CY = CH / 2;
const LX = 0.15, LZ = 0.335, LOAD_TOP = 0.072;
const D2R = Math.PI / 180;
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

const carX = (d) => CARRIER_X0 + d * 0.01;

export class SolarBench {
  constructor(canvas) {
    this.canvas = canvas;
    this.disposed = false;
    this.time = 0;
    this._glow = 0;
    this.viewName = 'iso';
    this.onPick = null;
    this.pickables = [];
    this.state = {
      dist: 30, attach: 'cell', cover: false, cell: 'mono', wiring: 'none',
      lampOn: false, lampGlow: 0,
      loadDigits: { 1000: 0, 100: 0, 10: 5, 1: 0 },
      sourceV: 0, lightRange: 2000, convActive: 'voltage',
      dispI: { value: 0, range: 200, over: false },
      dispV: { value: 0, range: 20, over: false },
    };

    this._initRenderer();
    this._initScene();
    this._buildTable();
    this._buildRail();
    this._buildSource();
    this._buildCarrier();
    this._buildConsole();
    this._buildLoad();
    this._buildBeam();
    this._bindPick();

    this.resize();
    this.update({});
    this.animate();
  }

  // ═══════════════════════════════════════════ 基础
  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setClearColor(0x000000, 0);
    this.aniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
  }

  _initScene() {
    const w = this.canvas.clientWidth || 900;
    const h = this.canvas.clientHeight || 620;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, w / h, 0.01, 30);
    this.camera.position.set(0.62, 0.94, 2.12);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.075;
    this.controls.minDistance = 0.22;
    this.controls.maxDistance = 5;
    this.controls.maxPolarAngle = Math.PI * 0.492;
    this.controls.target.set(0.08, 0.10, 0.02);

    const S = theme.scene;
    this.hemi = new THREE.HemisphereLight(0xdbe9f5, 0x2a211a, S.hemi);
    this.scene.add(this.hemi);

    this.keyLight = new THREE.DirectionalLight(0xfff5e8, S.key);
    this.keyLight.position.set(0.78, 1.75, 1.30);
    this.keyLight.target.position.set(0.08, 0.04, 0.06);
    this.scene.add(this.keyLight.target);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.camera.near = 0.2;
    this.keyLight.shadow.camera.far = 5.2;
    Object.assign(this.keyLight.shadow.camera, { left: -1.25, right: 1.25, top: 1.05, bottom: -0.95 });
    this.keyLight.shadow.bias = -0.0007;
    this.keyLight.shadow.normalBias = 0.006;
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(0x9fd8ff, S.rim);
    this.rimLight.position.set(-1.3, 1.0, -1.0);
    this.scene.add(this.rimLight);

    // 地面（随主题）
    this.floorMat = new THREE.MeshStandardMaterial({ color: S.floor, roughness: 0.96, metalness: 0.02 });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(14, 12), this.floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.047;
    floor.receiveShadow = true;
    this.scene.add(floor);
    this._makeGrid();
  }

  _makeGrid() {
    const S = theme.scene;
    const visible = this.grid ? this.grid.visible : true;
    if (this.grid) { this.scene.remove(this.grid); this.grid.geometry.dispose(); this.grid.material.dispose(); }
    const grid = new THREE.GridHelper(4.6, 46, S.gridMajor, S.gridMinor);
    grid.position.set(0.08, -0.0455, 0.08);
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
    if (this.floorMat) this.floorMat.color.setHex(S.floor);
    this._makeGrid();
    this.renderer.toneMappingExposure = S.exposure;
    this._paintBeam();
  }

  // ── 材质 / 网格小工具
  _std(color, rough = 0.6, metal = 0.1, extra = {}) {
    return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra });
  }
  _box(w, h, d, mat) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.castShadow = true; m.receiveShadow = true;
    return m;
  }
  _cyl(rt, rb, h, mat, axis = 'y', seg = 28, open = false) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg, 1, open), mat);
    if (axis === 'x') m.rotation.z = -Math.PI / 2;
    else if (axis === 'z') m.rotation.x = Math.PI / 2;
    m.castShadow = true; m.receiveShadow = true;
    return m;
  }
  _edges(mesh, color = 0x06090c, opacity = 0.55) {
    const e = new THREE.LineSegments(
      new THREE.EdgesGeometry(mesh.geometry),
      new THREE.LineBasicMaterial({ color, transparent: true, opacity })
    );
    mesh.add(e);
    return e;
  }
  _decal(tex, w, h, x, y, z, { rx = 0, ry = 0, rz = 0, basic = true, opacity = 1 } = {}) {
    const geo = new THREE.PlaneGeometry(w, h);
    const mat = basic
      ? new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity, toneMapped: false, depthWrite: false })
      : new THREE.MeshStandardMaterial({ map: tex, roughness: 0.62, metalness: 0.08, transparent: true, opacity });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    return m;
  }

  // ═══════════════════════════════════════════ 实验台
  _buildTable() {
    const wood = woodTexture();
    wood.anisotropy = this.aniso;
    const topMat = new THREE.MeshStandardMaterial({ map: wood, color: 0xffffff, roughness: 0.66, metalness: 0.02 });
    const top = new THREE.Mesh(new THREE.BoxGeometry(1.68, 0.04, 0.74), topMat);
    top.position.set(0.07, -0.020, 0.12);
    top.receiveShadow = true; top.castShadow = true;
    this.scene.add(top);
    // 台面封边 / 桌裙
    const edgeMat = this._std(0x5a3517, 0.72, 0.04);
    const skirt = this._box(1.684, 0.040, 0.020, edgeMat);
    skirt.position.set(0.07, -0.060, 0.486);
    this.scene.add(skirt);
    const skirtL = this._box(0.020, 0.040, 0.74, edgeMat);
    skirtL.position.set(-0.766, -0.060, 0.12);
    this.scene.add(skirtL);
    // 桌脚（深处，仅作空间感）
    const legMat = this._std(0x17191c, 0.8, 0.1);
    for (const [dx, dz] of [[-0.72, -0.20], [0.86, -0.20], [-0.72, 0.42], [0.86, 0.42]]) {
      const leg = this._box(0.055, 0.70, 0.055, legMat);
      leg.position.set(dx, -0.40, dz);
      this.scene.add(leg);
    }
  }

  // ═══════════════════════════════════════════ 光具座
  _buildRail() {
    const g = new THREE.Group();
    this.scene.add(g);
    const black = this._std(0x181c20, 0.56, 0.32);
    // 导轨：左端 -0.555（光源底座下），右端 +0.155（55 cm 刻线后留 10.5 cm 余量，刻度范围不变）
    const len = 0.710, cx = -0.200;
    const body = this._box(len, RAIL_TOP, 0.118, black);
    body.position.set(cx, RAIL_TOP / 2, 0);
    this._edges(body, 0x05080a, 0.6);
    g.add(body);
    // 中央滑槽（随导轨长度，两端各让 3 cm）
    const groove = this._box(0.650, 0.003, 0.020, this._std(0x05070a, 0.9, 0.15));
    groove.position.set(-0.200, RAIL_TOP + 0.0006, 0);
    groove.castShadow = false;
    g.add(groove);
    // 滑槽两侧的细亮边（铝合金导轨唇）
    for (const sz of [-0.013, 0.013]) {
      const lip = this._box(0.650, 0.002, 0.002, this._std(0x4a545c, 0.4, 0.55));
      lip.position.set(-0.200, RAIL_TOP + 0.0015, sz);
      lip.castShadow = false;
      g.add(lip);
    }
    // 刻度尺（0~55 cm）：0 刻线在 x=-0.50（画布左起 PAD/ppm），与光源出光面齐；
    // 尺面中心 x = -0.50 + (W/2 - PAD)/ppm = -0.225，宽 W/ppm、高 H/ppm
    const rt = rulerTexture(); rt.anisotropy = this.aniso;
    const rw = RULER.W / RULER.PPM, rh = RULER.H / RULER.PPM;
    const rx = BEAM_X + (RULER.W / 2 - RULER.PAD) / RULER.PPM;
    const ruler = this._decal(rt, rw, rh, rx, RAIL_TOP + 0.0009, 0.0385, { rx: -Math.PI / 2, opacity: 1 });
    ruler.material.depthWrite = false;
    g.add(ruler);
    // 导轨脚垫
    for (const fx of [-0.50, -0.200, 0.115]) for (const fz of [-0.042, 0.042]) {
      const foot = this._cyl(0.010, 0.012, 0.007, this._std(0x0c0f12, 0.9, 0), 'y', 16);
      foot.position.set(fx, -0.001, fz);
      g.add(foot);
    }
  }

  // ═══════════════════════════════════════════ 卤钨灯光源（投光灯 + U 形侧臂支架）
  _buildSource() {
    const g = new THREE.Group();
    this.scene.add(g);
    const black = this._std(0x1b1f23, 0.5, 0.38);
    const dark = this._std(0x24292e, 0.62, 0.25);
    const steel = this._std(0x9aa4ab, 0.34, 0.62);

    // ── 底座平板（压在导轨左端）
    const base = this._box(0.140, 0.022, 0.122, black);
    base.position.set(-0.530, RAIL_TOP + 0.011, 0);
    this._edges(base, 0x05080a, 0.55);
    g.add(base);

    // ── U 形支架：两条外侧立臂（从底座前倾到灯头两侧枢轴）+ 底部横板
    const ARM_Z = 0.0665, LEAN = -0.15;
    for (const az of [-ARM_Z, ARM_Z]) {
      const arm = this._box(0.030, 0.212, 0.012, black);
      arm.position.set(-0.5462, 0.150, az);
      arm.rotation.z = LEAN;
      this._edges(arm, 0x050708, 0.45);
      g.add(arm);
    }
    const bridge = this._box(0.030, 0.042, 2 * ARM_Z, black);
    bridge.position.set(-0.559, 0.072, 0);
    bridge.rotation.z = LEAN;
    g.add(bridge);

    // ── 灯头（投光灯）：外壳 + 散热筋 + 前框 + 压花反光碗 + 灯管瓷座
    const headY = LAMP_Y;
    const shell = this._box(0.060, 0.118, 0.112, black);
    shell.position.set(-0.532, headY, 0);
    this._edges(shell, 0x050708, 0.55);
    g.add(shell);
    // 后盖（略收窄）
    const rear = this._box(0.012, 0.098, 0.092, dark);
    rear.position.set(-0.566, headY, 0);
    g.add(rear);
    // 两侧水平散热筋
    for (const sz of [-0.0585, 0.0585]) {
      for (let i = 0; i < 7; i++) {
        const fin = this._box(0.044, 0.0045, 0.0045, dark);
        fin.position.set(-0.538, headY - 0.045 + i * 0.015, sz);
        fin.castShadow = false;
        g.add(fin);
      }
    }
    // 后盖竖向散热筋
    for (let i = 0; i < 6; i++) {
      const fin = this._box(0.007, 0.092, 0.005, dark);
      fin.position.set(-0.570, headY, -0.040 + i * 0.016);
      fin.castShadow = false;
      g.add(fin);
    }
    // 前框（四边）
    const frameMat = this._std(0x14181b, 0.48, 0.3);
    for (const [dx, dy, dz, px, py, pz] of [
      [0.014, 0.015, 0.121, -0.5005, headY + 0.0525, 0],
      [0.014, 0.015, 0.121, -0.5005, headY - 0.0525, 0],
      [0.014, 0.090, 0.015, -0.5005, headY, 0.053],
      [0.014, 0.090, 0.015, -0.5005, headY, -0.053],
    ]) {
      const rim = this._box(dx, dy, dz, frameMat);
      rim.position.set(px, py, pz);
      g.add(rim);
    }
    // 压花反光碗
    const reflTex = reflectorTexture(); reflTex.anisotropy = this.aniso;
    this.reflectorMat = new THREE.MeshBasicMaterial({ map: reflTex, color: 0x4a4a46, toneMapped: false });
    const lens = new THREE.Mesh(new THREE.PlaneGeometry(0.092, 0.087), this.reflectorMat);
    lens.rotation.y = Math.PI / 2;
    lens.position.set(-0.4946, headY, 0);
    g.add(lens);

    // 顶部高温警示贴（沿外壳顶面，绕法线水平转 90° → 长边沿 z，居中贴在壳顶）
    const warn = this._decal(warningStickerTexture(), 0.078, 0.020, -0.532, headY + 0.0596, 0, { rx: -Math.PI / 2, rz: Math.PI / 2, opacity: 1 });
    warn.material.depthWrite = false;
    g.add(warn);

    // 暖光晕（Sprite）+ 灯头暖光点光源
    this.lampGlowMat = new THREE.SpriteMaterial({
      map: glowTexture(), transparent: true, opacity: 0, depthWrite: false,
      blending: THREE.AdditiveBlending, color: 0xffd08a, toneMapped: false,
    });
    const sprite = new THREE.Sprite(this.lampGlowMat);
    sprite.scale.set(0.30, 0.30, 1);
    sprite.position.set(-0.489, headY, 0);
    g.add(sprite);
    this.lampLight = new THREE.PointLight(0xffc27a, 0, 1.6, 2);
    this.lampLight.position.set(-0.445, headY, 0);
    g.add(this.lampLight);
  }

  // ═══════════════════════════════════════════ 滑动支架 + 试件
  _buildCarrier() {
    const g = new THREE.Group();
    g.position.set(carX(30), 0, 0);
    this.scene.add(g);
    this.carrier = g;

    const black = this._std(0x171b1f, 0.55, 0.32);
    const dark = this._std(0x22272c, 0.62, 0.28);
    const chrome = this._std(0xb7c1c8, 0.25, 0.82);
    const silver = this._std(0xc7d0d6, 0.3, 0.72);

    // 圆形底座（φ60，按实拍缩小；底座前缘只压住刻线的起始一小段，刻度与数字全部露在前方）
    const base = this._cyl(0.0292, 0.0300, 0.011, black, 'y', 48);
    base.position.set(0, RAIL_TOP + 0.0055, 0);
    g.add(base);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.0294, 0.0011, 8, 56), this._std(0x333a41, 0.4, 0.5));
    ring.rotation.x = Math.PI / 2;
    ring.position.set(0, RAIL_TOP + 0.0112, 0);
    g.add(ring);
    // 前缘白色定位刻线：沿半径指向尺面刻线起始处（刻线 z 0.0249~0.0374，数字在 0.0396 之后），
    // 前端与底座前缘齐平（z≈0.0295），正好落在刻度尺上方读数
    const mark = this._box(0.0018, 0.0008, 0.0082, this._std(0xe7e4da, 0.5, 0.1));
    mark.position.set(0, RAIL_TOP + 0.0111, 0.0254);
    mark.castShadow = false;
    g.add(mark);
    // 两只滚花锁钮（左右各一，略偏前；随底座缩小）
    for (const sx of [-0.0205, 0.0205]) {
      const knob = this._cyl(0.0060, 0.0068, 0.0105, dark, 'y', 22);
      knob.position.set(sx, RAIL_TOP + 0.011 + 0.00525, 0.0095);
      g.add(knob);
      for (let i = 0; i < 12; i++) {
        const a = i * Math.PI / 6;
        const rib = this._box(0.0018, 0.0105, 0.0018, black);
        rib.position.set(sx + Math.cos(a) * 0.0066, RAIL_TOP + 0.011 + 0.00525, 0.0095 + Math.sin(a) * 0.0066);
        rib.rotation.y = -a;
        rib.castShadow = false;
        g.add(rib);
      }
      const cap = this._cyl(0.0046, 0.0049, 0.0022, this._std(0x3a4148, 0.45, 0.45), 'y', 20);
      cap.position.set(sx, RAIL_TOP + 0.011 + 0.0105 + 0.0010, 0.0095);
      g.add(cap);
    }
    // 立柱（上细下粗的镀铬台阶柱）
    const collar = this._cyl(0.0135, 0.0145, 0.008, dark, 'y', 28);
    collar.position.set(0, RAIL_TOP + 0.015, 0);
    g.add(collar);
    const post = this._cyl(0.0076, 0.0112, 0.118, chrome, 'y', 28);
    post.position.set(0, 0.107, 0);
    g.add(post);
    const topCollar = this._cyl(0.0104, 0.0096, 0.012, dark, 'y', 28);
    topCollar.position.set(0, 0.161, 0);
    g.add(topCollar);

    // 试件夹槽（实拍：底托 + 左右两块带螺钉的夹块，开口向上；电池板 / 光探头插在槽里）
    const neck = this._box(0.020, 0.028, 0.032, black);
    neck.position.set(0.011, 0.168, 0);
    g.add(neck);
    const tray = this._box(0.030, 0.015, 0.124, black);       // 底托 y 0.176~0.191
    tray.position.set(0.019, 0.1835, 0);
    this._edges(tray, 0x050708, 0.45);
    g.add(tray);
    for (const sz of [-0.0545, 0.0545]) {                      // 左右夹块（z 0.048~0.061）
      const clampBlk = this._box(0.030, 0.090, 0.013, black);  // x 0.004~0.034, y 0.191~0.281
      clampBlk.position.set(0.019, 0.236, sz);
      this._edges(clampBlk, 0x050708, 0.45);
      g.add(clampBlk);
      for (const sy of [0.213, 0.259]) {
        const scr = this._cyl(0.0032, 0.0032, 0.003, silver, 'x', 14);
        scr.position.set(0.0342, sy, sz);
        g.add(scr);
      }
    }
    const plateMat = this._std(0x171b1f, 0.55, 0.28);

    // ── 电池板单元：绿色 PCB + 黑色背盖（铭牌）+ 背盖下方红黑接线柱（装在电池板上，不在夹槽上）
    this.cellUnit = new THREE.Group();
    g.add(this.cellUnit);
    const pcbMat = this._std(0x1d7c56, 0.58, 0.10);
    const pcb = this._box(0.004, 0.094, 0.094, pcbMat);
    pcb.position.set(0.020, 0.238, 0);
    this.cellUnit.add(pcb);
    this.cellTex = {
      mono: cellTexture('mono'), poly: cellTexture('poly'), amorph: cellTexture('amorph'),
    };
    for (const t of Object.values(this.cellTex)) { t.anisotropy = this.aniso; }
    this.cellFaceMat = new THREE.MeshStandardMaterial({
      map: this.cellTex.mono, roughness: 0.36, metalness: 0.28,
      emissive: 0x06101c, emissiveIntensity: 0.25,
    });
    const face = new THREE.Mesh(new THREE.PlaneGeometry(0.085, 0.085), this.cellFaceMat);
    face.rotation.y = -Math.PI / 2;
    face.position.set(0.0176, 0.238, 0);
    this.cellUnit.add(face);
    this.cellFace = face;
    for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
      const pin = this._cyl(0.0022, 0.0022, 0.0028, silver, 'x', 12);
      pin.position.set(0.0170, 0.238 + sy * 0.0415, sz * 0.0415);
      pin.castShadow = false;
      this.cellUnit.add(pin);
    }
    // 黑色背盖（x 0.022~0.028，比 PCB 小一圈露出绿色板边）+ 背面铭牌
    const backPlate = this._box(0.006, 0.088, 0.088, plateMat);
    backPlate.position.set(0.025, 0.238, 0);
    this.cellUnit.add(backPlate);
    // 背面铭牌（0.084×0.084，贴背盖后面 x=0.0284；文字只占上半部，下方留给接线柱）
    const backCv = document.createElement('canvas'); backCv.width = 420; backCv.height = 420;
    const bc = backCv.getContext('2d');
    bc.fillStyle = '#17232a'; bc.fillRect(0, 0, 420, 420);
    bc.strokeStyle = 'rgba(210,225,232,0.30)'; bc.lineWidth = 3; bc.strokeRect(14, 14, 392, 392);
    bc.fillStyle = '#e9f0f2'; bc.textAlign = 'center'; bc.textBaseline = 'middle';
    bc.font = '700 42px "Microsoft YaHei", sans-serif'; bc.fillText('太阳能电池板', 210, 58);
    bc.fillStyle = '#f0c05a'; bc.fillRect(62, 92, 296, 4);
    bc.textAlign = 'left'; bc.font = '500 26px "Microsoft YaHei", sans-serif'; bc.fillStyle = '#d7e3e8';
    ['多晶硅太阳能电池板', '单晶硅太阳能电池板', '非晶硅太阳能电池板'].forEach((s, i) => {
      const sy = 136 + i * 44;
      bc.beginPath(); bc.arc(72, sy, 7, 0, Math.PI * 2); bc.fillStyle = '#d7e3e8'; bc.fill();
      bc.fillText(s, 92, sy + 1);
    });
    bc.textAlign = 'center'; bc.font = '500 21px "Microsoft YaHei", sans-serif'; bc.fillStyle = '#b9c8cf';
    bc.fillText('有效感光面积 50×50 mm · 4 结串联', 210, 266);
    const backTex = new THREE.CanvasTexture(backCv); backTex.colorSpace = THREE.SRGBColorSpace;
    this.cellBackMat = new THREE.MeshStandardMaterial({ map: backTex, roughness: 0.58, metalness: 0.12 });
    const cellBack = new THREE.Mesh(new THREE.PlaneGeometry(0.084, 0.084), this.cellBackMat);
    cellBack.rotation.y = Math.PI / 2;
    cellBack.position.set(0.0284, 0.238, 0);
    this.cellUnit.add(cellBack);
    // 电池输出接线柱：直接装在电池板背盖下方（y=0.208、z=±0.020；x0=0.0284，端面 x=0.0446）
    // 站在背后看：黑在左（z=+0.020）、红在右（z=-0.020）
    this._addBackTerm(this.cellUnit, 0.020, 0.208, 0.0284, 0x181a1c);   // 黑
    this._addBackTerm(this.cellUnit, -0.020, 0.208, 0.0284, 0xb3261e);  // 红

    // ── 光探头单元：绿色 PCB + 黑色背盖（标签）+ 同样装在背盖下方的接线柱
    this.probeUnit = new THREE.Group();
    this.probeUnit.visible = false;
    g.add(this.probeUnit);
    const pcb2 = this._box(0.004, 0.094, 0.094, pcbMat);
    pcb2.position.set(0.020, 0.238, 0);
    this.probeUnit.add(pcb2);
    this.probeFaceMat = new THREE.MeshStandardMaterial({ map: probeTexture(), roughness: 0.52, metalness: 0.12 });
    const pFace = new THREE.Mesh(new THREE.PlaneGeometry(0.085, 0.085), this.probeFaceMat);
    pFace.rotation.y = -Math.PI / 2;
    pFace.position.set(0.0176, 0.238, 0);
    this.probeUnit.add(pFace);
    const pBackPlate = this._box(0.006, 0.088, 0.088, plateMat);
    pBackPlate.position.set(0.025, 0.238, 0);
    this.probeUnit.add(pBackPlate);
    const pCv = document.createElement('canvas'); pCv.width = 420; pCv.height = 420;
    const pc = pCv.getContext('2d');
    pc.fillStyle = '#17232a'; pc.fillRect(0, 0, 420, 420);
    pc.strokeStyle = 'rgba(210,225,232,0.30)'; pc.lineWidth = 3; pc.strokeRect(14, 14, 392, 392);
    pc.fillStyle = '#e9f0f2'; pc.textAlign = 'center'; pc.textBaseline = 'middle';
    pc.font = '700 46px "Microsoft YaHei", sans-serif'; pc.fillText('光探头', 210, 136);
    pc.fillStyle = '#f0c05a'; pc.fillRect(120, 176, 180, 4);
    pc.fillStyle = '#d7e3e8'; pc.font = '500 28px "Microsoft YaHei", sans-serif';
    pc.fillText('光强传感器', 210, 220);
    const pBackTex = new THREE.CanvasTexture(pCv); pBackTex.colorSpace = THREE.SRGBColorSpace;
    const pBackMat = new THREE.MeshStandardMaterial({ map: pBackTex, roughness: 0.58, metalness: 0.12 });
    const pBack = new THREE.Mesh(new THREE.PlaneGeometry(0.084, 0.084), pBackMat);
    pBack.rotation.y = Math.PI / 2;
    pBack.position.set(0.0284, 0.238, 0);
    this.probeUnit.add(pBack);
    this._addBackTerm(this.probeUnit, 0.020, 0.208, 0.0284, 0x181a1c);   // 黑（背后看左）
    this._addBackTerm(this.probeUnit, -0.020, 0.208, 0.0284, 0xb3261e);  // 红（背后看右）

    // ── 遮光罩：罩壳（x 0.006~0.032、y 0.140~0.300，罩住整块试件与夹槽）；
    //    电池板接线柱装在其背盖上（x0=0.0284，端面 0.0446），罩上后从罩背同一位置露出
    this.coverGroup = new THREE.Group();
    this.coverGroup.visible = false;
    g.add(this.coverGroup);
    const hood = this._box(0.026, 0.160, 0.128, this._std(0x1c2125, 0.52, 0.3));
    hood.position.set(0.019, 0.220, 0);
    this._edges(hood, 0x050708, 0.55);
    this.coverGroup.add(hood);
    const cb = this._decal(coverBackTexture(), 0.120, 0.160, 0.0322, 0.220, 0, { ry: Math.PI / 2, opacity: 1 });
    this.coverGroup.add(cb);

    // 底色显示当前电池种类
    this._cellShown = null;
  }

  // 电池输出接线柱（轴 +x，从电池板/光探头背盖 x0 向后伸出，端面 x = x0 + 0.0162）
  // 装在试件背面（y=0.208、z=±0.020）：不罩时直接可见，罩上后柱身从罩背同一位置露出
  _addBackTerm(parent, z, y, x0, color) {
    const plate = this._cyl(0.0098, 0.0098, 0.0030, this._std(0x14171a, 0.55, 0.3), 'x', 24);
    plate.position.set(x0 + 0.0015, y, z);
    parent.add(plate);
    const nut = this._cyl(0.0072, 0.0072, 0.0034, this._std(0x2c3033, 0.42, 0.55), 'x', 6);
    nut.position.set(x0 + 0.0046, y, z);
    parent.add(nut);
    const collar = this._cyl(0.0064, 0.0066, 0.0062, this._std(color, 0.45, 0.2), 'x', 24);
    collar.position.set(x0 + 0.0080, y, z);
    parent.add(collar);
    const body = this._cyl(0.0044, 0.0044, 0.0080, this._std(0xe0b84a, 0.3, 0.7), 'x', 18);
    body.position.set(x0 + 0.0120, y, z);
    parent.add(body);
    const hole = new THREE.Mesh(new THREE.CircleGeometry(0.0028, 18), new THREE.MeshBasicMaterial({ color: 0x050607 }));
    hole.rotation.y = Math.PI / 2;
    hole.position.set(x0 + 0.0162, y, z);
    parent.add(hole);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.0050, 0.0009, 8, 22), this._std(0xd9e0e4, 0.3, 0.65));
    ring.rotation.y = Math.PI / 2;
    ring.position.set(x0 + 0.0161, y, z);
    parent.add(ring);
  }

  // ═══════════════════════════════════════════ 实验主机
  _buildConsole() {
    const g = new THREE.Group();
    g.position.set(CX, 0, CZ);
    this.scene.add(g);
    this.consoleGroup = g;

    const blue = this._std(0x2c3354, 0.5, 0.42);
    const body = this._box(CW, CH, CD, blue);
    body.position.set(0, CH / 2, 0);
    body.castShadow = true; body.receiveShadow = true;
    g.add(body);
    this._edges(body, 0x11162b, 0.75);

    // 顶部盖板接缝
    const seam = this._box(CW - 0.014, 0.003, CD - 0.014, this._std(0x323a5e, 0.48, 0.45));
    seam.position.set(0, CH + 0.0002, 0);
    seam.castShadow = false;
    g.add(seam);

    // 左侧散热槽贴片
    const vent = this._decal(ventTexture(), 0.235, 0.148, -CW / 2 - 0.0007, 0.185, -0.010, { ry: -Math.PI / 2, opacity: 1 });
    vent.material.depthWrite = false;
    g.add(vent);

    // 前面板（米白丝印）
    const panTex = consolePanelTexture();
    panTex.anisotropy = this.aniso;
    const panelMat = new THREE.MeshStandardMaterial({ map: panTex, roughness: 0.6, metalness: 0.10 });
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(0.404, 0.276), panelMat);
    panel.position.set(0, PANEL_CY, CD / 2 + 0.0009);
    panel.receiveShadow = true;
    g.add(panel);
    // 面板四周细蓝框
    const frameMat = this._std(0x1a2238, 0.55, 0.3);
    for (const [w, h, px, py] of [[0.420, 0.008, 0, 0.145 + 0.142], [0.420, 0.008, 0, 0.145 - 0.142],
      [0.008, 0.292, -0.208, 0.145], [0.008, 0.292, 0.208, 0.145]]) {
      const fr = this._box(w, h, 0.006, frameMat);
      fr.position.set(px, py, CD / 2 + 0.0012);
      fr.castShadow = false;
      g.add(fr);
    }

    // 两块动态数码屏（512×160 画布）
    const mkDisplay = (lx, ly) => {
      const cv = document.createElement('canvas'); cv.width = 512; cv.height = 160;
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace; tex.generateMipmaps = false;
      tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter;
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.162, 0.0506),
        new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
      mesh.position.set(lx, PANEL_CY + ly, CD / 2 + 0.0024);
      g.add(mesh);
      return { cv, tex };
    };
    this.dispTop = mkDisplay(-0.104, 0.058);
    this.dispBot = mkDisplay(-0.104, -0.022);
    this._paintDisplays(true);

    // 蓝色按钮（可按）
    const btnMat = this._std(0x1a6ca4, 0.38, 0.25);
    const btnRim = this._std(0x2a3138, 0.5, 0.35);
    const mkButton = (key, lx, ly) => {
      const grp = new THREE.Group();
      grp.position.set(lx, PANEL_CY + ly, CD / 2 + 0.0012);
      grp.userData.pick = key;
      const rim = this._cyl(0.0074, 0.0074, 0.003, btnRim, 'z', 26);
      rim.position.z = 0.0015; rim.castShadow = false;
      grp.add(rim);
      const cap = this._cyl(0.0059, 0.0062, 0.006, btnMat, 'z', 26);
      cap.position.z = 0.0055;
      cap.userData.pick = key;
      grp.add(cap);
      g.add(grp);
      this.pickables.push(grp, cap);
      return grp;
    };
    mkButton('rangeI', 0.010, 0.060);
    mkButton('rangeV', 0.010, 0.000);
    mkButton('conv', 0.012, -0.056);

    // 接线柱（4 对：电流输入 / 电压输入 / 光强输入 / 电压源输出）
    const J = {};
    const mkJack = (lx, ly, color) => {
      const grp = new THREE.Group();
      grp.position.set(lx, PANEL_CY + ly, CD / 2 + 0.0010);
      const base = this._cyl(0.0080, 0.0080, 0.004, this._std(0x22282e, 0.55, 0.3), 'z', 24);
      base.position.z = 0.0020; base.castShadow = false;
      grp.add(base);
      const collar = this._cyl(0.0072, 0.0072, 0.011, this._std(color, 0.42, 0.18), 'z', 26);
      collar.position.z = 0.0075;
      grp.add(collar);
      const hole = new THREE.Mesh(new THREE.CircleGeometry(0.0034, 20), new THREE.MeshBasicMaterial({ color: 0x040506 }));
      hole.position.z = 0.0132;
      grp.add(hole);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.0046, 0.0010, 8, 22), this._std(0xd7dee2, 0.28, 0.7));
      ring.position.z = 0.0133;
      grp.add(ring);
      g.add(grp);
      return grp;
    };
    const specs = {
      current: [['red', 0.100, 0.058], ['black', 0.138, 0.058]],
      voltage: [['red', 0.100, 0.000], ['black', 0.138, 0.000]],
      light: [['red', 0.100, -0.054], ['black', 0.138, -0.054]],
      source: [['red', 0.100, -0.102], ['black', 0.138, -0.102]],
    };
    this.jacksW = {};
    for (const [name, arr] of Object.entries(specs)) {
      J[name] = {};
      this.jacksW[name] = {};
      for (const [col, lx, ly] of arr) {
        J[name][col] = mkJack(lx, ly, col === 'red' ? 0xb3261e : 0x17191b);
        this.jacksW[name][col] = V3(CX + lx, PANEL_CY + ly, CZ + CD / 2 + 0.0140);
      }
    }

    // 旋钮（面朝 +z）
    const knobGray = this._std(0x8a9298, 0.4, 0.48);
    const knobCap = this._std(0xa7aeb2, 0.32, 0.42);
    const pointerMat = this._std(0x1a1e22, 0.5, 0.2);
    const mkKnobZ = (lx, ly, r, len, pickKey) => {
      const grp = new THREE.Group();
      grp.position.set(lx, PANEL_CY + ly, CD / 2 + 0.0012);
      const body = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.04, len, 22, 1), knobGray);
      body.rotation.x = Math.PI / 2; body.position.z = len / 2;
      body.castShadow = true; body.receiveShadow = true;
      grp.add(body);
      for (let i = 0; i < 12; i++) {
        const a = i * Math.PI / 6;
        const rib = this._box(r * 0.24, r * 0.24, len * 0.84, knobGray);
        rib.position.set(Math.cos(a) * r * 0.98, Math.sin(a) * r * 0.98, len / 2);
        rib.rotation.z = a;
        rib.castShadow = false;
        grp.add(rib);
      }
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.80, r * 0.80, 0.0024, 28), knobCap);
      cap.rotation.x = Math.PI / 2; cap.position.z = len + 0.0010;
      grp.add(cap);
      const mark = this._box(r * 0.56, 0.0019, 0.0013, pointerMat);
      mark.position.set(r * 0.42, 0, len + 0.0026);
      mark.castShadow = false;
      grp.add(mark);
      g.add(grp);
      if (pickKey) {
        grp.userData.pick = pickKey;
        body.userData.pick = pickKey;
        cap.userData.pick = pickKey;
        this.pickables.push(grp, body, cap, mark);
      }
      return grp;
    };
    this.lightKnob = mkKnobZ(-0.150, -0.100, 0.0135, 0.0135, 'lightRange');
    this.voltKnob = mkKnobZ(-0.070, -0.100, 0.0165, 0.0155, null);

    // 两个测量指示灯（光强测量 / 电压测量）
    const mkLed = (lx, ly) => {
      const m = new THREE.Mesh(new THREE.CircleGeometry(0.0028, 18), new THREE.MeshBasicMaterial({ color: 0x3a1714, toneMapped: false }));
      m.position.set(lx, PANEL_CY + ly, CD / 2 + 0.0022);
      g.add(m);
      return m;
    };
    this.ledLight = mkLed(-0.176, -0.056);
    this.ledVolt = mkLed(-0.112, -0.056);

    // 机箱橡胶脚
    for (const ax of [-CW / 2 + 0.035, CW / 2 - 0.035]) for (const az of [-CD / 2 + 0.035, CD / 2 - 0.035]) {
      const foot = this._cyl(0.012, 0.013, 0.006, this._std(0x0b0d10, 0.9, 0), 'y', 16);
      foot.position.set(ax, -0.003, az);
      foot.castShadow = false;
      g.add(foot);
    }
  }

  // ═══════════════════════════════════════════ 可变负载箱
  _buildLoad() {
    const g = new THREE.Group();
    g.position.set(LX, 0, LZ);
    this.scene.add(g);
    this.loadGroup = g;

    const blue = this._std(0x2c3354, 0.5, 0.42);
    const body = this._box(0.27, 0.068, 0.185, blue);
    body.position.set(0, 0.034, 0);
    g.add(body);
    this._edges(body, 0x11162b, 0.7);
    // 前面板蓝色包边
    const topSlab = this._box(0.264, 0.008, 0.179, this._std(0x202846, 0.55, 0.35));
    topSlab.position.set(0, LOAD_TOP - 0.004, 0);
    topSlab.castShadow = true;
    g.add(topSlab);
    // 白色丝印面
    const  tex = loadPanelTexture(); tex.anisotropy = this.aniso;
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(0.258, 0.173),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, metalness: 0.08 }));
    panel.rotation.x = -Math.PI / 2;
    panel.position.set(0, LOAD_TOP + 0.0004, 0);
    panel.receiveShadow = true;
    g.add(panel);
    // 四角小螺钉
    const silver = this._std(0xc6ced3, 0.3, 0.7);
    for (const sx of [-0.125, 0.125]) for (const sz of [-0.083, 0.083]) {
      const sc = this._cyl(0.0022, 0.0022, 0.0012, silver, 'y', 14);
      sc.position.set(sx, LOAD_TOP + 0.0012, sz);
      sc.castShadow = false;
      g.add(sc);
    }
    // 侧面两颗机箱螺钉（朝前）
    for (const sx of [-0.098, 0.098]) {
      const sc = this._cyl(0.0028, 0.0028, 0.002, silver, 'z', 14);
      sc.position.set(sx, 0.034, 0.0928);
      sc.castShadow = false;
      g.add(sc);
    }

    // 红 / 黑接线柱（顶面左侧）
    const jackMat = {
      red: this._std(0xb3261e, 0.42, 0.2),
      black: this._std(0x17191b, 0.45, 0.2),
    };
    const jackSpec = [['red', -0.096, -0.034], ['black', -0.096, 0.018]];
    this.loadJacks = {};
    for (const [col, lx, lz] of jackSpec) {
      const collar = this._cyl(0.0080, 0.0080, 0.009, jackMat[col], 'y', 26);
      collar.position.set(lx, LOAD_TOP + 0.0045, lz);
      g.add(collar);
      const hole = new THREE.Mesh(new THREE.CircleGeometry(0.0036, 20), new THREE.MeshBasicMaterial({ color: 0x040506 }));
      hole.rotation.x = -Math.PI / 2;
      hole.position.set(lx, LOAD_TOP + 0.0092, lz);
      g.add(hole);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.0052, 0.0010, 8, 22), silver);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(lx, LOAD_TOP + 0.0093, lz);
      g.add(ring);
      this.loadJacks[col] = V3(LX + lx, LOAD_TOP + 0.0098, LZ + lz);
    }

    // 四个十进制旋钮
    const knobSide = this._std(0x6f787e, 0.42, 0.5);
    const knobTop = this._std(0x929aa0, 0.34, 0.48);
    const ptrMat = this._std(0x171b1f, 0.5, 0.2);
    this.loadKnobs = {};
    const defs = [['1000', -0.024, -0.050], ['100', 0.063, -0.050], ['10', -0.024, 0.020], ['1', 0.063, 0.020]];
    for (const [key, lx, lz] of defs) {
      const grp = new THREE.Group();
      grp.position.set(lx, LOAD_TOP, lz);
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.0178, 0.0198, 0.019, 22, 1), knobSide);
      body.position.y = 0.0095;
      body.castShadow = true; body.receiveShadow = true;
      grp.add(body);
      // 滚花竖筋
      for (let i = 0; i < 12; i++) {
        const a = i * Math.PI / 6;
        const rib = this._box(0.0042, 0.015, 0.0052, knobSide);
        rib.position.set(Math.cos(a) * 0.0188, 0.0090, Math.sin(a) * 0.0188);
        rib.rotation.y = -a;
        rib.castShadow = false;
        grp.add(rib);
      }
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.0152, 0.0160, 0.003, 28), knobTop);
      cap.position.y = 0.0200;
      cap.castShadow = true;
      grp.add(cap);
      const mark = this._box(0.0155, 0.0020, 0.0026, ptrMat);
      mark.position.set(0.0078, 0.0218, 0);
      mark.castShadow = false;
      grp.add(mark);
      g.add(grp);
      this.loadKnobs[key] = grp;
      const pk = `load:${key}`;
      grp.userData.pick = pk; body.userData.pick = pk; cap.userData.pick = pk; mark.userData.pick = pk;
      this.pickables.push(grp, body, cap, mark);
    }
  }

  // ═══════════════════════════════════════════ 光束
  _buildBeam() {
    const geo = new THREE.CylinderGeometry(0.088, 0.036, 1, 30, 1, true);
    // CylinderGeometry 默认沿 +Y；rotation.z=-90° 后 +Y→+X，大端（radiusTop）朝向试件
    this.beamMat = new THREE.MeshBasicMaterial({
      color: 0xffcf7a, transparent: true, opacity: 0, depthWrite: false,
      side: THREE.DoubleSide, blending: THREE.AdditiveBlending, toneMapped: false,
    });
    this.beam = new THREE.Mesh(geo, this.beamMat);
    this.beam.rotation.z = -Math.PI / 2;
    this.beam.position.set(-0.25, LAMP_Y, 0);
    this.beam.renderOrder = 3;
    this.scene.add(this.beam);
  }

  _paintBeam() {
    const glow = this._glow || 0;
    if (!this.beam) return;
    this.beam.visible = glow > 0.012;
    this.beamMat.opacity = (theme.name === 'light' ? 0.030 : 0.070) * glow;
  }

  // ═══════════════════════════════════════════ 动态接线（按子实验改接）
  _addCable(group, pts, color, r = 0.0023) {
    // 先按 centripetal 样条平滑，再密集采样并把中线夹在桌面以上
    // （CatmullRom 在高低落差大的控制点间会冲沟，直接建管会沉进桌面）
    const REST = 0.0068;
    const base = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.5);
    const n = Math.max(40, Math.min(120, Math.round(base.getLength() / 0.012)));
    const samples = base.getSpacedPoints(n).map((p) => new THREE.Vector3(p.x, Math.max(p.y, REST), p.z));
    samples[0].copy(pts[0]);
    samples[samples.length - 1].copy(pts[pts.length - 1]);
    const curve = new THREE.CatmullRomCurve3(samples, false, 'centripetal', 0.5);
    const geo = new THREE.TubeGeometry(curve, Math.max(72, n), r, 7, false);
    // 顶点兜底：管底不低于桌面
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) if (pos.getY(i) < r + 0.0009) pos.setY(i, r + 0.0009);
    geo.computeVertexNormals();
    const mat = color === 'red' ? this.cableRed : this.cableBlack;
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true; m.receiveShadow = true;
    group.add(m);
  }

  // 电池输出接线柱世界坐标（装在电池板/光探头背盖下方，x0=0.0284、端面 0.0446；装/不装遮光罩都一样）
  // 背后看黑在左（z=+0.020）、红在右（z=-0.020）
  _termWorld(which) {
    const cx = this.carrier.position.x;
    return which === 'red' ? V3(cx + 0.0446, 0.208, -0.020) : V3(cx + 0.0446, 0.208, 0.020);
  }

  _buildCables(mode) {
    if (this.cableGroup) {
      this.cableGroup.traverse((o) => { if (o.isMesh) o.geometry.dispose(); });
      this.scene.remove(this.cableGroup);
    }
    const G = new THREE.Group();
    this.cableGroup = G;
    this.scene.add(G);
    if (!mode || mode === 'none') return;
    if (!this.cableRed) {
      this.cableRed = new THREE.MeshStandardMaterial({ color: 0xa12a22, roughness: 0.72, metalness: 0.04 });
      this.cableBlack = new THREE.MeshStandardMaterial({ color: 0x1a1c1f, roughness: 0.78, metalness: 0.04 });
    }
    const J = this.jacksW;
    const LJ = this.loadJacks;
    const T = (which) => this._termWorld(which);
    const REST = 0.0068;

    // 控制台前面板插孔（轴线 +z）：直出 22 mm → 在主机前方下垂 → 落到主机前的落线带 z=apron
    // （主机箱体占 x .45~.87、z<.135，线必须先在 z≥.17 处走过主机投影后再并到车道上）
    const consoleOut = (a, lane, dx = 0, apron = 0.18) => {
      const x1 = a.x + dx;
      const az = Math.max(lane, apron);
      const y2 = Math.max(0.024, a.y - Math.min(0.022, Math.max(0.004, a.y - 0.026)));
      const yMid = Math.max(0.024, a.y - 0.085);
      return [
        a.clone(),
        V3(a.x, a.y, a.z + 0.022),
        V3(x1, y2, a.z + 0.044),
        V3(x1, yMid, Math.max(a.z + 0.048, az + 0.030)),
        V3(x1, 0.016, az + 0.010),
        V3(x1, REST, az),
      ];
    };
    // 在桌面落线带 az 上先向左走出主机投影（x < 主机左缘 −30 mm），再平滑并到目标车道 lane
    const toLane = (pts, lane) => {
      const p = pts[pts.length - 1];
      const az = p.z;
      if (Math.abs(az - lane) < 0.004) return;
      const x0 = p.x;
      const xt1 = Math.min(x0 - 0.05, CX - CW / 2 - 0.030);
      const xt2 = xt1 - 0.090;
      pts.push(V3((x0 + xt1) / 2, REST, az));
      pts.push(V3(xt1, REST, az));
      pts.push(V3((xt1 + xt2) / 2, REST, (az + lane) / 2));
      pts.push(V3(xt2, REST, lane));
    };
    // 车道 → 试件背后接线柱（装在电池板/光探头背盖上，轴 +x；遮光罩装/不装同一位置）：
    // 先沿车道到试件后方，再在夹槽后方竖直升高、同时把 z 从车道横移到目标柱位，最后沿 −x 插进柱端
    // 红线柱在 z=-0.020（更靠后）且升段 x 更大，黑线升段靠前 —— 两根线在柱后不交叉
    const backX = (t, xBias = 0) => t.x + (t.z < 0 ? 0.090 : 0.062) + xBias;
    const backTail = (t, lane, xBias = 0) => {
      const f = (k) => lane + (t.z - lane) * k;
      const xr = Math.max(backX(t, xBias), t.x + 0.056);
      return [
        V3(xr, 0.040, lane),
        V3(xr + 0.003, 0.100, f(0.42)),
        V3(xr, 0.170, f(0.88)),
        V3(xr - 0.004, t.y + 0.003, t.z),
        V3(t.x + 0.024, t.y, t.z),
        V3(t.x + 0.008, t.y, t.z),
        t.clone(),
      ];
    };
    const laneEndX = (t, xBias = 0) => Math.max(backX(t, xBias), t.x + 0.056);
    // 沿桌面车道补控制点（每次最多 0.24 m，保证长线贴着桌面走）
    const laneRun = (pts, xEnd, lane) => {
      const x0 = pts[pts.length - 1].x;
      const d = xEnd - x0;
      if (Math.abs(d) < 0.004) return;
      // 每段 ≤ 0.14 m：紧接拐点也马上回到直线车道，避免 CatmullRom 在长直段上因入口斜率继续外鼓
      const n = Math.max(1, Math.min(8, Math.ceil(Math.abs(d) / 0.14)));
      for (let i = 1; i <= n; i++) pts.push(V3(x0 + d * (i / n), REST, lane));
    };
    // 控制台插孔 → 电池背后接线柱
    const c2term = (a, which, lane, { dx = 0, xBias = 0, apron = 0.18 } = {}) => {
      const t = T(which);
      const pts = consoleOut(a, lane, dx, apron);
      toLane(pts, lane);
      laneRun(pts, laneEndX(t, xBias), lane);
      for (const p of backTail(t, lane, xBias)) pts.push(p);
      return pts;
    };
    // 负载箱插孔在箱顶左侧（轴 +y）：从箱后沿桌面绕到箱背，翻过背缘后竖直插入
    const toLoadTail = (b, xShift = 0) => {
      const xc = b.x + xShift;
      return [
        V3(xc, 0.030, 0.222),
        V3(xc, 0.088, 0.236),
        V3(xc, 0.106, 0.264),
        V3((xc + b.x) / 2, 0.112, (0.264 + b.z) / 2),
        V3(b.x, 0.114, b.z),
        b.clone(),
      ];
    };
    const fromLoadHead = (b, lane, xShift = 0) => {
      const xc = b.x + xShift;
      return [
        b.clone(),
        V3(b.x, 0.114, b.z),
        V3((xc + b.x) / 2, 0.112, (0.264 + b.z) / 2),
        V3(xc, 0.106, 0.264),
        V3(xc, 0.088, 0.236),
        V3(xc, 0.030, 0.222),
        V3(xc, REST, lane),
      ];
    };
    // 控制台插孔 → 负载箱插孔
    const c2load = (a, which, lane, dx = 0, xShift = 0) => {
      const b = LJ[which];
      const pts = consoleOut(a, lane, dx, lane);
      toLane(pts, lane);
      laneRun(pts, b.x + xShift, lane);
      for (const p of toLoadTail(b, xShift)) pts.push(p);
      return pts;
    };
    // 负载箱插孔 → 电池背后接线柱
    const load2term = (which, toWhich, lane, xShift = 0, xBias = 0) => {
      const b = LJ[which];
      const t = T(toWhich);
      const pts = fromLoadHead(b, lane, xShift);
      laneRun(pts, laneEndX(t, xBias), lane);
      for (const p of backTail(t, lane, xBias)) pts.push(p);
      return pts;
    };
    // 控制台同列上下两插孔之间（电流表黑 → 电压源黑）：从面板右侧绕一个小 C 形回到桌面
    const c2c = (a, b, bulge = 0.042) => {
      const xR = a.x + bulge;
      return [
        a.clone(),
        V3(a.x, a.y, a.z + 0.024),
        V3(a.x + 0.016, a.y - 0.014, a.z + 0.046),
        V3(xR, a.y - 0.058, a.z + 0.064),
        V3(xR + 0.004, 0.092, a.z + 0.070),
        V3(xR + 0.004, 0.032, a.z + 0.068),
        V3(xR - 0.008, REST, a.z + 0.052),
        V3(b.x + 0.014, 0.016, a.z + 0.040),
        V3(b.x, b.y, b.z + 0.028),
        b.clone(),
      ];
    };

    const add = (pts, color) => this._addCable(G, pts, color);

    if (mode === 'dark') {
      // 电压源 + → 负载箱红；负载箱黑 → 电池 +（遮光罩红插孔）；电池 − → 电流表红；
      // 电流表黑 → 电压源 −；电压表红/黑并接电池 +/−
      add(c2load(J.source.red, 'red', 0.218, -0.034, -0.020), 'red');
      add(load2term('black', 'red', 0.180, 0.026, 0.004), 'red');
      add(c2term(J.current.red, 'black', 0.130, { dx: 0.010, xBias: 0.004, apron: 0.180 }), 'black');
      add(c2c(J.current.black, J.source.black), 'black');
      add(c2term(J.voltage.red, 'red', 0.150, { dx: -0.016, xBias: -0.004, apron: 0.200 }), 'red');
      add(c2term(J.voltage.black, 'black', 0.110, { dx: -0.030, xBias: -0.004, apron: 0.160 }), 'black');
    } else if (mode === 'probe') {
      // 光探头 → 光强输入
      add(c2term(J.light.red, 'red', 0.104, { dx: -0.016, xBias: -0.004, apron: 0.160 }), 'red');
      add(c2term(J.light.black, 'black', 0.128, { dx: -0.030, xBias: 0.004, apron: 0.180 }), 'black');
    } else if (mode === 'voc') {
      // 开路电压：电压表直接并接电池两端
      add(c2term(J.voltage.red, 'red', 0.104, { dx: -0.016, xBias: -0.004, apron: 0.160 }), 'red');
      add(c2term(J.voltage.black, 'black', 0.128, { dx: -0.030, xBias: 0.004, apron: 0.180 }), 'black');
    } else if (mode === 'isc') {
      // 短路电流：电流表直接并在电池两端
      add(c2term(J.current.red, 'red', 0.104, { dx: -0.016, xBias: -0.004, apron: 0.160 }), 'red');
      add(c2term(J.current.black, 'black', 0.128, { dx: -0.030, xBias: 0.004, apron: 0.180 }), 'black');
    } else if (mode === 'load') {
      // 电池 + → 负载箱红；负载箱黑 → 电流表红；电流表黑 → 电池 −；电压表并接电池 +/−
      add(c2load(J.current.red, 'black', 0.218, -0.034, 0.026), 'black');
      add(load2term('red', 'red', 0.160, -0.020, 0.004), 'red');
      add(c2term(J.current.black, 'black', 0.140, { dx: -0.008, xBias: 0.004, apron: 0.200 }), 'black');
      add(c2term(J.voltage.red, 'red', 0.100, { dx: -0.016, xBias: -0.004, apron: 0.160 }), 'red');
      add(c2term(J.voltage.black, 'black', 0.120, { dx: -0.030, xBias: -0.004, apron: 0.180 }), 'black');
    }
  }

  // ═══════════════════════════════════════════ 数码屏
  _paintDisplays(force = false) {
    const { dispI, dispV } = this.state;
    const key = `${dispI.value}|${dispI.range}|${dispI.over}|${dispV.value}|${dispV.range}|${dispV.over}`;
    if (!force && key === this._dispKey) return;
    this._dispKey = key;
    drawMeter(this.dispTop.cv, meterCells('I', dispI.value, dispI.range, dispI.over));
    this.dispTop.tex.needsUpdate = true;
    const kind = this.state.convActive === 'light' ? 'P' : 'V';
    drawMeter(this.dispBot.cv, meterCells(kind, dispV.value, dispV.range, dispV.over));
    this.dispBot.tex.needsUpdate = true;
  }

  // ═══════════════════════════════════════════ 更新
  update(s = {}) {
    const st = this.state;
    const prevX = this.carrier.position.x;
    Object.assign(st, s);
    const nx = carX(st.dist);
    this.carrier.position.x = nx;
    if (Math.abs(nx - prevX) > 1e-6 && this.viewName === 'rail' && !this.camAnim) {
      const dx = nx - prevX;
      this.camera.position.x += dx;
      this.controls.target.x += dx;
    }

    // 安装态：探头 / 电池板 / 遮光罩
    const isProbe = st.attach === 'probe';
    this.cellUnit.visible = !isProbe;
    this.probeUnit.visible = isProbe;
    this.coverGroup.visible = !!st.cover && !isProbe;
    if (this._cellShown !== st.cell && this.cellTex[st.cell]) {
      this._cellShown = st.cell;
      this.cellFaceMat.map = this.cellTex[st.cell];
      this.cellFaceMat.needsUpdate = true;
    }

    // 光源
    const glow = st.lampOn ? clamp(st.lampGlow, 0, 1) : 0;
    this._glow = glow;
    if (this.lampLight) this.lampLight.intensity = 2.9 * glow;
    if (this.reflectorMat) {
      const c = 0.27 + 0.73 * glow;
      this.reflectorMat.color.setRGB(c, c * 0.98, c * 0.92);
    }
    if (this.lampGlowMat) this.lampGlowMat.opacity = 0.92 * glow;

    // 光束长度跟着滑动支架走
    const len = Math.max(0.06, nx - BEAM_X - 0.004);
    this.beam.position.set(BEAM_X + len / 2, LAMP_Y, 0);
    this.beam.scale.set(1, len, 1);
    this._paintBeam();
    if (this.cellFaceMat) this.cellFaceMat.emissiveIntensity = 0.18 + 0.55 * glow;

    // 面板旋钮 / 指示灯
    if (this.lightKnob) this.lightKnob.rotation.z = (st.lightRange === 200 ? 32 : 150) * D2R;
    if (this.voltKnob) this.voltKnob.rotation.z = (210 - 270 * clamp(st.sourceV / 8, 0, 1)) * D2R;
    if (this.loadKnobs) {
      for (const key of ['1000', '100', '10', '1']) {
        const d = clamp((st.loadDigits && st.loadDigits[key]) | 0, 0, 9);
        this.loadKnobs[key].rotation.y = (-135 - 36 * d) * D2R;
      }
    }
    if (this.ledLight) this.ledLight.material.color.setHex(st.convActive === 'light' ? 0xff3d2a : 0x3a1714);
    if (this.ledVolt) this.ledVolt.material.color.setHex(st.convActive === 'voltage' ? 0xff3d2a : 0x3a1714);

    this._paintDisplays();

    // 接线随子实验 / 距离 / 遮光罩 / 安装物变化
    const ck = `${st.wiring}|${st.dist}|${st.cover ? 1 : 0}|${st.attach}`;
    if (ck !== this._cableKey) {
      this._cableKey = ck;
      this._buildCables(st.wiring);
    }
  }

  // ═══════════════════════════════════════════ 三维点击
  _bindPick() {
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    let dx = 0, dy = 0, armed = false;
    const resolve = (obj) => {
      let o = obj;
      let pick = null;
      while (o) { if (o.userData && o.userData.pick) { pick = o.userData.pick; break; } o = o.parent; }
      return pick;
    };
    const hitAt = (e) => {
      const r = this.canvas.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, this.camera);
      const hits = ray.intersectObjects(this.pickables, true);
      if (!hits.length) return null;
      let o = hits[0].object;
      while (o) { if (o.userData && o.userData.pick) return o.userData.pick; o = o.parent; }
      return null;
    };
    this.canvas.addEventListener('pointerdown', (e) => { dx = e.clientX; dy = e.clientY; armed = true; });
    this.canvas.addEventListener('pointerup', (e) => {
      if (!armed) return;
      armed = false;
      if (Math.hypot(e.clientX - dx, e.clientY - dy) > 6) return;
      const pick = hitAt(e);
      if (pick) this.onPick?.(pick);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      this.canvas.style.cursor = hitAt(e) ? 'pointer' : '';
    });
  }

  // ═══════════════════════════════════════════ 视角
  setView(name) {
    const cx = this.carrier.position.x;
    const V = {
      iso: { p: [0.62, 0.94, 2.12], t: [0.08, 0.10, 0.02] },
      rail: { p: [Math.max(cx - 0.28, -0.43), 0.32, 0.55], t: [cx + 0.015, 0.150, 0.02] },
      console: { p: [0.76, 0.315, 0.78], t: [0.648, 0.146, 0.105] },
      load: { p: [0.33, 0.355, 0.715], t: [0.158, 0.068, 0.328] },
    }[name];
    if (!V) return;
    this.viewName = name;
    this.camAnim = {
      from: this.camera.position.clone(), to: V3(...V.p),
      tFrom: this.controls.target.clone(), tTo: V3(...V.t),
      f: 0, dur: 36,
    };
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
    // 卤钨灯热惯性：亮度轻微呼吸（不影响读数，只做视觉）
    if (this._glow > 0.01) {
      const pulse = 1 + 0.018 * Math.sin(this.time * 6.3);
      if (this.lampLight) this.lampLight.intensity = 2.9 * this._glow * pulse;
      if (this.lampGlowMat) this.lampGlowMat.opacity = 0.92 * this._glow * pulse;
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
