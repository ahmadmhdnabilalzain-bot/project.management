/** What the two forms hold, as text, and what of it is sent. */
import {
  BLOCKER_IMPACT_LEVELS,
  BLOCKER_REASON_CATEGORIES,
  type BlockerDetail,
  type EditBlockerRequest,
  type RaiseBlockerRequest,
} from '@pm/contracts';

export interface Values {
  readonly blockedOrgId: string;
  readonly blockingOrgId: string;
  readonly titleEn: string;
  readonly titleAr: string;
  readonly description: string;
  readonly reasonCategory: string;
  readonly locationId: string;
  readonly wbsNodeId: string;
  readonly discipline: string;
  readonly neededBy: string;
  readonly impactLevel: string;
  readonly crewIdleCount: string;
  readonly estimatedDelayDays: string;
  readonly hasCost: boolean;
}
export type Field = keyof Values;
export type Errors = Partial<Record<Field, ErrorKey>>;
export type ErrorKey =
  'required' | 'titleNeeded' | 'placeNeeded' | 'holderNeeded' | 'dateNeeded' | 'number';

export const emptyValues = (blockedOrgId: string): Values => ({
  blockedOrgId,
  blockingOrgId: '',
  titleEn: '',
  titleAr: '',
  description: '',
  reasonCategory: '',
  locationId: '',
  wbsNodeId: '',
  discipline: '',
  neededBy: '',
  impactLevel: 'medium',
  crewIdleCount: '',
  estimatedDelayDays: '',
  hasCost: false,
});

export const valuesOf = (blocker: BlockerDetail): Values => ({
  ...emptyValues(blocker.blockedOrgId),
  titleEn: blocker.titleEn ?? '',
  titleAr: blocker.titleAr ?? '',
  description: blocker.description ?? '',
  locationId: blocker.locationId ?? '',
  wbsNodeId: blocker.wbsNodeId ?? '',
  impactLevel: blocker.impactLevel,
  crewIdleCount: blocker.crewIdleCount?.toString() ?? '',
  estimatedDelayDays: blocker.estimatedDelayDays?.toString() ?? '',
});

const isNumber = (text: string, isWhole: boolean) => {
  if (text.trim() === '') return true;
  const value = Number(text);
  return Number.isFinite(value) && value >= 0 && (!isWhole || Number.isInteger(value));
};

/** The checks both forms share. The server checks everything again. */
function shared(values: Values): Errors {
  const errors: Errors = {};
  if (values.titleEn.trim() === '' && values.titleAr.trim() === '') errors.titleEn = 'titleNeeded';
  if (!isNumber(values.crewIdleCount, true)) errors.crewIdleCount = 'number';
  if (!isNumber(values.estimatedDelayDays, false)) errors.estimatedDelayDays = 'number';
  return errors;
}

export function checkNew(values: Values, today: string, placeRequired: boolean): Errors {
  const errors = shared(values);
  if (values.blockedOrgId === '') errors.blockedOrgId = 'required';
  if (values.reasonCategory === '') errors.reasonCategory = 'required';
  if (values.locationId === '' && (placeRequired || values.wbsNodeId === '')) {
    errors.locationId = 'placeNeeded';
  }
  if (values.blockingOrgId === '' && values.wbsNodeId === '') errors.blockingOrgId = 'holderNeeded';
  if (values.neededBy === '' || values.neededBy < today) errors.neededBy = 'dateNeeded';
  return errors;
}

export function checkEdit(values: Values, hasActivity: boolean): Errors {
  const errors = shared(values);
  if (values.locationId === '' && !hasActivity) errors.locationId = 'placeNeeded';
  return errors;
}

const text = (value: string) => (value.trim() === '' ? undefined : value.trim());
const number = (value: string) => (value.trim() === '' ? undefined : Number(value));
const oneOf = <T extends string>(all: readonly T[], value: string, otherwise: T): T =>
  all.find((one) => one === value) ?? otherwise;

/** Only what was filled in: the contract takes an absent field, not an empty one. */
export function raiseBody(values: Values): Omit<RaiseBlockerRequest, 'clientId'> {
  const optional = {
    blockingOrgId: text(values.blockingOrgId),
    titleEn: text(values.titleEn),
    titleAr: text(values.titleAr),
    description: text(values.description),
    locationId: text(values.locationId),
    wbsNodeId: text(values.wbsNodeId),
    discipline: text(values.discipline),
    crewIdleCount: number(values.crewIdleCount),
    estimatedDelayDays: number(values.estimatedDelayDays),
  };
  const filled: Partial<RaiseBlockerRequest> = Object.fromEntries(
    Object.entries(optional).filter(([, value]) => value !== undefined),
  );
  return {
    ...filled,
    blockedOrgId: values.blockedOrgId,
    reasonCategory: oneOf(BLOCKER_REASON_CATEGORIES, values.reasonCategory, 'other'),
    neededBy: values.neededBy,
    impactLevel: oneOf(BLOCKER_IMPACT_LEVELS, values.impactLevel, 'medium'),
    hasCost: values.hasCost,
    source: { kind: 'manual' },
  };
}

export const EDITABLE = [
  'titleEn',
  'titleAr',
  'description',
  'impactLevel',
  'locationId',
  'crewIdleCount',
  'estimatedDelayDays',
] as const satisfies readonly Field[];
export type Editable = (typeof EDITABLE)[number];

/** Only the fields the person changed against what they started from; empty clears. */
export function editBody(values: Values, base: Values): EditBlockerRequest {
  const sent: [Editable, unknown][] = EDITABLE.filter(
    (field) => values[field].trim() !== base[field].trim(),
  ).map((field) => {
    const value = values[field].trim();
    if (field === 'impactLevel') return [field, value];
    if (value === '') return [field, null];
    return [
      field,
      field === 'crewIdleCount' || field === 'estimatedDelayDays' ? Number(value) : value,
    ];
  });
  const body: EditBlockerRequest = Object.fromEntries(sent);
  return body;
}

/**
 * Someone else saved meanwhile: a field the person left alone takes the new value, one they changed
 * stays theirs, and those changed by both are named.
 */
export function rebase(values: Values, base: Values, next: Values) {
  const both = EDITABLE.filter(
    (field) =>
      values[field] !== base[field] && next[field] !== base[field] && next[field] !== values[field],
  );
  const kept = Object.fromEntries(
    EDITABLE.map((field) => [field, values[field] === base[field] ? next[field] : values[field]]),
  );
  return { values: { ...values, ...kept }, both };
}
