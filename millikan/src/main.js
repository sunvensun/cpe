/**
 * 密立根油滴实验（教材 实验 5.6）—— 主控制器
 *
 *   01 调平与喷油：调平 → 合电源 → 喷油 → 调焦 → 在显示器屏幕上选一颗油滴
 *   02 平衡与测量：平衡档转电压让油滴停住 → 提升到 0 线以上 → 下降 + 计时 → 确认记录
 *   03 数据处理：q = (4/3)πa³ρgd/U，q/e 取整得 n，e_i = q/n，求 ē ± σ
 *
 * ★ 时间轴：物理与计时都用同一个 dt 累加出来的 clock（秒），
 *   而且必须**子步进** —— 低帧率时一帧 0.2 s，如果只积分 0.05 s、时钟却加 0.2 s，
 *   测出来的 t 会差几倍（q 跟着差几倍）。
 */
import {
  INSTR, DROPS, NOISE_DROPS, driftSpeed, fallSpeed, chargeFrom, radiusFromTime,
  reverseCheck, clamp,
} from './core/millikan.js';
import { Bench, FOV } from './scene/bench.js';
import { MiniChart } from './ui/chart.js';
import { applyTokens, savedTheme, saveTheme } from './ui/theme.js';

const EXP_META = {
  setup: { title: '实验 01 · 调平与喷油', ctrl: '调平与喷油' },
  measure: { title: '实验 02 · 平衡与测量', ctrl: '平衡与测量' },
  analysis: { title: '实验 03 · 数据处理', ctrl: '数据处理' },
};

// ═══════════════════════════════════════════ 状态
const state = {
  exp: 'setup',
  on: false,
  level: 2.4,
  focus: 18,
  sprayed: false,
  sel: null,
  mode: 'balance',
  Vset: 0,
  V: 0,
};

const world = { drops: [], t: 0, timer: { armed: false, running: false, t0: 0, t: NaN, done: false } };
let records = [];

const FOCUS_BEST = 55;
const VCUT = 0.02;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const setT = (k, txt) => $$(`[data-t="${k}"]`).forEach((el) => { el.textContent = txt; });

const chart = new MiniChart($('[data-chart="main"]'), {
  xLabel: 'n（个电子）', yLabel: 'q / 10⁻¹⁹ C', color: 'cyan',
  autoScale: true, xZero: true,
  xTickFormat: (v) => v.toFixed(0),
  yTickFormat: (v) => v.toFixed(1),
});

const bench = new Bench({
  mount: $('[data-stage]'),
  on: {
    power: () => setPower(!state.on),
    mode: (m) => setMode(m),
    timer: () => {
      if (world.timer.running) { world.timer.running = false; world.timer.armed = false; renderAll(); }
      else armTimer();
    },
    reset: () => resetDrop(),
    record: () => recordOne(),
    spray: () => doSpray(),
    knob: (v) => { state.Vset = v; renderAll(); },
    pick: (u, v) => pickAt(u, v),
  },
});

// ═══════════════════════════════════════════ 物理
const selected = () => (state.sel == null ? null : world.drops[state.sel]);

function appliedVoltage() {
  if (!state.on) return 0;
  if (state.mode === 'down') return 0;
  if (state.mode === 'up') return Math.min(INSTR.Vmax, state.Vset + INSTR.Vboost);
  return state.Vset;
}

function spawnDrops() {
  world.drops = [];
  for (const ref of DROPS) {
    world.drops.push({ ref, s: ref.s0, x: ref.x, v: 0, noise: false });
  }
  for (const n of NOISE_DROPS) {
    world.drops.push({
      ref: { id: 0, a: n.a, q: 0, n: 0 },
      s: FOV.top + 0.25 + Math.random() * 1.4,
      x: n.x, v: n.v, noise: true,
    });
  }
  state.sprayed = true;
  state.sel = null;
}

/** 一帧推进：拆成 ≤0.03 s 的子步，积分和时钟用同一个 h */
function stepPhysics(dt) {
  const n = Math.max(1, Math.min(12, Math.ceil(dt / 0.03)));
  const h = dt / n;
  for (let i = 0; i < n; i++) advance(h);
}

