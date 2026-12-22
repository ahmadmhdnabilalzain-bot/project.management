/**
 * Streams that a viewer runs although they say they are something else, and content that is
 * written inside other content. Judged by the refusal, or by what pdf.js and Poppler paint.
 */
import { deflateSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { colourAt, RENDERERS } from '../../../../test/support/overlay-pixels.js';
import {
  type Objects,
  onePage,
  rawPdf,
  SQUARE,
  stream,
} from '../../../../test/support/overlay-raw.js';
import {
  expectDrawingAndStamp,
  type StampHarness,
  stampHarness,
} from '../../../../test/support/overlay-stamping.js';

let harness: StampHarness;

/** ASCII85 of a few bytes, without the shorthand for zeros. */
function a85(bytes: Buffer): string {
  let text = '';
  for (let at = 0; at < bytes.length; at += 4) {
    const group = bytes.subarray(at, at + 4);
    let value = Buffer.concat([group, Buffer.alloc(4 - group.length)]).readUInt32BE(0);
    const digits = Array.from({ length: 5 }, () => {
      const digit = value % 85;
      value = Math.floor(value / 85);
      return String.fromCharCode(33 + digit);
    }).reverse();
    text += digits.slice(0, group.length + 1).join('');
  }
  return `${text}~>`;
}

beforeAll(async () => {
  harness = await stampHarness('disguised');
});

const BLOT = '0 g 0 0 200 200 re f';
/** Pops more than was saved, then shrinks all that follows to nothing. */
const HIDE = 'Q Q Q Q Q Q 0.001 0 0 0.001 0 0 cm';
const IMAGE = '/Type/XObject/Subtype/Image';

const page = (resources: string, extra = '') =>
  `<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Resources<<${resources}>>/Contents 4 0 R${extra}>>`;
const drawing = (contents: string, resources: string, more: Objects): Objects => ({
  ...onePage(contents),
  3: page(resources),
  ...more,
});

/** The structures that hide the stamp, each with its stream as given. */
const structures = (contents: string): readonly [string, Objects][] => {
  const pattern = (entries: string) =>
    drawing(`${SQUARE} /Pattern cs /P scn 0 0 1 1 re f`, '/Pattern<</P 5 0 R>>', {
      5: stream(
        contents,
        `${entries}/PatternType 1/PaintType 1/TilingType 1/BBox[0 0 9 9]/XStep 9/YStep 9/Resources<<>>`,
      ),
    });
  const softMask = (entries: string) =>
    drawing(`${SQUARE} /G gs`, '/ExtGState<</G<</SMask<</S/Alpha/G 5 0 R>>>>>>', {
      5: stream(contents, `${entries}/Group<</S/Transparency>>`),
    });
  return [
    ['a tiling pattern labelled as an image', pattern(IMAGE)],
    ['the group of a soft mask that says nothing of itself', softMask('')],
    ['the group of a soft mask labelled as an image', softMask(IMAGE)],
    [
      'a glyph of a drawn font labelled as an image',
      drawing(`${SQUARE} BT /T 10 Tf 5 5 Td (a) Tj ET`, '/Font<</T 5 0 R>>', {
        5: '<</Type/Font/Subtype/Type3/FontBBox[0 0 10 10]/FontMatrix[.1 0 0 .1 0 0]/CharProcs<</a 6 0 R>>/Encoding<</Differences[97/a]>>/FirstChar 97/LastChar 97/Widths[10]/Resources<<>>>>',
        6: stream(contents, IMAGE),
      }),
    ],
  ];
};

describe('a stream that does not say what it is', () => {
  it.each(structures(`10 0 d0 ${HIDE}`))('is checked: %s', async (_name, objects) => {
    await expect(harness.compositor.canonicalize(rawPdf(objects))).rejects.toMatchObject({
      code: 'SOURCE_UNSAFE_CONTENT',
    });
  });

  it.each(structures('10 0 d0 q 0 0 1 1 re f'))(
    'is closed when it leaves a state open: %s',
    async (_name, objects) => {
      const { out } = await harness.stamped(rawPdf(objects));
      for (const render of Object.values(RENDERERS)) {
        expect(colourAt(await render(out, 1), 150, 150)).toBe('red');
      }
    },
  );

  it('is not relabelled when it is the look of an annotation', async () => {
    const objects = {
      ...onePage(SQUARE),
      3: page('', '/Annots[5 0 R]'),
      5: '<</Type/Annot/Subtype/Square/F 4/Rect[0 0 200 200]/AP<</N 6 0 R>>>>',
      6: stream(HIDE, `${IMAGE}/BBox[0 0 200 200]`),
    };
    await expect(harness.compositor.canonicalize(rawPdf(objects))).rejects.toMatchObject({
      code: 'SOURCE_UNFLATTENABLE',
    });
  });
});

const INLINE = 'q 80 0 0 80 20 20 cm BI /W 1 /H 1 /BPC 8 /CS /G ID \x00 EI Q';
const BOX = '/Type/XObject/Subtype/Form/BBox[0 0 200 200]';

describe('an image written inside other content', () => {
  it.each([
    [
      'a form that has no resources of its own',
      drawing('/F Do', '/XObject<</F 5 0 R>>', { 5: stream(INLINE, BOX) }),
    ],
    [
      'the look of an annotation',
      {
        ...onePage(''),
        3: page('', '/Annots[5 0 R]'),
        5: '<</Type/Annot/Subtype/Stamp/F 4/Rect[0 0 200 200]/AP<</N 6 0 R>>>>',
        6: stream(INLINE, BOX),
      },
    ],
    [
      'a glyph of a drawn font',
      drawing(`BT /T 80 Tf 20 20 Td (a) Tj ET`, '/Font<</T 5 0 R>>', {
        5: '<</Type/Font/Subtype/Type3/FontBBox[0 0 10 10]/FontMatrix[.1 0 0 .1 0 0]/CharProcs<</a 6 0 R>>/Encoding<</Differences[97/a]>>/FirstChar 97/LastChar 97/Widths[10]/Resources<<>>>>',
        6: stream('10 0 0 0 10 10 d1 q 10 0 0 10 0 0 cm BI /IM true /W 1 /H 1 ID \x00 EI Q'),
      }),
    ],
  ])('is kept in %s', async (_name, objects) => {
    const { out } = await harness.stamped(rawPdf(objects));
    await expectDrawingAndStamp(out);
  });
});

describe('where an image in the content ends', () => {
  const packed = deflateSync(Buffer.from([0, 0]));
  const a85Zero = 'z~>';

  it.each([
    ['packed with a predictor', '/F /Fl /DP <</Predictor 12 /Columns 1>>', packed],
    ['encoded twice', '/F [/A85 /RL]', Buffer.from(a85(Buffer.from([0, 0, 128])))],
    ['encoded as text', '/F /A85', Buffer.from(a85Zero)],
  ])('is still painted by every viewer when %s', async (_name, filter, data) => {
    const contents = Buffer.concat([
      Buffer.from(`q 80 0 0 80 20 20 cm BI /W 1 /H 1 /BPC 8 /CS /G ${filter} ID `),
      data,
      Buffer.from('\nEI Q'),
    ]);
    const { out } = await harness.stamped(rawPdf(onePage(stream(contents))));
    await expectDrawingAndStamp(out);
  });

  /**
   * A viewer that guesses may pass over the first end, when what follows it looks odd, and take
   * a later one inside a string. What then follows would run as instructions.
   */
  const image = 'q 9 0 0 9 150 150 cm BI /W 1 /H 1 /BPC 8 /CS /G ID a EI';
  const later = `/x (EI Q Q Q Q Q Q 0.001 0 0 0.001 0 0 cm %) DP`;

  it.each([
    ['odd bytes follow the first', `${image} Q\n%\u00ff\u00ff\n${later}`],
    ['no space follows the first', `${image}%\nQ\n${later}`],
  ])('is the same to every viewer when %s', async (_name, tail) => {
    const { out } = await harness.stamped(rawPdf(onePage(`${SQUARE}\n${tail}`)));
    await expectDrawingAndStamp(out);
  });
});

describe('what else differs from screen to paper', () => {
  it('keeps the layer of each annotation that shares one appearance', async () => {
    const annotation = (rect: string, layer = '') =>
      `<</Type/Annot/Subtype/Square/F 4/Rect[${rect}]/AP<</N 7 0 R>>${layer}>>`;
    const objects = {
      ...onePage(''),
      1: '<</Type/Catalog/Pages 2 0 R/OCProperties<</OCGs[8 0 R]/D<</OFF[8 0 R]>>>>>>',
      3: page('', '/Annots[5 0 R 6 0 R]'),
      5: annotation('20 20 100 100'),
      6: annotation('20 120 100 200', '/OC 8 0 R'),
      7: stream('0 g 0 0 9 9 re f', '/Type/XObject/Subtype/Form/BBox[0 0 9 9]'),
      8: '<</Type/OCG/Name(Draft)>>',
    };
    const { out } = await harness.stamped(rawPdf(objects));
    for (const render of Object.values(RENDERERS)) {
      const picture = await render(out, 1);
      expect(colourAt(picture, 60, 140)).toBe('black');
      expect(colourAt(picture, 60, 40)).toBe('white');
    }
  });

  it('removes other versions of a picture and links to other files', async () => {
    const other = '/Alternates[<</Image 5 0 R/DefaultForPrinting true>>]/OPI<<>>';
    const objects = drawing('/I Do', '/XObject<</I 5 0 R>>', {
      5: stream(
        '\x00',
        `${IMAGE}/Width 1/Height 1/ColorSpace/DeviceGray/BitsPerComponent 8${other}`,
      ),
    });
    const { canonical } = await harness.compositor.canonicalize(rawPdf(objects));
    expect(Buffer.from(canonical).toString('latin1')).not.toMatch(/\/Alternates|\/OPI/);
  });

  it.each([
    ['is turned by an odd angle', '/Rotate 45'],
    ['shows none of its sheet', '/CropBox[300 300 400 400]'],
  ])('says what is wrong with a page that %s', async (_name, entry) => {
    const objects = { ...onePage(SQUARE), 3: page('', entry) };
    await expect(harness.stamped(rawPdf(objects))).rejects.toMatchObject({
      code: 'SOURCE_UNSUPPORTED_PAGE',
    });
  });

  it('refuses a kind of content it does not know', async () => {
    const objects = drawing(BLOT, '/Unheard<</A 5 0 R>>', { 5: stream(BLOT) });
    await expect(harness.compositor.canonicalize(rawPdf(objects))).rejects.toMatchObject({
      code: 'SOURCE_UNKNOWN_CONTENT',
    });
  });
});

describe('a form inside a form', () => {
  it('is checked as deep as it lies', async () => {
    const form = (contents: string, resources: string) =>
      stream(contents, `/Type/XObject/Subtype/Form/BBox[0 0 200 200]/Resources<<${resources}>>`);
    const source = rawPdf(
      drawing(`${SQUARE} /F Do`, '/XObject<</F 5 0 R>>', {
        5: form('/G Do', '/XObject<</G 6 0 R>>'),
        6: form(HIDE, ''),
      }),
    );
    await expect(harness.compositor.canonicalize(source)).rejects.toMatchObject({
      code: 'SOURCE_UNSAFE_CONTENT',
    });
  });
});

describe('a stream under a key that is not known', () => {
  const causeFor = async (key: string): Promise<string> => {
    const source = drawing(`${SQUARE} /F Do`, '/XObject<</F 5 0 R>>', {
      5: stream('0 0 9 9 re f', `/Type/XObject/Subtype/Form/BBox[0 0 9 9]/${key} 6 0 R`),
      6: stream('x'),
    });
    const error = await harness.compositor.canonicalize(rawPdf(source)).then(
      () => undefined,
      (caught: unknown) => caught as Error,
    );
    expect(error).toMatchObject({ code: 'SOURCE_UNKNOWN_CONTENT' });
    return (error?.cause as Error).message;
  };

  it('is not quoted: the name is file content', async () => {
    expect(await causeFor('AcmeTowerBid')).not.toContain('Acme');
  });

  it('is named when it is a key of the PDF format', async () => {
    expect(await causeFor('Thumb')).toContain('/Thumb');
  });
});
