/**
 * 液晶电光效应综合实验 —— 主控制器
 * 串联：物理引擎（core/lcd.js）→ 3D 装置（scene/bench.js）→ 数据表 / 曲线 / 判据
 *
 * 四个子实验（教材【实验内容】1~4）
 *   01 准备与校准：插板（凸起面朝光源）→ 预热 → 0 V 校准 100 %
 *   02 电光特性：15 个电压点 × 3 次 → T-V 曲线 → 阈值 / 关断电压
 *   03 视角特性：水平 / 垂直，±0~±75° → Tmax / Tmin → 对比度曲线
 *   04 图像显示：4×6 点阵 + 逐行扫描
 */
import {
  INSTR, V_POINTS, ANGLE_POINTS, transmittance, viewTrans, contrast, contrastHint,
  crossVoltage, mean, fmt, clamp, blankMatrix, PRESETS,
} from './core/lcd.js';
import { LCDBench } from './scene/bench.js';
import { MiniChart } from './ui/chart.js';
import { theme, applyTokens, savedTheme, saveTheme } from './ui/theme.js';

// ═══════════════════════════════════════════ 状态
const state = {
  exp: 'prepare',
  lampOn: true,
  power: true,
  warm: 0,             // 预热进度 0..1
  inserted: true,
  polarity: 'front',   // 'front' 凸起面朝光源 / 'back' 装反
  volt: 0,
  angle: 0,
  dir: 'h',
  viewV: 0,            // 03：0 → 0 V 测 Tmax；1 → 2.20 V 测 Tmin
  cal: false,
  imageMode: false,
  matrixOn: true,
  matrix: blankMatrix(),
};

const EXP_META = {
  prepare: { title: '实验 01 · 准备与校准', ctrl: '准备操作台', view: 'iso' },
  eo: { title: '实验 02 · 电光特性', ctrl: '电光特性操作台', view: 'panel' },
  view: { title: '实验 03 · 视角特性', ctrl: '视角特性操作台', view: 'path' },
  image: { title: '实验 04 · 图像显示', ctrl: '矩阵显示操作台', view: 'matrix' },
};

// ═══════════════════════════════════════════ DOM
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const setT = (k, txt) => $$(`[data-t="${k}"]`).forEach((el) => { el.textContent = txt; });

// ═══════════════════════════════════════════ 数据
/** 表 5-3：每个电压点最多 3 个读数 */
const eoRows = V_POINTS.map((v) => ({ v, vals: [] }));
/** 表 5-4 / 5-5：角度 → { tmax, tmin } */
const viewData = { h: new Map(), v: new Map() };
const VIEW_ANGLES = [0, ...ANGLE_POINTS.slice(1).map((a) => a), ...ANGLE_POINTS.slice(1).map((a) => -a)];

const bench = new LCDBench($('#stage'));
const chartTv = new MiniChart($('[data-chart="tv"]'), {
  xLabel: 'U / V', yLabel: 'T / %', color: theme.chart.cyan,
  xMin: 0, xMax: 6, yMin: 0, yMax: 105,
  xTickFormat: (v) => v.toFixed(1),
  yTickFormat: (v) => v.toFixed(0),
});
const chartView = new MiniChart($('[data-chart="view"]'), {
  xLabel: 'θ / °', yLabel: 'C', color: theme.chart.cyan,
  xMin: -75, xMax: 75, yMin: 0, yMax: 12,
  xTickFormat: (v) => v.toFixed(0),
  yTickFormat: (v) => v.toFixed(0),
});

// ═══════════════════════════════════════════ 读数模型
const effAngle = () => (state.exp === 'view' ? state.angle : 0);
const effVolt = () => {
  if (state.exp === 'image') return INSTR.Vimage;
  if (state.exp === 'view') return state.viewV ? INSTR.Voff : 0;
  return state.volt;
};

