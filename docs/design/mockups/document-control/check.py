"""Fails when a generated page disagrees with data.py, or the data disagrees with itself."""
import html
import pathlib
import re
import sys
from datetime import timedelta

import data
from data import fmt

errors = []
def expect(ok, message):
    if not ok:
        errors.append(message)

def page(name):
    text = pathlib.Path(__file__).with_name(name).read_text(encoding='utf-8')
    return text

def words(fragment):
    return ' '.join(html.unescape(re.sub(r'<[^>]+>', ' ', fragment)).split())

# 1. Dimensions: every chain sums, and grid to grid matches the walls.
for axis, chain, grid, overall in (('x', data.CHAIN_X, data.GRID_X, data.OVERALL_X), ('y', data.CHAIN_Y, data.GRID_Y, data.OVERALL_Y)):
    expect(sum(chain) == overall, f'{axis}: chain sums to {sum(chain)}, overall {overall}')
    expect(sum(grid) + data.WALL == overall, f'{axis}: grids {sum(grid)} plus one wall is not {overall}')
drawn = re.findall(r'<text[^>]*data-dim="(\w+)"[^>]*>\s*(\d+)\s*</text>', page('review.html'))
for key, want in (('cx', data.CHAIN_X), ('cy', data.CHAIN_Y), ('gx', data.GRID_X), ('gy', data.GRID_Y), ('ox', [data.OVERALL_X]), ('oy', [data.OVERALL_Y])):
    got = [int(v) for k, v in drawn if k == key][: len(want)]
    expect(got == want, f'drawn dimensions {key}: {got}, data {want}')

# 2. Dates: since, due and days left on the register follow from the data.
rows = dict(re.findall(r'<tr[^>]*data-ref="([^"]+)"[^>]*>(.*?)</tr>', page('submittals.html'), re.S))
expect(len(rows) == len(data.SUBMITTALS) >= 14, f'{len(rows)} submittal rows')
for number, *_, holder, since, allowed, code in data.SUBMITTALS:
    text = words(rows.get(number, ''))
    expect(fmt(since) in text, f'{number}: since {fmt(since)} missing')
    if allowed is None:
        continue
    due = data.due(since, allowed)
    left = (due - data.TODAY).days
    expect(fmt(due) in text, f'{number}: due {fmt(due)} missing')
    want = f'{-left} day{"s" * (left != -1)} late' if left < 0 else f'{left} day{"s" * (left != 1)} left'
    expect(want in text, f'{number}: "{want}" missing')
used = (data.TODAY - data.FOCUS_FORWARDED).days
review = words(page('review.html'))
due = data.due(data.FOCUS_FORWARDED, data.SHOP_AND_MATERIAL_DAYS)
expect(f'{used} of {data.SHOP_AND_MATERIAL_DAYS} days' in review, 'step strip: days used')
expect(fmt(due) in review, 'step strip: due date')
expect(f'width:{round(100 * used / data.SHOP_AND_MATERIAL_DAYS)}%' in page('review.html').replace(' ', ''), 'step strip: bar length')
spent = data.working_days(data.FOCUS_SUBMITTED, data.FOCUS_FORWARDED)
expect(f'{spent} of {data.CONTRACTOR_WORKING_DAYS} working days' in review, 'contractor check: working days')
expect(data.FOCUS_FORWARDED - data.FOCUS_SUBMITTED >= timedelta(0), 'forwarded before submitted')

# 4. One drawing: the register and the drawing screen agree on the current revision.
register = words(page('register.html'))
drawing = words(page('drawing.html'))
current, issued, _ = data.REVISIONS[0]
expect(re.search(rf'{data.ONE_DRAWING} .*?{current} Current', register), 'register: current revision')
expect(f'Superseded by {current} on {fmt(issued)}' in drawing, 'drawing screen: superseded strip')

# A state the script does not know would hide its block on every screen.
for file in pathlib.Path(__file__).parent.glob('*.html'):
    used = {s for value in re.findall(r'data-state="([^"]*)"', file.read_text(encoding='utf-8')) for s in value.split()}
    expect(used <= {'default', 'stamp', 'stamped'}, f'{file.name}: unknown state {used - {'default', 'stamp', 'stamped'}}')

print('\n'.join(errors) or 'check: dimensions, dates and drawing revisions agree')
sys.exit(1 if errors else 0)
