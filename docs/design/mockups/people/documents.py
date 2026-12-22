"""Staff documents as the employing organisation works them, and what every other party reads."""
from datetime import date, timedelta

import data
from parts import left_out_note, badge, button, card, columns, company, flag, head, note, page, person, role, rows, stats
from ui import b, fmt, fmt_ar, icon, t, thead, when

TODAY = data.TODAY
ADD = button('Add a person', 'إضافة عامل', 'primary')

def total(status):
    return sum(counts[status] for counts in data.STATUS_COUNTS.values())

def select(en, ar, options):
    items = ''.join(t(e, a, 'option') for e, a in options)
    return f'<label class="field">{t(en, ar)}<select>{items}</select></label>'

def tabs(current):
    pages = [('people', 'People', 'العاملون', 'people.html'), ('renewals', 'Renewals', 'التجديدات', 'renewals.html'),
             ('matrix', 'Required documents', 'الوثائق المطلوبة', 'matrix.html')]
    return '<nav class="subnav">' + ''.join(f'<a href="{href}" {"aria-current=\"page\"" if key == current else ""}>{t(en, ar)}</a>' for key, en, ar, href in pages) + '</nav>'

# ---------- the person list ----------
def action(key):
    *_, en, ar, day = data.PEOPLE[key]
    if not en:
        return '<span class="muted">—</span>', ''
    text = t(en, ar)
    if day is None:
        return text, ''
    tone = 'bad' if day < TODAY else 'warn' if (day - TODAY).days <= 30 else ''
    return text, f'<span class="date {tone}-text">{when(day)}</span>'

body_rows, cards = '', ''
for key, (*_, firm, job, status, _, _, _) in data.PEOPLE.items():
    text, day = action(key)
    href = 'person.html' if key == 'p01' else '#'
    name = f'<a href="{href}">{person(key)}</a>'
    body_rows += f'<tr><td class="ref">{name}</td><td>{company(firm)}</td><td>{role(key)}</td><td>{flag(data.STATUS[status])}</td><td>{text}</td><td>{day}</td></tr>'
    cards += f'<li><div class="row">{name}{flag(data.STATUS[status])}</div><div>{role(key)} · {company(firm)}</div>{f"<div class=\"muted\">{text} {day}</div>" if day or data.PEOPLE[key][5] else ""}</li>'
everyone = sum(total(s) for s in data.STATUS)
views = [(f'All {everyone}', f'الكل {everyone}')] + [(f'{en} {total(key)}', f'{ar} {total(key)}') for key, (en, ar, _) in data.STATUS.items()]
toolbar = ('<div class="filters"><div class="views">' + ''.join(button(e, a, 'quiet', f'aria-pressed="{str(i == 0).lower()}"') for i, (e, a) in enumerate(views)) + '</div>'
           '<input type="search" placeholder="Search by name" data-ar-label="ابحث بالاسم" aria-label="Search by name">'
           f'<details class="more-filters" open><summary>{t("Filters", "عوامل التصفية")}</summary><div class="filter-fields">'
           + select('Company', 'الشركة', [('All companies', 'كل الشركات'), *data.COMPANIES.values()])
           + select('Role', 'الوظيفة', [('All roles', 'كل الوظائف'), *data.ROLES.values()]) + '</div></details></div>')
table = (f'<div class="panel list"><table>{thead([("Person", "العامل", ""), ("Company", "الشركة", ""), ("Role", "الوظيفة", ""), ("Status", "الحالة", ""), ("Needs action", "المطلوب", ""), ("Date", "التاريخ", "")])}<tbody>{body_rows}</tbody></table>'
         f'<ul class="cards">{cards}</ul><div class="foot">{t(f"{len(data.PEOPLE)} shown", f"المعروض: {len(data.PEOPLE)}", "span", "class=\"muted\"")}{button("Load more", "عرض المزيد")}</div></div>')
page('people.html', 'Staff documents', 'people', head('Staff documents', 'وثائق العاملين', action=ADD) + tabs('people')
     + note('You also keep the documents of your subcontractors’ people: they have no login.', 'تحتفظون أيضًا بوثائق عمال مقاوليكم من الباطن لأنه ليس لديهم حساب دخول.', 'intro')
     + toolbar + table)

