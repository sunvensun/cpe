/**
 * 冷却法测金属的比热容 —— 主控制器
 * 物理引擎（core/calorimetry.js）→ 3D 装置（scene/bench.js）→ 数据表 / 曲线 / 判据
 *
 * 四个子实验
 *   01 装样与加热：选样品 → 称质量 → 入炉 → 升温到 100 ℃ → 取出放上冷却架
 *   02 冷却曲线：每 30 s 同时读两只样品的温度，30~540 s 共 18 组
 *   03 比热容：在 T* 处对两条曲线作切线，c_x = c_Cu·(m_Cu/m_x)·(dT/dt)_Cu/(dT/dt)_x
 *   04 结果：与公认值比较、不确定度、误差来源
 */
import {
  INSTR, MAT_NAME, SAMPLE_MATS, VOL, areaOf, massOf, massReading, tempAt,
  samplePoint, fitCooling, tangentOf, specificHeat, relErr, heatCapacity, clamp,
} from './core/calorimetry.js';
import { HeatBench } from './scene/bench.js';
import { MiniChart } from './ui/chart.js';
import { theme, applyTokens, savedTheme, saveTheme } from './ui/theme.js';

const HEAT_SEC = 4;                    // 升温演示 4 s（真实 5~8 min）
const MAT_TXT = { Fe: '铁', Al: '铝' };

// ═══════════════════════════════════════════ 状态
const state = {
  exp: 'setup',
  mat: 'Al',
  phase: 'pan',        // pan | furnace | heating | soak | cooling | done
  weighed: false,
  weighing: false,
  mCu: 0,              // g
  mx: 0,               // g
  Tfurn: INSTR.Tamb,
  heat: 0,
  heatT0: 0,
  t: 0,                // 冷却时间 s（记录到哪）
  tDisp: 0,            // 屏显时间（缓动）
  Tstar: INSTR.Tstar,
  mText: '',
  tCu: INSTR.Tamb,
  tx: INSTR.Tamb,
};

/** rec.pts = [{ t, TCu, Tx }] */
const rec = { pts: [] };

const EXP_META = {
  setup: { title: '实验 01 · 装样与加热', ctrl: '样品与加热', view: 'iso' },
  cool: { title: '实验 02 · 冷却曲线', ctrl: '冷却与记录', view: 'rack' },
  calc: { title: '实验 03 · 比热容', ctrl: '取切线、算结果', view: 'rack' },
  result: { title: '实验 04 · 结果', ctrl: '结果与误差', view: 'iso' },
};

// ═══════════════════════════════════════════ DOM
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const setT = (k, txt) => $$(`[data-t="${k}"]`).forEach((el) => { el.textContent = txt; });
const setH = (k, html) => $$(`[data-t="${k}"]`).forEach((el) => { el.innerHTML = html; });

const bench = new HeatBench($('#stage'));
const chart = new MiniChart($('[data-chart="main"]'), {
  xLabel: 't / s', yLabel: 'T / ℃', color: 'mint',
  autoScale: true, xZero: true,
  xTickFormat: (v) => v.toFixed(0),
  yTickFormat: (v) => v.toFixed(0),
});

// ═══════════════════════════════════════════ 派生
const nPts = () => rec.pts.length;
const full = () => nPts() >= INSTR.nPts;

/** 两条曲线（按记录顺序） */
function seriesCu() { return rec.pts.map((p) => ({ t: p.t, T: p.TCu })); }
function seriesX() { return rec.pts.map((p) => ({ t: p.t, T: p.Tx })); }

/** 两条曲线的指数拟合 + T* 处的切线 */
function tangents() {
  const fitCu = fitCooling(seriesCu());
  const fitX = fitCooling(seriesX());
  return {
    fitCu, fitX,
    cu: tangentOf(fitCu, state.Tstar),
    x: tangentOf(fitX, state.Tstar),
  };
}

/** 比热容（含不确定度） */
function result() {
  const { cu, x } = tangents();
  const has = Number.isFinite(cu.slope) && Number.isFinite(x.slope) && state.mCu > 0 && state.mx > 0;
  if (!has) return { cu, x, c: NaN, u: NaN, relU: NaN, ratio: NaN, err: NaN, ok: false };
  const r = specificHeat({
    mCu: state.mCu, mx: state.mx,
    sCu: cu.slope, sx: x.slope, seCu: cu.se || 0, sex: x.se || 0,
  });
  return { cu, x, ...r, err: relErr(r.c, INSTR.cRef[state.mat]), ok: true };
}

