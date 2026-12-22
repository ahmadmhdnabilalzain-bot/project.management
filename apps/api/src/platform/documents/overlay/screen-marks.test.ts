/** The canonical copy shows what a viewer shows on the screen, and counts what it leaves out. */
import { beforeAll, describe, expect, it } from 'vitest';
import { colourAt, RENDERERS } from '../../../../test/support/overlay-pixels.js';
import { type Objects, onePage, rawPdf, stream } from '../../../../test/support/overlay-raw.js';
import { type StampHarness, stampHarness } from '../../../../test/support/overlay-stamping.js';

let harness: StampHarness;

beforeAll(async () => {
  harness = await stampHarness('screen-marks');
});

/** An annotation over the lower left of a blank page, with a black appearance to hand. */
const marked = (entries: string, annots = '9 0 R'): Objects => ({
  ...onePage(''),
  3: `<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Resources<<>>/Contents 4 0 R/Annots[${annots}]>>`,
  5: stream('0 g 0 0 9 9 re f', '/Type/XObject/Subtype/Form/BBox[0 0 9 9]'),
  9: `<</Type/Annot/Rect[10 10 90 90]${entries}>>`,
});

async function canonicalOf(objects: Objects) {
  const made = await harness.compositor.canonicalize(rawPdf(objects));
  const pictures = await Promise.all(
    Object.values(RENDERERS).map((render) => render(made.canonical, 1)),
  );
  return {
    omittedMarks: made.omittedMarks,
    drawn: pictures.map((picture) => colourAt(picture, 50, 150)),
  };
}

const SHOWN = { drawn: Object.values(RENDERERS).map(() => 'black') };
const BLANK = { drawn: Object.values(RENDERERS).map(() => 'white') };

describe('a mark that a viewer shows on the screen', () => {
  it.each([
    ['has no flags at all', '/Subtype/Square/AP<</N 5 0 R>>'],
    ['is not for printing', '/Subtype/Stamp/F 0/AP<</N 5 0 R>>'],
    ['is a link with a drawing of its own', '/Subtype/Link/AP<</N 5 0 R>>'],
  ])('is drawn when it %s', async (_what, entries) => {
    await expect(canonicalOf(marked(entries))).resolves.toEqual({ ...SHOWN, omittedMarks: 0 });
  });
});

describe('a mark that is left out', () => {
  it.each([
    ['is only for printing', '/Subtype/Square/F 36/AP<</N 5 0 R>>'],
    ['has nothing to draw it with', '/Subtype/Text'],
    ['is a link whose border nothing draws', '/Subtype/Link/C[1 0 0]'],
  ])('is counted when it %s', async (_what, entries) => {
    await expect(canonicalOf(marked(entries))).resolves.toEqual({ ...BLANK, omittedMarks: 1 });
  });

  it.each([
    ['hidden', '/Subtype/Square/F 2/AP<</N 5 0 R>>'],
    ['shown nowhere', '/Subtype/Square/F 32/AP<</N 5 0 R>>'],
    ['a link with no colour', '/Subtype/Link'],
    ['a link with a border of no width', '/Subtype/Link/C[1 0 0]/Border[0 0 0]'],
    ['a popup', '/Subtype/Popup'],
  ])('is not counted when it is %s', async (_what, entries) => {
    await expect(canonicalOf(marked(entries))).resolves.toEqual({ ...BLANK, omittedMarks: 0 });
  });

  it('still refuses a mark for printing that has no drawing', async () => {
    await expect(canonicalOf(marked('/Subtype/Square/F 4'))).rejects.toMatchObject({
      code: 'SOURCE_UNFLATTENABLE',
    });
  });

  it('passes over an empty place in the list of marks', async () => {
    const objects = marked('/Subtype/Square/AP<</N 5 0 R>>', 'null 9 0 R');

    await expect(canonicalOf(objects)).resolves.toEqual({ ...SHOWN, omittedMarks: 0 });
  });
});
