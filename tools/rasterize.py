#!/usr/bin/env python
# rasterize.py — 把 canvas-stub.mjs 记录下来的绘制指令用 Pillow 画成 PNG。
#
# 用法: python tools/rasterize.py out/export-canvas.json out/export.png [out/export-crop.png]
# 说明: JSON 里的坐标是 canvas 设备像素（生成端已经乘过 ss=2），这里按设备像素画，
#       最后再按 ss 缩回 CSS 尺寸，得到与浏览器接近的抗锯齿效果。

import json
import math
import os
import sys

from PIL import Image, ImageDraw, ImageFont

FONTS = {
    ("sans", False): [r"C:\Windows\Fonts\msyh.ttc", r"C:\Windows\Fonts\segoeui.ttf"],
    ("sans", True): [r"C:\Windows\Fonts\msyhbd.ttc", r"C:\Windows\Fonts\segoeuib.ttf"],
    ("mono", False): [r"C:\Windows\Fonts\consola.ttf", r"C:\Windows\Fonts\cour.ttf"],
    ("mono", True): [r"C:\Windows\Fonts\consolab.ttf", r"C:\Windows\Fonts\courbd.ttf"],
}
_font_cache = {}


def get_font(px, bold, mono):
    key = (px, bool(bold), bool(mono))
    if key in _font_cache:
        return _font_cache[key]
    for p in FONTS[("mono" if mono else "sans", bool(bold))]:
        if os.path.exists(p):
            try:
                f = ImageFont.truetype(p, max(1, int(px)))
                _font_cache[key] = f
                return f
            except Exception:
                pass
    try:
        f = ImageFont.load_default(max(1, int(px)))
    except TypeError:
        f = ImageFont.load_default()
    _font_cache[key] = f
    return f


def parse_color(s):
    if not s:
        return (0, 0, 0, 255)
    s = s.strip()
    if s.startswith("#"):
        h = s[1:]
        if len(h) == 3:
            h = "".join(c * 2 for c in h)
        if len(h) >= 6:
            return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), 255)
        return (0, 0, 0, 255)
    if s.startswith("rgb"):
        inner = s[s.find("(") + 1 : s.rfind(")")]
        parts = [p.strip() for p in inner.split(",")]
        r, g, b = [float(p) for p in parts[:3]]
        a = float(parts[3]) if len(parts) > 3 else 1.0
        return (int(r), int(g), int(b), int(max(0.0, min(1.0, a)) * 255))
    return (0, 0, 0, 255)


def anchor_of(align, baseline):
    h = {"left": "l", "start": "l", "center": "m", "right": "r", "end": "r"}.get(align, "l")
    v = {
        "alphabetic": "s",
        "middle": "m",
        "top": "t",
        "bottom": "b",
        "hanging": "t",
        "ideographic": "s",
    }.get(baseline, "s")
    return h + v


def rect_box(x, y, w, h):
    return (
        int(math.floor(x)),
        int(math.floor(y)),
        int(math.ceil(x + w)),
        int(math.ceil(y + h)),
    )


def clamp_box(box, W, H):
    x0, y0, x1, y1 = box
    x0 = max(0, min(W, x0))
    x1 = max(0, min(W, x1))
    y0 = max(0, min(H, y0))
    y1 = max(0, min(H, y1))
    return (x0, y0, x1, y1)


def cmd_bbox(cmd, W, H):
    op = cmd["op"]
    lw = max(1.0, float(cmd.get("lw", 1)))
    pad = int(math.ceil(lw / 2)) + 2
    if op in ("fillRect", "strokeRect", "clearRect"):
        x0, y0, x1, y1 = rect_box(cmd["x"], cmd["y"], cmd["w"], cmd["h"])
        return clamp_box((x0 - pad, y0 - pad, x1 + pad, y1 + pad), W, H)
    if op == "line":
        x0 = min(cmd["x1"], cmd["x2"]) - pad
        x1 = max(cmd["x1"], cmd["x2"]) + pad
        y0 = min(cmd["y1"], cmd["y2"]) - pad
        y1 = max(cmd["y1"], cmd["y2"]) + pad
        return clamp_box((int(x0), int(y0), int(x1), int(y1)), W, H)
    if op == "polygon":
        xs = [p[0] for p in cmd["pts"]]
        ys = [p[1] for p in cmd["pts"]]
        return clamp_box(
            (int(min(xs)) - pad, int(min(ys)) - pad, int(max(xs)) + pad, int(max(ys)) + pad), W, H
        )
    if op == "text":
        font = get_font(cmd.get("px", 12), cmd.get("bold"), cmd.get("mono"))
        anchor = anchor_of(cmd.get("align", "left"), cmd.get("baseline", "alphabetic"))
        probe = ImageDraw.Draw(Image.new("L", (1, 1)))
        try:
            box = probe.textbbox((cmd["x"], cmd["y"]), cmd["text"], font=font, anchor=anchor)
        except Exception:
            box = (cmd["x"], cmd["y"], cmd["x"] + 200, cmd["y"] + 40)
        return clamp_box((int(box[0]) - 3, int(box[1]) - 3, int(box[2]) + 3, int(box[3]) + 3), W, H)
    return None


