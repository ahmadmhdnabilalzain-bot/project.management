/**
 * Raster images that may go into a document. Only PNG and JPEG bytes: a URL is not bytes, and
 * SVG can carry references and scripts (ADR-0017 D5). Size and pixel limits stop a small file
 * that decodes to a huge bitmap.
 */
import { z } from 'zod';

export const MAX_IMAGE_BYTES = 512 * 1024;
export const MAX_IMAGE_SIDE_PX = 2000;

export interface ImageInfo {
  readonly extension: 'png' | 'jpg';
  readonly width: number;
  readonly height: number;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
// Start-of-frame markers carry the dimensions; C4, C8 and CC are other segment types.
const JPEG_FRAME_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

function readPng(bytes: Uint8Array, view: DataView): ImageInfo | undefined {
  if (bytes.length < 24 || !PNG_SIGNATURE.every((byte, i) => bytes[i] === byte)) return undefined;
  return { extension: 'png', width: view.getUint32(16), height: view.getUint32(20) };
}

function readJpeg(bytes: Uint8Array, view: DataView): ImageInfo | undefined {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return undefined;
  let offset = 2;
  while (offset + 9 < bytes.length && bytes[offset] === 0xff) {
    const marker = bytes[offset + 1] ?? 0;
    if (JPEG_FRAME_MARKERS.has(marker)) {
      return {
        extension: 'jpg',
        height: view.getUint16(offset + 5),
        width: view.getUint16(offset + 7),
      };
    }
    offset += 2 + view.getUint16(offset + 2);
  }
  return undefined;
}

export function inspectImage(bytes: Uint8Array): ImageInfo | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return readPng(bytes, view) ?? readJpeg(bytes, view);
}

export const fits = (side: number): boolean => side > 0 && side <= MAX_IMAGE_SIDE_PX;

export const rasterImage = z
  .instanceof(Uint8Array, { error: 'An image is given as PNG or JPEG bytes' })
  // Each check stops the rest: a later one may trust what an earlier one established.
  .refine((bytes) => bytes.length <= MAX_IMAGE_BYTES, {
    abort: true,
    error: 'Image is larger than 512 KiB',
  })
  .refine(
    (bytes) => {
      const info = inspectImage(bytes);
      return info !== undefined && fits(info.width) && fits(info.height);
    },
    { abort: true, error: 'Image must be a PNG or JPEG of at most 2000 x 2000 pixels' },
  );
