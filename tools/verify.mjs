// verify.mjs — 交付前的静态自检：
// 1) app.js 里用到的 #id / .class / [data-*] 选择器，模板里是否真的存在；
// 2) dist/index.html 是否已完成占位符替换，脚本能否通过语法解析；
// 3) 内置色卡数据是否完整（数量、唯一性、色值格式）。
//
// 运行：node tools/verify.mjs（需先 node build.mjs）

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PALETTES } from '../src/palettes.generated.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const problems = [];
const notes = [];
const fail = (msg) => problems.push(msg);

function collect(html, into) {
  for (const m of html.matchAll(/\bid="([^"]+)"/g)) into.ids.add(m[1]);
  for (const m of html.matchAll(/\bclass="([^"]*)"/g)) {
    for (const c of m[1].split(/\s+/)) if (c) into.classes.add(c);
  }
  // data-* 既可能是 "data-x="…""，也可能是布尔属性 "data-x "
  for (const m of html.matchAll(/\bdata-[a-z-]+\b/g)) into.attrs.add(m[0]);
}

// JS 里运行时创建的元素：el.id = 'toast'
function collectDynamicIds(js, into) {
  for (const m of js.matchAll(/\.id\s*=\s*'([^']+)'/g)) into.ids.add(m[1]);
}

