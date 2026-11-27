/**
 * 光电效应法测量普朗克常量 —— 三维装置
 *
 *   台面从左到右：
 *     **汞灯**（灯箱 + 竖直石英灯管 + 遮光盖）
 *     **滤光片轮**（五片，转盘转到哪片就是哪片）
 *     **光阑**（4 mm 通孔）
 *     **光电管暗盒**（敞开前面的金属框，里面是半圆柱光阴极 + 中心阳极）
 *     **普朗克常数测试仪**（微电流 / 电压两块数码屏 + 三个旋钮 + 电源开关）
 *   一根光柱从汞灯穿过光阑、滤光片射进光电管；两根线把 K、A 接到主机。
 *
 * ★ 光轴 y = 0.13、z = 0；所有支架的立柱都挪到 z = −0.055 后面再横臂探过来，
 *   不许在光轴上立柱子（那会把光"切断"）。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { INSTR, filterOf, formatCurrent, clamp } from '../core/photoelec.js';
import { theme } from '../ui/theme.js';

const AX = 0.13;                          // 光轴高度
const LX = { lamp: -0.37, iris: -0.215, wheel: -0.175, cell: -0.055, box: 0.29 };
const BOX = { w: 0.32, h: 0.17, d: 0.19 };
const D2R = Math.PI / 180;

export class PhotoBench {
  constructor(canvas) {
    this.canvas = canvas;
    this.disposed = false;
    this.time = 0;
    this.onPower = null;
    this.state = {
      U: -1.5, nm: 365, I: 0, range: 1e-13,
      warm: 0, heating: false, on: false, zero: 0,
    };

    this._initRenderer();
    this._initScene();
    this._buildTable();
    this._buildLamp();
    this._buildAperture();
    this._buildCell();
    this._buildConsole();
    this._buildBeam();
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
    this.camera.position.set(0.55, 0.40, 0.82);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 0.18;
    this.controls.maxDistance = 5;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(0.01, 0.10, 0.0);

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
    // ★ 浅色主题：Additive 的光柱在白底上几乎看不见，换成 Normal 混合
    const light = theme.name === 'light';
    if (this.beamMat) {
      this.beamMat.blending = light ? THREE.NormalBlending : THREE.AdditiveBlending;
      this.beamMat.needsUpdate = true;
    }
    if (this.spotMat) {
      this.spotMat.blending = light ? THREE.NormalBlending : THREE.AdditiveBlending;
      this.spotMat.needsUpdate = true;
    }
    this._paintScreens();
    // 标签贴图的字色跟主题走（浅色主题下浅青字在白底上几乎看不见）
    if (this._labels) for (const rec of this._labels) this._paintLabel(rec);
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
    // ★ canvas 宽度按文字实测宽度给：写死 256 px 时「光电管暗盒（透视）」这种长标签
    //   会被裁成半截（只画出前 6 个字）。
    const F = 40, H = 64;
    const probe = document.createElement('canvas').getContext('2d');
    probe.font = `700 ${F}px ui-sans-serif, system-ui, "Microsoft YaHei", sans-serif`;
    const tw = Math.ceil(probe.measureText(text).width) + 28;
    const cv = document.createElement('canvas');
    cv.width = Math.max(64, tw); cv.height = H;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
    const k = capH * (H / F);
    sp.scale.set(k * (cv.width / F), k, 1);
    sp.position.set(x, y, z);
    this.scene.add(sp);
    // ★ 标签是 canvas 贴图，颜色烘死在像素里 —— 换主题必须重画，
    //   否则浅色主题下浅青的字压在白底上等于没有。
    (this._labels || (this._labels = [])).push({ sp, text, capH, color, F });
    this._paintLabel(this._labels[this._labels.length - 1]);
    return sp;
  }

  /** 按当前主题重画一枚标签 */
  _paintLabel(rec) {
    const cv = rec.sp.material.map.image;
    const c = cv.getContext('2d');
    const light = theme.name === 'light';
    const col = new THREE.Color(rec.color);
    if (light) col.lerp(new THREE.Color(0x0b2230), 0.80);   // 浅底 → 压成深蓝灰
    c.clearRect(0, 0, cv.width, cv.height);
    c.font = `700 ${rec.F}px ui-sans-serif, system-ui, "Microsoft YaHei", sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = '#' + col.getHexString();
    c.fillText(rec.text, cv.width / 2, 34);
    rec.sp.material.map.needsUpdate = true;
  }
  /** 精细刻线（旋钮、标尺） */
  _tickMat(color = 0x9fb0bd) {
    return new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85 });
  }

  _buildTable() {
    const top = new THREE.Mesh(
      new THREE.BoxGeometry(1.06, 0.03, 0.66),
      new THREE.MeshStandardMaterial({ color: theme.scene.table, roughness: 0.88, metalness: 0.06 })
    );
    this.tableMat = top.material;
    top.position.y = -0.015;
    top.receiveShadow = true;
    this.scene.add(top);
    const skirt = new THREE.Mesh(
      new THREE.BoxGeometry(1.06, 0.02, 0.66),
      new THREE.MeshStandardMaterial({ color: 0x10171d, roughness: 0.9 })
    );
    skirt.position.y = -0.04;
    this.scene.add(skirt);

    // 光学导轨：把汞灯、光阑、暗盒串在一根导轨上（不挡光轴，只在台面上）
    const rail = this._box(0.52, 0.008, 0.052, this._metal(0x2b333a, 0.62));
    rail.position.set(-0.24, 0.004, 0);
    this.scene.add(rail);
    const railLip = this._box(0.52, 0.003, 0.006, this._metal(0x4d5a64, 0.5));
    railLip.position.set(-0.24, 0.0095, 0.026);
    this.scene.add(railLip);
    // 每 10 cm 一道刻度
    for (let i = 0; i <= 5; i++) {
      const t = this._box(0.0012, 0.002, 0.010, this._plastic(0x6f7c87, 0.5));
      t.position.set(-0.47 + i * 0.10, 0.0092, -0.020);
      this.scene.add(t);
    }
  }

  // ═══════════════════════════════════════════ 汞灯
  _buildLamp() {
    const g = new THREE.Group();
    g.position.set(LX.lamp, 0, 0);
    this.scene.add(g);
    this.lampGroup = g;

    // 铸铁底座
    const base = this._box(0.14, 0.055, 0.13, this._metal(0x2b333a, 0.62));
    base.position.y = 0.0275;
    g.add(base);
    const rib = this._box(0.145, 0.004, 0.135, this._plastic(0x1a2228, 0.7));
    rib.position.y = 0.004;
    g.add(rib);

    // 灯箱
    const body = this._box(0.10, 0.135, 0.10, this._metal(0x333d46, 0.5));
    body.position.y = 0.055 + 0.0675;
    g.add(body);
    // 加强筋
    for (const zz of [-0.038, 0.038]) {
      const r = this._box(0.104, 0.006, 0.004, this._metal(0x49555f, 0.45));
      r.position.set(0, 0.055 + 0.03, zz);
      g.add(r);
    }
    // 出光口（+x 面）：喇叭形灯口
    const mouth = new THREE.Mesh(
      new THREE.CylinderGeometry(0.016, 0.011, 0.016, 24, 1, true),
      this._metal(0x59656f, 0.4)
    );
    mouth.rotation.z = -Math.PI / 2;
    mouth.position.set(0.055, AX, 0);
    mouth.material.side = THREE.DoubleSide;
    g.add(mouth);
    const mouthRim = new THREE.Mesh(new THREE.TorusGeometry(0.0162, 0.0015, 8, 28), this._metal(0x8b98a3, 0.35));
    mouthRim.rotation.y = Math.PI / 2;
    mouthRim.position.set(0.063, AX, 0);
    g.add(mouthRim);

    // 石英灯管（竖直），发光
    this.lampMat = new THREE.MeshBasicMaterial({ color: 0x3a2a55 });
    const bulb = new THREE.Mesh(new THREE.CylinderGeometry(0.0085, 0.0085, 0.072, 20, 1, true), this.lampMat);
    bulb.position.set(-0.006, AX, 0);
    g.add(bulb);
    // 两端电极
    for (const sy of [-1, 1]) {
      const cap = this._cyl(0.010, 0.010, this._metal(0x6a7681, 0.35), 'y', 16);
      cap.position.set(-0.006, AX + sy * 0.041, 0);
      g.add(cap);
    }
    // 内层更亮的芯
    this.coreMat = new THREE.MeshBasicMaterial({ color: 0x6b4fb0, transparent: true, opacity: 0 });
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.0042, 0.0042, 0.066, 12), this.coreMat);
    core.position.set(-0.006, AX, 0);
    g.add(core);

    // 灯口处的光晕
    {
      const cv = document.createElement('canvas');
      cv.width = 64; cv.height = 64;
      const c2 = cv.getContext('2d');
      const grd = c2.createRadialGradient(32, 32, 1, 32, 32, 31);
      grd.addColorStop(0, 'rgba(210,190,255,0.95)');
      grd.addColorStop(0.4, 'rgba(150,120,255,0.35)');
      grd.addColorStop(1, 'rgba(120,90,255,0)');
      c2.fillStyle = grd; c2.fillRect(0, 0, 64, 64);
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      this.lampGlowMat = new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0, depthWrite: false });
      const sp = new THREE.Sprite(this.lampGlowMat);
      sp.scale.set(0.055, 0.055, 1);
      sp.position.set(0.070, AX, 0);
      g.add(sp);
    }
    // 灯口点光：照亮光路与暗盒窗口
    this.lampLight = new THREE.PointLight(0xb9a6ff, 0, 0.55, 2);
    this.lampLight.position.set(0.075, AX, 0);
    g.add(this.lampLight);

    // 遮光盖（挂在灯口上方，可掀起 —— 只做视觉，光的有无由电源决定）
    const cover = this._box(0.104, 0.006, 0.104, this._plastic(0x1d262d, 0.66));
    cover.position.set(0, 0.055 + 0.135 + 0.003, 0);
    g.add(cover);

    // ★ 灯箱两侧开百叶窗缝：透过缝隙能看见里面的灯光，一眼判断"灯开没开"
    this.slotMat = new THREE.MeshBasicMaterial({ color: 0x241a3a, transparent: true, opacity: 0.9 });
    for (const sz of [-1, 1]) {
      for (let i = 0; i < 5; i++) {
        const y = 0.078 + i * 0.023;
        // 凹槽（深色，做出"缝"的厚度）
        const slot = this._box(0.066, 0.011, 0.003, this._plastic(0x0a0f13, 0.95));
        slot.position.set(0, y, sz * 0.0500);
        g.add(slot);
        // 缝里的光
        const lit = new THREE.Mesh(new THREE.PlaneGeometry(0.058, 0.0055), this.slotMat);
        lit.position.set(0, y, sz * 0.0518);
        if (sz < 0) lit.rotation.y = Math.PI;
        g.add(lit);
      }
    }

    this._label('汞灯', LX.lamp, 0.055 + 0.135 + 0.030, 0, 0.0072, 0xa8c6d8);
  }

  // ═══════════════════════════════════════════ 光阑盖 + 五片滤色片盖
  /**
   * ★ 按用户要求改的装法（原来是"光阑支架 + 转动滤光片轮"）：
   *   · 光阑是一只**带 φ12 通孔的圆盖**，直接扣在汞灯出光口上；
   *   · 五片滤色片做成**五只不同颜色的盖子**，平时平放在灯座前面的台面上，
   *     选中哪只就把它**套到光阑外面**（默认一只都不装）。
   */
  _buildAperture() {
    const g = new THREE.Group();
    g.position.set(LX.lamp + 0.058, AX, 0);
    this.scene.add(g);
    this.aperture = g;

    const mat = this._metal(0x39434c, 0.5);
    mat.side = THREE.DoubleSide;
    const R = 0.031, r = 0.006, T = 0.005;

    // 前后两个环形面 + 外筒 + 孔内壁 —— 中间是真的通的
    for (const sx of [-T / 2, T / 2]) {
      const face = new THREE.Mesh(new THREE.RingGeometry(r, R, 44), mat);
      face.rotation.y = Math.PI / 2;
      face.position.x = sx;
      g.add(face);
    }
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(R, R, T, 44, 1, true), mat);
    barrel.rotation.z = Math.PI / 2;
    g.add(barrel);
    const bore = new THREE.Mesh(new THREE.CylinderGeometry(r, r, T + 0.001, 28, 1, true), mat);
    bore.rotation.z = Math.PI / 2;
    g.add(bore);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(R, 0.0016, 8, 44), this._metal(0xa8b4be, 0.35));
    rim.rotation.y = Math.PI / 2;
    rim.position.x = -T / 2;
    g.add(rim);
    // 三只卡爪：看得出是"扣"在灯口上的
    for (let i = 0; i < 3; i++) {
      const a = i * 120 * D2R;
      const claw = this._box(0.006, 0.004, 0.006, this._metal(0x6f7c87, 0.4));
      claw.position.set(T / 2 + 0.002, Math.sin(a) * (R - 0.004), Math.cos(a) * (R - 0.004));
      g.add(claw);
    }
    this._label('光阑 φ12', LX.lamp + 0.080, AX - 0.046, 0.030, 0.0048, 0x8fb4c8);

    // ── 五片滤色片盖
    this.filterCaps = [];
    for (let i = 0; i < 5; i++) {
      const f = INSTR.filters[i];
      const cap = new THREE.Group();
      // 平放在灯座前面的台面上，沿 x 排开
      const home = new THREE.Vector3(LX.lamp - 0.104 + i * 0.056, 0.012, 0.106);
      cap.position.copy(home);
      this.scene.add(cap);

      const glass = new THREE.Mesh(
        new THREE.CylinderGeometry(0.026, 0.026, 0.0035, 34),
        new THREE.MeshStandardMaterial({
          color: f.tint, roughness: 0.30, metalness: 0.05,
          transparent: true, opacity: 0.88,
        })
      );
      cap.add(glass);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.026, 0.0028, 8, 34), this._plastic(f.tint, 0.55));
      ring.rotation.x = Math.PI / 2;
      cap.add(ring);
      // 侧边的小提手（表示它是"拿来拿去"的盖子）
      const tab = this._box(0.010, 0.004, 0.006, this._plastic(0x2b333a, 0.6));
      tab.position.set(0.031, 0, 0);
      cap.add(tab);

      this.filterCaps.push({
        group: cap, idx: i, t: 0,
        home, homeRot: 0,                       // 平放
        mount: new THREE.Vector3(LX.lamp + 0.0685, AX, 0),
        mountRot: Math.PI / 2,                  // 立起来、轴沿 x
      });
    }
  }

  // ═══════════════════════════════════════════ 光电管暗盒
  _buildCell() {
    const g = new THREE.Group();
    g.position.set(LX.cell, 0, 0);
    this.scene.add(g);
    this.cellGroup = g;

    const W = 0.115, H = 0.16, D = 0.115;
    const y0 = 0.045;                       // 盒底
    // 底板
    const foot = this._box(W + 0.03, y0, D + 0.03, this._metal(0x2b333a, 0.62));
    foot.position.y = y0 / 2;
    g.add(foot);
    // ★ 左板（迎光面）：一整块板，中间挖一个**圆孔**（Shape + hole 挤出）。
    //   原来是四块拼"回"字，从里面看是个方孔，跟外面的圆筒对不上。
    const TUBE_L = 0.026, TUBE_R = 0.0165;
    {
      const shape = new THREE.Shape();
      const hw = D / 2, hh = H / 2;
      shape.moveTo(-hw, -hh); shape.lineTo(hw, -hh); shape.lineTo(hw, hh); shape.lineTo(-hw, hh);
      shape.closePath();
      const hole = new THREE.Path();
      hole.absarc(0, AX - (y0 + H / 2), TUBE_R, 0, Math.PI * 2, true);
      shape.holes.push(hole);
      const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.006, bevelEnabled: false, curveSegments: 32 });
      const plate = new THREE.Mesh(geo, this._metal(0x333d46, 0.5));
      plate.rotation.y = Math.PI / 2;
      plate.position.set(-W / 2 - 0.006, y0 + H / 2, 0);
      plate.castShadow = true;
      plate.receiveShadow = true;
      g.add(plate);
    }

    // 右板 / 顶板 / 后板（前面朝观察者敞开，方便看管芯）
    const right = this._box(0.006, H, D, this._metal(0x333d46, 0.5));
    right.position.set(W / 2, y0 + H / 2, 0);
    g.add(right);
    const top = this._box(W, 0.006, D, this._metal(0x333d46, 0.5));
    top.position.set(0, y0 + H, 0);
    g.add(top);
    const back = this._box(W, H, 0.006, this._metal(0x2c353d, 0.55));
    back.position.set(0, y0 + H / 2, -D / 2);
    g.add(back);
    // 棱边
    const edge = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(W + 0.008, H + 0.008, D + 0.008)),
      new THREE.LineBasicMaterial({ color: 0x0d141a, transparent: true, opacity: 0.55 })
    );
    edge.position.y = y0 + H / 2;
    g.add(edge);

    // ★ 通光筒：从圆孔里伸出来一段短圆筒，筒口扣一只可翻开的盖子。
    const winTubeMat = this._metal(0x5d6a74, 0.45);
    winTubeMat.side = THREE.DoubleSide;
    const winTube = new THREE.Mesh(
      new THREE.CylinderGeometry(TUBE_R, TUBE_R, TUBE_L, 30, 1, true), winTubeMat
    );
    winTube.rotation.z = Math.PI / 2;
    winTube.position.set(-W / 2 - TUBE_L / 2, AX, 0);
    g.add(winTube);
    // 只加筒**口**的加强环；盒壁那圈不加（从里面看会多出一个莫名其妙的环）
    {
      const rr = new THREE.Mesh(new THREE.TorusGeometry(TUBE_R, 0.0018, 8, 30), this._metal(0x9aa7b2, 0.35));
      rr.rotation.y = Math.PI / 2;
      rr.position.set(-W / 2 - TUBE_L, AX, 0);
      g.add(rr);
    }
    // 石英窗（贴在筒里面，几乎全透）
    const winGlass = new THREE.Mesh(
      new THREE.CircleGeometry(TUBE_R - 0.0012, 28),
      new THREE.MeshPhysicalMaterial({
        color: 0x9fc8d8, roughness: 0.05, metalness: 0,
        transparent: true, opacity: 0.08, side: THREE.DoubleSide, depthWrite: false,
      })
    );
    winGlass.rotation.y = Math.PI / 2;
    winGlass.position.set(-W / 2 - TUBE_L + 0.004, AX, 0);
    g.add(winGlass);

    // ── 筒口的翻盖：铰链在筒口上沿，翻开时绕 z 轴转 −115°
    const hinge = new THREE.Group();
    hinge.position.set(-W / 2 - TUBE_L - 0.002, AX + TUBE_R, 0);
    g.add(hinge);
    this.lightCover = hinge;
    this.lightCoverClosed = 0;
    const capDisc = new THREE.Mesh(
      new THREE.CylinderGeometry(TUBE_R + 0.004, TUBE_R + 0.004, 0.004, 30),
      this._metal(0x39434c, 0.55)
    );
    capDisc.rotation.z = Math.PI / 2;
    capDisc.position.set(0, -(TUBE_R + 0.002), 0);
    hinge.add(capDisc);
    const capRing = new THREE.Mesh(new THREE.TorusGeometry(TUBE_R + 0.004, 0.0016, 8, 30), this._metal(0x9aa7b2, 0.35));
    capRing.rotation.y = Math.PI / 2;
    capRing.position.set(-0.002, -(TUBE_R + 0.002), 0);
    hinge.add(capRing);
    // 盖上的小把手
    const capKnob = this._cyl(0.0035, 0.006, this._plastic(0x2b333a, 0.6), 'x', 14);
    capKnob.position.set(-0.006, -(TUBE_R + 0.002), 0);
    hinge.add(capKnob);
    // ★ 可点：盖子本身和盖下面一小段筒口都能点（拾取盒不写颜色，只用于拾取）
    const coverPick = new THREE.Mesh(
      new THREE.CylinderGeometry(TUBE_R + 0.006, TUBE_R + 0.006, 0.014, 16),
      new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })
    );
    coverPick.rotation.z = Math.PI / 2;
    coverPick.position.set(-0.004, -(TUBE_R + 0.002), 0);
    coverPick.userData.pick = 'cover';
    hinge.add(coverPick);
    this.coverPick = coverPick;

    // ── 光电管（玻璃壳 + 半圆柱阴极 + 中心阳极）
    const tube = new THREE.Group();
    tube.position.set(0.004, AX, 0);
    g.add(tube);
    this.tubeGroup = tube;

    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x8fb6c8, roughness: 0.05, metalness: 0,
      transparent: true, opacity: 0.10, side: THREE.DoubleSide,
      depthWrite: false, ior: 1.5,
    });
    const shell = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.019, 0.062, 36, 1, true), glassMat);
    shell.position.y = 0.006;
    tube.add(shell);
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(0.019, 30, 14, 0, Math.PI * 2, 0, Math.PI / 2), glassMat
    );
    dome.position.y = 0.037;
    tube.add(dome);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.010, 0.020, 24), glassMat);
    stem.position.y = -0.030;
    tube.add(stem);

    // 阴极：半圆柱面（开口朝 −x，迎着入射光）
    // ★ 光阴极在真实光电管里是**半透明薄膜**（光穿过膜、电子从内表面发射），
    //   所以这里是半透的：内部的电子流能透出来，但不会"穿过"暗盒外壁。
    const cathMat = new THREE.MeshStandardMaterial({
      color: 0xb9c4cd, roughness: 0.42, metalness: 0.5, side: THREE.DoubleSide,
      transparent: true, opacity: 0.55, depthWrite: false,
    });
    // ★ 开口要朝着入射光（−x 方向）：曲面落在 +x 半圈 → theta 从 0 扫 π。
    //   写 π/2~3π/2 是 −z 半圈，光只能打在阴极的背面（凸面），照不到内壁。
    const cath = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0145, 0.0145, 0.044, 26, 1, true, 0, Math.PI),
      cathMat
    );
    cath.position.y = 0.004;
    cath.rotation.y = 0;
    tube.add(cath);
    this.cathode = cath;
    // 阴极内壁的"镀层"亮面（受光时更亮）
    this.cathGlowMat = new THREE.MeshBasicMaterial({
      color: 0x7fa8c4, transparent: true, opacity: 0.0, side: THREE.DoubleSide,
      // ★ depthWrite 必须关掉：opacity 0 的透明材质默认仍会写深度，
      //   它贴在阴极内壁、正好挡在粒子前面，电子流就被这道看不见的墙吃了。
      depthWrite: false,
    });
    const cathIn = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0140, 0.0140, 0.042, 26, 1, true, 0, Math.PI),
      this.cathGlowMat
    );
    cathIn.position.y = 0.004;
    tube.add(cathIn);

    // 阳极：中心细杆 + 顶端小球
    const anodeMat = this._metal(0x9aa7b2, 0.35);
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.0007, 0.0007, 0.048, 10), anodeMat);
    rod.position.y = 0.004;
    tube.add(rod);
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.0016, 12, 10), anodeMat);
    ball.position.y = 0.028;
    tube.add(ball);
    // ★ 电子发射特效：光照到阴极上时，从阴极内壁飞向中心阳极的小光点。
    //   数量按亮度、亮度按电流 —— 截止电压以下 I < 0，一个点都不发。
    {
      const N = 54;
      const arr = new Float32Array(N * 3);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      this.elecMat = new THREE.PointsMaterial({
        color: 0xbfefff, size: 0.0018, transparent: true, opacity: 0,
        // ★ 深度测试要开着：关掉的话粒子会"穿墙"，隔着暗盒外壁也看得见。
        //   半圆柱阴极做成半透明且不写深度，粒子从它后面透出来是正常的。
        depthTest: true, depthWrite: false,
        blending: THREE.AdditiveBlending, sizeAttenuation: true,
      });
      this.elecPts = new THREE.Points(geo, this.elecMat);
      this.elecPts.frustumCulled = false;
      this.elecPts.renderOrder = 3;
      tube.add(this.elecPts);
      this.elecData = Array.from({ length: N }, () => ({
        th: Math.random() * Math.PI,
        y: (Math.random() - 0.5) * 0.034,
        t: Math.random(),
        v: 1.6 + Math.random() * 1.4,
      }));
    }

    // 阳极引线（从上盖引出）
    const lead = this._cyl(0.0007, 0.016, anodeMat, 'y', 8);
    lead.position.y = 0.044;
    tube.add(lead);

    // ★ 管座：胶木底座从暗盒底板立起来托住玻璃管，管脚插在里面
    const socket = this._cyl(0.0165, 0.048, this._plastic(0x2a2018, 0.72), 'y', 24);
    socket.position.set(0.004, 0.069, 0);
    g.add(socket);
    const socketRim = new THREE.Mesh(new THREE.TorusGeometry(0.0165, 0.0014, 6, 26), this._metal(0x7a6a56, 0.5));
    socketRim.rotation.x = Math.PI / 2;
    socketRim.position.set(0.004, 0.0925, 0);
    g.add(socketRim);

    // 管脚 / 引线（底部两根，接到暗盒前侧的接线柱）
    const pinMat = this._metal(0x9aa7b2, 0.36);
    for (const zz of [-0.006, 0.006]) {
      const p = this._cyl(0.0009, 0.026, pinMat, 'y', 8);
      p.position.set(0, -0.048, zz);
      tube.add(p);
    }

    // ★ 接线从**底座右侧面**出来（教材图 5-1 就是这样）：
    //   电流走一只同轴插座（BNC），电压走红/黑两只接线柱。
    const baseR = (W + 0.03) / 2;               // 底座右面（相对暗盒中心）
    const termY = 0.026;
    const termZ = [0.030, 0.000, -0.030];        // 同轴 / 红 / 黑
    this.cellTerm = [];
    // 同轴插座（测阳极电流 I_a）
    {
      const body = this._cyl(0.0090, 0.016, this._metal(0xc2ccd4, 0.30), 'x', 26);
      body.position.set(baseR + 0.008, termY, termZ[0]);
      g.add(body);
      const bay = new THREE.Mesh(new THREE.TorusGeometry(0.0082, 0.0015, 8, 26), this._metal(0xb2bec8, 0.3));
      bay.rotation.y = Math.PI / 2;
      bay.position.set(baseR + 0.0155, termY, termZ[0]);
      g.add(bay);
      const pin = this._cyl(0.0016, 0.006, this._metal(0xd2dae1, 0.26), 'x', 12);
      pin.position.set(baseR + 0.014, termY, termZ[0]);
      g.add(pin);
      this.cellTerm.push(new THREE.Vector3(LX.cell + baseR + 0.017, termY, termZ[0]));
    }
    // 红 / 黑接线柱（给阳极电压）
    for (let i = 1; i <= 2; i++) {
      const body = this._cyl(0.0042, 0.012, this._metal(0xc2ccd4, 0.3), 'x', 16);
      body.position.set(baseR + 0.006, termY, termZ[i]);
      g.add(body);
      const collar = this._cyl(0.0058, 0.006, this._plastic(i === 1 ? 0x8a2b22 : 0x241715, 0.58), 'x', 16);
      collar.position.set(baseR + 0.013, termY, termZ[i]);
      g.add(collar);
      this.cellTerm.push(new THREE.Vector3(LX.cell + baseR + 0.016, termY, termZ[i]));
    }
    this._label('同轴 · 测 I', LX.cell + baseR + 0.020, termY + 0.020, termZ[0], 0.0042, 0x8fb4c8);

    this._label('光电管暗盒（透视）', LX.cell, y0 + H + 0.020, 0, 0.0066, 0xa8c6d8);
  }

  // ═══════════════════════════════════════════ 测试仪主机
  _buildConsole() {
    const g = new THREE.Group();
    g.position.set(LX.box, 0, 0.01);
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

    // ── 两块数码屏
    this.dispI = this._makeScreen(0.086, 0.040);
    this.dispI.mesh.position.set(-0.088, BOX.h * 0.76, BOX.d / 2 + 0.0060);
    g.add(this.dispI.mesh);
    this.dispU = this._makeScreen(0.072, 0.040);
    this.dispU.mesh.position.set(0.040, BOX.h * 0.76, BOX.d / 2 + 0.0060);
    g.add(this.dispU.mesh);
    this._label('微电流指示', LX.box - 0.088, BOX.h * 0.76 + 0.030, 0.11, 0.0050, 0x8fb4c8);
    this._label('电压指示', LX.box + 0.040, BOX.h * 0.76 + 0.030, 0.11, 0.0050, 0x8fb4c8);

    const fz = BOX.d / 2;

    // ── 电流量程旋钮（左下，带 7 档刻线）
    this.rangeKnob = this._makeKnob(0.026, 0x3a444d);
    this.rangeKnob.group.position.set(-0.128, BOX.h * 0.34, fz + 0.012);
    this.rangeKnob.group.rotation.x = -Math.PI / 2;
    g.add(this.rangeKnob.group);
    // 刻度环
    const dial = new THREE.Mesh(
      new THREE.RingGeometry(0.027, 0.033, 40, 1, -Math.PI * 0.85, Math.PI * 1.7),
      this._plastic(0x161d23, 0.7)
    );
    dial.position.set(-0.128, BOX.h * 0.34, fz + 0.004);
    g.add(dial);
    for (let i = 0; i < 7; i++) {
      const a = -Math.PI * 0.85 + (i / 6) * Math.PI * 1.7;
      const t = this._cyl(0.0010, 0.006, this._tickMat(i === 6 ? 0x7dffc0 : 0x8fa0ad), 'z', 6);
      t.position.set(-0.128 + Math.sin(a) * 0.030, BOX.h * 0.34 + Math.cos(a) * 0.030, fz + 0.005);
      t.rotation.z = -a;
      g.add(t);
    }
    this._label('量程', LX.box - 0.128, BOX.h * 0.34 - 0.042, 0.115, 0.0050, 0x8fb4c8);

    // ── 调零旋钮（中下）
    this.zeroKnob = this._makeKnob(0.017, 0x39424b);
    this.zeroKnob.group.position.set(-0.048, BOX.h * 0.32, fz + 0.010);
    this.zeroKnob.group.rotation.x = -Math.PI / 2;
    g.add(this.zeroKnob.group);
    this._label('调零', LX.box - 0.048, BOX.h * 0.32 - 0.034, 0.112, 0.0048, 0x8fb4c8);

    // ── 电压旋钮（右下）
    this.voltKnob = this._makeKnob(0.026, 0x3a444d);
    this.voltKnob.group.position.set(0.085, BOX.h * 0.34, fz + 0.012);
    this.voltKnob.group.rotation.x = -Math.PI / 2;
    g.add(this.voltKnob.group);
    this._label('电压调节', LX.box + 0.085, BOX.h * 0.34 - 0.042, 0.115, 0.0050, 0x8fb4c8);

    // ── 电源开关（右侧竖排）
    // ★ 电源按钮：圆形自锁按钮。断开是深灰，按下**变红**并发光（不再是绿方块）
    const swWell = this._cyl(0.0090, 0.006, this._plastic(0x0b1015, 0.9), 'z', 28);
    swWell.position.set(0.150, BOX.h * 0.40, fz + 0.004);
    g.add(swWell);
    const swRing = new THREE.Mesh(new THREE.TorusGeometry(0.0092, 0.0016, 8, 28), this._metal(0x6f7c87, 0.45));
    swRing.position.set(0.150, BOX.h * 0.40, fz + 0.0075);
    g.add(swRing);
    this.swMat = new THREE.MeshStandardMaterial({
      color: 0x333c44, roughness: 0.42, metalness: 0.3, emissive: 0x000000,
    });
    this.swBtn = this._cyl(0.0070, 0.010, this.swMat, 'z', 28);
    this.swBtn.position.set(0.150, BOX.h * 0.40, fz + 0.0105);
    g.add(this.swBtn);
    this.swLever = null;
    this.swPick = new THREE.Mesh(
      new THREE.BoxGeometry(0.030, 0.044, 0.020),
      new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })
    );
    this.swPick.position.set(0.150, BOX.h * 0.40, fz + 0.012);
    this.swPick.userData.pick = 'power';
    g.add(this.swPick);
    this.picks = [this.swPick];
    if (this.coverPick) this.picks.push(this.coverPick);
    this._label('电源', LX.box + 0.150, BOX.h * 0.40 - 0.030, 0.112, 0.0046, 0x8fb4c8);

    // ── 接线柱：电流输入（红/黑）+ 电压输出（红/黑）
    // 电流输入：同轴插座（BNC）；电压输出：红 / 黑两只柱
    this.boxTerm = [];
    {
      const bx = -0.120;
      const body = this._cyl(0.0092, 0.016, this._metal(0xc2ccd4, 0.30), 'z', 26);
      body.position.set(bx, BOX.h * 0.13, fz + 0.010);
      g.add(body);
      const bay = new THREE.Mesh(new THREE.TorusGeometry(0.0084, 0.0015, 8, 26), this._metal(0xb2bec8, 0.3));
      bay.position.set(bx, BOX.h * 0.13, fz + 0.019);
      g.add(bay);
      this.boxTerm.push(new THREE.Vector3(LX.box + bx, BOX.h * 0.13, 0.01 + fz + 0.020));
    }
    for (const p of [{ x: 0.006, color: 0x8a2b22 }, { x: 0.030, color: 0x241715 }]) {
      const body = this._cyl(0.0042, 0.012, this._metal(0xc2ccd4, 0.3), 'z', 16);
      body.position.set(p.x, BOX.h * 0.13, fz + 0.008);
      g.add(body);
      const collar = this._cyl(0.0058, 0.006, this._plastic(p.color, 0.58), 'z', 16);
      collar.position.set(p.x, BOX.h * 0.13, fz + 0.016);
      g.add(collar);
      this.boxTerm.push(new THREE.Vector3(LX.box + p.x, BOX.h * 0.13, 0.01 + fz + 0.019));
    }
    this._label('电流输入（同轴）', LX.box - 0.120, BOX.h * 0.13 - 0.026, 0.118, 0.0044, 0x8fb4c8);
    this._label('电压输出', LX.box + 0.018, BOX.h * 0.13 - 0.026, 0.118, 0.0044, 0x8fb4c8);

    this._label('普朗克常数测试仪', LX.box, BOX.h + 0.016, 0.01, 0.0072, 0xa8c6d8);
    this._paintScreens();
  }

  /** 数码屏：canvas 纹理贴到平面上 */
  _makeScreen(w, h) {
    const cv = document.createElement('canvas');
    cv.width = 512; cv.height = 240;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ map: tex })
    );
    return { cv, tex, mesh };
  }

  /** 旋钮：本体 + 指示线，放进 Group 整组转（★ 不能直接写 rotation.z） */
  _makeKnob(r, color) {
    const group = new THREE.Group();
    const body = this._cyl(r, 0.020, this._plastic(color, 0.55), 'y', 32);
    group.add(body);
    const knurl = new THREE.Mesh(new THREE.TorusGeometry(r * 0.94, 0.0014, 6, 34), this._metal(0x6f7c87, 0.45));
    knurl.rotation.x = Math.PI / 2;
    knurl.position.y = 0.0102;
    group.add(knurl);
    const mark = new THREE.Mesh(new THREE.BoxGeometry(0.0018, 0.0012, r * 0.72), this._tickMat(0xd8e6ef));
    mark.position.set(0, 0.0106, -r * 0.30);
    group.add(mark);
    return { group, body, mark };
  }

  // ═══════════════════════════════════════════ 光路
  _buildBeam() {
    const mat = () => new THREE.MeshBasicMaterial({
      color: 0x9b6cf0, transparent: true, opacity: 0.0,
      depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    this.beamMat = mat();
    this.beam = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0055, 1, 12, 1, true), this.beamMat);
    this.beam.rotation.z = Math.PI / 2;
    this.beam.position.set(0.5 * (LX.lamp + 0.055 + LX.cell - 0.008), AX, 0);
    this.beam.scale.set(1, (LX.cell - 0.008) - (LX.lamp + 0.055), 1);
    this.scene.add(this.beam);

    // 窗口处的光斑
    this.spotMat = new THREE.SpriteMaterial({
      map: this._spotTexture(), transparent: true, opacity: 0,
      depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.spot = new THREE.Sprite(this.spotMat);
    this.spot.scale.set(0.030, 0.030, 1);
    this.spot.position.set(LX.cell - 0.010, AX, 0);
    this.scene.add(this.spot);
  }

  _spotTexture() {
    const cv = document.createElement('canvas');
    cv.width = 64; cv.height = 64;
    const c = cv.getContext('2d');
    const grd = c.createRadialGradient(32, 32, 1, 32, 32, 31);
    grd.addColorStop(0, 'rgba(255,255,255,0.85)');
    grd.addColorStop(0.45, 'rgba(200,190,255,0.35)');
    grd.addColorStop(1, 'rgba(160,140,255,0)');
    c.fillStyle = grd; c.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  // ═══════════════════════════════════════════ 连线
  _buildCables() {
    const mk = (pts, r, color) => {
      const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.35);
      const m = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 96, r, 10, false),
        new THREE.MeshStandardMaterial({ color, roughness: 0.86, metalness: 0.04 })
      );
      m.castShadow = true;
      this.scene.add(m);
      return m;
    };
    // ★ 三根线都从**暗盒底座右侧面**出来：
    //   同轴（测 I_a）→ 主机的同轴插座；红 / 黑（加 U_AK）→ 主机的电压输出两只柱。
    const coax = this.cellTerm[0], red = this.cellTerm[1], blk = this.cellTerm[2];
    const bncIn = this.boxTerm[0], pRed = this.boxTerm[1], pBlk = this.boxTerm[2];

    // ★ 三条线都必须走在主机**前面**（z > 前面板 0.105）——
    //   原来直接斜着过去，中段 x 已经进了箱体范围而 z 还在里面 → 穿模。
    // 同轴：粗一圈
    this.cableCoax = mk([
      coax.clone(),
      new THREE.Vector3(0.050, 0.020, 0.090),
      new THREE.Vector3(0.070, 0.012, 0.150),
      new THREE.Vector3(0.120, 0.011, 0.178),
      new THREE.Vector3(0.158, 0.014, 0.176),
      bncIn.clone(),
    ], 0.0042, 0x222a31);

    this.cableRed = mk([
      red.clone(),
      new THREE.Vector3(0.055, 0.020, 0.085),
      new THREE.Vector3(0.090, 0.012, 0.155),
      new THREE.Vector3(0.180, 0.011, 0.182),
      new THREE.Vector3(0.280, 0.014, 0.178),
      pRed.clone(),
    ], 0.0022, 0x8d2b22);

    this.cableBlack = mk([
      blk.clone(),
      new THREE.Vector3(0.060, 0.020, 0.060),
      new THREE.Vector3(0.100, 0.012, 0.140),
      new THREE.Vector3(0.200, 0.011, 0.186),
      new THREE.Vector3(0.300, 0.014, 0.180),
      pBlk.clone(),
    ], 0.0022, 0x222a31);

    // 同轴插头：两端各套一只护套，看得出是"插在插座上"的
    for (const [p, dir] of [[coax, 1], [bncIn, -1]]) {
      const boot = this._cyl(0.0055, 0.014, this._plastic(0x1b2228, 0.6),
        Math.abs(dir) === 1 && Math.abs(p.z - 0.125) < 0.01 ? 'z' : 'x', 16);
      boot.position.copy(p);
      boot.position.z += dir * 0.006;
      this.scene.add(boot);
    }
  }

  // ═══════════════════════════════════════════ 拾取
  _bindPick() {
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    let dx = 0, dy = 0, armed = false;
    const hitAt = (e) => {
      const r = this.canvas.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, this.camera);
      const hits = ray.intersectObjects(this.picks || [], false);
      return hits.length ? hits[0] : null;
    };
    this.canvas.addEventListener('pointerdown', (e) => { dx = e.clientX; dy = e.clientY; armed = true; });
    this.canvas.addEventListener('pointerup', (e) => {
      if (!armed) return;
      armed = false;
      if (Math.hypot(e.clientX - dx, e.clientY - dy) > 6) return;
      const h = hitAt(e);
      if (!h) return;
      this.onPower?.(h.object.userData.pick);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      this.canvas.style.cursor = hitAt(e) ? 'pointer' : '';
    });
  }

  // ═══════════════════════════════════════════ 状态更新
  update(s = {}) {
    Object.assign(this.state, s);
    const st = this.state;

    // 汞灯：通电就亮，预热过程中由暗到亮
    const k = st.on ? clamp(st.warm, 0, 1) : 0;
    this._glow = k;
    // ★ 光柱用"已经扣好的"那片（nmActive）；刚点下、还在飞的盖子不算
    const active = st.nmActive === undefined ? st.nm : st.nmActive;
    const f = filterOf(active);
    // 没装滤光片 → 汞灯的白光（各谱线混在一起）
    const tint = f ? new THREE.Color(f.tint) : new THREE.Color(0xdfe8ff);
    this.lampMat.color.set(0x241a3a).lerp(new THREE.Color(0xd8ccff), 0.25 + 0.75 * k);
    this.coreMat.opacity = 0.85 * k;
    this.coreMat.color.copy(tint).lerp(new THREE.Color(0xffffff), 0.55);
    if (this.lampGlowMat) this.lampGlowMat.opacity = 0.55 * k;
    // 百叶缝：断电全黑，通电后跟着灯管颜色亮起来（预热过程中逐渐变亮）
    if (this.slotMat) {
      const dark = new THREE.Color(0x141a22);
      this.slotMat.color.copy(dark).lerp(new THREE.Color(0x8c84c4), 0.20 + 0.80 * k);
    }
    if (this.lampLight) {
      this.lampLight.color.copy(tint).lerp(new THREE.Color(0xffffff), 0.4);
      this.lampLight.intensity = 0.55 * k;
    }

    // 光柱：紫外（365 nm）在可见光里很弱，透明度更低；遮光盖盖着时整条光柱都不画
    // ★ 光电管有没有光，只看**遮光盖开没开**（手动件，不再跟实验页联动）
    const lit = !!st.cover;
    const uv = active != null && active < 400;    // 365 nm 是紫外，肉眼几乎看不见
    const bare = active == null;                  // 没装滤光片：五条谱线一起出来
    const light = theme.name === 'light';
    const beamA = k * (bare
      ? (light ? 0.34 : 0.17)
      : (light ? (uv ? 0.11 : 0.30) : (uv ? 0.06 : 0.14)));
    this._beamA = beamA;
    this.beamMat.color.copy(tint);
    this.beamMat.opacity = beamA;
    this.beam.visible = k > 0.01 && lit;
    this.spotMat.color.copy(tint);
    this.spotMat.opacity = k * (light ? (uv ? 0.35 : 0.75) : (uv ? 0.25 : 0.55));
    this.spot.visible = k > 0.01 && lit;

    // 阴极镀层被光照亮
    if (this.cathGlowMat) this.cathGlowMat.opacity = lit ? 0.45 * k : 0;

    // 电子流：只有正电流（越过截止电压）才发射
    this._photo = (lit && st.I > 0) ? clamp(st.I / 2e-10, 0, 1) : 0;

    // 滤色片盖：选中哪只就套到光阑外面（缓动在 animate 里跑）
    this._capIdx = st.nm == null ? -1 : INSTR.filters.findIndex((q) => Math.abs(q.nm - st.nm) < 1e-6);

    // 旋钮角度
    if (this.rangeKnob) {
      const i = INSTR.ranges.findIndex((r) => Math.abs(r - st.range) / r < 0.01);
      const t = i < 0 ? 0 : i / (INSTR.ranges.length - 1);
      this.rangeKnob.group.rotation.y = (-150 + 300 * t) * D2R;
    }
    if (this.zeroKnob) this.zeroKnob.group.rotation.y = clamp(st.zero / 30, -1, 1) * 150 * D2R;
    if (this.voltKnob) {
      const t = clamp((st.U + 2) / 32, 0, 1);
      this.voltKnob.group.rotation.y = (-150 + 300 * t) * D2R;
    }
    // 电源按钮：按下变红并发光
    if (this.swMat) {
      this.swMat.color.setHex(st.on ? 0xbe3a2a : 0x333c44);
      this.swMat.emissive.setHex(st.on ? 0x5e1408 : 0x000000);
    }
    // 通光筒的盖子：见光时翻开（−115°），遮光时盖回去
    this._coverOpen = !!st.cover;

    this._paintScreens();
  }

  _paintScreens() {
    const st = this.state;
    const on = st.on;
    // ── 电流屏
    {
      const { cv, tex } = this.dispI;
      const c = cv.getContext('2d');
      const W = cv.width, H = cv.height;
      c.fillStyle = on ? '#04120c' : '#0a0f12';
      c.fillRect(0, 0, W, H);
      if (on) {
        c.fillStyle = 'rgba(60,180,120,0.05)';
        for (let y = 0; y < H; y += 7) c.fillRect(0, y, W, 2);
        const f = formatCurrent(st.I, st.range);
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillStyle = '#7dffc0';
        c.font = '700 100px ui-monospace, Consolas, monospace';
        c.fillText(f.text, W / 2, H * 0.46);
        c.font = '600 34px ui-monospace, Consolas, monospace';
        c.fillStyle = 'rgba(140,240,190,0.62)';
        c.textAlign = 'left';
        const re = Math.round(-Math.log10(st.range || 1e-13));
        const sup = String(re).replace(/[0-9]/g, (ch) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[+ch]);
        c.fillText(`×10⁻${sup}`, 18, H - 26);
        c.textAlign = 'right';
        c.fillText('A', W - 18, H - 26);
      }
      tex.needsUpdate = true;
    }
    // ── 电压屏
    {
      const { cv, tex } = this.dispU;
      const c = cv.getContext('2d');
      const W = cv.width, H = cv.height;
      c.fillStyle = on ? '#04120c' : '#0a0f12';
      c.fillRect(0, 0, W, H);
      if (on) {
        c.fillStyle = 'rgba(60,180,120,0.05)';
        for (let y = 0; y < H; y += 7) c.fillRect(0, y, W, 2);
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillStyle = '#7dffc0';
        c.font = '700 108px ui-monospace, Consolas, monospace';
        c.fillText(st.U.toFixed(2), W / 2, H * 0.46);
        c.font = '600 34px ui-monospace, Consolas, monospace';
        c.fillStyle = 'rgba(140,240,190,0.62)';
        c.textAlign = 'right';
        c.fillText('V', W - 18, H - 26);
      }
      tex.needsUpdate = true;
    }
  }

  // ═══════════════════════════════════════════ 视角
  setView(name) {
    const V = {
      iso: { p: [0.55, 0.40, 0.82], t: [0.01, 0.10, 0.0] },
      bench: { p: [0.15, 0.31, 0.54], t: [-0.11, 0.11, 0.0] },
      tube: { p: [0.012, 0.178, 0.138], t: [-0.053, 0.132, 0.0] },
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
    // 滤色片盖：选中的那只飞到光阑外面，其余回自己的位子
    if (this.filterCaps) {
      for (const c of this.filterCaps) {
        const want = c.idx === this._capIdx ? 1 : 0;
        c.t += (want - c.t) * 0.18;
        if (Math.abs(want - c.t) < 0.002) c.t = want;
        const e = c.t * c.t * (3 - 2 * c.t);      // smoothstep
        // ★ 三段路径：先垂直抬起 → 从灯箱**上方**平移 → 再扣下来。
        //   直接 home→mount 直线插值会斜插进灯箱，看起来像"从后面塞进去"。
        const lift = new THREE.Vector3(c.home.x, 0.248, c.home.z);
        const over = new THREE.Vector3(c.mount.x, 0.248, 0.055);
        const pos = c.group.position;
        if (e < 0.34) pos.lerpVectors(c.home, lift, e / 0.34);
        else if (e < 0.72) pos.lerpVectors(lift, over, (e - 0.34) / 0.38);
        else pos.lerpVectors(over, c.mount, (e - 0.72) / 0.28);
        // 立起来只在最后 1/3 做（平着飞，扣上去时才转正）
        const er = Math.max(0, (e - 0.6) / 0.4);
        c.group.rotation.z = c.homeRot + (c.mountRot - c.homeRot) * (er * er * (3 - 2 * er));
      }
    }
    // 通光筒盖子翻开 / 盖上
    if (this.lightCover) {
      const target = this._coverOpen ? -2.0 : 0;
      this.lightCover.rotation.z += (target - this.lightCover.rotation.z) * 0.16;
    }
    // 电子流推进
    if (this.elecPts && this.elecMat) {
      const target = this._photo || 0;
      this.elecMat.opacity += (target * 0.95 - this.elecMat.opacity) * 0.12;
      if (this.elecMat.opacity > 0.01) {
        const arr = this.elecPts.geometry.attributes.position.array;
        const R = 0.0140;
        for (let i = 0; i < this.elecData.length; i++) {
          const d = this.elecData[i];
          d.t += (1 / 60) * d.v;
          if (d.t >= 1) {
            d.t -= 1;
            d.th = Math.random() * Math.PI;
            d.y = (Math.random() - 0.5) * 0.034;
          }
          const r = 0.0015 + (R - 0.0015) * (1 - d.t);
          arr[i * 3] = r * Math.sin(d.th);
          arr[i * 3 + 1] = 0.004 + d.y;
          arr[i * 3 + 2] = r * Math.cos(d.th);
        }
        this.elecPts.geometry.attributes.position.needsUpdate = true;
      }
    }
    // 光柱轻微呼吸
    if (this._glow > 0.01 && this.beamMat) {
      const p = 1 + 0.06 * Math.sin(this.time * 3.4);
      this.beamMat.opacity = this._beamA * p;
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
