"""The registers of daily reports, inspections and NCRs. One layout, three sets of columns."""
import data
from data import INSPECTION_STATUS, NCR_STATUS, REPORT_STATUS
from parts import badge, company_name, page
from ui import b, fmt, fmt_ar, t, thead, when

SEVERITY = {'minor': ('Minor', 'بسيطة'), 'major': ('Major', 'جسيمة'), 'critical': ('Critical', 'حرجة')}

def every(table):
    return [(en, ar) for en, ar, _ in table.values()]

def severity(key):
    """Plain words. A marker sets the serious ones apart without spending a colour."""
    mark = '' if key == 'minor' else '<span class="mark" aria-hidden="true">▲</span> '
    return f'<span class="severity" data-severity="{key}">{mark}{t(*SEVERITY[key])}</span>'

def day_time(moment):
    return t(f'{fmt(moment)}, {moment:%H:%M}', f'{fmt_ar(moment)}، {moment:%H:%M}')

def select(en, ar, options):
    items = ''.join(t(e, a, 'option') for e, a in options)
    return f'<label class="field">{t(en, ar)}<select>{items}</select></label>'

def date_field(en, ar, set_in=''):
    """The app's date picker writes day, month name and year. `set_in` fills it for a screenshot."""
    value = f' data-set-in="{set_in}" data-value="{fmt(data.TODAY)}" data-ar-set="{fmt_ar(data.TODAY)}"' if set_in else ''
    return f'<label class="field">{t(en, ar)}<input type="text" placeholder="Any date" data-ar-label="أي تاريخ" aria-label="{en}"{value}></label>'

def toolbar(views, search_en, search_ar, filters):
    """Quick views, search, and the filters of the list route."""
    def buttons(pressed):
        return ''.join(t(e, a, 'button', f'type="button" class="quiet" aria-pressed="{str(i == pressed).lower()}"') for i, (e, a) in enumerate(views))
    return (f'<div class="filters"><div class="views" data-state="default empty nomatch">{buttons(0)}</div>'
            f'<div class="views" data-state="filtered">{buttons(1)}</div>'
            f'<input type="search" placeholder="{search_en}" data-ar-label="{search_ar}" aria-label="{search_en}">'
            f'<details class="more-filters" open><summary>{t("Filters", "عوامل التصفية")}<span class="badge info" data-state="nomatch">1</span></summary>'
            f'<div class="filter-fields">{filters}</div></details></div>')

def empty(state, title_en, title_ar, text_en, text_ar, action=''):
    return f'<div class="panel empty" data-state="{state}">{t(title_en, title_ar, "h2")}{t(text_en, text_ar, "p")}{action}</div>'

def button(en, ar, cls=''):
    return t(en, ar, 'button', f'type="button" class="{cls}"')

def register(file, current, title, create, tools, headings, rows, narrowed, nothing_yet, *, next_page):
    """`rows` are (table cells, card html, overdue); `narrowed` picks the rows the second view keeps.

    `next_page` says whether the first page's answer carried a cursor."""
    def listing(state, chosen):
        body = ''.join(f'<tr {"data-late" if late else ""}>{cells}</tr>' for cells, _, late in chosen)
        items = ''.join(f'<li {"data-late" if late else ""}>{card}</li>' for _, card, late in chosen)
        more = button('Load more', 'عرض المزيد') if next_page and state == 'default' else ''
        return (f'<div class="panel list" data-state="{state}"><table>{thead(headings)}<tbody>{body}</tbody></table>'
                f'<ul class="cards">{items}</ul><div class="foot">{t(f"{len(chosen)} shown", f"المعروض: {len(chosen)}", "span", "class=\"muted\"")}{more}</div></div>')
    no_match = empty('nomatch', 'Nothing matches these filters', 'لا توجد نتائج مطابقة لعوامل التصفية',
                     'Your records are still there.', 'سجلاتكم ما زالت موجودة.', button('Clear filters', 'مسح عوامل التصفية', 'act'))
    clear = f'<p class="narrowed" data-state="filtered">{button("Clear filters", "مسح عوامل التصفية", "act")}</p>'
    head_action = f'<div class="end">{button(*create, "primary")}</div>' if create else ''
    body = (f'<div class="head">{t(*title, "h1")}{head_action}</div>{tools}{clear}'
            + listing('default', rows) + listing('filtered', [rows[i] for i in narrowed]) + no_match + empty('empty', *nothing_yet))
    page(file, title[0], current, body, styles=('lists.css',))

