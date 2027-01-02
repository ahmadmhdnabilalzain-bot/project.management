/**
 * Where personal data stands in a text. Every rule reads the text as it was written, none what
 * another left over, and everything any of them found is taken together: no rule can take the
 * start of another's match and leave its end behind.
 */
import type { NameIndex } from './name-index.js';
import {
  AMOUNT_AFTER_FIGURE,
  LONG_FIGURE_DIGITS,
  NAMES_CURRENCY,
  SHAPES,
  UUID,
} from './text-shapes.js';

export interface Found {
  readonly start: number;
  readonly end: number;
  readonly kind: string;
}

const RULES = SHAPES.map(([kind, pattern]) => [kind, new RegExp(pattern, 'giu')] as const);
const UNSEEN = /^\p{Cf}$/u;
const RECORD_ID = new RegExp(UUID, 'giu');

const FIGURES = new RegExp(AMOUNT_AFTER_FIGURE.figures, 'giu');
const FOLLOWED_BY = new RegExp(AMOUNT_AFTER_FIGURE.followedBy, 'iuy');

function amountsAfterFigures(text: string): Found[] {
  return [...text.matchAll(FIGURES)].flatMap(({ 0: figure, index }) => {
    FOLLOWED_BY.lastIndex = index + figure.length;
    const money = FOLLOWED_BY.exec(text);
    return money
      ? [{ start: index, end: index + figure.length + money[0].length, kind: 'amount' }]
      : [];
  });
}

const CURRENCY = new RegExp(NAMES_CURRENCY, 'iu');

export const namesCurrency = (text: string): boolean =>
  CURRENCY.test(text) || CURRENCY.test(text.replace(/\p{Cf}/gu, ''));

export const isLongFigure = (figure: string): boolean =>
  (figure.match(/\p{Nd}/gu)?.length ?? 0) >= LONG_FIGURE_DIGITS;

function longFigures(text: string): Found[] {
  return [...text.matchAll(FIGURES)]
    .filter(({ 0: figure }) => isLongFigure(figure))
    .map(({ 0: figure, index }) => ({ start: index, end: index + figure.length, kind: 'amount' }));
}

function inReading(text: string, names: NameIndex, money: boolean): Found[] {
  return [
    ...RULES.flatMap(([kind, pattern]) =>
      [...text.matchAll(pattern)].map(({ 0: match, index }) => ({
        start: index,
        end: index + match.length,
        kind,
      })),
    ),
    ...amountsAfterFigures(text),
    ...(money ? longFigures(text) : []),
    ...names.find(text).map((name) => ({ ...name, kind: 'person' })),
  ];
}

/**
 * Direction and joining characters are invisible: they may cut one value in two, or be all that
 * parts two. So the text is also read without them, and what is found there is placed back.
 */
function withoutUnseen(text: string, names: NameIndex, money: boolean): Found[] {
  const places: number[] = [];
  let seen = '';
  let at = 0;
  // By character: some unseen ones take two units of the string.
  for (const character of text) {
    if (!UNSEEN.test(character)) {
      for (let unit = 0; unit < character.length; unit += 1) places.push(at + unit);
      seen += character;
    }
    at += character.length;
  }
  if (seen.length === text.length) return [];
  return inReading(seen, names, money).map(({ start, end, kind }) => ({
    start: places[start] ?? 0,
    end: (places[end - 1] ?? 0) + 1,
    kind,
  }));
}

/** Record ids are ours and say nothing of a person: they are cut out of whatever was found. */
function outsideRecordIds(text: string, found: readonly Found[]): Found[] {
  const ids = [...text.matchAll(RECORD_ID)].map(({ 0: id, index }) => [index, index + id.length]);
  return found.flatMap((span) => {
    const pieces: Found[] = [];
    let { start } = span;
    for (const [from = 0, to = 0] of ids) {
      if (to <= start || from >= span.end) continue;
      if (from > start) pieces.push({ ...span, start, end: from });
      start = to;
    }
    if (start < span.end) pieces.push({ ...span, start });
    return pieces.filter((piece) => text.slice(piece.start, piece.end).trim() !== '');
  });
}

/** In order and never overlapping; what overlaps becomes one, named after what starts it. */
export function findPersonalData(
  text: string,
  names: NameIndex,
  /** A currency is named here, or beside this text in the same record. */
  money: boolean = namesCurrency(text),
): Found[] {
  const all = outsideRecordIds(text, [
    ...inReading(text, names, money),
    ...withoutUnseen(text, names, money),
  ]);
  all.sort((a, b) => a.start - b.start || b.end - a.end);
  const joined: Found[] = [];
  for (const span of all) {
    const last = joined.at(-1);
    if (last && span.start < last.end) {
      joined[joined.length - 1] = { ...last, end: Math.max(last.end, span.end) };
    } else joined.push(span);
  }
  return joined;
}
