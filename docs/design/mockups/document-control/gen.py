"""Writes the mock-up pages. English and Arabic strings stay side by side."""
import pathlib
import re
from sheet import sheet

def isolate(ar):
    """Codes, dates and numbers keep their own direction inside an Arabic line (LRI ... PDI)."""
    return re.sub(r'[A-Za-z0-9][A-Za-z0-9./:\-]*(?<![./:\-])', lambda m: f'&#x2066;{m[0]}&#x2069;', ar)

def t(en, ar, tag='span', attrs=''):
    ar = isolate(ar)
    return f'<{tag} {attrs} data-ar="{ar}">{en}</{tag}>'
def label(en, ar):
    return f'aria-label="{en}" data-ar-label="{ar}"'
def b(s):
    return f'<bdi>{s}</bdi>'

ICONS = {
    'work': 'M4 5l1.5 1.5L8 4M11 5h6M4 10l1.5 1.5L8 9M11 10h6M4 15l1.5 1.5L8 14M11 15h6',
    'drawings': 'M3 4h14v12H3zM3 13h14M12 13v3', 'submittals': 'M5 3h7l3 3v11H5zM7.500 11l2 2 3.500-4',
    'rfi': 'M10 2.500a7.500 7.500 0 1 0 .01 0M8 8a2 2 0 1 1 2.500 2v1.500M10.500 14.500v.01', 'send': 'M3 10l14-6-5 13-2.500-5z',
    'select': 'M5 3l10 8-5 .5-2.500 4.500z', 'cloud': 'M6 15a3 3 0 0 1-.5-6 4.500 4.500 0 0 1 8.800-1A3.500 3.500 0 0 1 14 15z',
    'arrow': 'M5 15L15 5M8 5h7v7', 'text': 'M5 5V4h10v1M10 4v12M8 16h4', 'pen': 'M4 16l1-4 8-8 3 3-8 8zM11.500 5.500l3 3',
    'compare': 'M3 4h6v12H3zM11 4h6v12h-6z', 'minus': 'M5 10h10', 'plus': 'M5 10h10M10 5v10', 'fit': 'M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4',
    'prev': 'M12 5l-5 5 5 5', 'next': 'M8 5l5 5-5 5',
}
def icon(n):
    flip = ' style="transform:scaleX(var(--flip,1))"' if n in ('prev', 'next', 'send') else ''
    return f'<svg class="icon" viewBox="0 0 20 20" aria-hidden="true"{flip}><path d="{ICONS[n]}"/></svg>'

NAV = [('work', 'My work', 'مهامي', '#'), ('drawings', 'Drawings', 'المخططات', 'register.html'), ('submittals', 'Submittals', 'المواد المقدَّمة', 'submittals.html'),
       ('rfi', 'RFIs', 'طلبات المعلومات', '#'), ('send', 'Transmittals', 'خطابات الإرسال', '#')]

def page(file, title, current, body, rail=False, cls='', after=''):
    nav = ''.join(f'<a href="{href}" title="{en}" data-ar-label="{ar}" aria-label="{en}"{" aria-current=\"page\"" if key == current else ""}>{icon(key)}{t(en, ar)}</a>' for key, en, ar, href in NAV)
    html = f'''<!doctype html>
<html lang="en" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title} mock-up</title>
<link rel="stylesheet" href="mock.css">
<style>[dir='rtl'] svg.icon {{ --flip: -1; }}</style>
</head>
<body class="{'rail ' if rail else ''}{cls}">
<header class="top"><strong>MubinFlow</strong>{t('Marina Tower (demo)', 'برج المارينا (تجريبي)', 'span', 'class="project muted"')}<button type="button" class="lang end"></button></header>
<div class="shell">
<nav class="nav" {label('Project', 'المشروع')}>{nav}</nav>
<main>
{body}
</main>
</div>
{after}
<script src="mock.js"></script>
</body>
</html>
'''
    pathlib.Path(file).write_text(html, encoding='utf-8')

