#!/usr/bin/env node
/**
 * 生成「离线双击版」
 * ────────────────────────────────────────────────────────────────
 * 为什么需要它：
 *   本项目用 ES 模块（<script type="module"> + import）开发。浏览器出于安全
 *   考虑**禁止从 file:// 加载 ES 模块**（origin 为 null，被 CORS 拦截），所以
 *   直接双击 index.html 只会看到页面框架、三维场景和交互全是死的。
 *
 *   本脚本把 ES 模块就地转换成**经典脚本**（classic script），经典脚本不受该
 *   限制，于是双击即可运行。
 *
 * 转换规则（纯文本变换，不改变任何业务逻辑）：
 *   1. three.module.js 末尾唯一的 `export { … }` → 包进 IIFE 后 `window.THREE = { … }`
 *   2. OrbitControls.js 的 `import { … } from 'three'` → `const { … } = window.THREE;`
 *   3. 业务模块：`import` → 从模块注册表解构；`export` → 收集进 IIFE 的 return
 *      每个模块各自包一层 IIFE，因此模块间**同名变量不会冲突**
 *      （例如 chart.js 与 ellipse.js 都定义了顶层 `C`）
 *
 * 用法：node build-offline.mjs           # 在项目目录内直接运行
 *       node build-offline.mjs <项目目录>
 * 产物：offline.html（自包含单文件，双击即用，可随意改名/搬走）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PROJ = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.dirname(fileURLToPath(import.meta.url));

const THREE_BUILD = path.join(PROJ, 'vendor/three/build/three.module.js');
const ORBIT = path.join(PROJ, 'vendor/three/examples/jsm/controls/OrbitControls.js');
const ENTRY = path.join(PROJ, 'src/main.js');
const INDEX = path.join(PROJ, 'index.html');
const OUT = path.join(PROJ, 'offline.html');

/** 模块路径 → 注册表变量名：src/core/physics.js → __m_core_physics */
function regNameFor(absFile) {
  const rel = path.relative(path.join(PROJ, 'src'), absFile).replace(/\\/g, '/');
  return '__m_' + rel.replace(/\.js$/, '').replace(/[^A-Za-z0-9]/g, '_');
}

/** 解析 import 说明符 → 注册表变量名 */
function targetFor(spec, fromFile) {
  if (spec === 'three') return '__THREE__';
  if (spec === 'three/addons/controls/OrbitControls.js') return '__ORBIT__';
  if (spec.startsWith('.')) return regNameFor(path.resolve(path.dirname(fromFile), spec));
  throw new Error('遇到未知的 import 说明符: ' + spec);
}

/** 从入口出发做后序遍历，得到依赖优先的模块顺序 */
function collectModules(entry) {
  const seen = new Set();
  const order = [];
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const code = fs.readFileSync(file, 'utf8');
    const re = /^import\s+[\s\S]*?\s+from\s+['"]([^'"]+)['"];?[ \t]*$/gm;
    let m;
    while ((m = re.exec(code))) {
      if (m[1].startsWith('.')) visit(path.resolve(path.dirname(file), m[1]));
    }
    order.push(file);
  };
  visit(entry);
  return order;
}

/** 把一个业务模块转成「经典脚本 + 独立作用域」 */
function transformModule(file) {
  let code = fs.readFileSync(file, 'utf8');
  const reg = regNameFor(file);
  const exported = [];

  // ── import → 解构
  code = code.replace(
    /^import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"];?[ \t]*$/gm,
    (_m, clause, spec) => {
      const target = targetFor(spec, file);
      const c = clause.trim();
      if (c.startsWith('*')) {
        const ns = c.replace(/^\*\s*as\s*/, '').trim();
        return `const ${ns} = ${target};`;
      }
      return `const { ${c.replace(/^\{|\}$/g, '').trim()} } = ${target};`;
    },
  );

  // ── export const/let/var/function/class NAME → 去掉 export 关键字
  code = code.replace(
    /^export\s+(async\s+function|function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/gm,
    (_m, kw, name) => {
      exported.push([name, name]);
      return `${kw} ${name}`;
    },
  );

  // ── export { A, B as C }; → 收集后删除
  code = code.replace(/^export\s*\{([\s\S]*?)\}\s*;?[ \t]*$/gm, (_m, list) => {
    for (const part of list.split(',')) {
      const t = part.trim();
      if (!t) continue;
      const alias = t.match(/^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/);
      if (alias) exported.push([alias[1], alias[2]]);
      else exported.push([t, t]);
    }
    return '';
  });

  if (/\bexport\b/.test(code.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ''))) {
    throw new Error(`${path.basename(file)} 中仍有未处理的 export，请检查`);
  }

  const ret = exported.length
    ? `\nreturn { ${exported.map(([l, e]) => `${e}: ${l}`).join(', ')} };`
    : '';
  return `// ────────── ${path.relative(PROJ, file).replace(/\\/g, '/')} ──────────\n`
    + `var ${reg} = (function () {\n'use strict';\n${code}${ret}\n})();`;
}

