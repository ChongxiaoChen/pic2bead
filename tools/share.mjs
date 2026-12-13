// 打包「可分享」产物：单文件 HTML + 分享包 zip（零依赖）
// 用法：node tools/share.mjs
// 产物：
//   dist/index.html                   —— 唯一交付物（零依赖单文件）
//   out/拼豆图纸生成器.html           —— 便于直接发送的单文件副本
//   out/拼豆图纸生成器-分享包.zip     —— html + 示例图纸 + 使用说明
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);

function run(cmd, args) {
  const r = spawnSync(cmd, args, { stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`${cmd} 失败（退出码 ${r.status}）`);
}

const shareDir = 'out/分享包';
const singleHtml = 'out/拼豆图纸生成器.html';
const shareHtml = `${shareDir}/拼豆图纸生成器.html`;
const zipPath = 'out/拼豆图纸生成器-分享包.zip';
const sample = 'out/示例图纸.bead.json';
const readme = `${shareDir}/使用说明.txt`;

console.log('1/3 打包单文件…');
run(process.execPath, ['build.mjs']);

console.log('2/3 整理分享包目录…');
mkdirSync(shareDir, { recursive: true });
copyFileSync('dist/index.html', shareHtml);
copyFileSync('dist/index.html', singleHtml);
if (!existsSync(sample)) run(process.execPath, ['tools/preview.mjs']);
copyFileSync(sample, `${shareDir}/示例图纸.bead.json`);
if (!existsSync(readme)) copyFileSync('tools/使用说明.txt', readme);
console.log(`  · ${shareHtml}（${statSync(shareHtml).size} 字节）`);

console.log('3/3 压缩 zip…');
// 在同一目录生成临时包，压缩成功后再替换旧包。压缩失败时原包仍可用。
const nextZip = `out/分享包-${process.pid}-${Date.now()}.zip`;
// Node 没有内置 zip，借用 Windows 自带的 Compress-Archive（只读本地文件，不需要联网）
const ps = spawnSync(
  'powershell.exe',
  [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    `$ErrorActionPreference = 'Stop'; Compress-Archive -LiteralPath '${shareHtml}', '${shareDir}/示例图纸.bead.json', '${readme}' -DestinationPath '${nextZip}' -CompressionLevel Optimal`,
  ],
  { stdio: 'inherit', windowsHide: true },
);
if (ps.status !== 0 || !existsSync(nextZip) || !statSync(nextZip).size) {
  throw new Error('压缩失败，未替换原有分享包。请检查 Windows 的 Compress-Archive。');
}
renameSync(nextZip, zipPath);

console.log(`✓ 完成：${zipPath}（${statSync(zipPath).size} 字节）`);
console.log('  单文件版本：dist/index.html 或 out/拼豆图纸生成器.html');
console.log('  把 out/拼豆图纸生成器-分享包.zip 或 dist/index.html 发给别人即可（浏览器双击打开）。');