// ═══════════════════════════════════════════ 渲染
function renderAll() {
  renderReadout();
  renderParams();
  renderTable();
  renderTangent();
  renderResult();
  renderJudges();
  renderControls();
  renderChart();
}

function renderReadout() {
  setT('rd-Tcu', state.tCu.toFixed(1));
  setT('rd-Tx', state.tx.toFixed(1));
  setT('rd-Tf', state.Tfurn.toFixed(0));
  setT('rd-t', String(Math.round(state.t)));
  const st = state.phase === 'pan' ? (state.weighed ? '待装炉' : '待称量')
    : state.phase === 'furnace' ? '已装炉'
      : state.phase === 'heating' ? '升温中'
        : state.phase === 'soak' ? '已到温'
          : state.phase === 'cooling' ? (nPts() ? '冷却测量中' : '冷却中')
            : '测量完成';
  setT('rd-st', st);
}

function renderParams() {
  setT('p-mat', MAT_TXT[state.mat]);
  setT('p-vol', (VOL * 1e6).toFixed(3));
  setT('p-mcu', state.weighed ? state.mCu.toFixed(2) : '—');
  setT('p-mx', state.weighed ? state.mx.toFixed(2) : '—');
  setT('p-area', (areaOf() * 1e4).toFixed(2));
  setT('p-tamb', INSTR.Tamb.toFixed(1));
  const step = $('[data-step]');
  if (step && !state.weighed) {
    step.innerHTML = '① 先点「称量」，把两只样品的质量记下来；② 放入炉膛、升温到 100 ℃；'
      + '③ 取出放上冷却架，进入 02 记录冷却曲线。';
  } else if (step) {
    step.innerHTML = state.phase === 'pan' ? '质量记好了，下一步「放入炉膛」。'
      : state.phase === 'furnace' ? '样品已在炉膛里，点「升温到 100 ℃」。'
        : state.phase === 'heating' ? '炉子在升温，等样品透热。'
          : state.phase === 'soak' ? '到温了，点「取出，放上冷却架」——取出即开始计时。'
            : state.phase === 'cooling' ? '去 02 逐组记录（每 30 s 一组）。'
              : '数据齐了，去 03 取切线算比热容。';
  }
}

function renderTable() {
  const tb = $('[data-rows="rec"]');
  if (tb) {
    tb.innerHTML = rec.pts.map((p, i) => {
      const cur = Math.abs(p.t - state.tDisp) < 1;
      const d = p.TCu - p.Tx;
      return `<tr class="${cur ? 'is-current' : ''}">
        <td class="mono">${p.t}</td>
        <td class="mono">${p.TCu.toFixed(1)}</td>
        <td class="mono">${p.Tx.toFixed(1)}</td>
        <td class="mono">${(d >= 0 ? '+' : '') + d.toFixed(1)}</td>
      </tr>`;
    }).join('') || '<tr><td colspan="4" style="color:var(--txt-2)">还没有记录</td></tr>';
  }
  setT('rec-badge', `${nPts()} / ${INSTR.nPts}`);
}

function renderTangent() {
  const { cu, x, fitCu, fitX } = tangents();
  const tb = $('[data-rows="tan"]');
  if (tb) {
    const row = (name, fit, r) => `<tr>
      <td class="mono">${name}</td>
      <td class="mono">${Number.isFinite(fit.tau) ? fit.n : '—'}</td>
      <td class="mono">${Number.isFinite(fit.tau) ? fit.tau.toFixed(0) : '—'}</td>
      <td class="mono">${Number.isFinite(r.slope) ? r.slope.toFixed(4) : '—'}</td>
      <td class="mono">${Number.isFinite(fit.r2) ? fit.r2.toFixed(5) : '—'}</td>
    </tr>`;
    tb.innerHTML = row('铜（标准）', fitCu, cu) + row(MAT_TXT[state.mat], fitX, x);
  }
  setT('win-badge', `T* = ${state.Tstar.toFixed(0)} ℃`);

  const r = result();
  setT('q-mr', state.mx > 0 ? (state.mCu / state.mx).toFixed(4) : '—');
  setT('q-sr', Number.isFinite(r.cu.slope) ? (r.cu.slope / r.x.slope).toFixed(4) : '—');
  setT('q-c', r.ok ? r.c.toFixed(1) : '—');
}

