import { randomBytes } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { problemDetailsSchema } from '@pm/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureHttpApp, createFastifyAdapter } from '../src/bootstrap/configure-http-app.js';
import { AttendanceDeviceRepository } from '../src/modules/attendance-devices/attendance-device.repository.js';
import { AttendanceDeviceService } from '../src/modules/attendance-devices/attendance-device.service.js';
import {
  DEVICE_HEADERS,
  computeSignature,
  signingString,
} from '../src/modules/attendance-devices/ingest-signature.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { PolicyGuard } from '../src/platform/authz/policy.guard.js';
import { AesGcmSecretSealer, SECRET_SEALER } from '../src/platform/crypto/secret-sealer.js';
import { Database } from '../src/platform/database/database.js';
import { testConfig } from './support/attachments-fixtures.js';
import { InMemoryAttendanceRepository } from './support/in-memory-attendance-repository.js';

const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PROJECT = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const LOCATION = 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1';
const BATCH = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ENROLLER = {
  tenantId: TENANT,
  userId: 'e0e0e0e0-e0e0-4e0e-8e0e-e0e0e0e0e0e0',
  orgId: 'b0b0b0b0-b0b0-4b0b-8b0b-b0b0b0b0b0b0',
};
const APPROVER = { ...ENROLLER, userId: 'a0a0a0a0-a0a0-4a0a-8a0a-a0a0a0a0a0a0' };

let app: NestFastifyApplication | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

/** The real HTTP stack with an in-memory device registry: checks the raw body reaches the signature check. */
async function start() {
  const config = testConfig();
  const repository = new InMemoryAttendanceRepository();
  repository.projects.add(PROJECT);
  repository.locations.add(LOCATION);
  repository.organisations.add(ENROLLER.orgId);
  const sealer = new AesGcmSecretSealer(new Map([['v1', randomBytes(32)]]), 'v1');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(config)] })
    .overrideProvider(Database)
    .useValue(repository.database())
    .overrideProvider(AttendanceDeviceRepository)
    .useValue(repository)
    .overrideProvider(SECRET_SEALER)
    .useValue(sealer)
    .overrideProvider(AuditWriter)
    .useValue({ record: () => Promise.resolve({ seq: 1, hash: 'h' }) })
    .overrideProvider(PolicyGuard)
    .useValue({ canActivate: () => true })
    .compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(config));
  await configureHttpApp(app, config);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  const devices = app.get(AttendanceDeviceService);
  const enrolled = await devices.enrol(ENROLLER, PROJECT, {
    clientId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    name: 'Gate 1',
    kind: 'turnstile',
    locationId: LOCATION,
    mode: 'unattended',
    credentialClass: 'vendor_hmac',
  });
  await devices.approve(APPROVER, PROJECT, enrolled.device.id, 1);
  return {
    app,
    repository,
    keyId: enrolled.credential?.keyId ?? '',
    secret: Buffer.from(enrolled.credential?.secret ?? '', 'base64url'),
  };
}

function signedRequest(keyId: string, secret: Buffer, payload: string) {
  const timestamp = Math.floor(Date.now() / 1_000);
  const nonce = randomBytes(18).toString('base64url');
  // The MAC covers the canonical form of the message, so it does not depend on the formatting.
  const signature = computeSignature(
    secret,
    signingString({ keyId, timestamp, nonce, body: JSON.parse(payload) }),
  ).toString('base64url');
  return {
    'content-type': 'application/json',
    [DEVICE_HEADERS.keyId]: keyId,
    [DEVICE_HEADERS.timestamp]: String(timestamp),
    [DEVICE_HEADERS.nonce]: nonce,
    [DEVICE_HEADERS.signature]: signature,
  };
}

const NOW = new Date().toISOString();
const deviceIdOf = (keyId: string): string => keyId.split('.')[3] ?? '';
// Deliberately odd spacing and key order: the digest covers these exact bytes.
const PAYLOAD = `{ "events":[{"verificationMethod":"card","direction":"in","workerRef":"W-1","deviceTime":"${NOW}","deviceSeq":1}],
  "sentAtDeviceTime":"${NOW}","batchId":"${BATCH}" }`;