/** 当前透过率（不带噪声；面板显示用） */
function currentT() {
  if (!state.inserted) return 0;
  if (state.polarity === 'back') return 3.4;            // 装反：只剩玻璃面杂光
  // ★ 02（垂直入射）必须走纯电光曲线，可以低到 0.05 %；
  //   03 才用 viewTrans —— 它把黑态钳在 10 %（那是"2.20 V 的 Tmin"这个定义点）。
  //   两者混用会把 02 的曲线整条压平在 10 %（踩过）。
  const base = state.exp === 'view'
    ? viewTrans(effAngle(), state.dir, effVolt())
    : transmittance(effVolt());
  const warmK = state.warm >= 1 ? 1 : 0.55 + 0.45 * state.warm;
  const calK = state.cal ? 1 : 0.86;                    // 没校准就按"原始读数"给
  return clamp(base * warmK * calK, 0, 100);
}

/** 记录用的读数：加抖动后按 0.1 % 量化 */
const readT = () => Math.round((currentT() + (Math.random() - 0.5) * INSTR.Tjitter * 2) * 10) / 10;
const readV = () => Math.round((effVolt() + (Math.random() - 0.5) * INSTR.Vjitter * 2) * 100) / 100;
const readA = () => Math.round(effAngle() + (Math.random() - 0.5) * INSTR.angJitter * 2);

const canMeasure = () => state.inserted && state.polarity === 'front' && state.warm >= 1 && state.cal;

// ═══════════════════════════════════════════ 渲染
function renderAll() {
  bench.update({
    V: effVolt(), T: currentT(), turn: effAngle(), vertical: state.dir === 'v',
    inserted: state.inserted, polarity: state.polarity,
    lampOn: state.lampOn && state.power, showBeam: true,
    matrix: state.matrix, imageMode: state.imageMode,
    matrixOn: state.imageMode && state.matrixOn,
  });
  if (state.exp === 'eo') renderEoTable();
  if (state.exp === 'view') renderViewTable();
  if (state.exp === 'image') renderMatrixUI();
  renderReadout();
  renderJudge();
  renderChecks();
  renderCharts();
}

function renderReadout() {
  const t = currentT();
  setT('volt', fmt(state.volt, 2));
  setT('angle', String(Math.round(state.angle)));
  setT('rd-v', fmt(effVolt(), 2));
  setT('rd-t', fmt(t, 1));
  setT('rd-ang', String(Math.round(effAngle())));
  setT('rd-dir', state.exp === 'view' ? (state.dir === 'h' ? '水平' : '垂直') : '水平');
  setT('hud-v', fmt(effVolt(), 2));
  setT('hud-t', fmt(t, 1));
  setT('hud-a', String(Math.round(effAngle())));
  setT('hud-v2', fmt(effVolt(), 2));
  setT('hud-t2', fmt(t, 1));
  setT('hud-a2', String(Math.round(effAngle())));
  const c = contrast(effAngle(), state.dir);
  setT('hud-c', Number.isFinite(c) ? c.toFixed(1) : '—');
  setT('warm-pct', String(Math.round(state.warm * 100)));
  setT('view-dir', state.dir === 'h' ? '水平' : '垂直');
}

