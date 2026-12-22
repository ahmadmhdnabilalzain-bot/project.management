"""The one source of the demo figures. gen.py and sheet.py render it; check.py verifies the pages."""
import pathlib
import sys
from datetime import date, timedelta

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent / 'shared'))
from ui import fmt  # noqa: E402,F401  (re-exported for gen.py and check.py)

TODAY = date(2026, 12, 22)

# Days the design allows per step (design 02 section 3 and the chain table).
CONTRACTOR_WORKING_DAYS = 2
SHOP_AND_MATERIAL_DAYS = 14  # calendar
METHOD_DAYS = 7  # calendar
CLIENT_DAYS = 7  # calendar, a demo project setting

def d(s):
    """'10-12' -> 10 December 2026."""
    day, month = s.split('-')
    return date(2026, int(month), int(day))

def due(since, allowed):
    return since + timedelta(days=allowed)

def working_days(start, end):
    """Working days (Monday to Friday) after `start`, up to and including `end`."""
    return sum((start + timedelta(days=i)).weekday() < 5 for i in range(1, (end - start).days + 1))

# The submittal on the reviewer's screen.
FOCUS = 'SUB-MT-SHD-0014'
FOCUS_SUBMITTED = d('08-12')
FOCUS_FORWARDED = d('10-12')

# number, title en, title ar, kind, revision, holder, since, allowed calendar days (None: closed
# or returned), review code.
SUBMITTALS = [
    ('SUB-MT-MS-0007', 'Facade access method', 'أسلوب الوصول إلى الواجهة', 'method', 'R0', 'consultant', d('08-12'), METHOD_DAYS, ''),
    ('SUB-MT-MAS-0031', 'Fire-rated door sets', 'أطقم الأبواب المقاومة للحريق', 'material', 'R1', 'consultant', d('05-12'), SHOP_AND_MATERIAL_DAYS, ''),
    (FOCUS, 'Level 5 toilet core', 'دورات مياه الطابق الخامس', 'shop', 'R1', 'consultant', FOCUS_FORWARDED, SHOP_AND_MATERIAL_DAYS, ''),
    ('SUB-MT-RAMS-0004', 'Tower crane lifting', 'رفع الأحمال بالرافعة البرجية', 'rams', 'R0', 'consultant', d('18-12'), METHOD_DAYS, ''),
    ('SUB-MT-SHD-0015', 'Lift shaft openings', 'فتحات بئر المصعد', 'shop', 'R0', 'consultant', d('14-12'), SHOP_AND_MATERIAL_DAYS, ''),
    ('SUB-MT-MAS-0033', 'Roof insulation boards', 'ألواح عزل السطح', 'material', 'R0', 'consultant', d('16-12'), SHOP_AND_MATERIAL_DAYS, ''),
    ('SUB-MT-SHD-0017', 'Level 6 slab openings', 'فتحات بلاطة الطابق السادس', 'shop', 'R0', 'consultant', d('21-12'), SHOP_AND_MATERIAL_DAYS, ''),
    ('SUB-MT-MAS-0029', 'Porcelain floor tiles', 'بلاط البورسلان للأرضيات', 'material', 'R0', 'client', d('17-12'), CLIENT_DAYS, 'B'),
    ('SUB-MT-SHD-0012', 'Entrance canopy steel', 'هيكل مظلة المدخل', 'shop', 'R1', 'client', d('21-12'), CLIENT_DAYS, 'A'),
    ('SUB-MT-SHD-0011', 'Basement waterproofing', 'العزل المائي للقبو', 'shop', 'R2', 'contractor', d('12-12'), None, 'C'),
    ('SUB-MT-MS-0006', 'Raft concrete pour', 'صب خرسانة اللبشة', 'method', 'R1', 'contractor', d('09-12'), None, 'C'),
    ('SUB-MT-MAS-0026', 'Sanitary fixtures', 'الأدوات الصحية', 'material', 'R0', 'contractor', d('07-12'), None, 'B'),
    ('SUB-MT-MAS-0024', 'Chilled water pipe insulation', 'عزل أنابيب المياه المبرَّدة', 'material', 'R0', 'contractor', d('02-12'), None, 'A'),
    ('SUB-MT-SHD-0009', 'Stair core reinforcement', 'تسليح نواة الدرج', 'shop', 'R1', 'contractor', d('30-11'), None, 'A'),
]

