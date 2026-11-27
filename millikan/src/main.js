/**
 * 密立根油滴实验（教材 实验 5.6）—— 主控制器
 *
 *   01 调平与喷油：调平 → 合电源 → 喷油 → 调焦 → 在监视器里选一颗油滴
 *   02 平衡与测量：调平衡电压让油滴停住 → 提升到 0 线以上 → 下降 → 计时 → 记录
 *   03 数据处理：q = (4/3)πa³ρgd/U，q/e 取整得 n，e_i = q/n，求 ē ± σ
 *
 * ★ 时间轴：物理与计时都用同一个 dt 累加出来的 clock（秒），
 *   不用 performance.now() —— 切标签页/掉帧时两者会对不上。
 */
import {
  INSTR, DROPS, NOISE_DROPS, driftSpeed, fallSpeed, chargeFrom, radiusFromTime,
  reverseCheck, clamp, balanceVoltage,
} from './core/millikan.js';
import { MillikanBench } from './scene/bench.js';
import { MiniChart } from './ui/chart.js';
import { theme, applyTokens, savedTheme, saveTheme } from './ui/theme.js';

const EXP_META = {
  setup: { title: '实验 01 · 调平与喷油', ctrl: '调平与喷油', view: 'iso' },
  measure: { title: '实验 02 · 平衡与测量', ctrl: '平衡与测量', view: 'bench' },
  analysis: { title: '实验 03 · 数据处理', ctrl: '数据处理', view: 'iso' },
};

// ═══════════════════════════════════════════ 状态
const state = {
  exp: 'setup',
  on: false,
  level: 2.4,          // 水准泡偏移（格），0 为水平
  focus: 18,           // 调焦手轮 0~100，55 最清
  sprayed: false,
  sel: null,           // 选中的油滴在 world.drops 里的下标
  mode: 'balance',     // up | balance | down
  Vset: 0,             // 平衡电压旋钮（V）
  V: 0,                // 极板上实际电压（V）
  clock: 0,
};

/** 时间轴 / 油滴 / 计时 */
const world = {
  drops: [],
  t: 0,
  timer: { armed: false, running: false, t0: 0, t: NaN, done: false },
};

/** 测量记录：{ id, V, t } */
let records = [];

const FOCUS_BEST = 55;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const setT = (k, txt) => $$(`[data-t="${k}"]`).forEach((el) => { el.textContent = txt; });
const setH = (k, html) => $$(`[data-t="${k}"]`).forEach((el) => { el.innerHTML = html; });

const bench = new MillikanBench($('#stage'));
const chart = new MiniChart($('[data-chart="main"]'), {
  xLabel: 'n（个电子）', yLabel: 'q / 10⁻¹⁹ C', color: 'cyan',
  autoScale: true, xZero: true,
  xTickFormat: (v) => v.toFixed(0),
  yTickFormat: (v) => v.toFixed(1),
});

// ═══════════════════════════════════════════ 物理
const selected = () => (state.sel == null ? null : world.drops[state.sel]);

/** 极板上实际电压 */
function appliedVoltage() {
  if (!state.on) return 0;
  if (state.mode === 'down') return 0;
  if (state.mode === 'up') return Math.min(INSTR.Vmax, state.Vset + INSTR.Vboost);
  return state.Vset;
}

/** 撒油：选中的油滴 + 背景油滴 */
function spawnDrops() {
  world.drops = [];
  for (const ref of DROPS) {
    world.drops.push({ ref, s: ref.s0, x: ref.x, v: 0, visible: true, noise: false });
  }
  for (const n of NOISE_DROPS) {
    world.drops.push({
      ref: { id: 0, a: n.a, q: 0, n: 0 },
      s: INSTR.fovTop + 0.3 + Math.random() * 1.6,
      x: n.x, v: n.v, visible: true, noise: true,
    });
  }
  state.sprayed = true;
  state.sel = null;
}

/**
 * 一帧的推进（dt 秒）
 * ★ 必须**子步进**：低帧率时一帧可能有 0.2 s，如果只用 0.05 s 去积分、时钟却加 0.2 s，
 *   油滴就会比计时"慢 4 倍"（q 直接差几倍）。这里把 dt 拆成若干 ≤0.03 s 的小步，
 *   时钟和积分用同一个 h，计时才和运动一致。
 */
