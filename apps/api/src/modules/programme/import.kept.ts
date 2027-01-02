/**
 * What only the app holds of an activity and no programme file carries. A later import keeps it for
 * the activity with the same code, and says what it cannot keep (design programme.md §7).
 */
import type { ProgrammeActivity, ProgrammeImportReport } from '@pm/contracts';

export type KeptActivity = Pick<ProgrammeActivity, 'id' | 'code' | 'nameAr' | 'responsibleOrgId'>;

export const byCode = (activities: readonly KeptActivity[]): ReadonlyMap<string, KeptActivity> =>
  new Map(activities.map((activity) => [activity.code, activity]));

/** One warning for each value whose activity has no match among the codes of the file. */
export function lossesOf(
  current: readonly KeptActivity[],
  incoming: readonly { readonly code: string }[],
): ProgrammeImportReport['warnings'] {
  const codes = new Set(incoming.map((activity) => activity.code));
  return current
    .filter((activity) => !codes.has(activity.code))
    .flatMap(({ code, nameAr, responsibleOrgId }) => [
      ...(nameAr === null ? [] : [{ code: 'ARABIC_NAME_LOST', ref: code }]),
      ...(responsibleOrgId === null ? [] : [{ code: 'RESPONSIBLE_COMPANY_LOST', ref: code }]),
    ]);
}
