// Writes the authority data of the demo showcase (pull request #400). Every record that rests on a
// rule takes its source line from the rule packs, so it cannot be mistyped. All records are
// invented. Run after `pnpm --filter @pm/rules build`: node scripts/generate_showcase_authority.mjs
import { writeFileSync } from 'node:fs';

const load = async (name) =>
  (await import(`../packages/rules/dist/authority/packs/${name}.js`))[
    `${name.toUpperCase()}_AUTHORITY_PACK`
  ];
const rules = new Map();
for (const pack of [await load('dubai'), await load('federal')]) {
  for (const rule of Object.values(pack.rules)) {
    const slug = String(rule.key ?? '').replace(/^authority\.requirement\./, '');
    rules.set(slug, rule.value?.parameters ?? rule.value?.value ?? rule.value);
  }
}
// A citation may name a real body; the showcase writes the general term instead, and leaves out a
// register code that carries the name. The demo never names a real authority (seed deny-list).
const general = (text) =>
  text
    .replace(/Dubai Development Authority/g, 'Development authority')
    .replace(/Dubai Municipality|\bDM\b/g, 'Municipal')
    .replace(/Dubai Civil Defence/g, 'Civil defence')
    .replace(/Dubai Health Authority/g, 'Health authority')
    .replace(/\bDDA\b/g, 'Development authority')
    .replace(/\bDEWA\b/g, 'Utility')
    .replace(/\bRTA\b/g, 'Roads authority')
    .replace(/\bSIRA\b/g, 'Security regulator')
    .replace(/Etihad Water and Electricity/g, 'Federal utility')
    .replace(/\bTDRA\b/g, 'Telecom regulator')
    .replace(/Al Safat/g, 'Green building')
    .replace(/\bDubai\b/g, 'Emirate');
function source(slug) {
  if (slug === null) return null;
  const rule = rules.get(slug);
  if (rule === undefined) throw new Error(`No rule ${slug}`);
  const reference = rule.basis.references[0];
  return {
    instrument: general(rule.basis.instrument),
    article: rule.basis.article === null ? null : general(rule.basis.article),
    register: /-(DDA|DEWA|RTA|SIRA)-/.test(reference) ? null : reference,
    official: rule.mark === 'official_source_named',
  };
}

// General names only: no real authority or utility is named (the seed's deny-list).
const AUTHORITIES = [
  [
    'auth-building-control',
    'Emirate Building Control Authority',
    'هيئة الرقابة على البناء في الإمارة',
  ],
  ['auth-civil-defence', 'Emirate Civil Defence Directorate', 'مديرية الدفاع المدني في الإمارة'],
  ['auth-power-water', 'Emirate Power and Water Utility', 'مرفق الكهرباء والمياه في الإمارة'],
  ['auth-roads', 'Emirate Roads and Transport Department', 'دائرة الطرق والنقل في الإمارة'],
  ['auth-drainage', 'Emirate Drainage and Sewerage Department', 'دائرة الصرف الصحي في الإمارة'],
  ['auth-environment', 'Emirate Environment Department', 'دائرة البيئة في الإمارة'],
  ['auth-telecom', 'Telecom Operator', 'مزوّد خدمات الهاتف والإنترنت'],
  ['auth-aviation', 'Civil Aviation Department', 'دائرة الطيران المدني'],
  ['auth-conformity', 'Product Conformity Body', 'جهة مطابقة المنتجات'],
  ['auth-security', 'Security Systems Regulator', 'الجهة المنظِّمة لأنظمة الأمن'],
  ['auth-developer', 'Master Developer of the district', 'المطوّر الرئيسي للمنطقة'],
];

const DEV = 'dev-cedar-plateau';
const LEAD = 'lead-alder-finch';
const MEPC = 'mepc-cobalt-grove';
const GC = 'gc-ironbark';
const MEP = 'mep-palmcool';

/** One comment or condition, in both languages. */
const t = (en, ar) => ({ en, ar });
const comment = (en, ar, owner, due_day, status = 'open') => ({ en, ar, owner, due_day, status });

const approvals = [];
let serial = 0;
/**
 * status: obtained | submitted | returned | not_started. `needed_day` is when the programme needs
 * it; `submitted`, `decided` and `until` are days from today.
 */
function approval(id, category, stage, rule, en, ar, authority, by, status, extra = {}) {
  serial += 1;
  const prefix = {
    planning: 'PLN',
    design: 'DES',
    permit: 'PRM',
    construction: 'CON',
    testing: 'TST',
    completion: 'CMP',
  }[stage];
  approvals.push({
    id,
    category,
    stage,
    title: en,
    title_ar: ar,
    authority,
    obtained_by: by,
    status,
    reference: status === 'not_started' ? null : `999-${prefix}-${String(serial).padStart(4, '0')}`,
    needed_day: extra.needed ?? extra.decided ?? 0,
    submitted_day: extra.submitted ?? null,
    decided_day: extra.decided ?? null,
    valid_until_day: extra.until ?? null,
    renewal: extra.renewal ?? null,
    fee_status: extra.fee ?? (status === 'not_started' ? 'not_due' : 'paid'),
    fee_aed: extra.aed ?? null,
    fee_paid_by: extra.payer ?? by,
    needs: extra.needs ?? [],
    drawings: extra.drawings ?? [],
    conditions: extra.conditions ?? [],
    comments: extra.comments ?? [],
    source: source(rule),
  });
}

