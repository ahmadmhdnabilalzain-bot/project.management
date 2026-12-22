import { readFile } from 'node:fs/promises';
import { request } from 'node:https';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type OpenBaoFixture, startOpenBao } from './support/openbao.js';

/**
 * What each shipped policy is refused, asked of the real store. A wider policy, a longer operator
 * login or a store that creates keys on use must fail here.
 */

let bao: OpenBaoFixture;
const tokens = new Map<string, string>();
const OPERATOR_PASSWORD = 'operator-password-of-the-test';
const HOUR = 3600;

/** The status and body the store answers with. */
function call(
  token: string,
  method: string,
  path: string,
  body?: object,
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const sent = request(
      new URL(`/v1/${path}`, bao.url),
      { method, ca: bao.ca, headers: { 'x-vault-token': token } },
      (response) => {
        let text = '';
        response.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')));
        response.on('end', () => {
          resolve({ status: response.statusCode ?? 0, body: text });
        });
      },
    );
    sent.on('error', reject);
    sent.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

interface Login {
  auth: { client_token: string; lease_duration: number };
}

async function operatorLogin(): Promise<Login['auth']> {
  const answer = await call('', 'POST', 'auth/userpass/login/pm-operator', {
    password: OPERATOR_PASSWORD,
  });
  return (JSON.parse(answer.body) as Login).auth;
}

const tokenOf = (policy: string): string => {
  const token = tokens.get(policy);
  if (token === undefined) throw new Error(`no token for ${policy}`);
  return token;
};

beforeAll(async () => {
  bao = await startOpenBao();
  await bao.provision(`printf %s ${OPERATOR_PASSWORD} | /openbao/pm/provision.sh operator`);
  for (const policy of ['pm-sessions', 'pm-person-data', 'pm-backup']) {
    const file = await bao.tokenFile(`${policy}-token`, [policy]);
    tokens.set(policy, (await readFile(file, 'utf8')).trim());
  }
  tokens.set('pm-operator', (await operatorLogin()).client_token);
  // A signing key to try to damage.
  await call(tokenOf('pm-person-data'), 'POST', 'transit-signing/keys/probe', { type: 'ed25519' });
});
afterAll(async () => {
  await bao.stop();
});

const value = Buffer.alloc(32, 1).toString('base64');
const wrapped = { ciphertext: 'vault:v1:AAAA', context: value };
const plain = { plaintext: value, context: value };

type Refused = readonly [method: string, path: string, body?: object];

/** Nothing below may be done by any of the four tokens. */
const NOBODY: readonly Refused[] = [
  ['POST', 'sys/policies/acl/pm-sessions', { policy: 'path "*" { capabilities = ["read"] }' }],
  ['POST', 'sys/mounts/another', { type: 'transit' }],
  ['POST', 'auth/userpass/users/another', { password: 'x', token_policies: 'pm-backup' }],
  ['GET', 'transit/export/encryption-key/pm-person-data-kek'],
  ['POST', 'transit/keys/pm-person-data-kek/rotate'],
  ['POST', 'transit/keys/pm-session-kek/rotate'],
  ['POST', 'transit/keys/pm-person-data-kek/config', { deletion_allowed: true }],
  ['DELETE', 'transit/keys/pm-person-data-kek'],
  ['DELETE', 'transit/keys/pm-session-kek'],
  ['DELETE', 'transit-signing/keys/probe'],
  ['POST', 'transit-signing/keys/probe/rotate'],
  ['POST', 'transit-signing/keys/probe/config', { deletion_allowed: true }],
  ['GET', 'transit-signing/export/signing-key/probe'],
];

const personData: readonly Refused[] = [
  ['POST', 'transit/encrypt/pm-person-data-kek', plain],
  ['POST', 'transit/decrypt/pm-person-data-kek', wrapped],
  ['POST', 'transit/rewrap/pm-person-data-kek', wrapped],
];
const signingReads: Refused = ['GET', 'transit-signing/keys/probe'];
const sessions: readonly Refused[] = [
  ['POST', 'transit/encrypt/pm-session-kek', plain],
  ['POST', 'transit/decrypt/pm-session-kek', wrapped],
];
const signing: readonly Refused[] = [
  ['POST', 'transit-signing/sign/probe', { input: value }],
  ['GET', 'transit-signing/keys/probe'],
];
const everyKey: readonly Refused[] = [
  ...personData,
  ...sessions,
  ...signing,
  ['GET', 'transit/keys/pm-person-data-kek'],
  ['GET', 'transit/keys/pm-session-kek'],
];
const rootGeneration: Refused = ['GET', 'sys/generate-root-token/attempt'];
const snapshot: Refused = ['GET', 'sys/storage/raft/snapshot'];

describe.each<[string, readonly Refused[]]>([
  ['pm-sessions', [...personData, ...signing, rootGeneration, snapshot]],
  ['pm-person-data', [...sessions, signingReads, rootGeneration, snapshot]],
  ['pm-backup', [...everyKey, rootGeneration]],
  ['pm-operator', [...everyKey, snapshot]],
])('the %s token', (policy, own) => {
  const refused = [...NOBODY, ...own].map(([method, path, body]) => ({ method, path, body }));
  it.each(refused)('is refused $method $path', async ({ method, path, body }) => {
    await expect(call(tokenOf(policy), method, path, body)).resolves.toMatchObject({
      status: 403,
    });
  });
});

describe('signing keys are Ed25519 only', () => {
  it.each<[string, object]>([
    ['no type, which would make an encryption key', {}],
    ['another type', { type: 'aes256-gcm96' }],
  ])('refuses a key with %s', async (_, body) => {
    const answer = await call(
      tokenOf('pm-person-data'),
      'POST',
      'transit-signing/keys/other',
      body,
    );
    expect(answer.status).toBe(403);
  });

  it('lets the API create one, get it again and use it', async () => {
    const token = tokenOf('pm-person-data');
    const again = await call(token, 'POST', 'transit-signing/keys/probe', { type: 'ed25519' });
    expect(again.status).toBe(200);
    expect(again.body).toContain('public_key');
    await expect(
      call(token, 'POST', 'transit-signing/sign/probe', { input: value }),
    ).resolves.toMatchObject({ status: 200 });
  });
});

describe('the store as provisioned', () => {
  it('never creates a key because somebody used it, not even for an administrator', async () => {
    await expect(bao.admin('POST', 'transit/encrypt/absent', plain)).rejects.toThrow();
    await expect(bao.admin('GET', 'transit/keys/absent')).rejects.toThrow('404');
  });

  it('gives the operator a login of one hour at most', async () => {
    expect((await operatorLogin()).lease_duration).toBeLessThanOrEqual(HOUR);
    await expect(bao.admin('GET', 'auth/userpass/users/pm-operator')).resolves.toMatchObject({
      data: { token_ttl: HOUR, token_max_ttl: HOUR },
    });
  });

  it('lets the operator start an administrator token and the backup job take a snapshot', async () => {
    await expect(call(tokenOf('pm-operator'), ...rootGeneration)).resolves.toMatchObject({
      status: 200,
    });
    const answer = await call(tokenOf('pm-backup'), 'POST', 'sys/capabilities-self', {
      paths: [snapshot[1]],
    });
    expect(answer.body).toContain('["read"]');
  });

  it('replaces the session key, also when an earlier run stopped half-way', async () => {
    await bao.admin('POST', 'transit/keys/pm-session-kek/config', { deletion_allowed: true });
    await bao.admin('DELETE', 'transit/keys/pm-session-kek');
    await bao.provision('/openbao/pm/provision.sh reset-session-key');
    await bao.provision('/openbao/pm/provision.sh reset-session-key');
    await expect(bao.admin('GET', 'transit/keys/pm-session-kek')).resolves.toBeTruthy();
  });
});
