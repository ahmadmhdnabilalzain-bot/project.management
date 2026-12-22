/**
 * Runs the content check over everything a viewer can draw from. It walks from each page and
 * knows a stream by the key it is used under, never by what the stream says of itself: what is
 * known to be data is passed by, a use that is not known is refused, and all else is checked.
 */
import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  type PDFDocument,
  PDFName,
  type PDFObject,
  PDFRawStream,
  PDFRef,
} from '@cantoo/pdf-lib';
import { type Checked, checkContent } from './content-check.js';
import { OverlayError } from './errors.js';
import { PDF_KEYS } from './pdf-keys.js';

/** What a value is, told by where it was found. `data` holds nothing that is ever executed. */
type Use =
  | 'drawing' // a content stream: form, appearance, tiling pattern, glyph, soft mask group
  | 'xobject' // an object to draw: a drawing, unless it is an image
  | 'pattern' // a tiling pattern (a stream) or a shading pattern (a dictionary)
  | 'resources'
  | 'font'
  | 'graphicsState'
  | 'softMask'
  | 'data';

/** A dictionary whose entries are all of one use, under names of the file's choosing. */
interface Named {
  readonly each: Use;
}

type Table = Readonly<Record<string, Use | Named>>;

/**
 * The entries of each dictionary that may lead to a stream. Any other entry may hold anything
 * except a stream.
 */
const TABLES: Readonly<Record<'drawing' | Exclude<Use, 'data' | 'xobject' | 'pattern'>, Table>> = {
  drawing: {
    Resources: 'resources',
    Group: 'data',
    OC: 'data',
    Metadata: 'data',
    PieceInfo: 'data',
    Measure: 'data',
    PtData: 'data',
    AF: 'data',
    DecodeParms: 'data',
  },
  resources: {
    XObject: { each: 'xobject' },
    Pattern: { each: 'pattern' },
    Font: { each: 'font' },
    ExtGState: { each: 'graphicsState' },
    ColorSpace: 'data',
    Shading: 'data',
    Properties: 'data',
  },
  font: {
    CharProcs: { each: 'drawing' },
    Resources: 'resources',
    DescendantFonts: { each: 'font' },
    FontDescriptor: 'data',
    ToUnicode: 'data',
    Encoding: 'data',
    CIDToGIDMap: 'data',
    CIDSystemInfo: 'data',
    Metadata: 'data',
  },
  graphicsState: {
    SMask: 'softMask',
    Font: { each: 'font' },
    BG: 'data',
    BG2: 'data',
    UCR: 'data',
    UCR2: 'data',
    TR: 'data',
    TR2: 'data',
    HT: 'data',
  },
  softMask: { G: 'drawing', TR: 'data' },
};

/** A shading pattern is a dictionary of its own. */
const SHADING_PATTERN: Table = { Shading: 'data', ExtGState: 'graphicsState', Metadata: 'data' };

const name = (value: string) => PDFName.of(value);

function decode(object: PDFObject | undefined): Uint8Array {
  if (!(object instanceof PDFRawStream)) throw new OverlayError('SOURCE_UNSAFE_CONTENT');
  try {
    return decodePDFRawStream(object).decode();
  } catch (cause) {
    throw new OverlayError('SOURCE_UNSAFE_CONTENT', { cause });
  }
}

/**
 * A key is content of the file, so it reaches a log only when it is a name of the PDF format
 * itself, or one of the two uses this walk knows that hold no stream.
 */
const unknownUse = (key: string) =>
  new OverlayError('SOURCE_UNKNOWN_CONTENT', {
    cause: new Error(
      PDF_KEYS.has(key) ? `a stream under /${key}` : 'a stream under a key of the file’s own',
    ),
  });

class Walk {
  /** What was already walked for a use: a stream with two uses is walked for each. */
  private readonly seen = new Map<Use | 'streamless', Set<PDFObject>>();

  /** Checked once however it is used: a second pass would write an image in it again. */
  private readonly streams = new Set<PDFRef>();

  constructor(private readonly document: PDFDocument) {}

  private first(use: Use | 'streamless', object: PDFObject): boolean {
    let objects = this.seen.get(use);
    if (objects === undefined) this.seen.set(use, (objects = new Set()));
    if (objects.has(object)) return false;
    objects.add(object);
    return true;
  }

  private childrenOf(object: PDFObject): PDFObject[] {
    if (object instanceof PDFArray) return object.asArray();
    return object instanceof PDFDict ? object.values() : [];
  }

  /** Refuses a stream found where no use for one is known. */
  private assertStreamless(key: string, value: PDFObject): void {
    const object = this.document.context.lookup(value);
    if (object instanceof PDFRawStream) throw unknownUse(key);
    if (object === undefined || !this.first('streamless', object)) return;
    for (const child of this.childrenOf(object)) this.assertStreamless(key, child);
  }

