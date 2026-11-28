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
<svg viewBox="0 0 300 118" class="schem" role="img" aria-label="接线原理图">
  ${inner}
</svg>`;

const box = (x, y, w, h, label, sub = '') => `
  <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="5" class="w-box"/>
  <text x="${x + w / 2}" y="${y + h / 2 + (sub ? -1 : 4)}" class="w-t" text-anchor="middle">${label}</text>
  ${sub ? `<text x="${x + w / 2}" y="${y + h / 2 + 10}" class="w-s" text-anchor="middle">${sub}</text>` : ''}`;

const wire = (d) => `<path d="${d}" class="w-line"/>`;
const dot = (x, y) => `<circle cx="${x}" cy="${y}" r="3" class="w-dot"/>`;
const tag = (x, y, t, anchor = 'middle') => `<text x="${x}" y="${y}" class="w-s" text-anchor="${anchor}">${t}</text>`;

/**
 * 01 暗伏安：直流源 →(上边)→ 50Ω →(上边)→ 电池板 →(右边下行)→ │
 *   电流表串在下回路，电压表并在电池板两端
 */
const DARK = S(`
  ${box(10, 12, 66, 30, '直流源', '0~8 V')}
  ${box(104, 12, 54, 30, '50 Ω', '保护')}
  ${box(196, 12, 66, 30, '电池板', '待测')}
  ${box(104, 76, 66, 30, '电流表', '串进回路')}
  ${box(196, 76, 66, 30, '电压表', '并接电池')}

  ${wire('M76 27 H104')}
  ${wire('M158 27 H196')}
  ${wire('M262 27 H286 V91 H262')}
  ${wire('M43 42 V91 H104')}
  ${wire('M170 91 H196')}
  ${wire('M229 42 V76')}
  ${dot(137, 27)}${dot(229, 27)}

  <circle cx="229" cy="60" r="7.5" class="w-meter"/><text x="229" y="64" class="w-s" text-anchor="middle">V</text>
  <circle cx="137" cy="91" r="7.5" class="w-meter"/><text x="137" y="95" class="w-s" text-anchor="middle">A</text>
`);

/**
 * 02 光强关系：(a) 光强探头 → 光强表；
 *   (b) 电池板两端接电压表（开路）；(c) 电池板两端接电流表（短路）
 */
const IRR = S(`
  ${tag(8, 12, '(a) 光强探头测 I', 'start')}
  ${box(8, 18, 62, 28, '光强探头')}
  ${box(108, 18, 62, 28, '光强表')}
  ${wire('M70 32 H108')}
  ${dot(70, 32)}

  ${tag(292, 12, '(b) 开路：测 V_oc', 'end')}
  ${box(176, 64, 60, 28, '电池板')}
  ${box(240, 64, 52, 28, '电压表')}

  ${tag(8, 66, '(c) 短路：测 I_sc', 'start')}
  ${box(8, 72, 60, 28, '电池板')}
  ${box(96, 72, 56, 28, '电流表')}
  ${wire('M68 86 H96')}
  ${wire('M152 86 H286 V98 H38 V100')}
  ${dot(38, 100)}

  ${tag(150, 56, '(b) 把电池板两端直接接到电压表 / 电流表', 'middle')}
`);

/** 03 输出：电池板 → 电流表 → 电阻箱，电压表并联电阻箱 */
const OUT = S(`
  ${box(8, 16, 66, 30, '电池板', '待测')}
  ${box(112, 16, 66, 30, '电流表', '串进回路')}
  ${box(218, 16, 66, 30, '电阻箱', '0~9999 Ω')}
  ${box(112, 78, 66, 30, '电压表', '并接电阻箱')}

  ${wire('M74 31 H112')}
  ${wire('M178 31 H218')}
  ${wire('M284 31 H294 V104 H41 V46')}
  ${dot(41, 46)}${dot(145, 31)}${dot(251, 31)}
  ${wire('M145 31 V78')}
  ${wire('M251 31 V93 H178 V93')}
  <circle cx="145" cy="56" r="7.5" class="w-meter"/><text x="145" y="60" class="w-s" text-anchor="middle">V</text>
  <circle cx="92" cy="31" r="7.5" class="w-meter"/><text x="92" y="35" class="w-s" text-anchor="middle">A</text>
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
