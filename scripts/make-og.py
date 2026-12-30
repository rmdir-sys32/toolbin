#!/usr/bin/env python3
"""Generate Toolbin OG image + apple-touch-icon (wordmark #7 'Red bin block').

1200x630 PNG: purple dotted background, cream card with black border,
hard shadow and tape, tool[bin] wordmark, tagline. Crisp text via PIL.
Run: python3 scripts/make-og.py
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

SITE = Path(__file__).resolve().parent.parent
FONT_BLACK = "/usr/share/fonts/truetype/noto/NotoSans-Black.ttf"
FONT_BOLD = "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf"

BG = (201, 167, 235)        # #c9a7eb lavender
PAPER = (246, 239, 221)     # #f6efdd cream
INK = (20, 20, 20)
RED = (232, 72, 63)         # #e8483f
TAPE = (242, 223, 167)
MUTED = (76, 70, 60)
WHITE = (255, 255, 255)


def wordmark(draw, cx, cy, size):
    """Draw tool[bin] centered at (cx, cy); return total width."""
    font = ImageFont.truetype(FONT_BLACK, size)
    tool_w = draw.textlength("tool", font=font)
    bin_w = draw.textlength("bin", font=font)
    pad_x = int(size * 0.16)
    gap = int(size * 0.05)
    block_w = bin_w + pad_x * 2
    total = tool_w + gap + block_w
    x = cx - total / 2
    asc, desc = font.getmetrics()
    top = cy - (asc + desc) / 2
    draw.text((x, top), "tool", font=font, fill=INK)
    bx = x + tool_w + gap
    by = top + int(size * 0.06)
    bh = asc + desc - int(size * 0.02)
    shadow = max(4, int(size * 0.045))
    draw.rounded_rectangle(
        [bx + shadow, by + shadow, bx + block_w + shadow, by + bh + shadow],
        radius=int(size * 0.16), fill=INK)
    draw.rounded_rectangle(
        [bx, by, bx + block_w, by + bh],
        radius=int(size * 0.16), fill=RED,
        outline=INK, width=max(3, int(size * 0.035)))
    draw.text((bx + pad_x, top), "bin", font=font, fill=WHITE)
    return total


def make_og():
    W, H = 1200, 630
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    # halftone dots, two offset grids like the site CSS
    for gx in range(0, W, 26):
        for gy in range(0, H, 26):
            d.ellipse([gx, gy, gx + 3, gy + 3], fill=(178, 145, 214))
    for gx in range(13, W, 34):
        for gy in range(17, H, 34):
            d.ellipse([gx, gy, gx + 3, gy + 3], fill=(216, 190, 242))
    # red dashed scribble across the top
    import math
    for t in range(0, 240):
        x = -40 + t * 5.4
        y = 74 + 34 * math.sin(t / 26.0)
        if t % 3 != 2:
            d.ellipse([x, y, x + 9, y + 9], fill=RED)

    # cream card on its own layer so it can tilt slightly
    cw, ch = 940, 440
    card = Image.new("RGBA", (cw + 40, ch + 40), (0, 0, 0, 0))
    cd = ImageDraw.Draw(card)
    cd.rounded_rectangle([26, 26, 26 + cw, 26 + ch], radius=22, fill=INK)  # hard shadow
    cd.rounded_rectangle([14, 14, 14 + cw, 14 + ch], radius=22, fill=PAPER,
                         outline=INK, width=6)
    cx, cy = 14 + cw / 2, 14 + ch / 2
    wordmark(cd, cx, cy - 62, 168)
    tag = "Every tool, reel and bookmark worth keeping,"
    tag2 = "tossed in one bin."
    tfont = ImageFont.truetype(FONT_BOLD, 37)
    for i, line in enumerate((tag, tag2)):
        w = cd.textlength(line, font=tfont)
        cd.text((cx - w / 2, cy + 62 + i * 50), line, font=tfont, fill=MUTED)
    card = card.rotate(0.8, resample=Image.BICUBIC, expand=True)
    img.paste(card, ((W - card.width) // 2, (H - card.height) // 2 + 12), card)

    # tape strip on top-center of the card
    tape = Image.new("RGBA", (210, 52), (0, 0, 0, 0))
    td = ImageDraw.Draw(tape)
    td.rectangle([0, 0, 210, 52], fill=TAPE + (235,))
    for x in (10, 196):
        for y in range(4, 52, 10):
            td.line([x, y, x, y + 5], fill=(20, 20, 20, 90), width=2)
    tape = tape.rotate(-2, resample=Image.BICUBIC, expand=True)
    img.paste(tape, ((W - tape.width) // 2, (H - ch) // 2 - 14), tape)

    out = SITE / "og.png"
    # Palette-quantize: flat-color art, keeps file ~37KB for inline deploy.
    img.quantize(colors=128, method=Image.MEDIANCUT).save(out, optimize=True)
    print(out, img.size, out.stat().st_size)


def make_touch_icon():
    S = 180
    img = Image.new("RGB", (S, S), RED)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([6, 6, S - 6, S - 6], radius=34, outline=INK, width=8)
    font = ImageFont.truetype(FONT_BLACK, 72)
    w = d.textlength("bin", font=font)
    asc, desc = font.getmetrics()
    d.text(((S - w) / 2, (S - asc - desc) / 2), "bin", font=font, fill=WHITE)
    out = SITE / "apple-touch-icon.png"
    img.save(out, optimize=True)
    print(out, img.size, out.stat().st_size)


if __name__ == "__main__":
    make_og()
    make_touch_icon()
