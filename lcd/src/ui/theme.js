/**
 * 主题令牌（深色 / 浅色）
 * ════════════════════════════════════════════════════════════════
 * 为什么需要这个文件：CSS 变量只能管 DOM，管不到 Canvas 2D（图表、偏振态视图）
 * 和 three.js（地面、网格、光束）—— 这两处读不到 CSS 变量，只能自己给一份颜色。
 *
 * 用法约定（全系列统一）：
 *   · 各模块在文件顶部写 `const C = theme.chart;` / `theme.diagram;` / `theme.scene.colors;`
 *     —— **持引用**，不要解构、不要拷贝；
 *   · 切主题时 `applyTokens(name)` **就地改写** theme 下面这几个对象，
 *     模块手里的引用立刻看到新值，之后触发一次重绘即可。
 *
 * ⚠ 不跟主题的东西：光学元件的**外形与材质底色**是"实物"，不换；
 *   但"激光是不是加法混合"必须换 —— 见 bench.applyTheme() 里的说明。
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
    // 偏振态视图（迎着光看的 xOy 平面）
    diagram: {
      bg: 'rgba(9,17,23,0.92)',
      grid: 'rgba(53,214,255,0.085)',
      ring: 'rgba(53,214,255,0.16)',
      axisXY: 'rgba(107,136,153,0.5)',
      polarizer: '#35d6ff',
      analyzer: '#ffd166',
      qwpFast: '#a78bfa',
      qwpSlow: '#6d5bd0',
      ellipse: '#53ffc4',
      dot: '#ffffff',
      text: '#8fa9b8',
      beam: '#e8f6ff',
    },
    scene: {
      colors: {
        beamUnpol: 0x9fc4e0,
        beamPol: 0x35d6ff,
        beamEllip: 0xb48bff,
        beamOut: 0x53ffc4,
        metal: 0x8e9aa6,
        dark: 0x39444f,
        cyan: 0x35d6ff,
        amber: 0xffd166,
        violet: 0xa78bfa,
        mint: 0x53ffc4,
        glass: 0xa8d8f0,
        laser: 0xff5a52,
        eVec: 0xffffff,      // 电场矢量短线的颜色（白线在白底上会隐身）
      },
      floor: 0x0b141b,
      table: 0x1a232b,          // 实验台面（跟主题：深色下是深木色）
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
      bg: 'rgba(255,255,255,0.92)',
      grid: 'rgba(10,127,163,0.10)',
      ring: 'rgba(10,127,163,0.18)',
      axisXY: 'rgba(93,115,133,0.55)',
      polarizer: '#0a7fa3',
      analyzer: '#a5691a',
      qwpFast: '#6a4fc4',
      qwpSlow: '#5b45a8',
      ellipse: '#0c8a62',
      dot: '#14212b',
      text: '#5d7385',
      beam: '#8fa8b8',
    },
    scene: {
      colors: {
        beamUnpol: 0x2f6b85,
        beamPol: 0x0a7fa3,
        beamEllip: 0x6a4fc4,
        beamOut: 0x0c8a62,
        // 实物色**原样不动**：金属导轨、深色件、玻璃片不会因为开灯就变色
        metal: 0x8e9aa6,
        dark: 0x39444f,
        glass: 0xa8d8f0,
        cyan: 0x0a7fa3,
        amber: 0xa5691a,
        violet: 0x6a4fc4,
        mint: 0x0c8a62,
        laser: 0xd8342c,
        eVec: 0x2c4a5a,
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
  diagram: { ...THEMES.dark.diagram },
  scene: {
    ...THEMES.dark.scene,
    colors: { ...THEMES.dark.scene.colors },
  },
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
  merge(theme, THEMES[n]);        // name 也会被写回，但值恰好就是 n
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
