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

def per_device(en, ar, tag='span', cls=''):
    """One sentence per kind of device; the stylesheet shows the right one. `{}` is the device."""
    return ''.join(t(en.format(word), ar.format(ar_word), tag, f'class="{kind} {cls}"')
                   for kind, word, ar_word in (('on-phone', 'phone', 'الهاتف'), ('on-desk', 'computer', 'الحاسوب')))

def version(name, key, title, value, source, chosen):
    """One side. `data-shot` marks the choice made only for a screenshot."""
    checked = 'checked data-shot' if chosen == key else ''
    return (f'<label class="version"><input type="radio" name="{name}" data-choice="{key}" {checked}>'
            f'{title}<strong>{value}</strong>{t(*source, "span", "class=\"muted\"")}</label>')

def versions(name, mine, theirs, theirs_source, chosen):
    return (f'<fieldset class="versions"><legend class="sr" data-ar="اختاروا نسخة واحدة">Choose one version</legend>'
            + version(name, 'mine', per_device('On this {}', 'على هذا {}', cls='who'), mine,
                      (f'Saved without a signal at {data.MINE_AT}', f'حُفظت دون شبكة الساعة {data.MINE_AT}'), chosen)
            + version(name, 'theirs', t('On the server', 'على الخادم', 'span', 'class="who"'), theirs, theirs_source, chosen)
            + '</fieldset>')

def line_value(q, p):
    return t(f'{q} {unit}', f'{q} {unit_ar}', 'span', 'class="part"') + t(f'{p}% added', f'أُضيف {p}%', 'span', 'class="part"')

RESTORE = ('You can bring it back until the report is submitted.', 'يمكنكم استرجاعه حتى إرسال التقرير.')

def not_used(choice, sentence, way_back=RESTORE):
    """What the chosen button throws away, said before it is pressed, and the way back."""
    return f'<p class="not-used when-{choice}">{sentence} {t(*way_back)}</p>'

def decision(mine_label, theirs_label, lose_mine, lose_theirs, theirs_back=RESTORE):
    return bar(
        t('Choose which one to keep', 'اختاروا النسخة التي تبقى', 'button', 'type="button" class="primary when-none" disabled'),
        not_used('mine', lose_theirs, theirs_back),
        not_used('theirs', lose_mine),
        f'<button type="button" class="primary when-mine">{mine_label}</button>',
        f'<button type="button" class="primary when-theirs">{theirs_label}</button>',
        t('Decide later', 'القرار لاحقًا', 'button', 'type="button" class="quiet"'),
    )

def labour_context():
    """The neighbouring lines, read only, so the number is judged against the rest of the report."""
    rows = ''.join(f'<tr {"data-deciding" if (c, en) == data.PENDING_COUNT else ""}><th scope="row">{t(en, ar)}</th><td class="n">{"?" if (c, en) == data.PENDING_COUNT else n}</td></tr>'
                   for c, en, ar, n in data.MANPOWER if c == company)
    return card(f'{data.COMPANIES[company][0]} on this report', f'{data.COMPANIES[company][1]} في هذا التقرير',
                f'<table class="context"><tbody>{rows}</tbody></table>')

def work_context():
    rows = ''.join(f'<tr {"data-deciding" if i == 0 else ""}><th scope="row">{t(en, ar)}</th><td class="n">{"?" if i == 0 else t(f"{q} {u}", f"{q} {ua}")}</td></tr>'
                   for i, ((_, en, ar, _), (q, u, ua, _)) in enumerate(zip(data.WORK, data.QUANTITIES)))
    return card('Work on this report', 'الأعمال في هذا التقرير', f'<table class="context"><tbody>{rows}</tbody></table>')

def screen(state, number, subject, choices_html, chosen, decide, context, notice):
    count = t(f'{number} of 2', f'{number} من 2', 'span', 'class="muted"') if number else ''
    return f'''<div class="conflict" data-state="{state}">
<div class="columns"><div class="main-col">
<div class="notice stop" role="status">{notice}</div>
{card(*subject, choices_html, count)}
{decide}
</div><aside class="side-col">{context}</aside></div></div>'''

def changed_notice():
    return (t('Upload paused. Nothing has been saved for this line yet.', 'توقف الرفع مؤقتًا. لم يُحفظ شيء لهذا البند بعد.', 'strong')
            + per_device('This line was also changed on the server while this {} had no signal.',
                         'غُيّر هذا البند على الخادم أيضًا بينما كان هذا {} دون شبكة.', 'p'))

DELETED_NOTICE = (t('Upload paused. Nothing has been saved for this line yet.', 'توقف الرفع مؤقتًا. لم يُحفظ شيء لهذا البند بعد.', 'strong')
                  + per_device('This line was deleted on the server while this {} had no signal.',
                               'حُذف هذا البند من الخادم بينما كان هذا {} دون شبكة.', 'p'))

changed_by = (f'Changed by {author_en} at {data.THEIRS_AT}', f'غيّرها {author_ar} الساعة {data.THEIRS_AT}')
deleted_by = (f'Deleted by {author_en} at {data.THEIRS_AT}', f'حذفها {author_ar} الساعة {data.THEIRS_AT}')
count_subject = (f'{trade} · {data.COMPANIES[company][0]}', f'{trade_ar} · {data.COMPANIES[company][1]}')
line_subject = (f'{work_en} ({location})', f'{work_ar} ({location})')

