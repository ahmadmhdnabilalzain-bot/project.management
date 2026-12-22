"""Fails when a generated page disagrees with data.py, or the data breaks a rule of the design."""
import html
import pathlib
import re
import subprocess
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / 'shared'))

import data
from ui import fmt

errors = []

def expect(ok, message):
    if not ok:
        errors.append(message)

def page(name):
    return pathlib.Path(__file__).with_name(name).read_text(encoding='utf-8')

def words(fragment):
    return ' '.join(html.unescape(re.sub(r'<[^>]+>', ' ', fragment)).split())

# Labour: every company subtotal and the total match the data, in the entry and the read view.
for name, pattern in (('report.html', r'<input[^>]*?value="(\d+)"[^>]*?data-count="(\w+)"'),
                      ('report-client.html', r'<span[^>]*data-count="(\w+)"[^>]*>\s*(\d+)\s*<')):
    text = page(name)
    found = re.findall(pattern, text, re.S)
    pairs = [(c, int(n)) for n, c in found] if name == 'report.html' else [(c, int(n)) for c, n in found]
    for company in data.COMPANIES:
        total = sum(n for c, n in pairs if c == company)
        expect(total == data.people(company), f'{name}: {company} trades sum to {total}, data {data.people(company)}')
        shown = re.search(rf'data-subtotal="{company}"[^>]*>\s*(\d+)', text)
        expect(shown and int(shown[1]) == data.people(company), f'{name}: {company} subtotal')
    shown = re.search(r'data-total[^>]*>\s*(\d+)', text)
    expect(shown and int(shown[1]) == data.total_people(), f'{name}: grand total')

expect(all(day < data.TODAY and day.weekday() != 6 for day, *_ in data.PREVIOUS), 'previous reports: not earlier site days')

# "Copy from yesterday" brings in exactly yesterday's report, all of it marked until confirmed.
entry = page('report.html')
copied = [int(n) for n in re.findall(r'<input[^>]*?value="(\d+)"[^>]*?data-copied=', entry, re.S)]
expect(copied == data.YESTERDAY, f'report: copied numbers {copied}')
expect(sum(copied) == data.PREVIOUS[0][1], f'report: yesterday sums to {sum(copied)}, its report says {data.PREVIOUS[0][1]}')
expect(f'Confirm {len(copied)} copied numbers first' in words(entry), 'report: submit does not say what to confirm')

times = [taken for *_, taken_at in data.WORK for taken in taken_at]
expect(len(times) == len(set(times)), 'photos: two share a capture time')

# RULINGS section 14: the client and consultant see counts, never people.
client = words(page('report-client.html'))
# The consultant's decision bar is the only control: the client reads the same page without it.
report_only = re.sub(r'<div data-state="countersign[^"]*">.*?(?=<div data-state="countersign|<section)', '', page('report-client.html'), flags=re.S)
expect('<input' not in report_only and '<textarea' not in report_only, 'client view: has a form control')
for word in ('passport', 'Emirates ID', 'permit no'):
    expect(word.lower() not in client.lower(), f'client view: mentions {word}')

# No amounts on any site screen.
for name in ('report.html', 'report-client.html', 'inspection.html', 'ncr.html'):
    expect(not re.search(r'\bAED\b|درهم', page(name)), f'{name}: shows an amount')

# Inspection: the booked slot gives the notice the inspection plan asks for.
notice = data.working_hours(data.WIR_SUBMITTED, data.WIR_SLOT)
expect(notice >= data.WIR_NOTICE_HOURS, f'inspection: {notice} working hours of notice')
expect(f'{notice:.0f} working hours, {data.WIR_NOTICE_HOURS} required' in words(page('inspection.html')), 'inspection: notice line')
expect(all(note for _, _, answer, note, _ in data.CHECKLIST if answer == 'na'), 'checklist: N/A without a reason')

# NCR: acknowledged in time, and the plan date follows from the acknowledgement.
expect(data.NCR_ACKNOWLEDGED <= data.add_working_days(data.NCR_ISSUED, data.NCR_ACK_WORKING_DAYS), 'ncr: acknowledged late')
plan_due = data.add_working_days(data.NCR_ACKNOWLEDGED, data.NCR_PLAN_WORKING_DAYS)
ncr = words(page('ncr.html'))
expect(f'due {fmt(plan_due)}' in ncr, 'ncr: plan due date')
expect(('Due today' in ncr) == (plan_due == data.TODAY), 'ncr: "Due today" badge')

STATES = {'default', 'offline', 'copied', 'photo', 'filled', 'result', 'answered', 'review', 'review-back', 'weather', 'partly', 'gate', 'stopped', 'countersign', 'countersign-sign', 'countersign-return', 'flag',
          'filtered', 'empty', 'nomatch', 'chosen', 'second', 'done'}
