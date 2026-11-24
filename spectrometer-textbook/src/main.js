/**
 * 分光计的调节与使用 —— 主控制器
 * 串联：光学引擎 → 3D 分光计 → 目镜视场 / 度盘读数 → 数据面板 → 三个子实验
 */
import {
  INSTR, VERNIER_RES,
  normDeg, deltaDeg, fmt, fmtVernier, fmtDM, fmtDMS,
  readVernier, readDualVernier, faceNormals,
  reflectAzimuth, apexFromReflection, apexFromSelfCollimation,
  apexFromReflection4, apexFromSelf4, turnOf, stdDev,
} from './core/spectro.js';
import { SpectroBench } from './scene/bench.js';
import { ScopeField, VernierDial } from './ui/field.js';
import { theme, applyTokens, savedTheme, saveTheme } from './ui/theme.js';

/** 上叉丝在视场里的角分量（′）—— 与 field.js 里的 R*0.46 / (R/36) 一致 */
const UPPER_TICK_MIN = 0.46 * 36;
/** 判"重合"的容差（′）。游标精度 1′，所以容差取 1.2′ */
const ALIGN_TOL = 1.2;
/** 实验 03 里谱线离开视场的阈值（′），视场半宽 36′ */
const FIELD_HALF = 34;

/**
 * 度盘读数 = 望远镜方位 − 载物台方位。
 * ★ 刻度盘（外圈）随望远镜转、游标盘（内圈）随载物台转 —— 游标零线压到的
 *   刻度是两者之差，不是望远镜的绝对方位（与 2D 版 fenguangji.html 的
 *   relativeAngle 同一套算法）。
 */
const dialAngle = (scopeAz, stageAz) => normDeg(scopeAz - stageAz);

// ═══════════════════════════════════════════ 状态
const state = {
  exp: 'adjust',
  // ── 实验 01 调节
  step: 1,
  // ★ 初始状态故意是"没调好"的：一进来四步全绿的话，这个实验就没有可做的事了
  eyepiece: 0.55,     // 目镜位置 −1..1
  focus: -0.62,       // 望远镜物镜调焦 −1..1
  scopeTilt: 4.5,     // 望远镜俯仰 / ′
  stageTilt: -3.0,    // 载物台调平 / ′
  face: 'A',          // 当前对着的面
  collimator: 0.48,   // 平行光管狭缝套筒 −1..1
  // ── 显示
  showGreen: true,
  showSodium: true,
  showGrid: true,
  // ── 实验 02
  stageAz: 120,       // 棱镜方位 / °（120° = 顶角 A 正对光源）
  scopeCoarse: 8,     // 望远镜粗调 / °
  scopeFine: 0,       // 望远镜微调 / ′
  apexMethod: 'self', // 测顶角方法：'self' 自准直法 / 'reflect' 平行光法（反射法）
  prismLocked: false, // 三棱镜是否已锁定（平行光法：锁定后才允许开钠光灯）
  sodiumOn2: false,   // 实验 02 里的钠光灯开关（独立于 01，受锁定约束）
};

const DEFAULTS = { ...state };

/** 记录：当前一组的两个面 + 已保存的多次测量 */
const rec = {
  apex: { A: null, B: null },   // 当前组：{ a, b, mean, method }（a/b 是左右游标）
  runs: [],                     // 已保存的每次测量 { a1, b1, a2, b2, A }
};

const EXP_META = {
  adjust: { title: '实验 01 · 调整分光仪', ctrl: '调节操作台', view: 'iso' },
  apex: { title: '实验 02 · 测三棱镜顶角', ctrl: '顶角测量台', view: 'scope' },
};

// ═══════════════════════════════════════════ DOM
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

// ═══════════════════════════════════════════ 模块实例
const bench = new SpectroBench($('#stage'));
const scopeField = new ScopeField($('[data-scope-view]'));
const vernier = new VernierDial($('[data-vernier-view]'));
// ★ 双游标：度盘读数显微镜同时显示游标 Ⅰ（左）和游标 Ⅱ（右）的放大读数
const vernier2 = new VernierDial($('[data-vernier-view2]'));

// ═══════════════════════════════════════════ 小工具
const setT = (name, val) => {
  const el = $(`[data-t="${name}"]`);
  if (el) el.innerHTML = val;
};

function setStatus(text, kind = 'ok') {
  const chip = $('[data-status]');
  const t = $('[data-status-text]');
  if (t) t.textContent = text;
  chip?.classList.toggle('is-busy', kind === 'busy');
  chip?.classList.toggle('is-off', kind === 'off');
}

function renderHud(items) {
  const el = $('[data-hud]');
  if (!el) return;
  el.innerHTML = items.map((it) => `
    <div class="hud-item ${it.cls || ''}">
      <span>${it.label}</span>
      <div><b>${it.value}</b>${it.unit ? `<i>${it.unit}</i>` : ''}</div>
    </div>
  `).join('');
}

function setJudge(name, text, kind = '') {
  const el = $(`[data-judge="${name}"]`);
  if (!el) return;
  // 判定条里可能嵌 <b>，这里整体替换内容但保留 ::before 的点
  el.innerHTML = text;
  el.classList.remove('ok', 'bad');
  if (kind) el.classList.add(kind);
}

/** 望远镜当前方位（度） */
/**
 * 粗调滑杆量程 −160°…+160°。
 * ★ 内部 state.scopeCoarse 仍存 0~360 的方位（物理量），滑杆显示的是**有向角**：
 *   0~160 → 本身；200~360 → 减 360（= −160~0）。±160 之外正好是平行光管占的那段，
 *   所以滑杆物理上就够不到"会撞上"的区间。
 */
