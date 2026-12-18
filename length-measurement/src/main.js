/**
 * 长度测量 —— 主控制器
 *
 * 01 米尺      分度值 1 mm，估读到 0.1 mm
 * 02 游标卡尺  50 分度，0.02 mm，不估读
 * 03 千分尺    0.5 mm / 50 格 = 0.01 mm，估读到 0.001 mm
 *
 * ★ 真值由滑杆位置决定，界面上不直接显示答案；放大读数窗只画刻线。
 * ★ 判定同时看「数值」和「书写位数」（有效数字教学）。
 */
import { LengthBench } from './scene/bench.js';
import { MiniChart } from './ui/chart.js';
import { drawGauge } from './ui/gauges.js';
import { theme, applyTokens, savedTheme, saveTheme } from './ui/theme.js';
import {
  INSTR, KINDS, fmt, snap, checkReading, explain, stats,
} from './core/length.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const NAME = { ruler: '米尺', caliper: '游标卡尺', micro: '螺旋测微器（千分尺）' };
const SHORT = { ruler: '米尺', caliper: '游标卡尺', micro: '千分尺' };
const COLOR = { ruler: 'cyan', caliper: 'amber', micro: 'violet' };

// ═══════════════════════ 状态
const state = {
  exp: 'ruler',
  pos: { ruler: 37.4, caliper: 12.34, micro: 5.000 },   // 千分尺试件默认 5.000 mm（0~10 mm）
  idx: { ruler: 0, caliper: 0, micro: 0 },
  last: { ruler: null, caliper: null, micro: null },  // { text, result, truth, revealed }
};
const rec = { list: [] };   // { kind, read, truth, err }

const bench = new LengthBench($('#stage'));
window.__lm = { state, rec, bench, INSTR };

const chart = new MiniChart($('[data-chart="c1"]'), {
  xLabel: '测量序号', yLabel: '读数 − 真值 / mm', color: 'cyan', autoScale: false,
});

// ═══════════════════════ 小工具
function setT(key, val) {
  for (const el of $$(`[data-t="${key}"]`)) el.textContent = val;
}
function pane(kind) { return $(`[data-exp-pane="${kind}"]`); }
function setPaneT(kind, key, val) {
  const host = pane(kind);
  if (!host) return;
  for (const el of $$(`[data-t="${key}"]`, host)) el.textContent = val;
}
function judge(kind, key, msg, cls) {
  const el = $(`[data-t-judge="${key}"]`, pane(kind));
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('ok', 'bad');
  if (cls) el.classList.add(cls);
}
function answerEl(kind) { return $('[data-answer]', pane(kind)); }
function sliderEl(kind) {
  const map = { ruler: 'posR', caliper: 'posC', micro: 'posM' };
  return $(`[data-slider="${map[kind]}"]`);
}
function toast(msg) {
  const el = $('[data-toast]');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('is-on');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('is-on'), 2600);
}
const clue = {
  ruler: '分度值 1 mm · 估读到 0.1 mm',
  caliper: '50 格游标跨 49 mm · 0.02 mm · 不估读',
  micro: '螺距 0.5 mm / 50 格 = 0.01 mm · 估读到 0.001 mm',
};

// ═══════════════════════ 仪器位置 / 答题

/** 设置某个仪器的量值（mm），取消该仪器上一次判定 */
function setPos(kind, mm, keepAnswer = false) {
  const inst = INSTR[kind];
  const v = snap(Math.min(inst.max, Math.max(inst.min, mm)), inst.step);
  state.pos[kind] = Number(v.toFixed(4));
  const el = sliderEl(kind);
  if (el) el.value = String(state.pos[kind]);
  state.last[kind] = null;
  if (!keepAnswer) {
    const a = answerEl(kind);
    if (a) a.value = '';
  }
  judge(kind, 'j-answer', '先读放大窗的刻线，再填数提交');
  bench.setPos(kind, state.pos[kind]);
  renderAll();
}

function nextSpecimen(kind) {
  const arr = INSTR[kind].specimens;
  const i = (state.idx[kind] + 1) % arr.length;
  state.idx[kind] = i;
  setPos(kind, arr[i]);
  toast(`${SHORT[kind]}：换到第 ${i + 1} 个试件`);
}

function randomPos(kind) {
  const inst = INSTR[kind];
  const n = Math.round((inst.max - inst.min) / inst.step);
  const v = inst.min + Math.floor(Math.random() * (n + 1)) * inst.step;
  setPos(kind, v);
  toast('已换到随机位置 —— 重新读刻线');
}

function submit(kind) {
  const inst = INSTR[kind];
  const a = answerEl(kind);
  const text = a ? a.value : '';
  const res = checkReading(kind, text, state.pos[kind]);
  state.last[kind] = { text, result: res, truth: state.pos[kind], revealed: true };
  judge(kind, 'j-answer', res.msg, res.ok ? 'ok' : 'bad');
  toast(res.msg);
  renderAll();
}

