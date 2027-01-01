import type { InspectionChoices } from '@pm/contracts';
import {
  type Discipline,
  DISCIPLINE_CODES,
  DISCIPLINES,
  disciplineOf,
} from '../document-control/disciplines';

/**
 * The disciplines a new request offers. A person without a limit is offered every usual one, by the
 * project's code where its appointments name it, and the project's other codes after them. Two
 * codes of one discipline keep their code in the label, as each may reach other people.
 */
export function offeredDisciplines(
  { disciplines, anyDiscipline }: Pick<InspectionChoices, 'disciplines' | 'anyDiscipline'>,
  name: (discipline: Discipline) => string,
): { value: string; label: string }[] {
  const usual = anyDiscipline
    ? DISCIPLINES.flatMap((key) => {
        const named = disciplines.filter((code) => disciplineOf(code) === key);
        return named.length > 0 ? named : [DISCIPLINE_CODES[key][0]];
      })
    : [];
  const codes = [...new Set([...usual, ...disciplines])];
  const known = codes.map((code) => disciplineOf(code));
  return codes.map((value, index) => {
    const key = known[index];
    if (key === undefined) return { value, label: value };
    const isShared = known.filter((other) => other === key).length > 1;
    return { value, label: isShared ? `${name(key)} (${value})` : name(key) };
  });
}

/** The places that take a request of this discipline; every one while none is chosen. */
export function placesFor(
  locations: InspectionChoices['locations'],
  disciplineCode: string,
): InspectionChoices['locations'] {
  // The server names the codes as it stores them, in upper case.
  const code = disciplineCode.toUpperCase();
  return code === '' ? locations : locations.filter((place) => place.only?.includes(code) ?? true);
}
