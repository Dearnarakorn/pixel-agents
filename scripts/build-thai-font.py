"""Build UnifontThai.otf: GNU Unifont cut to the Thai block, with the glyphs
that carry no marks (leading vowels, sara a/aa, mai yamok, paiyannoi) tightened
to their ink plus one pixel each side, so Unifont's fixed 8-px cell no longer
leaves gaps like "ประ เมิน". Consonants keep their cell: the zero-width marks
(tone marks, upper/lower vowels) are drawn against that cell's right edge.

usage: python build_thai_font.py <unifont.otf> <out.otf>
"""
import sys

from fontTools import subset
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.t2CharStringPen import T2CharStringPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

PX = 4  # font units per pixel (unitsPerEm 64 = 16 px)
TIGHTEN = [0x0E2F, 0x0E30, 0x0E32, 0x0E40, 0x0E41, 0x0E42, 0x0E43, 0x0E44, 0x0E45, 0x0E46]

src, out = sys.argv[1], sys.argv[2]
font = TTFont(src)
options = subset.Options()
options.layout_features = ['*']
options.name_IDs = ['*']
options.notdef_outline = True
sub = subset.Subsetter(options)
sub.populate(unicodes=list(range(0x0E00, 0x0E80)) + [0x20])
sub.subset(font)

cff = font['CFF '].cff
top = cff.topDictIndex[0]
charstrings = top.CharStrings
glyphset = font.getGlyphSet()
hmtx = font['hmtx']
cmap = font.getBestCmap()

for cp in TIGHTEN:
    name = cmap.get(cp)
    if not name:
        continue
    bounds_pen = BoundsPen(glyphset)
    glyphset[name].draw(bounds_pen)
    if bounds_pen.bounds is None:
        continue
    x_min, _, x_max, _ = bounds_pen.bounds
    dx = PX - x_min
    width = int(x_max + dx + PX)
    private = charstrings[name].private
    # A CFF charstring stores its width relative to the private dict's
    # nominalWidthX; T2CharStringPen writes whatever it is given.
    pen = T2CharStringPen(width - private.nominalWidthX, glyphset)
    glyphset[name].draw(TransformPen(pen, (1, 0, 0, 1, dx, 0)))
    cs = pen.getCharString(private=private, globalSubrs=charstrings[name].globalSubrs)
    charstrings[name] = cs
    hmtx[name] = (width, int(x_min + dx))
    print(f'{cp:04X} adv {width // PX}px (was 8), shift {dx // PX:+}px')

font.save(out)

# Check: every Thai glyph's charstring width must equal its hmtx advance.
from fontTools.pens.basePen import NullPen  # noqa: E402

check = TTFont(out)
check_top = check['CFF '].cff.topDictIndex[0]
for cp, name in check.getBestCmap().items():
    if not 0x0E00 <= cp <= 0x0E7F:
        continue
    cs = check_top.CharStrings[name]
    cs.draw(NullPen())
    if cs.width != check['hmtx'][name][0]:
        sys.exit(f'{cp:04X}: charstring width {cs.width} != hmtx {check["hmtx"][name][0]}')
print('saved', out, '(widths checked)')
