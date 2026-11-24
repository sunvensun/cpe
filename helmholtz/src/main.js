/**
 * 亥姆霍兹线圈磁场的测量 —— 主控制器
 * ════════════════════════════════════════════════════════════════════════
 * 串联：磁场引擎 → 三维实验台 → 原理示意图 → 数据 / 测量 / 原理面板
 *
 * 两个子实验的差别只在"动谁"：
 *   实验 01（bi）  探头固定在**中心** x = x_c，改变电流 I → 验证 B ∝ I，反推 μ₀
 *   实验 02（bx）  电流固定，移动探头 x → 测 B(x) 分布，定出 1 % 均匀区
 *
 * 接线方式（wiring）决定"中心"在哪、有几只线圈出力：
 *   'helmholtz'  两线圈串联同向 → x_c = 0，B₀ = 0.715542 μ₀NI/R，均匀区 ±31.4 mm
 *   'left'/'right'  只给一只线圈供电 → x_c = ∓R/2，B₀ = 0.5 μ₀NI/R，均匀区仅 ±8.2 mm
 * 换接线等于换了一套装置，所以**记录一律清空**，两套配置的数据不混在一起。
 *
 * 读数一律走 displayedB()：特斯拉计分辨力 1 μT，屏上那个数才作数。
 * ════════════════════════════════════════════════════════════════════════
 */
import {
  MU0, N_TURNS, COIL_R, CENTER_FACTOR,
  I_MIN, I_MAX, I_STEP, I_DEFAULT,
  X_MIN, X_MAX, X_STEP,
  N_RECORDS_BI, BI_STEP, N_RECORDS_BX, BX_STEP,
  WIRING, WIRING_LABEL, isSingleWiring,
  clamp, quantize,
  coilField, pairField, centerFieldOf, centerSlopeOf, centerXOf, uniformRange,
  displayedB, fmtB, analyzeBI, analyzeBX,
} from './core/magnet.js';
import { HelmholtzBench } from './scene/bench.js';
import { drawDiagram, DIAG_CANVAS } from './ui/schematic.js';
import { MiniChart } from './ui/chart.js';
import { theme, applyTokens, savedTheme, saveTheme } from './ui/theme.js';

// ═══════════════════════════════════════════ 状态
const state = {
  exp: 'bi',                 // 'bi' | 'bx'
  wiring: WIRING.PAIR,       // 'helmholtz' | 'left' | 'right'
  I: I_DEFAULT,              // 励磁电流 / A
  x: 0,                      // 探头位置 / m（中心为 0）
  showGrid: true,
  showField: true,
};
const DEFAULTS = { ...state };

/** 已记录的数据：bi → [{I, B}]，bx → [{x, B}] */
const rec = { bi: [], bx: [] };

/**
 * 每组数据的"实验条件"快照。
 * 实验 02 的 B(x) 曲线只有在**电流不变**的前提下才有意义，
 * 所以记第 1 个点时把当时的 I 冻结下来，之后中途改电流会明确告警。
 * 接线方式同样冻结 —— 它决定了曲线是"平顶"还是"单峰"。
 */
const snap = { bi: null, bx: null };
const cond = (exp) => snap[exp] || { I: state.I, wiring: state.wiring };
const condStale = (exp) => {
  const s = snap[exp];
  if (!s) return false;
  return Math.abs(s.I - state.I) > 1e-9 || s.wiring !== state.wiring;
};
function clearRecords(exp) { rec[exp] = []; snap[exp] = null; }

const EXP_META = {
  bi: {
    title: '实验 01 · 磁感应强度与励磁电流的关系',
    badge: 'B–I 关系',
    diagPair: 'B ∝ I · 斜率 = 0.7155 μ₀N/R',
    diagSingle: 'B ∝ I · 斜率 = 0.5 μ₀N/R',
    n: N_RECORDS_BI,
  },
  bx: {
    title: '实验 02 · 轴线磁场分布与均匀区',
    badge: 'B–x 分布',
    diagPair: '中心区均匀 · 间距 = R 的关键',
    diagSingle: '单线圈无平顶 · 单调下降',
    n: N_RECORDS_BX,
  },
};
/** 当前接线方式下的示意图徽标文案 */
const diagBadge = () => {
  const m = EXP_META[state.exp];
  return isSingleWiring(state.wiring) ? m.diagSingle : m.diagPair;
};

/**
 * 对照配置（另一种接线），与 core/magnet.js 的 analyzeBX 用同一个口径：
 *   亥姆霍兹 → 对照"单个线圈"（置于几何中心）
 *   单线圈   → 对照"亥姆霍兹对"
 */
function counterOf(wiring, I) {
  return wiring === WIRING.PAIR
    ? { wiring: WIRING.LEFT, label: '单个线圈', field: (x) => coilField(x, { I, xc: 0 }) }
    : { wiring: WIRING.PAIR, label: '亥姆霍兹对', field: (x) => pairField(x, { I, wiring: WIRING.PAIR }) };
}

// ═══════════════════════════════════════════ DOM
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ═══════════════════════════════════════════ 模块实例
const bench = new HelmholtzBench($('#stage'));
const diagCanvas = $('[data-schematic]');
const diagCtx = diagCanvas.getContext('2d');

const charts = {
  biCurve: new MiniChart($('[data-chart="biCurve"]'), {
    xLabel: 'I / mA', yLabel: 'B / μT',
    xTickFormat: (v) => v.toFixed(0), yTickFormat: (v) => v.toFixed(0),
    // 坐标域固定：否则"记录点还很少"时坐标轴会来回跳，学生看不出趋势
    xMin: 0, xMax: 500, yMin: 0, yMax: 2400, autoScale: false, color: 'amber',
  }),
  bxCurve: new MiniChart($('[data-chart="bxCurve"]'), {
    xLabel: 'x / mm', yLabel: 'B / mT',
    xTickFormat: (v) => v.toFixed(0), yTickFormat: (v) => v.toFixed(2),
    xMin: -150, xMax: 150, yMin: 0, yMax: 2.5, autoScale: false, color: 'cyan',
  }),
  fitLine: new MiniChart($('[data-chart="fitLine"]'), {
    xLabel: '自变量', yLabel: 'B / mT',
    xTickFormat: (v) => v.toFixed(0), yTickFormat: (v) => v.toFixed(2),
    color: 'mint',
  }),
};