function advance(dt) {
  world.t += dt;
  const V = appliedVoltage();
  state.V = V;
  const sel = selected();
  const prevS = sel ? sel.s : 0;

  for (const d of world.drops) {
    if (d === sel) {
      let v = driftSpeed(d.ref.a, d.ref.q, V);            // m/s，向下为正
      if (Math.abs(v) < 3e-6) v += (Math.random() - 0.5) * 3e-7;
      d.s += v * 1000 * dt;
      d.s = clamp(d.s, FOV.top + 0.02, FOV.bottom - 0.02);
    } else if (!d.noise) {
      d.s += fallSpeed(d.ref.a) * 1000 * dt;
      if (d.s > FOV.bottom) d.s = FOV.top + 0.12;
    } else {
      d.s += d.v * dt;
      if (d.s > FOV.bottom) d.s = FOV.top + 0.15;
    }
  }

  const tm = world.timer;
  if (sel) {
    if (tm.armed && !tm.running && prevS < 0 && sel.s >= 0) {
      tm.running = true;
      tm.t0 = world.t;
    }
    if (tm.running && sel.s >= INSTR.span) {
      tm.running = false;
      tm.armed = false;
      tm.done = true;
      tm.t = world.t - tm.t0;
      flash(`计时结束：t = ${tm.t.toFixed(2)} s`, 'ok', 2600);
      renderAll();
    }
  }
}

// ═══════════════════════════════════════════ 交互
function pickAt(u, v) {
  if (!state.sprayed) { flash('视场是空的，先喷油', 'off'); return; }
  const { xmm, s } = bench.hitTest(u, v);
  let best = -1, bd = 1e9;
  world.drops.forEach((d, i) => {
    if (d.noise) return;
    const ds = Math.abs(d.s - s);
    const dx = Math.abs(d.x - xmm);
    const dd = ds * ds + (dx * 2.2) ** 2;
    if (dd < bd) { bd = dd; best = i; }
  });
  if (best < 0 || bd > 0.08) { flash('点得离油滴太远了', 'off', 1600); return; }
  state.sel = best;
  world.timer = { armed: false, running: false, t0: 0, t: NaN, done: false };
  const d = world.drops[best];
  d.s = clamp(d.s, FOV.top + 0.05, 0.55);
  flash(`已选中第 ${d.ref.id} 颗油滴`);
  renderAll();
}

function setMode(mode) {
  state.mode = mode;
  if (mode === 'down') world.timer = { armed: false, running: false, t0: 0, t: NaN, done: false };
  renderAll();
}

function armTimer() {
  const sel = selected();
  if (!sel) { flash('先选一颗油滴', 'off'); return; }
  if (state.mode !== 'down') { flash('把档位切到「下降」再计时', 'off'); return; }
  if (sel.s > 1.0) { flash('油滴已经落过 6 线了：先「复位」', 'off', 2600); return; }
  world.timer = { armed: true, running: false, t0: 0, t: NaN, done: false };
  if (sel.s >= 0) {
    // 已经越过 0 线：把起点倒推回 0 线（相当于秒表本来就在 0 线按下）
    const v = fallSpeed(sel.ref.a) * 1000;
    world.timer.running = true;
    world.timer.t0 = world.t - sel.s / v;
  }
  flash('开始计时：越过 6 线自动停止（l = 1.2 mm）');
}

function resetDrop() {
  const sel = selected();
  if (!sel) { flash('先选一颗油滴', 'off'); return; }
  sel.s = FOV.top + 0.06;
  world.timer = { armed: false, running: false, t0: 0, t: NaN, done: false };
  renderAll();
}

