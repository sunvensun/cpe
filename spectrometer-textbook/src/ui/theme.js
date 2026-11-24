/**
 * 主题令牌（深色 / 浅色）
 * ════════════════════════════════════════════════════════════════
 * 为什么需要这个文件：CSS 变量只能管 DOM，管不到 Canvas 2D（目镜视场、度盘读数、
 * 图表）和 three.js（台面、网格、钠光光束）—— 这两处读不到 CSS 变量，只能自己给一份颜色。
 *
 * 用法约定（全系列统一）：
 *   · 各模块在文件顶部写 `const C = theme.chart;` / `theme.diagram;` / `theme.scene.colors;`
 *     —— **持引用**，不要解构、不要拷贝；
 *   · 切主题时 `applyTokens(name)` **就地改写** theme 下面这几个对象，
 *     模块手里的引用立刻看到新值，之后触发一次重绘即可。
 *
 * ⚠ 三套令牌的分工，以及"什么不跟主题"：
 *   chart    —— 右栏图表（δ–i₁ 曲线、误差棒），跟随主题。
 *   diagram  —— 两个**光学视场**（望远镜目镜、度盘读数显微镜）与原理示意图。
 *              ★ 视场内部**两种主题下都保持暗底**：目镜里看出去就是暗室，
 *                度盘是读数显微镜里的暗视场 —— 房间开灯不会让望远镜里的像变白。
 *                只有视场边框、刻度字这些"外框"跟着主题走。
 *   scene    —— three.js 环境层（台面、地面、网格、曝光、灯光）与**发光件**
 *              （钠光灯、自准直绿光、光束）。跟随主题；仪器金属/玻璃是实物，不换。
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
    // 目镜视场 / 度盘读数 / 原理示意图
    diagram: {
      bg: 'rgba(6,10,13,0.96)',        // 目镜视场底（永远是暗的）
      bgEdge: 'rgba(18,30,38,0.96)',
      frame: '#1b2b36',
      reticle: '#9fbccd',              // 十字叉丝
      reticleSoft: 'rgba(159,188,205,0.55)',
      split: 'rgba(159,188,205,0.22)', // 视场分划
      green: '#5ef08e',                // 自准直绿十字像
      greenGlow: 'rgba(94,240,142,0.55)',
      sodium: '#ffc940',               // 钠黄谱线
      sodiumGlow: 'rgba(255,201,64,0.55)',
      sodiumDim: 'rgba(255,201,64,0.28)',
      tick: '#8fa9b8',                 // 度盘刻线
      tickMajor: '#cfe3ee',
      vernier: '#ffd166',
      text: '#8fa9b8',
      dim: '#5d7385',
      glass: '#a8d8f0',
      beam: '#ffd166',
      box: 'rgba(16,26,33,0.92)',
      axis: 'rgba(53,214,255,0.20)',
      grid: 'rgba(53,214,255,0.075)',
      prism: 'rgba(168,216,240,0.55)',
      ok: '#53ffc4',
      warn: '#ff6b8a',
    },
    scene: {
      colors: {
        // ── 发光件（跟主题：浅色下必须压深，否则白底上隐身）
        sodium: 0xffc14a,              // 钠光灯辉光
        sodiumCore: 0xfff0c0,
        greenLed: 0x4ade80,            // 自准直照明小灯
        beam: 0xffd166,                // 自准直光路
        beamDim: 0xffb347,
        cyan: 0x35d6ff,
        amber: 0xffd166,
        mint: 0x53ffc4,
        // ── 实物（浅色下取同值，不换）
        metal: 0x94a2ae,               // 镀铬 / 不锈钢
        metalDark: 0x5d6b78,
        castIron: 0x2a333b,            // 铸铁底座
        dark: 0x1b232b,
        brass: 0xc9a227,               // 度盘黄铜
        plate: 0x2c3a45,               // 度盘盘面（黑底亮刻线）
        plateFace: 0x16202a,
        glass: 0xa8d8f0,               // 三棱镜
      },
      floor: 0x0b141b,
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
      // ★ 目镜视场**故意保持暗底**（两种主题一致）：那是望远镜里看到的暗室。
      bg: 'rgba(6,10,13,0.96)',
      bgEdge: 'rgba(18,30,38,0.96)',
      frame: '#c2d2de',                // 只有外框跟着变浅
      reticle: '#a9c6d6',
      reticleSoft: 'rgba(169,198,214,0.6)',
      split: 'rgba(169,198,214,0.24)',
      green: '#3ddc7f',
      greenGlow: 'rgba(61,220,127,0.5)',
      sodium: '#ffc040',
      sodiumGlow: 'rgba(255,192,64,0.5)',
      sodiumDim: 'rgba(255,192,64,0.26)',
      tick: '#93adbc',
      tickMajor: '#d6e7f1',
      vernier: '#ffcf5c',
      text: '#93adbc',
      dim: '#7b93a2',
      glass: '#a8d8f0',
      beam: '#ffd166',
      box: 'rgba(16,26,33,0.92)',
      axis: 'rgba(10,127,163,0.22)',
      grid: 'rgba(10,127,163,0.08)',
      prism: 'rgba(168,216,240,0.55)',
      ok: '#0c8a62',
      warn: '#c02a4e',
    },
    scene: {
      colors: {
        // 发光件在浅色背景上要**反过来画**：压深、去掉光晕
        sodium: 0xb87400,
        sodiumCore: 0x8a5800,
        greenLed: 0x0f8a4a,
        beam: 0xa5691a,
        beamDim: 0x8a5714,
        cyan: 0x0a7fa3,
        amber: 0xa5691a,
        mint: 0x0c8a62,
        // 实物色**原样不动**
        metal: 0x94a2ae,
        metalDark: 0x5d6b78,
        castIron: 0x2a333b,
        dark: 0x1b232b,
        brass: 0xc9a227,
        plate: 0x2c3a45,
        plateFace: 0x16202a,
        glass: 0xa8d8f0,
      },
      floor: 0xccd7e1,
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