def select(en, ar, options):
    rows = ''.join(f'<label><input type="radio" name="{en}" {"checked" if i == 0 else ""}>{t(e, a)}</label>' for i, (e, a) in enumerate([(en, ar)] + options))
    return f'<details class="select">{t(en, ar, "summary")}<fieldset><legend class="sr" data-ar="{ar}">{en}</legend>{rows}</fieldset></details>'
def search(en, ar):
    return f'<input type="search" placeholder="{en}" {label(en, ar)}>'
def views(items):
    return '<div class="views">' + ''.join(t(e, a, 'button', f'type="button" class="quiet" aria-pressed="{str(i == 0).lower()}"') for i, (e, a) in enumerate(items)) + '</div>'

DISC = [('Architecture', 'العمارة'), ('Structure', 'الإنشائي'), ('Mechanical', 'الميكانيكا'), ('Electrical', 'الكهرباء')]

# Drawing register
rows = [('MT-AR-L05-201', 'Level 5 floor plan', 'مسقط الطابق الخامس', 0, 'C02', ('Current', 'سارية', 'ok'), 'L05', 1, '12.12.26'),
        ('MT-ST-L05-110', 'Level 5 slab reinforcement', 'تسليح بلاطة الطابق الخامس', 1, 'C01', ('Current', 'سارية', 'ok'), 'L05', 0, '10.12.26'),
        ('MT-ME-B01-034', 'Basement chilled water layout', 'مخطط المياه المبرَّدة في القبو', 2, 'P03', ('Shared', 'مُشارَك', 'info'), 'B01', 2, '09.12.26'),
        ('MT-EL-L12-007', 'Level 12 small power', 'مقابس الطابق الثاني عشر', 3, 'P01', ('In progress', 'قيد الإعداد', ''), 'L12', 0, '08.12.26'),
        ('MT-AR-L00-012', 'Ground floor reflected ceiling', 'الأسقف المستعارة للطابق الأرضي', 0, 'C03', ('Current', 'سارية', 'ok'), 'L00', 0, '07.12.26'),
        ('MT-ST-ROF-301', 'Roof parapet details', 'تفاصيل دروة السطح', 1, 'P02', ('Shared', 'مُشارَك', 'info'), 'ROOF', 1, '02.12.26'),
        ('MT-AR-L05-202', 'Level 5 toilet core layout', 'مخطط نواة دورات المياه بالطابق الخامس', 0, 'C01', ('Current', 'سارية', 'ok'), 'L05', 0, '30.11.26'),
        ('MT-ME-L03-021', 'Level 3 drainage', 'الصرف الصحي للطابق الثالث', 2, 'C01', ('Current', 'سارية', 'ok'), 'L03', 0, '28.11.26')]
heads = [('Number', 'الرقم', ''), ('Title', 'العنوان', ''), ('Discipline', 'التخصص', ''), ('Rev', 'المراجعة', ''), ('Status', 'الحالة', ''), ('Location', 'الموقع', ''), ('Open RFIs', 'طلبات مفتوحة', 'n'), ('Updated', 'آخر تحديث', 'n')]
def thead(hs):
    return '<thead><tr>' + ''.join(t(e, a, 'th', f'scope="col" class="{c}"') for e, a, c in hs) + '</tr></thead>'
