/**
 * 迈克尔逊干涉仪 · 等倾干涉 —— 主控制器
 * 串联：物理引擎 → 三维光路 → 观察屏视场 / 强度剖面 → 数据面板 → 三个子实验
 */
import {
  INSTR, D_DEFAULT,
  fmt, fmtSigned, wlMM, clamp,
  ringRadius, ringsInView, centerOrder, ringCenter, visibility, beatPeriod,
  fringeCount, lambdaFromCount, dLambdaFromBeat, lambdaResult, dLambdaResult,
  readD, alignment,
} from './core/michelson.js';
import { MichelsonBench } from './scene/bench.js';
import { FringeView, ProfilePlot } from './ui/fringes.js';
import { theme, applyTokens, savedTheme, saveTheme } from './ui/theme.js';
import { Dial } from './ui/dial.js';
import { enhanceRange, bindStepper } from './ui/finetune.js';

// ═══════════════════════════════════════════ 状态
const state = {
  exp: 'adjust',
  dCoarse: D_DEFAULT,   // mm
  dFine: 0,             // μm（微调手轮）
  ax: 1.20,             // M2 水平倾角 / ′ —— 初始故意没调好
  ay: -0.85,            // M2 竖直倾角 / ′
  showBeam: true,
  showScreen: true,
  showGrid: true,
};
const DEFAULTS = { ...state };

/** 微调手轮的行程与灵敏档（μm）。±500 μm 正好跨过钠光双线的一个拍周期（289 μm）。 */
const DFINE_LIM = 500;
const D_MIN = 0.05;   // 厚度下限 / mm —— d 不能为负，粗调靠近 0 时微调下限跟着抬
let dial = null;

const rec = {
  wave: [],      // [{ dd, n, lambda }]
  minima: [],    // [{ d, v }]
  start: null,   // 数环起点 / mm
};

const EXP_META = {
  adjust: { title: '实验 01 · 调节与观察', ctrl: '调节操作台', view: 'iso' },
  wave: { title: '实验 02 · 数环测波长', ctrl: '波长测量台', view: 'screen' },
  doublet: { title: '实验 03 · 钠光双线', ctrl: '双线测量台', view: 'screen' },
};

// ═══════════════════════════════════════════ DOM
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

const bench = new MichelsonBench($('#stage'));
const fringeView = new FringeView($('[data-fringe-view]'));
const profile = new ProfilePlot($('[data-profile-view]'));

// ═══════════════════════════════════════════ 小工具
const currentD = () => state.dCoarse + state.dFine / 1000;
const currentLambda = () => (state.exp === 'doublet' ? INSTR.lambdaNa : INSTR.lambdaHeNe);
const isNa = () => state.exp === 'doublet';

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
const flash = (text, kind = 'ok', ms = 1600) => {
  setStatus(text, kind);
  setTimeout(() => setStatus('系统就绪'), ms);
};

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
  el.innerHTML = text;
  el.classList.remove('ok', 'bad');
  if (kind) el.classList.add(kind);
}

