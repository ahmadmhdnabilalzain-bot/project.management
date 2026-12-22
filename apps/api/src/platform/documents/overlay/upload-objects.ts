/**
 * The objects of an upload, each read where qpdf's cross-reference says it is. A library that
 * scans the file for definitions would take the last one in the bytes, which a viewer need not.
 */
import {
  PDFContext,
  PDFDict,
  PDFName,
  type PDFObject,
  PDFObjectParser,
  PDFObjectStreamParser,
  PDFRawStream,
  PDFRef,
} from '@cantoo/pdf-lib';

export interface UploadObjects {
  readonly encrypted: boolean;
  readonly root: PDFObject | undefined;
  /** `undefined` when the file holds no live object of that number. */
  get(ref: PDFRef): Promise<PDFObject | undefined>;
}

/** The lines of `qpdf --show-xref`. */
const DIRECT = /^(\d+)\/(\d+): uncompressed; offset = (\d+)$/gm;
const PACKED = /^(\d+)\/(\d+): compressed; stream = (\d+), index = \d+$/gm;
/** How far into a file its header may start. */
const HEADER_WINDOW = 1024;
/** What qpdf takes for a header: offsets count from the first that names a version. */
const HEADER = /%PDF-\d+\.\d+/;
/** More than `number generation obj` can need. */
const DEFINITION_WINDOW = 64;

/** `listing` is the output of `qpdf --show-xref --show-object=trailer`. */
export function uploadObjects(upload: Buffer, listing: string): UploadObjects {
  const context = PDFContext.create();
  const header = upload.subarray(0, HEADER_WINDOW).toString('latin1').search(HEADER);
  if (header < 0) throw new Error('the file has no header');
  const offsets = new Map(
    Array.from(listing.matchAll(DIRECT), ([, n, g, at]) => [
      PDFRef.of(Number(n), Number(g)),
      header + Number(at),
    ]),
  );
  const packed = new Map(
    Array.from(listing.matchAll(PACKED), ([, n, g, stream]) => [
      PDFRef.of(Number(n), Number(g)),
      PDFRef.of(Number(stream)),
    ]),
  );

  const parsed = (bytes: Uint8Array, ref?: PDFRef): PDFObject =>
    PDFObjectParser.forBytes(bytes, context).parseObject(ref);

  function direct(ref: PDFRef, at: number): PDFObject {
    const head = upload.subarray(at, at + DEFINITION_WINDOW).toString('latin1');
    const found = /^\s*(\d+)\s+(\d+)\s+obj/.exec(head);
    if (Number(found?.[1]) !== ref.objectNumber || Number(found?.[2]) !== ref.generationNumber) {
      throw new Error('the cross-reference points at another object');
    }
    return parsed(upload.subarray(at + (found?.[0].length ?? 0)), ref);
  }

  const streams = new Map<PDFRef, PDFContext>();
  async function unpacked(stream: PDFRef): Promise<PDFContext> {
    const known = streams.get(stream);
    if (known !== undefined) return known;
    const at = offsets.get(stream);
    const holder = PDFContext.create();
    const raw = at === undefined ? undefined : direct(stream, at);
    if (!(raw instanceof PDFRawStream)) throw new Error('an object stream is not where it is said');
    const own = PDFRawStream.of(raw.dict.clone(holder), raw.contents);
    await PDFObjectStreamParser.forStream(own).parseIntoContext();
    streams.set(stream, holder);
    return holder;
  }

  const trailer = parsed(Buffer.from(listing.slice(listing.indexOf('<<')), 'latin1'));
  if (!(trailer instanceof PDFDict)) throw new Error('the file has no trailer');

  return {
    encrypted: trailer.has(PDFName.of('Encrypt')),
    root: trailer.get(PDFName.of('Root')),
    async get(ref) {
      const at = offsets.get(ref);
      if (at !== undefined) return direct(ref, at);
      const stream = packed.get(ref);
      return stream === undefined ? undefined : (await unpacked(stream)).lookup(ref);
    },
  };
}
