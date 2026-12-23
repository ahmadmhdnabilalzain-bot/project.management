"""Files that try to reach the server's own disk, to grow without end, or to hang the converter."""
import json
import resource
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import ezdxf

HERE = Path(__file__).resolve().parents[1]
FONTS = HERE.parents[2] / "packages" / "doc-templates" / "fonts"
if not FONTS.is_dir():  # inside an image
    FONTS = HERE.parent / "node_modules" / "@pm" / "doc-templates" / "fonts"
DONE, UNREADABLE, NOTHING, TOO_LARGE = 0, 2, 3, 4
GIB = 1024**3


def convert(doc, work: Path, seconds: int = 120) -> tuple[int, bytes, dict]:
    """The program as the API runs it: in the drawing's folder, with 1 GiB of address space."""
    doc.saveas(work / "in.dxf")
    done = subprocess.run(
        [sys.executable, "-B", str(HERE / "convert_dxf.py"), "in.dxf", "out.pdf", "report.json", str(FONTS)],
        cwd=work,
        capture_output=True,
        timeout=seconds,
        preexec_fn=lambda: resource.setrlimit(resource.RLIMIT_AS, (GIB, GIB)),
        env={"HOME": str(work), "MPLCONFIGDIR": str(work), "OPENBLAS_NUM_THREADS": "1"},
    )
    if done.returncode != DONE:
        return done.returncode, b"", {}
    return DONE, (work / "out.pdf").read_bytes(), json.loads((work / "report.json").read_text())


class Folder(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)

    def work(self, name: str) -> Path:
        (self.root / name).mkdir()
        return self.root / name


def picture(path: str):
    doc = ezdxf.new("R2018")
    model = doc.modelspace()
    model.add_lwpolyline([(0, 0), (100, 0), (100, 60)], close=True)
    image = doc.add_image_def(filename=path, size_in_pixel=(40, 40))
    model.add_image(image, insert=(10, 10), size_in_units=(40, 40))
    return doc


def styled(path: str):
    doc = ezdxf.new("R2000")
    sheet = doc.paperspace("Layout1")
    sheet.page_setup(size=(420, 297), margins=(0, 0, 0, 0), units="mm")
    sheet.add_line((10, 10), (200, 200), dxfattribs={"color": 1})
    sheet.dxf_layout.dxf.current_style_sheet = path
    return doc


class NamedFiles(Folder):
    """A drawing can name files. Whether one is there, is not, or is out of reach must not show."""

    def outcomes(self, name: str, content: bytes, drawing) -> list:
        outside = self.work("outside")
        (outside / name).write_bytes(content)
        found = []
        for case in ("present", "absent", "refused"):
            work = self.work(case)
            if case == "present":
                (work / name).write_bytes(content)
            path = outside / name if case == "refused" else work / name
            found.append(convert(drawing(str(path)), work))
        return found

    def test_a_picture_is_an_outline_whatever_is_behind_its_path(self):
        from matplotlib import image as pictures
        import numpy

        source = self.root / "made.png"
        pictures.imsave(source, numpy.random.default_rng(1).random((40, 40, 3)))
        present, absent, refused = self.outcomes("photo.png", source.read_bytes(), picture)

        self.assertEqual(present[0], DONE)
        self.assertNotIn(b"/Subtype /Image", present[1])
        self.assertEqual(present, absent)
        self.assertEqual(present, refused)

    def test_a_plot_style_table_on_the_disk_is_not_read(self):
        from ezdxf.addons import acadctb

        table = acadctb.new_ctb()
        table[1].color = (0, 0, 255)
        table.save(self.root / "made.ctb")
        present, absent, refused = self.outcomes("office.ctb", (self.root / "made.ctb").read_bytes(), styled)

        self.assertEqual(present[0], DONE)
        self.assertEqual(present, absent)
        self.assertEqual(present, refused)


class Growth(Folder):
    """A few kilobytes that describe billions of strokes are refused, quickly, as too large."""

    def refused(self, doc) -> None:
        self.assertEqual(convert(doc, self.work("w"), seconds=90)[0], TOO_LARGE)

    def test_blocks_inside_blocks(self):
        doc = ezdxf.new("R2018")
        doc.blocks.new("B0").add_line((0, 0), (1, 1))
        for level in range(1, 8):
            block = doc.blocks.new(f"B{level}")
            for index in range(20):
                block.add_blockref(f"B{level - 1}", (index * 2**level, 0))
        doc.modelspace().add_blockref("B7", (0, 0))
        self.refused(doc)

    def test_a_block_placed_in_a_huge_grid(self):
        doc = ezdxf.new("R2018")
        doc.blocks.new("B").add_line((0, 0), (1, 1))
        insert = doc.modelspace().add_blockref("B", (0, 0))
        insert.dxf.row_count, insert.dxf.column_count = 30_000, 30_000
        insert.dxf.row_spacing, insert.dxf.column_spacing = 2, 2
        self.refused(doc)

    def test_a_hatch_of_a_tiny_scale(self):
        doc = ezdxf.new("R2018")
        hatch = doc.modelspace().add_hatch()
        hatch.set_pattern_fill("ANSI31", scale=0.0005)
        hatch.paths.add_polyline_path([(0, 0), (10_000, 0), (10_000, 10_000), (0, 10_000)])
        self.refused(doc)

    def test_dashes_of_a_tiny_scale(self):
        doc = ezdxf.new("R2018", setup=True)
        model = doc.modelspace()
        for row in range(10):
            model.add_line((0, row), (10_000_000, row), dxfattribs={"linetype": "DASHED", "ltscale": 0.001})
        self.refused(doc)

    def test_a_block_that_holds_itself_is_an_unreadable_file(self):
        doc = ezdxf.new("R2018")
        block = doc.blocks.new("LOOP")
        block.add_line((0, 0), (1, 1))
        block.add_blockref("LOOP", (1, 1))
        doc.modelspace().add_blockref("LOOP", (0, 0))
        self.assertEqual(convert(doc, self.work("w"), seconds=90)[0], UNREADABLE)

    def test_an_ordinary_large_drawing_fits(self):
        doc = ezdxf.new("R2018")
        model = doc.modelspace()
        for index in range(120_000):
            x, y = (index % 500) * 10, (index // 500) * 10
            model.add_line((x, y), (x + 8, y + 6))
        self.assertEqual(convert(doc, self.work("w"), seconds=240)[0], DONE)


class SystemCalls(unittest.TestCase):
    def run_locked(self, attempt: str) -> subprocess.CompletedProcess:
        script = f"import ctypes, os\nfrom sandbox import lock_down\nlock_down()\n{attempt}\n"
        return subprocess.run([sys.executable, "-B", "-c", script], cwd=HERE, capture_output=True, text=True)

    def test_io_uring_is_refused(self):
        done = self.run_locked(
            "libc = ctypes.CDLL(None, use_errno=True)\n"
            "for number in (425, 426, 427):\n"
            "    print(libc.syscall(number, 0, 0, 0, 0, 0, 0), ctypes.get_errno())"
        )
        self.assertEqual(done.stdout.split(), ["-1", "1"] * 3)

    @unittest.skipUnless(__import__("platform").machine() == "x86_64", "x32 is an x86-64 matter")
    def test_a_call_by_its_x32_number_ends_the_process(self):
        done = self.run_locked("ctypes.CDLL(None).syscall(0x40000000 + 39)\nprint('alive')")
        self.assertEqual(done.stdout, "")
        self.assertLess(done.returncode, 0)


if __name__ == "__main__":
    unittest.main()