# ---------- one person ----------
def document_rows():
    out = []
    for en, ar, _, severity in data.required(data.PEOPLE['p01'][3]):
        state, expiry = data.ON_FILE[en]
        health = en in data.HEALTH
        meta = t(f'Expires {fmt(expiry)}', f'تنتهي {fmt_ar(expiry)}') if expiry and state != 'expired' else (
            t(f'Expired {fmt(expiry)}', f'انتهت {fmt_ar(expiry)}') if expiry else (
                t('Nothing on file', 'لا يوجد ملف') if state == 'missing' else t('No expiry date', 'بلا تاريخ انتهاء')))
        if health:
            meta += ' · ' + t('Health data', 'بيانات صحية')
        if severity == 'A' and state == 'missing':
            meta += ' · ' + t('Does not block', 'لا تمنع الدخول')
        if state in ('expired', 'missing'):
            act = button('Upload renewal' if state == 'expired' else 'Upload', 'رفع التجديد' if state == 'expired' else 'رفع', 'act', 'data-href="upload.html"')
        else:
            act = button('Open', 'فتح', 'act')
        out.append(('data-late' if state == 'expired' else '', t(en, ar, 'strong'), meta, flag(data.DOC_STATE[state]) + act))
    return out

names_en = ' and '.join(en.lower() for en, _ in data.unmet(data.PEOPLE['p01'][3]))
names_ar = ' و'.join(ar for _, ar in data.unmet(data.PEOPLE['p01'][3]))
blocked = (f'<div class="panel card stop denied">{t("Not allowed on site", "غير مسموح بدخوله الموقع", "strong")}'
           + t(f'To enter, a new {names_en} must be submitted. It expired on {fmt(TODAY - timedelta(days=3))}.',
               f'للدخول يجب إرسال تجديد {names_ar}. انتهى في {fmt_ar(TODAY - timedelta(days=3))}.', 'p') + '</div>')
job = data.PEOPLE['p01'][3]
checks = [(en, ar, not data.unmet(job, key)) for key, en, ar in (
    ('right_to_work', 'Right to work', 'حق العمل'), ('insurance', 'Insurance', 'التأمين'))]
checks += [('Site induction', 'التعريف بالموقع', True), ('Role competency', 'كفاءة الوظيفة', not data.unmet(job, 'competency'))]
status_card = card('What the status is made of', 'مكوّنات الحالة', '<ul class="checklist plain">' + ''.join(
    f'<li class="split">{t(en, ar)}{badge("Met", "مستوفى", "ok") if ok else badge("Not met", "غير مستوفى", "bad")}</li>' for en, ar, ok in checks) + '</ul>')
pro_card = card('Renewal', 'التجديد', note('Send the named documents to your PRO. They see only those, until the case is closed.', 'أرسلوا الوثائق المحددة إلى المندوب. لا يرى غيرها، وحتى إغلاق المعاملة فقط.')
                + button('Share with PRO', 'إرسال إلى المندوب', 'wide'))
docs = f'<section class="panel group-list"><h2>{t("Required documents", "الوثائق المطلوبة")}<span class="muted">{len(data.required(data.PEOPLE['p01'][3]))}</span></h2>{rows(document_rows())}</section>'
reasons = [('Check a document', 'التحقق من وثيقة'), ('File a renewal', 'تقديم تجديد'), ('Gate dispute', 'خلاف على البوابة'), ('Audit', 'تدقيق'), ('Other, with a note', 'سبب آخر مع ملاحظة')]
numbers_card = card('Document numbers', 'أرقام الوثائق', note('Numbers stay hidden. Showing one needs a reason and is recorded.', 'تبقى الأرقام مخفية. إظهار أي منها يتطلب سببًا ويُسجَّل.')
                    + button('Show a number', 'إظهار رقم', 'wide', 'data-go="reveal"'))
reveal = card('Show the work permit number', 'إظهار رقم تصريح العمل', select('Reason', 'السبب', reasons)
              + button('Show for 60 seconds', 'إظهار لمدة 60 ثانية', 'primary wide') + button('Cancel', 'إلغاء', 'quiet wide', 'data-go="default"'), attrs='data-state="reveal"')