const COARSE_LIM = 160;
const coarseSigned = (az) => {
  const t = normDeg(az);
  return t > 180 ? t - 360 : t;
};
const coarseToAz = (v) => normDeg(Math.max(-COARSE_LIM, Math.min(COARSE_LIM, v)));

const scopeAzNow = () => normDeg(state.scopeCoarse + state.scopeFine / 60);

/** 把望远镜搬到某个方位（自动拆成粗调 + 微调，保证 1′ 精度） */
function setScopeAz(target) {
  const t = scopeAzClamp(normDeg(target));
  let coarse = Math.floor(t / 0.5) * 0.5;
  let fine = Math.round((t - coarse) * 60);
  if (fine >= 30) { coarse += 0.5; fine = 0; }
  coarse = scopeAzClamp(normDeg(coarse));
  state.scopeCoarse = normDeg(coarse);
  state.scopeFine = fine;
  const sc = $('[data-slider="scopeCoarse"]');
  const sf = $('[data-slider="scopeFine"]');
  if (sc) sc.value = coarseSigned(state.scopeCoarse);
  if (sf) sf.value = fine;
}

// ═══════════════════════════════════════════ 实验 01：调节
function computeAdjust() {
  const errA = state.scopeTilt + state.stageTilt;   // 面 A 的竖直偏差 / ′
  const errB = state.scopeTilt - state.stageTilt;   // 面 B：载物台倾斜使它反向
  const err = state.face === 'A' ? errA : errB;

  const reticleBlur = Math.abs(state.eyepiece) * 3.4;
  const imgBlur = Math.abs(state.focus) * 3.4;
  const slitBlur = Math.abs(state.collimator) * 2.8;
  const slitW = 1.5 + Math.abs(state.collimator) * 7;

  const okReticle = Math.abs(state.eyepiece) <= 0.08;
  const okFocus = okReticle && Math.abs(state.focus) <= 0.08;
  const okLevel = okFocus && Math.abs(state.scopeTilt) <= 0.45 && Math.abs(state.stageTilt) <= 0.45;
  const okCollim = okLevel && Math.abs(state.collimator) <= 0.08;

  // 当前该做第几步
  const step = !okReticle ? 1 : !okFocus ? 2 : !okLevel ? 3 : !okCollim ? 4 : 4;
  state.step = step;

  const aligned = Math.abs(err) <= ALIGN_TOL;

  return {
    bench: {
      scopeAz: 0,
      stageAz: 0,
      scopeTilt: state.scopeTilt,
      stageTilt: state.stageTilt,
      eyepiece: state.eyepiece,
      focus: state.focus,
      collimator: state.collimator,
      mirror: true,
      prism: false,
      sodiumOn: state.showSodium,
      greenOn: state.showGreen,
      deltaOut: 0,
      reflectOn: false,
    },
    scope: {
      mode: 'adjust',
      greenAnchor: 'upper',
      reticleBlur,
      target: true,
      green: {
        dx: 0,
        dy: err,
        blur: imgBlur,
        alpha: state.showGreen ? 1 : 0,
      },
      lines: null,
      // ★ 第 4 步「平行光管调焦」需要看到**钠黄狭缝像**，否则没有判据可调。
      //   狭缝像位置：望远镜转到对准平行光管（方位 0，此处默认对准）时，
      //   狭缝像落在视场中心；宽度随 collimator 变化（没调好就宽）。
      slit: {
        dx: 0,
        w: slitW,
        blur: slitBlur,
        alpha: state.showSodium ? 1 : 0,
      },
      badge: `像偏差 ${err >= 0 ? '+' : ''}${err.toFixed(1)}′`,
      hint: aligned ? '像与上叉丝重合 ✓' : (Math.abs(err) > 20 ? '像已跑出视场' : '调节中'),
      hintOk: aligned,
    },
    badge: aligned ? '自准直已对正' : '未对正',
    tag: `面 ${state.face}　偏差 ${err >= 0 ? '+' : ''}${err.toFixed(1)}′`,
    hud: [
      { label: '当前步骤', value: `${step} / 4`, cls: 'accent' },
      { label: '望远镜俯仰 t', value: fmt(state.scopeTilt, 1), unit: '′', cls: 'amber' },
      { label: '载物台偏角 p', value: fmt(state.stageTilt, 1), unit: '′' },
      { label: `面 ${state.face} 偏差`, value: `${err >= 0 ? '+' : ''}${fmt(err, 1)}`, unit: '′', cls: Math.abs(err) <= ALIGN_TOL ? 'mint' : 'rose' },
      { label: '叉丝清晰度', value: okReticle ? '清晰' : '模糊', cls: okReticle ? 'mint' : '' },
    ],
    data: () => {
      setT('adj-1', okReticle ? '清晰 ✓' : `模糊（${fmt(Math.abs(state.eyepiece) * 100, 0)} %）`);
      setT('adj-2', okFocus ? '清晰 ✓' : `模糊（${fmt(Math.abs(state.focus) * 100, 0)} %）`);
      setT('adj-3a', `${errA >= 0 ? '+' : ''}${fmt(errA, 1)}′`);
      setT('adj-3b', `${errB >= 0 ? '+' : ''}${fmt(errB, 1)}′`);
      setT('adj-4', `宽 ${fmt(slitW, 1)}′`);
      renderSteps({ okReticle, okFocus, okLevel, okCollim });
      const done = [okReticle, okFocus, okLevel, okCollim].filter(Boolean).length;
      const rb = $('[data-result="adj"]');
      if (rb) rb.textContent = `${done} / 4`;
      const rs = $('[data-result="adj-sub"]');
      if (rs) {
        rs.textContent = done === 4 ? '光路已调好，可以开始测量'
          : done === 0 ? '按左侧步骤逐项完成' : `还差第 ${step} 步`;
      }
    },
  };
}

