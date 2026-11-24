/**
 * 分光计三维场景（three.js）
 * ════════════════════════════════════════════════════════════════
 * 坐标约定：
 *   · 中心竖直轴过原点，台面在 y = TBL；
 *   · 光轴在**水平面**内、高度 AXIS_Y，平行光管沿 −z 方向朝原点出射，
 *     望远镜在 +z 一侧朝原点观察；
 *   · 方位角 θ 从 +z 轴起、绕 y 轴逆时针（俯视）量，全部用「度」从外部传入。
 *
 * 仪器构成（都按真实分光计的样子搭）：
 *   三角底座 + 三个调平螺钉 → 中心立柱
 *   刻度盘（**外圈**，0.5° 一格）—— 与望远镜固连，随望远镜转
 *   游标盘（**内圈**，两段游标相隔 180°）—— 与载物台固连，随载物台转
 *   望远镜（支架立柱立在刻度盘上，跟着刻度盘一起转）
 *   平行光管（固定，狭缝套筒可伸缩调焦）
 *   载物台（可升降、可转动，三个调平螺钉）
 *   三棱镜 / 平面镜（实验 01 用双面平面镜，02/03 用三棱镜）
 *   钠光灯（暗室里的暖黄光源）
 *
 *   读数 = 望远镜方位 − 载物台方位（游标零线压在刻度盘的哪一格上）。
 */

import * as THREE from 'three';
import { theme } from '../ui/theme.js';
import { faceNormals, reflectAzimuth, normDeg } from '../core/spectro.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const TAU = Math.PI * 2;
const D2R = Math.PI / 180;

/* ── 竖直布局（世界单位，1 ≈ 10 cm 量级） ───────────────────── */
const TBL = -1.14;          // 台面
const BASE_H = 0.10;        // 底座厚
const BASE_Y = TBL + BASE_H;
const PLATE_Y = BASE_Y + 0.035;   // 刻度盘上表面
const TABLE_Y = PLATE_Y + 0.62;   // 载物台面（棱镜坐在上面）
const AXIS_Y = TABLE_Y + 0.13;    // 光轴高度（棱镜中部）

/* ── 水平尺寸 ───────────────────────────────────────────────── */
const R_PLATE = 0.94;       // 刻度盘（外圈）半径
// ★ 刻度盘只露"外面一圈"：内缘往里的部分被**游标盘**盖住。
//   与 2D 版 fenguangji.html 的比例一致（刻度 plate 237~300、游标 205~238）。
const SCALE_IN = R_PLATE * 0.76;  // 刻度环内缘 = 游标盘半径（0.7144）
const R_TABLE = 0.42;       // 载物台半径
const SCOPE_NEAR = 0.66;    // 望远镜物镜端距轴
const SCOPE_FAR = 1.52;     // 望远镜目镜端距轴
const COL_NEAR = 0.70;      // 平行光管出射端距轴
const COL_FAR = 1.46;       // 平行光管狭缝端距轴
const PRISM_SIDE = 0.40;    // 等边三棱镜边长
const PRISM_H = 0.26;
const PRISM_R = PRISM_SIDE / Math.sqrt(3);   // 外接圆半径 0.231
// ★ 棱镜沿"远离光源"方向的后移量：棱镜不再是台心对中，而是**顶角朝光源、往后挪**，
//   让顶角棱（平行光法的反射点）落在载物台中心附近。取 0.75R 时顶角离台心约 5.8 cm；
//   再往后挪顶角就贴上中心了，但自准直法的两条法线会正好擦着棱走（法线脚落到顶点上）。
const PRISM_BACK = 0.75 * PRISM_R;

// 发光件跟着主题走（浅色下压深、去加法混合）；金属与玻璃是**实物**，不换
const COL = () => theme.scene.colors;

/** 光束的混合方式必须**在创建时就按主题定**（这些材质每次更新都会重建） */
const beamBlend = () => (theme.name === 'light' ? THREE.NormalBlending : THREE.AdditiveBlending);
const beamAlpha = (a) => (theme.name === 'light' ? Math.min(1, a * 1.9) : a);

export class SpectroBench {
  constructor(canvas) {
    this.canvas = canvas;
    this.disposed = false;
    this.mode = 'adjust';
    this.paused = false;
    this.time = 0;
    // 平面镜换面动画：_faceSpinCurrent 缓动逼近 _faceSpinTarget（每换一次 +180°）
    this._faceSpinCurrent = 0;
    this._faceSpinTarget = 0;

    this.state = {
      scopeAz: 0,        // 望远镜方位 / °
      stageAz: 40,       // 载物台（棱镜）方位 / °
      scopeTilt: 0,      // 望远镜俯仰微调 / ′（视觉上 ±1.2°）
      stageTilt: 0,      // 载物台调平 / ′
      eyepiece: 0,       // 目镜位置（-1..1，视觉微移）
      focus: 0,          // 望远镜物镜调焦（视觉微移）
      collimator: 0,     // 平行光管狭缝套筒
      mirror: true,      // 平面镜（实验 01）
      prism: false,      // 三棱镜（实验 02/03）
      sodiumOn: true,
      greenOn: true,
      showBeam: true,
      deltaOut: 45,      // 出射谱线方位（相对直进方向）/ ° —— 只用于画光路
      reflectOn: false,  // 平行光法（反射法）：钠光照棱镜面反射，而非折射出射
      beamBright: 1,
    };

    this._initRenderer();
    this._initScene();
    this._buildBase();
    this._buildPlate();
    this._buildTable();
    this._buildTelescope();
    this._buildCollimator();
    this._buildMirror();
    this._buildPrism();
    this._buildLamp();
    this._buildBeams();
    this._applyMode();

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
    this.camera.position.set(2.9, 2.0, 3.7);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.9;
    this.controls.maxDistance = 12;
    this.controls.target.set(0, -0.62, 0);
    this.controls.update();

    this.hemi = new THREE.HemisphereLight(0xeaf4ff, 0x101a22, theme.scene.hemi);
    this.scene.add(this.hemi);

    const key = new THREE.DirectionalLight(0xffffff, theme.scene.key);
    key.position.set(3.4, 5.2, 3.6);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 20;
    const sc = key.shadow.camera;
    sc.left = -3.4; sc.right = 3.4; sc.top = 3.4; sc.bottom = -3.4;
    sc.updateProjectionMatrix();
    this.scene.add(key);
    this.keyLight = key;

    const rim = new THREE.DirectionalLight(0x35d6ff, theme.scene.rim);
    rim.position.set(-3.6, 2.0, -3.2);
    this.scene.add(rim);
    this.rimLight = rim;

    const fill = new THREE.PointLight(0x7aa6ff, 0.45, 14, 2);
    fill.position.set(0, -2.4, 3.2);
    this.scene.add(fill);

    // 钠光灯自己的暖光（暗室里它是最亮的东西）
    // ★ 灯窗现在在 (0, AXIS_Y, -COL_FAR-0.42)，点光要跟着灯窗走，光斑才落在仪器上
    this.naLight = new THREE.PointLight(COL().sodium, 1.5, 5.5, 2);
    this.naLight.position.set(0, AXIS_Y, -COL_FAR - 0.42);
    this.scene.add(this.naLight);

    this._makeGrid();

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(14, 14),
      new THREE.MeshStandardMaterial({ color: theme.scene.floor, roughness: 0.94, metalness: 0.04 })
    );
    this.floorMat = floor.material;
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = TBL - 0.002;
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

