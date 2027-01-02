import { checklist, identifier, item, option, text } from './checklist-parts.js';
import { consultantSiteInspection } from './consultant-inspection.js';

/**
 * The standalone site checklists the product ships (design forms-builder §2.3, "System seeds").
 * Those that belong to an inspection are in `inspection-checklists.ts`; MIR and permit lists wait
 * for their host records.
 *
 * A change to a document goes with a higher `seedVersion`: every installation then gets it as a
 * new version the next time it is seeded. A field key keeps its meaning across versions.
 */
export interface ShippedForm {
  readonly seedVersion: number;
  /** A form of its own or, for an inspection or a permit, one inside another record. */
  readonly document: Readonly<Record<string, unknown>> & {
    readonly key: string;
    readonly kind: string;
  };
}

export interface ShippedChecklist extends ShippedForm {
  readonly document: ReturnType<typeof checklist> | typeof consultantSiteInspection;
}

const housekeeping = checklist({
  key: 'hse.housekeeping_weekly',
  kind: 'safety',
  title: ['Weekly site housekeeping inspection', 'الفحص الأسبوعي لنظافة وترتيب الموقع'],
  items: [
    item('walkways_clear', ['Walkways and stairs are clear', 'الممرات والسلالم خالية من العوائق']),
    item('exits_fire_points_clear', [
      'Emergency exits and fire points are clear',
      'مخارج الطوارئ ونقاط الحريق خالية من العوائق',
    ]),
    item('extinguishers_reachable', [
      'Fire extinguishers are in place and easy to reach',
      'طفايات الحريق في أماكنها ويسهل الوصول إليها',
    ]),
    item('waste_removed', [
      'Waste is collected and skips are not overfull',
      'النفايات مجمعة والحاويات غير ممتلئة فوق سعتها',
    ]),
    item('flammables_stored', [
      'Combustible waste and flammables are stored safely',
      'النفايات القابلة للاحتراق والمواد القابلة للاشتعال مخزنة بأمان',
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
      'لا توجد مسامير بارزة أو قطع قص حادة',
    ]),
    item('lighting_adequate', [
      'Work areas and walkways are well lit',
      'الإضاءة كافية في مناطق العمل والممرات',
    ]),
    item('welfare_clean', [
      'Toilets, rest and water points are clean and stocked',
      'دورات المياه وأماكن الراحة ونقاط المياه نظيفة ومجهزة',
    ]),
    item('shade_water', [
      'Shade and drinking water are provided in the hot season',
      'الظل ومياه الشرب متوفران في موسم الحر',
    ]),
  ],
});

const scaffold = checklist({
  key: 'hse.scaffold_weekly',
  kind: 'safety',
  title: ['Weekly scaffold inspection', 'الفحص الأسبوعي للسقالات'],
  subject: [identifier('scaffold_no', ['Scaffold or tag number', 'رقم السقالة أو بطاقة الفحص'])],
  items: [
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
      'حواجز الحماية والقضبان الوسطى وألواح حماية القدم مركبة',
    ]),
    item('access_safe', ['Ladders and access are secure', 'السلالم ووسائل الوصول مثبتة بأمان']),
    item('within_load_class', [
      'The load is within the scaffold’s load class',
      'الأحمال ضمن فئة تحميل السقالة',
    ]),
    item('no_unauthorised_change', [
      'No unauthorised alteration has been made',
      'لم تُجرَ أي تعديلات غير مصرح بها',
    ]),
    item('incomplete_bays_closed', [
      'Incomplete bays are closed off and tagged “do not use”',
      'الأجزاء غير المكتملة مغلقة وعليها بطاقة «ممنوع الاستخدام»',
    ]),
    item('power_lines_clear', [
      'The scaffold is clear of overhead power lines',
      'السقالة بعيدة عن خطوط الكهرباء العلوية',
    ]),
    item('checked_after_wind', [
      'The scaffold has been checked after any high wind',
      'تم فحص السقالة بعد أي رياح شديدة',
    ]),
    item('castors_locked', ['Castors are locked on mobile towers', 'عجلات الأبراج المتحركة مقفلة']),
  ],
});

const plant = checklist({
  key: 'hse.plant_prestart',
  kind: 'safety',
  title: ['Mobile plant pre-start check', 'فحص المعدات المتحركة قبل التشغيل'],
  subject: [
    identifier('plant_no', ['Plant number', 'رقم المعدة']),
    {
      key: 'plant_type',
      type: 'choice',
      label: text(['Plant type', 'نوع المعدة']),
      required: true,
      reportable: true,
      options: [
        option('excavator', ['Excavator', 'حفارة']),
        option('wheel_loader', ['Wheel loader', 'لودر بعجلات']),
        option('backhoe_loader', ['Backhoe loader', 'لودر بحفار خلفي']),
        option('dumper', ['Dumper', 'قلاب موقع']),
        option('roller', ['Roller', 'مدحلة']),
        option('forklift', ['Forklift', 'رافعة شوكية']),
        option('telehandler', ['Telehandler', 'رافعة تلسكوبية']),
        option('mobile_crane', ['Mobile crane', 'رافعة متحركة']),
        option('work_platform', ['Mobile elevating work platform', 'منصة عمل متحركة رافعة']),
        option('other', ['Other', 'أخرى']),
      ],
    },
    {
      key: 'plant_type_other',
      type: 'text',
      label: text(['Which type of plant', 'ما نوع المعدة']),
      maxLength: 80,
      visibleWhen: "plant_type == 'other'",
      requiredWhen: "plant_type == 'other'",
    },
  ],
  items: [
    item('operator_authorised', [
      'The operator is authorised for this machine',
      'المشغل مخول بتشغيل هذه المعدة',
    ]),
    item('certificate_valid', [
      'The third-party inspection certificate is valid',
      'شهادة فحص الطرف الثالث سارية',
    ]),
    item('fluids_checked', [
      'No fluid leaks and levels are correct',
      'لا توجد تسريبات ومستويات السوائل صحيحة',
    ]),
    item('hoses_sound', ['Hydraulic hoses are undamaged', 'الخراطيم الهيدروليكية سليمة']),
    item('brakes_steering', ['Brakes and steering work', 'المكابح والتوجيه تعمل']),
    item('tyres_tracks', ['Tyres or tracks are sound', 'الإطارات أو الجنازير سليمة']),
    item('attachments_secure', [
      'Quick hitch and attachments are secure',
      'الوصلة السريعة والملحقات مثبتة بإحكام',
    ]),
    item('seat_belt', ['The seat belt is fitted and works', 'حزام الأمان مركب ويعمل']),
    item('mirrors_cameras', [
      'Mirrors and cameras are clean and work',
      'المرايا والكاميرات نظيفة وتعمل',
    ]),
    item('warnings_work', [
      'Horn, lights and reversing alarm work',
      'المنبه والأضواء وإنذار الرجوع تعمل',
    ]),
    item('guards_fitted', ['Guards are fitted', 'واقيات الحماية مركبة']),
    item('extinguisher_on_board', [
      'A fire extinguisher is on board and in date',
      'طفاية الحريق موجودة وصلاحيتها سارية',
    ]),
  ],
});

export const SYSTEM_CHECKLISTS: readonly ShippedChecklist[] = [
  { seedVersion: 2, document: housekeeping },
  { seedVersion: 2, document: scaffold },
  { seedVersion: 2, document: plant },
  { seedVersion: 1, document: consultantSiteInspection },
];