function recordOne() {
  const sel = selected();
  if (!sel) { flash('先选一颗油滴', 'off'); return; }
  // ★ 不强制"平衡档"：学生测完下落时间常停在「下降」档，
  //   只要电压调准了、也有下落时间，就该记上（档位只影响能否读数，不影响记录）
  const dv = state.Vset - sel.ref.Vbal;
  if (Math.abs(dv) > 3) {
    flash(`油滴还没平衡（差 ${dv > 0 ? '+' : ''}${dv.toFixed(0)} V），先把电压调准`, 'off', 2600);
    return;
  }
  if (!Number.isFinite(world.timer.t) || !world.timer.done) {
    flash('还没有有效的下落时间：切「下降」、计时，让它走完 0→6 线', 'off', 3000);
    return;
  }
  const tMeas = Math.round(world.timer.t * (1 + (Math.random() - 0.5) * 0.004) * 100) / 100;
  const VMeas = Math.round(state.Vset);
  records.push({ id: sel.ref.id, V: VMeas, t: tMeas });
  world.timer = { armed: false, running: false, t0: 0, t: NaN, done: false };
  state.lastRec = { id: sel.ref.id, V: VMeas, t: tMeas, n: records.length };
  flash(`✓ 已记录：油滴 #${sel.ref.id}，U = ${VMeas} V，t = ${tMeas.toFixed(2)} s（共 ${records.length} 次）`, 'ok', 4200);
  renderAll();
}

function clearAll() {
  records = [];
  renderAll();
  flash('已清空全部数据');
}

function dropStats() {
  const out = [];
  for (const ref of DROPS) {
    const rs = records.filter((r) => r.id === ref.id);
    if (!rs.length) continue;
    const V = rs.reduce((a, r) => a + r.V, 0) / rs.length;
    const t = rs.reduce((a, r) => a + r.t, 0) / rs.length;
    const q = chargeFrom(V, t);
    const chk = reverseCheck(q);
    out.push({ id: ref.id, n: rs.length, V, t, q, ...chk, a: radiusFromTime(t) });
  }
  return out;
}

function resultStats() {
  const rows = dropStats();
  if (!rows.length) return { rows, e: NaN, sd: NaN, err: NaN };
  const e = rows.reduce((a, r) => a + r.e, 0) / rows.length;
  const sd = rows.length > 1
    ? Math.sqrt(rows.reduce((a, r) => a + (r.e - e) ** 2, 0) / (rows.length - 1))
    : NaN;
  return { rows, e, sd, err: (e - INSTR.E) / INSTR.E * 100 };
}

// ═══════════════════════════════════════════ 渲染
function renderAll() {
  const tm = world.timer;
  const tShow = tm.running ? world.t - tm.t0 : (tm.done ? tm.t : 0);
  bench.render({
    on: state.on, mode: state.mode, Vset: state.Vset, V: appliedVoltage(), level: state.level,
    tShow, sprayed: state.sprayed, focus: state.focus,
    nDrops: world.drops.filter((d) => !d.noise).length,
    hint: nextHint(),
  });
  renderControls();
  renderTables();
  renderResults();
  renderJudges();
  renderChart();
  updateStageOverlay();
}

/** 悬浮件：电源 / 喷油按钮跟着喷雾器走；显示器特写时露出操作条 */
function updateStageOverlay() {
  const box = $('[data-float-neb]');
  if (box) {
    const w = bench.sprayAnchor();
    const r = bench.canvas.getBoundingClientRect();
    if (w && r.width && !bench.spraying) {
      const v = w.clone().project(bench.camera);
      box.style.left = `${(v.x * 0.5 + 0.5) * r.width}px`;
      box.style.top = `${(-v.y * 0.5 + 0.5) * r.height}px`;
      box.hidden = false;
    } else {
      box.hidden = true;
    }
  }
  // 电源按钮：接通时变红
  const pw = $('[data-float="power"]');
  if (pw) {
    pw.classList.toggle('is-on', !!state.on);
    pw.title = state.on ? '电源已接通 —— 点一下断开' : '电源已断开 —— 点一下合上';
  }
  const acts = $('[data-stage-actions]');
  if (acts) acts.hidden = bench.viewName !== 'screen';
  // 显示器特写时把浮窗收起来：它会压住底部那排操作按钮
  const inset = $('[data-inset]');
  if (inset) {
    const fold = bench.viewName === 'screen';
    if (inset.classList.contains('is-folded') !== fold) {
      inset.classList.toggle('is-folded', fold);
      const f = $('[data-fold]');
      if (f) f.textContent = fold ? '▸' : '▾';
    }
  }
  // 操作条上的档位高亮
  $$('[data-sa]').forEach((b) => {
    const k = b.dataset.sa;
    const on = (k === 'up' || k === 'balance' || k === 'down') ? state.mode === k : false;
    b.classList.toggle('is-on', on);
  });
}

