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
    'foreman': ('Foreman', 'رئيس عمال'), 'labour': ('General labourer', 'عامل عمومي'),
    'carpenter': ('Carpenter', 'نجار'), 'fixer': ('Steel fixer', 'حداد تسليح'),
    'electrician': ('Electrician', 'كهربائي'), 'crane': ('Crane operator', 'مشغّل رافعة'),
}

# Named people. Every name is invented. Held by the main contractor: its own staff and, because
# subcontractors are record-only (L-061, RULINGS section 14), theirs.
# key: (name en, name ar, company, role, status, the one thing to act on en, ar, due)
PEOPLE = {
    'p01': ('Sami Darwish', 'سامي درويش', SUB_CIVIL, 'fixer', 'blocked', 'Work permit expired', 'انتهى تصريح العمل', TODAY - timedelta(days=3)),
    'p02': ('Ravi Menon', 'رافي مينون', MAIN, 'crane', 'blocked', 'Crane operator certificate missing', 'شهادة مشغّل الرافعة غير موجودة', None),
    'p03': ('Imran Qureshi', 'عمران قريشي', SUB_MEP, 'foreman', 'conditional', 'Lifting supervisor certificate expires', 'تنتهي شهادة مشرف الرفع', TODAY + timedelta(days=6)),
    'p04': ('Joel Santos', 'جويل سانتوس', MAIN, 'labour', 'cleared', 'Medical fitness expires', 'تنتهي اللياقة الطبية', TODAY + timedelta(days=24)),
    'p05': ('Omar Khalil', 'عمر خليل', MAIN, 'foreman', 'cleared', 'Health insurance expires', 'ينتهي التأمين الصحي', TODAY + timedelta(days=52)),
    'p06': ('Arjun Nair', 'أرجون ناير', SUB_CIVIL, 'carpenter', 'cleared', '', '', None),
    'p07': ('Bilal Hamdan', 'بلال حمدان', SUB_CIVIL, 'carpenter', 'cleared', '', '', None),
    'p08': ('Nikhil Das', 'نيخيل داس', SUB_MEP, 'electrician', 'cleared', '', '', None),
    'p09': ('Karim Aziz', 'كريم عزيز', SUB_CIVIL, 'fixer', 'cleared', '', '', None),
    'p10': ('Dev Patel', 'ديف باتيل', SUB_MEP, 'electrician', 'cleared', '', '', None),
}
STATUS = {'blocked': ('Blocked', 'ممنوع', 'bad'), 'conditional': ('Conditional', 'مشروط', 'warn'), 'cleared': ('Cleared', 'مسموح', 'ok')}

# Everyone on the project by company and status, present today or not: 104 people, 97 of them present,
# and the 2 blocked are not among them. A client or consultant sees only counts like these.
STATUS_COUNTS = {MAIN: {'cleared': 30, 'conditional': 2, 'blocked': 1},
                 SUB_CIVIL: {'cleared': 49, 'conditional': 2, 'blocked': 1},
                 SUB_MEP: {'cleared': 18, 'conditional': 1, 'blocked': 0}}


def host_rows(by_company, threshold=5):
    """What a client or consultant may list, from a count per company (spec 06, AC-56).

    A company at the threshold or above has its own row. Smaller ones are pooled as
    "other employers", shown only if the pool reaches the threshold. Returns the rows, the total
    (always the sum of the rows) and whether anyone was left out, never how many."""
    rows = {key: n for key, n in by_company.items() if n >= threshold}
    pool = sum(n for n in by_company.values() if n < threshold)
    if pool >= threshold:
        rows['other'] = pool
    return rows, sum(rows.values()), 0 < pool < threshold


# A cell smaller than this is pooled or withheld, so a count never points at one person.
THRESHOLD = 5

# Required documents by role, from the built catalogue of staff-and-company-documents.md (Dubai,
# expatriate). Columns follow MATRIX_ROLES. B blocks, C conditional, A advisory, '-' not asked.
MATRIX_ROLES = ['labour', 'carpenter', 'fixer', 'electrician', 'crane', 'foreman']
# name en, name ar, basis, status category, severity per role
MATRIX = [
    ('Passport', 'جواز السفر', 'practice', 'right_to_work', 'BBBBBB'),
    ('Residence visa', 'تأشيرة الإقامة', 'practice', 'right_to_work', 'BBBBBB'),
    ('Emirates ID', 'الهوية الإماراتية', 'law', 'right_to_work', 'BBBBBB'),
    ('Work permit', 'تصريح العمل', 'law', 'right_to_work', 'BBBBBB'),
    ('Medical fitness', 'اللياقة الطبية', 'law', 'right_to_work', 'BBBBBB'),
    ('Health insurance', 'التأمين الصحي', 'law', 'insurance', 'BBBBBB'),
    ('Unemployment insurance', 'التأمين ضد التعطل', 'law', 'insurance', 'AAAAAA'),
    ('Employment contract', 'عقد العمل', 'practice', 'none', 'AAAAAA'),
    ('Crane operator certificate', 'شهادة مشغّل الرافعة', 'practice', 'competency', '----B-'),
    ('Driving licence', 'رخصة القيادة', 'unverified', 'none', '----A-'),
    ('Lifting supervisor certificate', 'شهادة مشرف الرفع', 'practice', 'competency', '-----C'),
    ('First aid certificate', 'شهادة الإسعافات الأولية', 'practice', 'competency', '-----A'),
    ('Site safety certificate (IOSH)', 'شهادة السلامة (IOSH)', 'practice', 'competency', '-----A'),
    ('Electrician competency card', 'بطاقة كفاءة الكهربائي', 'unverified', 'competency', '---A--'),
    ('MEWP operator certificate', 'شهادة مشغّل رافعة الأفراد', 'unverified', 'competency', '---A--'),
]
HEALTH = {'Medical fitness', 'Health insurance'}


