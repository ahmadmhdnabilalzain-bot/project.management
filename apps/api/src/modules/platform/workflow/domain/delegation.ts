/** One delegation in force today: `from` hands their steps to `to`. */
export interface DelegationLink {
  readonly from: string;
  readonly to: string;
}

/** A delegate may have delegated onward; the chain is followed this far and no further (R-36). */
export const MAX_DELEGATION_HOPS = 3;

/** Everyone who may act for `userId`, nearest first. A loop ends where it meets itself. */
export function delegatesOf(links: readonly DelegationLink[], userId: string): readonly string[] {
  const seen = new Set<string>([userId]);
  let reached: readonly string[] = [userId];
  const found: string[] = [];
  for (let hop = 0; hop < MAX_DELEGATION_HOPS && reached.length > 0; hop += 1) {
    reached = links
      .filter((link) => reached.includes(link.from) && !seen.has(link.to))
      .map((link) => link.to);
    for (const delegate of new Set(reached)) {
      seen.add(delegate);
      found.push(delegate);
    }
  }
  return found;
}

/**
 * Whom `actorId` acts for on a step, or null when they act for themselves or for nobody. A
 * candidate always acts in their own name, whatever was delegated to them.
 */
export function actingForOf(
  links: readonly DelegationLink[],
  candidateIds: readonly string[],
  actorId: string,
): string | null {
  if (candidateIds.includes(actorId)) {
    return null;
  }
  return candidateIds.find((candidate) => delegatesOf(links, candidate).includes(actorId)) ?? null;
}
