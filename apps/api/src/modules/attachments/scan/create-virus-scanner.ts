import type { AppConfig } from '../../../config/index.js';
import type { ScanConfig } from '../../../config/scanner-config.js';
import type { ObjectStorage } from '../../../platform/storage/index.js';
import { ClamavScanner } from './clamav-scanner.js';
import { LocalSignatureScanner } from './local-signature-scanner.js';
import { ScannerNotConfigured } from './scanner-not-configured.js';
import type { VirusScanner } from './virus-scanner.js';

/** The engine of a scan configuration; the API and the worker build theirs here. */
export function scannerFor(
  scan: ScanConfig,
  storage: ObjectStorage,
  maxSizeBytes: number,
): VirusScanner {
  if (scan.engine === 'clamav') {
    if (scan.clamav === null) {
      throw new Error('ATTACHMENT_SCANNER=clamav without the settings of the scanner.');
    }
    return new ClamavScanner(storage, scan.clamav);
  }
  return scan.engine === 'local-signature'
    ? new LocalSignatureScanner(storage, maxSizeBytes)
    : new ScannerNotConfigured();
}

/**
 * The signature scanner is an explicit opt-in (the default only in the local profile); anything
 * else refuses to call a file clean. A production profile does not start without ClamAV: it would
 * accept uploads that nobody could ever download.
 */
export function createVirusScanner(config: AppConfig, storage: ObjectStorage): VirusScanner {
  if (config.deploymentProfile === 'production' && config.attachments.scan.engine !== 'clamav') {
    throw new Error('The production profile needs the ClamAV scanner. Attachments cannot start.');
  }
  return scannerFor(config.attachments.scan, storage, config.attachments.maxSizeBytes);
}
