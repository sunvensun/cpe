/**
 * 三维实验台：C 形永磁体 + 插入式探头 + 仪器柜（边限振荡器 / 脉冲谱仪 / 示波器）
 * ════════════════════════════════════════════════════════════════
 * 坐标约定：场沿 ±x（极头左右对置），样品管沿 y 竖直插进极隙，
 *           极隙中心在 (0, 0.17, 0)。台面顶面 y = 0。
 *
 * ★ 本系列踩过的坑，这里照样避开：
 *   ① 描边（EdgesGeometry）挂成箱体**子节点**，否则箱体一动描边留在原地；
 *   ② 标签 sprite 必须 depthTest:false + renderOrder 30，否则被磁轭挡住；
 *   ③ 仪器外壳、磁体、玻璃是实物，**不跟主题**；只有地面、台面、环境光跟；
 *   ④ 示波器屏幕用 CanvasTexture，直接复用 ui/scope.js 的绘制函数 —— 三维里的
 *      那块屏和浮窗里的那块屏是同一份数据、同一套画法。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { theme } from '../ui/theme.js';

/* ── 实物色（两种主题下都不变） ── */
const C = {
  iron: 0x48525d,        // 磁轭铸铁
  ironDark: 0x353f49,
  pole: 0x99a2ab,        // 极头加工面
  poleSide: 0x7d868f,
  alum: 0xb3bcc5,
  alumDark: 0x88929b,
  brass: 0xc0a04a,
  copper: 0xb0703a,
  glass: 0xa8d8f0,
  water: 0x4e9ad2,
  ptfe: 0xeeeade,        // 聚四氟乙烯圆条：乳白
  panel: 0x333c45,
  panelDark: 0x222a31,
  screen: 0x081016,
  cable: 0x1f272e,
  rubber: 0x23292f,
};

// ★ 极隙只在这里写一次：极面位置、铭牌上的数字都由它推出来。
//   原来极面坐标写死 0.0285、铭牌又写"50 mm"，而实际极隙是 49 mm —— 对不上。
const POLES = { gap: 0.049, y: 0.17, r: 0.042, face: 0.008 };

function mat(color, o = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: o.rough ?? 0.55,
    metalness: o.metal ?? 0.35,
    transparent: o.opacity != null,
    opacity: o.opacity ?? 1,
    side: o.side ?? THREE.FrontSide,
    emissive: o.emissive ?? 0x000000,
    emissiveIntensity: o.ei ?? 1,
  });
}

function box(w, h, d, m, edge = 0x1b2229, ew = 0.5) {
  const g = new THREE.BoxGeometry(w, h, d);
  const mesh = new THREE.Mesh(g, m);
  if (ew > 0) {
    const line = new THREE.LineSegments(
      new THREE.EdgesGeometry(g),
      new THREE.LineBasicMaterial({ color: edge, transparent: true, opacity: 0.55 }),
    );
    mesh.add(line);          // ★ 挂子节点
  }
  return mesh;
}

function cyl(rt, rb, h, m, seg = 32) {
  return new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), m);
}

/** 文字铭牌（sprite） */
function label(text, sub, o = {}) {
  const W = 512, H = 150;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');

  const pad = 20;
  g.font = '600 44px "Segoe UI", "Microsoft YaHei", sans-serif';
  const w1 = g.measureText(text).width;
  g.font = '400 30px "Segoe UI", "Microsoft YaHei", sans-serif';
  const w2 = sub ? g.measureText(sub).width : 0;
  const bw = Math.min(W - 8, Math.max(w1, w2) + pad * 2);
  const bh = sub ? 104 : 68;
  const bx = (W - bw) / 2, by = (H - bh) / 2;

  g.fillStyle = 'rgba(10, 16, 21, 0.82)';
  g.strokeStyle = 'rgba(120, 170, 200, 0.55)';
  g.lineWidth = 2;
  g.beginPath();
  if (g.roundRect) g.roundRect(bx, by, bw, bh, 12);
  else g.rect(bx, by, bw, bh);
  g.fill(); g.stroke();

  g.textAlign = 'center';
  g.fillStyle = '#dfeaf2';
  g.font = '600 44px "Segoe UI", "Microsoft YaHei", sans-serif';
  g.fillText(text, W / 2, by + (sub ? 48 : 46));
  if (sub) {
    g.fillStyle = '#8fb0c4';
    g.font = '400 28px "Segoe UI", "Microsoft YaHei", sans-serif';
    g.fillText(sub, W / 2, by + 86);
  }

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({
    map: tex, transparent: true, depthTest: false, depthWrite: false,
  }));
  const k = o.scale ?? 1;
  sp.scale.set(0.128 * k, 0.0376 * k, 1);
  sp.renderOrder = 30;
  return sp;
}

