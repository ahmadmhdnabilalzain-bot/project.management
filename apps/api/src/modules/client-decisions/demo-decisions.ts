/**
 * The two demo decisions (design D6), as `docs/design/demo-seed/19-provisional-decisions.yaml` has
 * them: one overdue, and one whose approved sample the client still has to choose. A test holds the
 * two together. The descriptions are not in the file; the product asks for one before sending.
 */
import type { CreateDecisionRequest } from '@pm/contracts';

export interface DemoDecision {
  /** The id in the seed file. */
  readonly id: string;
  readonly titleEn: string;
  readonly titleAr: string;
  /** The company the decision affects, by its demo reference. */
  readonly affected: string;
  /** Days from today; negative is past. */
  readonly dueDay: number;
  readonly dueReasonCode: CreateDecisionRequest['dueReasonCode'];
  readonly effectAreas: NonNullable<CreateDecisionRequest['effectAreas']>;
  readonly description: string;
  readonly lateEffectText: string;
  readonly options: readonly {
    readonly labelEn: string;
    readonly labelAr: string;
    readonly recommended: boolean;
  }[];
}

export const DEMO_DECISIONS: readonly DemoDecision[] = [
  {
    id: 'dec-001',
    titleEn: 'Choose the finish of the apartment door hardware',
    titleAr: 'اختيار تشطيب إكسسوارات أبواب الشقق',
    affected: 'gc-ironbark',
    dueDay: -3,
    dueReasonCode: 'agreed_in_meeting',
    effectAreas: ['programme', 'quality'],
    description: 'Which finish do the apartment door handles and hinges take?',
    lateEffectText:
      'The hardware order has a 35 working day lead time. A later decision delays the joinery start.',
    options: [
      { labelEn: 'Brushed stainless steel', labelAr: 'فولاذ مقاوم للصدأ مصقول', recommended: true },
      { labelEn: 'Matt black', labelAr: 'أسود مطفي', recommended: false },
      { labelEn: 'Satin brass', labelAr: 'نحاس ساتان', recommended: false },
    ],
  },
  {
    id: 'dec-002',
    titleEn: 'Choose the sanitary-ware set for the apartment bathrooms',
    titleAr: 'اختيار طقم الأدوات الصحية لحمامات الشقق',
    affected: 'mep-palmcool',
    // The file has it decided. A decision cannot be signed yet, so it is still asked, and not late.
    dueDay: 5,
    dueReasonCode: 'no_programme_link',
    effectAreas: ['quality'],
    description: 'Which sanitary-ware set is ordered for the apartment bathrooms?',
    lateEffectText:
      'The sanitary-ware order is placed after the choice. A later choice delays the bathroom fit-out.',
    options: [
      {
        labelEn: 'Wall-hung set, white (the approved sample)',
        labelAr: 'طقم معلق أبيض (العينة المعتمدة)',
        recommended: true,
      },
      { labelEn: 'Floor-standing set, white', labelAr: 'طقم أرضي أبيض', recommended: false },
    ],
  },
];