let lastSteps = [false, false, false, false];
function renderSteps(flags) {
  const arr = [flags.okReticle, flags.okFocus, flags.okLevel, flags.okCollim];
  arr.forEach((ok, i) => {
    const el = $(`[data-step="${i + 1}"]`);
    if (!el) return;
    el.classList.toggle('is-done', ok);
    el.classList.toggle('is-active', !ok && (i === 0 || arr[i - 1]));
    const idx = el.querySelector('.idx');
    if (idx) idx.textContent = ok ? '✓' : String(i + 1);
  });
  lastSteps = arr;
}

// ═══════════════════════════════════════════ 实验 02：顶角
function computeApex() {
  const scopeAz = scopeAzNow();
  const [nA, nB] = faceNormals(state.stageAz);
  const isSelf = state.apexMethod === 'self';
  // 目标方向：自准直法 = 面法线（绿十字像）；平行光法 = 钠光在面上的反射方向（钠光像）
  const tA = isSelf ? nA : reflectAzimuth(nA);
  const tB = isSelf ? nB : reflectAzimuth(nB);
  const dA = deltaDeg(scopeAz, tA);
  const dB = deltaDeg(scopeAz, tB);
  const near = Math.abs(dA) <= Math.abs(dB) ? 'A' : 'B';
  const dx = (near === 'A' ? dA : dB) * 60;      // ′
  const inField = Math.abs(dx) <= FIELD_HALF;
  const aligned = Math.abs(dx) <= ALIGN_TOL;

  const r = readDualVernier(dialAngle(scopeAz, state.stageAz));
  const imgName = isSelf ? '绿十字像' : '钠光反射像';

  return {
    bench: {
      scopeAz,
      stageAz: state.stageAz,
      scopeTilt: 0,
      stageTilt: 0,
      eyepiece: 0,
      focus: 0,
      collimator: 0,
      mirror: false,
      prism: true,
      // ★ 光源开关按方法区分：自准直法只用望远镜小灯的绿光（钠光灯关闭），
      //   平行光法用钠光经平行光管照射棱镜（钠光灯打开、小灯关闭）。
      //   ★ 平行光法的钠光灯受"锁定三棱镜"约束：未锁定时不能点亮（真实操作里
      //     要先放好棱镜、锁定载物台，再开灯，否则顶角没对准光源就白照了）。
      sodiumOn: isSelf ? false : (state.prismLocked && state.sodiumOn2),
      greenOn: isSelf ? state.showGreen : false,
      deltaOut: 0,
      reflectOn: !isSelf,   // ★ 平行光法要画钠光在棱镜面上的反射
    },
    scope: {
      mode: isSelf ? 'apex' : 'apex-reflect',
      greenAnchor: 'center',
      reticleBlur: 0,
      target: false,
      green: isSelf ? {
        dx,
        dy: 0,
        blur: 0,
        alpha: inField && state.showGreen ? 1 : 0,
      } : null,
      lines: isSelf ? null : (inField ? [{ dx, w: 1.6, alpha: 1 }] : null),
      slit: null,
      badge: inField ? `面 ${near} · ${imgName}偏差 ${dx >= 0 ? '+' : ''}${dx.toFixed(1)}′` : '不在视场内',
      hint: !inField ? `转动望远镜寻找${imgName}（面 AB ≈ ${fmt(tA, 0)}° / 面 AC ≈ ${fmt(tB, 0)}°）`
        : aligned ? `面 ${near} 已对正 ✓` : `面 ${near}：再走 ${Math.abs(dx).toFixed(1)}′`,
      hintOk: aligned,
    },
    badge: inField ? `面 ${near}` : '—',
    tag: `θ = ${fmtVernier(r.a)}　（面 ${near} · ${isSelf ? '自准直' : '反射'}）`,
    hud: [
      // ★ fmtVernier 吃的是 readVernier 的 {deg,min}，r.mean 是裸的度数 ——
      //   喂错了会打出 NaN°NaN′。度数用 fmtDMS。
      { label: '度盘读数 θ', value: fmtDMS(r.mean), cls: 'accent' },
      { label: '游标 Ⅰ', value: fmtVernier(r.a) },
      { label: '游标 Ⅱ', value: fmtVernier(r.b) },
      { label: `面 ${near} 偏差`, value: inField
        ? `${dx >= 0 ? '+' : ''}${fmt(dx, 1)}`
        : `${dx >= 0 ? '+' : ''}${fmt(dx / 60, 2)}`, unit: inField ? '′' : '°', cls: aligned ? 'mint' : 'amber' },
      { label: '棱镜方位 φ', value: fmt(state.stageAz, 1), unit: '°' },
    ],
    data: () => {
      setT('ap-v1', fmtVernier(r.a));
      setT('ap-v2', fmtVernier(r.b));
      setT('ap-span', fmt(deltaDeg(r.b.total, r.a.total + 180) * 60, 1));
      setT('ap-mean', fmtDMS(r.mean));
      setT('ap-nA', fmtDM(tA, 0));
      setT('ap-nB', fmtDM(tB, 0));
      setJudge('apex-align',
        inField
          ? `${imgName}${aligned ? '<b>已与叉丝重合</b>' : `偏差 <b>${dx >= 0 ? '+' : ''}${fmt(dx, 1)}′</b>`}　（面 ${near}）`
          : `${imgName}<b>不在视场内</b>，转动粗调滑杆搜索`,
        aligned ? 'ok' : '');
      // ★ 两面都记满会立刻入表并清空当前组，所以这里最多只有一面
      const gotA = !!rec.apex.A;
      const gotB = !!rec.apex.B;
      const k = rec.runs.length + 1;
      if (gotA || gotB) {
        const one = gotA ? rec.apex.A : rec.apex.B;
        setJudge('apex',
          `第 <b>${k}</b> 次：${gotA ? '面 AB' : '面 AC'} 已记（${fmtVernier(one.a)} / ${fmtVernier(one.b)}）`
          + `<span class="j-sub">转去对<b>${gotA ? '面 AC' : '面 AB'}</b>，记完自动算出 A</span>`, 'ok');
      } else if (rec.runs.some((r) => r.method === state.apexMethod)) {
        const cnt = rec.runs.filter((r) => r.method === state.apexMethod).length;
        setJudge('apex', `已测 <b>${cnt}</b> 次<span class="j-sub">对好面 AB 再记下一次</span>`, 'ok');
      } else {
        setJudge('apex', '把像与叉丝对齐后点「记录」<span class="j-sub">两个面都记完 = 完成一次测量</span>', '');
      }
    },
  };
}

