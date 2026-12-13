// 把 data/*.json 转成前端用的 src/palettes.generated.js
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const DATA = path.join(ROOT, 'data');

const DEFS = [
  {
    file: 'mard-221.json',
    id: 'mard221',
    label: 'MARD 221',
    note: '国产融合豆 · 默认',
    default: true,
  },
  {
    file: 'mard-291.json',
    id: 'mard291',
    label: 'MARD 291',
    note: '221 基础 + 70 特殊色',
  },
  {
    file: 'perler-midi.json',
    id: 'perler',
    label: 'Perler',
    note: '美标 5mm',
  },
  {
    file: 'hama-midi.json',
    id: 'hama',
    label: 'Hama Midi',
    note: '欧标 5mm',
  },
  {
    file: 'artkal-s.json',
    id: 'artkal',
    label: 'Artkal S',
    note: '欧标 5mm · 色域最宽',
  },
];

const out = [];
for (const d of DEFS) {
  const raw = JSON.parse(await readFile(path.join(DATA, d.file), 'utf8'));
  const colors = raw.colors.map((c) => {
    const hex = c.hex.toUpperCase();
    return { c: String(c.code), n: c.name || '', h: hex };
  });
  // 按色系前缀分组顺序排一下，保证渲染稳定
  out.push({
    id: d.id,
    label: d.label,
    note: d.note,
    default: !!d.default,
    count: colors.length,
    colors,
  });
  console.log(d.id, colors.length);
}

const banner = `// 自动生成，勿手改。数据来源 craft-color-codes (CC BY 4.0) · tools/gen-palettes.mjs
`;
const body = `${banner}export const PALETTES = ${JSON.stringify(out)};\n`;

await writeFile(path.join(ROOT, 'src/palettes.generated.js'), body, 'utf8');
console.log('wrote src/palettes.generated.js', body.length, 'bytes');
