"""Writes the people mock-up pages. Each area has its own file."""
import pathlib
import runpy
import sys

HERE = pathlib.Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / 'shared')]

for area in ('work', 'documents', 'attendance'):
    runpy.run_path(str(HERE / f'{area}.py'))
