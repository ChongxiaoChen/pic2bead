// app.js — 界面与交互：上传、裁切、参数、生成、手绘编辑、导出
import { PALETTES } from './palettes.generated.js';
import { buildCells, buildHistogram, quantize, compilePalette } from './quantize.js';
import { PatternView, makeRenderInfo, inkFor } from './render.js';
import { renderExportPNG, renderPlainPNG, printPattern, buildCSV, totalBeans, boardCount, usedColorCount, slotsByUsage } from './exports.js';
import { encodeProject, parseProject, buildPatternFromProject, remapEdits, projectFileName, sizeLabel } from './project.js';
import { DEMO_IMAGE } from './demo-image.js';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/* ------------------------------------------------------------------ */
/* 状态                                                                */
/* ------------------------------------------------------------------ */

const state = {
  img: null,
  imgName: '',
  crop: { x: 0, y: 0, w: 1, h: 1 },
  gridW: 104,
  gridH: 104,
  board: 52, // 底板规格：每块方形底板单边几格（29 / 52 / 78），默认 52 大板
  beadSize: 2.6, // 豆子规格（mm）：2.6 / 5 / 10，孔距按豆径估算成品尺寸，默认 2.6 迷你豆
  lockAspect: true,
  paletteId: PALETTES[0].id,
  k: 32,
  dither: 0,
  brightness: 1,
  contrast: 1,
  saturation: 1,
  bgMode: 'keep',
  bgColor: '#ffffff',
  bgTolerance: 12,
  result: null,
  tool: 'pan', // 默认拖动，避免想移动视野时误画
  brushSlot: 0,
  legendSort: 'count',
  edits: new Map(), // 格索引 → 色卡索引；-2 表示手动擦除
  undo: [],
  redo: [],
  baseIdx: null, // 自动生成、未手绘的原始图案（「清除手绘」用）
  baseCounts: null,
  viewDefault: null, // 生成 / 导入图纸时的画布视图快照（「恢复视图」用）
  stroke: null,
  busy: false,
  pending: false,
  genTimer: 0,
  projectTitle: '', // 图纸标题（保存 / 导入时用）
  imgDataURL: '', // 原图缩略副本，保存图纸时内嵌，避免重复压缩
};

const paletteCache = new Map();
function paletteById(id) {
  const entry = PALETTES.find((p) => p.id === id) || PALETTES[0];
  if (!paletteCache.has(entry.id)) paletteCache.set(entry.id, compilePalette(entry));
  return { entry, compiled: paletteCache.get(entry.id) };
}

let view = null;
let cropEditor = null;

/* ------------------------------------------------------------------ */
/* 小工具                                                              */
/* ------------------------------------------------------------------ */

let toastTimer = 0;
function toast(msg) {
  let el = $('#toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

function downloadBlob(blob, filename) {
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/* ------------------------------------------------------------------ */
/* 源图预览 + 裁切框                                                   */
/* ------------------------------------------------------------------ */

function sameCrop(a, b) {
  return ['x', 'y', 'w', 'h'].every(k => Math.abs(a[k] - b[k]) < 1e-9);
}

class CropEditor {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.wrap = canvas.parentElement;
    this.img = null;
    this.vw = 1;
    this.vh = 1;
    this.dpr = 1;
    this.disp = { x: 0, y: 0, w: 1, h: 1 };
    this.mode = null;
    this.corner = null;
    this.anchor = null;
    this.startCrop = null;
    this.startPt = null;
    this.onChange = null;
    this._ro = new ResizeObserver(() => this.resize());
    this._ro.observe(this.wrap);
    this._bind();
  }

  resize() {
    const rect = this.wrap.getBoundingClientRect();
    const vw = Math.max(1, Math.floor(rect.width));
    const vh = Math.max(1, Math.floor(rect.height));
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    if (vw === this.vw && vh === this.vh && dpr === this.dpr) return;
    this.vw = vw;
    this.vh = vh;
    this.dpr = dpr;
    this.canvas.width = Math.round(vw * dpr);
    this.canvas.height = Math.round(vh * dpr);
    this.canvas.style.width = vw + 'px';
    this.canvas.style.height = vh + 'px';
    this.draw();
  }

  setImage(img) {
    this.img = img;
    this.draw();
  }

  clear() {
    this.img = null;
    this.draw();
  }

  _layout() {
    if (!this.img) return;
    const pad = 10;
    const iw = this.img.width;
    const ih = this.img.height;
    const sc = Math.min((this.vw - pad * 2) / iw, (this.vh - pad * 2) / ih);
    const w = iw * sc;
    const h = ih * sc;
    this.disp = {
      x: Math.round((this.vw - w) / 2),
      y: Math.round((this.vh - h) / 2),
      w,
      h,
    };
  }

  _cropRect() {
    const c = state.crop;
    const d = this.disp;
    return { x: d.x + c.x * d.w, y: d.y + c.y * d.h, w: c.w * d.w, h: c.h * d.h };
  }

  draw() {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.vw, this.vh);
    if (!this.img) return;
    this._layout();
    const d = this.disp;

    // 底纹
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.12)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 2;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(d.x, d.y, d.w, d.h);
    ctx.restore();

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.img, d.x, d.y, d.w, d.h);

    const r = this._cropRect();
    const full = r.x <= d.x + 0.5 && r.y <= d.y + 0.5 && r.w >= d.w - 1 && r.h >= d.h - 1;

    if (!full) {
      ctx.fillStyle = 'rgba(9,9,11,0.55)';
      ctx.fillRect(d.x, d.y, d.w, Math.max(0, r.y - d.y));
      ctx.fillRect(d.x, r.y + r.h, d.w, Math.max(0, d.y + d.h - (r.y + r.h)));
      ctx.fillRect(d.x, r.y, Math.max(0, r.x - d.x), r.h);
      ctx.fillRect(r.x + r.w, r.y, Math.max(0, d.x + d.w - (r.x + r.w)), r.h);
    }

    // 三分线
    if (r.w > 40 && r.h > 40) {
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 1; i < 3; i++) {
        const xx = Math.round(r.x + (r.w * i) / 3) + 0.5;
        ctx.moveTo(xx, r.y);
        ctx.lineTo(xx, r.y + r.h);
        const yy = Math.round(r.y + (r.h * i) / 3) + 0.5;
        ctx.moveTo(r.x, yy);
        ctx.lineTo(r.x + r.w, yy);
      }
      ctx.stroke();
    }

    // 边框
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.strokeRect(r.x + 1, r.y + 1, Math.max(0, r.w - 2), Math.max(0, r.h - 2));
    ctx.strokeStyle = 'rgba(249,115,22,0.95)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(r.x + 0.75, r.y + 0.75, Math.max(0, r.w - 1.5), Math.max(0, r.h - 1.5));

    // 四角手柄
    const hs = 9;
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = 'rgba(249,115,22,0.95)';
    ctx.lineWidth = 1.5;
    for (const [hx, hy] of [
      [r.x, r.y],
      [r.x + r.w, r.y],
      [r.x, r.y + r.h],
      [r.x + r.w, r.y + r.h],
    ]) {
      ctx.beginPath();
      ctx.rect(hx - hs / 2, hy - hs / 2, hs, hs);
      ctx.fill();
      ctx.stroke();
    }

    // 尺寸标签
    if (this.img) {
      const pw = Math.round(state.crop.w * this.img.width);
      const ph = Math.round(state.crop.h * this.img.height);
      const text = `${pw} × ${ph} px`;
      ctx.font = '600 11px -apple-system, "Segoe UI", sans-serif';
      const tw = ctx.measureText(text).width + 12;
      const bx = clamp(r.x, d.x, d.x + d.w - tw);
      const by = r.y > d.y + 26 ? r.y - 24 : r.y + 6;
      ctx.fillStyle = 'rgba(24,24,27,0.82)';
      ctx.beginPath();
      const rr = 5;
      ctx.moveTo(bx + rr, by);
      ctx.arcTo(bx + tw, by, bx + tw, by + 18, rr);
      ctx.arcTo(bx + tw, by + 18, bx, by + 18, rr);
      ctx.arcTo(bx, by + 18, bx, by, rr);
      ctx.arcTo(bx, by, bx + tw, by, rr);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, bx + 6, by + 9.5);
    }
  }

  _pt(e) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  _frac(p) {
    const d = this.disp;
    return {
      x: clamp((p.x - d.x) / d.w, 0, 1),
      y: clamp((p.y - d.y) / d.h, 0, 1),
    };
  }

  _hitCorner(p) {
    const r = this._cropRect();
    const hit = 13;
    const corners = [
      ['nw', r.x, r.y],
      ['ne', r.x + r.w, r.y],
      ['sw', r.x, r.y + r.h],
      ['se', r.x + r.w, r.y + r.h],
    ];
    for (const [name, cx, cy] of corners) {
      if (Math.abs(p.x - cx) <= hit && Math.abs(p.y - cy) <= hit) return name;
    }
    return null;
  }

  _bind() {
    const cvs = this.canvas;

    cvs.addEventListener('pointerdown', (e) => {
      if (!this.img) return;
      if (e.button !== 0) return;
      const p = this._pt(e);
      const d = this.disp;
      if (p.x < d.x - 2 || p.y < d.y - 2 || p.x > d.x + d.w + 2 || p.y > d.y + d.h + 2) return;
      cvs.setPointerCapture(e.pointerId);

      this.startCrop = { ...state.crop };
      const corner = this._hitCorner(p);
      if (corner) {
        this.mode = 'resize';
        this.corner = corner;
      } else {
        const r = this._cropRect();
        const inside = p.x > r.x + 4 && p.x < r.x + r.w - 4 && p.y > r.y + 4 && p.y < r.y + r.h - 4;
        if (inside) {
          this.mode = 'move';
          this.startPt = p;
        } else {
          this.mode = 'new';
          this.anchor = this._frac(p);
          state.crop = { x: this.anchor.x, y: this.anchor.y, w: 0, h: 0 };
          this.draw();
        }
      }
      e.preventDefault();
    });

    cvs.addEventListener('pointermove', (e) => {
      if (!this.img) return;
      const p = this._pt(e);

      if (!this.mode) {
        // 光标反馈
        const corner = this._hitCorner(p);
        const r = this._cropRect();
        const inside = p.x > r.x + 4 && p.x < r.x + r.w - 4 && p.y > r.y + 4 && p.y < r.y + r.h - 4;
        cvs.style.cursor = corner
          ? corner === 'nw' || corner === 'se'
            ? 'nwse-resize'
            : 'nesw-resize'
          : inside
            ? 'move'
            : 'crosshair';
        return;
      }

      if (this.mode === 'new') {
        const f = this._frac(p);
        const x = Math.min(this.anchor.x, f.x);
        const y = Math.min(this.anchor.y, f.y);
        state.crop = { x, y, w: Math.abs(f.x - this.anchor.x), h: Math.abs(f.y - this.anchor.y) };
      } else if (this.mode === 'move') {
        const s = this.startCrop;
        const dx = (p.x - this.startPt.x) / this.disp.w;
        const dy = (p.y - this.startPt.y) / this.disp.h;
        state.crop = {
          x: clamp(s.x + dx, 0, 1 - s.w),
          y: clamp(s.y + dy, 0, 1 - s.h),
          w: s.w,
          h: s.h,
        };
      } else if (this.mode === 'resize') {
        const s = this.startCrop;
        const f = this._frac(p);
        let x0 = s.x;
        let y0 = s.y;
        let x1 = s.x + s.w;
        let y1 = s.y + s.h;
        if (this.corner.includes('w')) x0 = Math.min(f.x, x1 - 0.02);
        if (this.corner.includes('e')) x1 = Math.max(f.x, x0 + 0.02);
        if (this.corner.includes('n')) y0 = Math.min(f.y, y1 - 0.02);
        if (this.corner.includes('s')) y1 = Math.max(f.y, y0 + 0.02);
        state.crop = {
          x: clamp(x0, 0, 1),
          y: clamp(y0, 0, 1),
          w: clamp(x1, 0, 1) - clamp(x0, 0, 1),
          h: clamp(y1, 0, 1) - clamp(y0, 0, 1),
        };
      }
      this.draw();
      e.preventDefault();
    });

    const finish = (e) => {
      if (!this.mode) return;
      this.mode = null;
      if (state.crop.w < 0.02 || state.crop.h < 0.02) state.crop = { x: 0, y: 0, w: 1, h: 1 };
      if (this.onChange && !sameCrop(this.startCrop, state.crop)) this.onChange(true);
      if (e && e.pointerId !== undefined && cvs.hasPointerCapture(e.pointerId)) {
        cvs.releasePointerCapture(e.pointerId);
      }
    };
    cvs.addEventListener('pointerup', finish);
    cvs.addEventListener('pointercancel', finish);

    cvs.addEventListener('dblclick', () => {
      if (!this.img || sameCrop(state.crop, { x: 0, y: 0, w: 1, h: 1 })) return;
      state.crop = { x: 0, y: 0, w: 1, h: 1 };
      this.draw();
      if (this.onChange) this.onChange(true);
    });
  }
}

