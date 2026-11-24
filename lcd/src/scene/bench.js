/**
 * 液晶电光效应实验仪 —— 3D 场景（three.js）
 * ════════════════════════════════════════════════════════════════
 * 坐标：光沿 +x 传播，y 向上，z 朝观察者。台面顶面 y = 0。
 *
 * 装置（教材「液晶光开关电光特性综合实验仪」）：
 *   · 箱体 (0, 0.085, 0)，0.56 × 0.17 × 0.28 —— 电源与测量电路
 *   · 箱体顶面短导轨：左端发射器 → 中间转盘（插液晶板）→ 右端接收器
 *   · 前面板：电压 / 透过率两个数码窗 + 电压旋钮 + 模式拨钮 + 校准按钮
 *   · 右前方独立点阵盒：4 行 × 6 列液晶像素（实验 04）
 *
 * ★ 实物（箱体、铝件、玻璃）不跟主题；台面/地面/网格跟。
 * ★ 光束材质在**创建时**按主题定混合方式；浅色用 NormalBlending + 提亮，
 *   并标 `material.userData.__soft`，否则 applyTheme 的 ×1.7 会把它做成实心塑料棒。
 */
import * as THREE from 'three';
import { theme } from '../ui/theme.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { INSTR, clamp, fmt } from '../core/lcd.js';

const BOX = { w: 0.56, h: 0.17, d: 0.28 };
const AXIS_Y = 0.255;
const BOX_TOP = BOX.h;
const SRC_X = -0.30;
const CELL_X = 0.0;
const DET_X = 0.26;
const DISC_R = 0.078;
const LC_W = 0.070;
const LC_H = 0.075;
const PED_H = 0.0400;         // 转台凸台高度：把刻度盘和转台一起抬起来
const PIX = 0.0055;           // 板面点阵：单格 5.5 mm
const PIX_GAP = 0.0010;

const beamBlend = () => (theme.name === 'light' ? THREE.NormalBlending : THREE.AdditiveBlending);
const beamAlpha = (a) => (theme.name === 'light' ? Math.min(1, a * 1.7) : a);

export class LCDBench {
  constructor(canvas) {
    this.canvas = canvas;
    this.disposed = false;
    this.time = 0;
    this.state = {
      V: 0, turn: 0, vertical: false, inserted: true, polarity: 'front',
      T: 100, lampOn: true, showBeam: true, showGrid: true,
      matrix: Array.from({ length: INSTR.rows }, () => Array.from({ length: INSTR.cols }, () => false)),
      scanRow: -1, matrixOn: false, imageMode: false,
    };

    this._initRenderer();
    this._initScene();
    this._buildTable();
    this._buildBox();
    this._buildPanel();
    this._buildRail();
    this._buildSource();
    this._buildDial();
    this._buildStage();
    this._buildDetector();
    this._buildBeams();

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
    this.renderer.toneMappingExposure = 1.04;
  }

  _initScene() {
    const w = this.canvas.clientWidth || 900;
    const h = this.canvas.clientHeight || 620;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, w / h, 0.02, 60);
    this.camera.position.set(0.78, 0.62, 0.92);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.32;
    this.controls.maxDistance = 3.2;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.target.set(0, 0.13, 0);
    this.controls.update();

    this.hemi = new THREE.HemisphereLight(0xeaf4ff, 0x101a22, theme.scene.hemi);
    this.scene.add(this.hemi);

    const key = new THREE.DirectionalLight(0xffffff, theme.scene.key);
    key.position.set(1.6, 2.4, 1.9);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 0.2;
    key.shadow.camera.far = 8;
    const sc = key.shadow.camera;
    sc.left = -1.2; sc.right = 1.2; sc.top = 1.2; sc.bottom = -1.2;
    sc.updateProjectionMatrix();
    this.scene.add(key);
    this.keyLight = key;

    const rim = new THREE.DirectionalLight(0x35d6ff, theme.scene.rim);
    rim.position.set(-2.0, 1.2, -1.6);
    this.scene.add(rim);
    this.rimLight = rim;

