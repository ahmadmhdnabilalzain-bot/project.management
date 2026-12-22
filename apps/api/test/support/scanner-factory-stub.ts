import { ScriptedScanner } from './attachments-fixtures.js';

/**
 * Stands in for `scan/create-virus-scanner.js` in tests that start the whole API in the production
 * profile. Production does not start without a real malware scanner (RULINGS §15) and none is built
 * yet; slice P-SCAN removes this and configures ClamAV. The refusal itself is tested in
 * `attachments.module.test.ts`.
 */
export const createVirusScanner = (): ScriptedScanner => new ScriptedScanner();