/* ══════════════════════════════════════════════════════ */

export class Bench {
  constructor(canvas) {
    this.canvas = canvas;
    this.view = 'iso';

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.02, 20);
    this.camera.position.set(1.05, 0.80, 1.15);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.22;
    this.controls.maxDistance = 2.6;
    this.controls.target.set(0.22, 0.17, 0);
    this.controls.maxPolarAngle = Math.PI * 0.495;

    this._buildLights();
    this._buildFloor();
    this._buildMagnet();
    this._buildProbe();
    this._buildRack();

    this._camTween = null;
    this._screenTick = 0;
    this._screenDraw = null;
    this.state = {};

    this.applyTheme();
    this.resize();
    this._loop = this._loop.bind(this);
    this._raf = requestAnimationFrame(this._loop);
  }

  /* ─────────────────────────── 灯光 */
  _buildLights() {
    this.hemi = new THREE.HemisphereLight(0xbfd8ea, 0x1a2229, 1.0);
    this.scene.add(this.hemi);

    const key = new THREE.DirectionalLight(0xffffff, 2.1);
    key.position.set(0.9, 1.5, 1.1);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 0.1;
    key.shadow.camera.far = 4;
    const s = 0.9;
    key.shadow.camera.left = -s;
    key.shadow.camera.right = s;
    key.shadow.camera.top = s;
    key.shadow.camera.bottom = -s;
    key.shadow.bias = -0.0008;
    this.scene.add(key);
    this.key = key;

    const fill = new THREE.DirectionalLight(0xa8c8e0, 0.55);
    fill.position.set(-1.2, 0.7, -0.9);
    this.scene.add(fill);

    const rim = new THREE.DirectionalLight(0xffffff, 0.7);
    rim.position.set(-0.4, 0.9, -1.4);
    this.scene.add(rim);
    this.rim = rim;
  }

  /* ─────────────────────────── 地面与台面 */
  _buildFloor() {
    this.floor = new THREE.Mesh(
      new THREE.PlaneGeometry(8, 8),
      new THREE.MeshStandardMaterial({ color: theme.scene.floor, roughness: 0.96, metalness: 0 }),
    );
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.y = -0.74;
    this.floor.receiveShadow = true;
    this.scene.add(this.floor);

    // 台面（跟主题：浅色下不能留一块黑板）
    const top = box(1.46, 0.042, 0.94, mat(theme.scene.table, { rough: 0.66, metal: 0.06 }), 0x151b20);
    top.position.y = -0.021;
    top.receiveShadow = true;
    top.castShadow = true;
    this.scene.add(top);
    this.tableMesh = top;

    // 台腿
    const legM = mat(0x2a3138, { rough: 0.6, metal: 0.4 });
    for (const [x, z] of [[-0.66, -0.4], [0.66, -0.4], [-0.66, 0.4], [0.66, 0.4]]) {
      const leg = cyl(0.016, 0.016, 0.7, legM, 12);
      leg.position.set(x, -0.39, z);
      leg.castShadow = true;
      this.scene.add(leg);
    }
  }

  /* ─────────────────────────── 磁体 */
  _buildMagnet() {
    const g = new THREE.Group();
    this.magnet = g;
    this.scene.add(g);

    const ironM = mat(C.iron, { rough: 0.66, metal: 0.5 });
    const ironD = mat(C.ironDark, { rough: 0.7, metal: 0.45 });

    // 底座
    const base = box(0.40, 0.052, 0.24, ironD, 0x12171c);
    base.position.y = 0.026;
    base.castShadow = true; base.receiveShadow = true;
    g.add(base);

    // 左右立柱
    for (const sx of [-1, 1]) {
      const post = box(0.058, 0.205, 0.24, ironM);
      post.position.set(sx * 0.152, 0.1525, 0);
      post.castShadow = true; post.receiveShadow = true;
      g.add(post);

      // 立柱上的加强肋（视觉细节）
      const rib = box(0.012, 0.15, 0.20, ironD);
      rib.position.set(sx * 0.118, 0.125, 0);
      g.add(rib);
    }

    // 极头（圆柱，轴沿 x）—— 前端面落在 ±gap/2，极隙 49 mm
    const poleM = mat(C.pole, { rough: 0.34, metal: 0.86 });
    const poleS = mat(C.poleSide, { rough: 0.5, metal: 0.7 });
    const faceX = POLES.gap / 2 + POLES.face / 2;      // 极面盘中心（前端面 = ±gap/2）
    this.poles = [];
    for (const sx of [-1, 1]) {
      const hub = cyl(POLES.r, POLES.r, 0.13, poleS, 40);
      hub.rotation.z = Math.PI / 2;
      hub.position.set(sx * 0.0895, POLES.y, 0);
      hub.castShadow = true;
      g.add(hub);

      // 极面（略大一圈的薄盘，贴在极头前端）
      const face = cyl(POLES.r + 0.004, POLES.r + 0.001, POLES.face, poleM, 40);
      face.rotation.z = Math.PI / 2;
      face.position.set(sx * faceX, POLES.y, 0);
      face.castShadow = true;
      g.add(face);

      // 偏置/扫场线圈：短螺线管套在极头后段，两端有薄法兰（否则像一根裸弹簧）
      const coilM = mat(C.copper, { rough: 0.42, metal: 0.75 });
      const formerM = mat(C.panelDark, { rough: 0.82, metal: 0.1 });
      const coilR = POLES.r + 0.0032;
      const cx = 0.0568, halfL = 0.0165;

      const spool = cyl(coilR - 0.0010, coilR - 0.0010, halfL * 2, formerM, 32);
      spool.rotation.z = Math.PI / 2;
      spool.position.set(sx * cx, POLES.y, 0);
      g.add(spool);

      for (let k = 0; k < 13; k++) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(coilR, 0.0016, 6, 32), coilM);
        ring.rotation.y = Math.PI / 2;
        ring.position.set(sx * (cx - halfL + 0.0022 + k * 0.00245), POLES.y, 0);
        g.add(ring);
      }
      for (const e of [-1, 1]) {
        const fl = cyl(coilR + 0.0026, coilR + 0.0026, 0.0024, formerM, 34);
        fl.rotation.z = Math.PI / 2;
        fl.position.set(sx * (cx + e * halfL), POLES.y, 0);
        g.add(fl);
      }
      this.poles.push(face);
    }

    // 磁体铭牌（贴在底座正面，别趴在底座上沿）
    const plate = box(0.10, 0.028, 0.004, mat(0x6d6144, { rough: 0.5, metal: 0.7 }), 0x6b5a20, 0.4);
    plate.position.set(0, 0.027, 0.1215);
    g.add(plate);

    const jbox = box(0.07, 0.05, 0.04, mat(C.panelDark, { rough: 0.8 }));
    jbox.position.set(0.152, 0.075, -0.14);
    g.add(jbox);

    // 标签
    this.labels = this.labels || [];
    const l1 = label('永磁体', `0.49 T · 极隙 ${(POLES.gap * 1000).toFixed(0)} mm`);
    l1.position.set(0, 0.40, 0);
    g.add(l1);
    this.labels.push(l1);
  }

  /* ─────────────────────────── 探头 */
  _buildProbe() {
    const g = new THREE.Group();
    this.probe = g;
    this.scene.add(g);

    // 玻璃样品管（φ5 标准管，竖直穿过极隙）
    const glassM = new THREE.MeshStandardMaterial({
      color: 0xc2e2f2, roughness: 0.05, metalness: 0.0,
      transparent: true, opacity: 0.13, side: THREE.DoubleSide,
      depthWrite: false,
    });
    const TUBE_R = 0.0026;
    const tube = cyl(TUBE_R, TUBE_R, 0.20, glassM, 24);
    tube.position.y = POLES.y + 0.005;
    g.add(tube);

    // 管底半球（封口，不是一刀切平）
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(TUBE_R, 24, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), glassM);
    bulb.position.y = POLES.y - 0.095;
    g.add(bulb);

    // 样品液体（颜色随样品变）
    this.sampleMat = new THREE.MeshStandardMaterial({
      color: C.water, roughness: 0.18, metalness: 0.0,
      transparent: true, opacity: 0.94,
      emissive: 0x0a1a26, emissiveIntensity: 1,
    });
    const liquid = cyl(TUBE_R - 0.0003, TUBE_R - 0.0003, 0.114, this.sampleMat, 20);
    liquid.position.y = POLES.y - 0.037;      // 0.076 … 0.190：一直灌到管底，不能悬在中间
    g.add(liquid);
    this.liquid = liquid;

    // 液面（略亮的薄片，给一点"有水"的暗示）
    const meniscus = new THREE.Mesh(
      new THREE.CircleGeometry(TUBE_R - 0.0003, 20),
      new THREE.MeshStandardMaterial({
        color: 0xd8eefc, roughness: 0.12, metalness: 0,
        transparent: true, opacity: 0.55,
      }),
    );
    meniscus.rotation.x = -Math.PI / 2;
    meniscus.position.y = POLES.y + 0.020;
    g.add(meniscus);
    this.meniscus = meniscus;

    // 管口聚四氟塞（白帽，卡在探头盒下面）
    const capM = mat(0xe9e6dd, { rough: 0.62, metal: 0.0 });
    const cap = cyl(0.0031, 0.0031, 0.012, capM, 20);
    cap.position.y = POLES.y + 0.092;
    g.add(cap);
    const capFl = cyl(0.0046, 0.0046, 0.0035, capM, 22);
    capFl.position.y = POLES.y + 0.0995;
    g.add(capFl);

    // 射频线圈（φ8 骨架，绕在管外；密绕，别做成稀弹簧）
    const rfM = mat(C.copper, { rough: 0.36, metal: 0.82 });
    this.rfRings = [];
    for (let k = 0; k < 14; k++) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.0039, 0.00058, 6, 30), rfM);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = POLES.y - 0.0068 + k * 0.00105;
      g.add(ring);
      this.rfRings.push(ring);
    }

    // 线圈引线：两段细铜线沿管壁上行到探头盒
    const leadM = mat(0x8a5a2e, { rough: 0.5, metal: 0.7 });
    for (const a of [-1, 1]) {
      const lead = cyl(0.00042, 0.00042, 0.115, leadM, 8);
      lead.position.set(a * 0.0036, POLES.y + 0.057, a * 0.0018);
      g.add(lead);
    }

    // 探头盒（调谐电容 + 前置放大）—— 盒底压住管口，管子不能悬空
    const boxM = mat(C.alum, { rough: 0.44, metal: 0.7 });
    const head = box(0.082, 0.052, 0.082, boxM);
    head.position.set(0, 0.296, 0);
    head.castShadow = true;
    g.add(head);
    this.head = head;

    // 盒盖四角螺钉 + 上下盖分模线（否则就是一个光板盒子）
    const screwM = mat(0x8f99a2, { rough: 0.35, metal: 0.9 });
    for (const [dx, dz] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
      const sc = cyl(0.0024, 0.0024, 0.0016, screwM, 10);
      sc.position.set(dx * 0.033, head.position.y + 0.0262, dz * 0.033);
      g.add(sc);
    }
    const seam = box(0.0824, 0.0012, 0.0824, mat(0x76818b, { rough: 0.5, metal: 0.6 }), 0, 0);
    seam.position.set(0, head.position.y - 0.008, 0);
    g.add(seam);

    // 盒盖上的调谐旋钮
    const knob = cyl(0.012, 0.012, 0.012, mat(C.panelDark, { rough: 0.5, metal: 0.3 }), 20);
    knob.position.set(0, 0.325, 0);
    g.add(knob);
    const mark = box(0.0016, 0.002, 0.010, mat(0xd8d2c0, { rough: 0.5 }), 0, 0);
    mark.position.set(0, 0.3305, 0.004);      // 旋钮顶面 0.331：刻线半嵌进去，别浮在上面
    g.add(mark);

    // 盒侧的 BNC 座（射频线从这里出去）
    const bnc = cyl(0.0052, 0.0052, 0.014, mat(0x9aa4ad, { rough: 0.4, metal: 0.85 }), 16);
    bnc.rotation.z = Math.PI / 2;
    bnc.position.set(0.048, 0.296, -0.018);
    g.add(bnc);

    // 立柱与横臂（支架不许落在极隙正上方挡住视线，改从后侧 z=-0.145 立起来）
    const standM = mat(C.alumDark, { rough: 0.5, metal: 0.6 });
    const post = cyl(0.009, 0.009, 0.30, standM, 16);
    post.position.set(0, 0.15, -0.145);
    post.castShadow = true;
    g.add(post);

    const arm = box(0.016, 0.014, 0.104, standM);
    arm.position.set(0, 0.296, -0.093);
    g.add(arm);

    const clamp = box(0.030, 0.030, 0.010, standM);
    clamp.position.set(0, 0.296, -0.046);
    g.add(clamp);

    const foot = cyl(0.030, 0.032, 0.012, standM, 24);
    foot.position.set(0, 0.006, -0.145);
    g.add(foot);

    // 同轴电缆：探头盒 → 机柜
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.055, 0.296, -0.018),
      new THREE.Vector3(0.13, 0.262, -0.13),
      new THREE.Vector3(0.27, 0.248, -0.235),
      new THREE.Vector3(0.40, 0.272, -0.278),
    ]);
    const cable = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 40, 0.0035, 8, false),
      mat(C.cable, { rough: 0.85, metal: 0.1 }),
    );
    g.add(cable);

    const l2 = label('探头', '样品管 + 射频线圈');
    l2.position.set(0.185, 0.355, 0.055);
    g.add(l2);
    this.labels.push(l2);
  }

  /* ─────────────────────────── 仪器柜 */
  _buildRack() {
    const g = new THREE.Group();
    this.rack = g;
    // 整柜往右后挪：不挡住磁体与探头（原来贴着磁体右立柱，等轴测里把极隙全遮了）
    g.position.set(0.02, 0, -0.12);
    this.scene.add(g);

    const shell = mat(C.panel, { rough: 0.62, metal: 0.4 });

    // 柜体（高 0.31：底面正好落在台面 y = 0 上，原来 0.30 会让整只柜子浮起 5 mm）
    const body = box(0.42, 0.31, 0.34, mat(0x2d353d, { rough: 0.7, metal: 0.3 }));
    body.position.set(0.47, 0.155, -0.02);
    body.castShadow = true; body.receiveShadow = true;
    g.add(body);

    // 柜顶板
    const top = box(0.44, 0.016, 0.36, mat(C.alumDark, { rough: 0.55, metal: 0.55 }));
    top.position.set(0.47, 0.312, -0.02);
    top.receiveShadow = true;
    g.add(top);

    // 柜体正面的散热格栅 + 铭牌（不然就是一块光板）
    const slotM = mat(0x1a2127, { rough: 0.9 });
    for (let r = 0; r < 4; r++) {
      const slot = box(0.20, 0.007, 0.004, slotM, 0, 0);
      slot.position.set(0.50, 0.196 + r * 0.013, 0.151);
      g.add(slot);
    }
    const tag = box(0.11, 0.020, 0.003, mat(0x8d959c, { rough: 0.5, metal: 0.55 }), 0x4a5259, 0.4);
    tag.position.set(0.62, 0.272, 0.1515);
    g.add(tag);

    // ── 示波器
    const scope = new THREE.Group();
    scope.position.set(0.385, 0.406, -0.02);
    g.add(scope);

    const sBody = box(0.255, 0.176, 0.21, shell);
    sBody.castShadow = true;
    scope.add(sBody);

    // 屏幕（CanvasTexture 实时绘制）
    this.screenCanvas = document.createElement('canvas');
    this.screenCanvas.width = 480;
    this.screenCanvas.height = 340;
    this.screenTex = new THREE.CanvasTexture(this.screenCanvas);
    this.screenTex.colorSpace = THREE.SRGBColorSpace;
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.176, 0.124),
      new THREE.MeshBasicMaterial({ map: this.screenTex }),
    );
    screen.position.set(-0.028, 0.012, 0.1075);
    scope.add(screen);
    this.screen = screen;

    // 凹槽边框：★ 必须放在屏幕**后面**，实心 box 摆在前面会把屏幕整个埋掉
    const bezel = box(0.188, 0.136, 0.006, mat(0x1c2329, { rough: 0.85 }), 0, 0);
    bezel.position.set(-0.028, 0.012, 0.100);
    scope.add(bezel);

    // 面板旋钮
    for (let i = 0; i < 3; i++) {
      const k = cyl(0.009, 0.009, 0.008, mat(C.panelDark, { rough: 0.6 }), 18);
      k.rotation.x = Math.PI / 2;
      k.position.set(0.088, -0.052 + i * 0.040, 0.107);
      scope.add(k);
    }
    const led = new THREE.Mesh(
      new THREE.CircleGeometry(0.0032, 12),
      new THREE.MeshBasicMaterial({ color: 0x53ffc4 }),
    );
    led.position.set(0.088, 0.070, 0.1075);
    scope.add(led);

    // ── 边限振荡器
    const osc = new THREE.Group();
    osc.position.set(0.575, 0.372, -0.02);
    g.add(osc);

    const oBody = box(0.155, 0.104, 0.19, shell);
    oBody.castShadow = true;
    osc.add(oBody);

    // 频率数码管
    this.dispCanvas = document.createElement('canvas');
    this.dispCanvas.width = 256;
    this.dispCanvas.height = 84;
    this.dispTex = new THREE.CanvasTexture(this.dispCanvas);
    this.dispTex.colorSpace = THREE.SRGBColorSpace;
    const disp = new THREE.Mesh(
      new THREE.PlaneGeometry(0.098, 0.032),
      new THREE.MeshBasicMaterial({ map: this.dispTex }),
    );
    disp.position.set(0, 0.030, 0.096);
    osc.add(disp);

    // 反馈旋钮（大）
    // ★ 旋钮本体 + 刻线放进同一个 Group，整组绕自身轴（z）转。
    //   直接给已 rotateX(π/2) 的圆柱写 rotation.z，欧拉 XYZ 顺序会让它**整体掰歪**，
    //   看着就像"转的方向不对"——必须靠父级 Group 做轴向自转。
    this.fbDial = new THREE.Group();
    this.fbDial.position.set(-0.032, -0.024, 0.098);
    osc.add(this.fbDial);

    const knobBody = cyl(0.017, 0.017, 0.012, mat(0x2a3138, { rough: 0.45, metal: 0.5 }), 28);
    knobBody.rotation.x = Math.PI / 2;
    this.fbDial.add(knobBody);

    // 刻线：从中心指向边缘的一根白线，跟着组一起转
    this.fbMark = box(0.0018, 0.012, 0.0022, mat(0xe4e0d4, { rough: 0.5 }), 0, 0);
    this.fbMark.position.set(0, 0.0100, 0.0062);
    this.fbDial.add(this.fbMark);

    // 底座刻度环（不转，给旋钮一个"盘面"参照）
    const fbRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.0215, 0.0007, 6, 44),
      mat(0x11171c, { rough: 0.9, metal: 0.2 }),
    );
    fbRing.position.set(-0.032, -0.024, 0.0958);
    osc.add(fbRing);

    // 电源灯
    const pled = new THREE.Mesh(
      new THREE.CircleGeometry(0.0034, 12),
      new THREE.MeshBasicMaterial({ color: 0xff7a5a }),
    );
    pled.position.set(0.055, -0.030, 0.0965);
    osc.add(pled);

    // ── 50 Hz 扫场电源（柜内，只露出前面板）—— 讲义里的"可调电压 50Hz 扫场"
    const puls = box(0.24, 0.10, 0.014, mat(0x2a323a, { rough: 0.7 }), 0x151b20);
    puls.position.set(0.47, 0.075, 0.148);
    puls.castShadow = true;
    g.add(puls);
    this.pulser = puls;

    // 谱仪面板上的两条 BNC
    for (let i = 0; i < 3; i++) {
      const bnc = cyl(0.005, 0.005, 0.012, mat(0x9aa4ad, { rough: 0.4, metal: 0.85 }), 14);
      bnc.rotation.x = Math.PI / 2;
      bnc.position.set(0.40 + i * 0.045, 0.09, 0.160);
      g.add(bnc);
    }

    const l3 = label('边限振荡器', '频率 / 反馈');
    l3.position.set(0.575, 0.50, -0.02);
    l3.scale.set(0.115, 0.034, 1);
    g.add(l3);
    this.labels.push(l3);

    const l4 = label('示波器', 'Y-T · 2 ms/div');
    l4.position.set(0.385, 0.53, -0.02);
    l4.scale.set(0.10, 0.030, 1);
    g.add(l4);
    this.labels.push(l4);
  }

  /* ─────────────────────────── 对外接口 */

  setScreen(fn) {
    this._screenDraw = fn;
  }

  /** 状态更新：样品颜色、探头位置、面板数字、旋钮角度 */
  setState(s, extra = {}) {
    this.state = s;

    // 样品：水样是蓝色液体，聚四氟乙烯是乳白实心圆条（不透明）
    const isPtfe = s.sample === 'ptfe';
    this.sampleMat.color.setHex(isPtfe ? C.ptfe : C.water);
    this.sampleMat.emissive.setHex(isPtfe ? 0x1e1c16 : 0x0a1a26);
    this.sampleMat.opacity = isPtfe ? 1 : 0.94;
    if (this.meniscus) this.meniscus.visible = !isPtfe;

    // 探头沿极隙方向平移（讲义：刻度 0 在磁场中心，可向左右移动）
    if (this.probe) this.probe.position.x = (s.probeX ?? 0) / 1000;

    // 反馈旋钮转角（−135° … +135°，顺时针 = 反馈增大）
    const fb01 = Math.min(1, Math.max(0, s.fb ?? 0.3));
    const ang = (-135 + fb01 * 270) * Math.PI / 180;
    if (this.fbDial) this.fbDial.rotation.z = -ang;

    // 数码管：频率 + 是否起振
    this._paintDisplay(s, extra);
  }

  _paintDisplay(s, extra) {
    const g = this.dispCanvas.getContext('2d');
    const W = this.dispCanvas.width, H = this.dispCanvas.height;
    g.fillStyle = '#07100c';
    g.fillRect(0, 0, W, H);

    g.fillStyle = extra.oscOn ? '#5dffb0' : '#243a30';
    g.font = '600 46px "Consolas", "Courier New", monospace';
    g.textAlign = 'center';
    g.fillText((s.rf ?? 0).toFixed(4), W / 2, 56);
    g.font = '400 20px "Consolas", monospace';
    g.fillStyle = extra.oscOn ? '#39c284' : '#1e3229';
    g.fillText('MHz', W / 2, 78);

    this.dispTex.needsUpdate = true;
  }

  setView(name) {
    const V = {
      iso: { pos: [0.62, 0.72, 1.60], tgt: [0.14, 0.12, -0.06] },
      magnet: { pos: [0.22, 0.50, 0.78], tgt: [0, 0.185, -0.02] },
      probe: { pos: [0.24, 0.44, 0.55], tgt: [0, 0.18, -0.005] },
      rack: { pos: [0.78, 0.58, 0.74], tgt: [0.42, 0.22, -0.20] },
    }[name] || null;
    if (!V) return;
    this.view = name;
    // 特写视角里标签会撑满整个画面（sprite 是世界尺寸，离得越近越大）
    const showLab = name === 'iso' || name === 'magnet';
    for (const l of this.labels || []) l.visible = showLab;
    this._camTween = {
      t: 0,
      dur: 0.75,
      p0: this.camera.position.clone(),
      p1: new THREE.Vector3(...V.pos),
      t0: this.controls.target.clone(),
      t1: new THREE.Vector3(...V.tgt),
    };
  }

  applyTheme() {
    const sc = theme.scene;
    this.scene.background = new THREE.Color(sc.floor);
    if (this.floor) this.floor.material.color.setHex(sc.floor);
    if (this.tableMesh) this.tableMesh.material.color.setHex(sc.table ?? sc.floor);
    if (this.hemi) this.hemi.intensity = sc.hemi;
    if (this.key) this.key.intensity = sc.key;
    if (this.rim) this.rim.intensity = sc.rim;
    this.renderer.toneMappingExposure = sc.exposure;
  }

  resize() {
    const w = this.canvas.clientWidth || 1;
    const h = this.canvas.clientHeight || 1;
    this._w = w; this._h = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  dispose() {
    cancelAnimationFrame(this._raf);
    this.controls?.dispose();
    this.renderer?.dispose();
  }

  _loop(t) {
    this._raf = requestAnimationFrame(this._loop);

    // ★ 尺寸自检：构造函数里 canvas 可能还没布局完（clientWidth=1），
    //   只靠 window resize 事件会一直用错的 aspect，画面被裁
    const cw = this.canvas.clientWidth, ch = this.canvas.clientHeight;
    if (cw && ch && (cw !== this._w || ch !== this._h)) this.resize();

    // 相机缓动
    if (this._camTween) {
      const tw = this._camTween;
      tw.t = Math.min(1, tw.t + 1 / (60 * tw.dur));
      const e = tw.t < 0.5 ? 2 * tw.t * tw.t : 1 - Math.pow(-2 * tw.t + 2, 2) / 2;
      this.camera.position.lerpVectors(tw.p0, tw.p1, e);
      this.controls.target.lerpVectors(tw.t0, tw.t1, e);
      if (tw.t >= 1) this._camTween = null;
    }

    this.controls.update();

    // 三维示波器屏幕：每 4 帧刷一次，省性能
    this._screenTick++;
    if (this._screenDraw && this._screenTick % 4 === 0) {
      const g = this.screenCanvas.getContext('2d');
      g.save();
      this._screenDraw(g, this.screenCanvas.width, this.screenCanvas.height);
      g.restore();
      this.screenTex.needsUpdate = true;
    }

    this.renderer.render(this.scene, this.camera);
  }
}
