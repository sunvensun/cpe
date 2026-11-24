/**
 * 迈克尔逊干涉仪 · 三维场景（three.js）
 * ════════════════════════════════════════════════════════════════
 * 坐标约定（俯视，x 向右、z 向前，y 向上）：
 *
 *            M2 (+z)
 *              │
 *   激光 ──→ 分束镜 ──→ M1 (+x, 可移动)
 *      (−x)     │
 *               ↓
 *            观察屏 (−z)
 *
 *   · 光轴高度统一在 H；台面 TBL；
 *   · 入射光沿 +x：分束镜把一部分反射到 +z 打 M2，一部分透射到 +x 打 M1；
 *     两束返回后在分束镜重新叠加，从 −z 方向出射，投在观察屏上；
 *   · d（M1 位移）与 M2 倾角都是**微米 / 角分量级**，原样画出来看不见 ——
 *     所以位移放大 D_VIS 倍、倾角放大 TILT_VIS 倍**仅作示意**，
 *     所有数字仍以 HUD / 视场里的读数为准。
 *
 * 仪器构成：光学平台（蜂窝孔）× He-Ne 激光管 + 扩束镜 × 分束镜 + 补偿板
 *          × M1（精密平移台 + 测微鼓轮）× M2（双调节螺钉）× 观察屏
 */

import * as THREE from 'three';
import { theme } from '../ui/theme.js';
import { INSTR } from '../core/michelson.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { paintFringes } from '../ui/fringes.js';

const TAU = Math.PI * 2;
const D2R = Math.PI / 180;

/* ── 布局（世界单位，1 ≈ 0.5 m 量级） ─────────────────────────── */
const TBL = -1.05;              // 台面
const H = TBL + 0.34;           // 光轴高度
const ARM = 0.62;               // 两臂长度（分束镜到 M1 / M2）
const SCREEN_Z = -0.88;         // 观察屏位置
const D_VIS = 0.010;            // M1 位移可视放大：1 mm → 0.01 单位
const TILT_VIS = 300;           // M2 倾角示意放大

const COL = () => theme.scene.colors;
const beamBlend = () => (theme.name === 'light' ? THREE.NormalBlending : THREE.AdditiveBlending);
const beamAlpha = (a) => (theme.name === 'light' ? Math.min(1, a * 1.9) : a);

export class MichelsonBench {
  constructor(canvas) {
    this.canvas = canvas;
    this.paused = false;
    this.time = 0;

    this.state = {
      d: 2.0,             // M1 位移 / mm
      axMin: 0,           // M2 水平倾角 / ′
      ayMin: 0,           // M2 竖直倾角 / ′
      source: 'hene',     // 'hene' | 'na'
      showBeam: true,
      screenOn: true,
    };

    this._initRenderer();
    this._initScene();
    this._buildTable();
    this._buildLaser();
    this._buildSplitter();
    this._buildM1();
    this._buildM2();
    this._buildScreen();
    this._buildBeams();
    this._buildLabels();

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
    this.renderer.toneMappingExposure = theme.scene.exposure;
  }

  _initScene() {
    const w = this.canvas.clientWidth || 900;
    const h = this.canvas.clientHeight || 620;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, w / h, 0.01, 100);
    this.camera.position.set(-2.30, 1.55, 2.05);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.35;
    this.controls.maxDistance = 9;
    this.controls.target.set(0, -0.58, -0.08);
    this.controls.update();

    this.hemi = new THREE.HemisphereLight(0xeaf4ff, 0x101a22, theme.scene.hemi);
    this.scene.add(this.hemi);

    const key = new THREE.DirectionalLight(0xffffff, theme.scene.key);
    key.position.set(3.0, 5.0, 3.4);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 20;
    const sc = key.shadow.camera;
    sc.left = -3.2; sc.right = 3.2; sc.top = 3.2; sc.bottom = -3.2;
    sc.updateProjectionMatrix();
    this.scene.add(key);
    this.keyLight = key;

    const rim = new THREE.DirectionalLight(0x35d6ff, theme.scene.rim);
    rim.position.set(-3.4, 2.0, -3.0);
    this.scene.add(rim);
    this.rimLight = rim;

    const fill = new THREE.PointLight(0x7aa6ff, 0.4, 14, 2);
    fill.position.set(0, -2.2, 3.0);
    this.scene.add(fill);