def paint_shape(dr, cmd, fill, ox=0, oy=0):
    """在给定的 draw 上画一个图形；ox/oy 是局部坐标原点（mask 用）。"""
    op = cmd["op"]
    if op == "fillRect":
        x0, y0, x1, y1 = rect_box(cmd["x"], cmd["y"], cmd["w"], cmd["h"])
        if x1 > x0 and y1 > y0:
            dr.rectangle([x0 - ox, y0 - oy, x1 - 1 - ox, y1 - 1 - oy], fill=fill)
    elif op == "clearRect":
        x0, y0, x1, y1 = rect_box(cmd["x"], cmd["y"], cmd["w"], cmd["h"])
        if x1 > x0 and y1 > y0:
            dr.rectangle([x0 - ox, y0 - oy, x1 - 1 - ox, y1 - 1 - oy], fill=(255, 255, 255, 255))
    elif op == "strokeRect":
        x0, y0, x1, y1 = rect_box(cmd["x"], cmd["y"], cmd["w"], cmd["h"])
        lw = max(1, int(round(float(cmd.get("lw", 1)))))
        dr.rectangle([x0 - ox, y0 - oy, x1 - 1 - ox, y1 - 1 - oy], outline=fill, width=lw)
    elif op == "line":
        lw = max(1, int(round(float(cmd.get("lw", 1)))))
        dr.line(
            [(cmd["x1"] - ox, cmd["y1"] - oy), (cmd["x2"] - ox, cmd["y2"] - oy)],
            fill=fill,
            width=lw,
        )
    elif op == "polygon":
        pts = [(p[0] - ox, p[1] - oy) for p in cmd["pts"]]
        dr.polygon(pts, fill=fill)
    elif op == "text":
        font = get_font(cmd.get("px", 12), cmd.get("bold"), cmd.get("mono"))
        anchor = anchor_of(cmd.get("align", "left"), cmd.get("baseline", "alphabetic"))
        try:
            dr.text((cmd["x"] - ox, cmd["y"] - oy), cmd["text"], font=font, fill=fill, anchor=anchor)
        except Exception:
            dr.text((cmd["x"] - ox, cmd["y"] - oy), cmd["text"], font=font, fill=fill)
    elif op == "image":
        pass


def render(canvas, ss=2):
    W = int(canvas["width"])
    H = int(canvas["height"])
    base = Image.new("RGBA", (W, H), (255, 255, 255, 255))
    draw = ImageDraw.Draw(base)

    n_alpha = 0
    for cmd in canvas["commands"]:
        color = parse_color(cmd.get("color"))
        # 文字一律走 mask 合成：PIL 直接把文字画进 RGBA 时，抗锯齿边缘会写进 alpha，
        # 之后转 RGB 会在字边缘留下黑边。
        if color[3] >= 255 and cmd["op"] != "text":
            paint_shape(draw, cmd, color)
            continue
        # 半透明：先在局部 mask 上画，再按覆盖度混进底色（避免 PIL 直接写入 alpha）
        box = cmd_bbox(cmd, W, H)
        if not box:
            continue
        x0, y0, x1, y1 = box
        if x1 <= x0 or y1 <= y0:
            continue
        mask = Image.new("L", (x1 - x0, y1 - y0), 0)
        mdraw = ImageDraw.Draw(mask)
        paint_shape(mdraw, cmd, color[3], ox=x0, oy=y0)
        region = base.crop(box)
        px = region.load()
        mpx = mask.load()
        r, g, b = color[0], color[1], color[2]
        bw, bh = x1 - x0, y1 - y0
        for yy in range(bh):
            for xx in range(bw):
                a = mpx[xx, yy]
                if not a:
                    continue
                k = a / 255.0
                pr, pg, pb, pa = px[xx, yy]
                px[xx, yy] = (
                    int(pr + (r - pr) * k),
                    int(pg + (g - pg) * k),
                    int(pb + (b - pb) * k),
                    pa,
                )
        base.paste(region, (x0, y0))
        n_alpha += 1

    if ss and ss > 1 and W % ss == 0 and H % ss == 0:
        base = base.resize((W // ss, H // ss), Image.LANCZOS)
    else:
        base = base.convert("RGB")
    return base, n_alpha


def main():
    src = sys.argv[1]
    dst = sys.argv[2]
    with open(src, "r", encoding="utf-8") as f:
        canvas = json.load(f)
    img, n_alpha = render(canvas, canvas.get("ss", 1))
    img.convert("RGB").save(dst)
    print(f"{src}: {canvas['width']}x{canvas['height']} → {img.width}x{img.height}, "
          f"{len(canvas['commands'])} 条指令（半透明 {n_alpha}）→ {dst}")
    if len(sys.argv) > 3:
        crop_path = sys.argv[3]
        W, H = img.width, img.height
        cx = int(W * 0.5)
        cy = int(H * 0.5)
        s = min(1100, W, H)
        box = (max(0, cx - s // 2), max(0, cy - s // 2), min(W, cx + s // 2), min(H, cy + s // 2))
        img.crop(box).convert("RGB").save(crop_path)
        print(f"局部放大: {box} → {crop_path}")


if __name__ == "__main__":
    main()
