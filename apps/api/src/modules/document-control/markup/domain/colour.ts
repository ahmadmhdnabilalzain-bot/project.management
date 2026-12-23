import { MARKUP_COLOURS, type MarkupColour } from '@pm/contracts';

const HEX_DIGITS_USED = 6;

/** The same person has the same colour on every file and revision; two people may share one. */
export function colourOf(userId: string): MarkupColour {
  const index = Number.parseInt(userId.slice(-HEX_DIGITS_USED), 16) % MARKUP_COLOURS.length;
  return MARKUP_COLOURS[index] ?? MARKUP_COLOURS[0];
}