    this._makeGrid();

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(14, 14),
      new THREE.MeshStandardMaterial({ color: theme.scene.floor, roughness: 0.94, metalness: 0.04 })
    );
    this.floorMat = floor.material;
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = TBL - 0.004;
    floor.receiveShadow = true;
    this.scene.add(floor);
    this.floor = floor;
  }

  _makeGrid() {
    const S = theme.scene;
    const visible = this.grid ? this.grid.visible : true;
    if (this.grid) {
      this.scene.remove(this.grid);
      this.grid.geometry.dispose();
      this.grid.material.dispose();
    }
    const grid = new THREE.GridHelper(14, 28, S.gridMajor, S.gridMinor);
    grid.position.y = TBL;
    grid.material.transparent = true;
    grid.material.opacity = S.gridOpacity;
    grid.visible = visible;
    this.scene.add(grid);
    this.grid = grid;
  }

  /** 切换主题：环境层 + 发光件 + 标签。仪器金属 / 玻璃不换 */
  applyTheme() {
    const S = theme.scene;
    const light = theme.name === 'light';

    if (this.floorMat) this.floorMat.color.setHex(S.floor);
    if (this.renderer) this.renderer.toneMappingExposure = S.exposure;
    if (this.hemi) this.hemi.intensity = S.hemi;
    if (this.keyLight) this.keyLight.intensity = S.key;
    if (this.rimLight) this.rimLight.intensity = S.rim;
    this._makeGrid();

    // 发光件（激光光斑、光束）的**颜色与混合方式**是建材质时定死的，必须整段重建
    this._rebuildGlow();
    this._rebuildBeams();
    this._rebuildLabels();
    this._updateScreenTexture();

    // 兜底：其余加法混合材质按主题切换混合与透明度
    this.scene.traverse((o) => {
      const m = o.material;
      if (!m || Array.isArray(m)) return;
      if (m.userData.__additive === undefined) m.userData.__additive = m.blending === THREE.AdditiveBlending;
      if (!m.userData.__additive) return;
      if (m.userData.__opacity === undefined) m.userData.__opacity = m.opacity;
      m.blending = light ? THREE.NormalBlending : THREE.AdditiveBlending;
      m.opacity = light ? Math.min(1, m.userData.__opacity * 1.7) : m.userData.__opacity;
      m.needsUpdate = true;
    });
  }

  // ═══════════════════════════════════════════ 纹理工具
  _tex(w, h, draw) {
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    draw(cv.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }

  /** 光学平台的蜂窝孔板面 */
  _tableTexture() {
    return this._tex(512, 512, (c, W, Hh) => {
      c.fillStyle = '#2b333a';
      c.fillRect(0, 0, W, Hh);
      const g = c.createLinearGradient(0, 0, W, Hh);
      g.addColorStop(0, 'rgba(255,255,255,0.05)');
      g.addColorStop(0.5, 'rgba(0,0,0,0.10)');
      g.addColorStop(1, 'rgba(255,255,255,0.03)');
      c.fillStyle = g;
      c.fillRect(0, 0, W, Hh);
      // 25 mm 孔阵
      const step = 32;
      for (let y = step / 2; y < Hh; y += step) {
        for (let x = step / 2; x < W; x += step) {
          c.beginPath();
          c.arc(x, y, 4.4, 0, TAU);
          c.fillStyle = 'rgba(8,12,15,0.85)';
          c.fill();
          c.beginPath();
          c.arc(x, y - 0.8, 4.4, Math.PI, TAU);
          c.strokeStyle = 'rgba(255,255,255,0.10)';
          c.lineWidth = 1;
          c.stroke();
        }
      }
    });
  }

  /** 鼓轮滚花 */
  _knurlTexture() {
    return this._tex(256, 64, (c, W, Hh) => {
      c.fillStyle = '#8d9aa5';
      c.fillRect(0, 0, W, Hh);
      for (let x = 0; x < W; x += 6) {
        c.fillStyle = x % 12 === 0 ? 'rgba(30,40,48,0.55)' : 'rgba(255,255,255,0.25)';
        c.fillRect(x, 0, 3, Hh);
      }
      // 一圈刻度
      c.fillStyle = 'rgba(20,28,34,0.9)';
      for (let x = 0; x < W; x += 16) c.fillRect(x, Hh - 12, 1.6, 8);
    });
  }

  // ═══════════════════════════════════════════ 通用零件
  /** 一只带描边的箱体（★ 描边必须挂成箱体子节点，否则箱体一动描边就留在原地） */
  _case(parent, { w, h, d, x = 0, y = 0, z = 0, color = COL().metalDark, rough = 0.52, metal = 0.42 }) {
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
      new THREE.LineBasicMaterial({ color: 0x54646f, transparent: true, opacity: 0.45 })
    );
    body.add(edge);
    return body;
  }

  /** 立柱 + 底座（光学元件通用支架） */
  _post(parent, x, z, topY, { r = 0.022, baseR = 0.075, color = COL().metalDark } = {}) {
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.65 });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(baseR, baseR * 1.05, 0.022, 24), mat);
    base.position.set(x, TBL + 0.011, z);
    base.castShadow = true;
    base.receiveShadow = true;
    parent.add(base);
    const h = topY - TBL - 0.02;
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 20), mat);
    rod.position.set(x, TBL + 0.02 + h / 2, z);
    rod.castShadow = true;
    parent.add(rod);
    return rod;
  }

  // ═══════════════════════════════════════════ 光学平台
  _buildTable() {
    const g = new THREE.Group();
    this.scene.add(g);

    const mat = new THREE.MeshStandardMaterial({
      map: this._tableTexture(), roughness: 0.62, metalness: 0.55,
    });
    mat.map.repeat.set(2.2, 2.0);
    mat.map.wrapS = mat.map.wrapT = THREE.RepeatWrapping;
    const top = new THREE.Mesh(new THREE.BoxGeometry(2.45, 0.055, 2.25), mat);
    top.position.set(-0.05, TBL - 0.0275, -0.05);
    top.receiveShadow = true;
    top.castShadow = true;
    g.add(top);

    // 台面侧边（深色，给一点厚度感）
    const rimMat = new THREE.MeshStandardMaterial({ color: COL().castIron, roughness: 0.7, metalness: 0.4 });
    const rim = new THREE.Mesh(new THREE.BoxGeometry(2.46, 0.05, 2.26), rimMat);
    rim.position.set(-0.05, TBL - 0.062, -0.05);
    g.add(rim);

    // 四条腿
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.55, 16),
          new THREE.MeshStandardMaterial({ color: COL().metalDark, roughness: 0.5, metalness: 0.6 }));
        leg.position.set(-0.05 + sx * 1.05, TBL - 0.36, -0.05 + sz * 0.95);
        leg.castShadow = true;
        g.add(leg);
      }
    }
    this.tableGroup = g;
  }

  // ═══════════════════════════════════════════ He-Ne 激光 + 扩束镜
  _buildLaser() {
    const g = new THREE.Group();
    this.scene.add(g);
    const S = COL();

    // ★ 激光管连同 V 形托架必须**完整落在台面内**：台面左沿 x = −1.275，
    //   原来 x0 = −1.02 时第一只托架落在 −1.32，整根管子吊在台外（看着像悬空）。
    const x0 = -0.88;
    // 激光管（细长圆筒，红色阳极）
    const tubeMat = new THREE.MeshStandardMaterial({ color: 0x8d3a3a, roughness: 0.38, metalness: 0.72 });
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.40, 28), tubeMat);
    tube.rotation.z = Math.PI / 2;
    tube.position.set(x0 - 0.12, H, 0);
    tube.castShadow = true;
    g.add(tube);

    // 管端（黑色端帽 + 出光口）
    const capMat = new THREE.MeshStandardMaterial({ color: 0x242c33, roughness: 0.5, metalness: 0.6 });
    for (const s of [-1, 1]) {
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.05, 24), capMat);
      cap.rotation.z = Math.PI / 2;
      cap.position.set(x0 - 0.12 + s * 0.205, H, 0);
      g.add(cap);
    }

    // 两个 V 形托架
    for (const dx of [-0.18, 0.02]) {
      this._post(g, x0 + dx - 0.12, 0, H - 0.05, { r: 0.016, baseR: 0.055 });
      const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.035, 0.13),
        new THREE.MeshStandardMaterial({ color: S.metalDark, roughness: 0.5, metalness: 0.6 }));
      saddle.position.set(x0 + dx - 0.12, H - 0.042, 0);
      g.add(saddle);
    }

    // 出光口的光斑（He-Ne 红）
    this.laserGlow = new THREE.Mesh(
      new THREE.SphereGeometry(0.020, 16, 12),
      new THREE.MeshBasicMaterial({
        color: S.laser, transparent: true, opacity: beamAlpha(0.85),
        blending: beamBlend(), depthWrite: false,
      })
    );
    this.laserGlow.position.set(x0 - 0.12 + 0.235, H, 0);
    g.add(this.laserGlow);
    this.laserGlow.userData.__additive = true;
    this.laserGlow.userData.__opacity = 0.85;

    // 扩束镜（短焦透镜 + 可调镜架）
    this._post(g, -0.36, 0, H - 0.07, { r: 0.018, baseR: 0.06 });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.010, 10, 28),
      new THREE.MeshStandardMaterial({ color: S.metalDark, roughness: 0.45, metalness: 0.7 }));
    ring.position.set(-0.36, H, 0);
    ring.rotation.y = Math.PI / 2;
    g.add(ring);
    const lens = new THREE.Mesh(
      new THREE.CircleGeometry(0.050, 32),
      new THREE.MeshStandardMaterial({ color: S.glass, transparent: true, opacity: 0.30, roughness: 0.08, metalness: 0.1, side: THREE.DoubleSide })
    );
    lens.position.set(-0.36, H, 0);
    lens.rotation.y = Math.PI / 2;
    g.add(lens);
    this.laserGroup = g;
  }

  // ═══════════════════════════════════════════ 分束镜 + 补偿板
  _buildSplitter() {
    const g = new THREE.Group();
    this.scene.add(g);
    const S = COL();

    const mkPlate = (x, z, tiltDeg, tint, opacity) => {
      const grp = new THREE.Group();
      grp.position.set(x, H, z);
      grp.rotation.y = tiltDeg * D2R;
      const glass = new THREE.Mesh(
        new THREE.BoxGeometry(0.20, 0.20, 0.010),
        new THREE.MeshPhysicalMaterial({
          color: tint, transparent: true, opacity,
          roughness: 0.06, metalness: 0.05, transmission: 0.6,
          clearcoat: 0.8, side: THREE.DoubleSide, depthWrite: false,
        })
      );
      grp.add(glass);
      // 边框
      const edge = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(0.20, 0.20, 0.010)),
        new THREE.LineBasicMaterial({ color: 0x8fb6c9, transparent: true, opacity: 0.55 })
      );
      glass.add(edge);
      return grp;
    };

    // 分束镜：与光轴成 45°（法线在 x-z 平面内转 45°）
    this.bsGroup = mkPlate(0, 0, 45, S.glass, 0.30);
    g.add(this.bsGroup);

    // 补偿板：与分束镜平行，放在 +x 臂上（两块玻璃厚度相同 → 两臂玻璃路程相等）
    this.compGroup = mkPlate(0.17, 0, 45, S.glass, 0.22);
    g.add(this.compGroup);

    // 中心支架：从台面升到分束镜下沿
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.020, 0.020, H - TBL - 0.10, 18),
      new THREE.MeshStandardMaterial({ color: S.metalDark, roughness: 0.45, metalness: 0.65 }));
    post.position.set(0, TBL + (H - TBL - 0.10) / 2, 0);
    g.add(post);
    const holder = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.06, 0.10),
      new THREE.MeshStandardMaterial({ color: S.metalDark, roughness: 0.5, metalness: 0.6 }));
    holder.position.set(0, H - 0.115, 0);
    g.add(holder);

    this.splitterGroup = g;
  }

  // ═══════════════════════════════════════════ M1（可移动反射镜）
  _buildM1() {
    const g = new THREE.Group();
    this.scene.add(g);
    const S = COL();

    // 移动组：整个 M1 组件沿 +x 平移（d 的可视放大）
    const car = new THREE.Group();
    car.position.set(ARM, 0, 0);
    g.add(car);
    this.m1Car = car;

    // 导轨（固定在台面上）
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.030, 0.13),
      new THREE.MeshStandardMaterial({ color: S.castIron, roughness: 0.62, metalness: 0.5 }));
    rail.position.set(ARM, TBL + 0.015, 0);
    rail.receiveShadow = true;
    g.add(rail);

    // 滑块
    const slide = this._case(car, { w: 0.13, h: 0.045, d: 0.15, x: 0, y: TBL + 0.052, color: S.metalDark });

    // 立柱
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, H - TBL - 0.09, 20),
      new THREE.MeshStandardMaterial({ color: S.metalDark, roughness: 0.45, metalness: 0.65 }));
    rod.position.set(0, TBL + 0.07 + (H - TBL - 0.09) / 2, 0);
    rod.castShadow = true;
    car.add(rod);

    // 镜座 + 反射镜（法线朝 −x）
    const mount = this._case(car, { w: 0.055, h: 0.24, d: 0.24, x: 0, y: H, color: S.metalDark, rough: 0.5 });
    const mirror = new THREE.Mesh(
      new THREE.BoxGeometry(0.014, 0.19, 0.19),
      new THREE.MeshStandardMaterial({ color: 0xdfe9f0, roughness: 0.05, metalness: 0.98 })
    );
    mirror.position.set(-0.034, H, 0);
    car.add(mirror);
    // 镜面高光条（画一道淡淡的反射感）
    const sheen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.17, 0.17),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.10, side: THREE.DoubleSide })
    );
    sheen.position.set(-0.042, H, 0);
    sheen.rotation.y = -Math.PI / 2;
    car.add(sheen);

    // 测微鼓轮（在镜座背后，沿 +x 伸出）
    const drumMat = new THREE.MeshStandardMaterial({ map: this._knurlTexture(), roughness: 0.42, metalness: 0.7 });
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.075, 28), drumMat);
    drum.rotation.z = Math.PI / 2;
    drum.position.set(0.085, H - 0.10, 0);
    car.add(drum);
    this.m1Drum = drum;

    // 鼓轮轴
    const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.09, 16),
      new THREE.MeshStandardMaterial({ color: S.metal, roughness: 0.3, metalness: 0.9 }));
    axle.rotation.z = Math.PI / 2;
    axle.position.set(0.035, H - 0.10, 0);
    car.add(axle);

    this.m1Group = g;
  }

  // ═══════════════════════════════════════════ M2（固定反射镜 + 双调节螺钉）
  _buildM2() {
    const g = new THREE.Group();
    g.position.set(0, 0, ARM);
    this.scene.add(g);
    const S = COL();

    this._post(g, 0, 0, H - 0.12, { r: 0.026, baseR: 0.085 });

    // 可倾动的镜座
    const tilt = new THREE.Group();
    tilt.position.set(0, H, 0);
    g.add(tilt);
    this.m2Tilt = tilt;

    const mount = this._case(tilt, { w: 0.24, h: 0.24, d: 0.05, x: 0, y: 0, z: 0.03, color: S.metalDark, rough: 0.5 });
    const mirror = new THREE.Mesh(
      new THREE.BoxGeometry(0.19, 0.19, 0.014),
      new THREE.MeshStandardMaterial({ color: 0xdfe9f0, roughness: 0.05, metalness: 0.98 })
    );
    mirror.position.set(0, 0, -0.005);
    tilt.add(mirror);

    // 两个调节螺钉（水平 / 竖直各一只）
    const knobMat = new THREE.MeshStandardMaterial({ color: S.brass, roughness: 0.35, metalness: 0.9 });
    const mkKnob = (px, py) => {
      const k = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.022, 20), knobMat);
      k.rotation.x = Math.PI / 2;
      k.position.set(px, py, 0.075);
      tilt.add(k);
      // 滚花边
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.026, 0.004, 8, 20), knobMat);
      ring.position.set(px, py, 0.086);
      tilt.add(ring);
      return k;
    };
    this.knobX = mkKnob(0.085, -0.085);
    this.knobY = mkKnob(-0.085, 0.085);

    this.m2Group = g;
  }

  // ═══════════════════════════════════════════ 观察屏
  _buildScreen() {
    const g = new THREE.Group();
    g.position.set(0, H, SCREEN_Z);
    this.scene.add(g);

    // 屏面：一张自发光贴图（条纹本身是光）
    this.screenCanvas = document.createElement('canvas');
    this.screenCanvas.width = 384;
    this.screenCanvas.height = 384;
    this.screenTex = new THREE.CanvasTexture(this.screenCanvas);
    this.screenTex.colorSpace = THREE.SRGBColorSpace;
    this.screenTex.anisotropy = 4;

    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(0.34, 0.34),
      new THREE.MeshBasicMaterial({ map: this.screenTex })
    );
    plane.position.set(0, 0, 0.009);
    g.add(plane);
    this.screenPlane = plane;

    // 白色屏框（不是发光件，跟仪器一起受光）
    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(0.37, 0.37, 0.012),
      new THREE.MeshStandardMaterial({ color: 0xd9e3ea, roughness: 0.75, metalness: 0.05 })
    );
    frame.position.set(0, 0, 0);
    frame.castShadow = true;
    g.add(frame);

    // ★ 支杆与底座都在**本组局部坐标**里：组已经抬到 y = H，
    //   再套 _post() 会把"绝对台面高度"当成局部位移，整根柱子飞到天上。
    const rodH = H - TBL - 0.19;          // 屏下沿到台面
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, rodH, 16),
      new THREE.MeshStandardMaterial({ color: COL().metalDark, roughness: 0.45, metalness: 0.65 }));
    rod.position.set(0, -0.185 - rodH / 2, 0);
    g.add(rod);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.070, 0.022, 22),
      new THREE.MeshStandardMaterial({ color: COL().metalDark, roughness: 0.5, metalness: 0.6 }));
    base.position.set(0, -H + TBL + 0.011, 0);
    base.castShadow = true;
    g.add(base);

    this.screenGroup = g;
    this._updateScreenTexture();
  }

  /** 把当前条纹画进屏纹理（只在状态变化时调用） */
  _updateScreenTexture() {
    if (!this.screenCanvas) return;
    const S = this.state;
    // 逐像素渲染不便宜（384² ≈ 15 万次三角函数），状态没变就别重画
    const key = `${S.d.toFixed(5)}|${S.axMin}|${S.ayMin}|${S.source}`;
    if (key === this._screenKey) return;
    this._screenKey = key;

    const c = this.screenCanvas.getContext('2d');
    const isNa = S.source === 'na';
    paintFringes(c, this.screenCanvas.width, this.screenCanvas.height, {
      d: S.d,
      axMin: S.axMin,
      ayMin: S.ayMin,
      lambdaNm: isNa ? INSTR.lambdaNa : INSTR.lambdaHeNe,
      dLambdaNm: isNa ? INSTR.dLambdaNa : 0,
      Rmm: INSTR.screenR,
      tint: isNa ? [255, 193, 74] : [255, 95, 95],
      bg: [9, 12, 15],
    });
    this.screenTex.needsUpdate = true;
  }

  // ═══════════════════════════════════════════ 光路
  _makeBeam(color, radius = 0.0045, opacity = 0.55) {
    const geo = new THREE.CylinderGeometry(radius, radius, 1, 10, 1, true);
    geo.translate(0, 0.5, 0);   // 底端在原点，沿 +y 生长
    const mat = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: beamAlpha(opacity),
      blending: beamBlend(), depthWrite: false, side: THREE.DoubleSide,
    });
    mat.userData.__additive = true;
    mat.userData.__opacity = opacity;
    const m = new THREE.Mesh(geo, mat);
    m.userData.__beam = true;
    return m;
  }

  /** 把一根"单位长度沿 +y"的光束摆到 p1→p2 */
  _orientBeam(mesh, p1, p2) {
    const v = new THREE.Vector3().subVectors(p2, p1);
    const len = v.length();
    if (len < 1e-6) { mesh.visible = false; return; }
    mesh.visible = this.state.showBeam;
    mesh.position.copy(p1);
    mesh.scale.set(1, len, 1);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), v.normalize());
  }

  _buildBeams() {
    const g = new THREE.Group();
    this.scene.add(g);
    this.beamGroup = g;
    this.beams = [];
    // ① 激光 → 分束镜　② 分束镜 → M1　③ 分束镜 → M2　④ 分束镜 → 观察屏
    for (let i = 0; i < 4; i++) {
      const b = this._makeBeam(COL().beam, i === 0 ? 0.0040 : 0.0045, i === 0 ? 0.42 : 0.58);
      g.add(b);
      this.beams.push(b);
    }
    this._layoutBeams();
  }

  _layoutBeams() {
    if (!this.beams || this.beams.length < 4) return;
    const dvis = this.state.d * D_VIS;
    const y = H;
    const V = (x, z) => new THREE.Vector3(x, y, z);
    const m1x = ARM + dvis;

    this._orientBeam(this.beams[0], V(-0.76, 0), V(0, 0));              // 激光（出光口） → BS
    this._orientBeam(this.beams[1], V(0, 0), V(m1x - 0.045, 0));        // BS → M1
    this._orientBeam(this.beams[2], V(0, 0), V(0, ARM - 0.02));         // BS → M2
    this._orientBeam(this.beams[3], V(0, 0), V(0, SCREEN_Z + 0.012));   // BS → 屏
    // ★ 观察屏视角的相机就贴在这根光束旁边：圆柱被看成一个宽三角，把条纹糊掉一半。
    //   这个视角是为了读条纹，入射光束在这里没有信息量，直接不画。
    if (this.currentView === 'screen') this.beams[3].visible = false;
  }

  _rebuildBeams() {
    if (!this.beamGroup) return;
    for (const b of this.beams) {
      b.material.color.setHex(COL().beam);
      b.material.blending = beamBlend();
      b.material.opacity = beamAlpha(0.55);
      b.material.needsUpdate = true;
    }
    if (this.laserGlow) {
      this.laserGlow.material.color.setHex(COL().laser);
      this.laserGlow.material.blending = beamBlend();
      this.laserGlow.material.opacity = beamAlpha(0.85);
      this.laserGlow.material.needsUpdate = true;
    }
    this._layoutBeams();
  }

  _rebuildGlow() {
    if (this.laserGlow) {
      this.laserGlow.material.color.setHex(COL().laser);
      this.laserGlow.material.blending = beamBlend();
      this.laserGlow.material.opacity = beamAlpha(0.85);
      this.laserGlow.material.needsUpdate = true;
    }
  }

  // ═══════════════════════════════════════════ 更新
  update(s) {
    Object.assign(this.state, s);
    const S = this.state;

    // M1 位移（可视放大）
    if (this.m1Car) this.m1Car.position.x = ARM + S.d * D_VIS;
    // 鼓轮随 d 转：1 圈 = 0.5 mm
    if (this.m1Drum) this.m1Drum.rotation.x = -(S.d / 0.5) * TAU;
    // M2 倾角（示意放大）
    if (this.m2Tilt) {
      this.m2Tilt.rotation.set(
        -(S.ayMin || 0) * D2R * TILT_VIS / 60,
        (S.axMin || 0) * D2R * TILT_VIS / 60,
        0
      );
    }

    // 光源切换：激光管亮/暗、屏颜色
    const isNa = S.source === 'na';
    if (this.laserGlow) this.laserGlow.visible = !isNa;
    if (this.beamGroup) this.beamGroup.visible = S.showBeam;
    if (this.screenGroup) this.screenGroup.visible = S.screenOn !== false;

    this._layoutBeams();
    this._updateScreenTexture();

    // 光束颜色：钠光时换成暖黄
    const beamColor = isNa ? COL().sodium : COL().beam;
    for (const b of this.beams) {
      if (b.material.color.getHex() !== beamColor) b.material.color.setHex(beamColor);
    }
  }

  // ═══════════════════════════════════════════ 标签
  _labelSprite(text, colorFg, colorBg, k = 0.0016) {
    const pad = 10;
    const cv = document.createElement('canvas');
    const ctx = cv.getContext('2d');
    const font = '600 30px ui-sans-serif, system-ui, "Microsoft YaHei", sans-serif';
    ctx.font = font;
    const w = Math.ceil(ctx.measureText(text).width) + pad * 2;
    cv.width = w;
    cv.height = 54;
    const c = cv.getContext('2d');
    c.font = font;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = colorBg;
    const r = 14;
    c.beginPath();
    c.moveTo(r, 2); c.lineTo(w - r, 2); c.quadraticCurveTo(w - 2, 2, w - 2, r);
    c.lineTo(w - 2, 52 - r); c.quadraticCurveTo(w - 2, 52, w - r, 52);
    c.lineTo(r, 52); c.quadraticCurveTo(2, 52, 2, 52 - r);
    c.lineTo(2, r); c.quadraticCurveTo(2, 2, r, 2);
    c.closePath();
    c.fill();
    c.strokeStyle = colorFg;
    c.globalAlpha = 0.35;
    c.lineWidth = 2;
    c.stroke();
    c.globalAlpha = 1;
    c.fillStyle = colorFg;
    c.fillText(text, w / 2, 28);

    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex, transparent: true, depthTest: false, depthWrite: false,
    }));
    spr.scale.set(w * k, 54 * k, 1);
    return spr;
  }

  _buildLabels() {
    this.labelSpecs = [
      ['He-Ne 激光', -0.96, H + 0.19, 0.0],
      ['分束镜', 0, H + 0.27, 0.06],
      ['M1 可移动', ARM, H + 0.23, 0],
      ['M2 固定', 0, H + 0.23, ARM],
      ['观察屏', 0, H + 0.28, SCREEN_Z],
    ];
    this._rebuildLabels();
  }

  _rebuildLabels() {
    if (this.labels) {
      for (const s of this.labels) {
        this.scene.remove(s);
        s.material.map?.dispose();
        s.material.dispose();
      }
    }
    this.labels = [];
    if (!this.labelSpecs) return;
    const light = theme.name === 'light';
    const fg = light ? '#16242e' : '#d9e9f3';
    const bg = light ? 'rgba(255,255,255,0.92)' : 'rgba(10,18,24,0.86)';
    for (const [txt, x, y, z] of this.labelSpecs) {
      const s = this._labelSprite(txt, fg, bg);
      s.position.set(x, y, z);
      this.scene.add(s);
      this.labels.push(s);
    }
    this._syncLabelVisibility();
    this._layoutBeams();
  }

  // ═══════════════════════════════════════════ 视图 / 循环
  setView(name) {
    const views = {
      iso: { pos: [-2.30, 1.55, 2.05], tgt: [0, -0.58, -0.08] },
      // ★ 别用正下方：相机竖直向下时 up 退化，画面会自己滚 45°（光路跑进左下角、
      //   被画中画压住）。抬高到约 75° 的鸟瞰，朝向稳定，激光留在画面左中。
      top: { pos: [0, 2.72, 0.92], tgt: [0, -0.60, 0.02] },
      // ★ 别把这台相机摆在光轴上：BS→屏 的光束正好从眼前穿过，屏占满全屏、
      //   光束被看成一根巨大的锥体。偏开 0.26 并退到 0.7 外，屏四周留出余量。
      screen: { pos: [0.26, H + 0.10, -0.20], tgt: [0, H, SCREEN_Z] },
      // ★ 原来贴在镜座正后上方（距离 0.55），0.24 见方的镜座糊满半个画面。
      //   退到 0.75 外、从 +x 侧回看，鼓轮和镜座都能进画面
      drum: { pos: [ARM + 0.72, H + 0.26, 0.48], tgt: [ARM + 0.02, H - 0.10, 0] },
    };
    const v = views[name] || views.iso;
    this.currentView = name;
    // 特写视角不需要标签，硬留着会被画面边缘切掉半截
    this._syncLabelVisibility();
    this._layoutBeams();
    this._camTween = {
      from: this.camera.position.clone(),
      to: new THREE.Vector3(...v.pos),
      fromT: this.controls.target.clone(),
      toT: new THREE.Vector3(...v.tgt),
      t: 0,
    };
  }

  /** 标签只在全景视角显示 */
  _syncLabelVisibility() {
    if (!this.labels) return;
    const close = this.currentView === 'screen' || this.currentView === 'drum';
    for (const l of this.labels) l.visible = !close;
  }

  resize() {
    const w = this.canvas.clientWidth || 900;
    const h = this.canvas.clientHeight || 620;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  animate() {
    if (this.disposed) return;
    requestAnimationFrame(() => this.animate());
    this.time += 0.016;

    if (this._camTween && !this.paused) {
      const tw = this._camTween;
      tw.t = Math.min(1, tw.t + 0.045);
      const e = 1 - Math.pow(1 - tw.t, 3);
      this.camera.position.lerpVectors(tw.from, tw.to, e);
      this.controls.target.lerpVectors(tw.fromT, tw.toT, e);
      if (tw.t >= 1) this._camTween = null;
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.disposed = true;
    this.renderer.dispose();
  }
}
