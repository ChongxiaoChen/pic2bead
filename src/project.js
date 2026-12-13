// project.js — 图纸项目文件的序列化 / 反序列化
//
// 图纸项目（.bead.json）保存的是「图纸本身」而不是原图：
//   · 格数、每颗豆的色号、手绘修改（已烘焙进格点，另存一份方便再次生成时贴回）
//   · 生成参数（色卡、色数、抖动、亮度…），重新打开可以接着调参
//   · 原图的缩略副本（可选），有它才能重新量化；没有也能看/导出/手绘
//
// 本模块不依赖任何 DOM，浏览器与 Node 里都能跑，方便单元测试。
import { hexToLab, makeLabMatcher } from './color.js';

export const PROJECT_KIND = 'bead-pattern-project';
export const PROJECT_VERSION = 1;
export const PROJECT_MIME = 'application/json';

const MIN_GRID = 8;
const MAX_GRID = 200;
const MAX_COLORS = 512;
const MAX_IMAGE_CHARS = 12 * 1024 * 1024; // 内嵌原图 base64 上限

const HEX_RE = /^#[0-9a-f]{6}$/i;
const DATA_URL_RE = /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i;

// 打包成单文件时所有模块共享作用域：本模块的 clamp 加 pj 前缀避免和 app.js 重名
const pjClamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isInt = (v) => isNum(v) && Math.round(v) === v;

export const DEFAULT_SETTINGS = {
  paletteId: '',
  k: 32,
  gridW: 104,
  gridH: 104,
  board: 52,
  beadSize: 2.6,
  lockAspect: true,
  dither: 0,
  brightness: 1,
  contrast: 1,
  saturation: 1,
  bgMode: 'keep',
  bgColor: '#ffffff',
  bgTolerance: 12,
  showCodes: true,
  showBoard: true,
  legendSort: 'count',
};

const BG_MODES = new Set(['keep', 'white', 'key']);

/* ------------------------------------------------------------------ */
/* base64（浏览器 / Node 通用，不用 Buffer）                            */
/* ------------------------------------------------------------------ */

export function bytesToBase64(u8) {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < u8.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, u8.subarray(i, Math.min(i + CHUNK, u8.length)));
  }
  return btoa(bin);
}

export function base64ToBytes(b64) {
  const bin = atob(String(b64).replace(/\s+/g, ''));
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8;
}

/** 格点数组（-1 = 空格）→ base64 小端 Int16 */
export function encodeSlots(slots) {
  const u8 = new Uint8Array(slots.length * 2);
  const dv = new DataView(u8.buffer);
  for (let i = 0; i < slots.length; i++) dv.setInt16(i * 2, slots[i], true);
  return bytesToBase64(u8);
}

/** base64 小端 Int16 → 格点数组 */
export function decodeSlots(b64, count) {
  if (typeof b64 !== 'string' || !b64) throw new Error('格点数据缺失');
  const u8 = base64ToBytes(b64);
  if (u8.length !== count * 2) {
    throw new Error(`格点数据长度不对（期望 ${count * 2} 字节，实际 ${u8.length}）`);
  }
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const out = new Int16Array(count);
  for (let i = 0; i < count; i++) out[i] = dv.getInt16(i * 2, true);
  return out;
}

/* ------------------------------------------------------------------ */
/* 字段规整                                                            */
/* ------------------------------------------------------------------ */

export function normalizeSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const num = (v, d, lo, hi) => (isNum(v) ? pjClamp(v, lo, hi) : d);
  const int = (v, d, lo, hi) => (isInt(v) ? pjClamp(v, lo, hi) : d);
  return {
    paletteId: typeof s.paletteId === 'string' ? s.paletteId.slice(0, 64) : DEFAULT_SETTINGS.paletteId,
    k: int(s.k, DEFAULT_SETTINGS.k, 2, MAX_COLORS),
    gridW: int(s.gridW, DEFAULT_SETTINGS.gridW, MIN_GRID, MAX_GRID),
    gridH: int(s.gridH, DEFAULT_SETTINGS.gridH, MIN_GRID, MAX_GRID),
    board: (() => {
      const b = Math.round(num(s.board, DEFAULT_SETTINGS.board, 0, 999));
      return b === 29 || b === 52 || b === 78 ? b : DEFAULT_SETTINGS.board;
    })(),
    beadSize: (() => {
      const b = num(s.beadSize, DEFAULT_SETTINGS.beadSize, 0, 99);
      return b === 2.6 || b === 5 || b === 10 ? b : DEFAULT_SETTINGS.beadSize;
    })(),
    lockAspect: typeof s.lockAspect === 'boolean' ? s.lockAspect : DEFAULT_SETTINGS.lockAspect,
    dither: int(s.dither, DEFAULT_SETTINGS.dither, 0, 100),
    brightness: num(s.brightness, DEFAULT_SETTINGS.brightness, 0.5, 1.5),
    contrast: num(s.contrast, DEFAULT_SETTINGS.contrast, 0.5, 1.5),
    saturation: num(s.saturation, DEFAULT_SETTINGS.saturation, 0, 2),
    bgMode: BG_MODES.has(s.bgMode) ? s.bgMode : DEFAULT_SETTINGS.bgMode,
    bgColor: typeof s.bgColor === 'string' && HEX_RE.test(s.bgColor.trim()) ? s.bgColor.trim().toLowerCase() : DEFAULT_SETTINGS.bgColor,
    bgTolerance: int(s.bgTolerance, DEFAULT_SETTINGS.bgTolerance, 2, 40),
    showCodes: typeof s.showCodes === 'boolean' ? s.showCodes : DEFAULT_SETTINGS.showCodes,
    showBoard: typeof s.showBoard === 'boolean' ? s.showBoard : DEFAULT_SETTINGS.showBoard,
    legendSort: s.legendSort === 'code' ? 'code' : 'count',
  };
}

