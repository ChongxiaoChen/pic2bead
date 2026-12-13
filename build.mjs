// build.mjs — 把 src/ 下的模块拼成一个可以直接双击打开的单文件 index.html
// 用法: node build.mjs  或者  node build.mjs --open
//
// 原理：所有前端模块都是普通 ESM（只有单行 import/export），按依赖顺序拼接、
// 去掉 import 行与 export 前缀，再内联 style.css、示例图 base64，产出 dist/index.html。
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const SRC = join(ROOT, 'src');
const DIST = join(ROOT, 'dist');

// 拼接顺序 = 依赖顺序（被依赖的放前面）
const MODULES = [
  'color.js',
  'palettes.generated.js',
  'demo-image.js',
  'quantize.js',
  'render.js',
  'exports.js',
  'project.js',
  'app.js',
];

const IMPORT_LINE = /^import\s+.*?;?\s*$/;
const EXPORT_LIST = /^export\s*\{[^}]*\}\s*;?\s*$/;

function stripModule(name, code) {
  const lines = code.split(/\r?\n/);
  const out = [];
  let removed = 0;
  for (const line of lines) {
    const t = line.trim();
    if (IMPORT_LINE.test(t) || EXPORT_LIST.test(t)) {
      removed++;
      continue;
    }
    if (line.startsWith('export ')) {
      out.push('/*build*/' + line.slice('export '.length));
      continue;
    }
    out.push(line);
  }
  if (/^\s*import\s/m.test(out.join('\n'))) throw new Error(`${name}: 残留 import 语句`);
  return { code: out.join('\n'), removed };
}

function banner(version) {
  return `/*!
 * 拼豆图纸生成器 · 单文件版 ${version}
 * 由 build.mjs 生成于 ${new Date().toLocaleString('zh-CN', { hour12: false })}
 * 纯前端运行，无任何外部依赖；色卡：MARD 221 / MARD 291 / Perler MIDI / Hama MIDI / Artkal S
 */`;
}

async function inlineDemo() {
  const png = join(ROOT, 'data', 'demo-cat.png');
  if (!existsSync(png)) return { value: '', note: '未找到 data/demo-cat.png，示例按钮将退回文件路径' };
  const buf = await readFile(png);
  const uri = `data:image/png;base64,${buf.toString('base64')}`;
  return { value: uri, note: `示例图已内联 ${(buf.length / 1024).toFixed(0)} KB（base64 后 ${(uri.length / 1024).toFixed(0)} KB）` };
}

async function main() {
  const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
  const version = pkg.version || '1.0.0';

  const parts = [];
  let totalRemoved = 0;
  for (const name of MODULES) {
    const raw = await readFile(join(SRC, name), 'utf8');
    const { code, removed } = stripModule(name, raw);
    totalRemoved += removed;
    parts.push(`// ===== src/${name} =====\n${code.trimEnd()}`);
  }

  let bundle = parts.join('\n\n');
  if (/^\s*(import|export)\s/m.test(bundle)) {
    const bad = bundle.split('\n').findIndex((l) => /^\s*(import|export)\s/.test(l));
    throw new Error(`打包结果残留模块语法，第一处位于第 ${bad + 1} 行`);
  }

  // 示例图
  const demo = await inlineDemo();
  if (demo.value) {
    const marker = /const DEMO_IMAGE = '';/;
    if (!marker.test(bundle)) throw new Error("demo-image.js 中未找到 `const DEMO_IMAGE = '';` 占位");
    bundle = bundle.replace(marker, `const DEMO_IMAGE = '${demo.value}';`);
  }

  // 在线和离线版都随附项目许可与第三方色卡声明。
  const licenses = await Promise.all(['LICENSE', 'THIRD_PARTY_NOTICES.md'].map(
    name => readFile(join(ROOT, name), 'utf8')
  ));
  const notices = licenses.join('\n\n');
  bundle = '/*!\n' + notices.replaceAll('*/', '* /').replace(/<\/script/gi, '< /script') + '\n*/\n' + bundle;

  const template = await readFile(join(SRC, 'index.html'), 'utf8');
  const css = await readFile(join(SRC, 'style.css'), 'utf8');
  // 顶栏和标签页共用 README 的图标，单文件版离线也能显示。
  const logo = await readFile(join(ROOT, 'docs', 'logo.svg'), 'base64');

  const styleMarker = '/*__STYLE__*/';
  const scriptMarker = '/*__SCRIPT__*/';
  if (!template.includes(styleMarker)) throw new Error('index.html 缺少 `/*__STYLE__*/` 占位符');
  if (!template.includes(scriptMarker)) throw new Error('index.html 缺少 `/*__SCRIPT__*/` 占位符');

  let html = template
    .replaceAll('../docs/logo.svg', `data:image/svg+xml;base64,${logo}`)
    .replace(styleMarker, () => css.trimEnd())
    .replace(scriptMarker, () => `"use strict";\n${banner(version)}\n\n${bundle}\n`);

  html = html.replace('<head>', `<head>\n<!-- ${banner(version).replace(/\s+/g, ' ')} -->`);

  await mkdir(DIST, { recursive: true });
  const outFile = join(DIST, 'index.html');
  await writeFile(outFile, html, 'utf8');

  // 本地还在使用旧文件名时同步更新，避免双击打开过期的单文件版。
  const localCopy = join(DIST, 'pindou.html');
  if (existsSync(localCopy)) {
    const previous = await readFile(localCopy, 'utf8');
    if (previous.includes('由 build.mjs 生成于')) await writeFile(localCopy, html, 'utf8');
  }

  const kb = (html.length / 1024).toFixed(0);
  console.log(`✓ 打包完成 dist/index.html  ${kb} KB`);
  console.log(`  · 模块 ${MODULES.length} 个，剥离 import/export 语句 ${totalRemoved} 行`);
  console.log(`  · ${demo.note}`);
  console.log(`  · 打开：file:///${outFile.replace(/\\/g, '/').replace(/^\//, '')}`);

  if (process.argv.includes('--open')) {
    const { spawn } = await import('node:child_process');
    spawn('cmd', ['/c', 'start', '', outFile], { detached: true, stdio: 'ignore' }).unref();
  }
}

main().catch((err) => {
  console.error('✗ 打包失败：', err.message);
  process.exit(1);
});
