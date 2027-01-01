/** The pens of the sketches. */
export const range = (count: number): number[] =>
  Array.from({ length: count }, (_, index) => index);

export const LINE = 'fill-none stroke-text-muted';
export const HEAVY = 'fill-none stroke-text';
export const SOLID = 'fill-surface stroke-text-muted';
export const SHADE = 'fill-divider stroke-text-muted';
export const FAULT = 'fill-none stroke-critical';
export const GOOD = 'fill-none stroke-positive';