function stepPhysics(dt) {
  const n = Math.max(1, Math.min(12, Math.ceil(dt / 0.03)));
  const h = dt / n;
  for (let i = 0; i < n; i++) advance(h);
}

/** 一个子步 */
function advance(dtc) {
  world.t += dtc;
  const V = appliedVoltage();
  state.V = V;

  const sel = selected();
  const prevS = sel ? sel.s : 0;

  for (const d of world.drops) {
    if (!d.visible) continue;
    if (d === sel) {
      // 选中的：受电场控制（终端速度模型）
      let v = driftSpeed(d.ref.a, d.ref.q, V);            // m/s，向下为正
      if (Math.abs(v) < 3e-6) v += (Math.random() - 0.5) * 3e-7;   // 布朗抖动
      d.s += v * 1000 * dtc;
      // 别掉出视场
      if (d.s > INSTR.fovBottom - 0.05) d.s = INSTR.fovBottom - 0.05;
      if (d.s < INSTR.fovTop + 0.06) d.s = INSTR.fovTop + 0.06;
    } else if (!d.noise) {
      // 没选中的本组油滴：也按自己的速度落，落到下面回到上面
      d.s += fallSpeed(d.ref.a) * 1000 * dtc;
      if (d.s > INSTR.fovBottom) d.s = INSTR.fovTop + 0.15;
    } else {
      d.s += d.v * dtc;
      if (d.s > INSTR.fovBottom) d.s = INSTR.fovTop + 0.2;
    }
  }

  // 计时：过 0 线开始、过 6 线停止
  const tm = world.timer;
  if (sel) {
    if (tm.armed && !tm.running && prevS < INSTR.line0 && sel.s >= INSTR.line0) {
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
  if (tm.running) setT('rd-t', (world.t - tm.t0).toFixed(2));
  setT('mon-t', (tm.running ? world.t - tm.t0 : (tm.done ? tm.t : 0)).toFixed(2));
}

// ═══════════════════════════════════════════ 监视器（分划板）
const RET = { xMin: -0.55, xMax: 0.55, padL: 30, padR: 10, padT: 12, padB: 20 };

function retSize() {
  const cv = $('[data-reticle]');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = cv.clientWidth || 300;
  const h = cv.clientHeight || 248;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
  }
  return { cv, ctx: cv.getContext('2d'), w, h, dpr };
}

function drawReticle() {
  const { cv, ctx, w, h, dpr } = retSize();
  const sTop = INSTR.fovTop, sBot = INSTR.fovBottom;
  const px = (xmm) => RET.padL + (xmm - RET.xMin) / (RET.xMax - RET.xMin) * (w - RET.padL - RET.padR);
  const py = (s) => RET.padT + (s - sTop) / (sBot - sTop) * (h - RET.padT - RET.padB);

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  // 屏幕底色（始终是暗的 —— 这是显示器，不跟主题）
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#061016');
  g.addColorStop(1, '#030809');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  // 暗角
  const vg = ctx.createRadialGradient(w / 2, h / 2, h * 0.2, w / 2, h / 2, h * 0.75);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.55)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, w, h);

  // 分划板横线：0.2 mm 一格
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let k = 0; k <= 10; k++) {
    const s = k * INSTR.tickMM;
    if (s > sBot) break;
    const y = py(s);
    const isZero = k === 0;
    const isSix = k === INSTR.line1;
    ctx.strokeStyle = isZero ? 'rgba(255,196,90,0.85)'
      : isSix ? 'rgba(90,230,190,0.80)' : 'rgba(120,180,200,0.30)';
    ctx.lineWidth = isZero || isSix ? 1.4 : 1;
    ctx.beginPath();
    ctx.moveTo(RET.padL - 4, y);
    ctx.lineTo(w - RET.padR + 4, y);
    ctx.stroke();
    ctx.fillStyle = isZero || isSix ? '#d8e8ee' : 'rgba(150,190,205,0.62)';
    ctx.font = '600 10px ui-monospace, Consolas, monospace';
    if (k <= INSTR.line1) ctx.fillText(String(k), RET.padL - 8, y);
  }

  // 中央横向刻度尺（测布朗运动用）
  const yc = py(0.9);
  ctx.strokeStyle = 'rgba(120,180,200,0.35)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(px(-0.32), yc);
  ctx.lineTo(px(0.32), yc);
  ctx.stroke();
  for (let i = -6; i <= 6; i++) {
    const x = px(i * 0.05);
    const big = i % 2 === 0;
    ctx.beginPath();
    ctx.moveTo(x, yc - (big ? 5 : 3));
    ctx.lineTo(x, yc + (big ? 5 : 3));
    ctx.stroke();
  }

  // 右侧 l = 1.2 mm 标注
  ctx.strokeStyle = 'rgba(90,230,190,0.55)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(w - RET.padR - 2, py(0));
  ctx.lineTo(w - RET.padR - 2, py(INSTR.span));
  ctx.stroke();
  ctx.save();
  ctx.translate(w - RET.padR + 1, (py(0) + py(INSTR.span)) / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(120,220,200,0.75)';
  ctx.font = '600 9px ui-sans-serif, system-ui, sans-serif';
  ctx.fillText('l = 1.2 mm', 0, 0);
  ctx.restore();

  // 油滴
  const blur = Math.min(1, Math.abs(state.focus - FOCUS_BEST) / 45);
  const sel = selected();
  if (state.sprayed) {
    for (const d of world.drops) {
      if (!d.visible || d.s < sTop || d.s > sBot) continue;
      const x = px(d.x);
      const y = py(d.s);
      const base = 1.9 + d.ref.a * 1e6 * 1.1;           // 半径 px
      const r = base * (1 + blur * 2.6);
      const alpha = (d === sel ? 0.95 : 0.62) * (1 - blur * 0.62);
      const grd = ctx.createRadialGradient(x, y, 0, x, y, r * 2.6);
      grd.addColorStop(0, `rgba(255,252,232,${alpha})`);
      grd.addColorStop(0.32, `rgba(255,236,170,${alpha * 0.55})`);
      grd.addColorStop(1, 'rgba(255,220,140,0)');
      ctx.fillStyle = grd;
      ctx.beginPath();
      ctx.arc(x, y, r * 2.6, 0, Math.PI * 2);
      ctx.fill();
      // 芯
      ctx.fillStyle = `rgba(255,255,248,${alpha})`;
      ctx.beginPath();
      ctx.arc(x, y, Math.max(0.8, r * 0.55), 0, Math.PI * 2);
      ctx.fill();

      if (d === sel) {
        ctx.strokeStyle = 'rgba(90,230,190,0.95)';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(7, r * 2.6), 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x - 11, y); ctx.lineTo(x - 6, y);
        ctx.moveTo(x + 6, y); ctx.lineTo(x + 11, y);
        ctx.stroke();
      }
    }
  }

  // 顶部信息
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.font = '600 9px ui-monospace, Consolas, monospace';
  ctx.fillStyle = 'rgba(140,200,215,0.72)';
  ctx.fillText(`${state.mode === 'balance' ? '平衡' : state.mode === 'up' ? '提升' : '下降'}  U = ${Math.round(state.V)} V`, 6, 4);

  if (!state.sprayed) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(160,200,215,0.45)';
    ctx.font = '600 11px ui-sans-serif, system-ui, sans-serif';
    ctx.fillText('视场是空的 —— 先喷油', w / 2, h / 2);
  }
}

