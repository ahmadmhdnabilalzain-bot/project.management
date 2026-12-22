"""Attendance for the company that runs the gate, and the counts every other party reads."""
import data
from parts import left_out_note, badge, button, card, columns, company, flag, head, note, page, person, role, rows, stats
from ui import b, fmt, fmt_ar, t, thead

TODAY = data.TODAY
AS_OF = t(f'{fmt(TODAY)}, 14:20', f'{fmt_ar(TODAY)}، 14:20', 'span', 'class="muted"')
low = len(data.MUSTER_LOW)
unconfirmed = len(data.MUSTER_UNCONFIRMED)
waiting = sum(len(r[-1]) for r in data.REVIEW)

def gate(key):
    return t(key, data.GATES[key])

def trade_table(trades_of, present=None):
    """`trades_of(company)` returns (shown cells, pooled count)."""
    out = ''
    for key in data.COMPANIES:
        shown, pooled = trades_of(key)
        body = ''.join(f'<tr><td>{t(en, ar)}</td><td class="n" data-trade="{key}">{n}</td></tr>' for en, ar, n in shown)
        if pooled is not None:
            body += f'<tr class="pooled"><td>{t("Other trades", "حِرف أخرى")}</td><td class="n" data-trade="{key}">{pooled}</td></tr>'
        out += f'<table class="counts-table"><tbody><tr class="group-row"><th scope="rowgroup">{company(key)}{today_line(key, present)}</th><td class="n" data-company-total="{key}">{data.on_site(key)}</td></tr>{body}</tbody></table>'
    return f'<div class="companies">{out}</div>'

def today_line(key, present):
    """A host's "present today" is the sum of what is listed, so each company shows its share."""
    if not present:
        return ''
    n = present[key]
    return t(f'{n} present today', f'حضر اليوم {n}', 'span', f'class="meta" data-company-present="{key}"')

present_by_company = {key: sum(n for c, *_, n in data.site.MANPOWER if c == key) for key in data.COMPANIES}

def everything(key):
    return [(en, ar, n) for c, en, ar, n in data.ON_SITE if c == key], None

by_trade = card('By company and trade', 'حسب الشركة والحرفة', trade_table(everything))

# ---------- on site now ----------
body_rows, cards = '', ''
for key, time_in, door, assurance in data.PRESENCE:
    firm = data.PEOPLE[key][2]
    body_rows += f'<tr><td class="ref">{person(key)}</td><td>{company(firm)}</td><td>{role(key)}</td><td>{gate(door)}</td><td class="n">{time_in}</td><td>{flag(data.ASSURANCE[assurance])}</td></tr>'
    cards += f'<li><div class="row"><strong>{person(key)}</strong><span class="n">{time_in}</span></div><div>{role(key)} · {company(firm)}</div><div class="row"><span class="muted">{gate(door)}</span>{flag(data.ASSURANCE[assurance])}</div></li>'
people_list = ('<div class="filters"><input type="search" placeholder="Search by name" data-ar-label="ابحث بالاسم" aria-label="Search by name"></div>'
               f'<div class="panel list"><table>{thead([("Person", "العامل", ""), ("Company", "الشركة", ""), ("Role", "الوظيفة", ""), ("Gate", "البوابة", ""), ("In", "الدخول", "n"), ("How we know", "وسيلة التحقق", "")])}<tbody>{body_rows}</tbody></table>'
               f'<ul class="cards">{cards}</ul><div class="foot">{t(f"{len(data.PRESENCE)} shown", f"المعروض: {len(data.PRESENCE)}", "span", "class=\"muted\"")}{button("Load more", "عرض المزيد")}</div></div>')
review_card = card('Waiting for review', 'بانتظار المراجعة', note(f'{waiting} scans and entries are not counted until someone confirms them.', f'{waiting} عمليات مسح وإدخال لا تُحتسب حتى يؤكدها أحد.')
                   + button('Review them', 'مراجعتها', 'primary wide', 'data-href="review.html"'))
def devices(offline):
    items = [('', t('Gate 1 kiosk', 'جهاز البوابة 1', 'strong'), t('Seen 1 minute ago', 'ظهر قبل دقيقة'), badge('Online', 'متصل', 'ok')),
             ('data-late' if offline else '', t('Gate 2 reader', 'قارئ البوابة 2', 'strong'),
              t('No signal since 11:42', 'بلا إشارة منذ 11:42') if offline else t('Seen 2 minutes ago', 'ظهر قبل دقيقتين'),
              badge('Offline', 'غير متصل', 'bad') if offline else badge('Online', 'متصل', 'ok'))]
    return card('Devices', 'الأجهزة', rows(items))
banner = ('<div class="panel card stop" data-state="offline">' + t('Gate 2 is offline. These numbers may be short.', 'البوابة 2 غير متصلة. قد تكون الأعداد ناقصة.', 'strong')
          + t('Its scans are kept on the device and arrive when the signal returns.', 'تُحفظ عمليات المسح في الجهاز وتصل عند عودة الإشارة.', 'p') + '</div>')
