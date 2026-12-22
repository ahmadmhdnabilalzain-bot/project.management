"""The frame and the small pieces the people pages share."""
import data
from ui import t, write_page

CONTRACTOR_NAV = [('work', 'My work', 'مهامي', 'work.html'), ('people', 'Staff documents', 'وثائق العاملين', 'people.html'),
                  ('attendance', 'Attendance', 'الحضور', 'attendance.html'), ('report', 'Daily reports', 'التقارير اليومية', '../site/reports.html'),
                  ('inspect', 'Inspections', 'طلبات الفحص', '../site/inspections.html'), ('ncr', 'NCRs', 'تقارير عدم المطابقة', '../site/ncrs.html')]
# The client side and the consultant: the same entries, pointing at their own screens.
HOST_NAV = [('work', 'My work', 'مهامي', 'work-consultant.html'), ('people', 'Staff compliance', 'امتثال العاملين', 'people-host.html'),
            ('attendance', 'Attendance', 'الحضور', 'attendance-host.html'), *CONTRACTOR_NAV[3:]]
STYLES = ('../site/site.css', '../site/lists.css', 'people.css')

def page(file, title, current, body, *, host=False):
    write_page(file, title, HOST_NAV if host else CONTRACTOR_NAV, current, body, styles=STYLES, cls='site people', menu=True)

def badge(en, ar, tone=''):
    return t(en, ar, 'span', f'class="badge {tone}"')

def flag(entry):
    """A badge from a (english, arabic, tone) table."""
    return badge(*entry)

def button(en, ar, cls='', attrs=''):
    return t(en, ar, 'button', f'type="button" class="{cls}" {attrs}')

def head(title_en, title_ar, *extra, action=''):
    end = f'<div class="end">{action}</div>' if action else ''
    return f'<div class="head">{t(title_en, title_ar, "h1")}{"".join(extra)}{end}</div>'

def card(title_en, title_ar, body, aside='', attrs=''):
    return f'<section class="panel card" {attrs}><header>{t(title_en, title_ar, "h2")}{aside}</header>{body}</section>'

def columns(main, side):
    return f'<div class="columns"><div class="main-col">{main}</div><div class="side-col">{side}</div></div>'

def rows(items, cls=''):
    """A list that reads the same on a desktop and a phone: what, then who and when."""
    out = ''.join(f'<li {attrs}><div class="what">{what}<span class="meta">{meta}</span></div><div class="row-end">{side}</div></li>'
                  for attrs, what, meta, side in items)
    return f'<ul class="rows {cls}">{out}</ul>'

def stats(items):
    out = ''.join(f'<div class="panel {tone}"><strong>{value}</strong>{t(en, ar)}</div>' for value, en, ar, tone in items)
    return f'<div class="stats">{out}</div>'

def left_out_note():
    return ('<div data-state="partial">' + note('Some people are not included in these figures.',
                                               'بعض العاملين غير مشمولين في هذه الأرقام.', 'intro') + '</div>')

def person(key):
    return t(data.PEOPLE[key][0], data.PEOPLE[key][1], 'bdi')

def company(key):
    return t(*data.COMPANIES[key])

def role(key):
    return t(*data.ROLES[data.PEOPLE[key][3]])

def note(en, ar, cls=''):
    return t(en, ar, 'p', f'class="muted {cls}"')
