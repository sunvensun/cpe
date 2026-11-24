/**
 * 牛顿环 · 三维场景（three.js）
 * ════════════════════════════════════════════════════════════════
 * 光路（俯视 + 侧视）：
 *
 *     钠光灯 ──→ ╲ 45° 半透半反玻璃片
 *                 ╲
 *                  ↓            ↑ 反射光带着牛顿环回来
 *              ┌────────┐
 *              │ 平凸透镜 │  ← 凸面朝下，坐在平板玻璃上
 *              └────────┘
 *              载物台（可平移，用于把环心移到叉丝上）
 *
 *   玻璃片把水平入射的钠光**反射向下**，照在透镜与平板玻璃之间的空气膜上；
 *   反射光沿原路返回，透过玻璃片进入上方的读数显微镜。所以显微镜是**竖着**的。
 *
 * ⚠ 两处"尺度脱钩"，都在代码里同源实现：
 *   ① 镜筒横向行程 ±12 mm 真画出来只有 12 mm，肉眼看不见 → XVIS 放大 14 倍；
 *      导轨刻度尺用**同一个 XVIS** 贴图，所以"读数 ↔ 镜筒位置"始终对得上。
 *   ② 透镜曲率半径 1.5 m 的矢高只有 0.075 mm（画出来是平的）→ 视觉夸张成
 *      R_VIS = 70 mm 的弧面，仅为看得出"凸面朝下"，所有数字仍按真值算。
 */

import * as THREE from 'three';
import { theme } from '../ui/theme.js';
import { INSTR } from '../core/rings.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const TAU = Math.PI * 2;

/* ── 布局（世界单位；1 单位 ≈ 1 m） ─────────────────────────── */
const TBL = -1.05;              // 台面
const H = TBL + 0.34;           // 光轴高度（钠灯 / 45° 玻璃片中心）
const Y_STAGE = H - 0.135;      // 载物台面（透镜所在）
const XVIS = 0.0025;            // 镜筒位移可视放大：1 mm → 0.0025（±8 mm → ±20 mm；光斑仍在φ30透镜上）
const YVIS = 0.006;             // 调焦（镜筒升降）可视放大：1 mm → 0.006
const R_VIS = 0.036;            // 透镜曲率半径的"视觉"值（真实 1.5 m 看不出弧度；0.036 → 矢高 3.1 mm，看得出凸）

const COL = () => theme.scene.colors;
const beamBlend = () => (theme.name === 'light' ? THREE.NormalBlending : THREE.AdditiveBlending);
const beamAlpha = (a) => (theme.name === 'light' ? Math.min(1, a * 1.9) : a);

export class NewtonBench {
  constructor(canvas) {
    this.canvas = canvas;
    this.paused = false;
    this.time = 0;

    this.state = {
      focus: 0,        // 调焦偏差 / mm（0 = 合焦）
      ang: 45,         // 45° 玻璃片倾角 / °
      cx: 0,           // 载物台偏移 / mm（环心相对镜筒轴）
      cy: 0,
      x: 0,            // 镜筒位置 / mm
      lampOn: true,
      showBeam: true,
    };

    this._initRenderer();
    this._initScene();
    this._buildTable();
    this._buildLamp();
    this._buildStage();
    this._buildMicroscope();
    this._buildPlate();       // ★ 玻璃片挂在滑座上，必须等显微镜建好
    this._buildBeams();
    this._buildLabels();

    this.resize();
    this._applyView('iso');   // 自动取景要等 aspect 定下来，所以放在 resize 之后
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
    this.camera.position.set(-0.90, 0.02, 1.02);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.22;
    this.controls.maxDistance = 6;
    this.controls.target.set(-0.33, H + 0.05, 0);
    this.controls.update();

    this.hemi = new THREE.HemisphereLight(0xeaf4ff, 0x101a22, theme.scene.hemi);
    this.scene.add(this.hemi);

    const key = new THREE.DirectionalLight(0xffffff, theme.scene.key);
    key.position.set(2.2, 4.2, 2.8);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 16;
    const sc = key.shadow.camera;
    sc.left = -2.6; sc.right = 2.6; sc.top = 2.6; sc.bottom = -2.6;
    sc.updateProjectionMatrix();
    this.scene.add(key);
    this.keyLight = key;

    const rim = new THREE.DirectionalLight(0x35d6ff, theme.scene.rim);
    rim.position.set(-3.0, 1.8, -2.6);
    this.scene.add(rim);
    this.rimLight = rim;

    const fill = new THREE.PointLight(0x7aa6ff, 0.35, 12, 2);
    fill.position.set(0, -1.6, 2.4);
    this.scene.add(fill);

    this._makeGrid();

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(12, 12),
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
    const grid = new THREE.GridHelper(12, 24, S.gridMajor, S.gridMinor);
    grid.position.y = TBL;
    grid.material.transparent = true;
    grid.material.opacity = S.gridOpacity;
    grid.visible = visible;
    this.scene.add(grid);
    this.grid = grid;
  }

