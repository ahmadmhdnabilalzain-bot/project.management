"""Writes the site mock-up pages: daily report, its client view, inspection request and NCR."""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / 'shared'))

import data
from ui import b, fmt, fmt_ar, icon, label, t, when, write_page

NAV = [('work', 'My work', 'مهامي', '#'), ('report', 'Daily reports', 'التقارير اليومية', 'report.html'),
       ('inspect', 'Inspections', 'طلبات الفحص', 'inspection.html'), ('ncr', 'NCRs', 'تقارير عدم المطابقة', 'ncr.html'),
       ('drawings', 'Drawings', 'المخططات', '../document-control/register.html')]

def page(file, title, current, body, after=''):
    write_page(file, title, NAV, current, body, styles=('site.css',), cls='site', after=after, menu=True)

def act(en, ar, icon_name, attrs=''):
    """A text button: the accent colour and an icon say that it does something."""
    return f'<button type="button" class="act" {attrs}>{icon(icon_name)}{t(en, ar)}</button>'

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

def thumb(scene, en, ar, view=0, taken='10:24', opens=False, flag=''):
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
    if flag == 'outside':
        stamp = t(f'Outside site area · {taken}', f'خارج حدود الموقع · {taken}', 'figcaption', 'class="flag"')
    elif flag == 'pending':
        stamp = (t(f'On site · {taken}', f'داخل الموقع · {taken}', 'figcaption', f'data-state="{EDITING} copied"') +
                 t(f'Waiting to upload · device time {taken}', f'بانتظار الرفع · وقت الجهاز {taken}', 'figcaption', 'class="flag" data-state="offline"'))
    drawing = f'<svg viewBox="0 0 80 60" role="img" {label(en, ar)}><rect width="80" height="60" class="ground"/><g transform="{VIEWS[view]}">{scenes[scene]}</g></svg>'
    if opens:
        drawing = f'<button type="button" class="open-photo" data-go="photo" {label(f"Open photo: {en}, {taken}", f"فتح الصورة: {ar}، {taken}")}>{drawing}</button>'
    return f'<figure>{drawing}{stamp}</figure>'

# ---------- daily report ----------
def company_name(key):
    return t(*data.COMPANIES[key])

def choices(name, legend_en, legend_ar, options, chosen):
    """One decision among a few, none preselected. `options` are (choice, english, arabic)."""
    radios = ''.join(f'<label><input type="radio" name="{name}" data-choice="{key}" {"checked" if key == chosen else ""}>{t(e, a)}</label>' for key, e, a in options)
    return f'<fieldset class="choices">{t(legend_en, legend_ar, "legend")}{radios}</fieldset>'

def reason(css, en, ar, value_en='', value_ar=''):
    return f'<label class="field {css}">{t(en, ar)}<textarea rows="3" required data-ar="{value_ar}">{value_en}</textarea></label>'

def trades(company):
    """(english, arabic, count today, count yesterday) of one company."""
    return [(en, ar, count, before) for (c, en, ar, count), before in zip(data.MANPOWER, data.YESTERDAY) if c == company]

def company_table(key, mode):
    """`mode` is read, edit or copied (yesterday's numbers, not yet confirmed)."""
    rows, subtotal = '', 0
    for en, ar, count, before in trades(key):
        value = before if mode == 'copied' else count
        subtotal += value
        attr = 'data-copied' if mode == 'copied' else 'data-count'
        name, extra = t(en, ar), ''
        if mode == 'read':
            cell = f'<span data-count="{key}">{value}</span>'
        else:
            cell = f'<input type="number" inputmode="numeric" min="0" value="{value}" {attr}="{key}" {label(en, ar)}>'
        if mode == 'edit' and (key, en) == data.PENDING_COUNT:
            name += t('waiting to upload', 'بانتظار الرفع', 'small', 'class="from" data-state="offline"')
        if mode == 'copied':
            name += t('from yesterday', 'من الأمس', 'small', 'class="from"')
            extra = f'<td class="confirm"><button type="button" class="icon-button" {label(f"Confirm {en}", f"تأكيد {ar}")}>{icon("check")}</button></td>'
        rows += f'<tr><td>{name}</td><td class="n">{cell}</td>{extra}</tr>'
    sub_attr = 'data-copied-subtotal' if mode == 'copied' else 'data-subtotal'
    span = ' colspan="2"' if mode == 'copied' else ''
    return f'<table class="counts-table" data-company="{key}"><tbody><tr class="group-row"><th scope="rowgroup">{t(*data.COMPANIES[key])}</th><td class="n"{span}><span {sub_attr}="{key}">{subtotal}</span></td></tr>{rows}</tbody></table>'

