# 第三方色卡数据

本声明只适用于下列色卡数据。

## MARD 221 和 MARD 291

原始数据由 MakeBead 的 [craft-color-codes](https://github.com/makebead/craft-color-codes) 提供。其汇编及英文命名等标注为 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。该标注不覆盖全部上游色值。各来源及说明保留在 [mard-221.json](data/mard-221.json) 和 [mard-291.json](data/mard-291.json) 中。

## Perler MIDI、Hama MIDI 和 Artkal S

这三套色卡来自 [maxcleme/beadcolors](https://github.com/maxcleme/beadcolors) 的测量数据，经 [craft-color-codes](https://github.com/makebead/craft-color-codes) 整理。原始出处及说明保留在 [perler-midi.json](data/perler-midi.json)、[hama-midi.json](data/hama-midi.json) 和 [artkal-s.json](data/artkal-s.json) 中。

本项目通过 `tools/gen-palettes.mjs` 提取以上五套色卡的色号、名称与 HEX 值，统一字段格式并生成 JavaScript 色卡数据。

MIT License

Copyright (c) 2020 maxcleme

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
