/**
 * Stored text as the review sheet may print it. A decision must never fail because its record
 * holds a character a document refuses: what only steers how text is laid out is taken out (the
 * sheet isolates every value itself), and a single line is one line.
 */
// Embeddings, overrides and isolates, which the template refuses.
const LAYOUT_CONTROLS = /[\u202a-\u202e\u2066-\u2069]/gu;
// eslint-disable-next-line no-control-regex -- removing control characters is the point
const OTHER_CONTROLS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/gu;
const RTL_MARKS = /[\u200f\u061c]/gu;
const RTL_LETTERS =
  /[\p{L}&&[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]]/v;

function tidy(text: string): string {
  const plain = text
    .toWellFormed()
    .replaceAll('\r\n', '\n')
    .replaceAll('\t', ' ')
    .replace(LAYOUT_CONTROLS, '')
    .replace(OTHER_CONTROLS, ' ');
  return RTL_LETTERS.test(plain) ? plain : plain.replace(RTL_MARKS, '');
}

/** Cut at a whole character, and say that it was cut. */
function within(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1).replace(/[\ud800-\udbff]$/u, '');
  // Tidied again: the cut may take the last Arabic letter and leave its direction mark behind.
  return tidy(`${cut.trimEnd()}…`);
}

/** One line of at most `max` characters; `undefined` when nothing shows. */
export function sheetLine(text: string | null | undefined, max: number): string | undefined {
  const line = within(
    tidy(text ?? '')
      .replaceAll(/\s+/gu, ' ')
      .trim(),
    max,
  );
  return line === '' ? undefined : line;
}

/**
 * A mark that is read as a left-to-right letter. The document takes the direction of a name from its
 * first letter, so an Arabic delegate would turn "A for B" around and name B as the signer.
 */
const LTR_MARK = '\u200e';

/**
 * "A for B" on one line of at most `max`, in that order in any script. When both do not fit, each is
 * cut as little as leaves the other its half, so that neither person drops off the document.
 */
export function actingName(name: string, actingFor: string, max: number): string {
  const joint = `${LTR_MARK} for `;
  const room = max - LTR_MARK.length - joint.length;
  const half = Math.floor(room / 2);
  const first = within(name, Math.max(half, room - actingFor.length));
  return `${LTR_MARK}${first}${joint}${within(actingFor, room - first.length)}`;
}

/** Text that keeps its line breaks; `undefined` when nothing shows. */
export function sheetParagraph(text: string | null | undefined, max: number): string | undefined {
  const paragraph = within(tidy(text ?? '').trim(), max);
  return paragraph === '' ? undefined : paragraph;
}

/** `YYYY-MM-DD` of an instant, as the calendar in the Emirates has it. */
export const dubaiDate = (at: Date): string =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dubai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);

/** `HH:MM` of an instant, on the clock of the Emirates. */
export const dubaiTime = (at: Date): string =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dubai',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(at);
