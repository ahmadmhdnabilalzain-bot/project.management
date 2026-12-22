"""The one source of the people mock-ups. Companies and headcounts come from the site mock-ups."""
import importlib.util
import pathlib
from datetime import date, timedelta

_path = pathlib.Path(__file__).resolve().parent.parent / 'site' / 'data.py'
_spec = importlib.util.spec_from_file_location('site_data', _path)
site = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(site)

TODAY, COMPANIES, MAIN, SUB_CIVIL, SUB_MEP = site.TODAY, site.COMPANIES, site.MAIN, site.SUB_CIVIL, site.SUB_MEP

ROLES = {
    'supervision': ('Site supervisor', 'مشرف موقع'), 'labour': ('General labourer', 'عامل عمومي'),
    'carpenter': ('Carpenter', 'نجار'), 'fixer': ('Steel fixer', 'حداد تسليح'),
    'electrician': ('Electrician', 'كهربائي'), 'crane': ('Crane operator', 'مشغّل رافعة'),
}

# Named people. Every name is invented. Held by the main contractor: its own staff and, because
# subcontractors are record-only (L-061, RULINGS section 14), theirs.
# key: (name en, name ar, company, role, status, the one thing to act on en, ar, due)
PEOPLE = {
    'p01': ('Sami Darwish', 'سامي درويش', SUB_CIVIL, 'fixer', 'blocked', 'Work permit expired', 'انتهى تصريح العمل', TODAY - timedelta(days=3)),
    'p02': ('Ravi Menon', 'رافي مينون', MAIN, 'crane', 'blocked', 'Crane operator certificate missing', 'شهادة مشغّل الرافعة غير موجودة', None),
    'p03': ('Imran Qureshi', 'عمران قريشي', SUB_MEP, 'electrician', 'conditional', 'Safety training expires', 'ينتهي تدريب السلامة', TODAY + timedelta(days=6)),
    'p04': ('Joel Santos', 'جويل سانتوس', MAIN, 'labour', 'cleared', 'Medical fitness expires', 'تنتهي اللياقة الطبية', TODAY + timedelta(days=24)),
    'p05': ('Omar Khalil', 'عمر خليل', MAIN, 'supervision', 'cleared', 'Health insurance expires', 'ينتهي التأمين الصحي', TODAY + timedelta(days=52)),
    'p06': ('Arjun Nair', 'أرجون ناير', SUB_CIVIL, 'carpenter', 'cleared', '', '', None),
    'p07': ('Bilal Hamdan', 'بلال حمدان', SUB_CIVIL, 'carpenter', 'cleared', '', '', None),
    'p08': ('Nikhil Das', 'نيخيل داس', SUB_MEP, 'electrician', 'cleared', '', '', None),
    'p09': ('Karim Aziz', 'كريم عزيز', SUB_CIVIL, 'fixer', 'cleared', '', '', None),
    'p10': ('Dev Patel', 'ديف باتيل', SUB_MEP, 'electrician', 'cleared', '', '', None),
}
STATUS = {'blocked': ('Blocked', 'ممنوع', 'bad'), 'conditional': ('Conditional', 'مشروط', 'warn'), 'cleared': ('Cleared', 'مسموح', 'ok')}

# Everyone on the project by company and status. A client or consultant sees only counts like these.
STATUS_COUNTS = {MAIN: {'cleared': 27, 'conditional': 2, 'blocked': 1},
                 SUB_CIVIL: {'cleared': 46, 'conditional': 2, 'blocked': 1},
                 SUB_MEP: {'cleared': 17, 'conditional': 1, 'blocked': 0}}
# A cell smaller than this is pooled or withheld, so a count never points at one person.
THRESHOLD = 5

