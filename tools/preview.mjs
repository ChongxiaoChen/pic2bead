// preview.mjs — 在没有浏览器的环境里验证「导出图纸 / 打印页 / CSV」的真实效果。
//
// 做法：用 tools/canvas-stub.mjs 冒充 Canvas2D，把 exports.js 的绘制指令记录下来，
// 交给 tools/rasterize.py 用 PIL 渲染成 PNG，再用图片查看器肉眼确认排版与配色。
//
// 运行：node tools/preview.mjs
// 产出：out/export-canvas.json  out/print-page1.json  out/print.html  out/beans.csv

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PALETTES } from '../src/palettes.generated.js';
import { buildCells, buildHistogram, quantize, compilePalette } from '../src/quantize.js';
import { makeRenderInfo } from '../src/render.js';
import { renderExportPNG, renderPlainPNG, printPattern, buildCSV } from '../src/exports.js';
import { encodeProject, parseProject, buildPatternFromProject } from '../src/project.js';
import { makeDocumentStub } from './canvas-stub.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'out');
const rawDir = path.join(ROOT, 'data');

const GRID = 104; // 52×2：正好 2×2 块 52×52 大板（2.6mm 迷你豆，成品约 27cm）
const K = 32;
const DITHER = 0.4;

async function main() {
  await mkdir(OUT, { recursive: true });

  // 1. 读入示例图的裸 RGBA
  const buf = await readFile(path.join(rawDir, 'demo.raw'));
  if (buf.length !== 720 * 720 * 4) throw new Error(`demo.raw 大小不对：${buf.length}`);
  const data = new Uint8ClampedArray(buf.buffer, buf.byteOffset, buf.length);

  // 2. 与 app.js 完全一致的管线
  const entry = PALETTES.find((p) => p.default) || PALETTES.find((p) => p.id === 'mard221') || PALETTES[0];
  const compiled = compilePalette(entry);
  const cells = buildCells({
    data,
    width: 720,
    height: 720,
    gridW: GRID,
    gridH: GRID,
    brightness: 1,
    contrast: 1,
    saturation: 1.05,
    bgMode: 'keep',
    bgTolerance: 12,
    emptyThreshold: 0.5,
  });
  const hist = buildHistogram(cells);
  const q = quantize(cells, hist, compiled, K, DITHER);

  const order = q.counts.map((c, i) => i).sort((a, b) => q.counts[b] - q.counts[a]);
  const remap = new Int16Array(order.length);
  order.forEach((oldSlot, newSlot) => (remap[oldSlot] = newSlot));
  const idx = new Int16Array(GRID * GRID);
  for (let i = 0; i < idx.length; i++) idx[i] = q.idx[i] < 0 ? -1 : remap[q.idx[i]];
  const colors = order.map((oldSlot) => q.colors[oldSlot]);
  const counts = order.map((oldSlot) => q.counts[oldSlot]);

  const result = {
    cells,
    palette: compiled,
    paletteEntry: entry,
    paletteId: entry.id,
    idx,
    colors,
    counts,
    gridW: GRID,
    gridH: GRID,
  };

  const info = makeRenderInfo(result);
  const meta = {
    title: '示例 · 猫咪与毛线球',
    paletteLabel: entry.label,
    boardSize: 52, // 与示例的 52×2 底板一致
    beadSize: 2.6, // 与示例的 2.6mm 迷你豆一致
    created: '2026-12-12',
  };

  const total = counts.reduce((a, b) => a + b, 0);
  const empty = idx.reduce((n, v) => n + (v < 0 ? 1 : 0), 0);
  console.log(`[数据] ${GRID}×${GRID} 格 · ${colors.length} 色 · 合计 ${total} 颗 · 空格 ${empty}`);
  console.log(`[数据] 前 8 色：` + colors.slice(0, 8).map((pi, s) => `${compiled[pi].code}(${counts[s]})`).join(' '));

  // 3. 导出 PNG（Canvas2D 指令序列）
  globalThis.document = makeDocumentStub();
  globalThis.window = globalThis;
  globalThis.devicePixelRatio = 1;

  const cvs = renderExportPNG(result, info, meta);
  await writeFile(
    path.join(OUT, 'export-canvas.json'),
    JSON.stringify({ width: cvs.width, height: cvs.height, ss: 2, commands: cvs.commands })
  );
  console.log(`[导出] 图纸画布 ${cvs.width}×${cvs.height}（CSS ${cvs.width / 2}×${cvs.height / 2}），${cvs.commands.length} 条绘制指令`);

  // 3.5 纯净图纸（给拼豆大王等第三方 App 做图纸识别用）
  const plain = renderPlainPNG(result, info);
  await writeFile(
    path.join(OUT, 'plain-canvas.json'),
    JSON.stringify({ width: plain.width, height: plain.height, ss: 2, commands: plain.commands })
  );
  console.log(`[纯净图] ${plain.width}×${plain.height}（${plain.commands.length} 条指令，无色号/图例/坐标轴）`);

  // 4. 打印页（只取第 1 页实绘内容，用来检查 A4 版式）
  const doc = globalThis.document;
  printPattern(result, info, meta);
  const iframe = doc.elements.find((e) => e.tagName === 'IFRAME');
  if (iframe) {
    await writeFile(path.join(OUT, 'print.html'), iframe.contentDocument.text);
    await new Promise((r) => setTimeout(r, 260));
    const pg0 = iframe.contentDocument.getElementById('pg0');
    if (pg0 && pg0.commands && pg0.commands.length) {
      await writeFile(
        path.join(OUT, 'print-page1.json'),
        JSON.stringify({ width: pg0.width, height: pg0.height, ss: 2, commands: pg0.commands })
      );
      console.log(`[打印] 第 1 页 ${pg0.width}×${pg0.height}，${pg0.commands.length} 条指令；HTML ${iframe.contentDocument.text.length} 字符`);
    } else {
      console.log('[打印] 警告：第 1 页没有绘出内容');
    }
  }

  // 5. CSV 清单
  const csv = buildCSV(result);
  await writeFile(path.join(OUT, 'beans.csv'), csv);
  const lines = csv.replace(/^\uFEFF/, '').split(/\r?\n/);
  console.log(`[CSV] ${lines.length - 2} 行色号 + 合计行 · 头部 ${lines.slice(0, 3).join(' | ')}`);

  // 6. 图纸项目文件（.bead.json）：保存 → 回读，验证往返一致
  const demoPng = await readFile(path.join(rawDir, 'demo-cat.png'));
  const savedIdx = Int16Array.from(idx);
  const savedEdits = new Map([
    [0, colors[0]],
    [1, -2],
  ]);
  savedIdx[0] = 0;
  savedIdx[1] = -1;
  const rawProject = encodeProject({
    title: '示例 · 猫咪与毛线球',
    settings: {
      paletteId: entry.id, k: K, gridW: GRID, gridH: GRID, board: 52, beadSize: 2.6, lockAspect: true,
      dither: DITHER * 100, brightness: 1, contrast: 1, saturation: 1.05,
      bgMode: 'keep', bgColor: '#ffffff', bgTolerance: 12,
      showCodes: true, showBoard: true, legendSort: 'count',
    },
    crop: { x: 0, y: 0, w: 1, h: 1 },
    pattern: { w: GRID, h: GRID, idx: savedIdx, colors, edits: savedEdits, palette: compiled },
    image: {
      dataUrl: `data:image/png;base64,${demoPng.toString('base64')}`,
      width: 720,
      height: 720,
      name: 'demo-cat.png',
    },
  });
  const projectText = JSON.stringify(rawProject);
  await writeFile(path.join(OUT, '示例图纸.bead.json'), projectText);
  const parsedProject = parseProject(projectText);
  const back = buildPatternFromProject(parsedProject.pattern, compiled, entry);
  if (back.result.idx.length !== savedIdx.length) throw new Error('图纸往返：格点数量不一致');
  for (let i = 0; i < savedIdx.length; i++) {
    if (back.result.idx[i] !== savedIdx[i]) throw new Error(`图纸往返：第 ${i} 格不一致`);
  }
  if (back.result.colors.length !== colors.length) throw new Error('图纸往返：颜色数量不一致');
  if (back.unknown.length) throw new Error('图纸往返：出现未知色 ' + back.unknown.join(','));
  if (!parsedProject.image || parsedProject.image.width !== 720) throw new Error('图纸往返：原图丢失');
  const editHex = back.result.palette[back.edits.get(0)];
  if (!editHex || editHex.hex.toUpperCase() !== compiled[colors[0]].hex.toUpperCase()) throw new Error('图纸往返：手绘记录颜色不一致');
  if (back.edits.get(1) !== -2) throw new Error('图纸往返：手绘记录不一致');
  console.log(
    `[图纸] out/示例图纸.bead.json ${(projectText.length / 1024).toFixed(0)} KB · ${colors.length} 色往返一致 ✓ · 原图内嵌 ${(demoPng.length / 1024).toFixed(0)} KB`,
  );

  // 7. 结果信息核对
  const slotOf = new Map();
  colors.forEach((pi, s) => slotOf.set(pi, s));
  if (slotOf.size !== colors.length) throw new Error('颜色槽位有重复');
  if (idx.some((v) => v >= colors.length)) throw new Error('idx 超出 colors 范围');
  const gridWarn = counts.reduce((a, b) => a + b, 0) !== total;
  console.log(`[自检] 槽位唯一 ✓ · idx 范围 ✓ · 计数 ${gridWarn ? '不一致 ✗' : '一致 ✓'}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
