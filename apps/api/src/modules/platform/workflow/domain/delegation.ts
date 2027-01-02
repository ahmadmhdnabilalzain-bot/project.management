/** One delegation in force today: `from` hands their steps to `to`. */
export interface DelegationLink {
  readonly from: string;
  readonly to: string;
}

/** A delegate may have delegated onward; the chain is followed this far and no further (R-36). */
export const MAX_DELEGATION_HOPS = 3;

/** Whether maker-checker keeps a person off this step. */
export type Barred = (userId: string) => boolean;

const nobody: Barred = () => false;

/**
 * Everyone who may act for `userId`, nearest first. A loop ends where it meets itself, and nothing
 * passes through a barred person: delegation cannot launder a maker into a checker.
 */
export function delegatesOf(
  links: readonly DelegationLink[],
  userId: string,
  isBarred: Barred = nobody,
): readonly string[] {
  const seen = new Set<string>([userId]);
  let reached: readonly string[] = [userId];
  const found: string[] = [];
  for (let hop = 0; hop < MAX_DELEGATION_HOPS && reached.length > 0; hop += 1) {
    const next = links
      .filter((link) => reached.includes(link.from) && !seen.has(link.to) && !isBarred(link.to))
      .map((link) => link.to);
    reached = [...new Set(next)];
    for (const delegate of reached) {
      seen.add(delegate);
      found.push(delegate);
    }
  }
  return found;
}

/**
 * Whom `actorId` acts for on a step, or null when they act for themselves or for nobody. A
 * candidate always acts in their own name, whatever was delegated to them. A candidate who is not
 * barred is preferred; a barred actor is still named, so that the decision says why it refuses.
 */
export function actingForOf(
  links: readonly DelegationLink[],
  candidateIds: readonly string[],
  actorId: string,
  isBarred: Barred = nobody,
): string | null {
  if (candidateIds.includes(actorId)) {
    return null;
  }
  const passing: Barred = (userId) => userId !== actorId && isBarred(userId);
  const reaches = (candidate: string): boolean =>
    delegatesOf(links, candidate, passing).includes(actorId);
  const preferred = [...candidateIds].sort((a, b) => Number(isBarred(a)) - Number(isBarred(b)));
  return preferred.find(reaches) ?? null;
}
