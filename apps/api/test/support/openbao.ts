import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';

/** OpenBao, the freely licensed (MPL-2.0) fork of Vault: the key store of a client installation. */
export const OPENBAO_IMAGE =
  'openbao/openbao:2.7.4@sha256:6e7c059d654591ae0bc342e9d86d7f8e8c63ecc3353d1b7ea9087da302969908';
const PORT = 8200;
const ROOT_TOKEN = 'test-root';
/** Must exist before the server writes its certificates there. */
const TLS_DIR = '/tmp';
const policy = (name: string): Promise<string> =>
  readFile(
    fileURLToPath(new URL(`../../../../infra/key-store/policies/${name}.hcl`, import.meta.url)),
    'utf8',
  );

export interface OpenBaoFixture {
  readonly url: string;
  /** The certificate authority of the server's TLS certificate, as PEM and as a file. */
  readonly ca: string;
  readonly caFile: string;
  /** Token files, one per policy shipped in infra/key-store/policies. */
  readonly sessionTokenFile: string;
  readonly dataTokenFile: string;
  /** Writes a token with the named policies to a new file. */
  tokenFile(name: string, policies: readonly string[], ttl?: string): Promise<string>;
  /** A call with the root token, for provisioning and faults. */
  admin(method: string, path: string, body?: object): Promise<unknown>;
  stop(): Promise<void>;
}

export async function startOpenBao(): Promise<OpenBaoFixture> {
  const container: StartedTestContainer = await new GenericContainer(OPENBAO_IMAGE)
    .withCommand([
      'server',
      '-dev',
      '-dev-tls',
      `-dev-tls-cert-dir=${TLS_DIR}`,
      `-dev-root-token-id=${ROOT_TOKEN}`,
      `-dev-listen-address=0.0.0.0:${String(PORT)}`,
    ])
    .withExposedPorts(PORT)
    .withWaitStrategy(Wait.forLogMessage(/Root Token:/))
    .start();
  const url = `https://localhost:${String(container.getMappedPort(PORT))}`;
  const ca = (await container.exec(['sh', '-c', `cat ${TLS_DIR}/*ca*.pem`])).output;
  const directory = await mkdtemp(join(tmpdir(), 'openbao-'));
  const caFile = join(directory, 'ca.pem');
  await writeFile(caFile, ca);

  const admin = (method: string, path: string, body?: object): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const call = request(
        new URL(`/v1/${path}`, url),
        { method, ca, headers: { 'x-vault-token': ROOT_TOKEN } },
        (response) => {
          let text = '';
          response.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')));
          response.on('end', () => {
            if ((response.statusCode ?? 0) >= 300) {
              reject(new Error(`${method} ${path}: ${String(response.statusCode)} ${text}`));
              return;
            }
            resolve(text === '' ? null : JSON.parse(text));
          });
        },
      );
      call.on('error', reject);
      call.end(body === undefined ? undefined : JSON.stringify(body));
    });

  const tokenFile = async (
    name: string,
    policies: readonly string[],
    ttl = '768h',
  ): Promise<string> => {
    const created = (await admin('POST', 'auth/token/create-orphan', {
      policies,
      period: ttl,
    })) as { auth: { client_token: string } };
    const file = join(directory, name);
    await writeFile(file, `${created.auth.client_token}\n`);
    return file;
  };

  // The same provisioning a client installation does.
  await admin('POST', 'sys/mounts/transit', { type: 'transit' });
  await admin('POST', 'sys/mounts/transit-signing', { type: 'transit' });
  await admin('POST', 'transit/config/keys', { disable_upsert: true });
  for (const key of ['pm-session-kek', 'pm-person-data-kek']) {
    await admin('POST', `transit/keys/${key}`, { type: 'aes256-gcm96', derived: true });
  }
  for (const name of ['pm-sessions', 'pm-person-data']) {
    await admin('PUT', `sys/policies/acl/${name}`, { policy: await policy(name) });
  }

  return {
    url,
    ca,
    caFile,
    admin,
    tokenFile,
    sessionTokenFile: await tokenFile('session-token', ['pm-sessions']),
    dataTokenFile: await tokenFile('data-token', ['pm-person-data']),
    stop: async () => {
      await container.stop();
      await rm(directory, { recursive: true, force: true });
    },
  };
}