def required(job):
    """The requirement rows of one role: (name en, name ar, category, severity)."""
    column = MATRIX_ROLES.index(job)
    return [(en, ar, category, codes[column]) for en, ar, _, category, codes in MATRIX if codes[column] != '-']


# What one person (p01) has on file: state and expiry per required document.
ON_FILE = {
    'Passport': ('valid', date(2029, 4, 11)),
    'Residence visa': ('valid', date(2027, 8, 2)),
    'Emirates ID': ('valid', date(2027, 8, 2)),
    'Work permit': ('expired', TODAY - timedelta(days=3)),
    'Medical fitness': ('valid', date(2027, 7, 14)),
    'Health insurance': ('expiring', TODAY + timedelta(days=41)),
    'Unemployment insurance': ('missing', None),
    'Employment contract': ('valid', None),
}


def unmet(job, category=None):
    """The blocking documents p01 lacks: exactly what has to be fixed before entry."""
    return [(en, ar) for en, ar, kind, severity in required(job)
            if severity == 'B' and ON_FILE[en][0] in ('expired', 'missing') and category in (None, kind)]


DOC_STATE = {'valid': ('Valid', 'سارية', 'ok'), 'expiring': ('Expiring', 'تقترب من الانتهاء', 'warn'),
             'expired': ('Expired', 'منتهية', 'bad'), 'missing': ('Missing', 'غير موجودة', 'bad')}

# The renewals watch of the employing organisation: (days from today, type en, ar, person key or None)
RENEWALS = [
    (-3, 'Work permit', 'تصريح العمل', 'p01'), (-1, 'Scaffold inspection certificate', 'شهادة فحص السقالات', None),
    (6, 'Lifting supervisor certificate', 'شهادة مشرف الرفع', 'p03'), (24, 'Medical fitness', 'اللياقة الطبية', 'p04'),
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

SEVERITY = {'B': ('Blocks', 'يمنع', 'bad'), 'C': ('Condition', 'شرط', 'warn'), 'A': ('Advice', 'توصية', '')}
BASIS = {'law': ('Law', 'قانون'), 'practice': ('Practice', 'عرف مهني'), 'unverified': ('Not verified', 'غير متحقق منه')}

# On site now by company and trade. The same people as the daily report, at 14:20.
LEFT = {(SUB_MEP, 'Plumbers'): 3}
ON_SITE = [(company, en, ar, LEFT.get((company, en), count)) for company, en, ar, count in site.MANPOWER]
PRESENT_TODAY = site.total_people()
ON_SITE_TOTAL = sum(n for *_, n in ON_SITE)

def on_site(company):
    return sum(n for c, *_, n in ON_SITE if c == company)

# Deployed but not present today, by trade. With these, deployed matches STATUS_COUNTS.
ABSENT = [(MAIN, 'General labour', 'عمال عموميون', 3), (SUB_CIVIL, 'Carpenters', 'نجارون', 3),
          (SUB_MEP, 'HVAC technicians', 'فنيو التكييف', 1)]


def trades(company):
    """(name en, name ar, on site now, deployed) for every trade a company has on the project."""
    cells = {en: [ar, 0, 0] for c, en, ar, _ in ABSENT if c == company}
    for c, en, ar, present in site.MANPOWER:
        if c == company:
            cells[en] = [ar, LEFT.get((c, en), present), present]
    for c, en, _, away in ABSENT:
        if c == company:
            cells[en][2] += away
    return [(en, ar, now, deployed) for en, (ar, now, deployed) in cells.items()]


def pool_trades(company):
    """Which trades another party reads by name, and which are pooled as "other trades".

    The threshold counts people deployed (named-people-privacy.md section 5). A smaller trade goes
    into the pool, and the pool takes the next smallest trades until it holds five."""
    shown = sorted((t for t in trades(company) if t[3] >= THRESHOLD), key=lambda t: -t[3])
    pool = [t for t in trades(company) if t[3] < THRESHOLD]
    while pool and sum(t[3] for t in pool) < THRESHOLD and shown:
        pool.append(shown.pop())
    return shown, pool


def shown_trades(company):
    """The cells a host reads: (name en, name ar, on site), and the pooled figure or None."""
    shown, pool = pool_trades(company)
    return [(en, ar, now) for en, ar, now, _ in shown], sum(t[2] for t in pool) if pool else None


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
