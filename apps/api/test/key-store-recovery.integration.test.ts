import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TransitSessionKeyProvider } from '../src/modules/auth-session/adapters/transit-session-key-provider.js';
import { createKeyStore, type KeyStore } from '../src/platform/crypto/key-store/key-store.js';
import { DrizzlePersonDataKeyStore } from '../src/platform/crypto/person-data-key-store.js';
import { PersonDataKeys } from '../src/platform/crypto/person-data-keys.js';
import { TransitKeyPort } from '../src/platform/crypto/transit-key-port.js';
import { Database } from '../src/platform/database/database.js';
import { type PostgresFixture, startPostgres } from './support/infrastructure.js';
import { HOLDER_A, insertHolder } from './support/key-holder-fixture.js';
import { type Certificates, KeyStoreNode, makeCertificates } from './support/key-store-node.js';

/**
 * The runbook of infra/key-store/README.md, end to end: two separate backups, total loss, and a
 * restore in the order of ADR-0019 D5.4 (keys first, then the database).
 */
const TENANT = randomUUID();
const PERSON = randomUUID();
const quiet = { info: () => undefined, debug: () => undefined };

let postgres: PostgresFixture;
let certificates: Certificates;
const nodes: KeyStoreNode[] = [];

beforeAll(async () => {
  [postgres, certificates] = await Promise.all([startPostgres(), makeCertificates()]);
});
afterAll(async () => {
  await Promise.all([postgres.stop(), ...nodes.map((node) => node.stop())]);
  await certificates.remove();
});

async function startNode(): Promise<KeyStoreNode> {
  const node = await KeyStoreNode.start(certificates);
  nodes.push(node);
  return node;
}

/** The API's two clients, with fresh tokens of the two policies. */
async function connect(node: KeyStoreNode, rootToken: string, label: string): Promise<KeyStore> {
  return createKeyStore({
    url: node.url,
    caFile: certificates.caFile,
    mount: 'transit',
    timeoutMs: 3000,
    sessionTokenFile: await node.tokenFile(rootToken, 'pm-sessions', `${label}-sessions`),
    dataTokenFile: await node.tokenFile(rootToken, 'pm-person-data', `${label}-data`),
  });
}

function sessionKeys(store: KeyStore): TransitSessionKeyProvider {
  if (store.sessions === null) throw new Error('no session client');
  return new TransitSessionKeyProvider(store.sessions);
}

/** The person's data key, as the API would open it from the given database. */
async function personKey(databaseName: string, store: KeyStore): Promise<unknown> {
  if (store.personData === null) throw new Error('no person data client');
  const url = new URL(postgres.urlFor('pm_app'));
  url.pathname = `/${databaseName}`;
  const database = new Database(new pg.Pool({ connectionString: url.toString() }), 5000);
  const keys = new PersonDataKeys(
    new TransitKeyPort(store.personData),
    new DrizzlePersonDataKeyStore(),
    quiet,
  );
  try {
    return await database.withScope({ tenantId: TENANT, partyOrgId: HOLDER_A }, (tx) =>
      keys.forSubject(tx, PERSON),
    );
  } finally {
    await database.onApplicationShutdown();
  }
}

async function restoreDatabase(into: string): Promise<void> {
  await postgres.run(['createdb', '--template=template0', into]);
  await postgres.run(['pg_restore', '--dbname', into, '--exit-on-error', '/tmp/database.dump']);
}

describe('backup and restore of an installation', () => {
  // Three stores and a dump and restore: minutes on a slow runner.
  const slow = { timeout: 180_000 };
  it(
    'recovers from the two backups, and from the database backup alone recovers nothing',
    slow,
    async () => {
      // The installation.
      const original = await startNode();
      const { shares, rootToken } = await original.initialise();
      await original.unseal(shares);
      await original.provision(rootToken);
      await original.provision(rootToken); // Safe to run again, as an upgrade does.
      const password = randomUUID();
      await original.setOperatorPassword(rootToken, password);
      await original.run(['bao', 'token', 'revoke', '-self'], rootToken);
      const admin = await original.generateRoot(password, shares);
      const before = await connect(original, admin, 'original');
      await postgres.adminPool.query(`insert into tenants (id, name) values ($1, 'Recovery')`, [
        TENANT,
      ]);
      await insertHolder(postgres.adminPool, TENANT, HOLDER_A);
      const data = await personKey('pm', before);
      const sessions = sessionKeys(before);
      const sessionKey = await sessions.wrap(Buffer.alloc(32, 7), 'session-key-1');
      await expect(before.personData?.checkSigningMount()).resolves.toBeUndefined();

      // The two backups, taken and kept apart.
      const backupTokenFile = await original.tokenFile(admin, 'pm-backup', 'backup-token');
      const snapshot = await original.snapshot((await readFile(backupTokenFile, 'utf8')).trim());
      await postgres.run(['pg_dump', '--format=custom', '--file=/tmp/database.dump', 'pm']);
      await original.stop();

      // Someone who holds only the database backup: a new store has keys of the same names.
      const stranger = await startNode();
      const other = await stranger.initialise();
      await stranger.unseal(other.shares);
      await stranger.provision(other.rootToken);
      await restoreDatabase('database_only');
      await expect(
        personKey('database_only', await connect(stranger, other.rootToken, 'stranger')),
      ).rejects.toMatchObject({ reason: 'UNWRAP_FAILED' });

      // The restore: the store first, unsealed with the original shares, then the database.
      const replacement = await startNode();
      const temporary = await replacement.initialise();
      await replacement.unseal(temporary.shares);
      await replacement.restoreSnapshot(snapshot, temporary.rootToken);
      await replacement.restart();
      await replacement.unseal(shares);
      const newRoot = await replacement.generateRoot(password, shares);
      await restoreDatabase('restored');
      const after = await connect(replacement, newRoot, 'replacement');
      await expect(personKey('restored', after)).resolves.toEqual(data);

      // The session key is replaced, so nobody is signed in by a restored copy.
      const restored = sessionKeys(after);
      await expect(restored.unwrap(sessionKey, 'session-key-1')).resolves.toBeDefined();
      await replacement.run(['/openbao/pm/provision.sh', 'reset-session-key'], newRoot);
      const fresh = sessionKeys(await connect(replacement, newRoot, 'after-reset'));
      await expect(fresh.unwrap(sessionKey, 'session-key-1')).rejects.toMatchObject({
        cause: { reason: 'UNWRAP_FAILED' },
      });
    },
  );
});