// ═══════════════════════════════════════════ 交互
function selectDropAt(clientX, clientY) {
  const cv = $('[data-reticle]');
  const r = cv.getBoundingClientRect();
  const w = r.width, h = r.height;
  const x = clientX - r.left;
  const y = clientY - r.top;
  const sTop = INSTR.fovTop, sBot = INSTR.fovBottom;
  const s = sTop + (y - RET.padT) / (h - RET.padT - RET.padB) * (sBot - sTop);
  const xmm = RET.xMin + (x - RET.padL) / (w - RET.padL - RET.padR) * (RET.xMax - RET.xMin);
  let best = -1, bd = 1e9;
  world.drops.forEach((d, i) => {
    if (d.noise) return;                     // 背景油滴不可选
    const ds = Math.abs(d.s - s);
    const dx = Math.abs(d.x - xmm);
    const dd = ds * ds + (dx * 2.2) ** 2;
    if (dd < bd) { bd = dd; best = i; }
  });
  if (best < 0 || bd > 0.09) return;
  state.sel = best;
  world.timer = { armed: false, running: false, t0: 0, t: NaN, done: false };
  const d = world.drops[best];
  d.s = clamp(d.s, -0.35, 0.6);
  flash(`已选中第 ${d.ref.id} 颗油滴`);
  renderAll();
}

