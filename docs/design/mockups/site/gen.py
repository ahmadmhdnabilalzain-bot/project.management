"""Writes the site mock-up pages: daily report, its client view, inspection request and NCR."""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / 'shared'))

import data
from ui import b, fmt, fmt_ar, label, t, when, write_page

NAV = [('work', 'My work', 'مهامي', '#'), ('report', 'Daily reports', 'التقارير اليومية', 'report.html'),
       ('inspect', 'Inspections', 'طلبات الفحص', 'inspection.html'), ('ncr', 'NCRs', 'تقارير عدم المطابقة', 'ncr.html'),
       ('drawings', 'Drawings', 'المخططات', '../document-control/register.html')]

def page(file, title, current, body):
    write_page(file, title, NAV, current, body, styles=('site.css',), cls='site')

def badge(en, ar, tone='', state=''):
    attrs = f'class="badge {tone}"' + (f' data-state="{state}"' if state else '')
    return t(en, ar, 'span', attrs)

def card(en, ar, body, aside='', attrs=''):
    return f'<section class="panel card" {attrs}><header>{t(en, ar, "h2")}{aside}</header>{body}</section>'

def head(en, ar, ref, chips):
    return f'<div class="head">{t(en, ar, "h1")}<span class="badge">{b(ref)}</span>{chips}</div>'

def facts(rows):
    return '<dl class="facts">' + ''.join(f'{t(e, a, "dt")}<dd>{v}</dd>' for e, a, v in rows) + '</dl>'

def steps(items):
    """(css class, title en, ar, detail en, ar). `current` marks where the record is now."""
    out = ''
    for cls, en, ar, den, dar in items:
        current = ' aria-current="step"' if cls == 'current' else ''
        out += f'<li class="{cls}"{current}>{t(en, ar, "strong")}{t(den, dar, "small")}</li>'
    return f'<ol class="steps">{out}</ol>'

def bar(*children):
    """The one decision of the screen: fixed at the bottom on a phone, in the side column otherwise."""
    return '<div class="panel actionbar">' + ''.join(children) + '</div>'

VIEWS = ['', 'translate(-14 -6) scale(1.35)', 'rotate(-7 40 30) translate(-6 -4) scale(1.2)', 'skewX(-10) scale(1.15)']

def thumb(scene, en, ar, view=0, taken='10:24'):
    """A drawn stand-in for a site photo, with the capture stamp the design requires."""
    rebar = ''.join(f'<path d="M{x} -10v80" class="rebar"/>' for x in range(2, 90, 12)) + ''.join(f'<path d="M-10 {y}h100" class="rebar"/>' for y in range(8, 70, 12))
    scenes = {
        'rebar': rebar,
        'blocks': ''.join(f'<rect x="{x + (10 if row % 2 else 0)}" y="{row * 12}" width="19" height="11" class="block"/>' for row in range(-1, 6) for x in range(-20, 90, 20)),
        'pipes': '<path d="M-10 18h100M-10 40h100" class="pipe"/>' + ''.join(f'<path d="M{x} -10v54" class="rebar"/>' for x in (16, 46, 70)),
        'column': '<rect x="24" y="-10" width="34" height="62" class="block"/><path d="M-10 52h100v20h-100z" class="slab"/>' + ''.join(f'<circle cx="{x}" cy="{y}" r="{r}" class="void"/>' for x, y, r in ((29, 46, 4), (36, 49, 3), (43, 44, 2.500), (50, 48, 4), (33, 39, 2), (54, 41, 2.500))),
        'bars': '<rect x="-10" y="-10" width="100" height="80" class="block"/><path d="M8 58L20 30 58 22 74 50 60 70z" class="void"/><path d="M26 18v48M40 18v48M54 18v48M16 46h54" class="rebar"/>',
    }
    stamp = t(f'On site · {taken}', f'داخل الموقع · {taken}', 'figcaption')
    return f'<figure><svg viewBox="0 0 80 60" role="img" {label(en, ar)}><rect width="80" height="60" class="ground"/><g transform="{VIEWS[view]}">{scenes[scene]}</g></svg>{stamp}</figure>'

# ---------- daily report ----------
def company_name(key):
    return t(*data.COMPANIES[key])

