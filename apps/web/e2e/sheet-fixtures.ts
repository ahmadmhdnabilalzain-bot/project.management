// Small synthetic PDF files of the kinds real drawing sets hold, built in code.

/**
 * A 64 by 64 picture, black in its top-left and bottom-right quarters. Made with Pillow:
 * lossless JPEG 2000, and JBIG2 as a page segment and one generic region coded with MMR, which
 * is Group 4 fax data (ITU-T T.88 §6.2.6).
 */
const JPX =
  '/0//UQApAAAAAABAAAAAQAAAAAAAAAAAAAAAQAAAAEAAAAAAAAAAAAABBwEB/1IADAAAAAEABQQEAAH/XAATQEBI' +
  'SFBISFBISFBISFBISFD/ZAAlAAFDcmVhdGVkIGJ5IE9wZW5KUEVHIHZlcnNpb24gMi41LjT/kAAKAAAAAAExAAH/' +
  'k9+AMAf3VdHsf8/AGn4A0PtBQAX8VbD3vwoEYaeM7wluWfXLz8A2fgHQ+0IAFdipfSEQ3V0APSayjxX28GYbIEIn' +
  'wCaa1Ca/FfwqkOtgGy/PwE5+AlH4BIAhbNh94xb6sqUuk31nGnrf7ch/AMgdAnolVOc9wFMnO5IKOixPJN06tM7t' +
  '5Sx/z8BqfgOR+ASANfI2/DJWJCo9l7RBsmPHkbbsj+Kb1Iomxkdnan9LlNORI5+rOoVNhY9e7RF7ThMQ/Q0JidYP' +
  'gv86sujVpy7Lz8CSfgSQ+0EAyDGnimaQBxMVBdIRNcnQYFpacfmxAYe3NiAQyebEAFP5sP9/yDCtXZrYpG0mC6IE' +
  'IpC7UGBaa2Gc2IHOf5sQLyjzYgKV7mw/yDH7DP/Z';
const JBIG2 =
  'AAAAADAAAQAAABMAAABAAAAAQAAAAAAAAAAAAAAAAAAAAScAAQAAAC8AAABAAAAAQAAAAAAAAAAAAAEmoNX/////' +
  '//////////kbBq//////////wAQAQA==';

/** Every page is this wide and high. */
const SIDE = 200;

function assemble(objects: readonly Buffer[]): Buffer {
  const parts: Buffer[] = [Buffer.from('%PDF-1.7\n')];
  const offsets: number[] = [];
  let length = parts[0]?.length ?? 0;
  const add = (part: Buffer) => {
    parts.push(part);
    length += part.length;
  };
  objects.forEach((body, index) => {
    offsets.push(length);
    add(Buffer.from(`${String(index + 1)} 0 obj\n`));
    add(body);
    add(Buffer.from('\nendobj\n'));
  });
  const table = offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  const size = String(objects.length + 1);
  add(
    Buffer.from(
      `xref\n0 ${size}\n0000000000 65535 f \n${table}trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${String(length)}\n%%EOF\n`,
    ),
  );
  return Buffer.concat(parts);
}

const object = (text: string) => Buffer.from(text);

const stream = (dictionary: string, data: Buffer) =>
  Buffer.concat([
    Buffer.from(`<< ${dictionary} /Length ${String(data.length)} >>\nstream\n`),
    data,
    Buffer.from('\nendstream'),
  ]);

interface Page {
  readonly content: Buffer;
  /** The page's resources; `resource` is the number of the extra object. */
  readonly resources: (resource: number) => string;
  readonly resource: Buffer;
}

