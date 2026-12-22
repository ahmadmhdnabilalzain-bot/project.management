import { Module } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { SECRET_SEALER, type SecretSealer } from '../../platform/crypto/secret-sealer.js';
import { Database } from '../../platform/database/database.js';
import { systemClock } from '../../platform/events/clock.js';
import {
  AttendanceDeviceRepository,
  DrizzleAttendanceDeviceRepository,
} from './attendance-device.repository.js';
import { attendanceSecretSealer } from './attendance-secret-sealer.js';
import { DisabledIngestController } from './disabled-ingest.controller.js';
import { DisabledIngestService } from './disabled-ingest.service.js';
import { FixedWindowRateLimiter } from './replay-guards.js';

/** Limits per source address before any database work, and on failed signatures, a minute. */
const REQUESTS_PER_ADDRESS_PER_MINUTE = 600;
const FAILED_SIGNATURES_PER_MINUTE = 10;

/**
 * What attendance still does while it is switched off: tell a signed device to keep its events.
 * Not a `*.module.ts` file on purpose: the registry wires it through `whenOff`.
 */
@Module({
  controllers: [DisabledIngestController],
  providers: [
    attendanceSecretSealer,
    {
      provide: AttendanceDeviceRepository,
      useFactory: () => new DrizzleAttendanceDeviceRepository(),
    },
    {
      provide: DisabledIngestService,
      inject: [Database, AttendanceDeviceRepository, SECRET_SEALER, PinoLogger],
      useFactory: (
        database: Database,
        repository: AttendanceDeviceRepository,
        sealer: SecretSealer,
        logger: PinoLogger,
      ): DisabledIngestService => {
        logger.setContext(DisabledIngestService.name);
        return new DisabledIngestService(
          database,
          repository,
          sealer,
          {
            perAddress: new FixedWindowRateLimiter(systemClock, REQUESTS_PER_ADDRESS_PER_MINUTE),
            failedSignatures: new FixedWindowRateLimiter(systemClock, FAILED_SIGNATURES_PER_MINUTE),
          },
          logger,
        );
      },
    },
  ],
})
export class AttendanceDevicesOffModule {}