def manpower_rows(editable):
    out = ''
    for key, (en, ar) in data.COMPANIES.items():
        out += f'<tbody data-company="{key}"><tr class="group-row"><th scope="rowgroup">{t(en, ar)}</th><td class="n" data-subtotal="{key}">{data.people(key)}</td></tr>'
        for company, trade_en, trade_ar, count in data.MANPOWER:
            if company != key:
                continue
            value = f'<input type="number" inputmode="numeric" min="0" value="{count}" data-count="{company}" {label(trade_en, trade_ar)}>' if editable else f'<span data-count="{company}">{count}</span>'
            out += f'<tr><td>{t(trade_en, trade_ar)}</td><td class="n">{value}</td></tr>'
        out += '</tbody>'
    return out

def manpower_table(editable):
    total = f'<tfoot><tr>{t("Total on site", "الإجمالي في الموقع", "th", "scope=\"row\"")}<td class="n" data-total>{data.total_people()}</td></tr></tfoot>'
    return f'<table class="counts-table">{manpower_rows(editable)}{total}</table>'

def equipment_table():
    rows = ''.join(f'<tr><td>{t(en, ar)}</td><td class="n">{working}</td><td class="n">{hours}</td><td class="n">{idle}</td></tr>' for en, ar, working, hours, idle in data.EQUIPMENT)
    heading = ''.join(t(e, a, 'th', f'scope="col" class="{c}"') for e, a, c in [('Equipment', 'المعدات', ''), ('Working', 'عاملة', 'n'), ('Hours', 'ساعات', 'n'), ('Idle', 'متوقفة', 'n')])
    return f'<table><thead><tr>{heading}</tr></thead><tbody>{rows}</tbody></table>'

def work_list(with_add):
    out = ''
    for scene, (location, en, ar, photos) in zip(('rebar', 'blocks', 'pipes'), data.WORK):
        shots = ''.join(thumb(scene, en, ar, i, f'{9 + i:02d}:{14 + 17 * i}') for i in range(photos))
        add = t('Add photo', 'إضافة صورة', 'button', 'type="button" class="add"') if with_add else ''
        out += f'<li><div class="line"><span class="badge">{b(location)}</span>{t(en, ar, "strong")}</div><div class="photos">{shots}{add}</div></li>'
    return f'<ul class="work">{out}</ul>'

WEATHER = data.WEATHER
weather_facts = facts([
    ('Temperature', 'درجة الحرارة', t(f"{WEATHER['min']} to {WEATHER['max']} °C", f"من {WEATHER['min']} إلى {WEATHER['max']} درجة مئوية")),
    ('Humidity', 'الرطوبة', t(f"up to {WEATHER['humidity']}%", f"حتى {WEATHER['humidity']}%")),
    ('Wind', 'الرياح', t(f"up to {WEATHER['wind']} km/h", f"حتى {WEATHER['wind']} كم/س")),
])
report_ref = f'DSR-MT-{data.TODAY:%Y%m%d}-ALNOOR'
report_title = ('Daily report', 'التقرير اليومي')
visitor_total = sum(v[-1] for v in data.VISITORS)

def previous_reports():
    states = {'locked': ('Locked', 'مقفل', ''), 'countersigned': ('Countersigned', 'موقَّع من الطرف الآخر', 'ok'), 'submitted': ('Submitted', 'مُرسَل', 'info')}
    return '<ul class="plain">' + ''.join(f'<li>{when(day)}<span class="muted">{t(f"{n} on site", f"{n} في الموقع")} {badge(*states[state])}</span></li>' for day, n, state in data.PREVIOUS) + '</ul>'

def visitor_list():
    return '<ul class="plain">' + ''.join(f'<li>{t(oen, oar, "strong")}<span class="muted">{t(pen, par)} · {n}</span></li>' for oen, oar, pen, par, n in data.VISITORS) + '</ul>'

