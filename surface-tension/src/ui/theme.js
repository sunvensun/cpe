/**
 * 主题令牌（深色 / 浅色）
 * ════════════════════════════════════════════════════════════════════════
 * 页面 DOM 的颜色走 CSS 变量（`src/ui/style.css` 里的 `[data-theme="light"]`），
 * 但**三块 Canvas 与 three.js 场景读不到 CSS 变量**，所以这里再给一份令牌：
 *
 *   theme.chart    —— 右栏两张曲线（坐标轴 / 网格 / 刻度字 / 曲线色）
 *   theme.diagram  —— 左下角原理示意图（含剖面里的金属、水体、液膜）
 *   theme.scene    —— 3D 场景（台面、地面网格、曝光补偿、灯光强度）
 *
 * 用法：模块里 `const C = theme.chart;` 后直接用 `C.amber`。
 * 因为 `applyTheme()` 是**就地改写**这几个对象（`Object.assign`），
 * 早已持有引用的模块下一次重绘就会自然拿到新颜色 —— 不需要重建对象、不需要重新 import。
 *
 * ⚠ **仪器面板（`src/ui/panel.js`）故意不跟主题走**：那是仪器自带的显示屏，
 *   真实装置不会因为房间开灯就把自己的暗底屏刷成白底。深色面板 + 浅色页面
 *   反而更像"实验室里开着灯的仪器"。
 *
 * ⚠ 深色是默认。浅色不是为了好看，是为了投影 / 打印 / 白天看屏幕时对比度够。
 * ════════════════════════════════════════════════════════════════════════
 */

export const THEME_KEY = 'st-theme';     // localStorage 键（各实验共用同一套命名的前缀）

const CHART = {
  dark: {
    grid: 'rgba(53,214,255,0.10)',
    gridStrong: 'rgba(53,214,255,0.22)',
    axis: '#1f3441',
    label: '#6b8899',
    txt: '#e6f2f8',
    cyan: '#35d6ff',
    mint: '#53ffc4',
    amber: '#ffd166',
    rose: '#ff6b8a',
    violet: '#a78bfa',
    mintLine: 'rgba(83,255,196,0.9)',
    violetLine: 'rgba(167,139,250,0.9)',
    glow: 7,          // 实测点的光晕：暗室里的"仪表荧光"，白底上只会糊成一团
  },
  light: {
    grid: 'rgba(10,131,168,0.16)',
    gridStrong: 'rgba(10,131,168,0.32)',
    axis: '#b3c6d3',
    label: '#63798a',
    txt: '#16232e',
    cyan: '#0a7fa3',
    mint: '#0c8a62',
    amber: '#a5691a',
    rose: '#c02a4e',
    violet: '#6a4fc4',
    mintLine: 'rgba(12,138,98,0.9)',
    violetLine: 'rgba(106,79,196,0.9)',
    glow: 0,
  },
};

const DIAGRAM = {
  dark: {
    axis: 'rgba(53,214,255,0.22)',
    grid: 'rgba(53,214,255,0.09)',
    label: '#6b8899',
    txt: '#cfe6f2',
    cyan: '#35d6ff',
    amber: '#ffd166',
    mint: '#53ffc4',
    rose: '#ff6b8a',
    violet: '#a78bfa',
    metal: '#9fb0be',
    water: 'rgba(64,160,220,0.20)',
    waterLine: 'rgba(120,215,255,0.85)',
    film: 'rgba(150,235,255,0.72)',
    brass: '#c9a227',
    steel: '#aab6c0',
    ringWall: '#c8d6e2',
    ringStroke: '#7f8f9e',
    boxBg: 'rgba(10,18,24,0.76)',
  },
  light: {
    axis: 'rgba(10,131,168,0.34)',
    grid: 'rgba(10,131,168,0.12)',
    label: '#63798a',
    txt: '#16232e',
    cyan: '#0a7fa3',
    amber: '#a5691a',
    mint: '#0c8a62',
    rose: '#c02a4e',
    violet: '#6a4fc4',
    metal: '#5c7180',
    water: 'rgba(24,128,180,0.16)',
    waterLine: 'rgba(10,131,168,0.9)',
    film: 'rgba(24,150,190,0.55)',
    brass: '#8a6c17',
    steel: '#5c7180',
    ringWall: '#5c7180',
    ringStroke: '#3c4d59',
    boxBg: 'rgba(255,255,255,0.88)',
  },
};

const SCENE = {
  dark: {
    table: 0x101a22, gridMajor: 0x2b6f8f, gridMinor: 0x16303d,
    gridOpacity: 0.28, exposure: 1.06, hemi: 1.10, key: 1.72, rim: 0.82,
  },
  light: {
    // 浅色主题 = "白天 / 开着灯的实验室"：台面变成浅灰工作台，
    // 网格线由冷青换成石墨蓝（青在白底上几乎看不见），曝光略微压一点，
    // 否则深色金属外壳的高光会过曝成一片白。
    table: 0xccd7e1, gridMajor: 0x7fa3b8, gridMinor: 0xb9ccd8,
    gridOpacity: 0.55, exposure: 1.00, hemi: 1.34, key: 1.58, rim: 0.62,
  },
};

export const theme = {
  name: 'dark',
  chart: { ...CHART.dark },
  diagram: { ...DIAGRAM.dark },
  scene: { ...SCENE.dark },
};

/** 就地切换令牌（持有引用的模块下一次重绘即生效） */
export function applyTokens(name) {
  const n = name === 'light' ? 'light' : 'dark';
  theme.name = n;
  Object.assign(theme.chart, CHART[n]);
  Object.assign(theme.diagram, DIAGRAM[n]);
  Object.assign(theme.scene, SCENE[n]);
  return n;
}

/** 读上次的选择（默认深色 —— 系列里所有实验都是深色实验室风） */
export function savedTheme() {
  try {
    return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function saveTheme(name) {
  try { localStorage.setItem(THEME_KEY, name); } catch { /* 隐私模式下忽略 */ }
}
