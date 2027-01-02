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
  computeSignature,
  DEVICE_HEADERS,
  signingString,
} from '../src/modules/attendance-devices/ingest-signature.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { SECRET_SEALER, AesGcmSecretSealer } from '../src/platform/crypto/secret-sealer.js';
import { Database } from '../src/platform/database/database.js';
import { testConfig } from './support/attachments-fixtures.js';
import { InMemoryAttendanceRepository } from './support/in-memory-attendance-repository.js';

/** The booted application with attendance on and off, over one in-memory device registry. */
const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PROJECT = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const LOCATION = 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1';
const ENROLLER = {
  tenantId: TENANT,
  userId: 'e0e0e0e0-e0e0-4e0e-8e0e-e0e0e0e0e0e0',
  orgId: 'b0b0b0b0-b0b0-4b0b-8b0b-b0b0b0b0b0b0',
};
const DEVICE = `/api/v1/projects/${PROJECT}/attendance-devices`;
const ONE = `${DEVICE}/d1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1`;
const DEVICE_ROUTES = [
  ['POST', DEVICE],
  ['GET', DEVICE],
  ['GET', ONE],
  ['POST', `${ONE}/approve`],
  ['POST', `${ONE}/suspend`],
  ['POST', `${ONE}/revoke`],
] as const;
const INGEST_ROUTES = ['/api/v1/attendance-ingest', '/api/v1/attendance-quarantine-ingest'];

const repository = new InMemoryAttendanceRepository();
repository.projects.add(PROJECT);
repository.locations.add(LOCATION);
repository.organisations.add(ENROLLER.orgId);
const sealer = new AesGcmSecretSealer(new Map([['v1', randomBytes(32)]]), 'v1');

const apps: NestFastifyApplication[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

async function start(disabled: string, principal = false): Promise<NestFastifyApplication> {
  const config = testConfig({ MODULES_DISABLED: disabled, MODULES_ENABLED: 'regulations' });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(config)] })
    .overrideProvider(Database)
    .useValue(repository.database())
    .overrideProvider(AttendanceDeviceRepository)
    .useValue(repository)
    .overrideProvider(SECRET_SEALER)
    .useValue(sealer)
    .overrideProvider(AuditWriter)
    .useValue({ record: () => Promise.resolve({ seq: 1, hash: 'h' }) })
    .compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(config));
  apps.push(app);
  await configureHttpApp(app, config);
  if (principal) {
    app
      .getHttpAdapter()
      .getInstance()
      .addHook('onRequest', (request, _reply, done) => {
        Object.assign(request, { principal: { ...ENROLLER, roles: [] } });
        done();
      });
  }
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

/** Enrols and approves a device while attendance is on, then switches the module off. */
async function enrolledThenOff() {
  const on = await start('');
  const devices = on.get(AttendanceDeviceService);
  const { device, credential } = await devices.enrol(ENROLLER, PROJECT, {
    clientId: crypto.randomUUID(),
    name: 'Gate 1',
    kind: 'turnstile',
    locationId: LOCATION,
    mode: 'unattended',
    credentialClass: 'vendor_hmac',
  });
  await devices.approve(
    { ...ENROLLER, userId: 'a0a0a0a0-a0a0-4a0a-8a0a-a0a0a0a0a0a0' },
    PROJECT,
    device.id,
    1,
  );
  return {
    off: await start('attendance,payroll'),
    keyId: credential?.keyId ?? '',
    secret: Buffer.from(credential?.secret ?? '', 'base64url'),
  };
}

const BODY = JSON.stringify({ events: [] });

function signedHeaders(keyId: string, secret: Buffer) {
  const timestamp = Math.floor(Date.now() / 1_000);
  const nonce = randomBytes(18).toString('base64url');
  const signature = computeSignature(
    secret,
    signingString({ keyId, timestamp, nonce, body: JSON.parse(BODY) }),
  ).toString('base64url');
  return {
    'content-type': 'application/json',
    [DEVICE_HEADERS.keyId]: keyId,
    [DEVICE_HEADERS.timestamp]: String(timestamp),
    [DEVICE_HEADERS.nonce]: nonce,
    [DEVICE_HEADERS.signature]: signature,
  };
}

const codeOf = (payload: unknown): string => problemDetailsSchema.parse(payload).code;

describe('a switched-off module over HTTP', () => {
  it.each([false, true])(
    'answers 404 MODULE_DISABLED on every route, signed in: %s',
    async (signedIn) => {
      const app = await start('attendance,payroll', signedIn);

      for (const [method, url] of DEVICE_ROUTES) {
        const response = await app.inject({ method, url });
        expect(response.statusCode, `${method} ${url}`).toBe(404);
        expect(codeOf(response.json()), `${method} ${url}`).toBe('MODULE_DISABLED');
      }
    },
  );

  it('does not build the module: no services, so no timers', async () => {
    const app = await start('attendance,payroll');

    expect(() => app.get(AttendanceDeviceService)).toThrow();
  });

  it('leaves the other routes alone and lists what is off', async () => {
    const app = await start('attendance,payroll');

    const health = await app.inject({ method: 'GET', url: '/api/health' });
    const listed = await app.inject({ method: 'GET', url: '/api/modules' });

    expect(health.statusCode).toBe(200);
    expect(listed.json()).toEqual({ disabled: ['attendance', 'payroll'] });
    expect(listed.headers['cache-control']).toBe('public, max-age=60');
  });

  it('serves the routes again when the module is on', async () => {
    const app = await start('');

    const response = await app.inject({ method: 'GET', url: DEVICE });
    const listed = await app.inject({ method: 'GET', url: '/api/modules' });

    expect(response.statusCode).toBe(401);
    expect(listed.json()).toEqual({ disabled: [] });
  });

  it('tells a signed device to keep its events and retry in an hour', async () => {
    const { off, keyId, secret } = await enrolledThenOff();

    for (const url of INGEST_ROUTES) {
      const response = await off.inject({
        method: 'POST',
        url,
        headers: signedHeaders(keyId, secret),
        payload: BODY,
      });
      expect(response.statusCode, url).toBe(503);
      expect(codeOf(response.json()), url).toBe('MODULE_DISABLED');
      expect(response.headers['retry-after'], url).toBe('3600');
    }
  });

  it('answers an unsigned or wrongly signed device like any other caller', async () => {
    const { off, keyId } = await enrolledThenOff();
    const forged = signedHeaders(keyId, randomBytes(32));

    for (const headers of [{ 'content-type': 'application/json' }, forged]) {
      const response = await off.inject({
        method: 'POST',
        url: INGEST_ROUTES[0] ?? '',
        headers,
        payload: BODY,
      });
      expect(response.statusCode).toBe(404);
      expect(codeOf(response.json())).toBe('MODULE_DISABLED');
      expect(response.headers['retry-after']).toBeUndefined();
    }
  });
});
