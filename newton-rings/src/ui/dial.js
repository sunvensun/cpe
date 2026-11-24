/**
 * 增量式虚拟手轮（测微鼓轮）
 * ════════════════════════════════════════════════════════════════
 * 为什么不用 <input type="range">：
 *   原生 range 的取值是 `min + (鼠标x / 轨道宽) × (max − min)` —— **位置映射**。
 *   1 像素固定跨 (max − min) / 轨道宽：微调 ±50 μm / 210 px = 0.48 μm/px，
 *   折合 1.5 条干涉环（λ/2 = 0.316 μm）。手一抖 5 px 就吞吐七八环。
 *
 *   ⚠ 改 step 完全没用：step 只决定数值**取整到哪一格**，不改变像素→物理量
 *     的映射。step 从 0.1 改成 0.01，1 px 仍然走 0.48 μm，只是多一位小数。
 *     真正要换的是映射方式本身。
 *
 * 这里改成**增量映射**（真实手轮的手感）：
 *   Δ值 = −dy × stepPerPx            （向上拖 = 增大）
 *   拖 1 px 永远只走 1 格，跟拖多远、拖多快、从哪儿开始拖都无关；
 *   没有"点一下轨道跳到某值"的跳变事故。
 *
 * 交互：
 *   · 上下拖动        —— 按当前灵敏档累加（0.1 / 1 / 10 μm 每格）
 *   · 按住 Shift      —— 临时加速 10×（快速过掉几十环，松手再精修）
 *   · 松手            —— 吸附到 grid（0.1 μm），读数永远干净
 *   · 拖到端点        —— 钳制并高亮（反向立刻响应，无空行程）
 *   · ←/→ ↑/↓         —— **两档**：←→ 走最小分度（grid = 1 μm = 0.001 mm，细调），
 *                        ↑↓ 走 keyStep（本项目 10 μm = 0.01 mm，粗调，一按跨 1/15 条环）；
 *                        PgUp/PgDn = 10 个 keyStep
 *   · 按住 Shift      —— 上面所有步长 ×10（↑↓ 变成 0.1 mm，快速跨环）
 *   · 滚轮            —— 1 格（同 ←→），Shift ×10
 *   · ◀ ▶ 按钮        —— 单击 1 格、长按自动重复（见 finetune.js 的 bindStepper）
 *   后三条是给"不想用鼠标拖"的场合准备的：数环时按 3 次正好吞吐 1 条条纹，
 *   比盯着鼓轮拖动更容易数清。
 *
 * 状态值以**微米**为单位，与 main.js 的 state.dFine 一致。
 */

