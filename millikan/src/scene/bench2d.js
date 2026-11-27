/**
 * 密立根油滴实验 —— 2D 仪器界面
 *
 *   左：CCD 监视器（橄榄绿荧光屏 + 分划板 + 油滴），点油滴可选中
 *   右：实验操作台（电源 / 提升·平衡·下降 / 计时·暂停 / 复位 / 确认 / 电压调节旋钮）
 *
 * 全部用 SVG 画（按钮即 <g data-act>），所以缩放不失真、点击目标清晰。
 * 监视器用 canvas 画 —— 油滴每帧都在动。
 */

const SVG = `
<svg viewBox="0 0 560 424" preserveAspectRatio="xMidYMid meet" class="bench-svg" aria-label="密立根油滴实验仪">
  <defs>
    <linearGradient id="panelGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#f4f7f9"/><stop offset="1" stop-color="#e4eaef"/>
    </linearGradient>
    <linearGradient id="scopeGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#3f8b84"/><stop offset="0.45" stop-color="#2e6f69"/><stop offset="1" stop-color="#1d4b47"/>
    </linearGradient>
    <linearGradient id="darkGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#4a525a"/><stop offset="1" stop-color="#22282e"/>
    </linearGradient>
    <radialGradient id="redBtn" cx="0.36" cy="0.32" r="0.8">
      <stop offset="0" stop-color="#e8564a"/><stop offset="0.55" stop-color="#c62f22"/><stop offset="1" stop-color="#8d1b12"/>
    </radialGradient>
    <radialGradient id="glass" cx="0.4" cy="0.34" r="0.8">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.95"/>
      <stop offset="0.55" stop-color="#e2ecf3" stop-opacity="0.72"/>
      <stop offset="1" stop-color="#c2d2de" stop-opacity="0.55"/>
    </radialGradient>
    <radialGradient id="knobGrad" cx="0.36" cy="0.3" r="0.85">
      <stop offset="0" stop-color="#5c646c"/><stop offset="0.6" stop-color="#2a3036"/><stop offset="1" stop-color="#14181c"/>
    </radialGradient>
    <filter id="soft" x="-30%" y="-30%" width="160%" height="160%">
      <feDropShadow dx="0" dy="2" stdDeviation="2.4" flood-color="#7d8b96" flood-opacity="0.5"/>
    </filter>
  </defs>

  <rect x="2" y="2" width="556" height="420" rx="16" fill="url(#panelGrad)" stroke="#b9c6d1" stroke-width="2"/>
  <rect x="12" y="12" width="536" height="400" rx="11" fill="#f8fafc" stroke="#dde6ec"/>

  <!-- ══════ 测量显微镜 ══════ -->
  <g class="art-scope">
    <rect x="150" y="166" width="16" height="46" rx="3" fill="url(#darkGrad)"/>
    <ellipse cx="158" cy="215" rx="34" ry="7" fill="#3a444c"/>
    <rect x="68" y="104" width="206" height="46" rx="9" fill="url(#scopeGrad)" stroke="#1b4743" stroke-width="2"/>
    <rect x="72" y="112" width="198" height="10" rx="5" fill="#7fc0b8" opacity="0.35"/>
    <rect x="44" y="96" width="30" height="62" rx="5" fill="url(#darkGrad)"/>
    <rect x="44" y="120" width="34" height="9" rx="3" fill="#59636c"/>
    <rect x="272" y="110" width="40" height="34" rx="5" fill="url(#darkGrad)"/>
    <rect x="306" y="116" width="14" height="22" rx="3" fill="#141a1f"/>
    <circle cx="160" cy="160" r="13" fill="#9aa4ad" stroke="#5f6a73"/>
    <g stroke="#6d777f" stroke-width="1.2">
      <path d="M150 154 L170 166 M150 166 L170 154"/>
    </g>
    <rect x="120" y="180" width="18" height="10" rx="3" fill="#8d979f"/>
  </g>

  <!-- ══════ 油滴盒（俯视，带旋转臂） ══════ -->
  <g class="art-chamber">
    <circle cx="446" cy="116" r="90" fill="#dfe8ef" stroke="#a9b8c4" stroke-width="5"/>
    <circle cx="446" cy="116" r="77" fill="url(#glass)" stroke="#c8d6e0" stroke-width="2"/>
    <g class="chamber-arm">
      <rect x="438" y="42" width="16" height="74" rx="8" fill="#bcc9d4" opacity="0.9"/>
      <circle cx="446" cy="116" r="9" fill="#aab7c2"/>
    </g>
    <path d="M508 188 L540 224" stroke="#8f9aa4" stroke-width="3" fill="none" stroke-linecap="round"/>
    <circle cx="512" cy="193" r="9" fill="#2f373d"/>
  </g>

  <!-- ══════ 铭牌 ══════ -->
  <text x="56" y="252" class="plate-title">密立根油滴实验仪</text>

  <!-- ══════ 电源 ══════ -->
  <g class="sbtn" data-act="power">
    <text x="96" y="296" class="sbtn-lbl">电源</text>
    <circle class="pw-body" cx="96" cy="346" r="26" fill="url(#redBtn)" stroke="#7d1a12" stroke-width="2" filter="url(#soft)"/>
    <path d="M96 332 v13" stroke="#ffe9e4" stroke-width="4" stroke-linecap="round"/>
    <path d="M86 340 a13 13 0 1 0 20 0" stroke="#ffe9e4" stroke-width="4" fill="none" stroke-linecap="round"/>
  </g>

  <!-- ══════ 三档 ══════ -->
  <g class="sbtn" data-act="mode" data-mode="up">
    <text x="176" y="296" class="sbtn-lbl">提升</text>
    <circle class="led" data-led="up" data-k="up" cx="176" cy="318" r="5.5"/>
    <rect class="pill" x="154" y="330" width="44" height="24" rx="12"/>
  </g>
  <g class="sbtn" data-act="mode" data-mode="balance">
    <text x="228" y="296" class="sbtn-lbl">平衡</text>
    <circle class="led" data-led="balance" data-k="balance" cx="228" cy="318" r="5.5"/>
    <rect class="pill" x="206" y="330" width="44" height="24" rx="12"/>
  </g>
  <g class="sbtn" data-act="mode" data-mode="down">
    <text x="280" y="296" class="sbtn-lbl">下降</text>
    <circle class="led" data-led="down" data-k="down" cx="280" cy="318" r="5.5"/>
    <rect class="pill" x="258" y="330" width="44" height="24" rx="12"/>
  </g>

  <!-- ══════ 确认 / 计时 / 复位 ══════ -->
  <g class="sbtn" data-act="record">
    <rect class="pill ghost" x="330" y="256" width="62" height="22" rx="6"/>
    <text x="361" y="271" class="sbtn-mini">确 认</text>
  </g>
  <g class="sbtn" data-act="timer">
    <text x="352" y="296" class="sbtn-lbl">计时</text>
    <circle class="btn-round" cx="352" cy="346" r="18"/>
    <path class="ico-f" d="M345 336 l14 8 l-14 8 z"/>
  </g>
  <g class="sbtn" data-act="reset">
    <text x="406" y="296" class="sbtn-lbl">复位</text>
    <circle class="btn-round red" cx="406" cy="346" r="18"/>
    <path class="ico-s" d="M415 341 a9 9 0 1 1 -3 -5"/>
  </g>

  <!-- ══════ 电压调节旋钮 ══════ -->
  <g class="sbtn" data-act="knob">
    <text x="486" y="296" class="sbtn-lbl">电压调节</text>
    <g class="knob-ticks">
      <path d="M458 372 a32 32 0 1 1 56 0" fill="none" stroke="#b3c0ca" stroke-width="2"/>
      <g stroke="#93a1ac" stroke-width="1.6">
        <path d="M459 371 l6 2"/><path d="M463 355 l6 3"/><path d="M473 343 l4 5"/>
        <path d="M487 338 v6"/><path d="M501 343 l-4 5"/><path d="M511 355 l-6 3"/><path d="M515 371 l-6 2"/>
      </g>
    </g>
    <circle cx="486" cy="342" r="23" fill="url(#knobGrad)" stroke="#0d1114" stroke-width="2" filter="url(#soft)"/>
    <g class="knob-needle">
      <rect x="484.5" y="322" width="3" height="14" rx="1.5" fill="#f2f6f8"/>
    </g>
    <circle cx="486" cy="342" r="5" fill="#0f1418"/>
  </g>
</svg>`;

