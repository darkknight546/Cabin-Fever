"""Draws the Cabin Fever app icons: a Hollow's pale mask peeking out from behind a tree at night.

    python3 store/tools/make-icons.py

Writes store/site/icons/icon-512.png, icon-192.png and icon-maskable-512.png (used by the website
and the Quest app), plus store/listing/art/store-icon-512.png (the store listing icon: solid, no
transparency, square corners) and the spatialized icon pair (spatial-icon-background-512.png,
spatial-icon-foreground-512.png). Needs Pillow. The drawing is made at 1024 px and reduced, then
given a light PS1-style pixel and dither pass to match the game.
"""
import math
import random
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
S = 1024  # working size
rng = random.Random(7)


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(len(a)))


def radial(size, center, radius, inner, outer):
    img = Image.new('RGB', size)
    px = img.load()
    cx, cy = center
    for y in range(size[1]):
        for x in range(size[0]):
            t = min(1.0, math.hypot(x - cx, y - cy) / radius)
            px[x, y] = lerp(inner, outer, t ** 1.3)
    return img


def background(scale=1.0):
    """Night forest: a cold glow behind the mask, far trunks, ground fog."""
    img = radial((S, S), (600, 430), 760 * scale, (52, 64, 63), (6, 8, 9))
    d = ImageDraw.Draw(img, 'RGBA')
    # far trunks, faint and slightly blue
    for x, w, shade in [(760, 46, 24), (880, 70, 18), (960, 34, 22), (690, 26, 30), (300, 40, 20)]:
        d.rectangle([x, 0, x + w, S], fill=(shade, shade + 6, shade + 7, 255))
    # fog band
    fog = Image.new('L', (S, S), 0)
    fd = ImageDraw.Draw(fog)
    for y in range(S):
        a = max(0.0, 1 - abs(y - 820) / 230) * 120
        fd.line([(0, y), (S, y)], fill=int(a))
    fog = fog.filter(ImageFilter.GaussianBlur(30))
    img = Image.composite(Image.new('RGB', (S, S), (58, 70, 70)), img, fog)
    return img


def mask_layer():
    """The pale mask, drawn upright then tilted. Returns an RGBA layer."""
    layer = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    W, H = 380, 500
    shape = Image.new('L', (W, H), 0)
    ImageDraw.Draw(shape).ellipse([0, 0, W - 1, H - 1], fill=255)
    # shading: light from the upper left, falling off to the right and bottom
    shade = Image.new('RGB', (W, H))
    sp = shade.load()
    for y in range(H):
        for x in range(W):
            t = min(1.0, max(0.0, (x - 0.2 * W) / (0.9 * W)) * 0.8 + (y / H) * 0.3)
            sp[x, y] = lerp((226, 226, 212), (104, 112, 100), t)
    # soft grime, blended rather than painted over
    grime = Image.new('L', (W, H), 0)
    gd = ImageDraw.Draw(grime)
    for _ in range(26):
        x, y = rng.randrange(W), rng.randrange(H)
        r = rng.randrange(14, 46)
        gd.ellipse([x - r, y - r, x + r, y + r], fill=rng.randrange(20, 55))
    grime = grime.filter(ImageFilter.GaussianBlur(14))
    shade = Image.composite(Image.new('RGB', (W, H), (88, 94, 78)), shade, grime)
    face = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    face.paste(shade, (0, 0), shape)
    holes = Image.new('L', (W, H), 0)
    hd = ImageDraw.Draw(holes)
    # eye holes: deep, uneven, the left one slightly lower
    hd.ellipse([88, 162, 172, 244], fill=255)
    hd.ellipse([216, 152, 298, 236], fill=255)
    # dark stains running down from the eyes
    stain = Image.new('L', (W, H), 0)
    sd = ImageDraw.Draw(stain)
    sd.polygon([(112, 230), (148, 230), (138, 320), (124, 318)], fill=150)
    sd.polygon([(244, 226), (276, 226), (262, 300), (250, 298)], fill=120)
    stain = stain.filter(ImageFilter.GaussianBlur(9))
    face.paste((46, 48, 40, 255), (0, 0), ImageChops.multiply(stain, shape))
    # mouth: a ragged open slit
    hd.polygon([(112, 346), (150, 330), (190, 338), (232, 326), (270, 342), (262, 372), (222, 386),
                (184, 380), (146, 390), (118, 372)], fill=255)
    holes = holes.filter(ImageFilter.GaussianBlur(2.5))
    face.paste((8, 8, 8, 255), (0, 0), holes)
    d = ImageDraw.Draw(face)
    # a few crooked teeth
    for x, top, h in [(140, 334, 20), (166, 338, 16), (196, 336, 22), (226, 330, 17), (248, 338, 14)]:
        d.polygon([(x, top), (x + 11, top + 1), (x + 6, top + h)], fill=(190, 186, 164, 255))
    for x, bot, h in [(152, 384, 14), (204, 380, 18), (238, 374, 12)]:
        d.polygon([(x, bot), (x + 10, bot), (x + 5, bot - h)], fill=(170, 166, 146, 255))
    # hairline cracks
    for path in [[(60, 70), (82, 116), (72, 150), (96, 172)], [(300, 60), (282, 104), (296, 140)],
                 [(318, 410), (292, 436), (300, 466)]]:
        d.line(path, fill=(54, 56, 48, 255), width=3)
    face = face.rotate(-9, resample=Image.BICUBIC, expand=True)
    layer.alpha_composite(face, (392, 214))
    return layer