export function normalizeCrop(raw) {
  const c = raw && typeof raw === 'object' ? raw : {};
  const num = (v, d) => (isNum(v) ? v : d);
  let w = pjClamp(num(c.w, 1), 0.02, 1);
  let h = pjClamp(num(c.h, 1), 0.02, 1);
  let x = pjClamp(num(c.x, 0), 0, 1 - w);
  let y = pjClamp(num(c.y, 0), 0, 1 - h);
  return { x: +x.toFixed(5), y: +y.toFixed(5), w: +w.toFixed(5), h: +h.toFixed(5) };
}

function normalizeImage(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.dataUrl !== 'string') return null;
  const dataUrl = raw.dataUrl.trim();
  if (!DATA_URL_RE.test(dataUrl) || dataUrl.length > MAX_IMAGE_CHARS) return null;
  const width = isInt(raw.width) && raw.width > 0 && raw.width <= 20000 ? raw.width : 0;
  const height = isInt(raw.height) && raw.height > 0 && raw.height <= 20000 ? raw.height : 0;
  return {
    dataUrl,
    width,
    height,
    name: typeof raw.name === 'string' ? raw.name.slice(0, 120) : '',
  };
}

/* ------------------------------------------------------------------ */
/* 编码：运行时状态 → 可写文件的对象                                    */
/* ------------------------------------------------------------------ */

/**
 * @param {object} o
 * @param {string} o.title
 * @param {object} o.settings      运行时设置（会被规整）
 * @param {object} o.crop          0..1 裁切框
 * @param {object} o.pattern       { w, h, idx:Int16Array, colors:number[], edits:Map, palette:Array }
 * @param {object|null} o.image    { dataUrl, width, height, name }
 * @param {string} [o.savedAt]     ISO 时间
 */
export function encodeProject(o) {
  const pattern = o.pattern || {};
  const w = pattern.w;
  const h = pattern.h;
  if (!isInt(w) || !isInt(h) || w < MIN_GRID || h < MIN_GRID || w > MAX_GRID || h > MAX_GRID) {
    throw new Error('图纸尺寸无效，无法保存');
  }
  const idx = pattern.idx;
  if (!idx || idx.length !== w * h) throw new Error('图纸格点数量不对，无法保存');
  const colors = Array.isArray(pattern.colors) ? pattern.colors : [];
  const palette = Array.isArray(pattern.palette) ? pattern.palette : [];
  if (!colors.length || colors.length > MAX_COLORS) throw new Error('图纸颜色数量异常，无法保存');
  const hex = colors.map((pi) => {
    const p = palette[pi];
    if (!p || typeof p.hex !== 'string' || !HEX_RE.test(p.hex)) throw new Error('图纸颜色数据损坏，无法保存');
    return p.hex.toUpperCase();
  });

  for (let i = 0; i < idx.length; i++) {
    if (!isInt(idx[i]) || idx[i] < -1 || idx[i] >= colors.length) {
      throw new Error(`第 ${i + 1} 格的色号超出范围，无法保存`);
    }
  }

  // 手绘记录：保存成「槽位号」，和 colors 顺序一一对应
  const slotOf = new Map();
  colors.forEach((pi, slot) => {
    if (!slotOf.has(pi)) slotOf.set(pi, slot);
  });
  const edits = [];
  if (pattern.edits && typeof pattern.edits.forEach === 'function') {
    for (const [i, pi] of pattern.edits) {
      if (!isInt(i) || i < 0 || i >= idx.length) continue;
      if (pi === -2) edits.push([i, -2]);
      else {
        const slot = slotOf.get(pi);
        if (slot !== undefined) edits.push([i, slot]);
      }
    }
    edits.sort((a, b) => a[0] - b[0]);
  }

  return {
    kind: PROJECT_KIND,
    version: PROJECT_VERSION,
    app: '拼豆图纸生成器',
    savedAt: typeof o.savedAt === 'string' && o.savedAt ? o.savedAt : new Date().toISOString(),
    title: String(o.title || '拼豆图纸')
      .trim()
      .slice(0, 80) || '拼豆图纸',
    settings: normalizeSettings(o.settings),
    crop: normalizeCrop(o.crop),
    pattern: {
      w,
      h,
      hex,
      // 兼容只保存 hex 的旧文件。同一 HEX 可能对应不同豆子，如 MARD 291 的 Q4 / R11。
      codes: colors.map(pi => palette[pi].code),
      idx: encodeSlots(idx),
      edits,
    },
    image: normalizeImage(o.image),
  };
}

