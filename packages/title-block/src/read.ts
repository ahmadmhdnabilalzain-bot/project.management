/** The proposals of one page, from its text and where it stands. */
import { isColumnHeader, labelIn, type Label } from './labels.js';
import { linesOf } from './lines.js';
import { isArabic } from './normalize.js';
import { revisionTable } from './revision-table.js';
import type { Doubt, Field, PageText, Proposal, Proposals, TextPiece } from './types.js';
import { FIELDS } from './types.js';
import { valueOf, VALUE_MAX_LENGTH, type Value } from './values.js';

interface Line extends TextPiece {
  readonly label: Label | undefined;
}

interface Found extends Value {
  readonly box: TextPiece['box'];
}

/** A real sheet has a handful of each label; the lowest are looked at, the title block's. */
const LABELS_PER_FIELD = 12;
/** More than a sheet's lines; a page made of more is read from its bottom right corner. */
const LINES = 4_000;

/** The strip at the right and the strip at the bottom, where title blocks stand. */
const inTitleBlock = ({ box }: TextPiece): boolean => box.x >= 0.62 || box.y >= 0.78;

const bottom = ({ box }: TextPiece) => box.y + box.height;
const right = ({ box }: TextPiece) => box.x + box.width;

/** How far a value stands from a label, or `undefined` where no value of a label stands. */
function distance(label: Line, value: Line, aspect: number): number | undefined {
  const height = label.box.height;
  const isLevel =
    Math.abs(bottom(label) - bottom(value)) < Math.max(height, value.box.height) * 0.6;
  if (isLevel) {
    const after = (value.box.x - right(label)) * aspect;
    const before = (label.box.x - right(value)) * aspect;
    const gap = isArabic(label.text) && before >= -height / 2 ? before : after;
    // A value is often set larger than its label, in a column of its own.
    const reach = Math.max(height, value.box.height) * 24;
    return gap >= -height / 2 && gap <= reach ? Math.max(gap, 0) : undefined;
  }
  const under = value.box.y - bottom(label);
  const slack = (height * 2) / aspect;
  const isBelow =
    under >= -height * 0.3 &&
    under <= Math.max(height, value.box.height) * 2.5 &&
    (isArabic(label.text)
      ? right(value) <= right(label) + slack && right(value) >= label.box.x - slack
      : value.box.x >= label.box.x - slack && value.box.x <= right(label) + slack);
  // Below counts as a little farther than beside, at the same gap.
  return isBelow ? Math.max(under, 0) + height * 0.5 : undefined;
}

/** A title runs over several lines of one size, one under the other. */
function wholeTitle(first: Line, lines: readonly Line[]): Found {
  const parts = [first];
  let last = first;
  for (const line of lines.toSorted((a, b) => a.box.y - b.box.y)) {
    const gap = line.box.y - bottom(last);
    const isNext =
      line.box.y > last.box.y &&
      gap < first.box.height * 0.9 &&
      Math.abs(line.box.height - first.box.height) < first.box.height * 0.15 &&
      (Math.abs(line.box.x - first.box.x) < 0.01 || Math.abs(right(line) - right(first)) < 0.01);
    if (isNext && line.label === undefined && parts.length < 4) {
      parts.push(line);
      last = line;
    }
  }
  const x = Math.min(...parts.map((part) => part.box.x));
  return {
    value: parts
      .map((part) => part.text)
      .join(' ')
      .slice(0, VALUE_MAX_LENGTH),
    box: {
      x,
      y: first.box.y,
      width: Math.max(...parts.map(right)) - x,
      height: bottom(last) - first.box.y,
    },
  };
}

/** The value of one label: in its own piece of text, else the nearest that fits. */
function valueAt(
  field: Field,
  label: Line,
  lines: readonly Line[],
  aspect: number,
): Found | undefined {
  const inline = label.label?.inline ? valueOf(field, label.label.inline) : undefined;
  if (inline) return { ...inline, box: label.box };
  let best: { line: Line; value: Value; distance: number } | undefined;
  for (const line of lines) {
    if (line === label || line.label !== undefined) continue;
    const value = valueOf(field, line.text);
    const away = value === undefined ? undefined : distance(label, line, aspect);
    if (value !== undefined && away !== undefined && away < (best?.distance ?? Infinity)) {
      best = { line, value, distance: away };
    }
  }
  if (best === undefined) return undefined;
  return field === 'title' ? wholeTitle(best.line, lines) : { ...best.value, box: best.line.box };
}

const proposal = (found: Found, doubts: readonly Doubt[]): Proposal => ({
  value: found.value,
  box: found.box,
  certainty: doubts.length === 0 ? 'certain' : 'doubtful',
  doubts,
  ...(found.isoDate !== undefined && { isoDate: found.isoDate }),
});

/** A label beside a column header of its row names a column of a table, not a field. */
function isHeading(line: Line, lines: readonly Line[]): boolean {
  return lines.some(
    (other) =>
      isColumnHeader(other.text) && Math.abs(bottom(other) - bottom(line)) < line.box.height * 0.6,
  );
}

function byLabel(field: Field, lines: readonly Line[], aspect: number): Proposal | undefined {
  const labels = lines
    .filter((line) => line.label?.field === field)
    .slice(0, LABELS_PER_FIELD)
    .filter((line) => !isHeading(line, lines));
  const inside = labels.filter(inTitleBlock);
  const found = (inside.length > 0 ? inside : labels).flatMap(
    (label) => valueAt(field, label, lines, aspect) ?? [],
  );
  // The lowest, then the rightmost: title blocks end at the bottom right corner.
  const best = found.toSorted((a, b) => b.box.y - a.box.y || b.box.x - a.box.x)[0];
  if (best === undefined) return undefined;
  const doubts: Doubt[] = [];
  if (inside.length === 0) doubts.push('outside_title_block');
  if (new Set(found.map((one) => one.value)).size > 1) doubts.push('several_values');
  if (best.isAmbiguous === true) doubts.push('ambiguous_date');
  return proposal(best, doubts);
}

/** A drawing number has parts: "ARC-SD-501". The largest such text of the title block. */
function unlabelledNumber(lines: readonly Line[]): Proposal | undefined {
  const [best] = lines
    .filter((line) => inTitleBlock(line) && line.label === undefined)
    .flatMap((line) => {
      const value = valueOf('number', line.text);
      return value && /\p{L}.*[-_/].*\d/u.test(value.value) ? [{ ...value, box: line.box }] : [];
    })
    .toSorted((a, b) => b.box.height - a.box.height);
  return best && proposal(best, ['no_label']);
}

export function readPage(page: PageText): Proposals {
  // From the bottom right corner, where title blocks end.
  const lines = linesOf(page)
    .toSorted((a, b) => b.box.y - a.box.y || b.box.x - a.box.x)
    .slice(0, LINES)
    .map((line): Line => ({ ...line, label: labelIn(line.text) }));
  const fields: Proposals = {};
  for (const field of FIELDS) {
    const found =
      byLabel(field, lines, page.aspect) ??
      (field === 'number' ? unlabelledNumber(lines) : undefined);
    if (found) fields[field] = found;
  }
  const latest = revisionTable(lines);
  const { revision } = fields;
  if (revision && latest !== undefined && latest !== revision.value) {
    fields.revision = {
      ...revision,
      certainty: 'doubtful',
      doubts: [...revision.doubts, 'revision_table_differs'],
    };
  }
  return fields;
}
