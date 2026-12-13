// view.test.mjs — 用 Canvas 替身跑屏幕视图（PatternView）的完整路径：
// 构造 → 缩放适配 → 逐格绘制 → 悬停 → 坐标换算 → 清空。
// 目的：在没有浏览器的环境里，验证 render.js 里屏幕端交互代码真的能跑通、不缺 API。
//
// 运行：node test/view.test.mjs

import { PALETTES } from '../src/palettes.generated.js';
import { buildCells, buildHistogram, quantize, compilePalette } from '../src/quantize.js';
import { makeRenderInfo, PatternView } from '../src/render.js';
import { StubCanvas } from '../tools/canvas-stub.mjs';

// ---------- 浏览器环境替身 ----------
globalThis.ResizeObserver = class {
  constructor(cb) { this.cb = cb; }
  observe() {}
  disconnect() {}
};
globalThis.window = { devicePixelRatio: 2, addEventListener() {} };
globalThis.requestAnimationFrame = (fn) => { fn(); return 0; };

let passed = 0;
const fails = [];
function ok(cond, msg) {
  if (cond) passed++;
  else fails.push(msg);
}
function eq(a, b, msg) {
  ok(a === b, `${msg}（期望 ${b}，实际 ${a}）`);
}

// ---------- 造一个真实的图纸结果 ----------
function makeResult(w, h) {
  // 48×48 合成渐变图（不用磁盘上的示例图，测试保持自包含）
  const W = 48, H = 48;
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      data[i] = Math.round(20 + (x / (W - 1)) * 220);
      data[i + 1] = Math.round(30 + (y / (H - 1)) * 200);
      data[i + 2] = Math.round(180 - ((x + y) / (W + H - 2)) * 160);
      data[i + 3] = 255;
    }
  }
  const cells = buildCells({ data, width: W, height: H, gridW: w, gridH: h, brightness: 1, contrast: 1, saturation: 1.1, bgMode: 'keep', bgTolerance: 12, emptyThreshold: 0.5 });
  const hist = buildHistogram(cells);
  const entry = PALETTES.find((p) => p.default) || PALETTES[0];
  const compiled = compilePalette(entry);
  const q = quantize(cells, hist, compiled, 16, 0);
  return {
    cells, palette: compiled, paletteEntry: entry, paletteId: entry.id,
    idx: q.idx, colors: q.colors, counts: q.counts, gridW: w, gridH: h, dither: 0,
  };
}

function makeView(vw = 900, vh = 700) {
  const canvas = new StubCanvas();
  canvas.parentElement = { getBoundingClientRect: () => ({ width: vw, height: vh, left: 0, top: 0 }) };
  return { canvas, view: new PatternView(canvas) };
}

// ---------- 1. 构造 & 尺寸 ----------
{
  const { canvas, view } = makeView();
  eq(canvas.width, 1800, 'canvas 宽度按 dpr=2 放大');
  eq(canvas.height, 1400, 'canvas 高度按 dpr=2 放大');
  eq(canvas.style.width, '900px', 'canvas CSS 宽度');
  eq(view.cellAt(10, 10), -1, '没有图纸时 cellAt 返回 -1');
  eq(canvas.commands.length, 1, '空视图只画一次 clearRect');
}

