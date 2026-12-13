<div align="center">
  <img src="docs/logo.svg" width="88" height="88" alt="pic2bead">
  <h1>pic2bead</h1>
  <p>把一张照片变成能照着拼的图纸，顺手算好每个色号要买多少颗豆子。</p>
  <p>
    <a href="https://chongxiaochen.github.io/pic2bead/"><strong>在线使用</strong></a> ·
    <a href="https://chongxiaochen.github.io/pic2bead/?demo">试试猫咪示例</a> ·
    <a href="https://github.com/ChongxiaoChen/pic2bead/archive/refs/heads/gh-pages.zip">离线版 ZIP</a> ·
    <a href="docs/guide.zh-CN.md">使用手册</a> · <a href="README.en.md">English</a>
  </p>
  <p>
    <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/License-MIT-19856f?style=flat-square"></a>
    <a href="src/quantize.js"><img alt="JavaScript" src="https://img.shields.io/badge/JavaScript-ESM-f7df1e?style=flat-square&amp;logo=javascript"></a>
    <a href="https://chongxiaochen.github.io/pic2bead/"><img alt="GitHub Pages" src="https://img.shields.io/badge/GitHub-Pages-ef631c?style=flat-square&amp;logo=github"></a>
  </p>
</div>

[![原图与生成的猫咪毛线球图纸，橙线标出了四块底板的边界](docs/preview.png)](https://chongxiaochen.github.io/pic2bead/?demo)

这只猫用了 **10,816 颗豆子**。图纸有 104 × 104 格，正好铺满 4 块 52 × 52 的底板。用 2.6 mm 迷你豆，成品边长约 27 cm。换成 5 mm 标准豆，边长约 52 cm。

## 做第一张图纸

1. **选图并裁切**。把图片拖进[生成器](https://chongxiaochen.github.io/pic2bead/)，或按 `Ctrl+V` 粘贴。拖框圈出主体，双击预览图恢复全图。
2. **选手头的材料**。选色卡、底板和豆径，再设置格数。第一次可以从 32 色上限开始，想保留更多层次就提高上限。
3. **放大修细节**。滚轮缩放，按 `I` 取色、`B` 补画、`E` 擦除、`H` 拖动。清单会随手绘同步更新。
4. **保存和开拼**。点「保存图纸」留一份可编辑的 `.bead.json`。用「清单 CSV」备料，用「导出 PNG」在手机上看色号，或点「打印图纸」按底板分成 A4 页面。

图片处理在浏览器本地完成，原图无需上传。浏览器会尝试自动保存最近一张图纸。**打开示例或换图前，先保存手头的作品**。项目文件可能包含原图副本，分享前请留意。

## 图纸规格

| 设置 | 支持范围 |
| --- | --- |
| 色卡 | MARD 221、MARD 291、Perler MIDI 103、Hama MIDI 92、Artkal S 199 |
| 尺寸 | 宽和高各 8–156 格，可锁定原图比例 |
| 分板 | 29 × 29、52 × 52、78 × 78，边缘可留空 |
| 成品估算 | 2.6、5、10 mm，豆径只影响尺寸估算 |
| 导出 | 标注 PNG、纯净网格 PNG、A4 分页打印、CSV 清单、可编辑项目 |

色卡是参考色，实物会受材质、光线和批次影响。更多操作见[使用手册](docs/guide.zh-CN.md)。

## 从图片到色号

- **按面积取色**。像素跨越多个格子时，按重叠面积在线性 RGB 空间里平均。保留透明背景或抠色时，有效覆盖率低于 50% 的格子留空。
- **控制用色数量**。限色时按出现频率加权，用 k-means++ 初始化聚类。选择全部颜色时直接匹配色卡。
- **匹配实体豆子**。按 CIEDE2000 色差挑选最接近的可用色号。可选 Floyd–Steinberg 抖动，用相邻格的不同色号表现渐变。

实现见[图像量化](src/quantize.js)和[色差计算](src/color.js)。

## 离线使用与本地构建

下载[离线版 ZIP](https://github.com/ChongxiaoChen/pic2bead/archive/refs/heads/gh-pages.zip)，解压后双击 `index.html`，就能直接使用。

从源码构建需要 Node.js 18 或更高版本，无需安装 npm 依赖。

```sh
git clone https://github.com/ChongxiaoChen/pic2bead.git
cd pic2bead
npm run check
```

用浏览器打开生成的 `dist/index.html`。它包含全部脚本、样式、色卡和示例图，复制这一个文件就能离线使用。只需重新打包时运行 `npm run build`。网站更新方式见[发布说明](docs/guide.zh-CN.md#发布网页)。

## 许可与来源

项目代码采用 [MIT 许可证](LICENSE)。色卡来自 [MakeBead](https://github.com/makebead/craft-color-codes) 和 [maxcleme](https://github.com/maxcleme/beadcolors)，各自的来源、许可及转换说明见[第三方声明](THIRD_PARTY_NOTICES.md)。
