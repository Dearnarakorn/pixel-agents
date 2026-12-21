"""Draw the karaoke room's furniture and bundle it with the office.

Writes  webview-ui/public/assets/furniture/<ID>/  (manifest.json + PNGs)

The pieces and how they behave in the office:
- PA_TV          "decor", 5x3 tiles, stands against a wall: a big screen with cat
                 ears on its frame. Its top two rows are background tiles (cats walk
                 behind the screen); only its feet's row blocks. The screen is
                 TV_SCREEN_RECT in webview-ui/src/constants.ts: the YouTube player is
                 laid over it.
- PA_MIC_STAND   "decor", 1x2 tiles (top tile background): a microphone on a stand.
- PA_SPEAKER     "decor", 1x2 tiles (top tile background): a wooden speaker.
- PA_NEON_SIGN   "wall", 3x2 tiles: "KARAOKE" in neon with a cat's head and a note.
- PA_BEANBAG     "chairs", 1x1, front and back (a rotation group): a cat-eared
                 beanbag, a seat. Back-facing, it is drawn in front of the cat on it.
- PA_DRINK_TABLE "decor", 1x1: a small round table with two drinks.

Usage: python scripts/cat-art/make_karaoke_assets.py
"""
import json
import os
import struct
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.normpath(os.path.join(HERE, "..", "..", "webview-ui", "public", "assets", "furniture"))

OUTLINE = (28, 22, 34)
FRAME, FRAME_HI, FRAME_LO = (70, 62, 86), (104, 94, 124), (50, 44, 62)
SCREEN, SCREEN_MID, SCREEN_HI = (16, 18, 30), (24, 28, 46), (54, 64, 96)
EAR_IN, EAR_IN_LO = (232, 140, 166), (196, 104, 132)
LED = (120, 230, 150)
METAL, METAL_HI, METAL_LO = (156, 156, 170), (214, 214, 226), (100, 100, 116)
GRILL, GRILL_HI, GRILL_LO = (96, 96, 110), (170, 170, 184), (60, 60, 72)
BAND = (226, 92, 120)
CONE, CONE_RIM, CONE_HI = (30, 28, 38), (104, 100, 120), (168, 164, 184)
WOOD, WOOD_HI, WOOD_LO = (138, 90, 52), (176, 120, 70), (100, 64, 36)
CLOTH, CLOTH_LO = (52, 46, 58), (40, 35, 45)
NEON_PINK, NEON_CYAN, NEON_YELLOW = (255, 120, 190), (110, 236, 255), (255, 226, 110)
BOARD, BOARD_EDGE = (34, 26, 44), (54, 42, 68)
BEANBAGS = {  # colour: (base, highlight, shadow, inner ear)
    "PINK": ((214, 112, 150), (240, 150, 182), (168, 78, 112), (250, 196, 214)),
    "TEAL": ((72, 162, 170), (112, 198, 204), (48, 120, 128), (190, 236, 238)),
}
TABLE_TOP, TABLE_TOP_HI, TABLE_TOP_LO = (220, 206, 186), (244, 236, 222), (182, 166, 144)
GLASS, GLASS_HI = (200, 230, 240, 150), (240, 252, 255)
DRINK_PINK, DRINK_YELLOW = (236, 110, 150), (246, 196, 70)

# The screen inside the TV sprite: keep in step with TV_SCREEN_RECT (constants.ts).
SCREEN_X, SCREEN_Y, SCREEN_W, SCREEN_H = 5, 8, 70, 36


def canvas(w, h):
    return [[None] * w for _ in range(h)]


def rect(px, x0, y0, x1, y1, col):
    for y in range(y0, y1 + 1):
        for x in range(x0, x1 + 1):
            px[y][x] = col


def ear(px, x0, apex_x, x1, top, base, inner, inner_lo):
    """A cat ear: a triangle from (x0..x1, base) up to (apex_x, top), outlined."""
    for y in range(top, base + 1):
        t = (y - top) / max(1, base - top)
        left = round(apex_x - (apex_x - x0) * t)
        right = round(apex_x + (x1 - apex_x) * t)
        for x in range(left, right + 1):
            edge = x in (left, right) or y == top
            px[y][x] = OUTLINE if edge else FRAME
        if y >= top + 2:
            il, ir = left + 2, right - 2
            for x in range(il, ir + 1):
                px[y][x] = inner if x < ir or il == ir else inner_lo


