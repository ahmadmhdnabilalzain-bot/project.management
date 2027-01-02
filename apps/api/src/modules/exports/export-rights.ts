/**
 * What a file was made with: the roles of the person and their limits. A file stays fetchable for
 * days, and is refused to its own requester once these are no longer the same (ADR-0017 D7).
 */
import { createHash } from 'node:crypto';
import type { Principal } from '@pm/policy';

/** The same value however the lists are ordered. */
const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).sort().join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value)
      .filter(([, held]) => held !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([key, held]) => `${key}:${canonical(held)}`).join(',')}}`;
  }
  return JSON.stringify(value);
};

export function rightsOf(principal: Principal, participantId: string): string {
  const { partyType, partyTypeId, hostTenant, assignments, clearances } = principal;
  const held = canonical({
    participantId,
    partyType,
    partyTypeId,
    hostTenant,
    assignments,
    clearances,
  });
  return createHash('sha256').update(held).digest('hex');
}
