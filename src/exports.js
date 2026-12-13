// exports.js — 导出 PNG、打印分页图纸、导出采购清单 CSV
import { hexToRgb } from './color.js';
import { drawPattern, BOARD_SIZE } from './render.js';

const SANS =
  '-apple-system, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
const MONO =
  '"SF Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, "Roboto Mono", monospace';

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function boardCount(w, h, size) {
  const B = size || BOARD_SIZE;
  return Math.ceil(w / B) * Math.ceil(h / B);
}

/** 格数 → 成品边长（cm），孔距按豆子规格（2.6 / 5 / 10mm）估算 */
function cmOf(n, beadSize = 5) {
  const v = (n * beadSize) / 10;
  const r = Math.round(v * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

function totalBeans(result) {
  return result.counts.reduce((a, b) => a + b, 0);
}

/** 实际用到的颜色槽位（数量 > 0）——豆子清单只列这些 */
export function usedSlots(result) {
  const out = [];
  for (let s = 0; s < result.colors.length; s++) {
    if (result.counts[s] > 0) out.push({ slot: s, pi: result.colors[s] });
  }
  return out;
}

/** 手绘后用量可能改变，保持槽位不动，只排序清单。 */
export function slotsByUsage(result) {
  return usedSlots(result).sort((a, b) => result.counts[b.slot] - result.counts[a.slot]);
}

/** 实际用到的颜色种数 */
export function usedColorCount(result) {
  return usedSlots(result).length;
}

/* ------------------------------------------------------------------ */
/* 1. 导出 PNG（图纸 + 清单，一张图）                                   */
/* ------------------------------------------------------------------ */

export function renderExportPNG(result, info, meta) {
  const { w, h } = result.cells;
  const cell = Math.max(11, Math.min(46, Math.floor(2100 / Math.max(w, h))));
  const pad = 36;
  const titleH = 96;
  const patternW = w * cell;
  const patternH = h * cell;

  const W = Math.max(patternW + pad * 2, 760);
  const innerW = W - pad * 2;
  const legendCols = Math.max(2, Math.min(6, Math.floor(innerW / 200)));
  const itemH = 30;
  const legendRows = Math.ceil(usedColorCount(result) / legendCols);
  const legendH = 44 + legendRows * itemH + 12;
  const footerH = 46;
  const H = titleH + patternH + 34 + legendH + footerH + 24;

  const ss = W * H * 4 <= 64e6 ? 2 : 1; // 超采样，文字更锐利
  const cvs = document.createElement('canvas');
  cvs.width = Math.round(W * ss);
  cvs.height = Math.round(H * ss);
  const ctx = cvs.getContext('2d');
  ctx.scale(ss, ss);

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  // 标题
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#18181b';
  ctx.font = `700 24px ${SANS}`;
  const title = meta.title || '拼豆图纸';
  ctx.fillText(title, pad, pad + 20);

  const total = totalBeans(result);
  const B = meta.boardSize || BOARD_SIZE;
  const bead = meta.beadSize || 5;
  const sub = `${w} × ${h} 格 · 成品约 ${cmOf(w, bead)} × ${cmOf(h, bead)} cm · 共 ${total} 颗 ${bead}mm 拼豆 · 用到 ${usedColorCount(result)} 种颜色 · ${meta.paletteLabel} · ${boardCount(w, h, B)} 块 ${B}×${B} 底板`;
  ctx.font = `400 13px ${SANS}`;
  ctx.fillStyle = '#71717a';
  ctx.fillText(sub, pad, pad + 44);

  // 右上角：尺寸提示
  ctx.textAlign = 'right';
  ctx.fillStyle = '#a1a1aa';
  ctx.font = `400 12px ${SANS}`;
  ctx.fillText('每格 = 1 颗豆', W - pad, pad + 20);

  // 图纸
  drawPattern(ctx, result, info, {
    ox: pad,
    oy: titleH,
    x0: 0,
    y0: 0,
    cols: w,
    rows: h,
    cell,
    showGrid: true,
    showCodes: true,
    showBoard: true,
    boardSize: B,
    gridColor: 'rgba(24,24,27,0.18)',
    gridWidth: 1,
    boardColor: 'rgba(234,88,12,0.9)',
    boardWidth: Math.max(2, cell * 0.08),
    emptyFill: '#ffffff',
  });

  // 清单
  drawLegend(ctx, result, info, {
    x: pad,
    y: titleH + patternH + 26,
    width: innerW,
    cols: legendCols,
    itemH,
    titleText: `豆子清单 · 用到 ${usedColorCount(result)} 种颜色 · 合计 ${total} 颗`,
  });

  // 页脚
  ctx.textAlign = 'left';
  ctx.font = `400 11px ${SANS}`;
  ctx.fillStyle = '#a1a1aa';
  const stamp = meta.created || '';
  ctx.fillText(`拼豆图纸生成器 · ${stamp}`, pad, H - 14);
  ctx.textAlign = 'right';
  ctx.fillText(`建议按 ${B}×${B} 底板分块拼装，橙线为底板边界`, W - pad, H - 14);

  return cvs;
}

function drawLegend(ctx, result, info, o) {
  const { x, y, width, cols, itemH } = o;
  const colW = width / cols;

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#18181b';
  ctx.font = `700 15px ${SANS}`;
  ctx.fillText(o.titleText, x, y + 16);

  ctx.font = `400 11px ${SANS}`;
  ctx.fillStyle = '#a1a1aa';
  ctx.textAlign = 'right';
  ctx.fillText('按用量排序', x + width, y + 16);

  const top = y + 30;

  const slots = slotsByUsage(result);
  for (let i = 0; i < slots.length; i++) {
    const { slot } = slots[i];
    const col = i % cols;
    const row = Math.floor(i / cols);
    const cx = x + col * colW;
    const cy = top + row * itemH;

    // 色块
    ctx.fillStyle = info.hex[slot];
    roundRect(ctx, cx, cy + 5, 18, 18, 4);
    ctx.fill();
    ctx.strokeStyle = 'rgba(24,24,27,0.22)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // 色号
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#18181b';
    ctx.font = `600 12px ${MONO}`;
    ctx.fillText(info.code[slot], cx + 26, cy + 14);

    // 数量
    ctx.textAlign = 'right';
    ctx.fillStyle = '#71717a';
    ctx.font = `400 12px ${SANS}`;
    ctx.fillText(String(result.counts[slot]), cx + colW - 10, cy + 14);
  }

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  return top + Math.ceil(slots.length / cols) * itemH;
}

/* ------------------------------------------------------------------ */
/* 2. 打印：按 29×29 底板分页                                           */
/* ------------------------------------------------------------------ */

// 标题可能是导入的文件名，写进打印文档时只按纯文本处理。
function printText(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function printPattern(result, info, meta) {
  const title = printText(meta.title || '拼豆图纸');
  const paletteLabel = printText(meta.paletteLabel);
  const { w, h } = result.cells;
  const B = meta.boardSize || BOARD_SIZE;
  const bead = meta.beadSize || 5;
  // 底板越大，每格画得越小，保证一页 A4 装得下一块整板
  const pageCell = B <= 29 ? 22 : B <= 52 ? 13 : 8;
  const bc = Math.ceil(w / B);
  const br = Math.ceil(h / B);
  const pages = [];
  for (let by = 0; by < br; by++) {
    for (let bx = 0; bx < bc; bx++) {
      const x0 = bx * B;
      const y0 = by * B;
      pages.push({
        x0,
        y0,
        cols: Math.min(B, w - x0),
        rows: Math.min(B, h - y0),
        index: pages.length,
        boardSize: B,
      });
    }
  }

  // A4 清单每行四种，预留页眉、汇总和页脚。大色卡要计入实际清单页数。
  const slots = slotsByUsage(result);
  const perPage = 4 * 32;
  const used = slots.length;
  const legendPages = Math.max(1, Math.ceil(used / perPage));
  const totalPages = pages.length + legendPages;
  const total = totalBeans(result);
  const legendItem = ({ slot }) =>
    `<div class="lg-item"><i style="background:${info.hex[slot]}"></i><b>${printText(info.code[slot])}</b><span>${result.counts[slot]}</span></div>`;

  const pageHTML = pages
    .map((p, i) => {
      const rowRange = `${p.y0 + 1}–${p.y0 + p.rows}`;
      const colRange = `${p.x0 + 1}–${p.x0 + p.cols}`;
      return `<section class="page">
  <div class="hdr">
    <span>${i === 0 ? `<b>${title}</b> · ${w}×${h} 格 · 用到 ${used} 种颜色 · ${paletteLabel}` : title}</span>
    <span>第 ${i + 1} / ${totalPages} 页</span>
  </div>
  <div class="boardhdr">行 ${rowRange} · 列 ${colRange} · 底板第 ${Math.floor(p.y0 / B) + 1} 行第 ${Math.floor(p.x0 / B) + 1} 列 · 拼完再拼下一块</div>
  <canvas id="pg${i}" class="board"></canvas>
  <div class="note">每格 1 颗 ${bead}mm 豆 · 数字为行列坐标（每 5 格标注）${pageCell < 11 ? ' · 格太小，色号请看最后一页清单' : ''}</div>
</section>`;
    })
    .join('');

  const legendHTML = Array.from({ length: legendPages }, (_, i) => {
    const start = i * perPage;
    const legendItems = slots.slice(start, start + perPage).map(legendItem).join('');
    return `<section class="page">
  <div class="hdr">
    <span><b>豆子清单</b> · ${title} · ${paletteLabel}</span>
    <span>第 ${pages.length + i + 1} / ${totalPages} 页</span>
  </div>
  <p class="sum">用到 <b>${used}</b> 种颜色 · 合计 <b>${total}</b> 颗 · 成品约 <b>${cmOf(w, bead)} × ${cmOf(h, bead)} cm</b> · ${boardCount(w, h, B)} 块 ${B}×${B} 底板（建议每色多备 5% 损耗）</p>
  <div class="legend">${legendItems}</div>
  <div class="note">按用量从多到少排序。拼之前先把每种颜色分装到小盒里，按行号从左上往右下拼最不容易错。</div>
</section>`;
  }).join('');

  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${title}</title>
<style>
  @page { size: A4 portrait; margin: 10mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { font: 12px/1.5 ${SANS}; color: #18181b; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .page { page-break-after: always; break-after: page; }
  .page:last-child { page-break-after: auto; break-after: auto; }
  .hdr { display: flex; justify-content: space-between; align-items: baseline; font-size: 11px; color: #52525b; border-bottom: 1px solid #d4d4d8; padding-bottom: 4px; margin-bottom: 6px; }
  .hdr b { font-size: 14px; color: #18181b; }
  .boardhdr { font-size: 11px; color: #71717a; margin-bottom: 4px; }
  canvas.board { display: block; max-width: 100%; height: auto; }
  .note { font-size: 10px; color: #a1a1aa; margin-top: 6px; }
  .sum { font-size: 12px; color: #3f3f46; margin: 0 0 10px; }
  .legend { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px 16px; }
  .lg-item { display: flex; align-items: center; gap: 6px; font-size: 11px; border-bottom: 1px dotted #e4e4e7; padding: 3px 0; }
  .lg-item i { width: 14px; height: 14px; border: 1px solid rgba(0,0,0,.25); border-radius: 3px; flex: none; }
  .lg-item b { font-family: ${MONO}; font-size: 11px; min-width: 30px; }
  .lg-item span { margin-left: auto; color: #71717a; }
</style></head><body>${pageHTML}${legendHTML}</body></html>`;

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;opacity:0;border:0;pointer-events:none;';
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument;
  doc.open();
  doc.write(html);
  doc.close();

  pages.forEach((p, i) => {
    const cvs = doc.getElementById('pg' + i);
    if (cvs) drawPrintBoard(cvs, result, info, p, pageCell);
  });

  const cleanup = () => {
    setTimeout(() => iframe.remove(), 500);
  };
  const fire = () => {
    const win = iframe.contentWindow;
    if (!win) return;
    win.focus();
    const fallback = setTimeout(cleanup, 60000);
    win.addEventListener('afterprint', () => {
      clearTimeout(fallback);
      cleanup();
    }, { once: true });
    win.print();
  };
  setTimeout(fire, 150);
}

function drawPrintBoard(canvas, result, info, p, cell = 22) {
  const tick = 20;
  const cssW = p.cols * cell + tick + 6;
  const cssH = p.rows * cell + tick + 6;
  const ss = 2;
  canvas.width = Math.round(cssW * ss);
  canvas.height = Math.round(cssH * ss);
  canvas.style.width = cssW + 'px';
  canvas.style.height = cssH + 'px';

  const ctx = canvas.getContext('2d');
  ctx.scale(ss, ss);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, cssW, cssH);

  const ox = tick;
  const oy = tick;

  drawPattern(ctx, result, info, {
    ox,
    oy,
    x0: p.x0,
    y0: p.y0,
    cols: p.cols,
    rows: p.rows,
    cell,
    showGrid: true,
    showCodes: true,
    showBoard: true,
    boardSize: p.boardSize || BOARD_SIZE,
    gridColor: 'rgba(24,24,27,0.2)',
    gridWidth: 1,
    boardColor: 'rgba(234,88,12,0.9)',
    boardWidth: 2,
    emptyFill: '#ffffff',
    border: true,
  });

  // 坐标刻度
  ctx.font = `500 9px ${MONO}`;
  ctx.fillStyle = '#71717a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let c = 0; c < p.cols; c++) {
    const g = p.x0 + c + 1;
    if (g % 5 === 0) {
      ctx.fillText(String(g), ox + (c + 0.5) * cell, oy - 7);
    }
  }
  ctx.textAlign = 'right';
  for (let r = 0; r < p.rows; r++) {
    const g = p.y0 + r + 1;
    if (g % 5 === 0) {
      ctx.fillText(String(g), ox - 4, oy + (r + 0.5) * cell);
    }
  }
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
}

/* ------------------------------------------------------------------ */
/* 3. 清单 CSV                                                         */
/* ------------------------------------------------------------------ */

export function buildCSV(result) {
  const rows = [['色号', 'HEX', '数量']];
  let total = 0;
  for (const { slot } of slotsByUsage(result)) {
    const pi = result.colors[slot];
    const c = result.palette[pi];
    rows.push([c.code, c.hex, String(result.counts[slot])]);
    total += result.counts[slot];
  }
  rows.push(['合计', '', String(total)]);
  return '\uFEFF' + rows.map((r) => r.join(',')).join('\r\n');
}

/* ------------------------------------------------------------------ */
/* 4. 纯净图纸（只有色块 + 细网格，供「拼豆大王」等 App 的图纸识别使用）  */
/* ------------------------------------------------------------------ */

/**
 * 无标题 / 无色号文字 / 无坐标轴 / 无图例，只剩色块和细网格。
 * 这类干净图片最适合第三方 App 导入后自动对齐网格、识别色号。
 * opts: { cell?, grid?, emptyFill? }
 */
export function renderPlainPNG(result, info, opts = {}) {
  const { w, h } = result.cells;
  const cell = Math.max(
    6,
    Math.min(40, Math.round(opts.cell ?? Math.max(8, Math.floor(1600 / Math.max(w, h)))))
  );
  const ss = 2;
  const cssW = w * cell;
  const cssH = h * cell;
  const cvs = document.createElement('canvas');
  cvs.width = Math.round(cssW * ss);
  cvs.height = Math.round(cssH * ss);
  const ctx = cvs.getContext('2d');
  ctx.scale(ss, ss);
  ctx.fillStyle = opts.emptyFill || '#FFFFFF';
  ctx.fillRect(0, 0, cssW, cssH);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = result.idx[y * w + x];
      if (v < 0) continue;
      ctx.fillStyle = info.hex[v];
      ctx.fillRect(x * cell, y * cell, cell, cell);
    }
  }

  if (opts.grid !== false) {
    ctx.strokeStyle = 'rgba(24,24,27,0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 1; x < w; x++) {
      const px = Math.round(x * cell) + 0.5;
      ctx.moveTo(px, 0);
      ctx.lineTo(px, cssH);
    }
    for (let y = 1; y < h; y++) {
      const py = Math.round(y * cell) + 0.5;
      ctx.moveTo(0, py);
      ctx.lineTo(cssW, py);
    }
    ctx.stroke();
  }
  return cvs;
}

export { boardCount, totalBeans, hexToRgb };
