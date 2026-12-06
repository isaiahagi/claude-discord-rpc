"""Draws every animated presence icon. Requires Pillow.

    python tools/make_icons.py

Large icons are 64x64 pixel art scaled to 512x512; badges are 32x32 scaled to 256x256.
Output: assets/gif/<key>.gif, assets/png/<key>.png (first frame) and assets/preview.png
"""
import colorsys
import math
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent / "assets"
FRAMES = 16
FRAME_MS = 100
SCALE = 8
TAU = math.tau


def rgb(value):
    value = value.lstrip("#")
    return tuple(int(value[i : i + 2], 16) for i in (0, 2, 4)) + (255,)


def mix(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3)) + (255,)


CLEAR = (0, 0, 0, 0)
DISC = rgb("#17141f")
DISC_LOW = rgb("#1f1a2b")
STAR = rgb("#5d5678")
STAR_HOT = rgb("#d9d3f5")
BODY = rgb("#d97757")
SHADE = rgb("#aa5439")
LIGHT = rgb("#ee9c7c")
INK = rgb("#1d1110")
WHITE = rgb("#f4f1fa")
GREY = rgb("#8d89a3")
DARK = rgb("#2c2839")
METAL = rgb("#b9b5cc")

ACCENTS = {
    "thinking": "#b794f6",
    "writing": "#f2c14e",
    "coding": "#4fd1c5",
    "reading": "#8ecae6",
    "searching": "#ffb066",
    "terminal": "#52d98a",
    "web": "#5aa9ff",
    "agents": "#ff7ab6",
    "planning": "#bfe05a",
    "compacting": "#9aa2ff",
    "roblox": "#ff6b6b",
    "blender": "#ff9a3d",
    "unity": "#d5dde6",
    "computer": "#5fd4ee",
    "tool": "#cf9bff",
    "waiting": "#ffd54a",
    "done": "#5fe095",
    "idle": "#8591b3",
    "sleeping": "#6a6fc4",
}

GLYPHS = {
    "z": ["###", "..#", ".#.", "#..", "###"],
    "?": [".###.", "#...#", "....#", "...#.", "..#..", ".....", "..#.."],
    "check": ["......#", ".....##", "#...##.", "##.##..", ".###...", "..#...."],
    "lt": ["..#", ".#.", "#..", ".#.", "..#"],
    "gt": ["#..", ".#.", "..#", ".#.", "#.."],
    "brace": [".##", ".#.", "#..", ".#.", ".##"],
    "slash": ["..#", "..#", ".#.", "#..", "#.."],
    "F": ["#######", "##.....", "##.....", "#####..", "##.....", "##.....", "##....."],
    "O": [".#####.", "##...##", "##...##", "##...##", "##...##", "##...##", ".#####."],
    "S": [".######", "##.....", "##.....", ".#####.", ".....##", ".....##", "######."],
    "H": ["##...##", "##...##", "##...##", "#######", "##...##", "##...##", "##...##"],
    "Q": [".#####.", "##...##", ".....##", "...###.", "...##..", ".......", "...##.."],
}


class Canvas:
    def __init__(self, size=64):
        self.size = size
        self.image = Image.new("RGBA", (size, size), CLEAR)
        self.draw = ImageDraw.Draw(self.image)

    def px(self, x, y, color):
        x, y = int(round(x)), int(round(y))
        if 0 <= x < self.size and 0 <= y < self.size:
            self.image.putpixel((x, y), color)

    def rect(self, x, y, w, h, color):
        if w > 0 and h > 0:
            x, y = int(round(x)), int(round(y))
            self.draw.rectangle([x, y, x + int(w) - 1, y + int(h) - 1], fill=color)

    def box(self, x, y, w, h, fill, edge=INK):
        """A filled panel with a one pixel outline and clipped corners."""
        self.rect(x + 1, y, w - 2, h, edge)
        self.rect(x, y + 1, w, h - 2, edge)
        self.rect(x + 1, y + 1, w - 2, h - 2, fill)

    def line(self, a, b, color, width=1):
        self.draw.line([tuple(map(round, a)), tuple(map(round, b))], fill=color, width=width)

    def poly(self, points, color, outline=None):
        self.draw.polygon([tuple(map(round, p)) for p in points], fill=color, outline=outline)

    def disc(self, cx, cy, r, color):
        for y in range(int(cy - r) - 1, int(cy + r) + 2):
            for x in range(int(cx - r) - 1, int(cx + r) + 2):
                if math.hypot(x - cx, y - cy) <= r:
                    self.px(x, y, color)

    def ring(self, cx, cy, r, color, width=1.0):
        for y in range(int(cy - r - width) - 1, int(cy + r + width) + 2):
            for x in range(int(cx - r - width) - 1, int(cx + r + width) + 2):
                if r - width / 2 <= math.hypot(x - cx, y - cy) < r + width / 2:
                    self.px(x, y, color)

    def glyph(self, name, x, y, color, scale=1, shadow=None):
        for row, bits in enumerate(GLYPHS[name]):
            for col, bit in enumerate(bits):
                if bit == "#":
                    if shadow:
                        self.rect(x + col * scale + 1, y + row * scale + 1, scale, scale, shadow)
        for row, bits in enumerate(GLYPHS[name]):
            for col, bit in enumerate(bits):
                if bit == "#":
                    self.rect(x + col * scale, y + row * scale, scale, scale, color)