function recordApex(which) {
  const scopeAz = scopeAzNow();
  const [nA, nB] = faceNormals(state.stageAz);
  const isSelf = state.apexMethod === 'self';
  const tA = isSelf ? nA : reflectAzimuth(nA);
  const tB = isSelf ? nB : reflectAzimuth(nB);
  const target = which === 'A' ? tA : tB;
  const dx = deltaDeg(scopeAz, target) * 60;
  if (Math.abs(dx) > ALIGN_TOL) {
    setStatus(`面 ${which === 'A' ? 'AB' : 'AC'} 还没对正（偏差 ${fmt(Math.abs(dx), 1)}′）`, 'off');
    setTimeout(() => setStatus('系统就绪'), 1600);
    return;
  }
  const r = readDualVernier(dialAngle(scopeAz, state.stageAz));
  rec.apex[which] = { a: r.a, b: r.b, mean: r.mean, method: state.apexMethod };

  // ★ 两面都记完 = 完成一次测量：按教材口径用**四个原始读数**算 A，并入表
  if (rec.apex.A && rec.apex.B) {
    const { A, B } = rec.apex;
    const isSelf = state.apexMethod === 'self';
    const a1 = A.a.total;
    const b1 = A.b.total;
    const a2 = B.a.total;
    const b2 = B.b.total;
    const apex = isSelf ? apexFromSelf4(a1, b1, a2, b2) : apexFromReflection4(a1, b1, a2, b2);
    rec.runs.push({ a1, b1, a2, b2, A: apex, method: state.apexMethod });
    rec.apex.A = null; rec.apex.B = null;          // 清空，等下一次
    renderApexTable();
    recompute();
    setStatus(`第 ${rec.runs.length} 次测量完成：A = ${fmt(apex, 3)}°`);
    setTimeout(() => setStatus('系统就绪'), 2000);
    return;
  }

  renderApexTable();
  recompute();
  setStatus(`已记录面 ${which === 'A' ? 'AB' : 'AC'}：${fmtVernier(r.a)} / ${fmtVernier(r.b)}`);
  setTimeout(() => setStatus('系统就绪'), 1600);
}

/** 自动测 n 次：把望远镜依次转到两个面的目标方位，读双游标，记满 n 组 */
function autoApexRuns(n = 5) {
  const isSelf = state.apexMethod === 'self';
  const [nA, nB] = faceNormals(state.stageAz);
  const tA = isSelf ? nA : reflectAzimuth(nA);
  const tB = isSelf ? nB : reflectAzimuth(nB);
  if (!isSelf && !state.prismLocked) {
    setStatus('平行光法要先锁定三棱镜', 'off');
    setTimeout(() => setStatus('系统就绪'), 1800);
    return;
  }
  const keep = state.scopeCoarse;
  for (let k = 0; k < n; k++) {
    const ra = readDualVernier(dialAngle(tA, state.stageAz));
    const rb = readDualVernier(dialAngle(tB, state.stageAz));
    // 每次测量带一点到位误差（模拟人眼对线）：±0.6′
    const jitter = () => (Math.random() - 0.5) * 1.2 / 60;
    const a1 = normDeg(ra.a.total + jitter());
    const b1 = normDeg(ra.b.total + jitter());
    const a2 = normDeg(rb.a.total + jitter());
    const b2 = normDeg(rb.b.total + jitter());
    const apex = isSelf ? apexFromSelf4(a1, b1, a2, b2) : apexFromReflection4(a1, b1, a2, b2);
    rec.runs.push({ a1, b1, a2, b2, A: apex, method: state.apexMethod });
  }
  state.scopeCoarse = keep;
  rec.apex.A = null; rec.apex.B = null;
  renderApexTable();
  recompute();
  setStatus(`已自动测 ${n} 次，共 ${rec.runs.length} 组`);
  setTimeout(() => setStatus('系统就绪'), 2200);
}

function undoRun() {
  // 撤销当前方法的最后一条（另一种方法的数据保留）
  for (let i = rec.runs.length - 1; i >= 0; i--) {
    if (rec.runs[i].method === state.apexMethod) { rec.runs.splice(i, 1); break; }
  }
  renderApexTable();
  recompute();
  setStatus('已撤销最近一次测量');
  setTimeout(() => setStatus('系统就绪'), 1400);
}

function clearRuns() {
  rec.runs = rec.runs.filter((r) => r.method !== state.apexMethod);
  rec.apex.A = null; rec.apex.B = null;
  renderApexTable();
  recompute();
}

