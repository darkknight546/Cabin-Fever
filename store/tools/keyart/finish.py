#!/usr/bin/env python3
"""Turns the key art renders (render.mjs) into the Meta Horizon Store's branded images.

    python3 -I store/tools/keyart/finish.py [--renders <render.mjs's --out>] [--out <folder>]

Adds a vignette, a little film grain and the title in the game's menu font (Special Elite,
Apache 2.0, in store/tools/fonts), and writes 24-bit PNGs at the store's exact sizes. Also writes
the transparent logo. Meta: every branded image must show the app's exact title, kept away from
the corners, with no other text, taglines or badges.
"""
import argparse
import os
import random
import tempfile

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
FONT = os.path.join(HERE, '..', 'fonts', 'SpecialElite-Regular.ttf')

BONE = (236, 230, 214)
BLOOD = (196, 43, 28)

# name: (render, size, title lines, font px, centre x, centre y) - centres as fractions of the image
ASSETS = {
    'cover-landscape-2560x1440.png': ('cover-landscape', (2560, 1440), [['Cabin ', 'Fever']], 250, 0.5, 0.2),
    'cover-square-1440x1440.png': ('cover-square', (1440, 1440), [['Cabin ', 'Fever']], 168, 0.5, 0.19),
    'cover-portrait-1008x1440.png': ('cover-portrait', (1008, 1440), [['Cabin'], ['Fever']], 190, 0.5, 0.16),
    'hero-3000x900.png': ('hero', (3000, 900), [['Cabin ', 'Fever']], 230, 0.5, 0.22),
    'mini-landscape-1080x360.png': ('mini-landscape', (1080, 360), [['Cabin ', 'Fever']], 104, 0.5, 0.24),
}


def font(px):
    return ImageFont.truetype(FONT, px)


def title_layers(lines, px, line_gap=0.95):
    """The title as (colour layer RGBA, alpha mask), tightly cropped."""
    f = font(px)
    asc, desc = f.getmetrics()
    line_h = int((asc + desc) * line_gap)
    widths = [sum(f.getlength(part) for part in line) for line in lines]
    w, h = int(max(widths)) + px, line_h * len(lines) + px
    colour = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(colour)
    for i, line in enumerate(lines):
        x = (w - widths[i]) / 2
        y = px / 2 + i * line_h
        for j, part in enumerate(line):
            fill = BLOOD if part.strip() == 'Fever' else BONE
            d.text((x, y), part, font=f, fill=fill + (255,))
            x += f.getlength(part)
    bbox = colour.getbbox()
    colour = colour.crop(bbox)
    return colour, colour.getchannel('A')


def put_title(img, lines, px, cx, cy):
    colour, mask = title_layers(lines, px)
    pad = int(px * 0.8)
    big = Image.new('L', (mask.width + pad * 2, mask.height + pad * 2), 0)
    big.paste(mask, (pad, pad))
    # Two soft dark shadows behind the letters, so they read over moonlit sky as well as trees.
    wide = big.filter(ImageFilter.GaussianBlur(px * 0.32)).point(lambda v: min(255, int(v * 1.5)))
    tight = big.filter(ImageFilter.GaussianBlur(px * 0.06)).point(lambda v: min(255, int(v * 1.3)))
    x = int(img.width * cx - big.width / 2)
    y = int(img.height * cy - big.height / 2)
    black = Image.new('RGB', big.size, (3, 4, 6))
    img.paste(black, (x, y), wide.point(lambda v: int(v * 0.55)))
    img.paste(black, (x, y), tight.point(lambda v: int(v * 0.85)))
    # A faint red bleed around "Fever".
    red = Image.new('RGBA', big.size, (0, 0, 0, 0))
    red.paste(colour, (pad, pad))
    r, g, b, a = red.split()
    glow_mask = ImageChops.multiply(a, r.point(lambda v: 255 if v > 150 else 0))
    glow_mask = ImageChops.subtract(glow_mask, g.point(lambda v: 255 if v > 150 else 0))
    glow = glow_mask.filter(ImageFilter.GaussianBlur(px * 0.12)).point(lambda v: int(v * 0.45))
    img.paste(Image.new('RGB', big.size, (120, 12, 6)), (x, y), glow)
    img.paste(colour.convert('RGB'), (x + pad, y + pad), mask)
    return (x + pad, y + pad, x + pad + mask.width, y + pad + mask.height)


