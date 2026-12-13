<div align="center">
  <img src="docs/logo.svg" width="88" height="88" alt="pic2bead">
  <h1>pic2bead</h1>
  <p>Turn a picture into a printable fuse bead pattern and a shopping list.</p>
  <p>
    <a href="https://chongxiaochen.github.io/pic2bead/"><strong>Open the app</strong></a> ·
    <a href="https://chongxiaochen.github.io/pic2bead/?demo">Try the cat example</a> ·
    <a href="https://github.com/ChongxiaoChen/pic2bead/archive/refs/heads/gh-pages.zip">Offline ZIP</a> ·
    <a href="README.md">简体中文</a>
  </p>
  <p>
    <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/License-MIT-19856f?style=flat-square"></a>
    <a href="src/quantize.js"><img alt="JavaScript" src="https://img.shields.io/badge/JavaScript-ESM-f7df1e?style=flat-square&amp;logo=javascript"></a>
    <a href="https://chongxiaochen.github.io/pic2bead/"><img alt="GitHub Pages" src="https://img.shields.io/badge/GitHub-Pages-ef631c?style=flat-square&amp;logo=github"></a>
  </p>
</div>

[![The editor with the cat and yarn pattern across four pegboards](docs/preview.png)](https://chongxiaochen.github.io/pic2bead/?demo)

The cat above takes **10,816 beads**. Its 104 × 104 grid fits four 52 × 52 pegboards. With 2.6 mm beads, the finished piece measures about 27 cm on each side. With 5 mm beads, it measures about 52 cm.

## Make your first pattern

The editor is in Simplified Chinese. The labels below match the buttons in the app.

1. **Choose an image** (选图). Drop a picture into the [editor](https://chongxiaochen.github.io/pic2bead/) or paste with `Ctrl+V`. Drag to crop and double-click the preview to restore the full image.
2. **Pick your supplies** (图纸规格). Select a palette, board size and bead diameter. Set the grid dimensions and start with the default limit of 32 colors. Raise it for finer shading.
3. **Touch up the grid**. Scroll to zoom. Press `I` to sample a bead, `B` to paint, `E` to erase and `H` to pan. The bead counts update as you edit.
4. **Save and print**. Choose 保存图纸 to save an editable `.bead.json` file. Export a shopping list with 清单 CSV, a labeled chart with 导出 PNG, or one A4 page per pegboard with 打印图纸.

Images are processed locally in your browser. The editor tries to keep the latest project in browser storage. **Save your work before opening the demo or switching images.** A project file can contain a copy of your picture, so check before sharing it.

## Pattern options

| Setting | Options |
| --- | --- |
| Palettes | MARD 221, MARD 291, Perler MIDI 103, Hama MIDI 92, Artkal S 199 |
| Grid | 8–156 cells per side, with an optional aspect ratio lock |
| Pegboards | 29 × 29, 52 × 52 or 78 × 78, including partial boards |
| Bead diameter | 2.6, 5 or 10 mm for estimating the finished size |
| Output | Labeled PNG, plain grid PNG, A4 print layouts, CSV and editable projects |

Palette colors are approximate. Lighting, materials and production batches affect how real beads look.

## How color matching works

- **Sample the grid.** Each pixel contributes in proportion to its overlap with a cell. Colors are averaged in linear RGB. With transparency or color removal enabled, cells with less than 50% coverage stay empty.
- **Limit the palette.** Weighted k-means with k-means++ initialization gives more influence to frequent colors. Selecting the full palette skips clustering.
- **Choose bead codes.** The matcher uses CIEDE2000 to find the closest available shade. Optional Floyd–Steinberg dithering distributes color error across nearby cells to soften gradients.

See [image quantization](src/quantize.js) and [color matching](src/color.js) for the implementation.

## Run offline or build from source

[Download the offline ZIP](https://github.com/ChongxiaoChen/pic2bead/archive/refs/heads/gh-pages.zip), extract it and open `index.html` in a browser.

To build from source, use Node.js 18 or newer. The project has no npm dependencies.

```sh
git clone https://github.com/ChongxiaoChen/pic2bead.git
cd pic2bead
npm run check
```

Open `dist/index.html` in your browser. The file includes the scripts, styles, palettes and demo image. Copy it to another computer to work offline. Run `npm run build` to rebuild just the HTML file.

## License and credits

The project code is available under the [MIT License](LICENSE). Palette data comes from [MakeBead](https://github.com/makebead/craft-color-codes) and [maxcleme](https://github.com/maxcleme/beadcolors). See [third-party notices](THIRD_PARTY_NOTICES.md) for data sources, terms and modifications.
