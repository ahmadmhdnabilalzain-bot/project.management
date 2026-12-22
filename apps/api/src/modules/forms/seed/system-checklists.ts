/**
 * The standalone site checklists the product ships (design forms-builder §2.3, "System seeds").
 * Checklists that belong to a WIR, MIR or permit wait for their host record type (M18-5a).
 * Changing a document here gives every installation a new version the next time it is seeded;
 * a field key keeps its meaning across versions.
 */

type Text = readonly [en: string, ar: string];

const text = ([en, ar]: Text) => ({ en, ar });

/** One line that passes, fails or does not apply; a failure needs a note, N/A a reason. */
const item = (key: string, label: Text) => ({
  key,
  type: 'check',
  label: text(label),
  required: true,
  allowNa: true,
  naRequiresReason: true,
  note: 'required_on_fail',
  photos: { max: 5 },
  passValue: 'yes',
  reportable: true,
});

const checklist = (key: string, title: Text, items: readonly ReturnType<typeof item>[]) => ({
  schema: 1,
  key,
  title: text(title),
  kind: 'checklist',
  bind: { mode: 'standalone' },
  audience: { parties: ['contractor'] },
  sections: [
    {
      key: 'details',
      title: text(['Details', 'التفاصيل']),
      fields: [
        {
          key: 'area',
          type: 'location',
          label: text(['Area inspected', 'المنطقة المفحوصة']),
          required: true,
          primaryLocation: true,
        },
        {
          key: 'inspected_on',
          type: 'date',
          label: text(['Date of inspection', 'تاريخ الفحص']),
          required: true,
        },
      ],
    },
    { key: 'checks', title: text(['Checks', 'بنود الفحص']), fields: items },
    {
      key: 'sign_off',
      title: text(['Sign-off', 'الاعتماد']),
      fields: [
        {
          key: 'inspector_signature',
          type: 'signature',
          label: text(['Inspector', 'المفتش']),
          methods: ['drawn', 'typed'],
          signerPermission: 'form_submission:submit',
          required: true,
        },
      ],
    },
  ],
});

export const SYSTEM_CHECKLISTS = [
  checklist(
    'hse.housekeeping_weekly',
    ['Weekly site housekeeping inspection', 'الفحص الأسبوعي لنظافة وترتيب الموقع'],
    [
      item('walkways_clear', [
        'Walkways and stairs are clear',
        'الممرات والسلالم خالية من العوائق',
      ]),
      item('waste_removed', [
        'Waste is collected and skips are not overfull',
        'النفايات مجمعة والحاويات غير ممتلئة فوق سعتها',
      ]),
      item('materials_stacked', [
        'Materials are stacked safely and away from edges',
        'المواد مكدسة بأمان وبعيدة عن الحواف',
      ]),
      item('cables_routed', [
        'Cables and hoses do not cross walkways unprotected',
        'الكابلات والخراطيم لا تعبر الممرات دون حماية',
      ]),
      item('nails_removed', [
        'No protruding nails or sharp offcuts',
        'لا توجد مسامير بارزة أو قصاصات حادة',
      ]),
      item('welfare_clean', [
        'Toilets, rest and water points are clean and stocked',
        'دورات المياه وأماكن الراحة ونقاط المياه نظيفة ومجهزة',
      ]),
    ],
  ),
  checklist(
    'hse.scaffold_weekly',
    ['Scaffold inspection', 'فحص السقالات'],
    [
      item('tag_current', ['A current inspection tag is displayed', 'بطاقة فحص سارية معلقة']),
      item('base_sound', [
        'Base plates and sole boards are firm and level',
        'قواعد الارتكاز وألواح القاعدة ثابتة ومستوية',
      ]),
      item('ties_fitted', [
        'Ties and bracing are fitted and undamaged',
        'الروابط والدعامات مركبة وسليمة',
      ]),
      item('platforms_boarded', [
        'Platforms are fully boarded without gaps',
        'منصات العمل مغطاة بالكامل دون فجوات',
      ]),
      item('guardrails_fitted', [
        'Guardrails, mid-rails and toe boards are fitted',
        'حواجز الحماية والقضبان الوسطى وألواح القدم مركبة',
      ]),
      item('access_safe', ['Ladders and access are secure', 'السلالم ووسائل الوصول مثبتة بأمان']),
    ],
  ),
  checklist(
    'hse.plant_prestart',
    ['Mobile plant pre-start check', 'فحص المعدات المتحركة قبل التشغيل'],
    [
      item('operator_authorised', [
        'The operator is authorised for this machine',
        'المشغل مخول بتشغيل هذه المعدة',
      ]),
      item('fluids_checked', [
        'No fluid leaks and levels are correct',
        'لا توجد تسريبات ومستويات السوائل صحيحة',
      ]),
      item('brakes_steering', ['Brakes and steering work', 'المكابح والتوجيه تعمل']),
      item('tyres_tracks', ['Tyres or tracks are sound', 'الإطارات أو الجنازير سليمة']),
      item('warnings_work', [
        'Horn, lights and reversing alarm work',
        'المنبه والأضواء وإنذار الرجوع تعمل',
      ]),
      item('guards_extinguisher', [
        'Guards are fitted and an extinguisher is on board',
        'واقيات الحماية مركبة وطفاية الحريق موجودة',
      ]),
    ],
  ),
];
