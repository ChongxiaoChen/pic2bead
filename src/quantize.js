// quantize.js — 把图片降采样成「格子」，再把格子量化到有限色卡上。
// 核心保证：成品最多使用 k 种豆子，且每种豆子都真实存在于所选色卡里。
import { makeLabMatcher, linearToLab, deltaE76, deltaE2000, lin8, linToByte, clamp01, linearToRgb255, hexToLab } from './color.js';

/* ------------------------------------------------------------------ */
/* 1. 像素 → 格子                                                       */
/* ------------------------------------------------------------------ */

// 输入是字节，避免给每个像素的三个通道反复算幂。
const LINEAR_8 = Float64Array.from({ length: 256 }, (_, i) => lin8(i));

// 把像素边界放大到整数坐标，预计算每格与各像素重叠的长度。
// 每个像素宽 count，每格宽 size，非整倍缩放和放大也不会漏格。
function axisSamples(size, count) {
  return Array.from({ length: count }, (_, i) => {
    const left = i * size, right = left + size;
    const start = Math.floor(left / count);
    const weights = new Int32Array(Math.ceil(right / count) - start);
    for (let j = 0; j < weights.length; j++) {
      const p = (start + j) * count;
      weights[j] = Math.min(p + count, right) - Math.max(p, left);
    }
    return { start, weights };
  });
}

/**
 * 把分析画布的像素按「格」做面积平均（在线性光空间里平均，不会发暗）。
 *
 * @param {Object} o
 * @param {Uint8ClampedArray} o.data  RGBA，长度 = width*height*4
 * @param {number} o.width  分析画布宽
 * @param {number} o.height 分析画布高
 * @param {number} o.gridW  目标格数（列）
 * @param {number} o.gridH  目标格数（行）
 * @param {number} [o.brightness=1] 亮度倍率
 * @param {number} [o.contrast=1]   对比度倍率
 * @param {number} [o.saturation=1] 饱和度倍率
 * @param {'keep'|'white'|'key'} [o.bgMode='keep']
 * @param {[number,number,number]} [o.bgColor] 抠图用的键色（sRGB 0..255）
 * @param {number} [o.bgTolerance=12] 键色容差（CIE76 ΔE）
 * @param {number} [o.emptyThreshold=0.5] 覆盖率低于此值视为「不摆豆」
 */
export function buildCells(o) {
  const { data, width, height, gridW, gridH } = o;
  const brightness = o.brightness ?? 1;
  const contrast = o.contrast ?? 1;
  const saturation = o.saturation ?? 1;
  const bgMode = o.bgMode ?? 'keep';
  const bgTolerance = o.bgTolerance ?? 12;
  const emptyThreshold = o.emptyThreshold ?? 0.5;
  const N = gridW * gridH;

  const key = bgMode === 'key' && o.bgColor
    ? linearToLab(lin8(o.bgColor[0]), lin8(o.bgColor[1]), lin8(o.bgColor[2]))
    : null;
  const xs = axisSamples(width, gridW), ys = axisSamples(height, gridH);
  // 覆盖率的分母包含透明和被抠掉的面积。用整数字节累加，避免 50% 边界舍入。
  const full = width * height * 255;
  const lin = new Float32Array(N * 3);
  const cov = new Float32Array(N);
  const empty = new Uint8Array(N);
  const gain = brightness * contrast;
  const offset = 0.18 * (1 - contrast);

  for (let y = 0; y < gridH; y++) {
    const sy = ys[y];
    for (let x = 0; x < gridW; x++) {
      const sx = xs[x], i = y * gridW + x;
      let sr = 0, sg = 0, sb = 0, alpha = 0;
      for (let dy = 0; dy < sy.weights.length; dy++) {
        const wy = sy.weights[dy];
        let p = ((sy.start + dy) * width + sx.start) * 4;
        for (let dx = 0; dx < sx.weights.length; dx++, p += 4) {
          const a = data[p + 3];
          if (!a) continue;
          const r = LINEAR_8[data[p]], g = LINEAR_8[data[p + 1]], b = LINEAR_8[data[p + 2]];
          if (key) {
            const [L, A, B] = linearToLab(r, g, b);
            if (deltaE76(L, A, B, key[0], key[1], key[2]) <= bgTolerance) continue;
          }
          const area = a * wy * sx.weights[dx];
          sr += area * r;
          sg += area * g;
          sb += area * b;
          alpha += area;
        }
      }

      if (bgMode === 'white') {
        const white = full - alpha;
        sr += white; sg += white; sb += white;
        alpha = full;
      }
      cov[i] = alpha / full;
      if (!alpha || alpha < emptyThreshold * full) empty[i] = 1;
      if (!alpha) continue;

      // 这三项调整都是仿射变换，在线性光平均后每格做一次即可。
      let r = sr / alpha * gain + offset;
      let g = sg / alpha * gain + offset;
      let b = sb / alpha * gain + offset;
      if (saturation !== 1) {
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        r = lum + (r - lum) * saturation;
        g = lum + (g - lum) * saturation;
        b = lum + (b - lum) * saturation;
      }
      lin[i * 3] = clamp01(r);
      lin[i * 3 + 1] = clamp01(g);
      lin[i * 3 + 2] = clamp01(b);
    }
  }

  return { w: gridW, h: gridH, lin, cov, empty };
}