// ═══════════════════════════════════════════ 状态栏
let busy = 0;
function setStatus(text, kind = 'ok') {
  $('[data-status-text]').textContent = text;
  const chip = $('[data-status]');
  chip.classList.toggle('is-busy', kind === 'busy');
  chip.classList.toggle('is-off', kind === 'off');
}
const pushBusy = async (text) => { busy++; setStatus(text, 'busy'); };
const popBusy = () => { busy = Math.max(0, busy - 1); if (!busy) setStatus('系统就绪'); };

function renderHud(items) {
  $('[data-hud]').innerHTML = items.map((it) => `
    <div class="hud-item ${it.cls || ''}">
      <span>${it.label}</span>
      <div><b>${it.value}</b>${it.unit ? `<i>${it.unit}</i>` : ''}</div>
    </div>
  `).join('');
}
function setT(name, val) {
  const el = $(`[data-t="${name}"]`);
  if (el) el.textContent = val;
}

// ═══════════════════════════════════════════ 读数格式化
const mA = (I, n = 1) => (I * 1e3).toFixed(n);
const mmv = (x, n = 1) => (x * 1e3).toFixed(n);
const mT = (B, n = 4) => (B * 1e3).toFixed(n);

// ═══════════════════════════════════════════ 物理量
/**
 * 当前状态下的核心物理量（纯计算，不碰 DOM）。
 * 刻意区分 bTh（理论连续值）与 B（特斯拉计屏上量化后的读数）：
 * 记录、拟合、比较一律用 B —— 学生记的就是这个数。
 */
function physics() {
  const I = state.I;
  const w = state.wiring;
  const xc = centerXOf(w);                     // 该接线方式的中心位置 / m
  const b0 = centerFieldOf(w, { I });          // 中心场（理论）
  // 实验 01 探头锁在中心，直接取中心场；实验 02 才是"探头在哪就测哪"
  const bTh = state.exp === 'bi' ? b0 : pairField(state.x, { I, wiring: w });
  const B = displayedB(bTh);                   // 特斯拉计读数
  const uni = uniformRange(0.01, { wiring: w });   // 1 % 均匀区半宽（相对中心）
  return { I, w, xc, b0, bTh, B, uni };
}

function compute() {
  const P = physics();
  const meta = EXP_META[state.exp];
  const list = rec[state.exp];
  const devPct = ((P.B - P.b0) / P.b0) * 100;
  const single = isSingleWiring(state.wiring);

  const stale = condStale(state.exp);
  const cd = cond(state.exp);
  const ctr = counterOf(state.wiring, state.I);

  return {
    P, meta, list, stale, cd,
    hud: [
      { label: '励磁电流 I', value: mA(state.I), unit: 'mA', cls: 'amber' },
      { label: single ? '线圈中心场 B₀' : '中心场 B₀', value: mT(P.b0), unit: 'mT' },
      { label: '探头位置 x', value: mmv(state.x), unit: 'mm', cls: 'accent' },
      { label: '特斯拉计读数',
        value: mT(P.B),
        unit: 'mT',
        cls: Math.abs(devPct) < 0.5 ? 'mint' : '' },
      { label: '记录点数', value: `${list.length} / ${meta.n}`, cls: list.length >= meta.n ? 'mint' : '' },
    ],
    benchSpec: {
      mode: state.exp,
      wiring: state.wiring,
      I: state.I,
      x: state.x,
      B: P.B,
      B0: P.b0,
      hold: list.length > 0 && isLastPoint(P),
      probeLocked: state.exp === 'bi',
    },
    diagSpec: {
      mode: state.exp,
      wiring: state.wiring,
      I: state.I,
      x: state.exp === 'bi' ? P.xc : state.x,
      bNow: P.B,
      bMax: centerFieldOf(WIRING.PAIR, { I: I_MAX }),
      uni: P.uni,
      centerX: P.xc,
      bAt: (xm) => pairField(xm, { I: state.I, wiring: state.wiring }),
      counter: ctr.field,
      counterLabel: ctr.label,
      hold: list.length > 0 && isLastPoint(P),
    },
    data() { renderData(this); },
  };
}

/** 当前状态是否正好等于最后一条记录（用来给面板打"已记录"的标记） */
function isLastPoint(P) {
  const list = rec[state.exp];
  if (!list.length) return false;
  const last = list[list.length - 1];
  return state.exp === 'bi'
    ? Math.abs(last.I - state.I) < 1e-9
    : Math.abs(last.x - state.x) < 1e-9;
}

// ═══════════════════════════════════════════ 渲染
function renderData(c) {
  const { P, meta } = c;
  const single = isSingleWiring(state.wiring);
  const xShown = state.exp === 'bi' ? P.xc : state.x;

  setT('s-I', mA(state.I));
  setT('s-x', mmv(xShown));
  setT('s-B0', mT(P.b0));
  setT('s-Bth', mT(P.bTh));
  setT('s-B', mT(P.B));
  setT('s-dev', (((P.B - P.b0) / P.b0) * 100).toFixed(3));
  setT('s-uni', `±${mmv(P.uni)}`);

  const bm = $('[data-badge-mode]');
  if (bm) bm.textContent = meta.badge;
  const bc = $('[data-badge-count]');
  if (bc) bc.textContent = `${c.list.length} / ${meta.n}`;

  // 数据页的两个"徽标"
  if (state.exp === 'bi') {
    const b = $('[data-badge-bi]');
    if (b) {
      const an = analyzeBI(rec.bi, { wiring: state.wiring });
      b.textContent = an ? `斜率 ${(an.fit.a * 1e6).toFixed(2)} μT/mA` : '记录中…';
    }
  } else {
    const b = $('[data-badge-bx]');
    if (b) {
      const an = analyzeBX(rec.bx, { I: cond('bx').I, wiring: state.wiring });
      b.textContent = an ? `均匀区 ±${mmv(an.xUni)} mm` : '记录中…';
    }
  }

  renderRecordTable(c);
  renderHints(c);
  renderCurves(c);

  renderHud(c.hud);
  $('[data-hud-tag]').textContent = `${meta.title}　·　${WIRING_LABEL[state.wiring]}`;
  $('[data-hud-state]').textContent = state.exp === 'bi'
    ? `I = ${mA(state.I)} mA　B = ${mT(P.B)} mT`
    : `x = ${mmv(state.x)} mm　B = ${mT(P.B)} mT　(与${single ? '线圈' : '几何'}中心差 ${(((P.B - P.b0) / P.b0) * 100).toFixed(2)} %)`;
  $('[data-diag-badge]').textContent = diagBadge();

  renderMeasure(c);
}

