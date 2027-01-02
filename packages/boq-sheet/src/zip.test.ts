import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { SheetError } from './errors.js';
import { openZip } from './zip.js';

const code = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error instanceof SheetError
      ? error.code
      : error instanceof RangeError
        ? 'range'
        : 'other';
  }
  return 'accepted';
};

const archive = (level: 0 | 6, part: Uint8Array = strToU8('text')) =>
  Buffer.from(zipSync({ a: part }, { level }));
const directoryAt = (bytes: Buffer) => bytes.readUInt32LE(bytes.length - 6);
const readOf = (bytes: Uint8Array) => () => openZip(bytes)('a');

describe('openZip', () => {
  it.each([0, 6] as const)(
    'reads a part packed at level %i, and no part it does not hold',
    (level) => {
      const part = openZip(archive(level));

      expect([part('a'), part('b')]).toEqual(['text', undefined]);
    },
  );

  it('bounds a stored part as it bounds a packed one', () => {
    expect(code(readOf(archive(0, new Uint8Array(17 * 1024 * 1024))))).toBe('TOO_LARGE');
  });

  it('counts the parts of one file together', () => {
    const half = new Uint8Array(9 * 1024 * 1024);
    const part = openZip(zipSync({ a: half, b: half }));
    part('a');

    expect(code(() => part('b'))).toBe('TOO_LARGE');
  });

  it('refuses bytes with no directory', () => {
    expect(code(() => openZip(strToU8('PK and nothing more, at some length')))).toBe(
      'NOT_A_WORKBOOK',
    );
  });

  it('refuses a directory that does not point at a record', () => {
    const bytes = archive(6);
    bytes.writeUInt32LE(0, bytes.length - 6);

    expect(code(() => openZip(bytes))).toBe('NOT_A_WORKBOOK');
  });

  it.each([
    ['a way of packing it does not know', (b: Buffer) => b.writeUInt16LE(12, directoryAt(b) + 10)],
    ['a size past the end of the file', (b: Buffer) => b.writeUInt32LE(1e6, directoryAt(b) + 20)],
    ['a place that is not a part', (b: Buffer) => b.writeUInt32LE(1, directoryAt(b) + 42)],
  ])('refuses %s', (_, spoil) => {
    const bytes = archive(6);
    spoil(bytes);

    expect(code(readOf(bytes))).toBe('NOT_A_WORKBOOK');
  });
});
