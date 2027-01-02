/** Which activities a picker offers for what was typed. Pure. */
import type { ProgrammeActivity } from '@pm/contracts';

export const OPTIONS_SHOWN = 50;

/**
 * The first matches by code or by either name, the chosen one always among them, and how many
 * match in all.
 */
export function matchingActivities(
  activities: readonly ProgrammeActivity[],
  text: string,
  chosen: string,
): { readonly shown: readonly ProgrammeActivity[]; readonly count: number } {
  const wanted = text.trim().toLocaleLowerCase();
  const matches = activities.filter((a) =>
    [a.code, a.nameEn, a.nameAr ?? ''].some((part) => part.toLocaleLowerCase().includes(wanted)),
  );
  const first = matches.slice(0, OPTIONS_SHOWN);
  const held = activities.find((a) => a.id === chosen);
  const shown = held === undefined || first.includes(held) ? first : [held, ...first];
  return { shown, count: matches.length };
}
