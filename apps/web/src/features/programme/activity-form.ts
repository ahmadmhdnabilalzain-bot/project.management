/** What the activity dialog holds, and the change it sends. Pure. */
import {
  type ChangeProgramme,
  CONSTRAINT_TYPES,
  type ConstraintSlots,
  type ConstraintType,
  isAllowedConstraints,
  NO_CONSTRAINTS,
  type Programme,
  type ProgrammeActivity,
  type ProgrammeActivityInput,
  type ProgrammeLink,
} from '@pm/contracts';

type DateField = 'constraintDate' | 'constraint2Date' | 'actualStart' | 'actualFinish';

/** What may stand as the second limit beside this first one. */
export const secondaryTypesOf = (primary: string): ConstraintType[] =>
  CONSTRAINT_TYPES.filter((second) =>
    isAllowedConstraints({
      constraintType: typeOf(primary),
      constraintDate: ANY_DAY,
      constraint2Type: second,
      constraint2Date: ANY_DAY,
    }),
  );

/** Only the types decide which pair is allowed. */
const ANY_DAY = '2000-01-01';

const typeOf = (text: string): ConstraintType | null =>
  CONSTRAINT_TYPES.find((type) => type === text) ?? null;

/** The two slots as the form states them; a second one that no longer fits is left out. */
function constraintsOf(values: Values): ConstraintSlots {
  const first = typeOf(values.constraintType);
  if (first === null) return NO_CONSTRAINTS;
  const second = secondaryTypesOf(first).find((type) => type === values.constraint2Type) ?? null;
  return {
    constraintType: first,
    constraintDate: orNull(values.constraintDate),
    constraint2Type: second,
    constraint2Date: second === null ? null : orNull(values.constraint2Date),
  };
}

export type Values = Record<
  | 'code'
  | 'nameEn'
  | 'nameAr'
  | 'durationDays'
  | 'remainingDays'
  | 'wbsNodeId'
  | 'calendarId'
  | 'constraintType'
  | 'constraint2Type'
  | DateField,
  string
> & { kind: ProgrammeActivity['kind'] };

export interface Predecessor {
  readonly predecessorId: string;
  readonly type: ProgrammeLink['type'];
  readonly lagDays: string;
}

export const valuesOf = (
  activity: ProgrammeActivity | undefined,
  defaults: { readonly wbsNodeId: string; readonly calendarId: string },
): Values => ({
  code: activity?.code ?? '',
  nameEn: activity?.nameEn ?? '',
  nameAr: activity?.nameAr ?? '',
  kind: activity?.kind ?? 'task',
  durationDays: String(activity?.durationDays ?? 5),
  remainingDays: activity?.remainingDays?.toString() ?? '',
  wbsNodeId: activity?.wbsNodeId ?? defaults.wbsNodeId,
  calendarId: activity?.calendarId ?? defaults.calendarId,
  constraintType: activity?.constraintType ?? '',
  constraintDate: activity?.constraintDate ?? '',
  constraint2Type: activity?.constraint2Type ?? '',
  constraint2Date: activity?.constraint2Date ?? '',
  actualStart: activity?.actualStart ?? '',
  actualFinish: activity?.actualFinish ?? '',
});

export const predecessorsOf = (programme: Programme, id: string | undefined): Predecessor[] =>
  programme.links
    .filter((link) => link.successorId === id)
    .map(({ predecessorId, type, lagDays }) => ({
      predecessorId,
      type,
      lagDays: String(lagDays),
    }));

const CODE = /^[A-Za-z0-9._/-]{1,40}$/;
const whole = (text: string) => /^-?\d+$/.test(text.trim());

export type FieldError = 'required' | 'code' | 'number';

/** What the form cannot send, by field. The server judges the rest. */
export function errorsOf(values: Values): Partial<Record<keyof Values, FieldError>> {
  const errors: Partial<Record<keyof Values, FieldError>> = {};
  if (!CODE.test(values.code.trim())) errors.code = values.code.trim() === '' ? 'required' : 'code';
  if (values.nameEn.trim() === '') errors.nameEn = 'required';
  if (values.wbsNodeId === '') errors.wbsNodeId = 'required';
  const duration = Number(values.durationDays);
  if (values.kind === 'task' && !(whole(values.durationDays) && duration >= 1)) {
    errors.durationDays = 'number';
  }
  if (values.remainingDays !== '' && !(whole(values.remainingDays) && +values.remainingDays >= 0)) {
    errors.remainingDays = 'number';
  }
  const { constraintType, constraintDate, constraint2Type, constraint2Date } =
    constraintsOf(values);
  if (constraintType !== null && constraintDate === null) errors.constraintDate = 'required';
  if (constraint2Type !== null && constraint2Date === null) errors.constraint2Date = 'required';
  return errors;
}

/** The rows that name an activity and give no whole number of days for the lag, by position. */
export const badLagsOf = (predecessors: readonly Predecessor[]): ReadonlySet<number> =>
  new Set(
    predecessors.flatMap((entry, index) =>
      entry.predecessorId !== '' && !whole(entry.lagDays) ? [index] : [],
    ),
  );

const orNull = (text: string) => (text.trim() === '' ? null : text.trim());

function activityOf(
  values: Values,
  id: string,
  responsibleOrgId: string | null,
): ProgrammeActivityInput {
  return {
    id,
    wbsNodeId: values.wbsNodeId,
    code: values.code.trim(),
    nameEn: values.nameEn.trim(),
    nameAr: orNull(values.nameAr),
    kind: values.kind,
    durationDays: values.kind === 'task' ? Number(values.durationDays) : 0,
    calendarId: values.calendarId,
    ...constraintsOf(values),
    actualStart: orNull(values.actualStart),
    actualFinish: orNull(values.actualFinish),
    remainingDays: values.remainingDays === '' ? null : Number(values.remainingDays),
    responsibleOrgId,
  };
}

const keyOf = (link: Pick<ProgrammeLink, 'predecessorId' | 'type'>) =>
  `${link.predecessorId}/${link.type}`;

/** The activity as the form has it, and the links to add, change and remove. */
export function changeOf(
  programme: Programme,
  activity: ProgrammeActivity | undefined,
  id: string,
  values: Values,
  predecessors: readonly Predecessor[],
): ChangeProgramme {
  const wanted = predecessors
    .filter((entry) => entry.predecessorId !== '')
    .map((entry) => ({
      predecessorId: entry.predecessorId,
      successorId: id,
      type: entry.type,
      lagDays: Number(entry.lagDays),
    }));
  const kept = new Set(wanted.map(keyOf));
  const removed = programme.links
    .filter((link) => link.successorId === id && !kept.has(keyOf(link)))
    .map(({ predecessorId, successorId, type }) => ({ predecessorId, successorId, type }));
  return {
    upsertActivities: [activityOf(values, id, activity?.responsibleOrgId ?? null)],
    ...(wanted.length === 0 ? {} : { upsertLinks: wanted }),
    ...(removed.length === 0 ? {} : { removeLinks: removed }),
  };
}
