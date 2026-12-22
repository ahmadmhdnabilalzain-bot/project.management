"""My Work for the three parties: what waits for me, and what I wait for from others."""
from datetime import timedelta

import data
from parts import badge, button, card, columns, head, page, rows
from ui import b, fmt, fmt_ar, t

TODAY = data.TODAY
AL_NOOR, ATLAS = ('Al Noor', 'النور'), ('Atlas', 'أطلس')

def date_text(day):
    return fmt(day), fmt_ar(day)

def due(day):
    """Colour means late or due today. Every other date is plain."""
    en, ar = date_text(day)
    if day < TODAY:
        return t(f'Overdue · {en}', f'متأخر · {ar}', 'span', 'class="badge bad"')
    if day == TODAY:
        return t('Due today', 'تستحق اليوم', 'span', 'class="badge warn"')
    return t(f'Due {en}', f'تستحق {ar}', 'span', 'class="date muted"')

def item(kind, ref, action, context, day, href='#'):
    """One row: the verb first, then what it is about, then the date."""
    what = f'<a href="{href}">{t(*action)}</a>'
    meta = f'{t(*kind)}{f" · {b(ref)}" if ref else ""} · {t(*context)}'
    side = due(day) if day else t('No due date', 'بلا موعد', 'span', 'class="muted"')
    return (f'data-due="{day.isoformat() if day else ""}"' + (' data-late' if day and day < TODAY else ''), what, meta, side)

def waiting(kind, ref, action, holder, since, day):
    """A record I sent: who holds it now and since when."""
    what = f'<a href="#">{t(*action)}</a>'
    days = (TODAY - since).days
    held = ('since today', 'منذ اليوم') if not days else (f'for {days} day{"s" if days > 1 else ""}', f'منذ {days} أيام' if days > 2 else ('منذ يومين' if days == 2 else 'منذ يوم'))
    meta = f'{t(*kind)} · {b(ref)} · {t(f"With {holder[0]} {held[0]}", f"لدى {holder[1]} {held[1]}")}'
    return ('data-late' if day < TODAY else '', what, meta, due(day))

def groups(items):
    buckets = [('late', 'Overdue', 'متأخرة', lambda d: d and d < TODAY), ('today', 'Today', 'اليوم', lambda d: d == TODAY),
               ('later', 'Coming up', 'القادمة', lambda d: d and d > TODAY), ('none', 'No due date', 'بلا موعد', lambda d: d is None)]
    out = ''
    for key, en, ar, match in buckets:
        chosen = [row for row, day in items if match(day)]
        if chosen:
            out += f'<section class="panel group-list" data-group="{key}"><h2>{t(en, ar)}<span class="muted">{len(chosen)}</span></h2>{rows(chosen)}</section>'
    return out

def update(en, ar, when_en, when_ar, unread=False):
    mark = '<span class="unread" aria-hidden="true"></span>' + t('Unread', 'غير مقروء', 'span', 'class="sr"') if unread else ''
    return f'<li>{mark}<div>{t(en, ar)}{t(when_en, when_ar, "span", "class=\"meta\"")}</div></li>'