/** 三个判据条 + 底部状态 */
function renderJudge() {
  // 01
  if (state.inserted && state.polarity === 'front') {
    setJudge('face', '凸起面朝向光源 ✓', 'ok');
  } else if (!state.inserted) {
    setJudge('face', '液晶板未插入', 'bad');
  } else {
    setJudge('face', '装反了：凸起面必须朝光源', 'bad');
  }

  const warmPct = Math.round(state.warm * 100);
  if (!state.power) setJudge('warm', '总电源已关', 'bad');
  else if (!state.lampOn) setJudge('warm', '光源未开', 'bad');
  else if (state.warm >= 1) setJudge('warm', '预热完成 ✓', 'ok');
  else setJudge('warm', `预热中 <b>${warmPct}</b> %<span class="j-sub">教材要求 10 min，可用「快进」</span>`, '');

  if (state.cal) setJudge('cal', '已校准：0 V 时 T = 100.0 % ✓', 'ok');
  else if (Math.abs(state.volt) > 1e-6) setJudge('cal', '先把电压调回 0.00 V', 'bad');
  else setJudge('cal', '未校准', '');

  // 02
  const eoDone = eoRows.filter((r) => r.vals.length >= 3).length;
  setT('eo-badge', `${eoDone} / 15`);
  if (eoDone >= 15) setJudge('eo', '15 个点测完 ✓<span class="j-sub">曲线页可读阈值 / 关断电压</span>', 'ok');
  else setJudge('eo', `${eoDone} / 15 个电压点<span class="j-sub">当前 ${fmt(state.volt, 2)} V</span>`, '');

  // 03
  const doneGroups = countViewDoneTotal();
  setT('h-badge', `${countViewDone('h')} / 31`);
  setT('v-badge', `${countViewDone('v')} / 31`);
  if (doneGroups >= 2 * 31) setJudge('view', '两个方向都测完 ✓', 'ok');
  else setJudge('view', `${doneGroups} / 62 组<span class="j-sub">每个角度要两个值</span>`, '');

  // 04
  const dark = state.matrix.flat().filter(Boolean).length;
  const total = INSTR.rows * INSTR.cols;      // 48，不要再写死
  setT('mx-count', `${dark} / ${total}`);
  setT('mx-lit', `${total - dark} / ${total}`);
  setT('mx-badge', `${total - dark} / ${total} 亮`);
  // ★ 判据条只写一次骨架，行号由 interval 里的 setT 更新 ——
  //   否则每次 recompute 重建 innerHTML，会和 120 ms 的刷新错开（截图里出现过"第 4 行"与"1/6"并存）
  if (state.matrixOn) setJudge('scan', '第 <b data-t="scan-row">1</b> 行选通 · 一帧 20 ms', 'ok');
  else setJudge('scan', '扫描已暂停', '');
  const rowNow = (bench.state.scanRow >= 0 ? bench.state.scanRow : 0) + 1;
  setT('scan-row', String(rowNow));
  setT('scan-row2', String(rowNow));
}

function renderChecks() {
  const mark = (k, ok) => {
    const el = $(`[data-ok="${k}"]`);
    if (!el) return;
    el.textContent = ok ? '✓' : '—';
    el.className = ok ? 'ok-mark' : 'no-mark';
  };
  mark('insert', state.inserted);
  mark('face', state.inserted && state.polarity === 'front');
  mark('warm', state.warm >= 1);
  mark('cal', state.cal);
}

/** 表 5-3 */
function renderEoTable() {
  const tb = $('[data-table-eo] tbody');
  if (!tb) return;
  tb.innerHTML = eoRows.map((r) => {
    const cells = [0, 1, 2].map((i) => (Number.isFinite(r.vals[i]) ? fmt(r.vals[i], 1) : '·'));
    const avg = r.vals.length >= 3 ? fmt(mean(r.vals), 1) : '—';
    const cls = r.vals.length >= 3 ? ' class="is-done"' : '';
    return `<tr${cls}><td class="mono">${r.v.toFixed(1)}</td>`
      + cells.map((c) => `<td class="mono">${c}</td>`).join('')
      + `<td class="mono"><b>${avg}</b></td></tr>`;
  }).join('');
}

/** 表 5-4 / 5-5 */
function renderViewTable() {
  for (const [dir, sel] of [['h', '[data-table-vh]'], ['v', '[data-table-vv]']]) {
    const tb = $(`${sel} tbody`);
    if (!tb) continue;
    tb.innerHTML = VIEW_ANGLES.map((a) => {
      const rec = viewData[dir].get(a) || {};
      const c = Number.isFinite(rec.tmax) && Number.isFinite(rec.tmin) && rec.tmin > 0
        ? rec.tmax / rec.tmin : NaN;
      const mark = Number.isFinite(c) ? (c >= INSTR.Cgood ? 'ok-c' : c < INSTR.Cbad ? 'bad-c' : '') : '';
      return `<tr><td class="mono">${a > 0 ? '+' : ''}${a}</td>`
        + `<td class="mono">${Number.isFinite(rec.tmax) ? fmt(rec.tmax, 1) : '·'}</td>`
        + `<td class="mono">${Number.isFinite(rec.tmin) ? fmt(rec.tmin, 1) : '·'}</td>`
        + `<td class="mono ${mark}"><b>${Number.isFinite(c) ? c.toFixed(2) : '—'}</b></td></tr>`;
    }).join('');
  }
}