function setMode(mode) {
  state.mode = mode;
  if (mode === 'down') {
    world.timer = { armed: false, running: false, t0: 0, t: NaN, done: false };
  }
  renderAll();
}

function armTimer() {
  const sel = selected();
  if (!sel) { flash('先选一颗油滴', 'off'); return; }
  if (state.mode !== 'down') { flash('把档位切到「下降」再计时', 'off'); return; }
  if (sel.s > 1.0) { flash('油滴已经落过 6 线了：先「复位油滴」', 'off', 2600); return; }
  world.timer = { armed: true, running: false, t0: 0, t: NaN, done: false };
  // 已经越过 0 线：把起点"倒推"回 0 线（相当于秒表本来就在 0 线处按下），
  // 这样即使学生晚按一点，测到的仍是完整的 0 → 6 线时间。
  if (sel.s >= INSTR.line0) {
    const v = fallSpeed(sel.ref.a) * 1000;          // mm/s
    world.timer.running = true;
    world.timer.t0 = world.t - sel.s / v;
  }
  flash('开始计时：越过 6 线自动停止（l = 1.2 mm）');
  renderAll();
}

function resetDrop() {
  const sel = selected();
  if (!sel) { flash('先选一颗油滴', 'off'); return; }
  sel.s = -0.35;
  world.timer = { armed: false, running: false, t0: 0, t: NaN, done: false };
  renderAll();
}

function recordOne() {
  const sel = selected();
  if (!sel) { flash('先选一颗油滴', 'off'); return; }
  if (state.mode !== 'balance') { flash('记录时要在「平衡」档', 'off'); return; }
  const dv = state.Vset - sel.ref.Vbal;
  if (Math.abs(dv) > 3) {
    flash(`油滴还没平衡（差 ${dv > 0 ? '+' : ''}${dv.toFixed(0)} V），先把电压调准`, 'off', 2600);
    return;
  }
  if (!Number.isFinite(world.timer.t) || !world.timer.done) {
    flash('还没有有效的下落时间：切「下降」、开始计时，让它走完 0→6 线', 'off', 3000);
    return;
  }
  // 测量噪声：读数 0.01 s、电压 1 V
  const tMeas = Math.round(world.timer.t * (1 + (Math.random() - 0.5) * 0.004) * 100) / 100;
  const VMeas = Math.round(state.Vset);
  records.push({ id: sel.ref.id, V: VMeas, t: tMeas });
  world.timer = { armed: false, running: false, t0: 0, t: NaN, done: false };
  flash(`已记录：油滴 #${sel.ref.id}，U = ${VMeas} V，t = ${tMeas.toFixed(2)} s`);
  renderAll();
}

function clearAll() {
  records = [];
  renderAll();
  flash('已清空全部数据');
}

/** 每颗油滴的汇总 */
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
  renderControls();
  renderTables();
  renderResults();
  renderJudges();
  renderChart();
  bench.update({
    on: state.on, mode: state.mode, Vset: state.Vset, V: state.V,
    tShow: world.timer.running ? world.t - world.timer.t0 : (world.timer.done ? world.timer.t : 0),
    lit: state.on,
  });
  bench.setDrops(world.drops.map((d) => ({
    s: d.s, x: d.x, a: d.ref.a, selected: d === selected(), visible: d.visible,
  })));
  drawReticle();
}

