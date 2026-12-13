// render.js — 格子绘制。屏幕视图、导出 PNG、打印分页共用同一套画法，
// 保证三种输出长得一样。
import { hexToRgb, textOn } from './color.js';

export const BOARD_SIZE = 29; // 标准 5mm 底板：29 × 29

const CODE_FONT =
  '"SF Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, "Roboto Mono", monospace';

/** 色块上应该用深色字还是浅色字 */
export function inkFor(hex) {
  const [r, g, b] = hexToRgb(hex);
  return textOn(r, g, b);
}

/** 把量化结果整理成绘制用的索引（避免每帧重复解析 hex） */
export function makeRenderInfo(result) {
  const { colors, palette } = result;
  const hex = colors.map((pi) => palette[pi].hex);
  const code = colors.map((pi) => palette[pi].code);
  const ink = hex.map(inkFor);
  const len = code.map((c) => c.length);
  const fsScale = len.map((l) => Math.min(0.5, 0.84 / (0.62 * Math.max(1, l))));
  return { hex, code, ink, len, fsScale };
}

/**
 * 画出若干格子（屏幕 / 导出 / 打印通用）。
 *
 * @param ctx              2D 上下文
 * @param result           {cells:{w,h}, idx:Int16Array}
 * @param info             makeRenderInfo 的结果
 * @param o
 * @param o.ox,o.oy        第 (x0,y0) 格左上角的像素坐标
 * @param o.cell           一格边长（px）
 * @param o.x0,o.y0        起始列 / 行
 * @param o.cols,o.rows    画多少列 / 行
 * @param o.showGrid       画网格线（默认 true）
 * @param o.showCodes      画色号（默认 true，格太小时自动关）
 * @param o.showBoard      画 29×29 底板分界（默认 false）
 * @param o.boardSize      底板尺寸，默认 29
 * @param o.gridColor / o.gridWidth / o.boardColor / o.boardWidth
 * @param o.border         最外圈描边（默认 true）
 * @param o.emptyFill      空格是否填色（导出时填白，屏幕留透明看棋盘格）
 */
