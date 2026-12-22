/** Runs the content check over everything in the document that a viewer draws from. */
import {
  decodePDFRawStream,
  PDFArray,
  type PDFContext,
  PDFDict,
  type PDFDocument,
  PDFName,
  PDFNumber,
  type PDFObject,
  PDFRawStream,
  PDFRef,
} from '@cantoo/pdf-lib';
import { closersFor } from './content-check.js';
import { OverlayError } from './errors.js';

const name = (value: string) => PDFName.of(value);

function decode(object: PDFObject | undefined): Uint8Array {
  if (!(object instanceof PDFRawStream)) throw new OverlayError('SOURCE_UNSAFE_CONTENT');
  try {
    return decodePDFRawStream(object).decode();
  } catch (cause) {
    throw new OverlayError('SOURCE_UNSAFE_CONTENT', { cause });
  }
}

/** A form or an appearance has a box; a tiling pattern is of type 1. A mesh shading is data. */
function saysItIsDrawn({ dict }: PDFRawStream): boolean {
  if (dict.lookup(name('Subtype')) === name('Form')) return true;
  const pattern = dict.lookup(name('PatternType'));
  if (pattern instanceof PDFNumber && pattern.asNumber() === 1) return true;
  return dict.has(name('BBox')) && !dict.has(name('ShadingType'));
}

const isImage = (stream: PDFRawStream) => stream.dict.lookup(name('Subtype')) === name('Image');

/**
 * The entries under which a viewer finds streams to draw, with how deep they lie: an appearance
 * may hold one stream for each of its states.
 */
const USES = [
  [name('XObject'), 2],
  [name('Pattern'), 2],
  [name('CharProcs'), 2],
  [name('AP'), 3],
] as const;

/** The streams at `value`, or in dictionaries down to `depth` under it. */
function* streamsAt(context: PDFContext, value: PDFObject, depth: number): Generator<PDFRef> {
  const target = context.lookup(value);
  if (target instanceof PDFRawStream) {
    if (value instanceof PDFRef && !isImage(target)) yield value;
  } else if (target instanceof PDFDict && depth > 1) {
    for (const item of target.values()) yield* streamsAt(context, item, depth - 1);
  }
}

/** The streams `object` draws with, through itself and the dictionaries written inside it. */
function* streamsUsedBy(context: PDFContext, object: PDFObject): Generator<PDFRef> {
  if (object instanceof PDFArray) {
    for (const item of object.asArray()) yield* streamsUsedBy(context, item);
    return;
  }
  const dict = object instanceof PDFRawStream ? object.dict : object;
  if (!(dict instanceof PDFDict)) return;
  for (const [key, depth] of USES) {
    const value = dict.get(key);
    if (value !== undefined) yield* streamsAt(context, value, depth);
  }
  for (const value of dict.values()) yield* streamsUsedBy(context, value);
}

/**
 * Forms, appearances, patterns and glyphs: each runs on the state of what draws it. Taken both
 * from what a stream says it is and from where it is used, since a viewer goes by the use.
 */
function drawnStreams(document: PDFDocument): Set<PDFRef> {
  const { context } = document;
  const drawn = new Set<PDFRef>();
  for (const [ref, object] of context.enumerateIndirectObjects()) {
    if (object instanceof PDFRawStream && !isImage(object) && saysItIsDrawn(object)) drawn.add(ref);
    for (const used of streamsUsedBy(context, object)) drawn.add(used);
  }
  return drawn;
}

/** Writes the stream again with `closers` at its end, under the same reference. */
function close(document: PDFDocument, ref: PDFRef, closers: string): void {
  const { context } = document;
  const old = context.lookup(ref) as PDFRawStream;
  const content = Buffer.concat([decode(old), Buffer.from(`\n${closers}`)]);
  const repaired = context.flateStream(content);
  const replaced = new Set([name('Length'), name('Filter'), name('DecodeParms')]);
  for (const [key, value] of old.dict.entries()) {
    if (!replaced.has(key)) repaired.dict.set(key, value);
  }
  context.assign(ref, repaired);
}

function balancePage(
  document: PDFDocument,
  contents: PDFObject | undefined,
): PDFObject | undefined {
  const { context } = document;
  const target = context.lookup(contents);
  if (target === undefined) return contents;
  const streams = target instanceof PDFArray ? target.asArray() : [contents];
  const bytes = streams.map((item) => decode(context.lookup(item)));
  const closers = closersFor(Buffer.concat(bytes.flatMap((part) => [part, Buffer.from('\n')])));
  if (closers === '') return contents;
  // Added as a stream of its own: the others may be shared with another page.
  const end = context.register(context.flateStream(`\n${closers}`));
  return context.obj([...streams, end] as PDFObject[]);
}

/**
 * Refuses what restores state it never saved, and closes what was left open. Call on the file as
 * read, before anything wraps its drawing: a wrapper would take a stray `Q` for its own.
 */
export function balanceContent(document: PDFDocument): void {
  for (const ref of drawnStreams(document)) {
    const closers = closersFor(decode(document.context.lookup(ref)));
    if (closers !== '') close(document, ref, closers);
  }
  for (const page of document.getPages()) {
    const before = page.node.get(name('Contents'));
    const after = balancePage(document, before);
    if (after !== undefined && after !== before) page.node.set(name('Contents'), after);
  }
}