function renderRecordTable(c) {
  const box = $('[data-rectable]');
  const list = c.list;
  const isBi = state.exp === 'bi';
  const head = isBi
    ? '<tr><th>序号</th><th>电流 I / mA</th><th>读数 B / mT</th></tr>'
    : `<tr><th>序号</th><th>位置 x / mm</th><th>读数 B / mT</th>`
      + `<th>与${isSingleWiring(state.wiring) ? '线圈' : '几何'}中心偏差</th></tr>`;

  if (!list.length) {
    box.innerHTML = `<table class="dtable"><thead>${head}</thead><tbody>`
      + `<tr><td colspan="${isBi ? 3 : 4}" style="color:var(--txt-2);font-size:11px">尚未记录任何数据</td></tr>`
      + '</tbody></table>';
    $('[data-fit="note"]').textContent = '尚未记录任何数据';
    return;
  }

  const b0 = centerRef(list, c);      // 参考中心值（bx 用实测中心点，bi 用理论）
  const rows = list.map((r, i) => {
    if (isBi) {
      return `<tr><td>${i + 1}</td><td><b>${mA(r.I)}</b></td><td><b>${mT(r.B)}</b></td></tr>`;
    }
    const d = ((r.B - b0) / b0) * 100;
    // 超出 1 % 均匀区的行标红 —— 这正是"均匀区到哪里为止"的可视化
    return `<tr${Math.abs(d) > 1 ? ' class="warnrow"' : ''}><td>${i + 1}</td>`
      + `<td><b>${mmv(r.x)}</b></td><td><b>${mT(r.B)}</b></td>`
      + `<td>${d >= 0 ? '+' : ''}${d.toFixed(3)} %</td></tr>`;
  }).join('');

  box.innerHTML = `<table class="dtable"><thead>${head}</thead><tbody>${rows}</tbody></table>`;

  // 说明行
  const el = $('[data-fit="note"]');
  if (isBi) {
    const an = analyzeBI(list, { wiring: state.wiring });
    if (an) {
      el.innerHTML = `拟合斜率 <b>${(an.fit.a * 1e6).toFixed(4)} μT/mA</b>`
        + `（理论 ${(an.aTheory * 1e6).toFixed(4)}）　截距 <b>${(an.fit.b * 1e6).toFixed(3)} μT</b>`
        + `　r² = <b>${an.fit.r2.toFixed(8)}</b><br>`
        + `反推 μ₀ = <b>${an.mu0Exp.toExponential(6)}</b> N/A²`
        + `（相对偏差 ${an.mu0RelPct >= 0 ? '+' : ''}${an.mu0RelPct.toFixed(4)} %）`;
    } else {
      el.textContent = `继续记录，够 4 个点后才能拟合（现在 ${list.length} 个）。`;
    }
  } else {
    const an = analyzeBX(list, { I: c.cd.I, wiring: c.cd.wiring ?? state.wiring });
    if (an) {
      el.innerHTML = `${an.wiring === WIRING.PAIR ? '几何' : '线圈'}中心实测 <b>${mT(an.b0)} mT</b>`
        + `（理论 ${mT(an.b0Theory)}，`
        + `相对偏差 ${an.relPct >= 0 ? '+' : ''}${an.relPct.toFixed(4)} %）<br>`
        + `1 % 均匀区：实测内插 <b>±${mmv(an.xUni)} mm</b>　理论 ±${mmv(an.xUniTheory)} mm`;
    } else {
      el.textContent = `继续记录，够 5 个点后才能分析（现在 ${list.length} 个）。`;
    }
  }
}

/** bx 的中心参考值：取离该接线方式中心最近的那个记录点 —— 与 analyzeBX 同一口径 */
function centerRef(list, c) {
  if (state.exp === 'bi') return centerFieldOf(state.wiring, { I: state.I });
  const xc = centerXOf(state.wiring);
  let best = list[0];
  for (const r of list) if (Math.abs(r.x - xc) < Math.abs(best.x - xc)) best = r;
  return best.B;
}

function renderHints(c) {
  const ph = $('[data-probe-hint]');
  const rh = $('[data-record-hint]');
  const single = isSingleWiring(state.wiring);

  // ── 接线说明 + 恒流源负载说明
  const wh = $('[data-wiring-hint]');
  if (wh) {
    wh.innerHTML = single
      ? `恒流源只给 <b>线圈 ${state.wiring === WIRING.LEFT ? '1' : '2'}</b> 供电`
        + '（另一只没接进回路，已变暗）。'
        + `单线圈中心场 B₀ = 0.5 μ₀NI/R，只有亥姆霍兹对的一半，`
        + `而且<b>没有平顶</b>：1 % 均匀区仅 ±${mmv(c.P.uni)} mm。`
      : '两只线圈<b>串联同向</b>（间距 = 半径）。中心场 B₀ = 0.7155 μ₀NI/R，'
        + `中心区是一片平顶 —— 1 % 均匀区达 ±${mmv(c.P.uni)} mm。`;
  }
  const amp = $('[data-amp-note]');
  if (amp) {
    amp.innerHTML = single
      ? `单线圈 I = 500 mA 时中心磁场约 <b>1.571 mT</b>`
        + `（斜率 3.1416 μT/mA，正好是亥姆霍兹对的一半）。`
      : `磁场由电流产生，<b>B 与 I 严格成正比</b> —— 这正是实验 01 要验证的。`
        + `I = 500 mA 时中心磁场约 <b>2.248 mT</b>。`;
  }

  if (state.exp === 'bi') {
    if (ph) {
      ph.innerHTML = single
        ? `单线圈接线下，中心场出现在<b>被供电那支线圈自己的圆心</b> x = ${mmv(c.P.xc)} mm，`
          + '所以位置滑杆被锁定在那里 —— 要改变的是电流。'
          + '<br>想扫一遍轴线上各点的磁场，请切到<b>实验 02</b>。'
        : '实验 01 要求探头<b>固定在线圈组的几何中心</b>（x = 0），'
          + '所以位置滑杆被锁定 —— 要改变的是电流。';
    }
    if (rh) {
      rh.innerHTML = `建议从 <b>50 mA</b> 起步、每 <b>50 mA</b> 记一点，`
        + `直到 500 mA（共 ${N_RECORDS_BI} 点）。也可以直接点「自动测量」。`;
    }
  } else {
    const P = c.P;
    if (ph) {
      const d = ((P.B - P.b0) / P.b0) * 100;
      ph.innerHTML = `当前 x = <b>${mmv(state.x)} mm</b>，此处 B 比${single ? '线圈' : '几何'}中心低 `
        + `<b>${Math.abs(d).toFixed(2)} %</b>。`
        + (single
          ? `单线圈没有平顶：1 % 均匀区只有 ±${mmv(P.uni)} mm，`
            + '稍微离开中心读数就往下掉。'
          : `1 % 均匀区是 ±${mmv(P.uni)} mm —— 在这段里读数几乎不动。`);
    }
    if (rh) {
      rh.innerHTML = `建议从 <b>−60 mm</b> 起、每 <b>10 mm</b> 记一点，`
        + `直到 +60 mm（共 ${N_RECORDS_BX} 点），中间一定要包含 x = 0`
        + (single ? '（单线圈的峰在 ±50 mm，这一段正好把峰包进去）。' : '。');
    }
  }
}