function renderResult() {
  const r = result();
  const ref = INSTR.cRef[state.mat] || NaN;
  const name = MAT_TXT[state.mat];
  setT('r-mat', name);
  setT('r-mat2', name);
  for (const [k, v] of [['r-c', r.c], ['r-c2', r.c], ['r-u', r.u], ['r-u2', r.u]]) {
    setT(k, Number.isFinite(v) ? v.toFixed(1) : '—');
  }
  setT('r-ru2', Number.isFinite(r.relU) ? (r.relU * 100).toFixed(2) : '—');
  setT('r-ref', String(ref));
  setT('r-ref2', String(ref));
  setT('r-err', Number.isFinite(r.err) ? r.err.toFixed(2) : '—');
  setT('r-err2', Number.isFinite(r.err) ? r.err.toFixed(2) : '—');
  setT('r-mc', Number.isFinite(heatCapacity(state.mat)) ? (heatCapacity(state.mat)).toFixed(1) : '—');

  const c1 = $('[data-concl]');
  const c2 = $('[data-concl2]');
  const txt = r.ok
    ? `${name}的比热容 <b>c = ${r.c.toFixed(1)} ± ${r.u.toFixed(1)} J/(kg·K)</b>`
      + `（u<sub>r</sub> = ${(r.relU * 100).toFixed(2)} %），公认值 ${ref} J/(kg·K)，`
      + `相对误差 <b>${r.err.toFixed(2)} %</b>。`
    : '测完 02、再在 03 里取切线，这里就会给出比热容。';
  if (c1) c1.innerHTML = txt;
  if (c2) {
    c2.innerHTML = r.ok
      ? `在 T* = ${state.Tstar} ℃ 处，铜降 ${Math.abs(r.cu.slope).toFixed(4)} ℃/s、`
        + `${name}降 ${Math.abs(r.x.slope).toFixed(4)} ℃/s，斜率比 ${(r.cu.slope / r.x.slope).toFixed(4)}；`
        + `再乘质量比 ${(state.mCu / state.mx).toFixed(4)} 与 c<sub>Cu</sub> = 385，得 ${r.c.toFixed(1)} J/(kg·K)。`
      : '还没有结果。';
  }
}

function setJudge(key, html, kind = '') {
  $$(`[data-judge="${key}"]`).forEach((el) => {
    el.innerHTML = html;
    el.classList.toggle('ok', kind === 'ok');
    el.classList.toggle('bad', kind === 'bad');
  });
}

function renderJudges() {
  // 称量
  if (state.weighing) setJudge('weigh', '正在称量……', '');
  else if (!state.weighed) setJudge('weigh', '还没称质量<span class="j-sub">先称，才能按质量折算</span>', 'bad');
  else setJudge('weigh', `铜 <b>${state.mCu.toFixed(2)} g</b> ／ ${MAT_TXT[state.mat]} <b>${state.mx.toFixed(2)} g</b>`, 'ok');

  // 加热
  if (state.phase === 'pan') setJudge('heat', '样品还在天平上：先「放入炉膛」');
  else if (state.phase === 'furnace') setJudge('heat', '加热炉还没通电<span class="j-sub">点「升温到 100 ℃」</span>');
  else if (state.phase === 'heating') setJudge('heat', `升温中…… 炉温 ${state.Tfurn.toFixed(0)} ℃`);
  else if (state.phase === 'soak') setJudge('heat', '炉温 100 ℃，样品已透热 ✓<span class="j-sub">可以取出了</span>', 'ok');
  else setJudge('heat', `加热已完成<span class="j-sub">炉温已回落到 ${state.Tfurn.toFixed(0)} ℃</span>`, 'ok');

  // 取出
  if (state.phase === 'pan' || state.phase === 'furnace') setJudge('take', '样品还在炉外／炉内，未到温');
  else if (state.phase === 'heating') setJudge('take', '还没到温，再等等', 'bad');
  else if (state.phase === 'soak') setJudge('take', '已到温：可以取出放上冷却架', 'ok');
  else setJudge('take', `样品已在冷却架上，冷却 ${Math.round(state.t)} s`, 'ok');

  // 记录
  setJudge('rec', full()
    ? `18 组都记完了 ✓<span class="j-sub">去 03 取切线</span>`
    : (nPts() ? `已记 <b>${nPts()}</b> / ${INSTR.nPts} 组<span class="j-sub">t = ${Math.round(state.t)} s</span>`
      : '还没有数据<span class="j-sub">点「记录一组」，每次前进 30 s</span>'),
  full() ? 'ok' : '');

  // 拟合与切线
  const { cu, x, fitCu, fitX } = tangents();
  if (nPts() < 3) setJudge('win', '继续做完 02 的测量');
  else if (!Number.isFinite(cu.slope) || !Number.isFinite(x.slope)) {
    setJudge('win', '曲线拟合失败：检查数据是否覆盖 90 ℃ 以下', 'bad');
  } else {
    setJudge('win', `铜 τ = ${fitCu.tau.toFixed(0)} s，${MAT_TXT[state.mat]} τ = ${fitX.tau.toFixed(0)} s`
      + `<span class="j-sub">T* 处切线：${cu.slope.toFixed(4)} / ${x.slope.toFixed(4)} ℃/s</span>`, 'ok');
  }

  const r = result();
  setJudge('res', r.ok
    ? `c<sub>x</sub> = <b>${r.c.toFixed(1)}</b> J/(kg·K)<span class="j-sub">误差 ${r.err.toFixed(2)} %</span>`
    : '继续做完 02 的测量', r.ok ? 'ok' : '');

  setJudge('final', r.ok
    ? `c<sub>x</sub> = ${r.c.toFixed(1)} ± ${r.u.toFixed(1)} J/(kg·K)<span class="j-sub">与 ${INSTR.cRef[state.mat]} J/(kg·K) 相差 ${r.err.toFixed(2)} %</span>`
    : '还没有结果', r.ok ? 'ok' : '');
}

