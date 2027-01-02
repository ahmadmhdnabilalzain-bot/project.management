/** The terms, events and notices of the demo's main contract: invented. Days count from seeding. */
import type {
  ContractEventKind,
  MobilisationKind,
  MoneyTermKey,
  NoticeKind,
  TermKey,
} from '@pm/contracts';

export const DEMO_EMPLOYER = 'dev-cedar-plateau';
export const DEMO_CONTRACTOR = 'gc-ironbark';
export const DEMO_MAIN_CONTRACT =
  'Main construction contract (civil, architectural and structure package)';

/** All the terms hold from the day the contract began. */
export const DEMO_TERMS_DAY = -340;

export const DEMO_TERMS: readonly {
  readonly key: TermKey;
  readonly days?: number;
  readonly text?: string;
  readonly clause: string;
}[] = [
  { key: 'claim_notice_period_days', days: 28, clause: '20.2.1' },
  { key: 'notice_reply_period_days', days: 14, clause: '1.3' },
  { key: 'certification_period_days', days: 28, clause: '14.6' },
  { key: 'payment_period_days', days: 56, clause: '14.7' },
  { key: 'payment_due_basis', text: 'certificate_date', clause: '14.7' },
  { key: 'governing_law', text: 'The laws of the United Arab Emirates', clause: '1.4' },
];

export const DEMO_MONEY_TERMS: readonly {
  readonly key: MoneyTermKey;
  readonly basisPoints?: number;
  readonly amountAed?: number;
  readonly clause: string;
}[] = [
  { key: 'retention_rate', basisPoints: 1000, clause: '14.3' },
  { key: 'retention_cap_rate', basisPoints: 500, clause: '14.3' },
  { key: 'advance_rate', basisPoints: 1000, clause: '14.2' },
  { key: 'delay_damages_per_day', amountAed: 25_000, clause: '8.8' },
];

export const DEMO_EVENTS: readonly { readonly kind: ContractEventKind; readonly day: number }[] = [
  { kind: 'site_possession', day: -335 },
  { kind: 'commencement', day: -330 },
];

/** Served by the contractor on the employer. One is long past its reply date, one is not yet. */
export const DEMO_NOTICES: readonly {
  readonly kind: NoticeKind;
  readonly subject: string;
  readonly clause: string;
  readonly servedDay: number;
}[] = [
  { kind: 'delay', subject: 'Late access to the podium level', clause: '8.5', servedDay: -40 },
  {
    kind: 'hindrance',
    subject: 'Design details of the facade are awaited',
    clause: '1.9',
    servedDay: -3,
  },
];

/** The contractor's checklist: one done in time, one done late, one overdue, one still ahead. */
export const DEMO_MOBILISATION: readonly {
  readonly kind: MobilisationKind;
  readonly title: string;
  readonly dueDay: number;
  readonly doneDay?: number;
}[] = [
  {
    kind: 'site_offices',
    title: 'Site offices and welfare cabins',
    dueDay: -300,
    doneDay: -305,
  },
  {
    kind: 'temporary_power',
    title: 'Temporary power connection',
    dueDay: -290,
    doneDay: -270,
  },
  { kind: 'signboard', title: 'Bilingual project signboard', dueDay: -14 },
  { kind: 'permit_to_start', title: 'Permit for night works', dueDay: 30 },
];
