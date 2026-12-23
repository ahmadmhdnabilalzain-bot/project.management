import { partyClassOf, partyTypeSchema } from '@pm/contracts';

/** Which of the three front pages a seat is given: the question it is judged by differs. */
export type Side = 'developer' | 'consultant' | 'contractor';

/** A seat that is neither a developer's nor a consultant's is one that does the work. */
export function sideOf(partyType: string): Side {
  const known = partyTypeSchema.safeParse(partyType);
  const partyClass = known.success ? partyClassOf(known.data) : undefined;
  return partyClass === 'developer' || partyClass === 'consultant' ? partyClass : 'contractor';
}