// Planning
approval(
  'apv-001',
  'planning',
  'planning',
  'dxb_developer_noc',
  'Affection plan and master developer NOC',
  'مخطط الأرض وعدم ممانعة المطوّر الرئيسي',
  'auth-developer',
  LEAD,
  'obtained',
  { submitted: -975, decided: -952, aed: 15000, payer: DEV, drawings: [] },
);
approval(
  'apv-002',
  'planning',
  'planning',
  'dxb_plot_survey_record',
  'Plot survey with photographs before design',
  'مسح القطعة بالصور قبل التصميم',
  'auth-building-control',
  LEAD,
  'obtained',
  { submitted: -945, decided: -938, needs: ['apv-001'] },
);
approval(
  'apv-003',
  'planning',
  'planning',
  null,
  'Consultant registration on the project',
  'تسجيل الاستشاري على المشروع',
  'auth-building-control',
  LEAD,
  'obtained',
  {
    submitted: -280,
    decided: -270,
    needed: -936,
    until: 95,
    renewal: t(
      'Yearly. This is the current year’s registration; start the next renewal 30 days before it ends.',
      'سنوياً. هذا تسجيل السنة الحالية، ويبدأ التجديد التالي قبل الانتهاء بثلاثين يوماً.',
    ),
  },
);
approval(
  'apv-004',
  'environment',
  'planning',
  'dxb_environmental_clearance',
  'Environmental clearance',
  'الموافقة البيئية',
  'auth-environment',
  DEV,
  'obtained',
  { submitted: -920, decided: -880, aed: 8000, needs: ['apv-002'] },
);

// Design approvals (numbers and days as in the approval trail of the seed)
approval(
  'apv-005',
  'building',
  'design',
  'dxb_dda_preliminary_design',
  'Preliminary (concept) design approval',
  'اعتماد التصميم المبدئي',
  'auth-building-control',
  LEAD,
  'obtained',
  { submitted: -930, decided: -905, needs: ['apv-002'], drawings: ['ARC-GA-101'] },
);
approval(
  'apv-006',
  'civil_defence',
  'design',
  'fed_fire_plan_approval',
  'Civil defence final design approval (fire and life safety)',
  'اعتماد الدفاع المدني النهائي للتصميم (الحريق وسلامة الأرواح)',
  'auth-civil-defence',
  LEAD,
  'obtained',
  {
    submitted: -885,
    decided: -846,
    aed: 22000,
    needs: ['apv-005'],
    drawings: ['ARC-GA-101'],
    conditions: [
      t(
        'Any change to an exit, a stair or a fire door is submitted again before it is built.',
        'أي تعديل على مخرج أو درج أو باب حريق يُقدَّم من جديد قبل تنفيذه.',
      ),
    ],
  },
);
approval(
  'apv-007',
  'power_water',
  'design',
  null,
  'Utility building NOC (electricity and water)',
  'عدم ممانعة المبنى للكهرباء والمياه',
  'auth-power-water',
  MEPC,
  'obtained',
  {
    submitted: -875,
    decided: -852,
    needs: ['apv-005'],
    conditions: [
      t(
        'One substation room on the ground floor with access from the road.',
        'غرفة محطة فرعية في الطابق الأرضي بمدخل من الطريق.',
      ),
    ],
  },
);
approval(
  'apv-008',
  'building',
  'design',
  'dxb_dda_final_design',
  'Final design approval (architecture, structure, mechanical)',
  'اعتماد التصميم النهائي (المعماري والإنشائي والميكانيكي)',
  'auth-building-control',
  LEAD,
  'obtained',
  {
    submitted: -845,
    decided: -840,
    needs: ['apv-005', 'apv-006', 'apv-007'],
    drawings: ['ARC-GA-101', 'STR-SL-301', 'STR-RF-501'],
  },
);
approval(
  'apv-009',
  'structure',
  'design',
  'dxb_third_party_structural_review',
  'Independent third-party structural review',
  'المراجعة الإنشائية المستقلة من طرف ثالث',
  'auth-building-control',
  DEV,
  'obtained',
  { submitted: -880, decided: -856, aed: 65000, needs: ['apv-005'], drawings: ['STR-RF-501'] },
);
approval(
  'apv-010',
  'structure',
  'design',
  'dxb_dda_post_tension_approval',
  'Post-tension design approval, podium and tower slabs',
  'اعتماد تصميم الشد اللاحق لبلاطات القاعدة والبرج',
  'auth-building-control',
  LEAD,
  'obtained',
  { submitted: -862, decided: -850, needs: ['apv-009'], drawings: ['STR-SL-301'] },
);
approval(
  'apv-011',
  'drainage',
  'design',
  null,
  'Drainage design approval',
  'اعتماد تصميم الصرف',
  'auth-drainage',
  MEPC,
  'obtained',
  { submitted: -870, decided: -848, needs: ['apv-005'], drawings: [] },
);
approval(
  'apv-012',
  'telecom',
  'design',
  'fed_telecom_noc',
  'Telecom operator NOC on the design',
  'عدم ممانعة مزوّد الهاتف والإنترنت على التصميم',
  'auth-telecom',
  MEPC,
  'obtained',
  { submitted: -868, decided: -851, needs: ['apv-005'] },
);
approval(
  'apv-013',
  'roads',
  'design',
  'dxb_traffic_study_approval',
  'Traffic impact study and site access',
  'دراسة التأثير المروري ومدخل الموقع',
  'auth-roads',
  LEAD,
  'obtained',
  { submitted: -890, decided: -858, aed: 12000, payer: DEV, needs: ['apv-005'] },
);
approval(
  'apv-014',
  'crane',
  'design',
  'dxb_civil_aviation_noc',
  'Civil aviation NOC for the building and cranes',
  'عدم ممانعة الطيران المدني للمبنى والرافعات',
  'auth-aviation',
  LEAD,
  'obtained',
  {
    submitted: -866,
    decided: -849,
    until: 340,
    needs: ['apv-005'],
    conditions: [
      t(
        'Crane jib ends carry a red warning light at night.',
        'يُثبَّت ضوء تحذير أحمر على أطراف أذرع الرافعات ليلاً.',
      ),
    ],
  },
);
approval(
  'apv-015',
  'building',
  'design',
  null,
  'Swimming pool plan approval',
  'اعتماد مخططات حوض السباحة',
  'auth-building-control',
  LEAD,
  'obtained',
  { submitted: -850, decided: -843, needs: ['apv-005'] },
);
approval(
  'apv-016',
  'building',
  'design',
  null,
  'BIM model filed with the permit',
  'إيداع نموذج معلومات البناء مع التصريح',
  'auth-building-control',
  LEAD,
  'obtained',
  { submitted: -839, decided: -836, needs: ['apv-008'] },
);