describe('POST /api/v1/attendance-ingest', () => {
  it('accepts a batch whatever its formatting, because the MAC covers the canonical form', async () => {
    const { app: running, keyId, secret, repository } = await start();

    const response = await running.inject({
      method: 'POST',
      url: '/api/v1/attendance-ingest',
      headers: signedRequest(keyId, secret, PAYLOAD),
      payload: PAYLOAD,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      results: [{ deviceSeq: 1, status: 'accepted', flags: [] }],
    });
    expect(repository.ingest.size).toBe(1);
  });

  it('takes a signed heartbeat, whose bytes reach the signature check as sent', async () => {
    const { app: running, keyId, secret } = await start();
    const payload = `{ "sentAtDeviceTime":"${NOW}",  "pendingEvents":0 }`;

    const response = await running.inject({
      method: 'POST',
      url: '/api/v1/attendance-heartbeat',
      headers: signedRequest(keyId, secret, payload),
      payload,
    });

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ upToDate: true });
  });

  it('answers a generic 401 problem when the body was changed after signing', async () => {
    const { app: running, keyId, secret, repository } = await start();
    const headers = signedRequest(keyId, secret, PAYLOAD);

    const response = await running.inject({
      method: 'POST',
      url: '/api/v1/attendance-ingest',
      headers,
      payload: PAYLOAD.replace('W-1', 'W-2'),
    });

    expect(response.statusCode).toBe(401);
    expect(problemDetailsSchema.parse(response.json())).toMatchObject({ code: 'UNAUTHORIZED' });
    expect(repository.ingest.size).toBe(0);
  });

  it('answers a generic 401 without any device headers, and needs no user session', async () => {
    const { app: running } = await start();

    const response = await running.inject({
      method: 'POST',
      url: '/api/v1/attendance-ingest',
      headers: { 'content-type': 'application/json' },
      payload: PAYLOAD,
    });

    expect(response.statusCode).toBe(401);
  });

  it('takes a revoked device only on the quarantine route', async () => {
    const { app: running, keyId, secret } = await start();
    await running
      .get(AttendanceDeviceService)
      .revoke(APPROVER, PROJECT, deviceIdOf(keyId), 2, 'decommissioned');
    const headers = signedRequest(keyId, secret, PAYLOAD);

    const normal = await running.inject({
      method: 'POST',
      url: '/api/v1/attendance-ingest',
      headers,
      payload: PAYLOAD,
    });
    const quarantine = await running.inject({
      method: 'POST',
      url: '/api/v1/attendance-quarantine-ingest',
      headers: signedRequest(keyId, secret, PAYLOAD),
      payload: PAYLOAD,
    });

    expect(normal.statusCode).toBe(403);
    expect(problemDetailsSchema.parse(normal.json())).toMatchObject({ code: 'DEVICE_REVOKED' });
    expect(quarantine.statusCode).toBe(200);
  });

  it.each([
    ['malformed JSON', '{"batchId":'],
    ['a repeated member name', PAYLOAD.replace('"workerRef"', '"direction":"out","workerRef"')],
    ['a deviceSeq beyond 2^53', PAYLOAD.replace('"deviceSeq":1', '"deviceSeq":9007199254740993')],
  ])('answers the generic 401, never a 400, for %s, and applies nothing', async (_label, raw) => {
    const { app: running, keyId, secret, repository } = await start();
    // A sender that signs the message it believes it sent (here: the naively parsed one).
    const believed = ((): unknown => {
      try {
        return JSON.parse(raw);
      } catch {
        return {};
      }
    })();
    const timestamp = Math.floor(Date.now() / 1_000);
    const nonce = randomBytes(18).toString('base64url');
    const headers = {
      'content-type': 'application/json',
      [DEVICE_HEADERS.keyId]: keyId,
      [DEVICE_HEADERS.timestamp]: String(timestamp),
      [DEVICE_HEADERS.nonce]: nonce,
      [DEVICE_HEADERS.signature]: computeSignature(
        secret,
        signingString({ keyId, timestamp, nonce, body: believed }),
      ).toString('base64url'),
    };

    const response = await running.inject({
      method: 'POST',
      url: '/api/v1/attendance-ingest',
      headers,
      payload: raw,
    });

    expect(response.statusCode).toBe(401);
    expect(repository.ingest.size).toBe(0);
  });

  it('keeps raw bodies to the two device routes: another route still refuses an octet-stream body', async () => {
    const { app: running } = await start();

    const response = await running.inject({
      method: 'POST',
      url: '/api/v1/attachments',
      headers: { 'content-type': 'application/octet-stream' },
      payload: '{}',
    });

    expect(response.statusCode).toBe(415);
  });
});

