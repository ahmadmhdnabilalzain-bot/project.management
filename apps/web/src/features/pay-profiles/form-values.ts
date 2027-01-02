import {
  MAX_DAILY_MINUTES,
  MAX_UNPAID_BREAK_MINUTES,
  MAX_WAGE_FILS,
  MIN_DAILY_MINUTES,
  PAY_ALLOWANCE_KINDS,
  type PayAllowanceKind,
  type PayPerson,
  type SavePayProfile,
} from '@pm/contracts';

/** The dialog's fields as typed. Amounts are dirhams, times are hours and minutes as numbers. */
export interface FormValues {
  readonly effectiveMonth: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly dailyHours: string;
  readonly restDay: string;
  readonly shiftWorker: boolean;
  readonly breakMinutes: string;
  readonly basic: string;
  readonly allowances: Readonly<Record<PayAllowanceKind, string>>;
}

export type FormField = Exclude<keyof FormValues, 'allowances'> | PayAllowanceKind;

const DIRHAMS = /^(\d{1,8})(?:\.(\d{1,2}))?$/u;

/** Dirhams as typed to whole fils, read digit by digit so that nothing passes through a float. */
export function toFils(text: string): number | null {
  const match = DIRHAMS.exec(text.trim());
  if (match === null) return null;
  const fils = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return fils <= MAX_WAGE_FILS ? fils : null;
}

export function fromFils(fils: number): string {
  const digits = String(fils).padStart(3, '0');
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

/** What the dialog opens with: the newest terms, or the usual working day from `month`. */
export function initialValues(person: PayPerson, month: string): FormValues {
  const { profile } = person;
  const allowances = Object.fromEntries(
    PAY_ALLOWANCE_KINDS.map((kind) => {
      const fils = profile?.wage?.allowancesFils[kind];
      return [kind, fils === undefined ? '' : fromFils(fils)];
    }),
  ) as Record<PayAllowanceKind, string>;
  return {
    effectiveMonth: month,
    startDate: profile?.startDate ?? '',
    endDate: profile?.endDate ?? '',
    dailyHours: String((profile?.dailyMinutes ?? 480) / 60),
    restDay: String(profile?.restDay ?? 7),
    shiftWorker: profile?.shiftWorker ?? false,
    breakMinutes: String(profile?.unpaidBreakMinutes ?? 60),
    basic: profile?.wage ? fromFils(profile.wage.basicFils) : '',
    allowances,
  };
}

const wholeNumber = (text: string): number | null =>
  /^\d{1,4}$/u.test(text.trim()) ? Number(text) : null;

/** The request, or the fields that keep it from being sent. */
export function toTerms(
  values: FormValues,
  expectedRevision: number | null,
): { terms: SavePayProfile; invalid: null } | { terms: null; invalid: ReadonlySet<FormField> } {
  const invalid = new Set<FormField>();
  if (values.effectiveMonth === '') invalid.add('effectiveMonth');
  if (values.startDate === '') invalid.add('startDate');
  if (values.endDate !== '' && values.endDate < values.startDate) invalid.add('endDate');
  const dailyMinutes = Math.round(Number(values.dailyHours) * 60);
  if (!(dailyMinutes >= MIN_DAILY_MINUTES && dailyMinutes <= MAX_DAILY_MINUTES)) {
    invalid.add('dailyHours');
  }
  const unpaidBreakMinutes = wholeNumber(values.breakMinutes);
  if (unpaidBreakMinutes === null || unpaidBreakMinutes > MAX_UNPAID_BREAK_MINUTES) {
    invalid.add('breakMinutes');
  }
  const basicFils = toFils(values.basic);
  if (basicFils === null || basicFils === 0) invalid.add('basic');
  const allowancesFils: Partial<Record<PayAllowanceKind, number>> = {};
  for (const kind of PAY_ALLOWANCE_KINDS) {
    if (values.allowances[kind].trim() === '') continue;
    const fils = toFils(values.allowances[kind]);
    if (fils === null) invalid.add(kind);
    else allowancesFils[kind] = fils;
  }
  if (invalid.size > 0 || basicFils === null || unpaidBreakMinutes === null) {
    return { terms: null, invalid };
  }
  return {
    terms: {
      effectiveMonth: values.effectiveMonth,
      startDate: values.startDate,
      endDate: values.endDate === '' ? null : values.endDate,
      dailyMinutes,
      restDay: Number(values.restDay),
      shiftWorker: values.shiftWorker,
      unpaidBreakMinutes,
      wage: { basicFils, allowancesFils },
      expectedRevision,
    },
    invalid: null,
  };
}