# Rules of the module designs that the screens must show.
entry_page = page('report.html')
entry = words(page('report.html'))
expect('Manual weather' in entry and data.WEATHER['reason'][0] in entry, 'weather: manual entry without its flag or reason')
expect('Why work was limited or stopped (required)' in entry and data.STOP_REASON[0] in page('report.html'), 'site status: no stop reason')
expect('Counter-sign' in words(page('report-client.html')), 'report: no counter-sign or return')
inspection = words(page('inspection.html'))
for phrase in ('Return as incomplete', 'Why not applicable (required)', 'Action (required)', 'Who', 'Due'):
    expect(phrase in inspection, f'inspection: missing {phrase}')
expect(words(page('ncr.html')).count('isposition') >= 2, 'ncr: disposition not on both sides')

# The offline queue counts exactly what the screen marks as not sent.
counts = [int(queued.split()[0]) for queued, _ in data.OFFLINE_QUEUE]
# Whitespace is collapsed first: the formatter wraps tags and text as it likes.
flat = ' '.join(entry_page.split())
marked = [len(re.findall(r'> ?waiting to upload ?</small', flat)), flat.count('Waiting to upload · device time')]
expect(counts == marked == [1, len(data.PENDING_PHOTOS)], f'offline: queue says {counts}, screen marks {marked}')

# Every photo of the entry view keeps a caption in every state.
for figure in re.findall(r'<figure>.*?</figure>', entry_page, re.S):
    states = ' '.join(re.findall(r'<figcaption[^>]*data-state="([^"]*)"', figure)).split()
    expect(not states or {'default', 'offline', 'copied'} <= set(states), f'photo caption only in {states}')

# The inspector's comment sits on an item answered "No", never on a "Yes".
expect(data.FINDING_ANSWER == 'no' and data.CHECKLIST[data.FINDING_ITEM][2] != data.FINDING_ANSWER, 'inspection: finding')
expect(data.FINDING_ACTION[0] in words(page('inspection.html')), 'inspection: the finding has no action')

# The registers list every record once on a desktop and once on a phone, with the facts of data.py.
for name, refs in (('reports.html', [f'DSR-MT-{day:%Y%m%d}-ALNOOR' for day in [data.TODAY, *[d for d, *_ in data.PREVIOUS]]]),
                   ('inspections.html', [ref for ref, *_ in data.INSPECTIONS]),
                   ('ncrs.html', [ref for ref, *_ in data.NCRS])):
    table = re.search(r'<table.*?</table>', page(name), re.S)[0]
    cards = re.search(r'<ul class="cards">.*?</ul>', page(name), re.S)[0]
    for ref in refs:
        expect(table.count(f'>{ref}<') == 1 and cards.count(f'>{ref}<') == 1, f'{name}: {ref} not once in each view')
    for phrase in ('Clear filters', 'Load more'):
        expect(phrase in words(page(name)), f'{name}: no "{phrase}"')
late = [ref for ref, *_, due in data.NCRS if due and due < data.TODAY]
expect(re.search(r'<table.*?</table>', page('ncrs.html'), re.S)[0].count('<tr data-late') == len(late), f'ncrs: overdue rows are not {late}')
expect(data.NCRS[0][-1] == plan_due, 'ncrs: the register and the record disagree on the due date')

# A conflict really differs, and both values are on the screen before anything is chosen.
conflict = words(page('conflict.html'))
mine_count = next(n for c, en, _, n in data.MANPOWER if (c, en) == data.PENDING_COUNT)
expect(mine_count != data.THEIRS_COUNT and data.QUANTITIES[0][0::3] != data.THEIRS_LINE, 'conflict: nothing differs')
for value in (str(mine_count), str(data.THEIRS_COUNT), str(data.THEIRS_LINE[0]), str(data.QUANTITIES[0][0])):
    expect(value in conflict, f'conflict: {value} not shown')
expect(not re.search(r'<input[^>]*\bchecked\b(?![^>]*data-shot)', page('conflict.html')), 'conflict: a version is preselected')

# Every open comment field has a visible label, and every outside-area flag explains itself.
expect('Comment on this item' in words(page('inspection.html')), 'inspection: comment field without a label')
for name in ('report.html', 'report-client.html'):
    expect(page(name).count('class="why"') == 1, f'{name}: the flag does not explain itself')

# A state the script does not know would hide its block on every screen.
for file in pathlib.Path(__file__).parent.glob('*.html'):
    used = {s for value in re.findall(r'data-state="([^"]*)"', file.read_text(encoding='utf-8')) for s in value.split()}
    expect(used <= STATES, f'{file.name}: unknown state {used - STATES}')

# Layout in a real browser: nothing wider than its card or the page, both directions and sizes.
layout = subprocess.run(['node', pathlib.Path(__file__).with_name('layout.cjs')], capture_output=True, text=True)
expect(layout.returncode == 0, f'layout:\n{layout.stdout}{layout.stderr}')

print('\n'.join(errors) or 'check: counts, visibility, notice, dates and layout agree')
sys.exit(1 if errors else 0)