function document(pages: readonly Page[]): Buffer {
  const kids = pages.map((_, i) => `${String(3 + i * 3)} 0 R`).join(' ');
  return assemble([
    object('<< /Type /Catalog /Pages 2 0 R >>'),
    object(`<< /Type /Pages /Kids [${kids}] /Count ${String(pages.length)} >>`),
    ...pages.flatMap((page, i) => {
      const first = 3 + i * 3;
      return [
        object(
          `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${String(SIDE)} ${String(SIDE)}] ` +
            `/Contents ${String(first + 1)} 0 R /Resources ${page.resources(first + 2)} >>`,
        ),
        stream('', page.content),
        page.resource,
      ];
    }),
  ]);
}

/** One page of any size, drawn by its content alone. */
const single = ([width, height]: readonly [number, number], content: string) =>
  assemble([
    object('<< /Type /Catalog /Pages 2 0 R >>'),
    object('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
    object(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${String(width)} ${String(height)}] ` +
        '/Contents 4 0 R /Resources << >> >>',
    ),
    stream('', Buffer.from(content)),
  ]);

const picture = (filter: string, bits: number, data: string, width = 64, height = 64): Page => ({
  content: Buffer.from(`q ${String(SIDE)} 0 0 ${String(SIDE)} 0 0 cm /Im0 Do Q`),
  resources: (image) => `<< /XObject << /Im0 ${String(image)} 0 R >> >>`,
  resource: stream(
    `/Type /XObject /Subtype /Image /Width ${String(width)} /Height ${String(height)} ` +
      `/ColorSpace /DeviceGray ` +
      `/BitsPerComponent ${String(bits)} /Filter /${filter}`,
    Buffer.from(data, 'base64'),
  ),
});

export const jpxSheet = () => document([picture('JPXDecode', 8, JPX)]);
export const jbig2Sheet = () => document([picture('JBIG2Decode', 1, JBIG2)]);

const glyph = (content: Buffer): Page => ({
  content,
  resources: (font) => `<< /Font << /F0 ${String(font)} 0 R >> >>`,
  resource: object('<< /Type /Font /Subtype /Type1 /BaseFont /ZapfDingbats >>'),
});

/** A filled circle from a font the file does not embed: it shows only with a substitute font. */
const CIRCLE = 'BT /F0 200 Tf 20 30 Td (l) Tj ET';
export const unembeddedFontSheet = () => document([glyph(Buffer.from(CIRCLE))]);

/** Two pages, the second too large to arrive with the first read. */
export const longSheet = () =>
  document([
    glyph(Buffer.from(CIRCLE)),
    glyph(
      Buffer.from(`% padding\n${'% 0123456789 0123456789 0123456789\n'.repeat(8000)}${CIRCLE}`),
    ),
  ]);

/**
 * Hairlines half a point wide, half a point apart: finer than a capped canvas of A1 can show.
 * Two thin bands, one across the middle of the page and one across the middle of its top-left
 * corner, so that a software canvas draws them quickly.
 */
export const hairlineSheet = () => {
  const lines = [832, 1403]
    .flatMap((y) => Array.from({ length: 2384 }, (_, x) => `${String(x)} ${String(y)} 0.5 40 re`))
    .join('\n');
  return single([2384, 1684], `0 g\n${lines}\nf`);
};

/** A plain page of each shape that brought a scrollbar in and out for ever. */
export const PLAIN_PAGES = {
  landscape: [2384, 1684],
  square: [1684, 1684],
  portrait: [1684, 2384],
} as const;
export const plainSheet = (size: readonly [number, number]) =>
  single([...size], '0 g 200 200 800 800 re f');

/**
 * A page holding one small box and a scan that says it is 11000 by 14043: an A0 sheet at 300 dpi,
 * more than the viewer will decode.
 */
export const oversizedScanSheet = () => {
  const scan = picture('JBIG2Decode', 1, JBIG2, 11_000, 14_043);
  return document([
    { ...scan, content: Buffer.concat([scan.content, Buffer.from('\n0 g 20 20 60 60 re f')]) },
  ]);
};

/** A page with a defect of the kind old exports hold: it draws a picture that is not there. */
export const defectiveSheet = () => document([glyph(Buffer.from(`/Missing Do\n${CIRCLE}`))]);

/** A box beside whatever else is on the page, so that a page with a gap still looks drawn. */
const withBox = (page: Page): Page => ({
  ...page,
  content: Buffer.concat([page.content, Buffer.from('\n0 g 20 20 60 60 re f')]),
});

/** A stream whose first bytes are not those of its format, so that its decoder refuses it. */
const damaged = (data: string) => Buffer.from(data, 'base64').fill(0x5a, 0, 11).toString('base64');

/** A 64 by 64 stencil, as scans of line drawings are stored: it paints in the current colour. */
const stencil = (data: string): Page => ({
  content: Buffer.from(`q 0 g ${String(SIDE)} 0 0 ${String(SIDE)} 0 0 cm /Im0 Do Q`),
  resources: (image) => `<< /XObject << /Im0 ${String(image)} 0 R >> >>`,
  resource: stream(
    '/Type /XObject /Subtype /Image /Width 64 /Height 64 /ImageMask true ' +
      '/BitsPerComponent 1 /Filter /JBIG2Decode',
    Buffer.from(data, 'base64'),
  ),
});

export const stencilSheet = () => document([withBox(stencil(JBIG2))]);
export const damagedStencilSheet = () => document([withBox(stencil(damaged(JBIG2)))]);
export const damagedJpxSheet = () => document([withBox(picture('JPXDecode', 8, damaged(JPX)))]);

/** A picture written into the page's own content, with data that does not inflate. */
export const damagedInlineSheet = () =>
  document([
    withBox({
      content: Buffer.from(
        'q 100 0 0 100 50 50 cm BI /W 8 /H 8 /CS /G /BPC 8 /F /Fl ID notdeflated EI Q',
      ),
      resources: () => '<< >>',
      resource: object('<< >>'),
    }),
  ]);

/** JPEG 2000 whose own header states 11000 by 14043: its size field follows the marker FF 51. */
const overstatedJpx = () => {
  const data = Buffer.from(JPX, 'base64');
  const size = data.indexOf(Buffer.from([0xff, 0x51])) + 6;
  data.writeUInt32BE(11_000, size);
  data.writeUInt32BE(14_043, size + 4);
  return data.toString('base64');
};

/** The PDF says 64 by 64; the picture's data says it is over the limit. */
export const understatedJpxSheet = () =>
  document([withBox(picture('JPXDecode', 8, overstatedJpx()))]);

/** An 8 by 8 JPEG in CMYK, solid cyan. Made with Pillow. */
const CMYK_JPEG =
  '/9j/7gAOQWRvYmUAZAAAAAAA/9sAQwAQCwwODAoQDg0OEhEQExgoGhgWFhgxIyUdKDozPTw5Mzg3QEhcTkBEV0U3OF' +
  'BtUVdfYmdoZz5NcXlwZHhcZWdj/8AAFAgACAAIBEMRAE0RAFkRAEsRAP/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgME' +
  'BQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJCh' +
  'YXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqi' +
  'o6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/aAA4EQwBNAFkASw' +
  'AAPwDz+vQK9Ar0Cv/Z';

/** Black in CMYK, as vector line work. */
export const cmykVectorSheet = () => single([SIDE, SIDE], '0 0 0 1 k 20 20 60 60 re f');

/** A CMYK picture, as a logo in a title block often is, beside a box. */
export const cmykJpegSheet = () =>
  document([
    withBox({
      content: Buffer.from(`q ${String(SIDE / 4)} 0 0 ${String(SIDE / 4)} 120 20 cm /Im0 Do Q`),
      resources: (image) => `<< /XObject << /Im0 ${String(image)} 0 R >> >>`,
      resource: stream(
        '/Type /XObject /Subtype /Image /Width 8 /Height 8 /ColorSpace /DeviceCMYK ' +
          '/BitsPerComponent 8 /Filter /DCTDecode',
        Buffer.from(CMYK_JPEG, 'base64'),
      ),
    }),
  ]);

/** A named spot colour, shown through CMYK where the ink itself is not at hand. */
export const spotColourSheet = () =>
  document([
    {
      content: Buffer.from('/CS0 cs 1 scn 20 20 60 60 re f'),
      resources: () => '<< /ColorSpace << /CS0 [/Separation /Gold /DeviceCMYK 5 0 R] >> >>',
      resource: object('<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 0 0 1] /N 1 >>'),
    },
  ]);

/** A colour space with an embedded profile, as most exports have; this one cannot be read. */
export const iccColourSheet = () =>
  document([
    {
      content: Buffer.from('/CS0 cs 0 0 0 1 scn 20 20 60 60 re f'),
      resources: () => '<< /ColorSpace << /CS0 [/ICCBased 5 0 R] >> >>',
      resource: stream('/N 4', Buffer.from('not a profile')),
    },
  ]);

/** A page on which nothing is missing. */
export const cleanSheet = () => single([SIDE, SIDE], '0 g 20 20 60 60 re f');

/** A picture with a soft mask, beside a box. `picture` and `mask` are the sizes each declares. */
const softMasked = (picture: string, mask: string) =>
  assemble([
    object('<< /Type /Catalog /Pages 2 0 R >>'),
    object('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
    object(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${String(SIDE)} ${String(SIDE)}] ` +
        '/Contents 4 0 R /Resources << /XObject << /Im0 5 0 R >> >> >>',
    ),
    stream(
      '',
      Buffer.from(`q ${String(SIDE)} 0 0 ${String(SIDE)} 0 0 cm /Im0 Do Q 0 g 20 20 60 60 re f`),
    ),
    stream(
      `/Type /XObject /Subtype /Image ${picture} /ColorSpace /DeviceGray ` +
        '/BitsPerComponent 1 /Filter /JBIG2Decode /SMask 6 0 R',
      Buffer.from(JBIG2, 'base64'),
    ),
    stream(
      `/Type /XObject /Subtype /Image ${mask} /ColorSpace /DeviceGray ` +
        '/BitsPerComponent 1 /Filter /JBIG2Decode',
      Buffer.from(JBIG2, 'base64'),
    ),
  ]);

