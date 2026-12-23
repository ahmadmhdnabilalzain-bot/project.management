"""Arabic for ezdxf, which draws each character by itself, left to right.

A string with Arabic letters is cut into runs, each run is shaped by HarfBuzz (joined forms,
ligatures, right to left), and the runs are placed in the order the first letter asks for. It is
not the whole Unicode bidirectional algorithm: enough for the labels of a drawing.
"""
import re
from functools import lru_cache
from pathlib import Path

import uharfbuzz as hb
from ezdxf.fonts.ttfonts import PathPen, TTFontRenderer
from ezdxf.math import Matrix44
from fontTools.ttLib import TTFont

# Letters and marks, without the Arabic-Indic digits, which read left to right.
_LETTER = "\u0600-\u065f\u066a-\u06ef\u06fa-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufeff"
# Stands for a space that the words of an Arabic line must not be parted at (convert_dxf.py).
JOINED_SPACE = "\ue000"
_ARABIC_RUN = re.compile(f"[{_LETTER}]+(?:[ {JOINED_SPACE}]+[{_LETTER}]+)*")
_STRONG = re.compile(f"[{_LETTER}A-Za-z]")


def has_arabic(text: str) -> bool:
    return _ARABIC_RUN.search(text) is not None


def visual_runs(line: str) -> list[tuple[str, bool]]:
    """`(text, is_arabic)` in the order they are drawn from the left."""
    runs: list[tuple[str, bool]] = []

    def add(text: str) -> None:
        # Spaces are runs of their own, so that they stay between their neighbours.
        runs.extend((part, False) for part in re.match(r"(\s*)(.*?)(\s*)$", text, re.S).groups() if part)

    done = 0
    for match in _ARABIC_RUN.finditer(line):
        add(line[done : match.start()])
        runs.append((match.group(), True))
        done = match.end()
    add(line[done:])
    first = _STRONG.search(line)
    right_to_left = first is not None and _ARABIC_RUN.match(first.group()) is not None
    return list(reversed(runs)) if right_to_left else runs


class Shaper:
    """Draws the Arabic runs of a string with one bundled font, the rest with the text's own."""

    def __init__(self, arabic_font: Path) -> None:
        data = arabic_font.read_bytes()
        self.face = hb.Face(data)
        self.font = hb.Font(self.face)
        self.tt = TTFont(arabic_font)
        self.glyphs = self.tt.getGlyphSet()
        self.order = self.tt.getGlyphOrder()
        self.latin = TTFontRenderer(self.tt)

    @lru_cache(maxsize=4096)
    def shape(self, text: str) -> tuple[tuple[str, float, float, float], ...]:
        """`(glyph, x, y, advance)` of each glyph, left to right, in font units."""
        buffer = hb.Buffer()
        buffer.add_str(text)
        buffer.guess_segment_properties()
        buffer.direction = "rtl"
        hb.shape(self.font, buffer)
        placed, x = [], 0.0
        for info, position in zip(buffer.glyph_infos, buffer.glyph_positions):
            name = self.order[info.codepoint]
            placed.append((name, x + position.x_offset, position.y_offset, position.x_advance))
            x += position.x_advance
        return tuple(placed)

    def run_width(self, text: str, cap_height: float) -> float:
        scale = self.latin.get_scaling_factor(cap_height)
        return sum(glyph[3] for glyph in self.shape(text)) * scale

    def run_paths(self, text: str, cap_height: float, width_factor: float, at: float) -> list:
        scale = self.latin.get_scaling_factor(cap_height)
        paths = []
        for name, x, y, _advance in self.shape(text):
            pen = PathPen(self.glyphs)
            self.glyphs[name].draw(pen)
            path = pen.path
            if not len(path):
                continue
            matrix = Matrix44.scale(scale * width_factor, scale, 1.0)
            matrix[3, 0] = at + x * scale * width_factor
            matrix[3, 1] = (y - self.latin.font_measurements.baseline) * scale
            path.transform_inplace(matrix)
            paths.append(path)
        return paths


def install(shaper: Shaper) -> None:
    """Puts the shaper into ezdxf's text drawing and measuring."""
    draw_plain = TTFontRenderer.get_text_glyph_paths
    measure_plain = TTFontRenderer.get_text_length

    def length(self, s, cap_height=1.0, width_factor=1.0):
        s = s.replace(JOINED_SPACE, " ")
        if self is shaper.latin or not has_arabic(s):
            return measure_plain(self, s, cap_height, width_factor)
        return sum(
            shaper.run_width(run, cap_height) * width_factor
            if arabic
            else measure_plain(self, run, cap_height, width_factor)
            for run, arabic in visual_runs(s)
        )

    def paths(self, s, cap_height=1.0, width_factor=1.0):
        s = s.replace(JOINED_SPACE, " ")
        if self is shaper.latin or not has_arabic(s):
            return draw_plain(self, s, cap_height, width_factor)
        found, x = [], 0.0
        for run, arabic in visual_runs(s):
            if arabic:
                found.extend(shaper.run_paths(run, cap_height, width_factor, x))
                x += shaper.run_width(run, cap_height) * width_factor
                continue
            for path in draw_plain(self, run, cap_height, width_factor):
                path.transform_inplace(Matrix44.translate(x, 0, 0))
                found.append(path)
            x += measure_plain(self, run, cap_height, width_factor)
        return found

    TTFontRenderer.get_text_glyph_paths = paths
    TTFontRenderer.get_text_length = length
