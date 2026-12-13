// 图纸项目文件自测：node test/project.test.mjs
import { PALETTES } from '../src/palettes.generated.js';
import { compilePalette } from '../src/quantize.js';
import {
  PROJECT_KIND, PROJECT_VERSION, DEFAULT_SETTINGS,
  bytesToBase64, base64ToBytes, encodeSlots, decodeSlots,
  normalizeSettings, normalizeCrop,
  encodeProject, parseProject, buildPatternFromProject, remapEdits,
  projectFileName, sizeLabel,
} from '../src/project.js';

let pass = 0, fail = 0;
function ok(cond, msg, extra = '') {
  if (cond) { pass++; }
  else { fail++; console.log(`  ✗ ${msg}${extra ? '  ' + extra : ''}`); }
}
function throws(fn, re, msg) {
  try { fn(); ok(false, msg, '没有抛错'); }
  catch (e) { ok(re.test(String(e && e.message)), msg, `got "${e && e.message}"`); }
}

const ENTRY = PALETTES[0];
const COMPILED = compilePalette(ENTRY);

/* ---------------- 1. base64 与格点编码 ---------------- */
console.log('1) base64 与格点编码');
{
  const bytes = new Uint8Array([0, 255, 1, 128, 42]);
  const back = base64ToBytes(bytesToBase64(bytes));
  ok(back.length === bytes.length && bytes.every((v, i) => back[i] === v), 'bytes base64 往返');

  const slots = new Int16Array([0, 1, 2, -1, 300, -2, 64, 1023, -1]);
  const rt = decodeSlots(encodeSlots(slots), slots.length);
  ok(rt.length === slots.length, '格点数量');
  ok(slots.every((v, i) => rt[i] === v), '格点（含 -1 / -2 / 大数）往返');

  throws(() => decodeSlots(encodeSlots(slots), slots.length + 1), /长度不对/, '格点长度不符时报错');
  throws(() => decodeSlots('', 3), /缺失/, '格点数据为空时报错');
}

/* ---------------- 2. 字段规整 ---------------- */
console.log('2) 字段规整');
{
  const d = normalizeSettings({});
  ok(d.paletteId === '' && d.k === 32 && d.gridW === 104 && d.legendSort === 'count', '空设置的默认值');
  ok(d.bgMode === 'keep' && d.bgColor === '#ffffff' && d.showCodes === true, '默认背景/显示');
  ok(d.board === 52, '底板默认 52');
  ok(normalizeSettings({ board: 29 }).board === 29 && normalizeSettings({ board: 78 }).board === 78, '底板 29 / 78 原样保留');
  ok(normalizeSettings({ board: 40 }).board === 52 && normalizeSettings({ board: 'x' }).board === 52, '非法底板回 52');
  ok(d.beadSize === 2.6, '豆子规格默认 2.6mm');
  ok(normalizeSettings({ beadSize: 5 }).beadSize === 5 && normalizeSettings({ beadSize: 10 }).beadSize === 10, '豆子 5 / 10 原样保留');
  ok(normalizeSettings({ beadSize: 7 }).beadSize === 2.6 && normalizeSettings({ beadSize: 'x' }).beadSize === 2.6, '非法豆子规格回 2.6mm');

  const s = normalizeSettings({
    paletteId: 'x'.repeat(100), k: 999, gridW: 0, gridH: 9999, lockAspect: 'yes',
    dither: -5, brightness: 9, contrast: 0.1, saturation: 3,
    bgMode: 'key', bgColor: ' #ABCDEF ', bgTolerance: 99,
    showCodes: 0, showBoard: 'no', legendSort: 'abc',
  });
  ok(s.paletteId.length === 64, '色卡 id 截断');
  ok(s.k === 512 && s.gridW === 8 && s.gridH === 200, '数字夹取');
  ok(s.lockAspect === true, '非法布尔回默认');
  ok(s.dither === 0 && s.brightness === 1.5 && s.contrast === 0.5 && s.saturation === 2, '滑杆夹取');
  ok(s.bgMode === 'key' && s.bgColor === '#abcdef' && s.bgTolerance === 40, '背景字段');
  ok(s.showCodes === true && s.showBoard === true, '显示字段回默认');
  ok(s.legendSort === 'count', '非法排序回 count');

  const c0 = normalizeCrop(undefined);
  ok(c0.x === 0 && c0.y === 0 && c0.w === 1 && c0.h === 1, '默认全图裁切');
  const c1 = normalizeCrop({ x: -3, y: 0.8, w: 0.5, h: 0.5 });
  ok(c1.x === 0 && Math.abs(c1.y + c1.h - 1) < 1e-9, '裁切越界夹取');
  const c2 = normalizeCrop({ x: 0.1, y: 0.1, w: 0.001, h: 0.001 });
  ok(c2.w === 0.02 && c2.h === 0.02, '裁切最小尺寸');
}

