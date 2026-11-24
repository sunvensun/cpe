/**
 * 主题令牌（深色 / 浅色）
 * ════════════════════════════════════════════════════════════════
 * 为什么需要这个文件：CSS 变量只能管 DOM，管不到 Canvas 2D（图表、原理示意图）
 * 和 three.js（台面、网格、灯光）—— 这两处读不到 CSS 变量，只能自己给一份颜色。
 *
 * 用法约定（全系列统一）：
 *   · 各模块在文件顶部写 `const C = theme.chart;` / `theme.diagram;` / `theme.scene.colors;`
 *     —— **持引用**，不要解构、不要拷贝；
 *   · 切主题时 `applyTokens(name)` **就地改写** theme 下面这几个对象，
 *     模块手里的引用立刻看到新值。
 *
 * ⚠ 不跟主题的东西：`ui/panel.js` 与 `ui/screen.js` 画的是**仪器面板与示波器屏**，
 *   那是仪器自带的显示与印刷面，真实的示波器不会因为房间开灯就变白底。
 */

export const THEMES = {
  dark: {
    chart: {
      grid: 'rgba(53, 214, 255, 0.10)',
      axis: '#1f3441',
      label: '#6b8899',
      cyan: '#35d6ff',
      mint: '#53ffc4',
      amber: '#ffd166',
      rose: '#ff6b8a',
      violet: '#a78bfa',
      red: '#ff5a52',
      glow: 7,
    },
    // 原理示意图（画中画）：除了主墨色，还有几处半透明装饰色
    diagram: {
      bg: '#070e14',
      bgTop: '#0a141c',
      axis: '#1f3441',
      grid: 'rgba(53,214,255,0.10)',
      txt: '#a8c2d1',
      dim: '#6b8899',
      cyan: '#35d6ff',
      amber: '#ffd166',
      mint: '#53ffc4',
      rose: '#ff6b8a',
      violet: '#a78bfa',
      steel: '#7f8d99',
      box: '#16232e',
      amberFaint: 'rgba(255,209,102,0.13)',
      cyanMid: 'rgba(53,214,255,0.5)',
      cyanSoft: 'rgba(53,214,255,0.75)',
      cyanFaint: 'rgba(53,214,255,0.28)',
      mintMid: 'rgba(83,255,196,0.55)',
      amberMid: 'rgba(255,209,102,0.5)',
      legendBg: 'rgba(5,12,18,0.92)',
    },
    scene: {
      colors: {
        caseA: 0x25313c,
        caseB: 0x1d2730,
        metal: 0x8b98a5,
        dark: 0x161f27,
        cyan: 0x35d6ff,
        amber: 0xffd166,
        mint: 0x53ffc4,
        rose: 0xff6b8a,
        violet: 0xa78bfa,
        glass: 0xbfe6f2,
      },
      table: 0x101a22,
      gridMajor: 0x2b6f8f,
      gridMinor: 0x16303d,
      gridOpacity: 0.30,
      exposure: 1.06,
      hemi: 1.10,
      key: 1.75,
      rim: 0.85,
    },
  },
  light: {
    // 浅色主题的强调色**必须压亮度**：`#35d6ff` 这种亮青在白底上几乎看不见。
    chart: {
      grid: 'rgba(10, 127, 163, 0.10)',
      axis: '#c2d2de',
      label: '#5d7385',
      cyan: '#0a7fa3',
      mint: '#0c8a62',
      amber: '#a5691a',
      rose: '#c02a4e',
      violet: '#6a4fc4',
      red: '#c02a4e',
      glow: 0,
    },
    diagram: {
      bg: '#ffffff',
      bgTop: '#f4f8fb',
      axis: '#c2d2de',
      grid: 'rgba(10,127,163,0.10)',
      txt: '#20323d',
      dim: '#5d7385',
      cyan: '#0a7fa3',
      amber: '#a5691a',
      mint: '#0c8a62',
      rose: '#c02a4e',
      violet: '#6a4fc4',
      steel: '#6b7d8a',
      box: '#eef3f7',
      amberFaint: 'rgba(165,105,26,0.13)',
      cyanMid: 'rgba(10,127,163,0.55)',
      cyanSoft: 'rgba(10,127,163,0.80)',
      cyanFaint: 'rgba(10,127,163,0.30)',
      mintMid: 'rgba(12,138,98,0.60)',
      amberMid: 'rgba(165,105,26,0.55)',
      legendBg: 'rgba(255,255,255,0.92)',
    },
    scene: {
      colors: {
        // 仪器外壳、金属件、玻璃是**实物**，浅色下取同值
        caseA: 0x25313c,
        caseB: 0x1d2730,
        metal: 0x8b98a5,
        dark: 0x161f27,
        cyan: 0x0a7fa3,
        amber: 0xa5691a,
        mint: 0x0c8a62,
        rose: 0xc02a4e,
        violet: 0x6a4fc4,
        glass: 0xbfe6f2,
      },
      table: 0xccd7e1,
      gridMajor: 0x6d94ab,
      gridMinor: 0x9db8c8,
      gridOpacity: 0.50,
      exposure: 1.16,
      hemi: 1.30,
      key: 1.55,
      rim: 0.55,
    },
  },
};

/** 当前生效的令牌（**就地改写**它，不是替换） */
export const theme = {
  name: 'dark',
  chart: { ...THEMES.dark.chart },
  diagram: { ...THEMES.dark.diagram },
  scene: {
    ...THEMES.dark.scene,
    colors: { ...THEMES.dark.scene.colors },
  },
};

function merge(dst, src) {
  for (const k of Object.keys(src)) {
    const v = src[k];
    if (Array.isArray(v)) {
      if (!Array.isArray(dst[k])) dst[k] = [];
      dst[k].length = 0;
      dst[k].push(...v);
    } else if (v && typeof v === 'object') {
      if (!dst[k] || typeof dst[k] !== 'object') dst[k] = {};
      merge(dst[k], v);
    } else {
      dst[k] = v;
    }
  }
}

export function applyTokens(name) {
  const n = name === 'light' ? 'light' : 'dark';
  theme.name = n;
  merge(theme, THEMES[n]);
  return theme;
}

const KEY = 'st-theme';

export function savedTheme() {
  try {
    return localStorage.getItem(KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function saveTheme(name) {
  try {
    localStorage.setItem(KEY, name === 'light' ? 'light' : 'dark');
  } catch {
    /* 隐私模式下 localStorage 可能抛错，忽略即可 */
  }
}