/** 监视器视场（mm）：0 线以上留一点，6 线以下留一点 */
const FOV = { top: -0.35, bottom: 1.75 };

export class Bench2D {
  constructor({ mount, monitor, on = {} }) {
    this.mount = mount;
    this.monitor = monitor;
    this.on = on;
    this.mount.innerHTML = SVG;
    this.root = this.mount.querySelector('svg');
    this.el = {
      power: this.root.querySelector('.pw-body'),
      leds: ['up', 'balance', 'down'].map((k) => this.root.querySelector(`[data-led="${k}"]`)),
      needles: this.root.querySelector('.knob-needle'),
      arm: this.root.querySelector('.chamber-arm'),
      hint: document.querySelector('[data-hint]'),
      osd: {
        V: document.querySelector('[data-osd="V"]'),
        t: document.querySelector('[data-osd="t"]'),
        n: document.querySelector('[data-osd="n"]'),
      },
      mode: document.querySelector('[data-mon-mode]'),
      tip: document.querySelector('[data-mon-tip]'),
    };
    this._bind();
    this._knobDrag = null;
    this.armA = 0;
  }

  _bind() {
    this.root.querySelectorAll('[data-act]').forEach((g) => {
      const act = g.dataset.act;
      if (act === 'knob') {
        g.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          this._knobDrag = { y: e.clientY, v: this._v ?? 0 };
          g.setPointerCapture?.(e.pointerId);
        });
        g.addEventListener('pointermove', (e) => {
          if (!this._knobDrag) return;
          const dv = (this._knobDrag.y - e.clientY) * 2.2;
          this.on.knob?.(Math.max(0, Math.min(500, Math.round(this._knobDrag.v + dv))));
        });
        const end = () => { this._knobDrag = null; };
        g.addEventListener('pointerup', end);
        g.addEventListener('pointercancel', end);
        g.addEventListener('wheel', (e) => {
          e.preventDefault();
          const d = e.deltaY < 0 ? 1 : -1;
          this.on.knob?.(Math.max(0, Math.min(500, Math.round((this._v ?? 0) + d))));
        }, { passive: false });
        return;
      }
      if (act === 'mode') {
        g.addEventListener('click', () => this.on.mode?.(g.dataset.mode));
        return;
      }
      g.addEventListener('click', () => this.on[act]?.());
    });
    // 监视器上点油滴
    this.monitor.addEventListener('click', (e) => {
      const r = this.monitor.getBoundingClientRect();
      this.on.pick?.((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
    });
  }

  /** 同步界面状态 */
  render(st) {
    this._v = st.Vset;
    this.el.power?.classList.toggle('on', st.on);
    ['up', 'balance', 'down'].forEach((k, i) => {
      const on = st.on && st.mode === k;
      const el = this.el.leds[i];
      if (!el) return;
      el.classList.toggle('on', on);
    });
    // 旋钮：−150° → +150°
    const a = -150 + (st.Vset / 500) * 300;
    if (this.el.needles) this.el.needles.setAttribute('transform', `rotate(${a} 486 342)`);
    // 监视器 OSD
    this.el.osd.V.textContent = 'V' + String(Math.round(st.V)).padStart(3, '0');
    this.el.osd.t.textContent = 't' + (st.tShow || 0).toFixed(1);
    this.el.osd.n.textContent = 'N' + String(st.nDrops || 0).padStart(3, '0');
    this.el.mode.textContent = st.on
      ? (st.mode === 'balance' ? '● 平衡模式' : st.mode === 'up' ? '▲ 提升模式' : '▼ 下降模式')
      : '● 未开机';
    this.el.mode.dataset.mode = st.on ? st.mode : 'off';
    if (this.el.tip) this.el.tip.style.opacity = st.sprayed ? '0' : '1';
    if (this.el.hint) this.el.hint.textContent = st.hint || '';
  }

  /** 画监视器（每帧） */
  draw(st, world, dt = 0) {
    const cv = this.monitor;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = cv.clientWidth || 360;
    const h = cv.clientHeight || 520;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    const c = cv.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);

    const px = (xmm) => w * 0.5 + xmm / 1.1 * w * 0.86;
    const py = (s) => (s - FOV.top) / (FOV.bottom - FOV.top) * h;

    // 荧光屏底色
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#75823f');
    g.addColorStop(0.5, '#6d7a3a');
    g.addColorStop(1, '#5d6930');
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    // 暗角
    const vg = c.createRadialGradient(w / 2, h / 2, h * 0.18, w / 2, h / 2, h * 0.85);
    vg.addColorStop(0, 'rgba(255,255,220,0.05)');
    vg.addColorStop(1, 'rgba(0,0,0,0.30)');
    c.fillStyle = vg;
    c.fillRect(0, 0, w, h);
    // 扫描线
    c.globalAlpha = 0.05;
    c.fillStyle = '#000';
    for (let y = 0; y < h; y += 3) c.fillRect(0, y, w, 1);
    c.globalAlpha = 1;

    // 分划板横线（0~6，每格 0.2 mm）
    for (let k = 0; k <= 6; k++) {
      const y = Math.round(py(k * 0.2)) + 0.5;
      c.strokeStyle = 'rgba(246,248,226,0.95)';
      c.lineWidth = k === 0 || k === 6 ? 2.4 : 1.8;
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(w, y);
      c.stroke();
      c.fillStyle = '#242a12';
      c.font = '700 13px ui-monospace, Consolas, monospace';
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.fillText(String(k), 5, y + 1);
    }

    // 油滴
    if (st.sprayed) {
      const blur = Math.min(1, Math.abs(st.focus - 55) / 45);
      const sel = world.sel;
      for (const d of world.drops) {
        if (d.s < FOV.top - 0.1 || d.s > FOV.bottom + 0.1) continue;
        const x = px(d.x);
        const y = py(d.s);
        const base = 1.6 + d.ref.a * 1e6 * 0.95;
        const r = base * (1 + blur * 2.2);
        const alpha = (d === sel ? 1 : 0.9) * (1 - blur * 0.55);
        const gl = c.createRadialGradient(x, y, 0, x, y, r * 1.9);
        gl.addColorStop(0, `rgba(255,255,255,${alpha})`);
        gl.addColorStop(0.35, `rgba(255,255,235,${alpha * 0.6})`);
        gl.addColorStop(1, 'rgba(255,255,225,0)');
        c.fillStyle = gl;
        c.beginPath();
        c.arc(x, y, r * 1.9, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = `rgba(255,255,252,${alpha})`;
        c.beginPath();
        c.arc(x, y, Math.max(1, r * 0.62), 0, Math.PI * 2);
        c.fill();
        if (d === sel) {
          c.strokeStyle = 'rgba(255,220,90,0.95)';
          c.lineWidth = 1.6;
          c.beginPath();
          c.arc(x, y, Math.max(9, r * 2.6), 0, Math.PI * 2);
          c.stroke();
          c.beginPath();
          c.moveTo(x - 13, y); c.lineTo(x - 7, y);
          c.moveTo(x + 7, y); c.lineTo(x + 13, y);
          c.stroke();
        }
      }
    }

    // 旋转臂（油滴盒装饰）
    this.armA = (this.armA + dt * 8) % 360;
    this.el.arm?.setAttribute('transform', `rotate(${this.armA} 446 116)`);
  }

  /** 屏幕坐标（0~1）→ 视场坐标 */
  hitTest(u, v) {
    const xmm = (u - 0.5) / 0.86 * 1.1;
    return { xmm, s: FOV.top + v * (FOV.bottom - FOV.top) };
  }
}

export { FOV };