/* ---------------- 3. 编码 / 解析往返 ---------------- */
console.log('3) 编码 / 解析往返');
const W = 12, H = 10;
const INDICES = [0, 10, 50, 100]; // 编译后色卡里的下标
const HEX = INDICES.map((pi) => COMPILED[pi].hex.toUpperCase());
const IDX = new Int16Array(W * H);
for (let i = 0; i < IDX.length; i++) IDX[i] = i % 7 === 6 ? -1 : i % 4;
const EDITS = new Map([[0, INDICES[1]], [1, -2], [W * H - 1, INDICES[3]]]);

let raw = null;
{
  raw = encodeProject({
    title: '  测试 图纸  ',
    settings: { ...DEFAULT_SETTINGS, paletteId: ENTRY.id, k: 16, dither: 40, legendSort: 'code' },
    crop: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 },
    pattern: { w: W, h: H, idx: IDX, colors: INDICES, edits: EDITS, palette: COMPILED },
    image: { dataUrl: 'data:image/png;base64,iVBORw0KGgo=', width: 720, height: 720, name: 'x.png' },
    savedAt: '2026-01-01T00:00:00.000Z',
  });
  ok(raw.kind === PROJECT_KIND && raw.version === PROJECT_VERSION, '文件标识与版本');
  ok(raw.title === '测试 图纸', '标题去空格');
  ok(raw.pattern.w === W && raw.pattern.h === H, '尺寸');
  ok(JSON.stringify(raw.pattern.hex) === JSON.stringify(HEX), '色号大写存储');
  ok(raw.pattern.edits.length === 3 && raw.pattern.edits[0][0] === 0 && raw.pattern.edits[0][1] === 1, '手绘记录转槽位号');
  ok(raw.pattern.edits[1][1] === -2, '擦除记录保留 -2');
  ok(raw.image && raw.image.dataUrl.startsWith('data:image/png'), '内嵌原图');
  ok(raw.settings.k === 16 && raw.settings.dither === 40 && raw.settings.legendSort === 'code', '设置保存');
}

const parsed = parseProject(JSON.stringify(raw));
{
  ok(parsed.title === '测试 图纸', '解析标题');
  ok(parsed.pattern.w === W && parsed.pattern.h === H, '解析尺寸');
  ok(parsed.pattern.idx.length === W * H, '解析格点数量');
  ok(parsed.pattern.idx.every((v, i) => v === IDX[i]), '解析格点值');
  ok(JSON.stringify(parsed.pattern.hex) === JSON.stringify(HEX), '解析色号');
  ok(parsed.pattern.edits.length === 3, '解析手绘记录');
  ok(parsed.settings.paletteId === ENTRY.id && parsed.settings.k === 16, '解析设置');
  ok(Math.abs(parsed.crop.x - 0.1) < 1e-9 && Math.abs(parsed.crop.h - 0.4) < 1e-9, '解析裁切');
  ok(parsed.image && parsed.image.width === 720, '解析内嵌原图');

  // 把解析结果喂回内存时的路线
  const built = buildPatternFromProject(parsed.pattern, COMPILED, ENTRY);
  const res = built.result;
  ok(res.gridW === W && res.gridH === H && res.cells.w === W && res.cells.h === H, '还原 result 尺寸');
  ok(res.colors.length === INDICES.length, '还原槽位数');
  ok(res.palette.every((p, slot) => p.hex.toUpperCase() === HEX[slot]), '还原槽位色号对应');
  ok(res.paletteEntry === ENTRY, '色卡相同时沿用原色卡');
  ok(built.unknown.length === 0, '没有自定义色');
  const expectCounts = [0, 0, 0, 0];
  for (const v of IDX) if (v >= 0) expectCounts[v]++;
  ok(JSON.stringify(res.counts) === JSON.stringify(expectCounts), '重新统计用量', JSON.stringify(res.counts));
  ok(built.edits.get(0) === 1 && built.edits.get(1) === -2, '手绘记录还原成色卡下标');
  ok(built.edits.get(W * H - 1) === 3, '最后一格手绘记录');
}