/* ------------------------------------------------------------------ */
/* 图片载入                                                            */
/* ------------------------------------------------------------------ */

// 防止较早选择的图片或图纸在解码较晚时覆盖用户的新选择。
let loadRevision = 0;

function loadImageElement(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片解码失败'));
    img.src = url;
  });
}

async function loadImageURL(url, name) {
  const revision = ++loadRevision;
  try {
    const img = await loadImageElement(url);
    if (revision === loadRevision) setImage(img, name || '');
  } catch (err) {
    if (revision === loadRevision) toast('这张图片打不开，换一张试试');
  }
}

function showImageUI(img, name) {
  $('#img-meta').textContent = `${img.width} × ${img.height} · ${name || '粘贴的图片'}`;
  $('#dropzone-hint').hidden = true;
  $('#btn-reset-crop').hidden = false;
  $('#btn-change-img').hidden = false;
  $('#src-canvas').hidden = false;
  $('#crop-hint').hidden = false;
}

function hideImageUI() {
  $('#img-meta').textContent = '未选择图片';
  $('#dropzone-hint').hidden = false;
  $('#btn-reset-crop').hidden = true;
  $('#btn-change-img').hidden = true;
  $('#src-canvas').hidden = true;
  $('#crop-hint').hidden = true;
}

/** 清掉原图与裁切（导入不含原图的图纸 / 新建时用） */
function clearImage() {
  state.img = null;
  state.imgName = '';
  state.imgDataURL = '';
  state.baseIdx = null;
  state.baseCounts = null;
  state.viewDefault = null;
  state.crop = { x: 0, y: 0, w: 1, h: 1 };
  if (cropEditor) cropEditor.clear();
  hideImageUI();
}

function setImage(img, name) {
  cancelAutosave();
  state.result = null;
  state.renderInfo = null;
  state.baseIdx = null;
  state.baseCounts = null;
  state.brushSlot = 0;
  state.img = img;
  state.imgName = name;
  state.imgDataURL = '';
  state.projectTitle = '';
  state.crop = { x: 0, y: 0, w: 1, h: 1 };
  clearEdits();

  showImageUI(img, name);
  cropEditor.setImage(img);

  // 默认格数：2 块底板宽，按裁切区域比例算高
  const B = state.board || MIN_BOARD;
  state.gridW = Math.min(2 * B, MAX_CELLS);
  state.gridH = gridHeightFor(state.gridW);
  syncGridInputs();
  scheduleGenerate(0);
}

// 拼豆常用三种方形底板：只用于分板橙线 / 打印分页 / 快选，宽高不再吸附倍数
const BOARD_SPECS = [
  { size: 29, cm: 14.5 }, // 中板，4 块拼起来约 29cm
  { size: 52, cm: 26 }, // 大板
  { size: 78, cm: 39 }, // 超大板
];
const BOARD_SIZES = BOARD_SPECS.map((s) => s.size);
const MIN_BOARD = Math.min(...BOARD_SIZES);
const MAX_CELLS = 156; // 单边最多 156 格（52×3 / 78×2 块板；29 板最多 ×5，所以 29×6 不再出现）

// 豆子规格：孔距 ≈ 豆径，成品边长 = 格数 × 豆径
const BEAD_SPECS = [
  { size: 2.6, label: '2.6mm 迷你豆' },
  { size: 5, label: '5mm 标准豆' },
  { size: 10, label: '10mm 大颗豆' },
];
const BEAD_VALUES = BEAD_SPECS.map((b) => b.size);
const DEFAULT_BEAD = 2.6;

// 「最多用几种豆子」的最小值：12/16/24 已去掉，从 32 起
const MIN_K = 32;

/** 当前豆子规格的孔距（cm/格） */
function beadPitchCm() {
  return (BEAD_VALUES.includes(state.beadSize) ? state.beadSize : DEFAULT_BEAD) / 10;
}