def draw_tv():
    w, h = 80, 48
    px = canvas(w, h)
    # body: outline, then a frame thicker at the sides and the chin
    rect(px, 0, 6, w - 1, 46, OUTLINE)
    rect(px, 1, 7, w - 2, 45, FRAME)
    rect(px, 1, 7, w - 2, 7, FRAME_HI)
    rect(px, 1, 7, 1, 45, FRAME_HI)
    rect(px, w - 2, 8, w - 2, 45, FRAME_LO)
    rect(px, 2, 45, w - 2, 45, FRAME_LO)
    # ears, standing on the frame's top edge
    ear(px, 3, 9, 15, 0, 7, EAR_IN, EAR_IN_LO)
    ear(px, 64, 70, 76, 0, 7, EAR_IN, EAR_IN_LO)
    rect(px, 4, 7, 14, 7, FRAME_HI)
    rect(px, 65, 7, 75, 7, FRAME_HI)
    # screen: a dark glass with a soft sheen at the top and two glints
    x1, y1 = SCREEN_X + SCREEN_W - 1, SCREEN_Y + SCREEN_H - 1
    rect(px, SCREEN_X - 1, SCREEN_Y - 1, x1 + 1, y1 + 1, OUTLINE)
    rect(px, SCREEN_X, SCREEN_Y, x1, y1, SCREEN)
    rect(px, SCREEN_X, SCREEN_Y, x1, SCREEN_Y + 2, SCREEN_MID)
    for d in range(12):
        for t, col in ((0, SCREEN_HI), (1, SCREEN_MID)):
            x, y = SCREEN_X + 48 + d + t, SCREEN_Y + d
            if y <= y1 and x <= x1:
                px[y][x] = col
        x, y = SCREEN_X + 58 + d, SCREEN_Y + d
        if y <= y1 and x <= x1 and d % 2 == 0:
            px[y][x] = SCREEN_MID
    # chin: a paw-print logo in the middle, a power light on the right
    cx = w // 2
    for dx, dy in ((-2, 0), (0, -1), (2, 0)):
        px[44 + dy][cx + dx - 1] = FRAME_HI
    rect(px, cx - 2, 45, cx, 45, FRAME_HI)
    px[44][w - 6] = LED
    # feet
    rect(px, 8, 47, 15, 47, OUTLINE)
    rect(px, 64, 47, 71, 47, OUTLINE)
    return px


def draw_mic_stand():
    px = canvas(16, 32)
    # round grille head, a pink band, the handle into the stand's clip
    for y in range(2, 9):
        for x in range(4, 11):
            d = (x - 7) ** 2 + (y - 5) ** 2
            if d <= 10:
                px[y][x] = OUTLINE
            if d <= 6:
                px[y][x] = GRILL_LO if (x + y) % 2 else GRILL
    px[3][6] = px[4][5] = GRILL_HI
    rect(px, 5, 9, 9, 9, OUTLINE)
    rect(px, 6, 9, 8, 9, BAND)
    rect(px, 6, 10, 8, 13, OUTLINE)
    rect(px, 7, 10, 7, 12, METAL_LO)
    rect(px, 5, 13, 9, 14, OUTLINE)       # clip
    rect(px, 6, 13, 8, 13, METAL)
    rect(px, 7, 15, 8, 27, METAL)         # pole
    rect(px, 8, 15, 8, 27, METAL_LO)
    rect(px, 7, 15, 7, 17, METAL_HI)
    rect(px, 6, 20, 9, 20, OUTLINE)       # height knob
    # tripod legs splaying out from the pole's foot
    for i, y in enumerate(range(28, 32)):
        px[y][6 - i] = OUTLINE
        px[y][9 + i] = OUTLINE
        if i < 3:
            px[y][7 - i] = METAL_LO
            px[y][8 + i] = METAL_LO
    rect(px, 6, 28, 9, 28, OUTLINE)
    return px


def draw_speaker():
    px = canvas(16, 32)
    rect(px, 2, 5, 13, 31, OUTLINE)
    rect(px, 3, 6, 12, 30, WOOD)
    rect(px, 3, 6, 12, 6, WOOD_HI)
    rect(px, 3, 7, 3, 30, WOOD_HI)
    rect(px, 12, 7, 12, 30, WOOD_LO)
    rect(px, 3, 30, 12, 30, WOOD_LO)
    rect(px, 4, 8, 11, 28, CLOTH)         # grille cloth
    rect(px, 4, 28, 11, 28, CLOTH_LO)
    for cy, r in ((11, 2), (21, 4)):      # tweeter and woofer
        for y in range(cy - r - 1, cy + r + 2):
            for x in range(2, 14):
                d = ((x - 7.5) ** 2 + (y - cy) ** 2) ** 0.5
                if d <= r + 0.6:
                    px[y][x] = CONE_RIM
                if d <= r - 0.4:
                    px[y][x] = CONE
        px[cy][7] = px[cy][8] = CONE_RIM
        px[cy - r][6] = CONE_HI
    return px


