/** Builds archives of the shape the store sends, for tests that have no store. */
import { gunzipSync, gzipSync } from 'node:zlib';

const BLOCK = 512;

function entry(name: string, content: Buffer): Buffer {
  const header = Buffer.alloc(BLOCK);
  header.write(name, 0);
  header.write(content.length.toString(8).padStart(11, '0'), 124);
  const padded = Buffer.alloc(Math.ceil(content.length / BLOCK) * BLOCK);
  content.copy(padded);
  return Buffer.concat([header, padded]);
}

export function tarGzip(entries: Readonly<Record<string, string | Buffer>>): Buffer {
  const parts = Object.entries(entries).map(([name, body]) => entry(name, Buffer.from(body)));
  return gzipSync(Buffer.concat([...parts, Buffer.alloc(2 * BLOCK)]));
}

export const snapshotArchive = (state: Buffer = Buffer.from('state')): Buffer =>
  tarGzip({
    'meta.json': '{}',
    'state.bin': state,
    SHA256SUMS: 'sums',
    'SHA256SUMS.sealed': 'seal',
  });

/**
 * A whole gzip stream around a tar that stops `bytes` into what follows the seal: the seal is
 * there, and the entry after it is not all there.
 */
export function cutAfterSeal(bytes: number): Buffer {
  const whole = gunzipSync(tarGzip({ 'SHA256SUMS.sealed': 'seal', 'state.bin': 'x'.repeat(4096) }));
  return gzipSync(whole.subarray(0, 2 * BLOCK + bytes));
}