/** cm 数字 → 好看的字符串（整数不带小数点） */
function fmtCm(v) {
  const r = Math.round(v * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

/** 格数 → 成品边长（cm） */
function sizeCm(cells) {
  return fmtCm(cells * beadPitchCm());
}

/** 当前豆子规格的文字（导出 / 提示用） */
function beadLabel() {
  return `${BEAD_VALUES.includes(state.beadSize) ? state.beadSize : DEFAULT_BEAD}mm`;
}

/** 底板下拉里的 cm 数随豆子规格变化 */
function refreshBoardLabels() {
  const sel = $('#in-board');
  if (!sel) return;
  const names = { 29: '中板', 52: '大板', 78: '超大板' };
  for (const opt of Array.from(sel.options)) {
    const B = Number(opt.value);
    if (!BOARD_SIZES.includes(B)) continue;
    opt.textContent = `${B} × ${B} 格（${names[B] || '底板'}，约 ${sizeCm(B)}cm）`;
  }
}

/** 当前底板单边最多能拼几块（只用于下方的快选按钮） */
function maxBoardMult() {
  return Math.max(1, Math.floor(MAX_CELLS / (state.board || MIN_BOARD)));
}

/** 宽高统一的合法范围：8 ~ MAX_CELLS 格，不吸附底板倍数 */
function clampGrid(n) {
  const v = n === '' ? NaN : Number(n);
  return clamp(Math.round(Number.isFinite(v) ? v : state.board * 2), 8, MAX_CELLS);
}

/** 按裁切比例从宽算高（不吸附底板倍数） */
function gridHeightFor(gw) {
  const aspect = cropAspect();
  return clampGrid(Math.round(gw / Math.max(0.05, aspect)));
}

/** 按裁切比例从高算宽（不吸附底板倍数） */
function gridWidthFor(gh) {
  const aspect = cropAspect();
  return clampGrid(Math.round(gh * Math.max(0.05, aspect)));
}

function cropAspect() {
  if (!state.img) return 1;
  const { w, h } = state.crop;
  return (w * state.img.width) / Math.max(1, h * state.img.height);
}

/** 按当前底板重建「整块底板倍数」快选按钮，并同步宽高输入的范围 */
function renderBoardChips() {
  const B = state.board || MIN_BOARD;
  const max = maxBoardMult();
  const host = $('#grid-presets');
  if (host) {
    let html = '';
    for (let m = 1; m <= max; m++) {
      const n = B * m;
      html += `<button data-mult="${m}" title="宽度设为 ${n} 格（${B} 板 × ${m}）">${B}×${m}</button>`;
    }
    host.innerHTML = html;
  }
  for (const el of [$('#in-gridw'), $('#in-gridh')]) {
    if (!el) continue;
    el.min = '8';
    el.max = String(MAX_CELLS);
    el.step = '1';
  }
}

/** 宽正好等于「B×n」时点亮对应的快选按钮（快选只负责填宽高，不再约束吸附） */
function markGridPresets() {
  const B = state.board || MIN_BOARD;
  $$('#grid-presets button').forEach((b) => {
    const n = Number(b.dataset.mult) * B;
    b.classList.toggle('on', state.gridW === n);
  });
}

/* ------------------------------------------------------------------ */
/* 生成图纸                                                            */
/* ------------------------------------------------------------------ */

let analysisCanvas = null;
function getAnalysisCanvas(w, h) {
  if (!analysisCanvas) analysisCanvas = document.createElement('canvas');
  if (analysisCanvas.width !== w || analysisCanvas.height !== h) {
    analysisCanvas.width = w;
    analysisCanvas.height = h;
  }
  return analysisCanvas;
}

function clearEdits() {
  state.stroke = null;
  state.edits.clear();
  state.undo.length = 0;
  state.redo.length = 0;
  updateEditHint();
}

function updateEditHint() {
  const el = $('#edit-hint');
  if (!el) return;
  const n = state.edits.size;
  el.hidden = n === 0;
  if (n) el.querySelector('span').textContent = `已手绘 ${n} 格`;
}

function scheduleGenerate(delay = 220) {
  clearTimeout(state.genTimer);
  if (!state.img) return;
  state.genTimer = setTimeout(() => generate(), delay);
}

async function generate() {
  const img = state.img;
  if (!img) return;
  if (state.busy) {
    state.pending = true;
    return;
  }
  state.busy = true;
  setBusy(true);
  // 让忙碌遮罩先画出来再开始算；后台标签页里 rAF 可能被节流，用计时器兜底
  await new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    requestAnimationFrame(() => requestAnimationFrame(finish));
    setTimeout(finish, 120);
  });
  try {
    if (img !== state.img) return; // 等待绘制时可能已新建或导入别的图纸
    const res = computePattern();
    if (res) {
      state.result = res;
      state.edits = res.edits;
      state.stroke = null;
      updateEditHint();
      state.baseIdx = res.baseIdx;
      state.baseCounts = res.baseCounts;
      state.undo.length = 0;
      state.redo.length = 0;
      if (!res.counts[state.brushSlot]) state.brushSlot = Math.max(0, res.counts.findIndex(n => n > 0));
      const info = makeRenderInfo(res);
      view.boardSize = state.board;
      view.setResult(res, info);
      captureViewDefault();
      state.renderInfo = info;
      $('#empty-state').hidden = true;
      renderLegend();
      updateBrush();
      updateExportEnabled();
      scheduleAutosave(800); // 生成后自动存一份，刷新页面不会白做
      // 小屏时侧栏图例不需要自动滚
    } else {
      state.result = null;
      state.renderInfo = null;
      state.baseIdx = null;
      state.baseCounts = null;
      clearEdits();
      view.clear();
      $('#legend-summary').textContent = '';
      updateBrush();
      $('#legend').innerHTML = '<p class="muted small">抠图后没有剩余内容</p>';
      updateExportEnabled();
    }
    syncSizeHint();
  } catch (err) {
    console.error(err);
    toast('生成失败：' + (err && err.message ? err.message : '未知错误'));
  } finally {
    state.busy = false;
    setBusy(false);
    if (state.pending) {
      state.pending = false;
      scheduleGenerate(60);
    }
  }
}

// 每张原图只缓存最近的一组采样结果。切换色卡、色数或抖动无需再读画布。
const analysisCache = new WeakMap();
function analyzeImage(img, gw, gh) {
  const iw = img.width;
  const ih = img.height;
  const cr = state.crop;
  const sx = cr.x * iw;
  const sy = cr.y * ih;
  const sw = Math.max(1, cr.w * iw);
  const sh = Math.max(1, cr.h * ih);
  const key = [sx, sy, sw, sh, gw, gh, state.brightness, state.contrast, state.saturation,
    state.bgMode, state.bgColor, state.bgTolerance].join('|');
  const cached = analysisCache.get(img);
  if (cached?.key === key) return cached;

  const longSide = Math.max(sw, sh);
  const target = clamp(Math.max(gw, gh) * 3, 720, 1600);
  const scale = Math.min(1, target / longSide);
  // 小图直接由面积采样器放大，避免浏览器先插值制造不存在的过渡色。
  const aw = Math.max(1, Math.round(sw * scale));
  const ah = Math.max(1, Math.round(sh * scale));

  const cvs = getAnalysisCanvas(aw, ah);
  const actx = cvs.getContext('2d', { willReadFrequently: true });
  actx.setTransform(1, 0, 0, 1, 0, 0);
  actx.clearRect(0, 0, aw, ah);
  actx.imageSmoothingEnabled = true;
  actx.imageSmoothingQuality = 'high';
  actx.drawImage(img, sx, sy, sw, sh, 0, 0, aw, ah);
  const { data } = actx.getImageData(0, 0, aw, ah);

  const cells = buildCells({
    data,
    width: aw,
    height: ah,
    gridW: gw,
    gridH: gh,
    brightness: state.brightness,
    contrast: state.contrast,
    saturation: state.saturation,
    bgMode: state.bgMode,
    bgColor: hexToRgbArr(state.bgColor),
    bgTolerance: state.bgTolerance,
    emptyThreshold: 0.5,
  });

  const analysis = { key, cells, hist: buildHistogram(cells) };
  analysisCache.set(img, analysis);
  return analysis;
}

function computePattern() {
  const gw = state.gridW, gh = state.gridH;
  const { cells, hist } = analyzeImage(state.img, gw, gh);
  const { entry, compiled } = paletteById(state.paletteId);
  const edits = remapEdits(state.edits, state.result?.palette || [], compiled, state.k);
  const reserved = new Set(edits.values());
  reserved.delete(-2);
  const q = quantize(cells, hist, compiled, state.k, state.dither / 100, reserved);
  if (!q.colors.length) return null;

  // 按用量排序，画笔默认落在用得最多的颜色上
  const order = q.counts.map((c, i) => i).sort((a, b) => q.counts[b] - q.counts[a]);
  const remap = new Int16Array(order.length);
  order.forEach((oldSlot, newSlot) => (remap[oldSlot] = newSlot));
  const idx = new Int16Array(gw * gh);
  for (let i = 0; i < idx.length; i++) {
    idx[i] = q.idx[i] < 0 ? -1 : remap[q.idx[i]];
  }
  const colors = order.map((oldSlot) => q.colors[oldSlot]);
  const counts = order.map((oldSlot) => q.counts[oldSlot]);

  // 重新配色时若为手绘预留过色号，清除手绘要解除约束重算。其他情况直接恢复快照。
  const baseIdx = reserved.size ? null : idx.slice();
  const baseCounts = reserved.size ? null : counts.slice();

  // 把手绘痕迹贴回去
  if (edits.size) {
    const slotOf = new Map();
    colors.forEach((pi, s) => slotOf.set(pi, s));
    for (const [i, pi] of edits) {
      if (i >= idx.length) continue;
      if (pi === -2) {
        idx[i] = -1;
      } else {
        const s = slotOf.get(pi);
        if (s !== undefined) idx[i] = s;
      }
    }
    counts.fill(0);
    for (let i = 0; i < idx.length; i++) if (idx[i] >= 0) counts[idx[i]]++;
  }

  return {
    cells,
    palette: compiled,
    paletteEntry: entry,
    paletteId: entry.id,
    idx,
    colors,
    counts,
    edits,
    baseIdx,
    baseCounts,
    gridW: gw,
    gridH: gh,
  };
}

