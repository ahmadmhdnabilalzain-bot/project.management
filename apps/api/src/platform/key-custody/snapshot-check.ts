/**
 * Whether a file is a whole store snapshot. The store can break off after it has answered 200, and
 * a cut file must not count as a backup: it would reset the backup's age and silence the alert.
 * A snapshot is a gzipped tar archive whose last entry, `SHA256SUMS.sealed`, seals the others, so
 * the whole stream is decompressed and every entry walked, as OpenBao's own client does.
 */
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';

const BLOCK = 512;
const NAME_END = 100;
const SIZE_START = 124;
const SIZE_END = 136;
export const SEAL_ENTRY = 'SHA256SUMS.sealed';

const text = (field: Buffer): string => {
  const end = field.indexOf(0);
  return field.subarray(0, end === -1 ? field.length : end).toString('utf8');
};

/** Walks the tar headers of a stream, holding one header at a time. */
class TarWalk {
  private header = Buffer.alloc(0);
  private remaining = 0;
  private sealed = false;

  push(chunk: Buffer): void {
    let offset = 0;
    while (offset < chunk.length) {
      if (this.remaining > 0) {
        const skipped = Math.min(this.remaining, chunk.length - offset);
        this.remaining -= skipped;
        offset += skipped;
        continue;
      }
      const part = chunk.subarray(offset, offset + BLOCK - this.header.length);
      this.header = Buffer.concat([this.header, part]);
      offset += part.length;
      if (this.header.length === BLOCK) this.entry();
    }
  }

  private entry(): void {
    const name = text(this.header.subarray(0, NAME_END));
    const size = Number.parseInt(text(this.header.subarray(SIZE_START, SIZE_END)).trim() || '0', 8);
    this.header = Buffer.alloc(0);
    if (!Number.isSafeInteger(size) || size < 0) throw new Error('Unreadable entry size.');
    // Content is padded to whole blocks.
    this.remaining = Math.ceil(size / BLOCK) * BLOCK;
    this.sealed ||= name === SEAL_ENTRY && size > 0;
  }

  get complete(): boolean {
    return this.sealed && this.remaining === 0 && this.header.length === 0;
  }
}

const notASnapshot = (cause?: unknown): Error =>
  Object.assign(new Error('What the store sent is not a whole snapshot.', { cause }), {
    code: 'KEY_STORE_NOT_A_SNAPSHOT',
  });

export async function assertWholeSnapshot(file: string): Promise<void> {
  const walk = new TarWalk();
  try {
    await pipeline(createReadStream(file), createGunzip(), async (source) => {
      for await (const chunk of source) walk.push(chunk as Buffer);
    });
  } catch (error) {
    throw notASnapshot(error);
  }
  if (!walk.complete) throw notASnapshot();
}