/** 度分简写（表格用）：334°47′ */
function dmOf(x) {
  const t = normDeg(x);
  let d = Math.floor(t + 1e-9);
  let m = Math.round((t - d) * 60);
  if (m >= 60) { m -= 60; d += 1; }
  return `${d}°${String(m).padStart(2, '0')}′`;   // 不补前导空格：表格里 6 列要挤得下
}

function renderApexTable() {
  const tb = $('[data-apex-table]');
  if (!tb) return;

  // ★ 按方法分开：教材要求两种方法各测一组，混在一张表里算平均没有意义
  const mine = rec.runs.filter((r) => r.method === state.apexMethod);
  const n = mine.length;
  tb.innerHTML = n
    ? mine.map((r, i) => `<tr>
        <td>${i + 1}</td>
        <td class="mono">${dmOf(r.a1)}</td>
        <td class="mono">${dmOf(r.b1)}</td>
        <td class="mono">${dmOf(r.a2)}</td>
        <td class="mono">${dmOf(r.b2)}</td>
        <td class="mono"><b>${fmt(r.A, 3)}</b></td>
      </tr>`).join('')
    : '<tr><td colspan="6" class="empty">还没有测量记录</td></tr>';

  const vals = mine.map((r) => r.A).filter((v) => Number.isFinite(v));
  const mean = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : NaN;
  const sd = stdDev(vals);
  const phi = n
    ? mine.reduce((acc, r) => acc + (turnOf(r.a1, r.a2) + turnOf(r.b1, r.b2)) / 2, 0) / n
    : NaN;

  setT('ap-n', `${n} 次`);
  setT('ap-n2', String(n));
  setT('ap-run', String(n + 1));

  const A = $('[data-result="A"]');
  const As = $('[data-result="A-sub"]');
  if (A) A.innerHTML = Number.isFinite(mean) ? `${fmt(mean, 3)}<small>°</small>` : '—';
  if (As) {
    As.textContent = !vals.length ? '尚未测量'
      : vals.length === 1 ? '再测 1 次才能算标准差'
        : `A = (${fmt(mean, 3)} ± ${fmt(sd, 3)})°，n = ${vals.length}`;
  }

  setT('ap-dtheta', Number.isFinite(phi) ? fmt(phi, 3) : '—');
  setT('ap-A', Number.isFinite(mean) ? fmt(mean, 3) : '—');
  setT('ap-sigma', Number.isFinite(sd) ? fmt(sd, 3) : '—');
  setT('ap-ATrue', fmt(INSTR.prismA, 2));
  setT('ap-Aerr', Number.isFinite(mean) ? fmt(Math.abs(mean - INSTR.prismA) * 60, 1) : '—');
}

// ═══════════════════════════════════════════ 统一刷新
function recompute() {
  let spec;
  if (state.exp === 'adjust') spec = computeAdjust();
  else spec = computeApex();

  bench.update(spec.bench);
  scopeField.setState(spec.scope);

  const r = readDualVernier(dialAngle(spec.bench.scopeAz, spec.bench.stageAz));
  vernier.setState({ theta: r.a.total });
  // ★ 游标 Ⅱ 与游标 Ⅰ 相隔 180°，读的是同一度盘的另一侧
  vernier2.setState({ theta: r.b.total });

  renderHud(spec.hud);
  $('[data-hud-tag]').textContent = EXP_META[state.exp].title;
  $('[data-hud-state]').textContent = spec.tag;
  $('[data-scope-badge]').textContent = spec.badge || '—';
  $('[data-vernier-badge]').textContent = fmtVernier(r.a);
  $('[data-vernier-read]').textContent = fmtVernier(r.a);
  // ★ 游标 Ⅱ 的读数与分解
  $('[data-vernier2-badge]').textContent = fmtVernier(r.b);
  $('[data-vernier2-read]').textContent = fmtVernier(r.b);
  {
    const bd = Math.floor(r.b.base + 1e-9);
    const bm = Math.round((r.b.base - bd) * 60);
    const dec = $('[data-vernier2-decomp]');
    if (dec) dec.textContent = `主尺 ${bd}°${String(bm).padStart(2, '0')}′ + 游标 ${r.b.k}′`;
  }
  // 读数的**分解过程**：主尺越过的格 + 游标对齐格号 × 1′。这是本实验最需要
  // 学生练的一步，只给结果等于把答案送出去。
  {
    const bd = Math.floor(r.a.base + 1e-9);
    const bm = Math.round((r.a.base - bd) * 60);
    const dec = $('[data-vernier-decomp]');
    if (dec) dec.textContent = `主尺 ${bd}°${String(bm).padStart(2, '0')}′ + 游标 ${r.a.k}′`;
  }

  spec.data?.();
  updateControlLabels();
  syncStepEnabled();
}

function updateControlLabels() {
  const set = (k, v) => {
    const el = $(`[data-val="${k}"]`);
    if (el) el.textContent = v;
  };
  set('eyepiece', fmt(state.eyepiece, 2));
  set('focus', fmt(state.focus, 2));
  set('scopeTilt', fmt(state.scopeTilt, 1));
  set('stageTilt', fmt(state.stageTilt, 1));
  set('collimator', fmt(state.collimator, 2));
  set('stageAz', fmt(state.stageAz, 1));
  set('scopeCoarse', fmt(coarseSigned(state.scopeCoarse), 1));
  set('scopeFine', fmt(state.scopeFine, 0));
  const fn = $('[data-face-name]');
  if (fn) fn.textContent = `面 ${state.face === 'A' ? 'A' : 'B'}`;
}

