/**
 * 精修四件套 —— 给**原生 range** 补上"不会一次调过头"的入口
 * ════════════════════════════════════════════════════════════════
 * 原生 range 的问题是**位置映射**：1 像素固定跨 (max − min) / 轨道宽。
 *   αx / αy ：±2° / 210 px ⇒ 1 px ≈ 1.1′，而环心容差只有 0.20 mm
 *             （f·tan α ≤ 0.20 mm，折合 3.8′ ≈ **3 px**）—— 手抖三下就超差。
 *   离焦 f  ：±2.5 mm / 210 px ⇒ 1 px = 0.024 mm，容差 0.30 mm 只有 12 px。
 * 两个都是"想调一点，一下全过"。
 *
 * 这里补四条入口，都不改映射本身（真手轮是另一套 ui，本工程没有）：
 *   ① **禁掉轨道点击跳变**：点轨道不再直接跳到鼠标位置，而是"从当前值起
 *      按位移增量走"。手滑点一下不会把 α 从 1.2′ 甩到 −2.5′。
 *   ② **键盘**：←/→（↑/↓）±1 格、PgUp/PgDn ±10 格、Home/End 到端点。
 *   ③ **滚轮**：1 格 / 格（上滚 = 增大），Shift ×10；触控板小步会累积。
 *   ④ **◀ ▶ 按钮**（bindStepper）：单击 1 格、按住 320 ms 后自动重复并加速。
 *
 * 约定：所有"格"= 该控件的 `step`（ax/ay 0.01′、粗调 0.001 mm）。
 * 写值一律走 `el.value` + 派发原生 `input` 事件 —— main.js 里那条
 * `addEventListener('input')` 是唯一把控件值写进 state 的路径，别绕开它。
 */

/** thumb 视觉总宽 = width 14 + border 2×2，CSS 里改 thumb 尺寸要同步这里 */
const THUMB = 18;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/** 把 step 属性翻成小数位数：0.01 → 2、0.001 → 3（别用 toFixed(2) 抹掉千分位） */
function decimalsOf(n) {
  const s = String(Math.abs(n));
  if (s.includes('e-')) return Math.min(12, Number(s.split('e-')[1]) + 1);
  const dot = s.indexOf('.');
  return dot < 0 ? 0 : s.length - dot - 1;
}

/**
 * 给一根 range 挂上①～③，并返回外部步进器（供 ◀ ▶ 按钮调用）。
 * @param {HTMLInputElement} el
 * @param {{ onStep?: (v:number)=>void }} [o]
 */
