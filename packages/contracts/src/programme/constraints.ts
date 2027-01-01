/**
 * The constraints of an activity (design programme.md §3.6): a primary and a secondary, as an XER
 * holds them. The calculation reads four date limits, derived here and nowhere else.
 */
export const CONSTRAINT_BOUNDS = [
  'startNoEarlierThan',
  'startNoLaterThan',
  'finishNoEarlierThan',
  'finishNoLaterThan',
] as const;
/** "On" sets both limits of its side, so it stands alone. */
export const CONSTRAINT_TYPES = [...CONSTRAINT_BOUNDS, 'startOn', 'finishOn'] as const;

export type ConstraintBound = (typeof CONSTRAINT_BOUNDS)[number];
export type ConstraintType = (typeof CONSTRAINT_TYPES)[number];
export type DateLimits = Readonly<Record<ConstraintBound, string | null>>;

export interface ConstraintSlots {
  readonly constraintType: ConstraintType | null;
  readonly constraintDate: string | null;
  readonly constraint2Type: ConstraintType | null;
  readonly constraint2Date: string | null;
}

export const NO_CONSTRAINTS: ConstraintSlots = {
  constraintType: null,
  constraintDate: null,
  constraint2Type: null,
  constraint2Date: null,
};

const LIMITED: Readonly<Record<ConstraintType, readonly ConstraintBound[]>> = {
  startNoEarlierThan: ['startNoEarlierThan'],
  startNoLaterThan: ['startNoLaterThan'],
  finishNoEarlierThan: ['finishNoEarlierThan'],
  finishNoLaterThan: ['finishNoLaterThan'],
  startOn: ['startNoEarlierThan', 'startNoLaterThan'],
  finishOn: ['finishNoEarlierThan', 'finishNoLaterThan'],
};

const isOn = (type: ConstraintType): boolean => LIMITED[type].length > 1;
const isNoEarlier = (type: ConstraintType): boolean => type.includes('NoEarlier');

/** One "no earlier" with one "no later", in either order. */
const isPair = (first: ConstraintType, second: ConstraintType): boolean =>
  !isOn(first) && !isOn(second) && isNoEarlier(first) !== isNoEarlier(second);

export function isAllowedConstraints(slots: ConstraintSlots): boolean {
  const { constraintType: first, constraint2Type: second } = slots;
  if ((first === null) !== (slots.constraintDate === null)) return false;
  if ((second === null) !== (slots.constraint2Date === null)) return false;
  if (second === null) return true;
  return first !== null && isPair(first, second);
}

export function limitsOf(slots: ConstraintSlots): DateLimits {
  const stated = [
    [slots.constraintType, slots.constraintDate],
    [slots.constraint2Type, slots.constraint2Date],
  ] as const;
  const limited = (bound: ConstraintBound): string | null =>
    stated.find(([type]) => type !== null && LIMITED[type].includes(bound))?.[1] ?? null;
  return {
    startNoEarlierThan: limited('startNoEarlierThan'),
    startNoLaterThan: limited('startNoLaterThan'),
    finishNoEarlierThan: limited('finishNoEarlierThan'),
    finishNoLaterThan: limited('finishNoLaterThan'),
  };
}

interface Stated {
  readonly type: ConstraintType;
  readonly date: string;
}

/** One side's limits: the same day both ways is "on". */
function side(
  on: ConstraintType,
  [notEarlier, notLater]: readonly [ConstraintBound, ConstraintBound],
  limits: DateLimits,
): Stated[] {
  const [after, before] = [limits[notEarlier], limits[notLater]];
  if (after !== null && after === before) return [{ type: on, date: after }];
  return [
    ...(after === null ? [] : [{ type: notEarlier, date: after }]),
    ...(before === null ? [] : [{ type: notLater, date: before }]),
  ];
}

/** The slots that state these limits; `dropped` when two slots cannot hold all of them. */
export function slotsOf(limits: DateLimits): {
  readonly slots: ConstraintSlots;
  readonly dropped: boolean;
} {
  const stated = [
    ...side('startOn', ['startNoEarlierThan', 'startNoLaterThan'], limits),
    ...side('finishOn', ['finishNoEarlierThan', 'finishNoLaterThan'], limits),
  ];
  const [first, ...rest] = stated;
  const second = first === undefined ? undefined : rest.find((s) => isPair(first.type, s.type));
  return {
    slots: {
      constraintType: first?.type ?? null,
      constraintDate: first?.date ?? null,
      constraint2Type: second?.type ?? null,
      constraint2Date: second?.date ?? null,
    },
    dropped: rest.length > (second === undefined ? 0 : 1),
  };
}