function hexToRgbArr(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = m ? parseInt(m[1], 16) : 0xffffff;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function setBusy(on) {
  $('#busy').hidden = !on;
}

/* ------------------------------------------------------------------ */
/* 图例（豆子清单）                                                    */
/* ------------------------------------------------------------------ */

function renderLegend() {
  const r = state.result;
  const el = $('#legend');
  if (!r || !r.colors.length) {
    el.innerHTML = '<p class="muted small">生成后显示</p>';
    $('#legend-summary').textContent = '';
    return;
  }
  const used = usedColorCount(r);
  const total = totalBeans(r);
  $('#legend-summary').textContent = used ? `${used} 种颜色 · ${total} 颗` : '';
  if (!used) {
    el.innerHTML = '<p class="muted small">没有用到的颜色</p>';
    return;
  }

  // 只列数量 > 0 的颜色；slot 仍是原始下标，画笔选中用的就是它
  const items = slotsByUsage(r).map(({ slot, pi }) => ({ pi, s: slot }));
  if (state.legendSort === 'code') {
    items.sort((a, b) => {
      const ca = r.palette[a.pi].code;
      const cb = r.palette[b.pi].code;
      return ca.localeCompare(cb, 'en', { numeric: true });
    });
  }

  const html = items
    .map(({ pi, s }) => {
      const p = r.palette[pi];
      const on = s === state.brushSlot ? ' on' : '';
      return `<button class="legend-row${on}" data-slot="${s}" title="${p.code} · ${p.hex} · ${r.counts[s]} 颗">
        <i style="background:${p.hex};color:${inkFor(p.hex)}"></i>
        <span class="lg-code">${p.code}</span>
        <span class="lg-cnt">${r.counts[s]}</span>
      </button>`;
    })
    .join('');
  el.innerHTML = html;
}

function refreshCounts() {
  const r = state.result;
  if (!r) return;
  syncSizeHint();
  const slots = slotsByUsage(r);
  const used = slots.length;
  const rows = $$('#legend .legend-row');
  if (!used || used !== rows.length || rows.some((row, i) => {
    const s = Number(row.dataset.slot);
    return !r.counts[s] || (state.legendSort === 'count' && slots[i].slot !== s);
  })) {
    // 颜色用完、恢复或按数量排序发生变化时，重建清单。
    renderLegend();
  } else {
    rows.forEach((row) => {
      const s = Number(row.dataset.slot);
      const cnt = row.querySelector('.lg-cnt');
      if (cnt) cnt.textContent = String(r.counts[s]);
      row.title = `${r.palette[r.colors[s]].code} · ${r.palette[r.colors[s]].hex} · ${r.counts[s]} 颗`;
    });
    $('#legend-summary').textContent = `${used} 种颜色 · ${totalBeans(r)} 颗`;
  }
}

function selectBrushSlot(s) {
  if (!state.result || s < 0 || s >= state.result.colors.length) return;
  state.brushSlot = s;
  $$('#legend .legend-row').forEach((row) => {
    row.classList.toggle('on', Number(row.dataset.slot) === s);
  });
  updateBrush();
  if (state.tool !== 'brush') setTool('brush');
}

function updateBrush() {
  const r = state.result;
  const wrap = $('#brush-preview');
  if (!r || !r.colors.length) {
    wrap.querySelector('.sw').style.background = 'transparent';
    wrap.querySelector('.code').textContent = '—';
    return;
  }
  const p = r.palette[r.colors[state.brushSlot]];
  wrap.querySelector('.sw').style.background = p.hex;
  wrap.querySelector('.code').textContent = p.code;
}


function updateExportEnabled() {
  const on = !!state.result;
  $$('[data-export]').forEach((b) => (b.disabled = !on));
  const newBtn = $('#btn-new-project');
  if (newBtn) newBtn.hidden = !on;
}

/* ------------------------------------------------------------------ */
/* 手绘编辑                                                            */
/* ------------------------------------------------------------------ */

function setTool(tool) {
  state.tool = tool;
  $$('.tool').forEach((b) => b.classList.toggle('on', b.dataset.tool === tool));
  const cvs = $('#pattern-canvas');
  const cursors = { brush: 'crosshair', eraser: 'cell', picker: 'copy', pan: 'grab' };
  cvs.style.cursor = cursors[tool] || 'default';
}

function paintCell(i, slot) {
  const r = state.result;
  if (!r || i < 0 || i >= r.idx.length) return;
  const from = r.idx[i];
  if (from === slot) return;
  const prevEdit = state.edits.has(i) ? state.edits.get(i) : undefined;
  r.idx[i] = slot;
  if (from >= 0) r.counts[from]--;
  if (slot >= 0) r.counts[slot]++;
  const palIdx = slot < 0 ? -2 : r.colors[slot];
  state.edits.set(i, palIdx);
  if (!state.stroke) state.stroke = { items: [] };
  state.stroke.items.push({ i, from, to: slot, prevEdit });
  view.requestDraw();
  updateEditHint();
}

function endStroke() {
  if (state.stroke && state.stroke.items.length) {
    state.undo.push(state.stroke);
    if (state.undo.length > 300) state.undo.shift();
    state.redo.length = 0;
    refreshCounts();
    scheduleAutosave(900);
  }
  state.stroke = null;
}

function undo() {
  const s = state.undo.pop();
  if (!s || !state.result) return;
  const r = state.result;
  for (let k = s.items.length - 1; k >= 0; k--) {
    const it = s.items[k];
    if (it.from >= 0) r.counts[it.from]++;
    if (r.idx[it.i] >= 0) r.counts[r.idx[it.i]]--;
    r.idx[it.i] = it.from;
    if (it.prevEdit === undefined) state.edits.delete(it.i);
    else state.edits.set(it.i, it.prevEdit);
  }
  state.redo.push(s);
  view.requestDraw();
  refreshCounts();
  updateEditHint();
  scheduleAutosave(900);
}

function redo() {
  const s = state.redo.pop();
  if (!s || !state.result) return;
  const r = state.result;
  for (const it of s.items) {
    if (r.idx[it.i] >= 0) r.counts[r.idx[it.i]]--;
    if (it.to >= 0) r.counts[it.to]++;
    r.idx[it.i] = it.to;
    state.edits.set(it.i, it.to < 0 ? -2 : r.colors[it.to]);
  }
  state.undo.push(s);
  view.requestDraw();
  refreshCounts();
  updateEditHint();
  scheduleAutosave(900);
}

/** 用生成时存下的快照瞬间还原（没有快照返回 false） */
function restoreFromBase() {
  const r = state.result;
  if (!r || !state.baseIdx || state.baseIdx.length !== r.idx.length) return false;
  r.idx.set(state.baseIdx);
  r.counts = state.baseCounts.slice();
  clearEdits();
  refreshCounts();
  view.requestDraw();
  scheduleAutosave(600);
  return true;
}

/** 清掉所有手绘，恢复成自动生成时的原始图纸 */
function restoreOriginal() {
  const r = state.result;
  if (!r) return;
  const n = state.edits.size;
  if (!n) {
    toast('现在就是自动生成的原始图纸，没有手绘改动');
    return;
  }
  if (!window.confirm(`要清除 ${n} 格手绘改动、恢复成自动生成的图纸吗？`)) return;
  // 优先用生成时存下的快照，瞬间还原
  if (restoreFromBase()) {
    toast('已恢复成自动生成的原始图纸');
    return;
  }
  // 导入的图纸没有快照：有原图就按当前参数重新生成，没有只能逐步撤销
  if (state.img) {
    clearEdits();
    generate();
    toast('已清除手绘，正在重新生成原始图纸…');
    return;
  }
  toast('这张图纸没有原图，无法重新生成；可以用 Ctrl+Z 逐步撤销');
}

/* ------------------------------------------------------------------ */
/* 图纸视图交互                                                        */
/* ------------------------------------------------------------------ */

/** 记住当前画布视图（生成 / 导入图纸后立即调用） */
function captureViewDefault() {
  if (!state.result) {
    state.viewDefault = null;
    return;
  }
  state.viewDefault = { cell: view.cell, ox: view.ox, oy: view.oy, w: view.vw, h: view.vh };
}

/** 把画布上的图纸恢复成刚生成时的位置和大小（拖乱 / 缩放乱了就用它） */
function restoreView() {
  if (!state.result) {
    toast('先生成一张图纸');
    return;
  }
  const d = state.viewDefault;
  if (!d || d.w !== view.vw || d.h !== view.vh) {
    // 没快照或窗口尺寸变了：重新适应窗口
    view.fit();
    return;
  }
  view.cell = d.cell;
  view.ox = d.ox;
  view.oy = d.oy;
  view._fitted = true; // 之后再改窗口大小时照常自适应
  view.requestDraw();
  view._emitView();
}

function bindPatternCanvas() {
  const cvs = $('#pattern-canvas');
  const tooltip = $('#tooltip');
  let panning = null;
  let painting = false;
  let lastCell = -1;
  let spaceDown = false;

  const localPt = (e) => {
    const rect = cvs.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  view.onHover = (i) => {
    const r = state.result;
    if (i < 0 || !r) {
      tooltip.hidden = true;
      return;
    }
    const c = i % r.gridW;
    const row = (i / r.gridW) | 0;
    const slot = r.idx[i];
    const code = slot >= 0 ? r.palette[r.colors[slot]].code : '空';
    tooltip.textContent = `${code} · 第 ${row + 1} 行 第 ${c + 1} 列`;
    const pt = view.cellCenter(i);
    tooltip.hidden = false;
    const w = tooltip.offsetWidth;
    const h = tooltip.offsetHeight;
    let x = pt.x + view.cell * 0.5 + 12;
    let y = pt.y - h - 10;
    if (x + w > view.vw - 6) x = pt.x - w - 12;
    if (y < 4) y = pt.y + view.cell + 10;
    tooltip.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  };

  view.onViewChange = () => {
    $('#zoom-label').textContent = `${view.cell.toFixed(0)} px/格`;
  };

  const pickColor = (i) => {
    const r = state.result;
    if (!r) return;
    const slot = r.idx[i];
    if (slot >= 0) selectBrushSlot(slot);
  };

  cvs.addEventListener('contextmenu', (e) => e.preventDefault());

  cvs.addEventListener('pointerdown', (e) => {
    if (!state.result) return;
    cvs.focus();
    const p = localPt(e);
    const isPan = e.button === 1 || state.tool === 'pan' || spaceDown;
    if (isPan) {
      panning = { x: e.clientX, y: e.clientY };
      cvs.setPointerCapture(e.pointerId);
      cvs.style.cursor = 'grabbing';
      e.preventDefault();
      return;
    }
    const i = view.cellAt(p.x, p.y);
    if (i < 0) return;

    if (state.tool === 'picker' || e.altKey) {
      pickColor(i);
      return;
    }

    if (e.button === 2) {
      // 右键 = 橡皮
      painting = true;
      lastCell = -1;
      state.stroke = { items: [] };
      paintCell(i, -1);
      lastCell = i;
      cvs.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button !== 0) return;

    if (state.tool === 'eraser') {
      painting = true;
      lastCell = -1;
      state.stroke = { items: [] };
      paintCell(i, -1);
      lastCell = i;
      cvs.setPointerCapture(e.pointerId);
      return;
    }

    painting = true;
    lastCell = -1;
    state.stroke = { items: [] };
    paintCell(i, state.brushSlot);
    lastCell = i;
    cvs.setPointerCapture(e.pointerId);
    e.preventDefault();
  });

  cvs.addEventListener('pointermove', (e) => {
    const p = localPt(e);
    if (panning) {
      view.panBy(e.clientX - panning.x, e.clientY - panning.y);
      panning = { x: e.clientX, y: e.clientY };
      return;
    }
    const i = view.cellAt(p.x, p.y);
    view.setHover(i);
    if (painting && i >= 0 && i !== lastCell) {
      const slot = state.tool === 'eraser' || e.buttons === 2 ? -1 : state.brushSlot;
      paintCell(i, slot);
      lastCell = i;
    }
  });

  const stop = (e) => {
    if (panning) {
      panning = null;
      cvs.style.cursor = state.tool === 'pan' ? 'grab' : 'crosshair';
    }
    if (painting) {
      painting = false;
      lastCell = -1;
      endStroke();
    }
    if (e && e.pointerId !== undefined && cvs.hasPointerCapture(e.pointerId)) {
      cvs.releasePointerCapture(e.pointerId);
    }
  };
  cvs.addEventListener('pointerup', stop);
  cvs.addEventListener('pointercancel', stop);
  cvs.addEventListener('pointerleave', () => {
    if (!painting && !panning) view.setHover(-1);
  });

  cvs.addEventListener(
    'wheel',
    (e) => {
      if (!state.result) return;
      e.preventDefault();
      const p = localPt(e);
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      view.zoomAt(p.x, p.y, factor);
    },
    { passive: false }
  );

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && !e.repeat) {
      const tag = (e.target && e.target.tagName) || '';
      if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
        spaceDown = true;
        cvs.style.cursor = 'grab';
        e.preventDefault();
      }
    }
  });
  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') {
      spaceDown = false;
      cvs.style.cursor = state.tool === 'pan' ? 'grab' : 'crosshair';
    }
  });
}

