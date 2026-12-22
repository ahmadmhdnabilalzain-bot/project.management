"""The one source of the demo figures. gen.py renders it and check.py verifies the pages."""
from datetime import date, datetime, timedelta

TODAY = date(2026, 12, 22)

# Companies on site. The subcontractors are record-only: no login (L-061).
MAIN, SUB_CIVIL, SUB_MEP = 'main', 'civil', 'mep'
COMPANIES = {
    MAIN: ('Al Noor Contracting', 'النور للمقاولات'),
    SUB_CIVIL: ('Gulf Formwork', 'الخليج للقوالب'),
    SUB_MEP: ('Desert MEP', 'الصحراء للأعمال الكهروميكانيكية'),
}

# company, trade en, trade ar, headcount
MANPOWER = [
    (MAIN, 'Site supervision', 'الإشراف الموقعي', 6),
    (MAIN, 'General labour', 'عمال عموميون', 24),
    (SUB_CIVIL, 'Carpenters', 'نجارون', 18),
    (SUB_CIVIL, 'Steel fixers', 'حدادو تسليح', 22),
    (SUB_CIVIL, 'Concrete crew', 'طاقم صب الخرسانة', 9),
    (SUB_MEP, 'Electricians', 'كهربائيون', 11),
    (SUB_MEP, 'Plumbers', 'سبّاكون', 7),
]

# category en, category ar, units working, hours, units idle
EQUIPMENT = [
    ('Tower crane', 'رافعة برجية', 1, 9, 0),
    ('Concrete pump', 'مضخة خرسانة', 1, 4, 0),
    ('Telehandler', 'رافعة تلسكوبية', 2, 7, 1),
]

# Yesterday's counts, in MANPOWER order: what "Copy from yesterday" brings in.
YESTERDAY = [6, 23, 18, 22, 8, 11, 7]

# location, activity en, activity ar, capture times of its photos
WORK = [
    ('L06', 'Slab reinforcement, grids A to C', 'تسليح البلاطة، المحاور A إلى C', ('07:52', '09:40', '11:48')),
    ('L05', 'Blockwork, toilet core', 'أعمال البلوك، دورات المياه', ('08:35', '14:05')),
    ('B01', 'Chilled water pipe supports', 'دعامات أنابيب المياه المبرَّدة', ('10:57',)),
]

# Typed by the author: R1 ships only the manual weather adapter, so a reason is mandatory.
WEATHER = {'min': 17, 'max': 27, 'humidity': 58, 'wind': 21,
           'reason': ('Read from the site weather station at 07:00.', 'قراءة محطة الطقس في الموقع عند 07:00.')}
STOP_REASON = ('Crane stopped for wind from 13:10 to 13:50.', 'توقفت الرافعة بسبب الرياح من 13:10 إلى 13:50.')
# quantity, unit en, unit ar, progress added (%), in WORK order
QUANTITIES = [(4.2, 't', 'طن', 12), (38, 'm²', 'م²', 6), (14, 'nr', 'عدد', 5)]
HINDRANCE = ('Crane stopped for wind, 13:10 to 13:50', 'توقفت الرافعة بسبب الرياح من 13:10 إلى 13:50')
# visiting organisation en, ar, purpose en, ar, headcount
VISITORS = [('Atlas Consultants', 'أطلس للاستشارات', 'Slab walk', 'جولة على البلاطة', 2),
            ('Harbour Developments', 'هاربر للتطوير', 'Progress visit', 'زيارة متابعة', 3)]

SUBMIT_DUE = '18:00'
# day, people on site, state. Days the site worked (Saturday included, not Sunday), newest first.
# Deadlines in working days follow the tenant calendar, whose default weekend is Saturday and Sunday.
PREVIOUS = [(date(2026, 12, 21), 95, 'submitted'), (date(2026, 12, 19), 64, 'countersigned'), (date(2026, 12, 18), 92, 'countersigned'),
            (date(2026, 12, 17), 96, 'locked'), (date(2026, 12, 16), 90, 'locked')]
# What the offline report has not sent yet. The queue lines must count exactly what is marked.
PENDING_PHOTOS = [(0, 2), (2, 0)]  # (work line, photo)
PENDING_COUNT = (MAIN, 'General labour')
OFFLINE_QUEUE = [('1 labour count', 'عدد عمالة واحد'), ('2 photos', 'صورتان')]