// Permits before and during construction
approval(
  'apv-017',
  'building',
  'permit',
  'dxb_contractor_registration',
  'Contractor registration on the project',
  'تسجيل المقاول على المشروع',
  'auth-building-control',
  GC,
  'obtained',
  {
    submitted: -325,
    decided: -317,
    needed: -578,
    until: 48,
    renewal: t(
      'Yearly. A lapsed registration stops new permits.',
      'سنوياً. انتهاء التسجيل يوقف التصاريح الجديدة.',
    ),
  },
);
approval(
  'apv-018',
  'building',
  'permit',
  'dxb_subcontractor_approval',
  'Approval of the facade subcontractor',
  'اعتماد مقاول الواجهات من الباطن',
  'auth-building-control',
  GC,
  'obtained',
  { submitted: -240, decided: -219, needs: ['apv-017'] },
);
approval(
  'apv-019',
  'building',
  'permit',
  'dxb_permit_insurance_record',
  'Insurance policy linked to the building permit',
  'وثيقة التأمين المرتبطة برخصة البناء',
  'auth-building-control',
  GC,
  'obtained',
  {
    submitted: -566,
    decided: -562,
    until: 655,
    renewal: t(
      'Runs from the permit until one year after the completion certificate. The permit is held if it lapses.',
      'تسري من تاريخ الرخصة حتى سنة بعد شهادة الإنجاز، وتُعلَّق الرخصة إذا انتهت.',
    ),
    needs: ['apv-017'],
  },
);
approval(
  'apv-020',
  'building',
  'permit',
  'dxb_building_permit',
  'Building permit with demarcation certificate',
  'رخصة البناء وشهادة تعيين الحدود',
  'auth-building-control',
  GC,
  'obtained',
  {
    submitted: -560,
    decided: -541,
    until: 300,
    aed: 186000,
    payer: DEV,
    needs: ['apv-008', 'apv-006'],
    drawings: ['ARC-GA-101', 'ARC-LH-401'],
    conditions: [
      t('The approved drawings are kept on site.', 'تُحفظ المخططات المعتمدة في الموقع.'),
      t('The site board shows the permit number.', 'تُعرض لوحة الموقع رقم الرخصة.'),
    ],
  },
);
approval(
  'apv-021',
  'environment',
  'permit',
  null,
  'Contractor safety plan approved by the engineer',
  'خطة السلامة للمقاول المعتمدة من المهندس',
  'auth-building-control',
  GC,
  'obtained',
  { submitted: -520, decided: -505, needs: ['apv-020'] },
);
approval(
  'apv-022',
  'structure',
  'permit',
  null,
  'Site preparation and shoring permit',
  'تصريح تجهيز الموقع وسند جوانب الحفر',
  'auth-building-control',
  GC,
  'obtained',
  { submitted: -393, decided: -387, aed: 9000, needs: ['apv-020', 'apv-029'], drawings: [] },
);
approval(
  'apv-023',
  'environment',
  'permit',
  'dxb_dda_dewatering_noc',
  'Dewatering NOC',
  'عدم ممانعة نزح المياه الجوفية',
  'auth-environment',
  GC,
  'obtained',
  {
    submitted: -178,
    decided: -170,
    needed: -371,
    until: 12,
    renewal: t(
      'Every six months while pumping continues. The next renewal is not yet applied for.',
      'كل ستة أشهر ما دام الضخ مستمراً. لم يُقدَّم طلب التجديد التالي بعد.',
    ),
    needs: ['apv-022'],
    aed: 3500,
  },
);
approval(
  'apv-024',
  'roads',
  'permit',
  'dxb_right_of_way_permit',
  'Right-of-way permit for hoarding and site access',
  'تصريح حرم الطريق للسياج ومدخل الموقع',
  'auth-roads',
  GC,
  'obtained',
  {
    submitted: -356,
    decided: -340,
    needed: -356,
    until: 25,
    renewal: t(
      'Yearly. Renew before the hoarding permit ends.',
      'سنوياً. يُجدَّد قبل انتهاء تصريح السياج.',
    ),
    aed: 14000,
    needs: ['apv-020'],
  },
);
approval(
  'apv-025',
  'crane',
  'permit',
  null,
  'Tower crane erection and operating permit',
  'تصريح تركيب وتشغيل الرافعة البرجية',
  'auth-building-control',
  GC,
  'obtained',
  {
    submitted: -205,
    decided: -192,
    until: 18,
    renewal: t(
      'Needs a new third-party load test certificate.',
      'يتطلب شهادة اختبار حمولة جديدة من طرف ثالث.',
    ),
    aed: 6000,
    needs: ['apv-014', 'apv-021'],
  },
);
approval(
  'apv-026',
  'night_work',
  'permit',
  'dxb_night_work_permit',
  'Night work permit, roof plinth pours and deliveries',
  'تصريح العمل الليلي لصبّ قواعد السطح والتوريدات',
  'auth-building-control',
  GC,
  'obtained',
  {
    submitted: -25,
    decided: -22,
    until: 6,
    renewal: t('Issued month by month.', 'يصدر شهراً بشهر.'),
    aed: 1500,
    needs: ['apv-021'],
    conditions: [
      t(
        'No concrete pump on the residential side after 22:00.',
        'لا تعمل مضخة الخرسانة من جهة السكن بعد الساعة 22:00.',
      ),
    ],
  },
);
approval(
  'apv-027',
  'building',
  'permit',
  'dxb_scaffold_certificate_record',
  'Scaffold certificates with inspection tags',
  'شهادات السقالات مع بطاقات الفحص',
  'auth-building-control',
  GC,
  'obtained',
  { submitted: -40, decided: -38, until: 52, needs: ['apv-021'] },
);
approval(
  'apv-028',
  'building',
  'permit',
  'dxb_site_security_record',
  'Site guards, lighting and cameras',
  'حراسة الموقع والإنارة والكاميرات',
  'auth-security',
  GC,
  'obtained',
  { submitted: -510, decided: -500, needs: ['apv-020'] },
);
approval(
  'apv-029',
  'power_water',
  'permit',
  null,
  'Permit to work near the electricity and water network',
  'تصريح العمل قرب شبكة الكهرباء والمياه',
  'auth-power-water',
  GC,
  'obtained',
  { submitted: -402, decided: -390, needs: ['apv-020'] },
);
approval(
  'apv-030',
  'power_water',
  'permit',
  null,
  'Temporary site power and water',
  'الكهرباء والمياه المؤقتة للموقع',
  'auth-power-water',
  GC,
  'obtained',
  { submitted: -520, decided: -508, until: 210, aed: 4200, needs: ['apv-020'] },
);
approval(
  'apv-031',
  'roads',
  'permit',
  null,
  'Road closure for the chiller delivery by mobile crane',
  'إغلاق الطريق لتوريد المبرِّدات بالرافعة المتنقلة',
  'auth-roads',
  MEP,
  'returned',
  {
    submitted: -12,
    decided: -5,
    needed: 16,
    aed: 2500,
    fee: 'due',
    needs: ['apv-024'],
    comments: [
      comment(
        'Attach the traffic diversion plan with signs and a flagman at both ends.',
        'أرفق مخطط تحويل السير مع اللافتات ومنظّم عند الطرفين.',
        MEP,
        2,
      ),
      comment(
        'The closure may not cover the school hours of the neighbouring plot.',
        'لا يجوز أن يشمل الإغلاق ساعات مدرسة القطعة المجاورة.',
        MEP,
        2,
      ),
    ],
  },
);

