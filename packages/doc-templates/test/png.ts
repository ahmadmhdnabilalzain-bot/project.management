/** A small, complete PNG, or a broken one, built for the image tests. */
import { crc32, deflateSync } from 'node:zlib';

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(Buffer.from(type, 'ascii'), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

export function header(width: number, height: number): Uint8Array {
  const data = new Uint8Array(13);
  const view = new DataView(data.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  data.set([8, 6, 0, 0, 0], 8); // 8 bits a channel, RGBA, not interlaced
  return chunk('IHDR', data);
}

export const bytes = (...parts: Uint8Array[]): Uint8Array =>
  new Uint8Array(Buffer.concat([new Uint8Array(SIGNATURE), ...parts]));

export const pixels = (width: number, height: number): Uint8Array =>
  chunk('IDAT', deflateSync(new Uint8Array(height * (1 + width * 4))));

export const END = chunk('IEND', new Uint8Array(0));

export const png = (width = 4, height = 4): Uint8Array =>
  bytes(header(width, height), pixels(width, height), END);