export function drawPattern(ctx, result, info, o) {
  const { cells, idx } = result;
  const W = cells.w;
  const H = cells.h;
  const { ox, oy, cell } = o;
  const x0 = Math.max(0, o.x0 | 0);
  const y0 = Math.max(0, o.y0 | 0);
  const cols = Math.max(0, Math.min(o.cols ?? W - x0, W - x0));
  const rows = Math.max(0, Math.min(o.rows ?? H - y0, H - y0));
  if (!cols || !rows) return;

  const K = info.hex.length;
  const pw = cols * cell;
  const ph = rows * cell;
  const showGrid = o.showGrid !== false && cell >= 3.2;
  const showCodes = o.showCodes !== false && cell >= 11;
  const showBoard = !!o.showBoard && cell >= 4;
  const board = o.boardSize || BOARD_SIZE;

  // 空格底色（导出用）
  if (o.emptyFill) {
    ctx.fillStyle = o.emptyFill;
    ctx.fillRect(ox, oy, pw, ph);
  }

  // 按颜色分组，减少 fillStyle 切换次数；同时收集文字位置
  const buckets = new Array(K);
  for (let r = 0; r < rows; r++) {
    const rowBase = (y0 + r) * W;
    const py = oy + r * cell;
    for (let c = 0; c < cols; c++) {
      const slot = idx[rowBase + x0 + c];
      if (slot < 0) continue;
      let b = buckets[slot];
      if (!b) b = buckets[slot] = [];
      b.push(ox + c * cell, py);
    }
  }

  for (let s = 0; s < K; s++) {
    const b = buckets[s];
    if (!b) continue;
    ctx.fillStyle = info.hex[s];
    for (let i = 0; i < b.length; i += 2) {
      ctx.fillRect(b[i], b[i + 1], cell, cell);
    }
  }

  // 网格线：一条 path 一次描边
  if (showGrid) {
    ctx.beginPath();
    for (let c = 0; c <= cols; c++) {
      const xx = Math.round(ox + c * cell) + 0.5;
      ctx.moveTo(xx, oy);
      ctx.lineTo(xx, oy + ph);
    }
    for (let r = 0; r <= rows; r++) {
      const yy = Math.round(oy + r * cell) + 0.5;
      ctx.moveTo(ox, yy);
      ctx.lineTo(ox + pw, yy);
    }
    ctx.strokeStyle = o.gridColor || 'rgba(24,24,27,0.16)';
    ctx.lineWidth = o.gridWidth || 1;
    ctx.stroke();
  }

  // 底板分界
  if (showBoard) {
    ctx.beginPath();
    for (let c = 0; c < cols; c++) {
      const globalCol = x0 + c + 1;
      if (globalCol % board === 0 && globalCol < W) {
        const xx = Math.round(ox + (c + 1) * cell) + 0.5;
        ctx.moveTo(xx, oy);
        ctx.lineTo(xx, oy + ph);
      }
    }
    for (let r = 0; r < rows; r++) {
      const globalRow = y0 + r + 1;
      if (globalRow % board === 0 && globalRow < H) {
        const yy = Math.round(oy + (r + 1) * cell) + 0.5;
        ctx.moveTo(ox, yy);
        ctx.lineTo(ox + pw, yy);
      }
    }
    ctx.strokeStyle = o.boardColor || 'rgba(234,88,12,0.85)';
    ctx.lineWidth = o.boardWidth || Math.max(1.5, cell * 0.1);
    ctx.stroke();
  }

  // 色号文字
  if (showCodes) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lastFont = new Array(K).fill('');
    for (let s = 0; s < K; s++) {
      const b = buckets[s];
      if (!b) continue;
      const fs = Math.max(4, cell * info.fsScale[s]);
      const font = `600 ${fs.toFixed(1)}px ${CODE_FONT}`;
      if (lastFont[s] !== font) { lastFont[s] = font; }
      ctx.font = font;
      ctx.fillStyle = info.ink[s];
      const half = cell / 2;
      const dy = cell >= 26 ? 0.5 : 0;
      for (let i = 0; i < b.length; i += 2) {
        ctx.fillText(info.code[s], b[i] + half, b[i + 1] + half + dy);
      }
    }
  }

  // 外框
  if (o.border !== false) {
    ctx.beginPath();
    ctx.rect(Math.round(ox) - 0.5, Math.round(oy) - 0.5, Math.round(pw) + 1, Math.round(ph) + 1);
    ctx.strokeStyle = o.borderColor || 'rgba(24,24,27,0.4)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

/* ------------------------------------------------------------------ */
/* 屏幕视图：缩放 / 平移 / 悬停 / 逐格重绘                              */
/* ------------------------------------------------------------------ */

export class PatternView {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.wrap = canvas.parentElement;
    this.result = null;
    this.info = null;
    this.cell = 14;
    this.ox = 0;
    this.oy = 0;
    this.vw = 100;
    this.vh = 100;
    this.dpr = 1;
    this.hover = -1;
    this.showCodes = true;
    this.showBoard = true;
    this.boardSize = BOARD_SIZE; // 当前底板规格（29 / 52 / 78 格），画底板线用
    this.minCell = 1.5;
    this.maxCell = 72;
    this._raf = 0;
    this._needsSize = true;
    this.onViewChange = null;
    this.onHover = null;
    this._resizeObs = new ResizeObserver(() => this.resize());
    this._resizeObs.observe(this.wrap);
    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  resize() {
    const rect = this.wrap.getBoundingClientRect();
    const vw = Math.max(1, Math.floor(rect.width));
    const vh = Math.max(1, Math.floor(rect.height));
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    if (vw === this.vw && vh === this.vh && dpr === this.dpr && !this._needsSize) {
      return;
    }
    const wasFitted = this._fitted;
    this.vw = vw; this.vh = vh; this.dpr = dpr;
    this.canvas.width = Math.round(vw * dpr);
    this.canvas.height = Math.round(vh * dpr);
    this.canvas.style.width = vw + 'px';
    this.canvas.style.height = vh + 'px';
    if (this.result && wasFitted) this.fit();
    else this.draw();
  }

  setResult(result, info) {
    this.result = result;
    this.info = info;
    this.hover = -1;
    this.fit();
  }

  clear() {
    this.result = null;
    this.info = null;
    this.hover = -1;
    this.draw();
  }

  /** 缩放到刚好铺满可视区 */
  fit() {
    if (!this.result) { this.draw(); return; }
    const { w, h } = this.result.cells;
    const pad = 26;
    let cell = Math.min((this.vw - pad * 2) / w, (this.vh - pad * 2) / h);
    cell = Math.max(this.minCell, Math.min(this.maxCell, cell));
    cell = Math.max(this.minCell, Math.floor(cell * 2) / 2); // 半像素步进，网格更清晰
    this.cell = cell;
    this.ox = Math.round((this.vw - w * cell) / 2);
    this.oy = Math.round((this.vh - h * cell) / 2);
    this._fitted = true;
    this.draw();
    this._emitView();
  }

  _emitView() {
    if (this.onViewChange) this.onViewChange(this.cell);
  }

  zoomAt(px, py, factor) {
    if (!this.result) return;
    const want = Math.max(this.minCell, Math.min(this.maxCell, this.cell * factor));
    if (Math.abs(want - this.cell) < 0.01) return;
    const gx = (px - this.ox) / this.cell;
    const gy = (py - this.oy) / this.cell;
    this.cell = want;
    this.ox = px - gx * want;
    this.oy = py - gy * want;
    this._fitted = false;
    this.requestDraw();
    this._emitView();
  }

  zoomCenter(factor) {
    this.zoomAt(this.vw / 2, this.vh / 2, factor);
  }

  panBy(dx, dy) {
    this.ox += dx;
    this.oy += dy;
    this._fitted = false;
    this.requestDraw();
  }

  /** 屏幕坐标 → 格索引，不在图上返回 -1 */
  cellAt(px, py) {
    if (!this.result) return -1;
    const c = Math.floor((px - this.ox) / this.cell);
    const r = Math.floor((py - this.oy) / this.cell);
    const { w, h } = this.result.cells;
    if (c < 0 || r < 0 || c >= w || r >= h) return -1;
    return r * w + c;
  }

  /** 格索引 → 该格在屏幕上的中心坐标 */
  cellCenter(i) {
    const { w } = this.result.cells;
    const c = i % w;
    const r = (i / w) | 0;
    return {
      x: this.ox + (c + 0.5) * this.cell,
      y: this.oy + (r + 0.5) * this.cell,
    };
  }

  setHover(i) {
    if (i === this.hover) return;
    this.hover = i;
    if (this.onHover) this.onHover(i);
    this.requestDraw();
  }

  requestDraw() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = 0;
      this.draw();
    });
  }

  draw() {
    const ctx = this.ctx;
    const { vw, vh, dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, vw, vh);
    if (!this.result || !this.info) return;

    const { w, h } = this.result.cells;
    const cell = this.cell;
    const ox = Math.round(this.ox);
    const oy = Math.round(this.oy);

    // 可见范围裁剪
    const c0 = Math.max(0, Math.floor((0 - ox) / cell) - 1);
    const c1 = Math.min(w, Math.ceil((vw - ox) / cell) + 1);
    const r0 = Math.max(0, Math.floor((0 - oy) / cell) - 1);
    const r1 = Math.min(h, Math.ceil((vh - oy) / cell) + 1);
    if (c1 <= c0 || r1 <= r0) return;

    drawPattern(ctx, this.result, this.info, {
      ox: ox + c0 * cell,
      oy: oy + r0 * cell,
      x0: c0,
      y0: r0,
      cols: c1 - c0,
      rows: r1 - r0,
      cell,
      showGrid: cell >= 3.2,
      showCodes: this.showCodes,
      showBoard: this.showBoard,
      boardSize: this.boardSize,
      showGridTiny: false,
    });

    // 悬停高亮
    if (this.hover >= 0 && this.hover < w * h) {
      const c = this.hover % w;
      const r = (this.hover / w) | 0;
      const x = ox + c * cell;
      const y = oy + r * cell;
      ctx.fillStyle = 'rgba(249,115,22,0.18)';
      ctx.fillRect(x, y, cell, cell);
      ctx.strokeStyle = '#f97316';
      ctx.lineWidth = Math.max(1.5, Math.min(3, cell * 0.12));
      ctx.strokeRect(x + 0.5, y + 0.5, cell - 1, cell - 1);
    }
  }
}