async function main() {
  const tpl = await readFile(path.join(ROOT, 'src/index.html'), 'utf8');
  const app = await readFile(path.join(ROOT, 'src/app.js'), 'utf8');

  // ---------- 1. 选择器对得上模板 ----------
  const known = { ids: new Set(), classes: new Set(), attrs: new Set() };
  collect(tpl, known);
  collect(app, known); // JS 里动态 innerHTML 生成的 id/class 也算数
  collectDynamicIds(app, known);
  notes.push(`模板元素：${known.ids.size} 个 id / ${known.classes.size} 个 class / ${known.attrs.size} 个 data 属性`);

  const selectors = new Set();
  for (const m of app.matchAll(/\$\(\s*'([^']+)'\s*\)/g)) selectors.add(m[1]);
  for (const m of app.matchAll(/\$\$\(\s*'([^']+)'\s*\)/g)) selectors.add(m[1]);

  let checked = 0;
  for (const sel of selectors) {
    // 只校验选择器第一个简单项（如 "#k-chips button" 查 #k-chips）
    const first = sel.trim().split(/\s+/)[0];
    if (first.startsWith('#')) {
      checked++;
      if (!known.ids.has(first.slice(1))) fail(`选择器 ${sel} → 找不到 id="${first.slice(1)}"`);
    } else if (first.startsWith('.')) {
      checked++;
      if (!known.classes.has(first.slice(1))) fail(`选择器 ${sel} → 找不到 class="${first.slice(1)}"`);
    } else if (first.startsWith('[')) {
      checked++;
      const m = /^\[([a-z-]+)/.exec(first);
      if (m && !known.attrs.has(m[1])) fail(`选择器 ${sel} → 找不到属性 ${m[1]}`);
    }
  }
  notes.push(`app.js 选择器：${selectors.size} 个，校验 ${checked} 个`);

  // ---------- 2. 样式表：hidden 属性必须压得住显式 display ----------
  const css = await readFile(path.join(ROOT, 'src/style.css'), 'utf8');
  if (!/\[hidden\][^{]*\{[^}]*display\s*:\s*none\s*!important/.test(css)) {
    fail('style.css 缺少全局 [hidden]{display:none !important}：.busy / .empty-state / .edit-hint 等规则写死了 display，会覆盖 hidden 属性（表现为「正在计算」遮罩一直显示）');
  } else {
    notes.push('style.css [hidden] 兜底规则存在');
  }

  // ---------- 3. dist 产物 ----------
  let dist = '';
  try {
    dist = await readFile(path.join(ROOT, 'dist/index.html'), 'utf8');
  } catch {
    fail('dist/index.html 不存在，先运行 node build.mjs');
  }
  if (dist) {
    if (dist.includes('/*__STYLE__*/')) fail('dist 里 style 占位符没替换');
    if (dist.includes('/*__SCRIPT__*/')) fail('dist 里 script 占位符没替换');
    const logo = 'data:image/svg+xml;base64,' + await readFile(path.join(ROOT, 'docs/logo.svg'), 'base64');
    const headerLogo = dist.match(/<img\b[^>]*class="logo"[^>]*>/)?.[0];
    const tabIcon = dist.match(/<link\b[^>]*rel="icon"[^>]*>/)?.[0];
    if (!headerLogo?.includes(`src="${logo}"`)) fail('顶栏未内联 README 图标');
    if (!tabIcon?.includes(`href="${logo}"`)) fail('浏览器标签页未内联 README 图标');
    if (/^\s*import\s/m.test(dist)) fail('dist 里仍有 ES import 语句');
    if (!/data:image\/png;base64,[A-Za-z0-9+/=]{1000,}/.test(dist)) fail('dist 里没有内联示例图');
    const sm = /<script>([\s\S]*?)<\/script>/.exec(dist);
    if (!sm) fail('dist 里找不到 <script> 块');
    else {
      try {
        // 只解析不执行；能编译通过说明没有语法错误
        // eslint-disable-next-line no-new-func
        new Function(sm[1]);
        notes.push(`dist 脚本语法 OK（${(sm[1].length / 1024).toFixed(0)} KB）`);
      } catch (e) {
        fail(`dist 脚本语法错误：${e.message}`);
      }
    }
    notes.push(`dist/index.html ${(dist.length / 1024).toFixed(0)} KB`);
  }

  // ---------- 3. 色卡数据 ----------
  if (!PALETTES.length) fail('PALETTES 为空');
  const byId = new Map();
  const dupHex = [];
  for (const p of PALETTES) {
    if (!p.id) fail(`色卡缺 id：${JSON.stringify(p.label)}`);
    if (p.colors.length !== p.count) fail(`色卡 ${p.id} 标称 ${p.count} 色，实际 ${p.colors.length}`);
    const codes = new Set();
    const hexes = new Set();
    for (const c of p.colors) {
      if (!/^#[0-9A-Fa-f]{6}$/.test(c.h)) fail(`色卡 ${p.id} 色值格式不对：${c.c} ${c.h}`);
      if (codes.has(c.c)) fail(`色卡 ${p.id} 色号重复：${c.c}`);
      // 同色值不同色号在现实色卡里存在（半透明/珠光系列），只提示不报错
      if (hexes.has(c.h.toLowerCase())) dupHex.push(`${p.id}:${c.c}=${c.h}`);
      codes.add(c.c);
      hexes.add(c.h.toLowerCase());
    }
    byId.set(p.id, p);
  }
  if (dupHex.length) notes.push(`注意：${dupHex.length} 个色值是不同色号共用（不影响使用）：${dupHex.slice(0, 6).join('、')}${dupHex.length > 6 ? ' …' : ''}`);
  const def = PALETTES.filter((p) => p.default);
  if (def.length !== 1) fail(`默认色卡应恰好 1 个，实际 ${def.length}`);
  const mard = byId.get('mard221');
  if (!mard) fail('缺少 mard221 色卡');
  else if (mard.count !== 221) fail(`mard221 数量应为 221，实际 ${mard.count}`);
  notes.push(`默认色卡：${def[0] ? def[0].id + '（' + def[0].label + '）' : '无'}`);
  notes.push(`色卡：${PALETTES.map((p) => `${p.id}(${p.count})`).join(' / ')}`);

  // ---------- 汇总 ----------
  for (const n of notes) console.log('  · ' + n);
  if (problems.length) {
    console.log(`\n✗ 自检失败 ${problems.length} 项：`);
    for (const p of problems) console.log('   - ' + p);
    process.exit(1);
  }
  console.log('\n✓ 自检全部通过');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