function renderCurves(c) {
  const single = isSingleWiring(state.wiring);
  if (state.exp === 'bi') {
    // B–I：理论直线 + 已记录的点
    const aTh = centerSlopeOf(state.wiring);        // T/A
    charts.biCurve.setPoints(rec.bi.map((r) => ({ x: r.I * 1e3, y: r.B * 1e6 })));
    charts.biCurve.setCurve((ImA) => (aTh * ImA * 1e-3) * 1e6, 'rgba(83,255,196,0.75)', [5, 4]);
    charts.biCurve.setVLines(
      rec.bi.length || state.I > 0
        ? [{ x: state.I * 1e3, color: 'amber', label: '当前 I' }] : []
    );
    // 单线圈的斜率正好是亥姆霍兹的一半 —— 把另一半也画出来做对照
    charts.biCurve.setExtraSeries(single ? [{
      points: (() => {
        const o = [];
        const aP = centerSlopeOf(WIRING.PAIR);
        for (let i = 0; i <= 50; i++) o.push({ x: i * 10, y: aP * i * 10 * 1e-3 * 1e6 });
        return o;
      })(),
      color: 'rgba(160,175,188,0.45)', dash: [5, 4], width: 1.4,
    }] : []);
  } else {
    // B–x：理论曲线 + 对照曲线 + 已记录的点
    const I = c.cd.I;
    const w = c.cd.wiring ?? state.wiring;
    const ctr = counterOf(w, I);
    charts.bxCurve.setPoints(rec.bx.map((r) => ({ x: r.x * 1e3, y: r.B * 1e3 })));
    charts.bxCurve.setCurve((xm) => pairField(xm * 1e-3, { I, wiring: w }) * 1e3,
      'rgba(83,255,196,0.75)', [5, 4]);
    charts.bxCurve.setExtraSeries([{
      points: (() => {
        const o = [];
        for (let i = 0; i <= 160; i++) {
          const xm = X_MIN * 1e3 + ((X_MAX - X_MIN) * 1e3 * i) / 160;
          o.push({ x: xm, y: ctr.field(xm * 1e-3) * 1e3 });
        }
        return o;
      })(),
      color: 'rgba(255,107,138,0.55)', dash: [4, 4], width: 1.4,
    }]);
    charts.bxCurve.setVLines([{ x: state.x * 1e3, color: 'amber', label: '当前 x' }]);
  }
}

