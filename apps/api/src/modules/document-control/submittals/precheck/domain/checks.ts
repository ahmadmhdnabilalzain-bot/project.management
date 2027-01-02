/**
 * The deterministic checks of a draft's files (design 02 §2.4.7). Pure: they are given the words
 * of a file, its name and the project's settings, and change nothing.
 */
import {
  REVISION_SCHEMES,
  type PrecheckDetailCode,
  type PrecheckResultValue,
  type RevisionScheme,
  type SheetRegion,
  type TitleBlockField,
} from '@pm/contracts';
import { titleBlockValues, type Word } from '@pm/contracts/title-block';
import { followsPattern, type NameParts } from './file-name-pattern.js';
import { inScheme, nextMarkings } from './revision-scheme.js';

/** The words of one sheet and its size, in the units of the words. */
export interface Sheet {
  readonly words: readonly Word[];
  readonly width: number;
  readonly height: number;
}

export interface Outcome {
  readonly result: PrecheckResultValue;
  readonly detailCode: PrecheckDetailCode | null;
  /** The page, from 1, where the check reads sheets. */
  readonly sheetRef: string | null;
  /** A revision marking or a name, never other content of the file. At most 64 characters. */
  readonly found: string | null;
  readonly expected: string | null;
}

const MAX_KEPT = 64;

const outcome = (result: PrecheckResultValue, more: Partial<Outcome> = {}): Outcome => ({
  result,
  detailCode: null,
  sheetRef: null,
  found: null,
  expected: null,
  ...more,
});

const failed = (detailCode: PrecheckDetailCode, more: Partial<Outcome> = {}): Outcome =>
  outcome('fail', {
    ...more,
    detailCode,
    found: more.found?.slice(0, MAX_KEPT) ?? null,
    expected: more.expected?.slice(0, MAX_KEPT) ?? null,
  });

function wordsInRegions(sheet: Sheet, regions: readonly SheetRegion[]): readonly Word[] {
  return sheet.words.filter((word) => {
    const [x, y] = [word.x / sheet.width, word.y / sheet.height];
    return regions.some((r) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1);
  });
}

/** A sheet without words is a scan or a drawing of lines: nothing can be said of it. */
const readable = (sheets: readonly Sheet[]): boolean =>
  sheets.length > 0 && sheets.every((sheet) => sheet.words.length > 0);

/** Every required field is written in the title block of every sheet. */
export function titleBlockPresent(
  sheets: readonly Sheet[],
  required: readonly TitleBlockField[],
  regions: readonly SheetRegion[],
): Outcome {
  for (const [index, sheet] of sheets.entries()) {
    if (sheet.words.length === 0) continue;
    const values = titleBlockValues(wordsInRegions(sheet, regions), required);
    const missing = required.filter((field) => (values[field]?.length ?? 0) === 0);
    if (missing.length > 0) {
      return failed('TITLE_BLOCK_FIELD_MISSING', {
        sheetRef: String(index + 1),
        expected: missing.join(', '),
      });
    }
  }
  return outcome(readable(sheets) ? 'pass' : 'not_checkable');
}

export interface RevisionContext {
  /** Null until the project states its scheme: any of the three is then accepted. */
  readonly scheme: RevisionScheme | null;
  /** What the register holds for the drawing named, if it holds it. */
  readonly registered: string | null;
  /** What the sheet of the previous submitted revision said. */
  readonly previous: string | null;
}

/** The sheets say one marking, it is of the scheme, and it is the one to come. */
export function revisionScheme(
  sheets: readonly Sheet[],
  context: RevisionContext,
  regions: readonly SheetRegion[],
): Outcome {
  const { scheme, registered, previous } = context;
  const schemeFor = (marking: string) =>
    scheme ?? REVISION_SCHEMES.find((each) => inScheme(each, marking));
  const held = registered === null ? undefined : schemeFor(registered);
  const expected = held === undefined || registered === null ? [] : nextMarkings(held, registered);
  for (const [index, sheet] of sheets.entries()) {
    if (sheet.words.length === 0) continue;
    const values = titleBlockValues(wordsInRegions(sheet, regions), ['revision']).revision ?? [];
    const [marking, ...others] = [...new Set(values.map((value) => value.toUpperCase()))];
    // None found, or two that disagree: the presence check speaks of the first, nobody of the second.
    if (marking === undefined || others.length > 0) return outcome('not_checkable');
    const where = { sheetRef: String(index + 1), found: marking };
    const ofMarking = schemeFor(marking);
    if (ofMarking === undefined || !inScheme(ofMarking, marking))
      return failed('REVISION_NOT_IN_SCHEME', where);
    const repeats = expected.length === 0 && marking === previous?.toUpperCase();
    if (repeats || (expected.length > 0 && !expected.includes(marking))) {
      return failed('REVISION_UNEXPECTED', { ...where, expected: expected.join(' or ') || null });
    }
  }
  if (!readable(sheets)) return outcome('not_checkable');
  const first = sheets[0];
  const marking = first
    ? titleBlockValues(wordsInRegions(first, regions), ['revision']).revision?.[0]
    : undefined;
  // Kept on a pass too: the next revision is compared with it.
  return outcome('pass', { found: marking?.toUpperCase().slice(0, MAX_KEPT) ?? null });
}

export function fileNameConvention(pattern: string, filename: string, parts: NameParts): Outcome {
  return followsPattern(pattern, filename, parts)
    ? outcome('pass')
    : failed('FILE_NAME_PATTERN_MISMATCH', { found: filename, expected: pattern });
}
