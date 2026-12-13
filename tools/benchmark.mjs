// node tools/benchmark.mjs
// 只计像素采样、直方图和配色。每次都从 RGBA 开始，不复用上次的聚类结果。
import { readFileSync } from 'node:fs';
import { PALETTES } from '../src/palettes.generated.js';
import { buildCells, buildHistogram, compilePalette, quantize } from '../src/quantize.js';
import { deltaE2000, linearToLab } from '../src/color.js';

const size = 720;
const demo = new Uint8ClampedArray(readFileSync(new URL('../data/demo.raw', import.meta.url)));
const gradient = new Uint8ClampedArray(size * size * 4);
for (let y = 0; y < size; y++) {
  for (let x = 0; x < size; x++) {
    const p = (y * size + x) * 4;
    gradient[p] = x / (size - 1) * 255;
    gradient[p + 1] = y / (size - 1) * 255;
    gradient[p + 2] = 128 + 80 * Math.sin((x + y) / 33);
    gradient[p + 3] = 255;
  }
}

function measure(label, data, grid, id, k, dither = 0) {
  const palette = compilePalette(PALETTES.find(p => p.id === id));
  const options = { data, width: size, height: size, gridW: grid, gridH: grid };
  const times = [];
  let cells, result;
  for (let i = -2; i < 7; i++) {
    const start = performance.now();
    cells = buildCells(options);
    const hist = buildHistogram(cells);
    result = quantize(cells, hist, palette, k, dither);
    if (i >= 0) times.push(performance.now() - start);
  }
  const ms = times.sort((a, b) => a - b)[3];
  // 单格平均色差只用于未开启抖动的情况。抖动的设计目标是邻域的视觉平均。
  let error = 0, count = 0;
  if (!dither) {
    for (let i = 0; i < result.idx.length; i++) {
      const slot = result.idx[i];
      if (slot < 0) continue;
      const p = palette[result.colors[slot]];
      const [l, a, b] = linearToLab(...cells.lin.subarray(i * 3, i * 3 + 3));
      error += deltaE2000(l, a, b, p.L, p.A, p.B);
      count++;
    }
  }
  return { 图像: label, 单边格数: grid, 色卡: id, 色数上限: k, 抖动: dither,
    实际用色: result.counts.filter(n => n > 0).length, 中位数ms: +ms.toFixed(2),
    平均色差: count ? +(error / count).toFixed(3) : '—' };
}

console.table([
  measure('猫咪', demo, 104, 'mard221', 32),
  measure('渐变', gradient, 156, 'mard291', 32),
  measure('渐变', gradient, 156, 'mard291', 291),
  measure('渐变', gradient, 156, 'mard291', 291, 0.4),
]);