count_decision = decision(
    per_device(f'Keep {mine_count}, from this {{}}', f'إبقاء {mine_count} من {{}}'),
    t(f'Keep {data.THEIRS_COUNT}, from the server', f'إبقاء {data.THEIRS_COUNT} من الخادم'),
    per_device(f'{mine_count} from this {{}} will not be used.', f'لن يُستعمل العدد {mine_count} من {{}}.'),
    t(f'{data.THEIRS_COUNT} on the server will not be used.', f'لن يُستعمل العدد {data.THEIRS_COUNT} الذي على الخادم.'))
line_decision = decision(
    per_device('Keep this {}’s line', 'إبقاء بند {}'),
    t('Keep the server’s line', 'إبقاء بند الخادم'),
    per_device(f'{quantity} {unit} from this {{}} will not be used.', f'لن يُستعمل {quantity} {unit_ar} من {{}}.'),
    t(f'{their_quantity} {unit} on the server will not be used.', f'لن يُستعمل {their_quantity} {unit_ar} الذي على الخادم.'))
deleted_decision = decision(
    t(f'Add the line again with {mine_count}', f'إعادة إضافة البند بالعدد {mine_count}'),
    t('Leave the line deleted', 'إبقاء البند محذوفًا'),
    per_device(f'{mine_count} from this {{}} will not be used.', f'لن يُستعمل العدد {mine_count} من {{}}.'),
    t('The deletion will not be applied.', 'لن يُنفَّذ الحذف.'),
    ('You can delete the line again until the report is submitted.', 'يمكنكم حذف البند مجددًا حتى إرسال التقرير.'))

def entry(subject, history, told, restore):
    """One line of the report's history: what replaced what, who chose, and the way back."""
    told_line = t(*told, 'p', 'class="muted"') if told else ''
    return f'<li>{t(*subject, "strong")}<p>{t(*history)}</p>{told_line}{t(*restore, "button", "type=\"button\" class=\"act\"")}</li>'

chooser_en, chooser_ar = data.ME
done = ('''<div data-state="done"><div class="columns"><div class="main-col">'''
        + card('Both decided', 'حُسم الاختلافان', t('In the report’s history', 'في سجل التقرير', 'p', 'class="muted"') + '<ul class="outcomes">'
               + entry(count_subject,
                       (f'{mine_count} replaced by {data.THEIRS_COUNT}, chosen by {chooser_en} at {data.RESOLVED_AT}.',
                        f'حلّ العدد {data.THEIRS_COUNT} محل {mine_count}، باختيار {chooser_ar} الساعة {data.RESOLVED_AT}.'),
                       None, (f'Use {mine_count} instead', f'استعمال {mine_count} بدلًا منه'))
               + entry(line_subject,
                       (f'{their_quantity} {unit}, {their_progress}% replaced by {quantity} {unit}, {progress}%, chosen by {chooser_en} at {data.RESOLVED_AT}.',
                        f'حلّ {quantity} {unit_ar}، {progress}% محل {their_quantity} {unit_ar}، {their_progress}%، أدخلها مهندس الموقع الثاني. اختارها {chooser_ar} الساعة {data.RESOLVED_AT}.'),
                       (f'{author_en} is told that their value was replaced.', 'يصل إشعار إلى مهندس الموقع الثاني بأن قيمته استُبدلت.'),
                       (f'Use {their_quantity} {unit} instead', f'استعمال {their_quantity} {unit_ar} بدلًا منه'))
               + '</ul>' + t('2 photos are uploading.', 'جارٍ رفع صورتين.', 'p', 'class="muted" role="status"'))
        + bar(t('Back to the report', 'العودة إلى التقرير', 'button', 'type="button" class="primary"'))
        + '</div><aside class="side-col"></aside></div></div>')

count_versions = lambda state, chosen: versions(f'version-{state}', mine_count, data.THEIRS_COUNT, changed_by, chosen)
body = (head('Choose a version', 'اختاروا النسخة', report, badge('Upload paused', 'الرفع متوقف', 'warn', 'default chosen second deleted'))
        + f'<p class="sub">{when(data.TODAY)}</p>'
        + screen('default', 1, count_subject, count_versions('default', ''), '', count_decision, labour_context(), changed_notice())
        + screen('chosen', 1, count_subject, count_versions('chosen', 'theirs'), 'theirs', count_decision, labour_context(), changed_notice())
        + screen('second', 2, line_subject, versions('version-second', line_value(quantity, progress), line_value(their_quantity, their_progress), changed_by, ''),
                 '', line_decision, work_context(), changed_notice())
        + screen('deleted', 0, count_subject, versions('version-deleted', mine_count, t('Deleted', 'محذوف'), deleted_by, ''),
                 '', deleted_decision, labour_context(), DELETED_NOTICE)
        + done)
page('conflict.html', 'Offline conflict', 'report', body, styles=('lists.css',))
