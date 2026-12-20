"""Makes the Cabin Fever app icons: the Stilt peeking out from behind a tree at night, its long
fingers curled around the bark.

    node store/tools/keyart/render.mjs --icon   # only when the Stilt or the pose changes
    python3 store/tools/make-icons.py

The Stilt and the tree are rendered from the game's model by store/tools/keyart/icon.js into
store/tools/icon/ (the picture, plus two masks of the trunk). This script puts them over a drawn
night forest, lets the Stilt's body fall into the dark below its face and hand, and writes
store/site/icons/icon-512.png, icon-192.png and icon-maskable-512.png (used by the website and the
Quest app), store/listing/art/store-icon-512.png (the store listing icon: solid, no transparency,
square corners) and the spatialized icon pair (spatial-icon-background-512.png,
spatial-icon-foreground-512.png). Needs Pillow. Work is done at 1024 px, then reduced with a light
PS1-style pixel and dither pass to match the game.
"""
import math
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageOps

ROOT = Path(__file__).resolve().parents[1]
S = 1024  # working size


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
    """Night forest: a cold glow behind the Stilt, far trunks, ground fog."""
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


def stilt_layer():
    """The rendered Stilt and tree (store/tools/icon/), with the Stilt's body darkened away from its
    face and hand and a cold rim of light down the trunk's edge. Returns the RGBA layer and the mask
    of where the trunk shows."""
    here = Path(__file__).resolve().parent / 'icon'
    layer = Image.open(here / 'stilt.png').convert('RGBA')
    shown = Image.open(here / 'trunk-visible.png').convert('L')
    outline = Image.open(here / 'trunk.png').convert('L')
    assert layer.size == (S, S), layer.size
    # light falls on the face and the hand; the rest of the body sinks into the dark
    light = Image.new('L', (S, S), 0)
    ld = ImageDraw.Draw(light)
    ld.ellipse([250, -60, 900, 560], fill=255)
    ld.ellipse([-120, 380, 560, 860], fill=235)
    light = light.filter(ImageFilter.GaussianBlur(110)).point(lambda v: int(95 + v * 160 / 255))
    body = ImageChops.multiply(layer.getchannel('A'), ImageOps.invert(shown))
    rgb = Image.merge('RGB', layer.split()[:3])
    rgb = Image.composite(ImageChops.multiply(rgb, Image.merge('RGB', [light] * 3)), rgb, body)
    layer = Image.merge('RGBA', (*rgb.split(), layer.getchannel('A')))
    # cold rim light down the trunk's edge, from the glow behind
    edge = ImageChops.subtract(outline, outline.filter(ImageFilter.MinFilter(9))).filter(ImageFilter.GaussianBlur(3))
    edge = ImageChops.multiply(ImageChops.multiply(edge, outline), shown)
    layer.paste((92, 110, 108, 255), (0, 0), edge.point(lambda v: int(v * 0.85)))
    return layer, shown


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
    img.alpha_composite(stilt_layer()[0])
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

    fg, shown = stilt_layer()
    # The trunk comes along as a dark column behind the fingers, fading out at the top and bottom.
    fade = Image.new('L', (S, S), 0)
    ImageDraw.Draw(fade).rectangle([110, 230, S, 830], fill=255)
    fade = fade.filter(ImageFilter.GaussianBlur(45))
    keep = ImageChops.subtract(Image.new('L', (S, S), 255), ImageChops.multiply(shown, ImageOps.invert(fade)))
    # The body, right of the hand, fades out before the bottom of the picture rather than being cut.
    body = Image.new('L', (S, S), 255)
    ImageDraw.Draw(body).rectangle([620, 800, S, S], fill=0)
    keep = ImageChops.multiply(keep, body.filter(ImageFilter.GaussianBlur(50)))
    fg.putalpha(ImageChops.multiply(fg.getchannel('A'), keep))
    box = (60, 110, 900, 950)  # 840 px square around the face and the hand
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