def link(href, ref):
    return f'<a href="{href}">{b(ref)}</a>'

def card(href, ref, chip, title, detail):
    return f'<div class="row">{link(href, ref)}{chip}</div><div>{title}</div><div class="muted">{detail}</div>'

# ---------- daily reports ----------
reports = []
for day, people, state in [(data.TODAY, data.total_people(), 'draft'), *data.PREVIOUS]:
    ref = f'DSR-MT-{day:%Y%m%d}-ALNOOR'
    late = badge('Late entry', 'إدخال متأخر', 'warn') if day == data.LATE_ENTRY else ''
    chip = badge(*REPORT_STATUS[state])
    cells = (f'<td class="date">{when(day)}</td><td class="ref">{link("report.html", ref)}</td><td>{company_name(data.MAIN)}</td>'
             f'<td class="n">{people}</td><td>{chip}</td><td>{late}</td>')
    reports.append((cells, card('report.html', ref, chip, when(day), f'{t(f"{people} on site", f"{people} في الموقع")} {late}'), False))
report_filters = (date_field('From', 'من', 'nomatch') + date_field('To', 'إلى')
                  + select('Company', 'الشركة', [('All companies', 'كل الشركات'), data.COMPANIES[data.MAIN]])
                  + select('Status', 'الحالة', [('All statuses', 'كل الحالات')] + every(REPORT_STATUS))
                  + select('Entry', 'الإدخال', [('All entries', 'كل الإدخالات'), ('Late entries', 'الإدخالات المتأخرة')]))
awaiting = [i for i, (_, _, state) in enumerate([(None, None, 'draft'), *data.PREVIOUS]) if state == 'submitted']
register('reports.html', 'report', ('Daily reports', 'التقارير اليومية'), ('Open today’s report', 'فتح تقرير اليوم'),
         toolbar([('All', 'الكل'), ('Not counter-signed', 'بانتظار التوقيع المقابل')], 'Search reference', 'ابحث بالرقم المرجعي', report_filters),
         [('Date', 'التاريخ', ''), ('Reference', 'المرجع', ''), ('Company', 'الشركة', ''), ('On site', 'في الموقع', 'n'), ('Status', 'الحالة', ''), ('Note', 'ملاحظة', '')],
         reports, awaiting,
         ('No daily reports yet', 'لا توجد تقارير يومية بعد', 'The first report starts the project’s daily record.', 'أول تقرير يبدأ السجل اليومي للمشروع.',
          button('Start today’s report', 'بدء تقرير اليوم', 'primary')), next_page=True)

# ---------- inspections ----------
inspections = []
for ref, en, ar, place_en, place_ar, slot, state, hold in data.INSPECTIONS:
    chip = badge(*INSPECTION_STATUS[state])
    mark = badge('Hold point', 'نقطة إيقاف', 'bad') if hold else ''
    cells = (f'<td class="ref">{link("inspection.html", ref)}</td><td>{t(en, ar)}</td><td>{t(place_en, place_ar)}</td>'
             f'<td class="date">{day_time(slot)}</td><td>{chip}</td><td>{mark}</td>')
    inspections.append((cells, card('inspection.html', ref, chip, t(en, ar), f'{t(place_en, place_ar)} · {day_time(slot)} {mark}'), False))
