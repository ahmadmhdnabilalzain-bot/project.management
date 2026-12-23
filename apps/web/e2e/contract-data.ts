import type { ContractDatesView, ContractListItem, ContractPartyView } from '@pm/contracts';

/** Synthetic contracts for the fake API: a small tree, in the words of the reader's language. */
const id = (tail: string) => `0190c7a1-0000-7000-8000-000000c${tail.padStart(5, '0')}`;

export const COMPANY_IDS = {
  client: id('0a1'),
  builder: '0190c7a1-0000-7000-8000-00000000000a',
  engineer: id('0a3'),
  lifts: id('0a4'),
  facade: id('0a5'),
  lead: id('0a6'),
};

const COMPANIES = {
  client: ['Cedar Plateau Developments', 'سيدار بلاتو للتطوير'],
  builder: ['Gulf Build', 'الخليج للبناء'],
  engineer: ['Keystone Site Supervision', 'كيستون للإشراف'],
  lifts: ['Skyhollow Vertical Transport', 'سكاي هولو للمصاعد'],
  facade: ['Glasswing Facade Systems', 'جلاس وينج للواجهات'],
  lead: ['Alder and Finch Architects', 'ألدر وفينش للعمارة'],
} as const;

const party = (
  company: keyof typeof COMPANIES,
  role: ContractPartyView['role'],
): ContractPartyView => ({
  participantId: COMPANY_IDS[company],
  organisationId: COMPANY_IDS[company],
  organisationName: COMPANIES[company][0],
  organisationNameAr: COMPANIES[company][1],
  role,
});

export function contracts(projectId: string, language: 'en' | 'ar'): ContractListItem[] {
  const words = (en: string, ar: string) => (language === 'en' ? en : ar);
  const base = {
    projectId,
    contractForm: null,
    pricingBasis: null,
    parentContractId: null,
    isPrimary: false,
    createdByParticipantId: COMPANY_IDS.client,
    rowVersion: 3,
  };
  const main = id('1');
  return [
    {
      ...base,
      id: main,
      kind: 'main',
      reference: 'MT1-CTR-001',
      title: words('Main construction contract', 'عقد المقاولة الرئيسي'),
      contractForm: 'fidic_red',
      pricingBasis: 'measured',
      isPrimary: true,
      parties: [
        party('client', 'employer'),
        party('builder', 'contractor'),
        party('engineer', 'engineer'),
      ],
    },
    {
      ...base,
      id: id('2'),
      kind: 'subcontract',
      reference: 'MT1-CTR-003',
      title: words('Passenger lifts', 'مصاعد الركاب'),
      parentContractId: main,
      parties: [party('builder', 'employer'), party('lifts', 'contractor')],
    },
    {
      ...base,
      id: id('3'),
      kind: 'subcontract',
      reference: 'MT1-CTR-004',
      title: words('Facade and glazing', 'الواجهات والزجاج'),
      parentContractId: main,
      parties: [party('builder', 'employer'), party('facade', 'contractor')],
    },
    {
      ...base,
      id: id('4'),
      kind: 'consultancy',
      reference: 'MT1-CTR-002',
      title: words('Lead consultant agreement', 'اتفاقية الاستشاري الرئيسي'),
      parties: [party('client', 'employer'), party('lead', 'contractor')],
    },
  ];
}

export function dates(language: 'en' | 'ar'): ContractDatesView {
  const words = (en: string, ar: string) => (language === 'en' ? en : ar);
  return {
    contractId: id('1'),
    lastSeq: 2,
    initialCompletionDate: '2027-09-30',
    currentCompletionDate: '2027-10-21',
    adjustments: [
      {
        seq: 1,
        kind: 'initial',
        dateAfter: '2027-09-30',
        dateStated: null,
        daysDelta: 0,
        correctsSeq: null,
        eotClaimId: null,
        reason: words('As signed.', 'حسب العقد الموقَّع.'),
        decidedAt: '2025-11-02T06:00:00.000Z',
      },
      {
        seq: 2,
        kind: 'eot_accepted',
        dateAfter: '2027-10-21',
        dateStated: null,
        daysDelta: 21,
        correctsSeq: null,
        eotClaimId: id('e1'),
        reason: words('Late access to the basement.', 'تأخر تسليم القبو.'),
        decidedAt: '2026-10-14T06:00:00.000Z',
      },
    ],
  };
}