title = (f'<div class="head"><h1>{person("p01")}</h1>{flag(data.STATUS["blocked"])}</div>'
         f'<p class="sub">{role("p01")} · {company(data.PEOPLE["p01"][2])}</p>')
page('person.html', 'One person', 'people', title + columns(blocked + docs, reveal + status_card + pro_card
     + f'<div data-state="default">{numbers_card}</div>'))

# ---------- upload and the automatic check ----------
def field(en, ar, value_en, value_ar, extra='', invalid=''):
    return f'<label class="field">{t(en, ar)}<input type="text" value="{value_en}" data-ar-value="{value_ar}" {extra} {invalid}></label>'

NEW_EXPIRY = date(2028, 12, 21)
form = card('New work permit', 'تصريح عمل جديد',
            f'<div class="drop">{t("Choose the scan or take a photo", "اختاروا الملف أو التقطوا صورة", "strong")}{t("PDF or image. It is scanned for viruses first.", "ملف PDF أو صورة. يُفحص من الفيروسات أولًا.", "span", "class=\"muted\"")}</div>'
            + field('Number', 'الرقم', '', '', 'inputmode="numeric" autocomplete="off"')
            + field('Issue date', 'تاريخ الإصدار', fmt(TODAY), fmt_ar(TODAY))
            + field('Expiry date', 'تاريخ الانتهاء', fmt(NEW_EXPIRY), fmt_ar(NEW_EXPIRY))
            + field('Issued by (optional)', 'جهة الإصدار (اختياري)', '', ''))
send = f'<div class="panel actionbar">{t("It counts as soon as you submit. The old one is kept in the history.", "تُحتسب فور إرسالها. وتبقى القديمة في السجل.", "p", "class=\"muted\"")}{button("Submit", "إرسال", "primary")}{button("Save as draft", "حفظ كمسودة", "quiet")}</div>'

def done(state, title_en, title_ar, body):
    return (f'<div data-state="{state}">' + columns(
        card(title_en, title_ar, body + rows([('', t('Work permit', 'تصريح العمل', 'strong'), t(f'Expires {fmt(NEW_EXPIRY)}', f'تنتهي {fmt_ar(NEW_EXPIRY)}'), flag(data.DOC_STATE['valid']))])),
        f'<div class="panel actionbar">{button("Back to the person", "العودة إلى العامل", "primary", "data-href=\"person.html\"")}</div>') + '</div>')

agent = lambda en, ar, cls='': f'<div class="agent {cls}">{t("Automatic check", "الفحص الآلي", "strong")}{t(en, ar, "p")}</div>'
uploaded = (done('checking', 'Submitted and counted', 'أُرسلت واحتُسبت', agent('Reading the scan now. You can leave this screen.', 'يجري الآن قراءة الملف. يمكنكم مغادرة الشاشة.'))
            + done('note', 'Submitted and counted', 'أُرسلت واحتُسبت', agent(
                f'The scan reads {fmt(date(2027, 12, 21))} as the expiry date. You entered {fmt(NEW_EXPIRY)}. If the scan is right, upload a renewal with the corrected date.',
                f'يظهر في الملف أن تاريخ الانتهاء {fmt_ar(date(2027, 12, 21))}، وأدخلتم {fmt_ar(NEW_EXPIRY)}. إذا كان الملف صحيحًا فارفعوا تجديدًا بالتاريخ المصحَّح.', 'mismatch')
                + button('Correct it', 'تصحيح', 'act'))
            + done('not_run', 'Submitted and counted', 'أُرسلت واحتُسبت', agent('The scan could not be read, so nothing was compared. Please compare the dates yourself.', 'تعذّرت قراءة الملف فلم تتم المقارنة. يُرجى مقارنة التواريخ بأنفسكم.', 'mismatch')))
page('upload.html', 'Upload a document', 'people', f'<div class="head">{t("Upload a document", "رفع وثيقة", "h1")}</div><p class="sub">{person("p01")} · {company(data.PEOPLE["p01"][2])}</p>'
     + f'<div data-state="default">{columns(form, send)}</div>' + uploaded)

