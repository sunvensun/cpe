/**
 * 3D 场景：弦、支架、标尺、波节波腹标记
 * ------------------------------------------------------------
 * 坐标系约定：
 *   x 轴 —— 沿弦长方向，x ∈ [-L/2, +L/2]（米），中点对齐原点
 *   y 轴 —— 弦的横向位移方向
 *   z 轴 —— 观察深度
 * 视觉放大：横向位移放大 WAVE_GAIN 倍，否则微小振幅不可见
 */
import * as THREE from 'three';
import { theme } from '../ui/theme.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const WAVE_GAIN = 1.0;      // 振幅放大倍数（相对于弦长）
const SEGMENTS = 400;        // 弦的采样段数

export class VibrationScene {
  constructor(canvas) {
    this.canvas = canvas;
    this.disposed = false;

    // 状态
    this.params = { L: 0.8, n: 1, amp: 1, phase: 0 };
    this.mode = 'single';        // 'single' | 'super'
    this.partials = [{ n: 1, gain: 1 }];
    this.showNodes = true;
    this.showGrid = true;
    this.showLabels = true;

    this._initRenderer();
    this._initScene();
    this._initStructures();
    this._initString();
    this._initMarkers();
    this._initRulers();
    this._bindEvents();

    this.resize();
    this.animate();
  }

