import { fileURLToPath } from 'node:url';

/** A client folder that is as the master's is: it names no client and switches nothing off. */
export const MASTER_CLIENT_DIR = fileURLToPath(
  new URL('../fixtures/master-client', import.meta.url),
);

/**
 * What the production profile requires about the installation (L-059). Dummy values. The folder
 * goes with them, for a process a test starts: a copy's own would refuse this client's name.
 */
export const TEST_INSTALLATION = {
  CLIENT_NAME: 'acme-build',
  APP_VERSION: '1.2.3',
  APP_COMMIT: 'abcdef1',
  CLIENT_DIR: MASTER_CLIENT_DIR,
} as const;