def manpower(mode):
    tables = ''.join(company_table(key, mode) for key in data.COMPANIES)
    total = sum(data.YESTERDAY) if mode == 'copied' else data.total_people()
    attr = 'data-copied-total' if mode == 'copied' else 'data-total'
    return f'<div class="companies {mode}">{tables}</div><p class="total">{t("Total on site", "الإجمالي في الموقع")}<strong {attr}>{total}</strong></p>'

def equipment_table(editable=False):
    rows = ''
    for en, ar, working, hours, idle in data.EQUIPMENT:
        cells = [(working, 'Working', 'عاملة'), (hours, 'Hours', 'ساعات'), (idle, 'Idle', 'متوقفة')]
        if editable:
            cells = ''.join(f'<td class="n"><input type="number" inputmode="numeric" min="0" value="{v}" {label(f"{en}: {h}", f"{ar}: {har}")}></td>' for v, h, har in cells)
            cells += f'<td class="confirm"><button type="button" class="icon-button" {label(f"Remove {en}", f"حذف {ar}")}>{icon("remove")}</button></td>'
        else:
            cells = ''.join(f'<td class="n">{v}</td>' for v, _, _ in cells)
        rows += f'<tr><td>{t(en, ar)}</td>{cells}</tr>'
    heading = ''.join(t(e, a, 'th', f'scope="col" class="{c}"') for e, a, c in [('Equipment', 'المعدات', ''), ('Working', 'عاملة', 'n'), ('Hours', 'ساعات', 'n'), ('Idle', 'متوقفة', 'n')])
    if editable:
        heading += '<td></td>'
    return f'<table class="equipment"><thead><tr>{heading}</tr></thead><tbody>{rows}</tbody></table>'

# States of the entry view in which the draft is being edited normally.
EDITING = 'default weather partly gate'
# (work line, photo) to the flag the server or the queue puts on it.
PHOTO_FLAGS = {(1, 1): 'outside'} | {photo: 'pending' for photo in data.PENDING_PHOTOS}

def measures(i, en, ar):
    qty, unit, unit_ar, pct = data.QUANTITIES[i]
    invalid = 'data-invalid-in="gate"' if i == 0 else ''
    out = (f'<div class="measures"><label>{t(f"Quantity ({unit})", f"الكمية ({unit_ar})")}<input type="number" inputmode="decimal" value="{qty}"></label>'
           f'<label>{t("Progress added (%)", "نسبة التقدم المضافة (%)")}<input type="number" inputmode="decimal" min="0" max="100" value="{pct}" {invalid}></label></div>')
    if i == 0:
        out += t(f'Not saved: hold point {data.WIR} is not released. The consultant must release it before progress is recorded.',
                 f'لم يُحفظ: لم تُحرَّر نقطة الإيقاف {data.WIR}. على الاستشاري تحريرها قبل تسجيل التقدم.', 'p', 'class="refusal" role="alert" data-state="gate"')
    return out

def work_list(entry):
    """The entry view can add photos; the read view can open them."""
    out = ''
    for line, (scene, (location, en, ar, times)) in enumerate(zip(('rebar', 'blocks', 'pipes'), data.WORK)):
        flags = [PHOTO_FLAGS.get((line, i), '') for i in range(len(times))]
        if not entry:  # The upload queue belongs to the phone that holds it.
            flags = ['' if flag == 'pending' else flag for flag in flags]
        shots = ''.join(thumb(scene, en, ar, i, taken, opens=not entry, flag=flags[i]) for i, taken in enumerate(times))
        add = f'<button type="button" class="add">{icon("plus")}{t("Add photo", "إضافة صورة")}</button>' if entry else ''
        out += f'<li><div class="line"><span class="badge">{b(location)}</span>{t(en, ar, "strong")}</div>{measures(line, en, ar) if entry else ""}<div class="photos {"" if entry else "large"}">{shots}{add}</div></li>'
    return f'<ul class="work">{out}</ul>'