// Construction stage submissions and inspection approvals
approval(
  'apv-032',
  'structure',
  'construction',
  'dxb_foundation_inspection',
  'Foundation inspection and piling completion',
  'فحص الأساسات وإتمام الخوازيق',
  'auth-building-control',
  GC,
  'obtained',
  { submitted: -295, decided: -291, needs: ['apv-022'] },
);
approval(
  'apv-033',
  'structure',
  'construction',
  'dxb_shoring_inspection',
  'Shoring inspections at each excavation level',
  'فحوص سند الحفر في كل منسوب',
  'auth-building-control',
  GC,
  'obtained',
  { submitted: -340, decided: -298, needs: ['apv-022'] },
);
approval(
  'apv-034',
  'building',
  'construction',
  'fed_rebar_conformity_record',
  'Reinforcement steel conformity records',
  'سجلات مطابقة حديد التسليح',
  'auth-conformity',
  GC,
  'obtained',
  { submitted: -390, decided: -378, until: 130 },
);
approval(
  'apv-035',
  'civil_defence',
  'construction',
  null,
  'Civil defence first-fix inspection, fire alarm and smoke control',
  'فحص الدفاع المدني للتمديدات الأولى لإنذار الحريق والتحكم بالدخان',
  'auth-civil-defence',
  MEP,
  'returned',
  {
    submitted: -9,
    decided: -1,
    needed: 18,
    needs: ['apv-006'],
    drawings: ['MEP-HV-220'],
    comments: [
      comment(
        'The fire alarm panel is not at the location shown on the approved fire alarm layout.',
        'لوحة إنذار الحريق ليست في الموقع المبيَّن على مخطط الإنذار المعتمد.',
        MEP,
        6,
      ),
      comment(
        'Smoke damper access panels are missing in the L7 corridor services zone.',
        'فتحات الوصول إلى مخمدات الدخان مفقودة في ممر الخدمات بالطابق السابع.',
        MEP,
        8,
      ),
      comment(
        'Fire stopping is missing at two riser penetrations on L8.',
        'مانع انتشار الحريق مفقود عند فتحتين في المناور بالطابق الثامن.',
        GC,
        10,
      ),
    ],
  },
);
approval(
  'apv-036',
  'power_water',
  'construction',
  'fed_permanent_connection',
  'Permanent water and electricity connection application',
  'طلب التوصيل الدائم للكهرباء والمياه',
  'auth-power-water',
  MEP,
  'submitted',
  { submitted: -21, needed: 120, aed: 98000, payer: DEV, fee: 'due', needs: ['apv-007'] },
);
approval(
  'apv-037',
  'drainage',
  'construction',
  null,
  'Drainage connection to the public sewer',
  'ربط الصرف بالشبكة العامة',
  'auth-drainage',
  MEP,
  'submitted',
  { submitted: -14, needed: 150, aed: 11000, needs: ['apv-011'], drawings: [] },
);

