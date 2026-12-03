/**
 * 冷却法测金属的比热容 —— 三维装置
 *
 *   左后：**立式管式加热炉**（炉膛可发红光，顶盖可开合，侧面温控表）
 *   左前：**电子天平**（称两个样品的质量）
 *   右前：**冷却架**（石棉板 + 四脚支架，两个样品并排立在上面）
 *   右后：**双通道数字温度计**（CH1 铜 / CH2 待测，屏幕实时显示）
 *
 * 样品的三个位置：天平秤盘 → 炉膛 → 冷却架。移动走「抬高 → 平移 → 落下」的折线，
 * 不会穿过炉壁。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { INSTR, MAT_NAME, massOf, clamp } from '../core/calorimetry.js';
import { theme } from '../ui/theme.js';

const FUR = { x: -0.30, z: -0.08, r: 0.065, h: 0.22, bore: 0.032 };
const BAL = { x: -0.14, y: 0.05, z: 0.21, w: 0.16, d: 0.14 };
const RACK = { x: 0.12, y: 0.042, z: 0.15, w: 0.20, d: 0.13 };
const MET = { x: 0.33, z: -0.15 };

const SAMPLE_R = 0.010;
const SAMPLE_H = 0.030;

/** 三个停留点 */
const SPOT = {
  pan: [[BAL.x - 0.020, BAL.y + 0.011, BAL.z], [BAL.x + 0.020, BAL.y + 0.011, BAL.z]],
  furnace: [[FUR.x, 0.074, FUR.z - 0.015], [FUR.x, 0.074, FUR.z + 0.015]],
  rack: [[RACK.x - 0.040, RACK.y, RACK.z], [RACK.x + 0.040, RACK.y, RACK.z]],
};

const BASE_COLOR = { Cu: 0xb87333, Fe: 0x8d949c, Al: 0xc7d0d8 };

export class HeatBench {
  constructor(canvas) {
    this.canvas = canvas;
    this.disposed = false;
    this.time = 0;
    this.moving = false;
    this._mats = [];
    this._pick = [];
    this.state = {
      mat: 'Fe',
      phase: 'pan',        // pan | loading | furnace | heating | cooling | done
      Tfurn: INSTR.Tamb,
      heat: 0,             // 炉子亮度 0~1
      tCu: INSTR.Tamb,
      tx: INSTR.Tamb,
      lid: 0,              // 0 关 / 1 开
      weighing: false,
      mText: '',
      t: 0,
      cool: 0,             // 冷却进度（颜色用）
    };

    this._initRenderer();
    this._initScene();
    this._buildTable();
    this._buildFurnace();
    this._buildBalance();
    this._buildRack();
    this._buildMeter();
    this._buildSamples();
    this._buildCables();

    this.setSampleMat('Fe');
    this.toPan(false);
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
    this.renderer.toneMappingExposure = 1.12;
  }