function renderControls() {
  $$('[data-slider="level"]').forEach((el) => { el.value = String(state.level); });
  $$('[data-val="level"]').forEach((el) => { el.textContent = (state.level >= 0 ? '+' : '') + state.level.toFixed(1); });
  $$('[data-slider="focus"]').forEach((el) => { el.value = String(state.focus); });
  $$('[data-val="focus"]').forEach((el) => { el.textContent = String(Math.round(state.focus)); });
  $$('[data-slider="V"]').forEach((el) => { el.value = String(state.Vset); });
  $$('[data-val="V"]').forEach((el) => { el.textContent = String(Math.round(state.Vset)); });

  $$('[data-mode]').forEach((b) => {
    const on = b.dataset.mode === state.mode;
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  $$('[data-action="power"]').forEach((b) => {
    b.textContent = state.on ? '断开电源' : '合上电源';
    b.classList.toggle('is-on', state.on);
  });
  $$('[data-action="timer"]').forEach((b) => {
    b.textContent = world.timer.running ? '暂停计时' : (world.timer.done ? '重新计时' : '开始计时');
    b.classList.toggle('is-on', world.timer.running);
  });
  setT('rd-t', (world.timer.done ? world.timer.t : 0).toFixed(2));
  setT('mon-V', String(Math.round(state.V)).padStart(3, '0'));
  setT('mon-mode', state.mode === 'balance' ? '平衡' : state.mode === 'up' ? '提升' : '下降');
  setT('mon-pick', state.sel == null ? '未选油滴' : `油滴 #${selected()?.ref.id ?? '—'}`);
  const sel = selected();
  setT('cur-id', sel ? `#${sel.ref.id}` : '—');
  setT('cur-V', sel ? String(Math.round(state.Vset)) : '—');
  setT('cur-t', Number.isFinite(world.timer.t) ? world.timer.t.toFixed(2) : '—');
  setT('cur-mode', state.mode === 'balance' ? '平衡' : state.mode === 'up' ? '提升' : '下降');
  // 01 页状态
  setT('st-power', state.on ? '已接通' : '断开');
  setT('st-level', (state.level >= 0 ? '+' : '') + state.level.toFixed(1));
  setT('st-count', String(world.drops.filter((d) => !d.noise && d.visible).length));
  setT('st-pick', sel ? `#${sel.ref.id}` : '—');
  setT('st-focus', String(Math.round(state.focus)));
}

function renderTables() {
  const t1 = $('[data-rows="t1"]');
  if (t1) {
    const rows = records.slice().sort((a, b) => (a.id - b.id) || (a.t - b.t));
    t1.innerHTML = rows.map((r) => {
      const k = records.filter((x) => x.id === r.id).indexOf(r) + 1;
      return `<tr>
        <td class="mono">#${r.id}</td>
        <td class="mono">${k}</td>
        <td class="mono">${r.V}</td>
        <td class="mono">${r.t.toFixed(2)}</td>
      </tr>`;
    }).join('');
  }
  setT('t1-badge', `${records.length} 次`);

  const t2 = $('[data-rows="t2"]');
  const st = resultStats();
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
  // 电源
  setJudge('power', state.on ? '已接通 ✓<span class="j-sub">可以喷油了</span>' : '主机断电<span class="j-sub">先合上电源</span>', state.on ? 'ok' : 'bad');

  // 调平
  if (Math.abs(state.level) <= 0.3) setJudge('level', '气泡居中 ✓<span class="j-sub">极板水平，可以喷油了</span>', 'ok');
  else setJudge('level', `气泡偏${state.level > 0 ? '右' : '左'} ${Math.abs(state.level).toFixed(1)} 格<span class="j-sub">旋到 ±0.3 格以内</span>`, 'bad');

  // 喷油
  const nDrop = world.drops.filter((d) => !d.noise).length;
  setJudge('spray', state.sprayed
    ? `视场里有 <b>${nDrop}</b> 颗油滴 ✓<span class="j-sub">下一步：调焦</span>`
    : '视场里还没有油滴<span class="j-sub">点「喷油」</span>',
    state.sprayed ? 'ok' : '');

  // 调焦
  const df = Math.abs(state.focus - FOCUS_BEST);
  if (df <= 8) setJudge('focus', '视场清晰 ✓<span class="j-sub">油滴是边缘锐利的小亮点</span>', 'ok');
  else setJudge('focus', `视场模糊<span class="j-sub">手轮${state.focus < FOCUS_BEST ? '往右' : '往左'}转（当前 ${Math.round(state.focus)} %）</span>`, 'bad');

  // 选滴
  const sel = selected();
  if (!sel) setJudge('pick', '在左下监视器里点一颗油滴', 'bad');
  else setJudge('pick', `已选第 <b>${sel.ref.id}</b> 颗 ✓<span class="j-sub">到 02 页调平衡电压</span>`, 'ok');

  // 档位
  setJudge('mode', state.mode === 'balance'
    ? '平衡档：极板加平衡电压'
    : state.mode === 'up' ? '提升档：平衡电压 + 250 V，油滴被推上去'
      : '下降档：极板电压 0 V，油滴匀速下落');

  // 平衡
  if (!state.on) setJudge('bal', '主机没通电');
  else if (!sel) setJudge('bal', '先在 01 页选一颗油滴', 'bad');
  else if (state.mode !== 'balance') setJudge('bal', '切到「平衡」档再调电压');
  else {
    const dv = state.Vset - sel.ref.Vbal;
    if (Math.abs(dv) <= 1.5) setJudge('bal', '已平衡 ✓<span class="j-sub">油滴停住了，可以记录</span>', 'ok');
    else if (dv < 0) setJudge('bal', `电压偏低 <b>${Math.abs(dv).toFixed(0)} V</b><span class="j-sub">油滴还在下沉，往上加</span>`, 'bad');
    else setJudge('bal', `电压偏高 <b>${dv.toFixed(0)} V</b><span class="j-sub">油滴在往上飘，往下减</span>`, 'bad');
  }

  // 计时
  const tm = world.timer;
  if (!sel) setJudge('timer', '先选一颗油滴');
  else if (tm.running) setJudge('timer', `计时中… <b>${(world.t - tm.t0).toFixed(2)}</b> s`);
  else if (tm.done) setJudge('timer', `t = <b>${tm.t.toFixed(2)}</b> s ✓<span class="j-sub">切「平衡」档记录</span>`, 'ok');
  else if (state.mode !== 'down') setJudge('timer', '计时要在「下降」档');
  else setJudge('timer', '点「开始计时」，越过 6 线自动停止', 'bad');

  // 记录
  const okBal = sel && state.mode === 'balance' && Math.abs(state.Vset - sel.ref.Vbal) <= 3;
  setJudge('rec', okBal && tm.done
    ? '可以记录 ✓<span class="j-sub">同一颗油滴测 3 次</span>'
    : (!tm.done ? '还没有有效的下落时间' : '先把平衡电压调准（±3 V 内）'),
    okBal && tm.done ? 'ok' : '');

  // 03
  const rows = dropStats();
  setJudge('ana', rows.length >= DROPS.length
    ? '六颗油滴都测了 ✓<span class="j-sub">看下面的表 2 与结果</span>'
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
  chart.opts.xTicks = null;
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
  setTab(name === 'measure' ? 'data' : (name === 'analysis' ? 'data' : 'data'));
  bench.setView(EXP_META[name].view);
  renderAll();
}

function setTab(name) {
  $$('[data-tab]').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === name));
  $$('[data-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.pane === name));
  if (name === 'curve') chart.refresh();
}

// ═══════════════════════════════════════════ 主题 / 帮助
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

// ═══════════════════════════════════════════ 绑定
function bindControls() {
  // 调平
  $$('[data-slider="level"]').forEach((el) => el.addEventListener('input', () => {
    state.level = Number(el.value);
    renderAll();
  }));
  $$('[data-lnudge]').forEach((b) => b.addEventListener('click', () => {
    state.level = clamp(state.level + Number(b.dataset.lnudge), -3, 3);
    renderAll();
  }));

  // 调焦
  $$('[data-slider="focus"]').forEach((el) => el.addEventListener('input', () => {
    state.focus = Number(el.value);
    renderAll();
  }));

  // 电源
  $$('[data-action="power"]').forEach((b) => b.addEventListener('click', () => setPower(!state.on)));
  bench.onPower = (id) => {
    if (id === 'power') setPower(!state.on);
  };

  // 喷油
  $$('[data-action="spray"]').forEach((b) => b.addEventListener('click', () => {
    if (Math.abs(state.level) > 0.3) { flash('先把水准泡调平，否则油滴会斜着飘', 'off', 2800); return; }
    spawnDrops();
    renderAll();
    flash('喷油完成：视场里出现一批油滴，先调焦');
  }));

  // 选油滴（点监视器）
  const cv = $('[data-reticle]');
  cv?.addEventListener('click', (e) => {
    if (!state.sprayed) { flash('视场是空的，先喷油', 'off'); return; }
    selectDropAt(e.clientX, e.clientY);
  });

  // 档位
  $$('[data-mode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));

  // 平衡电压
  $$('[data-slider="V"]').forEach((el) => el.addEventListener('input', () => {
    state.Vset = Number(el.value);
    renderAll();
  }));
  $$('[data-vnudge]').forEach((b) => b.addEventListener('click', () => {
    state.Vset = clamp(Math.round(state.Vset + Number(b.dataset.vnudge)), 0, INSTR.Vmax);
    renderAll();
  }));

  // 计时 / 复位 / 记录 / 清空
  $$('[data-action="timer"]').forEach((b) => b.addEventListener('click', () => {
    if (world.timer.running) { world.timer.running = false; world.timer.armed = false; renderAll(); return; }
    armTimer();
  }));
  $$('[data-action="reset"]').forEach((b) => b.addEventListener('click', resetDrop));
  $$('[data-action="record"]').forEach((b) => b.addEventListener('click', recordOne));
  $$('[data-action="clearall"]').forEach((b) => b.addEventListener('click', clearAll));

  // 子实验 / 页签 / 视角
  $$('[data-exp]').forEach((b) => b.addEventListener('click', () => setExp(b.dataset.exp)));
  $$('[data-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  $$('[data-view]').forEach((b) => b.addEventListener('click', () => {
    bench.setView(b.dataset.view);
    $$('[data-view]').forEach((x) => x.classList.toggle('is-active', x.dataset.view === b.dataset.view));
  }));

  // 主题
  $('[data-toggle-theme]')?.addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
  });

  window.addEventListener('resize', () => drawReticle());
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
let lastFrame = 0;
function loop(now) {
  requestAnimationFrame(loop);
  if (!lastFrame) lastFrame = now;
  let dt = (now - lastFrame) / 1000;
  lastFrame = now;
  if (dt > 0.2) dt = 0.2;          // 切标签页回来别一次跳太远
  if (state.on) stepPhysics(dt);
  // 视场里没有选中油滴时也要刷新监视器（布朗抖动/背景油滴在动）
  drawReticle();
  bench.setDrops(world.drops.map((d) => ({
    s: d.s, x: d.x, a: d.ref.a, selected: d === selected(), visible: d.visible,
  })));
}