function countViewDone(dir) {
  let n = 0;
  for (const a of VIEW_ANGLES) {
    const r = viewData[dir].get(a);
    if (r && Number.isFinite(r.tmax) && Number.isFinite(r.tmin)) n++;
  }
  return n;
}
const countViewDoneTotal = () => countViewDone('h') + countViewDone('v');

// ═══════════════════════════════════════════ 表格：点阵
function buildMatrixPad() {
  const pad = $('[data-matrix-pad]');
  if (!pad) return;
  pad.innerHTML = '';
  for (let r = 0; r < INSTR.rows; r++) {
    for (let c = 0; c < INSTR.cols; c++) {
      const b = document.createElement('button');
      b.className = 'mx-key';
      b.dataset.cell = `${r},${c}`;
      b.title = `第 ${r + 1} 行 第 ${c + 1} 列`;
      b.addEventListener('click', () => {
        state.matrix[r][c] = !state.matrix[r][c];
        recompute();
      });
      pad.appendChild(b);
    }
  }
  renderMatrixUI();
}

function renderMatrixUI() {
  for (const b of $$('.mx-key')) {
    const [r, c] = b.dataset.cell.split(',').map(Number);
    // ★ 用"按下去"表示该像素被关断（物理行程），不改颜色 —— 真机的矩阵键就是自锁按钮
    b.classList.toggle('is-pressed', state.matrix[r][c]);
    b.setAttribute('aria-pressed', state.matrix[r][c] ? 'true' : 'false');
  }
  const html = state.matrix.map((row) => `<div class="mx-row">${row.map((d) => `<span class="mx-dot${d ? ' is-dark' : ''}"></span>`).join('')}</div>`).join('');
  const pv = $('[data-matrix-preview]');
  if (pv) pv.innerHTML = html;
  const mini = $('[data-mini-matrix]');
  if (mini) mini.innerHTML = html;
}

// ═══════════════════════════════════════════ 曲线
function renderCharts() {
  // 电光：只画已测点（不画理论曲线 —— 否则等于先给答案）
  const pts = eoRows.filter((r) => r.vals.length >= 3).map((r) => ({ x: r.v, y: mean(r.vals) }));
  chartTv.setPoints(pts);
  const vth = crossVoltage(pts, 90);
  const voff = crossVoltage(pts, 10);
  chartTv.setHLines([
    { y: 90, color: theme.chart.label },
    { y: 10, color: theme.chart.label },
  ]);
  const vl = [];
  if (Number.isFinite(vth)) vl.push({ x: vth, color: theme.chart.rose, label: `阈值 ${vth.toFixed(2)}` });
  if (Number.isFinite(voff)) vl.push({ x: voff, color: theme.chart.amber, label: `关断 ${voff.toFixed(2)}` });
  chartTv.setVLines(vl);

  // 视角：水平一条、垂直一条（x 按 −75…75 排序）
  const series = (dir) => VIEW_ANGLES
    .map((a) => {
      const r = viewData[dir].get(a);
      const c = r && Number.isFinite(r.tmax) && Number.isFinite(r.tmin) && r.tmin > 0 ? r.tmax / r.tmin : NaN;
      return { x: a, y: c };
    })
    .filter((p) => Number.isFinite(p.y))
    .sort((p, q) => p.x - q.x);
  chartView.setPoints(series('h'));
  chartView.setExtraSeries([{ points: series('v'), color: theme.chart.amber, width: 1.6, dash: [5, 4] }]);
  chartView.setHLines([{ y: 5, color: theme.chart.label }, { y: 2, color: theme.chart.rose }]);
  chartView.setVLines([]);
}

