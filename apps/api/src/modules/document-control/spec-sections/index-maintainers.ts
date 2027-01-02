import type { PartyType } from '@pm/contracts';

/**
 * Who keeps the index: the lead consultant and the client side, which holds the project's
 * administration. The API checks the list, and so does row security.
 */
export const INDEX_MAINTAINER_TYPES = [
  'developer',
  'pmc',
  'lead_consultant',
] as const satisfies readonly PartyType[];