WEATHER = data.WEATHER
weather_facts = facts([
    ('Temperature', 'درجة الحرارة', t(f"{WEATHER['min']} to {WEATHER['max']} °C", f"من {WEATHER['min']} إلى {WEATHER['max']} درجة مئوية")),
    ('Humidity', 'الرطوبة', t(f"up to {WEATHER['humidity']}%", f"حتى {WEATHER['humidity']}%")),
    ('Wind', 'الرياح', t(f"up to {WEATHER['wind']} km/h", f"حتى {WEATHER['wind']} كم/س")),
    ('Reason', 'السبب', t(*WEATHER['reason'])),
])
manual_flag = badge('Manual weather', 'طقس مُدخل يدويًا', 'warn')

def number(en, ar, value):
    return f'<label class="field">{t(en, ar)}<input type="number" inputmode="numeric" value="{value}"></label>'

conditions = ''.join(f'<label><input type="checkbox">{t(e, a)}</label>' for e, a in [('Rain', 'مطر'), ('Sandstorm', 'عاصفة رملية'), ('Fog', 'ضباب'), ('Thunderstorm', 'عاصفة رعدية')])
weather_form = (
    '<div class="grid2">' + number('Lowest °C', 'الصغرى (مئوية)', WEATHER['min']) + number('Highest °C', 'العظمى (مئوية)', WEATHER['max'])
    + number('Humidity up to %', 'الرطوبة حتى %', WEATHER['humidity']) + number('Wind up to km/h', 'الرياح حتى كم/س', WEATHER['wind']) + '</div>'
    + f'<fieldset class="checks"><legend data-ar="الأحوال">Conditions</legend>{conditions}</fieldset>'
    + reason('', 'Reason for manual entry (required)', 'سبب الإدخال اليدوي (مطلوب)', *WEATHER['reason'])
    + t('Save weather', 'حفظ الطقس', 'button', 'type="button" class="primary wide" data-go="default"')
)

report_ref = f'DSR-MT-{data.TODAY:%Y%m%d}-ALNOOR'
report_title = ('Daily report', 'التقرير اليومي')
visitor_total = sum(v[-1] for v in data.VISITORS)

def previous_reports():
    states = {'locked': ('Locked', 'مقفل', ''), 'countersigned': ('Countersigned', 'موقَّع', 'ok'), 'submitted': ('Submitted', 'مُرسَل', 'info')}
    rows = ''.join(f'<li>{when(day)}<span class="muted">{t(f"{n} on site", f"{n} في الموقع")} {badge(*states[state])}</span></li>' for day, n, state in data.PREVIOUS)
    return f'<ul class="plain">{rows}</ul>' + t('Sunday 20 Dec: site closed.', 'الأحد 20 ديسمبر: الموقع مغلق.', 'p', 'class="muted"')

def visitor_list():
    return '<ul class="plain">' + ''.join(f'<li>{t(oen, oar, "strong")}<span class="muted">{t(pen, par)} · {n}</span></li>' for oen, oar, pen, par, n in data.VISITORS) + '</ul>'

queue = ''.join(f'<li>{t(en, ar)}{badge("Waiting to upload", "بانتظار الرفع", "warn")}</li>' for en, ar in data.OFFLINE_QUEUE)
offline_notice = f'''<div class="notice warn" role="status" data-state="offline">{t("No signal. Your changes are kept on this phone and upload when it returns. Clearing the browser data deletes them.", "لا توجد شبكة. تُحفظ تغييراتكم على هذا الهاتف وتُرفع عند عودتها. مسح بيانات المتصفح يحذفها.", "p")}<ul class="queue">{queue}</ul></div>'''
chips = badge('Draft', 'مسودة', '', f'{EDITING} offline copied') + badge('Offline', 'غير متصل', 'warn', 'offline')