queue = ''.join(f'<li>{t(en, ar)}{badge("Waiting to upload", "بانتظار الرفع", "warn")}</li>' for en, ar in data.OFFLINE_QUEUE)
offline_notice = f'''<div class="notice warn" role="status" data-state="offline">{t("No signal. Your changes are kept on this phone and upload when it returns. Clearing the browser data deletes them.", "لا توجد شبكة. تُحفظ تغييراتكم على هذا الهاتف وتُرفع عند عودتها. مسح بيانات المتصفح يحذفها.", "p")}<ul class="queue">{queue}</ul></div>'''
chips = badge('Draft', 'مسودة', '', 'default offline') + badge('Offline', 'غير متصل', 'warn', 'offline')
site_status = f'''<fieldset class="segmented"><legend class="sr" data-ar="حالة الموقع">Site status</legend>
{''.join(f'<label><input type="radio" name="status" {"checked" if i == 0 else ""}>{t(e, a)}</label>' for i, (e, a) in enumerate([('Working', 'يعمل'), ('Partly', 'جزئيًا'), ('Stopped', 'متوقف')]))}</fieldset>'''

report_body = f'''{head(*report_title, report_ref, chips)}
<p class="sub">{when(data.TODAY)} · {company_name(data.MAIN)}</p>
{offline_notice}
<div class="columns">
<div class="main-col">
{card('Site today', 'الموقع اليوم', site_status)}
{card('Weather', 'الطقس', weather_facts + t('From the weather service. Changing it needs a reason.', 'من خدمة الطقس. تغييره يتطلب ذكر السبب.', 'p', 'class="muted"'), t('Change', 'تغيير', 'button', 'type="button" class="quiet"'))}
{card('Labour by company and trade', 'العمالة حسب الشركة والمهنة', manpower_table(True), t('Copy from yesterday', 'نسخ من الأمس', 'button', 'type="button" class="quiet"'))}
{card('Work done and photos', 'الأعمال المنجزة والصور', work_list(True), t('Add work', 'إضافة عمل', 'button', 'type="button" class="quiet"'))}
{card('Equipment', 'المعدات', equipment_table())}
{card('Delays and hindrances', 'التأخيرات والمعوقات', f'<ul class="plain"><li>{t(*data.HINDRANCE)}</li></ul>', t('Add', 'إضافة', 'button', 'type="button" class="quiet"'))}
{card('Visitors', 'الزوار', visitor_list(), t('Add', 'إضافة', 'button', 'type="button" class="quiet"'))}
</div>
<aside class="side-col">
{bar(
    t(f'{data.total_people()} on site · {len(data.WORK)} work items · due {data.SUBMIT_DUE}', f'{data.total_people()} في الموقع · {len(data.WORK)} أعمال · الموعد {data.SUBMIT_DUE}', 'p', 'class="muted"'),
    t('Submit report', 'إرسال التقرير', 'button', 'type="button" class="primary" data-state="default"'),
    t('Submit needs a connection', 'الإرسال يتطلب اتصالًا', 'button', 'type="button" class="primary" disabled data-state="offline"'),
)}
{card('Earlier reports', 'التقارير السابقة', previous_reports())}
</aside>
</div>'''
page('report.html', 'Daily report', 'report', report_body)

# ---------- the same report as the client and the consultant see it ----------
client_body = f'''{head(*report_title, report_ref, badge('Submitted', 'مُرسَل', 'info'))}
<p class="sub">{when(data.TODAY)} · {company_name(data.MAIN)}</p>
<div class="stats">
<div class="panel"><strong>{data.total_people()}</strong>{t('People on site', 'الأشخاص في الموقع')}</div>
<div class="panel"><strong>{len(data.COMPANIES)}</strong>{t('Companies', 'الشركات')}</div>
<div class="panel"><strong>{sum(e[2] for e in data.EQUIPMENT)}</strong>{t('Machines working', 'المعدات العاملة')}</div>
<div class="panel"><strong>{visitor_total}</strong>{t('Visitors', 'الزوار')}</div>
</div>
<div class="columns">
<div class="main-col">
{card('Work done and photos', 'الأعمال المنجزة والصور', work_list(False))}
{card('Delays and hindrances', 'التأخيرات والمعوقات', f'<ul class="plain"><li>{t(*data.HINDRANCE)}</li></ul>')}
{card('Weather', 'الطقس', weather_facts)}
</div>
<aside class="side-col">
{card('Labour by company and trade', 'العمالة حسب الشركة والمهنة', manpower_table(False) + t('Counts only. Names and documents stay with the employer.', 'أعداد فقط. الأسماء والوثائق تبقى لدى جهة العمل.', 'p', 'class="muted"'))}
{card('Equipment', 'المعدات', equipment_table())}
</aside>
</div>'''
page('report-client.html', 'Daily report, client view', 'report', client_body)