// Testing and completion, not started
approval(
  'apv-038',
  'lift',
  'testing',
  'fed_lift_conformity_certificate',
  'Lift conformity certificate, both passenger lifts',
  'شهادة مطابقة المصعدين',
  'auth-conformity',
  GC,
  'not_started',
  { needed: 215, needs: ['apv-036'] },
);
approval(
  'apv-039',
  'building',
  'testing',
  'dxb_indoor_air_test_record',
  'Indoor air quality test before occupancy',
  'اختبار جودة الهواء الداخلي قبل الإشغال',
  'auth-environment',
  GC,
  'not_started',
  { needed: 255 },
);
approval(
  'apv-040',
  'telecom',
  'completion',
  'fed_telecom_acceptance_certificate',
  'Telecom operator acceptance certificate',
  'شهادة قبول مزوّد الهاتف والإنترنت',
  'auth-telecom',
  MEP,
  'not_started',
  { needed: 250, needs: ['apv-012'] },
);
approval(
  'apv-041',
  'civil_defence',
  'completion',
  'dxb_civil_defence_completion_certificate',
  'Civil defence completion certificate',
  'شهادة إنجاز الدفاع المدني',
  'auth-civil-defence',
  GC,
  'not_started',
  { needed: 262, needs: ['apv-035', 'apv-042'] },
);
approval(
  'apv-042',
  'civil_defence',
  'completion',
  'fed_home_smoke_detectors',
  'Connected home smoke detectors in the apartments',
  'كواشف الدخان المنزلية المتصلة في الشقق',
  'auth-civil-defence',
  GC,
  'not_started',
  { needed: 245 },
);
approval(
  'apv-043',
  'building',
  'completion',
  'dxb_accessibility_record',
  'Accessibility compliance at completion',
  'مطابقة متطلبات أصحاب الهمم عند الإنجاز',
  'auth-building-control',
  LEAD,
  'not_started',
  { needed: 265 },
);
approval(
  'apv-044',
  'environment',
  'completion',
  'dxb_al_safat_certificate',
  'Green building rating certificate',
  'شهادة تصنيف المباني الخضراء',
  'auth-building-control',
  LEAD,
  'not_started',
  { needed: 272 },
);
approval(
  'apv-045',
  'building',
  'completion',
  'dxb_completion_certificate',
  'Building completion certificate',
  'شهادة إنجاز البناء',
  'auth-building-control',
  LEAD,
  'not_started',
  {
    needed: 280,
    needs: [
      'apv-020',
      'apv-039',
      'apv-038',
      'apv-040',
      'apv-041',
      'apv-043',
      'apv-044',
      'apv-036',
      'apv-037',
    ],
  },
);

const inspections = [];
const at = (role, company) => ({ role, company });
const usual = [
  at('contractor_engineer', GC),
  at('supervision_inspector', 'sup-keystone'),
  at('authority_officer', null),
];
const mepTeam = [
  at('contractor_engineer', MEP),
  at('resident_engineer', 'sup-keystone'),
  at('authority_officer', null),
];
const check = (en, ar, result = 'ok') => ({ en, ar, result });
/** result: passed | failed | planned. */
function inspection(id, approvalId, discipline, en, ar, authority, day, result, extra) {
  inspections.push({
    id,
    approval: approvalId,
    discipline,
    title: en,
    title_ar: ar,
    authority,
    scheduled_day: day,
    inspected_day: result === 'planned' ? null : day,
    result,
    reinspection_of: extra.again ?? null,
    attendees: extra.attendees ?? usual,
    checklist: extra.checklist,
    remarks: extra.remarks ?? [],
    sketches: extra.sketches ?? [],
    follow_up: extra.followUp ?? null,
    certificate: result === 'passed' ? `999-INS-${String(1000 + inspections.length + 1)}` : null,
  });
}
const slabChecks = (result) => [
  check(
    'Bar size and spacing match the approved drawing',
    'قطر القضبان وتباعدها مطابقان للمخطط المعتمد',
    result,
  ),
  check('Concrete cover held by spacers', 'الغطاء الخرساني مثبَّت بالمباعدات', result),
  check('Lap lengths and starter bars', 'أطوال التراكب وأشاير الربط', result),
  check('Sleeves and openings set out', 'الأكمام والفتحات في مواقعها', result),
];