// ═══════════════════════════════════════════ 数据处理
function eoAverages() {
  return eoRows.filter((r) => r.vals.length >= 3).map((r) => ({ x: r.v, y: mean(r.vals) }));
}

function updateEoResults() {
  const pts = eoAverages();
  const vth = crossVoltage(pts, 90);
  const voff = crossVoltage(pts, 10);
  const setV = (k, v) => {
    setT(k, Number.isFinite(v) ? v.toFixed(2) : '—');
    setT(`${k}2`, Number.isFinite(v) ? v.toFixed(2) : '—');
  };
  setV('res-vth', vth);
  setV('res-voff', voff);
  setT('res-slope', Number.isFinite(vth) && Number.isFinite(voff) ? Math.abs(voff - vth).toFixed(2) : '—');
}

function updateViewResults() {
  const c0 = contrast(0, state.dir);
  const c60 = (contrast(60, state.dir) + contrast(-60, state.dir)) / 2;
  setT('res-c0', c0.toFixed(2));
  setT('res-c60', c60.toFixed(2));
  const bad = VIEW_ANGLES.filter((a) => contrast(a, state.dir) < INSTR.Cbad);
  setT('res-c2', bad.length ? `±${Math.min(...bad.map(Math.abs))}° 起` : '无');
}

// ═══════════════════════════════════════════ 记录
function nearestV() {
  for (let i = 0; i < eoRows.length; i++) {
    if (Math.abs(eoRows[i].v - state.volt) < 0.02) return i;
  }
  return -1;
}

function recordEo() {
  if (!canMeasure()) { flash('先完成 01 的三项准备', 'off'); return; }
  const i = nearestV();
  if (i < 0) { flash('先把电压调到表里的点（0 / 0.5 / 0.8 … 6.0）', 'off', 2600); return; }
  const row = eoRows[i];
  row.vals = [0, 1, 2].map(() => readT());
  updateEoResults();
  recompute();
  flash(`${fmt(row.v, 2)} V：T = ${fmt(mean(row.vals), 1)} %`, 'ok');
}

function autoEo() {
  if (!canMeasure()) { flash('先完成 01 的三项准备', 'off'); return; }
  const keep = state.volt;
  for (const row of eoRows) {
    if (row.vals.length >= 3) continue;
    state.volt = row.v;
    row.vals = [0, 1, 2].map(() => readT());
  }
  state.volt = keep;
  updateEoResults();
  recompute();
  flash('已按当前条件补满 15 个点', 'ok');
}

function recordView() {
  if (!canMeasure()) { flash('先完成 01 的三项准备', 'off'); return; }
  const a = Math.round(state.angle / INSTR.angStep) * INSTR.angStep;
  const rec = viewData[state.dir].get(a) || {};
  const key = state.viewV ? 'tmin' : 'tmax';
  rec[key] = readT();
  viewData[state.dir].set(a, rec);
  updateViewResults();
  recompute();
  flash(`${a > 0 ? '+' : ''}${a}° 的 ${key === 'tmax' ? 'Tmax' : 'Tmin'} = ${fmt(rec[key], 1)} %`, 'ok');
}

function autoView() {
  if (!canMeasure()) { flash('先完成 01 的三项准备', 'off'); return; }
  const keep = { a: state.angle, v: state.viewV };
  for (const a of VIEW_ANGLES) {
    const rec = viewData[state.dir].get(a) || {};
    for (const [vv, key] of [[0, 'tmax'], [1, 'tmin']]) {
      state.angle = a;
      state.viewV = vv;
      rec[key] = readT();
    }
    viewData[state.dir].set(a, rec);
  }
  state.angle = keep.a;
  state.viewV = keep.v;
  updateViewResults();
  recompute();
  flash(`已补满 ${state.dir === 'h' ? '水平' : '垂直'}方向 31 个角度`, 'ok');
}