/** 场景底部那句操作提示 */
function nextHint() {
  const sel = selected();
  if (!state.on) return '合上电源';
  if (!state.sprayed) return '喷入油雾';
  if (Math.abs(state.focus - FOCUS_BEST) > 8) return '转调焦手轮，让油滴变成清晰的亮点';
  if (!sel) return '在显示器屏幕上点一颗油滴';
  if (state.mode === 'balance') {
    const dv = state.Vset - sel.ref.Vbal;
    if (Math.abs(dv) > 1.5) return dv < 0 ? '电压偏低 —— 往右转旋钮' : '电压偏高 —— 往左转旋钮';
    if (sel.s > VCUT) return '按「提升」，把油滴提到 0 线以上';
    return '按「下降」，再点「计时 / 暂停」';
  }
  if (state.mode === 'up') return '等油滴升到 0 线以上，再按「下降」';
  if (world.timer.running) return '等油滴越过 6 线，自动停表';
  if (world.timer.done) return '切回「平衡」档，按「确认」记录';
  return '点「计时 / 暂停」开始计时';
}

function renderControls() {
  $$('[data-slider="level"]').forEach((el) => { el.value = String(state.level); });
  $$('[data-val="level"]').forEach((el) => { el.textContent = (state.level >= 0 ? '+' : '') + state.level.toFixed(1); });
  $$('[data-slider="focus"]').forEach((el) => { el.value = String(state.focus); });
  $$('[data-val="focus"]').forEach((el) => { el.textContent = String(Math.round(state.focus)); });
  $$('[data-slider="V"]').forEach((el) => { el.value = String(state.Vset); });
  $$('[data-val="V"]').forEach((el) => { el.textContent = String(Math.round(state.Vset)); });
  const b = $('[data-bubble]');
  if (b) b.style.left = `${50 + state.level * 12}%`;

  const sel = selected();
  const tm = world.timer;
  setT('rd-t', (tm.running ? world.t - tm.t0 : (tm.done ? tm.t : 0)).toFixed(2));
  setT('cur-id', sel ? `#${sel.ref.id}` : '—');
  setT('cur-id2', sel ? `#${sel.ref.id}` : '—');
  setT('cur-V', sel ? String(Math.round(state.Vset)) : '—');
  setT('cur-V2', sel ? String(Math.round(state.Vset)) : '—');
  setT('cur-t', Number.isFinite(tm.t) ? tm.t.toFixed(2) : '—');
  setT('cur-t2', Number.isFinite(tm.t) ? tm.t.toFixed(2) : '—');
  setT('cur-mode', state.mode === 'balance' ? '平衡' : state.mode === 'up' ? '提升' : '下降');
  setT('st-power', state.on ? '已接通' : '断开');
  setT('st-level', (state.level >= 0 ? '+' : '') + state.level.toFixed(1));
  setT('st-level2', (state.level >= 0 ? '+' : '') + state.level.toFixed(1));
  const nReal = world.drops.filter((d) => !d.noise).length;
  setT('st-count', String(nReal));
  setT('st-count2', String(nReal));
  setT('st-pick', sel ? `#${sel.ref.id}` : '—');
  setT('st-pick2', sel ? `#${sel.ref.id}` : '—');
  setT('st-focus', String(Math.round(state.focus)));
  setT('rec-count', String(records.length));
  // 操作提示（3D 场景底部那条）与屏幕上的一句提醒
  const hint = nextHint();
  $$('[data-hint]').forEach((el) => { el.textContent = hint; });
  showTip(sel ? `已选 #${sel.ref.id}：${hint}` : '在显示器屏幕上点一下，可以选中油滴');
  // 底部读数条：优先显示刚测完的这一次，否则显示该油滴最近一条记录
  let rv = sel ? state.Vset : NaN;
  let rt = Number.isFinite(tm.t) ? tm.t : NaN;
  if (!Number.isFinite(rt) && sel) {
    const last = records.filter((r) => r.id === sel.ref.id).slice(-1)[0];
    if (last) { rv = last.V; rt = last.t; }
  }
  const q = Number.isFinite(rt) && rv ? chargeFrom(rv, rt) : NaN;
  setT('rd-V', Number.isFinite(rv) ? String(Math.round(rv)) : '—');
  setT('rd-t2', Number.isFinite(rt) ? rt.toFixed(2) : '—');
  setT('rd-q', Number.isFinite(q) ? (q * 1e19).toFixed(2) : '—');
  setT('rd-n', Number.isFinite(q) ? String(Math.max(1, Math.round(q / INSTR.E))) : '—');
  // 刚记下的这一条（记录后立刻能看见，不用去右栏翻）
  const lr = state.lastRec;
  setT('rd-last', lr ? `#${lr.id} · ${lr.V} V · ${lr.t.toFixed(2)} s` : '还没有记录');
  setT('rec-count', String(records.length));
}

