import {
  decodePDFRawStream,
  PDFArray,
  PDFDocument,
  PDFName,
  type PDFRawStream,
} from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { balanceContent } from './balance.js';

describe('closing what a page leaves open', () => {
  it('leaves a stream that another page shares as it was', async () => {
    const document = await PDFDocument.create();
    const { context } = document;
    const shared = context.register(context.flateStream('0 0 9 9 re f'));
    const opening = context.register(context.flateStream('q 2 0 0 2 0 0 cm'));
    const [first, second] = [document.addPage(), document.addPage()];
    first.node.set(PDFName.of('Contents'), context.obj([opening, shared]));
    second.node.set(PDFName.of('Contents'), shared);

    balanceContent(document);

    const drawn = (stream: unknown) =>
      Buffer.from(decodePDFRawStream(stream as PDFRawStream).decode()).toString();
    expect(drawn(context.lookup(shared))).toBe('0 0 9 9 re f');
    expect(second.node.get(PDFName.of('Contents'))).toBe(shared);
    const closed = first.node.lookup(PDFName.of('Contents'), PDFArray).asArray();
    expect(closed).toHaveLength(3);
    expect(drawn(context.lookup(closed[2]))).toBe('\nQ');
  });
});