export function enhanceRange(el) {
  const min = parseFloat(el.min);
  const max = parseFloat(el.max);
  const step = parseFloat(el.step) || (max - min) / 100;
  const dec = Math.max(decimalsOf(step), decimalsOf(min));
  const span = max - min;

  const cur = () => parseFloat(el.value);
  const quantize = (v) => {
    const k = Math.round((clamp(v, min, max) - min) / step);
    return Number((min + k * step).toFixed(dec));
  };

  /** 写值：只有真的变了才派发 input，避免拖动时每帧重算整个场景 */
  const set = (v) => {
    const nv = quantize(v);
    if (nv === cur()) return false;
    el.value = nv;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  };
  const stepBy = (n) => set(cur() + n * step);

  // ─────────────────────────────────── ① 轨道点击不跳变
  // thumb 中心位置：浏览器把 thumb 圆心限制在 [THUMB/2, W − THUMB/2] 内
  const thumbCenterX = () => {
    const r = el.getBoundingClientRect();
    const t = span > 0 ? (cur() - min) / span : 0;
    return r.left + THUMB / 2 + t * Math.max(r.width - THUMB, 1);
  };

  let drag = null;
  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    // 按在 thumb 上 → 交给原生拖动（手感最好，也最省事）
    if (Math.abs(e.clientX - thumbCenterX()) <= THUMB / 2 + 4) {
      el.focus?.({ preventScroll: true });
      return;
    }
    // 按在轨道上 → 拦住原生的"位置跳变"，改成相对拖动：
    //   从**当前值**起步按位移增量走，点一下不动，拖多远走多远。
    e.preventDefault();
    try { el.setPointerCapture(e.pointerId); } catch { /* 合成事件没有真指针 */ }
    el.focus?.({ preventScroll: true });   // preventDefault 会挡掉默认聚焦，手动补
    drag = {
      x: e.clientX,
      v: cur(),
      w: Math.max(el.getBoundingClientRect().width - THUMB, 1),
    };
    el.classList.add('is-dragging');
  });

  el.addEventListener('pointermove', (e) => {
    if (!drag) return;
    e.preventDefault();
    set(drag.v + ((e.clientX - drag.x) / drag.w) * span);
  });

  const endDrag = () => {
    if (!drag) return;
    drag = null;
    el.classList.remove('is-dragging');
  };
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((t) =>
    el.addEventListener(t, endDrag));

  // ─────────────────────────────────── ② 键盘
  el.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    let n = 0;
    switch (e.key) {
      case 'ArrowRight': case 'ArrowUp': n = 1; break;
      case 'ArrowLeft': case 'ArrowDown': n = -1; break;
      case 'PageUp': n = 10; break;
      case 'PageDown': n = -10; break;
      case 'Home': e.preventDefault(); set(min); return;
      case 'End': e.preventDefault(); set(max); return;
      default: return;
    }
    e.preventDefault();                       // 否则方向键会带着页面滚
    stepBy(n * (e.shiftKey ? 10 : 1));
  });

  // ─────────────────────────────────── ③ 滚轮
  // 触控板一次捏合会连发几十个小 deltaY，攒够 30 才走一格，否则一划飞出量程
  let acc = 0;
  let lock = 0;
  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    const now = performance.now();
    if (now < lock) return;
    acc += e.deltaY;
    if (Math.abs(acc) < 30) return;
    const n = acc < 0 ? 1 : -1;               // 上滚 = 增大
    acc = 0;
    lock = now + 40;                          // ≈ 25 格/s 的上限
    stepBy(n * (e.shiftKey ? 10 : 1));
  }, { passive: false });

  return { el, set, stepBy, step: stepBy, get value() { return cur(); } };
}

/**
 * ④ ◀ ▶ 步进按钮：单击 1 格，按住 320 ms 后自动重复，连走 6 格再提速 5×。
 * 用 pointer capture 接住"按下后拖出按钮"的情况，松手/离开都一定停。
 * @param {HTMLElement} btn
 * @param {(n:number)=>void} onStep  n = ±1（加速时 ±5）
 * @param {number} dir  按钮方向：−1 / +1
 */
export function bindStepper(btn, onStep, dir = 1) {
  let tHold = 0;
  let tRep = 0;
  let n = 0;

  const fire = (mul) => onStep(dir * mul);

  const stop = () => {
    clearTimeout(tHold);
    clearInterval(tRep);
    tHold = tRep = 0;
    n = 0;
    btn.classList.remove('is-holding');
  };

  const tick = () => {
    n += 1;
    fire(n > 6 ? 5 : 1);
    if (n === 6) {                            // 连走 6 格后提速
      clearInterval(tRep);
      tRep = setInterval(tick, 18);
    }
  };

  btn.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    try { btn.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    stop();
    btn.classList.add('is-holding');
    fire(1);                                  // 单击立刻生效，没有 320 ms 延迟
    tHold = setTimeout(() => { tRep = setInterval(tick, 60); }, 320);
  });

  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((t) =>
    btn.addEventListener(t, stop));

  // 键盘激活（Tab + Enter/Space）时 click 的 detail 为 0；鼠标点击已由 pointerdown 处理
  btn.addEventListener('click', (e) => {
    if (e.detail === 0) fire(1);
  });

  return { stop };
}