/** 实验 02 的方法切换（自准直法 / 平行光法）。切换后清掉旧的顶角记录 */
function bindApexMethod() {
  const wrap = $('[data-apex-method]');
  if (!wrap) return;
  wrap.addEventListener('click', (e) => {
    const b = e.target.closest('[data-method]');
    if (!b) return;
    const m = b.dataset.method;
    if (state.apexMethod === m) return;
    state.apexMethod = m;
    $$('[data-method]', wrap).forEach((x) => x.classList.toggle('is-active', x === b));
    // 换了方法，之前的读数含义不同，强制清空
    rec.apex.A = null; rec.apex.B = null;
    // 锁定与钠灯状态随方法重置（自准直法不需要钠灯）
    state.prismLocked = false;
    state.sodiumOn2 = false;
    syncPrismLockUI();
    renderApexTable();
    recompute();
    setStatus(m === 'self' ? '已切换到自准直法' : '已切换到平行光法');
    setTimeout(() => setStatus('系统就绪'), 1200);
  });
}

/** 同步"锁定三棱镜"按钮与载物台滑杆、钠灯开关的可用状态 */
function syncPrismLockUI() {
  const lockBtn = $('[data-action="lock-prism"]');
  const unlockBtn = $('[data-action="unlock-prism"]');
  const stageSlider = $('[data-slider="stageAz"]');
  const sodiumBtn = $('[data-action="toggle-sodium2"]');
  const isReflect = state.apexMethod === 'reflect';

  if (stageSlider) stageSlider.disabled = state.prismLocked;
  if (lockBtn) lockBtn.style.display = state.prismLocked ? 'none' : '';
  if (unlockBtn) unlockBtn.style.display = state.prismLocked ? '' : 'none';
  if (sodiumBtn) {
    sodiumBtn.classList.toggle('is-on', state.sodiumOn2);
    // 平行光法未锁定 → 钠灯禁用；自准直法根本用不到钠灯
    sodiumBtn.disabled = !isReflect || !state.prismLocked;
  }
}

/** 锁定 / 解锁三棱镜（平行光法必须锁定了才能开钠灯） */
function bindPrismLock() {
  $('[data-action="lock-prism"]')?.addEventListener('click', () => {
    state.prismLocked = true;
    syncPrismLockUI();
    recompute();
    setStatus('已锁定三棱镜（顶角正对光源）');
    setTimeout(() => setStatus('系统就绪'), 1400);
  });
  $('[data-action="unlock-prism"]')?.addEventListener('click', () => {
    state.prismLocked = false;
    state.sodiumOn2 = false;   // 解锁同时把钠灯关掉
    syncPrismLockUI();
    recompute();
    setStatus('已解锁三棱镜');
    setTimeout(() => setStatus('系统就绪'), 1200);
  });
  $('[data-action="toggle-sodium2"]')?.addEventListener('click', () => {
    if (!state.prismLocked || state.apexMethod !== 'reflect') {
      setStatus('请先锁定三棱镜，再打开钠光灯', 'off');
      setTimeout(() => setStatus('系统就绪'), 1600);
      return;
    }
    state.sodiumOn2 = !state.sodiumOn2;
    syncPrismLockUI();
    recompute();
    setStatus(state.sodiumOn2 ? '钠光灯已打开' : '钠光灯已关闭');
    setTimeout(() => setStatus('系统就绪'), 1200);
  });
}

// ═══════════════════════════════════════════ 绑定：滑杆
function bindSliders() {  const map = {
    eyepiece: (v) => { state.eyepiece = v; },
    focus: (v) => { state.focus = v; },
    scopeTilt: (v) => { state.scopeTilt = v; },
    stageTilt: (v) => { state.stageTilt = v; },
    collimator: (v) => { state.collimator = v; },
    stageAz: (v) => {
      // 锁定后载物台不能再转
      if (state.prismLocked) { syncPrismLockUI(); return; }
      state.stageAz = v;
    },
    scopeCoarse: (v) => {
      // v 是滑杆上的**有向角**（−160…+160），先换成 0~360 方位，再挡一次禁区
      const vv = scopeAzClamp(coarseToAz(v));
      state.scopeCoarse = vv;
      const el = $('[data-slider="scopeCoarse"]');
      const sv = coarseSigned(vv);
      if (el && Math.abs(parseFloat(el.value) - sv) > 1e-9) el.value = sv;
    },
    scopeFine: (v) => { state.scopeFine = v; },
  };
  for (const [k, apply] of Object.entries(map)) {
    const el = $(`[data-slider="${k}"]`);
    if (!el) continue;
    el.addEventListener('input', () => { apply(parseFloat(el.value)); recompute(); });
  }

  // ★ 粗调滑杆两端的 ◀ ▶：一次 0.5°（与滑杆 step 一致）。学生用鼠标拖 360° 的滑杆
  //   很难精确落格，点箭头才能"一格一格"地挪。
  $$('[data-step]').forEach((b) => {
    b.addEventListener('click', () => {
      const k = b.dataset.step;
      const el = $(`[data-slider="${k}"]`);
      if (!el || el.disabled) return;
      const dir = Number(b.dataset.dir) || 0;
      const cur = parseFloat(el.value);
      if (k === 'scopeCoarse') {
        // 有向角：两端卡在 ±160°，中间不做 0/360 折返
        const next = Math.max(-COARSE_LIM, Math.min(COARSE_LIM, cur + dir * 0.5));
        map[k](next);
        el.value = String(coarseSigned(state.scopeCoarse));
      } else {
        map[k](normDeg(cur + dir * 0.5));
        el.value = String(state.stageAz);
      }
      recompute();
    });
  });
}

/** 步进箭头的可用性跟随滑杆（载物台锁定时一起禁用） */
function syncStepEnabled() {
  $$('[data-step]').forEach((b) => {
    const el = $(`[data-slider="${b.dataset.step}"]`);
    b.disabled = !el || el.disabled;
  });
}