function renderControls() {
  $$('[data-slider="Tstar"]').forEach((el) => { el.value = String(state.Tstar); });
  $$('[data-val="Tstar"]').forEach((el) => { el.textContent = String(state.Tstar); });
  $$('[data-val="t"]').forEach((el) => { el.textContent = String(Math.round(state.tDisp)); });
  $$('[data-mat]').forEach((b) => {
    const on = b.dataset.mat === state.mat;
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });

  $$('[data-action="load"]').forEach((b) => { b.disabled = !(state.weighed && state.phase === 'pan'); });
  $$('[data-action="heat"]').forEach((b) => {
    b.disabled = state.phase !== 'furnace';
    b.textContent = state.phase === 'heating' ? '升温中…' : '升温到 100 ℃';
    b.classList.toggle('is-on', state.phase === 'heating');
  });
  $$('[data-action="take"]').forEach((b) => { b.disabled = state.phase !== 'soak'; });
  $$('[data-action="record"]').forEach((b) => { b.disabled = !(state.phase === 'cooling') || full(); });
  $$('[data-action="weigh"]').forEach((b) => { b.disabled = state.weighed || state.phase !== 'pan'; });
}

// ═══════════════════════════════════════════ 曲线
function setLegend(items = []) {
  const el = $('[data-chart-legend]');
  if (!el) return;
  const list = items.filter(Boolean);
  if (list.length < 2) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  el.innerHTML = list.map((it) => {
    const c = theme.chart[it.color] || it.color;
    return `<span><i style="background:${c}"></i>${it.label}</span>`;
  }).join('');
}

