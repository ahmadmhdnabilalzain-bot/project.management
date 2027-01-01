/** Helpers of the tests that feed the readers files they must refuse. */
import { ScheduleFileError } from '../src/errors.js';

export const refusal = (act: () => unknown): ScheduleFileError => {
  try {
    act();
  } catch (error) {
    if (error instanceof ScheduleFileError) return error;
    throw error;
  }
  throw new Error('not refused');
};

export const utf8 = (value: string): Uint8Array => new TextEncoder().encode(value);
/** Bytes of a code page: every character of `value` is one byte. */
export const bytesOf = (value: string): Uint8Array => Buffer.from(value, 'latin1');
/** "صب الأساسات" (pouring the foundations) as windows-1256 bytes, written as latin1 characters. */
export const ARABIC_1256 = '\u00d5\u00c8 \u00c7\u00e1\u00c3\u00d3\u00c7\u00d3\u00c7\u00ca';
export const ARABIC = '\u0635\u0628 \u0627\u0644\u0623\u0633\u0627\u0633\u0627\u062a';