# One person's required documents (p01): type en, ar, state, expiry, masked number, health.
DOCUMENTS = [
    ('Passport', 'جواز السفر', 'valid', date(2029, 4, 11), '••••7042', False),
    ('Residence visa', 'تأشيرة الإقامة', 'valid', date(2027, 8, 2), '••••3318', False),
    ('Emirates ID', 'الهوية الإماراتية', 'valid', date(2027, 8, 2), '••••5560', False),
    ('Work permit', 'تصريح العمل', 'expired', TODAY - timedelta(days=3), '••••9125', False),
    ('Medical fitness', 'اللياقة الطبية', 'valid', date(2027, 7, 14), '', True),
    ('Health insurance', 'التأمين الصحي', 'expiring', TODAY + timedelta(days=41), '••••0087', True),
    ('Employment contract', 'عقد العمل', 'valid', None, '', False),
    ('Unemployment insurance', 'التأمين ضد التعطل', 'missing', None, '', False),
]
DOC_STATE = {'valid': ('Valid', 'سارية', 'ok'), 'expiring': ('Expiring', 'تقترب من الانتهاء', 'warn'),
             'expired': ('Expired', 'منتهية', 'bad'), 'missing': ('Missing', 'غير موجودة', 'bad')}

# The renewals watch of the employing organisation: (days from today, type en, ar, person key or None)
RENEWALS = [
    (-3, 'Work permit', 'تصريح العمل', 'p01'), (-1, 'Scaffold inspection certificate', 'شهادة فحص السقالات', None),
    (6, 'Safety training', 'تدريب السلامة', 'p03'), (24, 'Medical fitness', 'اللياقة الطبية', 'p04'),
    (27, 'Contractor all-risks insurance', 'تأمين أخطار المقاولين', None), (41, 'Health insurance', 'التأمين الصحي', 'p01'),
    (52, 'Health insurance', 'التأمين الصحي', 'p05'), (83, 'Trade licence', 'الرخصة التجارية', None),
]
BANDS = [('expired', 'Expired', 'منتهية', None, -1), ('d7', 'Within 7 days', 'خلال 7 أيام', 0, 7),
         ('d30', 'Within 30 days', 'خلال 30 يومًا', 8, 30), ('d60', 'Within 60 days', 'خلال 60 يومًا', 31, 60),
         ('d90', 'Within 90 days', 'خلال 90 يومًا', 61, 90)]

# Company documents as another party reads them: a valid flag and a date, never a file or a number.
COMPANY_FLAGS = [
    (MAIN, 'Trade licence', 'الرخصة التجارية', True, TODAY + timedelta(days=83)),
    (MAIN, 'Contractor all-risks insurance', 'تأمين أخطار المقاولين', True, TODAY + timedelta(days=27)),
    (SUB_CIVIL, 'Trade licence', 'الرخصة التجارية', True, date(2027, 6, 30)),
    (SUB_MEP, 'Civil defence approval', 'موافقة الدفاع المدني', False, TODAY - timedelta(days=9)),
]

# Required documents by role. B blocks, C conditional, A advisory, '' not asked.
MATRIX_ROLES = ['labour', 'carpenter', 'fixer', 'electrician', 'crane', 'supervision']
MATRIX = [
    ('Passport', 'جواز السفر', 'law', 'BBBBBB'),
    ('Residence visa', 'تأشيرة الإقامة', 'law', 'BBBBBB'),
    ('Work permit', 'تصريح العمل', 'law', 'BBBBBB'),
    ('Medical fitness', 'اللياقة الطبية', 'law', 'BBBBBB'),
    ('Health insurance', 'التأمين الصحي', 'law', 'BBBBBB'),
    ('Safety training', 'تدريب السلامة', 'practice', 'CCCCCC'),
    ('Crane operator certificate', 'شهادة مشغّل الرافعة', 'practice', '    B '),
    ('First aid certificate', 'شهادة الإسعافات الأولية', 'practice', '     C'),
    ('Electrician card', 'بطاقة الكهربائي', 'unverified', '   A  '),
]
SEVERITY = {'B': ('Blocks', 'يمنع', 'bad'), 'C': ('Condition', 'شرط', 'warn'), 'A': ('Advice', 'توصية', '')}
BASIS = {'law': ('Law', 'قانون'), 'practice': ('Practice', 'عرف مهني'), 'unverified': ('Not verified', 'غير متحقق منه')}