function renderTables() {
  const t1 = $('[data-rows="t1"]');
  if (t1) {
    t1.innerHTML = records.map((r, i) => {
      const k = records.filter((x, j) => x.id === r.id && j <= i).length;
      return `<tr>
        <td class="mono">#${r.id}</td>
        <td class="mono">${k}</td>
        <td class="mono">${r.V}</td>
        <td class="mono">${r.t.toFixed(2)}</td>
      </tr>`;
    }).join('');
  }
  setT('t1-badge', `${records.length} 次`);

  const st = resultStats();
  const t2 = $('[data-rows="t2"]');
  if (t2) {
    t2.innerHTML = st.rows.map((r) => `<tr>
      <td class="mono">#${r.id}</td>
      <td class="mono">${r.V.toFixed(0)}</td>
      <td class="mono">${r.t.toFixed(2)}</td>
      <td class="mono">${(r.q * 1e19).toFixed(2)}</td>
      <td class="mono">${r.raw.toFixed(2)}</td>
      <td class="mono"><b>${r.n}</b></td>
      <td class="mono">${(r.e * 1e19).toFixed(3)}</td>
    </tr>`).join('');
  }
  setT('t2-badge', `${st.rows.length} / ${DROPS.length}`);
}

function renderResults() {
  const st = resultStats();
  setT('res-n', st.rows.length ? String(st.rows.length) : '—');
  setT('res-e', Number.isFinite(st.e) ? (st.e * 1e19).toFixed(3) : '—');
  setT('res-s', Number.isFinite(st.sd) ? (st.sd * 1e19).toFixed(3) : '—');
  setT('res-err', Number.isFinite(st.err) ? st.err.toFixed(2) : '—');
  const con = $('[data-concl]');
  if (con) {
    con.innerHTML = Number.isFinite(st.e) && st.rows.length >= 2
      ? `e = (${(st.e * 1e19).toFixed(3)} ± ${(st.sd * 1e19).toFixed(3)}) × 10⁻¹⁹ C，
         与公认值 1.602×10⁻¹⁹ C 相差 <b>${st.err.toFixed(2)} %</b>；
         各颗油滴的 q/e 都贴着整数 ${st.rows.map((r) => r.n).join('、')}，说明电荷是不连续的。`
      : '把 6 颗油滴都测完（每颗 2~3 次），这里给出 e 的平均值与标准偏差。';
  }
}