/** 望远镜方位角禁区：平行光管在 −z（方位 180°），望远镜绕中心转不能压上去 */
const SCOPE_DEAD = [COARSE_LIM, 360 - COARSE_LIM];   // 160°~200°：平行光管占的那一段
function scopeAzClamp(a) {
  const t = normDeg(a);
  if (t > SCOPE_DEAD[0] && t < SCOPE_DEAD[1]) {
    // 取离得近的那一端
    return (t - SCOPE_DEAD[0]) < (SCOPE_DEAD[1] - t) ? SCOPE_DEAD[0] : SCOPE_DEAD[1];
  }
  return t;
}

// ═══════════════════════════════════════════ 实验 02/03 的"仪器已调好"前置
// 四个调节量（目镜、调焦、望远镜俯仰、载物台调平、平行光管）只在实验 01 里能调。
// 进 02/03 时按"已调好"取值，同时把学生当前（没调好的）位置存下来，回 01 再还原。
const ADJ_KEYS = ['eyepiece', 'focus', 'scopeTilt', 'stageTilt', 'collimator'];
let adjustBackup = null;

function syncAdjSliders() {
  for (const k of ADJ_KEYS) {
    const el = $(`[data-slider="${k}"]`);
    if (el) el.value = state[k];
  }
}

function stashAdjust(exp) {
  const alreadyIdeal = ADJ_KEYS.every((k) => Math.abs(state[k]) < 1e-6);
  if (alreadyIdeal) return;
  if (!adjustBackup) adjustBackup = { exp, v: {} };
  if (adjustBackup.exp !== exp) return;
  for (const k of ADJ_KEYS) adjustBackup.v[k] = state[k];
  for (const k of ADJ_KEYS) state[k] = 0;
  syncAdjSliders();
}

function restoreAdjust() {
  if (!adjustBackup) return;
  for (const k of ADJ_KEYS) state[k] = adjustBackup.v[k] ?? 0;
  adjustBackup = null;
  syncAdjSliders();
}

// ═══════════════════════════════════════════ 绑定：实验切换
function switchExp(exp) {
  state.exp = exp;

  $$('.exp-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.exp === exp));
  $$('[data-exp-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.expPane === exp));

  bench.setMode(exp);

  // 度盘读数显微镜只在 02/03 有意义（01 不用读数）
  const vInset = $('[data-vernier-stack]');   // ★ 整栈一起隐藏（原来只藏了游标 Ⅰ）
  if (vInset) vInset.style.display = exp === 'adjust' ? 'none' : '';

  if (exp === 'apex') {
    // ★ 02 的前提是"仪器已调节完毕"：平行光管没调焦的话谱线永远是散的，
    //   而这个实验又没有调焦的旋钮。所以进来时把四个调节量按调好处理，
    //   同时把原来的（没调好的）值存起来 —— 回实验 01 时还原，01 仍然有事可做。
    stashAdjust(exp);
    state.stageAz = 120;
    // ★ 望远镜预置到第一个目标面（面 AB）附近，但**故意留一点偏差**：
    //   自准直法的目标 = 面法线 120°，平行光法 = 反射光 60°。
    //   预置到目标前方约 6°，学生一转就能看到绿十字像 / 钠光反射像，
    //   知道目标在哪，再精确对准 —— 否则一进来像在视场外，学生无从下手。
    const [nA0] = faceNormals(state.stageAz);
    const tA0 = state.apexMethod === 'self' ? nA0 : reflectAzimuth(nA0);
    state.scopeCoarse = normDeg(tA0 - 6);
    state.scopeFine = 0;
    state.prismLocked = false;
    state.sodiumOn2 = false;
    $('[data-slider="stageAz"]').value = 120;
    $('[data-slider="scopeCoarse"]').value = coarseSigned(state.scopeCoarse);
    $('[data-slider="scopeFine"]').value = 0;
    $('[data-slider="stageAz"]').disabled = false;
    syncPrismLockUI();
  } else {
    restoreAdjust();
  }

  $('[data-ctrl-title]').textContent = EXP_META[exp].ctrl;
  bench.setView(EXP_META[exp].view);

  recompute();
  setStatus('已切换实验');
  setTimeout(() => setStatus('系统就绪'), 1200);
}

// ═══════════════════════════════════════════ 绑定：视角 / 开关
function bindViews() {
  $$('[data-view-btns]').forEach((wrap) => {
    wrap.addEventListener('click', (e) => {
      const b = e.target.closest('[data-view]');
      if (!b) return;
      $$('[data-view]', wrap).forEach((x) => x.classList.toggle('is-active', x === b));
      bench.setView(b.dataset.view);
    });
  });
}

function bindToggles() {
  $$('[data-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      btn.classList.toggle('is-on');
      const on = btn.classList.contains('is-on');
      const key = btn.dataset.toggle;
      if (key === 'showGreen') state.showGreen = on;
      if (key === 'showSodium') state.showSodium = on;
      if (key === 'showGrid') {
        state.showGrid = on;
        bench.grid.visible = on;
        bench.floor.visible = on;
      }
      recompute();
    });
  });
}

