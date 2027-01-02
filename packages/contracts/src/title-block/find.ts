/** The most words of a sheet that are looked at: the file is untrusted. */
export const MAX_WORDS = 20_000;
/** A longer run of text is not a title-block value. */
export const MAX_TEXT = 500;
/** More places for one field than any title block has: the field is then left empty. */
export const MAX_LABELS = 20;

/**
 * Finds a title block's values among the words of a sheet and their places. A value is taken only
 * from beside or below its label; where two places disagree, none is taken.
 */
export interface Word {
  readonly text: string;
  /** The start of the baseline, from the bottom left of the sheet, in any one unit. */
  readonly x: number;
  readonly y: number;
  /** The height of the letters, in the same unit. */
  readonly size: number;
  /** How far the text is turned, in quarter turns against the clock. */
  readonly turn?: 0 | 1 | 2 | 3;
  /** The name of the field, where the file itself says it (a title-block attribute). */
  readonly tag?: string;
}

export const FIELDS = ['number', 'title', 'revision', 'scale'] as const;
export type Field = (typeof FIELDS)[number];
export type Found = Partial<Record<Field, string>>;
/** The date is only asked after, never suggested: a sheet carries many. */
export type AnyField = Field | 'date';

const LABELS: Readonly<Record<AnyField, RegExp>> = {
  date: /^(?:date(?:\s+of\s+issue)?|التاريخ|تاريخ\s+(?:الإصدار|الرسم))(?=\s*(?:[:.\-/\d]|$))/i,
  number: /^(?:(?:dwg|drg|drawing|sheet)\.?\s*(?:no|number|#)\.?|رقم\s+(?:اللوحة|الرسم|المخطط))/i,
  title: /^(?:(?:drawing|sheet)\s+title|title|(?:عنوان|اسم)\s+(?:اللوحة|الرسم|المخطط))/i,
  revision: /^(?:rev(?:ision)?\.?(?:\s*no\.?)?|المراجعة|رقم\s+(?:المراجعة|الإصدار))/i,
  scale: /^(?:scales?(?:\s*@\s*a\d)?|مقياس(?:\s+الرسم)?)/i,
};

const SCALE = String.raw`(?:1\s*:\s*\d{1,5}|n\.?t\.?s\.?|not to scale|as shown|as indicated)`;
const VALUES: Readonly<Record<AnyField, RegExp>> = {
  date: /^(?:\d{1,2}[-./ ](?:\d{1,2}|\p{L}{3,9})[-./ ]\d{2,4}|\d{4}[-./]\d{1,2}[-./]\d{1,2}|\p{L}{3,9}\.? \d{4})$/u,
  number: /^(?=.*\d)[A-Z0-9][A-Z0-9\-_./]{2,39}$/i,
  title: /^(?=.*\p{L}{2}).{3,200}$/u,
  revision: /^(?:[A-Z]{1,2}|[A-Z]?\d{1,3})$/,
  scale: new RegExp(`^${SCALE}(?:\\s*[/,]\\s*${SCALE})*$`, 'i'),
};

/** The names title blocks give their attributes. */
const TAGS: Readonly<Record<AnyField, RegExp>> = {
  date: /^date$/i,
  number: /^(?:dwg|drg|drawing|sheet)[\s_.-]*(?:no|num|number)\.?$/i,
  title: /^(?:(?:drawing|dwg|sheet)[\s_.-]*)?title[\s_.-]*\d?$/i,
  revision: /^rev(?:ision)?(?:[\s_.-]*no)?\.?$/i,
  scale: /^scale$/i,
};

/** The heading of a table of revisions is not the label of the sheet's own revision. */
const TABLE_HEADING = /^(?:date|description|by|التاريخ|الوصف)$/i;

const clean = (text: string) => text.slice(0, MAX_TEXT).replace(/\s+/g, ' ').trim();

/** The words as they read once their text is upright. */
function upright(words: readonly Word[], turn: number): Word[] {
  return words
    .filter((word) => (word.turn ?? 0) === turn)
    .map((word) => {
      const { x, y } = word;
      const [across, up] =
        turn === 0 ? [x, y] : turn === 1 ? [y, -x] : turn === 2 ? [-x, -y] : [-y, x];
      return { ...word, x: across, y: up, text: clean(word.text) };
    })
    .filter((word) => word.text !== '' && word.size > 0);
}

const sameLine = (a: Word, b: Word) => Math.abs(a.y - b.y) <= a.size * 0.8;

/** Under the label, starting near where it starts. */
const below = (label: Word, word: Word) =>
  word.y < label.y - label.size * 0.5 &&
  label.y - word.y <= label.size * 6 &&
  Math.abs(word.x - label.x) <= label.size * 2.5;

const beside = (label: Word, word: Word) =>
  word !== label &&
  sameLine(label, word) &&
  word.x > label.x &&
  word.x - label.x <= label.size * 16;

const nearest = (words: readonly Word[], distance: (word: Word) => number) =>
  [...words].sort((a, b) => distance(a) - distance(b))[0];

/** The words that run one way, and which of them are labels: found once, however many ask. */
interface Level {
  readonly words: readonly Word[];
  readonly labels: ReadonlySet<Word>;
}

const levelOf = (words: readonly Word[]): Level => ({
  words,
  labels: new Set(words.filter((word) => Object.values(LABELS).some((l) => l.test(word.text)))),
});

/** The lines of a title: one under another, of one height. */
function lines(first: Word, words: readonly Word[], labels: ReadonlySet<Word>): string {
  const parts = [first];
  for (;;) {
    const last = parts.at(-1) ?? first;
    const next = nearest(
      words.filter(
        (word) =>
          word.y < last.y - last.size * 0.5 &&
          last.y - word.y <= last.size * 2.4 &&
          Math.abs(word.x - first.x) <= first.size &&
          Math.abs(word.size - first.size) <= first.size * 0.1 &&
          !labels.has(word),
      ),
      (word) => last.y - word.y,
    );
    if (!next || parts.length === 4) return parts.map((part) => part.text).join(' ');
    parts.push(next);
  }
}

function valueAt(field: AnyField, label: Word, { words, labels }: Level): string | undefined {
  // "Scale: 1:50" in one piece.
  const rest = clean(label.text.replace(LABELS[field], '').replace(/^\s*[:.-]?/, ''));
  if (rest !== '') {
    return /^\s*[:.-]/.test(label.text.replace(LABELS[field], '')) && VALUES[field].test(rest)
      ? rest
      : undefined;
  }
  const fits = (word: Word) => word !== label && VALUES[field].test(word.text);
  const candidates = words.filter((word) => fits(word) && !labels.has(word));
  const under = nearest(
    candidates.filter((word) => below(label, word)),
    (word) => label.y - word.y + Math.abs(word.x - label.x),
  );
  const next = nearest(
    candidates.filter((word) => beside(label, word)),
    (word) => word.x - label.x,
  );
  // A title stands under its label; the other values stand beside or under theirs.
  const value = field === 'title' ? (under ?? next) : (next ?? under);
  if (!value) return undefined;
  return field === 'title' ? lines(value, words, labels) : value.text;
}

function isHeading(label: Word, words: readonly Word[]): boolean {
  return words.some(
    (word) => word !== label && sameLine(label, word) && TABLE_HEADING.test(word.text),
  );
}

const only = (values: readonly string[]): string | undefined =>
  new Set(values).size === 1 ? values[0] : undefined;

/** Every value a sheet gives for a field, from wherever it is labelled. */
function valuesOfField(
  field: AnyField,
  words: readonly Word[],
  levels: readonly Level[],
): string[] {
  const tagged = words
    .filter((word) => word.tag !== undefined && TAGS[field].test(word.tag))
    .map((word) => ({ tag: word.tag ?? '', text: clean(word.text) }))
    .filter((word) => word.text !== '');
  if (tagged.length === 0) {
    return levels.flatMap((level) => {
      const places = [...level.labels].filter((word) => LABELS[field].test(word.text));
      // Each place is looked round for its value, so their number is bounded first.
      if (places.length > MAX_LABELS) return [];
      return places
        .filter((label) => field !== 'revision' || !isHeading(label, level.words))
        .flatMap((label) => valueAt(field, label, level) ?? []);
    });
  }
  // TITLE1 and TITLE2 are one title; another field given twice must agree with itself.
  const values =
    field === 'title'
      ? [
          [...tagged]
            .sort((a, b) => a.tag.localeCompare(b.tag))
            .map((w) => w.text)
            .join(' '),
        ]
      : tagged.map((word) => word.text);
  // A name is no proof: what the file names must look like its field too.
  return values.filter((value) => VALUES[field].test(value));
}

const levelsOf = (words: readonly Word[]) =>
  [0, 1, 2, 3].map((turn) => levelOf(upright(words, turn)));

/** What a sheet says for each field asked, every place counted: is it written at all? */
export function titleBlockValues(
  all: readonly Word[],
  fields: readonly AnyField[],
): Partial<Record<AnyField, readonly string[]>> {
  const words = all.slice(0, MAX_WORDS);
  const levels = levelsOf(words);
  return Object.fromEntries(fields.map((field) => [field, valuesOfField(field, words, levels)]));
}

export function findTitleBlock(all: readonly Word[]): Found {
  const words = all.slice(0, MAX_WORDS);
  const found: Found = {};
  const levels = levelsOf(words);
  for (const field of FIELDS) {
    const value = only(valuesOfField(field, words, levels));
    if (value !== undefined) found[field] = value;
  }
  return found;
}

const PAPER = [
  ['A0', 1189, 841],
  ['A1', 841, 594],
  ['A2', 594, 420],
  ['A3', 420, 297],
  ['A4', 297, 210],
] as const;

/** The name of a sheet's size, or its millimetres where it has none. */
export function paperName(widthMm: number, heightMm: number): string {
  const [long, short] = [Math.max(widthMm, heightMm), Math.min(widthMm, heightMm)];
  const near = (a: number, b: number) => Math.abs(a - b) <= b * 0.02;
  const named = PAPER.find(([, width, height]) => near(long, width) && near(short, height));
  return named?.[0] ?? `${String(Math.round(widthMm))} × ${String(Math.round(heightMm))} mm`;
}

/** A piece of the text of a PDF page, as the reader of the file gives it. */
export type TextItem = { readonly str: string; readonly transform: readonly unknown[] } | object;

export interface PageView {
  readonly height: number;
  convertToViewportPoint(x: number, y: number): unknown[];
}

/** The pieces of a page as words, as the page is shown, with y going up from its foot. */
export function wordsOfItems(items: readonly TextItem[], view: PageView, most: number): Word[] {
  const words: Word[] = [];
  for (const item of items) {
    if (words.length >= most) break;
    if (!('str' in item) || item.str.trim() === '') continue;
    const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = item.transform as number[];
    const [x = 0, y = 0] = view.convertToViewportPoint(e, f) as number[];
    const [ux = 0, uy = 0] = view.convertToViewportPoint(e + a, f + b) as number[];
    const degrees = (Math.atan2(y - uy, ux - x) * 180) / Math.PI;
    words.push({
      text: item.str,
      x,
      y: view.height - y,
      size: Math.hypot(c, d),
      turn: (((Math.round(degrees / 90) % 4) + 4) % 4) as 0 | 1 | 2 | 3,
    });
  }
  return words;
}