/* ------------------------------------------------------------------ */
/* 导出                                                                */
/* ------------------------------------------------------------------ */

function buildMeta() {
  const r = state.result;
  const raw = state.projectTitle || (state.imgName ? state.imgName.replace(/\.[^.]+$/, '') : '拼豆图纸');
  return {
    title: raw.slice(0, 40),
    paletteLabel: r.paletteEntry.label,
    boardSize: state.board,
    beadSize: BEAD_VALUES.includes(state.beadSize) ? state.beadSize : DEFAULT_BEAD,
    created: stamp(),
  };
}

function exportPNG() {
  const r = state.result;
  if (!r) return;
  const meta = buildMeta();
  const info = state.renderInfo || makeRenderInfo(r);
  const cvs = renderExportPNG(r, info, meta);
  const filename = `${meta.title}-${r.gridW}x${r.gridH}-${usedColorCount(r)}色.png`;
  cvs.toBlob((blob) => {
    if (blob) downloadBlob(blob, filename);
    else toast('导出失败，画布太大了');
  }, 'image/png');
  toast('正在导出 PNG…');
}

function exportPlain() {
  const r = state.result;
  if (!r) return;
  const meta = buildMeta();
  const info = state.renderInfo || makeRenderInfo(r);
  const cvs = renderPlainPNG(r, info);
  const filename = `${meta.title}-${r.gridW}x${r.gridH}-纯净图.png`;
  cvs.toBlob((blob) => {
    if (!blob) {
      toast('导出失败，画布太大了');
      return;
    }
    downloadBlob(blob, filename);
    toast('纯净图纸已导出：把这张图导入拼豆大王等 App，再按提示对齐网格、核对色号');
  }, 'image/png');
  toast('正在导出纯净图纸…');
}

function exportCSV() {
  const r = state.result;
  if (!r) return;
  const csv = buildCSV(r);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const meta = buildMeta();
  downloadBlob(blob, `${meta.title}-${r.gridW}x${r.gridH}-清单.csv`);
  toast('清单已导出');
}

/* ------------------------------------------------------------------ */
/* 图纸项目：保存 / 导入 / 自动保存                                     */
/* ------------------------------------------------------------------ */

const AUTOSAVE_KEY = 'bead-pattern:autosave:v1';
const AUTOSAVE_LIMIT = 4.8 * 1024 * 1024; // localStorage 一般 5MB，留点余量
let autosaveTimer = 0;

function baseTitle() {
  const raw = state.projectTitle || (state.imgName ? state.imgName.replace(/\.[^.]+$/, '') : '拼豆图纸');
  return (raw || '拼豆图纸').slice(0, 40);
}

function collectSettings() {
  return {
    paletteId: state.paletteId,
    k: state.k,
    gridW: state.gridW,
    gridH: state.gridH,
    board: state.board,
    beadSize: state.beadSize,
    lockAspect: state.lockAspect,
    dither: state.dither,
    brightness: state.brightness,
    contrast: state.contrast,
    saturation: state.saturation,
    bgMode: state.bgMode,
    bgColor: state.bgColor,
    bgTolerance: state.bgTolerance,
    showCodes: view ? view.showCodes : true,
    showBoard: view ? view.showBoard : true,
    legendSort: state.legendSort,
  };
}

/** 当前色卡最多能用的颜色数（上限就是这张色卡的全部颜色） */
function kMax() {
  return Math.max(2, paletteById(state.paletteId).compiled.length);
}

/** 同步「最多用几种豆子」：滑杆上限跟着色卡走、chip 高亮 */
function syncKControls() {
  const maxK = kMax();
  const input = $('#in-k');
  if (input) {
    input.min = String(MIN_K);
    input.max = String(maxK);
    input.value = String(clamp(state.k, MIN_K, maxK));
  }
  const out = $('#out-k');
  if (out) out.textContent = String(state.k);
  $$('#k-chips button').forEach((b) => {
    const isAll = b.dataset.k === 'all';
    const on = isAll ? state.k >= maxK : Number(b.dataset.k) === state.k;
    b.classList.toggle('on', on);
    // 换到颜色更少的色卡时，超出上限的 chip 直接禁用
    b.disabled = !isAll && Number(b.dataset.k) > maxK;
  });
}

