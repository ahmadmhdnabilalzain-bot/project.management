/**
 * Where the repository's folders are, from `src/config` and `dist/config` alike. The image names
 * them itself (`CLIENT_DIR`, `CLIENT_MASTER_DIR`). A module of its own, so that the tests can
 * stand in for the client folder (`test/setup.ts`).
 */
import { fileURLToPath } from 'node:url';

export const fromRepository = (path: string): string =>
  fileURLToPath(new URL(`../../../../${path}`, import.meta.url));