// ═══════════════════════════════════════════ 测量页
function renderMeasure(c) {
  const list = c.list;
  const staleEl = $('[data-stale]');
  if (staleEl) {
    staleEl.style.display = c.stale ? '' : 'none';
    if (c.stale) {
      const iDiff = Math.abs(c.cd.I - state.I) > 1e-9;
      const wDiff = (c.cd.wiring ?? state.wiring) !== state.wiring;
      staleEl.innerHTML = `⚠ 当前实验条件与这组数据不一致：`
        + (iDiff ? `电流 <b>${mA(state.I)} mA</b> ↔ 记录时 <b>${mA(c.cd.I)} mA</b>；` : '')
        + (wDiff ? `接线 <b>${WIRING_LABEL[state.wiring]}</b> ↔ 记录时 <b>${WIRING_LABEL[c.cd.wiring]}</b>；` : '')
        + `下方结果按<b>记录时</b>的条件计算。若要改用新条件，请先清空记录重测。`;
    }
  }

  const box = $('[data-result-box="main"]');
  const valEl = $('[data-result="main"]');
  const subEl = $('[data-result="main-sub"]');
  const labEl = $('[data-result-label]');
  const rowsEl = $('[data-result-rows]');
  const bmEl = $('[data-badge-method]');
  const r2El = $('[data-badge-r2]');

  if (state.exp === 'bi') {
    if (labEl) labEl.textContent = '由斜率反推的真空磁导率 μ₀';
    const an = analyzeBI(list, { wiring: state.wiring });
    if (!an) {
      if (valEl) valEl.innerHTML = '—';
      if (subEl) subEl.textContent = `尚无足够数据（至少 4 个记录点，现在 ${list.length} 个）`;
      box?.classList.remove('is-done');
      rowsEl.innerHTML = '';
      bmEl.textContent = '—'; r2El.textContent = '—';
      $('[data-fit="fit"]').innerHTML = '<span>记录够 4 个点后自动给出拟合结果。</span>';
      $('[data-fit="unc"]').textContent = '等待数据…';
      charts.fitLine.clear();
      return;
    }
    box?.classList.add('is-done');
    if (valEl) valEl.innerHTML = `${an.mu0Exp.toExponential(4)}<small>N/A²</small>`;
    if (subEl) {
      subEl.textContent = `公认值 4π×10⁻⁷ = ${MU0.toExponential(4)} N/A²　`
        + `相对偏差 ${an.mu0RelPct >= 0 ? '+' : ''}${an.mu0RelPct.toFixed(4)} %　`
        + `（${an.n} 点 · R = 100.0 mm · N = 500 · ${WIRING_LABEL[an.wiring]}）`;
    }
    bmEl.textContent = 'B = a·I + b';
    r2El.textContent = `r² = ${an.fit.r2.toFixed(8)}`;

    rowsEl.innerHTML = `
      <tr class="emph"><td>拟合斜率 <i>a</i></td><td><b>${(an.fit.a * 1e6).toFixed(4)}</b> <i>μT/mA</i></td></tr>
      <tr><td>理论斜率 <i>κμ₀N/R</i></td><td><b>${(an.aTheory * 1e6).toFixed(4)}</b> <i>μT/mA</i></td></tr>
      <tr><td>几何因子 <i>κ</i></td><td><b>${an.kappa.toFixed(6)}</b> <i>${isSingleWiring(an.wiring) ? '= 1/2' : '= (4/5)^(3/2)'}</i></td></tr>
      <tr><td>斜率相对偏差</td><td><b>${an.relPct >= 0 ? '+' : ''}${an.relPct.toFixed(4)}</b> <i>%</i></td></tr>
      <tr><td>拟合截距 <i>b</i></td><td><b>${(an.fit.b * 1e6).toFixed(3)}</b> <i>μT</i></td></tr>
      <tr><td>反推 μ₀</td><td><b>${an.mu0Exp.toExponential(6)}</b></td></tr>
      <tr><td>μ₀ 相对偏差</td><td><b>${an.mu0RelPct >= 0 ? '+' : ''}${an.mu0RelPct.toFixed(4)}</b> <i>%</i></td></tr>`;

    $('[data-fit="fit"]').innerHTML =
      `拟合直线 <b>B = ${(an.fit.b * 1e6).toFixed(3)} + ${(an.fit.a * 1e6).toFixed(4)}·I</b>`
      + `（μT，I 以 mA 计）　r² = <b>${an.fit.r2.toFixed(8)}</b><br>`
      + `残差最大 <b>${(Math.max(...an.fit.resid.map(Math.abs)) * 1e6).toFixed(3)} μT</b>`
      + `（约 ${(Math.max(...an.fit.resid.map(Math.abs)) / an.fit.a / I_MAX * 1e6).toFixed(0)} ppm），`
      + `与特斯拉计 1 μT 的显示分辨力同量级 —— 也就是说这组点已经<b>贴着仪器的极限</b>了。<br>`
      + `反推 μ₀ 用的是 <b>μ₀ = a·R/(κN)</b>，当前接线的 κ = ${an.kappa.toFixed(6)}`
      + `（${isSingleWiring(an.wiring)
        ? '只要一只线圈出力，中心场只有对的一半'
        : '两只线圈在中心各贡献一半、且叠加'}）。`;

    $('[data-fit="unc"]').innerHTML =
      `斜率的标准偏差　s<sub>a</sub> = <b>${(an.fit.sa * 1e6).toFixed(4)} μT/mA</b>`
      + `（相对 ${((an.fit.sa / an.fit.a) * 100).toFixed(4)} %）<br>`
      + `μ₀ 的不确定度　u(μ₀) = s<sub>a</sub>·R / (κN) = `
      + `<b>${an.uMu0.toExponential(3)} N/A²</b><br>`
      + `⇒ <b>μ₀ = (${an.mu0Exp.toExponential(4)} ± ${an.uMu0.toExponential(2)}) N/A²</b><br>`
      + `读数分辨力 1 μT 带来的单点极限：0.5 μT / ${mA(state.I)} mA ≈ `
      + `${(0.5 / (state.I * 1e3) * 100).toFixed(3)} %，与上表相对偏差同量级。`;

    charts.fitLine.opts.xLabel = 'I / mA';
    charts.fitLine.opts.yLabel = 'B / μT';
    charts.fitLine.setPoints(rec.bi.map((r) => ({ x: r.I * 1e3, y: r.B * 1e6 })));
    charts.fitLine.setCurve((ImA) => (an.fit.a * ImA * 1e-3 + an.fit.b) * 1e6, '#53ffc4', [5, 4]);
    charts.fitLine.setVLines([]);
    charts.fitLine.setExtraSeries([]);
    return;
  }

  // ── 实验 02
  const single2 = isSingleWiring(state.wiring);
  if (labEl) labEl.textContent = single2 ? '测得单线圈中心磁场 B₀' : '测得中心磁场 B₀';
  const an = analyzeBX(list, { I: c.cd.I, wiring: c.cd.wiring ?? state.wiring });
  if (!an) {
    if (valEl) valEl.innerHTML = '—';
    if (subEl) subEl.textContent = `尚无足够数据（至少 5 个记录点，现在 ${list.length} 个）`;
    box?.classList.remove('is-done');
    rowsEl.innerHTML = '';
    bmEl.textContent = '—'; r2El.textContent = '—';
    $('[data-fit="fit"]').innerHTML = '<span>记录够 5 个点后自动给出分析结果。</span>';
    $('[data-fit="unc"]').textContent = '等待数据…';
    charts.fitLine.clear();
    return;
  }
  const ctr2 = counterOf(an.wiring, c.cd.I);
  box?.classList.add('is-done');
  if (valEl) valEl.innerHTML = `${mT(an.b0)}<small>mT</small>`;
  if (subEl) {
    subEl.textContent = `理论 ${mT(an.b0Theory)} mT　相对偏差 `
      + `${an.relPct >= 0 ? '+' : ''}${an.relPct.toFixed(4)} %　（I = ${mA(c.cd.I)} mA · ${WIRING_LABEL[an.wiring]}）`;
  }
  bmEl.textContent = '|ΔB|/B₀ ≤ 1 %';
  r2El.textContent = `均匀区 ±${mmv(an.xUni)} mm`;

  rowsEl.innerHTML = `
    <tr class="emph"><td>中心场实测 <i>B₀</i></td><td><b>${mT(an.b0)}</b> <i>mT</i></td></tr>
    <tr><td>中心场理论</td><td><b>${mT(an.b0Theory)}</b> <i>mT</i></td></tr>
    <tr><td>相对偏差</td><td><b>${an.relPct >= 0 ? '+' : ''}${an.relPct.toFixed(4)}</b> <i>%</i></td></tr>
    <tr><td>1 % 均匀区（实测内插）</td><td><b>±${mmv(an.xUni)}</b> <i>mm</i></td></tr>
    <tr><td>1 % 均匀区（理论）</td><td><b>±${mmv(an.xUniTheory)}</b> <i>mm</i></td></tr>
    <tr><td>逐点最大相对偏差</td><td><b>${an.maxDevPct.toFixed(4)}</b> <i>%</i></td></tr>
    <tr><td>对照：${an.counter.label}</td><td><b>${an.counter.xUni > 0
      ? `±${mmv(an.counter.xUni)} mm`
      : `连 ${mmv(an.counter.xNear)} mm 处都超 1 %（${an.counter.devNearPct.toFixed(2)} %）`}</b></td></tr>`;

  $('[data-fit="fit"]').innerHTML =
    `中心区实测 ${an.pts.filter((p) => Math.abs(p.x - an.centerX) <= an.xUni).length} 个点都落在 1 % 以内`
    + `（最大偏差 ${(() => {
      const inR = an.pts.filter((p) => Math.abs(p.x - an.centerX) <= an.xUni)
        .map((p) => Math.abs((p.B - an.b0) / an.b0 * 100));
      return inR.length ? Math.max(...inR).toFixed(3) : '0.000';
    })()} %）；<br>`
    + `跨越 1 % 的那对测点在离${single2 ? '线圈' : '几何'}中心 <b>${mmv(an.xUniLo)} ~ ${mmv(an.xUniHi)} mm</b> 之间，`
    + `线性内插得边界 <b>±${mmv(an.xUni)} mm</b>，理论值 ±${mmv(an.xUniTheory)} mm，`
    + `相差 ${mmv(Math.abs(an.xUni - an.xUniTheory))} mm（采样间隔 10 mm 的插值极限）。<br>`
    + (an.wiring === WIRING.PAIR
      ? `同样 1 % 的判据下，<b>单个线圈在 ±${mmv(an.counter.xNear)} mm 处就已经偏离 `
        + `${an.counter.devNearPct.toFixed(2)} %</b> —— 这正是要用一对线圈的原因。`
      : `同样 1 % 的判据下，<b>亥姆霍兹对在 ±${mmv(an.counter.xNear)} mm 处只偏离 `
        + `${an.counter.devNearPct.toFixed(2)} %</b>，而且中心区是一条几乎水平的直线 —— `
        + `这就是改用一对线圈、并让间距等于半径的意义。`)
    + `<br>逐点与理论式的最大相对偏差 ${an.maxDevPct.toFixed(4)} %。`;

  const I = c.cd.I;
  $('[data-fit="unc"]').innerHTML =
    `特斯拉计分辨力 1 μT ⇒ 单点读数的不确定度 `
    + `u<sub>B</sub> = 1/√12 μT ≈ <b>0.289 μT</b><br>`
    + `对中心场（${mT(an.b0Theory)} mT）的相对贡献 `
    + `<b>${(0.289e-6 / an.b0Theory * 100).toFixed(4)} %</b> —— 与实测偏差同量级，说明`
    + `逐点偏差主要由<b>显示量化</b>造成，不是模型问题。<br>`
    + `均匀区边界的不确定度主要由<b>采样间隔</b>决定：`
    + `10 mm 间隔线性内插，边界不确定度约 ±${(10 / 2 / 2).toFixed(1)} mm。<br>`
    + `本组数据的条件：I = <b>${mA(c.cd.I)} mA</b>`
    + `${c.stale ? '（与当前电流不一致，见上方告警）' : '（与当前电流一致）'}。`;

  charts.fitLine.opts.xLabel = 'x / mm';
  charts.fitLine.opts.yLabel = 'B / mT';
  charts.fitLine.setPoints(rec.bx.map((r) => ({ x: r.x * 1e3, y: r.B * 1e3 })));
  charts.fitLine.setCurve((xm) => pairField(xm * 1e-3, { I, wiring: an.wiring }) * 1e3,
    'rgba(83,255,196,0.8)', [5, 4]);
  charts.fitLine.setExtraSeries([{
    points: (() => {
      const o = [];
      for (let i = 0; i <= 160; i++) {
        const xm = X_MIN * 1e3 + ((X_MAX - X_MIN) * 1e3 * i) / 160;
        o.push({ x: xm, y: ctr2.field(xm * 1e-3) * 1e3 });
      }
      return o;
    })(),
    color: 'rgba(255,107,138,0.55)', dash: [4, 4], width: 1.4,
  }]);
  charts.fitLine.setVLines([
    { x: (an.centerX + an.xUni) * 1e3, color: 'mint' },
    { x: (an.centerX - an.xUni) * 1e3, color: 'mint' },
  ]);
}