/** 把（已规整的）设置写回 state 与界面控件；不会触发重新生成 */
function applySettings(s) {
  const { entry, compiled } = paletteById(s.paletteId);
  const maxK = Math.max(MIN_K, compiled.length);
  state.paletteId = entry.id;
  state.k = clamp(Math.round(s.k), MIN_K, maxK);
  const b0 = Math.round(Number(s.board));
  state.board = BOARD_SIZES.includes(b0) ? b0 : MIN_BOARD;
  const bead = Number(s.beadSize);
  state.beadSize = BEAD_VALUES.includes(bead) ? bead : DEFAULT_BEAD;
  state.gridW = clampGrid(s.gridW);
  state.gridH = clampGrid(s.gridH);
  state.lockAspect = !!s.lockAspect;
  state.dither = clamp(Math.round(s.dither), 0, 100);
  state.brightness = clamp(s.brightness, 0.5, 1.5);
  state.contrast = clamp(s.contrast, 0.5, 1.5);
  state.saturation = clamp(s.saturation, 0, 2);
  state.bgMode = s.bgMode;
  state.bgColor = s.bgColor;
  state.bgTolerance = clamp(Math.round(s.bgTolerance), 2, 40);
  state.legendSort = s.legendSort;
  if (view) {
    view.showCodes = !!s.showCodes;
    view.showBoard = !!s.showBoard;
    view.boardSize = state.board;
    view.requestDraw();
  }
  syncControls();
}

/** 把 state 同步到所有表单控件（导入后一次性刷新界面） */
function syncControls() {
  const setText = (sel, txt) => {
    const el = $(sel);
    if (el) el.textContent = txt;
  };
  const setVal = (sel, v) => {
    const el = $(sel);
    if (el) el.value = String(v);
  };

  setVal('#in-palette', state.paletteId);
  setVal('#in-board', state.board);
  setVal('#in-bead', state.beadSize);
  refreshBoardLabels();
  renderBoardChips();
  setVal('#in-gridw', state.gridW);
  setVal('#in-gridh', state.gridH);
  markGridPresets();
  syncSizeHint();
  const lock = $('#in-lock');
  if (lock) lock.checked = state.lockAspect;

  syncKControls();

  setVal('#in-brightness', Math.round(state.brightness * 100));
  setText('#out-brightness', `${Math.round(state.brightness * 100)}%`);
  setVal('#in-contrast', Math.round(state.contrast * 100));
  setText('#out-contrast', `${Math.round(state.contrast * 100)}%`);
  setVal('#in-saturation', Math.round(state.saturation * 100));
  setText('#out-saturation', `${Math.round(state.saturation * 100)}%`);

  const bg = $('#in-bgmode');
  if (bg) bg.value = state.bgMode;
  const keyRow = $('#bg-key-row');
  if (keyRow) keyRow.hidden = state.bgMode !== 'key';
  const tolField = $('#bg-tol-field');
  if (tolField) tolField.hidden = state.bgMode !== 'key';
  setVal('#in-bgcolor', state.bgColor);
  setText('#out-bgcolor', state.bgColor.toUpperCase());
  setVal('#in-bgtol', state.bgTolerance);
  setText('#out-bgtol', state.bgTolerance);

  setVal('#in-dither', state.dither);
  setText('#out-dither', state.dither === 0 ? '关' : `${state.dither}%`);

  const codes = $('#in-show-codes');
  if (codes) codes.checked = !!(view && view.showCodes);
  const board = $('#in-show-board');
  if (board) board.checked = !!(view && view.showBoard);
  setText('#btn-legend-sort', state.legendSort === 'count' ? '按数量 ↓' : '按色号 ↑');
}

/** 原图 → 可内嵌的 dataURL（保留透明底，照片走 JPEG 压小） */
function imageToDataURL(img) {
  if (state.imgDataURL) return state.imgDataURL;
  const maxSide = 1600;
  const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const cvs = document.createElement('canvas');
  cvs.width = w;
  cvs.height = h;
  const ctx = cvs.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);
  let hasAlpha = false;
  try {
    const px = ctx.getImageData(0, 0, w, h).data;
    for (let i = 3; i < px.length; i += 4) {
      if (px[i] < 255) {
        hasAlpha = true;
        break;
      }
    }
  } catch {
    hasAlpha = true;
  }
  const url = hasAlpha ? cvs.toDataURL('image/png') : cvs.toDataURL('image/jpeg', 0.88);
  state.imgDataURL = url;
  return url;
}

function buildProjectPayload(includeImage) {
  const r = state.result;
  if (!r) throw new Error('还没有图纸');
  let image = null;
  if (includeImage && state.img) {
    const dataUrl = imageToDataURL(state.img);
    image = { dataUrl, width: state.img.width, height: state.img.height, name: state.imgName };
  }
  return encodeProject({
    title: baseTitle(),
    settings: collectSettings(),
    crop: state.crop,
    pattern: {
      w: r.gridW,
      h: r.gridH,
      idx: r.idx,
      colors: r.colors,
      edits: state.edits,
      palette: r.palette,
    },
    image,
  });
}

function exportProject() {
  const r = state.result;
  if (!r) {
    toast('先生成一张图纸再保存');
    return;
  }
  try {
    const raw = buildProjectPayload(true);
    const text = JSON.stringify(raw);
    const name = projectFileName(raw.title, r.gridW, r.gridH);
    downloadBlob(new Blob([text], { type: 'application/json' }), name);
    toast(`图纸已保存：${name}（${sizeLabel(text.length)}）`);
  } catch (err) {
    toast('保存失败：' + (err && err.message ? err.message : '未知错误'));
  }
}

/** 把图纸文件内容应用到界面；返回 { result, edits, unknown } */
async function applyProjectText(text, revision = ++loadRevision) {
  const p = parseProject(text);
  const { entry, compiled } = paletteById(p.settings.paletteId);
  const built = buildPatternFromProject(p.pattern, compiled, entry);

  // 附图是可选的。先完整解码再提交状态，损坏的附图不影响格点和手绘。
  let img = null;
  if (p.image) {
    try {
      img = await loadImageElement(p.image.dataUrl);
    } catch (err) {
      console.warn('图纸中的原图无法读取，保留已保存的格点', err);
    }
  }
  if (revision !== loadRevision) return null;
  clearTimeout(state.genTimer);
  cancelAutosave();
  state.pending = false;
  state.stroke = null;
  applySettings(p.settings);
  if (img) {
    state.img = img;
    state.imgDataURL = p.image.dataUrl;
    state.imgName = p.image.name || '导入图纸';
    state.crop = p.crop;
    showImageUI(img, state.imgName);
    cropEditor.setImage(img);
    requestAnimationFrame(() => cropEditor.draw());
  } else {
    clearImage();
    state.crop = p.crop;
  }

  const res = built.result;
  state.result = res;
  // 导入的图纸本身可能带手绘，无法还原未编辑版本；有原图时「清除手绘」会按当前参数重新生成
  state.baseIdx = null;
  state.baseCounts = null;
  // 以图纸本身的格数为准，避免文件里的设置与图案尺寸不一致
  state.gridW = res.gridW;
  state.gridH = res.gridH;
  state.projectTitle = p.title && p.title !== '拼豆图纸' ? p.title : '';
  state.undo.length = 0;
  state.redo.length = 0;
  state.edits = built.edits;
  state.brushSlot = 0;
  const info = makeRenderInfo(res);
  state.renderInfo = info;
  view.setResult(res, info);
  requestAnimationFrame(() => {
    if (state.result !== res) return;
    view.fit(); // 恢复自动保存时布局可能还没算好
    captureViewDefault();
  });
  $('#empty-state').hidden = true;
  renderLegend();
  updateBrush();
  updateEditHint();
  updateExportEnabled();
  syncControls();
  scheduleAutosave(600);
  return built;
}

async function importProjectFile(file) {
  if (!file) return;
  if (!/\.json$/i.test(file.name || '') && file.type !== 'application/json') {
    toast('请选择 .json 图纸文件');
    return;
  }
  if (file.size > 32 * 1024 * 1024) {
    toast('图纸文件太大（超过 32 MB）');
    return;
  }
  const revision = ++loadRevision;
  try {
    const text = await file.text();
    if (revision !== loadRevision) return;
    const built = await applyProjectText(text, revision);
    if (!built) return;
    const res = built.result;
    const total = res.counts.reduce((a, b) => a + b, 0);
    const extra = built.unknown.length ? ` · ${built.unknown.length} 色为自定义色` : '';
    toast(`已打开图纸：${res.gridW}×${res.gridH} 格 · 用到 ${usedColorCount(res)} 种颜色 · ${total} 颗${extra}`);
  } catch (err) {
    if (revision === loadRevision) toast('图纸打开失败：' + (err && err.message ? err.message : '格式不对'));
  }
}