function reveal(kind) {
  const L = state.last[kind];
  if (L) L.revealed = true;
  else state.last[kind] = { text: '', result: null, truth: state.pos[kind], revealed: true };
  setT('gauge-foot', `读数分解：${explain(kind, state.pos[kind])}`);
  renderAll();
}

function record(kind) {
  const L = state.last[kind];
  if (!L || !L.result) { toast('先提交读数，再记录'); return; }
  if (!L.result.ok) { toast('读数还没判对 —— 再看一遍刻线'); return; }
  const read = Number(L.text);
  rec.list.push({ kind, read, truth: L.truth, err: read - L.truth });
  toast(`已记录：${SHORT[kind]} ${fmt(read, INSTR[kind].decimals)} mm`);
  renderAll();
}

// ═══════════════════════ 渲染
function renderAll() {
  renderLive();
  renderTables();
  renderCharts();
}

function renderLive() {
  const k = state.exp;
  setPaneT(k, 'pos-val', fmt(state.pos[k], INSTR[k].decimals));
  setPaneT(k, 'j-specimen', `试件 ${state.idx[k] + 1}/${INSTR[k].specimens.length} · ${clue[k]}`);
  setT('rd-kind', SHORT[k]);
  setT('rd-least', String(INSTR[k].least));
  setT('idx', String(state.idx[k] + 1));
  const L = state.last[k];
  setT('rd-check', L ? (L.result ? (L.result.ok ? '判定正确' : '读数偏差') : '已看解析') : '未提交');

  // 放大窗：★ 默认只画刻线；点「看解析」或提交后才写读数分解
  const show = !!(L && L.revealed);
  drawGauge($('[data-gauge]'), k, state.pos[k], { reveal: show });
  setT('gauge-tag', show ? '已显示读数分解' : '读刻线，不显示答案');
  const foot = $('[data-t="gauge-foot"]');
  if (foot) {
    foot.textContent = show
      ? `读数分解：${explain(k, state.pos[k])}`
      : `${clue[k]} · 提交读数或点「看解析」显示分解式`;
    foot.classList.toggle('is-reveal', show);
  }
  setPaneT(k, 'j-rec', rec.list.length ? `已记录 ${rec.list.filter((r) => r.kind === k).length} 个 ${SHORT[k]} 读数` : '提交并判定后即可记录');
}

function renderTables() {
  const tb = $('[data-rows="main"]');
  setT('j-count', `${rec.list.length} 条`);
  if (!tb) return;
  if (!rec.list.length) {
    tb.innerHTML = '<tr><td class="empty" colspan="5">还没有数据</td></tr>';
  } else {
    tb.innerHTML = rec.list.map((r, i) => `<tr data-i="${i}">
      <td>${SHORT[r.kind]}</td>
      <td><b>${fmt(r.read, INSTR[r.kind].decimals)}</b></td>
      <td>${fmt(r.truth, INSTR[r.kind].decimals)}</td>
      <td>${r.err >= 0 ? '+' : ''}${fmt(r.err, 3)}</td>
      <td style="text-align:right"><button class="btn btn-ghost btn-del" data-del="${i}" title="删除这一条" style="padding:1px 6px;font-size:11px;line-height:1.4">✕</button></td>
    </tr>`).join('');
  }
  // 统计
  setT('stat-n', `${rec.list.length} 条`);
  for (const k of KINDS) {
    const s = stats(rec.list.filter((r) => r.kind === k));
    setT(`st-${k}`, s.n ? `${fmt(s.mean, INSTR[k].decimals)} mm · s = ${fmt(s.sd, 3)}` : '—');
  }
}

function renderCharts() {
  const byKind = (k) => rec.list.map((r, i) => ({ r, i })).filter((x) => x.r.kind === k)
    .map((x) => ({ x: x.i + 1, y: x.r.err }));
  chart.opts.autoScale = false;
  chart.opts.xMin = 0; chart.opts.xMax = Math.max(6, rec.list.length + 1);
  chart.opts.yMin = -1; chart.opts.yMax = 1;
  chart.opts.xTickFormat = (v) => String(Math.round(v));
  chart.opts.yTickFormat = (v) => v.toFixed(1);
  chart.setPoints([]);
  chart.setCurve(null);
  chart.setHLines([{ y: 0, color: 'label' }]);
  chart.setExtraSeries(KINDS.map((k) => ({
    points: byKind(k), color: COLOR[k], width: 0, dotR: 3.6,
  })));
  chart.render();
  const empty = $('[data-t="c1-empty"]');
  if (empty) empty.hidden = rec.list.length > 0;
}