/* ---------------- 4. 换色卡 / 自定义色 ---------------- */
console.log('4) 换色卡与自定义色');
{
  const pat = { w: W, h: H, hex: [COMPILED[0].hex.toUpperCase(), '#010203'], idx: new Int16Array(W * H), edits: [] };
  for (let i = 0; i < pat.idx.length; i++) pat.idx[i] = i % 2;
  const built = buildPatternFromProject(pat, COMPILED, ENTRY);
  ok(built.unknown.length === 1 && built.unknown[0] === '#010203', '未知色进入 unknown');
  ok(built.result.palette[0] === COMPILED[0], '已知色沿用色卡条目');
  const custom = built.result.palette[1];
  ok(custom.code === '010203' && custom.name === '自定义' && custom.hex === '#010203', '自定义色合成');
  ok(Number.isFinite(custom.L) && Number.isFinite(custom.A) && Number.isFinite(custom.B), '自定义色有 Lab');
  ok(built.result.paletteEntry.id === 'imported', '带自定义色时图例标题变导入');
  ok(/1 色/.test(built.result.paletteEntry.label), '标题注明色数');
  ok(built.result.colors[1] === 1, '槽位映射到合成色');

  const empty = buildPatternFromProject(pat, [], null);
  ok(empty.unknown.length === 2 && empty.result.palette.length === 2, '空色卡全部按自定义色保留');
}

/* ---------------- 5. 坏文件校验 ---------------- */
console.log('5) 坏文件校验');
{
  throws(() => parseProject(''), /空的/, '空字符串');
  throws(() => parseProject('   '), /空的/, '空白字符串');
  throws(() => parseProject('{oops'), /JSON/, '非 JSON');
  throws(() => parseProject(JSON.stringify({ kind: 'other', version: 1 })), /不是拼豆图纸/, '别的 kind');
  throws(() => parseProject(JSON.stringify({ name: 'x' })), /缺少文件标识/, '没有标识');
  throws(() => parseProject(JSON.stringify({ kind: PROJECT_KIND, version: 0 })), /版本号无效/, '版本 0');
  throws(() => parseProject(JSON.stringify({ kind: PROJECT_KIND, version: 99 })), /比当前工具新/, '未来版本');
  throws(() => parseProject(JSON.stringify({ kind: PROJECT_KIND, version: 1 })), /缺少图案/, '缺少 pattern');
  throws(
    () => parseProject(JSON.stringify({ kind: PROJECT_KIND, version: 1, pattern: { w: 5, h: 5 } })),
    /尺寸无效/, '尺寸过小',
  );
  throws(
    () => parseProject(JSON.stringify({ kind: PROJECT_KIND, version: 1, pattern: { w: 8, h: 8, hex: ['zzz'], idx: '' } })),
    /#RRGGBB/, '色号格式',
  );
  throws(
    () => parseProject(JSON.stringify({ kind: PROJECT_KIND, version: 1, pattern: { w: 8, h: 8, hex: ['#FFFFFF'], idx: encodeSlots(new Int16Array(63)) } })),
    /长度不对/, '格点数量不符',
  );
  throws(
    () => parseProject(JSON.stringify({
      kind: PROJECT_KIND, version: 1,
      pattern: { w: 8, h: 8, hex: ['#FFFFFF'], idx: encodeSlots(new Int16Array(64).fill(1)) },
    })),
    /超出范围/, '槽位越界',
  );

  // 非法手绘记录被丢弃，不影响打开
  const p = parseProject(JSON.stringify({
    kind: PROJECT_KIND, version: 1,
    pattern: {
      w: 8, h: 8, hex: ['#FFFFFF'], idx: encodeSlots(new Int16Array(64)),
      edits: [[0, 0], [999, 0], [1, 5], [2, -3], 'bad', [3, -2], [4, -1]],
    },
  }));
  ok(p.pattern.edits.length === 2, '非法手绘记录被过滤', JSON.stringify(p.pattern.edits));
  ok(p.pattern.edits[1][1] === -2, '合法擦除记录保留');
}

