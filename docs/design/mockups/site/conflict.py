"""The offline conflict: the same line was changed on this phone without a signal and on the server."""
import data
from parts import badge, bar, card, head, page
from ui import b, t, when

company, trade = data.PENDING_COUNT
mine_count, trade_ar = next((n, ar) for c, en, ar, n in data.MANPOWER if (c, en) == data.PENDING_COUNT)
location, work_en, work_ar, _ = data.WORK[0]
quantity, unit, unit_ar, progress = data.QUANTITIES[0]
their_quantity, their_progress = data.THEIRS_LINE
author_en, author_ar = data.OTHER_AUTHOR
report = f'DSR-MT-{data.TODAY:%Y%m%d}-ALNOOR'

def version(name, key, title, value, source, chosen):
    """One side. `data-shot` marks the choice made only for a screenshot."""
    checked = 'checked data-shot' if chosen == key else ''
    return (f'<label class="version"><input type="radio" name="{name}" data-choice="{key}" {checked}>'
            f'{t(*title, "span", "class=\"who\"")}<strong>{value}</strong>{t(*source, "span", "class=\"muted\"")}</label>')

def versions(name, mine, theirs, chosen):
    return (f'<fieldset class="versions"><legend class="sr" data-ar="اختاروا نسخة واحدة">Choose one version</legend>'
            + version(name, 'mine', ('On this phone', 'على هذا الهاتف'), mine,
                      (f'Saved without a signal at {data.MINE_AT}', f'حُفظت دون شبكة الساعة {data.MINE_AT}'), chosen)
            + version(name, 'theirs', ('On the server', 'على الخادم'), theirs,
                      (f'Changed by {author_en} at {data.THEIRS_AT}', f'غيّرها {author_ar} الساعة {data.THEIRS_AT}'), chosen)
            + '</fieldset>')

def line_value(q, p):
    return t(f'{q} {unit}', f'{q} {unit_ar}', 'span', 'class="part"') + t(f'{p}% added', f'أُضيف {p}%', 'span', 'class="part"')

def screen(state, number, subject, body, chosen, mine_label, theirs_label):
    decide = bar(
        t('Choose which one to keep', 'اختاروا النسخة التي تبقى', 'button', 'type="button" class="primary when-none" disabled'),
        t(*mine_label, 'button', 'type="button" class="primary when-mine"'),
        t(*theirs_label, 'button', 'type="button" class="primary when-theirs"'),
        t('Decide later', 'القرار لاحقًا', 'button', 'type="button" class="quiet"'),
    )
    stop = (t('Upload paused. Nothing on the server has changed.', 'توقف الرفع مؤقتًا. لم يتغير شيء على الخادم.', 'strong')
            + t('This line was also changed on the server while your phone had no signal. Nothing is saved for it until you choose.',
                'غُيّر هذا البند على الخادم أيضًا بينما كان هاتفكم دون شبكة. لا يُحفظ أي شيء له حتى تختاروا.', 'p'))
    return f'''<div class="conflict" data-state="{state}">
<div class="columns"><div class="main-col">
<div class="notice stop" role="status">{stop}</div>
{card(*subject, versions(f"version-{state or number}", *body, chosen), t(f"{number} of 2", f"{number} من 2", "span", 'class="muted"'))}
</div><aside class="side-col">{decide}</aside></div></div>'''

count_subject = (f'{trade} · {data.COMPANIES[company][0]}', f'{trade_ar} · {data.COMPANIES[company][1]}')
line_subject = (f'{work_en} ({location})', f'{work_ar} ({location})')
count_body = (mine_count, data.THEIRS_COUNT)
line_body = (line_value(quantity, progress), line_value(their_quantity, their_progress))
count_labels = ((f'Keep {mine_count}, from this phone', f'إبقاء {mine_count} من الهاتف'),
                (f'Keep {data.THEIRS_COUNT}, from the server', f'إبقاء {data.THEIRS_COUNT} من الخادم'))
line_labels = (('Keep this phone’s line', 'إبقاء بند الهاتف'), ('Keep the server’s line', 'إبقاء بند الخادم'))

def outcome(subject, kept, dropped):
    return f'<li>{t(*subject, "strong")}<p>{t(*kept)}</p>{t(*dropped, "p", "class=\"muted\"")}</li>'

done = (f'<div data-state="done"><div class="columns"><div class="main-col">'
        + card('Both decided', 'حُسم الاختلافان', '<ul class="outcomes">'
               + outcome(count_subject, (f'Kept {data.THEIRS_COUNT}, from the server.', f'أُبقي {data.THEIRS_COUNT} من الخادم.'),
                         (f'{mine_count} from this phone is not in the report.', f'العدد {mine_count} من الهاتف ليس في التقرير.'))
               + outcome(line_subject, (f'Kept {quantity} {unit}, {progress}% added, from this phone.', f'أُبقي {quantity} {unit_ar}، أُضيف {progress}%، من الهاتف.'),
                         (f'It replaces {their_quantity} {unit}, {their_progress}% by {author_en}.', f'يحل محل {their_quantity} {unit_ar}، {their_progress}% من {author_ar}.'))
               + '</ul>' + t('2 photos are uploading.', 'جارٍ رفع صورتين.', 'p', 'class="muted" role="status"'))
        + '</div><aside class="side-col">' + bar(t('Back to the report', 'العودة إلى التقرير', 'button', 'type="button" class="primary"')) + '</aside></div></div>')

body = (head('Choose a version', 'اختاروا النسخة', report, badge('Upload paused', 'الرفع متوقف', 'warn', 'default chosen second'))
        + f'<p class="sub">{when(data.TODAY)}</p>'
        + screen('default', 1, count_subject, count_body, '', *count_labels)
        + screen('chosen', 1, count_subject, count_body, 'theirs', *count_labels)
        + screen('second', 2, line_subject, line_body, '', *line_labels)
        + done)
page('conflict.html', 'Offline conflict', 'report', body, styles=('lists.css',))