tr = ''.join(f'<tr><td class="ref"><a href="drawing.html">{b(n)}</a></td><td>{t(te, ta)}</td><td>{t(*DISC[d])}</td><td>{b(r)}</td><td>{t(s[0], s[1], "span", f"class=\"badge {s[2]}\"")}</td><td>{b(loc)}</td><td class="n">{q}</td><td class="n">{b(u)}</td></tr>\n' for n, te, ta, d, r, s, loc, q, u in rows)
cards = ''.join(f'<li><div class="row"><a href="drawing.html">{b(n)}</a><span class="badge {s[2]}">{b(r)} · {t(s[0], s[1])}</span></div>{t(te, ta, "div")}{t(*DISC[d], "div", "class=\"muted\"")}</li>\n' for n, te, ta, d, r, s, loc, q, u in rows)
filters = views([('All', 'الكل'), ('With us', 'لدينا'), ('Current for construction', 'السارية للتنفيذ')]) + search('Search number or title', 'ابحث بالرقم أو العنوان') + select('All disciplines', 'كل التخصصات', DISC) + select('All statuses', 'كل الحالات', [('Current', 'سارية'), ('Shared', 'مُشارَك')]) + select('All locations', 'كل المواقع', [('Level 5', 'الطابق الخامس')]) + t('Save view', 'حفظ العرض', 'button', 'type="button" class="quiet desktop"')
page('register.html', 'Drawing register', 'drawings', f'''<div class="head">{t('Drawings', 'المخططات', 'h1')}<div class="end">{t('Add drawing', 'إضافة مخطط', 'button', 'type="button" class="primary"')}</div></div>
<div class="filters">{filters}</div>
<div class="panel"><table>{thead(heads)}<tbody>
{tr}</tbody></table><ul class="cards">
{cards}</ul><div class="foot">{t('8 of 2,000 loaded', 'تم تحميل 8 من 2000', 'span', 'class="muted"')}{t('Load more', 'تحميل المزيد', 'button', 'type="button"')}</div></div>''')

# Submittal register
CON, CONS, CLI = ('Al Noor Contracting', 'النور للمقاولات'), ('Atlas Consultants', 'أطلس للاستشارات'), ('Harbour Developments', 'هاربر للتطوير')
def short(o):
    return t(o[0], o[1])
subs = [('SUB-MT-MS-0007', 'Method statement: facade access', 'أسلوب التنفيذ: الوصول إلى الواجهة', ('Method', 'أسلوب'), 'R0', CONS, '01.12.26', '15.12.26', ('7 days late', 'متأخر 7 أيام', 'bad'), '', 'us late'),
        ('SUB-MT-MAS-0031', 'Fire-rated door sets', 'أطقم الأبواب المقاومة للحريق', ('Material', 'مادة'), 'R1', CONS, '05.12.26', '19.12.26', ('3 days late', 'متأخر 3 أيام', 'bad'), '', 'us late'),
        ('SUB-MT-SHD-0014', 'Level 5 shop drawing: toilet core', 'مخطط تنفيذي: دورات المياه بالطابق الخامس', ('Shop drawing', 'مخطط تنفيذي'), 'R1', CONS, '19.12.26', '24.12.26', ('2 days left', 'بقي يومان', 'warn'), '', 'us week'),
        ('SUB-MT-SHD-0015', 'Lift shaft openings', 'فتحات بئر المصعد', ('Shop drawing', 'مخطط تنفيذي'), 'R0', CONS, '18.12.26', '27.12.26', ('5 days left', 'بقي 5 أيام', 'warn'), '', 'us week'),
        ('SUB-MT-MAS-0029', 'Porcelain floor tiles', 'بلاط البورسلان للأرضيات', ('Material', 'مادة'), 'R0', CLI, '16.12.26', '30.12.26', ('8 days left', 'بقي 8 أيام', ''), 'B', ''),
        ('SUB-MT-SHD-0011', 'Basement waterproofing details', 'تفاصيل العزل المائي للقبو', ('Shop drawing', 'مخطط تنفيذي'), 'R2', CON, '12.12.26', '—', ('Returned', 'معاد', 'info'), 'C', ''),
        ('SUB-MT-MAS-0024', 'Chilled water pipe insulation', 'عزل أنابيب المياه المبرَّدة', ('Material', 'مادة'), 'R0', CON, '02.12.26', '—', ('Closed', 'مغلق', 'ok'), 'A', '')]
