/**
 * 主题令牌（深色 / 浅色）
 * ════════════════════════════════════════════════════════════════
 * 为什么需要这个文件：CSS 变量只能管 DOM，管不到 Canvas 2D（图表、电路原理图）
 * 和 three.js（台面、地面、灯光）—— 这两处读不到 CSS 变量，只能自己给一份颜色。
 *
 * 用法约定（全系列统一）：
 *   · 各模块在文件顶部写 `const C = theme.chart;` / `theme.diagram;` / `theme.scene.colors;`
 *     —— **持引用**，不要解构、不要拷贝；
 *   · 切主题时 `applyTokens(name)` **就地改写** theme 下面这几个对象，
 *     模块手里的引用立刻看到新值（数组也是就地改元素，引用不变）。
 *
 * ⚠ 不跟主题的东西：`src/ui/instrument.js` 画的是**仪器面板**（表盘、旋钮、刻度）。
 *   那是仪器自带的显示屏与印刷面板，真实的仪表不会因为房间开灯就变白。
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
    // 电路原理图
    diagram: {
      bg: '#080f15',
      frame: '#1b2b36',
      hot: '#35d6ff',
      cold: '#2c4655',
      val: '#ffd166',
      name: '#c8d6e0',
      dim: '#6f8494',
      red: '#ff6b6b',
      box: '#16232c',
      line: '#31505f',
      short: '#53ffc4',
    },
    scene: {
      colors: {
        case1: 0x25313c,
        metal: 0x93a0ac,
        red: 0xff5a52,
        black: 0x6f7d89,
        blue: 0x5aa9ff,
        amber: 0xffd166,
        mint: 0x53ffc4,
        // 导线四色（红 / 灰 / 蓝 / 黄），浅色下压深
        wires: [0xff5a52, 0x7f8d99, 0x5aa9ff, 0xffd166],
      },
      table: 0x101a22,
      floor: 0x070d12,
      gridMajor: 0x2b6f8f,
      gridMinor: 0x16303d,
      gridOpacity: 0.34,
      exposure: 1.06,
      hemi: 1.15,
      key: 1.85,
      rim: 0.90,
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
      frame: '#c2d2de',
      hot: '#0a7fa3',
      cold: '#9aacb9',
      val: '#a5691a',
      name: '#1e3340',
      dim: '#5d7385',
      red: '#c02a4e',
      box: '#ffffff',
      line: '#b8c9d4',
      short: '#0c8a62',
    },
    scene: {
      colors: {
        // 仪器外壳与金属件是**实物**，浅色下取同值
        case1: 0x25313c,
        metal: 0x93a0ac,
        red: 0xc02a4e,
        black: 0x4a5a66,
        blue: 0x1c6fb0,
        amber: 0xa5691a,
        mint: 0x0c8a62,
        wires: [0xc02a4e, 0x6b7d8a, 0x1c6fb0, 0xa5691a],
      },
      table: 0xccd7e1,
      floor: 0xe6edf3,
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
    colors: {
      ...THEMES.dark.scene.colors,
      wires: [...THEMES.dark.scene.colors.wires],
    },
  },
};

function merge(dst, src) {
  for (const k of Object.keys(src)) {
    const v = src[k];
    if (Array.isArray(v)) {
      // 数组**就地改元素**：外面可能已经 `const X = theme.scene.colors.wires` 拿了引用，
      // 整体替换会让那个引用指向旧数组。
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