// ═══════════════════════════════════════════ 交互：实验切换
function setExp(name) {
  if (!EXP_META[name]) return;
  state.exp = name;
  if (name !== 'view') state.angle = 0;
  state.imageMode = name === 'image';
  if (name === 'image') {
    state.volt = INSTR.Vimage;
    state.matrixOn = true;
  }
  if (name === 'prepare') state.volt = 0;         // 01 只做 0 V 校准，进来先归零
  if (name === 'prepare' || name === 'view') state.viewV = 0;

  $$('.exp-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.exp === name));
  $$('[data-exp-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.expPane === name));
  $('[data-ctrl-title]').textContent = EXP_META[name].ctrl;
  $('[data-hud-title]').textContent = EXP_META[name].title;

  setTab('data');
  // ★ 必须走本模块的 setView（它会顺手折叠左下浮窗），直接 bench.setView 会漏掉折叠
  setView(EXP_META[name].view);
  syncSliders();
  recompute();
  flash(`已切换到「${EXP_META[name].title.replace(/^实验 \d+ · /, '')}」`, 'ok', 1200);
}

function setTab(name) {
  $$('[data-tab]').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === name));
  $$('[data-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.pane === name));
  if (name === 'curve') { chartTv.refresh(); chartView.refresh(); }
}

function markViewChip(name) {
  $$('[data-view]').forEach((b) => b.classList.toggle('is-active', b.dataset.view === name));
}

function setView(name) {
  bench.setView(name);
  markViewChip(name);
  const inset = $('[data-inset]');
  if (inset) inset.classList.toggle('is-folded', name === 'panel' || name === 'matrix');
  $$('[data-fold]').forEach((b) => {
    const box = b.closest('.lcd-inset');
    b.textContent = box?.classList.contains('is-folded') ? '▸' : '▾';
  });
}

// ═══════════════════════════════════════════ 其它 UI
function syncSliders() {
  const sv = $('[data-slider="volt"]');
  if (sv && Number(sv.value) !== state.volt) sv.value = String(state.volt);
  const sa = $('[data-slider="angle"]');
  if (sa && Number(sa.value) !== state.angle) sa.value = String(state.angle);
  for (const b of $$('[data-dir]')) b.classList.toggle('is-on', b.dataset.dir === state.dir);
  for (const b of $$('[data-viewv]')) b.classList.toggle('is-on', Number(b.dataset.viewv) === state.viewV);
  for (const b of $$('[data-action="insert"]')) b.classList.toggle('is-on', state.inserted);
  for (const b of $$('[data-action="scan"]')) b.classList.toggle('is-on', state.matrixOn);
  for (const b of $$('[data-toggle="lampOn"]')) b.classList.toggle('is-on', state.lampOn);
  for (const b of $$('[data-toggle="power"]')) b.classList.toggle('is-on', state.power);
}

let flashTimer = null;
function flash(msg, kind = 'ok', ms = 1800) {
  const el = $('[data-status-text]');
  if (!el) return;
  el.textContent = msg;
  const chip = $('[data-status]');
  if (chip) chip.className = `status-chip ${kind === 'off' ? 'is-warn' : 'is-ok'}`;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => {
    el.textContent = '系统就绪';
    if (chip) chip.className = 'status-chip';
  }, ms);
}

function setJudge(key, html, kind = '') {
  const el = $(`[data-judge="${key}"]`);
  if (!el) return;
  el.innerHTML = html;
  el.classList.toggle('ok', kind === 'ok');
  el.classList.toggle('bad', kind === 'bad');
}

// ═══════════════════════════════════════════ 主刷新
function recompute() {
  renderAll();
  updateEoResults();
  updateViewResults();
}