describe('device ingest over HTTP: limits, refusals and replay', () => {
  const INGEST = '/api/v1/attendance-ingest';

  const largestBatch = (count: number, indent?: number): string =>
    JSON.stringify(
      {
        batchId: BATCH,
        sentAtDeviceTime: NOW,
        events: Array.from({ length: count }, (_unused, index) => ({
          deviceSeq: Number.MAX_SAFE_INTEGER - index,
          workerRef: 'W'.repeat(64),
          deviceTime: NOW,
          direction: 'out',
          verificationMethod: 'device_verified',
          listState: 'fresh',
        })),
      },
      null,
      indent,
    );

  it.each(['/api/v1/attendance-ingest', '/api/v1/attendance-quarantine-ingest'])(
    'answers 413 above the device body limit on %s',
    async (url) => {
      const { app: running, keyId, secret } = await start();
      const payload = `${PAYLOAD}${' '.repeat(262_145 - PAYLOAD.length)}`;

      const response = await running.inject({
        method: 'POST',
        url,
        headers: signedRequest(keyId, secret, payload),
        payload,
      });

      expect(response.statusCode).toBe(413);
      expect(problemDetailsSchema.parse(response.json())).toMatchObject({
        code: 'PAYLOAD_TOO_LARGE',
      });
    },
  );

  it('keeps the ordinary body limit on other routes', async () => {
    const { app: running } = await start();

    const response = await running.inject({
      method: 'POST',
      url: '/api/v1/attachments',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ filler: 'x'.repeat(300_000) }),
    });

    expect(response.statusCode).not.toBe(413);
  });

  it('lets the largest legal batch, pretty-printed, reach the handler', async () => {
    const { app: running, keyId, secret } = await start();
    const payload = largestBatch(500, 2);

    const response = await running.inject({
      method: 'POST',
      url: INGEST,
      headers: signedRequest(keyId, secret, payload),
      payload,
    });

    // 400, not 413: the configured batch size (100 by default) refuses it after authentication.
    expect(response.statusCode).toBe(400);
  });

  it('answers one identical 401 for an unknown device and for a bad signature', async () => {
    const { app: running, keyId, secret } = await start();
    const good = signedRequest(keyId, secret, PAYLOAD);
    const unknown = `${keyId.slice(0, keyId.lastIndexOf('.'))}.dddddddd-dddd-4ddd-8ddd-dddddddddddd`;
    const bodies: unknown[] = [];

    for (const headers of [
      { ...good, [DEVICE_HEADERS.keyId]: unknown },
      { ...good, [DEVICE_HEADERS.signature]: 'A'.repeat(43) },
    ]) {
      const response = await running.inject({
        method: 'POST',
        url: INGEST,
        headers,
        payload: PAYLOAD,
      });
      expect(response.statusCode).toBe(401);
      const { requestId: _requestId, ...rest } = problemDetailsSchema.parse(response.json());
      bodies.push(rest);
    }

    expect(bodies[0]).toEqual(bodies[1]);
  });

  it('answers 429 with Retry-After once the device budget is spent', async () => {
    const { app: running, keyId, secret } = await start();
    let response;
    for (let index = 0; index <= 60; index += 1) {
      response = await running.inject({
        method: 'POST',
        url: INGEST,
        headers: signedRequest(keyId, secret, PAYLOAD),
        payload: PAYLOAD,
      });
    }

    expect(response?.statusCode).toBe(429);
    expect(Number(response?.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('answers a replayed request with the idempotent 200', async () => {
    const { app: running, keyId, secret, repository } = await start();
    const headers = signedRequest(keyId, secret, PAYLOAD);
    const post = () => running.inject({ method: 'POST', url: INGEST, headers, payload: PAYLOAD });
    await post();

    const again = await post();

    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({ results: [{ deviceSeq: 1, status: 'duplicate' }] });
    expect(repository.ingest.size).toBe(1);
  });
});