function renderJudges() {
  if (Math.abs(state.level) <= 0.3) setJudge('level', '气泡居中 ✓<span class="j-sub">极板水平，可以喷油了</span>', 'ok');
  else setJudge('level', `偏${state.level > 0 ? '右' : '左'} ${Math.abs(state.level).toFixed(1)} 格`, 'bad');

  const nDrop = world.drops.filter((d) => !d.noise).length;
  setJudge('spray', state.sprayed
    ? `视场里有 <b>${nDrop}</b> 颗油滴 ✓`
    : '视场里还没有油滴<span class="j-sub">点「喷油」</span>',
    state.sprayed ? 'ok' : '');

  const df = Math.abs(state.focus - FOCUS_BEST);
  if (df <= 8) setJudge('focus', '视场清晰 ✓', 'ok');
  else setJudge('focus', `模糊：手轮${state.focus < FOCUS_BEST ? '往右' : '往左'}转`, 'bad');

  const sel = selected();
  setJudge('pick', sel ? `已选第 <b>${sel.ref.id}</b> 颗 ✓<span class="j-sub">到 02 页调平衡电压</span>`
    : '在显示器屏幕上点一颗油滴', sel ? 'ok' : 'bad');
  setJudge('pick2', sel ? `当前第 <b>${sel.ref.id}</b> 颗` : '先在 01 页选一颗油滴', sel ? 'ok' : 'bad');

  if (!state.on) setJudge('bal', '主机没通电');
  else if (!sel) setJudge('bal', '先选一颗油滴', 'bad');
  else if (state.mode !== 'balance') setJudge('bal', '切到「平衡」档再调电压');
  else {
    const dv = state.Vset - sel.ref.Vbal;
    if (Math.abs(dv) <= 1.5) setJudge('bal', '已平衡 ✓<span class="j-sub">油滴停住了</span>', 'ok');
    else if (dv < 0) setJudge('bal', `电压偏低 <b>${Math.abs(dv).toFixed(0)} V</b><span class="j-sub">油滴还在下沉</span>`, 'bad');
    else setJudge('bal', `电压偏高 <b>${dv.toFixed(0)} V</b><span class="j-sub">油滴在往上飘</span>`, 'bad');
  }

  const tm = world.timer;
  if (!sel) setJudge('timer', '先选一颗油滴');
  else if (tm.running) setJudge('timer', `计时中… <b>${(world.t - tm.t0).toFixed(2)}</b> s`);
  else if (tm.done) setJudge('timer', `t = <b>${tm.t.toFixed(2)}</b> s ✓`, 'ok');
  else if (state.mode !== 'down') setJudge('timer', '计时要在「下降」档');
  else setJudge('timer', '点「开始计时」，越过 6 线自动停止', 'bad');

  const okBal = sel && state.mode === 'balance' && Math.abs(state.Vset - sel.ref.Vbal) <= 3;
  setJudge('rec', okBal && tm.done ? '可以记录 ✓<span class="j-sub">按主机上的「确认」</span>'
    : (!tm.done ? '还没有有效的下落时间' : '先把平衡电压调准（±3 V 内）'),
    okBal && tm.done ? 'ok' : '');

  const rows = dropStats();
  setJudge('ana', rows.length >= DROPS.length
    ? '六颗油滴都测了 ✓'
    : `已测 <b>${rows.length}</b> / ${DROPS.length} 颗油滴`,
    rows.length >= DROPS.length ? 'ok' : '');
}

function renderChart() {
  const note = $('[data-chart-note]');
  const rows = dropStats();
  if (!rows.length) {
    chart.opts.xTicks = null;
    chart.setPoints([]);
    chart.setExtraSeries([]);
    if (note) note.textContent = '还没有数据：六颗油滴都测完，点会落在过原点的直线上。';
    return;
  }
  chart.setPoints(rows.map((r) => ({ x: r.n, y: r.q * 1e19 })));
  const e = rows.reduce((a, r) => a + r.e, 0) / rows.length;
  const nMax = Math.max(...rows.map((r) => r.n)) + 1;
  chart.setExtraSeries([{
    points: [{ x: 0, y: 0 }, { x: nMax, y: e * 1e19 * nMax }],
    color: 'amber', dash: [7, 5], width: 2.0,
  }]);
  if (note) {
    note.innerHTML = `斜率 = e = <b>${(e * 1e19).toFixed(3)} × 10⁻¹⁹ C</b>，`
      + '点应当落在过原点的直线上；偏离说明该次测量误差偏大。';
  }
}

// ═══════════════════════════════════════════ 通用 UI
function setJudge(key, html, kind = '') {
  $$(`[data-judge="${key}"]`).forEach((el) => {
    el.classList.remove('ok', 'bad');
    if (kind) el.classList.add(kind);
    el.innerHTML = html;
  });
}

