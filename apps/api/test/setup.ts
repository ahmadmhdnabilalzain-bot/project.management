// NestJS stores decorator metadata through the Reflect API polyfill.
import 'reflect-metadata';
import { vi } from 'vitest';
import { MASTER_CLIENT_DIR } from './support/installation-identity.js';

// A client's copy keeps its own name and switched-off modules in `client/` (L-059), and it runs
// these tests too. They test the product, so they read a folder that is as the master's is. A
// test about a client folder names one itself, with `CLIENT_DIR`.

// For the configurations a test writes by hand.
vi.mock('../src/config/repository-paths.js', async (importOriginal) => {
  const { fromRepository } = await importOriginal<{ fromRepository: (path: string) => string }>();
  return {
    fromRepository: (path: string) =>
      path === 'client' ? MASTER_CLIENT_DIR : fromRepository(path),
  };
});
// For the processes a test starts, which load the real module.
process.env['CLIENT_DIR'] = MASTER_CLIENT_DIR;