  /** 切换主题：环境层 + 发光件。仪器外壳 / 金属 / 玻璃不换 */
  applyTheme() {
    const S = theme.scene;
    const light = theme.name === 'light';

    if (this.floorMat) this.floorMat.color.setHex(S.floor);
    if (this.renderer) this.renderer.toneMappingExposure = S.exposure;
    if (this.hemi) this.hemi.intensity = S.hemi;
    if (this.keyLight) this.keyLight.intensity = S.key;
    if (this.rimLight) this.rimLight.intensity = S.rim;
    if (this.naLight) {
      this.naLight.color.setHex(S.colors.sodium);
      this.naLight.intensity = light ? 0.55 : 1.5;
    }
    this._makeGrid();

    // ★ 发光件的**颜色与混合方式**是建材质时定死的：切主题必须整段重建，
    //   否则浅色下还留着深色版的亮黄 + 加法混合 —— 白底上等于消失。
    this._rebuildGlow();

    // 兜底：其余所有加法混合材质按主题切换（颜色没法改，只能改混合与透明度）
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
    const c = cv.getContext('2d');
    draw(c, w, h);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }

  /** 刻度盘盘面：0.5° 一格、1° 加长、每 10° 标数字（俯视看是标准的圆形度盘） */
  _plateTexture() {
    return this._tex(1024, 1024, (c, W, H) => {
      const cx = W / 2, cy = H / 2;
      const R = W * 0.487;
      // 盘面
      const g = c.createRadialGradient(cx, cy, R * 0.1, cx, cy, R);
      g.addColorStop(0, '#1b2830');
      g.addColorStop(0.72, '#1a242b');
      g.addColorStop(1, '#0e161b');
      c.fillStyle = g;
      c.beginPath(); c.arc(cx, cy, R, 0, TAU); c.fill();
      // 外圈黄铜边
      c.strokeStyle = '#c9a227';
      c.lineWidth = 5;
      c.beginPath(); c.arc(cx, cy, R * 0.985, 0, TAU); c.stroke();
      // 刻线：0.5° 一格。★ 刻线一律**在盘的内缘对齐** —— 所有刻线的根都落在 r0 这个圆上
      //   （0.763R，紧贴游标盘外沿），10°/1°/0.5° 的尖端依次向外伸长
      //   （0.874 / 0.842 / 0.822R），数字压在全部刻线**外侧**（0.916R，紧挨盘缘）。
      //   ★ 这样刻度盘的刻线根与游标尺的刻线尖几乎贴在一起 —— 读游标时两把尺子是
      //     挨着比的，中间不该隔着一大圈空盘面。
      const r0 = R * 0.763;                       // 刻线共同根（贴游标盘外沿）
      for (let d = 0; d < 360; d += 0.5) {
        const a = (d - 90) * D2R;                 // 0° 在 +x 方向偏一下无所谓，读数由代码算
        const isInt = Math.abs(d - Math.round(d)) < 1e-6;
        const isTen = isInt && Math.round(d) % 10 === 0;
        const r1 = R * (isTen ? 0.874 : isInt ? 0.842 : 0.822);   // 尖端（朝外）
        c.strokeStyle = isTen ? 'rgba(232,244,252,0.95)' : isInt ? 'rgba(200,220,232,0.8)' : 'rgba(150,175,190,0.62)';
        c.lineWidth = isTen ? 3.2 : isInt ? 2.1 : 1.3;
        c.beginPath();
        c.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
        c.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
        c.stroke();
        if (isTen) {
          const rt = R * 0.916;
          c.save();
          c.translate(cx + Math.cos(a) * rt, cy + Math.sin(a) * rt);
          c.rotate(a + Math.PI / 2);
          c.fillStyle = 'rgba(226,240,250,0.92)';
          c.font = '600 26px ui-monospace, Menlo, monospace';
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          // ★ 盘面数字要跟**读数**对得上：贴图角 d 落到世界方位 180° − d（已实测），
          //   而游标零线读到的数是 望远镜方位 − 载物台方位。把标号整体挪 180°，
          //   游标零线压住的那一格就正好等于面板显示的读数（否则恒差 180°）。
          c.fillText(String((d + 180) % 360), 0, 0);
          c.restore();
        }
      }
      // 内圈装饰
      c.strokeStyle = 'rgba(160,185,200,0.16)';
      c.lineWidth = 2;
      for (const r of [0.55, 0.62]) {
        c.beginPath(); c.arc(cx, cy, R * r, 0, TAU); c.stroke();
      }
    });
  }

  /**
   * 游标贴图：**极坐标展开图** —— canvas 的 x 轴 = 扇区角度（u），y 轴 = 半径（v）。
   * 与 RingGeometry 上自定义的 UV 映射（u = 角度 / v = 半径）严格对应。
   *
   * ★ 方向已实测：UV 里 v=1 对应**内半径**，而 CanvasTexture 默认 flipY（v=1 ↔ canvas 顶边），
   *   所以 **canvas 顶边（y=0）= 游标内缘、底边 = 外缘**。
   *
   * ★ 与刻度盘**以边界对齐、面对面**：游标的刻线尖全部落在**外缘**（贴刻度盘内缘），
   *   刻度盘的刻线根全部落在**内缘**（贴游标盘外沿），两把尺子挨在一起才好读。
   *   数字都压在各自刻线的内侧。底色仍是银灰薄片 + 深色刻线。
   */
  _vernierTexture() {
    return this._tex(1024, 256, (c, W, H) => {
      // 游标薄片（钢灰，比黑盘亮一档 —— 太白会糊成一块"贴纸"）
      c.fillStyle = 'rgba(172,184,194,0.98)';
      c.fillRect(0, 0, W, H);
      // 内缘细线（收边；canvas 顶边 = 内缘）
      c.strokeStyle = 'rgba(30,42,52,0.35)';
      c.lineWidth = 4;
      c.beginPath(); c.moveTo(0, 4); c.lineTo(W, 4); c.stroke();
      // 外缘黄铜线（canvas 底边 = 外缘 = 紧贴刻度环）
      c.strokeStyle = 'rgba(196,152,40,0.95)';
      c.lineWidth = 6;
      c.beginPath(); c.moveTo(0, H - 4); c.lineTo(W, H - 4); c.stroke();

      // 30 条刻线：零线（k=0）在 u=0 端。★ 刻线一律**在游标片外缘对齐** —— 所有刻线的
      //   尖端都落在 y=Y_TIP 这条线上（紧贴刻度盘内缘），10°/1° 的根依次往里缩。
      //   数字压在刻线内侧。线宽要够粗：三维里这道扇形只有几十像素宽，
      //   细线会被 mipmap 平均成一整片灰白，远看像贴了块胶布。
      const Y_TIP = H - 12;                     // 刻线尖端（外缘侧）
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.font = '600 32px ui-monospace, Menlo, monospace';
      for (let k = 0; k <= 30; k++) {
        const x = 30 + (k * (W - 60)) / 30;
        const long = k % 10 === 0;
        c.strokeStyle = long ? 'rgba(8,16,22,0.96)' : 'rgba(22,34,42,0.85)';
        c.lineWidth = long ? 7 : 4;
        c.beginPath();
        c.moveTo(x, Y_TIP - (long ? 118 : 72));
        c.lineTo(x, Y_TIP);
        c.stroke();
        if (long) {
          c.fillStyle = 'rgba(10,20,28,0.92)';
          c.fillText(String(k), x, 100);
        }
      }
    });
  }