# Inspection request
WIR = 'WIR-MT-0048'
WIR_SUBMITTED = datetime(2026, 12, 22, 7, 40)
WIR_SLOT = datetime(2026, 12, 23, 10, 0)
WIR_NOTICE_HOURS = 8
WORK_DAY = (7, 17)  # site working hours
# text en, text ar, requester answer, note en, note ar
CHECKLIST = [
    ('Bar sizes and spacing match the current drawing', 'أقطار وتباعد التسليح مطابقة للمخطط الساري', 'yes', '', ''),
    ('Lap lengths as specified', 'أطوال الوصلات حسب المواصفة', 'yes', '', ''),
    ('Concrete cover spacers in place', 'كراسي الغطاء الخرساني في مكانها', 'yes', '', ''),
    ('Openings and sleeves fixed and trimmed', 'الفتحات والأكمام مثبتة ومدعَّمة', 'yes', '', ''),
    ('Formwork level, clean and oiled', 'القوالب مستوية ونظيفة ومدهونة', 'yes', '', ''),
    ('Post-tension ducts checked', 'فحص مجاري الشد اللاحق', 'na', 'This slab has no post-tensioning', 'لا يوجد شد لاحق في هذه البلاطة'),
]

# The consultant's one finding: a minor item, so the point can be released with an action (design 04).
FINDING_ITEM = 4  # index in CHECKLIST
FINDING_ANSWER = 'no'
FINDING_COMMENT = ('Offcuts and tie wire left in the formwork near grid B.', 'قصاصات حديد وسلك ربط داخل القوالب قرب المحور B.')
FINDING_ACTION = ('Clear the offcuts and tie wire at grid B before the pour.', 'أزيلوا القصاصات وسلك الربط عند المحور B قبل الصب.')

# Non-conformance report
NCR = 'NCR-MT-0012'
# The stored values of the design (04-quality section 2.6).
CAUSES = [('material', 'Material', 'المواد'), ('method', 'Method', 'أسلوب العمل'), ('workmanship', 'Workmanship', 'جودة التنفيذ'),
          ('design', 'Design', 'التصميم'), ('supervision', 'Supervision', 'الإشراف'), ('equipment', 'Equipment', 'المعدات'),
          ('environment', 'Environment', 'الظروف المحيطة'), ('documentation', 'Documentation', 'المستندات')]
DISPOSITIONS = [('rework', 'Rework', 'إعادة التنفيذ'), ('repair', 'Repair', 'إصلاح'), ('use_as_is', 'Use as is', 'قبول على حاله'), ('reject', 'Reject', 'رفض')]
CAUSE, DISPOSITION = 'workmanship', 'repair'
NCR_ISSUED = date(2026, 12, 16)
NCR_ACKNOWLEDGED = date(2026, 12, 17)
NCR_ACK_WORKING_DAYS = 2
NCR_PLAN_WORKING_DAYS = 3  # severity major
CAPA_DUE = date(2026, 12, 27)

# Registers. Today's report and PREVIOUS are the daily reports; one day was entered late.
LATE_ENTRY = date(2026, 12, 16)
# Every state of each record, once: the badges and the filters are both built from these tables, and
# check.py compares them with the designs. key is the design's state name; value is (en, ar, tone).
REPORT_STATUS = {
    'draft': ('Draft', 'مسودة', ''), 'submitted': ('Submitted', 'مُرسَل', 'info'), 'returned': ('Returned', 'مُعاد', 'warn'),
    'countersigned': ('Countersigned', 'موقَّع بالمقابل', 'ok'), 'locked': ('Locked', 'مقفل', ''),
}
INSPECTION_STATUS = {
    'Draft': ('Draft', 'مسودة', ''), 'Submitted': ('Submitted', 'مُرسَل', 'info'), 'Returned': ('Returned', 'مُعاد', 'warn'),
    'Scheduled': ('Scheduled', 'مجدول', 'info'), 'Approved': ('Approved', 'معتمد', 'ok'),
    'ApprovedWithComments': ('Approved with comments', 'معتمد مع ملاحظات', 'warn'), 'Rejected': ('Rejected', 'مرفوض', 'bad'),
    'NCRRaised': ('NCR raised', 'صدر تقرير عدم مطابقة', 'bad'), 'Closed': ('Closed', 'مغلق', ''), 'Cancelled': ('Cancelled', 'ملغى', ''),
}
# NCR status is shown neutral: on that register colour means late.
NCR_STATUS = {
    'Draft': ('Draft', 'مسودة', ''), 'Issued': ('Issued', 'صادر', ''), 'Acknowledged': ('Acknowledged', 'تم الإقرار', ''),
    'RCAProposed': ('RCA proposed', 'اقتُرح تحليل السبب', ''), 'Accepted': ('Accepted', 'مقبول', ''),
    'Rectified': ('Rectified', 'تمت المعالجة', ''), 'ReInspection': ('Re-inspection', 'إعادة الفحص', ''),
    'Closed': ('Closed', 'مغلق', ''), 'EffectivenessChecked': ('Effectiveness checked', 'تم التحقق من الفاعلية', ''),
    'Void': ('Void', 'ملغى', ''),
}