# ---------- renewals ----------
def band(days):
    return next(key for key, _, _, low, high in data.BANDS if (low is None or days >= low) and days <= high)

MONTHS = [('December 2026', 'ديسمبر 2026', 2026, 12), ('January 2027', 'يناير 2027', 2027, 1), ('February 2027', 'فبراير 2027', 2027, 2), ('March 2027', 'مارس 2027', 2027, 3)]

def months(entries):
    """A calendar as four month columns: only the days something ends."""
    out = ''
    for en, ar, year, month in MONTHS:
        chosen = [e for e in entries if (e[0].year, e[0].month) == (year, month)]
        items = ''.join(f'<li class="{tone}"><span class="day">{when(day)}</span>{what}<span class="meta">{who}</span>{act}</li>' for day, tone, what, who, act in chosen)
        empty = t('Nothing ends', 'لا ينتهي شيء', 'p', 'class="muted"')
        out += f'<section class="panel month">{t(en, ar, "h2")}{f"<ul>{items}</ul>" if items else empty}</section>'
    return f'<div class="months">{out}</div>'

entries, counts = [], {key: 0 for key, *_ in data.BANDS}
for days, en, ar, who in data.RENEWALS:
    key = band(days)
    counts[key] += 1
    owner = f'{person(who)} · {company(data.PEOPLE[who][2])}' if who else t('Company document', 'وثيقة الشركة')
    tone = 'late' if days < 0 else 'soon' if days <= 30 else ''
    act = button('Upload renewal', 'رفع التجديد', 'act', 'data-href="upload.html"') if days <= 30 else ''
    entries.append((TODAY + timedelta(days=days), tone, t(en, ar, 'strong'), owner, act))
strip = '<div class="bands">' + ''.join(
    f'<button type="button" class="panel {"late" if key == "expired" else ""}" aria-pressed="false" data-band="{key}"><strong>{counts[key]}</strong>{t(en, ar)}</button>'
    for key, en, ar, _, _ in data.BANDS) + '</div>'
page('renewals.html', 'Renewals', 'people', head('Staff documents', 'وثائق العاملين', action=ADD) + tabs('renewals') + strip + months(entries))

# ---------- the required-documents matrix ----------
def cell(code):
    return flag(data.SEVERITY[code]) if code != '-' else f'<span class="muted" aria-hidden="true">—</span>{t("Not asked", "غير مطلوبة", "span", "class=\"sr\"")}'

def matrix(file, *, host):
    heading = ''.join(t(*data.ROLES[key], 'th', 'scope="col"') for key in data.MATRIX_ROLES)
    body = ''.join(f'<tr><th scope="row">{t(en, ar)}<span class="meta">{t(*data.BASIS[basis])}</span></th>' + ''.join(f'<td>{cell(c)}</td>' for c in codes) + '</tr>'
                   for en, ar, basis, _, codes in data.MATRIX)
    lists = ''
    for i, key in enumerate(data.MATRIX_ROLES):
        items = [('', t(en, ar, 'strong'), t(*data.BASIS[basis]), flag(data.SEVERITY[codes[i]])) for en, ar, basis, _, codes in data.MATRIX if codes[i] != '-']
        lists += f'<details class="panel role" {"open" if i == 0 else ""}><summary>{t(*data.ROLES[key])}<span class="muted">{len(items)}</span></summary>{rows(items)}</details>'
    intro = note('Only the tenant administrator changes this list. A requirement set by law cannot be removed or relaxed.',
                 'لا يغيّر هذه القائمة إلا مدير النظام. ولا يمكن حذف متطلب يفرضه القانون أو تخفيفه.', 'intro')
    intro += note('For an expatriate on a Dubai project. Site induction is recorded separately, not as a document.',
                  'لعامل وافد في مشروع بدبي. يُسجَّل التعريف بالموقع منفصلًا وليس كوثيقة.', 'intro')
    pairs = (('B', 'missing or expired keeps the person off site', 'النقص أو الانتهاء يمنع دخول الموقع'),
             ('C', 'allowed with a condition', 'يُسمح بشرط'),
             ('A', 'counted, never blocks', 'تُحتسب ولا تمنع'))
    legend = '<p class="legend">' + ''.join(f'<span>{flag(data.SEVERITY[k])}{t(en, ar)}</span>' for k, en, ar in pairs) + '</p>'
    title = head('Required documents', 'الوثائق المطلوبة') if host else head('Staff documents', 'وثائق العاملين') + tabs('matrix')
    page(file, 'Required documents', 'people', title + intro + legend + f'<div class="panel matrix"><table><thead><tr>{t("Document", "الوثيقة", "th", "scope=\"col\"")}{heading}</tr></thead><tbody>{body}</tbody></table></div><div class="roles">{lists}</div>', host=host)