function renderChart() {
  const note = $('[data-chart-note]');
  const title = $('[data-chart-title]');
  const howto = $('[data-chart-howto]');

  chart.opts.xLabel = 't / s';
  chart.opts.yLabel = 'T / ℃';
  chart.opts.xTickFormat = (v) => v.toFixed(0);
  chart.opts.yTickFormat = (v) => v.toFixed(0);
  chart.opts.xZero = true;
  chart.opts.color = 'mint';
  chart.opts.xTicks = [0, 90, 180, 270, 360, 450, 540];
  chart.opts.yFixed = [20, 100];

  if (!rec.pts.length) {
    setLegend([]);
    // 空图也要给一个有意义的坐标域（否则 y 轴显示 1/1/1/0/0）
    Object.assign(chart.opts, { xMin: 0, xMax: 540, yMin: 20, yMax: 100 });
    chart.setPoints([]);
    chart.setExtraSeries([]);
    chart.setOverlays([]);
    chart.setHLines([]);
    if (title) title.textContent = 'T – t 冷却曲线';
    if (note) note.textContent = '还没有数据：先在 02 里逐组记录。';
    if (howto) howto.innerHTML = '横轴是冷却时间，纵轴是温度。两条曲线都是"先陡后缓"的指数形 —— '
      + '温差越大散热越快，所以越冷降得越慢。';
    return;
  }

  const cu = seriesCu().map((p) => ({ x: p.t, y: p.T }));
  const xx = seriesX().map((p) => ({ x: p.t, y: p.T }));

  chart.setPoints(cu);
  const extras = [{ points: xx, color: 'amber', width: 1.8 }];

  // 03 / 04：画 T* 水平线与两条切线
  if ((state.exp === 'calc' || state.exp === 'result') && rec.pts.length >= 3) {
    const { cu: a, x: b } = tangents();
    const seg = (r, color) => {
      if (!Number.isFinite(r.slope)) return null;
      const t0 = r.tstar - 100;
      const t1 = r.tstar + 100;
      return {
        points: [
          { x: t0, y: state.Tstar + r.slope * (t0 - r.tstar) },
          { x: r.tstar, y: state.Tstar },
          { x: t1, y: state.Tstar + r.slope * (t1 - r.tstar) },
        ],
        color, dash: [7, 4], width: 2.4, mark: true,
      };
    };
    const s1 = seg(a, 'violet');
    const s2 = seg(b, 'violet');
    if (s1) extras.push(s1);
    if (s2) extras.push(s2);
  }
  chart.setExtraSeries(extras);
  // 切线画在最后（图表的 overlays 层），否则被两条曲线压住看不见
  chart.setOverlays((state.exp === 'calc' || state.exp === 'result') && rec.pts.length >= 3
    ? extras.filter((e) => e.dash) : []);
  chart.setHLines(state.exp === 'calc' || state.exp === 'result'
    ? [{ y: state.Tstar, color: 'rose', label: `T* = ${state.Tstar} ℃` }]
    : []);

  setLegend([
    { label: '铜（标准）', color: 'mint' },
    { label: `${MAT_TXT[state.mat]}（待测）`, color: 'amber' },
    ...(state.exp === 'calc' || state.exp === 'result' ? [{ label: 'T* 处切线', color: 'violet' }] : []),
  ]);

  if (title) title.textContent = 'T – t 冷却曲线';
  if (note) {
    const last = rec.pts[rec.pts.length - 1];
    note.innerHTML = `已记 ${rec.pts.length} 组，末点 t = ${last.t} s：铜 ${last.TCu.toFixed(1)} ℃、`
      + `${MAT_TXT[state.mat]} ${last.Tx.toFixed(1)} ℃。`
      + (state.exp === 'calc' || state.exp === 'result'
        ? ` 虚线是 T* = <b>${state.Tstar} ℃</b> 处的切线：斜率绝对值越小、热容 mc 越大，两条切线的斜率之比就是热容之比。` : '');
  }
  if (howto) {
    const mcX = heatCapacity(state.mat);
    const mcCu = heatCapacity('Cu');
    const up = mcX > mcCu ? '上' : '下';
    const cmp = Math.abs(mcX - mcCu) / mcCu;
    howto.innerHTML = `两只样品的热容 mc：铜 ${mcCu.toFixed(1)}、${MAT_TXT[state.mat]} ${mcX.toFixed(1)} J/K —— `
      + `${MAT_TXT[state.mat]}的曲线在${up}面。`
      + (cmp < 0.08
        ? ` 两者的体积热容只差 ${(cmp * 100).toFixed(0)} %，曲线几乎重合：<b>这才是"铁和铜差不多"的真相</b>，`
          + '光看曲线很难分辨，必须靠斜率比算出来。'
        : '')
      + ' 注意两条曲线<b>起点几乎相同</b>（出炉温度只差 0.8 ℃），所以"谁降得快"完全是热容决定的。'
      + ' 在 03 里把 T* 拖到 58~84 ℃ 之间任何位置，算出的比热容都不变 —— 这就是比较法。';
  }
}