def wave(t, cycles=1.0, shift=0.0):
    return math.sin(TAU * (t / FRAMES * cycles + shift))


def backdrop(c, t, accent):
    """Round portal: dark disc, twinkling stars and a rotating three-arc aura."""
    centre = (c.size - 1) / 2
    radius = c.size / 2 - 0.5
    phase = t / FRAMES * 120
    for y in range(c.size):
        for x in range(c.size):
            d = math.hypot(x - centre, y - centre)
            if d > radius:
                continue
            if d > radius - 1.2:
                color = mix(DISC, accent, 0.22)
            elif d > radius - 3.4:
                angle = (math.degrees(math.atan2(y - centre, x - centre)) - phase) % 120
                if angle < 22:
                    color = mix(accent, WHITE, 0.35)
                elif angle < 52:
                    color = accent
                elif angle < 76:
                    color = mix(DISC, accent, 0.62)
                else:
                    color = mix(DISC, accent, 0.38)
            elif d > radius - 4.6:
                color = mix(DISC, accent, 0.14)
            else:
                color = DISC_LOW if y > centre + 8 else DISC
            c.px(x, y, color)
    stars = [(14, 17), (49, 13), (10, 34), (53, 38), (21, 9), (43, 52), (17, 49), (55, 25), (36, 7)]
    for index, (x, y) in enumerate(stars):
        glow = wave(t, 1, index * 0.31)
        if glow > 0.55:
            c.px(x, y, STAR_HOT)
            if glow > 0.9:
                for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    c.px(x + dx, y + dy, STAR)
        else:
            c.px(x, y, STAR)