// ═══════════════════════════════════════════ 统一刷新
let lastSpec = null;
function refresh() {
  const c = compute();
  lastSpec = c;
  renderReadouts();
  bench.update(c.benchSpec);
  c.data();
  drawDiagramInset(c.diagSpec);
}

function drawDiagramInset(spec) {
  const r = diagCanvas.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const bw = Math.round(r.width * dpr);
  const bh = Math.round(r.height * dpr);
  if (diagCanvas.width !== bw || diagCanvas.height !== bh) {
    diagCanvas.width = bw;
    diagCanvas.height = bh;
  }
  // 逻辑高度钉死在设计值上（CSS 用 aspect-ratio 保证容器同比例）。
  // 若哪天容器比例被外部样式改坏，宁可底部留白，也不要把内容拉伸或裁掉。
  const K = bw / DIAG_CANVAS.w;
  diagCtx.setTransform(K, 0, 0, K, 0, 0);
  diagCtx.clearRect(0, 0, DIAG_CANVAS.w, bh / K);
  drawDiagram(diagCtx, DIAG_CANVAS.w, DIAG_CANVAS.h, spec);
}

// ═══════════════════════════════════════════ 控件
/** 探头位置在界面上显示哪个数：实验 01 锁在中心，就直接显示中心坐标 */
const probeXShown = () => (state.exp === 'bi' ? centerXOf(state.wiring) : state.x);

function syncSliders() {
  $('[data-slider="I"]').value = String(Math.round(state.I * 1e3));
  const xs = $('[data-slider="x"]');
  xs.value = String(clamp(state.x * 1e3, X_MIN * 1e3, X_MAX * 1e3));
  // 实验 01 把探头钉在中心，滑杆锁死；实验 02 才允许移动
  xs.disabled = state.exp === 'bi';
}

/** 读数由 refresh() 统一驱动 —— 任何"改了 state 却没顺手同步"的路径都会露馅 */
function renderReadouts() {
  $('[data-val="I"]').textContent = mA(state.I);
  $('[data-val="x"]').textContent = mmv(probeXShown());
}

function setI(IIn) {
  state.I = clamp(quantize(IIn, I_STEP), I_MIN, I_MAX);
  syncSliders(); refresh();
}
function setX(x) {
  if (state.exp === 'bi') return;
  state.x = clamp(quantize(x, X_STEP), X_MIN, X_MAX);
  syncSliders(); refresh();
}

/**
 * 切换接线方式。换接线 = 换了一套装置，原来的记录不再可比，所以直接清空；
 * 同时把探头搬到新配置的中心（亥姆霍兹 0 / 单线圈 ±R/2）。
 */