// ═══════════════════════ 页签 / 事件
function setExp(name) {
  if (!KINDS.includes(name)) return;
  state.exp = name;
  $$('[data-exp]').forEach((b) => b.classList.toggle('is-active', b.dataset.exp === name));
  $$('[data-exp-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.expPane === name));
  setT('ctrl-title', NAME[name]);
  const tag = $('[data-hud-tag]');
  if (tag) tag.textContent = `实验 0${KINDS.indexOf(name) + 1} · ${SHORT[name]}`;
  $$('[data-view]').forEach((b) => b.classList.toggle('is-active', b.dataset.view === name));
  bench.setKind(name);
  bench.setView(name);
  renderAll();
}

function setTab(name) {
  $$('[data-tab]').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === name));
  $$('[data-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.pane === name));
  setTimeout(() => { chart.refresh(); renderCharts(); }, 60);
}

function bind() {
  $$('[data-exp]').forEach((b) => b.addEventListener('click', () => setExp(b.dataset.exp)));

  const sl = (kind) => {
    const el = sliderEl(kind);
    if (!el) return;
    el.addEventListener('input', (e) => setPos(kind, Number(e.target.value)));
  };
  KINDS.forEach(sl);

  // 左栏按钮：从所在 pane 取仪器名（同一 data-action 三处都要绑）
  const inPane = (sel, fn) => $$(sel).forEach((b) => {
    const host = b.closest('[data-exp-pane]');
    const kind = host ? host.dataset.expPane : state.exp;
    b.addEventListener('click', () => fn(kind));
  });
  inPane('[data-action="next-specimen"]', nextSpecimen);
  inPane('[data-action="random-pos"]', randomPos);
  inPane('[data-action="submit"]', submit);
  inPane('[data-action="reveal"]', reveal);
  inPane('[data-action="record"]', record);
  inPane('[data-action="clear"]', () => {
    rec.list.length = 0;
    for (const k of KINDS) state.last[k] = null;
    for (const k of KINDS) judge(k, 'j-answer', '先读放大窗的刻线，再填数提交');
    toast('数据已清空');
    renderAll();
  });

  // 输入框回车提交
  $$('[data-answer]').forEach((el) => {
    const host = el.closest('[data-exp-pane]');
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submit(host ? host.dataset.expPane : state.exp);
    });
  });

  // 数据表删除（事件委托）
  const tb = $('[data-rows="main"]');
  if (tb) tb.addEventListener('click', (e) => {
    const b = e.target.closest('[data-del]');
    if (!b) return;
    const i = Number(b.dataset.del);
    if (!(i >= 0) || i >= rec.list.length) return;
    const r = rec.list.splice(i, 1)[0];
    toast(`已删除 ${SHORT[r.kind]} 那一条`);
    renderAll();
  });

  $$('[data-view]').forEach((b) => b.addEventListener('click', () => {
    $$('[data-view]').forEach((x) => x.classList.toggle('is-active', x === b));
    bench.setView(b.dataset.view);
  }));
  $$('[data-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));

  const themeBtn = $('[data-toggle-theme]');
  if (themeBtn) themeBtn.addEventListener('click', () => {
    const next = theme.name === 'dark' ? 'light' : 'dark';
    applyTokens(next);
    document.documentElement.setAttribute('data-theme', next);
    saveTheme(next);
    bench.applyTheme();
    setT('theme-label', next === 'dark' ? '浅色主题' : '深色主题');
    renderAll();
  });

  $$('[data-toggle-help]').forEach((b) => b.addEventListener('click', () => { $('[data-help]').hidden = false; }));
  $$('[data-help-close]').forEach((b) => b.addEventListener('click', () => { $('[data-help]').hidden = true; }));
  $$('[data-fold]').forEach((b) => b.addEventListener('click', () => {
    const host = b.closest('[data-inset]');
    host.classList.toggle('is-folded');
    b.textContent = host.classList.contains('is-folded') ? '▸' : '▾';
  }));

  window.addEventListener('resize', () => { bench.resize(); renderAll(); });
}

// ═══════════════════════ 初始化
function init() {
  applyTokens(savedTheme());
  document.documentElement.setAttribute('data-theme', theme.name);
  setT('theme-label', theme.name === 'dark' ? '浅色主题' : '深色主题');
  bench.applyTheme();
  bind();
  for (const k of KINDS) {
    const el = sliderEl(k);
    if (el) el.value = String(state.pos[k]);
    bench.setPos(k, state.pos[k]);
  }
  setExp('ruler');
  renderAll();

  if (!/[?&]skipintro/.test(location.search)) {
    setTimeout(() => { const h = $('[data-help]'); if (h) h.hidden = false; }, 260);
  }
}
init();
