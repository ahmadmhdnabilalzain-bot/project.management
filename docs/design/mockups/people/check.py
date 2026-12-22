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
# More people are on the project than are present, and nobody blocked is among those present.
expect(sum(sum(c.values()) for c in data.STATUS_COUNTS.values()) > data.PRESENT_TODAY, 'the project has no one absent')
for company, counts in data.STATUS_COUNTS.items():
    present = sum(n for c, *_, n in data.site.MANPOWER if c == company)
    expect(present <= counts['cleared'] + counts['conditional'], f'{company}: {present} present, so a blocked person is among them')
seen = [row[0] for row in data.PRESENCE] + [row[0] for *_, rows in data.REVIEW for row in rows] + data.MUSTER_LOW + [row[0] for row in data.MUSTER_UNCONFIRMED]
for key in seen:
    expect(data.PEOPLE[key][4] != 'blocked', f'{data.PEOPLE[key][0]} is blocked and on a gate screen')

# One person and the matrix ask for the same documents, and the refusal names exactly what blocks.
job = data.PEOPLE['p01'][3]
asked = [row[0] for row in data.required(job)]
expect(sorted(asked) == sorted(data.ON_FILE), f'person file and matrix differ: {set(asked) ^ set(data.ON_FILE)}')
listed = re.findall(r'<strong[^>]*>([^<]+)</strong\s*>', re.search(r'<section class="panel group-list">(.*?)</section\s*>', page('person.html'), re.S)[1])
expect([html.unescape(x).strip() for x in listed] == asked, f'person page lists {listed}')
refusal = words(re.search(r'class="panel card stop denied">(.*?)</div\s*>', page('person.html'), re.S)[1]).lower()
for en, _, _, _ in data.required(job):
    blocks = (en, ) if any(en == name for name, _ in data.unmet(job)) else ()
    expect((en.lower() in refusal) == bool(blocks), f'refusal sentence: {en} {"missing from" if blocks else "should not be in"} it')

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
    shown, pool = data.pool_trades(company)
    expect(all(t[3] >= data.THRESHOLD for t in shown), f'attendance-host: {company} names a trade under {data.THRESHOLD}')
    expect(not pool or sum(t[3] for t in pool) >= data.THRESHOLD, f'attendance-host: {company} pool holds under {data.THRESHOLD}')
    expect(cells == [t[2] for t in shown] + ([sum(t[2] for t in pool)] if pool else []), f'attendance-host: {company} shows {cells}')
    expect(sum(t[3] for t in data.trades(company)) == sum(data.STATUS_COUNTS[company].values()), f'{company}: trades do not add up to the people deployed')
    expect(sum(cells) == data.on_site(company), f'attendance-host: {company} cells {cells} do not add up')
    expect(f'data-company-total="{company}">{data.on_site(company)}<' in host, f'attendance-host: {company} total')
expect('<input' not in host and '<button type="button" class="primary' not in host, 'attendance-host: has a control')

# The muster accounts for everyone on site except those present by card only.
muster = page('muster.html')
shown = dict((k, int(v)) for k, v in re.findall(r'data-muster-count="(\w+)">(\d+)', muster))
expected = {'unconfirmed': len(data.MUSTER_UNCONFIRMED), 'low': len(data.MUSTER_LOW), 'accounted': data.ON_SITE_TOTAL - len(data.MUSTER_LOW)}
expect(shown == expected, f'muster: {shown}, expected {expected}')

answer = words(re.search(r'data-answer>(.*?)</p\s*>', muster, re.S)[1])
to_find = expected['unconfirmed'] + expected['low']
for part in (f'{to_find} to find', f'{expected["accounted"]} accounted for', f'{to_find + expected["accounted"]} in all'):
    expect(part in answer, f'muster answer line lacks "{part}"')
expect('not counted' not in words(muster), 'muster: card-only people are part of on site')
expect('stay on this phone only' in words(muster), 'muster: does not say the marks stay on this phone')

# A total on a client's or consultant's screen is the sum of the rows shown there (spec 06, AC-56).
def stat(name, label):
    return int(re.search(rf'<strong>(\d+)</strong\s*>\s*<span[^>]*>\s*{label}\s*</span', page(name), re.S)[1])


rows = [dict((k, int(v)) for k, v in re.findall(r'data-count="(\w+)">(\d+)', row)) for row in
        re.findall(r'<tr data-company="\w+">(.*?)</tr\s*>', page('people-host.html'), re.S)]
for status, (label, _, _) in data.STATUS.items():
    expect(stat('people-host.html', label) == sum(r[status] for r in rows), f'people-host: {label} is not the sum of the rows')
expect(stat('people-host.html', 'People on the project') == sum(sum(r.values()) for r in rows), 'people-host: total is not the sum of the rows')
host = page('attendance-host.html')
for label, attr in (('On site now', 'data-company-total'), ('Present today', 'data-company-present')):
    shown = [int(n) for n in re.findall(rf'{attr}="\w+"[^>]*>\s*(\d+)', host)]
    expect(stat('attendance-host.html', label) == sum(shown), f'attendance-host: {label} is not the sum of {shown}')
for name in ('people-host.html', 'attendance-host.html'):
    expect('Some people are not included in these figures.' in words(page(name)), f'{name}: no line for people left out')

# The pooling rule itself, on cases the demo data does not have.
for counts, expected in (({'a': 30, 'b': 3, 'c': 4}, ({'a': 30, 'other': 7}, 37, False)),
                         ({'a': 30, 'b': 3}, ({'a': 30}, 30, True)),
                         ({'a': 5}, ({'a': 5}, 5, False))):
    expect(data.host_rows(counts) == expected, f'host_rows({counts}) = {data.host_rows(counts)}')
for counts in (data.STATUS_COUNTS, ):
    everyone = {key: sum(c.values()) for key, c in counts.items()}
    expect(data.host_rows(everyone)[0] == everyone, 'demo data: a company needs pooling and the pages do not pool')

# Bulk confirmation exists only for old-list scans (design 06 section 6).
review = page('review.html')
for code, block in re.findall(r'data-reason="(\w+)">(.*?)</section\s*>', review, re.S):
    expect(('Confirm all' in block) == (code == 'LIST_STALE'), f'review: bulk confirm under {code}')

# The pages on disk are what gen.py writes (Prettier only reflows them).
before = {p.name: words(p.read_text(encoding='utf-8')) for p in HERE.glob('*.html')}
originals = {p: p.read_bytes() for p in HERE.glob('*.html')}
subprocess.run([sys.executable, '-B', str(HERE / 'gen.py')], cwd=HERE, check=True)
for p, content in originals.items():
    fresh = words(p.read_text(encoding='utf-8'))
    expect(re.sub(r'\s', '', fresh) == re.sub(r'\s', '', before[p.name]), f'{p.name}: differs from what gen.py writes')
    p.write_bytes(content)

if errors:
    print('\n'.join(errors))
    sys.exit(1)
print(f'check: {len(originals)} pages agree with the data and the visibility rules')
