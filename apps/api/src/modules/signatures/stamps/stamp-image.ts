import { createHash } from 'node:crypto';
import { PDFDocument } from '@cantoo/pdf-lib';
import { MAX_STAMP_IMAGE_BYTES } from '@pm/contracts';
import { ObjectStorageError } from '../../../platform/storage/index.js';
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

export interface PreparedStampImage {
  /** As sent: what the scanner reads. */
  readonly sent: Buffer;
  /** What is kept: only what is drawn. */
  readonly image: StampImage;
}

/**
 * A PNG within the limits of the design (section 9.3), cut down to what is drawn. Nothing outside
 * the process is asked, so a repeated request is recognised before the scanner is needed.
 */
export function prepareStampImage(base64: string): PreparedStampImage {
  const sent = Buffer.from(base64, 'base64');
  if (sent.length > MAX_STAMP_IMAGE_BYTES) throw stampImageInvalid('it is too large');
  // Refused before the scanner is troubled, and before anything decodes it.
  const bytes = sanitisePng(sent);
  return {
    sent,
    image: { bytes, sha256: createHash('sha256').update(bytes).digest('hex') },
  };
}

/** The image to keep, once the scanner calls what was sent clean and a PDF can take it. */
export async function checkStampImage(
  { sent, image }: PreparedStampImage,
  owner: { readonly tenantId: string; readonly ownerId: string },
  scanner: BytesScan,
): Promise<StampImage> {
  const verdict = await scanner
    .scan(owner, { bytes: sent, contentType: 'image/png' })
    .catch((error: unknown) => {
      // The scan needs the object store too: either one away is a try again, not a fault.
      if (error instanceof ScanFailedError || error instanceof ObjectStorageError) {
        throw scanUnavailable(error);
      }
      throw error;
    });
  if (verdict.outcome !== 'clean') throw stampImageInvalid(`the scanner says ${verdict.outcome}`);
  await assertDrawable(image.bytes);
  return image;
}
