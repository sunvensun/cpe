/**
 * 主题令牌（深色 / 浅色）
 * ════════════════════════════════════════════════════════════════
 * 为什么需要这个文件：CSS 变量只能管 DOM，管不到 Canvas 2D（图表、原理示意图）
 * 和 three.js（台面、地面网格）—— 这两处读不到 CSS 变量，只能自己给一份颜色。
 *
 * 用法约定（全系列统一）：
 *   · 各模块在文件顶部写 `const C = theme.chart;` / `theme.diagram;`
 *     —— **持引用**，不要解构、不要拷贝；
 *   · 切主题时 `applyTokens(name)` **就地改写** theme 下面这几个对象，
 *     模块手里的引用立刻看到新值，之后触发一次重绘即可，不必重新 import。
 *
 * ⚠ 不跟主题的东西：仪器面板（instrument.js / panel.js / screen.js）。
 *   那是仪器自带的显示屏，真实的显示仪不会因为房间开灯就把暗底屏刷白。
 *   仪器外壳 / 弦 / 金属件同样是"实物"，颜色也不换。
 */

/** 两套原始配色。`chart` 给图表，`scene` 给 three.js 的环境层。 */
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
    scene: {
      table: 0x0e1a24,
      gridMajor: 0x2b6f8f,
      gridMinor: 0x1c3d4f,
      gridOpacity: 0.55,
      exposure: 1.16,
      hemi: 1.15,
      key: 2.0,
      rim: 0.9,
      // 弦与标记（可视化辅助）：暗背景下"亮线 + 辉光"，亮背景下必须反过来
      stringColor: 0xd8e6f2,
      stringEmissive: 0x2a7f9e,
      stringEmissiveI: 0.55,
      glowOpacity: 0.24,
      nodeColor: 0xffd166,
      nodeEmissive: 0xff9e00,
      antiColor: 0x53ffc4,
      antiEmissive: 0x00c98a,
    },
  },
  light: {
    // 浅色主题的强调色**必须压亮度**：`#35d6ff` 这种亮青在白底上几乎看不见。
    // 一律保持色相、降明度（青 → 深青，琥珀 → 深琥珀，薄荷 → 深绿，玫瑰 → 深品红）。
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
    scene: {
      table: 0xccd7e1,
      gridMajor: 0x6d94ab,
      gridMinor: 0x9db8c8,
      gridOpacity: 0.55,
      exposure: 1.16,
      hemi: 1.30,
      key: 1.55,
      rim: 0.55,
      // ★ 浅色背景下"发光的弦"会隐身：亮银线 + 加法混合辉光铺在白纸上是看不见的。
      //   反过来做 —— 弦走深色（真实的钢丝在亮背景里本来就是一条暗线），
      //   辉光直接关掉（opacity 0），波节/波腹标记也压深，靠自发光保持"在发亮"的读法。
      stringColor: 0x0d5f80,
      stringEmissive: 0x0a4a63,
      stringEmissiveI: 0.35,
      glowOpacity: 0.0,
      nodeColor: 0x9a6200,
      nodeEmissive: 0xc27a00,
      antiColor: 0x0a7a52,
      antiEmissive: 0x065032,
    },
  },
};

/** 当前生效的令牌（就地改写它，不是替换） */
export const theme = {
  name: 'dark',
  chart: { ...THEMES.dark.chart },
  scene: { ...THEMES.dark.scene },
};

function assignShallow(dst, src) {
  for (const k of Object.keys(src)) dst[k] = src[k];
}

/**
 * 把某个主题的颜色**写进**已有的令牌对象。
 * 用就地改写而不是整体替换，是为了让各模块顶部 `const C = theme.chart` 的引用一直有效。
 */
export function applyTokens(name) {
  const n = name === 'light' ? 'light' : 'dark';
  theme.name = n;
  for (const section of Object.keys(THEMES[n])) {
    if (!theme[section]) theme[section] = {};
    assignShallow(theme[section], THEMES[n][section]);
  }
  return theme;
}

const KEY = 'st-theme';

/** 上次选的主题；没选过就是深色（深色是本系列的默认） */
export function savedTheme() {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' ? 'light' : 'dark';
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