# ---------- work inspection request ----------
ANSWERS = [('yes', 'Yes', 'نعم'), ('no', 'No', 'لا'), ('na', 'N/A', 'لا ينطبق')]

def checklist(role):
    out = ''
    for i, (en, ar, answer, note_en, note_ar) in enumerate(data.CHECKLIST):
        options = ''.join(f'<label><input type="radio" name="{role}-{i}" {"checked" if key == answer else ""}>{t(e, a)}</label>' for key, e, a in ANSWERS)
        note = t(note_en, note_ar, 'p', 'class="muted"') if note_en else ''
        if role == 'inspector':
            said = next((e, a) for key, e, a in ANSWERS if key == answer)
            note = t(f'Contractor: {said[0]}', f'المقاول: {said[1]}', 'p', 'class="muted"') + note
        out += f'<li><fieldset><legend>{t(en, ar)}</legend><div class="segmented">{options}</div></fieldset>{note}</li>'
    return f'<ol class="checklist">{out}</ol>'

answered = len(data.CHECKLIST)
slot_en, slot_ar = f'{fmt(data.WIR_SLOT)}, {data.WIR_SLOT:%H:%M}', f'{fmt_ar(data.WIR_SLOT)}، {data.WIR_SLOT:%H:%M}'
notice = data.working_hours(data.WIR_SUBMITTED, data.WIR_SLOT)
hold = f'''<div class="notice hold">{t('Hold point', 'نقطة إيقاف', 'strong')}{t('Do not pour concrete until the consultant releases this point.', 'لا تصبّوا الخرسانة قبل أن يحرّر الاستشاري هذه النقطة.')}</div>'''
booking = facts([
    ('Where', 'الموقع', t('Level 6 slab, grids A to C', 'بلاطة الطابق السادس، المحاور A إلى C')),
    ('Drawing', 'المخطط', t('MT-ST-L06-110 · C01, current', 'MT-ST-L06-110 · C01، سارية')),
    ('Inspection plan', 'خطة الفحص', t('Slab reinforcement before pour', 'تسليح البلاطة قبل الصب')),
    ('Slot', 'الموعد', t(slot_en, slot_ar)),
    ('Notice', 'مهلة الإشعار', t(f'{notice:.0f} working hours, {data.WIR_NOTICE_HOURS} required', f'{notice:.0f} ساعة عمل، والمطلوب {data.WIR_NOTICE_HOURS}')),
])
photos = f'<div class="photos">{thumb("rebar", "Reinforcement at grid B", "التسليح عند المحور B", 1, "07:21")}{thumb("rebar", "Cover spacers", "كراسي الغطاء الخرساني", 2, "07:26")}</div>'
inspection_steps = steps([
    ('current', 'Request', 'الطلب', 'Al Noor · draft', 'النور · مسودة'),
    ('', 'Booked', 'الحجز', 'Atlas accepts the slot', 'أطلس تقبل الموعد'),
    ('', 'Result', 'النتيجة', 'Atlas, on site', 'أطلس، في الموقع'),
])
result_steps = steps([
    ('done', 'Request', 'الطلب', f'Al Noor · {fmt(data.WIR_SUBMITTED)}', f'النور · {fmt_ar(data.WIR_SUBMITTED)}'),
    ('done', 'Booked', 'الحجز', slot_en, slot_ar),
    ('current', 'Result', 'النتيجة', 'Atlas, on site', 'أطلس، في الموقع'),
])
results = ''.join(f'<label><input type="radio" name="result" {"checked" if i == 0 else ""}>{t(e, a)}</label>' for i, (e, a) in enumerate([('Approved', 'معتمد'), ('Approved with comments', 'معتمد مع ملاحظات'), ('Rejected', 'مرفوض')]))