  applyTheme() {
    const S = theme.scene;
    const light = theme.name === 'light';
    if (this.floorMat) this.floorMat.color.setHex(S.floor);
    if (this.renderer) this.renderer.toneMappingExposure = S.exposure;
    if (this.hemi) this.hemi.intensity = S.hemi;
    if (this.keyLight) this.keyLight.intensity = S.key;
    if (this.rimLight) this.rimLight.intensity = S.rim;
    this._makeGrid();
    this._rebuildGlow();
    this._rebuildBeams();
    this._rebuildLabels();
    this._rebuildScale();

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
      const step = 32;
      for (let y = step / 2; y < Hh; y += step) {
        for (let x = step / 2; x < W; x += step) {
          c.beginPath();
          c.arc(x, y, 4.2, 0, TAU);
          c.fillStyle = 'rgba(0,0,0,0.30)';
          c.fill();
          c.beginPath();
          c.arc(x, y - 1, 4.2, Math.PI, TAU);
          c.strokeStyle = 'rgba(255,255,255,0.05)';
          c.lineWidth = 1;
          c.stroke();
        }
      }
    });
  }

  // ═══════════════════════════════════════════ 通用零件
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
    body.add(edge);     // ★ 描边必须是子节点
    return body;
  }

  _post(parent, x, z, topY, { r = 0.020, baseR = 0.062, color = COL().metalDark } = {}) {
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.65 });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(baseR, baseR * 1.05, 0.020, 24), mat);
    base.position.set(x, TBL + 0.010, z);
    base.castShadow = true;
    base.receiveShadow = true;
    parent.add(base);
    const h = topY - TBL - 0.018;
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 20), mat);
    rod.position.set(x, TBL + 0.018 + h / 2, z);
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
    mat.map.repeat.set(2.0, 1.8);
    mat.map.wrapS = mat.map.wrapT = THREE.RepeatWrapping;
    const top = new THREE.Mesh(new THREE.BoxGeometry(2.10, 0.055, 1.75), mat);
    top.position.set(-0.10, TBL - 0.0275, -0.05);
    top.receiveShadow = true;
    top.castShadow = true;
    g.add(top);

    const rimMat = new THREE.MeshStandardMaterial({ color: COL().castIron, roughness: 0.7, metalness: 0.4 });
    const rim = new THREE.Mesh(new THREE.BoxGeometry(2.11, 0.05, 1.76), rimMat);
    rim.position.set(-0.10, TBL - 0.062, -0.05);
    g.add(rim);

    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.033, 0.033, 0.55, 16),
          new THREE.MeshStandardMaterial({ color: COL().metalDark, roughness: 0.5, metalness: 0.6 }));
        leg.position.set(-0.10 + sx * 0.90, TBL - 0.36, -0.05 + sz * 0.72);
        leg.castShadow = true;
        g.add(leg);
      }
    }
    this.tableGroup = g;
  }

  // ═══════════════════════════════════════════ 钠光灯
  _buildLamp() {
    const g = new THREE.Group();
    this.scene.add(g);
    const S = COL();

    // 灯箱（卧式，出光口朝 +x）
    this._case(g, { w: 0.115, h: 0.105, d: 0.115, x: -0.72, y: H, color: S.metalDark, rough: 0.55, metal: 0.45 });
    // 出光窗（圆形毛玻璃）
    const win = new THREE.Mesh(
      new THREE.CircleGeometry(0.032, 28),
      new THREE.MeshBasicMaterial({ color: S.sodium, transparent: true, opacity: beamAlpha(0.9) })
    );
    win.rotation.y = Math.PI / 2;
    win.position.set(-0.662, H, 0);
    win.userData.__additive = true;
    win.userData.__opacity = 0.9;
    g.add(win);
    this.lampWindow = win;

    // 光晕
    this.lampGlow = new THREE.Mesh(
      new THREE.SphereGeometry(0.045, 16, 12),
      new THREE.MeshBasicMaterial({
        color: S.sodium, transparent: true, opacity: beamAlpha(0.26),
        blending: beamBlend(), depthWrite: false,
      })
    );
    this.lampGlow.position.set(-0.655, H, 0);
    this.lampGlow.userData.__additive = true;
    this.lampGlow.userData.__opacity = 0.26;
    g.add(this.lampGlow);

    // 支架（两根立柱托住灯箱）
    this._post(g, -0.755, -0.045, H - 0.055, { r: 0.014, baseR: 0.050 });
    this._post(g, -0.755, 0.045, H - 0.055, { r: 0.014, baseR: 0.050 });

    this.lampGroup = g;
  }

  // ═══════════════════════════════════════════ 45° 半透半反玻璃片
  //   ★ 它**跟着滑座走**（挂在镜筒的悬臂上）：真实装置里玻璃片就是夹在物镜上的，
  //     否则镜筒横移 8 mm 后光束根本进不了物镜。灯是散光照亮整片玻璃，所以
  //     "光斑随镜筒一起扫过透镜"这件事同时也是对的。
  _buildPlate() {
    const g = new THREE.Group();
    g.position.set(0, -0.300, 0);      // 挂在滑座下方，世界坐标 y = H
    this.carriage.add(g);

    const mat = new THREE.MeshPhysicalMaterial({
      color: 0xcfe6f2, transparent: true, opacity: 0.38, roughness: 0.05,
      metalness: 0.0, transmission: 0.5, side: THREE.DoubleSide,
      depthWrite: false,
    });
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.070, 0.003, 0.055), mat);
    plate.rotation.z = -Math.PI / 4;      // 法线 (1,1,0)/√2：把 +x 光反射向 −y
    g.add(plate);
    this.plateMesh = plate;

    const edge = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(0.070, 0.003, 0.055)),
      new THREE.LineBasicMaterial({ color: 0xbfe6f7, transparent: true, opacity: 0.8 })
    );
    plate.add(edge);

    // 悬臂：从滑座前下方伸到玻璃片上沿
    const clampMat = new THREE.MeshStandardMaterial({ color: COL().metalDark, roughness: 0.45, metalness: 0.65 });
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.230, 0.007), clampMat);
    arm.position.set(0.040, 0.115, 0.032);
    g.add(arm);
    const clamp = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.014, 0.016), clampMat);
    clamp.position.set(0.036, 0.030, 0.028);
    g.add(clamp);

    // 光斑（跟随镜筒：光柱打在透镜上的那一小团）
    // ★ 半径必须远小于透镜（φ30 → r 15 mm）：早先给了 16 mm 的球，
    //   正好把整片透镜糊成一团白光，"平凸透镜"四个字就白标了。
    const spot = new THREE.Mesh(
      new THREE.SphereGeometry(0.0045, 16, 12),
      new THREE.MeshBasicMaterial({
        color: COL().sodium, transparent: true, opacity: beamAlpha(0.28),
        blending: beamBlend(), depthWrite: false,
      })
    );
    spot.position.set(0, -(0.4226 - 0.300), 0);   // 世界 y = 透镜上表面
    spot.userData.__additive = true;
    spot.userData.__opacity = 0.28;
    g.add(spot);
    this.contactGlow = spot;

    this.plateGroup = g;
  }

  // ═══════════════════════════════════════════ 载物台 + 平凸透镜
  _buildStage() {
    const g = new THREE.Group();
    g.position.set(0, Y_STAGE, 0);
    this.scene.add(g);

    // 台面（可平移）
    this.stageCar = new THREE.Group();
    g.add(this.stageCar);

    const platMat = new THREE.MeshStandardMaterial({ color: COL().metalDark, roughness: 0.42, metalness: 0.62 });
    const plat = new THREE.Mesh(new THREE.BoxGeometry(0.150, 0.016, 0.150), platMat);
    plat.position.y = -0.008;
    plat.castShadow = true;
    plat.receiveShadow = true;
    this.stageCar.add(plat);

    // 三只调平螺钉
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * TAU + 0.5;
      const scr = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0075, 0.0075, 0.016, 12),
        new THREE.MeshStandardMaterial({ color: COL().brass, roughness: 0.35, metalness: 0.8 })
      );
      scr.position.set(Math.cos(a) * 0.060, -0.020, Math.sin(a) * 0.060);
      this.stageCar.add(scr);
    }

    // 平板玻璃
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xd8eef8, transparent: true, opacity: 0.34, roughness: 0.03,
      metalness: 0.0, transmission: 0.6, side: THREE.DoubleSide, depthWrite: false,
    });
    const flat = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.007, 0.058), glassMat);
    flat.position.y = 0.0035;
    this.stageCar.add(flat);
    const flatEdge = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(0.058, 0.007, 0.058)),
      new THREE.LineBasicMaterial({ color: 0xbfe4f5, transparent: true, opacity: 0.45 })
    );
    flat.add(flatEdge);

    // 平凸透镜：凸面朝下，坐在平板玻璃上（曲率按 R_VIS 夸张，见文件头）
    const lensMat = new THREE.MeshPhysicalMaterial({
      color: 0xeaf7ff, transparent: true, opacity: 0.42, roughness: 0.02,
      metalness: 0.0, transmission: 0.68, side: THREE.DoubleSide, depthWrite: false,
      clearcoat: 1, clearcoatRoughness: 0.03,
    });
    const pts = [];
    const rMax = 0.015;
    const yTop = 0.0062;
    for (let i = 0; i <= 24; i++) {
      const r = (rMax * i) / 24;
      const sag = (r * r) / (2 * R_VIS);       // 视觉夸张的球面（真实 1.5 m 画出来是平的）
      pts.push(new THREE.Vector2(r, 0.0012 + sag));
    }
    pts.push(new THREE.Vector2(rMax, 0.0012 + yTop));
    pts.push(new THREE.Vector2(0, 0.0012 + yTop));
    const lensGeo = new THREE.LatheGeometry(pts, 48);
    const lens = new THREE.Mesh(lensGeo, lensMat);
    lens.position.y = 0.0058;      // 中心最低点正好落在平板玻璃上表面（y = 0.007）
    this.stageCar.add(lens);
    this.lensMesh = lens;

    // 接触点的一小团反射光：★ 它跟着镜筒走（光斑由 45° 玻璃片跟着镜筒决定），
    //   所以放在 _buildPlate 里、挂在滑座下，不在这里画。

    this.stageGroup = g;
  }

  // ═══════════════════════════════════════════ 读数显微镜
  _buildMicroscope() {
    const g = new THREE.Group();
    this.scene.add(g);
    const S = COL();

    // 立柱（右侧）+ 横臂导轨
    this._post(g, 0.128, -0.020, H + 0.345, { r: 0.020, baseR: 0.070 });
    this._case(g, { w: 0.26, h: 0.020, d: 0.030, x: 0.000, y: H + 0.345, color: S.metalDark, rough: 0.4, metal: 0.7 });

    // 导轨前脸的刻度尺（★ 与 XVIS 同源：1 mm = XVIS）
    this.scaleMesh = null;
    this._rebuildScale();

    // 滑座
    this.carriage = new THREE.Group();
    this.carriage.position.set(0, H + 0.300, 0);
    g.add(this.carriage);
    this._case(this.carriage, { w: 0.062, h: 0.052, d: 0.052, y: 0, color: S.metalDark, rough: 0.4, metal: 0.66 });

    // 测微鼓轮（绕 x 轴转动）
    const drumMat = new THREE.MeshStandardMaterial({ color: S.brass, roughness: 0.34, metalness: 0.85 });
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.020, 0.020, 0.020, 28), drumMat);
    drum.rotation.z = Math.PI / 2;
    drum.position.set(0, 0, 0.045);
    this.carriage.add(drum);
    this.drum = drum;
    // 鼓轮滚花
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * TAU;
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.0205, 0.0016, 0.0016), drumMat);
      rib.position.set(0, Math.cos(a) * 0.020, 0.045 + Math.sin(a) * 0.020);
      rib.rotation.x = -a;
      this.carriage.add(rib);
    }
    // 鼓轮轴 + 手轮
    const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.008, 28),
      new THREE.MeshStandardMaterial({ color: S.metalDark, roughness: 0.42, metalness: 0.7 }));
    knob.rotation.z = Math.PI / 2;
    knob.position.set(0.020, 0, 0.045);
    this.carriage.add(knob);

    // 镜筒（随调焦上下）
    this.tube = new THREE.Group();
    this.tube.position.set(0, 0, 0);
    this.carriage.add(this.tube);

    const tubeMat = new THREE.MeshStandardMaterial({ color: S.metalDark, roughness: 0.32, metalness: 0.78 });
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.185, 28), tubeMat);
    barrel.position.y = -0.075;
    barrel.castShadow = true;
    this.tube.add(barrel);

    // 物镜（下）
    const obj = new THREE.Mesh(new THREE.CylinderGeometry(0.0115, 0.0090, 0.030, 24),
      new THREE.MeshStandardMaterial({ color: S.metal, roughness: 0.3, metalness: 0.8 }));
    obj.position.y = -0.180;
    this.tube.add(obj);

    // 物镜到载物台之间的工作距（细管，示意）
    const snout = new THREE.Mesh(new THREE.CylinderGeometry(0.0085, 0.0085, 0.055, 20), tubeMat);
    snout.position.y = -0.220;
    this.tube.add(snout);

    // 目镜（上）
    const eye = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.016, 0.048, 28), tubeMat);
    eye.position.y = 0.030;
    this.tube.add(eye);
    const eyeRing = new THREE.Mesh(new THREE.TorusGeometry(0.019, 0.0022, 10, 28),
      new THREE.MeshStandardMaterial({ color: S.metal, roughness: 0.35, metalness: 0.8 }));
    eyeRing.rotation.x = Math.PI / 2;
    eyeRing.position.y = 0.054;
    this.tube.add(eyeRing);

    // 粗调手轮（镜筒座侧面）
    const coarse = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.012, 24),
      new THREE.MeshStandardMaterial({ color: S.metalDark, roughness: 0.45, metalness: 0.7 }));
    coarse.rotation.z = Math.PI / 2;
    coarse.position.set(-0.038, -0.055, 0);
    this.tube.add(coarse);
    this.coarseKnob = coarse;

    this.microGroup = g;
  }

  /** 导轨刻度尺：0 在镜筒零点（世界 x = 0），每 1 mm 一格，每 5 mm 标数字 */
  _rebuildScale() {
    if (this.scaleMesh) {
      this.scaleMesh.parent?.remove(this.scaleMesh);
      this.scaleMesh.material.map?.dispose();
      this.scaleMesh.material.dispose();
      this.scaleMesh = null;
    }
    const x0 = -0.120, x1 = 0.128;
    const mmPerUnit = 1 / XVIS;                 // ★ 与滑座位移同一倍率
    const mmMin = x0 * mmPerUnit;
    const mmMax = x1 * mmPerUnit;
    const W = 1024, Hh = 64;
    const tex = this._tex(W, Hh, (c, w, h) => {
      const dark = theme.name !== 'light';
      c.fillStyle = dark ? '#e8eef2' : '#f6fafc';
      c.fillRect(0, 0, w, h);
      c.fillStyle = dark ? '#11181d' : '#23323c';
      c.font = '600 26px ui-monospace, Menlo, monospace';
      c.textAlign = 'center';
      c.textBaseline = 'top';
      const px = (mm) => ((mm - mmMin) / (mmMax - mmMin)) * w;
      for (let mm = Math.ceil(mmMin); mm <= Math.floor(mmMax); mm++) {
        const x = px(mm);
        const major = mm % 5 === 0;
        c.fillRect(x - 0.7, 0, 1.4, major ? 26 : 14);
        if (major && mm % 10 !== 0) c.fillText(`${Math.abs(mm)}`, x, 28);
        else if (mm % 10 === 0) c.fillText(`${mm}`, x, 28);
      }
      // 中缝
      c.fillRect(0, h - 6, w, 2);
    });
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(x1 - x0, 0.024),
      new THREE.MeshBasicMaterial({ map: tex })
    );
    mesh.position.set((x0 + x1) / 2, H + 0.345 - 0.002, 0.0162);
    this.scene.add(mesh);
    this.scaleMesh = mesh;
  }

  // ═══════════════════════════════════════════ 光束
  _makeBeam(color, radius = 0.0035, opacity = 0.5) {
    const geo = new THREE.CylinderGeometry(radius, radius, 1, 10, 1, true);
    geo.translate(0, 0.5, 0);
    const mat = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: beamAlpha(opacity),
      blending: beamBlend(), depthWrite: false, side: THREE.DoubleSide,
    });
    mat.userData.__additive = true;
    mat.userData.__opacity = opacity;
    return new THREE.Mesh(geo, mat);
  }

  _orientBeam(mesh, p1, p2) {
    const a = new THREE.Vector3(...p1);
    const b = new THREE.Vector3(...p2);
    const dir = b.clone().sub(a);
    const len = dir.length();
    mesh.position.copy(a);
    mesh.scale.set(1, len, 1);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  }

  _buildBeams() {
    this.beamGroup = new THREE.Group();
    this.scene.add(this.beamGroup);
    this._rebuildBeams();
  }

  _rebuildBeams() {
    if (!this.beamGroup) return;
    while (this.beamGroup.children.length) {
      const m = this.beamGroup.children.pop();
      m.geometry.dispose();
      m.material.dispose();
    }
    const S = COL();
    const col = S.sodium;
    // ① 钠灯 → 玻璃片
    const b1 = this._makeBeam(col, 0.0032, 0.55);
    // ② 玻璃片 → 透镜（向下）
    const b2 = this._makeBeam(col, 0.0026, 0.42);
    // ③ 透镜 → 玻璃片 → 物镜（向上，带着牛顿环）
    const b3 = this._makeBeam(col, 0.0020, 0.30);
    this.beams = [b1, b2, b3];
    for (const b of this.beams) this.beamGroup.add(b);
    this._layoutBeams();
  }

  _layoutBeams() {
    if (!this.beams) return;
    const [b1, b2, b3] = this.beams;
    const xs = (this.state.x || 0) * XVIS;      // 光路跟着镜筒走
    this._orientBeam(b1, [-0.655, H, 0], [xs - 0.004, H, 0]);
    this._orientBeam(b2, [xs + 0.002, H - 0.004, 0], [xs + 0.002, Y_STAGE + 0.012, 0]);
    this._orientBeam(b3, [xs - 0.002, Y_STAGE + 0.012, 0], [xs - 0.002, H + 0.075, 0]);
    this.beamGroup.visible = this.state.showBeam && this.state.lampOn;
  }

  // ═══════════════════════════════════════════ 状态 → 场景
  setState(patch) {
    Object.assign(this.state, patch);
    const S = this.state;

    // 45° 玻璃片倾角（40°~50° 之间摆动）
    if (this.plateMesh) this.plateMesh.rotation.z = -(S.ang * Math.PI) / 180;

    // 载物台平移（环心居中用；与镜筒同一倍率）
    if (this.stageCar) this.stageCar.position.set(S.cx * XVIS, 0, -S.cy * XVIS);

    // 镜筒横向位移 + 测微鼓轮转角（1 mm = 1 转）
    if (this.carriage) this.carriage.position.x = S.x * XVIS;
    if (this.drum) this.drum.rotation.x = S.x * TAU;
    this._layoutBeams();

    // 调焦：镜筒升降
    if (this.tube) this.tube.position.y = S.focus * YVIS;

    // 钠灯开/关
    if (this.lampWindow) this.lampWindow.visible = S.lampOn;
    if (this.lampGlow) this.lampGlow.visible = S.lampOn;
    if (this.contactGlow) this.contactGlow.visible = S.lampOn;
    if (this.beamGroup) this.beamGroup.visible = S.showBeam && S.lampOn;
  }

  _rebuildGlow() {
    if (!this.lampGroup) return;
    // 钠灯窗口 / 光晕 / 接触光斑的材质颜色与混合方式在创建时定死 → 整段重建
    const parent = this.lampGroup;
    if (this.lampWindow) { parent.remove(this.lampWindow); this.lampWindow.geometry.dispose(); this.lampWindow.material.dispose(); }
    const win = new THREE.Mesh(
      new THREE.CircleGeometry(0.032, 28),
      new THREE.MeshBasicMaterial({ color: COL().sodium, transparent: true, opacity: beamAlpha(0.9) })
    );
    win.rotation.y = Math.PI / 2;
    win.position.set(-0.662, H, 0);
    win.userData.__additive = true;
    win.userData.__opacity = 0.9;
    parent.add(win);
    this.lampWindow = win;

    if (this.lampGlow) { parent.remove(this.lampGlow); this.lampGlow.geometry.dispose(); this.lampGlow.material.dispose(); }
    const glow = new THREE.Mesh(
      new THREE.SphereGeometry(0.045, 16, 12),
      new THREE.MeshBasicMaterial({
        color: COL().sodium, transparent: true, opacity: beamAlpha(0.26),
        blending: beamBlend(), depthWrite: false,
      })
    );
    glow.position.set(-0.655, H, 0);
    glow.userData.__additive = true;
    glow.userData.__opacity = 0.26;
    parent.add(glow);
    this.lampGlow = glow;

    if (this.contactGlow) {
      this.contactGlow.material.color.setHex(COL().sodium);
      this.contactGlow.material.blending = beamBlend();
      this.contactGlow.material.opacity = beamAlpha(0.30);
      this.contactGlow.material.needsUpdate = true;
    }
  }

  // ═══════════════════════════════════════════ 标签
  _labelSprite(text, colorFg, colorBg, k = 0.00070) {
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
    // 四个标签都甩到仪器轮廓外，靠"上/左上/左下/右上"错开，
    // 免得压住光路（Sprite 是 depthTest:false，压上去就真的挡住）
    this.labelSpecs = [
      ['钠光灯', -0.735, H + 0.135, 0],
      ['45° 玻璃片', -0.175, H + 0.072, 0],
      ['平凸透镜', -0.205, Y_STAGE - 0.078, 0],
      ['读数显微镜', 0.245, H + 0.315, 0],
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
  }

  // ═══════════════════════════════════════════ 视图 / 循环
  /**
   * 自动取景：把装置的所有部件装进画面。
   * ★ 这台仪器是"横一竖一"的 L 形（钠灯在左、显微镜竖在右），横跨 ~1.1、
   *   竖着 0.75，而视口只有 1.1 的宽高比 —— 手写坐标每次改布局就得重算一遍。
   *   这里改成按包围盒迭代求距离：把 8 个角投影到 NDC，取最大偏离，按比例缩放距离，
   *   十来次就收敛。改任何零件尺寸都不用再动机位。
   * @param {number} azDeg 方位角（0 = 从 +z 看向 −z）
   * @param {number} elDeg 仰角
   * @param {number} pad   角点最多允许到 NDC 的多少（越小留白越多）
   * @param {number} biasY 目标点相对包围盒中心的 y 偏移（负值＝装置在画面里上移，给浮窗让位）
   */
  _frameContent(azDeg, elDeg, pad = 0.84, biasY = 0, groups = null) {
    const box = new THREE.Box3();
    // ★ 只框"仪器"，不框台面：台面 2.1×1.75 比仪器大一圈，一旦算进去，
    //   为了装下台面就得退到 4 米外，仪器只剩巴掌大（踩过）。台面让它溢出画面即可。
    for (const g of groups || [this.lampGroup, this.stageGroup, this.microGroup, this.plateGroup]) {
      if (g) box.expandByObject(g);
    }
    const c = box.getCenter(new THREE.Vector3());
    const tgt = c.clone().add(new THREE.Vector3(0, biasY, 0));

    const az = (azDeg * Math.PI) / 180;
    const el = (elDeg * Math.PI) / 180;
    const dir = new THREE.Vector3(
      Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)
    ).normalize();

    const v = new THREE.Vector3();
    let d = 1.6;
    for (let it = 0; it < 12; it++) {
      this.camera.position.copy(tgt).addScaledVector(dir, d);
      this.camera.lookAt(tgt);
      this.camera.updateMatrixWorld(true);
      let m = 0;
      for (let i = 0; i < 8; i++) {
        v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
        v.project(this.camera);
        m = Math.max(m, Math.abs(v.x), Math.abs(v.y));
      }
      if (m < 1e-6) break;
      d *= m / pad;
    }
    return { pos: this.camera.position.clone(), tgt };
  }

  _viewDef(name) {
    const views = {
      // 全景：从左前上方 3/4 看；biasY 让装置整体上移，避开左下角的目镜视场浮窗
      iso: () => this._frameContent(32, 26, 0.84, -0.10),
      // 俯视：看水平光路（钠灯 → 45° 玻璃片）与镜筒横向行程
      top: () => this._frameContent(6, 66, 0.90, 0),
      // 透镜 / 玻璃片特写：从 +x 侧斜看，避免贴着光轴看细杆
      lens: { pos: [0.24, H + 0.02, 0.30], tgt: [0, Y_STAGE + 0.02, 0] },
      // 目镜特写：从侧上方看镜筒与鼓轮（早先贴到 0.36 处，鼓轮占满整幅、刻度尺被切）
      eyepiece: { pos: [0.30, H + 0.54, 0.38], tgt: [0, H + 0.30, 0] },
    };
    const v = views[name] || views.iso;
    const r = typeof v === 'function' ? v() : v;
    const P = (o) => (o.isVector3 ? o.clone() : new THREE.Vector3(o[0], o[1], o[2]));
    return { pos: P(r.pos), tgt: P(r.tgt) };
  }

  _applyView(name) {
    const r = this._viewDef(name);
    this.currentView = name;
    this.camera.position.copy(r.pos);
    this.controls.target.copy(r.tgt);
    this.controls.update();
    this._syncLabelVisibility();
  }

  setView(name) {
    const r = this._viewDef(name);
    this.currentView = name;
    this._syncLabelVisibility();
    this._camTween = {
      from: this.camera.position.clone(),
      to: r.pos,
      fromT: this.controls.target.clone(),
      toT: r.tgt,
      t: 0,
    };
  }

  _syncLabelVisibility() {
    if (!this.labels) return;
    const close = this.currentView === 'lens' || this.currentView === 'eyepiece';
    for (const l of this.labels) l.visible = !close;
  }

  resize() {
    const w = this.canvas.clientWidth || 900;
    const h = this.canvas.clientHeight || 620;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    // 自动取景的结果和宽高比绑死（横向一变就会切掉钠灯或立柱），
    // 所以 resize 时对"取景视角"重算一次；特写视角是手写坐标，不用管。
    if (this.currentView === 'iso' || this.currentView === 'top') {
      this._applyView(this.currentView);
    }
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

export { XVIS, Y_STAGE, H as AXIS_H };