// ═══════════════════════════════════════════ 动作
function setExp(name) {
  if (!EXP_META[name]) return;
  state.exp = name;
  $$('.exp-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.exp === name));
  $$('[data-exp-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.expPane === name));
  const ct = $('[data-ctrl-title]');
  if (ct) ct.textContent = EXP_META[name].ctrl;
  const tag = $('[data-hud-tag]');
  if (tag) tag.textContent = EXP_META[name].title;
  // ★ 页签先设好，再由 renderAll 填内容（否则会被顶回默认页）
  setTab(name === 'calc' || name === 'result' ? 'curve' : 'data');
  setView(EXP_META[name].view);
  renderAll();
}

function setTab(name) {
  $$('[data-tab]').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === name));
  $$('[data-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.pane === name));
  if (name === 'curve') chart.refresh();
}

function setView(name) {
  bench.setView(name);
  $$('[data-view]').forEach((b) => b.classList.toggle('is-active', b.dataset.view === name));
  // 只有在特写机位（炉子 / 温度计）才把浮窗收起来，免得压住装置；
  // 冷却架视角要同时看到读数。
  const inset = $('[data-inset]');
  if (inset) inset.classList.toggle('is-folded', name === 'furnace' || name === 'meter');
  $$('[data-fold]').forEach((b) => {
    const box = b.closest('.tp-inset');
    b.textContent = box?.classList.contains('is-folded') ? '▸' : '▾';
  });
}

/** ① 称量：天平上依次显示两只样品的质量 */
function doWeigh() {
  if (state.weighed || state.phase !== 'pan') return;
  state.weighing = true;
  state.mCu = massReading('Cu');
  state.mx = massReading(state.mat);
  renderAll();
  flash('正在称量……样品放上天平');
  setTimeout(() => { state.mText = state.mCu.toFixed(2); }, 400);
  setTimeout(() => { state.mText = state.mx.toFixed(2); }, 1100);
  setTimeout(() => {
    state.weighing = false;
    state.weighed = true;
    state.mText = state.mx.toFixed(2);
    renderAll();
    flash(`铜 ${state.mCu.toFixed(2)} g，${MAT_TXT[state.mat]} ${state.mx.toFixed(2)} g`, 'ok', 2600);
  }, 1750);
}

/** ② 放入炉膛 */
function doLoad() {
  if (!state.weighed) { flash('先称质量', 'off'); return; }
  if (state.phase !== 'pan') return;
  state.phase = 'furnace';
  state.Tfurn = INSTR.Tamb;
  state.heat = 0;
  bench.toFurnace();
  setView('furnace');
  renderAll();
  flash('样品已放入炉膛，盖上炉盖');
}

/** ③ 升温到 100 ℃ */
function doHeat() {
  if (state.phase !== 'furnace') return;
  state.phase = 'heating';
  state.heatT0 = performance.now();
  renderAll();
  flash('加热炉通电，开始升温');
}

/** ④ 取出 */
function doTake() {
  if (state.phase !== 'soak') return;
  state.phase = 'cooling';
  state.t = 0;
  state.tDisp = 0;
  state.tCu = INSTR.T0.Cu;
  state.tx = INSTR.T0[state.mat] ?? INSTR.T0.Fe;
  bench.toRack();
  setView('rack');
  renderAll();
  flash('样品已放上冷却架，t = 0，可以开始记录', 'ok', 2600);
}

/** 记录一组 */
function recordPoint(quiet = false) {
  if (state.phase !== 'cooling' && state.phase !== 'done') {
    flash('还没有开始冷却：先装炉、加热、取出', 'off');
    return false;
  }
  if (full()) { if (!quiet) flash('18 组已经记满了', 'off'); return false; }
  state.t += INSTR.dt;
  rec.pts.push(samplePoint(state.t, state.mat));
  if (full()) {
    state.phase = 'done';
    if (!quiet) flash('18 组记录完毕，去 03 取切线', 'ok', 2800);
  } else if (!quiet) {
    flash(`t = ${state.t} s：铜 ${rec.pts[rec.pts.length - 1].TCu.toFixed(1)} ℃`, 'ok', 1600);
  }
  renderAll();
  return true;
}

function autoRun() {
  if (state.phase !== 'cooling' && state.phase !== 'done') { flash('还没有开始冷却', 'off'); return; }
  if (full()) { flash('已经记满了', 'off'); return; }
  while (!full()) {
    state.t += INSTR.dt;
    rec.pts.push(samplePoint(state.t, state.mat));
  }
  state.tDisp = state.t;
  state.phase = 'done';
  renderAll();
  flash('18 组数据一次记完', 'ok', 2400);
}

function clearData() {
  rec.pts = [];
  state.t = 0;
  state.tDisp = 0;
  if (state.phase === 'done') state.phase = 'cooling';
  renderAll();
  flash('已清空冷却数据');
}

function resetAll() {
  rec.pts = [];
  Object.assign(state, {
    phase: 'pan', weighed: false, weighing: false, mCu: 0, mx: 0,
    Tfurn: INSTR.Tamb, heat: 0, t: 0, tDisp: 0,
    Tstar: INSTR.Tstar, mText: '',
    tCu: INSTR.Tamb, tx: INSTR.Tamb,
  });
  bench.toPan();
  bench.setSampleMat(state.mat);
  setView('iso');
  setExp('setup');
  flash('已全部重来');
}

function setMat(mat) {
  if (!MAT_TXT[mat]) return;
  if (state.phase !== 'pan') {
    flash('先「全部重来」，再换样品', 'off');
    return;
  }
  state.mat = mat;
  state.weighed = false;
  state.mCu = 0;
  state.mx = 0;
  state.mText = '';
  rec.pts = [];
  bench.setSampleMat(mat);
  renderAll();
  flash(`待测样品换成${MAT_TXT[mat]}`);
}

// ═══════════════════════════════════════════ 提示条
let flashTimer = null;
function flash(msg, kind = 'ok', ms = 2000) {
  const el = $('[data-status-text]');
  const chip = $('[data-status]');
  if (!el) return;
  el.textContent = msg;
  if (chip) chip.className = `status-chip ${kind === 'off' ? 'is-warn' : 'is-ok'}`;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => {
    el.textContent = '系统就绪';
    if (chip) chip.className = 'status-chip';
  }, ms);
}

