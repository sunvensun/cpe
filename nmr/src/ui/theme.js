/**
 * 主题令牌（深色 / 浅色）
 * ════════════════════════════════════════════════════════════════
 * CSS 变量只能管 DOM，管不到 Canvas 2D（观察屏圆环、强度剖面）和 three.js
 * （台面、网格、光束）—— 这两处读不到 CSS 变量，只能自己给一份颜色。
 *
 * 用法约定（全系列统一）：
 *   · 各模块在文件顶部写 `const C = theme.chart;` / `theme.diagram;` / `theme.scene.colors;`
 *     —— **持引用**，不要解构、不要拷贝；
 *   · 切主题时 `applyTokens(name)` **就地改写** theme 下面这几个对象，
 *     模块手里的引用立刻看到新值，之后触发一次重绘即可。
 *
 * ⚠ 三套令牌的分工：
 *   chart    —— 右栏曲线（波长、可见度），跟随主题。
 *   plot     —— **强度剖面曲线**（I(x)）：它是图表，跟着主题（浅色下浅底）。
 *   dial     —— **虚拟微调手轮**（Canvas 2D 自绘的鼓轮），跟着主题。
 *   diagram  —— **光学视场**（观察屏圆环）与示意图。
 *              ★ 屏上圆环**两种主题下都保持暗底**：那是暗室里投在屏上的光斑，
 *                开灯不会让干涉条纹变白。只有外框、刻度字跟着主题走。
 *   scene    —— three.js 环境层（台面、地面、网格、曝光、灯光）与发光件
 *              （激光、钠灯、光束）。跟随主题；仪器金属/玻璃是实物，不换。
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
    // 观察屏 / 强度剖面 / 示意图
    diagram: {
      bg: 'rgba(6,10,13,0.96)',
      screenBg: '#080b0e',
      frame: '#1b2b36',
      reticle: '#8fa9b8',
      reticleSoft: 'rgba(143,169,184,0.45)',
      text: '#8fa9b8',
      dim: '#5d7385',
      tick: '#7d97a8',
      tickMajor: '#cfe3ee',
      ring: '#8dffa8',              // 条纹亮纹（汞 546.1 nm 绿）
      ringDim: 'rgba(141,255,168,0.35)',
      sodium: '#ffc14a',
      sodiumGlow: 'rgba(255,193,74,0.5)',
      profile: '#7fd4ff',           // 强度剖面曲线
      profileFill: 'rgba(53,214,255,0.14)',
      box: 'rgba(16,26,33,0.92)',
      axis: 'rgba(53,214,255,0.20)',
      grid: 'rgba(53,214,255,0.075)',
      ok: '#53ffc4',
      amber: '#ffd166',          // 视场里"还没调好"的提示（暗底上要够亮）
      warn: '#ff6b8a',
    },
    // ★ 强度剖面是**曲线图**，不是光学视场 —— 它跟着主题走（浅色下必须是浅底）
    plot: {
      bg: '#080d11',
      grid: 'rgba(53,214,255,0.075)',
      axis: 'rgba(53,214,255,0.24)',
      text: '#8fa9b8',
      dim: '#5d7385',
      curve: '#7fd4ff',
      fill: 'rgba(53,214,255,0.13)',
      envelope: '#ffc14a',
    },
    // 虚拟微调手轮（Canvas 2D 自绘）：机械件画在 DOM 面板里，跟着主题走
    dial: {
      face: '#0d151c',
      faceHi: '#1c2b37',
      hub: '#182531',
      knurl: '#27394a',
      ring: '#26394a',
      tick: '#7d97a8',
      tickMajor: '#cfe3ee',
      mark: '#ff5a52',
      dim: '#5d7385',
    },
    scene: {
      colors: {
        // ── 发光件（跟主题：浅色下必须压深，否则白底上隐身）
        mercury: 0x8dffa8,
        mercuryCore: 0xe6ffe8,
        filter: 0x5fe08e,
        coil: 0x8a5a2a,
        coilHot: 0xff6a1a,
        fieldArrow: 0x4fd1ff,
        laser: 0xff4d4d,
        laserCore: 0xffe0d8,
        sodium: 0xffc14a,
        sodiumCore: 0xfff0c0,
        beam: 0xff5555,
        beamDim: 0xd83a3a,
        cyan: 0x35d6ff,
        amber: 0xffd166,
        mint: 0x53ffc4,
        // ── 实物（浅色下取同值，不换）
        metal: 0x94a2ae,
        metalDark: 0x5d6b78,
        castIron: 0x2a333b,
        dark: 0x1b232b,
        brass: 0xc9a227,
        glass: 0xa8d8f0,
        screen: 0x161d24,
      },
      floor: 0x0b141b,
      table: 0x252d34,
      gridMajor: 0x2b6f8f,
      gridMinor: 0x16303d,
      gridOpacity: 0.38,
      exposure: 1.14,
      hemi: 1.05,
      key: 1.85,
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
      // ★ 屏上圆环**故意保持暗底**（两种主题一致）：那是暗室里投在屏上的光斑。
      bg: 'rgba(6,10,13,0.96)',
      screenBg: '#080b0e',
      frame: '#c2d2de',
      reticle: '#a9c6d6',
      reticleSoft: 'rgba(169,198,214,0.5)',
      text: '#93adbc',
      dim: '#7b93a2',
      tick: '#93adbc',
      tickMajor: '#d6e7f1',
      ring: '#7dffa8',
      ringDim: 'rgba(125,255,168,0.35)',
      sodium: '#ffc040',
      sodiumGlow: 'rgba(255,192,64,0.5)',
      profile: '#3aa9cf',
      profileFill: 'rgba(10,127,163,0.14)',
      box: 'rgba(16,26,33,0.92)',
      axis: 'rgba(10,127,163,0.22)',
      grid: 'rgba(10,127,163,0.08)',
      ok: '#0c8a62',
      amber: '#f0c04a',          // 视场永远是暗底，所以亮色不跟着主题压暗太多
      warn: '#c02a4e',
    },
    plot: {
      bg: '#f5f9fc',
      grid: 'rgba(10,127,163,0.13)',
      axis: '#b9ccd9',
      text: '#42596b',
      dim: '#6b8394',
      curve: '#1a7fa3',
      fill: 'rgba(26,127,163,0.13)',
      envelope: '#a5691a',
    },
    dial: {
      face: '#d9e5ee',
      faceHi: '#ffffff',
      hub: '#f1f7fb',
      knurl: '#a8c0d2',
      ring: '#b7cad9',
      tick: '#8aa1b1',
      tickMajor: '#3c505e',
      mark: '#c02a4e',
      dim: '#71899a',
    },
    scene: {
      colors: {
        // 发光件在浅色背景上要**反过来画**：压深、去掉光晕
        mercury: 0x1c8a4c,
        mercuryCore: 0x116033,
        filter: 0x1a7a44,
        coil: 0x7a4a22,
        coilHot: 0xc0421a,
        fieldArrow: 0x0a7fa3,
        laser: 0xc02a2a,
        laserCore: 0x8a1c1c,
        sodium: 0xb87400,
        sodiumCore: 0x8a5800,
        beam: 0xc03434,
        beamDim: 0x9a2626,
        cyan: 0x0a7fa3,
        amber: 0xa5691a,
        mint: 0x0c8a62,
        // 实物色**原样不动**
        metal: 0x94a2ae,
        metalDark: 0x5d6b78,
        castIron: 0x2a333b,
        dark: 0x1b232b,
        brass: 0xc9a227,
        glass: 0xa8d8f0,
        screen: 0x161d24,
      },
      floor: 0xccd7e1,
      table: 0xa9b8c6,
      gridMajor: 0x6d94ab,
      gridMinor: 0x9db8c8,
      gridOpacity: 0.50,
      exposure: 1.16,
      hemi: 1.32,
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
  plot: { ...THEMES.dark.plot },
  dial: { ...THEMES.dark.dial },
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
  merge(theme, THEMES[n]);
  return theme;
}

const KEY = 'nmr-theme';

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