def site_status(state, chosen):
    options = [('working', 'Working', 'يعمل'), ('partial', 'Partly', 'جزئيًا'), ('stopped', 'Stopped', 'متوقف')]
    radios = ''.join(f'<label><input type="radio" name="status-{chosen}" {"checked" if key == chosen else ""} {"data-stop" if key != "working" else ""}>{t(e, a)}</label>' for key, e, a in options)
    why = data.STOP_REASON if chosen != 'working' else ('', '')
    return (f'<div class="site-status" data-state="{state}"><fieldset class="segmented"><legend class="sr" data-ar="حالة الموقع">Site status</legend>{radios}</fieldset>'
            + reason('stop-reason', 'Why work was limited or stopped (required)', 'سبب تقييد العمل أو توقفه (مطلوب)', *why) + '</div>')

copied = len(data.YESTERDAY)

def summary(total, state):
    return t(f'{total} on site · {len(data.WORK)} work items · due {data.SUBMIT_DUE}', f'{total} في الموقع · {len(data.WORK)} أعمال · الموعد {data.SUBMIT_DUE}', 'p', f'class="muted" data-state="{state}"')

copy_button = (act('Copy yesterday', 'نسخ أمس', 'copy', f'data-go="copied" data-state="{EDITING}"')
               + act('Copy needs a connection', 'النسخ يتطلب اتصالًا', 'copy', 'disabled data-state="offline"'))
labour = (
    card('Labour', 'العمالة', manpower('edit'), copy_button, f'data-state="{EDITING} offline"')
    + card('Labour', 'العمالة', manpower('copied'), act('Confirm all', 'تأكيد الكل', 'check', 'data-go="default"'), 'data-state="copied"')
)
add_work = act('Add work', 'إضافة عمل', 'plus')
report_body = f'''{head(*report_title, report_ref, chips)}
<p class="sub">{when(data.TODAY)} · {company_name(data.MAIN)}</p>
{offline_notice}
<div class="columns">
<div class="main-col">
{card('Site today', 'الموقع اليوم', site_status(f'default weather gate offline copied', 'working') + site_status('partly', 'partial'))}
{card('Weather', 'الطقس', manual_flag + weather_facts, act('Change', 'تغيير', 'pen', 'data-go="weather"'), 'data-state="default partly gate offline copied"')}
{card('Weather', 'الطقس', weather_form, '', 'data-state="weather"')}
{labour}
{card('Work done and photos', 'الأعمال المنجزة والصور', work_list(True), add_work)}
{card('Equipment', 'المعدات', equipment_table(True), act('Add', 'إضافة', 'plus'))}
{card('Delays and hindrances', 'التأخيرات والمعوقات', f'<ul class="plain"><li>{t(*data.HINDRANCE)}</li></ul>', act('Add', 'إضافة', 'plus'))}
{card('Visitors', 'الزوار', visitor_list(), act('Add', 'إضافة', 'plus'))}
</div>
<aside class="side-col">
{bar(
    summary(data.total_people(), f'{EDITING} offline'),
    summary(sum(data.YESTERDAY), 'copied'),
    t('Submit report', 'إرسال التقرير', 'button', 'type="button" class="primary" data-state="default partly"'),
    t('Save the weather first', 'احفظوا الطقس أولًا', 'button', 'type="button" class="primary" disabled data-state="weather"'),
    t('Fix the refused line first', 'صحّحوا البند المرفوض أولًا', 'button', 'type="button" class="primary" disabled data-state="gate"'),
    t('Submit needs a connection', 'الإرسال يتطلب اتصالًا', 'button', 'type="button" class="primary" disabled data-state="offline"'),
    t(f'Confirm {copied} copied numbers first', f'أكّدوا الأعداد المنسوخة ({copied}) أولًا', 'button', 'type="button" class="primary" disabled data-state="copied"'),
)}
{card('Earlier reports', 'التقارير السابقة', previous_reports())}
</aside>
</div>'''
page('report.html', 'Daily report', 'report', report_body)