// ═══════════════════════════════════════════ 主题
function applyTheme(name) {
  applyTokens(name);
  document.documentElement.dataset.theme = name;
  bench.applyTheme();
  renderAll();
  chart.refresh();
  const btn = $('[data-toggle-theme]');
  if (btn) btn.textContent = name === 'light' ? '深色主题' : '浅色主题';
  saveTheme(name);
}

// ═══════════════════════════════════════════ 绑定
function bindControls() {
  $$('[data-mat]').forEach((b) => b.addEventListener('click', () => setMat(b.dataset.mat)));
  $$('[data-action="weigh"]').forEach((b) => b.addEventListener('click', doWeigh));
  $$('[data-action="load"]').forEach((b) => b.addEventListener('click', doLoad));
  $$('[data-action="heat"]').forEach((b) => b.addEventListener('click', doHeat));
  $$('[data-action="take"]').forEach((b) => b.addEventListener('click', doTake));
  $$('[data-action="record"]').forEach((b) => b.addEventListener('click', () => recordPoint()));
  $$('[data-action="autorun"]').forEach((b) => b.addEventListener('click', autoRun));
  $$('[data-action="clear"]').forEach((b) => b.addEventListener('click', clearData));
  $$('[data-action="reset"]').forEach((b) => b.addEventListener('click', resetAll));

  $$('[data-slider="Tstar"]').forEach((el) => {
    el.addEventListener('input', () => {
      state.Tstar = clamp(Number(el.value), 58, 84);
      renderAll();
    });
  });

  $$('[data-view]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
  $$('.exp-btn').forEach((b) => b.addEventListener('click', () => setExp(b.dataset.exp)));
  $$('[data-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  $$('[data-fold]').forEach((b) => b.addEventListener('click', () => {
    const box = b.closest('.tp-inset');
    if (!box) return;
    box.classList.toggle('is-folded');
    b.textContent = box.classList.contains('is-folded') ? '▸' : '▾';
  }));
  $('[data-toggle-theme]')?.addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
  });
}

function bindHelp() {
  const help = $('[data-help]');
  const open = () => { if (help) { help.hidden = false; $('[data-help-close]')?.focus(); } };
  const close = () => { if (help) help.hidden = true; };
  $('[data-toggle-help]')?.addEventListener('click', open);
  $('[data-help-close]')?.addEventListener('click', close);
  help?.addEventListener('click', (e) => { if (e.target === help) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && help && !help.hidden) close(); });
  return { open };
}