function newProject() {
  if (state.result && !window.confirm('新建会清空当前图纸（含手绘修改），确定吗？')) return;
  ++loadRevision;
  clearTimeout(state.genTimer);
  state.pending = false;
  clearAutosave();
  state.result = null;
  state.renderInfo = null;
  state.projectTitle = '';
  state.undo.length = 0;
  state.redo.length = 0;
  state.brushSlot = 0;
  clearEdits();
  clearImage();
  syncSizeHint();
  view.clear();
  $('#empty-state').hidden = false;
  $('#legend').innerHTML = '<p class="muted small">生成后显示</p>';
  $('#legend-summary').textContent = '';
  updateBrush();
  updateExportEnabled();
  toast('已新建空白图纸');
}

/* ---------------- 自动保存（localStorage） ---------------- */

function cancelAutosave() {
  clearTimeout(autosaveTimer);
  autosaveTimer = 0;
}

function scheduleAutosave(delay = 1200) {
  if (!state.result) return;
  cancelAutosave();
  autosaveTimer = setTimeout(saveAutosave, delay);
}

function saveAutosave() {
  cancelAutosave();
  if (!state.result) return;
  // 先带原图存；超过 localStorage 容量就退化成不含原图
  for (const includeImage of [true, false]) {
    try {
      if (includeImage && state.imgDataURL.length > AUTOSAVE_LIMIT) continue;
      const text = JSON.stringify(buildProjectPayload(includeImage));
      if (text.length > AUTOSAVE_LIMIT) continue;
      localStorage.setItem(AUTOSAVE_KEY, text);
      return;
    } catch (err) {
      // 配额不足 / 被禁用，换下一档
    }
  }
}

function clearAutosave() {
  cancelAutosave();
  try {
    localStorage.removeItem(AUTOSAVE_KEY);
  } catch {
    /* 隐私模式下 localStorage 可能不可用 */
  }
}

async function restoreAutosave() {
  let text = '';
  try {
    text = localStorage.getItem(AUTOSAVE_KEY) || '';
  } catch {
    return false;
  }
  if (!text) return false;
  try {
    const restored = await applyProjectText(text);
    if (!restored) return false;
    toast('已恢复上次编辑的图纸');
    return true;
  } catch (err) {
    // 版本不兼容也可能导致解析失败，保留原记录供其他版本恢复。
    console.warn('自动保存的图纸无法恢复：', err && err.message);
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* 控件绑定                                                            */
/* ------------------------------------------------------------------ */

function syncGridInputs() {
  $('#in-gridw').value = String(state.gridW);
  $('#in-gridh').value = String(state.gridH);
  markGridPresets();
  syncSizeHint();
}

/** 工具条中间的「图纸规格」：格数、成品尺寸、底板数、用豆数一句话说完 */
function syncSizeHint() {
  const el = $('#size-hint');
  if (!el) return;
  const r = state.result;
  let cells = state.gridW * state.gridH;
  if (r && r.gridW === state.gridW && r.gridH === state.gridH) cells = totalBeans(r);
  else if (state.img && !r) cells = 0;
  const B = state.board || MIN_BOARD;
  const boards = boardCount(state.gridW, state.gridH, B);
  const w = sizeCm(state.gridW);
  const h = sizeCm(state.gridH);
  el.innerHTML = `<b>${state.gridW} × ${state.gridH} 格</b> · 成品约 <b>${w} × ${h} cm</b> · ${boards} 块 ${B}×${B} 底板 · ${cells} 颗`;
  el.title = `${beadLabel()} 拼豆按 ${fmtCm(beadPitchCm())}cm 孔距估算：${state.gridW} × ${state.gridH} 格 · 成品 ${w} × ${h} cm · ${boards} 块 ${B}×${B} 底板 · 共 ${cells} 颗豆`;
}

function bindControls() {
  // 色卡下拉
  const sel = $('#in-palette');
  for (const p of PALETTES) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = `${p.label}（${p.count} 色）`;
    if (p.id === state.paletteId) opt.selected = true;
    sel.appendChild(opt);
  }
  sel.addEventListener('change', () => {
    if (state.result && !state.img) { sel.value = state.paletteId; return; }
    state.paletteId = sel.value;
    state.k = clamp(state.k, MIN_K, kMax());
    syncKControls();
    scheduleGenerate();
  });

  // 文件选择 / 拖拽 / 粘贴
  $('#file-input').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) loadFile(f);
    e.target.value = '';
  });
  $('#btn-change-img').addEventListener('click', () => $('#file-input').click());
  $('#dropzone-hint').addEventListener('click', () => $('#file-input').click());
  $('#btn-demo').addEventListener('click', loadDemo);

  // 图纸项目：导入 / 保存 / 新建
  $('#btn-import-project').addEventListener('click', () => $('#project-input').click());
  $('#project-input').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) importProjectFile(f);
    e.target.value = '';
  });
  $('#btn-save-project').addEventListener('click', exportProject);
  $('#btn-new-project').addEventListener('click', newProject);

  const dz = $('#dropzone');
  let dragDepth = 0;
  dz.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth++;
    dz.classList.add('drag');
  });
  dz.addEventListener('dragleave', () => {
    dragDepth--;
    if (dragDepth <= 0) {
      dragDepth = 0;
      dz.classList.remove('drag');
    }
  });
  dz.addEventListener('dragover', (e) => e.preventDefault());
  dz.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    dz.classList.remove('drag');
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) loadFile(f);
  });

  window.addEventListener('paste', (e) => {
    const items = e.clipboardData && e.clipboardData.items;
    if (!items) return;
    for (const it of items) {
      if (it.type && it.type.startsWith('image/')) {
        const f = it.getAsFile();
        if (f) {
          loadFile(f);
          e.preventDefault();
        }
        return;
      }
    }
  });

  // 整页拖入 .json 图纸也能直接打开
  window.addEventListener('dragover', (e) => {
    const types = Array.from((e.dataTransfer && e.dataTransfer.types) || []);
    if (types.includes('Files')) e.preventDefault();
  });
  window.addEventListener('drop', (e) => {
    if (e.defaultPrevented) return; // dropzone 已经处理过，别重复处理
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (!f) return;
    e.preventDefault();
    if (/\.json$/i.test(f.name || '')) importProjectFile(f);
    else if (!f.type || f.type.startsWith('image/')) loadFile(f); // 图片拖到画布区也能直接载入
  });

  $('#btn-reset-crop').addEventListener('click', () => {
    const full = { x: 0, y: 0, w: 1, h: 1 };
    if (!state.img || sameCrop(state.crop, full)) return;
    clearEdits();
    state.crop = full;
    cropEditor.draw();
    if (state.lockAspect) {
      state.gridH = gridHeightFor(state.gridW);
      syncGridInputs();
    }
    scheduleGenerate();
  });

  // 画面调整
  const bindRange = (id, outId, fmt, apply) => {
    const input = $('#' + id);
    const out = $('#' + outId);
    const upd = () => {
      const v = Number(input.value);
      out.textContent = fmt(v);
      apply(v);
    };
    input.addEventListener('input', upd);
    upd();
  };
  bindRange('in-brightness', 'out-brightness', (v) => `${v}%`, (v) => {
    state.brightness = v / 100;
    scheduleGenerate();
  });
  bindRange('in-contrast', 'out-contrast', (v) => `${v}%`, (v) => {
    state.contrast = v / 100;
    scheduleGenerate();
  });
  bindRange('in-saturation', 'out-saturation', (v) => `${v}%`, (v) => {
    state.saturation = v / 100;
    scheduleGenerate();
  });

  $('#in-bgmode').addEventListener('change', (e) => {
    state.bgMode = e.target.value;
    $('#bg-key-row').hidden = state.bgMode !== 'key';
    $('#bg-tol-field').hidden = state.bgMode !== 'key';
    scheduleGenerate();
  });
  $('#in-bgcolor').addEventListener('input', (e) => {
    state.bgColor = e.target.value;
    $('#out-bgcolor').textContent = e.target.value.toUpperCase();
    scheduleGenerate();
  });
  bindRange('in-bgtol', 'out-bgtol', (v) => String(v), (v) => {
    state.bgTolerance = v;
    scheduleGenerate();
  });

  // 底板规格：只改分板橙线 / 打印分页，不再动宽高（想贴齐整板用下方快选）
  $('#in-board').addEventListener('change', (e) => {
    const b = Number(e.target.value);
    if (!BOARD_SIZES.includes(b)) return;
    state.board = b;
    renderBoardChips();
    syncGridInputs();
    if (view) {
      view.boardSize = state.board;
      view.requestDraw();
    }
    scheduleAutosave(600);
  });

  // 豆子规格：只影响成品尺寸估算和导出文案，不重新量化
  const beadSel = $('#in-bead');
  beadSel.value = String(state.beadSize);
  beadSel.addEventListener('change', (e) => {
    const v = Number(e.target.value);
    state.beadSize = BEAD_VALUES.includes(v) ? v : DEFAULT_BEAD;
    refreshBoardLabels();
    syncSizeHint();
    scheduleAutosave(400);
  });

  // 重复点选同一尺寸时不应丢失手绘。没有原图的导入项目不能重算。
  const resizeGrid = (w, h) => {
    if ((!state.result || state.img) && (w !== state.gridW || h !== state.gridH)) {
      state.gridW = w;
      state.gridH = h;
      clearEdits();
      scheduleGenerate();
    }
    syncGridInputs();
  };
  $('#in-gridw').addEventListener('change', (e) => {
    const w = clampGrid(e.target.value);
    resizeGrid(w, state.lockAspect ? gridHeightFor(w) : state.gridH);
  });
  $('#in-gridh').addEventListener('change', (e) => {
    const h = clampGrid(e.target.value);
    resizeGrid(state.lockAspect ? gridWidthFor(h) : state.gridW, h);
  });
  $('#grid-presets').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const n = Number(b.dataset.mult) * state.board;
    if (!Number.isFinite(n) || n <= 0) return;
    const w = clampGrid(n);
    resizeGrid(w, state.lockAspect ? gridHeightFor(w) : w);
  });
  $('#in-lock').addEventListener('change', (e) => {
    state.lockAspect = e.target.checked;
    scheduleAutosave();
  });

  const kInput = $('#in-k');
  kInput.addEventListener('input', () => {
    state.k = clamp(Number(kInput.value), MIN_K, kMax());
    syncKControls();
    scheduleGenerate();
  });
  $('#k-chips').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    state.k = b.dataset.k === 'all' ? kMax() : clamp(Number(b.dataset.k), MIN_K, kMax());
    syncKControls();
    scheduleGenerate();
  });

  bindRange('in-dither', 'out-dither', (v) => (v === 0 ? '关' : `${v}%`), (v) => {
    state.dither = v;
    scheduleGenerate();
  });

  // 图例
  $('#legend').addEventListener('click', (e) => {
    const row = e.target.closest('.legend-row');
    if (!row) return;
    selectBrushSlot(Number(row.dataset.slot));
  });
  $('#btn-legend-sort').addEventListener('click', () => {
    state.legendSort = state.legendSort === 'count' ? 'code' : 'count';
    $('#btn-legend-sort').textContent = state.legendSort === 'count' ? '按数量 ↓' : '按色号 ↑';
    renderLegend();
    scheduleAutosave();
  });

  // 工具栏
  $$('.tool').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
  $('#in-show-codes').addEventListener('change', (e) => {
    view.showCodes = e.target.checked;
    view.requestDraw();
    scheduleAutosave();
  });
  $('#in-show-board').addEventListener('change', (e) => {
    view.showBoard = e.target.checked;
    view.requestDraw();
    scheduleAutosave();
  });
  $('#btn-fit').addEventListener('click', () => view.fit());
  $('#btn-reset-view').addEventListener('click', restoreView);
  $('#btn-reset-edits').addEventListener('click', restoreOriginal);
  $('#btn-zoom-in').addEventListener('click', () => view.zoomCenter(1.25));
  $('#btn-zoom-out').addEventListener('click', () => view.zoomCenter(1 / 1.25));

  // 导出
  $('#btn-export-png').addEventListener('click', exportPNG);
  $('#btn-export-plain').addEventListener('click', exportPlain);
  $('#btn-print').addEventListener('click', () => {
    const r = state.result;
    if (!r) return;
    const meta = buildMeta();
    printPattern(r, state.renderInfo || makeRenderInfo(r), meta);
  });
  $('#btn-export-csv').addEventListener('click', exportCSV);

  // 清除手绘
  const editHint = document.createElement('div');
  editHint.id = 'edit-hint';
  editHint.hidden = true;
  editHint.className = 'edit-hint';
  editHint.innerHTML = '<span>已手绘 0 格</span><button class="link" id="btn-clear-edits">清除</button>';
  $('#canvas-wrap').appendChild(editHint);
  editHint.querySelector('#btn-clear-edits').addEventListener('click', () => {
    if (restoreFromBase()) return; // 有快照直接还原，否则重新生成
    if (!state.img) {
      toast('这张图纸没有原图，无法重新生成；可以用 Ctrl+Z 逐步撤销');
      return;
    }
    clearEdits();
    scheduleGenerate(0);
  });

  // 快捷键
  window.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      exportProject();
      return;
    }
    if (mod && e.key.toLowerCase() === 'o') {
      e.preventDefault();
      $('#project-input').click();
      return;
    }
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      redo();
      return;
    }
    switch (e.key.toLowerCase()) {
      case 'b': setTool('brush'); break;
      case 'e': setTool('eraser'); break;
      case 'i': setTool('picker'); break;
      case 'h': setTool('pan'); break;
      case 'f': case '0': view.fit(); break;
      case '+': case '=': view.zoomCenter(1.25); break;
      case '-': view.zoomCenter(1 / 1.25); break;
      default: break;
    }
  });
}

