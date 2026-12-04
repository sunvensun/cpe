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
 *   样品 φ12×18（同体积 2 cm³），热电偶针从台下穿进样品中心。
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
const HEAT_UP = 4.75 * S;     // 车架升起（筒底让开筒口 + 隔热盖厚度）
const HEAT_DOWN = 2.0 * S;    // 车架降下（筒底降到样品台面）
const SHIELD_R = 1.2 * S;     // 防风筒半径（φ180）
const SHIELD_H = 2.5 * S;
const SHIELD_TOP = LIFT + 2.8 * S;
const PLAT_Y = LIFT + 0.5 * S;   // 样品台中心
const PLAT_H = 0.1 * S;
const SAMPLE_R = 0.006;       // 样品 φ12
const SAMPLE_H = 0.018;       // 高 18 → 2.03 cm³
const COVER_R = 0.65 * S;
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
      // ★ 白底上"提亮"就是"消失"：只提 0.12，金属度压到 0.40×
      if (light) m.color.lerp(new THREE.Color(0xffffff), 0.12);
      if ('metalness' in m) m.metalness = light ? m.userData.metal * 0.40 : m.userData.metal;
    }
    // 防风筒玻璃：暗场里 0.10 刚好，白底上等于没有墙 → 浅色主题加深、加一点镜面
    if (this.shieldGlass) {
      this.shieldGlass.material.opacity = light ? 0.15 : 0.13;
      this.shieldGlass.material.color.set(light ? 0x6f93aa : 0x9fc4d8);
      this.shieldGlass.material.metalness = light ? 0.35 : 0.12;
    }
    if (this.cupShellMat) {
      this.cupShellMat.opacity = light ? 0.26 : 0.40;
      this.cupShellMat.metalness = light ? 0.10 : 0.30;
      this.cupShellMat.color.set(light ? 0x7d97a9 : 0x93a7b6);
    }
    this._paintSample();
    for (const d of this.labels || []) this._paintLabel(d);
    this._paintPanel(true);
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
    this.wheelSpin.position.set(0.8 * S, 2.0 * S, -1.1 * S);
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
    axle.position.set(0.4 * S, 2.0 * S, -1.1 * S);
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

  // ═══════════════════════════════════════════ 样品台 / 样品 / 热电偶针
  _buildSample() {
    const g = new THREE.Group();
    g.position.set(HX, 0, HZ);
    this.scene.add(g);

    // 样品台 φ120 × 7.5
    const plate = this._cyl(0.40 * S, PLAT_H, this._metal(0x4a4a5a, 0.52, 0.35), 'y', 40);
    plate.position.y = PLAT_Y;
    g.add(plate);

    // 热电偶针：从台下穿进样品中心
    const needleMat = this._metal(0xb9a184, 0.38, 0.7);
    const needle = new THREE.Mesh(new THREE.CylinderGeometry(0.0011, 0.0019, 0.016, 10), needleMat);
    needle.position.y = PLAT_Y + PLAT_H / 2 + 0.008;
    g.add(needle);
    const needleBase = this._cyl(0.06 * S, 0.05 * S, this._metal(0x8d9aa5, 0.44, 0.5), 'y', 14);
    needleBase.position.y = LIFT + 0.55 * S;
    g.add(needleBase);

    // 样品（φ12×18）：立在样品台上
    this.sampleGroup = new THREE.Group();
    this.sampleGroup.position.set(0, PLAT_Y + PLAT_H / 2, 0);
    g.add(this.sampleGroup);

    this.bodyMat = new THREE.MeshStandardMaterial({
      color: BASE_COLOR.Cu, roughness: 0.38, metalness: 0.55,
    });
    this._reg(this.bodyMat, BASE_COLOR.Cu);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(SAMPLE_R, SAMPLE_R, SAMPLE_H, 32), this.bodyMat);
    body.position.y = SAMPLE_H / 2;
    body.castShadow = true;
    body.receiveShadow = true;
    this.sampleGroup.add(body);
    for (const y of [0.0005, SAMPLE_H - 0.0005]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(SAMPLE_R - 0.0003, 0.00035, 6, 26), this.bodyMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = y;
      this.sampleGroup.add(ring);
    }

    // 热电偶插座（底板右前）
    const socket = this._cyl(0.08 * S, 0.15 * S, this._metal(0x8d9aa5, 0.44, 0.5), 'y', 16);
    socket.position.set(1.5 * S, LIFT + 0.38 * S, 0.5 * S);
    g.add(socket);

    this.tcSocket = new THREE.Vector3(HX + 1.5 * S, LIFT + 0.38 * S, HZ + 0.5 * S);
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

  setMat(mat) {
    this.state.mat = mat;
    this._paintSample();
  }

  // ═══════════════════════════════════════════ 隔热盖
  _buildCover() {
    const g = new THREE.Group();
    this.scene.add(g);
    this.cover = g;

    const mat = this._metal(0x3f4a54, 0.5, 0.5);
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(COVER_R, COVER_R, COVER_T, 40), mat);
    disc.castShadow = true;
    disc.receiveShadow = true;
    g.add(disc);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(COVER_R, 0.02 * S, 8, 40), this._metal(0x59646e, 0.42, 0.6));
    ring.rotation.x = Math.PI / 2;
    ring.position.y = COVER_T / 2;
    g.add(ring);
    const handle = this._cyl(0.055 * S, 0.16 * S, this._metal(0x8d9aa5, 0.36, 0.7), 'y', 14);
    handle.position.y = COVER_T / 2 + 0.06 * S;
    g.add(handle);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.07 * S, 14, 10), this._plastic(0x2b333a, 0.6));
    knob.position.y = COVER_T / 2 + 0.13 * S;
    g.add(knob);

    // 台面左侧停放位 → 防风筒口
    this.coverTable = new THREE.Vector3(HX - 0.098, LIFT + COVER_T / 2, HZ + 0.185);
    this.coverShield = new THREE.Vector3(HX, SHIELD_TOP + COVER_T / 2 + 0.0012, HZ);
    g.position.copy(this.coverTable);

    this._label('隔热盖', HX - 0.098, 0.075, HZ + 0.185, 0.0055, 0xa8c6d8, ['iso', 'heater']);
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

    // 加热输出插座（四芯）
    const sock = this._cyl(0.08 * S, 0.06 * S, this._metal(0x1e252b, 0.6, 0.4), 'z', 18);
    sock.position.set(-1.62 * S, 0.030, MET.d / 2 + 0.004);
    g.add(sock);
    const sockRing = new THREE.Mesh(new THREE.TorusGeometry(0.08 * S, 0.015 * S, 8, 18), this._metal(0x8d9aa5, 0.4, 0.6));
    sockRing.position.copy(sock.position);
    g.add(sockRing);
    for (let i = 0; i < 4; i++) {
      const pin = this._cyl(0.012 * S, 0.03 * S, this._metal(0xb9c4cd, 0.35, 0.8), 'z', 8);
      pin.position.set(-1.62 * S + ((i % 2) - 0.5) * 0.06 * S,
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
    this.heatPortPos = new THREE.Vector3(MET.x - 1.62 * S, LIFT + 0.030, MET.z + MET.d / 2 + 0.010);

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

    const win = (x, y, w, h) => {
      c.fillStyle = '#05100b';
      c.fillRect(x, y, w, h);
      c.strokeStyle = 'rgba(20,30,26,0.9)';
      c.lineWidth = 4;
      c.strokeRect(x, y, w, h);
    };
    // 左：热电势（三位小数）
    win(26, 16, 288, 116);
    c.fillStyle = '#22303a';
    c.font = '600 21px ui-sans-serif, "Microsoft YaHei", sans-serif';
    c.textAlign = 'left';
    c.textBaseline = 'alphabetic';
    c.fillText('热电势 / mV', 40, 42);
    c.fillStyle = '#7dffc0';
    c.font = '700 62px ui-monospace, Consolas, monospace';
    c.textAlign = 'right';
    c.fillText(s.E.toFixed(3), 296, 116);

    // 右：计时（0.01 s）
    win(326, 16, 288, 116);
    c.fillStyle = '#22303a';
    c.font = '600 21px ui-sans-serif, "Microsoft YaHei", sans-serif';
    c.textAlign = 'left';
    c.fillText('计时 / s', 340, 42);
    c.fillStyle = '#ffd166';
    c.font = '700 62px ui-monospace, Consolas, monospace';
    c.textAlign = 'right';
    c.fillText(s.tRun.toFixed(2), 596, 116);

    // 下半区丝印（硬件就装在这一带）
    c.fillStyle = '#2b3742';
    c.font = '600 17px ui-monospace, Consolas, monospace';
    c.textAlign = 'left';
    c.fillText('HEAT', 40, 186);
    c.fillText('INPUT', 196, 186);
    c.textAlign = 'right';
    c.fillText('RESET', 452, 186);
    c.fillText('START', 604, 186);

    this.pTex.needsUpdate = true;
  }

  // ═══════════════════════════════════════════ 保温杯（冰水冷端）
  _buildCup() {
    const g = new THREE.Group();
    g.position.set(CUP.x, 0, CUP.z);
    this.scene.add(g);

    // 杯壁半透明 —— 否则"冰水"看不见，学生不知道冷端在哪
    const shell = new THREE.Mesh(
      new THREE.CylinderGeometry(CUP.r, CUP.r * 0.92, CUP.h, 36, 1, true),
      new THREE.MeshStandardMaterial({
        color: 0x93a7b6, roughness: 0.28, metalness: 0.30,
        transparent: true, opacity: 0.40, side: THREE.DoubleSide, depthWrite: false,
      })
    );
    this.cupShellMat = shell.material;
    shell.position.y = CUP.h / 2;
    g.add(shell);

    const inner = new THREE.Mesh(
      new THREE.CylinderGeometry(CUP.r * 0.90, CUP.r * 0.84, CUP.h - 0.01, 30, 1, true),
      new THREE.MeshStandardMaterial({
        color: 0xdfe9f0, roughness: 0.3, metalness: 0.1,
        transparent: true, opacity: 0.14, side: THREE.DoubleSide, depthWrite: false,
      })
    );
    inner.position.y = CUP.h / 2;
    g.add(inner);

    const bottom = new THREE.Mesh(
      new THREE.CircleGeometry(CUP.r * 0.92, 30),
      new THREE.MeshStandardMaterial({ color: 0x8fa2b0, roughness: 0.45, metalness: 0.3 })
    );
    bottom.rotation.x = -Math.PI / 2;
    bottom.position.y = 0.004;
    g.add(bottom);

    // 冰水
    this.waterMat = new THREE.MeshStandardMaterial({
      color: 0x2f86b8, roughness: 0.06, metalness: 0.0, transparent: true, opacity: 0.80,
    });
    const water = new THREE.Mesh(
      new THREE.CylinderGeometry(CUP.r * 0.86, CUP.r * 0.80, CUP.h * 0.62, 30), this.waterMat);
    water.position.y = 0.005 + CUP.h * 0.31;
    g.add(water);

    // 浮冰
    const iceMat = new THREE.MeshStandardMaterial({
      color: 0xf7fdff, roughness: 0.05, metalness: 0.0, transparent: true, opacity: 0.92,
    });
    for (let i = 0; i < 5; i++) {
      const s = CUP.r * 0.30 + (i % 3) * CUP.r * 0.07;
      const ice = new THREE.Mesh(new THREE.BoxGeometry(s, s * 0.75, s * 0.9), iceMat);
      const a = i * 1.55;
      ice.position.set(Math.cos(a) * CUP.r * 0.32, CUP.h * 0.55 + (i % 3) * CUP.h * 0.05, Math.sin(a) * CUP.r * 0.32);
      ice.rotation.set(i * 0.6, i * 1.2, i * 0.5);
      g.add(ice);
    }

    // 杯口厚沿
    const rim = new THREE.Mesh(
      new THREE.CylinderGeometry(CUP.r + 0.0015, CUP.r + 0.0015, 0.006, 36, 1, true),
      new THREE.MeshStandardMaterial({ color: 0x9fb0bd, roughness: 0.32, metalness: 0.35, side: THREE.DoubleSide })
    );
    rim.position.y = CUP.h;
    g.add(rim);
    const rimTop = new THREE.Mesh(
      new THREE.RingGeometry(CUP.r * 0.86, CUP.r + 0.0015, 36),
      new THREE.MeshStandardMaterial({ color: 0xb9c8d3, roughness: 0.35, metalness: 0.3, side: THREE.DoubleSide })
    );
    rimTop.rotation.x = -Math.PI / 2;
    rimTop.position.y = CUP.h + 0.003;
    g.add(rimTop);

    // 中心孔：冷端从这里插进去
    const hole = this._cyl(0.04 * S, 0.1 * S, this._plastic(0x2b333a, 0.7), 'y', 16);
    hole.position.set(0, CUP.h + 0.004, 0);
    g.add(hole);

    // 冷端浸在冰水里
    this.cupMouth = new THREE.Vector3(CUP.x, CUP.h + 0.012, CUP.z);
    this.cupDip = new THREE.Vector3(CUP.x + 0.002, CUP.h * 0.42, CUP.z + 0.002);
    const probe = this._cyl(0.0016, CUP.h * 0.78, this._metal(0xc9d6df, 0.35, 0.5), 'y', 12);
    probe.position.set(CUP.x + 0.001, CUP.h * 0.72, CUP.z + 0.0015);
    this.scene.add(probe);
    const bead = new THREE.Mesh(
      new THREE.SphereGeometry(0.0026, 12, 10),
      new THREE.MeshStandardMaterial({ color: 0x8d6a4a, roughness: 0.5, metalness: 0.6 })
    );
    bead.position.copy(this.cupDip);
    this.scene.add(bead);

    this._label('冰水（冷端 0 ℃）', CUP.x - 0.03, CUP.h + 0.035, CUP.z + 0.012, 0.0054, 0xa8c6d8, ['iso', 'cup']);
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

    // ① 热电偶针 → 插座（黑红相间的补偿导线）
    this._stripedWire([
      V(HX, LIFT + 0.03, HZ),
      V(HX + 0.030, LIFT + 0.010, HZ + 0.020),
      V(HX + 0.080, LIFT + 0.006, HZ + 0.038),
      sock.clone(),
    ], 0.0012, 14);

    // ② 插座 → 杯口 → 浸入冰水（黑）
    this._wire([
      sock.clone(),
      V(HX + 0.13, LIFT + 0.075, HZ + 0.055),
      V(CUP.x - 0.055, CUP.h + 0.055, CUP.z - 0.02),
      V(CUP.x - 0.012, CUP.h + 0.020, CUP.z - 0.002),
      this.cupMouth.clone(),
      this.cupDip.clone(),
    ], 0x1d2327, 0.0012);

    // ③ 冰水冷端 → 出杯口 → 测试仪黑端子（蓝）
    this._wire([
      this.cupDip.clone(),
      V(CUP.x + 0.010, CUP.h + 0.016, CUP.z + 0.008),
      V(CUP.x + 0.055, 0.075, CUP.z + 0.030),
      V(0.060, 0.045, 0.075),
      V(MET.x - 0.035, LIFT + 0.030, MET.z + MET.d / 2 + 0.030),
      this.termBlackPos.clone(),
    ], 0x2b56b8, 0.0014);

    // ④ 插座 → 测试仪红端子（红）
    this._wire([
      sock.clone(),
      V(HX + 0.115, LIFT + 0.010, HZ + 0.085),
      V(-0.120, LIFT + 0.006, 0.080),
      V(0.060, LIFT + 0.008, 0.090),
      this.termRedPos.clone(),
    ], 0xa52e26, 0.0014);

    // ⑤ 加热线：测试仪加热插座 → 加热筒顶（随升降重建）
    this.heatWireMat = new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 0.75, metalness: 0.1 });
    this.heatWire = new THREE.Mesh(new THREE.BufferGeometry(), this.heatWireMat);
    this.heatWire.castShadow = true;
    this.scene.add(this.heatWire);
    this._rebuildHeatWire();
  }

  _rebuildHeatWire() {
    const p0 = this.heatPortPos;
    const top = this.heaterY + HEAT_H / 2;
    const pts = [
      p0.clone(),
      new THREE.Vector3(MET.x - 0.070, LIFT + 0.020, MET.z + MET.d / 2 + 0.045),
      new THREE.Vector3(-0.060, LIFT + 0.016, 0.085),
      new THREE.Vector3(HX + 0.085, LIFT + 0.016, 0.030),
      new THREE.Vector3(HX + 0.062, top * 0.55, 0.022),
      new THREE.Vector3(HX + 0.030, top - 0.020, 0.012),
      new THREE.Vector3(HX + 0.010, top - 0.004, 0.004),
    ];
    const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.3);
    const geo = new THREE.TubeGeometry(curve, 64, 0.0018, 6, false);
    this.heatWire.geometry.dispose();
    this.heatWire.geometry = geo;
  }

  // ═══════════════════════════════════════════ 状态
  update(s = {}) {
    Object.assign(this.state, s);

    // 加热装置升降（手轮随之转动）
    const targetY = this.state.heaterDown ? HEAT_DOWN : HEAT_UP;
    const prev = this.heaterY;
    this.heaterY += (targetY - this.heaterY) * 0.12;
    if (Math.abs(targetY - this.heaterY) < 0.0006) this.heaterY = targetY;
    this.carriage.position.y = this.heaterY;
    const dY = this.heaterY - prev;
    this.wheelAngle -= dY * 26;              // 升降 1 m ≈ 转 4.1 rad
    this.wheelSpin.rotation.z = this.wheelAngle;
    if (Math.abs(dY) > 1e-5) this._rebuildHeatWire();

    // 隔热盖：台面 ↔ 防风筒口
    const tgt = this.state.coverOn ? this.coverShield : this.coverTable;
    this.cover.position.lerp(tgt, 0.14);
    if (this.cover.position.distanceTo(tgt) < 0.0008) this.cover.position.copy(tgt);

    // 电热丝通电：暗红 → 橙红（样品本身不发光）
    const h = clamp(this.state.heat, 0, 1);
    this.coilMat.emissiveIntensity = h * 1.6;
    this.coilMat.color.setHex(h > 0.02 ? 0x8a3a1c : 0x6b4a34);
    this.heatLight.intensity = 0.12 * h;
    this.boreMat.color.setRGB(0.08 + 0.22 * h, 0.055 + 0.07 * h, 0.045 + 0.03 * h);
    this.ledMat.color.setHex(h > 0.05 ? 0xff3b30 : 0x3a1414);

    this._paintSample();
    this._paintPanel();
  }

  // ═══════════════════════════════════════════ 视角
  setView(name) {
    for (const d of this.labels || []) {
      if (d.sp && d.views) d.sp.visible = d.views.includes(name);
    }
    const V = {
      iso: { p: [0.52, 0.56, 0.92], t: [0.01, 0.19, 0.0] },
      heater: { p: [0.20, 0.46, 0.80], t: [HX + 0.01, 0.22, HZ + 0.01] },
      meter: { p: [0.36, 0.31, 0.62], t: [MET.x - 0.01, 0.055, MET.z + 0.03] },
      cup: { p: [0.19, 0.35, 0.76], t: [CUP.x - 0.01, 0.06, CUP.z] },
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