// ═══════════════════════════════════════════ 绑定：动作
function bindActions() {
  $('[data-action="swap-face"]')?.addEventListener('click', () => {
    state.face = state.face === 'A' ? 'B' : 'A';
    bench.rotateMirrorFace();   // 3D 平面镜转 180° 换面（带动画）
    recompute();
    setStatus(`已转到面 ${state.face}`);
    setTimeout(() => setStatus('系统就绪'), 1200);
  });

  $('[data-action="record-apexA"]')?.addEventListener('click', () => recordApex('A'));
  $('[data-action="record-apexB"]')?.addEventListener('click', () => recordApex('B'));

  $('[data-action="auto-apex"]')?.addEventListener('click', () => autoApexRuns(5));
  $('[data-action="undo-apex"]')?.addEventListener('click', undoRun);
  $('[data-action="clear-apex"]')?.addEventListener('click', () => {
    clearRuns();
    setStatus('已清空顶角记录');
    setTimeout(() => setStatus('系统就绪'), 1200);
  });

  $('[data-action="reset"]')?.addEventListener('click', () => {
    Object.assign(state, DEFAULTS);
    adjustBackup = null; // 否则 switchExp 会把重置前的旧值还原回来
    // 界面上所有滑杆同步回默认
    for (const k of ['eyepiece', 'focus', 'scopeTilt', 'stageTilt', 'collimator',
      'stageAz', 'scopeCoarse', 'scopeFine']) {
      const el = $(`[data-slider="${k}"]`);
      if (el) el.value = k === 'scopeCoarse' ? coarseSigned(state[k]) : state[k];
    }
    rec.apex.A = null; rec.apex.B = null;
    renderApexTable();
    state.exp = 'adjust';
    $('[data-slider="stageAz"]').disabled = false;
    switchExp('adjust');
    setStatus('已恢复默认状态');
    setTimeout(() => setStatus('系统就绪'), 1400);
  });
}

// ═══════════════════════════════════════════ Tab / 弹窗
function bindMisc() {
  $$('.tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      $$('.tab').forEach((t) => t.classList.toggle('is-active', t === tab));
      $$('.tab-pane').forEach((p) => p.classList.toggle('is-active', p.dataset.pane === tab.dataset.tab));
    });
  });

  const modal = $('[data-modal]');
  $('[data-toggle-help]')?.addEventListener('click', () => { modal.hidden = false; });
  $('[data-close-modal]')?.addEventListener('click', () => { modal.hidden = true; });
  modal?.addEventListener('click', (e) => { if (e.target === modal) modal.hidden = true; });

  window.addEventListener('resize', () => {
    bench.resize();
    scopeField.resize();
    vernier.resize();
    vernier2.resize();
  });

  window.addEventListener('keydown', (e) => {
    if (e.target.matches('input, textarea')) return;
    if (e.code === 'Space') {
      e.preventDefault();
      bench.paused = !bench.paused;
      setStatus(bench.paused ? '动画已暂停' : '系统就绪', bench.paused ? 'off' : 'ok');
    }
  });
}

// ═══════════════════════════════════════════ 主题
function applyTheme(name, { persist = true } = {}) {
  const n = name === 'light' ? 'light' : 'dark';
  applyTokens(n);
  document.documentElement.dataset.theme = n;
  if (persist) saveTheme(n);
  if (bench && bench.applyTheme) bench.applyTheme(n);
  syncThemeBtn(n);
  recompute();
  scopeField.draw();
  vernier.draw();
}

function syncThemeBtn(name = theme.name) {
  const b = $('[data-toggle-theme]');
  if (!b) return;
  const light = name === 'light';
  b.classList.toggle('is-on', light);
  b.textContent = light ? '浅色主题' : '深色主题';
  b.title = light ? '当前：浅色主题（点击切回深色）' : '当前：深色主题（点击切到浅色）';
}

function bindTheme() {
  const b = $('[data-toggle-theme]');
  if (!b) return;
  b.addEventListener('click', () => {
    const next = theme.name === 'light' ? 'dark' : 'light';
    applyTheme(next);
    setStatus(`已切换到${next === 'light' ? '浅色' : '深色'}主题`);
    setTimeout(() => setStatus('系统就绪'), 1200);
  });
}

// ═══════════════════════════════════════════ 启动
function boot() {
  bindSliders();
  bindApexMethod();
  bindPrismLock();
  bindViews();
  bindToggles();
  bindActions();
  bindMisc();
  bindTheme();
  $('[data-exp-switch]')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-exp]');
    if (b) switchExp(b.dataset.exp);
  });

  applyTheme(savedTheme(), { persist: false });
  renderApexTable();
  // ★ 开机把滑杆拉到 state 的真实值：HTML 里的 value 只是占位，不与 DEFAULTS 同步的话
  //   会出现"滑杆停在 20°、望远镜其实在 8°"，第一次点箭头还会跳一下。
  for (const k of ['eyepiece', 'focus', 'scopeTilt', 'stageTilt', 'collimator',
    'stageAz', 'scopeCoarse', 'scopeFine']) {
    const el = $(`[data-slider="${k}"]`);
    if (el) el.value = k === 'scopeCoarse' ? coarseSigned(state[k]) : state[k];
  }

  // 初始状态：实验 01，望远镜/载物台都是偏的（否则第一步就没有可调的东西）
  state.exp = 'adjust';
  recompute();
  setTimeout(() => {
    bench.resize();
    scopeField.resize();
    vernier.resize();
    vernier2.resize();
  }, 80);

  const params = new URLSearchParams(location.search);
  const wantExp = params.get('exp');
  if (wantExp && EXP_META[wantExp]) switchExp(wantExp);

  const modal = $('[data-modal]');
  if (params.has('skipintro')) {
    modal.hidden = true;
  } else if (!sessionStorage.getItem('spec-lab-seen')) {
    modal.hidden = false;
    sessionStorage.setItem('spec-lab-seen', '1');
  } else {
    modal.hidden = true;
  }
}

boot();

// 暴露给自动化验证
window.__spec = {
  state, rec, bench, scopeField, vernier, vernier2,
  recompute, switchExp, applyTheme, theme,
  recordApex, setScopeAz, scopeAzNow, scopeAzClamp, syncStepEnabled,
};
