/**
 * 主题令牌（深色 / 浅色）
 * ════════════════════════════════════════════════════════════════
 * CSS 变量只能管 DOM，管不到 Canvas 2D（图表）和 three.js（地面、网格、台面）。
 *
 * 用法：各模块在文件顶部写 `const C = theme.chart;` —— **持引用**，不要解构；
 * 切主题时 `applyTokens(name)` **就地改写** theme 下的对象，引用立刻看到新值。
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
      hole: '#0c141b',   // 与 --bg-1 同色：附加序列的点在这里掏孔
    },
    scene: {
      colors: {
        metal: 0x8e9aa6,
        dark: 0x39444f,
        cyan: 0x35d6ff,
        amber: 0xffd166,
        violet: 0xa78bfa,
        mint: 0x53ffc4,
      },
      floor: 0x0b141b,
      table: 0x1a232b,
      gridMajor: 0x2b6f8f,
      gridMinor: 0x16303d,
      gridOpacity: 0.40,
      exposure: 1.16,
      hemi: 1.10,
      key: 1.90,
      rim: 0.85,
    },
  },
  light: {
    // 浅色主题的强调色**必须压亮度**：`#35d6ff` 在白底上几乎看不见。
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
      hole: '#f4f8fb',   // 与浅色 --bg-1 同色
    },
    scene: {
      colors: {
        metal: 0x8e9aa6,
        dark: 0x39444f,
        cyan: 0x0a7fa3,
        amber: 0xa5691a,
        violet: 0x6a4fc4,
        mint: 0x0c8a62,
      },
      floor: 0xccd7e1,
      table: 0xdde6ec,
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
  scene: { ...THEMES.dark.scene, colors: { ...THEMES.dark.scene.colors } },
};

function merge(dst, src) {
  for (const k of Object.keys(src)) {
    const v = src[k];
    if (v && typeof v === 'object' && !Array.isArray(v)) {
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
