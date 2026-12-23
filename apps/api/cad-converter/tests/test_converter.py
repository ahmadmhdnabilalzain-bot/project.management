import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from shaping import JOINED_SPACE, has_arabic, visual_runs  # noqa: E402

HERE = Path(__file__).resolve().parents[1]


def shown(text: str) -> list[str]:
    return [run for run, _ in visual_runs(text)]


class Runs(unittest.TestCase):
    def test_latin_stays_one_run(self):
        self.assertEqual(shown("Plant room"), ["Plant room"])
        self.assertFalse(has_arabic("Plant room"))

    def test_arabic_is_one_run_for_the_font_to_shape(self):
        self.assertEqual(visual_runs("غرفة المعدات"), [("غرفة المعدات", True)])

    def test_digits_of_an_arabic_line_go_to_the_left_unreversed(self):
        self.assertEqual(shown("مخطط 24"), ["24", " ", "مخطط"])

    def test_a_joined_space_keeps_a_line_together(self):
        self.assertEqual(len(visual_runs(f"غرفة{JOINED_SPACE}المعدات")), 1)


class Network(unittest.TestCase):
    def test_no_socket_and_no_program_after_lock_down(self):
        script = (
            "import socket, subprocess\n"
            "from sandbox import lock_down\n"
            "socket.socket().close()\n"
            "lock_down()\n"
            "for attempt in (socket.socket, lambda: subprocess.run(['/bin/true'])):\n"
            "    try:\n"
            "        attempt()\n"
            "    except PermissionError:\n"
            "        print('refused')\n"
        )
        done = subprocess.run(
            [sys.executable, "-c", script], cwd=HERE, capture_output=True, text=True, check=True
        )
        self.assertEqual(done.stdout.split(), ["refused", "refused"])


class Files(unittest.TestCase):
    def test_after_lock_down_only_what_was_given_can_be_read_or_written(self):
        # The process that starts the converter keeps its settings in its environment, which the
        # kernel would otherwise let a child of the same user read.
        script = (
            "import os, sys\n"
            "from pathlib import Path\n"
            "from sandbox import lock_down\n"
            "work, other = Path(sys.argv[1]), Path(sys.argv[2])\n"
            "lock_down(write=[work])\n"
            "(work / 'made').write_text('x')\n"
            "print((work / 'made').read_text())\n"
            "import json, decimal  # the interpreter's own files stay readable\n"
            "for path in (Path(f'/proc/{os.getppid()}/environ'), other, Path('/etc/passwd')):\n"
            "    try:\n"
            "        path.read_bytes()\n"
            "    except PermissionError:\n"
            "        print('refused')\n"
        )
        with tempfile.TemporaryDirectory() as work, tempfile.NamedTemporaryFile() as other:
            done = subprocess.run(
                [sys.executable, "-c", script, work, other.name],
                cwd=HERE,
                capture_output=True,
                text=True,
                check=True,
            )
        self.assertEqual(done.stdout.split(), ["x", "refused", "refused", "refused"])


class SpecialFiles(unittest.TestCase):
    def test_no_link_pipe_or_socket_can_be_made_in_the_work_folder(self):
        # The process that reads the results is not confined, and would follow them.
        script = (
            "import os, socket, sys\n"
            "from pathlib import Path\n"
            "from sandbox import lock_down\n"
            "os.chdir(sys.argv[1])\n"
            "lock_down(write=[Path.cwd()])\n"
            "for attempt in (lambda: os.symlink('/etc/hostname', 'l'), lambda: os.mkfifo('p')):\n"
            "    try:\n"
            "        attempt()\n"
            "    except PermissionError:\n"
            "        print('refused')\n"
        )
        with tempfile.TemporaryDirectory() as work:
            done = subprocess.run(
                [sys.executable, "-c", script, work],
                cwd=HERE,
                capture_output=True,
                text=True,
                check=True,
                env={"PYTHONPATH": str(HERE)},
            )
        self.assertEqual(done.stdout.split(), ["refused", "refused"])


if __name__ == "__main__":
    unittest.main()