# ---------- the same report as the client and the consultant see it ----------
def countersign(state, chosen):
    """Only the consultant's resident engineer gets this; the client reads the report without it."""
    why = ('The steel fixer count does not match the gate count. Please check.', 'عدد حدادي التسليح لا يطابق عدد البوابة. يرجى التحقق.') if chosen == 'back' else ('', '')
    return '<div data-state="' + state + '">' + bar(
        choices(f'sign-{state}', 'Your review', 'مراجعتكم', [('sign', 'Counter-sign', 'توقيع مقابل'), ('back', 'Return', 'إعادة')], chosen),
        t('Counter-signing records that the report is a fair record. It is not agreement to any claim.', 'التوقيع المقابل يثبت أن التقرير سجل صادق، ولا يعني الموافقة على أي مطالبة.', 'p', 'class="muted when-sign"'),
        reason('when-back', 'Reason for returning (required)', 'سبب الإعادة (مطلوب)', *why),
        t('Choose counter-sign or return', 'اختاروا التوقيع أو الإعادة', 'button', 'type="button" class="primary when-none" disabled'),
        t('Sign and counter-sign', 'التوقيع المقابل', 'button', 'type="button" class="primary when-sign"'),
        t('Sign and return to Al Noor', 'التوقيع والإعادة إلى النور', 'button', 'type="button" class="primary when-back"'),
    ) + '</div>'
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
{card('Weather', 'الطقس', manual_flag + weather_facts)}
</div>
<aside class="side-col">
{countersign('countersign', '')}
{countersign('countersign-sign', 'sign')}
{countersign('countersign-return', 'back')}
{card('Labour', 'العمالة', manpower('read') + t('Counts only. Names and documents stay with the employer.', 'أعداد فقط. الأسماء والوثائق تبقى لدى جهة العمل.', 'p', 'class="muted"'))}
{card('Equipment', 'المعدات', equipment_table())}
</aside>
</div>'''

location, work_en, work_ar, work_times = data.WORK[0]
big_photo = thumb('rebar', work_en, work_ar, 0, work_times[0])
photo_dialog = f'''<div class="scrim" data-state="photo"><div class="dialog photo" role="dialog" aria-modal="true" aria-labelledby="photo-title">
<header>{t(work_en, work_ar, "h2", 'id="photo-title"')}<button type="button" class="icon-button" data-go="default" {label("Close", "إغلاق")}>{icon("close")}</button></header>
{big_photo}
<p class="muted">{b(location)} · {company_name(data.MAIN)} · {when(data.TODAY)}</p>
<div class="row">{act("Previous", "السابقة", "prev", "disabled")}{t(f"1 of {len(work_times)}", f"1 من {len(work_times)}", "span", 'class="muted"')}<button type="button" class="act">{t("Next", "التالية")}{icon("next")}</button></div>
</div></div>'''
page('report-client.html', 'Daily report, client view', 'report', client_body, photo_dialog)

# ---------- work inspection request ----------
ANSWERS = [('yes', 'Yes', 'نعم'), ('no', 'No', 'لا'), ('na', 'N/A', 'لا ينطبق')]

def checklist(role, filled):
    out = ''
    for i, (en, ar, answer, note_en, note_ar) in enumerate(data.CHECKLIST):
        finding = role == 'inspector' and i == data.FINDING_ITEM
        chosen = data.FINDING_ANSWER if finding else answer
        options = ''.join(f'<label><input type="radio" name="{role}-{int(filled)}-{i}" {"checked" if filled and key == chosen else ""} {"data-na" if key == "na" else ""}>{t(e, a)}</label>' for key, e, a in ANSWERS)
        value = f' value="{note_en}" data-ar-value="{note_ar}"' if filled and note_en else ''
        row, reason_field = f'<div class="segmented">{options}</div>', f'<label class="field na-reason">{t("Why not applicable (required)", "سبب عدم الانطباق (مطلوب)")}<input type="text" required{value}></label>'
        if role == 'inspector':
            said = next((e, a) for key, e, a in ANSWERS if key == answer)
            line = (f'Contractor: {said[0]}' + (f'. {note_en}' if note_en else ''), f'المقاول: {said[1]}' + (f'. {note_ar}' if note_ar else ''))
            typed = data.FINDING_COMMENT if filled and finding else ('', '')
            row += (t(*line, 'span', 'class="muted said"')
                    + f'<details class="item-comment" {"open" if typed[0] else ""}><summary class="icon-button" {label(f"Comment on: {en}", f"ملاحظة على: {ar}")}>{icon("comment")}</summary>'
                    + f'<textarea rows="2" {label("Comment", "ملاحظة")} data-ar="{typed[1]}">{typed[0]}</textarea></details>')
        out += f'<li><fieldset><legend>{t(en, ar)}</legend><div class="answer-row">{row}</div></fieldset>{reason_field}</li>'
    return f'<ol class="checklist">{out}</ol>'

def progress(done):
    total = len(data.CHECKLIST)
    return t(f'{done} of {total} answered', f'تمت الإجابة عن {done} من {total}', 'span', 'class="muted"')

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
RESULTS = [('approve', 'Approved', 'معتمد'), ('comments', 'Approved with comments', 'معتمد مع ملاحظات'), ('reject', 'Rejected', 'مرفوض'),
           ('return', 'Return as incomplete', 'إعادة لعدم الاكتمال')]

def comment_actions(filled):
    text = data.FINDING_ACTION if filled else ('', '')
    due = (fmt(data.WIR_SLOT), fmt_ar(data.WIR_SLOT)) if filled else ('', '')
    owners = ''.join(t(e, a, 'option') for e, a in [('Al Noor, site engineer', 'النور، مهندس الموقع'), ('Al Noor, QA/QC manager', 'النور، مدير الجودة')])
    return (f'<div class="when-comment action-item">{reason("", "Action (required)", "الإجراء (مطلوب)", *text)}'
            f'<label class="field">{t("Who", "المسؤول")}<select>{owners}</select></label>'
            f'<label class="field">{t("Due", "الاستحقاق")}<input type="text" required value="{due[0]}" data-ar-value="{due[1]}"></label>'
            f'{act("Add another action", "إضافة إجراء آخر", "plus")}</div>')

def request_view(state, filled):
    send = (t('Request inspection', 'طلب الفحص', 'button', 'type="button" class="primary"') if filled else
            t('Answer the 6 checks first', 'أجيبوا عن البنود الستة أولًا', 'button', 'type="button" class="primary" disabled'))
    return f'''<div data-state="{state}">
{head('Level 6 slab reinforcement', 'تسليح بلاطة الطابق السادس', data.WIR, badge('Draft', 'مسودة'))}
{inspection_steps}
<div class="columns"><div class="main-col">
{hold}
{card('Booking', 'الحجز', booking)}
{card('Your checklist', 'قائمة التحقق الخاصة بكم', checklist('requester', filled), progress(len(data.CHECKLIST) if filled else 0))}
{card('Photos', 'الصور', photos + t('Concrete work needs at least one photo taken on site.', 'أعمال الخرسانة تتطلب صورة واحدة على الأقل من الموقع.', 'p', 'class="muted"'), act('Add photo', 'إضافة صورة', 'plus'))}
</div><aside class="side-col">
{bar(t(f'Slot {slot_en}', f'الموعد {slot_ar}', 'p', 'class="muted"'), send)}
</aside></div></div>'''

def result_view(state, filled):
    decision = bar(
        choices(f'result-{state}', 'Result', 'النتيجة', RESULTS, 'comments' if filled else ''),
        comment_actions(filled),
        reason('when-reject', 'Why it is rejected (required)', 'سبب الرفض (مطلوب)'),
        reason('when-return', 'What is missing (required)', 'ما الناقص (مطلوب)'),
        t('Approving releases the hold point. You sign to confirm.', 'الاعتماد يحرّر نقطة الإيقاف. توقّعون للتأكيد.', 'p', 'class="muted when-pass"'),
        t('Rejecting keeps the hold point. You sign to confirm.', 'الرفض يُبقي نقطة الإيقاف. توقّعون للتأكيد.', 'p', 'class="muted when-reject"'),
        t('The request goes back to the contractor and the clock pauses.', 'يعود الطلب إلى المقاول ويتوقف احتساب المدة.', 'p', 'class="muted when-return"'),
        t('Answer the 6 checks and choose', 'أجيبوا عن البنود واختاروا النتيجة', 'button', 'type="button" class="primary when-none" disabled'),
        t('Sign and record result', 'التوقيع وتسجيل النتيجة', 'button', 'type="button" class="primary when-chosen"'),
        t('Return to Al Noor', 'إعادة إلى النور', 'button', 'type="button" class="primary when-return"'),
    )

    return f'''<div data-state="{state}">
{head('Level 6 slab reinforcement', 'تسليح بلاطة الطابق السادس', data.WIR, badge('Scheduled', 'محجوز', 'info'))}
{result_steps}
<div class="columns"><div class="main-col">
{hold}
{card('Booking', 'الحجز', booking)}
{card('Your check on site', 'فحصكم في الموقع', checklist('inspector', filled), progress(len(data.CHECKLIST) if filled else 0))}
{card('Photos from the contractor', 'صور المقاول', photos)}
</div><aside class="side-col">
{decision}
</aside></div></div>'''

inspection_body = request_view('default', False) + request_view('filled', True) + result_view('result', False) + result_view('answered', True)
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
    ('Back-charge', 'الخصم على الجهة المسؤولة', t('Not decided yet', 'لم يُقرَّر بعد')),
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

def select(en, ar, options, chosen):
    items = ''.join(t(e, a, 'option', 'selected' if key == chosen else '') for key, e, a in options)
    return f'<label class="field">{t(en, ar)}<select>{items}</select></label>'

def named(options, chosen):
    return next((e, a) for key, e, a in options if key == chosen)

plan_form = (
    select('Cause category', 'تصنيف السبب', data.CAUSES, data.CAUSE)
    + select('Proposed disposition', 'طريقة المعالجة المقترحة', data.DISPOSITIONS, data.DISPOSITION)
    + area('Root cause', 'السبب الجذري', cause_en, cause_ar)
    + area('Corrective action', 'الإجراء التصحيحي', fix_en, fix_ar)
    + area('Preventive action', 'الإجراء الوقائي', prevent_en, prevent_ar)
    + f'<label class="field">{t("Finish by", "الإنجاز قبل")}<input type="text" value="{fmt(data.CAPA_DUE)}" data-ar-value="{fmt_ar(data.CAPA_DUE)}"></label>'
)
plan_read = facts([
    ('Cause', 'السبب', t(*named(data.CAUSES, data.CAUSE))),
    ('Disposition', 'طريقة المعالجة', t(*named(data.DISPOSITIONS, data.DISPOSITION))),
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
</aside></div></div>'''

