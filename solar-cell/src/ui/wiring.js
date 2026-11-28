/**
 * 三种子实验的接线原理图（内联 SVG，跟随主题）
 *
 *   01 暗伏安特性：电压源 —— 50 Ω 保护电阻 —— 电池板；电压表并联电池，电流表串联回路。
 *                  （测反向特性时把电压源两根线对调）
 *   02 光强关系  ：(a) 光强探头 → 光强表；(b) 电池板两端直接接电压表（开路）；
 *                  (c) 电池板两端直接接电流表（短路）。
 *   03 输出特性  ：电池板 —— 电流表（串）—— 电阻箱 —— 回电池；电压表并联电阻箱。
 *
 * ★ 线稿一律用 CSS 变量（--txt-1 / --cyan / --line），深浅主题自动切换；
 *   元件用 rect + 文字，不要用固定颜色（浅色主题下会看不见）。
 */

const S = (inner) => `
<svg viewBox="0 0 300 92" class="schem" role="img" aria-label="接线原理图">
  ${inner}
</svg>`;

const box = (x, y, w, h, label, sub = '') => `
  <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="5" class="w-box"/>
  <text x="${x + w / 2}" y="${y + h / 2 + (sub ? -1 : 4)}" class="w-t" text-anchor="middle">${label}</text>
  ${sub ? `<text x="${x + w / 2}" y="${y + h / 2 + 11}" class="w-s" text-anchor="middle">${sub}</text>` : ''}`;

const wire = (d) => `<path d="${d}" class="w-line"/>`;
const dot = (x, y) => `<circle cx="${x}" cy="${y}" r="3" class="w-dot"/>`;
const tag = (x, y, t, anchor = 'middle') => `<text x="${x}" y="${y}" class="w-s" text-anchor="${anchor}">${t}</text>`;

/* ── 01 暗伏安：电源 — 保护电阻 — 电池板 在上排，电流表在下排串回，电压表并联电池 ── */
const DARK = S(`
  ${box(4, 8, 60, 24, '直流源')}
  ${box(96, 8, 48, 24, '50 Ω')}
  ${box(176, 8, 58, 24, '电池板')}
  ${box(96, 60, 58, 24, '电流表')}
  ${box(176, 60, 58, 24, '电压表')}

  ${wire('M64 20 H96')}
  ${wire('M144 20 H176')}
  ${wire('M34 32 V72 H96')}
  ${wire('M154 72 H234 V4 H272 V8')}
  ${wire('M34 52 H234')}
  ${dot(34, 52)}${dot(234, 52)}${dot(234, 72)}
  ${wire('M234 52 H234 72')}
  ${wire('M234 52 V72')}
  ${wire('M234 72 H176')}
  ${tag(206, 68, 'V', 'start')}
  ${tag(126, 68, 'A')}
`);

/* ── 02 光强关系：三联 (a) 探头 (b) 开路 (c) 短路 ── */
const IRR = S(`
  ${tag(4, 10, '(a) 测光强', 'start')}
  ${box(4, 16, 52, 24, '探头')}
  ${box(88, 16, 56, 24, '光强表')}
  ${wire('M56 28 H88')}

  ${tag(296, 10, '(b) 测开路电压', 'end')}
  ${box(164, 16, 54, 24, '电池板')}
  ${box(244, 16, 52, 24, '电压表')}
  ${wire('M218 28 H244')}

  ${tag(4, 58, '(c) 测短路电流', 'start')}
  ${box(4, 64, 52, 24, '电池板')}
  ${box(88, 64, 52, 24, '电流表')}
  ${wire('M56 76 H88')}
  ${wire('M140 76 H268 V46 H30 V88')}
  ${dot(30, 88)}
`);

/* ── 03 输出：电池 — 电流表 — 电阻箱，电压表并联电阻箱 ── */
const OUT = S(`
  ${box(4, 8, 62, 24, '电池板')}
  ${box(100, 8, 62, 24, '电流表')}
  ${box(200, 8, 62, 24, '电阻箱')}
  ${box(100, 60, 62, 24, '电压表')}

  ${wire('M66 20 H100')}
  ${wire('M162 20 H200')}
  ${wire('M262 20 H292 V88 H34 V32')}
  ${dot(34, 32)}${dot(131, 20)}${dot(231, 20)}
  ${wire('M131 20 V60')}
  ${wire('M231 20 V72 H162 V72')}
  ${tag(210, 68, 'V', 'start')}
  ${tag(122, 32, 'A', 'end')}
`);

export const WIRING = { dark: DARK, irr: IRR, out: OUT };

/** 把三张接线图一次性铺进左栏顶部，按当前子实验切换显示 */
export function mountWiring(root) {
  for (const [k, svg] of Object.entries(WIRING)) {
    const d = document.createElement('div');
    d.className = 'wiring-item';
    d.dataset.wiringPane = k;
    d.innerHTML = svg;
    root.appendChild(d);
  }
}

export function showWiring(exp) {
  document.querySelectorAll('[data-wiring-pane]').forEach((el) => {
    el.hidden = el.dataset.wiringPane !== exp;
  });
  const t = document.querySelector('[data-circuit-title]');
  if (t) t.textContent = ({ dark: '01 暗伏安 · 接线图', irr: '02 光强关系 · 接线图', out: '03 输出特性 · 接线图' })[exp] || '接线图';
}
