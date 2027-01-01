import { createHash } from 'node:crypto';
import { PDFDocument } from '@cantoo/pdf-lib';
import { MAX_STAMP_IMAGE_BYTES } from '@pm/contracts';
import type { BytesScan } from '../../attachments/scan/bytes-scan.js';
import { ScanFailedError } from '../../attachments/scan/virus-scanner.js';
import { scanUnavailable, stampImageInvalid } from './stamp.errors.js';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Bounds the memory a decoded image takes; a stamp is drawn a few centimetres wide. */
const MAX_SIDE_PIXELS = 2000;

export interface StampImage {
  readonly bytes: Buffer;
  readonly sha256: string;
}

/** The size in the header, read before anything decodes the image. */
function assertDimensions(bytes: Buffer): void {
  if (bytes.length < 24 || bytes.toString('ascii', 12, 16) !== 'IHDR') {
    throw stampImageInvalid('it has no image header');
  }
  for (const side of [bytes.readUInt32BE(16), bytes.readUInt32BE(20)]) {
    if (side < 1 || side > MAX_SIDE_PIXELS) throw stampImageInvalid('its size in pixels');
  }
}

/** A file that a PDF cannot take is refused now, not on the day somebody stamps with it. */
async function assertDrawable(bytes: Buffer): Promise<void> {
  try {
    const document = await PDFDocument.create();
    await document.embedPng(bytes);
    await document.save();
  } catch {
    throw stampImageInvalid('it cannot be decoded');
  }
}

/** A PNG within the limits of the design (section 9.3) that the scanner calls clean. */
export async function checkStampImage(
  base64: string,
  owner: { readonly tenantId: string; readonly ownerId: string },
  scanner: BytesScan,
): Promise<StampImage> {
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length > MAX_STAMP_IMAGE_BYTES) throw stampImageInvalid('it is too large');
  if (!bytes.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) {
    throw stampImageInvalid('it is not a PNG');
  }
  assertDimensions(bytes);
  const verdict = await scanner
    .scan(owner, { bytes, contentType: 'image/png' })
    .catch((error: unknown) => {
      if (error instanceof ScanFailedError) throw scanUnavailable(error);
      throw error;
    });
  if (verdict.outcome !== 'clean') throw stampImageInvalid(`the scanner says ${verdict.outcome}`);
  await assertDrawable(bytes);
  return { bytes, sha256: createHash('sha256').update(bytes).digest('hex') };
}