/* ------------------------------------------------------------------ */
/* 左右分栏：拖动分隔条调整左侧参数栏宽度                               */
/* ------------------------------------------------------------------ */

const SPLIT_KEY = 'bead-pattern:sidebar-width:v1';
const SPLIT_MIN = 280;
const SPLIT_MAX = 720;
const SPLIT_DEFAULT = 348;

function clampSidebarPx(px) {
  const layout = $('.layout');
  const layoutW = layout ? layout.clientWidth : 0;
  // 布局还没量出来（clientWidth 为 0）时别把宽度压到最小值
  const maxByLayout = layoutW > 0 ? Math.round(layoutW * 0.62) : SPLIT_MAX;
  return clamp(Math.round(px), SPLIT_MIN, Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, maxByLayout)));
}

function applySidebarWidth(px, persist) {
  const v = clampSidebarPx(px);
  document.documentElement.style.setProperty('--sidebar', `${v}px`);
  if (persist) {
    try {
      localStorage.setItem(SPLIT_KEY, String(v));
    } catch {
      /* 隐私模式下 localStorage 不可用，忽略 */
    }
  }
  return v;
}

function restoreSidebarWidth() {
  try {
    const v = parseInt(localStorage.getItem(SPLIT_KEY) || '', 10);
    if (Number.isFinite(v)) applySidebarWidth(v, false);
  } catch {
    /* ignore */
  }
}

function initSplitter() {
  const el = $('#splitter');
  const aside = $('.sidebar');
  if (!el || !aside) return;

  let drag = null;
  const stop = (e) => {
    if (!drag) return;
    drag = null;
    el.classList.remove('dragging');
    document.body.classList.remove('resizing');
    if (e && el.hasPointerCapture && el.hasPointerCapture(e.pointerId)) {
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    }
    applySidebarWidth(aside.getBoundingClientRect().width, true);
    if (view && view.resize) view.resize();
  };

  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    drag = { x: e.clientX, w: aside.getBoundingClientRect().width };
    el.classList.add('dragging');
    document.body.classList.add('resizing');
    if (el.setPointerCapture) {
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    }
  });
  el.addEventListener('pointermove', (e) => {
    if (!drag) return;
    applySidebarWidth(drag.w + (e.clientX - drag.x), false);
  });
  el.addEventListener('pointerup', stop);
  el.addEventListener('pointercancel', stop);
  el.addEventListener('dblclick', () => applySidebarWidth(SPLIT_DEFAULT, true));
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const base = aside.getBoundingClientRect().width;
    applySidebarWidth(base + (e.key === 'ArrowRight' ? 24 : -24), true);
  });
}

async function loadFile(file) {
  if (!file) return;
  if (/\.json$/i.test(file.name || '')) {
    importProjectFile(file);
    return;
  }
  if (file.type && !file.type.startsWith('image/')) {
    toast('请选择图片文件');
    return;
  }
  const url = URL.createObjectURL(file);
  try {
    await loadImageURL(url, file.name);
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

const demoURL = DEMO_IMAGE || 'data/demo-cat.png';
function loadDemo() {
  return loadImageURL(demoURL, '示例猫咪.png');
}

/* ------------------------------------------------------------------ */
/* 启动                                                                */
/* ------------------------------------------------------------------ */

function init() {
  restoreSidebarWidth(); // 先恢复上次拖出来的左栏宽度，再创建画布
  view = new PatternView($('#pattern-canvas'));
  view.boardSize = state.board;
  cropEditor = new CropEditor($('#src-canvas'));
  cropEditor.onChange = () => {
    if (!state.img) return;
    if (state.lockAspect) {
      state.gridH = gridHeightFor(state.gridW);
      syncGridInputs();
    }
    clearEdits();
    scheduleGenerate();
  };

  bindControls();
  bindPatternCanvas();
  // 用户在防抖延时内关掉页面时，同步保存最后一笔。
  window.addEventListener('pagehide', () => {
    if (autosaveTimer) saveAutosave();
  });
  initSplitter();
  setTool('pan');
  syncControls();
  updateExportEnabled();
  updateBrush();

  const params = new URLSearchParams(location.search);
  if (params.has('demo')) {
    loadDemo();
  } else {
    restoreAutosave(); // 有上次编辑的图纸就恢复，没有就静默
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