numbers = stats([(data.ON_SITE_TOTAL, 'On site now', 'في الموقع الآن', ''), (data.PRESENT_TODAY, 'Present today', 'حضروا اليوم', ''),
                 (unconfirmed, 'Possibly on site, not confirmed', 'ربما في الموقع، غير مؤكد', 'warn-text'), (low, 'Card or code only', 'ببطاقة أو رمز فقط', '')])
actions = button('Muster list', 'قائمة التجمّع', 'primary', 'data-href="muster.html"') + button('Add an entry', 'إضافة إدخال', 'quiet', 'data-href="manual.html"')
page('attendance.html', 'Attendance', 'attendance', head('Attendance', 'الحضور', AS_OF, action=actions) + banner + numbers
     + columns(people_list, f'<div data-state="default">{devices(False)}</div><div data-state="offline">{devices(True)}</div>' + review_card + by_trade))

# ---------- the review queue ----------
def review_row(key, when_at, direction, hint, own):
    head_line = f'{person(key)} · {t(*data.DIRECTION[direction])} <span class="n">{when_at}</span>'
    meta = f'{role(key)} · {company(data.PEOPLE[key][2])}'
    if own:
        meta += ' · ' + t('You entered this. Another reviewer confirms it.', 'أنتم من أدخله. يؤكده مراجع آخر.')
        side = badge('Your entry', 'من إدخالكم')
    else:
        side = button('Confirm', 'تأكيد', '', f'{label_for("Confirm", "تأكيد", key)}') + button('Reject', 'رفض', 'quiet', 'data-go="rejecting"')
    return ('', head_line, meta, side)

def label_for(en, ar, key):
    name_en, name_ar = data.PEOPLE[key][0], data.PEOPLE[key][1]
    return f'aria-label="{en} {name_en}" data-ar-label="{ar} {name_ar}"'

groups = ''
for code, en, ar, why_en, why_ar, entries in data.REVIEW:
    own = code == 'MANUAL_PENDING_COSIGN'
    bulk = button(f'Confirm all {len(entries)}', f'تأكيد الكل ({len(entries)})', 'quiet') if code == 'LIST_STALE' and all(e[3] for e in entries) else ''
    groups += (f'<section class="panel group-list" data-reason="{code}"><h2>{t(en, ar)}<span class="muted">{len(entries)}</span>{bulk}</h2>'
               f'<p class="muted">{t(why_en, why_ar)}</p>{rows([review_row(*e, own) for e in entries])}</section>')
reject = card('Why is this rejected?', 'ما سبب الرفض؟', f'<p class="muted">{person("p10")} · {t("In", "دخول")} <span class="n">07:12</span></p>'
              + f'<label class="field">{t("Reason (required)", "السبب (مطلوب)")}<textarea rows="3" required></textarea></label>'
              + button('Reject the scan', 'رفض المسح', 'primary wide') + button('Cancel', 'إلغاء', 'quiet wide', 'data-go="default"'), attrs='data-state="rejecting"')
side = reject + card('What happens next', 'ماذا بعد', note('A confirmed entry counts at once. A rejected one never counts and stays on record with your reason.', 'الإدخال المؤكد يُحتسب فورًا. والمرفوض لا يُحتسب أبدًا ويبقى مسجَّلًا مع سببكم.'))
page('review.html', 'Attendance review', 'attendance', head('Review attendance', 'مراجعة الحضور', t(f'{waiting} waiting', f'{waiting} بانتظاركم', 'span', 'class="muted"'))
     + columns(groups, side))

# ---------- a manual entry ----------
def field(en, ar, control):
    return f'<label class="field">{t(en, ar)}{control}</label>'

names = ''.join(f'<option data-ar="{data.PEOPLE[k][1]}" {"selected" if k == "p03" else ""}>{data.PEOPLE[k][0]}</option>' for k in data.PEOPLE)
gates = ''.join(t(en, data.GATES[en], 'option') for en in data.GATES)
form = card('Entry', 'الإدخال',
            field('Person', 'العامل', f'<select>{names}</select>')
            + f'<fieldset class="choices">{t("Direction", "الاتجاه", "legend")}' + ''.join(
                f'<label><input type="radio" name="direction" {"checked" if k == "out" else ""}>{t(*v)}</label>' for k, v in data.DIRECTION.items()) + '</fieldset>'
            + field('Date', 'التاريخ', f'<input type="text" value="{fmt(TODAY)}" data-ar-value="{fmt_ar(TODAY)}">')
            + field('Time', 'الوقت', '<input type="time" value="12:30">')
            + field('Gate', 'البوابة', f'<select>{gates}</select>')
            + field('Why is this entered by hand? (required)', 'لماذا يُدخل يدويًا؟ (مطلوب)', '<textarea rows="3" required data-ar="غادر من البوابة 2 والقارئ بلا إشارة.">Left through Gate 2 while the reader had no signal.</textarea>'))
