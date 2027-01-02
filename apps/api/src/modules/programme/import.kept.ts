/**
 * What only the app holds of an activity and no programme file carries. A later import keeps it for
 * the same activity of the file, and lists what it cannot keep (design programme.md §7).
 */
import type { ProgrammeActivity, ProgrammeImportReport } from '@pm/contracts';

export type KeptActivity = Pick<
  ProgrammeActivity,
  'id' | 'code' | 'nameEn' | 'nameAr' | 'responsibleOrgId'
>;

/** The activity of the programme that one of the file is, if it can be told. */
export type Keeping = (incoming: {
  readonly code: string;
  readonly name: string;
}) => KeptActivity | undefined;

/**
 * By code. The code of a Project XML activity is its UID, which another tool may give to another
 * task: there the name has to be the same too. What does not match is listed, never guessed.
 */
export function keeping(current: readonly KeptActivity[], format: 'xer' | 'xml'): Keeping {
  const byCode = new Map(current.map((activity) => [activity.code, activity]));
  return ({ code, name }) => {
    const found = byCode.get(code);
    return format === 'xml' && found?.nameEn !== name.trim() ? undefined : found;
  };
}

/** Each activity the import removes, and each value that goes with it. */
export function lossesOf(
  current: readonly KeptActivity[],
  incoming: readonly { readonly id: string }[],
): ProgrammeImportReport['warnings'] {
  const kept = new Set(incoming.map((activity) => activity.id));
  return current
    .filter((activity) => !kept.has(activity.id))
    .flatMap(({ code, nameAr, responsibleOrgId }) => [
      { code: 'ACTIVITY_REMOVED', ref: code },
      ...(nameAr === null ? [] : [{ code: 'ARABIC_NAME_LOST', ref: code }]),
      ...(responsibleOrgId === null ? [] : [{ code: 'RESPONSIBLE_COMPANY_LOST', ref: code }]),
    ]);
}