# 3x5 letters for the neon sign
FONT = {
    "K": ["#.#", "##.", "#..", "##.", "#.#"],
    "A": [".#.", "#.#", "###", "#.#", "#.#"],
    "R": ["##.", "#.#", "##.", "#.#", "#.#"],
    "O": [".#.", "#.#", "#.#", "#.#", ".#."],
    "E": ["###", "#..", "##.", "#..", "###"],
}


CAT_HEAD = [
    ".#.........#.",
    "#.#.......#.#",
    "#..#.....#..#",
    "#...#####...#",
    "#...........#",
    "#..#.....#..#",
    "#...........#",
    "#.....#.....#",
    "#....#.#....#",
    ".#.........#.",
    "..#########..",
]
NOTE = [
    "...##.",
    "...#.#",
    "...#..",
    ".###..",
    "####..",
    ".##...",
]


def grid_points(rows, x0, y0):
    return {(x0 + c, y0 + r) for r, row in enumerate(rows) for c, v in enumerate(row) if v == "#"}


def glow(px, lit, col, alpha):
    """A soft halo one pixel round every lit pixel, where nothing else is drawn."""
    for (x, y) in lit:
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                gx, gy = x + dx, y + dy
                if 0 <= gy < len(px) and 0 <= gx < len(px[0]) and (gx, gy) not in lit:
                    if px[gy][gx] in (None, BOARD):
                        px[gy][gx] = (*col, alpha) if px[gy][gx] is None else blend(BOARD, col, 0.35)


def blend(a, b, t):
    return tuple(round(a[i] * (1 - t) + b[i] * t) for i in range(3))


def draw_neon_sign():
    w, h = 48, 32
    px = canvas(w, h)
    rect(px, 1, 6, w - 2, 27, OUTLINE)    # a dark board on the wall
    rect(px, 2, 7, w - 3, 26, BOARD)
    rect(px, 2, 7, w - 3, 7, BOARD_EDGE)
    for x in (4, w - 5):                  # its two hanging screws
        px[8][x] = BOARD_EDGE
    head = grid_points(CAT_HEAD, 4, 10)
    word = set()
    x0 = 18
    for ch in "KARAOKE":
        word |= grid_points(FONT[ch], x0, 11)
        x0 += 4
    under = {(x, 17) for x in range(18, 37) if x % 2 == 0}
    note = grid_points(NOTE, 39, 18)
    lit = {}
    for s, col in ((head, NEON_PINK), (word, NEON_CYAN), (under, NEON_CYAN), (note, NEON_YELLOW)):
        for p in s:
            lit[p] = col
    for col in (NEON_PINK, NEON_CYAN, NEON_YELLOW):
        glow(px, {p for p, c in lit.items() if c == col}, col, 90)
    for (x, y), col in lit.items():
        px[y][x] = blend(col, (255, 255, 255), 0.25)
    return px


def beanbag_blob(px, base, hi, lo, top):
    """The bag itself: a squashed round blob from row `top` to the tile's foot."""
    for y in range(top, 16):
        for x in range(16):
            nx, ny = (x - 7.5) / 7.2, (y - (top + 15) / 2 - 0.5) / ((16 - top) / 2 + 0.3)
            d = nx * nx + ny * ny
            if d <= 1.0:
                px[y][x] = OUTLINE
            if d <= 0.72:
                px[y][x] = lo if ny > 0.35 else (hi if ny < -0.35 and nx < 0.2 else base)


def draw_beanbag_front(base, hi, lo, inner):
    px = canvas(16, 16)
    beanbag_blob(px, base, hi, lo, 5)
    # a dent where the cat sits, ears on top
    rect(px, 5, 9, 10, 10, lo)
    for x0, ax in ((2, 4), (11, 12)):
        px[2][ax] = OUTLINE
        rect(px, ax - 1, 3, ax + 1, 3, OUTLINE)
        px[3][ax] = inner
        rect(px, x0, 4, x0 + 3, 4, OUTLINE)
        rect(px, x0 + 1, 4, x0 + 2, 4, base)
    return px