send = f'<div class="panel actionbar">{t("It counts after a second person confirms it.", "يُحتسب بعد أن يؤكده شخص ثانٍ.", "p", "class=\"muted\"")}{button("Save for confirmation", "حفظ للتأكيد", "primary", "data-go=\"saved\"")}{button("Cancel", "إلغاء", "quiet", "data-href=\"attendance.html\"")}</div>'
saved = (f'<div class="panel empty" data-state="saved">{t("Saved. Not counted yet.", "حُفظ ولم يُحتسب بعد.", "h2")}'
         + t('It is in the review queue for another reviewer.', 'وهو في قائمة المراجعة لمراجع آخر.', 'p') + button('Back to attendance', 'العودة إلى الحضور', 'primary', 'data-href="attendance.html"') + '</div>')
page('manual.html', 'Add an entry', 'attendance', head('Add an attendance entry', 'إضافة إدخال حضور') + f'<div data-state="default">{columns(form, send)}</div>' + saved)

# ---------- muster ----------
accounted = data.ON_SITE_TOTAL - low

def reason_rows(entries):
    out = []
    for key, why_en, why_ar in entries:
        out.append(('', person(key), f'{role(key)} · {company(data.PEOPLE[key][2])} · {t(why_en, why_ar)}',
                    button('Found', 'تم العثور عليه', '', f'aria-pressed="false" {label_found(key)}')))
    return out

def label_found(key):
    return f'aria-label="Mark {data.PEOPLE[key][0]} as found" data-ar-label="تسجيل العثور على {data.PEOPLE[key][1]}"'

def section(cls, en, ar, n, body):
    return f'<section class="panel group-list {cls}" data-muster="{cls}"><h2>{t(en, ar)}<span class="muted" data-muster-count="{cls}">{n}</span></h2>{body}</section>'

call_rows = []
for key in data.COMPANIES:
    in_low = sum(1 for k in data.MUSTER_LOW if data.PEOPLE[k][2] == key)
    n = data.on_site(key) - in_low
    call_rows.append(('', company(key), t(f'{n} accounted for', f'{n} تم التحقق منهم'), button('Call supervisor', 'اتصال بالمشرف', '')))
to_find = unconfirmed + low
in_all = accounted + to_find
answer = (f'<div class="panel card answer" data-answer><p><strong class="bad-text">{t(f"{to_find} to find", f"{to_find} يجب العثور عليهم")}</strong> · '
          f'{t(f"{accounted} accounted for", f"{accounted} تم التحقق منهم")} · {t(f"{in_all} in all", f"المجموع {in_all}")}</p>'
          + note('“Found” marks stay on this phone only. Others searching do not see them.', 'علامات «تم العثور عليه» تبقى في هذا الهاتف فقط، ولا يراها غيركم ممن يبحثون.') + '</div>')
body = (answer + section('unconfirmed', 'Possibly on site, not confirmed', 'ربما في الموقع، غير مؤكد', unconfirmed,
                t('Look for these people. Their scans are not confirmed.', 'ابحثوا عن هؤلاء. عمليات مسحهم غير مؤكدة.', 'p', 'class="muted"') + rows(reason_rows(data.MUSTER_UNCONFIRMED)))
        + section('low', 'Present by card only', 'حاضرون بالبطاقة فقط', low, t('Check that the person is really here.', 'تأكدوا من أن الشخص موجود فعلًا.', 'p', 'class="muted"') + rows(reason_rows([(k, 'Card only', 'بطاقة فقط') for k in data.MUSTER_LOW])))
        + section('accounted', 'Accounted for by company', 'المتحقق منهم حسب الشركة', accounted, rows(call_rows)))
export = f'<div class="panel card">{note("Print or share the list before the signal is lost.", "اطبعوا القائمة أو شاركوها قبل انقطاع الشبكة.")}{button("Export PDF", "تصدير PDF", "wide")}</div>'
page('muster.html', 'Muster list', 'attendance', head('Muster list', 'قائمة التجمّع', AS_OF) + columns(body, export))

# ---------- the client side and the consultant: counts only ----------
page('attendance-host.html', 'Attendance', 'attendance', head('Attendance', 'الحضور', AS_OF)
     + stats([(data.ON_SITE_TOTAL, 'On site now', 'في الموقع الآن', ''), (data.PRESENT_TODAY, 'Present today', 'حضروا اليوم', '')])
     + left_out_note() + card('By company and trade', 'حسب الشركة والحرفة', trade_table(data.shown_trades, present_by_company)
            + note(f'Counts only. A trade with fewer than {data.THRESHOLD} people on the project is counted in other trades.', f'أعداد فقط. الحرفة التي لديها أقل من {data.THRESHOLD} أفراد في المشروع تُحتسب ضمن «حِرف أخرى».')), host=True)