inspection_body = f'''<div data-state="default">
{head('Level 6 slab reinforcement', 'تسليح بلاطة الطابق السادس', data.WIR, badge('Draft', 'مسودة'))}
{inspection_steps}
<div class="columns"><div class="main-col">
{hold}
{card('Booking', 'الحجز', booking)}
{card('Your checklist', 'قائمة التحقق الخاصة بكم', checklist('requester'), t(f'{answered} of {answered} answered', f'تمت الإجابة عن {answered} من {answered}', 'span', 'class="muted"'))}
{card('Photos', 'الصور', photos + t('Concrete work needs at least one photo taken on site.', 'أعمال الخرسانة تتطلب صورة واحدة على الأقل من الموقع.', 'p', 'class="muted"'), t('Add photo', 'إضافة صورة', 'button', 'type="button" class="quiet"'))}
</div><aside class="side-col">
{bar(t(f'Slot {slot_en}', f'الموعد {slot_ar}', 'p', 'class="muted"'), t('Request inspection', 'طلب الفحص', 'button', 'type="button" class="primary"'))}
</aside></div></div>
<div data-state="result">
{head('Level 6 slab reinforcement', 'تسليح بلاطة الطابق السادس', data.WIR, badge('Scheduled', 'محجوز', 'info'))}
{result_steps}
<div class="columns"><div class="main-col">
{hold}
{card('Booking', 'الحجز', booking)}
{card('Your check on site', 'فحصكم في الموقع', checklist('inspector'), t(f'{answered} of {answered} answered', f'تمت الإجابة عن {answered} من {answered}', 'span', 'class="muted"'))}
{card('Photos from the contractor', 'صور المقاول', photos)}
</div><aside class="side-col">
{bar(f'<fieldset class="choices"><legend data-ar="النتيجة">Result</legend>{results}</fieldset>', t('Approving releases the hold point. You sign to confirm.', 'الاعتماد يحرّر نقطة الإيقاف. توقّعون للتأكيد.', 'p', 'class="muted"'), t('Sign and record result', 'التوقيع وتسجيل النتيجة', 'button', 'type="button" class="primary"'))}
</aside></div></div>'''
page('inspection.html', 'Inspection request', 'inspect', inspection_body)

# ---------- non-conformance report ----------
ack_due = data.add_working_days(data.NCR_ISSUED, data.NCR_ACK_WORKING_DAYS)
plan_due = data.add_working_days(data.NCR_ACKNOWLEDGED, data.NCR_PLAN_WORKING_DAYS)

def ncr_steps(stage):
    plan = ('current' if stage == 'default' else 'done', 'Cause and action', 'السبب والإجراء',
            f'Al Noor · due {fmt(plan_due)}' if stage == 'default' else f'Al Noor · sent {fmt(data.TODAY)}',
            f'النور · الاستحقاق {fmt_ar(plan_due)}' if stage == 'default' else f'النور · أُرسل {fmt_ar(data.TODAY)}')
    accept = ('current' if stage == 'review' else '', 'Accepted', 'القبول', 'Atlas', 'أطلس')
    return steps([
        ('done', 'Issued', 'الإصدار', f'Atlas · {fmt(data.NCR_ISSUED)}', f'أطلس · {fmt_ar(data.NCR_ISSUED)}'),
        ('done', 'Acknowledged', 'الإقرار', f'Al Noor · {fmt(data.NCR_ACKNOWLEDGED)}', f'النور · {fmt_ar(data.NCR_ACKNOWLEDGED)}'),
        plan, accept,
        ('', 'Fixed and re-inspected', 'المعالجة وإعادة الفحص', 'closes the report', 'يُغلق التقرير'),
    ])

