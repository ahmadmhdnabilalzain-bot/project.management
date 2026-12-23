#!/usr/bin/env python3
"""Writes docs/design/demo-seed/32-provisional-showcase-people.yaml for the showcase screens.

Deterministic: the same seed gives the same file. Every name is invented. The 40 workers of file 06
and the staff positions keep their ids and names; this adds what the screens show about them and
140 more labourers. Run it again after a change and commit the result.
"""

from __future__ import annotations

import json
import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import check_demo_seed as seed_check  # noqa: E402

SEED_DIR = Path(__file__).resolve().parents[1] / "docs" / "design" / "demo-seed"
OUTPUT = SEED_DIR / "32-provisional-showcase-people.yaml"
# What the screens load, one file for each kind of viewer, so that names never reach a party that
# may only read counts. Written from the same data; run prettier on it afterwards.
VIEWS = Path(__file__).resolve().parents[1] / "apps" / "web" / "src" / "features" / "showcase" / "people" / "data"
LABOURERS = 180
DAYS = 30

# (nationality, share of the site, first names, family names), each name as (English, Arabic).
POOLS = [
    ("IN", 35, "Arjun:أرجون Ravi:رافي Suresh:سوريش Manoj:مانوج Vikram:فيكرام Deepak:ديباك Anil:أنيل Rajesh:راجيش Sanjay:سانجاي Prakash:براكاش Harish:هاريش Naveen:نافين",
     "Nair:ناير Pillai:بيلاي Sharma:شارما Verma:فيرما Iyer:آير Menon:مينون Yadav:ياداف Reddy:ريدي Kurian:كوريان Joshi:جوشي Das:داس Thomas:توماس"),
    ("PK", 20, "Imran:عمران Bilal:بلال Kashif:كاشف Waqas:وقاص Faisal:فيصل Shahid:شاهد Naeem:نعيم Adnan:عدنان Tariq:طارق Usman:عثمان",
     "Khan:خان Mehmood:محمود Akhtar:أختر Qureshi:قريشي Butt:بت Rafiq:رفيق Anwar:أنور Sabir:صابر Nawaz:نواز Aslam:أسلم"),
    ("BD", 20, "Rahim:رحيم Karim:كريم Jahid:زاهد Sohel:سهيل Mamun:مأمون Rubel:روبل Nasir:ناصر Shakil:شكيل Habib:حبيب Liton:ليتون",
     "Uddin:الدين Hossain:حسين Miah:ميا Sarker:ساركر Alam:علم Sheikh:شيخ Molla:ملا Bhuiyan:بهويان Kabir:كبير Talukder:تالوكدر"),
    ("NP", 12, "Bikash:بيكاش Dipendra:ديبيندرا Sunil:سونيل Ramesh:راميش Kiran:كيران Santosh:سانتوش Prem:بريم Nabin:نابين",
     "Thapa:ثابا Gurung:غورونغ Tamang:تامانغ Rai:راي Magar:ماغار Shrestha:شريستا Adhikari:أديكاري Karki:كاركي"),
    ("EG", 6, "Mostafa:مصطفى Hany:هاني Sherif:شريف Tamer:تامر Walid:وليد Ashraf:أشرف",
     "Fawzy:فوزي Zaki:زكي Ragab:رجب Shawky:شوقي Nagy:ناجي Lotfy:لطفي"),
    ("LK", 4, "Nuwan:نووان Chaminda:تشاميندا Ruwan:روان Kasun:كاسون Lahiru:لاهيرو",
     "Perera:بيريرا Fernando:فرناندو Silva:سيلفا Bandara:باندارا Jayasinghe:جاياسينغ"),
    ("PH", 3, "Rodel:روديل Jomar:جومار Arnel:أرنيل Rommel:روميل Jayson:جايسون",
     "Santos:سانتوس Reyes:رييس Cruz:كروز Dizon:ديزون Manalo:مانالو"),
]