def review_view(state, chosen):
    why = (('The method does not say who checks the surface before the mortar is applied.', 'لا تذكر الطريقة من يفحص السطح قبل وضع المونة.') if chosen else ('', ''))
    decision = bar(
        choices(f'decision-{state}', 'Your decision', 'قراركم', [('accept', 'Accept', 'قبول'), ('back', 'Send back', 'إعادة')], chosen),
        reason('when-back', 'Reason for sending back (required)', 'سبب الإعادة (مطلوب)', *why),
        t('Choose accept or send back', 'اختاروا القبول أو الإعادة', 'button', 'type="button" class="primary when-none" disabled'),
        t('Accept', 'قبول', 'button', 'type="button" class="primary when-accept"'),
        t('Send back to Al Noor', 'إعادة إلى النور', 'button', 'type="button" class="primary when-back"'),
    )
    return f'''<div data-state="{state}">
{head('Column C4 honeycombing', 'تعشيش في العمود C4', data.NCR, severity + badge('Waiting for you', 'بانتظاركم', 'info'))}
{ncr_steps('review')}
<div class="columns"><div class="main-col">
{card('Proposed cause and action', 'السبب والإجراء المقترحان', plan_read)}
{finding_card}
</div><aside class="side-col">
{decision}
</aside></div></div>'''

ncr_body += review_view('review', '') + review_view('review-back', 'back')
page('ncr.html', 'Non-conformance report', 'ncr', ncr_body)