# Revisions of the drawing on the drawing screen, newest first: code, date, purpose.
ONE_DRAWING = 'MT-AR-L05-202'
REVISIONS = [('C02', d('12-12'), 'construction'), ('C01', d('30-11'), 'construction'),
             ('P02', d('18-11'), 'coordination'), ('P01', d('02-11'), 'comment')]

# number, title en, title ar, discipline index, revision, status, location, open RFIs, updated.
DRAWINGS = [
    ('MT-AR-L05-201', 'Level 5 floor plan', 'مسقط الطابق الخامس', 0, 'C02', 'current', 'L05', 1, d('15-12')),
    (ONE_DRAWING, 'Level 5 toilet core layout', 'مخطط دورات مياه الطابق الخامس', 0, REVISIONS[0][0], 'current', 'L05', 0, REVISIONS[0][1]),
    ('MT-ST-L05-110', 'Level 5 slab reinforcement', 'تسليح بلاطة الطابق الخامس', 1, 'C01', 'current', 'L05', 0, d('10-12')),
    ('MT-ME-B01-034', 'Basement chilled water layout', 'مخطط المياه المبرَّدة في القبو', 2, 'P03', 'shared', 'B01', 2, d('09-12')),
    ('MT-EL-L12-007', 'Level 12 small power', 'مقابس الطابق الثاني عشر', 3, 'P01', 'wip', 'L12', 0, d('08-12')),
    ('MT-AR-L00-012', 'Ground floor reflected ceiling', 'الأسقف المستعارة للطابق الأرضي', 0, 'C03', 'current', 'L00', 0, d('07-12')),
    ('MT-ST-ROF-301', 'Roof parapet details', 'تفاصيل دروة السطح', 1, 'P02', 'shared', 'ROOF', 1, d('02-12')),
    ('MT-ME-L03-021', 'Level 3 drainage', 'الصرف الصحي للطابق الثالث', 2, 'C01', 'current', 'L03', 0, d('28-11')),
    ('MT-AR-L01-101', 'Level 1 partition layout', 'قواطع الطابق الأول', 0, 'C02', 'current', 'L01', 0, d('26-11')),
    ('MT-EL-B01-002', 'Main switch room layout', 'غرفة لوحة التوزيع الرئيسية', 3, 'C01', 'current', 'B01', 1, d('25-11')),
    ('MT-ST-B02-004', 'Sump pit details', 'تفاصيل حفرة التجميع', 1, 'C02', 'current', 'B02', 0, d('22-11')),
    ('MT-ME-ROF-040', 'Roof plant layout', 'مخطط معدات السطح', 2, 'P01', 'shared', 'ROOF', 3, d('19-11')),
    ('MT-AR-L00-018', 'Lobby wall finishes', 'تشطيبات جدران الردهة', 0, 'P02', 'wip', 'L00', 0, d('16-11')),
    ('MT-EL-L05-051', 'Level 5 lighting', 'إنارة الطابق الخامس', 3, 'C01', 'current', 'L05', 0, d('12-11')),
]

# The toilet core, in millimetres. Chains run between outer faces and wall centre lines.
MM_PER_UNIT = 12.5
WALL, PARTITION = 200, 100
CHAIN_X = [200, 2000, 2100, 2100, 1800, 200]
CHAIN_Y = [200, 2650, 1200, 1250, 200]
GRID_X = [4200, 4000]  # grids 3, 4, 5
GRID_Y = [5300]  # grids C, B
OVERALL_X, OVERALL_Y = 8400, 5500
