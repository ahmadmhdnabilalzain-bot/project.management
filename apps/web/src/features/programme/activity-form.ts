/** What the activity dialog holds, and the change it sends. Pure. */
import type {
  ChangeProgramme,
  Programme,
  ProgrammeActivity,
  ProgrammeActivityInput,
  ProgrammeLink,
} from '@pm/contracts';

export const CONSTRAINTS = [
  'startNoEarlierThan',
  'startNoLaterThan',
  'finishNoEarlierThan',
  'finishNoLaterThan',
] as const;

type DateField = (typeof CONSTRAINTS)[number] | 'actualStart' | 'actualFinish';

export type Values = Record<
  | 'code'
  | 'nameEn'
  | 'nameAr'
  | 'durationDays'
  | 'remainingDays'
  | 'wbsNodeId'
  | 'calendarId'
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
  startNoEarlierThan: activity?.startNoEarlierThan ?? '',
  startNoLaterThan: activity?.startNoLaterThan ?? '',
  finishNoEarlierThan: activity?.finishNoEarlierThan ?? '',
  finishNoLaterThan: activity?.finishNoLaterThan ?? '',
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
  return errors;
}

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
    startNoEarlierThan: orNull(values.startNoEarlierThan),
    startNoLaterThan: orNull(values.startNoLaterThan),
    finishNoEarlierThan: orNull(values.finishNoEarlierThan),
    finishNoLaterThan: orNull(values.finishNoLaterThan),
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
      lagDays: whole(entry.lagDays) ? Number(entry.lagDays) : 0,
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
