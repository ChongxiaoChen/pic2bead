// 核心算法自测：node test/core.test.mjs
import {
  hexToLab, hexToRgb, linearToRgb255, rgbToHex, deltaE76, deltaE2000,
  lin8, linearToLab, makeLabMatcher, contrastRatio,
} from '../src/color.js';
import { buildCells, buildHistogram, quantize, compilePalette } from '../src/quantize.js';
import { PALETTES } from '../src/palettes.generated.js';

let pass = 0, fail = 0;
function ok(cond, msg, extra = '') {
  if (cond) { pass++; }
  else { fail++; console.log(`  ✗ ${msg}${extra ? '  ' + extra : ''}`); }
}
function near(a, b, tol, msg) { ok(Math.abs(a - b) <= tol, msg, `got ${a}, want ~${b}`); }

/* ---------------- 1. 色彩空间 ---------------- */
console.log('1) 色彩空间');
{
  const hexes = ['#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#808080', '#FAF4C8', '#8A4526'];
  for (const hx of hexes) {
    const [r, g, b] = hexToRgb(hx);
    const [L, A, B] = linearToLab(lin8(r), lin8(g), lin8(b));
    ok(Number.isFinite(L) && Number.isFinite(A) && Number.isFinite(B), `lab finite ${hx}`);
    const back = linearToRgb255(lin8(r), lin8(g), lin8(b));
    near(back[0], r, 1.01, `${hx} r round-trip`);
    near(back[1], g, 1.01, `${hx} g round-trip`);
    near(back[2], b, 1.01, `${hx} b round-trip`);
    ok(deltaE76(L, A, B, L, A, B) === 0, `dE76 self zero ${hx}`);
    ok(deltaE2000(L, A, B, L, A, B) < 1e-9, `dE2000 self zero ${hx}`);
  }
  const [wl, wa, wb] = hexToLab('#ffffff');
  near(wl, 100, 0.02, 'white L*=100');
  const [bl] = hexToLab('#000000');
  near(bl, 0, 0.01, 'black L*=0');
  // 已知 CIEDE2000 参考值：Lab(50,2.6772,-79.7751) vs (50,0,-82.7485) ≈ 2.0425
  near(deltaE2000(50, 2.6772, -79.7751, 50, 0, -82.7485), 2.0425, 0.001, 'dE2000 参考值');
}

{
  near(contrastRatio(0, 0, 0), 21, 1e-6, '黑底白字对比度');
  near(contrastRatio(255, 255, 255), 21, 1e-6, '白底黑字对比度');
  // 固定随机数，覆盖低色度、蓝紫区域、抖动误差超出常规 LAB 范围的情况。
  let seed = 31;
  const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (const entry of PALETTES) {
    const palette = compilePalette(entry);
    const nearest = makeLabMatcher(palette);
    const samples = palette.map(p => [p.L, p.A, p.B]);
    samples.push([0, 0, 0], [50, 0, 0], [50, 0, -80], [100, 0, 0]);
    for (let i = 0; i < 300; i++) samples.push([rnd() * 150 - 25, rnd() * 280 - 140, rnd() * 280 - 140]);
    let mismatches = 0;
    for (const [l, a, b] of samples) {
      let expected = -1, min = Infinity;
      for (let i = 0; i < palette.length; i++) {
        const p = palette[i];
        const d = deltaE2000(l, a, b, p.L, p.A, p.B);
        if (d < min) { min = d; expected = i; }
      }
      if (nearest(l, a, b) !== expected) mismatches++;
    }
    ok(!mismatches, entry.id + ' 加速匹配与遍历整张色卡一致', mismatches);
  }
}