sh = [('Number', 'الرقم', ''), ('Title', 'العنوان', ''), ('Kind', 'النوع', ''), ('Rev', 'المراجعة', ''), ('Held by', 'لدى', ''), ('Since', 'منذ', 'n'), ('Due', 'الاستحقاق', 'n'), ('Time', 'المدة', ''), ('Code', 'الرمز', '')]
def org(o):
    return t(o[0] + ' (demo)', o[1] + ' (تجريبي)')
tr = ''.join(f'''<tr data-ref="{n}" data-groups="{g}" {"data-late" if "late" in g else ""} aria-selected="{str(n == 'SUB-MT-SHD-0014').lower()}"><td class="ref"><a href="review.html" data-field="ref">{b(n)}</a></td><td>{t(te, ta, "span", "data-field=\"title\"")}</td><td>{t(*k)}</td><td>{b(r)}</td><td><span data-field="held">{short(h)}</span></td><td class="n"><span data-field="since">{b(s)}</span></td><td class="n"><span data-field="due">{b(d)}</span></td><td>{t(l[0], l[1], "span", f"class=\"badge {l[2]}\"")}</td><td>{b(c or "—")}</td></tr>\n''' for n, te, ta, k, r, h, s, d, l, c, g in subs)
cards = ''.join(f'<li data-groups="{g}" {"data-late" if "late" in g else ""}><div class="row"><a href="review.html">{b(n)}</a>{t(l[0], l[1], "span", f"class=\"badge {l[2]}\"")}</div>{t(te, ta, "div")}<div class="muted">{short(h)} · {b(s)}</div></li>\n' for n, te, ta, k, r, h, s, d, l, c, g in subs)
counts = ''.join(f'<button type="button" data-filter="{f}" aria-pressed="false" class="{f}"><strong>{n}</strong>{t(e, a)}</button>' for f, n, e, a in [('us', 4, 'With us', 'لدينا'), ('week', 2, 'Due this week', 'تستحق هذا الأسبوع'), ('late', 2, 'Overdue', 'متأخرة')])
preview = f'''<aside class="panel preview" {label('Selected submittal', 'المادة المحددة')}>{sheet('Preview of the selected sheet')}
<h2 data-preview="title" data-ar="مخطط تنفيذي: دورات المياه بالطابق الخامس">Level 5 shop drawing: toilet core</h2><div class="muted"><bdi data-preview="ref">SUB-MT-SHD-0014</bdi></div>
<dl>{t('Held by', 'لدى', 'dt')}<dd data-preview="held" data-ar="أطلس للاستشارات">Atlas Consultants</dd>{t('Since', 'منذ', 'dt')}<dd class="num"><bdi data-preview="since">19.12.26</bdi></dd>{t('Due', 'الاستحقاق', 'dt')}<dd class="num"><bdi data-preview="due">24.12.26</bdi></dd></dl>
{t('Open and review', 'فتح للمراجعة', 'button', 'type="button" class="primary"')}</aside>'''
filters = search('Search number or title', 'ابحث بالرقم أو العنوان') + select('All kinds', 'كل الأنواع', [('Shop drawing', 'مخطط تنفيذي'), ('Material', 'مادة')]) + select('All disciplines', 'كل التخصصات', DISC) + select('All holders', 'كل الجهات', [('Atlas Consultants (demo)', 'أطلس للاستشارات (تجريبي)')])
page('submittals.html', 'Submittal register', 'submittals', f'''<div class="head">{t('Submittals', 'المواد المقدَّمة', 'h1')}</div>
<div class="counts">{counts}</div>
<div class="filters">{filters}</div>
<div class="register with-preview"><div class="panel"><table>{thead(sh)}<tbody>
{tr}</tbody></table><ul class="cards">
{cards}</ul></div>{preview}</div>''')

# Reviewer's screen, with the stamp dialog and the state after it
def tool(n, en, ar, pressed=None, cls=''):
    p = '' if pressed is None else f' aria-pressed="{str(pressed).lower()}"'
    return f'<button type="button" class="{cls}" title="{en}" {label(en, ar)}{p}>{icon(n)}</button>'