# trade: (Arabic, certificate type or "", works at height)
TRADES = {
    "General labourer": ("عامل عام", "", False),
    "Mason": ("بنّاء", "", True),
    "Carpenter": ("نجار", "", True),
    "Steel fixer": ("حدّاد تسليح", "", True),
    "Scaffolder": ("عامل سقالات", "C-SCAFFOLD", True),
    "Tower crane operator": ("مشغّل رافعة برجية", "C-CRANE", True),
    "Rigger": ("عامل ربط الأحمال", "C-RIGGER", True),
    "Welder": ("لحّام", "C-WELDER", False),
    "Electrician": ("كهربائي", "C-ELEC", False),
    "Plumber": ("سبّاك", "", False),
    "Pipefitter": ("فني تركيب أنابيب", "", False),
    "HVAC technician": ("فني تكييف", "", False),
    "Duct fabricator": ("فني مجاري هواء", "", False),
    "Fire systems technician": ("فني أنظمة حريق", "C-FIRE", False),
    "Lift installer": ("فني مصاعد", "", True),
    "Glazing installer": ("فني زجاج وواجهات", "", True),
    "MEWP operator": ("مشغّل منصة رفع", "C-MEWP", True),
    "Waterproofing applicator": ("فني عزل مائي", "", True),
    "Electrical foreman": ("مراقب أعمال الكهرباء", "C-ELEC", False),
    "Electrician's helper": ("مساعد كهربائي", "", False),
    "Ceiling fixer": ("فني أسقف معلّقة", "", True),
}

# company: (labourers on site in all, trades of the ones added here)
COMPANIES = {
    "gc-ironbark": (62, ["General labourer"] * 4 + ["Mason"] * 3 + ["Carpenter"] * 3 + ["Steel fixer"] * 3 + ["Scaffolder"] * 2 + ["Rigger", "Welder", "Tower crane operator"]),
    "mep-palmcool": (30, ["Electrician"] * 3 + ["HVAC technician"] * 3 + ["Pipefitter", "Plumber", "Duct fabricator", "Welder", "General labourer"]),
    "dom-emberline-fire": (12, ["Fire systems technician"] * 3 + ["Pipefitter", "Welder"]),
    "dom-quillon-hvac": (14, ["HVAC technician"] * 3 + ["Duct fabricator", "General labourer"]),
    "dom-bluewren-plumbing": (13, ["Plumber"] * 3 + ["Pipefitter", "General labourer"]),
    "dom-amberfield-boards": (11, ["Electrical foreman", "Electrician's helper"] + ["Electrician"] * 6),
    "nsc-skyhollow-lifts": (7, ["Lift installer"] * 3 + ["Electrician"]),
    "dom-glasswing-facade": (13, ["Glazing installer"] * 3 + ["MEWP operator", "Scaffolder", "General labourer"]),
    "dom-tidemark-wp": (10, ["Waterproofing applicator"] * 3 + ["General labourer"]),
    "dom-meadowlark-ceilings": (8, ["Ceiling fixer"] * 3 + ["General labourer"]),
}

CAMPS = [("camp-a", "Camp A, north blocks", "السكن العمالي أ، المباني الشمالية"),
         ("camp-b", "Camp B, central blocks", "السكن العمالي ب، المباني الوسطى"),
         ("camp-c", "Camp C, south blocks", "السكن العمالي ج، المباني الجنوبية")]

def pairs(text: str) -> list[tuple[str, str]]:
    return [tuple(item.split(":", 1)) for item in text.split()]  # type: ignore[misc]