  private entries(dict: PDFDict, table: Table): void {
    for (const [key, value] of dict.entries()) {
      const entry = key.decodeText();
      // By its own entries only: a key of the file may be named `constructor`.
      const rule = Object.hasOwn(table, entry) ? table[entry] : undefined;
      // A way back up the tree, and nothing that is drawn.
      if (key === name('Parent')) continue;
      if (rule === undefined) this.assertStreamless(entry, value);
      else if (typeof rule === 'string') this.visit(value, rule);
      else this.each(value, rule.each);
    }
  }

  private each(value: PDFObject, use: Use): void {
    const object = this.document.context.lookup(value);
    if (object instanceof PDFRawStream) throw unknownUse('list');
    if (object === undefined) return;
    for (const child of this.childrenOf(object)) this.visit(child, use);
  }

  visit(value: PDFObject, use: Use): void {
    if (use === 'data') return;
    const object = this.document.context.lookup(value);
    if (object === undefined || !this.first(use, object)) return;
    if (object instanceof PDFRawStream) this.stream(value, object, use);
    else if (object instanceof PDFDict) this.dictionary(object, use);
    // A font in a graphics state is a list of the font and its size.
    else if (object instanceof PDFArray) for (const item of object.asArray()) this.visit(item, use);
  }

  private dictionary(dict: PDFDict, use: Exclude<Use, 'data'>): void {
    if (use === 'pattern') this.entries(dict, SHADING_PATTERN);
    else if (use === 'drawing' || use === 'xobject') throw new OverlayError('SOURCE_UNREADABLE');
    else this.entries(dict, TABLES[use]);
  }

  private stream(value: PDFObject, stream: PDFRawStream, use: Exclude<Use, 'data'>): void {
    // The one place where a viewer chooses by what the stream says of itself.
    if (use === 'xobject' && stream.dict.lookup(name('Subtype')) === name('Image')) return;
    if (use !== 'drawing' && use !== 'xobject' && use !== 'pattern') throw unknownUse(use);
    if (!(value instanceof PDFRef)) throw new OverlayError('SOURCE_UNREADABLE');
    if (this.streams.has(value)) return;
    this.streams.add(value);
    const bytes = decode(stream);
    const checked = checkContent(bytes);
    if (changes(checked)) rewrite(this.document, value, mended(bytes, checked));
    this.entries(stream.dict, TABLES.drawing);
  }
}

const changes = ({ content, closers }: Checked): boolean => content !== undefined || closers !== '';

const mended = (bytes: Uint8Array, { content, closers }: Checked): Buffer =>
  Buffer.concat([content ?? bytes, Buffer.from(closers === '' ? '' : `\n${closers}`)]);

/** Writes the stream again under the same reference, with its dictionary. */
function rewrite(document: PDFDocument, ref: PDFRef, content: Buffer): void {
  const { context } = document;
  const old = context.lookup(ref) as PDFRawStream;
  const written = context.flateStream(content);
  const replaced = new Set([name('Length'), name('Filter'), name('DecodeParms')]);
  for (const [key, value] of old.dict.entries()) {
    if (!replaced.has(key)) written.dict.set(key, value);
  }
  context.assign(ref, written);
}

/** What was written for the contents of a page, kept for the pages that have the same. */
type Written = Map<string, PDFRef>;

function balancePage(
  document: PDFDocument,
  contents: PDFObject | undefined,
  written: Written,
): PDFObject | undefined {
  const { context } = document;
  const target = context.lookup(contents);
  if (target === undefined) return contents;
  const streams = target instanceof PDFArray ? target.asArray() : [contents];
  const key = streams.map(String).join(' ');
  const before = written.get(key);
  if (before !== undefined) return before;
  const parts = streams.map((item) => decode(context.lookup(item)));
  const bytes = Buffer.concat(parts.flatMap((part) => [part, Buffer.from('\n')]));
  const checked = checkContent(bytes);
  if (!changes(checked)) return contents;
  // Written as streams of the page's own: the old ones may be shared with another page.
  if (checked.content !== undefined) {
    const ref = context.register(context.flateStream(mended(bytes, checked)));
    written.set(key, ref);
    return ref;
  }
  const end = context.register(context.flateStream(`\n${checked.closers}`));
  return context.obj([...streams, end] as PDFObject[]);
}

/**
 * Refuses what restores state it never saved, and closes what was left open. Call on the
 * document as it is about to be written: what no page reaches by then is not drawn.
 */
export function balanceContent(document: PDFDocument): void {
  const walk = new Walk(document);
  const written: Written = new Map();
  for (const page of document.getPages()) {
    const resources = page.node.Resources();
    if (resources !== undefined) walk.visit(resources, 'resources');
    const before = page.node.get(name('Contents'));
    const after = balancePage(document, before, written);
    if (after !== undefined && after !== before) page.node.set(name('Contents'), after);
  }
}
