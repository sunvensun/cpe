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
 * ⚠ 不跟主题的东西：`ui/panel.js` 画的是**恒流源与特斯拉计的面板**（印刷面 + 数码屏），
 *   真实的仪器面板不会因为房间开灯就变成白纸黑字。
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
    // 原理示意图：这张图里除了主墨色，还有一堆半透明"装饰色"（轴线、标注箭头、
    // 均匀区阴影、对照曲线…），所以令牌要细到逐条，不能只给五个主色。
    diagram: {
      line: 'rgba(53,214,255,0.28)',
      lineSoft: 'rgba(53,214,255,0.13)',
      txt: '#e6f2f8',
      txtDim: '#6b8899',
      txtFaint: '#4a6272',
      cyan: '#35d6ff',
      amber: '#ffd166',
      mint: '#53ffc4',
      copper: '#c07e52',
      coil: '#8a6a44',
      rose: '#ff6b8a',
      grid: 'rgba(53,214,255,0.08)',

      windingFill: 'rgba(10,18,24,0.9)',
      innerRing: 'rgba(255,255,255,0.30)',
      off: 'rgba(126,140,152,0.42)',
      coilDash: 'rgba(192,126,82,0.28)',
      offDash: 'rgba(126,140,152,0.20)',
      axisDash: 'rgba(53,214,255,0.20)',
      bArrow: 'rgba(53,214,255,0.75)',
      radius: 'rgba(53,214,255,0.5)',
      dimArrow: 'rgba(83,255,196,0.8)',
      centerLine: 'rgba(83,255,196,0.45)',
      boardFill: 'rgba(19,30,39,0.94)',
      boardEdge: 'rgba(53,214,255,0.55)',
      boardTick: 'rgba(53,214,255,0.22)',
      axis: 'rgba(53,214,255,0.34)',
      uniFill: 'rgba(83,255,196,0.09)',
      uniEdge: 'rgba(83,255,196,0.45)',
      counter: 'rgba(160,175,188,0.42)',
      counterLegend: 'rgba(160,175,188,0.55)',
      counterTxt: 'rgba(160,175,188,0.85)',
      nowLine: 'rgba(255,209,102,0.55)',
      mainGlow: 'rgba(53,214,255,0.6)',
      // 发光强度：暗室里是"仪表荧光"，白底上只会糊成一团晕
      probeGlow: 10,
      curveGlow: 8,
      dotGlow: 8,
    },
    scene: {
      colors: {
        caseA: 0x25313c,
        caseB: 0x1d2730,
        metal: 0x8b98a5,
        copper: 0xb1714a,
        dark: 0x161f27,
        cyan: 0x35d6ff,
        amber: 0xffd166,
        mint: 0x53ffc4,
        rose: 0xff6b8a,
        violet: 0xa78bfa,
        glass: 0xbfe6f2,
        termIn: 0xd6654a,
        termOut: 0x7f96a6,
      },
      table: 0x101a22,
      gridMajor: 0x2b6f8f,
      gridMinor: 0x16303d,
      gridOpacity: 0.28,
      exposure: 1.06,
      hemi: 1.10,
      key: 1.72,
      rim: 0.82,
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
      line: 'rgba(10,127,163,0.28)',
      lineSoft: 'rgba(10,127,163,0.13)',
      txt: '#14212b',
      txtDim: '#5d7385',
      txtFaint: '#7c93a3',
      cyan: '#0a7fa3',
      amber: '#a5691a',
      mint: '#0c8a62',
      copper: '#a05a2c',
      coil: '#7a5a34',
      rose: '#c02a4e',
      grid: 'rgba(10,127,163,0.10)',

      windingFill: 'rgba(255,255,255,0.95)',
      innerRing: 'rgba(30,50,65,0.28)',
      off: 'rgba(110,130,145,0.60)',
      coilDash: 'rgba(160,90,44,0.42)',
      offDash: 'rgba(110,130,145,0.28)',
      axisDash: 'rgba(10,127,163,0.22)',
      bArrow: 'rgba(10,127,163,0.80)',
      radius: 'rgba(10,127,163,0.55)',
      dimArrow: 'rgba(12,138,98,0.85)',
      centerLine: 'rgba(12,138,98,0.50)',
      boardFill: 'rgba(226,235,242,0.96)',
      boardEdge: 'rgba(10,127,163,0.60)',
      boardTick: 'rgba(10,127,163,0.25)',
      axis: 'rgba(10,127,163,0.45)',
      uniFill: 'rgba(12,138,98,0.10)',
      uniEdge: 'rgba(12,138,98,0.50)',
      counter: 'rgba(90,110,125,0.55)',
      counterLegend: 'rgba(90,110,125,0.70)',
      counterTxt: 'rgba(70,90,105,0.92)',
      nowLine: 'rgba(165,105,26,0.55)',
      mainGlow: 'rgba(10,127,163,0.0)',
      probeGlow: 0,
      curveGlow: 0,
      dotGlow: 0,
    },
    scene: {
      colors: {
        // 仪器外壳、金属件、玻璃是**实物**，浅色下取同值
        caseA: 0x25313c,
        caseB: 0x1d2730,
        metal: 0x8b98a5,
        copper: 0xb1714a,
        dark: 0x161f27,
        cyan: 0x0a7fa3,
        amber: 0xa5691a,
        mint: 0x0c8a62,
        rose: 0xc02a4e,
        violet: 0x6a4fc4,
        glass: 0xbfe6f2,
        termIn: 0xc9563c,
        termOut: 0x6b7d8a,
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
