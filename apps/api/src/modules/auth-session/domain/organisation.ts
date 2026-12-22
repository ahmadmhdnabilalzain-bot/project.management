import type { SessionRecord } from './session-record.js';

/**
 * The company the screens show: the chosen one while the person still belongs to it, else the
 * only one, else none. It filters what is listed and never adds a right.
 */
export function activeOrganisation(
  record: Pick<SessionRecord, 'activeOrganisationId'>,
  profile: { readonly organisations: readonly { readonly organisationId: string }[] },
): string | null {
  const ids = profile.organisations.map((organisation) => organisation.organisationId);
  const chosen = ids.find((id) => id === record.activeOrganisationId);
  return chosen ?? (ids.length === 1 ? (ids[0] ?? null) : null);
}
