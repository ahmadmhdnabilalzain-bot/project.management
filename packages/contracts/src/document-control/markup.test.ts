import { describe, expect, it } from 'vitest';
import {
  annotationsBeyondPage,
  MARKUP_LIMITS,
  MARKUP_UNIT,
  markupDocumentSchema,
} from './markup.js';

const rect = [100_000, 100_000, 200_000, 50_000];
const document = (...annotations: unknown[]) => ({ schema: 1, annotations });
const parse = (value: unknown) => markupDocumentSchema.safeParse(value).success;
const pen = (points: unknown, page = 1) => ({ page, kind: 'pen', geometry: { points } });
const stroke = (length: number) => Array.from({ length }, (_, index) => [index, index]);

describe('markup document', () => {
  it('accepts one annotation of every kind', () => {
    const all = document(
      pen([
        [0, 0],
        [MARKUP_UNIT, MARKUP_UNIT],
      ]),
      { page: 1, kind: 'highlight', geometry: { rect } },
      { page: 1, kind: 'rectangle', geometry: { rect } },
      { page: 1, kind: 'cloud', geometry: { rect } },
      { page: 2, kind: 'arrow', geometry: { from: [0, 0], to: [10, 10] } },
      { page: 2, kind: 'text', geometry: { rect }, text: 'تأكيد المنسوب' },
      { page: 2, kind: 'callout', geometry: { rect, target: [5, 5] }, text: 'Check level' },
    );
    expect(markupDocumentSchema.parse(all)).toEqual(all);
  });

  it.each([
    [
      'a fraction of a unit',
      pen([
        [0.5, 0],
        [1, 1],
      ]),
    ],
    [
      'a point off the page',
      pen([
        [0, 0],
        [MARKUP_UNIT + 1, 0],
      ]),
    ],
    [
      'a negative point',
      pen([
        [-1, 0],
        [1, 1],
      ]),
    ],
    ['a stroke of one point', pen([[0, 0]])],
    ['page zero', pen(stroke(2), 0)],
    ['a page beyond the limit', pen(stroke(2), MARKUP_LIMITS.page + 1)],
    [
      'a rectangle over the edge',
      { page: 1, kind: 'cloud', geometry: { rect: [999_999, 0, 2, 1] } },
    ],
    ['a rectangle without area', { page: 1, kind: 'cloud', geometry: { rect: [0, 0, 0, 1] } }],
    ['an arrow of no length', { page: 1, kind: 'arrow', geometry: { from: [1, 1], to: [1, 1] } }],
    ['a text box without text', { page: 1, kind: 'text', geometry: { rect } }],
    ['blank text', { page: 1, kind: 'text', geometry: { rect }, text: '   ' }],
    ['text on a shape', { page: 1, kind: 'cloud', geometry: { rect }, text: 'x' }],
    ['text too long', { page: 1, kind: 'text', geometry: { rect }, text: 'x'.repeat(501) }],
    ['an unknown kind', { page: 1, kind: 'stamp', geometry: { rect } }],
    ['an unknown key', { page: 1, kind: 'cloud', geometry: { rect }, colour: 'red' }],
    ['geometry of another kind', { page: 1, kind: 'pen', geometry: { rect } }],
  ])('refuses %s', (_name, annotation) => {
    expect(parse(document(annotation))).toBe(false);
  });

  it('refuses another schema version and unknown top keys', () => {
    expect(parse({ schema: 2, annotations: [] })).toBe(false);
    expect(parse({ schema: 1, annotations: [], layer: 'x' })).toBe(false);
  });

  it('bounds the annotations of a layer', () => {
    const one = { page: 1, kind: 'cloud', geometry: { rect } };
    const of = (length: number) => document(...Array.from({ length }, () => one));
    expect(parse(of(MARKUP_LIMITS.annotations))).toBe(true);
    expect(parse(of(MARKUP_LIMITS.annotations + 1))).toBe(false);
  });

  it('bounds the points of one stroke and of the whole layer', () => {
    expect(parse(document(pen(stroke(MARKUP_LIMITS.strokePoints))))).toBe(true);
    expect(parse(document(pen(stroke(MARKUP_LIMITS.strokePoints + 1))))).toBe(false);
    const full = Array.from({ length: 10 }, () => pen(stroke(MARKUP_LIMITS.strokePoints)));
    expect(parse(document(...full))).toBe(true);
    expect(parse(document(...full, pen(stroke(2))))).toBe(false);
  });

  it('names the annotations that are beyond the last page of the file', () => {
    const parsed = markupDocumentSchema.parse(
      document(pen(stroke(2), 1), pen(stroke(2), 3), pen(stroke(2), 4)),
    );
    expect(annotationsBeyondPage(parsed, 3)).toEqual([2]);
  });
});

describe('the words of a mark', () => {
  const drawn = (text: string) =>
    markupDocumentSchema.safeParse({
      schema: 1,
      annotations: [{ page: 1, kind: 'text', geometry: { rect: [1, 1, 10, 10] }, text }],
    });

  it.each(['a\u0000b', 'a\ud800b', 'a\u202eb', 'a\u202db', '\u200b'])('refuses %j', (text) => {
    expect(drawn(text).success).toBe(false);
  });

  it('keeps the joiners and isolates of Arabic', () => {
    expect(drawn('\u2067مسافة\u2069 a\u200db').success).toBe(true);
  });
});
