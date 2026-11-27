/**
 * 金属钨的逸出功 —— 三维装置
 *
 *   台面左边：**理想二极管**（共轴圆柱电子管）——玻璃壳里一根钨丝阴极
 *             + 同轴的金属圆筒阳极，管座侧面三只管脚（焊片）
 *   台面右边：**实验主机** —— 数码屏（灯丝电流 / 阳极电压 / 阳极电流）
 *             + 三个按键（预热 / 读数 / 清零）
 *   两者之间：三根线（两根灯丝 + 一根同轴）
 *
 * 灯丝越热越亮（色温随 I_f 走），预热没到位只发暗红光。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { INSTR, clamp } from '../core/workfunc.js';
import { theme } from '../ui/theme.js';

const PX = -0.22;                                  // 电子管底座的 x
const BOX = { w: 0.30, h: 0.17, d: 0.20, x: 0.26, z: 0.03 };
const BASE_H = 0.030;                              // 电子管管座顶面
// 前面板左侧：两只灯丝接线柱（右）+ 同轴插座（左）
const TERM = { x: -0.100, bnc: -0.135, f1: 0.121, f2: 0.093, coax: 0.048 };
// ★ 底座上的接线座：三只香蕉插座（孔朝 +x、正对主机），三根线插在这三只座上
const JACK = { y: 0.0155, z: [-0.0175, 0.000, 0.0175], x: 0.068 }; // 17.5 mm 间距（贴着接线板边）
const JACK_COLORS = [0x5a6771, 0x241715, 0x8a2b22];                 // 后（同轴）/ 中（黑）/ 前（红）
const TUBE_H = 0.150;                              // 玻璃壳高度
const D2R = Math.PI / 180;

export class WorkBench {
  constructor(canvas) {
    this.canvas = canvas;
    this.disposed = false;
    this.time = 0;
    this._glow = 0;
    this.onSwitch = null;
    this.state = {
      If: INSTR.IfDef,
      Ua: INSTR.UaDef,
      Ia: 0,            // A
      warm: 0,          // 0~1
      heating: false,
      on: false,        // ★ 默认断电：主机与数码屏都不亮
      display: { If: INSTR.IfDef, Ua: INSTR.UaDef, Ia: 0, warm: 0, heating: false },
    };

    this._initRenderer();
    this._initScene();
    this._buildTable();
    this._buildTube();
    this._buildConsole();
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
    this.renderer.toneMappingExposure = 1.10;
  }

  _initScene() {
    const w = this.canvas.clientWidth || 900;
    const h = this.canvas.clientHeight || 620;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, w / h, 0.01, 60);
    this.camera.position.set(0.53, 0.43, 0.90);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 0.24;
    this.controls.maxDistance = 5;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(0.03, 0.10, 0.01);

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
    this._paintDisplay();
  }

  // ═══════════════════════════════════════════ 材质小工具
  _metal(color = 0x39434c, rough = 0.55) {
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
    this.scene.add(sp);
    return sp;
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

  // ═══════════════════════════════════════════ 理想二极管
  _buildTube() {
    const g = new THREE.Group();
    g.position.set(PX, 0, -0.02);
    this.scene.add(g);
    this.tubeGroup = g;

    // 管座（陶瓷）+ 底座
    // 底座加大到 φ100：接线板要整块坐在上面（φ80 时板角会悬出去）
    const flange = this._cyl(0.050, 0.010, this._metal(0x3a444d, 0.5), 'y', 48);
    flange.position.y = 0.005;
    g.add(flange);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.0498, 0.0016, 8, 56), this._metal(0x6b7883, 0.38));
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.0096;
    g.add(rim);
    const socket = new THREE.Mesh(
      new THREE.CylinderGeometry(0.026, 0.029, 0.024, 40),
      new THREE.MeshStandardMaterial({ color: 0xe2dbcc, roughness: 0.6, metalness: 0.04 })
    );
    socket.position.y = 0.020;
    socket.castShadow = true;
    socket.receiveShadow = true;
    g.add(socket);
    // ★ 底座上的接线座：贴着底座的绝缘板 + 三只香蕉插座（孔朝 +x，正对主机）。
    //   原来把线头往管座壁上一贴，近看就是"差一点没接上"；改成插座 + 插头，
    //   插头是实体、插进插孔里，接没接上一眼能看出来。
    const board = this._box(0.016, 0.011, 0.046, this._plastic(0x33404a, 0.66));
    board.position.set(0.034, 0.0155, 0);
    g.add(board);
    // 板子两端的小螺钉
    for (const zz of [-0.020, 0.020]) {
      const screw = this._cyl(0.0018, 0.0020, this._metal(0x8d9aa5, 0.42), 'y', 12);
      screw.position.set(0.034, 0.0218, zz);
      g.add(screw);
    }
    this.jackTips = [];
    JACK.z.forEach((zz, i) => {
      const barrel = this._cyl(0.0036, 0.010, this._metal(0xc2ccd4, 0.30), 'x', 18);
      barrel.position.set(0.047, JACK.y, zz);
      g.add(barrel);
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.0040, 0.0010, 6, 20),
        this._plastic(JACK_COLORS[i], 0.5)
      );
      ring.rotation.y = Math.PI / 2;
      ring.position.set(0.0424, JACK.y, zz);
      g.add(ring);
      // 插孔（黑色内孔）
      const hole = new THREE.Mesh(
        new THREE.CircleGeometry(0.0021, 14),
        new THREE.MeshBasicMaterial({ color: 0x05080a })
      );
      hole.rotation.y = Math.PI / 2;
      hole.position.set(0.0522, JACK.y, zz);
      g.add(hole);
      this.jackTips.push(new THREE.Vector3(PX + JACK.x, JACK.y, -0.02 + zz));
    });

    // 管座顶上的金属压圈
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.0262, 0.0018, 8, 40), this._metal(0x8d9aa5, 0.4));
    collar.rotation.x = Math.PI / 2;
    collar.position.y = 0.032;
    g.add(collar);

    // 玻璃壳：★ 不能用 transmission（会按不透明排序），transparent + DoubleSide
    // ★ 玻璃别加 clearcoat：clearcoat 的宽高光会把整支管糊成半透明的奶白筒。
    //   只留一点点粗糙度做边缘反光，靠 opacity 10 % 保持通透。
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x7fa8bd, roughness: 0.04, metalness: 0,
      transparent: true, opacity: 0.065, side: THREE.DoubleSide,
      depthWrite: false, ior: 1.5,
    });
    const shell = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.019, TUBE_H, 40, 1, true), glassMat);
    shell.position.y = BASE_H + TUBE_H / 2;
    g.add(shell);
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(0.019, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2),
      glassMat
    );
    dome.position.y = BASE_H + TUBE_H;
    g.add(dome);

    // 阳极：开口金属圆筒（上下各一片云母片固定）
    const anodeMat = new THREE.MeshStandardMaterial({
      color: 0x9fadb9, roughness: 0.4, metalness: 0.55, side: THREE.DoubleSide,
    });
    // ★ 阳极不能做成封闭圆筒：那会把里面的钨丝完全挡住。
    //   做成三段带纵缝的瓦片（每段 100°，缝 20°），既像圆筒又看得见灯丝。
    // ★ 三条纵缝要有一条正对默认机位（方位 ~50°），不然钨丝被瓦片挡死，
    //   "灯丝亮不亮"这件事在画面上就完全看不出来。
    for (let i = 0; i < 3; i++) {
      const a0 = i * (Math.PI * 2 / 3) - 0.96;
      const seg = new THREE.Mesh(
        new THREE.CylinderGeometry(0.010, 0.010, 0.070, 24, 1, true, a0, Math.PI * 2 / 3 - 0.52),
        anodeMat
      );
      seg.position.y = BASE_H + 0.062;
      seg.castShadow = true;
      g.add(seg);
    }
    // 上下两道箍，把三段瓦片连成"圆筒"
    for (const yy of [0.028, 0.096]) {
      const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.0102, 0.0009, 6, 32), anodeMat);
      hoop.rotation.x = Math.PI / 2;
      hoop.position.y = BASE_H + yy;
      g.add(hoop);
    }
    for (const yy of [0.026, 0.098]) {
      const mica = this._cyl(0.0125, 0.0016, new THREE.MeshStandardMaterial({
        color: 0xd9d3bd, roughness: 0.7, metalness: 0.05, transparent: true, opacity: 0.85,
      }), 'y', 28);
      mica.position.y = BASE_H + yy;
      g.add(mica);
    }

    // 阴极：钨丝（发光的细丝）
    this.filMat = new THREE.MeshBasicMaterial({ color: 0x40100a });
    const fil = new THREE.Mesh(new THREE.CylinderGeometry(0.0011, 0.0011, 0.070, 8), this.filMat);
    fil.position.y = BASE_H + 0.062;
    g.add(fil);
    // 灯丝外的一层柔光（贴图 sprite，深浅主题都看得见）
    {
      const cv = document.createElement('canvas');
      cv.width = 64; cv.height = 64;
      const c2 = cv.getContext('2d');
      const grd = c2.createRadialGradient(32, 32, 2, 32, 32, 31);
      grd.addColorStop(0, 'rgba(255,200,140,0.95)');
      grd.addColorStop(0.35, 'rgba(255,140,60,0.45)');
      grd.addColorStop(1, 'rgba(255,120,40,0)');
      c2.fillStyle = grd;
      c2.fillRect(0, 0, 64, 64);
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      this.glowMat = new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0, depthWrite: false });
      this.glowSprite = new THREE.Sprite(this.glowMat);
      this.glowSprite.scale.set(0.030, 0.068, 1);
      this.glowSprite.position.y = BASE_H + 0.062;
      g.add(this.glowSprite);
    }

    // ★ 管芯的针脚：4 根（阴极 2 根 + 阳极 1 根 + 支撑 1 根），从管座顶面穿进玻璃、
    //   一直顶到下云母片底面 —— 云母片靠它们架在管座上。
    //   原来只画了灯丝两端的 2 根引线，看着像"两脚"管，和四脚管座对不上。
    const leadMat = this._metal(0x8d9aa5, 0.4);
    const PIN_R = 0.0064;                       // 针脚所在圆的半径
    const PIN_Y0 = BASE_H - 0.0015;             // 0.0285（埋进管座里）
    const PIN_Y1 = BASE_H + 0.0295;             // 0.0595（穿过下云母片 3 mm，不留缝）
    for (const deg of [45, 135, 225, 315]) {
      const a = deg * Math.PI / 180;
      const pin = this._cyl(0.0010, PIN_Y1 - PIN_Y0, leadMat, 'y', 8);
      pin.position.set(Math.cos(a) * PIN_R, (PIN_Y0 + PIN_Y1) / 2, Math.sin(a) * PIN_R);
      g.add(pin);
    }

    // 灯丝的点光源（越热越亮，照亮阳极内壁）
    this.filLight = new THREE.PointLight(0xff7a3c, 0, 0.045, 2);
    this.filLight.position.set(0, BASE_H + 0.062, 0);
    g.add(this.filLight);

    this._label('理想二极管', PX + 0.010, BASE_H + TUBE_H + 0.032, 0.02, 0.0072, 0x9fc0d2);
    // ★ 不再给"钨丝阴极"挂浮字：sprite 是朝相机的面片，从默认机位看它的左半截
    //   会压在发光的阳极上，白字压着橙光很难看。阴极的说明放在左侧面板里。

  }

  // ═══════════════════════════════════════════ 实验主机
  _buildConsole() {
    const g = new THREE.Group();
    g.position.set(BOX.x, 0, BOX.z);
    this.scene.add(g);
    this.consoleGroup = g;

    const shell = this._box(BOX.w, BOX.h, BOX.d, this._plastic(0x252e36, 0.68));
    shell.position.y = BOX.h / 2;
    g.add(shell);
    const edge = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(BOX.w, BOX.h, BOX.d)),
      new THREE.LineBasicMaterial({ color: 0x0d141a, transparent: true, opacity: 0.6 })
    );
    edge.position.y = BOX.h / 2;
    g.add(edge);

    const face = this._box(BOX.w - 0.012, BOX.h - 0.012, 0.004, this._plastic(0x1e262d, 0.66));
    face.position.set(0, BOX.h / 2, BOX.d / 2 + 0.001);
    g.add(face);

    // 数码屏
    const dCv = document.createElement('canvas');
    dCv.width = 512; dCv.height = 256;
    const dTex = new THREE.CanvasTexture(dCv);
    dTex.colorSpace = THREE.SRGBColorSpace;
    dTex.generateMipmaps = false;
    dTex.minFilter = THREE.LinearFilter;
    const dPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(0.150, 0.075),
      new THREE.MeshBasicMaterial({ map: dTex })
    );
    dPlane.position.set(0, BOX.h * 0.66, BOX.d / 2 + 0.0045);
    g.add(dPlane);
    this.dispCvs = dCv;
    this.dispTex = dTex;

    const frame = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.PlaneGeometry(0.154, 0.079)),
      new THREE.LineBasicMaterial({ color: 0x0a1014 })
    );
    frame.position.copy(dPlane.position);
    frame.position.z += 0.0004;
    g.add(frame);

    // 三个按键
    this.buttons = [];
    const labels = [['heat', '预热'], ['read', '读数'], ['zero', '清零']];
    labels.forEach(([key, txt], i) => {
      const bx = -0.075 + i * 0.075;
      const b = this._box(0.040, 0.018, 0.010, this._plastic(0x39434b, 0.6));
      b.position.set(bx, BOX.h * 0.20, BOX.d / 2 + 0.006);
      b.userData.pick = key;
      g.add(b);
      this._label(txt, BOX.x + bx, BOX.h * 0.20 - 0.019, BOX.z + BOX.d / 2 + 0.012, 0.0058, 0x9fb2c0);
      this.buttons.push(b);
      if (key === 'read') this.readBtn = b;
    });

    // 灯丝电流旋钮（只是外观，真正调在左侧面板）
    const knob = new THREE.Group();
    knob.position.set(0.122, BOX.h * 0.20, BOX.d / 2 + 0.010);
    g.add(knob);
    const kBody = this._cyl(0.014, 0.014, this._metal(0xb9c4cd, 0.34), 'z', 28);
    knob.add(kBody);
    const kMark = this._box(0.0018, 0.011, 0.002, this._metal(0x2b343b, 0.6));
    kMark.position.set(0, 0.005, 0.0075);
    knob.add(kMark);
    this.knob = knob;

    const led = new THREE.Mesh(
      new THREE.CircleGeometry(0.0030, 14),
      new THREE.MeshBasicMaterial({ color: 0x2a3a44 })
    );
    led.position.set(0.115, BOX.h * 0.86, BOX.d / 2 + 0.0045);
    g.add(led);
    this.led = led;

    this._label('实验主机', BOX.x, BOX.h + 0.014, BOX.z, 0.0072, 0xa8c6d8);

    // ★ 前面板左侧的接线区：两只灯丝接线柱（红 / 黑）+ 一只同轴插座（I_a）。
    //   放在前脸而不是侧面，默认视角才看得见「三根线」这件事。
    const fz = BOX.d / 2;
    const post = (y, color) => {
      const body = this._cyl(0.0056, 0.016, this._metal(0xc2ccd4, 0.32), 'z', 20);
      body.position.set(TERM.x, y, fz + 0.006);
      g.add(body);
      const collar = this._cyl(0.0074, 0.007, this._plastic(color, 0.58), 'z', 20);
      collar.position.set(TERM.x, y, fz + 0.0155);
      g.add(collar);
    };
    post(TERM.f1, 0x8a2b22);    // 红：灯丝
    post(TERM.f2, 0x241715);    // 黑：灯丝
    // 同轴插座（BNC）：在灯丝柱左边，比它们粗一圈
    const bnc = this._cyl(0.0092, 0.020, this._metal(0xc2ccd4, 0.3), 'z', 26);
    bnc.position.set(TERM.bnc, TERM.coax, fz + 0.008);
    g.add(bnc);
    const bay = new THREE.Mesh(new THREE.TorusGeometry(0.0084, 0.0015, 8, 26), this._metal(0xb2bec8, 0.3));
    bay.position.set(TERM.bnc, TERM.coax, fz + 0.019);
    g.add(bay);
    // 接线柱之间的小隔筋（看得出这是两个独立的接线柱）
    const rib = this._box(0.030, 0.004, 0.004, this._plastic(0x1a2228, 0.7));
    rib.position.set(TERM.x, (TERM.f1 + TERM.f2) / 2, fz + 0.002);
    g.add(rib);
  }

  /**
   * 三根线（照用户要求）：
   *   · 灯丝 2 根（红 / 黑细线）—— 提供 I_f，插在前面板左侧的两只接线柱上
   *   · 阳极 1 根（黑色同轴线，粗一圈）—— 测 I_a，插在同轴插座（BNC）上
   */
  _buildCables() {
    const mk = (pts, r, color, rough = 0.86) => {
      const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.35);
      const m = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 100, r, 8, false),
        new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.04 })
      );
      m.castShadow = true;
      this.scene.add(m);
      return m;
    };
    const face = BOX.z + BOX.d / 2;                       // 主机前脸 z
    const tip = BOX.z + BOX.d / 2 + 0.018;                // 插头插到底的 z
    const pxF = BOX.x + TERM.x;                           // 两只灯丝接线柱的 x
    const pxB = BOX.x + TERM.bnc;                         // 同轴插座的 x
    // ★ 香蕉插头：金属插脚（插进底座的插座）→ 绝缘握柄 → 锥形尾护套收到线径。
    //   以前握柄后面直接接裸线：握柄 φ10.4、同轴线 φ8.8，线又是斜着出去的，
    //   接头处留下一个斜切口 + 台阶，近看就是"同轴线断在插头后面"。
    //   现在加一段护套，线从握柄里面 5 mm 处起笔、沿插头轴线走 10 mm 再弯，接头看不出来。
    const plug = (zz, color, r, cr) => {
      const z0 = -0.02 + zz;
      // 插脚与插座的金属筒等径（φ7.2）、并且压进筒里 0.5 mm —— 中间不会出现一道黑缝
      const pin = this._cyl(0.0036, 0.011, this._metal(0xd2dae1, 0.26), 'x', 16);
      pin.position.set(PX + 0.0570, JACK.y, z0);             // 0.0515~0.0625
      this.scene.add(pin);
      const grip = this._cyl(r, 0.009, this._plastic(color, 0.5), 'x', 18);
      grip.position.set(PX + 0.0670, JACK.y, z0);            // 0.0625~0.0715
      this.scene.add(grip);
      const boot = new THREE.Mesh(
        new THREE.CylinderGeometry(cr * 1.08, r, 0.008, 16),
        this._plastic(color, 0.66)
      );
      boot.castShadow = true;
      boot.rotation.z = -Math.PI / 2;                        // 局部 +y 转到 +x → 细端朝外
      boot.position.set(PX + 0.0750, JACK.y, z0);            // 0.071~0.079，压进握柄 0.5 mm
      this.scene.add(boot);
    };
    plug(JACK.z[0], 0x2b333a, 0.0052, 0.0044);   // 同轴（粗）
    plug(JACK.z[1], 0x2b333a, 0.0036, 0.0021);   // 黑（细）
    plug(JACK.z[2], 0x8d2b22, 0.0036, 0.0021);   // 红（细）

    // ★ 三根线各占一条"车道"，从插座到主机全程不交叉：
    //   同轴（后）→ 黑（中）→ 红（前），起点 z 与终点 z 同序。
    //   每根线的第 2 个控制点沿插头轴线（x 方向）外推，线是"从插头里直着出来"的。
    this.cableCoax = mk([
      new THREE.Vector3(PX + 0.0720, JACK.y, -0.02 + JACK.z[0]),
      new THREE.Vector3(PX + 0.0880, JACK.y, -0.02 + JACK.z[0]),
      new THREE.Vector3(-0.120, 0.0085, -0.068),
      new THREE.Vector3(-0.120, 0.0085, -0.062),
      new THREE.Vector3(-0.050, 0.0044, -0.052),
      new THREE.Vector3(0.015, 0.0044, 0.005),
      new THREE.Vector3(0.062, 0.0050, 0.075),
      new THREE.Vector3(0.098, 0.0075, 0.125),
      new THREE.Vector3(0.118, 0.020, 0.160),
      new THREE.Vector3(pxB, 0.044, 0.166),
      new THREE.Vector3(pxB, TERM.coax, tip),
    ], 0.0044, 0x222a31);

    this.cableF2 = mk([
      new THREE.Vector3(PX + 0.0720, JACK.y, -0.02 + JACK.z[1]),
      new THREE.Vector3(PX + 0.0880, JACK.y, -0.02 + JACK.z[1]),
      new THREE.Vector3(-0.118, 0.0085, -0.034),
      new THREE.Vector3(-0.045, 0.0044, 0.012),
      new THREE.Vector3(0.030, 0.0044, 0.072),
      new THREE.Vector3(0.085, 0.0050, 0.132),
      new THREE.Vector3(0.130, 0.0080, 0.172),
      new THREE.Vector3(pxF, 0.030, 0.182),
      new THREE.Vector3(pxF, TERM.f2, 0.176),
      new THREE.Vector3(pxF, TERM.f2, tip),
    ], 0.0021, 0x2b333a);

    this.cableF1 = mk([
      new THREE.Vector3(PX + 0.0720, JACK.y, -0.02 + JACK.z[2]),
      new THREE.Vector3(PX + 0.0880, JACK.y, -0.02 + JACK.z[2]),
      new THREE.Vector3(-0.112, 0.0085, 0.014),
      new THREE.Vector3(-0.035, 0.0044, 0.070),
      new THREE.Vector3(0.040, 0.0044, 0.128),
      new THREE.Vector3(0.098, 0.0055, 0.182),
      new THREE.Vector3(0.142, 0.016, 0.208),
      new THREE.Vector3(pxF, 0.060, 0.212),
      new THREE.Vector3(pxF, TERM.f1, 0.198),
      new THREE.Vector3(pxF, TERM.f1, tip),
    ], 0.0021, 0x8d2b22);

    // 线的说明放在左侧面板（三根线在 3D 里已经有红/黑 + 粗细的区分，浮字反而挤）

  }

  _paintDisplay() {
    const d = this.state.display;
    const key = `${d.If.toFixed(3)}|${d.Ua}|${(d.Ia * 1e6).toFixed(3)}|${Math.round(d.warm * 100)}|${d.heating}|${d.on}`;
    if (key === this._dispKey) return;
    this._dispKey = key;

    const c = this.dispCvs.getContext('2d');
    const W = this.dispCvs.width, H = this.dispCvs.height;
    c.fillStyle = d.on ? '#04120c' : '#0a0f12';
    c.fillRect(0, 0, W, H);
    if (!d.on) { this.dispTex.needsUpdate = true; return; }

    c.fillStyle = 'rgba(60,180,120,0.06)';
    for (let y = 0; y < H; y += 7) c.fillRect(0, y, W, 2);

    const line = (label, value, unit, y, big = false) => {
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.fillStyle = 'rgba(140,240,190,0.72)';
      c.font = '600 26px ui-monospace, Consolas, monospace';
      c.fillText(label, 18, y);
      c.textAlign = 'right';
      c.fillStyle = '#7dffc0';
      c.font = `${big ? 700 : 600} ${big ? 52 : 34}px ui-monospace, Consolas, monospace`;
      c.fillText(value, W - 62, y);
      c.textAlign = 'left';
      c.fillStyle = 'rgba(140,240,190,0.6)';
      c.font = '600 22px ui-monospace, Consolas, monospace';
      c.fillText(unit, W - 56, y + 2);
    };

    line('IF', d.If.toFixed(3), 'A', 44);
    line('UA', String(d.Ua), 'V', 96);
    // ★ 电流表分辨率 0.01 µA（INSTR.resI = 1e-8 A），屏上只能写 2 位小数。
    //   原来写 toFixed(3) → 末位恒为 0，看着像能读到 1 nA，和"0.01 µA"对不上。
    line('IA', (d.Ia * 1e6).toFixed(2), 'µA', 158, true);

    // 预热进度条
    const bx = 18, by = H - 34, bw = W - 120, bh = 12;
    c.strokeStyle = 'rgba(120,220,180,0.35)';
    c.lineWidth = 1;
    c.strokeRect(bx, by, bw, bh);
    c.fillStyle = 'rgba(125,255,192,0.75)';
    c.fillRect(bx + 1, by + 1, (bw - 2) * clamp(d.warm, 0, 1), bh - 2);
    c.fillStyle = 'rgba(140,240,190,0.8)';
    c.font = '600 20px ui-monospace, Consolas, monospace';
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    c.fillText(d.heating ? 'HEAT' : (d.warm >= 1 ? 'READY' : 'COLD'), W - 92, by + 7);

    this.dispTex.needsUpdate = true;
  }

  // ═══════════════════════════════════════════ 交互
  _bindPick() {
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    let dx = 0, dy = 0, armed = false;
    const hitAt = (e) => {
      const r = this.canvas.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, this.camera);
      const hits = ray.intersectObjects(this.buttons, false);
      return hits.length ? hits[0] : null;
    };
    this.canvas.addEventListener('pointerdown', (e) => { dx = e.clientX; dy = e.clientY; armed = true; });
    this.canvas.addEventListener('pointerup', (e) => {
      if (!armed) return;
      armed = false;
      if (Math.hypot(e.clientX - dx, e.clientY - dy) > 6) return;
      const h = hitAt(e);
      if (!h) return;
      this.onSwitch?.(h.object.userData.pick);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      this.canvas.style.cursor = hitAt(e) ? 'pointer' : '';
    });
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
    // 灯丝微微呼吸（通电时看得出生效，不影响读数）
    if (this.filLight) {
      const pulse = 1 + 0.03 * Math.sin(this.time * 3.1);
      this.filLight.intensity = this._glow * pulse;
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  // ═══════════════════════════════════════════ 状态更新
  update(s = {}) {
    const st = this.state;
    Object.assign(st, s);
    st.display = {
      If: st.If, Ua: st.Ua, Ia: st.Ia, warm: st.warm,
      heating: st.heating, on: st.on,
    };

    // ★ 灯丝亮度三态：断电 = 全黑；通电但没预热 = 还是黑的；预热中由暗到亮。
    //   原来写死一个 0.25 的底数，一上电就发红光，看不出「预热」这件事。
    const tIf = clamp((st.If - INSTR.IfMin) / (INSTR.IfMax - INSTR.IfMin), 0, 1);
    const k = st.on ? clamp(st.warm, 0, 1) * (0.55 + 0.45 * tIf) : 0;
    this._glow = k;
    const c = this.filMat.color;
    const dark = new THREE.Color(0x1a0806);
    const mid = new THREE.Color(0xff5a1e);
    const white = new THREE.Color(0xffd9a0);
    if (k <= 0.004) c.copy(dark);
    else if (k < 0.6) c.copy(dark).lerp(mid, k / 0.6);
    else c.copy(mid).lerp(white, (k - 0.6) / 0.4);
    if (this.filLight) {
      this.filLight.color.copy(mid).lerp(white, Math.max(0, (k - 0.6) / 0.4));
      this.filLight.intensity = 0.30 * k;
    }
    if (this.glowMat) this.glowMat.opacity = 0.40 * k;

    // 指示灯：断电不亮、预热中琥珀、就绪绿
    if (this.led) {
      this.led.material.color.setHex(!st.on ? 0x1d262c
        : (st.heating ? 0xffc46b : (st.warm >= 1 ? 0x53ffc4 : 0x2c3d46)));
    }

    // 旋钮跟着 I_f 转（0.60~0.70 → −120°~+120°）
    if (this.knob) {
      const t = clamp((st.If - INSTR.IfMin) / (INSTR.IfMax - INSTR.IfMin), 0, 1);
      this.knob.rotation.z = (-120 + 240 * t) * D2R;
    }

    this._paintDisplay();
  }

  // ═══════════════════════════════════════════ 视角
  setView(name) {
    const V = {
      iso: { p: [0.53, 0.43, 0.90], t: [0.03, 0.10, 0.01] },
      tube: { p: [PX + 0.235, 0.240, 0.295], t: [PX, 0.108, -0.02] },
      console: { p: [BOX.x + 0.16, 0.25, 0.62], t: [BOX.x - 0.01, 0.075, BOX.z + 0.02] },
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

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this._raf);
    this.controls.dispose();
    this.renderer.dispose();
  }
}