/* ------------------------------------------------------------------ */
/* 解码：文件内容 → 已校验的数据                                        */
/* ------------------------------------------------------------------ */

/**
 * 解析 .bead.json 文本（或已解析的对象），校验失败时抛出带中文说明的 Error。
 * @returns {{title:string,savedAt:string,settings:object,crop:object,pattern:{w,h,hex,idx,edits},image:object|null}}
 */
export function parseProject(raw) {
  let data = raw;
  if (typeof raw === 'string') {
    const text = raw.replace(/^\uFEFF/, '').trim();
    if (!text) throw new Error('图纸文件是空的');
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error('不是有效的 JSON 图纸文件');
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('图纸文件内容为空');

  if (data.kind !== PROJECT_KIND) {
    if (data.kind || data.version) throw new Error('这个文件不是拼豆图纸项目');
    throw new Error('缺少文件标识，可能不是本工具保存的图纸文件');
  }
  if (!isInt(data.version) || data.version < 1) throw new Error('图纸文件版本号无效');
  if (data.version > PROJECT_VERSION) {
    throw new Error(`图纸文件版本 ${data.version} 比当前工具新，请先升级工具再打开`);
  }

  const p = data.pattern;
  if (!p || typeof p !== 'object') throw new Error('图纸文件缺少图案数据');
  const w = p.w;
  const h = p.h;
  if (!isInt(w) || !isInt(h) || w < MIN_GRID || h < MIN_GRID || w > MAX_GRID || h > MAX_GRID) {
    throw new Error(`图纸尺寸无效（应在 ${MIN_GRID}–${MAX_GRID} 格之间）`);
  }
  if (!Array.isArray(p.hex) || p.hex.length === 0) throw new Error('图纸没有颜色数据');
  if (p.hex.length > MAX_COLORS) throw new Error('图纸颜色数量异常');
  const hex = p.hex.map((v, i) => {
    if (typeof v !== 'string' || !HEX_RE.test(v.trim())) throw new Error(`第 ${i + 1} 个色号不是 #RRGGBB 格式`);
    return v.trim().toUpperCase();
  });

  const idx = decodeSlots(p.idx, w * h);
  for (let i = 0; i < idx.length; i++) {
    const v = idx[i];
    if (v < -1 || v >= hex.length) throw new Error(`第 ${i + 1} 格的色号超出范围（${v}）`);
  }

  const edits = [];
  if (Array.isArray(p.edits)) {
    const seen = new Map();
    for (const item of p.edits) {
      if (!Array.isArray(item) || item.length !== 2) continue;
      const [i, slot] = item;
      if (!isInt(i) || i < 0 || i >= idx.length) continue;
      if (!isInt(slot) || (slot !== -2 && (slot < 0 || slot >= hex.length))) continue;
      seen.set(i, slot); // 同一格以最后一条为准
    }
    for (const [i, slot] of seen) edits.push([i, slot]);
    edits.sort((a, b) => a[0] - b[0]);
  }

  return {
    title: typeof data.title === 'string' ? data.title.trim().slice(0, 80) : '拼豆图纸',
    savedAt: typeof data.savedAt === 'string' ? data.savedAt : '',
    settings: normalizeSettings(data.settings),
    crop: normalizeCrop(data.crop),
    pattern: { w, h, hex, idx, edits, codes: Array.isArray(p.codes) ? p.codes.slice(0, hex.length) : [] },
    image: normalizeImage(data.image),
  };
}

/* ------------------------------------------------------------------ */
/* 用当前色卡把图纸数据还原成 app 里的 result 结构                      */
/* ------------------------------------------------------------------ */

/**
 * @param {object} pattern  parseProject().pattern
 * @param {Array} compiled  当前色卡的编译结果（compilePalette 返回值）
 * @param {object|null} paletteEntry 当前色卡条目（用于图例标题）
 * @returns {{result:object, edits:Map<number,number>, unknown:string[]}}
 */
export function buildPatternFromProject(pattern, compiled, paletteEntry) {
  const { w, h, hex, idx } = pattern;
  const byHex = new Map();
  for (let i = 0; i < compiled.length; i++) {
    const key = compiled[i].hex.toUpperCase();
    if (!byHex.has(key)) byHex.set(key, i);
  }

  const palette = [];
  const colors = [];
  const unknown = [];
  for (let slot = 0; slot < hex.length; slot++) {
    const hx = hex[slot];
    const code = pattern.codes?.[slot];
    // 只接受和色值一致的内置色号，未知色仍按原来的自定义色逻辑处理。
    const exact = code ? compiled.findIndex(p => p.code === code && p.hex.toUpperCase() === hx) : -1;
    const pi = exact >= 0 ? exact : byHex.get(hx);
    if (pi !== undefined) {
      palette.push(compiled[pi]);
      colors.push(palette.length - 1);
    } else {
      // 当前色卡里没有这个颜色（换色卡 / 色卡数据更新），按自定义色保留
      const [L, A, B] = hexToLab(hx);
      palette.push({ code: hx.replace('#', ''), name: '自定义', hex: hx, L, A, B });
      colors.push(palette.length - 1);
      unknown.push(hx);
    }
  }

  const counts = new Array(colors.length).fill(0);
  for (let i = 0; i < idx.length; i++) {
    const v = idx[i];
    if (v >= 0) counts[v]++;
  }

  const edits = new Map();
  for (const [i, slot] of pattern.edits || []) {
    edits.set(i, slot === -2 ? -2 : colors[slot]);
  }

  const entry =
    unknown.length === 0 && paletteEntry
      ? paletteEntry
      : {
          id: 'imported',
          label: unknown.length ? `导入图纸（${unknown.length} 色不在当前色卡）` : '导入图纸',
          count: hex.length,
          default: false,
        };

  return {
    result: {
      cells: { w, h },
      palette,
      paletteEntry: entry,
      paletteId: entry.id,
      idx,
      colors,
      counts,
      gridW: w,
      gridH: h,
    },
    edits,
    unknown,
  };
}

/**
 * 导入图纸的 palette 按文件槽位排列，重新生成时的 palette 按整张色卡排列。
 * 手绘跨色卡必须按颜色转换，不能沿用旧数组下标。擦除记录始终保留。
 */
export function remapEdits(edits, previous, palette, k) {
  const mapped = new Map();
  if (!edits.size) return mapped;
  const lookup = new Map(), usage = new Map();
  const nearest = makeLabMatcher(palette);
  for (const [i, old] of edits) {
    if (old === -2) { mapped.set(i, -2); continue; }
    const src = previous[old];
    if (!src) continue;
    if (!lookup.has(old)) {
      const exact = palette.findIndex(p => p === src || (p.code === src.code && p.hex === src.hex));
      lookup.set(old, exact >= 0 ? exact : nearest(src.L, src.A, src.B));
    }
    const pi = lookup.get(old);
    mapped.set(i, pi);
    usage.set(pi, (usage.get(pi) || 0) + 1);
  }
  // 缩小色数上限时优先保留手绘用量最多的色号，剩余颜色映射到最近的保留色。
  if (usage.size > k) {
    const keep = [...usage.keys()].sort((a, b) => usage.get(b) - usage.get(a)).slice(0, k);
    const match = makeLabMatcher(keep.map(pi => palette[pi]));
    const replacements = new Map();
    for (const pi of usage.keys()) {
      if (keep.includes(pi)) continue;
      const p = palette[pi];
      replacements.set(pi, keep[match(p.L, p.A, p.B)]);
    }
    for (const [i, pi] of mapped) if (replacements.has(pi)) mapped.set(i, replacements.get(pi));
  }
  return mapped;
}

/* ------------------------------------------------------------------ */
/* 文件名                                                              */
/* ------------------------------------------------------------------ */

export function projectFileName(title, w, h) {
  const safe =
    String(title || '拼豆图纸')
      .replace(/[\\/:*?"<>|\r\n\t]/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60) || '拼豆图纸';
  const ww = isInt(w) ? w : 0;
  const hh = isInt(h) ? h : 0;
  return `${safe}-${ww}x${hh}-拼豆图纸.json`;
}

/** 文件大小给人看的字符串 */
export function sizeLabel(chars) {
  const kb = chars / 1024;
  return kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(kb))} KB`;
}