/* ------------------------------------------------------------------ */
/* 2. 格子 → 唯一色直方图                                               */
/* ------------------------------------------------------------------ */

/**
 * 合并相同的格子颜色，得到带权重的唯一色列表，供聚类使用。
 * 同时给出 cellToHist 映射，方便后面一次算完再展开。
 */
export function buildHistogram(cells) {
  const N = cells.w * cells.h;
  const cellToHist = new Int32Array(N).fill(-1);
  const map = new Map();
  const weights = [], accR = [], accG = [], accB = [];
  const coarse = new Uint16Array(N); // 聚类用的 RGB555 桶号
  for (let i = 0; i < N; i++) {
    if (cells.empty[i]) continue;
    const r = cells.lin[i * 3], g = cells.lin[i * 3 + 1], b = cells.lin[i * 3 + 2];
    // 用 8 位 sRGB 分桶。原先的 6 位线性桶会把 0–21 的深色通道都并入黑色。
    const r8 = linToByte(r), g8 = linToByte(g), b8 = linToByte(b);
    const key = (r8 << 16) | (g8 << 8) | b8;
    let idx = map.get(key);
    if (idx === undefined) {
      idx = weights.length;
      map.set(key, idx);
      weights.push(0);
      coarse[idx] = ((r8 >> 3) << 10) | ((g8 >> 3) << 5) | (b8 >> 3);
      accR.push(0); accG.push(0); accB.push(0);
    }
    weights[idx]++;
    accR[idx] += r; accG[idx] += g; accB[idx] += b;
    cellToHist[i] = idx;
  }

  const n = weights.length;
  const L = new Float32Array(n), A = new Float32Array(n), B = new Float32Array(n);
  const W = new Float32Array(n), LIN = new Float32Array(n * 3);
  for (let j = 0; j < n; j++) {
    const w = weights[j];
    const r = accR[j] / w, g = accG[j] / w, b = accB[j] / w;
    LIN[j * 3] = r; LIN[j * 3 + 1] = g; LIN[j * 3 + 2] = b;
    const [l, a, bb] = linearToLab(r, g, b);
    L[j] = l; A[j] = a; B[j] = bb;
    W[j] = w;
  }

  return { n, L, A, B, W, lin: LIN, cellToHist, coarse };
}

/* ------------------------------------------------------------------ */
/* 3. 有限色卡量化                                                      */
/* ------------------------------------------------------------------ */