inspection(
  'ins-001',
  'apv-033',
  'structure',
  'Shoring, second excavation level',
  'سند الحفر، المنسوب الثاني',
  'auth-building-control',
  -330,
  'passed',
  {
    checklist: [
      check('Pile alignment and depth', 'استقامة الخوازيق وعمقها'),
      check('Anchor load test results filed', 'نتائج اختبار الشدادات مودعة'),
    ],
    sketches: ['shoring'],
  },
);
inspection(
  'ins-002',
  'apv-032',
  'structure',
  'Piling inspection and completion',
  'فحص الخوازيق وإتمامها',
  'auth-building-control',
  -293,
  'passed',
  {
    checklist: [
      check('Pile integrity tests', 'اختبارات سلامة الخوازيق'),
      check('Cut-off levels', 'مناسيب القطع'),
    ],
  },
);
inspection(
  'ins-003',
  null,
  'structure',
  'Raft foundation before casting',
  'اللبشة قبل الصب',
  'auth-building-control',
  -289,
  'passed',
  {
    checklist: [...slabChecks('ok'), check('Waterproofing membrane protected', 'غشاء العزل محمي')],
    sketches: ['rebar'],
  },
);
inspection(
  'ins-004',
  null,
  'structure',
  'Basement columns and walls before casting',
  'أعمدة وجدران القبو قبل الصب',
  'auth-building-control',
  -262,
  'passed',
  {
    checklist: [
      check('Verticality of shutters', 'رأسية القوالب'),
      check('Stirrup spacing at column ends', 'تباعد الكانات عند أطراف الأعمدة'),
      check('Kicker clean', 'قاعدة العمود نظيفة'),
    ],
  },
);
inspection(
  'ins-005',
  null,
  'structure',
  'Podium slab before casting',
  'بلاطة القاعدة قبل الصب',
  'auth-building-control',
  -189,
  'passed',
  {
    checklist: [...slabChecks('ok'), check('Tendon profile heights', 'مناسيب مسار الكابلات')],
    sketches: ['rebar'],
  },
);
inspection(
  'ins-006',
  null,
  'structure',
  'Level 1 slab before casting',
  'بلاطة الطابق الأول قبل الصب',
  'auth-building-control',
  -158,
  'passed',
  { checklist: slabChecks('ok') },
);
inspection(
  'ins-007',
  null,
  'structure',
  'Level 3 slab before casting',
  'بلاطة الطابق الثالث قبل الصب',
  'auth-building-control',
  -122,
  'failed',
  {
    checklist: [
      check(
        'Bar size and spacing match the approved drawing',
        'قطر القضبان وتباعدها مطابقان للمخطط المعتمد',
        'fail',
      ),
      check('Concrete cover held by spacers', 'الغطاء الخرساني مثبَّت بالمباعدات', 'fail'),
      check('Lap lengths and starter bars', 'أطوال التراكب وأشاير الربط'),
      check('Sleeves and openings set out', 'الأكمام والفتحات في مواقعها'),
    ],
    remarks: [
      comment(
        'Top bars at grid C are at 250 mm spacing; the drawing shows 200 mm.',
        'القضبان العلوية عند المحور C بتباعد 250 مم والمخطط يبيّن 200 مم.',
        GC,
        -120,
        'closed',
      ),
      comment(
        'Spacers missing along the east edge.',
        'المباعدات مفقودة على الحافة الشرقية.',
        GC,
        -120,
        'closed',
      ),
    ],
    sketches: ['rebar', 'cover'],
    followUp: {
      kind: 'ncr',
      en: 'NCR-LH-0001 raised; pour held until re-inspection.',
      ar: 'صدر تقرير عدم المطابقة NCR-LH-0001 وأُوقف الصب حتى إعادة الفحص.',
    },
  },
);
inspection(
  'ins-008',
  null,
  'structure',
  'Level 3 slab, re-inspection',
  'بلاطة الطابق الثالث، إعادة الفحص',
  'auth-building-control',
  -117,
  'passed',
  { again: 'ins-007', checklist: slabChecks('ok') },
);
inspection(
  'ins-009',
  null,
  'structure',
  'Level 6 slab before casting',
  'بلاطة الطابق السادس قبل الصب',
  'auth-building-control',
  -90,
  'passed',
  { checklist: slabChecks('ok') },
);
inspection(
  'ins-010',
  null,
  'structure',
  'Level 8 slab before casting',
  'بلاطة الطابق الثامن قبل الصب',
  'auth-building-control',
  -64,
  'passed',
  { checklist: slabChecks('ok') },
);
inspection(
  'ins-011',
  null,
  'drainage',
  'Underground drainage, water test',
  'الصرف المدفون، اختبار الماء',
  'auth-drainage',
  -205,
  'passed',
  {
    attendees: mepTeam,
    checklist: [
      check('Falls to the manholes', 'الميول نحو المناهل'),
      check('Water test held for 30 minutes', 'اختبار الماء لمدة 30 دقيقة'),
    ],
    sketches: ['drain'],
  },
);
inspection(
  'ins-012',
  'apv-035',
  'civil_defence',
  'Fire alarm and smoke control, first fix',
  'إنذار الحريق والتحكم بالدخان، التمديدات الأولى',
  'auth-civil-defence',
  -4,
  'failed',
  {
    attendees: mepTeam,
    checklist: [
      check('Alarm panel position as approved', 'موقع لوحة الإنذار كما اعتُمد', 'fail'),
      check('Damper access panels', 'فتحات الوصول إلى المخمدات', 'fail'),
      check('Fire stopping at risers', 'إيقاف الحريق عند المناور', 'fail'),
      check('Cable containment fire rated', 'حوامل الكابلات مقاومة للحريق'),
    ],
    remarks: [
      comment(
        'Move the panel to the approved location or submit the change.',
        'انقل اللوحة إلى الموقع المعتمد أو قدّم طلب التعديل.',
        MEP,
        6,
      ),
      comment(
        'Fit access panels at the L7 dampers.',
        'ركّب فتحات الوصول لمخمدات الطابق السابع.',
        MEP,
        8,
      ),
      comment(
        'Seal the two riser penetrations on L8.',
        'أغلق فتحتي المناور في الطابق الثامن.',
        GC,
        10,
      ),
    ],
    sketches: ['damper', 'firestop'],
    followUp: {
      kind: 'action',
      en: 'Three comments open; re-inspection booked.',
      ar: 'ثلاث ملاحظات مفتوحة، وإعادة الفحص محجوزة.',
    },
  },
);
inspection(
  'ins-013',
  'apv-035',
  'civil_defence',
  'Fire alarm and smoke control, re-inspection',
  'إنذار الحريق والتحكم بالدخان، إعادة الفحص',
  'auth-civil-defence',
  11,
  'planned',
  {
    again: 'ins-012',
    attendees: mepTeam,
    checklist: [
      check('Alarm panel position as approved', 'موقع لوحة الإنذار كما اعتُمد', 'pending'),
      check('Damper access panels', 'فتحات الوصول إلى المخمدات', 'pending'),
      check('Fire stopping at risers', 'إيقاف الحريق عند المناور', 'pending'),
    ],
  },
);
inspection(
  'ins-014',
  null,
  'structure',
  'Roof parapet and plant plinths before casting',
  'دروة السطح وقواعد المعدات قبل الصب',
  'auth-building-control',
  9,
  'planned',
  { checklist: slabChecks('pending') },
);
inspection(
  'ins-015',
  'apv-025',
  'crane',
  'Tower crane load test witness',
  'حضور اختبار حمولة الرافعة البرجية',
  'auth-building-control',
  13,
  'planned',
  {
    checklist: [
      check('Proof load at maximum radius', 'حمولة الاختبار عند أقصى مدى', 'pending'),
      check('Limit switches', 'مفاتيح الحد', 'pending'),
    ],
  },
);
inspection(
  'ins-016',
  'apv-041',
  'civil_defence',
  'Fire fighting risers, pressure test',
  'رايزرات مكافحة الحريق، اختبار الضغط',
  'auth-civil-defence',
  34,
  'planned',
  {
    attendees: mepTeam,
    checklist: [
      check('Pressure held for two hours', 'ثبات الضغط لمدة ساعتين', 'pending'),
      check('Landing valves accessible', 'سهولة الوصول إلى صمامات الأدوار', 'pending'),
    ],
  },
);
inspection(
  'ins-017',
  'apv-036',
  'power_water',
  'Substation room before connection',
  'غرفة المحطة الفرعية قبل التوصيل',
  'auth-power-water',
  96,
  'planned',
  {
    attendees: mepTeam,
    checklist: [
      check('Room size and access from the road', 'مساحة الغرفة ومدخلها من الطريق', 'pending'),
      check('Earthing values', 'قيم التأريض', 'pending'),
    ],
  },
);
inspection(
  'ins-018',
  'apv-036',
  'power_water',
  'Water meter room and tanks',
  'غرفة عدادات المياه والخزانات',
  'auth-power-water',
  128,
  'planned',
  {
    attendees: mepTeam,
    checklist: [
      check(
        'Tank cleaning and disinfection certificate',
        'شهادة تنظيف الخزانات وتعقيمها',
        'pending',
      ),
    ],
  },
);
inspection(
  'ins-019',
  'apv-037',
  'drainage',
  'Drainage connection to the public sewer',
  'ربط الصرف بالشبكة العامة',
  'auth-drainage',
  152,
  'planned',
  {
    attendees: mepTeam,
    checklist: [
      check('Last manhole and connection level', 'المنهل الأخير ومنسوب الربط', 'pending'),
    ],
  },
);
inspection(
  'ins-020',
  'apv-038',
  'lift',
  'Passenger lifts, conformity test',
  'المصعدان، اختبار المطابقة',
  'auth-conformity',
  208,
  'planned',
  {
    checklist: [
      check('Overspeed governor and buffers', 'منظّم السرعة الزائدة والمصدّات', 'pending'),
      check('Fireman operation', 'تشغيل رجال الإطفاء', 'pending'),
    ],
  },
);
inspection(
  'ins-021',
  'apv-041',
  'civil_defence',
  'Civil defence final inspection',
  'الفحص النهائي للدفاع المدني',
  'auth-civil-defence',
  256,
  'planned',
  {
    checklist: [
      check('Alarm cause and effect', 'سيناريو الإنذار والاستجابة', 'pending'),
      check('Exit signs and emergency lighting', 'لوحات المخارج وإنارة الطوارئ', 'pending'),
    ],
  },
);
inspection(
  'ins-022',
  'apv-045',
  'building',
  'Final building inspection for completion',
  'الفحص النهائي للمبنى للإنجاز',
  'auth-building-control',
  276,
  'planned',
  {
    checklist: [
      check('Built as the approved drawings', 'التنفيذ وفق المخططات المعتمدة', 'pending'),
      check('Site cleared and hoarding removed', 'إخلاء الموقع وإزالة السياج', 'pending'),
    ],
  },
);