// ═══════════════════════════════════════════ 实验 01：调节与观察
function computeAdjust(d) {
  const a = alignment({ d, axMin: state.ax, ayMin: state.ay });
  const r1 = ringRadius(1, d);
  const r10 = ringRadius(10, d);

  const steps = [a.bright, a.inView, a.centered];
  const done = steps.filter(Boolean).length;
  const step = !a.bright ? 1 : !a.inView ? 2 : !a.centered ? 3 : 3;

  let hint = '同心圆环已居中 ✓';
  let hintOk = true;
  if (!a.bright) { hint = '条纹太稀：把 d 调到 1~3 mm'; hintOk = false; }
  else if (!a.inView) { hint = '环心在屏外：转 M2 螺钉把圆环拉回来'; hintOk = false; }
  else if (!a.centered) { hint = `环心偏 ${fmt(a.offset, 1)} mm（容差 ${fmt(INSTR.centerTol, 1)}）`; hintOk = false; }

  const badge = `${a.nRings} 环 · V ${a.vis.toFixed(2)}`;

  return {
    bench: {
      d, axMin: state.ax, ayMin: state.ay,
      source: 'hene', showBeam: state.showBeam, screenOn: state.showScreen,
    },
    fringe: {
      d, axMin: state.ax, ayMin: state.ay,
      lambdaNm: INSTR.lambdaHeNe, dLambdaNm: 0,
      badge, hint, hintOk,
      showReticle: true, showCenter: true,
    },
    profile: { d, axMin: state.ax, ayMin: state.ay, lambdaNm: INSTR.lambdaHeNe, dLambdaNm: 0 },
    badge,
    tag: `环心偏移 ${fmt(a.offset, 1)} mm`,
    hud: [
      { label: 'd 读数', value: fmt(readD(d), 4), unit: 'mm', cls: 'accent' },
      { label: '中心级次 k₀', value: fmt(centerOrder(d), 0) },
      { label: '环心偏移', value: fmt(a.offset, 1), unit: 'mm', cls: a.centered ? 'mint' : 'rose' },
      { label: '可见度 V', value: a.vis.toFixed(2) },
      { label: '屏内环数', value: `${a.nRings}` },
    ],
    data: () => {
      setT('adj-1', a.bright ? '有 ✓' : '太稀');
      setT('adj-2', a.inView ? '在屏内 ✓' : '在屏外');
      setT('adj-3', a.centered ? '居中 ✓' : `偏 ${fmt(a.offset, 1)} mm`);
      setT('adj-n', `${a.nRings}`);
      setT('adj-v', a.vis.toFixed(3));
      setT('adj-2d', fmt(2 * d, 4));
      setT('adj-k0', fmt(centerOrder(d), 0));
      setT('adj-r1', fmt(r1, 3));
      setT('adj-r10', fmt(r10, 3));
      setT('adj-c', `(${fmtSigned(a.center.x, 2)}, ${fmtSigned(a.center.y, 2)})`);
      renderSteps(steps);
      setJudge('align',
        a.inView
          ? `环心偏移 <b>${fmt(a.offset, 2)} mm</b>${a.centered ? '（已居中）' : `（屏半径 ${INSTR.screenR} mm）`}`
          : `环心在屏外 <b>${fmt(a.offset, 1)} mm</b>，转动 M2 螺钉把它拉回来`,
        a.centered ? 'ok' : '');
      setJudge('rings', `屏内 <b>${a.nRings}</b> 条圆环　中心级次 <b>${fmt(centerOrder(d), 0)}</b>`,
        a.nRings >= 5 ? 'ok' : '');

      const rb = $('[data-result="adj"]');
      if (rb) rb.textContent = `${done} / 3`;
      const rs = $('[data-result="adj-sub"]');
      if (rs) {
        rs.textContent = done === 3 ? '圆环已居中，可以开始测量'
          : done === 0 ? '先让屏上出现条纹' : `还差第 ${step} 步`;
      }
    },
  };
}