/* ---------------- 6. 文件名与大小 ---------------- */
console.log('6) 文件名与大小');
{
  const name = projectFileName('a/b:c*? 猫咪', 68, 68);
  ok(/^a_b_c__ 猫咪-68x68-拼豆图纸\.json$/.test(name), '文件名过滤非法字符', name);
  ok(projectFileName('', 10, 10) === '拼豆图纸-10x10-拼豆图纸.json', '空标题兜底');
  ok(projectFileName('x', NaN, 10).endsWith('-0x10-拼豆图纸.json'), '非法尺寸兜底');
  ok(sizeLabel(500) === '1 KB' && sizeLabel(2048) === '2 KB', 'KB 显示');
  ok(sizeLabel(3 * 1024 * 1024) === '3.0 MB', 'MB 显示');
}

/* ---------------- 7. 内嵌原图校验 ---------------- */
console.log('7) 内嵌原图校验');
{
  const bad = encodeProject({
    title: 't',
    settings: DEFAULT_SETTINGS,
    crop: null,
    pattern: { w: W, h: H, idx: IDX, colors: INDICES, edits: EDITS, palette: COMPILED },
    image: { dataUrl: 'https://example.com/a.png', width: 10, height: 10 },
  });
  ok(bad.image === null, '非 dataURL 原图被丢弃');
  const bad2 = encodeProject({
    title: 't',
    settings: DEFAULT_SETTINGS,
    crop: null,
    pattern: { w: W, h: H, idx: IDX, colors: INDICES, edits: EDITS, palette: COMPILED },
    image: { dataUrl: 'data:text/plain;base64,AAAA', width: 10, height: 10 },
  });
  ok(bad2.image === null, '非图片 dataURL 被丢弃');

  throws(
    () => encodeProject({ pattern: { w: 2000, h: 8, idx: new Int16Array(10), colors: [0], palette: COMPILED } }),
    /尺寸无效/, '保存时尺寸校验',
  );
  throws(
    () => encodeProject({ pattern: { w: W, h: H, idx: new Int16Array(3), colors: [0], palette: COMPILED } }),
    /格点数量/, '保存时格点数量校验',
  );
}

console.log('8) 手绘重新配色、重复色值、旧版兼容');
{
  const built = buildPatternFromProject(parsed.pattern, COMPILED, ENTRY);
  const edits = remapEdits(built.edits, built.result.palette, COMPILED, 32);
  ok(edits.get(0) === 10 && edits.get(1) === -2 && edits.get(W * H - 1) === 100, '导入后贴回手绘时使用原色卡下标');
  const reverse = [...COMPILED].reverse();
  const switched = remapEdits(edits, COMPILED, reverse, 32);
  ok(reverse[switched.get(0)].hex === COMPILED[10].hex, '换卡用颜色匹配，不能复用旧下标');
  const fewer = remapEdits(new Map([[0, 2], [1, 3], [2, 3], [3, -2]]), COMPILED, COMPILED, 1);
  ok(fewer.get(0) === 3 && fewer.get(1) === 3 && fewer.get(3) === -2, '压低色数上限时保留常用手绘色和橡皮擦');

  const entry = PALETTES.find(p => p.id === 'mard291');
  const palette = compilePalette(entry);
  const colors = ['R11', 'Q4'].map(c => palette.findIndex(p => p.code === c));
  const pattern = { w: 8, h: 8, idx: Int16Array.from({ length: 64 }, (_, i) => i % 2), palette, colors };
  const saved = encodeProject({ pattern });
  const load = () => buildPatternFromProject(parseProject(JSON.stringify(saved)).pattern, palette, entry).result;
  const result = load();
  ok(result.palette[0].code === 'R11' && result.palette[1].code === 'Q4', '同 HEX 不同色号原样往返');
  saved.pattern.codes[0] = 'A1';
  ok(load().palette[0].hex === palette[colors[0]].hex, '不符合色值的色号不覆盖已存颜色');
  delete saved.pattern.codes;
  ok(load().palette[0].code === 'Q4', '无色号字段的旧文件仍按 HEX 还原');
  pattern.idx[0] = 3;
  throws(() => encodeProject({ pattern }), /超出范围/, '保存前拒绝越界的槽位');
}

console.log(`\n${fail ? '✗' : '✓'} 图纸项目：${pass} 项通过${fail ? `，${fail} 项失败` : ''}`);
if (fail) process.exit(1);