inspection(
  'ins-023',
  null,
  'drainage',
  'Car park drainage, water test',
  'صرف موقف السيارات، اختبار الماء',
  'auth-drainage',
  -12,
  'failed',
  {
    attendees: mepTeam,
    checklist: [
      check('Falls to the gullies', 'الميول نحو المصارف'),
      check('Water test held for 30 minutes', 'اختبار الماء لمدة 30 دقيقة', 'fail'),
    ],
    remarks: [
      comment(
        'The joint at the last gully leaks under test.',
        'الوصلة عند المصرف الأخير تسرّب أثناء الاختبار.',
        MEP,
        -7,
        'closed',
      ),
    ],
    followUp: {
      kind: 'action',
      en: 'Joint remade and tested again.',
      ar: 'أعيد تنفيذ الوصلة واختبارها.',
    },
  },
);
inspection(
  'ins-024',
  null,
  'drainage',
  'Car park drainage, second water test',
  'صرف موقف السيارات، اختبار الماء الثاني',
  'auth-drainage',
  -6,
  'passed',
  {
    again: 'ins-023',
    attendees: mepTeam,
    checklist: [
      check('Falls to the gullies', 'الميول نحو المصارف'),
      check('Water test held for 30 minutes', 'اختبار الماء لمدة 30 دقيقة'),
    ],
  },
);
inspection(
  'ins-025',
  null,
  'lift',
  'Lift shafts before the guide rails',
  'آبار المصاعد قبل تركيب السكك',
  'auth-conformity',
  -18,
  'failed',
  {
    checklist: [
      check('Shaft plumb within tolerance', 'رأسية البئر ضمن السماح'),
      check('Pit dry and waterproofed', 'حفرة البئر جافة ومعزولة', 'fail'),
      check('Landing openings protected', 'فتحات الأدوار محمية'),
    ],
    remarks: [
      comment(
        'Water stands in the pit of the second lift.',
        'توجد مياه في حفرة المصعد الثاني.',
        GC,
        3,
      ),
    ],
    followUp: {
      kind: 'action',
      en: 'Pit to be drained and sealed before the visit is repeated.',
      ar: 'تُنزح الحفرة وتُعزل قبل إعادة الزيارة.',
    },
  },
);
inspection(
  'ins-026',
  null,
  'lift',
  'Lift shafts, second visit',
  'آبار المصاعد، الزيارة الثانية',
  'auth-conformity',
  8,
  'planned',
  {
    again: 'ins-025',
    checklist: [check('Pit dry and waterproofed', 'حفرة البئر جافة ومعزولة', 'pending')],
  },
);