import { theme } from './theme.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export class Dial {
  constructor(el, o = {}) {
    this.el = el;
    this.min = o.min ?? -500;
    this.max = o.max ?? 500;
    this.grid = o.grid ?? 0.1;               // 吸附网格 / μm
    this.keyStep = o.keyStep ?? this.grid;   // ↑↓ / PgUp / PgDn 的步长 / μm
    this.stepPerPx = o.stepPerPx ?? 0.1;     // 灵敏档 / (μm per px)
    this.fastMul = o.fastMul ?? 10;          // Shift 加速倍数
    this.revUm = (o.revPerMm ?? 0.5) * 1000; // 鼓轮一圈对应的 μm（0.5 mm = 500 μm）
    this.onInput = o.onInput || null;

    this._raw = clamp(o.value ?? 0, this.min, this.max); // 连续值（不吸附，防止慢拖丢步）
    this._value = this._snap(this._raw);                 // 显示 / 对外值（已吸附）
    this._drag = null;
    this._clamped = false;

    this._build();
    this._bind();
    this.draw();
  }

  // ─────────────────────────────────────── 构建
  _build() {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'dial-canvas';
    this.el.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    this.resize();
  }

  resize() {
    const s = Math.round(this.el.clientWidth || 92);
    this.size = s;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.round(s * this.dpr);
    this.canvas.height = Math.round(s * this.dpr);
    this.canvas.style.width = `${s}px`;
    this.canvas.style.height = `${s}px`;
    this.draw();
  }

  // ─────────────────────────────────────── 交互
  _bind() {
    const el = this.el;

    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      // preventDefault 挡住了默认聚焦，手动补上 —— 否则点完手轮按方向键没反应
      el.focus?.({ preventScroll: true });
      try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      this._drag = { y: e.clientY, id: e.pointerId };
      el.classList.add('is-dragging');
    });

    el.addEventListener('pointermove', (e) => {
      if (!this._drag || e.pointerId !== this._drag.id) return;
      e.preventDefault();
      const dy = this._drag.y - e.clientY;   // 向上拖 → dy > 0 → 增大
      if (!dy) return;
      this._drag.y = e.clientY;
      const k = this.stepPerPx * (e.shiftKey ? this.fastMul : 1);
      this._nudge(dy * k);
    });

    const end = (e) => {
      if (!this._drag) return;
      el.releasePointerCapture?.(this._drag.id);
      this._drag = null;
      el.classList.remove('is-dragging');
      // 松手吸附到网格，保证读数（以及记进表格的 Δd）是干净的一位小数
      const snapped = this._snap(this._raw);
      if (snapped !== this._raw) {
        this._raw = snapped;
        if (snapped !== this._value) {
          this._value = snapped;
          this.draw();
          this._emit();
        }
      }
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('lostpointercapture', end);

    // ── 键盘 / 滚轮：不想拖鼠标时的两条细调入口 ──
    // 单位固定用 grid（最小分度 0.1 μm），不跟灵敏档走 —— 档位只管"拖动多快"，
    // 方向键永远一格一格来，否则 10 档按一下跳 10 μm = 32 条环。
    el.tabIndex = 0;
    el.setAttribute('role', 'slider');
    el.setAttribute('aria-label', '微调手轮');
    el.setAttribute('aria-valuemin', String(this.min));
    el.setAttribute('aria-valuemax', String(this.max));
    this._syncAria();

    el.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      let n = 0;
      let step = this.grid;                   // ←→ 与滚轮：最小分度，一格一格对环
      switch (e.key) {
        // ★ ↑↓ 是"粗调"：默认 0.01 mm（keyStep），一按跨 1/15 条环，不用按几十次
        case 'ArrowUp': n = 1; step = this.keyStep; break;
        case 'ArrowDown': n = -1; step = this.keyStep; break;
        // ←→ 保留细调，和 ◀ ▶ 按钮同口径
        case 'ArrowRight': n = 1; break;
        case 'ArrowLeft': n = -1; break;
        case 'PageUp': n = 10; step = this.keyStep; break;
        case 'PageDown': n = -10; step = this.keyStep; break;
        case 'Home': e.preventDefault(); this._nudge(this.min - this._raw); return;
        case 'End': e.preventDefault(); this._nudge(this.max - this._raw); return;
        default: return;
      }
      e.preventDefault();                       // 方向键别带着页面滚
      this._nudge(n * step * (e.shiftKey ? 10 : 1));
    });

    let acc = 0;
    let lock = 0;
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      const now = performance.now();
      if (now < lock) return;
      acc += e.deltaY;                          // 触控板会连发几十个小 delta，先攒
      if (Math.abs(acc) < 30) return;
      const n = acc < 0 ? 1 : -1;               // 上滚 = 增大
      acc = 0;
      lock = now + 40;
      this._nudge(n * this.grid * (e.shiftKey ? 10 : 1));
    }, { passive: false });
  }

  /** 一步 = 一个最小分度（0.1 μm）；◀ ▶ 按钮与键盘共用这个口径 */
  stepOnce(n = 1) {
    this._nudge(n * this.grid);
  }

  _syncAria() {
    this.el.setAttribute('aria-valuenow', String(this._value));
    this.el.setAttribute('aria-valuetext', `${this._value.toFixed(1)} 微米`);
  }

  _nudge(d) {
    const prev = this._value;
    this._raw = clamp(this._raw + d, this.min, this.max);
    const atMin = this._raw <= this.min + 1e-9;
    const atMax = this._raw >= this.max - 1e-9;
    const clamped = atMin || atMax;
    if (clamped !== this._clamped) {
      this._clamped = clamped;
      this.el.classList.toggle('is-clamped', clamped);
      this.draw();
    }
    const v = this._snap(this._raw);
    if (v !== prev) {
      this._value = v;
      this.draw();
      this._syncAria();
      this._emit();
    }
  }

  _snap(v) {
    // grid 最小 0.1，四位小数足够消掉 0.1×3 = 0.30000000000000004 这类浮点尾巴
    return Number((Math.round(v / this.grid) * this.grid).toFixed(4));
  }

  _emit() {
    if (this.onInput) this.onInput(this._value);
  }

  // ─────────────────────────────────────── 外部接口
  get value() { return this._value; }

  /** 静默设值（切实验 / 重置时用，不回灌 onInput，避免自我递归） */
  setValue(v) {
    this._raw = clamp(v, this.min, this.max);
    this._value = this._snap(this._raw);
    this._clamped = this._raw <= this.min + 1e-9 || this._raw >= this.max - 1e-9;
    this.el.classList.toggle('is-clamped', this._clamped);
    this.draw();
    this._syncAria();
  }

  setMin(v) {
    this.min = Math.min(v, this.max);
    this.el.setAttribute('aria-valuemin', String(this.min));
    if (this._raw < this.min) {
      this._raw = this.min;
      this._value = this._snap(this._raw);
      this._clamped = true;
      this.el.classList.add('is-clamped');
      this.draw();
      this._syncAria();
      this._emit();
    } else {
      this._clamped = this._raw <= this.min + 1e-9 || this._raw >= this.max - 1e-9;
      this.el.classList.toggle('is-clamped', this._clamped);
      this.draw();
    }
  }

  setStepPerPx(k) {
    this.stepPerPx = k;
  }

  // ─────────────────────────────────────── 绘制
  draw() {
    const c = this.ctx;
    if (!c) return;
    const C = theme.dial;
    const S = this.size;
    const R = S / 2;
    const cx = R;
    const cy = R;
    const rOut = R - 0.5;
    const rFace = R - 8.5;
    const rHub = R * 0.30;

    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, S, S);

    // 盘面（左上打光的径向渐变，让圆盘看起来是凸的）
    const g = c.createRadialGradient(cx - R * 0.3, cy - R * 0.4, R * 0.06, cx, cy, rFace);
    g.addColorStop(0, C.faceHi);
    g.addColorStop(0.65, C.face);
    g.addColorStop(1, C.face);
    c.beginPath();
    c.arc(cx, cy, rFace, 0, TAU);
    c.fillStyle = g;
    c.fill();
    c.lineWidth = 1;
    c.strokeStyle = this._clamped ? C.mark : C.ring;
    c.stroke();

    // 滚花环（48 条细齿）
    const nK = 48;
    const rIn = rFace + 1.6;
    const rKn = rOut - 1.1;
    c.strokeStyle = C.knurl;
    c.lineWidth = 1.1;
    c.lineCap = 'butt';
    c.beginPath();
    for (let i = 0; i < nK; i++) {
      const a = (i / nK) * TAU + 0.05;
      c.moveTo(cx + Math.cos(a) * rIn, cy + Math.sin(a) * rIn);
      c.lineTo(cx + Math.cos(a) * rKn, cy + Math.sin(a) * rKn);
    }
    c.stroke();

    // 转动部分：50 格刻度 + 零位红线（一圈 = 0.5 mm = 500 μm，每格 10 μm）
    const rot = (this._value / this.revUm) * TAU;
    c.save();
    c.translate(cx, cy);
    c.rotate(rot);
    const N = 50;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * TAU - Math.PI / 2;
      const major = i % 5 === 0;
      const r1 = rFace * 0.93;
      const r2 = rFace * (major ? 0.62 : 0.74);
      c.strokeStyle = major ? C.tickMajor : C.tick;
      c.lineWidth = major ? 1.7 : 1.0;
      c.beginPath();
      c.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
      c.lineTo(Math.cos(a) * r2, Math.sin(a) * r2);
      c.stroke();
    }
    c.strokeStyle = C.mark;
    c.lineWidth = 1.6;
    c.beginPath();
    c.moveTo(0, -rFace * 0.955);
    c.lineTo(0, -rHub * 0.86);
    c.stroke();
    c.restore();

    // 中心轴（略凸起，压住刻度内圈）
    const gh = c.createRadialGradient(cx - rHub * 0.45, cy - rHub * 0.45, 1, cx, cy, rHub);
    gh.addColorStop(0, C.faceHi);
    gh.addColorStop(1, C.hub);
    c.beginPath();
    c.arc(cx, cy, rHub, 0, TAU);
    c.fillStyle = gh;
    c.fill();
    c.lineWidth = 1;
    c.strokeStyle = C.ring;
    c.stroke();
    c.beginPath();
    c.arc(cx, cy, 1.9, 0, TAU);
    c.fillStyle = C.dim;
    c.fill();
  }
}
