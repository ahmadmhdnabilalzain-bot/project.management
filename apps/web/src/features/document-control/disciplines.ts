/**
 * The usual discipline codes. A project's codes are free text on the server, so this map only
 * names the ones it knows; the first code of each is what the filter sends.
 */
export const DISCIPLINE_CODES = {
  architecture: ['architecture', 'ar', 'arc', 'arch'],
  structure: ['structure', 'st', 'str'],
  mep: ['mep'],
  mechanical: ['mechanical', 'me', 'mec', 'hvac'],
  electrical: ['electrical', 'el', 'ele'],
  plumbing: ['plumbing', 'pl', 'plb'],
  fire: ['fire', 'fp', 'ff'],
  elv: ['elv'],
  civil: ['civil', 'cv', 'civ'],
  landscape: ['landscape', 'ls', 'lan'],
  interiors: ['interiors', 'id', 'int'],
} as const;
export type Discipline = keyof typeof DISCIPLINE_CODES;
export const DISCIPLINES = Object.keys(DISCIPLINE_CODES) as Discipline[];

export function disciplineOf(code: string): Discipline | undefined {
  const wanted = code.toLowerCase();
  return DISCIPLINES.find((key) => (DISCIPLINE_CODES[key] as readonly string[]).includes(wanted));
}
