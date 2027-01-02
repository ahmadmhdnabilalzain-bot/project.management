/** Who may receive the records of a company that leaves, and why another may not. */
import type { HeldRecords } from '../../../platform/grants/index.js';
import type { RemovalPreview } from '../participant-removal.contract.js';
import type { Appointment } from '../repositories/participant-removal.repository.js';

/** Records about a named person: the client side and consultants take them only for their own. */
const NAMED_PEOPLE_TYPES: readonly string[] = ['attendance_event'];
const OUTSIDE_NAMES: readonly string[] = ['developer', 'consultant'];

/** A refusal names this many records; the preview lists every one. */
const NAMED_IN_REFUSAL = 10;

export function reviewingRefusal(references: readonly string[]): string {
  const named = references.slice(0, NAMED_IN_REFUSAL).join(', ');
  const more = references.length - NAMED_IN_REFUSAL;
  const list = more > 0 ? `${named} and ${String(more)} more` : named;
  return `This company is still reviewing ${list}, which it would receive, and no company approves what it owns. Have those reviews decided first, or choose another company.`;
}

/** The host or an active main contractor with a login, other than the leaving company (rule 4). */
export function receiversOf(
  all: readonly Appointment[],
  leaving: string,
  records: readonly HeldRecords[],
  reviewing: ReadonlyMap<string, readonly string[]>,
): Omit<RemovalPreview['receivers'][number], 'claimsThatStay'>[] {
  const named = records.some((held) => NAMED_PEOPLE_TYPES.includes(held.recordType));
  const eligible = all.filter(
    (each) =>
      each.organisationId !== leaving &&
      each.status === 'active' &&
      each.accessMode === 'user' &&
      (each.isHost || each.partyType === 'main_contractor'),
  );
  const byCompany = new Map(eligible.map((each) => [each.organisationId, each]));
  return [...byCompany.values()].map(({ organisationId, nameEn, nameAr }) => {
    const outside = all.some(
      (each) => each.organisationId === organisationId && OUTSIDE_NAMES.includes(each.partyClass),
    );
    return {
      organisationId,
      nameEn,
      nameAr,
      blockedBy:
        named && outside
          ? ('NAMED_PEOPLE' as const)
          : reviewing.has(organisationId)
            ? ('REVIEWING' as const)
            : null,
      reviewing: [...(reviewing.get(organisationId) ?? [])],
    };
  });
}
