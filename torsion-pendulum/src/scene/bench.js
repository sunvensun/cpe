/**
 * 扭摆法测转动惯量 —— 三维装置（照教材 图 4-1 的构造）
 *
 *   三角底座（三只可调支脚 + 水准泡）→ 中心短支架 → **U 形架**（弹簧在架内）
 *   U 形架**上面**是垂直轴与**空载物圆盘**，圆盘侧面水平伸出**挡光杆**
 *   光电门立在圆盘旁边，**U 形开口朝着挡光杆**，杆摆过缺口时遮光
 *   待测物体：塑料圆柱 / 金属圆筒（放盘上）；塑料球 / 细杆+两滑块（直接装到轴上，卸下圆盘）
 *   —— 球与细杆各自带一根挡光杆：球的是**球底侧向细杆**，细杆的是**连接处侧面、与杆垂直**
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { INSTR } from '../core/torsion.js';
import { theme } from '../ui/theme.js';

// ★ 台面 1.10 × 0.66：扭摆轴 x = −0.17，计时器 x = +0.34
const PX = -0.17;
const BASE_H = 0.032;          // 三角底座顶面
const BASE_R = 0.115;          // 三角底座外接圆半径（三个顶点就是三只脚）
// ★ 结构（用户口述 + 教材图 4-1）：三角底座**中心**撑起一根支架 → 支架上方是 U 型架
//   → 涡卷弹簧在 U 型架**里面**（一端固定在侧壁、一端固定在中心转轴）
//   → U 型架**上面**是垂直轴与空载物圆盘，圆柱/圆筒放在盘上
const FRAME_Y = 0.104;         // U 型架底板（★ 支架矮：底座到架顶只有 13 cm）
const FRAME_TOP = 0.160;       // U 型架顶板
const FRAME_W = 0.100, FRAME_D = 0.070;
const DISK_Y = 0.222;          // 载物圆盘上表面（在 U 型架之上）
const DISK_R = 0.062;
const FLAG_Y = 0.216;          // 挡光杆高度 = 盘的中面（三种挡光杆都在这条线上）
const ROD_Y = 0.222;           // 细杆高度（装在轴上，圆盘已卸下）
const GATE_R = 0.115;          // 光电门半径（圆盘挡光杆的外端在 0.095）
const BOX = { w: 0.24, h: 0.140, d: 0.160, x: 0.30, z: 0.045 };
const D2R = Math.PI / 180;

export class TorsionBench {
  constructor(canvas) {
    this.canvas = canvas;
    this.disposed = false;
    this.time = 0;
    this.onSwitch = null;
    this.state = {
      mount: 'disk',
      theta: 0,
      gate: 30,                    // 0~60 mm，30 = 对准 GATE_R
      level: { x: 0, y: 0 },
      on: false,
      running: false,
      display: '  0.000',
      displayLabel: 't / s',
      mode: 'double',
      N: 10,
      x: INSTR.xs[0],
    };

    this._initRenderer();
    this._initScene();
    this._buildTable();
    this._buildBase();
    this._buildFrame();
    this._buildSpinner();
    this._buildObjects();
    this._buildGate();
    this._buildCounter();
    this._buildCable();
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
    this.renderer.toneMappingExposure = 1.14;
  }

  _initScene() {
    const w = this.canvas.clientWidth || 900;
    const h = this.canvas.clientHeight || 620;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, w / h, 0.01, 60);
    this.camera.position.set(0.62, 0.50, 0.98);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 0.26;
    this.controls.maxDistance = 5;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(0.02, 0.150, 0);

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

  // ═══════════════════════════════════════════ 三角底座（三个顶点就是三只脚）
  _buildBase() {
    const g = new THREE.Group();
    g.position.set(PX, 0, 0);
    this.scene.add(g);
    this.baseGroup = g;

    // 三角底板：三棱柱，旋转 180° 让一个顶点朝后、两个朝前（正前方留给光电门）
    const plate = new THREE.Mesh(
      new THREE.CylinderGeometry(BASE_R, BASE_R * 1.02, 0.020, 3),
      this._metal(0x4b5762, 0.5)
    );
    plate.position.y = BASE_H - 0.010;
    plate.rotation.y = Math.PI;
    plate.castShadow = true;
    plate.receiveShadow = true;
    g.add(plate);

    // 三角板的上沿亮边：用一条闭合线勾出轮廓（三棱柱没有圆角可描）
    const edgeGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, BASE_H, -BASE_R),
      new THREE.Vector3(BASE_R * 0.866, BASE_H, BASE_R * 0.5),
      new THREE.Vector3(-BASE_R * 0.866, BASE_H, BASE_R * 0.5),
      new THREE.Vector3(0, BASE_H, -BASE_R),
    ]);
    g.add(new THREE.Line(edgeGeo, new THREE.LineBasicMaterial({
      color: 0x7c8b97, transparent: true, opacity: 0.55,
    })));

    // 三只调平支脚（在三个顶点下）
    this.feet = [];
    const footAng = [180, 60, 300];        // 后、右前、左前（度）
    for (const deg of footAng) {
      const a = deg * D2R;
      const foot = new THREE.Group();
      foot.position.set(Math.sin(a) * BASE_R * 0.98, 0, Math.cos(a) * BASE_R * 0.98);
      const pad = this._cyl(0.016, 0.014, this._metal(0x2b343b, 0.6), 'y', 24);
      pad.position.y = 0.007;
      foot.add(pad);
      const knob = this._cyl(0.019, 0.012, this._metal(0xb9c4cd, 0.34), 'y', 32);
      knob.position.y = 0.020;
      foot.add(knob);
      for (let k = 0; k < 12; k++) {
        const kk = (k / 12) * Math.PI * 2;
        const rib = this._box(0.0022, 0.010, 0.0022, this._metal(0xd7e0e7, 0.3));
        rib.position.set(Math.cos(kk) * 0.0192, 0.020, Math.sin(kk) * 0.0192);
        foot.add(rib);
      }
      g.add(foot);
      this.feet.push(foot);
    }

    // 水准泡：底板前部（两前脚之间）
    const lv = new THREE.Group();
    lv.position.set(0, BASE_H, 0.036);
    g.add(lv);
    const ring = this._cyl(0.0135, 0.004, this._metal(0x9aa8b3, 0.4), 'y', 28);
    ring.position.y = 0.002;
    lv.add(ring);
    const glass = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0122, 0.0122, 0.003, 28),
      new THREE.MeshPhysicalMaterial({
        color: 0xdff0ff, roughness: 0.05, metalness: 0,
        transparent: true, opacity: 0.20, clearcoat: 1,
      })
    );
    glass.position.y = 0.0055;
    lv.add(glass);
    const cring = new THREE.Mesh(
      new THREE.TorusGeometry(0.0056, 0.0004, 6, 24),
      new THREE.MeshBasicMaterial({ color: 0x86d8ff, transparent: true, opacity: 0.75 })
    );
    cring.rotation.x = Math.PI / 2;
    cring.position.y = 0.0072;
    lv.add(cring);
    const bubble = new THREE.Mesh(
      new THREE.CircleGeometry(0.0045, 20),
      new THREE.MeshBasicMaterial({ color: 0xd8f6ff, transparent: true, opacity: 0.92, depthWrite: false })
    );
    bubble.rotation.x = -Math.PI / 2;
    bubble.position.set(0, 0.0076, 0);
    lv.add(bubble);
    this.bubble = bubble;

    this._label('水准泡', PX, BASE_H + 0.004, 0.085, 0.0075, 0x8fb4c6);
  }

  // ═══════════════════════════════════════════ 立柱 + U 形架 + 涡卷弹簧
  _buildFrame() {
    const g = new THREE.Group();
    g.position.set(PX, 0, 0);
    this.scene.add(g);
    this.frameGroup = g;

    // ★ 中心支架：从三角底座中心一直顶到 U 型架底面
    const post = this._cyl(0.014, FRAME_Y - BASE_H, this._metal(0x5f6d79, 0.44), 'y', 28);
    post.position.set(0, (FRAME_Y + BASE_H) / 2, 0);
    g.add(post);
    const flange = this._cyl(0.026, 0.010, this._metal(0x4b5762, 0.5), 'y', 28);
    flange.position.set(0, BASE_H + 0.005, 0);
    g.add(flange);
    const collar = this._cyl(0.018, 0.012, this._metal(0x6b7885, 0.42), 'y', 28);
    collar.position.set(0, FRAME_Y - 0.006, 0);
    g.add(collar);

    // U 型架：底板 + 顶板 + 一侧壁（开口朝 +x，对着相机与光电门）
    const ft = 0.010;
    const floor = this._box(FRAME_W, ft, FRAME_D, this._metal(0x5f6d79, 0.44));
    floor.position.set(0, FRAME_Y, 0);
    g.add(floor);
    const ceil = this._box(FRAME_W, ft, FRAME_D, this._metal(0x5f6d79, 0.44));
    ceil.position.set(0, FRAME_TOP, 0);
    g.add(ceil);
    // 侧壁：弹簧外端就固定在这面墙上
    const wall = this._box(ft, FRAME_TOP - FRAME_Y + ft, FRAME_D, this._metal(0x6b7885, 0.42));
    wall.position.set(-FRAME_W / 2 + ft / 2, (FRAME_Y + FRAME_TOP) / 2, 0);
    g.add(wall);

    // 底板上的轴承座（转轴从这里立起来）
    const boss = this._cyl(0.017, 0.016, this._metal(0x8d9aa5, 0.38), 'y', 26);
    boss.position.set(0, FRAME_Y + ft / 2 + 0.004, 0);
    g.add(boss);

    // ★ 涡卷弹簧：绕中心轴的螺旋，一圈圈在 U 型架**里面**
    //   内端焊在转轴上，外端钩在侧壁上（两个"钩"各用一小段直杆表示）
    const wireMat = this._metal(0xc8d2da, 0.34);
    const R = 0.024;
    const y0 = FRAME_Y + 0.020;
    const y1 = FRAME_TOP - 0.014;
    const pts = [];
    const TURNS = 3;
    for (let i = 0; i <= 180; i++) {
      const t = i / 180;
      const a = Math.PI + t * TURNS * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a) * R, y0 + (y1 - y0) * t, Math.sin(a) * R));
    }
    const coil = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 220, 0.0016, 6, false),
      wireMat
    );
    coil.castShadow = true;
    g.add(coil);

    // 内端 → 转轴
    const hookIn = this._cyl(0.0016, R - 0.0065, wireMat, 'x', 8);
    hookIn.position.set(-(R + 0.0065) / 2, y0, 0);
    g.add(hookIn);
    // 外端 → 侧壁
    const hookOut = this._cyl(0.0016, 0.045 - R, wireMat, 'x', 8);
    hookOut.position.set(-(R + 0.045) / 2, y1, 0);
    g.add(hookOut);

    this._label('U 型架', PX + FRAME_W / 2 + 0.028, FRAME_TOP + 0.004, 0.020, 0.0068, 0x9fc0d2);
    this._label('涡卷弹簧', PX - 0.070, FRAME_TOP - 0.010, 0.040, 0.0068, 0x9fc0d2);
  }

  // ═══════════════════════════════════════════ 转动部分：垂直轴 + 空盘 + 侧面挡光杆
  _buildSpinner() {
    const spin = new THREE.Group();
    spin.position.set(PX, 0, 0);
    this.scene.add(spin);
    this.spin = spin;

    // 垂直轴：从空盘一直穿到 U 形架上颚
    const shaft = this._cyl(0.0065, DISK_Y + 0.002 - (FRAME_Y - 0.004), this._metal(0xc4ced6, 0.3), 'y', 20);
    shaft.position.y = (DISK_Y + 0.002 + FRAME_Y - 0.004) / 2;
    spin.add(shaft);

    // 空载物圆盘（整组，装球/杆时卸下）
    const disk = new THREE.Group();
    spin.add(disk);
    this.plateGroup = disk;

    const plate = this._cyl(DISK_R, 0.012, this._metal(0x9fadb9, 0.36), 'y', 60);
    plate.position.y = DISK_Y - 0.006;
    disk.add(plate);

    const groove = new THREE.Mesh(
      new THREE.TorusGeometry(0.053, 0.0011, 6, 64),
      new THREE.MeshBasicMaterial({ color: 0x6d7d8a, transparent: true, opacity: 0.55 })
    );
    groove.rotation.x = Math.PI / 2;
    groove.position.y = DISK_Y + 0.0002;
    disk.add(groove);

    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.5;
      const hole = this._cyl(0.0032, 0.0012, this._plastic(0x2b343b), 'y', 14);
      hole.position.set(Math.cos(a) * 0.040, DISK_Y + 0.0004, Math.sin(a) * 0.040);
      disk.add(hole);
    }

    // ★ 挡光杆：从**空盘侧面**水平伸出（贴着盘的下缘），不是装在轴顶
    const barMat = this._metal(0xd8e2ea, 0.3);
    const flag = new THREE.Group();
    flag.position.y = FLAG_Y;
    spin.add(flag);
    this.flagGroup = flag;
    // ★ 细圆棍（和球、细杆上的挡光杆一个样子），从盘缘插出来
    const bar = this._cyl(0.0025, 0.040, barMat, 'x', 10);
    bar.position.x = 0.078;          // 0.058 → 0.098：盖住光束 0.078~0.090 的滑动范围
    bar.userData.flag = true;        // 调试/验收用：这根就是挡光杆
    flag.add(bar);
    // 盘缘上的小卡箍（看得出是拧在盘边上的）
    const clip = new THREE.Mesh(
      new THREE.TorusGeometry(0.0042, 0.0012, 6, 16),
      this._metal(0xb7c2cb, 0.34)
    );
    clip.rotation.y = Math.PI / 2;
    clip.position.set(0.0615, 0, 0);
    flag.add(clip);

    // 轴上的轮毂（盘就拧在它上面；卸了盘，球座 / 杆的连接头也卡在这截上）
    const collar = this._cyl(0.016, 0.026, this._metal(0xb7c2cb, 0.34), 'y', 24);
    collar.position.y = DISK_Y - 0.013;      // 0.196 ~ 0.222，正好顶到盘面
    spin.add(collar);
    this.collar = collar;

    // 试件挂点
    this.mount = new THREE.Group();
    this.mount.position.y = DISK_Y;        // 试件就坐在盘面上
    spin.add(this.mount);
  }

  // ═══════════════════════════════════════════ 待测物体
  _buildObjects() {
    const M = this.mount;

    // 塑料圆柱
    this.objCyl = new THREE.Group();
    const cBody = this._cyl(0.040, 0.060, this._plastic(0xb9c6cf, 0.62), 'y', 40);
    cBody.position.y = 0.030;
    this.objCyl.add(cBody);
    const cTop = new THREE.Mesh(
      new THREE.CircleGeometry(0.040, 40),
      new THREE.MeshStandardMaterial({ color: 0xd3dde4, roughness: 0.55, metalness: 0.1 })
    );
    cTop.rotation.x = -Math.PI / 2;
    cTop.position.y = 0.0601;
    this.objCyl.add(cTop);
    M.add(this.objCyl);

    // 金属圆筒
    this.objTube = new THREE.Group();
    const tOuter = new THREE.Mesh(
      new THREE.CylinderGeometry(0.050, 0.050, 0.070, 48, 1, true),
      new THREE.MeshStandardMaterial({ color: 0xa8b6c2, roughness: 0.36, metalness: 0.62, side: THREE.DoubleSide })
    );
    tOuter.position.y = 0.035;
    this.objTube.add(tOuter);
    const tInner = new THREE.Mesh(
      new THREE.CylinderGeometry(0.043, 0.043, 0.070, 40, 1, true),
      new THREE.MeshStandardMaterial({ color: 0x6d7a86, roughness: 0.5, metalness: 0.5, side: THREE.DoubleSide })
    );
    tInner.position.y = 0.035;
    this.objTube.add(tInner);
    const tRim = new THREE.Mesh(
      new THREE.RingGeometry(0.043, 0.050, 48),
      new THREE.MeshStandardMaterial({ color: 0xc3cfd9, roughness: 0.3, metalness: 0.7, side: THREE.DoubleSide })
    );
    tRim.rotation.x = -Math.PI / 2;
    tRim.position.y = 0.0701;
    this.objTube.add(tRim);
    M.add(this.objTube);

    // 塑料球：坐在轴上的球座里（圆盘已卸下）
    this.objSphere = new THREE.Group();
    this.objSphere.position.y = 0;                    // 相对 mount（mount 已在盘面）
    const cradle = this._cyl(0.021, 0.014, this._metal(0x8d9aa5, 0.42), 'y', 24);
    cradle.position.y = 0.007;
    this.objSphere.add(cradle);
    const ball = new THREE.Mesh(
      new THREE.SphereGeometry(0.040, 40, 28),
      new THREE.MeshStandardMaterial({ color: 0xd9e3ea, roughness: 0.45, metalness: 0.08 })
    );
    ball.position.y = 0.040;         // 球底正好落在盘面 y = 0
    ball.castShadow = true;
    this.objSphere.add(ball);

    // ★ 球底部侧向伸出的细挡光杆：抱在球座侧面，与球一起转，摆到平衡位置时穿过光电门
    {
      const yF = FLAG_Y - DISK_Y;                       // −0.006：与圆盘挡光杆、光束同高
      const barMat = this._metal(0xd8e2ea, 0.3);
      const bar = this._cyl(0.0022, 0.084, barMat, 'x', 10);
      bar.position.set(0.056, yF, 0);                   // 0.014 → 0.098
      bar.userData.flag = true;
      this.objSphere.add(bar);
      const clampBar = this._box(0.012, 0.018, 0.010, this._metal(0xb7c2cb, 0.34));
      clampBar.position.set(0.019, yF + 0.008, 0);      // 从挡光杆向上抱住球座
      this.objSphere.add(clampBar);
    }
    M.add(this.objSphere);

    // 金属细杆 + 两只滑块：连接头直接卡在垂直轴上
    this.objRod = new THREE.Group();
    this.objRod.position.y = ROD_Y - DISK_Y;           // 相对 mount
    const rod = this._cyl(0.0070, INSTR.rod.L, this._metal(0xdde5ec, 0.3), 'x', 20);
    this.objRod.add(rod);
    const connector = this._box(0.030, 0.034, 0.030, this._metal(0xb3c0cb, 0.4));
    this.objRod.add(connector);

    // ★ 挡光杆：装在"杆与垂直轴连接处"的**侧面**，方向**与杆垂直**（沿 z 伸出）。
    //   整组在 update 里被转 90°（细杆横在 z 方向、这根杆正好朝着光电门），
    //   所以杆不会挡光、只有这根短杆在平衡位置切断光束。
    {
      const yF = FLAG_Y - ROD_Y;                        // −0.006：与光束同高
      const mat = this._metal(0xd8e2ea, 0.3);
      const bar = this._cyl(0.0022, 0.084, mat, 'z', 10);
      bar.position.set(0, yF, 0.056);                   // 0.014 → 0.098
      bar.userData.flag = true;
      this.objRod.add(bar);
      const clampBar = this._box(0.013, 0.018, 0.012, this._metal(0xb7c2cb, 0.34));
      clampBar.position.set(0, yF + 0.006, 0.020);      // 卡在连接头的侧面上
      this.objRod.add(clampBar);
    }
    // 连接头上的紧定螺钉（看得出是"卡在轴上"）
    const grub = this._cyl(0.004, 0.026, this._metal(0xd0d9e0, 0.3), 'x', 12);
    grub.position.x = 0.022;
    this.objRod.add(grub);
    for (const xx of INSTR.xs) {
      for (const s of [-1, 1]) {
        const slot = new THREE.Mesh(
          new THREE.TorusGeometry(0.0071, 0.0005, 4, 14),
          new THREE.MeshBasicMaterial({ color: 0x5d6b77 })
        );
        slot.rotation.y = Math.PI / 2;
        slot.position.set(s * xx, 0, 0);
        this.objRod.add(slot);
      }
    }
    this.rodBlocks = [];
    for (let i = 0; i < 2; i++) {
      const b = new THREE.Group();
      const body = this._box(0.030, 0.024, 0.026, this._metal(0x7b8894, 0.42));
      b.add(body);
      const screw = this._cyl(0.0035, 0.008, this._metal(0xd0d9e0, 0.3), 'y', 12);
      screw.position.y = 0.016;
      b.add(screw);
      this.objRod.add(b);
      this.rodBlocks.push(b);
    }
    M.add(this.objRod);

    this.objs = { cyl: this.objCyl, tube: this.objTube, sphere: this.objSphere, rod: this.objRod };
    for (const k of Object.keys(this.objs)) this.objs[k].visible = false;
  }

  // ═══════════════════════════════════════════ 光电门（U 形开口对着挡光杆）
  _buildGate() {
    const g = new THREE.Group();
    g.position.set(PX, 0, 0);
    this.scene.add(g);
    this.gateGroup = g;

    // 立杆：从台面到挡光杆下方（整组随半径滑动）
    const slide = new THREE.Group();
    g.add(slide);
    this.gateSlide = slide;

    const foot = this._cyl(0.024, 0.012, this._metal(0x2b343b, 0.55), 'y', 32);
    foot.position.y = 0.006;
    slide.add(foot);

    const post = this._cyl(0.0055, FLAG_Y - 0.028, this._metal(0x6b7885, 0.42), 'y', 18);
    post.position.y = (FLAG_Y - 0.028) / 2 + 0.006;
    slide.add(post);

    // ★ U 形叉：开口朝 −x（朝着轴 / 挡光杆），两片**水平**夹板上下张开，
    //   挡光杆从开口扫进来，正好从上下夹板之间穿过
    const fork = new THREE.Group();
    fork.position.set(0, FLAG_Y, 0);     // 立杆在 x=gx，叉背贴杆、开口朝 −x
    slide.add(fork);
    this.gateFork = fork;

    // 背板（外侧），把上下夹板连起来
    const back = this._box(0.007, 0.050, 0.026, this._metal(0x67747f, 0.46));
    back.position.x = 0.004;
    fork.add(back);
    // 背板上的信号灯（有光通过时亮绿）
    const sig = new THREE.Mesh(
      new THREE.CircleGeometry(0.0022, 12),
      new THREE.MeshBasicMaterial({ color: 0x53ffc4 })
    );
    sig.rotation.y = Math.PI / 2;
    sig.position.set(0.0078, 0.016, 0);
    fork.add(sig);
    this.gateSignal = sig;

    for (const sy of [-1, 1]) {
      const prong = this._box(0.044, 0.004, 0.024, this._metal(0x4d5964, 0.48));
      prong.position.set(-0.020, sy * 0.017, 0);
      fork.add(prong);
      // 发射 / 接收窗口（下红上绿）
      const win = new THREE.Mesh(
        new THREE.CircleGeometry(0.0034, 16),
        new THREE.MeshBasicMaterial({ color: sy < 0 ? 0xff5a52 : 0x53ffc4 })
      );
      win.rotation.x = sy < 0 ? -Math.PI / 2 : Math.PI / 2;
      win.position.set(-0.036, sy * 0.0115, 0);
      fork.add(win);
    }

    // 竖直光路（被挡光杆遮住时隐藏）
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0009, 0.0009, 0.031, 6),
      new THREE.MeshBasicMaterial({ color: 0xff6b5c, transparent: true, opacity: 0.85 })
    );
    beam.position.set(-0.036, 0, 0);
    fork.add(beam);
    this.gateBeam = beam;

  }

  // ═══════════════════════════════════════════ 光电计时计数器
  _buildCounter() {
    const g = new THREE.Group();
    g.position.set(BOX.x, 0, BOX.z);
    this.scene.add(g);
    this.counterGroup = g;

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

    const dCv = document.createElement('canvas');
    dCv.width = 512; dCv.height = 192;
    const dTex = new THREE.CanvasTexture(dCv);
    dTex.colorSpace = THREE.SRGBColorSpace;
    dTex.generateMipmaps = false;
    dTex.minFilter = THREE.LinearFilter;
    const dPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(0.150, 0.056),
      new THREE.MeshBasicMaterial({ map: dTex })
    );
    dPlane.position.set(-0.006, BOX.h * 0.66, BOX.d / 2 + 0.0045);
    g.add(dPlane);
    this.dispCvs = dCv;
    this.dispTex = dTex;

    const frame = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.PlaneGeometry(0.154, 0.060)),
      new THREE.LineBasicMaterial({ color: 0x0a1014 })
    );
    frame.position.copy(dPlane.position);
    frame.position.z += 0.0004;
    g.add(frame);

    this.buttons = [];
    const labels = ['模式', '周期', '开始', '回查'];
    labels.forEach((txt, i) => {
      const bx = -0.086 + i * 0.052;
      const b = this._box(0.026, 0.015, 0.010, this._plastic(0x39434b, 0.6));
      b.position.set(bx, BOX.h * 0.24, BOX.d / 2 + 0.006);
      g.add(b);
      this._label(txt, BOX.x + bx, BOX.h * 0.24 - 0.017, BOX.z + BOX.d / 2 + 0.012, 0.0055, 0x9fb2c0);
      if (txt === '开始') { b.userData.pick = 'start'; this.startBtn = b; }
      this.buttons.push(b);
    });

    // 左侧的「光电输入」插座（数据线从这里进机箱）
    const jack = this._cyl(0.0075, 0.014, this._metal(0x8d9aa5, 0.4), 'x', 18);
    jack.position.set(-BOX.w / 2 + 0.002, 0.052, 0);
    g.add(jack);
    const jackRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.0078, 0.0012, 6, 20),
      this._metal(0xb7c2cb, 0.34)
    );
    jackRing.rotation.y = Math.PI / 2;
    jackRing.position.set(-BOX.w / 2 - 0.004, 0.052, 0);
    g.add(jackRing);

    const led = new THREE.Mesh(
      new THREE.CircleGeometry(0.0032, 14),
      new THREE.MeshBasicMaterial({ color: 0x2a3a44 })
    );
    led.position.set(0.104, BOX.h * 0.80, BOX.d / 2 + 0.0045);
    g.add(led);
    this.led = led;

    this._label('光电计时计数器', BOX.x, BOX.h + 0.012, BOX.z, 0.0072, 0xa8c6d8);
  }

  // ═══════════════════════════════════════════ 光电门 → 计数器 的数据线
  _buildCable() {
    const mat = new THREE.MeshStandardMaterial({ color: 0x1c2429, roughness: 0.82, metalness: 0.06 });
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    this.cable = mesh;
    this._cableGx = NaN;
  }

  /** 门沿导轨滑动时重铺一次（只在小范围内变形，代价很低） */
  _updateCable(gx) {
    if (!this.cable || Math.abs(gx - this._cableGx) < 0.0004) return;
    this._cableGx = gx;
    const x0 = PX + gx;
    const pts = [
      new THREE.Vector3(x0 + 0.002, 0.014, 0.008),          // 从门的底座后面出来
      new THREE.Vector3(x0 + 0.012, 0.006, 0.030),
      new THREE.Vector3(x0 + 0.034, 0.0042, 0.048),          // 落到台面
      new THREE.Vector3(-0.030, 0.0042, 0.068),
      new THREE.Vector3(0.085, 0.0042, 0.066),
      new THREE.Vector3(0.158, 0.014, 0.050),
      new THREE.Vector3(BOX.x - BOX.w / 2 + 0.002, 0.052, BOX.z),
    ];
    const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.3);
    this.cable.geometry.dispose();
    this.cable.geometry = new THREE.TubeGeometry(curve, 80, 0.0032, 6, false);
  }

  _paintDisplay() {
    const st = this.state;
    const key = `${st.display}|${st.displayLabel}|${st.on}|${st.periods}|${st.N}`;
    if (key === this._dispKey) return;
    this._dispKey = key;

    const c = this.dispCvs.getContext('2d');
    const W = this.dispCvs.width, H = this.dispCvs.height;

    // ★ 断电时屏上什么都不该有（真实仪器的数码窗就是一块暗玻璃）
    c.fillStyle = st.on ? '#04120c' : '#0a0f12';
    c.fillRect(0, 0, W, H);
    if (!st.on) { this.dispTex.needsUpdate = true; return; }

    c.fillStyle = 'rgba(60,180,120,0.06)';
    for (let y = 0; y < H; y += 6) c.fillRect(0, y, W, 2);

    // 左上：单位
    const lab = st.displayLabel || '';
    c.textBaseline = 'middle';
    c.textAlign = 'left';
    c.fillStyle = 'rgba(140,240,190,0.72)';
    c.font = '600 28px ui-monospace, Consolas, monospace';
    if (lab) c.fillText(lab, 20, 28);

    // 右上：第几个周期（★ 用户要求：除了时间还要看周期）
    const n = st.periods ?? 0;
    const N = st.N ?? 10;
    c.textAlign = 'right';
    c.fillStyle = n >= N && N > 0 ? '#9dffd0' : 'rgba(140,240,190,0.72)';
    c.font = '700 32px ui-monospace, Consolas, monospace';
    c.fillText(`${n} / ${N}`, W - 20, 28);

    // 下面的大字：时间（读数）
    const txt = String(st.display ?? '');
    c.fillStyle = '#7dffc0';
    c.font = '700 96px ui-monospace, Consolas, monospace';
    c.textAlign = 'right';
    c.fillText(txt, W - 22, H * 0.66);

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
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  // ═══════════════════════════════════════════ 状态更新
  update(s = {}) {
    const st = this.state;
    Object.assign(st, s);
    const m = st.mount;

    const hasDisk = m !== 'sphere' && m !== 'rod';
    if (this.plateGroup) this.plateGroup.visible = hasDisk;
    this.flagGroup.visible = hasDisk;          // 挡光杆长在盘上，盘卸了就没杆
    this.objCyl.visible = m === 'cyl';
    this.objTube.visible = m === 'tube';
    this.objSphere.visible = m === 'sphere';
    this.objRod.visible = m === 'rod';
    this.mount.visible = true;                 // ★ 挂点是细杆的父节点，不能藏

    if (m === 'rod') {
      const x = st.x ?? INSTR.xs[0];
      this.rodBlocks[0].position.x = -x;
      this.rodBlocks[1].position.x = x;
    }

    // ★ 装细杆时整组转 90°：细杆横在 z 方向，连接处侧面伸出的挡光杆正好朝着光电门
    this.spin.rotation.y = (st.theta || 0) + (m === 'rod' ? Math.PI / 2 : 0);

    // 光电门半径：滑杆 0~60 mm ↔ 0.090~0.150（三种挡光杆的外端都在 0.098 左右，够得着）
    const gx = 0.090 + (Math.max(0, Math.min(60, st.gate)) / 60) * 0.060;
    this.gateSlide.position.set(gx, 0, 0);

    // 挡光判定：挡光杆扫到缺口附近才遮光；门滑远了就永远挡不住
    const theta = Math.abs(st.theta || 0);
    const reach = Math.abs(st.gate - INSTR.gateAt) <= INSTR.gateTol;
    // 光束在 gx − 0.036：叶片（盘缘 0.062~0.0955）、球的细杆、细杆的短杆都要扫过这里
    const blocked = reach && theta < 4.6 * D2R;
    this.gateBeam.visible = !blocked;
    this.gateBeam.material.opacity = st.on ? 0.85 : 0.35;
    if (this.gateSignal) this.gateSignal.material.color.setHex(blocked || !st.on ? 0x24483a : 0x53ffc4);

    // 气泡
    const bx = Math.max(-1, Math.min(1, st.level?.x || 0));
    const bz = Math.max(-1, Math.min(1, st.level?.y || 0));
    this.bubble.position.x = bx * 0.0056;
    this.bubble.position.z = bz * 0.0056;

    // 数据线（门滑动时重铺）
    this._updateCable(gx);

    // 计时器
    this.state.display = s.display ?? this.state.display;
    this.state.displayLabel = s.displayLabel ?? this.state.displayLabel;
    this._paintDisplay();
    this.led.material.color.setHex(st.running ? 0x53ffc4 : (st.on ? 0x1d8f63 : 0x2a3a44));
    this.startBtn.material.color.setHex(st.running ? 0x2f5f4c : 0x39434b);
  }

  setDisplay(text, label) {
    this.state.display = text;
    this.state.displayLabel = label;
    this._paintDisplay();
  }

  // ═══════════════════════════════════════════ 视角
  setView(name) {
    const V = {
      iso: { p: [0.62, 0.50, 0.98], t: [0.02, 0.150, 0] },
      pend: { p: [PX + 0.32, 0.32, 0.48], t: [PX, 0.16, 0] },
      gate: { p: [PX + 0.26, 0.26, 0.30], t: [PX + 0.09, 0.215, 0] },
      meter: { p: [BOX.x + 0.04, 0.26, 0.46], t: [BOX.x, 0.09, BOX.z + 0.06] },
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