def screen(file, mine, theirs, updates, *, host):
    """`mine` are (row, due date); `theirs` are rows."""
    tabs = [('default empty', 'For me', 'لي', len(mine)), ('waiting', 'Waiting on others', 'بانتظار الآخرين', len(theirs))]
    def views(pressed):
        out = ''.join(f'<button type="button" class="quiet" aria-pressed="{str(i == pressed).lower()}" data-go="{"default" if i == 0 else "waiting"}">{t(en, ar)} <span class="n">{n}</span></button>'
                      for i, (_, en, ar, n) in enumerate(tabs))
        return f'<div class="views">{out}</div>'
    switch = ('<div class="filters">' + f'<div data-state="default empty">{views(0)}</div><div data-state="waiting">{views(1)}</div>'
              + button('Delegated to me', 'المفوَّضة إليّ', 'quiet', 'aria-pressed="false"') + '</div>')
    feed = card('Updates', 'آخر المستجدات', f'<ul class="feed">{updates}</ul>', button('All updates', 'كل المستجدات', 'act'))
    main = (f'<div data-state="default">{groups(mine)}</div>'
            f'<div data-state="waiting"><section class="panel group-list">{rows(theirs)}</section></div>'
            f'<div class="panel empty" data-state="empty">{t("Nothing waits for you", "لا شيء بانتظاركم", "h2")}'
            + t('New work appears here the moment a record reaches you.', 'تظهر الأعمال الجديدة هنا فور وصول أي سجل إليكم.', 'p')
            + button(f'See {len(theirs)} waiting on others', f'عرض {len(theirs)} بانتظار الآخرين', 'act', 'data-go="waiting"') + '</div>')
    page(file, 'My work', 'work', head('My work', 'مهامي', t(fmt(TODAY), fmt_ar(TODAY), 'span', 'class="muted"')) + switch + columns(main, feed), host=host)

def mine(*specs):
    return [(item(*spec), spec[4]) for spec in specs]

days = lambda n: TODAY + timedelta(days=n)

# ---------- the main contractor ----------
screen('work.html', mine(
    (('NCR', 'عدم مطابقة'), 'NCR-MT-0011', ('Send the cause and action for the unsupported cable tray', 'أرسلوا السبب والإجراء لحامل الكابلات غير المدعّم'), ('You answer for Desert MEP', 'تردّون عن الصحراء للأعمال الكهروميكانيكية'), days(-4), '../site/ncr.html'),
    (('Staff documents', 'وثائق العاملين'), None, ('Renew an expired work permit', 'جدّدوا تصريح عمل منتهيًا'), ('Gulf Formwork · one person blocked from site', 'الخليج للقوالب · عامل ممنوع من دخول الموقع'), days(-3), 'person.html'),
    (('NCR', 'عدم مطابقة'), 'NCR-MT-0012', ('Report the repair of column C4 as done', 'أبلغوا بإتمام إصلاح العمود C4'), ('Honeycombing, major', 'تعشيش، جسيمة'), TODAY, '../site/ncr.html'),
    (('Daily report', 'التقرير اليومي'), 'DSR-MT-20261222-ALNOOR', ('Submit today’s report by 18:00', 'أرسلوا تقرير اليوم قبل 18:00'), ('Draft, 97 on site', 'مسودة، 97 في الموقع'), TODAY, '../site/report.html'),
    (('Attendance', 'الحضور'), None, ('Review 4 scans and entries', 'راجعوا 4 عمليات مسح وإدخال'), ('They do not count yet', 'لا تُحتسب بعد'), TODAY, 'review.html'),
    (('Inspection', 'طلب فحص'), 'WIR-MT-0048', ('Be ready for the Level 6 slab inspection', 'استعدوا لفحص بلاطة الطابق السادس'), ('Hold point, 10:00', 'نقطة إيقاف، 10:00'), days(1), '../site/inspection.html'),
    (('RFI', 'طلب معلومات'), 'RFI-MT-0019', ('Read the answer on the lift pit depth', 'اقرأوا الرد على عمق حفرة المصعد'), ('Answered by Atlas', 'ردّت عليه أطلس'), None),
), [
    waiting(('Daily report', 'التقرير اليومي'), 'DSR-MT-20261221-ALNOOR', ('Counter-signature of 21 December', 'التوقيع المقابل ليوم 21 ديسمبر'), ATLAS, days(-1), days(1)),
    waiting(('Submittal', 'طلب اعتماد'), 'SUB-MT-0031', ('Review of the waterproofing material', 'مراجعة مادة العزل المائي'), ATLAS, days(-6), days(-1)),
    waiting(('NCR', 'عدم مطابقة'), 'NCR-MT-0010', ('Re-inspection of the blockwork', 'إعادة فحص أعمال البلوك'), ATLAS, days(-2), days(2)),
], ''.join([
    update('Atlas approved inspection WIR-MT-0047', 'اعتمدت أطلس طلب الفحص WIR-MT-0047', '40 minutes ago', 'قبل 40 دقيقة', True),
    update('Safety training of one person expires in 6 days', 'ينتهي تدريب السلامة لأحد العاملين خلال 6 أيام', 'Today, 07:00', 'اليوم، 07:00', True),
    update('A value you entered on a daily report was replaced', 'استُبدلت قيمة أدخلتموها في تقرير يومي', 'Yesterday', 'أمس'),
]), host=False)

