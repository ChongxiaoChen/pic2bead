// export.test.mjs — 豆子清单 / 采购清单只列「用到的颜色」：
// usedSlots / usedColorCount 过滤数量为 0 的槽位，buildCSV 也跟着过滤。
//
// 运行：node test/export.test.mjs
import { usedSlots, usedColorCount, buildCSV, totalBeans, printPattern, renderPlainPNG } from '../src/exports.js';
import { makeRenderInfo } from '../src/render.js';
import { makeDocumentStub } from '../tools/canvas-stub.mjs';

let passed = 0;
const fails = [];
function ok(cond, msg) {
  if (cond) passed++;
  else fails.push(msg);
}
function eq(a, b, msg) {
  ok(a === b, `${msg}（期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}）`);
}

/** 造一个最小 result：counts 决定哪些颜色算「用到了」 */
function makeResult(counts, colors) {
  const palette = [];
  for (let i = 0; i < 20; i++) {
    palette.push({ code: 'P' + i, hex: '#000000', name: '色' + i });
  }
  const idx = new Int16Array(counts.length * 3);
  counts.forEach((c, s) => {
    for (let k = 0; k < c; k++) idx[s * 3 + Math.min(k, 2)] = s;
  });
  return {
    cells: { w: 3, h: counts.length },
    gridW: 3,
    gridH: counts.length,
    palette,
    colors: colors || counts.map((_, s) => s + 2),
    counts,
    idx,
  };
}

// 1) 过滤：只有 counts > 0 的槽位
{
  const r = makeResult([5, 0, 2]);
  const slots = usedSlots(r);
  eq(slots.length, 2, 'usedSlots 只保留用到的颜色');
  eq(
    slots.map((x) => `${x.slot}:${x.pi}`).join(','),
    '0:2,2:4',
    'usedSlots 保留原始槽位与色卡下标'
  );
  eq(usedColorCount(r), 2, 'usedColorCount 数量');
  eq(totalBeans(r), 7, 'totalBeans 不受 0 影响');
}

// 2) 全部为 0 时清单为空
{
  const r = makeResult([0, 0, 0]);
  eq(usedColorCount(r), 0, '全 0 → 0 种颜色');
  const csv = buildCSV(r);
  eq(csv.split('\r\n').length, 2, '全 0 时 CSV 只剩表头 + 合计行');
  ok(csv.includes('合计,,0'), '全 0 时合计为 0');
}

// 3) CSV 只导出用到的颜色，合计正确
{
  const r = makeResult([5, 0, 2]);
  const csv = buildCSV(r);
  const lines = csv.replace(/^\uFEFF/, '').split('\r\n');
  eq(lines.length, 4, 'CSV 行数 = 表头 + 2 色 + 合计');
  eq(lines[0], '色号,HEX,数量', 'CSV 表头');
  ok(lines[1].startsWith('P2,'), '第一行是用到的颜色 P2');
  ok(!csv.includes('P3'), '数量为 0 的 P3 不出现');
  ok(lines[3].startsWith('合计,'), '最后一行是合计');
  ok(lines[3].endsWith(',7'), 'CSV 合计 7 颗');
}

// 4) 中间槽位为 0 时，导出顺序不变（仍按用量排序后的槽位顺序）
{
  const r = makeResult([1, 0, 9, 0, 4]);
  const slots = usedSlots(r);
  eq(JSON.stringify(slots.map((x) => x.slot)), '[0,2,4]', '保留原顺序并跳过 0');
  eq(usedColorCount(r), 3, '5 个槽位里只用了 3 种');
}

// 5) 手绘后的数量排序不能改变格点本身的槽位。
{
  const r = makeResult([1, 0, 9, 0, 4]);
  const csv = buildCSV(r).split('\r\n');
  ok(csv[1].startsWith('P4,') && csv[2].startsWith('P6,'), '导出按最新用量排序');
  eq(r.colors.join(','), '2,3,4,5,6', '清单排序不改颜色数组');
}

// 6) 超过一页的清单，打印页码、标题和实际行数应一致。
{
  const colors = Array.from({ length: 144 }, (_, i) => i);
  const r = {
    cells: { w: 12, h: 12 }, colors, counts: colors.map(() => 1), idx: Int16Array.from(colors),
    palette: colors.map(i => ({ code: 'P' + i, hex: '#AABBCC' })),
  };
  globalThis.document = makeDocumentStub();
  const info = makeRenderInfo(r);
  printPattern(r, info, { title: '图纸 <A> & B', paletteLabel: 'TEST', boardSize: 29 });
  const frame = document.elements.find(el => el.tagName === 'IFRAME');
  const html = frame.contentDocument.text;
  ok(html.includes('图纸 &lt;A&gt; &amp; B') && !html.includes('<A>'), '打印标题只按文本处理');
  eq((html.match(/class="lg-item"/g) || []).length, 144, '多页清单无遗漏');
  eq((html.match(/<section class="page">/g) || []).length, 3, '一块底板和两页清单');
  ok(html.includes('第 1 / 3 页') && html.includes('第 3 / 3 页'), '清单分页计入总页数');
  const plain = renderPlainPNG(r, info);
  ok(!plain.commands.some(c => c.op === 'text'), '纯净图不应含文字');
  delete globalThis.document;
}

// ---------- 汇总 ----------
if (fails.length) {
  console.error(`✗ 导出清单测试失败 ${fails.length} 项：`);
  for (const f of fails) console.error('  - ' + f);
  process.exit(1);
}
console.log(`✓ 导出清单：${passed} 项通过`);