matrix('matrix.html', host=False)
matrix('matrix-host.html', host=True)

# ---------- the client side and the consultant: counts and company flags, never a person ----------
count_rows = ''.join(f'<tr data-company="{key}"><th scope="row">{company(key)}</th>' + ''.join(f'<td class="n" data-count="{s}">{c[s]}</td>' for s in data.STATUS) + f'<td class="n">{sum(c.values())}</td></tr>'
                     for key, c in data.STATUS_COUNTS.items())
heading = ''.join(t(e, a, 'th', 'scope="col" class="n"') for e, a, _ in data.STATUS.values())
counts_card = card('People by company and status', 'العاملون حسب الشركة والحالة',
                   f'<table class="status-counts"><thead><tr>{t("Company", "الشركة", "th", "scope=\"col\"")}{heading}{t("Total", "الإجمالي", "th", "scope=\"col\" class=\"n\"")}</tr></thead><tbody>{count_rows}</tbody></table>'
                   + note('Names and documents stay with the company that keeps them. Companies with fewer than 5 people are counted together as “Other employers”, shown only when that holds 5.',
                          'تبقى الأسماء والوثائق لدى الشركة التي تحتفظ بها. والشركات التي لدى كل منها أقل من 5 عمال تُجمع ضمن «جهات عمل أخرى»، ولا تظهر إلا إذا بلغ مجموعها 5.'))
flag_items = [('' if ok else 'data-late', t(en, ar, 'strong'), f'{company(firm)} · ' + t(f'{"Valid until" if ok else "Expired"} {fmt(day)}', f'{"سارية حتى" if ok else "انتهت"} {fmt_ar(day)}'),
               flag(data.DOC_STATE['valid' if ok else 'expired'])) for firm, en, ar, ok, day in data.COMPANY_FLAGS]
flags_card = card('Company documents', 'وثائق الشركات', rows(flag_items))
summary = stats([(total(key), en, ar, '') for key, (en, ar, _) in data.STATUS.items()] + [(everyone, 'People on the project', 'العاملون في المشروع', '')])
page('people-host.html', 'Staff compliance', 'people', head('Staff compliance', 'امتثال العاملين', t(f'Updated {fmt(TODAY)}, 14:00', f'حُدِّثت {fmt_ar(TODAY)}، 14:00', 'span', 'class="muted"'))
     + summary + left_out_note() + columns(counts_card, flags_card), host=True)

entries = [(day, '' if ok else 'late', t(en, ar, 'strong'), company(firm), '') for firm, en, ar, ok, day in data.COMPANY_FLAGS]
page('renewals-host.html', 'Company renewals', 'people', head('Company documents ending', 'وثائق الشركات المنتهية قريبًا')
     + note('Only the validity of the documents this project asks of each company. No person, file or number.', 'صلاحية الوثائق التي يطلبها المشروع من كل شركة فقط. دون أشخاص أو ملفات أو أرقام.', 'intro')
     + months(entries), host=True)

page('not-found.html', 'Not found', 'people', f'<div class="panel empty">{t("This page is not here", "هذه الصفحة غير موجودة", "h1")}'
     + t('It does not exist, or it is not yours to open.', 'إما أنها غير موجودة أو أنها ليست من صلاحياتكم.', 'p')
     + button('Back to my work', 'العودة إلى مهامي', 'primary', 'data-href="work-consultant.html"') + '</div>', host=True)
