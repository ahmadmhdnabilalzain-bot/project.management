import type { DraftField, DraftValues } from './draft-form';

/** A field a colleague changed while this person had the form open. */
export interface FieldChange {
  readonly field: DraftField;
  readonly theirs: string;
  readonly mine: string;
  /** Both changed it, to different values: only the person can say which stands. */
  readonly isClash: boolean;
}

export function changesMeanwhile(
  fields: readonly DraftField[],
  base: DraftValues,
  mine: DraftValues,
  latest: DraftValues,
): readonly FieldChange[] {
  return fields
    .filter((field) => latest[field] !== base[field])
    .map((field) => {
      const typed = mine[field].trim();
      return {
        field,
        theirs: latest[field],
        mine: typed,
        isClash: typed !== base[field] && typed !== latest[field],
      };
    });
}

export type Choice = 'theirs' | 'mine';

/** The form on top of the newer version: what this person did not decide to keep is theirs. */
export function merged(
  values: DraftValues,
  changes: readonly FieldChange[],
  choices: Readonly<Partial<Record<DraftField, Choice>>>,
): DraftValues {
  const taken = changes
    .filter((change) => !change.isClash || choices[change.field] === 'theirs')
    .map((change) => [change.field, change.theirs] as const);
  return { ...values, ...Object.fromEntries(taken) };
}