let flashTimer = null;
function flash(msg, kind = 'ok', ms = 2200) {
  const el = $('[data-status-text]');
  const chip = $('[data-status]');
  if (!el) return;
  el.textContent = msg;
  if (chip) { chip.classList.remove('ok', 'bad', 'off'); chip.classList.add(kind); }
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => {
    el.textContent = '系统就绪';
    chip?.classList.remove('ok', 'bad', 'off');
  }, ms);
}

function setExp(name) {
  if (!EXP_META[name]) return;
  state.exp = name;
  $$('.exp-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.exp === name));
  $$('[data-exp-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.expPane === name));
  const ct = $('[data-ctrl-title]');
  if (ct) ct.textContent = EXP_META[name].ctrl;
  const tag = $('[data-hud-tag]');
  if (tag) tag.textContent = EXP_META[name].title;
  setTab('data');
  renderAll();
}

function setTab(name) {
  $$('[data-tab]').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === name));
  $$('[data-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.pane === name));
  if (name === 'curve') chart.refresh();
}

function applyTheme(name) {
  applyTokens(name);
  document.documentElement.dataset.theme = name;
  bench.applyTheme(name);
  renderAll();
  chart.refresh();
  const btn = $('[data-toggle-theme]');
  if (btn) btn.textContent = name === 'light' ? '深色主题' : '浅色主题';
  saveTheme(name);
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

function bindControls() {
  $$('[data-slider="level"]').forEach((el) => el.addEventListener('input', () => {
    state.level = Number(el.value);
    renderAll();
  }));
  $$('[data-lnudge]').forEach((b) => b.addEventListener('click', () => {
    state.level = clamp(state.level + Number(b.dataset.lnudge), -3, 3);
    renderAll();
  }));
$$('[data-slider="focus"]').forEach((el) => el.addEventListener('input', () => {
    state.focus = Number(el.value);
    renderAll();
  }));
  $$('[data-slider="V"]').forEach((el) => el.addEventListener('input', () => {
    state.Vset = Number(el.value);
    renderAll();
  }));
  $$('[data-vnudge]').forEach((b) => b.addEventListener('click', () => {
    state.Vset = clamp(Math.round(state.Vset + Number(b.dataset.vnudge)), 0, INSTR.Vmax);
    renderAll();
  }));
  $$('[data-action="spray"]').forEach((b) => b.addEventListener('click', () => doSpray()));
  // 悬浮在喷雾器旁边的「电源」与「喷油」
  $$('[data-float="power"]').forEach((b) => b.addEventListener('click', () => setPower(!state.on)));
  $$('[data-float="spray"]').forEach((b) => b.addEventListener('click', () => doSpray()));
  // 显示器特写时的悬浮操作条
  $$('[data-sa]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.sa;
    if (k === 'timer') {
      if (world.timer.running) { world.timer.running = false; world.timer.armed = false; renderAll(); }
      else armTimer();
    } else if (k === 'record') recordOne();
    else if (k === 'reset') resetDrop();
    else setMode(k);
  }));
  // 浮窗折叠
  $$('[data-fold]').forEach((b) => b.addEventListener('click', () => {
    const box = b.closest('.tp-inset');
    if (!box) return;
    box.classList.toggle('is-folded');
    b.textContent = box.classList.contains('is-folded') ? '▸' : '▾';
  }));
  // 3D 机位切换
  $$('[data-view]').forEach((b) => b.addEventListener('click', () => {
    $$('[data-view]').forEach((x) => x.classList.toggle('is-on', x === b));
    bench.setView(b.dataset.view);
  }));
  $$('[data-action="clearall"]').forEach((b) => b.addEventListener('click', clearAll));
  $$('[data-exp]').forEach((b) => b.addEventListener('click', () => setExp(b.dataset.exp)));
  $$('[data-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  $$('[data-act="data"]').forEach((b) => b.addEventListener('click', () => {
    setTab('data');
    flash(`已记录 ${records.length} 次测量`, 'ok');
  }));
  $('[data-toggle-theme]')?.addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
  });
  window.addEventListener('resize', () => renderAll());
}