/** Numbers rise with the date within a series: the same numbers, handed out in date order. */
function numberByDate(rows, field, dayOf) {
  const numbers = rows.map((row) => row[field]).sort();
  [...rows]
    .sort((a, b) => dayOf(a) - dayOf(b))
    .forEach((row, index) => (row[field] = numbers[index]));
}
for (const prefix of ['PLN', 'DES', 'PRM', 'CON']) {
  numberByDate(
    approvals.filter((each) => each.reference?.startsWith(`999-${prefix}-`)),
    'reference',
    (each) => (each.status === 'obtained' ? each.decided_day : each.submitted_day),
  );
}
numberByDate(
  inspections.filter((each) => each.certificate),
  'certificate',
  (each) => each.scheduled_day,
);

// The YAML subset the seed checker reads: block style, every string quoted.
function yaml(value, indent = 0) {
  const pad = ' '.repeat(indent);
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (item === null || typeof item !== 'object') return `${pad}- ${scalar(item)}\n`;
        const body = yaml(item, indent + 2);
        return `${pad}- ${body.slice(indent + 2)}`;
      })
      .join('');
  }
  return Object.entries(value)
    .map(([key, item]) => {
      if (Array.isArray(item))
        return item.length === 0
          ? `${pad}${key}: []\n`
          : `${pad}${key}:\n${yaml(item, indent + 2)}`;
      if (item !== null && typeof item === 'object')
        return `${pad}${key}:\n${yaml(item, indent + 2)}`;
      return `${pad}${key}: ${scalar(item)}\n`;
    })
    .join('');
}
function scalar(value) {
  if (typeof value !== 'string') return String(value);
  if (value.includes("'")) return JSON.stringify(value);
  return `'${value}'`;
}

const folder = new URL('../apps/web/src/features/showcase/authority/data/', import.meta.url);
const header = (what) =>
  `# Demo showcase: ${what}. Invented data, written by scripts/generate_showcase_authority.mjs:\n# change the script, not this file. Every *_day is a whole number of days from today.\n`;
writeFileSync(
  new URL('approvals.yaml', folder),
  header('authority approvals, permits and certificates') +
    yaml({
      authorities: AUTHORITIES.map(([id, name, name_ar]) => ({ id, name, name_ar })),
      approvals,
    }),
);
writeFileSync(
  new URL('inspections.yaml', folder),
  header('governmental inspections') + yaml({ inspections }),
);
console.log(`${approvals.length} approvals, ${inspections.length} inspections`);
