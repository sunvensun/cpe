/**
 * 用冷却法测金属的比热容 —— 三维装置（按教材图 4-31 / 参考版结构复刻）
 *
 *   1—加热插座  2—防尘罩（防风筒）  3—底座  4—立柱
 *   5—手轮      6—底板              7—热电偶插座  8—隔热盖
 *
 *   左：**加热仪** —— 底板 + 立柱（带齿条）+ 沿立柱升降的加热装置（φ48×160 空心筒，
 *       内装电热丝）+ 手轮（转动它使加热装置升降）；筒内套住样品，外有有机玻璃防风筒，
 *       筒口有带中心孔的顶盖；台面左侧放**隔热盖**。
 *   中前：**保温杯** —— 冰水混合物，热电偶冷端插在里面（0 ℃）。
 *   右：**数字测试仪** —— 热电势（mV，三位半）+ 计时（s）+ 加热指示灯 + 加热插座
 *       + 红/黑输入端子 + 复位/启动按钮。
 *   样品：φ12×18 的铜/铁/铝圆柱（同体积 2 cm³），立在防风筒内的样品台上，
 *        热电偶针从下方插进样品小孔。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { INSTR, BASE_COLOR, clamp } from '../core/calorimetry.js';
import { theme } from '../ui/theme.js';

// ── 加热仪
const AX = -0.22;          // 样品 / 加热装置轴线 x
const AZ = 0.00;           // 轴线 z
const COL_Z = -0.100;      // 立柱 z
const BASE_Y = 0.024;      // 底板顶面
const PLATE_Y = 0.025;     // 样品台顶面
const SAMPLE_R = 0.006;    // 样品 φ12
const SAMPLE_H = 0.018;    // 高 18 → 体积 2.03 cm³
const SHIELD_R = 0.060;    // 防风筒 φ120
const SHIELD_TOP = 0.232;  // 防风筒口
const HEAT_DOWN = 0.026;   // 加热装置下降到底（套住样品）
const HEAT_UP = 0.245;     // 升起（让开防风筒口）
const HEAT_H = 0.200;      // 加热筒高（够长，横臂才能留在防风筒口之上）
const ARM_Y = 0.212;       // 横臂 / 滑块 / 手轮在车架局部坐标里的高度

// ── 测试仪
const MET = { x: 0.215, z: 0.015, w: 0.285, h: 0.090, d: 0.170 };

// ── 保温杯
const CUP = { x: 0.020, z: 0.170, r: 0.029, h: 0.132 };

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
    this.camera.position.set(0.46, 0.36, 0.86);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 0.20;
    this.controls.maxDistance = 3;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(-0.02, 0.08, 0.02);

    const S = theme.scene;
    this.hemi = new THREE.HemisphereLight(0xbfd8e8, 0x101820, S.hemi);
    this.scene.add(this.hemi);

    this.keyLight = new THREE.DirectionalLight(0xffffff, S.key);
    this.keyLight.position.set(0.9, 1.6, 1.1);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 0.2;
    this.keyLight.shadow.camera.far = 4;
    const d = 0.7;
    Object.assign(this.keyLight.shadow.camera, { left: -d, right: d, top: d, bottom: -d });
    this.keyLight.shadow.bias = -0.0012;
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(0x7fd8ff, S.rim);
    this.rimLight.position.set(-1.0, 0.9, -0.8);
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
    const light = theme.name === 'light';
    for (const m of this._mats) {
      if (!m.userData.base) continue;
      m.color.copy(m.userData.base);
      // ★ 白底上"提亮"就是"消失"：只提 0.12，金属度压到 0.40×，
      //   否则强反射把立柱/加热筒全洗成白的，和背景分不开
      if (light) m.color.lerp(new THREE.Color(0xffffff), 0.12);
      if ('metalness' in m) m.metalness = light ? m.userData.metal * 0.40 : m.userData.metal;
    }
    // 防风筒玻璃：暗场里 0.075 刚好，白底上等于没有墙 → 浅色主题加深、加一点镜面
    if (this.shieldGlass) {
      this.shieldGlass.material.opacity = light ? 0.11 : 0.095;
      this.shieldGlass.material.color.set(light ? 0x6f93aa : 0x9fc4d8);
      this.shieldGlass.material.metalness = light ? 0.35 : 0.12;
      this.shieldGlass.material.roughness = light ? 0.16 : 0.10;
    }
    // 保温杯：白底上杯壁反射太亮会把里面的冰水盖住 → 浅色主题减反射、降不透明度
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

  // ═══════════════════════════════════════════ 加热仪本体（底板 / 立柱 / 齿条）
  _buildHeaterUnit() {
    const g = new THREE.Group();
    g.position.set(AX, 0, AZ);
    this.scene.add(g);
    this.heaterUnit = g;

    // 底板 + 四个胶脚
    const plate = this._box(0.30, 0.024, 0.22, this._plastic(0x2b343c, 0.68));
    plate.position.set(0, BASE_Y / 2, -0.010);
    g.add(plate);
    const pedge = this._edge(new THREE.BoxGeometry(0.30, 0.024, 0.22), 0x0b1116, 0.55);
    pedge.position.copy(plate.position);
    g.add(pedge);
    const footMat = this._plastic(0x14191e, 0.85);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const f = this._cyl(0.007, 0.008, footMat, 'y', 14);
        f.position.set(sx * 0.130, 0.004, -0.010 + sz * 0.088);
        g.add(f);
      }
    }

    // 立柱（后面）+ 齿条
    const colMat = this._metal(0x39434c, 0.58, 0.55);
    const col = this._box(0.030, 0.480, 0.034, colMat);
    col.position.set(0, BASE_Y + 0.240, COL_Z - AZ);
    g.add(col);
    const colEdge = this._edge(new THREE.BoxGeometry(0.030, 0.480, 0.034), 0x0b1116, 0.5);
    colEdge.position.copy(col.position);
    g.add(colEdge);

    // 齿条：立柱前面的竖条 + 一排齿（手轮转动时齿咬合，看得出升降机构）
    const rackZ = COL_Z - AZ + 0.019;
    const strip = this._box(0.014, 0.400, 0.004, this._metal(0x5b6772, 0.45, 0.7));
    strip.position.set(0, BASE_Y + 0.235, rackZ);
    g.add(strip);
    for (let i = 0; i < 19; i++) {
      const tooth = this._box(0.016, 0.006, 0.006, this._metal(0x6b7783, 0.42, 0.72));
      tooth.position.set(0, BASE_Y + 0.050 + i * 0.0180, rackZ + 0.004);
      g.add(tooth);
    }

    // ── 升降小车（滑块 + 横臂 + 加热装置 + 手轮），整组沿 y 移动
    const car = new THREE.Group();
    car.position.set(0, HEAT_UP, 0);
    g.add(car);
    this.carriage = car;

    const slider = this._box(0.044, 0.048, 0.052, this._metal(0x4a555f, 0.5, 0.6));
    slider.position.set(0, ARM_Y, COL_Z - AZ);
    car.add(slider);
    const sliderEdge = this._edge(new THREE.BoxGeometry(0.044, 0.048, 0.052), 0x0b1116, 0.5);
    sliderEdge.position.copy(slider.position);
    car.add(sliderEdge);

    // 横臂：从立柱前伸到加热筒轴线（在防风筒口之上，不会切到筒壁）
    const arm = this._box(0.020, 0.024, Math.abs(COL_Z - AZ) + 0.032, this._metal(0x424d57, 0.55, 0.6));
    arm.position.set(0, ARM_Y, (COL_Z - AZ) / 2 + 0.005);
    car.add(arm);

    // 加热筒（φ48×200，空心）
    const heater = new THREE.Group();
    heater.position.set(0, 0, 0);
    car.add(heater);
    this.heater = heater;

    const bodyMat = this._metal(0x6b7681, 0.44, 0.58);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, HEAT_H, 36), bodyMat);
    body.position.y = HEAT_H / 2;
    body.castShadow = true;
    heater.add(body);

    // 内腔（黑）—— 加热时能看到里面透出的暗红
    this.boreMat = new THREE.MeshStandardMaterial({
      color: 0x14100d, roughness: 0.9, metalness: 0.1, side: THREE.BackSide,
    });
    const bore = new THREE.Mesh(new THREE.CylinderGeometry(0.0185, 0.0185, HEAT_H + 0.001, 28, 1, true), this.boreMat);
    bore.position.y = HEAT_H / 2;
    heater.add(bore);

    // 底口环
    const bottomRing = new THREE.Mesh(
      new THREE.RingGeometry(0.0185, 0.024, 32),
      new THREE.MeshStandardMaterial({ color: 0x2a333b, side: THREE.DoubleSide, roughness: 0.6 })
    );
    bottomRing.rotation.x = Math.PI / 2;
    bottomRing.position.y = 0.0005;
    heater.add(bottomRing);

    // 顶盖（封在横臂下面）
    const cap = this._cyl(0.0245, 0.006, this._metal(0x6a7580, 0.42, 0.7), 'y', 36);
    cap.position.y = HEAT_H - 0.003;
    heater.add(cap);

    // 电热丝：筒内 6 圈（通电时红亮 —— 这是加热元件，不是样品）
    this.coilMat = new THREE.MeshStandardMaterial({
      color: 0x6b4a34, roughness: 0.55, metalness: 0.5,
      emissive: new THREE.Color(0xff4a12), emissiveIntensity: 0,
    });
    this._reg(this.coilMat, 0x6b4a34);
    for (let i = 0; i < 8; i++) {
      const coil = new THREE.Mesh(new THREE.TorusGeometry(0.0155, 0.0012, 6, 22), this.coilMat);
      coil.rotation.x = Math.PI / 2;
      coil.position.y = 0.020 + i * 0.022;
      heater.add(coil);
    }
    // 筒内一点暖光（distance 小，不能透壳把底板照成橙色）
    this.heatLight = new THREE.PointLight(0xff6a20, 0, 0.075, 2);
    this.heatLight.position.set(0, 0.080, 0);
    heater.add(this.heatLight);

    // ── 手轮（轮轴沿 x，装在横臂右侧）
    this.wheelSpin = new THREE.Group();
    this.wheelSpin.position.set(0.072, ARM_Y, 0);
    this.wheelSpin.rotation.y = Math.PI / 2;   // 局部 z 轴 → 世界 x；绕局部 z 转就是绕轴转
    car.add(this.wheelSpin);
    const wheelMat = this._metal(0x4d5862, 0.5, 0.62);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.040, 0.0055, 10, 32), wheelMat);
    this.wheelSpin.add(rim);
    for (let i = 0; i < 4; i++) {
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.076, 0.0042, 0.0042), wheelMat);
      spoke.rotation.z = (i * Math.PI) / 4;
      this.wheelSpin.add(spoke);
    }
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.014, 16), wheelMat);
    hub.rotation.x = Math.PI / 2;              // 轮毂轴也沿局部 z
    this.wheelSpin.add(hub);
    // 轴：从轮心伸向横臂
    const axle = this._cyl(0.0042, 0.062, this._metal(0x6b7783, 0.4, 0.7), 'x', 14);
    axle.position.set(0.042, ARM_Y, 0);
    car.add(axle);

    this._label('加热仪', AX + 0.005, 0.335, AZ + 0.02, 0.0070, 0xa8c6d8, ['iso', 'heater']);
  }

  // ═══════════════════════════════════════════ 防风筒 + 顶盖
  _buildShield() {
    const g = new THREE.Group();
    g.position.set(AX, 0, AZ);
    this.scene.add(g);
    this.shieldGroup = g;

    // 筒底座
    const base = this._cyl(0.070, 0.012, this._metal(0x6a7580, 0.5, 0.55), 'y', 40);
    base.position.y = BASE_Y / 2 + 0.006;
    g.add(base);
    const baseEdge = this._edge(new THREE.CylinderGeometry(0.070, 0.070, 0.012, 40), 0x0b1116, 0.4);
    baseEdge.position.copy(base.position);
    g.add(baseEdge);

    // ★ 透明筒：transmission 会走单独通道并排成灰白实心管 → 用 transparent + DoubleSide
    const glass = new THREE.Mesh(
      new THREE.CylinderGeometry(SHIELD_R, SHIELD_R, SHIELD_TOP - BASE_Y, 40, 1, true),
      new THREE.MeshStandardMaterial({
        color: 0x9fc4d8, roughness: 0.10, metalness: 0.12,
        transparent: true, opacity: 0.095, side: THREE.DoubleSide, depthWrite: false,
      })
    );
    glass.position.y = (SHIELD_TOP + BASE_Y) / 2;
    g.add(glass);
    this.shieldGlass = glass;

    // 上下两道箍
    for (const y of [BASE_Y + 0.004, SHIELD_TOP - 0.004]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(SHIELD_R, 0.0018, 8, 44), this._metal(0x7f9aab, 0.4, 0.5));
      ring.rotation.x = Math.PI / 2;
      ring.position.y = y;
      g.add(ring);
    }

    // 顶盖：带中心孔的圆环（加热筒从这里穿下去）
    const lidMat = this._metal(0x5c6873, 0.46, 0.6);
    const lid = new THREE.Mesh(new THREE.RingGeometry(0.0255, SHIELD_R + 0.002, 44), lidMat);
    lid.rotation.x = -Math.PI / 2;
    lid.position.y = SHIELD_TOP + 0.0015;
    lid.castShadow = true;
    g.add(lid);
    const lidInner = new THREE.Mesh(new THREE.TorusGeometry(0.0255, 0.0016, 8, 36), lidMat);
    lidInner.rotation.x = Math.PI / 2;
    lidInner.position.y = SHIELD_TOP + 0.003;
    g.add(lidInner);
    const lidOuter = new THREE.Mesh(new THREE.TorusGeometry(SHIELD_R + 0.002, 0.0018, 8, 44), lidMat);
    lidOuter.rotation.x = Math.PI / 2;
    lidOuter.position.y = SHIELD_TOP + 0.003;
    g.add(lidOuter);

    this._label('防风筒', AX - 0.055, 0.150, AZ + 0.055, 0.0064, 0xa8c6d8, ['iso', 'heater']);
  }

  // ═══════════════════════════════════════════ 样品台 / 样品 / 热电偶针
  _buildSample() {
    const g = new THREE.Group();
    g.position.set(AX, 0, AZ);
    this.scene.add(g);

    // 样品台
    const plate = this._cyl(0.039, 0.008, this._metal(0x8a949e, 0.44, 0.45), 'y', 36);
    plate.position.y = PLATE_Y - 0.004;
    g.add(plate);

    // 样品（φ12×18）
    this.sampleGroup = new THREE.Group();
    this.sampleGroup.position.set(0, PLATE_Y, 0);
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
    // 上下倒角
    for (const y of [0.0006, SAMPLE_H - 0.0006]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(SAMPLE_R - 0.0003, 0.0004, 6, 26), this.bodyMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = y;
      this.sampleGroup.add(ring);
    }

    // 热电偶针：从样品台下方穿进样品中心小孔
    const needleMat = this._metal(0xb9a184, 0.38, 0.7);
    const needle = this._cyl(0.0012, SAMPLE_H + 0.010, needleMat, 'y', 12);
    needle.position.y = (SAMPLE_H + 0.010) / 2 - 0.004;
    this.sampleGroup.add(needle);
    // 针座（热电偶插座，引出两根线）
    const socket = this._cyl(0.006, 0.012, this._metal(0x8d9aa5, 0.44, 0.5), 'y', 18);
    socket.position.set(0.030, 0.006, 0.004);
    g.add(socket);

    this.tcSocket = new THREE.Vector3(AX + 0.030, 0.012, AZ + 0.004);
    this.tcTip = new THREE.Vector3(AX, PLATE_Y + SAMPLE_H + 0.002, AZ);
  }

  _paintSample() {
    const mat = this.state.mat;
    const base = new THREE.Color(BASE_COLOR[mat] || BASE_COLOR.Cu);
    if (theme.name === 'light') base.lerp(new THREE.Color(0xffffff), 0.08);
    const T = this.state.T;
    const k = clamp((T - 45) / 60, 0, 1);
    // ★ 140 ℃ 的金属不会发红（暗红要 500 ℃ 以上）：只做极轻的暖色偏移，不加自发光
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
    const disc = this._cyl(0.064, 0.007, mat, 'y', 44);
    disc.castShadow = true;
    g.add(disc);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.064, 0.0018, 8, 44), this._metal(0x59646e, 0.42, 0.6));
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.0035;
    g.add(ring);
    const handle = this._cyl(0.005, 0.016, this._metal(0x8d9aa5, 0.36, 0.7), 'y', 14);
    handle.position.y = 0.013;
    g.add(handle);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.0075, 14, 10), this._plastic(0x2b333a, 0.6));
    cap.position.y = 0.022;
    g.add(cap);

    // 台面左侧的停放位 → 防风筒口
    this.coverTable = new THREE.Vector3(AX - 0.155, 0.004, AZ + 0.105);
    this.coverShield = new THREE.Vector3(AX, SHIELD_TOP + 0.006, AZ);
    g.position.copy(this.coverTable);

    this._label('隔热盖', AX - 0.150, 0.055, AZ + 0.108, 0.0060, 0xa8c6d8, ['iso', 'heater']);
  }

  // ═══════════════════════════════════════════ 数字测试仪
  _buildMeter() {
    const g = new THREE.Group();
    g.position.set(MET.x, 0, MET.z);
    this.scene.add(g);
    this.meter = g;

    const body = this._box(MET.w, MET.h, MET.d, this._plastic(0x2b343c, 0.66));
    body.position.y = MET.h / 2 + 0.006;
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
      new THREE.PlaneGeometry(0.262, 0.0818),
      new THREE.MeshBasicMaterial({ map: tex })
    );
    face.position.set(0, 0.056, MET.d / 2 + 0.0015);
    g.add(face);
    this.pCvs = cv;
    this.pTex = tex;
    this.pKey = null;

    // 加热指示灯
    this.ledMat = new THREE.MeshBasicMaterial({ color: 0x3a1414 });
    const led = new THREE.Mesh(new THREE.CircleGeometry(0.0042, 16), this.ledMat);
    led.position.set(-0.108, 0.024, MET.d / 2 + 0.002);
    g.add(led);
    // 加热输出插座（四芯）
    const sock = this._cyl(0.0075, 0.010, this._metal(0x1e252b, 0.6, 0.4), 'z', 18);
    sock.position.set(-0.070, 0.024, MET.d / 2 + 0.004);
    g.add(sock);
    for (let i = 0; i < 4; i++) {
      const pin = this._cyl(0.0009, 0.008, this._metal(0xb9c4cd, 0.35, 0.8), 'z', 8);
      pin.position.set(-0.070 + ((i % 2) - 0.5) * 0.005, 0.024 + (Math.floor(i / 2) - 0.5) * 0.005, MET.d / 2 + 0.006);
      g.add(pin);
    }

    // 红 / 黑 输入端子（热电偶）
    const termRed = this._cyl(0.0055, 0.012, this._reg(
      new THREE.MeshStandardMaterial({ color: 0xb8352f, roughness: 0.5, metalness: 0.45 }), 0xb8352f), 'z', 16);
    termRed.position.set(-0.020, 0.024, MET.d / 2 + 0.005);
    g.add(termRed);
    const termBlack = this._cyl(0.0055, 0.012, this._plastic(0x1a1e22, 0.6), 'z', 16);
    termBlack.position.set(0.005, 0.024, MET.d / 2 + 0.005);
    g.add(termBlack);

    // 复位 / 启动 按钮
    const btnReset = this._cyl(0.006, 0.006, this._reg(
      new THREE.MeshStandardMaterial({ color: 0xb64632, roughness: 0.55, metalness: 0.2 }), 0xb64632), 'z', 18);
    btnReset.position.set(0.055, 0.024, MET.d / 2 + 0.004);
    g.add(btnReset);
    const btnStart = this._cyl(0.006, 0.006, this._reg(
      new THREE.MeshStandardMaterial({ color: 0x2f8f56, roughness: 0.55, metalness: 0.2 }), 0x2f8f56), 'z', 18);
    btnStart.position.set(0.085, 0.024, MET.d / 2 + 0.004);
    g.add(btnStart);

    // 四个胶脚
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const f = this._cyl(0.006, 0.008, this._plastic(0x14191e, 0.85), 'y', 12);
        f.position.set(sx * 0.125, 0.004, sz * 0.072);
        g.add(f);
      }
    }

    this.termRedPos = new THREE.Vector3(MET.x - 0.020, 0.024, MET.z + MET.d / 2 + 0.012);
    this.termBlackPos = new THREE.Vector3(MET.x + 0.005, 0.024, MET.z + MET.d / 2 + 0.012);
    this.heatPortPos = new THREE.Vector3(MET.x - 0.070, 0.024, MET.z + MET.d / 2 + 0.010);

    this._label('数字测试仪', MET.x - 0.02, 0.145, MET.z - 0.02, 0.0070, 0xa8c6d8, ['iso', 'meter']);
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
    // 左：热电势（三位半）
    win(30, 34, 282, 132);
    c.fillStyle = '#22303a';
    c.font = '600 23px ui-sans-serif, "Microsoft YaHei", sans-serif';
    c.textAlign = 'left';
    c.textBaseline = 'alphabetic';
    c.fillText('热电势 / mV', 44, 62);
    c.fillStyle = '#7dffc0';
    c.font = '700 74px ui-monospace, Consolas, monospace';
    c.textAlign = 'right';
    c.fillText(s.E.toFixed(3), 296, 142);

    // 右：计时（0.01 s）
    win(328, 34, 282, 132);
    c.fillStyle = '#22303a';
    c.font = '600 23px ui-sans-serif, "Microsoft YaHei", sans-serif';
    c.textAlign = 'left';
    c.fillText('计时 / s', 342, 62);
    c.fillStyle = '#ffd166';
    c.font = '700 74px ui-monospace, Consolas, monospace';
    c.textAlign = 'right';
    c.fillText(s.tRun.toFixed(2), 594, 142);

    // 底部丝印
    c.fillStyle = '#2b3742';
    c.font = '600 19px ui-monospace, Consolas, monospace';
    c.textAlign = 'left';
    c.fillText('HEAT', 36, 188);
    c.fillText('INPUT', 214, 188);
    c.textAlign = 'right';
    c.fillText('RESET', 470, 188);
    c.fillText('START', 606, 188);

    this.pTex.needsUpdate = true;
  }

  // ═══════════════════════════════════════════ 保温杯（冰水冷端）
  _buildCup() {
    const g = new THREE.Group();
    g.position.set(CUP.x, 0, CUP.z);
    this.scene.add(g);

    // 杯壁做成半透明 —— 否则"冰水"在模型里完全看不见，学生不知道冷端在哪
    const shell = new THREE.Mesh(
      new THREE.CylinderGeometry(CUP.r, CUP.r * 0.90, CUP.h, 36, 1, true),
      new THREE.MeshStandardMaterial({
        color: 0x93a7b6, roughness: 0.28, metalness: 0.30,
        transparent: true, opacity: 0.40, side: THREE.DoubleSide, depthWrite: false,
      })
    );
    this.cupShellMat = shell.material;
    shell.position.y = CUP.h / 2;
    shell.castShadow = false;
    g.add(shell);

    const inner = new THREE.Mesh(
      new THREE.CylinderGeometry(CUP.r * 0.90, CUP.r * 0.82, CUP.h - 0.012, 30, 1, true),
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

    // 冰水（蓝一点，看得清液面）
    this.waterMat = new THREE.MeshStandardMaterial({
      color: 0x2f86b8, roughness: 0.06, metalness: 0.0, transparent: true, opacity: 0.80,
    });
    const water = new THREE.Mesh(
      new THREE.CylinderGeometry(CUP.r * 0.86, CUP.r * 0.78, CUP.h * 0.62, 30), this.waterMat);
    water.position.y = 0.006 + CUP.h * 0.31;
    g.add(water);

    // 冰块：浮在液面上，白的、有棱角
    const iceMat = new THREE.MeshStandardMaterial({
      color: 0xf7fdff, roughness: 0.05, metalness: 0.0, transparent: true, opacity: 0.92,
    });
    for (let i = 0; i < 5; i++) {
      const s = 0.0105 + (i % 3) * 0.0024;
      const ice = new THREE.Mesh(new THREE.BoxGeometry(s, s * 0.75, s * 0.9), iceMat);
      const a = i * 1.55;
      ice.position.set(Math.cos(a) * 0.011, CUP.h * 0.55 + (i % 3) * 0.006, Math.sin(a) * 0.011);
      ice.rotation.set(i * 0.6, i * 1.2, i * 0.5);
      g.add(ice);
    }

    // 上沿（厚一点，看得出是保温杯口）
    const rim = new THREE.Mesh(
      new THREE.CylinderGeometry(CUP.r + 0.0016, CUP.r + 0.0016, 0.007, 36, 1, true),
      new THREE.MeshStandardMaterial({ color: 0x9fb0bd, roughness: 0.32, metalness: 0.35, side: THREE.DoubleSide })
    );
    rim.position.y = CUP.h;
    g.add(rim);
    const rimTop = new THREE.Mesh(
      new THREE.RingGeometry(CUP.r * 0.86, CUP.r + 0.0016, 36),
      new THREE.MeshStandardMaterial({ color: 0xb9c8d3, roughness: 0.35, metalness: 0.3, side: THREE.DoubleSide })
    );
    rimTop.rotation.x = -Math.PI / 2;
    rimTop.position.y = CUP.h + 0.0035;
    g.add(rimTop);

    // 中心孔：冷端接线从这里插进去
    const hole = this._cyl(0.0055, 0.007, this._plastic(0x2b333a, 0.7), 'y', 16);
    hole.position.set(-0.008, CUP.h + 0.004, 0);
    g.add(hole);

    this.cupMouth = new THREE.Vector3(CUP.x - 0.008, CUP.h + 0.010, CUP.z);
    // ★ 冷端必须真浸在冰水里：探头从杯口斜插到液面下 3 cm 处汇合
    this.cupDip = new THREE.Vector3(CUP.x - 0.002, 0.034, CUP.z + 0.003);
    const probe = this._cyl(0.0016, 0.105, this._metal(0xc9d6df, 0.35, 0.5), 'y', 12);
    probe.position.set(CUP.x - 0.005, 0.082, CUP.z + 0.002);
    probe.rotation.z = 0.10;
    this.scene.add(probe);
    // 两线绞合的冷端结点
    const bead = new THREE.Mesh(
      new THREE.SphereGeometry(0.0028, 12, 10),
      new THREE.MeshStandardMaterial({ color: 0x8d6a4a, roughness: 0.5, metalness: 0.6 })
    );
    bead.position.copy(this.cupDip);
    this.scene.add(bead);
    this._label('冰水（冷端 0 ℃）', CUP.x - 0.030, 0.176, CUP.z + 0.012, 0.0056, 0xa8c6d8, ['iso', 'cup']);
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

  _buildWires() {
    const V = (x, y, z) => new THREE.Vector3(x, y, z);
    const sock = this.tcSocket;

    // ① 热电偶针 → 插座（补偿导线）
    this._wire([
      new THREE.Vector3(AX, PLATE_Y + 0.004, AZ),
      V(AX + 0.008, 0.030, AZ + 0.002),
      V(AX + 0.020, 0.030, AZ + 0.004),
      sock,
    ], 0x1d2327, 0.0011);

    // ② 插座 → 杯口 → 浸入冰水（冷端结点）
    this._wire([
      sock.clone(),
      V(AX + 0.026, 0.090, AZ + 0.030),
      V(AX + 0.090, 0.130, AZ + 0.090),
      V(-0.040, 0.150, 0.120),
      V(CUP.x - 0.010, CUP.h + 0.014, CUP.z - 0.004),
      this.cupDip.clone(),
    ], 0x1d2327, 0.0013);

    // ③ 冰水冷端 → 出杯口 → 测试仪黑端子（蓝）
    this._wire([
      this.cupDip.clone(),
      V(CUP.x - 0.004, CUP.h + 0.010, CUP.z + 0.004),
      V(CUP.x + 0.020, 0.140, CUP.z + 0.010),
      V(0.100, 0.060, 0.115),
      V(0.170, 0.030, 0.110),
      this.termBlackPos.clone(),
    ], 0x2b56b8, 0.0014);

    // ④ 插座 → 测试仪红端子（红）
    this._wire([
      sock.clone(),
      V(AX + 0.040, 0.024, AZ + 0.070),
      V(-0.070, 0.016, 0.075),
      V(0.060, 0.018, 0.092),
      this.termRedPos.clone(),
    ], 0xa52e26, 0.0014);

    // ⑤ 加热四芯线：测试仪加热插座 → 加热筒（随升降重建）
    this.heatWireMat = new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 0.75, metalness: 0.1 });
    this.heatWire = new THREE.Mesh(new THREE.BufferGeometry(), this.heatWireMat);
    this.heatWire.castShadow = true;
    this.scene.add(this.heatWire);
    this._rebuildHeatWire();
  }

  _rebuildHeatWire() {
    const p0 = this.heatPortPos;
    const p1 = new THREE.Vector3(AX + 0.010, this.heaterY + HEAT_H - 0.012, AZ + 0.006);
    const pts = [
      p0.clone(),
      new THREE.Vector3(MET.x - 0.090, 0.020, MET.z + 0.115),
      new THREE.Vector3(0.020, 0.014, 0.105),
      new THREE.Vector3(-0.100, 0.014, 0.060),
      new THREE.Vector3(AX + 0.034, this.heaterY * 0.55 + 0.024, 0.034),
      new THREE.Vector3(AX + 0.016, this.heaterY + HEAT_H * 0.62, 0.016),
      p1,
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
    this.wheelAngle -= dY * 60;              // 升降 1 cm ≈ 转 0.6 rad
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
    this.heatLight.intensity = 0.10 * h;
    this.boreMat.color.setRGB(0.08 + 0.22 * h, 0.055 + 0.07 * h, 0.045 + 0.03 * h);
    this.ledMat.color.setHex(h > 0.05 ? 0xff3b30 : 0x3a1414);

    this._paintSample();
    this._paintPanel();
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

  // ═══════════════════════════════════════════ 视角
  setView(name) {
    for (const d of this.labels || []) {
      if (d.sp && d.views) d.sp.visible = d.views.includes(name);
    }
    const V = {
      iso: { p: [0.62, 0.50, 1.16], t: [-0.01, 0.16, 0.03] },
      heater: { p: [0.17, 0.46, 0.70], t: [AX, 0.20, AZ + 0.01] },
      meter: { p: [0.30, 0.30, 0.56], t: [MET.x - 0.02, 0.09, MET.z + 0.02] },
      cup: { p: [0.26, 0.34, 0.66], t: [CUP.x - 0.01, 0.055, CUP.z] },
    }[name];
    if (!V) return;
    // ★ 画布越窄（小笔记本、竖屏），水平视野越小 → 机位按比例往后拉，免得台面两头被切掉
    const tgt = new THREE.Vector3(...V.t);
    const k = clamp(1.40 / Math.max(0.6, this.camera.aspect), 1, 1.62);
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

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this._raf);
    this.controls.dispose();
    this.renderer.dispose();
  }
}