// ═══════════════════════════════════════════ 启动
function boot() {
  $$('.exp-btn').forEach((b) => b.addEventListener('click', () => setExp(b.dataset.exp)));
  $$('[data-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  $$('[data-view]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));

  // 电压滑杆
  const sv = $('[data-slider="volt"]');
  if (sv) {
    sv.addEventListener('input', () => { state.volt = Number(sv.value); recompute(); });
  }
  const sa = $('[data-slider="angle"]');
  if (sa) {
    sa.addEventListener('input', () => {
      state.angle = Number(sa.value);
      recompute();
    });
  }

  // ◀ ▶ 步进
  for (const b of $$('[data-step]')) {
    b.addEventListener('click', () => {
      const key = b.dataset.step;
      const dir = Number(b.dataset.stepDir);
      if (key === 'volt') state.volt = clamp(Math.round((state.volt + dir * 0.05) * 100) / 100, 0, INSTR.Vmax);
      else state.angle = clamp(state.angle + dir * INSTR.angStep, -INSTR.angMax, INSTR.angMax);
      syncSliders();
      recompute();
    });
  }

  // 电压快捷档
  for (const b of $$('[data-set-volt]')) {
    b.addEventListener('click', () => {
      state.volt = Number(b.dataset.setVolt);
      syncSliders();
      recompute();
    });
  }
  for (const b of $$('[data-set-angle]')) {
    b.addEventListener('click', () => {
      state.angle = Number(b.dataset.setAngle);
      syncSliders();
      recompute();
    });
  }

  // 01 动作
  for (const b of $$('[data-action="insert"]')) {
    b.addEventListener('click', () => {
      state.inserted = !state.inserted;
      if (!state.inserted) state.cal = false;
      syncSliders();
      recompute();
      flash(state.inserted ? '液晶板已插入' : '已取下液晶板', 'ok');
    });
  }
  $('[data-action="flip"]')?.addEventListener('click', () => {
    state.polarity = state.polarity === 'front' ? 'back' : 'front';
    state.cal = false;
    recompute();
    flash(state.polarity === 'front' ? '凸起面朝光源' : '装反了：凸起面背对光源', state.polarity === 'front' ? 'ok' : 'off', 2400);
  });
  for (const b of $$('[data-toggle="lampOn"]')) {
    b.addEventListener('click', () => {
      state.lampOn = !state.lampOn;
      if (!state.lampOn) state.cal = false;
      syncSliders();
      recompute();
    });
  }
  for (const b of $$('[data-toggle="power"], [data-action="power"]')) {
    b.addEventListener('click', () => {
      state.power = !state.power;
      if (!state.power) { state.cal = false; state.warm = 0; }
      syncSliders();
      recompute();
    });
  }
  $('[data-action="warmup"]')?.addEventListener('click', () => {
    state.warm = 1;
    recompute();
    flash('预热完成（仿真快进 10 min）', 'ok');
  });
  $('[data-action="cal"]')?.addEventListener('click', () => {
    if (!state.power || !state.lampOn) { flash('先开电源和光源', 'off'); return; }
    if (!state.inserted) { flash('先插入液晶板', 'off'); return; }
    if (state.polarity !== 'front') { flash('液晶板装反了，先翻面', 'off'); return; }
    if (Math.abs(state.volt) > 1e-6) { flash('先把电压调回 0.00 V 再校准', 'off', 2400); return; }
    if (state.warm < 1) { flash('光源还没预热好', 'off'); return; }
    state.cal = true;
    recompute();
    flash('校准完成：0 V 时透过率 = 100.0 %', 'ok');
  });

  // 02
  $('[data-action="record"]')?.addEventListener('click', recordEo);
  $('[data-action="auto-eo"]')?.addEventListener('click', autoEo);

  // 03
  for (const b of $$('[data-dir]')) {
    b.addEventListener('click', () => {
      if (b.dataset.dir === state.dir) return;
      state.dir = b.dataset.dir;
      state.angle = 0;
      // ★ 换向只把角度归零：0 V 的 100 % 基准没变，不必重新校准
      //   （教材要求"断电后再插取"是保护液晶板，不是重做归一化）
      syncSliders();
      recompute();
      flash(`改为${state.dir === 'h' ? '水平' : '垂直'}插入（断电后重插）`, 'ok', 2200);
    });
  }
  for (const b of $$('[data-viewv]')) {
    b.addEventListener('click', () => {
      state.viewV = Number(b.dataset.viewv);
      syncSliders();
      recompute();
    });
  }
  $('[data-action="record-view"]')?.addEventListener('click', recordView);
  $('[data-action="auto-view"]')?.addEventListener('click', autoView);

  // 04
  for (const b of $$('[data-action="preset"]')) {
    b.addEventListener('click', () => {
      const p = PRESETS[b.dataset.preset];
      if (!p) return;
      state.matrix = p.map((row) => row.slice());
      recompute();
      flash('已载入图案', 'ok');
    });
  }
  $('[data-action="clear-matrix"]')?.addEventListener('click', () => {
    state.matrix = blankMatrix();
    recompute();
    flash('已清屏（全亮）', 'ok');
  });
  for (const b of $$('[data-action="scan"]')) {
    b.addEventListener('click', () => {
      state.matrixOn = !state.matrixOn;
      syncSliders();
      recompute();
    });
  }

  // 主题 / 帮助 / 折叠
  applyTheme(savedTheme());
  $('[data-toggle-theme]').addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
  });
  const help = $('[data-help]');
  const openHelp = () => { if (help) { help.hidden = false; $('[data-help-close]')?.focus(); } };
  const closeHelp = () => { if (help) help.hidden = true; };
  $('[data-toggle-help]')?.addEventListener('click', openHelp);
  $('[data-help-close]')?.addEventListener('click', closeHelp);
  help?.addEventListener('click', (e) => { if (e.target === help) closeHelp(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && help && !help.hidden) closeHelp(); });

  for (const b of $$('[data-fold]')) {
    b.addEventListener('click', () => {
      const box = b.closest('.lcd-inset');
      box?.classList.toggle('is-folded');
      b.textContent = box?.classList.contains('is-folded') ? '▸' : '▾';
    });
  }

  window.addEventListener('resize', () => bench.resize());

  buildMatrixPad();
  syncSliders();
  setExp('prepare');
  setTab('data');

  if (!location.search.includes('skipintro')) setTimeout(openHelp, 260);

  // 预热：按真实时间推进（约 12 s 满，教学节奏）
  setInterval(() => {
    if (!state.power || !state.lampOn || state.warm >= 1) return;
    state.warm = Math.min(1, state.warm + 0.0085);
    if (state.exp === 'prepare') { renderJudge(); renderReadout(); bench.update({ T: currentT(), V: effVolt() }); }
  }, 100);

  // 扫描行 / 判据同步（3D 里的扫描由 bench 自己推，这里只读回来写文本）
  setInterval(() => {
    if (state.exp !== 'image') return;
    const r = (bench.state.scanRow >= 0 ? bench.state.scanRow : 0) + 1;
    setT('scan-row', String(r));
    setT('scan-row2', String(r));
    const j = $('[data-judge="scan"]');
    if (j && state.matrixOn) j.innerHTML = `第 <b>${r}</b> 行选通 · 一帧 20 ms`;
  }, 120);
}

function applyTheme(name) {
  applyTokens(name);
  document.documentElement.dataset.theme = name;
  bench.applyTheme();
  chartTv.refresh();
  chartView.refresh();
  const btn = $('[data-toggle-theme]');
  if (btn) btn.textContent = name === 'light' ? '深色主题' : '浅色主题';
  saveTheme(name);
}

// 探针句柄
window.__lc = {
  get state() { return state; },
  get bench() { return bench; },
  get eoRows() { return eoRows; },
  get viewData() { return viewData; },
  recompute, setExp, setView, setTab, applyTheme,
  recordEo, autoEo, recordView, autoView,
  currentT, effVolt, effAngle, canMeasure,
  INSTR, V_POINTS, VIEW_ANGLES, contrast, crossVoltage,
};

boot();