def toolbar():
    return f'''<div class="toolbar" role="toolbar" {label('Drawing tools', 'أدوات المخطط')}>
<div class="group desktop">{tool('select', 'Select', 'تحديد', False)}{tool('cloud', 'Revision cloud', 'سحابة مراجعة', True)}{tool('arrow', 'Arrow', 'سهم', False)}{tool('text', 'Text', 'نص', False)}{tool('pen', 'Pen', 'قلم', False)}<button type="button" title="My layer colour" {label('My layer colour: blue', 'لون طبقتي: أزرق')}><span class="swatch"></span></button></div>
<div class="group">{tool('compare', 'Compare with R0', 'مقارنة مع R0', False)}</div>
<div class="group">{tool('minus', 'Zoom out', 'تصغير')}<span class="value"><bdi>100%</bdi></span>{tool('plus', 'Zoom in', 'تكبير')}{tool('fit', 'Fit page', 'ملاءمة الصفحة')}</div>
<div class="group">{tool('prev', 'Previous page', 'الصفحة السابقة')}<span class="value"><bdi>1 / 3</bdi></span>{tool('next', 'Next page', 'الصفحة التالية')}</div>
</div>'''
def step(cls, name_en, name_ar, org_pair, detail_en, detail_ar, extra=''):
    return f'<li class="{cls}" {extra}>{t(name_en, name_ar, "strong")}<small>{org(org_pair)}</small><small>{t(detail_en, detail_ar)}</small></li>'
def strip(done):
    meter = '<span class="meter" aria-hidden="true"><i></i></span>'
    steps = step('done', 'Contractor check', 'تدقيق المقاول', CON, 'Forwarded 19.12.26 · 2 of 3 days', 'أُحيل 19.12.26 · يومان من 3')
    if done:
        steps += step('done', 'Consultant review', 'مراجعة الاستشاري', CONS, 'Code B · 22.12.26 · 3 of 14 days', 'الرمز B · 22.12.26 · 3 أيام من 14')
        steps += step('', 'Client', 'المالك', CLI, 'With them · 0 of 7 days', 'لديهم · 0 من 7 أيام', 'aria-current="step"')
        line_en, line_ar = 'Step 3 of 3 · with the client · 0 of 7 days', 'الخطوة 3 من 3 · لدى المالك · 0 من 7 أيام'
    else:
        steps += f'<li aria-current="step">{t("Consultant review: you are here", "مراجعة الاستشاري: أنتم هنا", "strong")}<small>{org(CONS)}</small><small>{meter}{t("3 of 14 days · due 24.12.26", "3 أيام من 14 · الاستحقاق 24.12.26")}</small></li>'
        steps += step('', 'Client', 'المالك', CLI, 'Waiting · 7 days allowed', 'بالانتظار · المهلة 7 أيام')
        line_en, line_ar = 'Step 2 of 3 · with you · 3 of 14 days', 'الخطوة 2 من 3 · لديكم · 3 أيام من 14'
    return f'<details class="strip" open data-state="{"stamped" if done else "review stamp"}">{t(line_en, line_ar, "summary")}<ol class="steps">{steps}</ol></details>'
def comment(n, who_en, who_ar, en, ar):
    return f'<li class="comment{" active" if n == 1 else ""}" data-pin="{n}"><button type="button" class="pin" {label(f"Show comment {n} on the sheet", f"إظهار الملاحظة {n} على المخطط")}>{n}</button><div>{t(who_en, who_ar, "div", "class=\"muted\"")}{t(en, ar, "div")}{t("Needs action", "تتطلب إجراءً", "span", "class=\"badge warn\"")}</div></li>'
def code(letter, en, ar, checked=''):
    return f'<label><input type="radio" name="code" {checked}><span><strong>{b(letter)}</strong> {t(en, ar, "span", "class=\"long\"")}</span></label>'
