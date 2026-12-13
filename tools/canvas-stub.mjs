// canvas-stub.mjs — 最小 Canvas2D 替身：不真的画，只把绘制指令按顺序记成 JSON。
// 用途：在 Node 里跑 exports.js / render.js（这些模块只用到了 fillRect、fillText、
// 路径描边、scale 等一小撮 API），再把指令交给 tools/rasterize.py 用 PIL 渲染成 PNG，
// 从而在没有浏览器的情况下检查图纸的真实样子。
//
// 只支持纯缩放/平移变换（本项目没有旋转），坐标在记录时就已经换算成设备像素。

const TEXT_KEYS = ['fillStyle', 'strokeStyle', 'lineWidth', 'font', 'textAlign', 'textBaseline', 'globalAlpha'];

export class StubCanvas {
  constructor() {
    this.width = 300;
    this.height = 150;
    this.style = {};
    this.commands = [];
    this._ctx = null;
  }
  getContext(kind) {
    if (kind !== '2d') throw new Error(`StubCanvas 只支持 2d，收到 ${kind}`);
    if (!this._ctx) this._ctx = new StubCtx(this);
    return this._ctx;
  }
  toDataURL() {
    return 'data:image/png;base64,STUB';
  }
}

class StubCtx {
  constructor(canvas) {
    this.canvas = canvas;
    this.cmds = canvas.commands;
    this.fillStyle = '#000000';
    this.strokeStyle = '#000000';
    this.lineWidth = 1;
    this.font = '10px sans-serif';
    this.textAlign = 'start';
    this.textBaseline = 'alphabetic';
    this.globalAlpha = 1;
    this._stack = [];
    this._t = { sx: 1, sy: 1, tx: 0, ty: 0 };
    this._subpaths = [];
    this._cur = null;
  }

  save() {
    const snap = { t: { ...this._t } };
    for (const k of TEXT_KEYS) snap[k] = this[k];
    this._stack.push(snap);
  }
  restore() {
    const s = this._stack.pop();
    if (!s) return;
    for (const k of TEXT_KEYS) this[k] = s[k];
    this._t = s.t;
  }

  scale(x, y) { this._t.sx *= x; this._t.sy *= y; }
  translate(x, y) {
    this._t.tx += x * this._t.sx;
    this._t.ty += y * this._t.sy;
  }
  setTransform(a, b, c, d, e, f) {
    if (b || c) throw new Error('StubCtx 不支持旋转/斜切');
    this._t = { sx: a, sy: d, tx: e, ty: f };
  }
  resetTransform() { this._t = { sx: 1, sy: 1, tx: 0, ty: 0 }; }

  _pt(x, y) { return [x * this._t.sx + this._t.tx, y * this._t.sy + this._t.ty]; }
  _px(v, axis) { return v * (axis === 'x' ? this._t.sx : this._t.sy); }

  _color(style) {
    return style == null ? '#000000' : String(style);
  }
  _lw() { return this.lineWidth * Math.max(0.0001, (this._t.sx + this._t.sy) / 2); }

  _push(cmd) {
    const a = this.globalAlpha;
    if (a < 0.999) cmd.color = withAlpha(cmd.color, a);
    this.cmds.push(cmd);
  }

  // -- 矩形 --
  fillRect(x, y, w, h) {
    const [x0, y0] = this._pt(x, y);
    this._push({ op: 'fillRect', x: x0, y: y0, w: this._px(w, 'x'), h: this._px(h, 'y'), color: this._color(this.fillStyle) });
  }
  clearRect(x, y, w, h) {
    const [x0, y0] = this._pt(x, y);
    this._push({ op: 'clearRect', x: x0, y: y0, w: this._px(w, 'x'), h: this._px(h, 'y') });
  }
  strokeRect(x, y, w, h) {
    const [x0, y0] = this._pt(x, y);
    this._push({ op: 'strokeRect', x: x0, y: y0, w: this._px(w, 'x'), h: this._px(h, 'y'), color: this._color(this.strokeStyle), lw: this._lw() });
  }

  // -- 路径（子路径逐个记录；stroke 时 moveTo 起到断开作用，不会跨线连出斜线）--
  beginPath() { this._subpaths = []; this._cur = null; }
  _ensure() {
    if (!this._cur) {
      this._cur = { pts: [], closed: false };
      this._subpaths.push(this._cur);
    }
    return this._cur;
  }
  moveTo(x, y) {
    this._cur = { pts: [this._pt(x, y)], closed: false };
    this._subpaths.push(this._cur);
  }
  lineTo(x, y) { this._ensure().pts.push(this._pt(x, y)); }
  rect(x, y, w, h) {
    const sp = { pts: [this._pt(x, y), this._pt(x + w, y), this._pt(x + w, y + h), this._pt(x, y + h)], closed: true };
    this._subpaths.push(sp);
    this._cur = sp;
  }
  arcTo(x1, y1, x2, y2) {
    // 圆角用折线近似（本项目只用于清单色块的圆角）
    this._ensure().pts.push(this._pt(x1, y1), this._pt(x2, y2));
  }
  arc(cx, cy) {
    this._ensure().pts.push(this._pt(cx, cy));
  }
  closePath() {
    if (this._cur) this._cur.closed = true;
  }

