import type { EmergencyCompany, EntryRow } from './emergency.repository.js';

interface Seat {
  readonly id: string;
  readonly participantId: string;
}

/**
 * Splits the lines by whether the company they call is still on the project. A line of a company
 * that left is off the tree and the poster at once; the next confirmation retires it.
 */
export function byPresence(
  entries: readonly EntryRow[],
  seats: readonly Seat[],
  companies: readonly EmergencyCompany[],
): { readonly present: EntryRow[]; readonly departed: EntryRow[] } {
  const here = new Set(companies.map(({ participantId }) => participantId));
  const companyOfSeat = new Map(seats.map((seat) => [seat.id, seat.participantId]));
  const hasLeft = (entry: EntryRow): boolean => {
    const company =
      entry.positionId === null ? entry.participantId : companyOfSeat.get(entry.positionId);
    // No company at all: an outside service, or a seat the chart no longer has (shown as empty).
    return company !== null && company !== undefined && !here.has(company);
  };
  return {
    present: entries.filter((entry) => !hasLeft(entry)),
    departed: entries.filter(hasLeft),
  };
}
