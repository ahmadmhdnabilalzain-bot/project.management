/** What comes before each activity, as the table words it. Pure. */
import type { Programme } from '@pm/contracts';

/** The links are read once, so that a long programme stays quick. */
export function predecessorTexts({ activities, links }: Programme): ReadonlyMap<string, string> {
  const codes = new Map(activities.map((a) => [a.id, a.code]));
  const texts = new Map<string, string[]>();
  for (const { successorId, predecessorId, type, lagDays } of links) {
    const lag = lagDays === 0 ? '' : lagDays > 0 ? `+${lagDays}` : lagDays;
    const text = `${codes.get(predecessorId) ?? ''} ${type}${lag}`;
    const held = texts.get(successorId);
    if (held === undefined) texts.set(successorId, [text]);
    else held.push(text);
  }
  return new Map([...texts].map(([id, parts]) => [id, parts.join(', ')]));
}