/** three.module.js → window.THREE */
function buildThree() {
  let code = fs.readFileSync(THREE_BUILD, 'utf8');
  const m = code.match(/^export\s*\{([\s\S]*?)\}\s*;?[ \t]*$/m);
  if (!m) throw new Error('three.module.js 中没找到 export 语句');
  const names = m[1].split(',').map((s) => s.trim()).filter(Boolean);
  const aliased = names.filter((n) => /\s+as\s+/.test(n));
  if (aliased.length) throw new Error('three 存在别名导出，需要额外处理: ' + aliased.join(', '));
  code = code.replace(m[0], '');
  return `// ────────── vendor/three/build/three.module.js（ES 模块 → 经典脚本）──────────\n`
    + `(function () {\n'use strict';\n${code}\n`
    + `window.THREE = { ${names.join(', ')} };\n})();`;
}

/** OrbitControls.js → window.THREE.OrbitControls */
function buildOrbit() {
  let code = fs.readFileSync(ORBIT, 'utf8');
  const before = code;
  code = code.replace(
    /^import\s+([\s\S]*?)\s+from\s+['"]three['"];?[ \t]*$/m,
    (_m, clause) => `const { ${clause.replace(/^\{|\}$/g, '').trim()} } = window.THREE;`,
  );
  if (code === before) throw new Error('OrbitControls 的 import 未匹配到');
  code = code.replace(
    /^export\s*\{\s*OrbitControls\s*\}\s*;?[ \t]*$/m,
    'window.THREE.OrbitControls = OrbitControls;',
  );
  return `// ────────── vendor/three/examples/jsm/controls/OrbitControls.js ──────────\n`
    + `(function () {\n'use strict';\n${code}\n})();`;
}

// ══════════════════════════════ 组装
const modules = collectModules(ENTRY);
// ★ 纯 2D 项目没有 vendor/three：存在才内联，不存在就跳过
const hasThree = fs.existsSync(THREE_BUILD) && fs.existsSync(ORBIT);
const bundle = [
  '/* 本文件由 build-offline.mjs 自动生成，请勿手工修改。',
  '   要改代码请改 src/ 下的 ES 模块，然后重新运行 node build-offline.mjs */',
  ...(hasThree ? [buildThree(), 'var __THREE__ = window.THREE;', buildOrbit(), 'var __ORBIT__ = window.THREE;'] : []),
  ...modules.map(transformModule),
].join('\n\n');

// ── 自检：编译一次（不执行），语法有问题当场暴露，避免把坏产物发出去
try {
  // eslint-disable-next-line no-new-func
  new Function(bundle);
} catch (e) {
  throw new Error('生成的脚本存在语法错误，已中止：' + e.message);
}

let html = fs.readFileSync(INDEX, 'utf8');
const beforeHtml = html;
html = html.replace(/<script type="importmap">[\s\S]*?<\/script>\s*/, '');
// ⚠️ 必须用「函数式替换」：替换串若含 '$&' "$\`" "$'" 等会被当特殊模式展开。
//    three.js 源码里就有 `+ '$'`，用字符串替换会把 `</body></html>` 塞进字符串字面量里。
html = html.replace(
  /<script type="module" src="\.\/src\/main\.js"><\/script>/,
  () => '<script>\n' + bundle.replace(/<\/script/gi, '<\\/script') + '\n</script>',
);
if (html === beforeHtml) throw new Error('index.html 中的脚本标签未匹配到，未做替换');

// ── 把外链样式表就地内联
//   ★ 少了这一步，offline.html 只是「JS 自包含」：单独拷到别的目录后，
//     ./src/ui/style.css 会 404 → 页面完全没有样式（面板散架、画布尺寸错乱），
//     看起来就像「根本没运行」。内联后才是真正的单文件。
html = html.replace(/<link\b[^>]*\brel=["']stylesheet["'][^>]*>/gi, (tag) => {
  const m = tag.match(/\bhref=["']([^"']+)["']/i);
  if (!m) return tag;
  if (/^(?:https?:)?\/\//i.test(m[1]) || m[1].startsWith('data:')) return tag;
  const cssFile = path.resolve(PROJ, m[1]);
  if (!fs.existsSync(cssFile)) throw new Error('样式表找不到：' + m[1]);
  const css = fs.readFileSync(cssFile, 'utf8').replace(/<\/style/gi, '<\\/style');
  return '<style>\n' + css + '\n</style>';
});
if (/rel=["']stylesheet["']/i.test(html)) {
  throw new Error('仍有未内联的样式表，离线版搬走会丢样式');
}

html = html.replace(/^<!DOCTYPE html>/i, () =>
  '<!DOCTYPE html>\n<!-- 离线双击版：由 build-offline.mjs 从 index.html 生成，'
  + '已把 three.js 与全部源码转成经典脚本内联，可直接双击打开（无需服务器）。 -->');

fs.writeFileSync(OUT, html, 'utf8');

const kb = (n) => (n / 1024).toFixed(0) + ' KB';
console.log('✅ 已生成 ' + path.relative(process.cwd(), OUT));
console.log('   模块顺序: ' + modules.map((f) => path.relative(PROJ, f).replace(/\\/g, '/')).join(' → '));
console.log('   体积: ' + kb(Buffer.byteLength(html)));
