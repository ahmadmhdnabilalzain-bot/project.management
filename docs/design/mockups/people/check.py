"""Fails when a generated page disagrees with data.py, or shows a party more than the design allows."""
import html
import pathlib
import re
import subprocess
import sys

HERE = pathlib.Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / 'shared')]

import data

errors = []


def expect(ok, message):
    if not ok:
        errors.append(message)


def page(name):
    return (HERE / name).read_text(encoding='utf-8')


def words(fragment):
    """Everything a reader can see, in both languages: text and translated attributes."""
    arabic = ' '.join(re.findall(r'data-ar(?:-\w+)?="([^"]*)"', fragment))
    return ' '.join(html.unescape(re.sub(r'<[^>]+>', ' ', fragment) + ' ' + arabic).split())


HOST_PAGES = sorted(p.name for p in HERE.glob('*-host.html')) + ['work-client.html', 'work-consultant.html']
NAMES = [name for person in data.PEOPLE.values() for name in person[:2]]
# A title of a work item or an update carries no personal data (ADR-0014).
NO_NAMES = HOST_PAGES + ['work.html']

for name in NO_NAMES:
    text = words(page(name))
    for person in NAMES:
        expect(person not in text, f'{name}: names {person}')

# The requirement matrix names document types (reference data); every other host page names none.
for name in HOST_PAGES:
    if name == 'matrix-host.html':
        continue
    text = words(page(name)).lower()
    for word in ('passport', 'emirates id', 'work permit', 'medical fitness', 'nationality', 'insurance card', '•••'):
        expect(word not in text, f'{name}: mentions {word}')
    expect('<img' not in page(name), f'{name}: has a picture')

# One headcount across the product: the daily report, attendance and staff documents.
on_site = sum(data.on_site(company) for company in data.COMPANIES)
expect(on_site == data.ON_SITE_TOTAL, f'on site: companies sum to {on_site}')
expect(sum(sum(c.values()) for c in data.STATUS_COUNTS.values()) == data.PRESENT_TODAY, 'status counts do not sum to present today')

# Exact status counts on the host page match the data.
host = page('people-host.html')
for company, counts in data.STATUS_COUNTS.items():
    row = re.search(rf'<tr data-company="{company}">(.*?)</tr>', host, re.S)
    shown = dict((k, int(v)) for k, v in re.findall(r'data-count="(\w+)">(\d+)', row[1] if row else ''))
    expect(shown == counts, f'people-host: {company} shows {shown}')
    expect(sum(counts.values()) >= data.THRESHOLD, f'people-host: {company} is under the threshold and has its own row')

# Trade cells for a host: none under the threshold, and no hidden cell can be worked out by subtraction.
host = page('attendance-host.html')
for company in data.COMPANIES:
    cells = [int(n) for n in re.findall(rf'data-trade="{company}">(\d+)<', host)]
    expect(cells and all(n >= data.THRESHOLD for n in cells), f'attendance-host: {company} shows a cell under {data.THRESHOLD}: {cells}')
    expect(sum(cells) == data.on_site(company), f'attendance-host: {company} cells {cells} do not add up')
    expect(f'data-company-total="{company}">{data.on_site(company)}<' in host, f'attendance-host: {company} total')
expect('<input' not in host and '<button type="button" class="primary' not in host, 'attendance-host: has a control')

# The muster accounts for everyone on site except those present by card only.
muster = page('muster.html')
shown = dict((k, int(v)) for k, v in re.findall(r'data-muster-count="(\w+)">(\d+)', muster))
expected = {'unconfirmed': len(data.MUSTER_UNCONFIRMED), 'low': len(data.MUSTER_LOW), 'accounted': data.ON_SITE_TOTAL - len(data.MUSTER_LOW)}
expect(shown == expected, f'muster: {shown}, expected {expected}')

# Bulk confirmation exists only for old-list scans (design 06 section 6).
review = page('review.html')
for code, block in re.findall(r'data-reason="(\w+)">(.*?)</section>', review, re.S):
    expect(('Confirm all' in block) == (code == 'LIST_STALE'), f'review: bulk confirm under {code}')

# The pages on disk are what gen.py writes (Prettier only reflows them).
before = {p.name: words(p.read_text(encoding='utf-8')) for p in HERE.glob('*.html')}
originals = {p: p.read_bytes() for p in HERE.glob('*.html')}
subprocess.run([sys.executable, '-B', str(HERE / 'gen.py')], check=True)
for p, content in originals.items():
    fresh = words(p.read_text(encoding='utf-8'))
    expect(re.sub(r'\s', '', fresh) == re.sub(r'\s', '', before[p.name]), f'{p.name}: differs from what gen.py writes')
    p.write_bytes(content)

if errors:
    print('\n'.join(errors))
    sys.exit(1)
print(f'check: {len(originals)} pages agree with the data and the visibility rules')