# ref, title en, ar, place en, ar, slot, status key, hold point
INSPECTIONS = [
    (WIR, 'Level 6 slab reinforcement', 'تسليح بلاطة الطابق السادس', 'Level 6', 'الطابق السادس', WIR_SLOT, 'Scheduled', True),
    ('WIR-MT-0047', 'Blockwork, toilet core', 'أعمال البلوك، دورات المياه', 'Level 5', 'الطابق الخامس', datetime(2026, 12, 21, 9, 0), 'Approved', False),
    ('WIR-MT-0046', 'Waterproofing, wet areas', 'العزل المائي للمناطق الرطبة', 'Level 4', 'الطابق الرابع', datetime(2026, 12, 18, 11, 0), 'Rejected', True),
    ('WIR-MT-0045', 'Chilled water pipe supports', 'دعامات أنابيب المياه المبرَّدة', 'Basement 1', 'القبو الأول', datetime(2026, 12, 17, 14, 0), 'ApprovedWithComments', False),
    ('WIR-MT-0044', 'Column reinforcement', 'تسليح الأعمدة', 'Level 5', 'الطابق الخامس', datetime(2026, 12, 16, 8, 0), 'Closed', True),
]
# ref, title en, ar, severity, responsible company, status key, due (None once nothing is due)
NCRS = [
    (NCR, 'Column C4 honeycombing', 'تعشيش في العمود C4', 'major', MAIN, 'Acknowledged', date(2026, 12, 22)),
    ('NCR-MT-0011', 'Cable tray fixed without approved supports', 'حامل كابلات مثبت دون دعامات معتمدة', 'minor', SUB_MEP, 'Issued', date(2026, 12, 18)),
    ('NCR-MT-0010', 'Blockwork out of plumb', 'جدار بلوك غير رأسي', 'minor', MAIN, 'Rectified', date(2026, 12, 24)),
    ('NCR-MT-0009', 'Formwork props not braced', 'دعامات القوالب دون تربيط', 'major', SUB_CIVIL, 'Closed', None),
]

# Offline conflict: the value typed on this phone without a signal, and the value now on the server.
MINE_AT, THEIRS_AT = '11:50', '12:05'
OTHER_AUTHOR = ('Al Noor, second site engineer', 'النور، مهندس الموقع الثاني')
THEIRS_COUNT = 26  # General labour
THEIRS_LINE = (3.8, 10)  # quantity and progress of the first work line
ME = ('Al Noor, site engineer', 'النور، مهندس الموقع')  # who resolves the conflict
RESOLVED_AT = '12:10'

def people(company):
    return sum(n for c, *_, n in MANPOWER if c == company)

def total_people():
    return sum(n for *_, n in MANPOWER)

def add_working_days(start, count):
    """Working days are Monday to Friday."""
    day = start
    while count:
        day += timedelta(days=1)
        count -= day.weekday() < 5
    return day

def working_hours(start, end):
    hours, day = 0.0, start.date()
    while day <= end.date():
        if day.weekday() < 5:
            opens = datetime(day.year, day.month, day.day, WORK_DAY[0])
            closes = datetime(day.year, day.month, day.day, WORK_DAY[1])
            hours += max((min(end, closes) - max(start, opens)).total_seconds(), 0) / 3600
        day += timedelta(days=1)
    return hours