# On site now by company and trade. The same people as the daily report, at 14:20.
LEFT = {(SUB_MEP, 'Plumbers'): 3}
ON_SITE = [(company, en, ar, LEFT.get((company, en), count)) for company, en, ar, count in site.MANPOWER]
PRESENT_TODAY = site.total_people()
ON_SITE_TOTAL = sum(n for *_, n in ON_SITE)

def on_site(company):
    return sum(n for c, *_, n in ON_SITE if c == company)

def shown_trades(company):
    """Trade cells another party may read, and whether a pooled cell stands for the rest.

    A cell under the threshold is never shown. The rest is pooled, and the pool takes the smallest
    shown cell until it reaches the threshold, so subtraction from the company total gives nothing."""
    cells = sorted(((en, ar, n) for c, en, ar, n in ON_SITE if c == company), key=lambda cell: -cell[2])
    shown = [cell for cell in cells if cell[2] >= THRESHOLD]
    pooled = sum(n for *_, n in cells) - sum(n for *_, n in shown)
    while pooled and pooled < THRESHOLD and shown:
        pooled += shown.pop()[2]
    return shown, pooled

# Named presence rows (verified events only): person key, time in, gate, assurance.
PRESENCE = [('p04', '06:48', 'Gate 1', 'device'), ('p05', '06:52', 'Gate 1', 'device'), ('p03', '06:58', 'Gate 1', 'qr'),
            ('p07', '07:03', 'Gate 2', 'card'), ('p08', '07:10', 'Gate 2', 'device')]
ASSURANCE = {'device': ('Verified on device', 'تحقق الجهاز', 'ok'), 'qr': ('QR with attendant', 'رمز بحضور المشرف', 'ok'),
             'card': ('Card only', 'بطاقة فقط', ''), 'manual': ('Manual entry', 'إدخال يدوي', 'warn')}
GATES = {'Gate 1': 'البوابة 1', 'Gate 2': 'البوابة 2'}

# Review queue: reason code, title en, ar, what it means en, ar, rows of (person, time, direction, hint, bulk)
REVIEW = [
    ('LIST_STALE', 'Scanned with an old list', 'مسح بقائمة قديمة',
     'The gate had no signal for longer than its list is good for.', 'انقطعت الشبكة عن البوابة مدة أطول من صلاحية قائمتها.',
     [('p06', '07:01', 'in', True), ('p09', '07:04', 'in', True)]),
    ('CLOCK_SKEW', 'Device clock was wrong', 'ساعة الجهاز غير صحيحة',
     'Check the time before you confirm: the device time is kept.', 'تحققوا من الوقت قبل التأكيد: يُعتمد وقت الجهاز.',
     [('p10', '07:12', 'in', False)]),
    ('MANUAL_PENDING_COSIGN', 'Manual entry waiting for a second person', 'إدخال يدوي بانتظار شخص ثانٍ',
     'Whoever entered it cannot confirm it.', 'لا يستطيع من أدخله تأكيده.',
     [('p03', '12:30', 'out', False)]),
]
DIRECTION = {'in': ('In', 'دخول'), 'out': ('Out', 'خروج')}

# Muster: unconfirmed and low-assurance people, by person key, with the reason.
MUSTER_LOW = ['p07']
MUSTER_UNCONFIRMED = [('p06', 'Scanned with an old list', 'مسح بقائمة قديمة'), ('p09', 'Scanned with an old list', 'مسح بقائمة قديمة'),
                      ('p10', 'Device clock was wrong', 'ساعة الجهاز غير صحيحة')]
