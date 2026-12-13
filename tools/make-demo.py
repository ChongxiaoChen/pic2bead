# make-demo.py — 生成首页示例图（扁平插画风格的小猫 + 毛线球）
# 用法: python tools/make-demo.py
# 输出: data/demo-cat.png (720x720)
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "data" / "demo-cat.png"

BASE = 720          # 逻辑坐标尺寸
SS = 3              # 超采样倍数
S = BASE * SS
U = S / BASE        # 逻辑坐标 -> 像素坐标


def px(v):
    return int(round(v * U))


def box(x0, y0, x1, y1):
    return [px(x0), px(y0), px(x1), px(y1)]


def pts(seq):
    return [(px(x), px(y)) for x, y in seq]


def w(v):
    """线宽（逻辑像素 -> 像素）"""
    return max(1, int(round(v * U)))


def radial_background():
    """暖色径向渐变背景"""
    yy = np.arange(S, dtype=np.float32)[:, None]
    xx = np.arange(S, dtype=np.float32)[None, :]
    cx, cy = S * 0.48, S * 0.36
    d = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2) / (S * 0.95)
    t = np.clip(d, 0.0, 1.0) ** 1.15

    c_in = np.array([255, 247, 231], dtype=np.float32)   # 中心奶油色
    c_out = np.array([243, 208, 178], dtype=np.float32)  # 边缘蜜桃色
    arr = c_in + (c_out - c_in) * t[..., None]

    # 顶部一点暖光
    glow = np.clip(1.0 - (np.sqrt((xx - S * 0.22) ** 2 + (yy - S * 0.10) ** 2) / (S * 0.55)), 0, 1)
    arr += (np.array([12, 10, 6], dtype=np.float32) * (glow ** 2)[..., None])
    return Image.fromarray(np.uint8(np.clip(arr, 0, 255)))


