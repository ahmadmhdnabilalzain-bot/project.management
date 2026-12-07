import {
  type ObjectStorage,
  ObjectStorageError,
  ObjectTooLargeError,
} from '../../../platform/storage/index.js';
import {
  ScanFailedError,
  type ScanInput,
  type ScanVerdict,
  VirusScanner,
} from './virus-scanner.js';

/**
 * The standard EICAR antivirus test string, assembled from pieces so this file is not itself
 * flagged by a scanner or secret detector. Every real engine detects it, which makes it the
 * accepted way to prove the "infected" path end to end without handling real malware.
 */
export const EICAR_TEST_STRING = [
  'X5O!P%@AP[4\\PZX54(P^)7CC)7}$',
  'EICAR-STANDARD-ANTIVIRUS-TEST-FILE',
  '!$H+H*',
].join('');
const EICAR_BYTES = new TextEncoder().encode(EICAR_TEST_STRING);

/** Linear search for a byte pattern; the pattern is short and the haystack is bounded by `maxBytes`. */
function contains(haystack: Uint8Array, needle: Uint8Array): boolean {
  const last = haystack.length - needle.length;
  for (let start = 0; start <= last; start += 1) {
    let matched = true;
    for (let offset = 0; offset < needle.length; offset += 1) {
      if (haystack[start + offset] !== needle[offset]) {
        matched = false;
        break;
      }
    }
    if (matched) {
      return true;
    }
  }
  return false;
}

/**
 * The scanner for the local and demo profiles. It recognises the EICAR test string and nothing
 * else: it is NOT an antivirus. It exists so the whole quarantine, verdict and serve path runs
 * in development, tests and demos. Production binds {@link ScannerNotConfigured} until a real
 * engine adapter is added, and the module logs a warning whenever this one is active.
 */
export class LocalSignatureScanner extends VirusScanner {
  readonly engine = 'local-signature';

  constructor(
    private readonly storage: ObjectStorage,
    private readonly maxBytes: number,
  ) {
    super();
  }

  async scan(input: ScanInput): Promise<ScanVerdict> {
    let bytes: Uint8Array;
    try {
      bytes = await this.storage.readBytes(input.key, this.maxBytes);
    } catch (error) {
      if (error instanceof ObjectTooLargeError) {
        throw new ScanFailedError('too_large', { cause: error });
      }
      if (error instanceof ObjectStorageError) {
        throw new ScanFailedError('read_failed', { cause: error });
      }
      throw error;
    }
    return contains(bytes, EICAR_BYTES)
      ? { outcome: 'infected', signature: 'Eicar-Test-Signature' }
      : { outcome: 'clean' };
  }
}