// ═══════════════════════════════════════════ 启动
function boot() {
  bindControls();
  const helpApi = bindHelp();
  applyTheme(savedTheme());
  state.level = 2.4;
  renderAll();
  setExp('setup');
  if (!location.search.includes('skipintro')) setTimeout(() => helpApi.open(), 260);
  requestAnimationFrame(loop);
}

window.__mil = {
  get state() { return state; },
  get world() { return world; },
  get records() { return records; },
  get bench() { return bench; },
  setExp, setTab, setView: (v) => bench.setView(v), applyTheme, setPower, setMode, armTimer, recordOne, resetDrop, clearAll,
  spawnDrops, drawReticle, chargeFrom, driftSpeed, dropStats, resultStats,
  INSTR, DROPS,
  /** 测试用：调平 + 通电 + 喷油 + 调焦 */
  quickStart() {
    state.level = 0; state.on = true; state.focus = FOCUS_BEST;
    spawnDrops(); renderAll();
  },
  /** 测试用：选中第 i 颗（从 0 起）并把它平衡好 */
  pickBalanced(i) {
    state.sel = i;
    const d = world.drops[i];
    d.s = -0.3;
    state.mode = 'balance';
    state.Vset = Math.round(d.ref.Vbal);
    renderAll();
  },
};

boot();