    const fill = new THREE.PointLight(0x7aa6ff, 0.45, 6, 2);
    fill.position.set(0, -1.4, 1.6);
    this.scene.add(fill);

    this._makeGrid();
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(8, 8),
      new THREE.MeshStandardMaterial({ color: theme.scene.floor, roughness: 0.95, metalness: 0.03 })
    );
    this.floorMat = floor.material;
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.032;
    floor.receiveShadow = true;
    this.scene.add(floor);
  }

  _makeGrid() {
    const S = theme.scene;
    const visible = this.grid ? this.grid.visible : true;
    if (this.grid) { this.scene.remove(this.grid); this.grid.geometry.dispose(); this.grid.material.dispose(); }
    // ★ GridHelper 把颜色烘进顶点色，改材质无效 → 换主题只能重建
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
    if (this.tableMat) this.tableMat.color.set(S.table);   // ★ 台面也是"跟主题"的，别只改地面
    this._makeGrid();
    this.grid.visible = this.state.showGrid;
    for (const b of [this.beam1, this.beam2, this.glowPlate]) {
      if (!b) continue;
      b.material.blending = beamBlend();
      if (b.material.userData.__soft) continue;
      b.material.opacity = Math.min(1, b.material.opacity * (theme.name === 'light' ? 1.7 : 1 / 1.7));
    }
    this._paintPanel();
    this._paintMatrix();
  }

  // ═══════════════════════════════════════════ 材质小工具
  _metal(color = 0x39434c, rough = 0.55) {
    return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.72 });
  }

  _plastic(color = 0x232c33, rough = 0.72) {
    return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.18 });
  }

  /** 箱体 + 描边（描边作为箱体的子节点，位置才不会漂） */
  _roundedBox(w, h, d, mat, edgeColor = 0x0e1418) {
    const g = new THREE.Group();
    const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    box.castShadow = true;
    box.receiveShadow = true;
    g.add(box);
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(w, h, d)),
      new THREE.LineBasicMaterial({ color: edgeColor, transparent: true, opacity: 0.55 })
    );
    g.add(edges);
    return g;
  }

  _cyl(r, len, mat, axis = 'x', seg = 28) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, seg), mat);
    if (axis === 'x') m.rotation.z = Math.PI / 2;
    else if (axis === 'z') m.rotation.x = Math.PI / 2;
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  }

  // ═══════════════════════════════════════════ 台面
  _buildTable() {
    const top = new THREE.Mesh(
      new THREE.BoxGeometry(0.94, 0.03, 0.64),
      new THREE.MeshStandardMaterial({ color: theme.scene.table, roughness: 0.88, metalness: 0.06 })
    );
    this.tableMat = top.material;
    top.position.y = -0.015;
    top.receiveShadow = true;
    this.scene.add(top);

    const legMat = this._metal(0x222a30, 0.7);
    for (const sx of [-0.42, 0.42]) {
      for (const sz of [-0.27, 0.27]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.30, 0.03), legMat);
        leg.position.set(sx, -0.18, sz);
        leg.castShadow = true;
        this.scene.add(leg);
      }
    }
  }

  // ═══════════════════════════════════════════ 箱体
  _buildBox() {
    const g = this._roundedBox(BOX.w, BOX.h, BOX.d, this._plastic(0x28323a));
    g.position.set(0, BOX.h / 2, 0);
    this.scene.add(g);
    this.box = g;

    const face = new THREE.Mesh(
      new THREE.BoxGeometry(BOX.w - 0.03, BOX.h - 0.03, 0.006),
      this._plastic(0x1b242b, 0.6)
    );
    face.position.set(0, BOX.h / 2, BOX.d / 2 + 0.002);
    this.scene.add(face);

    const lineMat = new THREE.LineBasicMaterial({ color: 0x3a4a55, transparent: true, opacity: 0.6 });
    for (const x of [-0.135, 0.055, 0.165]) {
      const geo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(x, 0.018, BOX.d / 2 + 0.006),
        new THREE.Vector3(x, BOX.h - 0.018, BOX.d / 2 + 0.006),
      ]);
      this.scene.add(new THREE.Line(geo, lineMat));
    }
  }

  // ═══════════════════════════════════════════ 前面板
  _buildPanel() {
    const zf = BOX.d / 2 + 0.007;

    this.vDisp = this._makeDisplay(-0.175, 0.115, 0.085, 0.032, '#7ef0c8');
    this.tDisp = this._makeDisplay(-0.045, 0.115, 0.085, 0.032, '#7ec8f0');
    for (const d of [this.vDisp, this.tDisp]) {
      // ★ 显示面必须比窗框前表面再外 0.8 mm：原来正好落在框的前表面上，
      //   两个面共面 → 深度缓冲打架，数字逐帧闪（关 mipmap 也没用）。
      d.mesh.position.z = zf - 0.002 + 0.0028;
      this.scene.add(d.mesh);
    }
    for (const x of [-0.175, -0.045]) {
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.092, 0.039, 0.004), this._plastic(0x0d1317, 0.9));
      frame.position.set(x, 0.115, zf - 0.004);
      this.scene.add(frame);
    }

    // 电压旋钮（本体 + 刻线放进 Group 整组转，避免圆柱已 rotation.x 时再写 rotation.z）
    const knob = new THREE.Group();
    knob.position.set(-0.175, 0.055, zf + 0.006);
    knob.add(this._cyl(0.026, 0.020, this._metal(0x515d68, 0.42), 'z', 32));
    const cap = this._cyl(0.021, 0.004, this._plastic(0x1a2128, 0.5), 'z', 32);
    cap.position.z = 0.011;
    knob.add(cap);
    const mark = new THREE.Mesh(new THREE.BoxGeometry(0.0035, 0.017, 0.0016), new THREE.MeshBasicMaterial({ color: 0xffd166 }));
    mark.position.set(0, 0.011, 0.0135);
    knob.add(mark);
    this.knob = knob;
    this.scene.add(knob);

    // 模式拨钮
    const sw = new THREE.Group();
    sw.position.set(0.118, 0.115, zf + 0.004);
    sw.add(new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.032, 0.008), this._plastic(0x151d23, 0.85)));
    const lever = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.020, 0.010), this._metal(0x8895a0, 0.4));
    lever.position.set(-0.010, 0, 0.008);
    sw.add(lever);
    this.swLever = lever;
    this.scene.add(sw);

    // 校准按钮
    const btn = this._cyl(0.010, 0.009, this._metal(0x6b7883, 0.5), 'z', 20);
    btn.position.set(0.118, 0.062, zf + 0.004);
    this.scene.add(btn);

    this._label('电压 V', -0.175, 0.150, zf + 0.004, 0.007);
    this._label('透过率 %', -0.045, 0.150, zf + 0.004, 0.007);
    this._label('模式', 0.118, 0.150, zf + 0.004, 0.007);
    this._label('校准', 0.118, 0.036, zf + 0.004, 0.007);

    this._paintPanel();
  }

  _makeDisplay(x, y, w, h, color) {
    const cvs = document.createElement('canvas');
    cvs.width = 512; cvs.height = 192;
    const tex = new THREE.CanvasTexture(cvs);
    tex.colorSpace = THREE.SRGBColorSpace;
    // ★ 数码窗在屏幕上只有 ~60 px 宽，纹理缩采样时 mipmap 会在相邻帧之间跳级
    //    → 数字看起来"频闪"。关掉 mipmap、用线性过滤，纹素稳定下来。
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({
        map: tex, transparent: true,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      })
    );
    mesh.position.set(x, y, 0);
    return { mesh, cvs, tex, color };
  }

  _drawDisplay(d, big) {
    const ctx = d.cvs.getContext('2d');
    const w = d.cvs.width, h = d.cvs.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#08110f';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(90,120,130,0.35)';
    ctx.lineWidth = 7;
    ctx.strokeRect(4, 4, w - 8, h - 8);
    ctx.fillStyle = d.color;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    ctx.font = `600 ${Math.round(h * 0.58)}px ui-monospace, Consolas, monospace`;
    ctx.fillText(big, w - 26, h * 0.52);
    d.tex.needsUpdate = true;
  }

  _paintPanel() {
    if (!this.vDisp) return;
    this._drawDisplay(this.vDisp, fmt(this.state.V, 2));
    this._drawDisplay(this.tDisp, fmt(this.state.T, 1));
    if (this.knob) {
      this.knob.rotation.z = (-135 + (clamp(this.state.V, 0, INSTR.Vmax) / INSTR.Vmax) * 270) * Math.PI / 180;
    }
    if (this.swLever) this.swLever.position.x = this.state.imageMode ? 0.010 : -0.010;
  }

  /** 丝印标签：`capH` 是**字高**（米），内部换算成 sprite 世界尺寸 */
  _label(text, x, y, z, capH = 0.008) {
    const cvs = document.createElement('canvas');
    const ctx0 = cvs.getContext('2d');
    const font = '500 28px ui-system, "Microsoft YaHei", sans-serif';
    ctx0.font = font;
    const tw = Math.ceil(ctx0.measureText(text).width) + 16;
    cvs.width = tw; cvs.height = 40;
    const ctx = cvs.getContext('2d');
    ctx.font = font;
    ctx.fillStyle = 'rgba(196,214,224,0.92)';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 8, 21);
    const tex = new THREE.CanvasTexture(cvs);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
    const canvasH = capH * (40 / 28);       // canvas 40 px、字高 28 px
    sp.scale.set(canvasH * (tw / 40), canvasH, 1);
    sp.position.set(x, y, z);
    this.scene.add(sp);
    return sp;
  }

  // ═══════════════════════════════════════════ 导轨 / 光源 / 转盘 / 接收器
  _buildRail() {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.60, 0.012, 0.045), this._metal(0x334049, 0.5));
    rail.position.set(0, BOX_TOP + 0.006, 0);
    rail.castShadow = true;
    this.scene.add(rail);

    // 导轨上不印刻度：刻度只属于转台下面的刻度盘（两根立柱之间不该出现标尺）

    const postMat = this._metal(0x2b343c, 0.6);
    const post = (x, r = 0.008) => {
      const h = AXIS_Y - (BOX_TOP + 0.012) - 0.012;
      const p = this._cyl(r, h + 0.02, postMat, 'y', 18);
      p.position.set(x, BOX_TOP + 0.012 + (h + 0.02) / 2, 0);
      this.scene.add(p);
    };
    post(SRC_X);
    post(DET_X);        // 转台由凸台支撑，不需要立柱
  }

  _buildSource() {
    const g = new THREE.Group();
    g.position.set(SRC_X, AXIS_Y, 0);

    const body = this._cyl(0.016, 0.095, this._metal(0x3c464f, 0.45), 'x', 28);
    body.position.x = -0.012;
    g.add(body);
    for (let i = 0; i < 4; i++) {
      const ring = this._cyl(0.0185, 0.004, this._metal(0x2b343b, 0.6), 'x', 24);
      ring.position.x = -0.042 + i * 0.011;
      g.add(ring);
    }
    const nose = this._cyl(0.0105, 0.020, this._plastic(0x141a1f, 0.7), 'x', 24);
    nose.position.x = 0.044;
    g.add(nose);
    const lens = new THREE.Mesh(
      new THREE.CircleGeometry(0.0072, 24),
      new THREE.MeshBasicMaterial({ color: 0x9ef7d0, transparent: true, opacity: 0.85 })
    );
    lens.rotation.y = Math.PI / 2;
    lens.position.x = 0.0545;
    g.add(lens);
    this.srcLens = lens;

    this.scene.add(g);
  }

  /**
   * 主机表面的刻度圆盘（液晶板正下方）。
   * 0° 朝观察者（+z），±15…±90° 向两侧；转盘下方的黄色指针与转盘同步转，
   * 于是"视角特性"里设多少度，指针就指到盘上多少度。
   * ★ 盘面用 CanvasTexture 画（刻度 + 数字一次画完），比摆几十个 sprite 省得多。
   */
  _buildDial() {
    const R = 0.134;   // 转台 0.092，盘多露 4 cm 环带，数字才看得清
    const S = 1536;
    const cvs = document.createElement('canvas');
    cvs.width = S; cvs.height = S;
    const ctx = cvs.getContext('2d');
    const c = S / 2;
    const rOut = S * 0.49;

    ctx.fillStyle = 'rgba(19, 28, 34, 0.97)';
    ctx.beginPath(); ctx.arc(c, c, rOut, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(150, 180, 195, 0.5)';
    ctx.lineWidth = 6;
    ctx.stroke();

    for (let a = -90; a <= 90; a += 5) {
      const t = Math.PI + (a * Math.PI) / 180;          // 0° 朝 -x（光源方向），±90 两侧对称
      const big = a % 15 === 0;
      // ★ 刻线、数字都留在**转台外**（转台半径 0.092 / 刻度盘 0.118）：
      //   数字放在 0.94R，刻线 0.80–0.88R，否则被转台整个压住。
      const r1 = rOut * (big ? 0.70 : 0.79);
      const r2 = rOut * 0.875;
      ctx.strokeStyle = big ? 'rgba(205, 228, 238, 0.92)' : 'rgba(140, 170, 185, 0.5)';
      ctx.lineWidth = big ? 5 : 2;
      ctx.beginPath();
      ctx.moveTo(c + Math.cos(t) * r1, c + Math.sin(t) * r1);
      ctx.lineTo(c + Math.cos(t) * r2, c + Math.sin(t) * r2);
      ctx.stroke();

      if (big) {
        ctx.fillStyle = 'rgba(240, 250, 255, 1)';
        ctx.font = '700 86px ui-monospace, Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(a), c + Math.cos(t) * rOut * 0.947, c + Math.sin(t) * rOut * 0.947);
      }
    }

    const tex = new THREE.CanvasTexture(cvs);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const dial = new THREE.Mesh(
      new THREE.CircleGeometry(R, 96),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.95, depthWrite: false })
    );
    dial.rotation.x = -Math.PI / 2;
    dial.position.set(CELL_X, BOX_TOP + PED_H + 0.0012, 0);
    dial.renderOrder = 2;
    this.scene.add(dial);
    this.dial = dial;
  }

  /**
   * 转台（抬到凸台上）+ 液晶点阵板。
   * 凸台高 PED_H，刻度盘印在凸台顶面，转台厚 14 mm；液晶板的下缘插进转台 7 mm。
   * ★ 液晶板本身就是那块 8×10 点阵屏：04 的图案直接显示在板面上，**不再单独做点阵盒**；
   *   01~03 时整片随电压亮/暗。
   * ★ 没有任何支架 —— 板靠转台表面的插槽立住，正面完全无遮挡。
   */
  _buildStage() {
    const g = new THREE.Group();
    g.position.set(CELL_X, BOX_TOP, 0);
    this.stage = g;

    // 凸台：把刻度盘与转台一起抬起来
    const ped = new THREE.Mesh(
      new THREE.CylinderGeometry(0.128, 0.132, PED_H, 64),
      this._plastic(0x232c33, 0.78)
    );
    ped.position.y = PED_H / 2;
    ped.castShadow = true;
    ped.receiveShadow = true;
    g.add(ped);

    const pedRim = new THREE.Mesh(
      new THREE.TorusGeometry(0.130, 0.0025, 8, 64),
      this._metal(0x8a97a3, 0.35)
    );
    pedRim.rotation.x = Math.PI / 2;
    pedRim.position.y = 0.0022;
    g.add(pedRim);

    const TURNTABLE_R = 0.092;
    const TT_H = 0.014;
    const TT_Y = PED_H + 0.0024 + TT_H / 2;
    const TT_TOP = TT_Y + TT_H / 2;

    const tt = new THREE.Mesh(
      new THREE.CylinderGeometry(TURNTABLE_R, TURNTABLE_R, TT_H, 64),
      new THREE.MeshStandardMaterial({ color: 0x3d4854, roughness: 0.48, metalness: 0.55 })
    );
    tt.position.y = TT_Y;
    tt.castShadow = true;
    tt.receiveShadow = true;
    g.add(tt);

    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(TURNTABLE_R - 0.001, 0.0022, 8, 64),
      this._metal(0x8a97a3, 0.35)
    );
    rim.rotation.x = Math.PI / 2;
    rim.position.y = TT_TOP - 0.0004;
    g.add(rim);

    // 插槽：转台表面一道横槽，板从这里插进去（这就是"插在转盘上"）
    const slot = new THREE.Mesh(
      new THREE.BoxGeometry(0.0055, 0.0016, LC_W + 0.008),
      new THREE.MeshBasicMaterial({ color: 0x0a1014 })
    );
    slot.position.y = TT_TOP + 0.0002;
    g.add(slot);

    // 游标
    const markMat = new THREE.MeshBasicMaterial({ color: 0xffd166 });
    // 游标指向 -x（0° = 正对光源），随转台一起转
    const mark = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.0018, 0.0045), markMat);
    mark.position.set(-0.079, TT_TOP + 0.0012, 0);
    g.add(mark);
    const tipMark = new THREE.Mesh(new THREE.ConeGeometry(0.0045, 0.012, 4), markMat);
    tipMark.rotation.z = Math.PI / 2;
    tipMark.position.set(-0.0955, TT_TOP + 0.0012, 0);
    g.add(tipMark);

    // ── 液晶点阵板
    this.cell = new THREE.Group();
    this.cell.position.y = AXIS_Y - BOX_TOP;
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xdfeef4, roughness: 0.06, metalness: 0,
      transmission: 0.9, thickness: 0.004, transparent: true, opacity: 0.40,
      ior: 1.52, side: THREE.DoubleSide,
    });
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.0035, LC_H, LC_W), glassMat);
    plate.castShadow = true;
    this.cell.add(plate);

    // 朝光源（−x）一侧的液晶面略微凸起：一块比封边框更外的玻璃盖片
    const bumpMat = new THREE.MeshPhysicalMaterial({
      color: 0xe6f2f7, roughness: 0.05, metalness: 0,
      transmission: 0.86, thickness: 0.002, transparent: true, opacity: 0.42,
      ior: 1.52, side: THREE.DoubleSide,
    });
    const bump = new THREE.Mesh(new THREE.BoxGeometry(0.0018, LC_H - 0.012, LC_W - 0.012), bumpMat);
    bump.position.x = -0.0026;
    this.cell.add(bump);

    const frameMat = new THREE.MeshStandardMaterial({ color: 0x12181c, roughness: 0.9 });
    // ★ 顺序 [x,y,z, sx,sy,sz]：sx 是**沿光轴的厚度**，sz/sy 才是板面上的长宽。
    //   原来上/下框写成 sx = LC_W + 0.004 —— 顶框变成一根沿 x 伸出 74 mm 的黑条，
    //   就是用户在屏上方看到的那根"垂直于液晶屏的黑色长条"。
    const fr = [
      [0, LC_H / 2 + 0.0012, 0, 0.0042, 0.0024, LC_W + 0.004],
      [0, -LC_H / 2 - 0.0012, 0, 0.0042, 0.0024, LC_W + 0.004],
      [0, 0, LC_W / 2 + 0.0012, 0.0042, LC_H + 0.004, 0.0024],
      [0, 0, -LC_W / 2 - 0.0012, 0.0042, LC_H + 0.004, 0.0024],
    ];
    for (const [x, y, z, sx, sy, sz] of fr) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), frameMat);
      m.position.set(x, y, z);
      this.cell.add(m);
    }

    // ── 板面点阵：**正反两面都铺**，否则朝光源那面看过去就是一块不透光的板
    this.pix = [];
    const w = INSTR.cols * PIX + (INSTR.cols - 1) * PIX_GAP;
    const h = INSTR.rows * PIX + (INSTR.rows - 1) * PIX_GAP;
    const faces = [
      { x: 0.00215, rotY: Math.PI / 2 },     // +x（接收器侧）
      { x: -0.00355, rotY: -Math.PI / 2 },   // −x（光源侧，凸起玻璃外表面）
    ];
    for (const f of faces) {
      for (let r = 0; r < INSTR.rows; r++) {
        for (let c = 0; c < INSTR.cols; c++) {
          const m = new THREE.Mesh(
            new THREE.PlaneGeometry(PIX, PIX),
            new THREE.MeshBasicMaterial({ color: 0x8fd6c0 })
          );
          // 从各自正面看，c = 0 都在左边
          const cx = f.rotY > 0 ? 1 : -1;
          m.position.set(
            f.x,
            h / 2 - PIX / 2 - r * (PIX + PIX_GAP),
            cx * (w / 2 - PIX / 2 - c * (PIX + PIX_GAP)),
          );
          m.rotation.y = f.rotY;
          this.cell.add(m);
          this.pix.push({ mesh: m, i: r * INSTR.cols + c });
        }
      }
    }

    g.add(this.cell);
    this.scene.add(g);
  }

  _buildDetector() {
    const g = new THREE.Group();
    g.position.set(DET_X, AXIS_Y, 0);

    const body = this._cyl(0.023, 0.070, this._metal(0x37414a, 0.45), 'x', 32);
    body.position.x = 0.012;
    g.add(body);
    const front = this._cyl(0.017, 0.012, this._plastic(0x161c21, 0.75), 'x', 28);
    front.position.x = -0.026;
    g.add(front);
    const sensor = new THREE.Mesh(new THREE.CircleGeometry(0.0115, 28), new THREE.MeshBasicMaterial({ color: 0x2a3a44 }));
    sensor.rotation.y = -Math.PI / 2;
    sensor.position.x = -0.0325;
    g.add(sensor);
    this.sensor = sensor;

    const cable = this._cyl(0.004, 0.09, this._plastic(0x0f1418, 0.95), 'x', 12);
    cable.position.set(0.090, -0.020, 0);
    cable.rotation.z = Math.PI / 2 - 0.6;
    g.add(cable);

    this.scene.add(g);
  }

  /** 板面点阵：04 显示图案；01~03 整片随电压亮/暗 */
  _paintMatrix() {
    if (!this.pix) return;
    const s = this.state;
    const lit = clamp(s.T / 100, 0, 1) > 0.5;
    for (let n = 0; n < this.pix.length; n++) {
      const { mesh, i } = this.pix[n];
      const r = Math.floor(i / INSTR.cols);
      const c = i % INSTR.cols;
      const on = s.imageMode ? !s.matrix[r][c] : lit;
      const scanning = s.imageMode && s.matrixOn && s.scanRow === r;
      mesh.material.color.setHex(on ? (scanning ? 0xc8f6e6 : 0x8fd6c0) : 0x07100e);
    }
  }

  // ═══════════════════════════════════════════ 光束
  _buildBeams() {
    const mk = (r) => {
      const mat = new THREE.MeshBasicMaterial({
        color: 0x8ff7d6, transparent: true, opacity: 0.55,
        blending: beamBlend(), depthWrite: false,
      });
      mat.userData.__soft = true;           // ★ 必须写在 material.userData
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 1, 14, 1, true), mat);
      m.rotation.z = Math.PI / 2;
      return m;
    };
    this.beam1 = mk(0.0042);
    this.beam2 = mk(0.0042);
    this.beam1.renderOrder = 6;
    this.beam2.renderOrder = 6;
    this.scene.add(this.beam1, this.beam2);

    const glow = new THREE.Mesh(
      new THREE.CircleGeometry(0.0075, 24),
      new THREE.MeshBasicMaterial({
        color: 0x9ef7d0, transparent: true, opacity: 0.3,
        blending: beamBlend(), depthWrite: false, side: THREE.DoubleSide,
      })
    );
    glow.material.userData.__soft = true;
    glow.rotation.y = Math.PI / 2;
    this.scene.add(glow);
    this.glowPlate = glow;
  }

  _placeBeam(mesh, x1, x2) {
    const len = Math.max(0.001, x2 - x1);
    mesh.scale.set(1, len, 1);
    mesh.position.set((x1 + x2) / 2, AXIS_Y, 0);
  }

  _updateBeams(s) {
    const on = s.lampOn;
    const half = s.inserted ? 0.0018 : 0.0;
    this._placeBeam(this.beam1, SRC_X + 0.055, CELL_X - half);
    this._placeBeam(this.beam2, CELL_X + half, DET_X - 0.033);

    const t = clamp(s.T / 100, 0, 1);
    this.beam1.visible = on && s.showBeam;
    this.beam2.visible = on && s.showBeam;
    this.beam1.material.opacity = beamAlpha(0.52);
    this.beam2.material.opacity = beamAlpha(0.06 + 0.5 * t);
    this.beam2.material.color.setHex(t > 0.5 ? 0x8ff7d6 : 0xffc46b);

    this.glowPlate.visible = on && s.showBeam && s.inserted;
    this.glowPlate.position.set(CELL_X + 0.0022, AXIS_Y, 0);
    this.glowPlate.material.opacity = beamAlpha(0.05 + 0.35 * t);
    this.glowPlate.scale.setScalar(1 + 0.25 * (1 - t));


    this.sensor.material.color.setHex(t > 0.02 ? (t > 0.5 ? 0x4de0b4 : 0x8a7a3a) : 0x2a3a44);
    this.srcLens.material.opacity = on ? 0.9 : 0.15;
  }

  // ═══════════════════════════════════════════ 状态
  update(state) {
    const s = this.state;
    const prevV = s.V;
    const prevT = s.T;
    Object.assign(s, state);
    if (state.matrix) s.matrix = state.matrix;

    this.stage.rotation.y = -(s.turn * Math.PI) / 180;  // 0° 在 −x，正角绕 y 负向转到 −z
    this.cell.rotation.x = s.vertical ? Math.PI / 2 : 0;
    this.cell.visible = s.inserted;
    this.grid.visible = s.showGrid;

    this._paintPanel();
    this._paintMatrix();
    this._updateBeams(s);
    if (prevV !== s.V || prevT !== s.T) this._blinkKnob = 1;
  }

  // ═══════════════════════════════════════════ 视角
  setView(name) {
    const V = {
      iso: { p: [0.88, 0.66, 1.00], t: [0, 0.16, 0] },
      panel: { p: [0.0, 0.150, 1.02], t: [0, 0.130, 0.14] },
      path: { p: [0.16, 0.392, 0.72], t: [0, 0.252, 0] },
      matrix: { p: [0.26, 0.278, 0.065], t: [0, 0.258, 0] },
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

    if (this._blinkKnob > 0) {
      this._blinkKnob = Math.max(0, this._blinkKnob - 0.04);
      const k = this._blinkKnob;
      this.knob.scale.setScalar(1 + 0.05 * Math.sin((1 - k) * Math.PI));
    }

    if (this.state.matrixOn) {
      const rowTime = 0.12;
      const row = Math.floor((this.time % (rowTime * INSTR.rows)) / rowTime);
      if (row !== this.state.scanRow) {
        this.state.scanRow = row;
        this._paintMatrix();
      }
    } else if (this.state.scanRow !== -1) {
      this.state.scanRow = -1;
      this._paintMatrix();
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