function setWiring(wiring, { silent = false } = {}) {
  if (!WIRING_LABEL[wiring] || wiring === state.wiring) return;
  state.wiring = wiring;
  const had = rec.bi.length + rec.bx.length;
  clearRecords('bi');
  clearRecords('bx');
  charts.fitLine.clear();
  state.x = centerXOf(wiring);
  bench.setWiring(wiring);
  $$('[data-wiring]').forEach((b) => b.classList.toggle('is-active', b.dataset.wiring === wiring));
  syncSliders();
  refresh();
  if (!silent) {
    setStatus(`接线已切到「${WIRING_LABEL[wiring]}」`
      + (had ? `，原有 ${had} 个记录点已清空（装置变了，数据不可比）` : ''));
  }
}

function bindControls() {
  $('[data-slider="I"]').addEventListener('input', (e) => setI(Number(e.target.value) / 1e3));
  $('[data-slider="x"]').addEventListener('input', (e) => setX(Number(e.target.value) / 1e3));

  // 接线方式
  $$('[data-wiring]').forEach((b) => b.addEventListener('click', () => setWiring(b.dataset.wiring)));

  $$('[data-nudge-i]').forEach((b) => b.addEventListener('click', () => {
    setI(state.I + Number(b.dataset.nudgeI) / 1e3);
  }));
  $$('[data-nudge]').forEach((b) => b.addEventListener('click', () => {
    setX(state.x + Number(b.dataset.nudge) / 1e3);
  }));

  $('[data-step-i]').addEventListener('click', () => {
    const next = Math.min(I_MAX, (Math.floor(state.I * 1e3 / 50) + 1) * 0.05);
    setI(next);
    setStatus(`电流已设为 ${mA(state.I)} mA`);
  });
  $$('[data-fill-i]').forEach((b) => b.addEventListener('click', () => {
    setI(Number(b.dataset.fillI) / 1e3);
    setStatus(`电流已设为满量程 ${mA(state.I)} mA`);
  }));

  $$('[data-snap]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.snap === 'center') {
      setX(0);
      setStatus('探头已回到中心 x = 0');
    } else {
      const u = uniformRange(0.01);
      setX(state.x < 0 ? -u : u);
      setStatus(`探头已移到 1 % 均匀区边界 x = ${mmv(state.x)} mm`);
    }
  }));

  $('[data-action="record"]').addEventListener('click', () => manualRecord());
  $('[data-action="undo"]').addEventListener('click', () => {
    const list = rec[state.exp];
    if (!list.length) { setStatus('没有可撤销的记录', 'off'); return; }
    list.pop();
    if (!list.length) snap[state.exp] = null;
    setStatus(`已撤销，剩 ${list.length} 个记录点`);
    refresh();
  });
  $('[data-action="clear"]').addEventListener('click', () => {
    clearRecords(state.exp);
    setStatus('记录已清空');
    refresh();
  });
  $('[data-action="auto"]').addEventListener('click', () => autoMeasure());
  $('[data-action="reset"]').addEventListener('click', () => {
    Object.assign(state, DEFAULTS);
    clearRecords('bi'); clearRecords('bx');
    charts.fitLine.clear();
    bench.setWiring(DEFAULTS.wiring);
    $$('[data-wiring]').forEach((b) => b.classList.toggle('is-active', b.dataset.wiring === DEFAULTS.wiring));
    syncSliders(); refresh();
    bench.setView(currentView, { instant: false });
    setStatus('已恢复默认参数');
  });
}

// ═══════════════════════════════════════════ 记录
function manualRecord() {
  const exp = state.exp;
  const list = rec[exp];
  const meta = EXP_META[exp];
  const P = physics();

  if (list.length >= meta.n) { setStatus(`已经记满 ${meta.n} 个点了`, 'off'); return; }

  if (exp === 'bi') {
    if (state.I <= 0) { setStatus('电流为 0 时磁场为零，先把电流调上去', 'off'); return; }
    if (list.length && Math.abs(list[list.length - 1].I - state.I) < I_STEP * 0.5) {
      setStatus('与上一点电流相同，未记录', 'off'); return;
    }
    list.push({ I: state.I, B: P.B });
    setStatus(`已记录第 ${list.length} 点：I = ${mA(state.I)} mA，B = ${mT(P.B)} mT`);
  } else {
    if (!snap.bx) snap.bx = { I: state.I, wiring: state.wiring };   // 条件在首点冻结
    if (list.length && Math.abs(list[list.length - 1].x - state.x) < 1e-9) {
      setStatus('与上一点位置相同，未记录', 'off'); return;
    }
    list.push({ x: state.x, B: P.B });
    setStatus(`已记录第 ${list.length} 点：x = ${mmv(state.x)} mm，B = ${mT(P.B)} mT`);
  }
  refresh();
}

/** 自动测量：实验 01 走 10 个电流档，实验 02 走 13 个位置点 */
async function autoMeasure({ animate = true } = {}) {
  if (busy) return;
  await pushBusy('正在自动测量…');
  const meta = EXP_META[state.exp];
  const list = rec[state.exp];
  list.length = 0;

  if (state.exp === 'bi') {
    state.x = centerXOf(state.wiring);              // 实验 01 探头钉在该配置的中心
    syncSliders();
    for (let k = 1; k <= N_RECORDS_BI; k++) {
      setI(k * BI_STEP);
      list.push({ I: state.I, B: physics().B });
      if (animate) await sleep(120);
    }
    refresh();
    popBusy();
    const an = analyzeBI(list, { wiring: state.wiring });
    setStatus(an
      ? `自动测量完成 · 斜率 ${(an.fit.a * 1e6).toFixed(2)} μT/mA　μ₀ = ${an.mu0Exp.toExponential(4)}`
      : '自动测量完成');
    return;
  }

  // 实验 02：条件在开始时冻结
  snap.bx = { I: state.I, wiring: state.wiring };
  const half = 6;
  for (let k = -half; k <= half; k++) {
    setX(k * BX_STEP);
    list.push({ x: state.x, B: physics().B });
    if (animate) await sleep(110);
  }
  refresh();
  popBusy();
  const an = analyzeBX(list, { I: snap.bx.I, wiring: snap.bx.wiring });
  setStatus(an
    ? `自动测量完成 · B₀ = ${mT(an.b0)} mT　1 % 均匀区 ±${mmv(an.xUni)} mm`
    : '自动测量完成');
}