const SMALL = '/Width 64 /Height 64';
const HUGE = '/Width 11000 /Height 14043';

/** A small picture whose soft mask is over the limit. */
export const oversizedSoftMaskSheet = () => softMasked(SMALL, HUGE);
/** A picture over the limit whose mask declares a width that is not a number. */
export const oversizedBesideBadMaskSheet = () => softMasked(HUGE, '/Width /None /Height 64');

/** A detail of a drawing: a grid of rooms, so that a mark has something to point at. */
const rooms = (width: number, height: number) => {
  const lines: string[] = ['1 w', `40 40 ${String(width - 80)} ${String(height - 80)} re S`];
  for (let x = 120; x < width - 120; x += 180) {
    for (let y = 120; y < height - 120; y += 140)
      lines.push(`${String(x)} ${String(y)} 150 110 re S`);
  }
  return lines.join('\n');
};

/**
 * An A1 sheet lying down, then a page turned a quarter turn with a crop box inside its media box,
 * as sheets scanned or plotted sideways often are.
 */
export const turnedSheet = () =>
  assemble([
    object('<< /Type /Catalog /Pages 2 0 R >>'),
    object('<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>'),
    object(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 2384 1684] /Contents 4 0 R /Resources << >> >>',
    ),
    stream('', Buffer.from(rooms(2384, 1684))),
    object(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 900 1300] /CropBox [50 50 850 1250] ' +
        '/Rotate 90 /Contents 6 0 R /Resources << >> >>',
    ),
    stream('', Buffer.from(rooms(900, 1300))),
  ]);

/** One A1 sheet lying down: the shape of an ordinary drawing. */
export const planSheet = () => single([2384, 1684], rooms(2384, 1684));