  _initScene() {
    const w = this.canvas.clientWidth || 900;
    const h = this.canvas.clientHeight || 620;
    this.scene = new THREE.Scene();
    this._makeEnv();
    this.camera = new THREE.PerspectiveCamera(38, w / h, 0.01, 60);
    this.camera.position.set(0.62, 0.58, 1.02);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 0.26;
    this.controls.maxDistance = 4;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(0.01, 0.09, 0.00);

    const S = theme.scene;
    this.hemi = new THREE.HemisphereLight(0xbfd8e8, 0x101820, S.hemi);
    this.scene.add(this.hemi);

    this.keyLight = new THREE.DirectionalLight(0xffffff, S.key);
    this.keyLight.position.set(0.9, 1.7, 1.2);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 0.2;
    this.keyLight.shadow.camera.far = 4;
    const d = 0.8;
    Object.assign(this.keyLight.shadow.camera, { left: -d, right: d, top: d, bottom: -d });
    this.keyLight.shadow.bias = -0.0012;
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(0x7fd8ff, S.rim);
    this.rimLight.position.set(-1.1, 0.9, -0.9);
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

  /** 一张竖直渐变的等距柱状环境图 —— 高金属度的件没有环境反射会渲染成纯黑 */
  _makeEnv() {
    const light = theme.name === 'light';
    const cv = document.createElement('canvas');
    cv.width = 64; cv.height = 32;
    const c = cv.getContext('2d');
    const g = c.createLinearGradient(0, 0, 0, 32);
    if (light) {
      g.addColorStop(0, '#ffffff'); g.addColorStop(0.45, '#dfe8ef'); g.addColorStop(1, '#9fb0bd');
    } else {
      g.addColorStop(0, '#8fa8bb'); g.addColorStop(0.42, '#33414d'); g.addColorStop(1, '#0a1015');
    }
    c.fillStyle = g;
    c.fillRect(0, 0, 64, 32);
    // 一盏"侧窗"高光，让圆柱面上有一条竖向亮带
    c.fillStyle = light ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.55)';
    c.fillRect(44, 4, 8, 10);
    const tex = new THREE.CanvasTexture(cv);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    if (this.envTex) this.envTex.dispose();
    this.envTex = tex;
    this.scene.environment = tex;
    this.scene.environmentIntensity = light ? 0.55 : 0.75;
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
    this._makeEnv();
    this._makeGrid();
    // ★ 浅色主题：深色金属会变成剪影 → 往白里提，并压低金属度
    const light = theme.name === 'light';
    for (const m of this._mats) {
      if (!m.userData.base) continue;
      m.color.copy(m.userData.base);
      if (light) m.color.lerp(new THREE.Color(0xffffff), 0.22);
      if ('metalness' in m) m.metalness = light ? m.userData.metal * 0.55 : m.userData.metal;
    }
    for (const s of this.samples || []) this._paintSample(s);
    for (const d of this.labels || []) this._paintLabel(d);
    this._paintDisplay(true);
    this._paintFurnace(true);
  }

  // ═══════════════════════════════════════════ 材质小工具
  _reg(mat, baseHex) {
    mat.userData.base = new THREE.Color(baseHex);
    mat.userData.metal = 'metalness' in mat ? mat.metalness : 0;
    this._mats.push(mat);
    return mat;
  }