// ═══════════════════════════════════════════ 实验切换
function switchExp(exp, { silent = false } = {}) {
  state.exp = exp;
  if (exp === 'bi') state.x = centerXOf(state.wiring);   // 实验 01 探头锁在该配置中心
  $$('.exp-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.exp === exp));
  $$('[data-exp-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.expPane === exp));
  bench.setMode(exp);
  syncSliders();
  refresh();
  if (!silent) {
    setStatus(exp === 'bi'
      ? `已切换到实验 01 · B–I 关系（探头锁定在${state.wiring === WIRING.PAIR ? '几何' : '线圈'}中心）`
      : '已切换到实验 02 · B–x 分布');
  }
}

// ═══════════════════════════════════════════ 视角 / 页签
let currentView = 'iso';
function bindViews() {
  // 顶栏两个子实验按钮。switchExp() 本身只负责"把界面切到目标态"，
  // 它不会自己挂事件 —— 少了这一段，按钮就是画上去的装饰，点了没反应。
  $$('.exp-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.exp === state.exp) return;
      switchExp(btn.dataset.exp);
    });
  });

  $$('[data-view-btns]').forEach((wrap) => {
    wrap.addEventListener('click', (e) => {
      const b = e.target.closest('[data-view]');
      if (!b) return;
      currentView = b.dataset.view;
      $$('[data-view]').forEach((x) => x.classList.toggle('is-active', x === b));
      bench.setView(currentView);
    });
  });

  $$('[data-toggle]').forEach((b) => b.addEventListener('click', () => {
    const on = !b.classList.contains('is-on');
    b.classList.toggle('is-on', on);
    if (b.dataset.toggle === 'showGrid') { bench.grid.visible = on; state.showGrid = on; }
    if (b.dataset.toggle === 'showField') { bench.fieldLineGroup.visible = on; state.showField = on; }
  }));

  $$('[data-tab]').forEach((b) => b.addEventListener('click', () => {
    $$('[data-tab]').forEach((x) => x.classList.toggle('is-active', x === b));
    $$('[data-pane]').forEach((p) => p.classList.toggle('is-active', p.dataset.pane === b.dataset.tab));
    // 切到隐藏页签时图表尺寸为 0，等布局完成再补一次渲染
    requestAnimationFrame(() => {
      const c = lastSpec || compute();
      renderCurves(c);
      if (lastSpec) renderMeasure(lastSpec);
    });
  }));

  $('[data-diag-fold]')?.addEventListener('click', () => {
    const box = $('.sch-inset');
    box.classList.toggle('is-folded');
    $('[data-diag-fold]').textContent = box.classList.contains('is-folded') ? '⌃' : '⌄';
    requestAnimationFrame(() => { if (lastSpec) drawDiagramInset(lastSpec.diagSpec); });
  });
}

// ═══════════════════════════════════════════ 主题（深色 / 浅色）
/**
 * 默认深色（本系列统一的"暗室 + 发光仪表"风）。浅色只改**环境**：
 * 页面 DOM（CSS 变量）、图表与原理示意图的墨色、台面 / 网格、曝光与灯光。
 *
 * ⚠ 恒流源与特斯拉计的面板（`ui/panel.js` 画的印刷面 + 数码屏）**故意不跟主题** ——
 *   真实的仪器面板不会因为房间开灯就变成白纸黑字。
 */
function applyTheme(name, { persist = true } = {}) {
  const n = name === 'light' ? 'light' : 'dark';
  applyTokens(n);                       // 就地改写 theme.chart / diagram / scene
  document.documentElement.dataset.theme = n;
  if (persist) saveTheme(n);
  if (bench && bench.applyTheme) bench.applyTheme(n);
  syncThemeBtn(n);
  refresh();                            // 图表 + 原理图 + 读数全部按新墨色重画
}

function syncThemeBtn(name = theme.name) {
  const b = $('[data-toggle-theme]');
  if (!b) return;
  const light = name === 'light';
  b.classList.toggle('is-on', light);
  // 别用 ☾ / ☀ 这类符号：某些系统字体缺字形，小字号下会渲染成一个莫名的细弯
  b.textContent = light ? '浅色主题' : '深色主题';
  b.title = light ? '当前：浅色主题（点击切回深色）' : '当前：深色主题（点击切到浅色）';
}

function bindTheme() {
  const b = $('[data-toggle-theme]');
  if (!b) return;
  b.addEventListener('click', () => {
    const next = theme.name === 'light' ? 'dark' : 'light';
    applyTheme(next);
    setStatus(`已切换到${next === 'light' ? '浅色' : '深色'}主题`);
  });
}

// ═══════════════════════════════════════════ 启动
function boot() {
  syncSliders();
  bindControls();
  bindViews();
  bindTheme();
  // 接线 chip 的初始选中态：state 是唯一真源，界面跟着它走
  $$('[data-wiring]').forEach((b) => b.classList.toggle('is-active', b.dataset.wiring === state.wiring));
  switchExp('bi', { silent: true });
  applyTheme(savedTheme(), { persist: false });   // 上次选的主题（默认深色）

  // 每帧同步：面板纹理有"签字"保护，状态没变时不会重画，所以每帧调用是安全的。
  const tick = () => {
    requestAnimationFrame(tick);
    if (!lastSpec) return;
    bench.update(lastSpec.benchSpec);
  };
  requestAnimationFrame(tick);

  window.addEventListener('resize', () => {
    bench.resize();
    charts.biCurve.refresh();
    charts.bxCurve.refresh();
    charts.fitLine.refresh();
    if (lastSpec) drawDiagramInset(lastSpec.diagSpec);
  });

  setStatus('系统就绪');
}

// ── 弹窗 / URL 参数
function initModal() {
  const modal = $('[data-modal]');
  const open = () => { modal.hidden = false; };
  const close = () => { modal.hidden = true; };
  $('[data-toggle-help]').addEventListener('click', open);
  $('[data-close-modal]').addEventListener('click', close);
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
  const q = new URLSearchParams(location.search);
  if (!q.has('skipintro')) open();
  const e = q.get('exp');
  if (e === 'bi' || e === 'bx') switchExp(e, { silent: true });
}

boot();
initModal();

// ═══════════════════════════════════════════ 调试出口（端到端验证用）
window.__helm = {
  state, rec, snap, bench, charts,
  calc: {
    MU0, N_TURNS, COIL_R, CENTER_FACTOR, I_MAX, X_MIN, X_MAX,
    N_RECORDS_BI, N_RECORDS_BX, BI_STEP, BX_STEP,
    WIRING, WIRING_LABEL,
    coilField, pairField, centerFieldOf, centerSlopeOf, centerXOf, uniformRange,
    displayedB, fmtB, analyzeBI, analyzeBX,
  },
  compute, refresh, switchExp, setI, setX, setWiring, autoMeasure, manualRecord,
  clearRecords, counterOf, applyTheme, theme,
  setView: (n) => { currentView = n; bench.setView(n); },
  get spec() { return lastSpec; },
};
