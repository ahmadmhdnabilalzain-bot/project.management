import { setTimeout as sleep } from 'node:timers/promises';
import { loadConfigFromProcess } from '../../../config/load-config.js';
import type { AppConfig } from '../../../config/index.js';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { AesGcmSecretSealer } from '../../../platform/crypto/secret-sealer.js';
import { createPool } from '../../../platform/database/create-pool.js';
import { Database } from '../../../platform/database/database.js';
import { assertRestrictedRuntimeRole } from '../../../platform/database/runtime-role.js';
import { systemClock } from '../../../platform/events/clock.js';
import { reportStartupFailure } from '../../../platform/logging/startup-failure.js';
import { createProcessLogger } from '../../../processes/process-runtime.js';
import { DrizzleAttendanceDeviceRepository } from '../../attendance-devices/attendance-device.repository.js';
import { AttendanceDeviceService } from '../../attendance-devices/attendance-device.service.js';
import { simulatorSealingKey } from '../allowed.js';
import type { IngestTransport } from '../device-client.js';
import { provisionDemoAttendance } from '../provision.js';
import { lastFullLoop, runForever, runLoop, type SimulatorDependencies } from '../simulator.js';
import { dubaiDateOf } from '../../../platform/calendar/civil-date.js';

const NAME = 'attendance-simulator';
const DEFAULT_API_URL = 'http://127.0.0.1:3000';
const REQUEST_TIMEOUT_MS = 30_000;
const POOL_SIZE = 2;

const httpTransport =
  (apiUrl: string): IngestTransport =>
  async ({ path, headers, body }) => {
    const response = await fetch(new URL(path, apiUrl), {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    return { status: response.status, body: await response.text() };
  };

/**
 * The demo's gates (design 06 section 13). It runs with the API's own settings and login, and only
 * under `DEPLOYMENT_PROFILE=demo`. `--once` sends the last whole loop and exits; without it, loop
 * follows loop until the process is stopped. `SIMULATOR_API_URL` says where the API listens.
 */
async function run(): Promise<number> {
  let config: AppConfig;
  try {
    config = loadConfigFromProcess();
  } catch (error) {
    reportStartupFailure(NAME, error);
    return 1;
  }
  const logger = createProcessLogger(config, NAME);
  const sealingKey = simulatorSealingKey(config);
  if (sealingKey === null) {
    logger.fatal(
      { code: 'SIMULATOR_NOT_ALLOWED', profile: config.deploymentProfile },
      'the simulator runs only under DEPLOYMENT_PROFILE=demo, with the device sealing key set',
    );
    return 1;
  }
  const pool = createPool({ ...config.database, poolMax: POOL_SIZE }, (error) => {
    logger.error({ err: error }, 'Idle database client error');
  });
  const database = new Database(pool, config.database.statementTimeoutMs);
  try {
    await assertRestrictedRuntimeRole(pool, 'app');
    const repository = new DrizzleAttendanceDeviceRepository();
    const sealer = new AesGcmSecretSealer(
      new Map([[sealingKey.id, Buffer.from(sealingKey.material, 'base64')]]),
      sealingKey.id,
    );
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
      dubaiDateOf(systemClock.now()),
    );
    const simulator: SimulatorDependencies = {
      provisioned,
      transport: httpTransport(process.env['SIMULATOR_API_URL'] ?? DEFAULT_API_URL),
      clock: systemClock,
      sleep: (ms) => sleep(ms),
      logger,
    };
    if (process.argv.includes('--once')) {
      const failed = await runLoop(simulator, lastFullLoop(systemClock.now()));
      return failed === 0 ? 0 : 1;
    }
    return await runForever(simulator);
  } finally {
    await database.onApplicationShutdown();
  }
}

run().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    reportStartupFailure(NAME, error);
    process.exitCode = 1;
  },
);