  _metal(color = 0x39434c, rough = 0.55, metal = 0.72) {
    return this._reg(new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal }), color);
  }

  _plastic(color = 0x232c33, rough = 0.72) {
    return this._reg(new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.18 }), color);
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

  _edge(geo, color = 0x0d141a, op = 0.55) {
    return new THREE.LineSegments(
      new THREE.EdgesGeometry(geo),
      new THREE.LineBasicMaterial({ color, transparent: true, opacity: op })
    );
  }

  _label(text, x, y, z, capH = 0.008, color = 0xcfe0ea, views = null) {
    const cv = document.createElement('canvas');
    cv.width = 256; cv.height = 64;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const def = { text, cv, tex, color: new THREE.Color(color), views };
    this._paintLabel(def);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex, transparent: true, depthWrite: false, depthTest: false,
    }));
    const k = capH * (64 / 38);
    sp.scale.set(k * 4, k, 1);
    sp.position.set(x, y, z);
    sp.renderOrder = 4;
    this.scene.add(sp);
    this.labels = this.labels || [];
    def.sp = sp;
    this.labels.push(def);
    return sp;
  }

  /** ★ 浮字要跟主题：浅底上浅灰字等于没有字 */
  _paintLabel(def) {
    const c = def.cv.getContext('2d');
    c.clearRect(0, 0, 256, 64);
    c.font = '700 38px ui-sans-serif, system-ui, "Microsoft YaHei", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const col = theme.name === 'light'
      ? new THREE.Color(0x2f4454)
      : def.color.clone().multiplyScalar(1.0);
    c.fillStyle = '#' + col.getHexString();
    c.fillText(def.text, 128, 34);
    def.tex.needsUpdate = true;
  }

  _buildTable() {
    const top = new THREE.Mesh(
      new THREE.BoxGeometry(1.10, 0.03, 0.66),
      new THREE.MeshStandardMaterial({ color: theme.scene.table, roughness: 0.88, metalness: 0.06 })
    );
    this.tableMat = top.material;
    top.position.y = -0.015;
    top.receiveShadow = true;
    this.scene.add(top);

    const skirt = new THREE.Mesh(
      new THREE.BoxGeometry(1.10, 0.02, 0.66),
      new THREE.MeshStandardMaterial({ color: 0x10171d, roughness: 0.9 })
    );
    skirt.position.y = -0.04;
    this.scene.add(skirt);
  }

  // ═══════════════════════════════════════════ 加热炉
  _buildFurnace() {
    const g = new THREE.Group();
    g.position.set(FUR.x, 0, FUR.z);
    this.scene.add(g);
    this.furnace = g;

    // 底座
    const plinth = this._box(0.17, 0.020, 0.17, this._plastic(0x2a333b, 0.7));
    plinth.position.y = 0.010;
    g.add(plinth);

    // 外壳（略带锥度的圆筒）
    const shellMat = this._metal(0x626e79, 0.52, 0.5);
    const shell = new THREE.Mesh(new THREE.CylinderGeometry(FUR.r, FUR.r * 1.02, FUR.h, 44), shellMat);
    shell.position.y = 0.02 + FUR.h / 2;
    shell.castShadow = true;
    shell.receiveShadow = true;
    g.add(shell);
    // 外壳上的两道箍
    for (const yy of [0.045, 0.225]) {
      const hoop = new THREE.Mesh(new THREE.TorusGeometry(FUR.r + 0.001, 0.0022, 8, 48), this._metal(0x6d7883, 0.42, 0.7));
      hoop.rotation.x = Math.PI / 2;
      hoop.position.y = yy;
      g.add(hoop);
    }
    // 顶面环（炉口）
    const collar = new THREE.Mesh(new THREE.TorusGeometry(FUR.r, 0.004, 10, 44), this._metal(0x8d9aa5, 0.4, 0.75));
    collar.rotation.x = Math.PI / 2;
    collar.position.y = 0.24;
    g.add(collar);

    // 炉膛（内壁 + 底部托盘）
    this.boreMat = new THREE.MeshBasicMaterial({ color: 0x1a100b, side: THREE.BackSide });
    const bore = new THREE.Mesh(
      new THREE.CylinderGeometry(FUR.bore, FUR.bore, FUR.h - 0.01, 32, 1, true),
      this.boreMat
    );
    bore.position.y = 0.02 + FUR.h / 2;
    g.add(bore);
    const bottom = new THREE.Mesh(
      new THREE.CircleGeometry(FUR.bore, 32),
      new THREE.MeshBasicMaterial({ color: 0x241610 })
    );
    bottom.rotation.x = -Math.PI / 2;
    bottom.position.y = 0.074;
    g.add(bottom);
    this.boreBottom = bottom;

    // 炉膛里的热辉光（点光）
    this.heatLight = new THREE.PointLight(0xff6a20, 0, 0.085, 2);
    this.heatLight.position.set(0, 0.115, 0);
    g.add(this.heatLight);

    // 顶盖（可开合）
    this.lid = new THREE.Group();
    this.lid.position.set(0, 0.245, 0);
    g.add(this.lid);
    const lidDisc = this._cyl(FUR.r + 0.004, 0.012, this._metal(0x5a656f, 0.46, 0.66), 'y', 44);
    lidDisc.position.y = 0.006;
    this.lid.add(lidDisc);
    const knob = this._cyl(0.008, 0.022, this._metal(0x8d9aa5, 0.36, 0.7), 'y', 16);
    knob.position.y = 0.022;
    this.lid.add(knob);
    const knobCap = new THREE.Mesh(new THREE.SphereGeometry(0.009, 16, 12), this._plastic(0x2b333a, 0.6));
    knobCap.position.y = 0.033;
    this.lid.add(knobCap);

    // 前侧的观察窗：一圈法兰 + 里面的暖色玻璃（样品加热时透出一点光）
    const port = new THREE.Mesh(
      new THREE.TorusGeometry(0.017, 0.0030, 10, 36),
      this._metal(0x8d9aa5, 0.38, 0.75)
    );
    port.position.set(0, 0.112, FUR.r + 0.001);
    g.add(port);
    this.viewGlass = new THREE.Mesh(
      new THREE.CircleGeometry(0.0165, 32),
      new THREE.MeshBasicMaterial({ color: 0x120c08 })
    );
    this.viewGlass.position.set(0, 0.112, FUR.r + 0.0012);
    g.add(this.viewGlass);

    // 侧面的温控表
    const ctrl = this._box(0.070, 0.096, 0.104, this._plastic(0x252e36, 0.68));
    ctrl.position.set(FUR.r + 0.033, 0.118, 0);
    g.add(ctrl);
    this.ctrlBox = ctrl;
    const ctrlEdge = this._edge(new THREE.BoxGeometry(0.070, 0.096, 0.104), 0x0d141a, 0.5);
    ctrlEdge.position.copy(ctrl.position);
    g.add(ctrlEdge);

    const fc = document.createElement('canvas');
    fc.width = 256; fc.height = 160;
    const fTex = new THREE.CanvasTexture(fc);
    fTex.colorSpace = THREE.SRGBColorSpace;
    fTex.minFilter = THREE.LinearFilter;
    const fPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(0.050, 0.031),
      new THREE.MeshBasicMaterial({ map: fTex })
    );
    fPlane.position.set(FUR.r + 0.069, 0.138, 0);
    fPlane.rotation.y = Math.PI / 2;
    g.add(fPlane);
    this.fCvs = fc;
    this.fTex = fTex;
    this.fKey = null;

    // 一个小旋钮 + 指示灯
    const knob2 = this._cyl(0.009, 0.010, this._metal(0xb9c4cd, 0.34, 0.7), 'x', 20);
    knob2.position.set(FUR.r + 0.070, 0.098, 0.026);
    g.add(knob2);
    const led = new THREE.Mesh(
      new THREE.CircleGeometry(0.0032, 14),
      new THREE.MeshBasicMaterial({ color: 0x2a3a44 })
    );
    led.position.set(FUR.r + 0.0702, 0.098, -0.026);
    led.rotation.y = Math.PI / 2;
    g.add(led);
    this.fLed = led;

    this._label('加热炉', FUR.x + 0.01, 0.288, FUR.z + 0.03, 0.0072, 0xa8c6d8, ['iso', 'furnace', 'rack']);
  }

  _paintFurnace(force = false) {
    const key = `${Math.round(this.state.Tfurn)}|${this.state.heat.toFixed(2)}`;
    if (!force && key === this.fKey) return;
    this.fKey = key;
    const c = this.fCvs.getContext('2d');
    const W = this.fCvs.width, H = this.fCvs.height;
    c.fillStyle = '#08110d';
    c.fillRect(0, 0, W, H);
    const on = this.state.heat > 0.02;
    c.fillStyle = on ? '#7dffc0' : '#2d4a40';
    c.font = '700 54px ui-monospace, Consolas, monospace';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(`${Math.round(this.state.Tfurn)}`, W / 2, 62);
    c.font = '600 24px ui-monospace, Consolas, monospace';
    c.fillStyle = 'rgba(140,240,190,0.7)';
    c.fillText('PV / °C', W / 2, 104);
    c.fillStyle = on ? 'rgba(125,255,192,0.75)' : 'rgba(80,110,100,0.7)';
    c.font = '600 20px ui-monospace, Consolas, monospace';
    c.fillText(on ? 'HEAT' : 'OFF', W / 2, 136);
    this.fTex.needsUpdate = true;
  }

  // ═══════════════════════════════════════════ 电子天平
  _buildBalance() {
    const g = new THREE.Group();
    g.position.set(BAL.x, 0, BAL.z);
    this.scene.add(g);
    this.balance = g;

    const body = this._box(BAL.w, BAL.y, BAL.d, this._plastic(0x2b343c, 0.66));
    body.position.y = BAL.y / 2;
    g.add(body);
    const edge = this._edge(new THREE.BoxGeometry(BAL.w, BAL.y, BAL.d), 0x0b1116, 0.6);
    edge.position.y = BAL.y / 2;
    g.add(edge);

    // 秤盘
    const stem = this._cyl(0.012, 0.008, this._metal(0x9aa6b1, 0.4, 0.7), 'y', 20);
    stem.position.y = BAL.y + 0.004;
    g.add(stem);
    const pan = this._cyl(0.043, 0.005, this._metal(0x9aa5ae, 0.42, 0.5), 'y', 40);
    pan.position.y = BAL.y + 0.008;
    g.add(pan);
    const panRim = new THREE.Mesh(new THREE.TorusGeometry(0.043, 0.0014, 8, 44), this._metal(0x8d9aa5, 0.4, 0.7));
    panRim.rotation.x = Math.PI / 2;
    panRim.position.y = BAL.y + 0.0105;
    g.add(panRim);

    // 显示屏（前面 +z）
    const cv = document.createElement('canvas');
    cv.width = 256; cv.height = 96;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(0.062, 0.023), new THREE.MeshBasicMaterial({ map: tex }));
    plane.position.set(-0.030, BAL.y * 0.42, BAL.d / 2 + 0.0015);
    g.add(plane);
    this.bCvs = cv;
    this.bTex = tex;
    this.bKey = null;

    // 三个小按键
    for (let i = 0; i < 3; i++) {
      const b = this._box(0.016, 0.006, 0.008, this._plastic(0x39434b, 0.6));
      b.position.set(0.036 + (i - 1) * 0.020, BAL.y * 0.45, BAL.d / 2 + 0.003);
      g.add(b);
    }

    this._label('电子天平', BAL.x, 0.115, BAL.z, 0.0072, 0xa8c6d8, ['iso']);
  }

  _paintBalance(force = false) {
    const txt = this.state.mText || '0.00';
    const key = `${txt}|${this.state.weighing}`;
    if (!force && key === this.bKey) return;
    this.bKey = key;
    const c = this.bCvs.getContext('2d');
    const W = this.bCvs.width, H = this.bCvs.height;
    c.fillStyle = '#07100c';
    c.fillRect(0, 0, W, H);
    c.fillStyle = '#7dffc0';
    c.font = '700 52px ui-monospace, Consolas, monospace';
    c.textAlign = 'right';
    c.textBaseline = 'middle';
    c.fillText(txt, W - 46, H / 2 + 2);
    c.font = '600 26px ui-monospace, Consolas, monospace';
    c.fillStyle = 'rgba(125,255,192,0.7)';
    c.textAlign = 'left';
    c.fillText('g', W - 34, H / 2 + 4);
    if (this.state.weighing) {
      c.fillStyle = 'rgba(255,209,102,0.9)';
      c.beginPath();
      c.arc(20, 16, 5, 0, Math.PI * 2);
      c.fill();
    }
    this.bTex.needsUpdate = true;
  }

  // ═══════════════════════════════════════════ 冷却架
  _buildRack() {
    const g = new THREE.Group();
    g.position.set(RACK.x, 0, RACK.z);
    this.scene.add(g);
    this.rack = g;

    // 石棉板
    const board = this._box(RACK.w, 0.012, RACK.d, new THREE.MeshStandardMaterial({
      color: 0xe4dfcd, roughness: 0.92, metalness: 0.02,
    }));
    this._reg(board.material, 0xe4dfcd);
    board.position.y = RACK.y - 0.006;
    g.add(board);
    // 板面上的细纹（几条浅槽）
    for (let i = 0; i < 3; i++) {
      const line = this._box(RACK.w * 0.86, 0.0006, 0.0016, new THREE.MeshBasicMaterial({ color: 0xbfb9a8 }));
      line.position.set(0, RACK.y + 0.0005, -0.035 + i * 0.035);
      g.add(line);
    }
    // 四脚
    const legMat = this._metal(0x8d9aa5, 0.42, 0.7);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const leg = this._cyl(0.0035, 0.030, legMat, 'y', 12);
        leg.position.set(sx * (RACK.w / 2 - 0.012), 0.015, sz * (RACK.d / 2 - 0.012));
        g.add(leg);
      }
    }

    this._label('冷却架', RACK.x, 0.115, RACK.z, 0.0072, 0xa8c6d8, ['iso', 'rack']);
  }

  // ═══════════════════════════════════════════ 双通道数字温度计
  _buildMeter() {
    const g = new THREE.Group();
    g.position.set(MET.x, 0, MET.z);
    g.rotation.y = 0.26;
    this.scene.add(g);
    this.meter = g;

    const W = 0.20, H = 0.10, D = 0.10;
    const body = this._box(W, H, D, this._plastic(0x252e36, 0.68));
    body.position.y = H / 2 + 0.004;
    g.add(body);
    const edge = this._edge(new THREE.BoxGeometry(W, H, D), 0x0d141a, 0.55);
    edge.position.y = H / 2 + 0.004;
    g.add(edge);

    const cv = document.createElement('canvas');
    cv.width = 512; cv.height = 208;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(0.164, 0.067),
      new THREE.MeshBasicMaterial({ map: tex })
    );
    plane.position.set(-0.004, 0.066, D / 2 + 0.002);
    g.add(plane);
    const frame = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.PlaneGeometry(0.168, 0.071)),
      new THREE.LineBasicMaterial({ color: 0x0a1014 })
    );
    frame.position.copy(plane.position);
    frame.position.z += 0.0004;
    g.add(frame);
    this.mCvs = cv;
    this.mTex = tex;
    this.mKey = null;

    // 右下的两个拨钮
    for (let i = 0; i < 2; i++) {
      const b = this._cyl(0.0055, 0.008, this._metal(0xb9c4cd, 0.34, 0.7), 'z', 18);
      b.position.set(0.072, 0.030, D / 2 + 0.003);
      b.position.x += (i - 0.5) * 0.0;
      b.position.y = 0.026 + i * 0.016;
      g.add(b);
    }
    // 型号丝印
    this._label('数字温度计', MET.x + 0.03, 0.155, MET.z - 0.02, 0.0072, 0xa8c6d8, ['iso', 'rack', 'meter']);
  }

  _paintDisplay(force = false) {
    const s = this.state;
    const key = `${s.tCu.toFixed(1)}|${s.tx.toFixed(1)}|${s.phase}|${s.mat}`;
    if (!force && key === this.mKey) return;
    this.mKey = key;

    const c = this.mCvs.getContext('2d');
    const W = this.mCvs.width, H = this.mCvs.height;
    c.fillStyle = '#04120c';
    c.fillRect(0, 0, W, H);
    // 扫描纹
    c.fillStyle = 'rgba(60,180,120,0.05)';
    for (let y = 0; y < H; y += 7) c.fillRect(0, y, W, 2);

    const row = (ch, label, val, y) => {
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.fillStyle = 'rgba(140,240,190,0.62)';
      c.font = '600 26px ui-monospace, Consolas, monospace';
      c.fillText(ch, 16, y);
      c.fillStyle = 'rgba(140,240,190,0.45)';
      c.font = '500 20px ui-sans-serif, "Microsoft YaHei", sans-serif';
      c.fillText(label, 66, y + 1);
      c.textAlign = 'right';
      c.fillStyle = '#7dffc0';
      c.font = '700 62px ui-monospace, Consolas, monospace';
      c.fillText(val.toFixed(1), W - 74, y);
      c.textAlign = 'left';
      c.fillStyle = 'rgba(140,240,190,0.6)';
      c.font = '600 24px ui-monospace, Consolas, monospace';
      c.fillText('°C', W - 66, y + 2);
    };
    row('CH1', '铜', s.tCu, 58);
    row('CH2', s.mat === 'Al' ? '铝' : '铁', s.tx, 140);

    const st = s.phase === 'heating' ? 'HEATING'
      : s.phase === 'cooling' ? 'COOLING'
        : s.phase === 'furnace' ? 'SOAK' : (s.phase === 'pan' ? 'STANDBY' : 'DONE');
    c.fillStyle = 'rgba(125,255,192,0.75)';
    c.font = '600 20px ui-monospace, Consolas, monospace';
    c.textAlign = 'right';
    c.textBaseline = 'bottom';
    c.fillText(st, W - 14, H - 8);
    this.mTex.needsUpdate = true;
  }

  // ═══════════════════════════════════════════ 样品
  _buildSamples() {
    this.samples = [];
    for (let i = 0; i < 2; i++) {
      const mat = i === 0 ? 'Cu' : this.state.mat;
      const g = new THREE.Group();
      const bodyMat = new THREE.MeshStandardMaterial({
        color: BASE_COLOR[mat], roughness: 0.40, metalness: 0.58,
        emissive: new THREE.Color(0x000000), emissiveIntensity: 1,
      });
      const body = new THREE.Mesh(new THREE.CylinderGeometry(SAMPLE_R, SAMPLE_R, SAMPLE_H, 32), bodyMat);
      body.position.y = SAMPLE_H / 2;
      body.castShadow = true;
      body.receiveShadow = true;
      g.add(body);

      // 上下倒角圈（看得出是精加工件）
      for (const yy of [0.0008, SAMPLE_H - 0.0008]) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(SAMPLE_R - 0.0004, 0.0006, 6, 28), bodyMat);
        ring.rotation.x = Math.PI / 2;
        ring.position.y = yy;
        g.add(ring);
      }

      // 顶面的热电偶焊点 + 引线
      const bead = new THREE.Mesh(
        new THREE.SphereGeometry(0.0016, 12, 10),
        new THREE.MeshStandardMaterial({ color: 0x2b2b2b, roughness: 0.6, metalness: 0.3 })
      );
      bead.position.set(0.003, SAMPLE_H + 0.0012, 0);
      g.add(bead);
      const leadPts = [
        new THREE.Vector3(0.003, SAMPLE_H + 0.0012, 0),
        new THREE.Vector3(0.010, SAMPLE_H + 0.004, 0.004),
        new THREE.Vector3(0.018, SAMPLE_H + 0.002, 0.010),
        new THREE.Vector3(0.022, 0.004, 0.016),
      ];
      const lead = new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(leadPts), 24, 0.0006, 6, false),
        new THREE.MeshStandardMaterial({ color: 0x2f3a42, roughness: 0.7 })
      );
      g.add(lead);

      this.scene.add(g);
      this.samples.push({ group: g, bodyMat, mat, base: new THREE.Color(BASE_COLOR[mat]), walk: null });
      this._paintSample(this.samples[i]);
    }
  }

  setSampleMat(mat) {
    const s = this.samples[1];
    if (!s) return;
    s.mat = mat;
    const c = BASE_COLOR[mat] || BASE_COLOR.Fe;
    s.base.setHex(c);
    this._paintSample(s);
  }

  _paintSample(s) {
    if (!s) return;
    const light = theme.name === 'light';
    const base = s.base.clone();
    if (light) base.lerp(new THREE.Color(0xffffff), 0.08);
    const T = s.mat === 'Cu' ? this.state.tCu : this.state.tx;
    const k = clamp((T - 45) / 55, 0, 1);          // 45 ℃ 起才看得出红
    // ★ 100 ℃ 的金属不会发红：只做极轻的暖色偏移，不做自发光，
    //   否则"冷却到 50 ℃ 还在发红光"，物理上完全不对。
    s.bodyMat.color.copy(base).lerp(new THREE.Color(0xffc9a8), k * 0.10);
    s.bodyMat.emissiveIntensity = 0;
    s.bodyMat.metalness = light ? 0.38 : 0.58;
    s.temp = T;
  }

  // ═══════════════════════════════════════════ 热电偶线
  _buildCables() {
    const mk = (pts, r = 0.0016) => {
      const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.4);
      const m = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 60, r, 6, false),
        new THREE.MeshStandardMaterial({ color: 0x2a333a, roughness: 0.8 })
      );
      m.castShadow = true;
      this.scene.add(m);
      return m;
    };
    // 从温度计背面绕到冷却架后面（样品上的热电偶只是示意，不接这段线）
    this.cableA = mk([
      new THREE.Vector3(MET.x - 0.05, 0.055, MET.z - 0.04),
      new THREE.Vector3(0.27, 0.012, -0.13),
      new THREE.Vector3(0.20, 0.006, -0.02),
      new THREE.Vector3(0.14, 0.006, 0.08),
      new THREE.Vector3(0.12, 0.010, 0.13),
    ]);
    this.cableB = mk([
      new THREE.Vector3(MET.x - 0.02, 0.055, MET.z - 0.05),
      new THREE.Vector3(0.30, 0.010, -0.16),
      new THREE.Vector3(0.24, 0.005, -0.05),
      new THREE.Vector3(0.17, 0.005, 0.06),
      new THREE.Vector3(0.15, 0.009, 0.12),
    ]);
  }

  // ═══════════════════════════════════════════ 移动
  /** 折线移动：pts 是目标路点（最后一站是终点） */
  _walk(s, pts, dur = 900) {
    const list = [s.group.position.clone(), ...pts.map((p) => new THREE.Vector3(...p))];
    const cum = [0];
    for (let i = 1; i < list.length; i++) cum.push(cum[i - 1] + list[i].distanceTo(list[i - 1]));
    s.walk = { list, cum, total: cum[cum.length - 1] || 1e-6, t0: performance.now(), dur };
    this.moving = true;
  }

  toPan(animate = true) {
    this.samples.forEach((s, i) => {
      const p = SPOT.pan[i];
      if (animate) this._walk(s, [p], 700);
      else s.group.position.set(...p);
    });
    this.setLid(false);
  }

  /** 放入炉膛：先抬到炉口上方，再落下 */
  toFurnace() {
    this.setLid(true);
    this.samples.forEach((s, i) => {
      const p = SPOT.furnace[i];
      const cur = s.group.position;
      this._walk(s, [
        [cur.x, 0.33, cur.z],
        [FUR.x, 0.33, FUR.z + (i ? 0.015 : -0.015)],
        p,
      ], 1400);
    });
    setTimeout(() => this.setLid(false), 900);
  }

  /** 取出 → 冷却架 */
  toRack() {
    this.setLid(true);
    this.samples.forEach((s, i) => {
      const p = SPOT.rack[i];
      this._walk(s, [
        [FUR.x, 0.33, FUR.z + (i ? 0.015 : -0.015)],
        [p[0], 0.30, p[2]],
        p,
      ], 1200);
    });
    setTimeout(() => this.setLid(false), 700);
  }

  setLid(open) {
    this.lidTarget = open ? 1 : 0;
  }

  // ═══════════════════════════════════════════ 状态更新
  update(s = {}) {
    Object.assign(this.state, s);
    const st = this.state;

    // 炉盖开合
    const want = this.lidTarget ?? 0;
    st.lid += (want - st.lid) * 0.16;
    this.lid.position.y = 0.245 + st.lid * 0.075;
    this.lid.rotation.y = st.lid * 0.9;

    // 炉膛亮度
    const h = clamp(st.heat, 0, 1);
    this.boreMat.color.setRGB(
      0.09 + 0.20 * h, 0.055 + 0.10 * h, 0.04 + 0.04 * h
    );
    this.boreBottom.material.color.setRGB(0.13 + 0.18 * h, 0.08 + 0.09 * h, 0.055 + 0.035 * h);
    this.heatLight.intensity = 0.22 * h;
    this.fLed.material.color.setHex(st.heat > 0.05 ? 0xffb347 : 0x2a3a44);
    this._paintFurnace();

    // 样品
    for (const sm of this.samples) this._paintSample(sm);
    this._paintDisplay();
    this._paintBalance();

  }

  animate = () => {
    if (this.disposed) return;
    this._raf = requestAnimationFrame(this.animate);
    this.time += 1 / 60;

    let moving = false;
    for (const s of this.samples) {
      const w = s.walk;
      if (!w) continue;
      const k = clamp((performance.now() - w.t0) / w.dur, 0, 1);
      const e = k * k * (3 - 2 * k);          // smoothstep
      const d = e * w.total;
      let i = 1;
      while (i < w.cum.length - 1 && w.cum[i] < d) i++;
      const seg = w.cum[i] - w.cum[i - 1] || 1;
      const f = clamp((d - w.cum[i - 1]) / seg, 0, 1);
      s.group.position.lerpVectors(w.list[i - 1], w.list[i], f);
      if (k >= 1) { s.group.position.copy(w.list[w.list.length - 1]); s.walk = null; }
      else moving = true;
    }
    this.moving = moving;

    if (this.camAnim) {
      const a = this.camAnim;
      const k = Math.min(1, (performance.now() - a.t0) / a.dur);
      const e = 1 - Math.pow(1 - k, 3);
      this.camera.position.lerpVectors(a.from, a.to, e);
      this.controls.target.lerpVectors(a.tFrom, a.tTo, e);
      if (k >= 1) this.camAnim = null;
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  // ═══════════════════════════════════════════ 视角
  setView(name) {
    for (const d of this.labels || []) {
      if (d.sp && d.views) d.sp.visible = d.views.includes(name);
    }
    const V = {
      iso: { p: [0.60, 0.48, 1.02], t: [0.04, 0.09, 0.01] },
      furnace: { p: [-0.03, 0.38, 0.52], t: [-0.30, 0.13, -0.08] },
      rack: { p: [0.52, 0.40, 0.84], t: [0.23, 0.05, 0.03] },
      meter: { p: [0.50, 0.26, 0.24], t: [0.33, 0.07, -0.14] },
    }[name];
    if (!V) return;
    // ★ 画布越窄（小笔记本、竖屏），水平视野越小 → 把机位按比例往后拉，
    //   否则 1.1 m 长的台面两头会被切掉。
    const tgt = new THREE.Vector3(...V.t);
    const k = clamp(1.40 / Math.max(0.6, this.camera.aspect), 1, 1.62);
    const to = new THREE.Vector3(...V.p).sub(tgt).multiplyScalar(k).add(tgt);
    this.camAnim = {
      from: this.camera.position.clone(),
      to,
      tFrom: this.controls.target.clone(),
      tTo: tgt,
      t0: performance.now(), dur: 460,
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

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this._raf);
    this.controls.dispose();
    this.renderer.dispose();
  }
}