// ---------- 2. fit + draw ----------
{
  const result = makeResult(24, 24);
  const info = makeRenderInfo(result);
  const { canvas, view } = makeView();
  let viewCell = 0;
  view.onViewChange = (c) => { viewCell = c; };
  view.setResult(result, info);

  ok(view.cell > 1.5 && view.cell <= 72, `fit 后格子尺寸合理（${view.cell}）`);
  ok(Math.abs(view.cell * 2 - Math.round(view.cell * 2)) < 1e-9, '格子尺寸按 0.5 像素步进');
  eq(viewCell, view.cell, 'onViewChange 回调拿到格子尺寸');
  eq(view.ox, Math.round((900 - 24 * view.cell) / 2), '水平居中');
  eq(view.oy, Math.round((700 - 24 * view.cell) / 2), '垂直居中');

  const fills = canvas.commands.filter((c) => c.op === 'fillRect');
  const texts = canvas.commands.filter((c) => c.op === 'text');
  ok(fills.length >= 24 * 24, `铺满 24×24 格（fillRect ${fills.length} 条 ≥ 576）`);
  ok(texts.length >= 24 * 24, `格子够大时画出色号（text ${texts.length} 条 ≥ 576）`);
  ok(texts.every((t) => t.text && t.text.length <= 4), '色号文本都不为空且不超过 4 字符');

  // 每个格子的填充色都在图纸色卡内（替身把路径描边记成 op:'line'，填充色存在 color 字段）
  const allowed = new Set(result.colors.map((i) => result.palette[i].hex));
  ok(fills.every((f) => allowed.has(f.color)), '格子颜色只来自色卡');
}

// ---------- 3. 坐标换算 ----------
{
  const result = makeResult(20, 10);
  const { view } = makeView();
  view.setResult(result, makeRenderInfo(result));
  const cell = view.cell;
  for (const [c, r] of [[0, 0], [5, 3], [19, 9]]) {
    const i = r * 20 + c;
    const center = view.cellCenter(i);
    eq(view.cellAt(center.x, center.y), i, `cellCenter(${i}) ↔ cellAt 往返一致`);
    eq(view.cellAt(view.ox + c * cell + 0.5, view.oy + r * cell + 0.5), i, `格内左上角可命中第 ${i} 格`);
  }
  eq(view.cellAt(view.ox - 1, view.oy + 5), -1, '图左侧外返回 -1');
  eq(view.cellAt(view.ox + 20 * cell + 1, view.oy), -1, '图右侧外返回 -1');
}

// ---------- 4. 缩放与平移 ----------
{
  const result = makeResult(24, 24);
  const { canvas, view } = makeView();
  view.setResult(result, makeRenderInfo(result));
  const base = view.cell;

  view.zoomCenter(2);
  ok(Math.abs(view.cell - Math.min(72, base * 2)) < 1e-6, `zoomCenter(2) 放大 2 倍（${base} → ${view.cell}）`);
  view.zoomAt(450, 350, 1000);
  eq(view.cell, view.maxCell, '放大倍数被 maxCell 夹住');
  view.zoomAt(450, 350, 0.00001);
  eq(view.cell, view.minCell, '缩小倍数被 minCell 夹住');

  view.cell = base;
  const before = view.ox;
  view.panBy(40, -20);
  eq(view.ox, before + 40, 'panBy 平移');

  // requestDraw 在替身里同步执行，指令应立即追加
  const n = canvas.commands.length;
  view.setHover(30);
  ok(canvas.commands.length > n, '悬停会触发重绘');

  view.clear();
  eq(view.cellAt(10, 10), -1, 'clear 后命中测试返回 -1');
}

// ---------- 5. 色号/底板线开关 ----------
{
  const result = makeResult(20, 20);
  const { canvas, view } = makeView();
  view.setResult(result, makeRenderInfo(result));

  view.showCodes = false;
  let n = canvas.commands.length;
  view.draw();
  ok(!canvas.commands.slice(n).some((c) => c.op === 'text'), '关掉色号后不再画文本');

  view.showCodes = true;
  view.showBoard = false;
  n = canvas.commands.length;
  view.draw();
  // 网格线与外框都是路径描边 → 替身记为 op:'line'
  const strokes = canvas.commands.slice(n).filter((c) => c.op === 'line');
  ok(strokes.length > 0, '仍会画底板外框（只是不画分板线）');
}

// ---------- 汇总 ----------
console.log(`PatternView 测试：${passed} passed, ${fails.length} failed`);
if (fails.length) {
  for (const f of fails) console.log('  ✗ ' + f);
  process.exit(1);
}
console.log('✓ 屏幕视图路径全部通过');
