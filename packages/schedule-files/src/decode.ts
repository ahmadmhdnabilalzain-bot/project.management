import { ScheduleFileError } from './errors.js';
import { FILE_LIMITS } from './limits.js';
import type { FileWarning } from './model.js';

/** UTF-8, or the Windows code page that older exports use, which is then said. */
export function decodeFile(bytes: Uint8Array): { text: string; warnings: FileWarning[] } {
  if (bytes.byteLength > FILE_LIMITS.bytes) {
    throw new ScheduleFileError('FILE_TOO_LARGE', 'The file is larger than the limit.');
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), warnings: [] };
  } catch (error) {
    // A fatal decoder throws a TypeError for bytes that are not UTF-8; anything else is a bug.
    if (!(error instanceof TypeError)) throw error;
    return {
      text: new TextDecoder('windows-1252').decode(bytes),
      warnings: [{ code: 'NOT_UTF8', ref: '' }],
    };
  }
}