def shadow(c, cx=32, y=52, w=26):
    c.rect(cx - w // 2, y, w, 1, mix(DISC_LOW, INK, 0.7))
    c.rect(cx - w // 2 + 3, y + 1, w - 6, 1, mix(DISC_LOW, INK, 0.7))


def mascot(c, x=20, y=28, eyes="open", look=(0, 0), arms=(0, 0), squash=0, legs=0):
    """The little orange helper. (x, y) is the top-left of its 24x16 body."""
    y += squash
    height = 16 - squash
    width = 24 + squash
    x -= squash // 2
    # legs
    for index, leg in enumerate((2, 7, width - 10, width - 5)):
        lift = 1 if legs and (index + legs) % 2 == 0 else 0
        c.rect(x + leg, y + height, 3, 5 - lift, SHADE)
        c.rect(x + leg, y + height, 3, 2, BODY)
    # arms
    c.rect(x - 4, y + 6 + arms[0], 5, 4, BODY)
    c.rect(x - 4, y + 9 + arms[0], 5, 1, SHADE)
    c.rect(x + width - 1, y + 6 + arms[1], 5, 4, BODY)
    c.rect(x + width - 1, y + 9 + arms[1], 5, 1, SHADE)
    # body
    c.rect(x + 1, y, width - 2, height, BODY)
    c.rect(x, y + 1, width, height - 2, BODY)
    c.rect(x + 2, y + 1, width - 4, 1, LIGHT)
    c.rect(x + 1, y + height - 2, width - 2, 2, SHADE)
    # eyes
    lx, rx = x + 5 + look[0], x + width - 8 + look[0]
    ey = y + 4 + look[1]
    for ex in (lx, rx):
        if eyes == "open":
            c.rect(ex, ey, 3, 5, INK)
            c.px(ex, ey, mix(INK, WHITE, 0.75))
        elif eyes == "blink":
            c.rect(ex, ey + 3, 3, 1, INK)
        elif eyes == "closed":
            c.rect(ex - 1, ey + 3, 5, 1, INK)
            c.px(ex - 1, ey + 2, INK)
            c.px(ex + 3, ey + 2, INK)
        elif eyes == "happy":
            c.px(ex - 1, ey + 3, INK)
            c.rect(ex, ey + 2, 3, 1, INK)
            c.px(ex + 3, ey + 3, INK)


def blink(t, at=(11,)):
    return "blink" if t in at else "open"


# ---------------------------------------------------------------- scenes


def scene_idle(c, t, a):
    shadow(c)
    bob = 1 if wave(t) < -0.3 else 0
    look = (-2 if 3 <= t < 7 else 2 if 9 <= t < 13 else 0, 0)
    mascot(c, 20, 29 - bob, blink(t, (7, 8)), look)
    c.box(23, 13, 18, 11, DARK, mix(a, INK, 0.2))
    c.glyph("gt", 26, 16, a)
    if t % 8 < 4:
        c.rect(31, 20, 6, 1, WHITE)


def scene_sleeping(c, t, a):
    shadow(c)
    breath = 1 if wave(t) > 0 else 0
    mascot(c, 18, 31, "closed", squash=breath * 2)
    c.disc(17, 17, 6, rgb("#f1e8b8"))
    c.disc(20, 15, 5, DISC)
    for index in range(2):
        step = (t + index * FRAMES / 2) % FRAMES / FRAMES
        x = 39 + step * 8
        y = 29 - step * 20
        c.glyph("z", x, y, mix(a, WHITE, 0.4 + step * 0.5), 2 if step >= 0.5 else 1)


def scene_done(c, t, a):
    shadow(c)
    jump = [0, 1, 3, 4, 4, 3, 1, 0][t % 8]
    mascot(c, 20, 30 - jump, "happy", arms=(-jump, -jump))
    c.disc(32, 15, 8, INK)
    c.disc(32, 15, 7, a)
    c.glyph("check", 29, 12, WHITE)
    colors = [rgb("#ff7ab6"), rgb("#ffd54a"), rgb("#5aa9ff"), a]
    for index, x in enumerate((11, 17, 45, 51, 22, 42, 14, 49)):
        y = 12 + (t * 2.5 + index * 11) % 38
        c.rect(x + (1 if (t + index) % 4 < 2 else 0), y, 2, 1 + index % 2, colors[index % 4])


def scene_thinking(c, t, a):
    shadow(c)
    bob = 1 if wave(t) > 0.4 else 0
    mascot(c, 17, 32 - bob, blink(t), (1, -2), arms=(0, -3))
    c.disc(43, 28, 1.5, a)
    c.disc(46, 23, 2.2, a)
    c.box(21, 9, 30, 12, WHITE, a)
    for index in range(3):
        on = (t // 3) % 4 > index
        lift = 1 if on and (t // 3) % 4 == index + 1 else 0
        c.rect(27 + index * 8, 14 - lift, 3, 3, a if on else mix(WHITE, a, 0.25))


def scene_writing(c, t, a):
    shadow(c)
    bob = t % 4 // 2
    mascot(c, 17, 32 - bob, blink(t), (1, 0))
    c.box(13, 8, 38, 18, WHITE, a)
    c.poly([(24, 25), (28, 25), (25, 29)], WHITE)
    total = t * 6
    for row, length in enumerate((30, 26, 31)):
        shown = max(0, min(length, total - row * 30))
        x = 17
        for word in (7, 4, 9, 5, 6):
            width = min(word, shown - (x - 17))
            if width <= 0:
                break
            c.rect(x, 12 + row * 4, width, 2, mix(INK, a, 0.3))
            x += word + 2
    # pencil
    px = 46 + (t % 2)
    c.line((px, 44), (px + 7, 34), rgb("#ffd54a"), 3)
    c.line((px + 6, 35), (px + 8, 32), rgb("#ff8fa3"), 3)
    c.px(px - 1, 45, INK)


def scene_coding(c, t, a):
    shadow(c, w=34)
    tap = t % 4 < 2
    mascot(c, 20, 25, blink(t), (0, 1), arms=(3 if tap else 5, 5 if tap else 3))
    # laptop seen from behind
    c.box(17, 36, 30, 15, rgb("#3a3550"))
    c.rect(18, 37, 28, 1, mix(rgb("#3a3550"), WHITE, 0.25))
    c.disc(31.5, 43, 2.5, a if t % 8 < 6 else mix(a, WHITE, 0.5))
    c.box(12, 50, 40, 4, METAL)
    for index, (name, x) in enumerate((("lt", 12), ("slash", 47), ("brace", 27), ("gt", 51), ("brace", 8))):
        step = (t + index * 3.2) % FRAMES / FRAMES
        y = 28 - step * 20
        if name == "brace" and x == 27:
            continue
        c.glyph(name, x, y, mix(a, DISC, step * 0.65))
    c.glyph("lt", 25, 12 + (1 if tap else 0), a, 1, INK)
    c.glyph("slash", 31, 12, WHITE, 1, INK)
    c.glyph("gt", 37, 12 + (0 if tap else 1), a, 1, INK)


def scene_reading(c, t, a):
    shadow(c, w=34)
    look = (int(round(wave(t, 2) * 2)), 2)
    mascot(c, 20, 22, blink(t), look, arms=(8, 8))
    cover = mix(a, INK, 0.45)
    c.poly([(12, 37), (31, 40), (31, 53), (12, 50)], cover, INK)
    c.poly([(33, 40), (52, 37), (52, 50), (33, 53)], cover, INK)
    c.poly([(14, 36), (31, 39), (31, 50), (14, 47)], WHITE)
    c.poly([(33, 39), (50, 36), (50, 47), (33, 50)], WHITE)
    for row in range(3):
        c.line((17, 40 + row * 3), (28, 42 + row * 3), GREY)
        c.line((36, 42 + row * 3), (47, 40 + row * 3), GREY)
    c.line((32, 39), (32, 53), INK)
    if t >= 8:
        s = (t - 8) / 7
        tip = 50 - s * 36
        lift = math.sin(s * math.pi) * 9
        c.poly([(32, 39), (tip, 36 - lift), (tip, 47 - lift), (32, 50)], mix(WHITE, a, 0.18), GREY)


def scene_searching(c, t, a):
    shadow(c)
    angle = t / FRAMES * TAU
    gx = 34 + math.cos(angle) * 10
    gy = 31 + math.sin(angle) * 6
    mascot(c, 20, 29, blink(t), (int(round(math.cos(angle) * 2)), int(round(math.sin(angle)))))
    c.line((gx + 6, gy + 6), (gx + 13, gy + 13), INK, 5)
    c.line((gx + 6, gy + 6), (gx + 12, gy + 12), a, 3)
    # the lens magnifies whatever is behind it
    source = c.image.copy()
    for dy in range(-7, 8):
        for dx in range(-7, 8):
            if math.hypot(dx, dy) <= 7:
                sx, sy = int(round(gx + dx / 1.7)), int(round(gy + dy / 1.7))
                c.px(gx + dx, gy + dy, mix(source.getpixel((sx % 64, sy % 64)), WHITE, 0.14))
    c.ring(round(gx), round(gy), 8, INK, 3)
    c.ring(round(gx), round(gy), 8, a, 1.4)
    c.rect(gx - 4, gy - 5, 3, 1, WHITE)
    c.px(gx - 5, gy - 4, WHITE)


def scene_terminal(c, t, a):
    shadow(c)
    tap = t % 4 < 2
    mascot(c, 20, 33, blink(t), (0, -1), arms=(-2 if tap else 1, 1 if tap else -2))
    c.box(11, 8, 42, 22, rgb("#0e1512"), mix(a, INK, 0.15))
    c.rect(12, 9, 40, 3, DARK)
    for index, dot in enumerate(("#ff6b6b", "#ffd54a", "#52d98a")):
        c.rect(14 + index * 3, 10, 2, 1, rgb(dot))
    widths = [22, 14, 27, 9, 19, 25, 12, 17]
    scroll = t // 2
    for row in range(4):
        width = widths[(row + scroll) % len(widths)]
        color = a if (row + scroll) % 3 == 0 else mix(a, DISC, 0.45)
        if row == 3:
            c.glyph("gt", 14, 23, a)
            typed = (t % 8) * 3
            c.rect(19, 25, typed, 1, WHITE)
            c.rect(20 + typed, 23, 2, 4, WHITE if t % 4 < 2 else a)
        else:
            c.rect(14, 14 + row * 3, width, 1, color)


def scene_web(c, t, a):
    shadow(c)
    mascot(c, 20, 33, blink(t), (0, -1), arms=(-4, -4))
    cx, cy, r = 32, 19, 12
    c.disc(cx, cy, r + 1, INK)
    c.disc(cx, cy, r, rgb("#2f74d0"))
    land = [(0, -6, 5, 4), (3, -2, 4, 3), (10, 2, 6, 4), (12, 6, 3, 3), (19, -5, 7, 3), (22, 1, 3, 5), (28, 3, 4, 2)]
    shift = t / FRAMES * 32
    for lx, ly, lw, lh in land:
        for dy in range(lh):
            for dx in range(lw):
                x = (lx + dx + shift) % 32 - 16
                y = ly + dy
                if math.hypot(x, y) <= r - 0.5 and not ((dx in (0, lw - 1)) and (dy in (0, lh - 1))):
                    c.px(cx + x, cy + y, rgb("#52c98a"))
    for dy in (-5, 5):
        half = int(math.sqrt(r * r - dy * dy))
        for x in range(cx - half, cx + half + 1, 2):
            c.px(x, cy + dy, mix(a, WHITE, 0.4))
    c.ring(cx, cy, r - 3.5, mix(a, WHITE, 0.5), 0.7) if t % 8 == 0 else None
    c.rect(cx - 7, cy - 8, 4, 2, mix(a, WHITE, 0.7))
    angle = t / FRAMES * TAU
    sx, sy = cx + math.cos(angle) * 19, cy + math.sin(angle) * 6
    if math.sin(angle) >= -0.2 or abs(sx - cx) > r + 1:
        c.rect(sx - 1, sy - 1, 3, 3, WHITE)
        c.rect(sx - 4, sy, 2, 1, a)
        c.rect(sx + 3, sy, 2, 1, a)


def mini(c, x, y, color, shut=False):
    c.rect(x + 1, y, 9, 7, INK)
    c.rect(x, y + 1, 11, 5, INK)
    c.rect(x + 1, y + 1, 9, 5, color)
    for ex in (x + 3, x + 7):
        c.rect(ex, y + (3 if shut else 2), 1, 1 if shut else 3, INK)
    for lx in (x + 2, x + 8):
        c.rect(lx, y + 7, 1, 2, color)


def scene_agents(c, t, a):
    colors = [a, rgb("#5aa9ff"), rgb("#52d98a"), rgb("#ffd54a")]
    angle = t / FRAMES * TAU / 4
    helpers = []
    for index in range(4):
        theta = angle + index * TAU / 4
        helpers.append((32 + math.cos(theta) * 20 - 5, 31 + math.sin(theta) * 17 - 4, colors[index], index))
    for x, y, color, index in helpers:
        if y < 28:
            mini(c, round(x), round(y), color, (t + index * 3) % 16 == 0)
    shadow(c, y=45, w=22)
    mascot(c, 20, 23 + (1 if wave(t, 2) > 0 else 0), blink(t), (int(round(wave(t) * 2)), 0))
    for x, y, color, index in helpers:
        if y >= 28:
            mini(c, round(x), round(y), color, (t + index * 3) % 16 == 0)


def scene_planning(c, t, a):
    shadow(c, w=34)
    mascot(c, 12, 30, blink(t), (2, 0), arms=(0, 2))
    c.box(35, 14, 20, 32, rgb("#8b6a45"))
    c.rect(37, 18, 16, 26, WHITE)
    c.box(41, 12, 8, 5, METAL)
    step = (t // 3) % 6
    for row in range(4):
        y = 20 + row * 6
        c.box(38, y, 5, 5, WHITE, GREY)
        c.rect(45, y + 2, 7 - row % 2 * 2, 1, GREY)
        if step > row:
            c.line((39, y + 2), (40, y + 3), mix(a, INK, 0.4), 1)
            c.line((40, y + 3), (43, y), mix(a, INK, 0.4), 1)
    c.glyph("check", 17, 14 - (1 if t % 6 < 3 else 0), a, 2 if step >= 4 else 1, INK)


def scene_waiting(c, t, a):
    shadow(c)
    wag = [0, -3, -6, -3][t % 4]
    mascot(c, 18, 31, blink(t, (13,)), (0, -1), arms=(0, wag - 2))
    lift = int(round(wave(t, 2) * 2))
    c.glyph("?", 27, 9 + lift, a, 2, INK)
    if t % 8 < 4:
        for dx, dy in ((-7, 6), (15, 6), (-5, -1), (13, -1)):
            c.rect(27 + dx, 9 + dy, 2, 2, mix(a, WHITE, 0.4))


def scene_compacting(c, t, a):
    press = [0, 1, 2, 4, 6, 7, 7, 7, 7, 6, 4, 2, 1, 0, 0, 0][t]
    shadow(c, y=50, w=30)
    mascot(c, 20, 25, "closed" if press > 4 else "open", squash=press)
    top = 13 + press * 2
    c.box(14, top - 6, 36, 6, METAL)
    c.rect(29, 5, 6, max(0, top - 11), GREY)
    c.box(14, 50, 36, 5, METAL)
    for x in (9, 51):
        y = 26 + press
        c.poly([(x, y), (x + 4, y), (x + 2, y + 4)], a)
        c.poly([(x, y + 16), (x + 4, y + 16), (x + 2, y + 12)], a)


def block(c, x, y, color):
    c.box(x, y, 11, 9, color)
    c.rect(x + 1, y + 1, 9, 2, mix(color, WHITE, 0.35))
    c.rect(x + 3, y - 2, 5, 2, mix(color, INK, 0.25))


def scene_roblox(c, t, a):
    shadow(c, cx=32, w=38)
    mascot(c, 13, 31, blink(t), (2, 0), arms=(0, -4 if t % 8 < 4 else 1))
    # hard hat
    c.box(16, 24, 18, 7, rgb("#ffd54a"))
    c.rect(13, 30, 24, 2, rgb("#e0aa2a"))
    c.rect(23, 23, 4, 6, rgb("#ffe48a"))
    block(c, 41, 43, a)
    if t >= 4:
        block(c, 41, 34 if t >= 7 else 22 + (t - 4) * 4, rgb("#5aa9ff"))
    else:
        block(c, 41, 6 + t * 2, rgb("#5aa9ff"))
    if t >= 9:
        block(c, 41, 25 if t >= 12 else 8 + (t - 9) * 6, rgb("#52d98a"))
    if t in (7, 8, 12, 13):
        y = 43 if t < 9 else 34
        for dx in (-3, -2, 13, 14):
            c.px(41 + dx, y - (1 if dx in (-3, 14) else 0), WHITE)


def scene_blender(c, t, a):
    shadow(c, w=34)
    mascot(c, 11, 32, blink(t), (2, -1), arms=(0, -5))
    angle = t / FRAMES * TAU / 4
    points = []
    for x, y, z in [(i, j, k) for i in (-1, 1) for j in (-1, 1) for k in (-1, 1)]:
        rx = x * math.cos(angle) - z * math.sin(angle)
        rz = x * math.sin(angle) + z * math.cos(angle)
        tilt = 0.5
        ry = y * math.cos(tilt) - rz * math.sin(tilt)
        points.append((43 + rx * 9, 21 + ry * 9))
    edges = [(i, i ^ bit) for i in range(8) for bit in (1, 2, 4) if i < i ^ bit]
    for i, j in edges:
        c.line(points[i], points[j], a, 1)
    for x, y in points:
        c.rect(x - 1, y - 1, 3, 3, WHITE)
    c.line((8, 55), (56, 55), mix(a, DISC, 0.5))


def scene_unity(c, t, a):
    shadow(c, w=34)
    mascot(c, 11, 32, blink(t), (2, -1), arms=(0, -5))
    ox, oy = 43, 24
    angle = t / FRAMES * TAU / 4 + 0.35
    axes = []
    for index, color in enumerate(("#ff6b6b", "#5aa9ff")):
        theta = angle + index * TAU / 4
        axes.append((ox + math.cos(theta) * 13, oy + math.sin(theta) * 6, rgb(color)))
    axes.append((ox, oy - 14, rgb("#52d98a")))
    for x, y, color in axes:
        c.line((ox, oy), (x, y), INK, 4)
        c.line((ox, oy), (x, y), color, 2)
        c.box(x - 3, y - 3, 6, 6, color)
    c.box(ox - 4, oy - 4, 9, 9, a)


def scene_computer(c, t, a):
    shadow(c, w=34)
    mascot(c, 11, 32, blink(t), (2, -1), arms=(0, -3))
    c.box(28, 9, 28, 22, WHITE, a)
    c.rect(29, 10, 26, 4, a)
    c.rect(32, 17, 14, 2, GREY)
    click = 8 <= t < 11
    c.box(33, 22, 13, 6, mix(a, INK, 0.3) if click else a)
    path = min(1.0, t / 8) if t < 12 else max(0.0, 1 - (t - 12) / 4)
    x = 52 - path * 13
    y = 38 - path * 13
    c.poly([(x, y), (x, y + 11), (x + 3, y + 8), (x + 5, y + 12), (x + 7, y + 11), (x + 5, y + 7), (x + 8, y + 7)], WHITE, INK)
    if click:
        for dx, dy in ((-3, 0), (0, -3), (-2, -2), (3, -2)):
            c.px(x + dx * 1.3, y + dy * 1.3, rgb("#ffd54a"))


def gear(c, cx, cy, r, teeth, turn, color):
    points = []
    for i in range(teeth * 4):
        theta = turn + i * TAU / (teeth * 4)
        radius = r + 2.4 if i % 4 < 2 else r - 0.4
        points.append((cx + math.cos(theta) * radius, cy + math.sin(theta) * radius))
    c.poly(points, color, INK)
    c.disc(cx, cy, r / 2.6, INK)
    c.disc(cx, cy, r / 2.6 - 1, DISC)


def scene_tool(c, t, a):
    shadow(c)
    mascot(c, 16, 32, blink(t), (1, -1), arms=(0, -3 if t % 4 < 2 else 1))
    turn = t / FRAMES * TAU / 6
    gear(c, 27, 18, 8, 6, turn, a)
    gear(c, 43, 27, 6, 6, -turn + 0.5, METAL)


SCENES = {name[len("scene_") :]: fn for name, fn in globals().items() if name.startswith("scene_")}

# ---------------------------------------------------------------- badges


def badge_back(c, t, color, ring_colors=None):
    centre = 15.5
    phase = t / FRAMES * 180
    for y in range(32):
        for x in range(32):
            d = math.hypot(x - centre, y - centre)
            if d > 15.8:
                continue
            if d > 12.6:
                angle = (math.degrees(math.atan2(y - centre, x - centre)) - phase) % 360
                if ring_colors:
                    pixel = ring_colors[int(angle // (360 / len(ring_colors))) % len(ring_colors)]
                else:
                    arm = angle % 180
                    pixel = mix(color, WHITE, 0.45) if arm < 40 else color if arm < 100 else mix(color, INK, 0.45)
            elif d > 11.4:
                pixel = INK
            else:
                pixel = mix(DISC, color, 0.22 if y < 16 else 0.12)
            c.px(x, y, pixel)


def sparkle(c, x, y, size, color):
    c.rect(x - size, y, size * 2 + 1, 1, color)
    c.rect(x, y - size, 1, size * 2 + 1, color)
    if size > 2:
        c.rect(x - 1, y - 1, 3, 3, color)


def rank_spark(c, t):
    color = rgb("#93a4bd")
    badge_back(c, t, color)
    sparkle(c, 16, 16, 4 + (1 if wave(t) > 0 else 0), WHITE)


def rank_tinkerer(c, t):
    color = rgb("#c9824f")
    badge_back(c, t, color)
    gear(c, 15.5, 15.5, 6, 6, t / FRAMES * TAU / 6, mix(color, WHITE, 0.25))


def rank_builder(c, t):
    color = rgb("#c4ccd8")
    badge_back(c, t, color)
    lift = 1 if wave(t) > 0.3 else 0
    top = [(16, 8 - lift), (23, 12 - lift), (16, 16 - lift), (9, 12 - lift)]
    c.poly(top, WHITE, INK)
    c.poly([(9, 12 - lift), (16, 16 - lift), (16, 24 - lift), (9, 20 - lift)], color, INK)
    c.poly([(16, 16 - lift), (23, 12 - lift), (23, 20 - lift), (16, 24 - lift)], mix(color, INK, 0.35), INK)


def rank_architect(c, t):
    color = rgb("#f2c14e")
    badge_back(c, t, color)
    c.poly([(16, 7), (24, 22), (8, 22)], color, INK)
    c.poly([(16, 7), (24, 22), (16, 18)], mix(color, INK, 0.3))
    c.poly([(16, 7), (8, 22), (16, 18)], mix(color, WHITE, 0.35))
    if t % 8 < 4:
        sparkle(c, 21, 10, 2, WHITE)


def rank_wizard(c, t):
    color = rgb("#8f6bff")
    badge_back(c, t, color)
    c.poly([(17, 6), (22, 20), (10, 20)], mix(color, WHITE, 0.12), INK)
    c.box(7, 19, 18, 4, mix(color, WHITE, 0.4))
    c.rect(12, 17, 9, 2, rgb("#ffd54a"))
    sparkle(c, 16, 13, 1 + (1 if wave(t, 2) > 0 else 0), rgb("#ffe48a"))
    sparkle(c, 9, 11, 1 if t % 8 < 4 else 0, WHITE)
    sparkle(c, 23, 14, 0 if t % 8 < 4 else 1, WHITE)


def rank_ascended(c, t):
    rainbow = [
        tuple(round(v * 255) for v in colorsys.hsv_to_rgb(i / 12, 0.6, 1.0)) + (255,) for i in range(12)
    ]
    badge_back(c, t * 2, rgb("#b48cff"), rainbow)
    # eight-point star with a pulsing core
    pulse = 1 if wave(t, 2) > 0 else 0
    sparkle(c, 16, 16, 7 + pulse, WHITE)
    for step in range(1, 5 + pulse):
        for dx, dy in ((1, 1), (1, -1), (-1, 1), (-1, -1)):
            c.px(16 + dx * step, 16 + dy * step, rainbow[(t + step) % 12])
    c.disc(16, 16, 3, WHITE)
    c.disc(16, 16, 1.4, rainbow[(t * 12 // FRAMES) % 12])


def model_badge(letter, color):
    def paint(c, t):
        badge_back(c, t, rgb(color))
        c.glyph(letter, 12, 12, WHITE, 1, INK)
        if t % 8 < 4:
            sparkle(c, 23, 9, 1, WHITE)

    return paint


BADGES = {
    "rank_spark": rank_spark,
    "rank_tinkerer": rank_tinkerer,
    "rank_builder": rank_builder,
    "rank_architect": rank_architect,
    "rank_wizard": rank_wizard,
    "rank_ascended": rank_ascended,
    "model_fable": model_badge("F", "#c07cff"),
    "model_opus": model_badge("O", "#e8805c"),
    "model_sonnet": model_badge("S", "#4f9cf5"),
    "model_haiku": model_badge("H", "#46c987"),
    "model_other": model_badge("Q", "#8d89a3"),
}

# ---------------------------------------------------------------- output


def to_palette(frames):
    """Map RGBA frames onto one shared palette; index 0 is transparent."""
    colors = {}
    for frame in frames:
        for _, color in frame.getcolors(maxcolors=100_000):
            if color[3] and color[:3] not in colors:
                colors[color[:3]] = len(colors) + 1
    if len(colors) > 255:
        raise ValueError(f"too many colours: {len(colors)}")
    palette = [0, 0, 0]
    for color in colors:
        palette.extend(color)
    result = []
    for frame in frames:
        pixels = getattr(frame, "get_flattened_data", None) or frame.getdata  # Pillow < 12
        data = bytes(0 if not p[3] else colors[p[:3]] for p in pixels())
        image = Image.frombytes("P", frame.size, data)
        image.putpalette(palette)
        result.append(image)
    return result


def save(name, frames, scale):
    size = frames[0].width * scale
    big = [f.resize((size, size), Image.NEAREST) for f in to_palette(frames)]
    big[0].save(
        ROOT / "gif" / f"{name}.gif",
        save_all=True,
        append_images=big[1:],
        duration=FRAME_MS,
        loop=0,
        transparency=0,
        disposal=2,
        optimize=False,
    )
    frames[0].resize((size, size), Image.NEAREST).save(ROOT / "png" / f"{name}.png")


def preview(rendered):
    """Contact sheet: three moments of every icon, for checking the art."""
    cell, label = 192, 18
    names = list(rendered)
    columns = 3
    rows = math.ceil(len(names) / columns)
    sheet = Image.new("RGBA", (columns * (cell * 3 + 24), rows * (cell + label + 8)), rgb("#2b2d31"))
    draw = ImageDraw.Draw(sheet)
    for index, name in enumerate(names):
        x = (index % columns) * (cell * 3 + 24) + 8
        y = (index // columns) * (cell + label + 8) + 4
        draw.text((x, y), name, fill=(235, 235, 240, 255))
        for slot, t in enumerate((1, 6, 11)):
            frame = rendered[name][t].resize((cell, cell), Image.NEAREST)
            sheet.alpha_composite(frame, (x + slot * cell, y + label))
    sheet.convert("RGB").save(ROOT / "preview.png")


def main():
    for sub in ("gif", "png"):
        (ROOT / sub).mkdir(parents=True, exist_ok=True)
    rendered = {}
    for name, accent in ACCENTS.items():
        frames = []
        for t in range(FRAMES):
            canvas = Canvas(64)
            backdrop(canvas, t, rgb(accent))
            SCENES[name](canvas, t, rgb(accent))
            frames.append(canvas.image)
        save(name, frames, SCALE)
        rendered[name] = frames
    for name, paint in BADGES.items():
        frames = []
        for t in range(FRAMES):
            canvas = Canvas(32)
            paint(canvas, t)
            frames.append(canvas.image)
        save(name, frames, SCALE)
        rendered[name] = frames
    preview(rendered)
    sizes = [p.stat().st_size for p in (ROOT / "gif").glob("*.gif")]
    print(f"{len(sizes)} GIFs, {sum(sizes) / 1024:.0f} KB total, largest {max(sizes) / 1024:.0f} KB")


if __name__ == "__main__":
    main()