function mulberry32(seed) {
  let t = seed >>> 0;
  return function () {
    t = (t + 0x6d2b79f5) >>> 0;
    let x = t;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

// 只在聚类训练时合并到 RGB555，重复颜色累加权重及 LAB 分量。
// 最终分配仍用高精度直方图，避免暗部细节被量化到同一格。
function trainingHistogram(hist) {
  if (hist.n <= 4096 || !hist.coarse) return hist;
  const bins = new Int32Array(32768).fill(-1);
  const L = new Float64Array(hist.n), A = new Float64Array(hist.n);
  const B = new Float64Array(hist.n), W = new Float64Array(hist.n);
  let n = 0;
  for (let i = 0; i < hist.n; i++) {
    const key = hist.coarse[i], w = hist.W[i];
    if (bins[key] < 0) bins[key] = n++;
    const j = bins[key];
    W[j] += w;
    L[j] += hist.L[i] * w; A[j] += hist.A[i] * w; B[j] += hist.B[i] * w;
  }
  for (let j = 0; j < n; j++) {
    L[j] /= W[j]; A[j] /= W[j]; B[j] /= W[j];
  }
  return { n, L, A, B, W };
}

/**
 * 加权 k-means（压缩色度后的 LAB 空间），初始化用加权 k-means++。
 */
function kmeans(hist, k, seed = 12345) {
  const { n, L, W } = hist;
  // 饱和色的同等 LAB 位移通常不如中性色显眼。按色相权重近似压缩色度，
  // 仅用于聚类，计算簇的代表色和最终配色时仍用原始 LAB。
  const A = new Float64Array(n), B = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const scale = 1 / (1 + 0.015 * Math.sqrt(hist.A[i] ** 2 + hist.B[i] ** 2));
    A[i] = hist.A[i] * scale; B[i] = hist.B[i] * scale;
  }
  const rnd = mulberry32(seed);
  const cL = new Float64Array(k), cA = new Float64Array(k), cB = new Float64Array(k);

  // --- k-means++ 初始化 ---
  let totalW = 0;
  for (let i = 0; i < n; i++) totalW += W[i];

  // 第一个点：加权随机
  let pick = weightedPick(W, totalW, rnd);
  cL[0] = L[pick]; cA[0] = A[pick]; cB[0] = B[pick];

  const d2 = new Float64Array(n).fill(Infinity);
  for (let c = 1; c < k; c++) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const dl = L[i] - cL[c - 1], da = A[i] - cA[c - 1], db = B[i] - cB[c - 1];
      const d = dl * dl + da * da + db * db;
      if (d < d2[i]) d2[i] = d;
      sum += d2[i] * W[i];
    }
    if (sum <= 0) { cL[c] = L[pick]; cA[c] = A[pick]; cB[c] = B[pick]; continue; }
    let r = rnd() * sum;
    let chosen = n - 1;
    for (let i = 0; i < n; i++) {
      r -= d2[i] * W[i];
      if (r < 0) { chosen = i; break; } // 不选距离为零的点
    }
    pick = chosen;
    cL[c] = L[pick]; cA[c] = A[pick]; cB[c] = B[pick];
  }

  // --- Lloyd 迭代 ---
  const assign = new Int32Array(n).fill(-1);
  const sL = new Float64Array(k), sA = new Float64Array(k), sB = new Float64Array(k), sW = new Float64Array(k);
  // 每个样本只存一个到其他中心的距离下界。中心移动后若仍不可能换簇，跳过整轮搜索。
  const lower = new Float64Array(n);
  let maxMove = 0;
  for (let it = 0; it < 16; it++) {
    let changed = 0;
    sL.fill(0); sA.fill(0); sB.fill(0); sW.fill(0);
    for (let i = 0; i < n; i++) {
      const li = L[i], ai = A[i], bi = B[i], w = W[i];
      let best = assign[i];
      lower[i] -= maxMove;
      if (best < 0 || lower[i] <= 0 ||
          (li - cL[best]) ** 2 + (ai - cA[best]) ** 2 + (bi - cB[best]) ** 2 >= lower[i] ** 2) {
        let bestD = Infinity, second = Infinity;
        for (let c = 0; c < k; c++) {
          const dl = li - cL[c], da = ai - cA[c], db = bi - cB[c];
          const d = dl * dl + da * da + db * db;
          if (d < bestD) {
            second = bestD; bestD = d; best = c;
          } else if (d < second) second = d;
        }
        lower[i] = Math.sqrt(second);
        if (assign[i] !== best) { assign[i] = best; changed++; }
      }
      sL[best] += li * w; sA[best] += ai * w; sB[best] += bi * w; sW[best] += w;
    }
    if (!changed) break;
    maxMove = 0;
    for (let c = 0; c < k; c++) {
      if (!sW[c]) continue;
      const l = sL[c] / sW[c], a = sA[c] / sW[c], b = sB[c] / sW[c];
      maxMove = Math.max(maxMove, Math.hypot(l - cL[c], a - cA[c], b - cB[c]));
      cL[c] = l; cA[c] = a; cB[c] = b;
    }
  }
  cA.fill(0); cB.fill(0);
  for (let i = 0; i < n; i++) {
    const c = assign[i];
    cA[c] += hist.A[i] * W[i]; cB[c] += hist.B[i] * W[i];
  }
  for (let c = 0; c < k; c++) {
    if (sW[c]) { cA[c] /= sW[c]; cB[c] /= sW[c]; }
  }
  return { cL, cA, cB, weight: sW };
}

