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

STATES = {'default', 'offline', 'copied', 'photo', 'filled', 'result', 'answered', 'review', 'review-back', 'weather', 'partly', 'gate', 'stopped', 'countersign', 'countersign-sign', 'countersign-return'}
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

# A state the script does not know would hide its block on every screen.
for file in pathlib.Path(__file__).parent.glob('*.html'):
    used = {s for value in re.findall(r'data-state="([^"]*)"', file.read_text(encoding='utf-8')) for s in value.split()}
    expect(used <= STATES, f'{file.name}: unknown state {used - STATES}')

# Layout in a real browser: nothing wider than its card or the page, both directions and sizes.
layout = subprocess.run(['node', pathlib.Path(__file__).with_name('layout.cjs')], capture_output=True, text=True)
expect(layout.returncode == 0, f'layout:\n{layout.stdout}{layout.stderr}')

print('\n'.join(errors) or 'check: counts, visibility, notice, dates and layout agree')
sys.exit(1 if errors else 0)
