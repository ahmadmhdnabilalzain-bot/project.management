import { createHash } from 'node:crypto';
import { PDFDocument } from '@cantoo/pdf-lib';
import { MAX_STAMP_IMAGE_BYTES } from '@pm/contracts';
import type { BytesScan } from '../../attachments/scan/bytes-scan.js';
import { ScanFailedError } from '../../attachments/scan/virus-scanner.js';
import { sanitisePng } from './png-sanitise.js';
import { scanUnavailable, stampImageInvalid } from './stamp.errors.js';

export interface StampImage {
  readonly bytes: Buffer;
  readonly sha256: string;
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

/**
 * A PNG within the limits of the design (section 9.3) that the scanner calls clean. The scanner sees
 * the bytes as sent; what is kept holds only what is drawn.
 */
export async function checkStampImage(
  base64: string,
  owner: { readonly tenantId: string; readonly ownerId: string },
  scanner: BytesScan,
): Promise<StampImage> {
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length > MAX_STAMP_IMAGE_BYTES) throw stampImageInvalid('it is too large');
  // Refused before the scanner is troubled, and before anything decodes it.
  const clean = sanitisePng(bytes);
  const verdict = await scanner
    .scan(owner, { bytes, contentType: 'image/png' })
    .catch((error: unknown) => {
      if (error instanceof ScanFailedError) throw scanUnavailable(error);
      throw error;
    });
  if (verdict.outcome !== 'clean') throw stampImageInvalid(`the scanner says ${verdict.outcome}`);
  await assertDrawable(clean);
  return { bytes: clean, sha256: createHash('sha256').update(clean).digest('hex') };
}