def quote(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def inline(fields: dict) -> str:
    def render(value):
        if isinstance(value, list):
            return "[" + ", ".join(render(v) for v in value) + "]"
        return str(value) if isinstance(value, int) else quote(value)

    return "{ " + ", ".join(f"{key}: {render(value)}" for key, value in fields.items()) + " }"


class Names:
    def __init__(self, rng: random.Random, taken: set[str]):
        self.rng = rng
        self.taken = set(taken)
        self.pools = {code: (pairs(first), pairs(last)) for code, _, first, last in POOLS}
        self.weights = [(code, share) for code, share, _, _ in POOLS]

    def nationality(self) -> str:
        codes, shares = zip(*self.weights)
        return self.rng.choices(codes, weights=shares)[0]

    def person(self, nationality: str) -> tuple[str, str]:
        first, last = self.pools[nationality]
        while True:
            given, family = self.rng.choice(first), self.rng.choice(last)
            english = f"{given[0]} {family[0]}"
            if english not in self.taken:
                self.taken.add(english)
                return english, f"{given[1]} {family[1]}"


# The Arabic of every name part that files 06 gives in English only.
ARABIC = {
    "Abdullah": "عبدالله", "Abernathy": "أبرناثي", "Abernethy": "أبرنيثي", "Adeyemi": "أديمي",
    "Al-Rahmani": "الرحماني", "Anders": "أندرس", "Anouk": "أنوك", "Anselm": "أنسيلم", "Ashworth": "آشوورث",
    "Bastian": "باستيان", "Beatrix": "بياتريكس", "Bellamy": "بيلامي", "Bergstrom": "بيرغستروم",
    "Bettina": "بيتينا", "Boateng": "بواتينغ", "Bondarenko": "بوندارينكو", "Brahim": "إبراهيم",
    "Brandt": "برانت", "Brennan": "برينان", "Bruno": "برونو", "Calderon": "كالديرون",
    "Castellan": "كاستيلان", "Castellano": "كاستيلانو", "Castellanos": "كاستيلانوس", "Corin": "كورين",
    "Cormac": "كورماك", "Cortez": "كورتيز", "Costa": "كوستا", "Cyrus": "سايروس", "Dalia": "داليا",
    "Dario": "داريو", "Darius": "داريوس", "Delacroix": "ديلاكروا", "Delphine": "دلفين", "Demir": "دمير",
    "Dina": "دينا", "Dmitri": "دميتري", "Dragomir": "دراغومير", "Dunmore": "دنمور", "Eamon": "إيمون",
    "Eastwood": "إيستوود", "Eklund": "إكلوند", "Elmasry": "المصري", "Elodie": "إلودي", "Emeka": "إيميكا",
    "Eriksson": "إريكسون", "Fadi": "فادي", "Fairweather": "فيرويذر", "Farah": "فرح", "Farida": "فريدة",
    "Faris": "فارس", "Farouk": "فاروق", "Fergus": "فيرغس", "Ferreira": "فيريرا", "Fischer": "فيشر",
    "Fitzgerald": "فيتزجيرالد", "Fontaine": "فونتين", "Galina": "غالينا", "Gideon": "جدعون",
    "Greco": "غريكو", "Greta": "غريتا", "Gutierrez": "غوتيريز", "Haddad": "حداد", "Halvorsen": "هالفورسن",
    "Hamid": "حامد", "Hana": "هناء", "Hargrave": "هارغريف", "Haruna": "هارونا", "Hosseini": "حسيني",
    "Ibarra": "إيبارا", "Ibrahim": "إبراهيم", "Ignatius": "إغناتيوس", "Ilse": "إلسه", "Ines": "إيناس",
    "Ingrid": "إنغريد", "Iris": "إيريس", "Ivanova": "إيفانوفا", "Iyer": "آير", "Janine": "جانين",
    "Jasmine": "ياسمين", "Joon": "جون", "Jorgensen": "يورغنسن", "Jovanovic": "يوفانوفيتش", "Karim": "كريم",
    "Karimi": "كريمي", "Karlsson": "كارلسون", "Kasimir": "كازيمير", "Katya": "كاتيا", "Kemal": "كمال",
    "Kiara": "كيارا", "Kingsley": "كينغزلي", "Kowalczyk": "كوفالتشيك", "Kowalski": "كوفالسكي",
    "Lamont": "لامونت", "Lars": "لارس", "Leyla": "ليلى", "Lindgren": "ليندغرين", "Lindqvist": "ليندكفيست",
    "Linnea": "لينيا", "Lockhart": "لوكهارت", "Lucia": "لوسيا", "Maddox": "مادوكس", "Mahfouz": "محفوظ",
    "Marek": "ماريك", "Margit": "مارغيت", "Mbeki": "مبيكي", "Mei-Lin": "مي-لين", "Mira": "ميرا",
    "Montrose": "مونتروز", "Moussa": "موسى", "Mustafa": "مصطفى", "Mwangi": "موانجي", "Nadia": "نادية",
    "Nakamura": "ناكامورا", "Nasser": "ناصر", "Nightingale": "نايتنغيل", "Nikolai": "نيكولاي",
    "Nilsson": "نيلسون", "Noor": "نور", "Novak": "نوفاك", "Novakovic": "نوفاكوفيتش", "Nuru": "نورو",
    "Okafor": "أوكافور", "Omar": "عمر", "Ortega": "أورتيغا", "Oskar": "أوسكار", "Ostrowski": "أوستروفسكي",
    "Otto": "أوتو", "Oyelaran": "أويلاران", "Oyelowo": "أويلوو", "Papadakis": "باباداكيس", "Pavel": "بافل",
    "Pemberton": "بيمبرتون", "Petra": "بترا", "Petrenko": "بيترينكو", "Petrovic": "بتروفيتش",
    "Philippa": "فيليبا", "Popescu": "بوبيسكو", "Prisha": "بريشا", "Priya": "بريا", "Quayle": "كويل",
    "Quentin": "كوينتين", "Quraishi": "قريشي", "Qureshi": "قريشي", "Rafael": "رافائيل", "Rahimi": "رحيمي",
    "Rania": "رانيا", "Rashid": "راشد", "Reema": "ريما", "Reyes": "رييس", "Rinaldi": "رينالدي",
    "Rousseau": "روسو", "Rurik": "روريك", "Salazar": "سالازار", "Salma": "سلمى", "Sami": "سامي",
    "Sandoval": "ساندوفال", "Saskia": "ساسكيا", "Selim": "سليم", "Shevchenko": "شيفتشينكو", "Soren": "سورين",
    "Sorensen": "سورنسن", "Stanhope": "ستانهوب", "Stellan": "ستيلان", "Sunniva": "سونيفا",
    "Takahashi": "تاكاهاشي", "Tamsin": "تامسين", "Tanaka": "تاناكا", "Tariq": "طارق", "Thorne": "ثورن",
    "Tomas": "توماس", "Trevelyan": "تريفليان", "Uddin": "الدين", "Ulla": "أولا", "Ulloa": "أويوا",
    "Ulrich": "أولريش", "Uma": "أوما", "Ursula": "أورسولا", "Vaclav": "فاتسلاف", "Vanterpool": "فانتربول",
    "Vasquez": "فاسكيز", "Viktor": "فيكتور", "Volkov": "فولكوف", "Voss": "فوس", "Wanjiru": "وانجيرو",
    "Wendell": "وندل", "Whitfield": "ويتفيلد", "Whitlock": "ويتلوك", "Wilhelm": "فيلهلم", "Xavi": "تشافي",
    "Ximena": "خيمينا", "Ximenes": "خيمينيس", "Yannick": "يانيك", "Yara": "يارا", "Yardley": "ياردلي",
    "Yasmin": "ياسمين", "Yorke": "يورك", "Yusra": "يسرى", "Yusuf": "يوسف", "Zaid": "زيد", "Zdenek": "زدينيك",
    "Zeno": "زينو", "Zielinski": "جيلينسكي", "Zora": "زورا",
}


def arabic_of(name: str) -> str:
    return " ".join(ARABIC[part] for part in name.split())


def expiry(rng: random.Random, state: str) -> int:
    return {"expired": rng.randint(-25, -2), "soon": rng.randint(3, 29), "later": rng.randint(31, 90),
            "valid": rng.randint(95, 700)}[state]


# The papers of one two-year cycle: they are issued together and run out together.
CYCLE = ("eid", "visa", "permit", "medical")
# What stops a person at the gate once it has run out. The one rule: `model.ts` holds the same list.
GATE = (*CYCLE, "insurance", "induction_valid", "access")


def stopped_from(documents: dict) -> int | None:
    """The first day a gate paper ran out, if one has."""
    lapsed = [documents[key] for key in GATE if documents.get(key, 0) < 0]
    return min(lapsed) if lapsed else None


def attendance(rng: random.Random, start_day: int, blocked_from: int | None) -> str:
    """One letter for each of the last 30 site days (Monday to Saturday), oldest first: P present,
    L late, A absent, X blocked at the gate, "-" not yet on the project. The other days are
    calendar days from today, and six site days make a week of seven."""
    letters = []
    for site_day in range(-(DAYS - 1), 1):
        day = round(site_day * 7 / 6)
        if day < start_day:
            letters.append("-")
        elif blocked_from is not None and day > blocked_from:
            letters.append("X")
        else:
            letters.append(rng.choices("PLA", weights=(90, 5, 5))[0])
    return "".join(letters)


# Position titles and departments of 06 in Arabic, for the organisation chart.
TITLES_AR = {
    'Civil and structural inspector': 'مفتش مدني وإنشائي',
    'Client project manager': 'مدير المشروع لدى المالك',
    'Client technical engineer': 'المهندس الفني لدى المالك',
    'Construction manager': 'مدير التنفيذ',
    'Contracts and legal manager': 'مدير العقود والشؤون القانونية',
    'Cost controller': 'مراقب التكاليف',
    'Design manager': 'مدير التصميم',
    'Design manager and resident engineer': 'مدير التصميم والمهندس المقيم',
    'Developer representative': 'ممثل المطوّر',
    'Document controller, QA/QC': 'مسؤول ضبط الوثائق والجودة',
    'Development director': 'مدير التطوير',
    'Document controller': 'مسؤول ضبط الوثائق',
    'Executive sponsor': 'الراعي التنفيذي',
    'Finance manager': 'المدير المالي',
    'Foreman': 'مراقب عمال',
    'HSE manager': 'مدير الصحة والسلامة والبيئة',
    'HSE officer': 'مسؤول الصحة والسلامة',
    'Lead quantity surveyor': 'كبير مسّاحي الكميات',
    'Lead structural engineer': 'كبير المهندسين الإنشائيين',
    'MEP QA/QC engineer': 'مهندس ضبط جودة الأعمال الكهروميكانيكية',
    'MEP design manager': 'مدير التصميم الكهروميكانيكي',
    'MEP document controller': 'مسؤول وثائق الأعمال الكهروميكانيكية',
    'MEP inspector': 'مفتش الأعمال الكهروميكانيكية',
    'MEP project manager': 'مدير مشروع الأعمال الكهروميكانيكية',
    'MEP site engineer': 'مهندس موقع كهروميكانيك',
    'MEP timekeeper and HR officer': 'مسؤول الدوام والموارد البشرية (كهروميكانيك)',
    'PMC project director': 'مدير المشروع لدى استشاري الإدارة',
    'PMC project manager': 'مدير أعمال استشاري الإدارة',
    'Planning engineer': 'مهندس التخطيط',
    'Principal MEP engineer': 'كبير مهندسي الكهروميكانيك',
    'Principal in charge': 'الشريك المسؤول',
    'Programme and planning manager': 'مدير البرنامج الزمني والتخطيط',
    'Project director': 'مدير أول المشروع',
    'Project manager': 'مدير المشروع',
    'QA/QC engineer': 'مهندس ضبط الجودة',
    'Quantity surveyor': 'مسّاح كميات',
    'Resident MEP engineer': 'المهندس المقيم للأعمال الكهروميكانيكية',
    'Resident engineer': 'المهندس المقيم',
    'Senior architect': 'كبير المعماريين',
    'Site engineer': 'مهندس الموقع',
    'Storekeeper and timekeeper': 'أمين المخزن ومسؤول الدوام',
    'Subcontract project manager': 'مدير مشروع المقاول من الباطن',
    'Surveyor': 'مسّاح',
}
DEPARTMENTS_AR = {
    'Commercial': 'التجاري',
    'Construction': 'التنفيذ',
    'Contracts': 'العقود',
    'Cost and contracts': 'التكاليف والعقود',
    'Cost control': 'مراقبة التكاليف',
    'Design': 'التصميم',
    'Document control': 'ضبط الوثائق',
    'Executive': 'الإدارة التنفيذية',
    'Finance': 'المالية',
    'HSE': 'الصحة والسلامة',
    'Human resources': 'الموارد البشرية',
    'MEP design': 'التصميم الكهروميكانيكي',
    'MEP supervision': 'الإشراف الكهروميكانيكي',
    'Management': 'الإدارة',
    'Planning': 'التخطيط',
    'Project management': 'إدارة المشروع',
    'Quality': 'الجودة',
    'Site': 'الموقع',
    'Site engineering': 'هندسة الموقع',
    'Stores': 'المخازن',
    'Structural design': 'التصميم الإنشائي',
    'Supervision': 'الإشراف',
    'Technical': 'الفني',
}


def write_views(parts: dict, showcase: dict) -> None:
    data = showcase["provisional_showcase_people"]
    organisation = parts["06-provisional-organisation.yaml"]["provisional_organisation"]
    companies = parts["02-parties.yaml"]["companies"]
    documents = parts["07-provisional-staff-documents.yaml"]["provisional_staff_documents"]
    record_only = {"nominated_subcontractor", "domestic_subcontractor", "supplier", "testing_lab", "authority"}
    # The main contractor of the project holds the people of record-only companies, as in the roster seed.
    main = "gc-ironbark"
    facts = {
        "mainContractorId": main,
        "companies": [{"id": c["id"], "name": c["name"], "partyType": c["party_type"],
                       "hasLogin": c["party_type"] not in record_only,
                       "isMainContractor": c["party_type"] == "main_contractor"} for c in companies],
        "camps": data["camps"],
        "trades": data["trades"],
        # People the programme planned on site, by the week, the last one being this week.
        "plannedByWeek": [168, 176, 184, 190, 196],
    }
    holder = {c["id"]: c["id"] if c["hasLogin"] else main for c in facts["companies"]}
    existing = {w["id"]: w for w in organisation["workers"]}
    workers = []
    for row in data["workers"]:
        base = existing.get(row["worker"], {})
        expiry_keys = ("eid", "passport", "visa", "permit", "medical", "insurance", "induction_valid",
                       "certificate", "height", "access")
        workers.append({
            "id": row["worker"], "companyId": row["company"], "trade": row["trade"],
            "name": row.get("name") or base["person"], "nameAr": row["name_ar"],
            "nationality": row["nationality"], "camp": row["camp"], "startDay": row["start_day"],
            "inductionDay": row["induction_day"], "supervisorId": row["supervisor"],
            "firstAider": row["first_aider"] == "yes",
            "documents": {key: row[key] for key in expiry_keys if key in row},
            "attendance": row["attendance"],
        })

    staff_rows = {row["position"]: row for row in data["staff"]}
    chart, own = [], {}
    for position in organisation["positions"]:
        row = staff_rows[position["id"]]
        chart.append({"id": position["id"], "companyId": position["company"], "title": position["title"],
                      "titleAr": TITLES_AR[position["title"]], "department": position["department"],
                      "departmentAr": DEPARTMENTS_AR[position["department"]], "name": position["person"],
                      "nameAr": row["name_ar"], "reportsTo": position["reports_to"] or ""})
        own.setdefault(position["company"], []).append({
            "id": position["id"], "nationality": row["nationality"], "startDay": row["start_day"],
            "inductionDay": row["induction_day"], "attendance": row["attendance"],
            "documents": [{"type": d["type"], "number": d["number"], "day": d["expiry_day"]}
                          for d in documents["staff_documents"] if d["holder"] == position["id"]],
        })

    registers = {}
    for worker in workers:
        registers.setdefault(holder[worker["companyId"]], []).append(worker)

    # Company documents: everyone on the project may read a company's flags (which document, until
    # when), never its number or file; the number is in the view of the company that holds it.
    # Where the showcase tells another story than 07: Ironbark's workmen's compensation ran out (as on
    # the bonds page), and its renewal was asked for. The client should see the app catch it.
    # The developer's own trade licence is in date; a contractor's (Palmcool's) is the one that ran out.
    moved = {("gc-ironbark", "O-INS-WORKER"): {"expiry_day": -15, "renewal_asked_day": -18},
             ("dev-cedar-plateau", "O-TRADE"): {"expiry_day": 212}}
    company_documents = [{**d, **moved.get((d["company"], d["type"]), {})}
                         for d in documents["company_documents"]]
    # A UAE VAT registration does not run out: it has no day, and its number is on every tax invoice.
    def dated(d: dict) -> dict:
        if d["type"] == "O-VAT":
            return {}
        asked = {"renewalAskedDay": d["renewal_asked_day"]} if "renewal_asked_day" in d else {}
        return {"day": d["expiry_day"], **asked}

    flags = [{"companyId": d["company"], "type": d["type"], **dated(d),
              **({"number": d["number"]} if d["type"] == "O-VAT" else {})}
             for d in company_documents]
    held_documents = {}
    for d in company_documents:
        held_documents.setdefault(holder[d["company"]], []).append(
            {"id": d["id"], "companyId": d["company"], "type": d["type"], "number": d["number"], **dated(d)})

    VIEWS.mkdir(parents=True, exist_ok=True)
    write = lambda name, value: (VIEWS / name).write_text(
        json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    write("facts.json", facts)
    write("chart.json", chart)
    write("company-flags.json", flags)
    for company, held in held_documents.items():
        write(f"company-documents-{company}.json", held)
    for company, staff in own.items():
        write(f"staff-{company}.json", staff)
    for company, held in registers.items():
        ids = {w["id"] for w in held}
        write(f"register-{company}.json", {
            "workers": held,
            "trainings": [{**t, "attendees": [a for a in t["attendees"] if a in ids]} for t in data["trainings"]],
            "proRequests": [r for r in data["pro_requests"] if r["worker"] in ids],
        })


def main() -> int:
    rng = random.Random(20261224)
    parts = {p.name: seed_check.parse_yaml(p.read_text(encoding="utf-8"), p.name)
             for p in sorted(SEED_DIR.glob("*.yaml")) if p != OUTPUT}
    organisation = parts["06-provisional-organisation.yaml"]["provisional_organisation"]
    existing, positions = organisation["workers"], organisation["positions"]
    names = Names(rng, {w["person"] for w in existing} | {p["person"] for p in positions})

    supervisors: dict[str, list[str]] = {}
    for position in positions:
        title = position["title"].lower()
        if "foreman" in title or "site engineer" in title or "construction manager" in title:
            supervisors.setdefault(position["company"], []).append(position["id"])

    people = [(w["id"], w["company"], w["trade"], w["person"], arabic_of(w["person"]), names.nationality())
              for w in existing]
    number = len(existing)
    for company, (total, added_trades) in COMPANIES.items():
        here = sum(1 for w in existing if w["company"] == company)
        for index in range(total - here):
            number += 1
            nationality = names.nationality()
            english, arabic = names.person(nationality)
            people.append((f"wrk-{number:03d}", company, added_trades[index % len(added_trades)],
                           english, arabic, nationality))
    assert len(people) == LABOURERS, len(people)

    # Who is in which state, chosen once so the counts are exact.
    order = [p[0] for p in people]
    rng.shuffle(order)
    expired, soon, later = set(order[:6]), set(order[6:26]), set(order[26:50])
    first_aiders = set(order[50:62])

    lines = [
        "# PROVISIONAL: what the showcase screens show about people (pull request #400). Written by",
        "# scripts/generate_showcase_people.py: change the script, not this file. Every name is invented.",
        "# Each *_day field is whole days from the clone day. In a worker row the fields eid, passport, visa,",
        "# permit (labour card), medical, insurance, induction_valid, certificate, height (work at height)",
        "# and access (access card) are the expiry days of those documents; a number is 999-<kind>-<id>.",
        "# attendance: one letter for each of the last 30 site days, oldest first (P present, L late, A absent,",
        "# X blocked at the gate, - not yet on the project).",
        "provisional_showcase_people:",
        "  camps:",
    ]
    lines += [f"    - {inline({'id': i, 'name': en, 'name_ar': ar})}" for i, en, ar in CAMPS]
    lines.append("  trades:")
    lines += [f"    - {inline({'name': name, 'name_ar': ar, 'certificate': cert or 'none', 'height': 'yes' if high else 'no'})}"
              for name, (ar, cert, high) in TRADES.items()]

    lines.append("  workers:")
    # Who the PRO renews for: the paper that is running out, or has; and one renewal already done.
    renewable: dict[str, tuple[str, int]] = {}
    lapsed: dict[str, tuple[str, int]] = {}
    renewed_worker = next(i for i in order[50:] if i not in first_aiders)
    for worker_id, company, trade, english, arabic, nationality in people:
        start_day = rng.randint(-330, -35) if rng.random() > 0.08 else rng.randint(-20, -2)
        _, certificate, high = TRADES[trade]
        state = "expired" if worker_id in expired else "soon" if worker_id in soon else "later" if worker_id in later else "valid"
        cycle_end = rng.randint(95, 725)
        documents = {"insurance": rng.randint(95, 365), "induction_valid": start_day + 365}
        if certificate:
            documents["certificate"] = rng.randint(95, 700)
        if high:
            documents["height"] = rng.randint(95, 700)
        if state != "valid":
            lapsing = rng.choice(["cycle"] * 4 + [k for k in ("insurance", "certificate", "height") if k in documents])
            day = expiry(rng, state)
            if lapsing == "cycle":
                cycle_end = day
            else:
                documents[lapsing] = day
            if state == "soon" and lapsing in ("cycle", "insurance"):
                renewable[worker_id] = (rng.choice(CYCLE) if lapsing == "cycle" else lapsing, day)
            if state == "expired" and lapsing in ("cycle", "insurance"):
                lapsed[worker_id] = (rng.choice(CYCLE) if lapsing == "cycle" else lapsing, day)
        elif worker_id == renewed_worker:
            cycle_end = 724
        documents.update({key: cycle_end for key in CYCLE})
        documents["access"] = cycle_end
        documents["passport"] = max(cycle_end, 0) + rng.randint(190, 1800)
        row = {"worker": worker_id, "company": company, "trade": trade, "name": english, "name_ar": arabic,
               "nationality": nationality, "camp": rng.choice(CAMPS)[0], "start_day": start_day,
               "induction_day": start_day,
               "supervisor": rng.choice(supervisors.get(company) or supervisors["gc-ironbark"]),
               **documents, "first_aider": "yes" if worker_id in first_aiders else "no",
               "attendance": attendance(rng, start_day, stopped_from(documents))}
        lines.append(f"    - {inline(row)}")

    lines.append("  staff:")
    for position in positions:
        nationality = rng.choices(["AE", "IN", "GB", "LB", "EG", "JO", "PH"], weights=(8, 30, 12, 15, 15, 12, 8))[0]
        start_day = rng.randint(-380, -60)
        row = {"position": position["id"], "name_ar": arabic_of(position["person"]), "nationality": nationality,
               "start_day": start_day, "induction_day": start_day, "induction_valid": start_day + 365 if start_day > -300 else rng.randint(40, 300),
               "attendance": attendance(rng, start_day, None)}
        lines.append(f"    - {inline(row)}")

    lines.append("  trainings:")
    everyone = [p[0] for p in people]
    high_trades = [p[0] for p in people if TRADES[p[2]][2]]
    sessions = [
        ("trn-001", "Site safety induction refresher", "تنشيط التعريف بسلامة الموقع", -21, "pos-gc-hse", everyone, 24),
        ("trn-002", "Work at height and harness inspection", "العمل على ارتفاع وفحص حزام الأمان", -12, "pos-gc-hse", high_trades, 18),
        ("trn-003", "Strong wind and when lifting stops", "الرياح القوية ومتى يتوقف الرفع", -5, "pos-gc-hse", everyone, 30),
        ("trn-004", "Lifting operations toolbox talk", "حديث السلامة لعمليات الرفع", -2, "pos-gc-cm", high_trades, 12),
        ("trn-005", "Fire watch for hot works", "مراقبة الحريق في الأعمال الساخنة", 4, "pos-mep-hse", everyone, 15),
        ("trn-006", "First aid refresher", "تنشيط الإسعافات الأولية", 11, "pos-gc-hse", sorted(first_aiders), 12),
    ]
    for training_id, title, title_ar, day, trainer, pool, size in sessions:
        attendees = sorted(rng.sample(pool, min(size, len(pool))))
        lines.append(f"    - {inline({'id': training_id, 'title': title, 'title_ar': title_ar, 'day': day, 'trainer': trainer, 'attendees': attendees})}")

    lines.append("  pro_requests:")
    waiting = sorted(renewable)
    assert len(waiting) >= 4 and lapsed, "the PRO needs papers that are running out"
    requests = []
    for number_, (status, shared) in enumerate([("in_progress", -4), ("new", -1), ("submitted", -9), ("new", 0)]):
        worker = waiting[number_]
        paper, ends = renewable[worker]
        requests.append({"id": f"proq-{number_ + 1:03d}", "worker": worker, "document": paper, "status": status,
                         "shared_day": shared, "due_day": max(ends - 1, shared + 1)})
    requests.append({"id": "proq-005", "worker": renewed_worker, "document": "visa", "status": "completed",
                     "shared_day": -20, "due_day": -6, "new_day": 724})
    worker = sorted(lapsed)[0]
    paper, ends = lapsed[worker]
    requests.append({"id": "proq-006", "worker": worker, "document": paper, "status": "blocked",
                     "shared_day": min(ends - 9, -11), "due_day": min(ends, -1)})
    for request in requests:
        lines.append(f"    - {inline(request)}")

    OUTPUT.write_text("\n".join(lines) + "\n", encoding="utf-8")
    write_views(parts, seed_check.parse_yaml(OUTPUT.read_text(encoding="utf-8"), OUTPUT.name))
    print(f"{OUTPUT.name}: {len(people)} workers, {len(positions)} staff")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