/* ---------------- 2. 像素 → 格子 ---------------- */
console.log('2) 像素 → 格子');
function solid(w, h, rgb, alpha = 255) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = rgb[0]; data[i * 4 + 1] = rgb[1]; data[i * 4 + 2] = rgb[2]; data[i * 4 + 3] = alpha;
  }
  return data;
}
function quadrants(w, h) {
  const data = new Uint8ClampedArray(w * h * 4);
  const cols = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255]];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const q = (y < h / 2 ? 0 : 2) + (x < w / 2 ? 0 : 1);
    const p = (y * w + x) * 4;
    data[p] = cols[q][0]; data[p + 1] = cols[q][1]; data[p + 2] = cols[q][2]; data[p + 3] = 255;
  }
  return data;
}
{
  const w = 40, h = 40;
  const data = quadrants(w, h);
  const cells = buildCells({ data, width: w, height: h, gridW: 2, gridH: 2 });
  ok(cells.empty[0] === 0 && cells.empty[3] === 0, '格子非空');
  const c0 = linearToRgb255(cells.lin[0], cells.lin[1], cells.lin[2]);
  ok(c0[0] > 250 && c0[1] < 3 && c0[2] < 3, '红格保持红色', JSON.stringify(c0));
  const c3 = linearToRgb255(cells.lin[9], cells.lin[10], cells.lin[11]);
  ok(c3[0] > 253 && c3[1] > 253 && c3[2] > 253, '白格保持白色', JSON.stringify(c3));

  // 下采样到 1 格：四色平均应接近中灰（线性空间平均）
  const one = buildCells({ data, width: w, height: h, gridW: 1, gridH: 1 });
  const avg = linearToRgb255(one.lin[0], one.lin[1], one.lin[2]);
  ok(avg[0] > 150 && avg[0] < 230, '线性平均后红通道约 188', JSON.stringify(avg));
}
{
  // 透明区域 + 阈值
  const w = 20, h = 20;
  const data = solid(w, h, [10, 200, 30], 0);
  const cells = buildCells({ data, width: w, height: h, gridW: 2, gridH: 2 });
  ok(cells.empty[0] === 1, '全透明格判空');
}
{
  // 抠键色：#FFFFFF 抠掉后剩红色
  const w = 20, h = 20;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = (y * w + x) * 4;
    const red = x < w / 2;
    data[p] = red ? 200 : 255; data[p + 1] = red ? 20 : 255; data[p + 2] = red ? 20 : 255; data[p + 3] = 255;
  }
  const cells = buildCells({
    data, width: w, height: h, gridW: 2, gridH: 1,
    bgMode: 'key', bgColor: [255, 255, 255], bgTolerance: 8,
  });
  ok(cells.empty[1] === 1, '键色白被抠为空');
  ok(cells.empty[0] === 0, '红色保留');
}

{
  const sample = (pixels, opts = {}) => buildCells({
    data: new Uint8ClampedArray(pixels.flat()), width: pixels.length, height: 1,
    gridW: 1, gridH: 1, ...opts,
  });
  const red = [255, 0, 0, 255], blank = [0, 0, 255, 0], white = [255, 255, 255, 255];
  const keep = sample([red, blank, blank, blank]);
  near(keep.cov[0], 0.25, 1e-6, '透明像素计入覆盖率分母');
  ok(keep.empty[0] === 1, '覆盖率不足一半时判空');
  const key = sample([red, white, white, white], { bgMode: 'key', bgColor: [255, 255, 255] });
  ok(key.empty[0] === 1 && key.cov[0] === 0.25, '抠掉的颜色也要计入总面积');
  const half = sample([red, blank]);
  ok(!half.empty[0] && half.cov[0] === 0.5 && half.lin[0] === 1 && half.lin[2] === 0, '恰好一半保留，透明 RGB 不污染前景');
  const filled = sample([blank], { bgMode: 'white' });
  ok(!filled.empty[0] && filled.cov[0] === 1 && filled.lin.every(v => v === 1), '全透明像素铺白底得到白色');
  const mix = sample([red, blank], { bgMode: 'white' });
  near(mix.lin[1], 0.5, 1e-6, '白底在线性光空间合成');
  const semi = sample([[255, 0, 0, 128]], { bgMode: 'white' });
  near(semi.lin[2], 127 / 255, 1e-6, '半透明像素与白底合成');
  const split = sample([red, white, red], { gridW: 2 });
  near(split.lin[1], 1 / 3, 1e-6, '非整倍数降采样，跨格像素按面积分给左格');
  near(split.lin[4], 1 / 3, 1e-6, '非整倍数降采样，跨格像素按面积分给右格');
  const larger = sample([red], { gridW: 3, gridH: 2 });
  ok(larger.cov.every(v => v === 1) && !larger.empty.some(Boolean), '放大小图时没有漏格');
  const boosted = sample([red], { brightness: 1.5, contrast: 1.5, saturation: 2 });
  ok(boosted.lin.every(v => v >= 0 && v <= 1), '极端调色仍保持合法线性 RGB');
}

