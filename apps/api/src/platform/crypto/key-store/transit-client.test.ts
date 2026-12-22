import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TransitClient } from './transit-client.js';

/** A stand-in store for the faults a real one cannot be made to show. */
let server: Server;
let directory: string;
let tokenFile: string;
let tokens: string[];
let reply: { status: number; body: string };

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'transit-client-'));
  tokenFile = join(directory, 'token');
  server = createServer((request, response) => {
    tokens.push(String(request.headers['x-vault-token']));
    response.writeHead(reply.status).end(reply.body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
});
afterAll(async () => {
  server.close();
  await rm(directory, { recursive: true, force: true });
});
beforeEach(async () => {
  tokens = [];
  reply = keyReply(true);
  await writeFile(tokenFile, 'token-one\n');
});

const keyReply = (derived: boolean) => ({
  status: 200,
  body: JSON.stringify({ data: { derived, latest_version: 1, keys: {} } }),
});

const client = (): TransitClient =>
  new TransitClient({
    url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`,
    mount: 'transit',
    keyName: 'master',
    tokenFile,
    ca: null,
    timeoutMs: 1000,
  });

describe('TransitClient', () => {
  it('reads the token file for each request, so a replaced token applies at once', async () => {
    const subject = client();
    await subject.checkMasterKey();
    await writeFile(tokenFile, 'token-two\n');
    await subject.checkMasterKey();

    expect(tokens).toEqual(['token-one', 'token-two']);
  });

  it('forgets that a key was derived once a check says otherwise', async () => {
    const subject = client();
    await subject.checkMasterKey();
    reply = keyReply(false);
    await expect(subject.checkMasterKey()).rejects.toMatchObject({
      reason: 'KEY_STORE_BAD_RESPONSE',
    });

    tokens = [];
    await expect(subject.encrypt(Buffer.from('x'), 'owner')).rejects.toThrow('derived');
    expect(tokens).toHaveLength(1);
  });

  it('asks a sealed store once', async () => {
    reply = { status: 503, body: JSON.stringify({ errors: ['Vault is sealed'] }) };

    await expect(client().checkMasterKey()).rejects.toMatchObject({ reason: 'KEY_STORE_SEALED' });
    expect(tokens).toHaveLength(1);
  });

  it('asks twice after another server error', async () => {
    reply = { status: 500, body: '' };

    await expect(client().checkMasterKey()).rejects.toMatchObject({
      reason: 'KEY_STORE_UNREACHABLE',
    });
    expect(tokens).toHaveLength(2);
  });

  it('cuts off an answer larger than the limit', async () => {
    const body = keyReply(true).body;
    reply = { status: 200, body: body + ' '.repeat(64 * 1024) };

    await expect(client().checkMasterKey()).rejects.toMatchObject({
      reason: 'KEY_STORE_UNREACHABLE',
    });
  });
});