codes = code('A', 'Approved', 'معتمد') + code('B', 'Approved with comments', 'معتمد مع ملاحظات', 'checked') + code('C', 'Revise and resubmit', 'يُعدَّل ويُعاد تقديمه') + code('D', 'Rejected', 'مرفوض')
pins = ('Comment 1: door D05 swings into the wheelchair turning space', 'Comment 2: floor level at the wet area threshold')
layer_rows = ''.join(f'<label><input type="checkbox" checked><span class="dot {c}"></span>{t(e, a)}</label>' for c, e, a in [('', 'My comments (not shared yet)', 'ملاحظاتي (لم تُشارَك بعد)'), ('two', 'Al Noor Contracting, sealed', 'النور للمقاولات، مختومة')])
tabs = ''.join(t(e, a, 'button', f'type="button" role="tab" aria-selected="{str(i == 0).lower()}"') for i, (e, a) in enumerate([('Comments 2', 'الملاحظات 2'), ('Previous', 'السابقة'), ('Files', 'الملفات'), ('History', 'السجل')]))
body = f'''<div class="head">{t('Level 5 shop drawing: toilet core', 'مخطط تنفيذي: دورات المياه بالطابق الخامس', 'h1')}<span class="badge">{b('SUB-MT-SHD-0014 · R1')}</span>{t('2 days left', 'بقي يومان', 'span', 'class="badge warn" data-state="review stamp"')}{t('Code B, with the client', 'الرمز B، لدى المالك', 'span', 'class="badge ok" data-state="stamped"')}</div>
{strip(False)}{strip(True)}
<div class="review">
<section class="viewer" {label('Drawing', 'المخطط')}>{toolbar()}
<div data-state="review stamp" style="display:contents">{sheet('Shop drawing SHD-AR-014 revision R1 with 2 comments', markup=True, pins=pins)}</div>
<div data-state="stamped" style="display:contents">{sheet('Stamped shop drawing SHD-AR-014 revision R1, code B', markup=True, stamped=True, pins=pins)}</div>
<details class="layers">{t('Layers', 'الطبقات', 'summary')}{layer_rows}</details></section>
<section class="panel side" {label('Review', 'المراجعة')}>
<div class="tabs" role="tablist">{tabs}</div>
<ol class="list">{comment(1, 'You · page 1 · door D05', 'أنتم · صفحة 1 · الباب D05', 'Riser access door D05 swings into the wheelchair turning space. Use a sliding panel, or move it to the lobby side.', 'باب منور الخدمات D05 يُفتح داخل فراغ دوران الكرسي المتحرك. يُرجى استخدام لوح منزلق أو نقله إلى جهة الردهة.')}{comment(2, 'You · page 1 · door D03', 'أنتم · صفحة 1 · الباب D03', 'Show the floor level and the threshold detail at this door.', 'يُرجى بيان منسوب الأرضية وتفصيلة العتبة عند هذا الباب.')}</ol>
<div class="decide" data-state="review stamp">
{t('Saved. Only your company sees your comments until you decide.', 'تم الحفظ. لا يرى ملاحظاتكم غير شركتكم حتى القرار.', 'div', 'class="saved muted" role="status"')}
<fieldset class="codes">{t('Review code', 'رمز المراجعة', 'legend')}{codes}</fieldset>
{t('B creates 2 actions for the contractor.', 'الرمز B ينشئ إجراءين على المقاول.', 'div', 'class="hint muted"')}
{t('Stamp and decide', 'ختم واعتماد القرار', 'button', 'type="button" class="primary"')}
</div>
<div class="done-box" data-state="stamped">{t('Decided B, approved with comments. 22.12.26, 09:14.', 'القرار: B، معتمد مع ملاحظات. 22.12.26، 09:14.', 'p')}{t('The stamped file is on the record. 2 actions are with the contractor.', 'الملف المختوم محفوظ في السجل. إجراءان لدى المقاول.', 'p', 'class="muted"')}{t('Next submittal to review', 'المادة التالية للمراجعة', 'button', 'type="button" class="primary"')}</div>
</section>
</div>
<div class="toast" role="status" data-state="stamped">{t('Sent to the client. Transmittal', 'أُرسل إلى المالك. خطاب الإرسال', 'span')} {b('TMT-MT-0031')}</div>'''
dialog = f'''<div class="scrim" data-state="stamp"><div class="dialog" role="dialog" aria-modal="true" aria-labelledby="stamp-title">
{t('Check the stamp, then decide', 'تحققوا من الختم ثم اعتمدوا القرار', 'h2', 'id="stamp-title"')}
{t('This is the file as it will be issued. Nobody else sees it until you confirm.', 'هذا هو الملف كما سيصدر. لا يراه غيركم قبل التأكيد.', 'p', 'class="muted"')}
{sheet('Sheet with the review stamp: code B, Atlas Consultants', stamped=True)}
<div class="row">{t('The stamp stays valid for 30 minutes.', 'يبقى الختم صالحًا مدة 30 دقيقة.', 'p', 'class="muted"')}{t('Back to review', 'العودة إلى المراجعة', 'button', 'type="button"')}{t('Confirm decision B', 'تأكيد القرار B', 'button', 'type="button" class="primary"')}</div>
</div></div>'''
page('review.html', 'Reviewer screen', 'submittals', body, rail=True, cls='review-page', after=dialog)