  fill() {
    for (const sp of this._subpaths) {
      if (sp.pts.length < 3) continue;
      this._push({ op: 'polygon', pts: sp.pts, color: this._color(this.fillStyle) });
    }
  }
  stroke() {
    const lw = this._lw();
    const color = this._color(this.strokeStyle);
    for (const sp of this._subpaths) {
      const pts = sp.pts;
      for (let i = 0; i < pts.length - 1; i++) {
        this._push({ op: 'line', x1: pts[i][0], y1: pts[i][1], x2: pts[i + 1][0], y2: pts[i + 1][1], color, lw });
      }
      if (sp.closed && pts.length > 2) {
        this._push({ op: 'line', x1: pts[pts.length - 1][0], y1: pts[pts.length - 1][1], x2: pts[0][0], y2: pts[0][1], color, lw });
      }
    }
  }

  // -- 文字 --
  fillText(text, x, y) {
    const [px, py] = this._pt(x, y);
    const f = parseFont(this.font);
    this._push({
      op: 'text',
      text: String(text),
      x: px,
      y: py,
      align: this.textAlign,
      baseline: this.textBaseline,
      color: this._color(this.fillStyle),
      px: f.size * this._t.sy,
      bold: f.weight >= 600,
      mono: f.mono,
    });
  }
  measureText(text) {
    const f = parseFont(this.font);
    return { width: String(text).length * f.size * (f.mono ? 0.62 : 0.58) * this._t.sx };
  }

  // -- 图片（本项目导出路径用不到，记录一下即可）--
  drawImage(img, ...args) {
    this._push({ op: 'image', args });
  }
  getImageData(x, y, w, h) {
    return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  }
  putImageData() {}
  createLinearGradient() {
    return { addColorStop() {} };
  }
}

function parseFont(font) {
  const str = String(font);
  const size = Number((/(\d+(?:\.\d+)?)px/.exec(str) || [0, 10])[1]);
  const weight = /(bold|[6-9]00)/.test(str) ? 700 : 400;
  const mono = /mono|Menlo|Consolas|Courier/i.test(str);
  return { size, weight, mono };
}

function withAlpha(color, alpha) {
  const m = /^rgba?\(([^)]+)\)$/.exec(color);
  if (m) {
    const parts = m[1].split(',').map((s) => parseFloat(s));
    const a = (parts[3] ?? 1) * alpha;
    return `rgba(${parts[0]},${parts[1]},${parts[2]},${a})`;
  }
  if (alpha >= 0.999) return color;
  const hex = color.length === 4
    ? '#' + color[1] + color[1] + color[2] + color[2] + color[3] + color[3]
    : color;
  const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

/** 简化的 document 替身，够 exports.js 用 */
export function makeDocumentStub() {
  const elements = [];
  class StubElement {
    constructor(tag) {
      this.tagName = String(tag).toUpperCase();
      this.style = { cssText: '' };
      this.attrs = {};
      this.children = [];
      this._html = '';
    }
    setAttribute(k, v) { this.attrs[k] = v; }
    remove() { this._removed = true; }
    appendChild(c) { this.children.push(c); return c; }
  }
  const doc = {
    elements,
    createElement(tag) {
      if (String(tag).toLowerCase() === 'canvas') {
        const c = new StubCanvas();
        elements.push(c);
        return c;
      }
      const el = new StubElement(tag);
      if (String(tag).toLowerCase() === 'iframe') {
        const canvasById = new Map();
        let written = '';
        el.contentDocument = {
          open() {},
          write(s) { written += s; },
          close() {},
          get text() { return written; },
          getElementById(id) {
            if (!canvasById.has(id)) canvasById.set(id, new StubCanvas());
            return canvasById.get(id);
          },
        };
        let afterPrint;
        el.contentWindow = {
          focus() {},
          print() { el._printed = true; afterPrint?.(); },
          addEventListener(type, listener) { if (type === 'afterprint') afterPrint = listener; },
        };
        el.canvases = canvasById;
      }
      elements.push(el);
      return el;
    },
    body: {
      children: [],
      appendChild(c) { this.children.push(c); return c; },
    },
  };
  return doc;
}