def trunk_layer():
    """The near tree the Hollow hides behind, with a ragged right edge and bark streaks."""
    layer = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer, 'RGBA')
    edge = []
    x = 466
    for y in range(0, S + 32, 32):
        x += rng.randint(-10, 10)
        x = max(440, min(486, x))
        edge.append((x, y))
    d.polygon([(0, 0)] + edge + [(0, S)], fill=(11, 14, 13, 255))
    for _ in range(140):
        bx = rng.randrange(0, 470)
        by = rng.randrange(0, S)
        d.line([(bx, by), (bx + rng.randint(-4, 4), by + rng.randint(40, 160))],
               fill=(30, 36, 32, rng.randrange(60, 140)), width=rng.choice([2, 3, 4]))
    # cold rim light down the trunk's edge, from the glow behind
    rim = Image.new('L', (S, S), 0)
    ImageDraw.Draw(rim).line(edge, fill=200, width=6)
    rim = rim.filter(ImageFilter.GaussianBlur(4))
    layer.paste((92, 110, 108, 255), (0, 0), ImageChops.multiply(rim, layer.getchannel('A')))
    return layer


def ps1(img, size):
    """Shrink with an ordered dither for a slightly crunchy PS1 look, then scale up crisply."""
    small = img.resize((size // 2, size // 2), Image.LANCZOS)
    bayer = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]
    px = small.load()
    levels = 24
    for y in range(small.height):
        for x in range(small.width):
            b = (bayer[y % 4][x % 4] / 16 - 0.5) * (255 / levels)
            px[x, y] = tuple(max(0, min(255, int(round((c + b) / (255 / levels)) * (255 / levels)))) for c in px[x, y])
    return small.resize((size, size), Image.NEAREST)


def compose(maskable=False):
    img = background().convert('RGBA')
    img.alpha_composite(mask_layer())
    img.alpha_composite(trunk_layer())
    # vignette
    vig = radial((S, S), (S // 2, S // 2), S * 0.75, (255, 255, 255), (70, 70, 70)).convert('L')
    img = ImageChops.multiply(img.convert('RGB'), Image.merge('RGB', [vig] * 3))
    if maskable:
        # keep everything important inside the central safe circle: shrink onto the same background
        # (a feathered edge so the shrunken picture blends into the background)
        bg = ImageChops.multiply(background(scale=1.3), Image.merge('RGB', [vig] * 3))
        n = int(S * 0.8)
        inner = img.resize((n, n), Image.LANCZOS)
        feather = Image.new('L', (n, n), 0)
        ImageDraw.Draw(feather).rectangle([40, 40, n - 41, n - 41], fill=255)
        feather = feather.filter(ImageFilter.GaussianBlur(28))
        bg.paste(inner, ((S - n) // 2, (S - n) // 2), feather)
        img = bg
    return img


def spatial_icons(art):
    """Meta's spatialized icon pair: a solid background, and a transparent foreground whose
    artwork stays inside the central 392x392 px (the headset adds its own shadow)."""
    vig = radial((S, S), (S // 2, S // 2), S * 0.75, (255, 255, 255), (70, 70, 70)).convert('L')
    back = ImageChops.multiply(background(scale=1.3), Image.merge('RGB', [vig] * 3))
    ps1(back, 512).save(art / 'spatial-icon-background-512.png', optimize=True)

    fg = mask_layer()
    trunk = trunk_layer()
    # Only the trunk's edge comes along, fading out to the left, top and bottom.
    fade = Image.new('L', (S, S), 0)
    ImageDraw.Draw(fade).rectangle([330, 250, S, 690], fill=255)
    fade = fade.filter(ImageFilter.GaussianBlur(45))
    trunk.putalpha(ImageChops.multiply(trunk.getchannel('A'), fade))
    fg.alpha_composite(trunk)
    box = (250, 140, 890, 780)  # 640 px square around the mask
    crop = fg.crop(box).resize((392, 392), Image.LANCZOS)
    rgb = ps1(Image.merge('RGB', crop.split()[:3]).resize((S, S), Image.NEAREST), 392)
    out = Image.new('RGBA', (512, 512), (0, 0, 0, 0))
    out.paste(Image.merge('RGBA', (*rgb.split(), crop.getchannel('A'))), (60, 60))
    out.save(art / 'spatial-icon-foreground-512.png', optimize=True)


def main():
    icons = ROOT / 'site' / 'icons'
    art = ROOT / 'listing' / 'art'
    icons.mkdir(parents=True, exist_ok=True)
    art.mkdir(parents=True, exist_ok=True)
    full = compose()
    big = ps1(full, 512)
    big.save(icons / 'icon-512.png', optimize=True)
    big.save(art / 'store-icon-512.png', optimize=True)
    full.resize((192, 192), Image.LANCZOS).save(icons / 'icon-192.png', optimize=True)
    ps1(compose(maskable=True), 512).save(icons / 'icon-maskable-512.png', optimize=True)
    spatial_icons(art)
    print('wrote', icons, 'and', art / 'store-icon-512.png', 'and the spatialized icon pair')


if __name__ == '__main__':
    main()
