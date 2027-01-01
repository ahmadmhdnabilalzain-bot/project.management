/**
 * Pieces of text on one baseline that touch are one line: a drawing program may write a label or a
 * number letter by letter.
 */
import { clean, isArabic } from './normalize.js';
import type { Box, PageText, TextPiece } from './types.js';

/** A gap up to this part of the text's height is a space inside a line. */
const SPACE = 0.6;
/** How many lines of a baseline a piece is tried against: those that reach farthest right. */
const NEIGHBOURS = 8;
/** Closer than this, two pieces are parts of one word. */
const NO_SPACE = 0.12;

const union = (a: Box, b: Box): Box => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
};

interface Line {
  text: string;
  box: Box;
}

function join(line: Line, next: TextPiece, aspect: number): boolean {
  const height = Math.min(line.box.height, next.box.height);
  const isLevel =
    Math.abs(line.box.y + line.box.height - (next.box.y + next.box.height)) < height * 0.3;
  const isAlike = Math.max(line.box.height, next.box.height) < height * 1.3;
  // In units of the page's height, as the height of the text is.
  const gap = (next.box.x - (line.box.x + line.box.width)) * aspect;
  if (!isLevel || !isAlike || gap > height * SPACE || gap < -height) return false;
  const space = gap > height * NO_SPACE ? ' ' : '';
  line.text =
    isArabic(line.text) && isArabic(next.text)
      ? `${next.text}${space}${line.text}`
      : `${line.text}${space}${next.text}`;
  line.box = union(line.box, next.box);
  return true;
}

export function linesOf({ aspect, pieces }: PageText): TextPiece[] {
  const ordered = pieces
    .filter((piece) => piece.text.trim() !== '')
    .toSorted((a, b) => a.box.x - b.box.x);
  // Bands by baseline, so that a page of many pieces is not compared piece with every piece.
  const bands = new Map<number, Line[]>();
  const lines: Line[] = [];
  for (const piece of ordered) {
    const band = Math.round((piece.box.y + piece.box.height) * 500);
    const near = [band - 1, band, band + 1].flatMap(
      (key) => bands.get(key)?.slice(-NEIGHBOURS) ?? [],
    );
    if (near.some((line) => join(line, piece, aspect))) continue;
    const line = { text: piece.text, box: piece.box };
    const held = bands.get(band);
    if (held) held.push(line);
    else bands.set(band, [line]);
    lines.push(line);
  }
  return lines.map((line) => ({ text: clean(line.text), box: line.box }));
}
