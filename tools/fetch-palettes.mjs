// 下载开源色卡数据（craft-color-codes, CC BY 4.0 / MIT）
// 用法: node tools/fetch-palettes.mjs
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const BASE = 'https://raw.githubusercontent.com/makebead/craft-color-codes/main/data/json/';
const OUT = path.resolve(import.meta.dirname, '../data');

const WANT = [
  'mard-221.json',
  'mard-291.json',
  'perler-midi.json',
  'hama-midi.json',
  'artkal-s.json',
];

await mkdir(OUT, { recursive: true });

for (const f of WANT) {
  const res = await fetch(BASE + f);
  if (!res.ok) { console.log('SKIP', f, res.status); continue; }
  const text = await res.text();
  await writeFile(path.join(OUT, f), text, 'utf8');
  const j = JSON.parse(text);
  console.log('OK  ', f, 'count=' + j.count, 'colors=' + j.colors.length);
}