/* ---------------- 3. 直方图 ---------------- */
console.log('3) 直方图');
{
  const data = quadrants(40, 40);
  const cells = buildCells({ data, width: 40, height: 40, gridW: 20, gridH: 20 });
  const hist = buildHistogram(cells);
  ok(hist.n === 4, '4 象限 → 4 个唯一色', `n=${hist.n}`);
  let sum = 0;
  for (let i = 0; i < hist.n; i++) sum += hist.W[i];
  ok(sum === 400, '权重总和 = 格数', `sum=${sum}`);
}

/* ---------------- 4. 量化 ---------------- */
console.log('4) 量化到色卡');
const pal = compilePalette(PALETTES.find((p) => p.id === 'mard221'));
ok(pal.length === 221, 'MARD 221 色卡 221 色', `got ${pal.length}`);
{
  // 渐变图 → 限制 16 色
  const w = 300, h = 300;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = (y * w + x) * 4;
    data[p] = (x / w) * 255;
    data[p + 1] = (y / h) * 255;
    data[p + 2] = ((x + y) / (w + h)) * 255;
    data[p + 3] = 255;
  }
  const cells = buildCells({ data, width: w, height: h, gridW: 48, gridH: 48 });
  const hist = buildHistogram(cells);
  const t0 = performance.now();
  const res = quantize(cells, hist, pal, 16, 0);
  const dt = performance.now() - t0;
  const used = res.colors.length;
  ok(used <= 16, '使用颜色数 ≤ 16', `used=${used}`);
  ok(new Set(res.colors).size === used, '色卡下标互不重复');
  let cnt = 0;
  for (let i = 0; i < res.idx.length; i++) {
    if (res.idx[i] >= 0) { cnt++; ok(res.idx[i] < used, 'idx 在范围内'); }
  }
  ok(cnt === 48 * 48, '所有格子都被赋值', `cnt=${cnt}`);
  const total = res.counts.reduce((a, b) => a + b, 0);
  ok(total === cnt, '计数总和一致');
  console.log(`   k=16, 48×48 用时 ${dt.toFixed(1)}ms, 实际用色 ${used}`);
}
{
  // k = 色卡全部颜色：上限放开后颜色数能明显超过 48，且不超过色卡本身
  const w = 200, h = 200;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = (y * w + x) * 4;
    data[p] = (x / w) * 255;
    data[p + 1] = (y / h) * 255;
    data[p + 2] = 128 + Math.sin((x + y) / 9) * 80;
    data[p + 3] = 255;
  }
  const cells = buildCells({ data, width: w, height: h, gridW: 40, gridH: 40 });
  const hist = buildHistogram(cells);
  const t0 = performance.now();
  const res = quantize(cells, hist, pal, pal.length, 0);
  const dt = performance.now() - t0;
  ok(res.counts.every(c => c > 0), '全色卡不保留未分配的占位颜色');
  const nearest = makeLabMatcher(pal);
  ok(res.idx.every((slot, i) => {
    const j = hist.cellToHist[i];
    return res.colors[slot] === nearest(hist.L[j], hist.A[j], hist.B[j]);
  }), '全色卡直接分到各桶最近的真实豆色');
  ok(res.colors.length > 48, 'k=全部颜色时用色 > 48', `used=${res.colors.length}`);
  ok(res.colors.length <= pal.length, 'k=全部颜色不超过色卡色数', `used=${res.colors.length}`);
  ok(new Set(res.colors).size === res.colors.length, '全部颜色模式下标不重复');
  ok(dt < 5000, 'k=全部颜色速度可接受', `${dt.toFixed(0)}ms`);
  console.log(`   k=${pal.length}（全部颜色），40×40 用时 ${dt.toFixed(0)}ms, 实际用色 ${res.colors.length}`);
}
{
  // k=1 → 单色
  const data = quadrants(40, 40);
  const cells = buildCells({ data, width: 40, height: 40, gridW: 8, gridH: 8 });
  const hist = buildHistogram(cells);
  const res = quantize(cells, hist, pal, 1, 0);
  ok(res.colors.length === 1, 'k=1 只用 1 色', `got ${res.colors.length}`);
  ok(res.idx.every((v) => v === 0), 'k=1 全部分到同一下标');
}
{
  // 抖动不改变格数与用色上限
  const w = 160, h = 160;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const x = i % w;
    data[i * 4] = x * 255 / w; data[i * 4 + 1] = 60; data[i * 4 + 2] = 200; data[i * 4 + 3] = 255;
  }
  const cells = buildCells({ data, width: w, height: h, gridW: 40, gridH: 40 });
  const hist = buildHistogram(cells);
  const a = quantize(cells, hist, pal, 8, 0);
  const b = quantize(cells, hist, pal, 8, 0.8);
  ok(b.colors.length <= 8, '抖动后仍 ≤ 8 色');
  ok(a.idx.length === b.idx.length, '抖动不改尺寸');
  let diff = 0;
  for (let i = 0; i < a.idx.length; i++) if (a.idx[i] !== b.idx[i]) diff++;
  ok(diff > 0, '抖动确实改变了分配', `diff=${diff}`);
  const originalColors = [...a.colors];
  a.colors.fill(-1);
  const again = quantize(cells, hist, pal, 8, 0);
  ok(again.colors.join() === originalColors.join() && again.idx.every((v, i) => v === a.idx[i]), '调抖动或修改输出不影响缓存的选色');
  const small = quantize(cells, hist, pal, 3, 0);
  ok(small.colors.length <= 3, '改色数后重新选色');
  const other = quantize(cells, hist, pal.slice(0, 2), 3, 0);
  ok(other.colors.every(p => p < 2), '换色卡不复用旧的色卡下标');
}
{
  // 同一个旧线性桶中的暗色不应全部被当作黑色。
  const data = new Uint8ClampedArray([0, 0, 0, 255, 19, 19, 19, 255]);
  const cells = buildCells({ data, width: 2, height: 1, gridW: 2, gridH: 1 });
  const dark = compilePalette({ colors: [{ h: '#000000' }, { h: '#131313' }] });
  const res = quantize(cells, buildHistogram(cells), dark, 2);
  ok(res.colors[res.idx[0]] === 0 && res.colors[res.idx[1]] === 1, '相邻暗色匹配各自准确色号');
}
{
  const cells = buildCells({ data: quadrants(16, 16), width: 16, height: 16, gridW: 8, gridH: 8 });
  const hist = buildHistogram(cells);
  const pinned = new Set([35, 73]);
  for (const dither of [0, 0.75]) {
    const a = quantize(cells, hist, pal, 3, dither, pinned);
    const b = quantize(cells, hist, pal, 3, dither, pinned);
    ok(a.colors.length <= 3 && a.colors.includes(35) && a.colors.includes(73), '保留手绘色，仍服从色数上限');
    ok(a.idx.every((v, i) => v === b.idx[i]) && a.colors.every((v, i) => v === b.colors[i]), '同一输入的结果可复现');
    ok(a.counts.reduce((s, n) => s + n, 0) === 64, '手绘预留槽位不重复计数');
  }
}
{
  // 空白图（全透明）不应崩溃
  const data = solid(30, 30, [0, 0, 0], 0);
  const cells = buildCells({ data, width: 30, height: 30, gridW: 10, gridH: 10 });
  const hist = buildHistogram(cells);
  const res = quantize(cells, hist, pal, 8, 0);
  ok(res.colors.length === 0 && res.idx.every((v) => v === -1), '全透明图 → 全空格');
}

/* ---------------- 5. 性能 ---------------- */
console.log('5) 性能（200×200 大图）');
{
  const w = 2048, h = 1536;
  // 用确定性噪声模拟照片细节
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    data[p] = rnd() * 255; data[p + 1] = rnd() * 255; data[p + 2] = rnd() * 255; data[p + 3] = 255;
  }
  const totalT0 = performance.now();
  const cells = buildCells({ data, width: w, height: h, gridW: 200, gridH: 200 });
  const t1 = performance.now();
  const hist = buildHistogram(cells);
  const t2 = performance.now();
  const res = quantize(cells, hist, pal, 32, 0.5);
  const t3 = performance.now();
  console.log(`   buildCells ${(t1 - totalT0).toFixed(0)}ms | hist ${(t2 - t1).toFixed(0)}ms | quantize ${(t3 - t2).toFixed(0)}ms | 唯一色 ${hist.n}`);
  ok(t1 - totalT0 < 2000, '降采样 < 2s');
  ok(t3 - t2 < 4000, '量化 < 4s');
  ok(res.colors.length <= 32, '大图用色 ≤ 32');
}

console.log(`\n${fail === 0 ? '✓ 全部通过' : '✗ 有失败'}：${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