def tail_path(p0, p1, p2, n=90):
    out = []
    for i in range(n + 1):
        t = i / n
        x = (1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * p1[0] + t * t * p2[0]
        y = (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * p1[1] + t * t * p2[1]
        out.append((x, y))
    return out


def main():
    img = radial_background()
    d = ImageDraw.Draw(img)

    # ---- 配色 ----
    ORANGE = (224, 126, 62)
    ORANGE_HI = (240, 156, 96)
    ORANGE_DK = (190, 98, 46)
    CREAM = (249, 233, 213)
    DARK = (60, 47, 41)
    PINK = (232, 138, 132)
    GREEN = (104, 158, 108)
    WHITE = (255, 252, 244)
    OUTLINE = (74, 55, 45)
    SHADOW = (233, 209, 181)
    YARN = (214, 88, 78)
    YARN_DK = (176, 62, 56)

    # ---- 地面阴影 ----
    d.ellipse(box(150, 646, 570, 694), fill=SHADOW)

    # ---- 尾巴（先画，压在身体后面）----
    tail = tail_path((468, 612), (636, 690), (612, 452), n=110)
    for i, (x, y) in enumerate(tail):
        t = i / (len(tail) - 1)
        r = 24 - 9 * t
        col = ORANGE if t < 0.97 else ORANGE_DK
        d.ellipse(box(x - r, y - r, x + r, y + r), fill=col)
    # 尾巴环纹
    for tpos in (0.30, 0.48, 0.66):
        idx = int(tpos * (len(tail) - 1))
        x, y = tail[idx]
        x2, y2 = tail[idx + 6]
        ang = math.atan2(y2 - y, x2 - x)
        nx, ny = -math.sin(ang), math.cos(ang)
        r = (24 - 9 * tpos) * 0.78
        d.line(
            [(px(x + nx * r), px(y + ny * r)), (px(x - nx * r), px(y - ny * r))],
            fill=ORANGE_DK,
            width=w(7),
        )

    # ---- 身体 ----
    d.ellipse(box(232, 318, 488, 650), fill=ORANGE, outline=OUTLINE, width=w(5))
    # 肚子浅色
    d.ellipse(box(300, 392, 420, 636), fill=CREAM)
    # 后腿阴影
    d.ellipse(box(232, 560, 330, 646), fill=ORANGE_DK)
    d.ellipse(box(390, 560, 488, 646), fill=ORANGE_DK)

    # ---- 前爪 ----
    for cx in (318, 402):
        d.ellipse(box(cx - 36, 612, cx + 36, 656), fill=CREAM, outline=OUTLINE, width=w(4))
        d.line([(px(cx - 12), px(628)), (px(cx - 12), px(646))], fill=SHADOW, width=w(4))
        d.line([(px(cx + 12), px(628)), (px(cx + 12), px(646))], fill=SHADOW, width=w(4))

    # ---- 耳朵 ----
    d.polygon(pts([(266, 236), (218, 112), (338, 176)]), fill=ORANGE, outline=OUTLINE, width=w(5))
    d.polygon(pts([(454, 236), (502, 112), (382, 176)]), fill=ORANGE, outline=OUTLINE, width=w(5))
    d.polygon(pts([(276, 226), (243, 152), (315, 188)]), fill=PINK)
    d.polygon(pts([(444, 226), (477, 152), (405, 188)]), fill=PINK)

    # ---- 头部 ----
    d.ellipse(box(246, 180, 474, 408), fill=ORANGE, outline=OUTLINE, width=w(5))
    # 额头斑纹（往下的锥形条纹，留在头部轮廓内）
    for base_x, tip_x, top_y, tip_y in ((346, 360, 198, 258), (316, 334, 207, 250), (404, 386, 207, 250)):
        half = 13 if base_x == 346 else 11
        d.polygon(
            pts([(base_x - half, top_y), (base_x + half, top_y), (tip_x, tip_y)]),
            fill=ORANGE_DK,
        )
    # 脸颊浅色
    d.ellipse(box(300, 300, 420, 396), fill=CREAM)

    # ---- 眼睛 ----
    for ex in (312, 408):
        d.ellipse(box(ex - 37, 250, ex + 37, 330), fill=WHITE, outline=OUTLINE, width=w(4))
        d.ellipse(box(ex - 22, 264, ex + 22, 316), fill=GREEN)
        d.ellipse(box(ex - 9, 272, ex + 9, 314), fill=DARK)
        d.ellipse(box(ex + 2, 270, ex + 14, 284), fill=WHITE)

    # ---- 鼻子 ----
    d.polygon(pts([(345, 330), (375, 330), (360, 345)]), fill=PINK, outline=OUTLINE)
    # 嘴
    d.arc(box(330, 340, 360, 372), start=300, end=20, fill=OUTLINE, width=w(4))
    d.arc(box(360, 340, 390, 372), start=160, end=240, fill=OUTLINE, width=w(4))

    # ---- 胡须 ----
    for sx in (-1, 1):
        bx = 360 + sx * 62
        for dy in (-14, 0, 14):
            d.line(
                [(px(bx), px(344 + dy * 0.6)), (px(360 + sx * 196), px(330 + dy * 1.9))],
                fill=(255, 245, 226),
                width=w(5),
            )

    # ---- 毛线球 ----
    cx, cy, r = 196, 610, 46
    d.ellipse(box(cx - r, cy - r, cx + r, cy + r), fill=YARN, outline=OUTLINE, width=w(4))
    for k, off in enumerate((-18, 0, 18)):
        d.arc(box(cx - r + 6, cy - r + off, cx + r - 6, cy + r - off), start=10, end=170, fill=YARN_DK, width=w(5))
    d.arc(box(cx - r + 14, cy - r + 20, cx + r - 14, cy + r - 26), start=190, end=330, fill=YARN_DK, width=w(5))
    d.ellipse(box(cx - 26, cy - 34, cx - 4, cy - 14), fill=(240, 146, 134))

    # 毛线
    d.arc(box(150, 636, 250, 704), start=200, end=350, fill=YARN, width=w(6))

    # ---- 星星点缀 ----
    for (sx, sy, sr) in ((560, 152, 20), (132, 104, 14), (626, 300, 11)):
        d.line([(px(sx - sr), px(sy)), (px(sx + sr), px(sy))], fill=WHITE, width=w(7))
        d.line([(px(sx), px(sy - sr)), (px(sx), px(sy + sr))], fill=WHITE, width=w(7))
        d.ellipse(box(sx - sr * 0.42, sy - sr * 0.42, sx + sr * 0.42, sy + sr * 0.42), fill=WHITE)

    # ---- 降采样 ----
    img = img.resize((BASE, BASE), Image.LANCZOS)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    img.save(OUT, "PNG", optimize=True)
    print("saved", OUT, OUT.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