# ---------- the consultant ----------
screen('work-consultant.html', mine(
    (('Submittal', 'طلب اعتماد'), 'SUB-MT-0031', ('Review the waterproofing material', 'راجعوا مادة العزل المائي'), ('From Al Noor Contracting', 'من النور للمقاولات'), days(-1)),
    (('NCR', 'عدم مطابقة'), 'NCR-MT-0010', ('Check the blockwork repair', 'تحققوا من إصلاح أعمال البلوك'), ('Reported as rectified', 'أُبلغ بمعالجته'), days(2), '../site/ncr.html'),
    (('Daily report', 'التقرير اليومي'), 'DSR-MT-20261221-ALNOOR', ('Counter-sign the report of 21 December', 'وقّعوا بالمقابل على تقرير 21 ديسمبر'), ('95 on site', '95 في الموقع'), days(1), '../site/report-client.html'),
    (('Inspection', 'طلب فحص'), 'WIR-MT-0048', ('Inspect the Level 6 slab reinforcement', 'افحصوا تسليح بلاطة الطابق السادس'), ('Hold point, 10:00', 'نقطة إيقاف، 10:00'), days(1), '../site/inspection.html'),
), [
    waiting(('NCR', 'عدم مطابقة'), 'NCR-MT-0011', ('Cause and action for the cable tray', 'السبب والإجراء لحامل الكابلات'), AL_NOOR, days(-7), days(-4)),
    waiting(('NCR', 'عدم مطابقة'), 'NCR-MT-0012', ('Repair of column C4', 'إصلاح العمود C4'), AL_NOOR, days(-5), TODAY),
], ''.join([
    update('Al Noor submitted the daily report of 21 December', 'أرسلت النور التقرير اليومي ليوم 21 ديسمبر', 'Yesterday, 17:40', 'أمس، 17:40', True),
    update('An inspection was requested for 23 December, 10:00', 'طُلب فحص يوم 23 ديسمبر الساعة 10:00', 'Yesterday', 'أمس'),
]), host=True)

# ---------- the client side ----------
screen('work-client.html', mine(
    (('Payment claim', 'مطالبة دفع'), 'PC-MT-0004', ('Confirm your step on payment claim 4', 'أكّدوا خطوتكم في مطالبة الدفع 4'), ('From Al Noor Contracting', 'من النور للمقاولات'), days(7)),
    (('Variation', 'أمر تغيير'), 'VAR-MT-0004', ('Decide on the added roof drainage', 'قرّروا بشأن تصريف السطح المضاف'), ('Recommended by Atlas', 'بتوصية من أطلس'), days(3)),
    (('Material sample', 'عيّنة مادة'), 'MS-MT-0012', ('Choose the lobby stone finish', 'اختاروا تشطيب حجر الردهة'), ('Three samples on the table', 'ثلاث عيّنات معروضة'), TODAY),
), [
    waiting(('Decision', 'قرار'), 'VAR-MT-0003', ('Price and time effect of the facade change', 'أثر تغيير الواجهة على السعر والمدة'), ATLAS, days(-4), days(3)),
], ''.join([
    update('A site visit by the authority is booked, 28 to 30 December', 'حُجزت زيارة للجهة المختصة من 28 إلى 30 ديسمبر', 'Today, 09:15', 'اليوم، 09:15', True),
    update('Atlas counter-signed the daily report of 19 December', 'وقّعت أطلس بالمقابل على تقرير 19 ديسمبر', 'Yesterday', 'أمس'),
]), host=True)