let lastSteps = [false, false, false];
function renderSteps(flags) {
  const arr = [flags[0], flags[1], flags[2]];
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

// ═══════════════════════════════════════════ 实验 02：数环测波长
function computeWave(d) {
  const d1 = rec.start;
  const dd = d1 == null ? 0 : Math.abs(d - d1);
  const nReal = d1 == null ? 0 : fringeCount(dd);
  const N = Math.round(nReal);
  const nRings = ringsInView(d);

  // ★ 记录完一组后 rec.start 会被清空 —— 判据不能因此退回"尚未记录起点"，
  //   否则学生刚点完「记录终点」，界面看上去像什么都没发生（会以为按钮坏了）。
  const nGrp = rec.wave.length;
  const last = nGrp ? rec.wave[nGrp - 1] : null;

  const badge = d1 == null
    ? (nGrp ? `已记 ${nGrp} 组 · λ ${fmt(last.lambda, 1)} nm` : '等待记录起点')
    : `N = ${N}`;
  const hint = d1 == null
    ? (nGrp ? `第 ${nGrp} 组已记录（λ = ${fmt(last.lambda, 1)} nm），点「记录起点」测下一组`
            : '先点「记录起点」，再转微调手轮')
    : `已移动 ${fmt(dd, 4)} mm · 计数 ${N} 条`;

  return {
    bench: {
      d, axMin: 0, ayMin: 0,
      source: 'hene', showBeam: state.showBeam, screenOn: state.showScreen,
    },
    fringe: {
      d, axMin: 0, ayMin: 0,
      lambdaNm: INSTR.lambdaHeNe, dLambdaNm: 0,
      badge, hint, hintOk: d1 != null || nGrp > 0,
      showReticle: true, showCenter: true,
    },
    profile: { d, axMin: 0, ayMin: 0, lambdaNm: INSTR.lambdaHeNe, dLambdaNm: 0 },
    badge,
    tag: d1 == null
      ? (nGrp ? `${nGrp} 组已记录 · λ ${fmt(last.lambda, 1)} nm` : '未开始计数')
      : `Δd = ${fmt(dd, 4)} mm · N = ${N}`,
    hud: [
      { label: 'd 读数', value: fmt(readD(d), 4), unit: 'mm', cls: 'accent' },
      { label: '|Δd|', value: d1 == null ? '—' : fmt(dd, 4), unit: 'mm', cls: 'amber' },
      { label: '条纹计数 N', value: d1 == null ? '—' : `${N}`, unit: '条', cls: 'mint' },
      { label: '中心级次 k₀', value: fmt(centerOrder(d), 0) },
      { label: '屏内环数', value: `${nRings}` },
    ],
    data: () => {
      setT('w-d', fmt(readD(d), 4));
      setT('w-d1', d1 == null ? '—' : fmt(readD(d1), 4));
      setT('w-dd', d1 == null ? '—' : fmt(dd, 4));
      setT('w-n', d1 == null ? '—' : `${N}`);
      setT('w-k0', fmt(centerOrder(d), 0));
      setT('w-rings', `${nRings}`);

      let txt;
      let kind = '';
      if (d1 == null) {
        txt = nGrp
          ? `第 <b>${nGrp}</b> 组已记录：λ = <b>${fmt(last.lambda, 1)}</b> nm
             　→ 点「① 记录起点」测下一组`
          : '尚未记录起点　→ 点「① 记录起点」开始';
        if (nGrp) kind = 'ok';
      } else {
        const need = 20 - N;
        txt = `起点 <b>${fmt(readD(d1), 4)}</b> → 当前 <b>${fmt(readD(d), 4)}</b> mm，
               已计 <b>${N}</b> 条环${need > 0 ? `（还差 ${need} 条才够下限）` : ' ✓'}`;
        if (need <= 0) kind = 'ok';
      }
      setJudge('count', txt, kind);
    },
  };
}

// ═══════════════════════════════════════════ 实验 03：钠光双线
function computeDoublet(d) {
  const V = visibility(d, INSTR.lambdaNa, INSTR.dLambdaNa);
  const beat = beatPeriod();
  const nRings = ringsInView(d, INSTR.f, INSTR.lambdaNa);
  const near = V < 0.25;

  const badge = `V = ${V.toFixed(2)}`;
  const hint = near ? '条纹几乎消失 ✓ 可以记录' : `继续转手轮找"最模糊"处（还差 V ${V.toFixed(2)}）`;

  return {
    bench: {
      d, axMin: 0, ayMin: 0,
      source: 'na', showBeam: state.showBeam, screenOn: state.showScreen,
    },
    fringe: {
      d, axMin: 0, ayMin: 0,
      lambdaNm: INSTR.lambdaNa, dLambdaNm: INSTR.dLambdaNa,
      badge, hint, hintOk: near,
      showReticle: true, showCenter: true,
    },
    profile: { d, axMin: 0, ayMin: 0, lambdaNm: INSTR.lambdaNa, dLambdaNm: INSTR.dLambdaNa },
    badge,
    tag: `V = ${V.toFixed(2)}`,
    hud: [
      { label: 'd 读数', value: fmt(readD(d), 4), unit: 'mm', cls: 'accent' },
      { label: '可见度 V', value: V.toFixed(2), cls: near ? 'mint' : 'amber' },
      { label: '拍周期', value: fmt(beat, 4), unit: 'mm' },
      { label: '已记录极小', value: `${rec.minima.length}` },
      { label: '屏内环数', value: `${nRings}` },
    ],
    data: () => {
      setT('b-d', fmt(readD(d), 4));
      setT('b-v', V.toFixed(3));
      setT('b-beat', fmt(beat, 4));
      setT('b-near', near ? '是 ✓' : '否');
      setT('b-rings', `${nRings}`);
      setJudge('min', `可见度 V = <b>${V.toFixed(3)}</b>${near ? '　（接近消失）' : '　（还没到极小）'}`,
        near ? 'ok' : '');
    },
  };
}

// ═══════════════════════════════════════════ 统一刷新
function recompute() {
  const d = currentD();
  const spec = state.exp === 'adjust' ? computeAdjust(d)
    : state.exp === 'wave' ? computeWave(d) : computeDoublet(d);

  bench.update(spec.bench);
  fringeView.setState(spec.fringe);
  profile.setState(spec.profile);

  renderHud(spec.hud);
  $('[data-hud-tag]').textContent = EXP_META[state.exp].title;
  $('[data-hud-state]').textContent = spec.tag;
  $('[data-fringe-badge]').textContent = spec.badge || '—';
  $('[data-profile-badge]').textContent = state.exp === 'doublet'
    ? `V ${visibility(d, INSTR.lambdaNa, INSTR.dLambdaNa).toFixed(2)}`
    : state.exp === 'wave' && rec.start != null
      ? `N ${Math.round(fringeCount(Math.abs(d - rec.start)))}`
      : '—';

  spec.data?.();
  updateControlLabels();
}

function updateControlLabels() {
  const set = (k, v) => {
    const el = $(`[data-val="${k}"]`);
    if (el) el.textContent = v;
  };
  set('ax', fmtSigned(state.ax, 2));
  set('ay', fmtSigned(state.ay, 2));
  set('dCoarse', fmt(state.dCoarse, 3));
  set('dFine', fmtSigned(state.dFine, 1));
  setT('d-now', fmt(readD(currentD()), 4));
  const j = $('[data-judge="d"]');
  if (j) j.classList.toggle('ok', true);
}

// ═══════════════════════════════════════════ 记录：测波长
function markStart() {
  const had = rec.start != null;
  rec.start = currentD();
  recompute();
  flash(had
    ? `起点已更新 d₁ = ${fmt(readD(rec.start), 4)} mm`
    : `已记录起点 d₁ = ${fmt(readD(rec.start), 4)} mm　转手轮数够 20 条环再记终点`);
}

function markEnd() {
  if (rec.start == null) {
    flash(rec.wave.length
      ? `上一组已记录 —— 测下一组请先点「① 记录起点」`
      : '请先点「① 记录起点」', 'off');
    return;
  }
  const d2 = currentD();
  const dd = Math.abs(d2 - rec.start);
  const N = Math.round(fringeCount(dd));
  if (N < 20) {
    flash(`只移了 ${N} 条环（Δd = ${fmt(dd, 4)} mm）—— 下限 20 条，继续转手轮`, 'off');
    return;
  }
  const lam = lambdaFromCount(dd, N);
  rec.wave.push({ dd, n: N, lambda: lam, d1: rec.start, d2 });
  rec.start = null;
  renderWaveTable();     // 结果表 + 平均值 / 误差一并刷新
  recompute();
  flash(`第 ${rec.wave.length} 组已记录：λ = ${fmt(lam, 1)} nm`);
}

function renderWaveTable() {
  const tb = $('[data-wave-table]');
  if (!tb) return;
  if (!rec.wave.length) {
    tb.innerHTML = '<tr><td>—</td><td class="mono">—</td><td class="mono">—</td><td class="mono">—</td></tr>';
  } else {
    tb.innerHTML = rec.wave.map((r, i) => `<tr${i === rec.wave.length - 1 ? ' class="pick"' : ''}>
      <td>${i + 1}</td>
      <td class="mono">${fmt(r.dd, 4)}</td>
      <td class="mono">${r.n}</td>
      <td class="mono">${fmt(r.lambda, 1)}</td>
    </tr>`).join('');
  }

  const box = $('[data-result="lam"]');
  const sub = $('[data-result="lam-sub"]');
  const vals = rec.wave.map((r) => r.lambda);
  const has = vals.length > 0;
  const mean = has ? vals.reduce((a, b) => a + b, 0) / vals.length : NaN;
  const sd = vals.length > 1
    ? Math.sqrt(vals.reduce((s, v) => s + (v - mean) ** 2, 0) / (vals.length - 1)) : NaN;
  const ua = vals.length > 1 ? sd / Math.sqrt(vals.length) : NaN;

  if (box) box.innerHTML = has ? `${fmt(mean, 1)}<small>nm</small>` : '—';
  if (sub) sub.textContent = has ? `共 ${vals.length} 组 · 真值 ${fmt(INSTR.lambdaHeNe, 1)} nm` : '尚未测定';
  setT('w-mean', has ? fmt(mean, 1) : '—');
  setT('w-true', fmt(INSTR.lambdaHeNe, 1));
  setT('w-err', has ? fmt(((mean - INSTR.lambdaHeNe) / INSTR.lambdaHeNe) * 100, 2) : '—');
  setT('w-ua', Number.isFinite(ua) ? fmt(ua, 2) : '—');
}

// ═══════════════════════════════════════════ 记录：钠双线极小
function markMin() {
  const d = currentD();
  const V = visibility(d, INSTR.lambdaNa, INSTR.dLambdaNa);
  if (V > 0.30) {
    flash(`还没到极小（V = ${V.toFixed(2)}），继续转手轮`, 'off');
    return;
  }
  if (rec.minima.some((m) => Math.abs(m.d - d) < 0.02)) {
    flash('这个位置已经记录过了', 'off');
    return;
  }
  rec.minima.push({ d, v: V });
  rec.minima.sort((a, b) => a.d - b.d);
  renderMinTable();
  recompute();
  flash(`已记录极小位置 d = ${fmt(readD(d), 4)} mm（V = ${V.toFixed(2)}）`);
}

function renderMinTable() {
  const tb = $('[data-min-table]');
  if (!tb) return;
  if (!rec.minima.length) {
    tb.innerHTML = '<tr><td>—</td><td class="mono">—</td><td class="mono">—</td></tr>';
  } else {
    tb.innerHTML = rec.minima.map((m, i) => `<tr>
      <td>${i + 1}</td><td class="mono">${fmt(readD(m.d), 4)}</td><td class="mono">${m.v.toFixed(3)}</td>
    </tr>`).join('');
  }

  const box = $('[data-result="dlam"]');
  const sub = $('[data-result="dlam-sub"]');
  const pairs = [];
  for (let i = 1; i < rec.minima.length; i++) {
    const dd = rec.minima[i].d - rec.minima[i - 1].d;
    if (dd > 0.05) pairs.push({ dd, dl: dLambdaFromBeat(dd, INSTR.lambdaNa) });
  }
  const mean = pairs.length ? pairs.reduce((a, b) => a + b.dl, 0) / pairs.length : NaN;

  if (box) box.innerHTML = pairs.length ? `${fmt(mean, 3)}<small>nm</small>` : '—';
  if (sub) sub.textContent = pairs.length
    ? `共 ${pairs.length} 组 · 真值 ${fmt(INSTR.dLambdaNa, 2)} nm` : '至少记录两个极小位置';
  setT('b-dd', pairs.length ? fmt(pairs[pairs.length - 1].dd, 4) : '—');
  setT('b-dlam', Number.isFinite(mean) ? fmt(mean, 3) : '—');
  setT('b-true', fmt(INSTR.dLambdaNa, 2));
  setT('b-err', Number.isFinite(mean)
    ? fmt(((mean - INSTR.dLambdaNa) / INSTR.dLambdaNa) * 100, 2) : '—');
}

// ═══════════════════════════════════════════ 绑定：滑杆 + 微调手轮
function bindSliders() {
  // ★ 微调手轮是**增量式虚拟鼓轮**，不是 range（原因见 ui/dial.js 文件头）：
  //   原生 range 的 1 px 固定跨 (max−min)/轨道宽 = 0.48 μm ≈ 1.5 环，
  //   手一抖就吞吐七八条 —— 改 step 治不了，它管的是取整刻度，不是映射。
  //   手轮走 Δd += −dy × 灵敏档，拖 1 px 永远只走 1 格。
  dial = new Dial($('[data-dial="dFine"]'), {
    min: -DFINE_LIM, max: DFINE_LIM,
    grid: 0.1,            // 与真实鼓轮最小分度一致，读数永远是一位小数
    stepPerPx: 0.1,       // 默认最细档：1 px = 0.1 μm ≈ 1/3 环
    revPerMm: 0.5,        // 鼓轮一圈 = 0.5 mm
    value: state.dFine,
    onInput: (v) => { state.dFine = v; recompute(); },
  });

  const map = {
    ax: (v) => { state.ax = v; },
    ay: (v) => { state.ay = v; },
    dCoarse: (v) => {
      state.dCoarse = v;
      dial.setMin(Math.max(-DFINE_LIM, Math.min(0, (D_MIN - v) * 1000)));
    },
  };
  for (const [k, apply] of Object.entries(map)) {
    const el = $(`[data-slider="${k}"]`);
    if (!el) continue;
    el.addEventListener('input', () => {
      apply(parseFloat(el.value));
      recompute();
    });
  }

  // ── 精修四件套（方案二）──
  // 三根 range（αx / αy / 粗调）没有手轮那样的增量映射，补四条细调入口：
  //   ① 按住轨道改成相对拖动（点一下不再跳到鼠标位置）
  //   ② ←/→ ±1 格、PgUp/PgDn ±10 格、Home/End 到端点
  //   ③ 滚轮 1 格（Shift ×10）
  //   ④ ◀ ▶ 按钮：单击 1 格、长按 320 ms 后自动重复
  $$('.fine-row').forEach((row) => {
    const el = row.querySelector('[data-slider]');
    if (!el) return;
    const fine = enhanceRange(el);
    row.querySelectorAll('[data-step-dir]').forEach((b) =>
      bindStepper(b, (n) => fine.step(n), parseFloat(b.dataset.stepDir)));
  });

  // 手轮的 ◀ ▶：一步 = 一个最小分度 0.1 μm（数环时点 3 下吞吐一条）
  $$('[data-dial-step]').forEach((b) =>
    bindStepper(b, (n) => dial.stepOnce(n), parseFloat(b.dataset.dialStep)));
}

/** 把 state 写回所有滑杆（切实验 / 重置 / 脚本调用时用） */
function syncSliders() {
  for (const k of ['ax', 'ay', 'dCoarse']) {
    const el = $(`[data-slider="${k}"]`);
    if (el) el.value = state[k];
  }
  if (dial) {
    // 粗调换了位置，微调的可用下限要跟着走（d 不能为负）
    dial.setMin(Math.max(-DFINE_LIM, Math.min(0, (D_MIN - state.dCoarse) * 1000)));
    dial.setValue(state.dFine);
  }
}

// ═══════════════════════════════════════════ 绑定：实验切换
function switchExp(exp) {
  state.exp = exp;

  $$('.exp-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.exp === exp));
  $$('[data-exp-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.expPane === exp));

  // 每个实验的仪器初态
  state.dCoarse = D_DEFAULT;
  state.dFine = 0;
  if (exp === 'adjust') {
    // 01 故意留一点倾角：一进来就是"弧"，学生才有事可做
    state.ax = 1.20;
    state.ay = -0.85;
  } else {
    // 02/03 是测量类实验，按"仪器已调好"处理（环心居中）
    state.ax = 0;
    state.ay = 0;
  }
  rec.start = null;
  syncSliders();

  $('[data-ctrl-title]').textContent = EXP_META[exp].ctrl;
  bench.setView(EXP_META[exp].view);

  recompute();
  renderWaveTable();
  renderMinTable();
  flash('已切换实验', 'ok', 1200);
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
      if (key === 'showBeam') state.showBeam = on;
      if (key === 'showScreen') state.showScreen = on;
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
  $('[data-action="mark-start"]')?.addEventListener('click', markStart);
  $('[data-action="mark-end"]')?.addEventListener('click', markEnd);
  $('[data-action="clear-wave"]')?.addEventListener('click', () => {
    rec.wave = [];
    rec.start = null;
    renderWaveTable();
    recompute();
    flash('已清空波长记录');
  });

  $('[data-action="mark-min"]')?.addEventListener('click', markMin);
  $('[data-action="clear-min"]')?.addEventListener('click', () => {
    rec.minima = [];
    renderMinTable();
    recompute();
    flash('已清空极小位置记录');
  });

  $('[data-action="reset"]')?.addEventListener('click', () => {
    Object.assign(state, DEFAULTS);
    rec.wave = [];
    rec.minima = [];
    rec.start = null;
    syncSliders();
    renderWaveTable();
    renderMinTable();
    state.exp = 'adjust';
    switchExp('adjust');
    flash('已恢复默认状态', 'ok', 1400);
  });
}

// ═══════════════════════════════════════════ Tab / 弹窗 / 主题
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

  // 画中画的折叠 / 展开
  $$('[data-fold]').forEach((b) => {
    b.addEventListener('click', () => {
      const panel = b.closest('.fringe-inset, .profile-inset');
      if (!panel) return;
      const folded = panel.classList.toggle('is-folded');
      b.textContent = folded ? '▸' : '▾';
      // 画布在 display:none 时量到 0，展开后必须重新量一次
      if (!folded) { fringeView.resize(); profile.resize(); }
    });
  });

  window.addEventListener('resize', () => {
    bench.resize();
    fringeView.resize();
    profile.resize();
    if (dial) dial.resize();
  });
}

function applyTheme(name, { persist = true } = {}) {
  const n = name === 'light' ? 'light' : 'dark';
  applyTokens(n);
  document.documentElement.dataset.theme = n;
  if (persist) saveTheme(n);
  if (bench && bench.applyTheme) bench.applyTheme(n);
  if (dial) dial.draw();
  syncThemeBtn(n);
  recompute();
  fringeView.draw();
  profile.draw();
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
    flash(`已切换到${next === 'light' ? '浅色' : '深色'}主题`, 'ok', 1200);
  });
}

// ═══════════════════════════════════════════ 启动
function boot() {
  bindSliders();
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
  renderWaveTable();
  renderMinTable();

  state.exp = 'adjust';
  recompute();
  setTimeout(() => {
    bench.resize();
    fringeView.resize();
    profile.resize();
    if (dial) dial.resize();   // 面板布局落定后再量一次（构造时可能还没拿到宽度）
  }, 80);

  const params = new URLSearchParams(location.search);
  const wantExp = params.get('exp');
  if (wantExp && EXP_META[wantExp]) switchExp(wantExp);

  const modal = $('[data-modal]');
  if (params.has('skipintro')) {
    modal.hidden = true;
  } else if (!sessionStorage.getItem('mi-lab-seen')) {
    modal.hidden = false;
    sessionStorage.setItem('mi-lab-seen', '1');
  } else {
    modal.hidden = true;
  }
}

boot();

// 暴露给自动化验证
window.__mi = {
  state, rec, bench, fringeView, profile,
  get dial() { return dial; },
  recompute, switchExp, applyTheme, theme,
  currentD, markStart, markEnd, markMin,
  syncSliders,
};