inspection_filters = (select('Status', 'الحالة', [('All statuses', 'كل الحالات')] + every(INSPECTION_STATUS))
                      + select('Location', 'الموقع', [('All locations', 'كل المواقع'), ('Level 6', 'الطابق السادس'), ('Level 5', 'الطابق الخامس')])
                      + date_field('Slot from', 'الموعد من', 'nomatch') + date_field('Slot to', 'الموعد إلى'))
register('inspections.html', 'inspect', ('Inspections', 'طلبات الفحص'), ('New inspection request', 'طلب فحص جديد'),
         toolbar([('All', 'الكل'), ('Rejected', 'المرفوضة')], 'Search reference or title', 'ابحث بالرقم أو العنوان', inspection_filters),
         [('Reference', 'المرجع', ''), ('Title', 'العنوان', ''), ('Location', 'الموقع', ''), ('Slot', 'الموعد', ''), ('Status', 'الحالة', ''), ('Point', 'النقطة', '')],
         inspections, [i for i, row in enumerate(data.INSPECTIONS) if row[6] == 'Rejected'],
         ('No inspection requests yet', 'لا توجد طلبات فحص بعد', 'Request one before covering up work that must be seen.', 'اطلبوا الفحص قبل تغطية عمل يجب معاينته.',
          button('New inspection request', 'طلب فحص جديد', 'primary')), next_page=True)

# ---------- non-conformance reports ----------
ncrs = []
for ref, en, ar, grade_key, company, state, due in data.NCRS:
    overdue = bool(due and due < data.TODAY)
    chip = badge(*NCR_STATUS[state])
    grade = severity(grade_key)
    # A record-only subcontractor has no login: the main contractor answers for it (L-061).
    answers = '' if company == data.MAIN else t(f'{data.COMPANIES[data.MAIN][0]} answers', f'يرد عنه: {data.COMPANIES[data.MAIN][1]}', 'span', 'class="muted answers"')
    when_due = (when(due) if due else '—') + ' ' + (badge('Overdue', 'متأخر', 'bad') if overdue else badge('Due today', 'تستحق اليوم', 'warn') if due == data.TODAY else '')
    cells = (f'<td class="ref">{link("ncr.html", ref)}</td><td>{t(en, ar)}</td><td>{grade}</td><td>{company_name(company)}{answers}</td>'
             f'<td>{chip}</td><td class="date">{when_due}</td>')
    due_line = f'<div>{t("Due", "الاستحقاق")} {when_due}</div>' if due else ''
    detail = f'{company_name(company)} · {grade}{answers}{due_line}'
    ncrs.append((cells, card('ncr.html', ref, chip, t(en, ar), detail), overdue))
ncr_filters = (select('Status', 'الحالة', [('All statuses', 'كل الحالات')] + every(NCR_STATUS))
               + select('Severity', 'الخطورة', [('All severities', 'كل الدرجات')] + list(SEVERITY.values()))
               + select('Responsible', 'الجهة المسؤولة', [('All companies', 'كل الشركات')] + list(data.COMPANIES.values()))
               + date_field('Due before', 'الاستحقاق قبل', 'nomatch'))
register('ncrs.html', 'ncr', ('NCRs', 'تقارير عدم المطابقة'), None,
         toolbar([('All', 'الكل'), ('Overdue', 'المتأخرة')], 'Search reference or title', 'ابحث بالرقم أو العنوان', ncr_filters),
         [('Reference', 'المرجع', ''), ('Title', 'العنوان', ''), ('Severity', 'الخطورة', ''), ('Responsible', 'الجهة المسؤولة', ''), ('Status', 'الحالة', ''), ('Due', 'الاستحقاق', '')],
         ncrs, [i for i, (_, _, late) in enumerate(ncrs) if late],
         ('No NCRs on this project', 'لا توجد تقارير عدم مطابقة في هذا المشروع', 'They appear here when an inspector raises one.', 'تظهر هنا عندما يصدرها أحد المفتشين.'), next_page=False)