# One drawing, superseded revision
revs = [('C02', 'Current', 'سارية', 'ok', '12.12.26', 'Issued for construction', 'صادر للتنفيذ', False), ('C01', 'Superseded', 'ملغاة', 'bad', '30.11.26', 'Issued for construction', 'صادر للتنفيذ', True),
        ('P02', 'Superseded', 'ملغاة', '', '18.11.26', 'Shared for coordination', 'مُشارَك للتنسيق', False), ('P01', 'Superseded', 'ملغاة', '', '02.11.26', 'Shared for comment', 'مُشارَك لإبداء الرأي', False)]
items = ''.join(f'<li{" aria-current=\"true\"" if cur else ""}><div class="row"><a href="#">{b(r)}</a>{t(e, a, "span", f"class=\"badge {c}\"")}</div>{t(re, ra, "div")}<div class="muted">{org(CON)} · {b(d)}</div></li>' for r, e, a, c, d, re, ra, cur in revs)
tabs = ''.join(t(e, a, 'button', f'type="button" role="tab" aria-selected="{str(i == 0).lower()}"') for i, (e, a) in enumerate([('Revisions', 'المراجعات'), ('Details', 'التفاصيل'), ('Linked', 'المرتبطة')]))
page('drawing.html', 'One drawing', 'drawings', f'''<div class="head">{t('Level 5 toilet core layout', 'مخطط نواة دورات المياه بالطابق الخامس', 'h1')}<span class="badge">{b('MT-AR-L05-202 · C01')}</span>{t('Not current', 'غير سارية', 'span', 'class="badge bad"')}<div class="end">{t('Download watermarked copy', 'تنزيل نسخة بعلامة مائية', 'button', 'type="button"')}</div></div>
<div class="strip-warn" role="alert">{t('Superseded by C02 on 12.12.26. Do not build from this.', 'حلّت محلها المراجعة C02 في 12.12.26. لا تنفّذوا من هذه النسخة.')}{t('Open C02', 'فتح C02', 'button', 'type="button"')}</div>
<div class="one"><section class="viewer" {label('Drawing', 'المخطط')}>{sheet('Superseded revision C01 of the toilet core layout', block=('MT-AR-L05-202', 'LEVEL 5 TOILET CORE', 'Layout plan', [('C01', '30.11.26', 'For construction'), ('P02', '18.11.26', 'For coordination')]), watermark=True, status='SUPERSEDED')}</section>
<section class="panel side" {label('Revisions', 'المراجعات')}><div class="tabs" role="tablist">{tabs}</div><ol class="revs">{items}</ol></section></div>''', rail=True)
