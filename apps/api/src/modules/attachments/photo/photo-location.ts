/**
 * Removes where a photo was taken (P-MEDIA), in the bytes it is given and without moving one. The
 * format is taken from the content, never from the type its sender declared.
 *
 * Not covered: a position a maker writes in its own private notes inside the camera data, or one
 * printed on the picture itself.
 */
import { UnreadableMediaError } from '../media/iso-boxes.js';
import { empty } from '../media/iso-empty.js';
import { PICTURE_BRANDS } from '../media/iso-sniff.js';
import { readHeif } from './heif.js';
import { readJpeg } from './jpeg.js';
import { holds, UnreadablePhotoError, type Plan } from './plan.js';
import { PNG_SIGNATURE, readPng } from './png.js';
import { readWebp } from './webp.js';

export type PhotoFormat = 'jpeg' | 'png' | 'webp' | 'heif';

const READERS: Readonly<Record<PhotoFormat, (file: Buffer, plan: Plan) => void | Promise<void>>> = {
  jpeg: readJpeg,
  png: readPng,
  webp: readWebp,
  heif: readHeif,
};

/** Reads the first {@link SNIFF_BYTES} bytes. */
export function photoFormatOf(start: Uint8Array): PhotoFormat | undefined {
  const head = Buffer.from(start.buffer, start.byteOffset, start.byteLength);
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpeg';
  if (head.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) return 'png';
  if (holds(head, 0, 'RIFF') && holds(head, 8, 'WEBP')) return 'webp';
  if (holds(head, 4, 'ftyp') && PICTURE_BRANDS.has(head.toString('latin1', 8, 12))) return 'heif';
  return undefined;
}

export type CleanedPhoto =
  | { readonly ok: true; readonly bytes: Uint8Array; readonly changed: boolean }
  | { readonly ok: false };

/** After a refusal the bytes are half done and must be thrown away. */
export async function removePhotoLocation(
  input: Uint8Array,
  format: PhotoFormat,
): Promise<CleanedPhoto> {
  const file = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const plan: Plan = { toEmpty: [], after: [], changed: false, cameraBlocks: 0 };
  try {
    await READERS[format](file, plan);
  } catch (error) {
    // The box readers of HEIF are shared with the recordings and throw their error.
    if (error instanceof UnreadablePhotoError || error instanceof UnreadableMediaError) {
      return { ok: false };
    }
    throw error;
  }
  const emptied = await empty(file, plan.toEmpty);
  // A checksum changes only if its bytes did.
  if (emptied) for (const write of plan.after) write();
  return { ok: true, bytes: file, changed: plan.changed || emptied };
}
