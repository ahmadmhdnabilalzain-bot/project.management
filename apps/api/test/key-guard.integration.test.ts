import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SnapshotDirectory } from '../src/platform/key-custody/snapshots.js';
import { HttpGuardedStore } from '../src/platform/key-custody/store-api.js';
import { type Certificates, KeyStoreNode, makeCertificates } from './support/key-store-node.js';

/** The guard's three calls against the real store, with a token of the backup policy only. */

let certificates: Certificates;
let node: KeyStoreNode;
let root: string;

beforeAll(async () => {
  certificates = await makeCertificates();
  node = await KeyStoreNode.start(certificates);
});
afterAll(async () => {
  await node.stop();
  await certificates.remove();
});

describe('the key guard against the store', () => {
  // Starts its own store node: about 11 s alone, more on a loaded runner.
  it(
    'sees it sealed without a token, and takes a snapshot once it is open',
    { timeout: 90_000 },
    async () => {
      const ca = await readFile(certificates.caFile, 'utf8');
      const { shares, rootToken } = await node.initialise();
      root = rootToken;
      const settings = { url: node.url, ca, tokenFile: path.join(certificates.directory, 'none') };
      await expect(new HttpGuardedStore(settings).state()).resolves.toBe('sealed');

      await node.unseal(shares);
      await node.provision(rootToken);
      const tokenFile = await node.tokenFile(rootToken, 'pm-backup', 'guard-token');
      const store = new HttpGuardedStore({ ...settings, tokenFile });
      await expect(store.state()).resolves.toBe('unsealed');

      const directory = new SnapshotDirectory(certificates.directory);
      const file = await directory.add(new Date(), (target) =>
        store.snapshot(target, () => undefined),
      );
      expect(gunzipSync(await readFile(file)).length).toBeGreaterThan(1000);
      await expect(directory.newest()).resolves.not.toBeNull();
    },
  );

  it('is refused a snapshot with another policy, and says why in its code', async () => {
    const ca = await readFile(certificates.caFile, 'utf8');
    const tokenFile = await node.tokenFile(root, 'pm-sessions', 'sessions-token');
    const store = new HttpGuardedStore({ url: node.url, ca, tokenFile });
    await expect(
      store.snapshot(path.join(certificates.directory, 'no.snap'), () => undefined),
    ).rejects.toMatchObject({ code: 'KEY_STORE_HTTP_403' });
  });

  it('does not trust a store whose certificate it cannot verify', async () => {
    const other = await makeCertificates();
    const ca = await readFile(other.caFile, 'utf8');
    const store = new HttpGuardedStore({ url: node.url, ca, tokenFile: 'unused' });
    await expect(store.state()).resolves.toBe('unreachable');
    await other.remove();
  });
});