/** 场景底部那句提示：出现 2.6 s 后淡出，别一直压着仪器 */
let tipTimer = 0;
function showTip(txt) {
  const el = $('[data-stage-tip]');
  if (!el) return;
  if (el.textContent !== txt) el.textContent = txt;
  el.style.opacity = '1';
  clearTimeout(tipTimer);
  tipTimer = setTimeout(() => { el.style.opacity = '0'; }, 2600);
}

/** 喷油：左栏按钮与喷雾器旁的悬浮「喷油」都走这里 */
let sprayTimer = 0;
function doSpray() {
  if (!state.on) { flash('电源没合上：先点「电源」按钮，指示灯变红才喷油', 'off', 3000); return; }
  if (Math.abs(state.level) > 0.3) { flash('先把水准泡调平，否则油滴会斜着飘', 'off', 2800); return; }
  if (bench.spraying) return;
  // ★ 喷雾器先飞过去对准孔口，约 0.9 s 后才在视场里出现油滴
  if (!bench.playSpray()) return;
  const btn = $('[data-float="spray"]');
  if (btn) btn.classList.add('is-busy');
  flash('喷雾器正在移到油滴盒的喷孔处…', 'off', 2200);
  clearTimeout(sprayTimer);
  sprayTimer = setTimeout(() => {
    spawnDrops();
    renderAll();
    if (btn) btn.classList.remove('is-busy');
    flash('喷油完成：显示器视场里出现一批油滴，先调焦', 'ok', 2800);
  }, 900);
}

function setPower(on) {
  state.on = on;
  if (!on) {
    if (state.mode === 'down') state.mode = 'balance';
    world.timer = { armed: false, running: false, t0: 0, t: NaN, done: false };
  }
  renderAll();
  flash(on ? '电源已接通' : '电源已断开');
}

// ═══════════════════════════════════════════ 主循环
let last = 0;
let btnTick = 0;
function loop(now) {
  requestAnimationFrame(loop);
  if (!last) last = now;
  let dt = (now - last) / 1000;
  last = now;
  if (dt > 0.2) dt = 0.2;
  if (state.on) stepPhysics(dt);
  // 屏幕上的 OSD 每帧跟一次：电压随档位变（提升档 +250 V）、时间在走
  const tm = world.timer;
  const tShow = tm.running ? world.t - tm.t0 : (tm.done ? tm.t : 0);
  bench.draw({
    on: state.on, mode: state.mode, Vset: state.Vset, V: appliedVoltage(),
    sprayed: state.sprayed, focus: state.focus,
    nDrops: world.drops.filter((d) => !d.noise).length,
    tShow,
  }, { drops: world.drops, sel: selected() });
  bench.frame(dt);
  if (tm.running) setT('rd-t', tShow.toFixed(2));
  // 悬浮喷油按钮跟着相机/喷雾器走（每帧，很便宜）
  if (btnTick++ % 2 === 0) updateStageOverlay();
}

function boot() {
  bindControls();
  const helpApi = bindHelp();
  applyTheme(savedTheme());
  renderAll();
  setExp('setup');
  if (!location.search.includes('skipintro')) setTimeout(() => helpApi.open(), 260);
  requestAnimationFrame(loop);
}

window.__mil = {
  get state() { return state; },
  get world() { return world; },
  get records() { return records; },
  bench, setExp, setTab, setView: (v) => bench.setView(v), applyTheme, setPower, setMode, armTimer, recordOne, resetDrop, clearAll, doSpray,
  spawnDrops, dropStats, resultStats, chargeFrom, driftSpeed, INSTR, DROPS, FOV,
  quickStart() {
    state.level = 0; state.on = true; state.focus = FOCUS_BEST;
    spawnDrops(); renderAll();
  },
  pickBalanced(i) {
    state.sel = i;
    const d = world.drops[i];
    d.s = FOV.top + 0.1;
    state.mode = 'balance';
    state.Vset = Math.round(d.ref.Vbal);
    renderAll();
  },
};

boot();
