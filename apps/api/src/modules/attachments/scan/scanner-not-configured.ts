import { ScanFailedError, type ScanVerdict, VirusScanner } from './virus-scanner.js';

/**
 * Bound in production until a real engine adapter exists. It never says "clean": every scan
 * fails, so uploads stay unserved (`scan_failed`) rather than skipping the scan. An explicit,
 * loud refusal, not a substitute scanner.
 */
export class ScannerNotConfigured extends VirusScanner {
  readonly engine = 'none';

  scan(): Promise<ScanVerdict> {
    return Promise.reject(new ScanFailedError('no_scanner_configured'));
  }
}