def lift(img):
    """Raise the blacks a touch, towards night blue, so dark areas aren't solid black on a phone."""
    r, g, b = img.split()
    return Image.merge('RGB', (r.point(lambda v: int(5 + v * 0.975)), g.point(lambda v: int(7 + v * 0.97)),
                               b.point(lambda v: int(11 + v * 0.96))))


def vignette(img, strength=0.42):
    w, h = img.size
    small = Image.new('L', (256, 256), 0)
    px = small.load()
    for j in range(256):
        for i in range(256):
            dx, dy = (i - 127.5) / 127.5, (j - 127.5) / 127.5
            d = min(1.0, (dx * dx + dy * dy) ** 0.5 / 1.25)
            px[i, j] = int(255 * (1 - strength * d ** 2.2))
    mask = small.resize((w, h), Image.BILINEAR)
    return ImageChops.multiply(img, Image.merge('RGB', (mask, mask, mask)))


def grain(img, amount=7, seed=7):
    rnd = random.Random(seed)
    w, h = img.size
    noise = Image.frombytes('L', (w, h), bytes(rnd.randrange(128 - amount, 128 + amount + 1) for _ in range(w * h)))
    noise = Image.merge('RGB', (noise, noise, noise))
    # Overlay-style: add (noise - 128).
    return ImageChops.add(ImageChops.subtract(img, Image.new('RGB', (w, h), (amount, amount, amount))),
                          ImageChops.subtract(noise, Image.new('RGB', (w, h), (128 - amount,) * 3)))


def corner_clear(box, size, frac=0.12):
    """True if the title stays out of every corner region (Meta: no text in the corners)."""
    w, h = size
    cw, ch = w * frac, h * frac
    x0, y0, x1, y1 = box
    for (cx0, cy0, cx1, cy1) in [(0, 0, cw, ch), (w - cw, 0, w, ch), (0, h - ch, cw, h), (w - cw, h - ch, w, h)]:
        if x0 < cx1 and x1 > cx0 and y0 < cy1 and y1 > cy0:
            return False
    return True


def logo(out_dir):
    colour, mask = title_layers([['Cabin ', 'Fever']], 420)
    pad = 60
    img = Image.new('RGBA', (colour.width + pad * 2, colour.height + pad * 2), (0, 0, 0, 0))
    shadow = Image.new('L', img.size, 0)
    shadow.paste(mask, (pad, pad))
    shadow = shadow.filter(ImageFilter.GaussianBlur(14)).point(lambda v: int(v * 0.7))
    img.paste(Image.new('RGBA', img.size, (0, 0, 0, 255)), (0, 0), shadow)
    img.alpha_composite(colour, (pad, pad))
    path = os.path.join(out_dir, f'logo-{img.width}x{img.height}.png')
    img.save(path, optimize=True)
    return path


def main():
    ap = argparse.ArgumentParser()
    # Defaults match render.mjs. The covers stay out of git (several MB each, redone when the models
    # change): upload them to the dashboard from the --out folder.
    ap.add_argument('--renders', default=os.path.join(tempfile.gettempdir(), 'cabin-fever-keyart'))
    ap.add_argument('--out', default=os.path.join(tempfile.gettempdir(), 'cabin-fever-store-art'))
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)
    for name, (render, size, lines, px, cx, cy) in ASSETS.items():
        img = Image.open(os.path.join(args.renders, render + '.png')).convert('RGB')
        assert img.size == size, (name, img.size, size)
        img = grain(vignette(lift(img)), amount=5 if size[0] > 1500 else 4)
        box = put_title(img, lines, px, cx, cy)
        if not corner_clear(box, size):
            raise SystemExit(f'{name}: the title reaches into a corner')
        img.save(os.path.join(args.out, name), optimize=True)
        print(f'{name}: {img.size[0]}x{img.size[1]} {img.mode}, title at {box}')
    print(logo(args.out))


if __name__ == '__main__':
    main()