def draw_beanbag_back(base, hi, lo, inner):
    """Seen from behind (the cat on it faces away): only the bag's back half, so
    the cat shows above it. Drawn in front of the cat."""
    px = canvas(16, 16)
    beanbag_blob(px, base, hi, lo, 9)
    for x0, ax in ((2, 4), (11, 12)):
        px[6][ax] = OUTLINE
        rect(px, ax - 1, 7, ax + 1, 7, OUTLINE)
        px[7][ax] = base
        rect(px, x0, 8, x0 + 3, 8, OUTLINE)
        rect(px, x0 + 1, 8, x0 + 2, 8, base)
    return px


def draw_drink_table():
    px = canvas(16, 16)
    # round top
    for y in range(5, 11):
        for x in range(16):
            nx, ny = (x - 7.5) / 7.3, (y - 7.8) / 2.9
            d = nx * nx + ny * ny
            if d <= 1.0:
                px[y][x] = OUTLINE
            if d <= 0.7:
                px[y][x] = TABLE_TOP_LO if ny > 0.3 else (TABLE_TOP_HI if ny < -0.3 else TABLE_TOP)
    rect(px, 7, 11, 8, 14, OUTLINE)       # leg and foot
    rect(px, 4, 15, 11, 15, OUTLINE)
    # two drinks: a pink one with a straw, a yellow one with a lemon
    rect(px, 3, 3, 6, 7, OUTLINE)
    rect(px, 4, 4, 5, 6, DRINK_PINK)
    px[4][4] = GLASS_HI
    px[0][6] = px[1][6] = px[2][5] = BAND
    rect(px, 9, 2, 12, 7, OUTLINE)
    rect(px, 10, 4, 11, 6, DRINK_YELLOW)
    rect(px, 10, 3, 11, 3, GLASS[:3])
    px[2][13] = px[3][13] = (250, 236, 120)
    return px


def write_png(path, px):
    w, h = len(px[0]), len(px)
    raw = bytearray()
    for row in px:
        raw += b"\x00"
        for c in row:
            raw += b"\x00\x00\x00\x00" if c is None else bytes(c if len(c) == 4 else (*c, 255))

    def chunk(kind, data):
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)

    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)


def write_manifest(folder, manifest):
    with open(os.path.join(folder, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
        f.write("\n")


def install(item, name, category, px, footprint_w, footprint_h, background_tiles, on_walls=False):
    folder = os.path.join(OUT, item)
    os.makedirs(folder, exist_ok=True)
    write_png(os.path.join(folder, item + ".png"), px)
    write_manifest(folder, {
        "id": item, "name": name, "category": category, "type": "asset",
        "file": item + ".png", "width": len(px[0]), "height": len(px),
        "footprintW": footprint_w, "footprintH": footprint_h,
        "canPlaceOnWalls": on_walls, "canPlaceOnSurfaces": False, "backgroundTiles": background_tiles,
    })
    print("wrote", item)


def install_beanbag(colour, base, hi, lo, inner):
    item = f"PA_BEANBAG_{colour}"
    folder = os.path.join(OUT, item)
    os.makedirs(folder, exist_ok=True)
    members = []
    for side, draw in (("FRONT", draw_beanbag_front), ("BACK", draw_beanbag_back)):
        member = f"{item}_{side}"
        write_png(os.path.join(folder, member + ".png"), draw(base, hi, lo, inner))
        members.append({
            "type": "asset", "id": member, "file": member + ".png", "width": 16, "height": 16,
            "footprintW": 1, "footprintH": 1, "orientation": side.lower(),
        })
    write_manifest(folder, {
        "id": item, "name": f"Beanbag ({colour.lower()})", "category": "chairs", "type": "group",
        "groupType": "rotation", "rotationScheme": "2-way",
        "canPlaceOnWalls": False, "canPlaceOnSurfaces": False, "backgroundTiles": 0,
        "members": members,
    })
    print("wrote", item)


def main():
    install("PA_TV", "Karaoke TV", "decor", draw_tv(), 5, 3, 2)
    install("PA_MIC_STAND", "Microphone stand", "decor", draw_mic_stand(), 1, 2, 1)
    install("PA_SPEAKER", "Speaker", "decor", draw_speaker(), 1, 2, 1)
    install("PA_NEON_SIGN", "Neon sign (karaoke)", "wall", draw_neon_sign(), 3, 2, 0, on_walls=True)
    for colour, colours in BEANBAGS.items():
        install_beanbag(colour, *colours)
    install("PA_DRINK_TABLE", "Drinks table", "decor", draw_drink_table(), 1, 1, 0)


if __name__ == "__main__":
    main()