finding = facts([
    ('Where', 'الموقع', t('Level 5, column C4', 'الطابق الخامس، العمود C4')),
    ('Found by', 'رصدها', t('Atlas Consultants', 'أطلس للاستشارات')),
    ('Responsible', 'الجهة المسؤولة', company_name(data.MAIN)),
    ('Delays work', 'يؤخر العمل', t('Yes, about 3 days', 'نعم، نحو 3 أيام')),
    ('Back-charge', 'الخصم على المسؤول', t('Not decided yet', 'لم يُقرَّر بعد')),
])
description = t('Honeycombing and exposed bars at the base of column C4 after the formwork was struck.', 'تعشيش في الخرسانة وظهور حديد التسليح أسفل العمود C4 بعد فك القوالب.', 'p')
finding_card = card('Finding', 'الملاحظة', description + f'<div class="photos">{thumb("column", "Column base", "قاعدة العمود")}{thumb("bars", "Exposed bars", "الحديد الظاهر", 0, "10:26")}</div>' + finding)
cause_en = 'Concrete placed in one lift and not vibrated enough at the base.'
cause_ar = 'صُبّت الخرسانة على دفعة واحدة ولم تُهزّ بما يكفي عند القاعدة.'
fix_en = 'Break out loose concrete, apply repair mortar from the approved submittal, cure for 7 days.'
fix_ar = 'إزالة الخرسانة المفككة، وتطبيق مونة الإصلاح المعتمدة، ومعالجتها 7 أيام.'
prevent_en = 'Place columns in layers of 500 mm. A supervisor signs the vibration record for each pour.'
prevent_ar = 'صب الأعمدة على طبقات بسمك 500 مم، ويوقّع المشرف سجل الهزّ لكل صبة.'

def area(en, ar, value_en, value_ar):
    return f'<label class="field">{t(en, ar)}<textarea rows="3" data-ar="{value_ar}">{value_en}</textarea></label>'

plan_form = (
    f'<label class="field">{t("Cause category", "تصنيف السبب")}<select>{t("Workmanship", "جودة التنفيذ", "option")}{t("Method", "أسلوب العمل", "option")}{t("Material", "المواد", "option")}</select></label>'
    + area('Root cause', 'السبب الجذري', cause_en, cause_ar)
    + area('Corrective action', 'الإجراء التصحيحي', fix_en, fix_ar)
    + area('Preventive action', 'الإجراء الوقائي', prevent_en, prevent_ar)
    + f'<label class="field">{t("Finish by", "الإنجاز قبل")}<input type="text" value="{fmt(data.CAPA_DUE)}" data-ar-value="{fmt_ar(data.CAPA_DUE)}"></label>'
)
plan_read = facts([
    ('Cause', 'السبب', t('Workmanship', 'جودة التنفيذ')),
    ('Root cause', 'السبب الجذري', t(cause_en, cause_ar)),
    ('Corrective action', 'الإجراء التصحيحي', t(fix_en, fix_ar)),
    ('Preventive action', 'الإجراء الوقائي', t(prevent_en, prevent_ar)),
    ('Finish by', 'الإنجاز قبل', when(data.CAPA_DUE)),
])
severity = badge('Major', 'جسيمة', 'bad')
ncr_body = f'''<div data-state="default">
{head('Column C4 honeycombing', 'تعشيش في العمود C4', data.NCR, severity + badge('Due today', 'تستحق اليوم', 'warn'))}
{ncr_steps('default')}
<div class="columns"><div class="main-col">
{finding_card}
{card('Your cause and action', 'السبب والإجراء من طرفكم', plan_form)}
</div><aside class="side-col">
{bar(t(f'Due {fmt(plan_due)}', f'الاستحقاق {fmt_ar(plan_due)}', 'p', 'class="muted"'), t('Send to the consultant', 'إرسال إلى الاستشاري', 'button', 'type="button" class="primary"'))}
</aside></div></div>
<div data-state="review">
{head('Column C4 honeycombing', 'تعشيش في العمود C4', data.NCR, severity + badge('Waiting for you', 'بانتظاركم', 'info'))}
{ncr_steps('review')}
<div class="columns"><div class="main-col">
{card('Proposed cause and action', 'السبب والإجراء المقترحان', plan_read)}
{finding_card}
</div><aside class="side-col">
{bar(f'<label class="field">{t("Reason, if you send it back", "السبب عند الإعادة")}<input type="text"></label>', t('Accept', 'قبول', 'button', 'type="button" class="primary"'), t('Send back', 'إعادة', 'button', 'type="button"'))}
</aside></div></div>'''
page('ncr.html', 'Non-conformance report', 'ncr', ncr_body)