  // ---------------------------------------------------------------- renderer
  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: true,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
  }

  _initScene() {
    const w = this.canvas.clientWidth || 800;
    const h = this.canvas.clientHeight || 600;

    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(42, w / h, 0.01, 100);
    this.camera.position.set(0.72, 0.62, 1.15);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 0.35;
    this.controls.maxDistance = 5;
    this.controls.target.set(0, 0.05, 0);
    this.controls.update();

    // ---- 光照（实验室顶部光源感）
    // 三盏灯都留引用：切主题时要调强度（浅色背景需要更平的对比、更弱的轮廓光）
    this.hemi = new THREE.HemisphereLight(0xeaf4ff, 0x1b2430, theme.scene.hemi);
    this.scene.add(this.hemi);

    const key = new THREE.DirectionalLight(0xffffff, theme.scene.key);
    key.position.set(1.6, 2.6, 1.8);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 12;
    const sc = key.shadow.camera;
    sc.left = -2.2; sc.right = 2.2; sc.top = 2.2; sc.bottom = -2.2;
    sc.updateProjectionMatrix();
    this.scene.add(key);
    this.keyLight = key;

    const rim = new THREE.DirectionalLight(0x35d6ff, theme.scene.rim);
    rim.position.set(-2.0, 0.9, -1.6);
    this.scene.add(rim);
    this.rimLight = rim;

    const fill = new THREE.PointLight(0x7aa6ff, 0.6, 8, 2);
    fill.position.set(0, -1.2, 1.4);
    this.scene.add(fill);

    // ---- 地面网格与台面（颜色由主题给，换主题时重建 / 改色）
    this.gridSize = 6;
    this._makeGrid();

    const planeGeo = new THREE.PlaneGeometry(this.gridSize, this.gridSize);
    const planeMat = new THREE.MeshStandardMaterial({
      color: theme.scene.table, roughness: 0.92, metalness: 0.05,
    });
    this.tableMat = planeMat;
    this.table = new THREE.Mesh(planeGeo, planeMat);
    this.table.rotation.x = -Math.PI / 2;
    this.table.position.y = -0.621;
    this.table.receiveShadow = true;
    this.scene.add(this.table);
  }

  /**
   * 地面网格。`GridHelper` 把颜色**烘进顶点色**，改材质无效 → 换主题时整块重建。
   * 重建后要把当前的"显示 / 隐藏"状态接回去（左栏有「台面网格」开关）。
   */
  _makeGrid() {
    const S = theme.scene;
    const visible = this.grid ? this.grid.visible : true;
    if (this.grid) {
      this.scene.remove(this.grid);
      this.grid.geometry.dispose();
      this.grid.material.dispose();
    }
    const grid = new THREE.GridHelper(this.gridSize || 6, 24, S.gridMajor, S.gridMinor);
    grid.position.y = -0.62;
    grid.material.transparent = true;
    grid.material.opacity = S.gridOpacity;
    grid.visible = visible;
    this.scene.add(grid);
    this.grid = grid;
  }

  /**
   * 切换主题（'dark' | 'light'）：只动**环境层** —— 台面、网格、曝光、灯光强度。
   * 仪器 / 弦 / 支架这些是"实物"，颜色一律不动。
   * 调用前 `applyTokens()` 已经把新色写进 `theme.scene`，这里直接读。
   */
  applyTheme() {
    const S = theme.scene;
    if (this.tableMat) this.tableMat.color.setHex(S.table);
    if (this.renderer) this.renderer.toneMappingExposure = S.exposure;
    if (this.hemi) this.hemi.intensity = S.hemi;
    if (this.keyLight) this.keyLight.intensity = S.key;
    if (this.rimLight) this.rimLight.intensity = S.rim;

    // 弦与标记：亮背景上"发光的亮线"会隐身，浅色下整体反过来（深线 + 关辉光）
    if (this.stringMat) {
      this.stringMat.color.setHex(S.stringColor);
      this.stringMat.emissive.setHex(S.stringEmissive);
      this.stringMat.emissiveIntensity = S.stringEmissiveI;
    }
    if (this.glowMesh) this.glowMesh.material.opacity = S.glowOpacity;
    if (this.nodeMat) {
      this.nodeMat.color.setHex(S.nodeColor);
      this.nodeMat.emissive.setHex(S.nodeEmissive);
    }
    if (this.antinodeMat) {
      this.antinodeMat.color.setHex(S.antiColor);
      this.antinodeMat.emissive.setHex(S.antiEmissive);
    }

    this._makeGrid();
  }

  // ------------------------------------------------------------ 支架与结构件
  _initStructures() {
    this.rig = new THREE.Group();
    this.scene.add(this.rig);

    const metal = new THREE.MeshStandardMaterial({
      color: 0x8e9aa6, roughness: 0.32, metalness: 0.9,
    });
    const darkMetal = new THREE.MeshStandardMaterial({
      color: 0x39444f, roughness: 0.45, metalness: 0.75,
    });
    const accent = new THREE.MeshStandardMaterial({
      color: 0x35d6ff, roughness: 0.3, metalness: 0.4,
      emissive: 0x0d5f7a, emissiveIntensity: 0.6,
    });

    // 两端固定支座
    this.posts = [];
    for (const side of [-1, 1]) {
      const post = new THREE.Group();

      const column = new THREE.Mesh(
        new THREE.CylinderGeometry(0.028, 0.035, 0.95, 24), metal
      );
      column.position.y = -0.145;
      column.castShadow = true;
      column.receiveShadow = true;
      post.add(column);

      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(0.085, 0.095, 0.035, 32), darkMetal
      );
      base.position.y = -0.6;
      base.castShadow = true;
      base.receiveShadow = true;
      post.add(base);

      // 弦夹头（青色发光，表示固定端）
      const clamp = new THREE.Mesh(
        new THREE.BoxGeometry(0.038, 0.07, 0.07), accent
      );
      clamp.position.y = 0.025;
      clamp.castShadow = true;
      post.add(clamp);

      post.userData.side = side;
      this.posts.push(post);
      this.rig.add(post);
    }

    // 张力调节旋钮（装饰 + 视觉提示）
    this.knob = new THREE.Mesh(
      new THREE.CylinderGeometry(0.038, 0.038, 0.05, 24), metal
    );
    this.knob.rotation.z = Math.PI / 2;
    this.knob.position.set(0, 0.025, 0);
    this.knob.visible = false;
    this.rig.add(this.knob);

    this._layoutStructures();
  }

  /** 根据当前弦长摆放支架 */
  _layoutStructures() {
    const half = this.params.L / 2;
    this.posts[0].position.x = -half;
    this.posts[1].position.x = half;
  }

  // ------------------------------------------------------------------ 弦本体
  _initString() {
    // 用 TubeGeometry 让弦有粗细与光泽
    this.stringGeo = new THREE.BufferGeometry();
    const positions = new Float32Array((SEGMENTS + 1) * 3);
    const normals = new Float32Array((SEGMENTS + 1) * 3);
    this.stringGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.stringGeo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));

    const indices = [];
    for (let i = 0; i < SEGMENTS; i++) {
      indices.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
    }
    this.stringGeo.setIndex(indices);

    const mat = new THREE.MeshStandardMaterial({
      color: theme.scene.stringColor,
      emissive: theme.scene.stringEmissive,
      emissiveIntensity: theme.scene.stringEmissiveI,
      roughness: 0.25,
      metalness: 0.85,
    });
    this.stringMat = mat;
    this.stringMesh = new THREE.Mesh(this.stringGeo, mat);
    this.stringMesh.castShadow = true;
    this.scene.add(this.stringMesh);

    // 弦的辉光（叠加的细发光管，增强可见度）
    const glowMat = new THREE.MeshBasicMaterial({
      color: 0x5fe4ff, transparent: true, opacity: theme.scene.glowOpacity,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.glowMesh = new THREE.Mesh(this.stringGeo.clone(), glowMat);
    this.glowMesh.scale.set(1, 1, 1);
    this.scene.add(this.glowMesh);

    // 平衡位置参考线
    const lineMat = new THREE.LineDashedMaterial({
      color: 0x3f6b80, dashSize: 0.02, gapSize: 0.016,
      transparent: true, opacity: 0.85,
    });
    const pts = [];
    for (let i = 0; i <= 200; i++) pts.push(new THREE.Vector3(-0.5 + i / 200, 0, 0));
    const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
    this.axisLine = new THREE.Line(lineGeo, lineMat);
    this.axisLine.computeLineDistances();
    this.scene.add(this.axisLine);
  }

  /** 更新弦几何：按驻波位移重算顶点 */
  updateStringGeometry() {
    const { L, n, phase } = this.params;
    const half = L / 2;
    const pos = this.stringGeo.attributes.position.array;
    const nor = this.stringGeo.attributes.normal.array;
    const radius = 0.0045;

    const partials = this.mode === 'single'
      ? [{ n, gain: 1 }]
      : this.partials;

    // 一阶导（用于法线），先采样位移
    const ys = new Float32Array(SEGMENTS + 1);
    for (let i = 0; i <= SEGMENTS; i++) {
      const u = i / SEGMENTS;
      let y = 0;
      for (const p of partials) {
        y += p.gain * Math.sin(p.n * Math.PI * u) * Math.cos(p.n * phase);
      }
      ys[i] = y;
    }

    const ampScale = this.params.amp * WAVE_GAIN * Math.max(L * 0.11, 0.03);

    for (let i = 0; i <= SEGMENTS; i++) {
      const u = i / SEGMENTS;
      const x = -half + u * L;
      const y = ys[i] * ampScale;

      // 切线方向 → 法线
      const i0 = Math.max(0, i - 1);
      const i1 = Math.min(SEGMENTS, i + 1);
      const du = (i1 - i0) / SEGMENTS;
      const dy = (ys[i1] - ys[i0]) * ampScale;
      const dx = du * L;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;

      const o = i * 3;
      pos[o] = x; pos[o + 1] = y; pos[o + 2] = 0;
      nor[o] = nx; nor[o + 1] = ny; nor[o + 2] = 0;
    }

    this.stringGeo.attributes.position.needsUpdate = true;
    this.stringGeo.attributes.normal.needsUpdate = true;
    this.stringGeo.computeBoundingSphere();

    // 辉光管跟随（半径略大，故直接复制位移并外扩法线）
    const gpos = this.glowMesh.geometry.attributes.position.array;
    const gnor = this.glowMesh.geometry.attributes.normal.array;
    const gr = radius * 3.2;
    for (let i = 0; i <= SEGMENTS; i++) {
      const o = i * 3;
      gpos[o] = pos[o] + nor[o] * gr;
      gpos[o + 1] = pos[o + 1] + nor[o + 1] * gr;
      gpos[o + 2] = pos[o + 2];
      gnor[o] = nor[o]; gnor[o + 1] = nor[o + 1]; gnor[o + 2] = 0;
    }
    this.glowMesh.geometry.attributes.position.needsUpdate = true;
    this.glowMesh.geometry.attributes.normal.needsUpdate = true;
    this.glowMesh.geometry.computeBoundingSphere();

    // 参考线跟随弦长
    const pts = [];
    for (let i = 0; i <= 200; i++) pts.push(new THREE.Vector3(-half + (i / 200) * L, 0, 0));
    this.axisLine.geometry.dispose();
    this.axisLine.geometry = new THREE.BufferGeometry().setFromPoints(pts);
    this.axisLine.computeLineDistances();
  }

  // -------------------------------------------------------- 波节 / 波腹标记
  _initMarkers() {
    this.markerGroup = new THREE.Group();
    this.scene.add(this.markerGroup);

    this.nodeMat = new THREE.MeshStandardMaterial({
      color: theme.scene.nodeColor, emissive: theme.scene.nodeEmissive,
      emissiveIntensity: 0.85, roughness: 0.35, metalness: 0.2,
    });
    this.antinodeMat = new THREE.MeshStandardMaterial({
      color: theme.scene.antiColor, emissive: theme.scene.antiEmissive,
      emissiveIntensity: 0.8, roughness: 0.35, metalness: 0.2,
      transparent: true, opacity: 0.75,
    });

    this.markers = [];
  }

  /** 重建波节波腹标记（数量随谐波次数变化） */
  rebuildMarkers(n) {
    for (const m of this.markers) {
      m.geometry.dispose();
      this.markerGroup.remove(m);
    }
    this.markers = [];

    const half = this.params.L / 2;
    const nodeGeo = new THREE.SphereGeometry(0.0125, 20, 16);
    const ringGeo = new THREE.TorusGeometry(0.0175, 0.0028, 10, 26);

    // 波节（含两端）
    this.nodeMeshes = [];
    for (let k = 0; k <= n; k++) {
      const u = k / n;
      const x = -half + u * this.params.L;
      const s = new THREE.Mesh(nodeGeo, this.nodeMat);
      s.position.set(x, 0, 0);
      s.castShadow = true;
      s.userData = { type: 'node', k, u };
      this.markerGroup.add(s);
      this.markers.push(s);
      this.nodeMeshes.push(s);

      const ring = new THREE.Mesh(ringGeo, this.nodeMat);
      ring.position.set(x, 0, 0);
      ring.rotation.y = Math.PI / 2;
      this.markerGroup.add(ring);
      this.markers.push(ring);
    }

    // 波腹（振动最大处），位置随振幅浮动
    this.antinodeMeshes = [];
    for (let k = 0; k < n; k++) {
      const u = (2 * k + 1) / (2 * n);
      const x = -half + u * this.params.L;
      const s = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.014, 0), this.antinodeMat
      );
      s.position.set(x, 0, 0);
      s.userData = { type: 'antinode', k, u };
      this.markerGroup.add(s);
      this.markers.push(s);
      this.antinodeMeshes.push(s);
    }
  }

  // ------------------------------------------------------------------- 标尺
  _initRulers() {
    this.ticksGroup = new THREE.Group();
    this.scene.add(this.ticksGroup);

    const tickMat = new THREE.LineBasicMaterial({
      color: 0x35d6ff, transparent: true, opacity: 0.55,
    });
    this.tickMat = tickMat;
    this.tickMaterialCache = tickMat;
  }

  /** 重建刻度尺（每 1/10 弦长为一个小刻度，每半弦长为大刻度） */
  rebuildRuler(L) {
    while (this.ticksGroup.children.length) {
      const c = this.ticksGroup.children.pop();
      c.geometry?.dispose();
      this.ticksGroup.remove(c);
    }
    const half = L / 2;
    const yBase = -0.55;
    const N = 20; // 20 等分
    for (let i = 0; i <= N; i++) {
      const x = -half + (i / N) * L;
      const major = i % 5 === 0;
      const len = major ? 0.075 : 0.04;
      const g = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(x, yBase, 0),
        new THREE.Vector3(x, yBase + len, 0),
      ]);
      const mat = major
        ? new THREE.LineBasicMaterial({ color: 0x7fe9ff, transparent: true, opacity: 0.85 })
        : this.tickMat;
      const line = new THREE.Line(g, mat);
      this.ticksGroup.add(line);
    }
    // 标尺主线
    const rail = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-half, yBase, 0),
      new THREE.Vector3(half, yBase, 0),
    ]);
    const railLine = new THREE.Line(rail, new THREE.LineBasicMaterial({
      color: 0x35d6ff, transparent: true, opacity: 0.9,
    }));
    this.ticksGroup.add(railLine);
  }

  // ------------------------------------------------------------------ 更新
  /** 主更新入口 */
  update(params) {
    const prevL = this.params.L;
    const prevN = this.params.n;
    Object.assign(this.params, params);

    if (this.params.L !== prevL) {
      this._layoutStructures();
      this.rebuildRuler(this.params.L);
      this.rebuildMarkers(this.params.n);
    } else if (this.params.n !== prevN) {
      this.rebuildMarkers(this.params.n);
    }
    this.updateStringGeometry();
  }

  setVisibility({ showNodes, showGrid, showLabels }) {
    if (showNodes !== undefined) this.markerGroup.visible = showNodes;
    if (showGrid !== undefined) {
      this.grid.visible = showGrid;
      this.table.visible = showGrid;
      this.ticksGroup.visible = true;
    }
    this.showLabels = showLabels ?? this.showLabels;
  }

  /** 相机预设视角 */
  setView(name) {
    const L = this.params.L;
    const d = Math.max(0.85, L * 1.35);
    const presets = {
      front: { pos: [0, 0.12, d], target: [0, 0.02, 0] },
      iso: { pos: [d * 0.62, d * 0.52, d * 0.92], target: [0, 0.04, 0] },
      top: { pos: [0, d * 1.1, 0.02], target: [0, 0, 0] },
      side: { pos: [d * 1.0, 0.18, 0.02], target: [0, 0.02, 0] },
    };
    const p = presets[name] ?? presets.iso;
    this._camTween = {
      from: this.camera.position.clone(),
      to: new THREE.Vector3(...p.pos),
      tFrom: this.controls.target.clone(),
      tTo: new THREE.Vector3(...p.target),
      t: 0,
    };
  }

  // ------------------------------------------------------------------ 循环
  animate = () => {
    if (this.disposed) return;
    this._raf = requestAnimationFrame(this.animate);

    // 相机补间
    if (this._camTween) {
      const c = this._camTween;
      c.t = Math.min(1, c.t + 0.055);
      const e = 1 - Math.pow(1 - c.t, 3);
      this.camera.position.lerpVectors(c.from, c.to, e);
      this.controls.target.lerpVectors(c.tFrom, c.tTo, e);
      if (c.t >= 1) this._camTween = null;
    }

    // 波腹标记浮动（直观显示振动幅度）
    if (this.antinodeMeshes && this.params.showVibration !== false) {
      const s = 1 + 0.35 * Math.abs(this.params.phase % (Math.PI * 2) / Math.PI - 1);
      for (const m of this.antinodeMeshes) {
        m.scale.setScalar(s);
        m.rotation.y += 0.012;
        m.rotation.x += 0.007;
      }
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  resize() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (w === 0 || h === 0) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  _bindEvents() {
    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this._raf);
    window.removeEventListener('resize', this._onResize);
    this.controls.dispose();
    this.renderer.dispose();
  }
}

export { WAVE_GAIN };