  // ═══════════════════════════════════════════ 仪器各部件
  _buildBase() {
    const S = COL();
    const ironMat = new THREE.MeshStandardMaterial({ color: S.castIron, roughness: 0.82, metalness: 0.3 });
    this.ironMat = ironMat;

    // 三角底座（三段圆弧拼一个圆盘 + 三个脚）
    const base = new THREE.Mesh(new THREE.CylinderGeometry(1.06, 1.10, BASE_H, 64), ironMat);
    base.position.y = TBL + BASE_H / 2;
    base.castShadow = true;
    base.receiveShadow = true;
    this.scene.add(base);

    // 底座上的一圈装饰槽
    const groove = new THREE.Mesh(
      new THREE.TorusGeometry(0.86, 0.012, 8, 72),
      new THREE.MeshStandardMaterial({ color: S.metalDark, roughness: 0.45, metalness: 0.8 })
    );
    groove.rotation.x = Math.PI / 2;
    groove.position.y = TBL + BASE_H + 0.002;
    this.scene.add(groove);

    // 三个调平螺钉（脚）
    const footMat = new THREE.MeshStandardMaterial({ color: S.metal, roughness: 0.3, metalness: 0.95 });
    for (let i = 0; i < 3; i++) {
      const a = (i * TAU) / 3 + Math.PI / 6;
      const x = Math.cos(a) * 0.86;
      const z = Math.sin(a) * 0.86;
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.048, 0.09, 18), footMat);
      foot.position.set(x, TBL - 0.02, z);
      this.scene.add(foot);
      const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.012, 24), footMat);
      knob.position.set(x, TBL + 0.075, z);
      this.scene.add(knob);
    }

    // 中心立柱
    // ★ 立柱整个躲在载物台底下，主光被挡光、只吃半球光的半边 → 用铸铁色会渲染成
    //   一团纯黑，远看像载物台下面杵着一个黑方块。这里单独给亮一档的石墨灰。
    const colMat = new THREE.MeshStandardMaterial({ color: 0x525c66, roughness: 0.72, metalness: 0.28 });
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.66, 40), colMat);
    col.position.y = BASE_Y + 0.33;
    col.castShadow = true;
    this.scene.add(col);

    // 立柱上的锁紧螺钉
    const lockMat = new THREE.MeshStandardMaterial({ color: S.metal, roughness: 0.28, metalness: 0.92 });
    const lock = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.16, 16), lockMat);
    lock.rotation.z = Math.PI / 2;
    lock.position.set(0.20, BASE_Y + 0.42, 0);
    this.scene.add(lock);
    const lockKnob = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.062, 0.03, 20), lockMat);
    lockKnob.rotation.z = Math.PI / 2;
    lockKnob.position.set(0.29, BASE_Y + 0.42, 0);
    this.scene.add(lockKnob);
  }

  /**
   * 度盘：**刻度盘（外圈）+ 游标盘（内圈）**，像真实分光计那样分层。
   *   · 刻度盘：0.5° 一刻、每 10° 标数字，**随望远镜转**；
   *   · 游标盘：内圈一块黑盘 + 两段相隔 180° 的游标尺，**随载物台转**；
   *   · 读数 = 望远镜方位 − 载物台方位（游标零线压在刻度盘的哪一格上）。
   * 与 2D 版 fenguangji.html 的构造完全一致。
   */
  _buildPlate() {
    const S = COL();
    // 刻度盘：圆盘 + 极性贴图（外圈刻线 + 数字）
    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(R_PLATE, 96),
      new THREE.MeshStandardMaterial({ map: this._plateTexture(), roughness: 0.62, metalness: 0.22 })
    );
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = PLATE_Y;
    disc.receiveShadow = true;
    // ★ 度盘跟望远镜臂是一体的：真实分光计里刻度盘随望远镜一起转动，
    //   游标盘随载物台转。所以 disc 先不挂到 scene，等 _buildTelescope
    //   建好 scopeArm 后再挂进去（构造顺序里 _buildPlate 先于 _buildTelescope）。
    this.plateDisc = disc;

    // 盘缘（黄铜圈，给一点厚度感）
    const rim = new THREE.Mesh(
      new THREE.CylinderGeometry(R_PLATE + 0.012, R_PLATE + 0.012, 0.03, 96, 1, true),
      new THREE.MeshStandardMaterial({
        color: S.brass, roughness: 0.34, metalness: 0.9, side: THREE.DoubleSide,
      })
    );
    rim.position.y = PLATE_Y - 0.014;
    this.scene.add(rim);

    // 度盘下方的一圈支撑
    const skirt = new THREE.Mesh(
      new THREE.CylinderGeometry(R_PLATE * 0.98, R_PLATE * 0.9, 0.06, 96, 1, true),
      new THREE.MeshStandardMaterial({ color: S.castIron, roughness: 0.8, metalness: 0.3, side: THREE.DoubleSide })
    );
    skirt.position.y = PLATE_Y - 0.045;
    this.scene.add(skirt);

    this._buildVernierDisc();
  }

  /**
   * 游标盘（内圈）：一块压在刻度盘里面的钢灰盘 + 两段游标尺。
   * 整组绕中心轴转，角度由 update() 里的 stageAz 驱动（与载物台同步）。
   */
  _buildVernierDisc() {
    const VERN_R = SCALE_IN - 0.002;          // 半径略小于刻度环内缘，边界才干净
    this.vernierDisc = new THREE.Group();
    this.scene.add(this.vernierDisc);

    const plate = new THREE.Mesh(
      new THREE.CylinderGeometry(VERN_R, VERN_R, 0.014, 96),
      // 比刻度盘的近黑亮一档的**钢灰**：一眼能看出"里面这块是另一个盘"，
      // 两段银色游标尺压在它外缘才不像贴在黑布上的胶布。
      new THREE.MeshStandardMaterial({ color: 0x5a656e, roughness: 0.48, metalness: 0.55 })
    );
    // 底面不能与刻度盘共面（会闪面），抬高 3 mm
    plate.position.y = PLATE_Y + 0.010;
    plate.receiveShadow = true;
    this.vernierDisc.add(plate);

    // ── 两段游标尺：外缘几乎顶到刻度盘内缘；数字在内、刻线尖朝外
    const vt = this._vernierTexture();
    this.vernierPlates = [];
    const vOuter = VERN_R - 0.002;             // 外缘贴住游标盘边（离刻度盘只有几毫米）
    const vInner = vOuter - 0.095;
    const VSPAN = 16 * D2R;                    // 游标扇区跨度（30 格铺 14.5°，两端各留一点）
    // ★ 几何角 t（RingGeometry 从局部 +x 量起）与世界方位 a 的关系：
    //   mesh 转 rotation.x = +π/2 后局部 (x,y,0) → 世界 (x,0,y)，即 t = 90° − a。
    //   游标零线（u=0 端）要在方位 a=0 → t = 90° → thetaStart = π/2。
    const VSTART = Math.PI / 2;
    for (const side of [0, Math.PI]) {
      const g = new THREE.Group();
      g.rotation.y = side;
      const seg = 40;
      const ringGeo = new THREE.RingGeometry(vInner, vOuter, seg, 1, VSTART, VSPAN);
      // UV：u = 扇区内角度（0..1，与展开贴图对应），v = 半径（0 内 / 1 外）
      const pos = ringGeo.attributes.position;
      const uv = ringGeo.attributes.uv;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), y = pos.getY(i);
        const ang = Math.atan2(y, x);          // 局部 XY 面内角度
        const rad = Math.hypot(x, y);
        uv.setXY(i, (ang - VSTART) / VSPAN, 1 - (rad - vInner) / (vOuter - vInner));
      }
      uv.needsUpdate = true;
      const arcMat = new THREE.MeshBasicMaterial({
        map: this._cloneTex(vt), transparent: true, depthWrite: false,
        side: THREE.DoubleSide, alphaTest: 0.05,
      });
      const arc = new THREE.Mesh(ringGeo, arcMat);
      arc.rotation.x = Math.PI / 2;            // 平放（局部 +y → 世界 +z）
      arc.position.y = PLATE_Y + 0.0175;       // 压在游标盘上表面
      g.add(arc);
      this.vernierDisc.add(g);
      this.vernierPlates.push(arc);
    }
  }

  _buildTable() {
    const S = COL();
    // 载物台（圆盘 + 中心套）
    // ★ 台面是**发黑铸铁**，不能给高金属度：metalness 0.8 以上的大平面会把
    //   青色边缘光整片反射回来，在暗场里看着像一块亮青色塑料板。
    const plate = new THREE.Mesh(
      new THREE.CylinderGeometry(R_TABLE, R_TABLE, 0.035, 56),
      new THREE.MeshStandardMaterial({ color: 0x3b444d, roughness: 0.58, metalness: 0.30 })
    );
    plate.position.y = TABLE_Y - 0.018;
    plate.rotation.order = 'YXZ';
    plate.castShadow = true;
    plate.receiveShadow = true;
    this.scene.add(plate);
    this.plateTable = plate;

    // 三个调平螺钉（120° 均布）。
    // ★ 真实分光计的调平螺钉在**载物台下面**：螺杆从台面下沿往下伸，末端带滚花
    //   旋钮，向上顶或向下松来改变台面的倾斜。之前的写法把螺钉画在台面**上方**，
    //   像三个立在台面的小柱，方向反了。
    const screwMat = new THREE.MeshStandardMaterial({ color: S.metal, roughness: 0.26, metalness: 0.95 });
    this.tableScrews = [];
    for (let i = 0; i < 3; i++) {
      const a = (i * TAU) / 3 + Math.PI / 2;
      const r = R_TABLE * 0.74;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      // 螺杆：从台面下沿（TABLE_Y - 0.035）向下伸
      const screw = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.11, 14), screwMat);
      screw.position.set(x, TABLE_Y - 0.035 - 0.055, z);
      this.scene.add(screw);
      // 滚花旋钮：螺杆最下端
      const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.022, 18), screwMat);
      knob.position.set(x, TABLE_Y - 0.035 - 0.11 - 0.011, z);
      this.scene.add(knob);
      this.tableScrews.push(screw, knob);
    }

    // ★ 台面中心套不再做成一坨凸起的圆柱：棱镜现在要**顶角棱落在台心附近**，
    //   凸台（φ200 × 60）会正好顶在棱镜底面上，看起来像棱镜陷进一截铁墩里。
    //   改成一块与台面齐平的薄圆盘，只用来遮台面与中心轴的接缝。
    const hub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.115, 0.115, 0.006, 40),
      // ★ 别给高金属度：φ230 的抛光面正对顶光时会反出一大片暖色高光，
      //   透过玻璃棱镜看就像"台心点了一盏灯"。发黑铸铁、低金属度即可。
      new THREE.MeshStandardMaterial({ color: S.metalDark, roughness: 0.68, metalness: 0.25 })
    );
    hub.position.y = TABLE_Y - 0.0035;
    this.scene.add(hub);
  }

  _buildTelescope() {
    const S = COL();
    // 望远镜臂（绕中心轴转）：一个水平支臂 + 管身
    this.scopeArm = new THREE.Group();
    this.scene.add(this.scopeArm);

    // ★ 度盘跟望远镜臂一体联动：把 _buildPlate 建好的 disc 挂进来，
    //   这样望远镜转动时度盘刻度跟着转，游标（固定在底座上）不动。
    if (this.plateDisc) this.scopeArm.add(this.plateDisc);

    const chrome = new THREE.MeshStandardMaterial({ color: S.metal, roughness: 0.24, metalness: 0.95 });
    const darkMetal = new THREE.MeshStandardMaterial({ color: S.metalDark, roughness: 0.4, metalness: 0.8 });
    this.chromeMat = chrome;

    const midR = (SCOPE_NEAR + SCOPE_FAR) / 2;
    const tubeLen = SCOPE_FAR - SCOPE_NEAR;

    // ★ 支架从**刻度盘**上立起来，而不是搭在载物台上：
    //   立柱脚踩在刻度盘外圈（r = R_POST），立柱升到支臂高度，再由水平支臂托住镜筒。
    //   刻度盘随望远镜转 → 立柱与支臂同属 scopeArm，三者一起转，学生一眼能看出
    //   "望远镜是刻度盘带着转的"。（旧写法支臂从中心伸出，正好横穿载物台。）
    const R_POST = 0.88;
    const ARM_Y = AXIS_Y - 0.10;
    const postH = (ARM_Y + 0.035) - (PLATE_Y + 0.014);

    // 立柱脚（圆盘，压在刻度盘上）
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.088, 0.020, 28), darkMetal);
    foot.position.set(0, PLATE_Y + 0.020, R_POST);
    foot.castShadow = true;
    this.scopeArm.add(foot);

    // 立柱
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.082, postH, 0.072), darkMetal);
    post.position.set(0, PLATE_Y + 0.014 + postH / 2, R_POST);
    post.castShadow = true;
    this.scopeArm.add(post);

    // 水平支臂：从立柱伸到镜筒（不再穿过载物台）
    const armLen = SCOPE_FAR - R_POST;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.070, armLen), darkMetal);
    arm.position.set(0, ARM_Y, R_POST + armLen / 2);
    arm.castShadow = true;
    this.scopeArm.add(arm);

    // 支臂末端的套箍（抱管）
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.13, 28), darkMetal);
    collar.rotation.x = Math.PI / 2;
    collar.position.set(0, AXIS_Y, SCOPE_FAR - 0.26);
    this.scopeArm.add(collar);

    // ★ 俯仰转轴：**整支镜筒（物镜 + 镜筒 + 目镜 + 手轮）绕抱箍处的水平轴一起转**。
    //   原来是"物镜不动、镜筒和目镜上下平移"—— 那不是俯仰，是镜筒在套筒里伸缩，
    //   学生一眼就看出不对（物镜明明该跟着抬头低头）。
    //   真实结构：镜筒被抱箍夹住，俯仰螺钉抬的是一整根管子，抱箍本身不动。
    const PIVOT_Z = SCOPE_FAR - 0.26;
    this.scopePivotZ = PIVOT_Z;
    const body = new THREE.Group();
    body.position.set(0, AXIS_Y, PIVOT_Z);
    body.rotation.order = 'YXZ';
    this.scopeArm.add(body);
    this.scopeBody = body;
    const Z = (z) => z - PIVOT_Z;      // 子件一律按"相对转轴"的局部 z 摆

    // 主镜筒
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.082, tubeLen, 40, 1, true), chrome);
    tube.rotation.x = Math.PI / 2;
    tube.position.set(0, 0, Z(midR));
    tube.castShadow = true;
    body.add(tube);
    this.scopeTube = tube;

    // 物镜端（朝中心）
    const objRing = new THREE.Mesh(new THREE.CylinderGeometry(0.092, 0.086, 0.055, 36), darkMetal);
    objRing.rotation.x = Math.PI / 2;
    objRing.position.set(0, 0, Z(SCOPE_NEAR + 0.028));
    body.add(objRing);
    // 物镜玻璃
    const objGlass = new THREE.Mesh(
      new THREE.CircleGeometry(0.074, 32),
      new THREE.MeshPhysicalMaterial({
        color: S.glass, roughness: 0.04, metalness: 0.0, transparent: true, opacity: 0.5,
        transmission: 0.0, side: THREE.DoubleSide,
      })
    );
    objGlass.position.set(0, 0, Z(SCOPE_NEAR + 0.002));
    body.add(objGlass);
    this.objGlass = objGlass;

    // 目镜（末端，可小幅伸缩 = 目镜调焦）
    const eyeGroup = new THREE.Group();
    eyeGroup.position.set(0, 0, Z(SCOPE_FAR - 0.06));
    body.add(eyeGroup);
    this.eyeGroup = eyeGroup;
    this._eyeZ0 = Z(SCOPE_FAR - 0.06);

    const eyeTube = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.068, 0.15, 32), darkMetal);
    eyeTube.rotation.x = Math.PI / 2;
    eyeTube.position.z = 0.06;
    eyeGroup.add(eyeTube);

    const eyeCup = new THREE.Mesh(new THREE.CylinderGeometry(0.074, 0.064, 0.05, 32), chrome);
    eyeCup.rotation.x = Math.PI / 2;
    eyeCup.position.z = 0.145;
    eyeGroup.add(eyeCup);

    // 目镜端面（黑，透出一点视场的暗）
    const eyeFace = new THREE.Mesh(
      new THREE.CircleGeometry(0.055, 28),
      new THREE.MeshBasicMaterial({ color: 0x05080a })
    );
    eyeFace.position.z = 0.171;
    eyeGroup.add(eyeFace);

    // 调焦手轮（管侧的小圆柱）
    for (const s of [-1, 1]) {
      const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.018, 20), chrome);
      knob.rotation.z = Math.PI / 2;
      knob.position.set(s * 0.092, 0, Z(midR - 0.05));
      body.add(knob);
    }
    // ★ 这里原来有一个"自准直照明小灯"（目镜上方一颗发光球）。
    //   真实分光计确实有这盏灯，但摆在这个尺度上只是一颗悬空的绿光球，
    //   学生只会觉得"这是什么？" —— 按用户要求整组删除。
    //   自准直照明在界面里由「自准直小灯」开关 + 视场里的绿十字像体现。
  }

  _buildCollimator() {
    const S = COL();
    const chrome = new THREE.MeshStandardMaterial({ color: S.metal, roughness: 0.26, metalness: 0.93 });
    const darkMetal = new THREE.MeshStandardMaterial({ color: S.metalDark, roughness: 0.42, metalness: 0.78 });

    const g = new THREE.Group();
    this.scene.add(g);
    this.collimator = g;

    const midR = -(COL_NEAR + COL_FAR) / 2;
    const len = COL_FAR - COL_NEAR;

    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.078, 0.078, len, 40, 1, true), chrome);
    tube.rotation.x = Math.PI / 2;
    tube.position.set(0, AXIS_Y, midR);
    tube.castShadow = true;
    g.add(tube);

    // 出射端
    const outRing = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.082, 0.05, 36), darkMetal);
    outRing.rotation.x = Math.PI / 2;
    outRing.position.set(0, AXIS_Y, -COL_NEAR - 0.024);
    g.add(outRing);

    // 狭缝端（套筒，可伸缩调焦）—— 里面一条竖直的亮缝
    const sleeveGroup = new THREE.Group();
    sleeveGroup.position.set(0, AXIS_Y, -COL_FAR + 0.02);
    g.add(sleeveGroup);
    this.slitSleeve = sleeveGroup;

    const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.09, 0.20, 32), darkMetal);
    sleeve.rotation.x = Math.PI / 2;
    sleeveGroup.add(sleeve);

    // 狭缝片（竖直细缝，用一条发光细片表示）
    const slitGlow = new THREE.Mesh(
      new THREE.PlaneGeometry(0.006, 0.10),
      new THREE.MeshBasicMaterial({
        color: COL().sodium, transparent: true, opacity: 0.95,
        blending: beamBlend(), side: THREE.DoubleSide, depthWrite: false,
      })
    );
    slitGlow.position.set(0, 0, -0.101);
    sleeveGroup.add(slitGlow);
    this.slitGlow = slitGlow;

    // 狭缝宽度调节手轮
    const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.016, 18), chrome);
    knob.rotation.z = Math.PI / 2;
    knob.position.set(0.10, 0.0, 0.0);
    sleeveGroup.add(knob);

    // 平行光管的支柱（从底座升上来）
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.062, 0.86, 24), darkMetal);
    post.position.set(0, TBL + 0.43, -1.28);
    post.castShadow = true;
    g.add(post);
    const clamp = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.10, 0.13), darkMetal);
    clamp.position.set(0, AXIS_Y - 0.11, -1.28);
    g.add(clamp);
  }

  _buildMirror() {
    // 平面双面镜（实验 01 调望远镜用）：一块竖直薄板 + 底座
    const S = COL();
    const g = new THREE.Group();
    g.position.y = TABLE_Y + 0.005;
    g.rotation.order = 'YXZ';        // 先方位、后俯仰（见 update 里的说明）
    this.scene.add(g);
    this.mirrorGroup = g;

    // ★ 平面镜不是"白卡片"：镜面 = 高金属度 + 低粗糙度的深蓝灰玻璃，
    //   高金属度在没有环境贴图时只会反射灯光的高光，反而最像镜子。
    //   之前 color 0xdce9f2 + clearcoat 1，渲染出来是一块乳白磨砂板。
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x7f97a6, roughness: 0.05, metalness: 0.88,
      transparent: true, opacity: 0.92, side: THREE.DoubleSide,
      clearcoat: 0.4, clearcoatRoughness: 0.04,
    });
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.26, 0.014), glassMat);
    plate.position.y = 0.15;
    plate.castShadow = true;
    g.add(plate);

    // ★ 双面平面镜的 A / B 面标识：镜面正反两面各贴一个字母标签，
    //   换面（转 180°）时标签跟着转，学生一眼能看出当前对着的是哪一面。
    const makeLabel = (letter) => this._tex(128, 128, (c, W, H) => {
      c.clearRect(0, 0, W, H);
      c.fillStyle = 'rgba(255,209,102,0.95)';
      c.font = '700 82px ui-monospace, Menlo, monospace';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(letter, W / 2, H / 2 + 4);
    });
    const labelMatA = new THREE.MeshBasicMaterial({
      map: makeLabel('A'), transparent: true, depthWrite: false, side: THREE.DoubleSide,
    });
    const labelMatB = new THREE.MeshBasicMaterial({
      map: makeLabel('B'), transparent: true, depthWrite: false, side: THREE.DoubleSide,
    });
    const labelA = new THREE.Mesh(new THREE.PlaneGeometry(0.11, 0.11), labelMatA);
    labelA.position.set(0, 0.15, 0.008);        // +z 面（初始朝望远镜）
    g.add(labelA);
    const labelB = new THREE.Mesh(new THREE.PlaneGeometry(0.11, 0.11), labelMatB);
    labelB.position.set(0, 0.15, -0.008);       // −z 面
    labelB.rotation.y = Math.PI;                // 让字母在背面读起来是正的
    g.add(labelB);
    this.mirrorLabelA = labelA;
    this.mirrorLabelB = labelB;

    const frameMat = new THREE.MeshStandardMaterial({ color: S.metalDark, roughness: 0.45, metalness: 0.75 });
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.33, 0.03, 0.05), frameMat);
    frame.position.y = 0.012;
    g.add(frame);

    // 镜面上的一道高光（让"平面"看得出来）
    const sheen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.06, 0.24),
      new THREE.MeshBasicMaterial({
        color: 0xeaf6ff, transparent: true, opacity: 0.16,
        blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false,
      })
    );
    sheen.position.set(-0.09, 0.15, 0.009);
    g.add(sheen);
  }

  _buildPrism() {
    // 等边三棱镜：三棱柱（CylinderGeometry 的 3 段）
    const S = COL();
    const g = new THREE.Group();
    g.position.y = TABLE_Y + 0.005;
    g.rotation.order = 'YXZ';
    this.scene.add(g);
    this.prismGroup = g;

    // 内层组：承担"远离光源"的平移（顶角局部方位 +60°，故往反方向挪）。
    //   ★ 只有**平行光法**才挪：自准直法本来就该把棱镜放在台心（两个面法线的脚都落在面上）。
    //   实际位移在 update() 里按 state.reflectOn 设。
    const body = new THREE.Group();
    g.add(body);
    this.prismBody = body;

    const R = PRISM_R;                       // 外接圆半径
    const geo = new THREE.CylinderGeometry(R, R, PRISM_H, 3, 1, false);
    // ★ 让"顶角 A 的棱"初始朝 +z（方位 0），与 faceNormals 的角平分线约定对齐：
    //   顶角棱方位 = stageAz + 60°，stageAz=120 时顶角正对光源（−z）。
    //   CylinderGeometry 三段的侧棱默认在 0°/120°/240°（相对 x 轴），
    //   需先转 30° 让一根棱对准 +z，再整体 −? 见下：rotateY(π/6) 使侧棱落到
    //   +30°/+150°/+270°，而 faceNormals 里顶角 = stageAz+60°，故再补 30°。
    geo.rotateY(Math.PI / 3);
    // ★ 玻璃棱镜别开 DoubleSide：前后两个面各画一遍 + clearcoat 1，
    //   叠加后整块变成不透明的白板，看着像磨砂塑料。
    const mat = new THREE.MeshPhysicalMaterial({
      color: S.glass, roughness: 0.02, metalness: 0.0,
      transparent: true, opacity: 0.30,
      clearcoat: 0.6, clearcoatRoughness: 0.03,
      side: THREE.FrontSide,
      ior: 1.52,
      reflectivity: 0.26,
    });
    const p = new THREE.Mesh(geo, mat);
    p.position.y = PRISM_H / 2;
    p.castShadow = true;
    body.add(p);
    this.prismMesh = p;

    // 棱边（让透明体有清晰的轮廓）
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(geo),
      new THREE.LineBasicMaterial({ color: 0xbfe0f0, transparent: true, opacity: 0.5 })
    );
    edges.position.y = PRISM_H / 2;
    body.add(edges);

    // ★ 三个角直观标注 A / B / C（挂在棱镜组里，跟着载物台一起转）。
    //   方位与 faceNormals 的约定严格对齐：顶角棱 = stageAz + 60°、
    //   AB 面法线 = stageAz、AC 面法线 = stageAz + 120°；
    //   面 AB 的两端在 stageAz ± 60° ⇒ 顶角 A 在 +60°，底角 B 在 −60°（= 300°）、
    //   底角 C 在 +180°。所以 stageAz = 120° 时 A 正好朝光源（−z，方位 180°）。
    this.prismLabels = [];
    const LAB_R = R * 1.32;                  // 完全落在顶点外侧，不压棱
    const LAB_Y = PRISM_H + 0.115;           // 浮在顶面上方，与光路文字错开层次
    for (const [txt, azDeg, h] of [['A', 60, 0.090], ['C', 180, 0.078], ['B', 300, 0.078]]) {
      const az = azDeg * Math.PI / 180;
      const sp = this._letterSprite(txt, 0xffc247, h);
      sp.position.set(Math.sin(az) * LAB_R, LAB_Y, Math.cos(az) * LAB_R);
      sp.renderOrder = 6;
      body.add(sp);
      this.prismLabels.push(sp);
    }
  }

  _buildLamp() {
    const S = COL();
    const g = new THREE.Group();
    // 钠光灯放在平行光管狭缝端的正后方，灯窗中心对准光轴高度 AXIS_Y。
    // ★ 真实光路：钠光灯 → 狭缝 → 平行光管 → 出射平行光。灯窗必须与狭缝同高、
    //   同轴，否则平行光管收到的光弱、谱线暗。
    const LAMP_Z = -COL_FAR - 0.42;          // 狭缝端再往后一点
    g.position.set(0, 0, LAMP_Z);
    this.scene.add(g);
    this.lampGroup = g;

    // 灯窗中心的世界高度 = AXIS_Y，灯壳/底座相对它布局
    const WIN_Y = AXIS_Y;
    const shellMat = new THREE.MeshStandardMaterial({ color: S.castIron, roughness: 0.6, metalness: 0.42 });
    const shell = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.46, 0.30), shellMat);
    shell.position.y = WIN_Y;
    shell.castShadow = true;
    g.add(shell);

    // 遮光罩（斜顶）
    const hood = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.06, 0.34), shellMat);
    hood.position.y = WIN_Y + 0.25;
    g.add(hood);

    // 出光窗（朝 +z 对着平行光管狭缝），中心对准 WIN_Y
    const win = new THREE.Mesh(
      new THREE.PlaneGeometry(0.20, 0.24),
      new THREE.MeshBasicMaterial({
        color: COL().sodiumCore, transparent: true, opacity: 0.92,
        blending: beamBlend(), side: THREE.DoubleSide, depthWrite: false,
      })
    );
    win.position.set(0, WIN_Y, 0.152);
    g.add(win);
    this.lampWindow = win;

    // 窗口的辉光（一个面向 z 的半透明片，加法混合时像"灯很亮"）
    //   半径只比灯窗略大一圈 —— 画到 0.30 时是灯窗的 3 倍，看着像聚光灯的开口
    const halo = new THREE.Mesh(
      new THREE.CircleGeometry(0.22, 32),
      new THREE.MeshBasicMaterial({
        color: COL().sodium, transparent: true, opacity: 0.15,
        blending: beamBlend(), depthWrite: false,
      })
    );
    halo.position.set(0, WIN_Y, 0.158);
    g.add(halo);
    this.lampHalo = halo;

    // 灯座 + 立柱（从台面升到灯壳底部）
    const stem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.028, 0.034, WIN_Y - TBL - 0.23, 16), shellMat);
    stem.position.y = TBL + (WIN_Y - TBL - 0.23) / 2;
    g.add(stem);
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.15, 0.026, 28), shellMat);
    foot.position.y = TBL + 0.013;
    g.add(foot);

    // 提手
    const handle = new THREE.Mesh(
      new THREE.TorusGeometry(0.09, 0.012, 8, 24, Math.PI),
      new THREE.MeshStandardMaterial({ color: S.metalDark, roughness: 0.4, metalness: 0.8 })
    );
    handle.rotation.y = Math.PI / 2;
    handle.position.set(0, WIN_Y + 0.29, 0);
    g.add(handle);
  }

  _buildBeams() {
    const S = COL();
    // 光路容器：每次状态更新都重建（混合方式在创建处按主题定）
    this.beamGroup = new THREE.Group();
    this.scene.add(this.beamGroup);
    this._beamSpecs = [];
    // 光路文字标注（sprite）也归到光路组，跟着一起重建
    this._labelSprites = [];
  }

  /** 造一个文字标注 sprite（始终面向相机），用于光路说明 */
  _textSprite(text, colorHex, size = 0.16) {
    const cv = document.createElement('canvas');
    cv.width = 512; cv.height = 96;
    const c = cv.getContext('2d');
    c.clearRect(0, 0, 512, 96);
    c.font = '700 44px ui-sans-serif, system-ui, "Microsoft YaHei", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    // 深色底 + 描边，保证浅色/深色主题下都清晰
    c.lineWidth = 8; c.strokeStyle = 'rgba(6,12,18,0.9)';
    c.strokeText(text, 256, 48);
    c.fillStyle = '#' + new THREE.Color(colorHex).getHexString();
    c.fillText(text, 256, 48);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({
      map: tex, transparent: true, depthWrite: false, depthTest: false,
    });
    const sp = new THREE.Sprite(mat);
    sp.scale.set(size * 5.3, size, 1);
    sp.userData.__additive = false;
    return sp;
  }

  /** 单个字母的角标 sprite（正方形画布、字母占满），用于三棱镜的 A/B/C 顶点标注 */
  _letterSprite(text, colorHex, height = 0.10) {
    const cv = document.createElement('canvas');
    cv.width = 128; cv.height = 128;
    const c = cv.getContext('2d');
    c.clearRect(0, 0, 128, 128);
    c.font = '700 92px ui-sans-serif, system-ui, "Microsoft YaHei", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    // 深色描边 + 亮色字：深色/浅色主题下都能看清（实物标记不跟主题）
    c.lineWidth = 11; c.strokeStyle = 'rgba(6,12,18,0.92)';
    c.strokeText(text, 64, 68);
    c.fillStyle = '#' + new THREE.Color(colorHex).getHexString();
    c.fillText(text, 64, 68);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({
      map: tex, transparent: true, depthWrite: false, depthTest: false,
    });
    const sp = new THREE.Sprite(mat);
    sp.scale.set(height, height, 1);
    sp.userData.__additive = false;
    return sp;
  }

  _clearLabels() {
    for (const sp of this._labelSprites) {
      if (sp.parent) sp.parent.remove(sp);
      sp.material?.map?.dispose();
      sp.material?.dispose();
    }
    this._labelSprites = [];
  }

  _clearBeams() {
    for (const m of [...this.beamGroup.children]) {
      this.beamGroup.remove(m);
      m.geometry?.dispose();
      m.material?.dispose();
    }
    this._beamSpecs = [];
    this._clearLabels();
  }

  /** 一段横向光柱：从 (r1,az1) 到 (r2,az2)，高度 y */
  _addBeam(p1, p2, radius, color, opacity) {
    const dir = new THREE.Vector3().subVectors(p2, p1);
    const len = dir.length();
    if (!(len > 1e-4)) return;
    const geo = new THREE.CylinderGeometry(radius, radius, len, 8, 1, true);
    const mat = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: beamAlpha(opacity),
      blending: beamBlend(), depthWrite: false, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(p1).add(p2).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    this.beamGroup.add(mesh);
    this._beamSpecs.push(mesh);
  }

  /** 细虚线：给"反射法线方向"这类**指示线**用（不是光柱，别画成实心圆柱） */
  _addDashed(p1, p2, color, opacity = 0.85) {
    const geo = new THREE.BufferGeometry().setFromPoints([p1, p2]);
    const mat = new THREE.LineDashedMaterial({
      color, transparent: true, opacity, depthWrite: false,
      dashSize: 0.026, gapSize: 0.020,
    });
    const line = new THREE.Line(geo, mat);
    line.computeLineDistances();
    this.beamGroup.add(line);
    this._beamSpecs.push(line);
    return line;
  }

  _rebuildGlow() {
    const S = COL();
    if (this.slitGlow) this.slitGlow.material.color.setHex(S.sodium);
    if (this.lampWindow) this.lampWindow.material.color.setHex(S.sodiumCore);
    if (this.lampHalo) this.lampHalo.material.color.setHex(S.sodium);
    // 光路整段重建（颜色 + 混合都在创建处定）
    this._rebuildBeams();
  }

  _rebuildBeams() {
    if (!this.beamGroup) return;
    this._clearBeams();
    if (!this.state.showBeam) return;

    const S = COL();
    const Y = AXIS_Y;
    const az = this.state.scopeAz * D2R;
    const stage = this.state.stageAz * D2R;

    const P = (r, a) => new THREE.Vector3(Math.sin(a) * r, Y, Math.cos(a) * r);

    if (this.mode === 'adjust') {
      // 自准直：小灯照亮叉丝 → 物镜 → 平面镜 → 原路返回
      if (this.state.greenOn && this.state.mirror) {
        // ★ 光束要跟着**镜筒一起俯仰**：起点取物镜的真实世界位置，
        //   方向取镜筒轴线，否则望远镜抬头、光柱还横在光轴上（两张皮）。
        this.scopeBody?.updateWorldMatrix(true, false);
        if (this.scopeBody) {
          const o = new THREE.Vector3(0, 0, SCOPE_NEAR + 0.002 - this.scopePivotZ);
          this.scopeBody.localToWorld(o);
          const dir = new THREE.Vector3(0, 0, -1).transformDirection(this.scopeBody.matrixWorld);
          this._addBeam(o, o.clone().addScaledVector(dir, 0.50), 0.022, S.greenLed, 0.42);
        } else {
          this._addBeam(P(SCOPE_NEAR, az), P(0.16, az), 0.022, S.greenLed, 0.42);
        }
      }
      // 平行光管出射的钠光：照在镜面上（调焦用）
      if (this.state.sodiumOn) {
        this._addBeam(P(-COL_NEAR, 0), P(-0.14, 0), 0.020, S.sodium, 0.30);
      }
      return;
    }

    // ── 02 测顶角
    const [nAzi, nBzi] = faceNormals(this.state.stageAz);

    if (this.state.reflectOn && this.state.sodiumOn) {
      // ★ 平行光法：平行光从**平行光管沿 +z** 射到棱镜，分别被 AB、AC 两个面反射。
      //   反射点必须落在**两个面上**（原来是从棱镜中心一个点往两边发散，
      //   看起来像"光在棱镜里分叉"）。入射方向固定 (0,0,1)，
      //   反射方向 = d − 2(d·n)n，n 是该面的外法线 —— 与 reflectAzimuth 同一套约定。
      const Rv = PRISM_R;
      // ★ 棱镜已经不是台心对中：顶角局部方位 +60°、整体往后挪 PRISM_BACK，
      //   所以每个顶点都要加上这个平移（世界方位 = stageAz + 60° + 180°）。
      const shAz = (this.state.stageAz + 240) * D2R;
      const shift = new THREE.Vector3(Math.sin(shAz) * PRISM_BACK, 0, Math.cos(shAz) * PRISM_BACK);
      const vert = (deg) => new THREE.Vector3(
        Math.sin(deg * D2R) * Rv, Y, Math.cos(deg * D2R) * Rv,
      ).add(shift);
      const vA = vert(this.state.stageAz + 60);        // 顶角 A
      const vB = vert(this.state.stageAz - 60);        // 底角 B
      const vC = vert(this.state.stageAz + 180);       // 底角 C
      const d = new THREE.Vector3(0, 0, 1);            // 入射光方向

      // ★ 落点取在**顶角棱**上：平行光正对顶角时，光束打在棱上，两个面各自反射一束。
      //   落点若取在面中间，两束光就会从棱往里 3 cm 处冒出来，看着像"在玻璃里分叉"。
      const faces = [
        { n: nAzi, p: vA.clone() },                    // AB 面上的落点 = 顶角棱
        { n: nBzi, p: vA.clone() },                    // AC 面上的落点
      ];

      // 入射光柱：从平行光管出射端射到棱镜**最靠光源的那个顶点**（顶角正对光时就是顶角）
      const zFront = Math.min(vA.z, vB.z, vC.z);
      this._addBeam(new THREE.Vector3(0, Y, -COL_NEAR), new THREE.Vector3(0, Y, zFront),
        0.028, S.sodium, 0.5);

      for (const f of faces) {
        const n = new THREE.Vector3(Math.sin(f.n * D2R), 0, Math.cos(f.n * D2R));
        const cosI = d.dot(n);
        if (cosI > -0.08) continue;                    // 这一面背对着光，没有反射
        const r = d.clone().sub(n.clone().multiplyScalar(2 * cosI)).normalize();
        this._addBeam(f.p, f.p.clone().addScaledVector(r, 1.45), 0.019, S.sodium, 0.55);
      }
    } else if (this.state.greenOn && this.state.prism) {
      // ★ 自准直法：这里画的是**两次自准直的法线方向**（望远镜应转到这两条线上），
      //   不是光柱 —— 用细虚线，学生一眼能区分"光"和"指示线"。
      // 面到**台心**的距离：面平面过棱镜中心、相距 R/2；
      // ★ 自准直法棱镜在台心 → 就是 R/2；平行光法后移时才少 0.5·PRISM_BACK。
      const back = this.state.reflectOn ? PRISM_BACK : 0;
      const faceR = PRISM_R / 2 - 0.5 * back;
      for (const na of [nAzi, nBzi]) {
        const nA = na * D2R;
        this._addDashed(P(faceR, nA), P(SCOPE_NEAR + 0.06, nA), S.greenLed, 0.9);
        const lab = this._textSprite('反射法线方向', S.greenLed, 0.052);
        lab.position.copy(P(0.42, nA));
        lab.position.y = AXIS_Y + 0.13;
        this.beamGroup.add(lab);
        this._labelSprites.push(lab);
      }
    }
  }

  // ═══════════════════════════════════════════ 状态
  setMode(mode) {
    this.mode = mode;
    this._applyMode();
    this._rebuildBeams();
  }

  /** 平面镜换面：绕竖直轴转 180°，带动画过渡（学生能看出 A/B 面换了） */
  rotateMirrorFace() {
    this._faceSpinTarget += Math.PI;
  }

  _applyMode() {
    const isAdjust = this.mode === 'adjust';
    if (this.mirrorGroup) this.mirrorGroup.visible = isAdjust && this.state.mirror;
    if (this.prismGroup) this.prismGroup.visible = !isAdjust && this.state.prism;
  }

  update(s) {
    Object.assign(this.state, s);

    const az = this.state.scopeAz * D2R;
    const stage = this.state.stageAz * D2R;

    // 望远镜臂绕竖轴转（方位）；镜筒相对抱箍绕水平轴俯仰
    if (this.scopeArm) {
      this.scopeArm.rotation.y = az;
      this.scopeArm.rotation.x = 0;
    }
    const tiltRad = (this.state.scopeTilt || 0) * (1 / 60) * D2R * 26;
    if (this.scopeBody) {
      // 负号：正值 = 视线往下压（物镜端下沉、目镜端抬起），与视场里绿十字下沉同向
      this.scopeBody.rotation.x = -tiltRad;
    }

    // 载物台转动 + 载物台倾斜
    if (this.plateTable) this.plateTable.rotation.y = stage;
    // ★ 游标盘与载物台联动：转到哪儿，内圈的游标零线就跟到哪儿
    if (this.vernierDisc) this.vernierDisc.rotation.y = stage;
    // ★ 调平螺钉抬的是台面的一侧 → 台面上的镜/棱镜**前后俯仰**（绕局部 x 轴）。
    //   原来写 rotation.z（绕 z 轴）= 绕镜面法线打滚，看着是"左右歪"，方向错了。
    //   欧拉序改 'YXZ'，保证先转方位（y）再绕转过去以后的水平轴俯仰（x）。
    const st = (this.state.stageTilt || 0) * (1 / 60) * D2R * 22;
    if (this.prismGroup) {
      this.prismGroup.rotation.y = stage;
      this.prismGroup.rotation.x = st;
      this.prismGroup.rotation.z = 0;
    }
    if (this.prismBody) {
      const back = this.state.reflectOn ? PRISM_BACK : 0;
      this.prismBody.position.set(
        -Math.sin(Math.PI / 3) * back, 0, -Math.cos(Math.PI / 3) * back,
      );
    }
    if (this.mirrorGroup) {
      this.mirrorGroup.rotation.y = stage + this._faceSpinCurrent;
      this.mirrorGroup.rotation.x = st;
      this.mirrorGroup.rotation.z = 0;
    }
    if (this.plateTable) this.plateTable.rotation.x = st * 0.6;   // 台面本身也跟着倾一点
    if (this.tableScrews) {
      // 调平螺钉跟着载物台转（在台面下方）
      const a0 = Math.PI / 2;
      for (let i = 0; i < 3; i++) {
        const a = (i * TAU) / 3 + a0 + stage;
        const r = R_TABLE * 0.74;
        const sc = this.tableScrews[i * 2];
        const kn = this.tableScrews[i * 2 + 1];
        if (sc) sc.position.set(Math.cos(a) * r, TABLE_Y - 0.035 - 0.055, Math.sin(a) * r);
        if (kn) kn.position.set(Math.cos(a) * r, TABLE_Y - 0.035 - 0.11 - 0.011, Math.sin(a) * r);
      }
    }

    // 目镜伸缩（目镜调焦）与镜筒长度微调 —— y 不再单独动，俯仰由 scopeBody 整组承担
    if (this.eyeGroup) {
      this.eyeGroup.position.z = this._eyeZ0 + (this.state.eyepiece || 0) * 0.022;
    }
    if (this.scopeTube) {
      // ★ 圆柱的轴向是**局部 Y**（已绕 X 转 90° 变成世界 Z），缩 Z 只会把管壁变粗
      this.scopeTube.scale.y = 1 + (this.state.focus || 0) * 0.03;
    }
    if (this.slitSleeve) {
      this.slitSleeve.position.z = (-COL_FAR + 0.02) + (this.state.collimator || 0) * 0.02;
    }

    // 开关件
    if (this.lampWindow) this.lampWindow.visible = this.state.sodiumOn;
    if (this.lampHalo) this.lampHalo.visible = this.state.sodiumOn;
    if (this.slitGlow) this.slitGlow.visible = this.state.sodiumOn;
    if (this.mirrorGroup) this.mirrorGroup.visible = this.mode === 'adjust' && this.state.mirror;
    if (this.prismGroup) this.prismGroup.visible = this.mode !== 'adjust' && this.state.prism;

    this._rebuildBeams();
  }

  // ═══════════════════════════════════════════ 视角
  setView(name) {
    const az = (this.state.scopeAz || 0) * D2R;
    const eye = new THREE.Vector3(Math.sin(az), 0, Math.cos(az));
    const right = new THREE.Vector3(Math.cos(az), 0, -Math.sin(az));

    const set = (pos, target, dist) => {
      this.camera.position.copy(pos);
      this.controls.target.copy(target);
      this.controls.minDistance = 0.5;
      this.controls.maxDistance = Math.max(8, dist * 2);
      this.controls.update();
    };

    if (name === 'top') {
      set(new THREE.Vector3(0.02, 3.1, 0.06), new THREE.Vector3(0, -0.7, 0), 4);
    } else if (name === 'scope') {
      // 站在目镜后面：顺着望远镜看过去
      const p = eye.clone().multiplyScalar(2.15);
      p.y = AXIS_Y + 0.42;
      set(p, new THREE.Vector3(0, AXIS_Y - 0.05, 0), 3);
    } else if (name === 'prism') {
      // 棱镜特写：从斜上方看载物台
      const p = eye.clone().multiplyScalar(0.95).add(right.clone().multiplyScalar(0.62));
      p.y = 0.42;
      set(p, new THREE.Vector3(0, TABLE_Y + 0.10, 0), 1.6);
    } else if (name === 'dial') {
      // 度盘特写：低角度看刻度与游标
      const p = eye.clone().multiplyScalar(1.30).add(right.clone().multiplyScalar(0.55));
      p.y = -0.10;
      set(p, new THREE.Vector3(eye.x * 0.62, PLATE_Y + 0.02, eye.z * 0.62), 1.8);
    } else {
      // iso：侧向 3/4 视角。
      // ★ 视线与望远镜轴的夹角要**够大**（这里约 65°），镜筒才会侧着展开；
      //   贴着轴线看（eye 分量比 right 大）时镜筒顺着视线前伸，会又长又粗地
      //   压住刻度盘，画面重心也会被拽到左下角。
      const p = eye.clone().multiplyScalar(1.58).add(right.clone().multiplyScalar(3.42));
      p.y = 2.02;
      set(p, new THREE.Vector3(0, -0.70, 0), 4.2);
    }
    this.currentView = name;
  }

  resize() {
    const w = this.canvas.clientWidth || 900;
    const h = this.canvas.clientHeight || 620;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  animate() {
    const tick = () => {
      if (this.disposed) return;
      this._raf = requestAnimationFrame(tick);
      if (!this.paused) this.time += 0.016;
      // 平面镜换面的旋转缓动：指数逼近目标角
      if (!this.paused) {
        const diff = this._faceSpinTarget - this._faceSpinCurrent;
        if (Math.abs(diff) > 1e-4) {
          this._faceSpinCurrent += diff * 0.16;
          if (this.mirrorGroup) {
            this.mirrorGroup.rotation.y =
              (this.state.stageAz || 0) * D2R + this._faceSpinCurrent;
          }
        }
      }
      // 钠光灯的轻微呼吸（真实钠灯有镇流器的闪烁）
      if (this.state.sodiumOn && this.lampHalo) {
        const f = 0.94 + 0.06 * Math.sin(this.time * 6.1) + 0.02 * Math.sin(this.time * 17.3);
        this.lampHalo.material.opacity = theme.name === 'light' ? 0.16 : 0.22 * f;
      }
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    };
    this._raf = requestAnimationFrame(tick);
  }

  /** 克隆 CanvasTexture：克隆出来的对象要显式标脏，否则不重绘 */
  _cloneTex(t) {
    const c = t.clone();
    c.needsUpdate = true;
    return c;
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this._raf);
    this.controls.dispose();
    this.renderer.dispose();
  }
}