function weightedPick(W, totalW, rnd) {
  let r = rnd() * totalW;
  for (let i = 0; i < W.length; i++) {
    r -= W[i];
    if (r <= 0) return i;
  }
  return W.length - 1;
}

// 直方图和编译色卡在生成后只读。连续调抖动时复用上次聚类结果，
// 每个直方图只保留一份，释放原图时可一并回收。
const colorChoices = new WeakMap();
function candidateColors(hist, palette, k) {
  const cached = colorChoices.get(hist);
  if (cached?.palette === palette && cached.k === k) return cached.colors.slice();
  const colors = chooseColors(hist, palette, k);
  colorChoices.set(hist, { palette, k, colors: colors.slice() });
  return colors;
}

// 用权重大的簇先选色。质心就是簇的加权均值，不必反复遍历每个成员。
// 与最终分配一致，直接选 CIEDE2000 色差最小的可用豆子。
function chooseColors(hist, palette, k) {
  if (k >= palette.length) return palette.map((_, i) => i);
  if (hist.n <= k) {
    const nearest = makeLabMatcher(palette);
    const colors = new Set();
    for (let i = 0; i < hist.n; i++) colors.add(nearest(hist.L[i], hist.A[i], hist.B[i]));
    return [...colors];
  }
  const train = trainingHistogram(hist);
  const { cL, cA, cB, weight } = kmeans(train.n > k ? train : hist, k, 1013904223);
  const order = Array.from({ length: k }, (_, i) => i).sort((a, b) => weight[b] - weight[a]);
  const used = new Set(), colors = [];
  for (const c of order) {
    if (!weight[c]) break;
    let best = -1, min = Infinity;
    for (let p = 0; p < palette.length; p++) {
      const pc = palette[p];
      if (used.has(pc.hex ?? p)) continue;
      const d = deltaE2000(cL[c], cA[c], cB[c], pc.L, pc.A, pc.B);
      if (d < min) { min = d; best = p; }
    }
    if (best < 0) break;
    colors.push(best);
    used.add(palette[best].hex ?? best);
  }
  return colors;
}

/**
 * 主入口：把格子量化到色卡上。
 *
 * @param {Object} cells   buildCells 的返回值
 * @param {Object} hist    buildHistogram 的返回值
 * @param {Array<{L:number,A:number,B:number,hex:string}>} palette 编译好的只读色卡
 * @param {number} k       最多使用几种颜色
 * @param {number} dither  抖动强度 0..1
 * @param {Set<number>} reserved 手绘已用的色卡下标，包含在 k 色预算内
 * @returns {{idx:Int16Array, colors:number[], counts:number[]}}
 *   idx[i] = 该格在 colors 数组中的下标；-1 表示空格
 */
export function quantize(cells, hist, palette, k, dither = 0, reserved = new Set()) {
  const N = cells.w * cells.h;
  const idx = new Int16Array(N).fill(-1);

  const usable = hist.n;
  if (!usable && !reserved.size) return { idx, colors: [], counts: [] };

  if (!palette.length) throw new Error('色卡为空，无法配色');
  const kk = Math.max(1, Math.min(k | 0, palette.length));
  if (reserved.size > kk || [...reserved].some(p => !Number.isInteger(p) || !palette[p])) {
    throw new Error('手绘颜色超出色卡范围或数量上限');
  }
  let colors = usable ? candidateColors(hist, palette, kk) : [];
  if (reserved.size) {
    // 质心已按权重排序，手绘缺色时优先替换权重小的候选色。
    if ([...reserved].some(p => !colors.includes(p))) {
      colors = [...reserved, ...colors.filter(p => !reserved.has(p))].slice(0, kk);
    }
  }
  const candidates = colors.map(p => palette[p]);
  const nearest = makeLabMatcher(candidates);

  if (colors.length === 1) {
    for (let i = 0; i < N; i++) if (!cells.empty[i]) idx[i] = 0;
  } else if (dither > 0) {
    applyDither(cells, candidates, nearest, idx, dither);
  } else {
    const histSlot = new Int16Array(usable);
    for (let i = 0; i < usable; i++) {
      histSlot[i] = nearest(hist.L[i], hist.A[i], hist.B[i]);
    }
    for (let i = 0; i < N; i++) {
      const hi = hist.cellToHist[i];
      if (hi >= 0) idx[i] = histSlot[hi];
    }
  }

  // 只写入实际分配到的颜色和稍后要贴回的手绘颜色。
  const counts = new Array(colors.length).fill(0);
  for (let i = 0; i < N; i++) if (idx[i] >= 0) counts[idx[i]]++;
  const remap = new Int16Array(colors.length);
  let used = 0;
  for (let s = 0; s < colors.length; s++) {
    if (!counts[s] && !reserved.has(colors[s])) continue;
    remap[s] = used;
    colors[used] = colors[s];
    counts[used++] = counts[s];
  }
  if (used < colors.length) {
    colors.length = counts.length = used;
    for (let i = 0; i < N; i++) if (idx[i] >= 0) idx[i] = remap[idx[i]];
  }
  return { idx, colors, counts };
}