// ═══════════════════════════════════════════ 主循环
let lastFrame = 0;
function loop(now) {
  requestAnimationFrame(loop);
  if (now - lastFrame < 12) return;
  lastFrame = now;

  // 升温
  if (state.phase === 'heating') {
    const k = clamp((now - state.heatT0) / (HEAT_SEC * 1000), 0, 1);
    state.Tfurn = INSTR.Tamb + (100 - INSTR.Tamb) * k;
    state.heat = k;
    // 样品跟着炉温走，但比炉温低几度（炉膛温度不均匀）
    state.tCu = INSTR.Tamb + (INSTR.T0.Cu - INSTR.Tamb) * k;
    state.tx = INSTR.Tamb + ((INSTR.T0[state.mat] ?? 95.2) - INSTR.Tamb) * k;
    if (k >= 1) {
      state.phase = 'soak';
      flash('炉温 100 ℃，样品已透热', 'ok', 2600);
      renderAll();
    } else if (Math.round(k * 100) % 5 === 0) {
      setT('rd-Tf', state.Tfurn.toFixed(0));
      setT('rd-Tcu', state.tCu.toFixed(1));
      setT('rd-Tx', state.tx.toFixed(1));
    }
  }

  // 冷却阶段：屏显时间缓动 + 温度跟随
  if (state.phase === 'cooling' || state.phase === 'done') {
    state.tDisp += (state.t - state.tDisp) * 0.14;
    if (Math.abs(state.t - state.tDisp) < 0.05) state.tDisp = state.t;
    state.tCu = tempAt('Cu', state.tDisp);
    state.tx = tempAt(state.mat, state.tDisp);
    // 炉子余温慢慢散掉
    state.Tfurn = INSTR.Tamb + (100 - INSTR.Tamb) * Math.exp(-state.tDisp / 160);
    state.heat = clamp((state.Tfurn - INSTR.Tamb) / 60, 0, 1);
    setT('rd-t', String(Math.round(state.tDisp)));
    $$('[data-val="t"]').forEach((el) => { el.textContent = String(Math.round(state.tDisp)); });
    setT('rd-Tf', state.Tfurn.toFixed(0));
  }

  bench.update({
    mat: state.mat,
    phase: state.phase === 'soak' ? 'furnace' : state.phase,
    Tfurn: state.Tfurn,
    heat: state.heat,
    tCu: state.tCu,
    tx: state.tx,
    t: state.t,
    mText: state.mText,
    weighing: state.weighing,
  });
}
requestAnimationFrame(loop);

// ═══════════════════════════════════════════ 启动
function boot() {
  bindControls();
  const helpApi = bindHelp();
  window.addEventListener('resize', () => bench.resize());
  applyTheme(savedTheme());
  renderAll();
  setExp('setup');

  // ★ 深链接要在 setExp 之后再设，否则被顶回 01
  const q = new URLSearchParams(location.search);
  const deep = q.get('exp');
  if (deep && EXP_META[deep]) {
    if (deep === 'calc' || deep === 'result' || deep === 'cool') {
      // 深链接直接看数据处理：先造一组数据，免得空白
      state.weighed = true;
      state.mCu = massOf('Cu') * 1000;
      state.mx = massOf(state.mat) * 1000;
      state.phase = 'cooling';
      state.t = 0;
      while (!full()) { state.t += INSTR.dt; rec.pts.push(samplePoint(state.t, state.mat)); }
      state.phase = 'done';
      state.tDisp = state.t;
      bench.toRack();
    }
    setExp(deep);
  }
  if (!location.search.includes('skipintro')) setTimeout(() => helpApi.open(), 260);
}

// 探针句柄
window.__sh = {
  get state() { return state; },
  get rec() { return rec; },
  get bench() { return bench; },
  get chart() { return chart; },
  renderAll, setExp, setTab, setView, applyTheme,
  doWeigh, doLoad, doHeat, doTake, recordPoint, autoRun, clearData, resetAll, setMat,
  result, tangents, seriesCu, seriesX,
  INSTR, tempAt, massOf, heatCapacity,
  /** 测试用：一路走到可记录状态 */
  quick(mat = 'Fe') {
    resetAll();
    setMat(mat);
    state.weighed = true;
    state.mCu = massReading('Cu');
    state.mx = massReading(mat);
    state.phase = 'soak';
    state.Tfurn = 100;
    state.heat = 1;
    state.tCu = INSTR.T0.Cu;
    state.tx = INSTR.T0[mat];
    bench.toRack();
    doTake();
    renderAll();
  },
};

boot();
