/** Runs the content check over everything in the document that a viewer draws from. */
import {
  decodePDFRawStream,
  PDFArray,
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

/** A form or an appearance has a box; a tiling pattern is of type 1. */
function isDrawnStream(stream: PDFRawStream): boolean {
  const pattern = stream.dict.lookup(name('PatternType'));
  if (pattern === undefined) return stream.dict.has(name('BBox'));
  return pattern instanceof PDFNumber && pattern.asNumber() === 1;
}

/** The glyphs of a font that draws them itself. */
function glyphsOf(object: PDFObject): PDFRef[] {
  if (!(object instanceof PDFDict) || object.get(name('Subtype')) !== name('Type3')) return [];
  const glyphs = object.lookup(name('CharProcs'), PDFDict).values();
  return glyphs.filter((glyph) => glyph instanceof PDFRef);
}

/** Forms, appearances, patterns and glyphs: each runs on the state of what draws it. */
function drawnStreams(document: PDFDocument): Set<PDFRef> {
  const drawn = new Set<PDFRef>();
  for (const [ref, object] of document.context.enumerateIndirectObjects()) {
    if (object instanceof PDFRawStream && isDrawnStream(object)) drawn.add(ref);
    for (const glyph of glyphsOf(object)) drawn.add(glyph);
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