/**
 * Floyd–Steinberg 误差扩散。把「想表达的颜色」和「实际豆子颜色」的差
 * 按强度扩散给右边和下边的格子，用来换回一些渐变感。
 */
function applyDither(cells, candidates, nearest, idx, strength) {
  const { w, h } = cells;
  // 误差缓冲（LAB 三通道）
  const errL = new Float32Array((w + 2) * 2);
  const errA = new Float32Array((w + 2) * 2);
  const errB = new Float32Array((w + 2) * 2);
  const s = Math.max(0, Math.min(1, strength)) * 0.9;

  for (let y = 0; y < h; y++) {
    const row = y % 2, nxt = (y + 1) % 2;
    errL.fill(0, nxt * (w + 2), nxt * (w + 2) + w + 2);
    errA.fill(0, nxt * (w + 2), nxt * (w + 2) + w + 2);
    errB.fill(0, nxt * (w + 2), nxt * (w + 2) + w + 2);
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (cells.empty[i]) { idx[i] = -1; continue; }
      const lab = linearToLab(cells.lin[i * 3], cells.lin[i * 3 + 1], cells.lin[i * 3 + 2]);
      const ei = row * (w + 2) + x + 1;
      const l = lab[0] + errL[ei] * s;
      const a = lab[1] + errA[ei] * s;
      const b = lab[2] + errB[ei] * s;
      const best = nearest(l, a, b);
      idx[i] = best;
      const pc = candidates[best];
      const eL = l - pc.L, eA = a - pc.A, eB = b - pc.B;
      // 7 3 5 1 / 16
      spread(errL, errA, errB, row, nxt, x, eL, eA, eB, w);
    }
  }
}

function spread(errL, errA, errB, row, nxt, x, eL, eA, eB, w) {
  const base = row * (w + 2) + x + 1;
  const nb = nxt * (w + 2) + x + 1;
  const r7 = 7 / 16, r3 = 3 / 16, r5 = 5 / 16, r1 = 1 / 16;
  errL[base + 1] += eL * r7; errA[base + 1] += eA * r7; errB[base + 1] += eB * r7;
  errL[nb - 1] += eL * r3; errA[nb - 1] += eA * r3; errB[nb - 1] += eB * r3;
  errL[nb] += eL * r5; errA[nb] += eA * r5; errB[nb] += eB * r5;
  errL[nb + 1] += eL * r1; errA[nb + 1] += eA * r1; errB[nb + 1] += eB * r1;
}

/* ------------------------------------------------------------------ */
/* 工具                                                                */
/* ------------------------------------------------------------------ */

/** 把色卡数据编译成 quantize 需要的格式（把 hex 预先转成 LAB） */
export function compilePalette(palette) {
  return palette.colors.map((c) => {
    const [L, A, B] = hexToLab(c.h);
    return { code: c.c, name: c.n, hex: c.h, L, A, B };
  });
}

/** 格子平均色 → sRGB，用于色卡预览 */
export function cellColor(cells, i) {
  return linearToRgb255(cells.lin[i * 3], cells.lin[i * 3 + 1], cells.lin[i * 3 + 2]);
}
