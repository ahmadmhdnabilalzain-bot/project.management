import type { AppConfig } from '../../../config/index.js';
import type { ObjectStorage } from '../../../platform/storage/index.js';
import { LocalSignatureScanner } from './local-signature-scanner.js';
import { ScannerNotConfigured } from './scanner-not-configured.js';
import type { VirusScanner } from './virus-scanner.js';

/**
 * No real engine adapter exists yet (slice P-SCAN). The signature scanner is an explicit opt-in
 * (the default only in the local profile); anything else refuses to call a file clean. A production
 * profile does not start at all: it would accept uploads that nobody could ever download.
 */
export function createVirusScanner(config: AppConfig, storage: ObjectStorage): VirusScanner {
  if (config.deploymentProfile === 'production') {
    throw new Error(
      'The production profile needs a real malware scanner, and none is available yet. Attachments cannot start.',
    );
  }
  return config.attachments.scan.engine === 'local-signature'
    ? new LocalSignatureScanner(storage, config.attachments.maxSizeBytes)
    : new ScannerNotConfigured();
}
