import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import { pino } from 'pino';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertSingleTenantInstallation } from '../src/platform/installation/installation-guard.js';
import { DEMO_IDS } from '../src/modules/attendance-simulator/demo-ids.js';
import { DrizzleAttendanceDeviceRepository } from '../src/modules/attendance-devices/attendance-device.repository.js';
import { AttendanceDeviceService } from '../src/modules/attendance-devices/attendance-device.service.js';
import { provisionDemoAttendance } from '../src/modules/attendance-simulator/provision.js';
import { lastFullLoop, runLoop } from '../src/modules/attendance-simulator/simulator.js';
import type { SimulatorDependencies } from '../src/modules/attendance-simulator/simulator.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { AesGcmSecretSealer, SECRET_SEALER } from '../src/platform/crypto/secret-sealer.js';
import { systemClock } from '../src/platform/events/clock.js';
import {
  closeAuthApps,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';

/** The demo's scripted day (design 06 section 13, AM-15) through the real ingest route. */
let fixture: MigratedPostgres;
let app: StartedAuthApp;
let simulator: SimulatorDependencies;

const sealer = new AesGcmSecretSealer(new Map([['k1', randomBytes(32)]]), 'k1');
const NOW = new Date();

/** The seed is a psql script: its meta commands and variables, resolved as psql would. */
const demoSeed = (): string =>
  readFileSync(new URL('../../../infra/render/demo/seed.sql', import.meta.url), 'utf8')
    .replace(/^\\if [\s\S]*?^\\endif$/gm, '')
    .replace(/^\\set .*$/gm, '')
    .replace(/\\g \/dev\/null/g, ';')
    .replaceAll(":'issuer'", "'https://auth.example.test/realms/pm-demo'")
    .replaceAll(":'day0'", `'${NOW.toISOString().slice(0, 10)}'`);

const count = async (sql: string): Promise<Record<string, unknown>[]> =>
  (await fixture.adminPool.query<Record<string, unknown>>(sql)).rows;

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  await fixture.adminPool.query(demoSeed());
  const database = fixture.createAppDatabase(4);
  app = await startAuthApp({}, undefined, database, [], (builder) => {
    builder.overrideProvider(SECRET_SEALER).useValue(sealer);
  });
  const repository = new DrizzleAttendanceDeviceRepository();
  const logger = pino({ level: 'silent' });
  const provisioned = await provisionDemoAttendance(
    {
      database,
      repository,
      sealer,
      logger,
      devices: new AttendanceDeviceService(
        database,
        repository,
        new AuditWriter(),
        sealer,
        systemClock,
        logger,
      ),
    },
    '2020-01-01',
  );
  simulator = {
    provisioned,
    clock: systemClock,
    sleep: () => Promise.reject(new Error('a finished loop has nothing to wait for')),
    logger,
    transport: async ({ path, headers, body }) => {
      const response = await app.app.inject({
        method: 'POST',
        url: path,
        headers,
        payload: body,
      });
      return { status: response.statusCode, body: response.body };
    },
  };
}, 180_000);

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('the demo’s simulated gates', () => {
  it('puts forty workers and two simulated, approved gates in place', async () => {
    expect(await count('select count(*)::int as n from worker where is_synthetic')).toEqual([
      { n: 40 },
    ]);
    expect(
      await count(
        'select name, status, is_simulated, enrolled_by <> approved_by as two from attendance_devices order by name',
      ),
    ).toEqual([
      { name: 'Main gate turnstile', status: 'active', is_simulated: true, two: true },
      { name: 'Service gate kiosk', status: 'active', is_simulated: true, two: true },
    ]);
  });

  it('runs the scripted loop: every punch stored once, the kiosk held for review', async () => {
    const loop = lastFullLoop(NOW);
    await runLoop(simulator, loop);

    const [events] = await count(
      `select count(*)::int as all,
              count(*) filter (where unverified_reason = 'CLOCK_SKEW')::int as skewed,
              count(distinct worker_id)::int as people
         from attendance_event`,
    );
    expect(events).toEqual({ all: 102, skewed: 14, people: 30 });
    expect(
      await count(
        `select distinct e.assurance from attendance_event e
           join attendance_devices d on d.id = e.device_id where d.kind = 'kiosk'`,
      ),
    ).toEqual([{ assurance: 'unattended_qr' }]);
  });

  it('sends the same loop again and stores nothing twice', async () => {
    const before = await count('select count(*)::int as n from attendance_event');

    await runLoop(simulator, lastFullLoop(NOW));

    expect(await count('select count(*)::int as n from attendance_event')).toEqual(before);
  });

  it('makes a production process refuse this database, without showing it a device', async () => {
    const app = fixture.createAppDatabase(1);
    const [answer] = await app.withTenant(
      DEMO_IDS.tenantId,
      async (tx) =>
        (await tx.execute<{ demo: boolean }>(sql`select installation_has_demo_gates() as demo`))
          .rows,
    );

    expect(answer).toEqual({ demo: true });
    expect(
      await count(
        `select has_column_privilege('pm_installation_definer', 'attendance_devices', 'name', 'select') as reads_names`,
      ),
    ).toEqual([{ reads_names: false }]);
  });

  it('guards for the demo’s role, and for simulated gates only', async () => {
    const client = await fixture.adminPool.connect();
    const guard = () => assertSingleTenantInstallation(client as unknown as pg.Pool);
    try {
      await client.query('begin');
      await client.query('update installation set multiple_tenants_allowed = false');
      await client.query('update attendance_devices set is_simulated = false');
      await expect(guard()).resolves.toBeUndefined();

      await client.query('create role pm_attendance_demo');
      await expect(guard()).rejects.toMatchObject({ code: 'INSTALLATION_HOLDS_DEMO_DATA' });
    } finally {
      await client.query('rollback');
      client.release();
    }
  });

  it('enrols nothing new and adds nobody when it is started again', async () => {
    const database = fixture.createAppDatabase(2);
    const repository = new DrizzleAttendanceDeviceRepository();
    const logger = pino({ level: 'silent' });
    const devices = new AttendanceDeviceService(
      database,
      repository,
      new AuditWriter(),
      sealer,
      systemClock,
      logger,
    );

    const again = await provisionDemoAttendance(
      { database, repository, sealer, logger, devices },
      '2020-01-01',
    );

    expect(again.keys).toEqual(simulator.provisioned.keys);
    expect(await count('select count(*)::int as n from attendance_devices')).toEqual([{ n: 2 }]);
    expect(await count('select count(*)::int as n from worker')).toEqual([{ n: 40 }]);
  });

  it('goes on after a visitor revokes the kiosk: its scans are quarantined', async () => {
    const database = fixture.createAppDatabase(2);
    const repository = new DrizzleAttendanceDeviceRepository();
    const logger = pino({ level: 'silent' });
    const devices = new AttendanceDeviceService(
      database,
      repository,
      new AuditWriter(),
      sealer,
      systemClock,
      logger,
    );
    const [kiosk] = await count(
      `select id, row_version from attendance_devices where kind = 'kiosk'`,
    );
    await devices.revoke(
      {
        tenantId: DEMO_IDS.tenantId,
        userId: DEMO_IDS.approverUserId,
        orgId: DEMO_IDS.mainContractorOrgId,
      },
      DEMO_IDS.projectId,
      String(kiosk?.['id']),
      Number(kiosk?.['row_version']),
      'decommissioned',
    );
    // A restart after the revocation, then the loop before the one already sent.
    const provisioned = await provisionDemoAttendance(
      { database, repository, sealer, logger, devices },
      '2020-01-01',
    );

    const failed = await runLoop({ ...simulator, provisioned }, lastFullLoop(NOW) - 1);

    expect(failed).toBe(0);
    expect(
      await count(
        `select d.kind, i.quarantined, count(*)::int as n from attendance_ingest i
           join attendance_devices d on d.id = i.device_id group by 1, 2 order by 1, 2`,
      ),
    ).toEqual([
      { kind: 'kiosk', quarantined: false, n: 14 },
      { kind: 'kiosk', quarantined: true, n: 14 },
      { kind: 'turnstile', quarantined: false, n: 176 },
    ]);
  });
});
