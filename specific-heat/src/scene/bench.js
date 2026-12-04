/**
 * 用冷却法测金属的比热容 —— 三维装置
 *
 * ★ 本文件的几何**直接复刻**参考版 `bireshang.html`（用户认可的教材图 4-31 版）：
 *   参考模型 1 单位 = 7.5 cm（S = 0.075 m），下面每个零件的坐标/尺寸都是
 *   参考代码里的数字乘 S，只把"人眼不可见"的穿模（胶脚埋进台面、机箱悬空）修掉。
 *
 *   1—加热插座  2—防风筒  3—底板  4—立柱（带齿条）
 *   5—手轮      6—加热装置（φ75×225 空心筒，内 8 圈电热丝）
 *   7—热电偶插座 8—隔热盖  9—数字测试仪  10—保温杯（冰水冷端 0 ℃）
 *
 *   加热装置挂在车架上，转手轮沿立柱升降：降下时套住立在样品台上的样品。
 *   样品 φ18×37（同体积 9.41 cm³），热电偶针从台下穿进样品中心。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { INSTR, BASE_COLOR, clamp } from '../core/calorimetry.js';
import { theme } from '../ui/theme.js';

// ═══════════════════════════════════════════ 复刻比例
const S = 0.075;              // 参考模型 1 单位 = 7.5 cm
const LIFT = 0.0075;          // 胶脚高：底板/机箱都坐在胶脚上（参考版把脚埋进了台面）
const X_OFF = -0.028;         // 整组居中于 0.90×0.56 的台面
const Z_OFF = -0.0375;

const HX = -3.5 * S + X_OFF;  // 加热仪轴线 x
const HZ = Z_OFF;             // 加热仪轴线 z
const MX = 3.0 * S + X_OFF;   // 测试仪 x
const MZ = Z_OFF;
const CX = -0.5 * S + X_OFF;  // 保温杯 x
const CZ = 2.0 * S + Z_OFF;

const BASE_T = 0.3 * S;       // 底板厚
const COL_Z = -1.2 * S;       // 立柱（相对加热仪轴线）
const COL_W = 0.4 * S;
const COL_D = 0.5 * S;
const COL_H = 6.5 * S;
const HEAT_R = 0.5 * S;       // 加热筒半径（φ75）
const HEAT_H = 3.0 * S;       // 加热筒高（225）
const HEAT_UP = 5.00 * S;     // 车架升起（筒底要让开隔热盖 + 提手）
const HEAT_DOWN = LIFT + 2.05 * S;  // 车架降下（筒底停在样品台面）
const SHIELD_R = 1.2 * S;     // 防风筒半径（φ180）
const SHIELD_H = 2.5 * S;
const SHIELD_TOP = LIFT + 2.8 * S;
const PLAT_Y = LIFT + 0.5 * S;   // 样品台中心
const PLAT_H = 0.1 * S;
const PLAT_R = 0.33 * S;      // 样品台 φ50（原来 φ60 比加热筒内腔 φ57 还大，降下时会顶住）
const PLAT_TOP = PLAT_Y + PLAT_H / 2;
const SAMPLE_R = 0.009;       // 样品 φ18（同体积下加高：φ18×37）
const SAMPLE_H = 0.037;       // 高 37 → 9.41 cm³
const COVER_R = 0.78 * S;
const COVER_T = 0.08 * S;
const MET = { x: MX, z: MZ, w: 3.5 * S, h: 1.2 * S, d: 2.0 * S };
const CUP = { x: CX, z: CZ, r: 0.5 * S, h: 1.6 * S };

const BASE_TOP = LIFT + BASE_T;

export class HeatBench {
  constructor(canvas) {
    this.canvas = canvas;
    this.disposed = false;
    this.time = 0;
    this._mats = [];

    this.state = {
      mat: 'Cu',
      phase: 'idle',        // idle | heating | ready | cooling | done
      heat: 0,              // 电热丝通电程度 0~1
      T: INSTR.Tamb,
      E: 0,
      tRun: 0,
      heaterDown: false,
      coverOn: false,
      timing: false,
      loaded: false,        // 样品台上有没有样品（默认只有热电偶针）
    };

    this.heaterY = HEAT_UP;
    this.wheelAngle = 0;

    this._initRenderer();
    this._initScene();
    this._buildTable();
    this._buildHeaterUnit();
    this._buildShield();
    this._buildSample();
    this._buildCover();
    this._buildMeter();
    this._buildCup();
    this._buildWires();

    this.setMat('Cu');
    this.resize();
    this.animate();
  }

  // ═══════════════════════════════════════════ 基础设施
  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
  }

  _initScene() {
    const w = this.canvas.clientWidth || 900;
    const h = this.canvas.clientHeight || 620;
    this.scene = new THREE.Scene();
    this._makeEnv();
    this.camera = new THREE.PerspectiveCamera(38, w / h, 0.01, 60);
    this.camera.position.set(0.62, 0.46, 1.10);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 0.18;
    this.controls.maxDistance = 3;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(-0.02, 0.16, 0.0);

    const S0 = theme.scene;
    this.hemi = new THREE.HemisphereLight(0xbfd8e8, 0x101820, S0.hemi);
    this.scene.add(this.hemi);

    this.keyLight = new THREE.DirectionalLight(0xffffff, S0.key);
    this.keyLight.position.set(0.9, 1.6, 1.1);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 0.2;
    this.keyLight.shadow.camera.far = 4;
    const d = 0.7;
    Object.assign(this.keyLight.shadow.camera, { left: -d, right: d, top: d, bottom: -d });
    this.keyLight.shadow.bias = -0.0012;
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(0x7fd8ff, S0.rim);
    this.rimLight.position.set(-1.0, 0.9, -0.8);
    this.scene.add(this.rimLight);

    // ★ theme.scene.exposure 以前只在令牌里躺着、没人用 → 浅色主题一律按 1.16 渲，
    //   大面积浅金属直接白成一片；这里和 applyTheme 都接上
    this.renderer.toneMappingExposure = S0.exposure;

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(6, 6),
      new THREE.MeshStandardMaterial({ color: S0.floor, roughness: 0.95, metalness: 0.05 })
    );
    this.floorMat = floor.material;
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.032;
    floor.receiveShadow = true;
    this.scene.add(floor);
    this._makeGrid();
  }

  /** 竖直渐变的等距柱状环境图 —— 高金属度件没有环境反射会渲染成纯黑 */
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
    c.fillStyle = light ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.55)';
    c.fillRect(44, 4, 8, 10);
    const tex = new THREE.CanvasTexture(cv);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    if (this.envTex) this.envTex.dispose();
    this.envTex = tex;
    this.scene.environment = tex;
    this.scene.environmentIntensity = light ? 0.55 : 0.72;
  }

  _makeGrid() {
    const S0 = theme.scene;
    const visible = this.grid ? this.grid.visible : true;
    if (this.grid) { this.scene.remove(this.grid); this.grid.geometry.dispose(); this.grid.material.dispose(); }
    const grid = new THREE.GridHelper(3.2, 32, S0.gridMajor, S0.gridMinor);
    grid.position.y = -0.0315;
    grid.material.transparent = true;
    grid.material.opacity = S0.gridOpacity;
    grid.visible = visible;
    this.scene.add(grid);
    this.grid = grid;
  }

  applyTheme() {
    const S0 = theme.scene;
    this.renderer.toneMappingExposure = S0.exposure;
    this.hemi.intensity = S0.hemi;
    this.keyLight.intensity = S0.key;
    this.rimLight.intensity = S0.rim;
    this.floorMat.color.set(S0.floor);
    if (this.tableMat) this.tableMat.color.set(S0.table);
    this._makeEnv();
    this._makeGrid();
    const light = theme.name === 'light';
    for (const m of this._mats) {
      if (!m.userData.base) continue;
      m.color.copy(m.userData.base);
      // ★ 白底上"提亮"就是"消失"：颜色一律保留本色，只压金属度 ——
      //   金属度高的件会把亮白的环境映成一片白，立柱/筒壁当场和背景糊掉
      if ('metalness' in m) m.metalness = light ? m.userData.metal * 0.28 : m.userData.metal;
      if ('roughness' in m) m.roughness = light ? Math.min(1, m.userData.rough + 0.08) : m.userData.rough;
    }
    // 防风筒玻璃：暗场里 0.10 刚好，白底上等于没有墙 → 浅色主题加深、加一点镜面
    if (this.shieldGlass) {
      this.shieldGlass.material.opacity = light ? 0.15 : 0.13;
      this.shieldGlass.material.color.set(light ? 0x6f93aa : 0x9fc4d8);
      this.shieldGlass.material.metalness = light ? 0.35 : 0.12;
    }
    this._paintSample();
    for (const d of this.labels || []) this._paintLabel(d);
    this._paintPanel(true);
  }

  // ═══════════════════════════════════════════ 材质小工具
  _reg(mat, baseHex) {
    mat.userData.base = new THREE.Color(baseHex);
    mat.userData.metal = 'metalness' in mat ? mat.metalness : 0;
    mat.userData.rough = 'roughness' in mat ? mat.roughness : 0.5;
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
    // ★ 长标签（如「冰水（冷端 0 ℃）」）按 38 px 会超出 256 画布被裁掉头一个字 → 自动缩字号
    let fs = 38;
    c.font = `700 ${fs}px ui-sans-serif, system-ui, "Microsoft YaHei", sans-serif`;
    const w = c.measureText(def.text).width;
    if (w > 236) {
      fs = Math.max(16, Math.floor((fs * 236) / w));
      c.font = `700 ${fs}px ui-sans-serif, system-ui, "Microsoft YaHei", sans-serif`;
    }
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const col = theme.name === 'light' ? new THREE.Color(0x2f4454) : def.color.clone();
    c.fillStyle = '#' + col.getHexString();
    c.fillText(def.text, 128, 34);
    def.tex.needsUpdate = true;
  }

  _buildTable() {
    const top = new THREE.Mesh(
      new THREE.BoxGeometry(0.90, 0.03, 0.56),
      new THREE.MeshStandardMaterial({ color: theme.scene.table, roughness: 0.88, metalness: 0.06 })
    );
    this.tableMat = top.material;
    top.position.y = -0.015;
    top.receiveShadow = true;
    this.scene.add(top);

    const skirt = new THREE.Mesh(
      new THREE.BoxGeometry(0.90, 0.02, 0.56),
      new THREE.MeshStandardMaterial({ color: 0x10171d, roughness: 0.9 })
    );
    skirt.position.y = -0.04;
    this.scene.add(skirt);
  }

  // ═══════════════════════════════════════════ 加热仪（复刻参考版）
  _buildHeaterUnit() {
    const g = new THREE.Group();
    g.position.set(HX, 0, HZ);
    this.scene.add(g);
    this.heaterUnit = g;

    // 底板 4×0.3×3（单位）
    const plate = this._box(4 * S, BASE_T, 3 * S, this._plastic(0x2b3440, 0.7));
    plate.position.set(0, LIFT + BASE_T / 2, 0);
    g.add(plate);
    const pedge = this._edge(new THREE.BoxGeometry(4 * S, BASE_T, 3 * S), 0x0b1116, 0.55);
    pedge.position.copy(plate.position);
    g.add(pedge);

    // 四个胶脚
    const footMat = this._plastic(0x14191e, 0.85);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const f = this._cyl(0.15 * S, LIFT, footMat, 'y', 12);
        f.position.set(sx * 1.8 * S, LIFT / 2, sz * 1.3 * S);
        g.add(f);
      }
    }

    // 立柱（后面）+ 齿条 25 齿
    const colMat = this._metal(0x39434c, 0.58, 0.55);
    const col = this._box(COL_W, COL_H, COL_D, colMat);
    col.position.set(0, LIFT + 3.55 * S, COL_Z);
    g.add(col);
    const colEdge = this._edge(new THREE.BoxGeometry(COL_W, COL_H, COL_D), 0x0b1116, 0.5);
    colEdge.position.copy(col.position);
    g.add(colEdge);

    const toothMat = this._metal(0x5b6772, 0.45, 0.7);
    for (let i = 0; i < 25; i++) {
      const tooth = this._box(0.05 * S, 0.15 * S, 0.08 * S, toothMat);
      tooth.position.set(0.22 * S, LIFT + 0.8 * S + i * 0.22 * S, COL_Z);
      g.add(tooth);
    }

    // ── 车架（横臂 + 手轮 + 加热装置），整组沿 y 升降
    const car = new THREE.Group();
    car.position.set(0, HEAT_UP, 0);
    g.add(car);
    this.carriage = car;

    const arm = this._box(0.3 * S, 0.25 * S, 1.3 * S, this._metal(0x424d57, 0.55, 0.6));
    arm.position.set(0, 1.6 * S, -0.65 * S);
    car.add(arm);
    const armEdge = this._edge(new THREE.BoxGeometry(0.3 * S, 0.25 * S, 1.3 * S), 0x0b1116, 0.45);
    armEdge.position.copy(arm.position);
    car.add(armEdge);

    // 手轮：绕自身轴（世界 x）转
    this.wheelSpin = new THREE.Group();
    this.wheelSpin.position.set(0.8 * S, 1.85 * S, -1.1 * S);
    this.wheelSpin.rotation.y = Math.PI / 2;   // 局部 z 轴 → 世界 x
    car.add(this.wheelSpin);

    const wheelMat = this._metal(0x4d5862, 0.5, 0.62);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.5 * S, 0.06 * S, 10, 32), wheelMat);
    rim.castShadow = true;
    this.wheelSpin.add(rim);
    for (let i = 0; i < 4; i++) {
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.9 * S, 0.04 * S, 0.04 * S), wheelMat);
      spoke.rotation.z = (i * Math.PI) / 4;
      this.wheelSpin.add(spoke);
    }
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.1 * S, 0.1 * S, 0.15 * S, 16), wheelMat);
    hub.rotation.x = Math.PI / 2;              // 轮毂轴也沿局部 z
    this.wheelSpin.add(hub);
    const axle = this._cyl(0.06 * S, 0.8 * S, this._metal(0x6b7783, 0.42, 0.7), 'x', 14);
    axle.position.set(0.4 * S, 1.85 * S, -1.1 * S);
    car.add(axle);

    // 加热装置：φ75 × 225 空心筒，筒壁内 8 圈电热丝
    const heater = new THREE.Group();
    car.add(heater);
    this.heater = heater;

    const bodyMat = this._metal(0x4c5865, 0.46, 0.62);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(HEAT_R, HEAT_R, HEAT_H, 36), bodyMat);
    body.castShadow = true;
    body.receiveShadow = true;
    heater.add(body);

    this.boreMat = new THREE.MeshStandardMaterial({
      color: 0x14100d, roughness: 0.9, metalness: 0.1, side: THREE.BackSide,
    });
    const bore = new THREE.Mesh(
      new THREE.CylinderGeometry(0.38 * S, 0.38 * S, HEAT_H + 0.0005, 28, 1, true), this.boreMat);
    heater.add(bore);

    // 底口环（φ15 通孔）
    const bottomRing = new THREE.Mesh(
      new THREE.RingGeometry(0.1 * S, HEAT_R, 32),
      new THREE.MeshStandardMaterial({ color: 0x2a333b, side: THREE.DoubleSide, roughness: 0.6 })
    );
    bottomRing.rotation.x = Math.PI / 2;
    bottomRing.position.y = -HEAT_H / 2 + 0.0002;
    heater.add(bottomRing);

    // 电热丝 8 圈
    this.coilMat = new THREE.MeshStandardMaterial({
      color: 0x6b4a34, roughness: 0.55, metalness: 0.5,
      emissive: new THREE.Color(0xff4a12), emissiveIntensity: 0,
    });
    this._reg(this.coilMat, 0x6b4a34);
    for (let i = 0; i < 8; i++) {
      const coil = new THREE.Mesh(new THREE.TorusGeometry(0.42 * S, 0.025 * S, 6, 24), this.coilMat);
      coil.rotation.x = Math.PI / 2;
      coil.position.y = -1.1 * S + i * 0.3 * S;
      heater.add(coil);
    }
    this.heatLight = new THREE.PointLight(0xff6a20, 0, 0.11, 2);
    heater.add(this.heatLight);

    // ★ 筒底口的一圈"余热"：电热丝在筒腔里，从外面根本看不见，
    //   加热时只剩这条暗红的边能透过防风筒看出来（否则"升温中"和待机长得一样）
    this.rimGlowMat = new THREE.MeshBasicMaterial({
      color: 0xff5a1e, transparent: true, opacity: 0, depthWrite: false,
    });
    const rimGlow = new THREE.Mesh(new THREE.TorusGeometry(HEAT_R * 0.97, 0.0026, 8, 40), this.rimGlowMat);
    rimGlow.rotation.x = Math.PI / 2;
    rimGlow.position.y = -HEAT_H / 2 + 0.004;
    heater.add(rimGlow);

    // ★ 筒顶的接线柱：加热线原来是"飘在筒顶上方 8 mm"就断掉的（看着像虚接）。
    //   这里做一只真正的接线柱（胶木底板 + 螺杆 + 上下两只螺母 + 顶帽），
    //   导线末端垂直插进柱顶 —— 位置定在 +x/+z 一侧，正对导线爬上来的方向。
    const tx = 0.0200, tz = 0.0200;
    const bakelite = new THREE.MeshStandardMaterial({ color: 0x22282e, roughness: 0.86, metalness: 0.06 });
    const nickel = this._metal(0x9aa3aa, 0.34, 0.9);
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.0062, 0.0062, 0.0020, 18), bakelite);
    pad.position.set(tx, HEAT_H / 2 + 0.0010, tz);
    pad.castShadow = true;
    heater.add(pad);
    const postH = 0.0125;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.0026, 0.0026, postH, 12), nickel);
    post.position.set(tx, HEAT_H / 2 + 0.0020 + postH / 2, tz);
    post.castShadow = true;
    heater.add(post);
    const nutLow = new THREE.Mesh(new THREE.CylinderGeometry(0.0042, 0.0042, 0.0034, 6), nickel);
    nutLow.position.set(tx, HEAT_H / 2 + 0.0037, tz);
    heater.add(nutLow);
    const nutHigh = new THREE.Mesh(new THREE.CylinderGeometry(0.0042, 0.0042, 0.0032, 6), nickel);
    nutHigh.position.set(tx, HEAT_H / 2 + 0.0098, tz);
    heater.add(nutHigh);
    const termCap = new THREE.Mesh(new THREE.CylinderGeometry(0.0030, 0.0030, 0.0022, 12), nickel);
    termCap.position.set(tx, HEAT_H / 2 + 0.0126, tz);
    heater.add(termCap);
    // 柱顶（世界 y 由 _rebuildHeatWire 用 heaterY 叠上去）
    this.heatTerm = { x: tx, z: tz, top: HEAT_H / 2 + 0.0145 };

    this._label('加热仪', HX + 0.004, 0.46, HZ + 0.03, 0.0068, 0xa8c6d8, ['iso', 'heater']);
  }

  // ═══════════════════════════════════════════ 防风筒 + 顶盖
  _buildShield() {
    const g = new THREE.Group();
    g.position.set(HX, 0, HZ);
    this.scene.add(g);
    this.shieldGroup = g;

    // ★ 透明筒不能用 transmission：用 transparent + DoubleSide
    const glass = new THREE.Mesh(
      new THREE.CylinderGeometry(SHIELD_R, SHIELD_R, SHIELD_H, 44, 1, true),
      new THREE.MeshStandardMaterial({
        color: 0x9fc4d8, roughness: 0.10, metalness: 0.12,
        transparent: true, opacity: 0.13, side: THREE.DoubleSide, depthWrite: false,
      })
    );
    glass.position.y = LIFT + 1.55 * S;
    g.add(glass);
    this.shieldGlass = glass;

    // 上下两道箍（参考版是发亮的蓝圈）
    const rimMat = this._metal(0x66aacc, 0.30, 0.35);
    for (const y of [LIFT + 0.3 * S, SHIELD_TOP]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(SHIELD_R, 0.045 * S, 8, 48), rimMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = y;
      g.add(ring);
    }

    // 顶盖：带中心孔的圆环
    const lidMat = this._metal(0x5c6873, 0.46, 0.6);
    const lid = new THREE.Mesh(new THREE.RingGeometry(0.55 * S, 1.22 * S, 48), lidMat);
    lid.rotation.x = -Math.PI / 2;
    lid.position.y = SHIELD_TOP + 0.0012;
    lid.castShadow = true;
    g.add(lid);
    const lidIn = new THREE.Mesh(new THREE.TorusGeometry(0.55 * S, 0.02 * S, 8, 40), lidMat);
    lidIn.rotation.x = Math.PI / 2;
    lidIn.position.y = SHIELD_TOP + 0.002;
    g.add(lidIn);

    this._label('防风筒', HX - 0.085, 0.145, HZ + 0.055, 0.0060, 0xa8c6d8, ['iso', 'heater']);
  }

  // ═══════════════════════════════════════════ 样品台 / 热电偶针 / 样品
  _buildSample() {
    const g = new THREE.Group();
    g.position.set(HX, 0, HZ);
    this.scene.add(g);

    // 样品台 φ50 × 7.5（参考版是 φ120 —— 那么大的台面会把样品衬得几乎看不见）
    const plate = this._cyl(PLAT_R, PLAT_H, this._metal(0x4a4a5a, 0.52, 0.35), 'y', 40);
    plate.position.y = PLAT_Y;
    plate.castShadow = true;
    plate.receiveShadow = true;
    g.add(plate);

    // 热电偶针座（台面中心，针从座里伸出来）
    const needleBase = this._cyl(0.095 * S, 0.075 * S, this._metal(0x9aa5b0, 0.42, 0.55), 'y', 18);
    needleBase.position.y = PLAT_TOP + 0.037 * S;
    needleBase.castShadow = true;
    g.add(needleBase);

    // 热电偶针：比样品矮 4 mm（装样时被样品整个套住，针尖不会从顶面冒出来 ——
    // 之前针和样品等高，样品顶上会露一个金色小球）
    const needleMat = this._metal(0xc79a52, 0.32, 0.72);
    const NEEDLE_H = SAMPLE_H - 0.004;
    const needle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0018, 0.0025, NEEDLE_H, 16), needleMat);
    needle.position.y = PLAT_TOP + NEEDLE_H / 2;
    needle.castShadow = true;
    g.add(needle);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.0020, 14, 10), needleMat);
    tip.position.y = PLAT_TOP + NEEDLE_H;
    g.add(tip);

    // 样品（φ18×37）：默认不装，放在台上后从上方落位
    this.sampleBaseY = PLAT_TOP;
    this.sampleDrop = 0;
    this.sampleGroup = new THREE.Group();
    this.sampleGroup.position.set(0, PLAT_TOP, 0);
    this.sampleGroup.visible = false;
    g.add(this.sampleGroup);

    this.bodyMat = new THREE.MeshStandardMaterial({
      color: BASE_COLOR.Cu, roughness: 0.38, metalness: 0.55,
    });
    this._reg(this.bodyMat, BASE_COLOR.Cu);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(SAMPLE_R, SAMPLE_R, SAMPLE_H, 36), this.bodyMat);
    body.position.y = SAMPLE_H / 2;
    body.castShadow = true;
    body.receiveShadow = true;
    this.sampleGroup.add(body);
    for (const y of [0.0006, SAMPLE_H - 0.0006]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(SAMPLE_R - 0.0004, 0.0005, 6, 30), this.bodyMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = y;
      this.sampleGroup.add(ring);
    }

    // 热电偶插座（底板右前）
    const socket = this._cyl(0.08 * S, 0.15 * S, this._metal(0x8d9aa5, 0.44, 0.5), 'y', 16);
    socket.position.set(1.5 * S, LIFT + 0.38 * S, 0.5 * S);
    g.add(socket);

    // 插座口（引出导线的地方，比插座中心高半个插座）
    this.tcSocket = new THREE.Vector3(HX + 1.5 * S, LIFT + 0.44 * S, HZ + 0.5 * S);
  }

  _paintSample() {
    const mat = this.state.mat;
    const base = new THREE.Color(BASE_COLOR[mat] || BASE_COLOR.Cu);
    if (theme.name === 'light') base.lerp(new THREE.Color(0xffffff), 0.08);
    const T = this.state.T;
    const k = clamp((T - 45) / 60, 0, 1);
    // ★ 140 ℃ 的金属不会发红：只做极轻的暖色偏移，不加自发光
    this.bodyMat.color.copy(base).lerp(new THREE.Color(0xffc9a8), k * 0.12);
    this.bodyMat.metalness = theme.name === 'light' ? 0.36 : 0.55;
  }

  /** 把样品从台上取下来（回到"只有热电偶针"的初始状态） */
  unloadSample() {
    this.state.loaded = false;
    this.sampleGroup.visible = false;
    this.sampleDrop = 0;
    this.sampleDropT0 = 0;
    this.sampleGroup.position.y = this.sampleBaseY;
  }

  setMat(mat) {
    const fresh = !this.state.loaded || this.state.mat !== mat;
    this.state.mat = mat;
    this.state.loaded = true;
    this.sampleGroup.visible = true;
    if (fresh) { this.sampleDrop = 0.048; this.sampleDropT0 = performance.now(); }
    else this.sampleDropT0 = 0;
    this._paintSample();
  }

  // ═══════════════════════════════════════════ 隔热盖
  _buildCover() {
    const g = new THREE.Group();
    this.scene.add(g);
    this.cover = g;

    const mat = this._metal(0x76818d, 0.42, 0.5);
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(COVER_R, COVER_R, COVER_T, 40), mat);
    disc.castShadow = true;
    disc.receiveShadow = true;
    g.add(disc);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(COVER_R, 0.02 * S, 8, 40), this._metal(0x9aa5b0, 0.34, 0.62));
    ring.rotation.x = Math.PI / 2;
    ring.position.y = COVER_T / 2;
    g.add(ring);
    const handle = this._cyl(0.065 * S, 0.13 * S, this._metal(0xb0bcc7, 0.32, 0.72), 'y', 14);
    handle.position.y = COVER_T / 2 + 0.06 * S;
    g.add(handle);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.085 * S, 16, 12), this._plastic(0x2b333a, 0.6));
    knob.position.y = COVER_T / 2 + 0.185 * S;
    g.add(knob);

    // 台面左侧停放位 → 防风筒口（停放位直接坐在台面上，不要再加 LIFT，否则悬空 7 mm）
    this.coverTable = new THREE.Vector3(HX - 0.098, COVER_T / 2 + 0.0002, HZ + 0.185);
    this.coverShield = new THREE.Vector3(HX, SHIELD_TOP + COVER_T / 2 + 0.0012, HZ);
    g.position.copy(this.coverTable);
    this.coverT = 0;

    // 标签只标"停放位"：盖子搬走以后还挂在原地，会指向一块空台面
    this.coverLabel = this._label('隔热盖', HX - 0.052, 0.052, HZ + 0.198, 0.0055, 0xa8c6d8, ['iso', 'heater']);
  }

  /** 隔热盖的搬运路径：抬起 → 平移到筒口上方 → 落下（取下时原路返回） */
  _coverPath(t) {
    const a = this.coverTable, b = this.coverShield;
    if (t <= 0) return a.clone();
    if (t >= 1) return b.clone();
    const yTop = b.y + 0.072;                  // 抬到筒口上方 7 cm，够越过筒口蓝圈
    const ease = (u) => u * u * (3 - 2 * u);
    if (t < 0.40) {
      const u = ease(t / 0.40);
      return new THREE.Vector3(a.x, a.y + (yTop - a.y) * u, a.z);
    }
    if (t < 0.74) {
      const u = ease((t - 0.40) / 0.34);
      return new THREE.Vector3(a.x + (b.x - a.x) * u, yTop, a.z + (b.z - a.z) * u);
    }
    const u = ease((t - 0.74) / 0.26);
    return new THREE.Vector3(b.x, yTop + (b.y - yTop) * u, b.z);
  }

  // ═══════════════════════════════════════════ 数字测试仪
  _buildMeter() {
    const g = new THREE.Group();
    g.position.set(MET.x, LIFT, MET.z);
    this.scene.add(g);
    this.meter = g;

    const body = this._box(MET.w, MET.h, MET.d, this._plastic(0x39424b, 0.66));
    body.position.y = MET.h / 2;
    g.add(body);
    const edge = this._edge(new THREE.BoxGeometry(MET.w, MET.h, MET.d), 0x0b1116, 0.55);
    edge.position.copy(body.position);
    g.add(edge);

    // 面板
    const cv = document.createElement('canvas');
    cv.width = 640; cv.height = 200;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    const face = new THREE.Mesh(
      new THREE.PlaneGeometry(MET.w * 0.945, MET.h * 0.90),
      new THREE.MeshBasicMaterial({ map: tex })
    );
    face.position.set(0, MET.h / 2, MET.d / 2 + 0.0012);
    g.add(face);
    this.pCvs = cv;
    this.pTex = tex;
    this.pKey = null;

    // 加热指示灯
    this.ledMat = new THREE.MeshBasicMaterial({ color: 0x3a1414 });
    const led = new THREE.Mesh(new THREE.CircleGeometry(0.045 * S, 16), this.ledMat);
    led.position.set(-1.16 * S, 0.026, MET.d / 2 + 0.0016);
    g.add(led);

    // 加热输出插座（四芯）—— 原来贴在面板最左边会被机壳切掉一半，往内挪 1.7 cm
    const SOCK_X = -1.45 * S;
    const sock = this._cyl(0.08 * S, 0.06 * S, this._metal(0x1e252b, 0.6, 0.4), 'z', 18);
    sock.position.set(SOCK_X, 0.030, MET.d / 2 + 0.004);
    g.add(sock);
    const sockRing = new THREE.Mesh(new THREE.TorusGeometry(0.08 * S, 0.015 * S, 8, 18), this._metal(0x8d9aa5, 0.4, 0.6));
    sockRing.position.copy(sock.position);
    g.add(sockRing);
    for (let i = 0; i < 4; i++) {
      const pin = this._cyl(0.012 * S, 0.03 * S, this._metal(0xb9c4cd, 0.35, 0.8), 'z', 8);
      pin.position.set(SOCK_X + ((i % 2) - 0.5) * 0.06 * S,
        0.030 + (Math.floor(i / 2) - 0.5) * 0.06 * S, MET.d / 2 + 0.006);
      g.add(pin);
    }

    // 红 / 黑 输入端子
    const termRed = this._cyl(0.06 * S, 0.15 * S, this._reg(
      new THREE.MeshStandardMaterial({ color: 0xb8352f, roughness: 0.5, metalness: 0.45 }), 0xb8352f), 'z', 16);
    termRed.position.set(-0.34 * S, 0.024, MET.d / 2 + 0.006);
    g.add(termRed);
    const termBlack = this._cyl(0.06 * S, 0.15 * S, this._plastic(0x1a1e22, 0.6), 'z', 16);
    termBlack.position.set(0.06 * S, 0.024, MET.d / 2 + 0.006);
    g.add(termBlack);

    // 复位 / 启动
    const btnReset = this._cyl(0.1 * S, 0.05 * S, this._reg(
      new THREE.MeshStandardMaterial({ color: 0xb64632, roughness: 0.55, metalness: 0.2 }), 0xb64632), 'z', 18);
    btnReset.position.set(0.66 * S, 0.024, MET.d / 2 + 0.005);
    g.add(btnReset);
    const btnStart = this._cyl(0.1 * S, 0.05 * S, this._reg(
      new THREE.MeshStandardMaterial({ color: 0x2f8f56, roughness: 0.55, metalness: 0.2 }), 0x2f8f56), 'z', 18);
    btnStart.position.set(1.06 * S, 0.024, MET.d / 2 + 0.005);
    g.add(btnStart);

    // 四个胶脚
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const f = this._cyl(0.08 * S, LIFT, this._plastic(0x14191e, 0.85), 'y', 12);
        f.position.set(sx * 1.5 * S, -LIFT / 2, sz * 0.8 * S);
        g.add(f);
      }
    }

    this.termRedPos = new THREE.Vector3(MET.x - 0.34 * S, LIFT + 0.024, MET.z + MET.d / 2 + 0.012);
    this.termBlackPos = new THREE.Vector3(MET.x + 0.06 * S, LIFT + 0.024, MET.z + MET.d / 2 + 0.012);
    this.heatPortPos = new THREE.Vector3(MET.x - 1.45 * S, LIFT + 0.030, MET.z + MET.d / 2 + 0.010);

    this._label('数字测试仪', MET.x - 0.02, 0.155, MET.z - 0.05, 0.0068, 0xa8c6d8, ['iso', 'meter']);
  }

  _paintPanel(force = false) {
    const s = this.state;
    const key = `${s.E.toFixed(3)}|${s.tRun.toFixed(2)}|${s.phase}|${s.heat.toFixed(2)}`;
    if (!force && key === this.pKey) return;
    this.pKey = key;

    const c = this.pCvs.getContext('2d');
    const W = this.pCvs.width, H = this.pCvs.height;
    c.fillStyle = '#d7dce0';
    c.fillRect(0, 0, W, H);
    c.strokeStyle = 'rgba(30,40,48,0.28)';
    c.lineWidth = 3;
    c.strokeRect(8, 8, W - 16, H - 16);

    // ★ 两个显示窗收窄（228×84，原来是 288×116）：窗口离开机壳边框，
    //   下方给硬件接线端子留出一整条位置，读数也不会再挤到面板边
    const win = (x, y, w, h) => {
      c.fillStyle = '#05100b';
      c.fillRect(x, y, w, h);
      c.strokeStyle = 'rgba(20,30,26,0.9)';
      c.lineWidth = 3;
      c.strokeRect(x, y, w, h);
    };
    const WX = 74, WY = 20, WW = 228, WH = 84, WGAP = 36;

    // 左：热电势（三位小数）
    win(WX, WY, WW, WH);
    c.fillStyle = '#6f9b8c';
    c.font = '600 17px ui-sans-serif, "Microsoft YaHei", sans-serif';
    c.textAlign = 'left';
    c.textBaseline = 'alphabetic';
    c.fillText('热电势 / mV', WX + 12, WY + 24);
    c.fillStyle = '#7dffc0';
    c.font = '700 42px ui-monospace, Consolas, monospace';
    c.textAlign = 'right';
    c.fillText(s.E.toFixed(3), WX + WW - 12, WY + WH - 12);

    // 右：计时（0.01 s）
    const RX = WX + WW + WGAP;
    win(RX, WY, WW, WH);
    c.fillStyle = '#6f9b8c';
    c.font = '600 17px ui-sans-serif, "Microsoft YaHei", sans-serif';
    c.textAlign = 'left';
    c.fillText('计时 / s', RX + 12, WY + 24);
    c.fillStyle = '#ffd166';
    c.font = '700 42px ui-monospace, Consolas, monospace';
    c.textAlign = 'right';
    c.fillText(s.tRun.toFixed(2), RX + WW - 12, WY + WH - 12);

    // ★ 丝印：写在**各自硬件正下方**（原来一行排开，RESET / START 正好被按钮压住）
    c.fillStyle = '#2b3742';
    c.font = '600 15px ui-monospace, Consolas, monospace';
    c.textAlign = 'center';
    c.fillText('HEAT', 40, 190);
    c.fillText('INPUT', 293, 190);
    c.fillText('RESET', 448, 190);
    c.fillText('START', 525, 190);

    this.pTex.needsUpdate = true;
  }

  // ═══════════════════════════════════════════ 保温杯（冰水冷端）
  _buildCup() {
    const g = new THREE.Group();
    g.position.set(CUP.x, 0, CUP.z);
    this.scene.add(g);

    // 杯壁：不透明（参考版就是一个灰色金属筒，只是没有敞口）
    const shellMat = this._metal(0x6e7883, 0.34, 0.55);
    this.cupShellMat = shellMat;
    const shell = new THREE.Mesh(
      new THREE.CylinderGeometry(CUP.r, CUP.r * 0.90, CUP.h, 40, 1, true), shellMat);
    shell.position.y = CUP.h / 2;
    shell.castShadow = true;
    shell.receiveShadow = true;
    g.add(shell);

    const bottom = this._cyl(CUP.r * 0.90, 0.008, shellMat, 'y', 40);
    bottom.position.y = 0.004;
    g.add(bottom);

    // 内壁（深色，BackSide）：敞口俯视时杯里是暗的，冰水才显得"在下面"
    const inner = new THREE.Mesh(
      new THREE.CylinderGeometry(CUP.r * 0.92, CUP.r * 0.83, CUP.h - 0.004, 36, 1, true),
      new THREE.MeshStandardMaterial({
        color: 0x2b3a46, roughness: 0.55, metalness: 0.2, side: THREE.BackSide }));
    inner.position.y = CUP.h / 2 + 0.002;
    g.add(inner);

    // 冰水（从杯口俯视可见）
    this.waterMat = new THREE.MeshStandardMaterial({
      color: 0x2f86b8, roughness: 0.05, metalness: 0.0,
      transparent: true, opacity: 0.88 });
    const water = new THREE.Mesh(
      new THREE.CylinderGeometry(CUP.r * 0.84, CUP.r * 0.79, CUP.h * 0.70, 32), this.waterMat);
    water.position.y = 0.006 + CUP.h * 0.35;
    g.add(water);

    // 浮冰
    const iceMat = new THREE.MeshStandardMaterial({
      color: 0xf7fdff, roughness: 0.06, metalness: 0.0, transparent: true, opacity: 0.95 });
    for (let i = 0; i < 6; i++) {
      const a = CUP.r * 0.30 + (i % 3) * CUP.r * 0.08;
      const ice = new THREE.Mesh(new THREE.BoxGeometry(a, a * 0.7, a * 0.9), iceMat);
      const th = i * 1.55;
      ice.position.set(Math.cos(th) * CUP.r * 0.34, CUP.h * 0.60 + (i % 3) * CUP.h * 0.045,
        Math.sin(th) * CUP.r * 0.34);
      ice.rotation.set(i * 0.6, i * 1.2, i * 0.5);
      g.add(ice);
    }

    // 杯口厚沿（外圈 + 内圈台阶，看得到杯壁有厚度）
    const rimMat = this._metal(0x7e8a96, 0.30, 0.50);
    const rim = new THREE.Mesh(
      new THREE.CylinderGeometry(CUP.r + 0.0012, CUP.r + 0.0012, 0.008, 40, 1, true), rimMat);
    rim.position.y = CUP.h;
    g.add(rim);
    const rimTop = new THREE.Mesh(
      new THREE.RingGeometry(CUP.r * 0.90, CUP.r + 0.0012, 40),
      new THREE.MeshStandardMaterial({ color: 0x94a2ae, roughness: 0.32, metalness: 0.42, side: THREE.DoubleSide }));
    rimTop.rotation.x = -Math.PI / 2;
    rimTop.position.y = CUP.h + 0.004;
    g.add(rimTop);

    // ★ 杯盖：不透明金属盖（真实的保温杯盖），压在杯口的厚沿上
    const lidY0 = CUP.h + 0.004;
    const lidT = 0.010;
    const lidMat = this._metal(0x77828d, 0.34, 0.55);
    const lid = this._cyl(CUP.r * 0.99, lidT, lidMat, 'y', 44);
    lid.position.y = lidY0 + lidT / 2;
    g.add(lid);
    const lidEdge = new THREE.Mesh(
      new THREE.TorusGeometry(CUP.r * 0.99, 0.0018, 8, 44), lidMat);
    lidEdge.rotation.x = Math.PI / 2;
    lidEdge.position.y = lidY0 + lidT - 0.0018;
    g.add(lidEdge);
    // 盖面中央凸台
    const boss = this._cyl(CUP.r * 0.30, 0.007, this._metal(0x8b97a2, 0.30, 0.6), 'y', 24);
    boss.position.y = lidY0 + lidT + 0.0035;
    g.add(boss);
    const bossTop = lidY0 + lidT + 0.007;

    // ★ 盖心的黑色接线柱（冷端接头）：康铜引线与铜引线都在这里汇合，
    //   两根线一律从**柱顶垂直插入**——不从杯壁、也不从盖缝里穿过去
    const glH = 0.013;
    const gland = this._cyl(0.0072, glH, this._plastic(0x1b2024, 0.62), 'y', 20);
    gland.position.set(0, bossTop + glH / 2, 0);
    g.add(gland);
    const knurl = new THREE.Mesh(new THREE.TorusGeometry(0.0072, 0.0011, 8, 20),
      this._metal(0x707b85, 0.42, 0.6));
    knurl.rotation.x = Math.PI / 2;
    knurl.position.y = bossTop + glH * 0.58;
    g.add(knurl);
    const glCap = this._cyl(0.0078, 0.0024, this._plastic(0x242b31, 0.5), 'y', 20);
    glCap.position.y = bossTop + glH + 0.0012;
    g.add(glCap);

    // 两个接线孔（世界坐标）：黑线进、蓝线出，各自垂直落到柱顶
    const termY = bossTop + glH + 0.0024;
    this.cupTermY = termY;
    this.cupPortIn = new THREE.Vector3(CUP.x - 0.0034, termY, CUP.z - 0.0022);
    this.cupPortOut = new THREE.Vector3(CUP.x + 0.0034, termY, CUP.z + 0.0022);

    // 冷端探头：从接线柱穿过杯盖插到冰水里，结点就是冷端
    // ★ 本组已经平移到 (CUP.x, 0, CUP.z)，所以子件的坐标必须是**局部**的。
    //   原先这里又写了一遍世界坐标 → 探头落到两倍偏移处，成了杯旁一根悬空竖棍。
    const dipY = CUP.h * 0.40;
    this.cupDip = new THREE.Vector3(CUP.x, dipY, CUP.z);
    const probeBot = dipY - 0.004;
    const probeTop = termY - 0.0015;
    const probe = this._cyl(0.0016, probeTop - probeBot, this._metal(0xc9d6df, 0.35, 0.5), 'y', 12);
    probe.position.set(0, (probeTop + probeBot) / 2, 0);
    g.add(probe);
    const bead = new THREE.Mesh(
      new THREE.SphereGeometry(0.0026, 12, 10),
      new THREE.MeshStandardMaterial({ color: 0x8d6a4a, roughness: 0.5, metalness: 0.6 }));
    bead.position.set(0, dipY, 0);
    g.add(bead);

    this._label('冰水（冷端 0 ℃）', CUP.x + 0.074, 0.086, CUP.z + 0.010, 0.0066, 0xa8c6d8, ['iso', 'cup']);
  }

  // ═══════════════════════════════════════════ 接线
  _wire(pts, color, r = 0.0013, seg = 48) {
    const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.35);
    const m = new THREE.Mesh(
      new THREE.TubeGeometry(curve, seg, r, 6, false),
      new THREE.MeshStandardMaterial({ color, roughness: 0.78, metalness: 0.1 })
    );
    m.castShadow = true;
    this.scene.add(m);
    return m;
  }

  /** 黑/红相间的补偿导线（参考版就是 16 段交替） */
  _stripedWire(pts, r = 0.0011, n = 16) {
    const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.3);
    const black = new THREE.MeshStandardMaterial({ color: 0x1d2327, roughness: 0.8 });
    const red = new THREE.MeshStandardMaterial({ color: 0xa52e26, roughness: 0.8 });
    for (let i = 0; i < n; i++) {
      const a = curve.getPoint(i / n), b = curve.getPoint((i + 1) / n);
      const seg = new THREE.LineCurve3(a, b);
      const m = new THREE.Mesh(new THREE.TubeGeometry(seg, 3, r, 6, false), i % 2 ? red : black);
      this.scene.add(m);
    }
  }

  _buildWires() {
    const V = (x, y, z) => new THREE.Vector3(x, y, z);
    const sock = this.tcSocket;

    // ① 热电偶针 → 插座（黑红相间的补偿导线）：从针座底下引出，沿台面下方绕到插座，
    //    不要从台面正中心垂下来（会像一根断掉的线头）
    this._stripedWire([
      V(HX, PLAT_TOP - 0.002, HZ),
      V(HX + 0.014, 0.0415, HZ + 0.011),
      V(HX + 0.030, 0.0335, HZ + 0.026),
      V(HX + 0.070, 0.0315, HZ + 0.038),
      sock.clone(),
    ], 0.0012, 14);

    // ② 插座 → 杯盖中央接线柱（黑）：康铜引线，绕到杯子上方后**垂直插进柱顶**
    //    （旧版从杯口侧上方斜插，压着盖沿和杯壁擦过去 → 穿模）
    this._wire([
      sock.clone(),
      V(HX + 0.130, LIFT + 0.070, HZ + 0.050),
      V(CUP.x - 0.090, 0.108, CUP.z - 0.058),
      V(CUP.x - 0.058, 0.142, CUP.z - 0.026),
      V(this.cupPortIn.x - 0.020, this.cupTermY + 0.062, this.cupPortIn.z - 0.008),
      V(this.cupPortIn.x - 0.007, this.cupTermY + 0.030, this.cupPortIn.z - 0.003),
      V(this.cupPortIn.x, this.cupTermY + 0.008, this.cupPortIn.z),
      this.cupPortIn.clone(),
    ], 0x1d2327, 0.0012);

    // ③ 杯盖接线柱 → 测试仪黑端子（蓝）：同样从柱顶垂直引出，再从杯前落到台面
    this._wire([
      this.cupPortOut.clone(),
      V(this.cupPortOut.x, this.cupTermY + 0.011, this.cupPortOut.z),
      V(this.cupPortOut.x + 0.024, this.cupTermY + 0.040, this.cupPortOut.z + 0.012),
      V(CUP.x + 0.056, 0.110, CUP.z + 0.032),
      V(0.020, 0.032, 0.098),
      V(0.132, 0.013, 0.086),
      V(0.198, 0.023, 0.070),
      V(this.termBlackPos.x, this.termBlackPos.y - 0.002, 0.052),
      this.termBlackPos.clone(),
    ], 0x2b56b8, 0.0013);

    // ④ 插座 → 测试仪红端子（红）：铜引线，沿**底板上表面**往前、下到台面再进端子。
    //    旧版在 y≈0.014 处横穿 x=−0.12…0.06，既钻进底板（顶面 y=0.03）又穿过保温杯。
    this._wire([
      sock.clone(),
      V(HX + 0.140, LIFT + 0.036, HZ + 0.086),
      V(-0.100, 0.026, 0.060),
      V(0.010, 0.011, 0.064),
      V(0.108, 0.008, 0.058),
      V(0.160, 0.020, 0.052),
      this.termRedPos.clone(),
    ], 0xa52e26, 0.0013);

    // ⑤ 加热线：测试仪加热插座 → 加热筒顶（随升降重建）
    this.heatWireMat = new THREE.MeshStandardMaterial({ color: 0x54341f, roughness: 0.82, metalness: 0.06 });
    this.heatWire = new THREE.Mesh(new THREE.BufferGeometry(), this.heatWireMat);
    this.heatWire.castShadow = true;
    this.scene.add(this.heatWire);
    this._rebuildHeatWire();
  }

  _rebuildHeatWire() {
    // 参考版的做法：从测试仪前面的输出口出来，沿前侧（z 固定）悬空升起，
    // 最后从上前方垂到加热筒顶 —— 不是顺着地面/立柱爬上去
    const p0 = this.heatPortPos;
    const topY = this.heaterY + HEAT_H / 2;
    // ★ 三段走法：从插座竖直起来 → 贴着台面横穿到加热仪右前方 → 沿防风筒外侧竖直上去 → 顶上去绕进筒顶
    //   旧版是从插座到筒顶拉一条对角线，横穿整个画面、还从加热筒正面划过去（加热筒升到顶时弧顶直接出画）
    const midY = Math.max(LIFT + 0.080, Math.min(topY - 0.070, LIFT + 0.165));
    // ★ 离防风筒远一点（r≈0.138 vs 筒 0.09）：贴着筒壁走会"从透明筒中间穿过去"的错觉
    const sideX = HX + 0.126;
    const sideZ = HZ + 0.056;
    const pts = [
      p0.clone(),
      new THREE.Vector3(p0.x - 0.004, p0.y + 0.022, p0.z + 0.006),
      new THREE.Vector3(p0.x - 0.028, 0.046, 0.058),      // 落到台面高度，贴着底板前缘横穿
      new THREE.Vector3(HX + 0.230, 0.044, 0.062),
      new THREE.Vector3(HX + 0.150, 0.050, HZ + 0.070),
      new THREE.Vector3(sideX, midY, sideZ),
    ];
    for (let i = 1; i <= 4; i++) {
      const t = i / 4;
      pts.push(new THREE.Vector3(sideX, midY + (topY + 0.030 - midY) * t, sideZ));
    }
    // 越过筒沿 → 走到接线柱正上方 → 竖直插进柱顶
    const T = this.heatTerm || { x: 0.020, z: 0.020 };
    pts.push(new THREE.Vector3(HX + 0.056, topY + 0.034, HZ + 0.034));
    pts.push(new THREE.Vector3(HX + T.x + 0.001, topY + 0.033, HZ + T.z));
    pts.push(new THREE.Vector3(HX + T.x, topY + 0.024, HZ + T.z));
    pts.push(new THREE.Vector3(HX + T.x, topY + 0.0118, HZ + T.z));
    const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.38);
    const geo = new THREE.TubeGeometry(curve, 72, 0.0011, 6, false);
    this.heatWire.geometry.dispose();
    this.heatWire.geometry = geo;
  }

  // ═══════════════════════════════════════════ 状态
  update(s = {}) {
    Object.assign(this.state, s);

    // 加热装置升降（手轮随之转动）
    // ★ 时间驱动：按帧插值在 6 fps 的无头/弱机上一帧只走 12 %，升降会慢 5 倍
    // ★ 先让隔热盖退开，加热装置才下降 —— 否则筒子会从盖子上碾过去
    const wantDown = !!this.state.heaterDown && this.coverT < 0.06;
    const targetY = wantDown ? HEAT_DOWN : HEAT_UP;
    const nowH = performance.now();
    const dth = Math.min(0.5, (nowH - (this._heatPrev || nowH)) / 1000);
    this._heatPrev = nowH;
    const prev = this.heaterY;
    const diff = targetY - this.heaterY;
    const maxStep = 0.22 * dth;                 // 0.22 m/s ≈ 1 s 走完全程
    this.heaterY += Math.abs(diff) <= maxStep ? diff : Math.sign(diff) * maxStep;
    this.carriage.position.y = this.heaterY;
    const dY = this.heaterY - prev;
    this.wheelAngle -= dY * 26;              // 升降 1 m ≈ 转 4.1 rad
    this.wheelSpin.rotation.z = this.wheelAngle;
    if (Math.abs(dY) > 1e-5) this._rebuildHeatWire();

    // 装样：默认台上只有热电偶针；放上样品后从上方落到台面
    this.sampleGroup.visible = !!this.state.loaded;
    if (this.sampleDropT0) {
      const k = Math.min(1, (performance.now() - this.sampleDropT0) / 420);
      this.sampleDrop = 0.048 * (1 - k) * (1 - k);
      if (k >= 1) { this.sampleDrop = 0; this.sampleDropT0 = 0; }
    }
    this.sampleGroup.position.y = this.sampleBaseY + this.sampleDrop;

    // 隔热盖：台面停放位 → 抬起 → 平移到筒口 → 落下（不是一条直线穿墙）
    // ★ 用时间推进而不是按帧插值：无头/低帧率下按帧插值会慢好几倍
    // ★ 加热装置升到顶以后，盖子才动 —— 否则盖子在筒口和加热筒之间对穿
    const now = performance.now();
    const dtc = Math.min(0.5, (now - (this._coverPrev || now)) / 1000);
    this._coverPrev = now;
    const heaterClear = this.heaterY > HEAT_UP - 0.012;
    const tgtT = (this.state.coverOn && heaterClear) ? 1 : 0;
    const step = dtc / 0.85;
    if (this.coverT < tgtT) this.coverT = Math.min(tgtT, this.coverT + step);
    else if (this.coverT > tgtT) this.coverT = Math.max(tgtT, this.coverT - step);
    this.cover.position.copy(this._coverPath(this.coverT));
    if (this.coverLabel) {
      this.coverLabel.visible = this.coverT < 0.05
        && (!this.viewName || ['iso', 'heater'].includes(this.viewName));
    }

    // 电热丝通电：暗红 → 橙红（样品本身不发光）
    const h = clamp(this.state.heat, 0, 1);
    this.coilMat.emissiveIntensity = h * 1.6;
    this.coilMat.color.setHex(h > 0.02 ? 0x8a3a1c : 0x6b4a34);
    this.heatLight.intensity = 0.12 * h;
    if (this.rimGlowMat) this.rimGlowMat.opacity = (theme.name === 'light' ? 0.34 : 0.58) * h;
    this.boreMat.color.setRGB(0.08 + 0.22 * h, 0.055 + 0.07 * h, 0.045 + 0.03 * h);
    this.ledMat.color.setHex(h > 0.05 ? 0xff3b30 : 0x3a1414);

    this._paintSample();
    this._paintPanel();
  }

  // ═══════════════════════════════════════════ 视角
  setView(name) {
    this.viewName = name;
    for (const d of this.labels || []) {
      if (d.sp && d.views) d.sp.visible = d.views.includes(name);
    }
    const V = {
      iso: { p: [0.42, 0.50, 0.90], t: [-0.05, 0.19, 0.0] },
      heater: { p: [0.30, 0.66, 1.00], t: [HX + 0.01, 0.26, HZ + 0.02] },
      meter: { p: [0.36, 0.31, 0.62], t: [MET.x - 0.01, 0.055, MET.z + 0.03] },
      cup: { p: [0.085, 0.285, 0.44], t: [CUP.x + 0.008, 0.100, CUP.z - 0.008] },
    }[name];
    if (!V) return;
    // ★ 画布越窄（小笔记本、竖屏），水平视野越小 → 机位按比例往后拉
    const tgt = new THREE.Vector3(...V.t);
    const k = clamp(1.15 / Math.max(0.6, this.camera.aspect), 1, 1.35);
    const to = new THREE.Vector3(...V.p).sub(tgt).multiplyScalar(k).add(tgt);
    this.camAnim = {
      from: this.camera.position.clone(), to,
      tFrom: this.controls.target.clone(), tTo: tgt,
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

  animate = () => {
    if (this.disposed) return;
    this._raf = requestAnimationFrame(this.animate);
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

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this._raf);
    this.controls.dispose();
    this.renderer.dispose();
  }
}
