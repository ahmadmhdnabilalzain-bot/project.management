import { deflateSync } from 'node:zlib';
import { PDFName } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { addStandIn, buildCompositor } from '../../../../test/support/overlay-build.js';
import { overlayPdf, seenText, sourcePdf } from '../../../../test/support/overlay-fixtures.js';
import { createOverlayCompositor, type OverlayCompositor } from './sandbox.js';

const MiB = 1024 * 1024;
let compositor: OverlayCompositor;
let probes: URL;
let orphaned: URL;

beforeAll(async () => {
  const entry = await buildCompositor('sandbox-test');
  probes = await addStandIn(entry, standIn('probes'));
  orphaned = await addStandIn(entry, standIn('orphaned'));
  compositor = createOverlayCompositor({
    entry,
    limits: { timeoutMs: 20_000, maxMemoryBytes: 400 * MiB },
  });
});

const standIn = (name: string) =>
  new URL(`../../../../test/support/overlay-children/${name}.mjs`, import.meta.url);
const run = (entry: URL, timeoutMs = 20_000) =>
  createOverlayCompositor({ entry, limits: { timeoutMs, maxMemoryBytes: 400 * MiB } });
const fixture = (name: string, timeoutMs?: number) => run(standIn(name), timeoutMs);

const onePage = async () => (await sourcePdf([{ size: [842, 595] }])).save();

/** A few hundred kilobytes that unpack to `bytes` of page drawing. */
async function bomb(bytes: number): Promise<Uint8Array> {
  const document = await sourcePdf([{ size: [842, 595] }]);
  const packed = deflateSync(Buffer.alloc(bytes, ' '), { level: 9 });
  const stream = document.context.stream(packed, { Filter: PDFName.of('FlateDecode') });
  document.getPage(0).node.set(PDFName.of('Contents'), document.context.register(stream));
  return document.save();
}

describe('the overlay compositor process', () => {
  it('answers with the page sizes and the flattened file', async () => {
    const source = await onePage();
    const frames = await compositor.pageFrames(source);
    expect(frames).toEqual([{ width: 842, height: 595 }]);
    const overlay = await overlayPdf(frames, [{ text: 'ANCHOR', across: 0.5, down: 0.5 }]);
    const out = await compositor.compose({
      canonical: await compositor.canonicalize(source),
      overlay,
      pageNumbers: [1],
    });
    expect((await seenText(out)).map((item) => item.text)).toContain('ANCHOR');
  });

  it('gives the process no file, network, program or environment variable', async () => {
    await expect(run(probes).pageFrames(new Uint8Array())).resolves.toEqual([
      'read: ERR_ACCESS_DENIED',
      'write: ERR_ACCESS_DENIED',
      'run: ERR_ACCESS_DENIED',
      'connect: ERR_ACCESS_DENIED',
      'thread: ERR_ACCESS_DENIED',
      'environment: 0',
    ]);
  });

  it('keeps the refusal code of a file it cannot read', async () => {
    await expect(compositor.pageFrames(new Uint8Array([1, 2, 3]))).rejects.toMatchObject({
      code: 'SOURCE_UNREADABLE',
    });
  });

  it('stops a file that unpacks far past the memory limit', async () => {
    const source = await bomb(768 * MiB);
    expect(source.length).toBeLessThan(2 * MiB);
    await expect(compositor.canonicalize(source)).rejects.toMatchObject({ code: 'MEMORY_LIMIT' });
    const mark = [{ text: 'ANCHOR', across: 0.5, down: 0.5 }];
    const overlay = await overlayPdf([{ width: 842, height: 595 }], mark);
    await expect(
      compositor.compose({ canonical: source, overlay, pageNumbers: [1] }),
    ).rejects.toMatchObject({
      code: 'MEMORY_LIMIT',
    });
  }, 60_000);

  it('stops work that does not finish in time', async () => {
    const started = Date.now();
    await expect(fixture('spins', 500).pageFrames(new Uint8Array())).rejects.toMatchObject({
      code: 'TIME_LIMIT',
    });
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it('stops itself in time when the parent does not', async () => {
    const started = Date.now();
    await expect(run(orphaned).pageFrames(new Uint8Array())).rejects.toMatchObject({
      code: 'TIME_LIMIT',
    });
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it('reports a process that dies without an answer, and how it ended', async () => {
    await expect(fixture('exits').pageFrames(new Uint8Array())).rejects.toMatchObject({
      code: 'FAILED',
      cause: { message: expect.stringMatching(/ended with \S+$/) as string },
    });
  });

  it.each([
    ['canonicalize', (signal: AbortSignal) => compositor.canonicalize(new Uint8Array(), signal)],
    ['pageFrames', (signal: AbortSignal) => compositor.pageFrames(new Uint8Array(), signal)],
  ])('rejects from %s when the caller has already given up', async (_name, call) => {
    // Calling must not throw: the refusal comes through the promise.
    const running = call(AbortSignal.abort(new Error('caller left')));
    await expect(running).rejects.toThrow('caller left');
  });

  it('stops when the caller gives up', async () => {
    const caller = new AbortController();
    const running = fixture('spins').pageFrames(new Uint8Array(), caller.signal);
    setTimeout(() => {
      caller.abort(new Error('caller left'));
    }, 100);
    await expect(running).rejects.toThrow('caller left');
  });
});
