import { Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Inject } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { type AppConfig, APP_CONFIG } from '../../config/index.js';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import {
  AesGcmSecretSealer,
  SECRET_SEALER,
  type SecretSealer,
  UnconfiguredSecretSealer,
} from '../../platform/crypto/secret-sealer.js';
import { Database } from '../../platform/database/database.js';
import { type Clock, systemClock } from '../../platform/events/clock.js';
import { AttendanceDeviceController } from './attendance-device.controller.js';
import {
  AttendanceDeviceRepository,
  DrizzleAttendanceDeviceRepository,
} from './attendance-device.repository.js';
import { setDeviceLoader } from './attendance-device.resource.js';
import { AttendanceDeviceService } from './attendance-device.service.js';
import { AttendanceIngestController } from './attendance-ingest.controller.js';
import { AttendanceIngestService } from './attendance-ingest.service.js';
import { FixedWindowRateLimiter, NonceCache } from './replay-guards.js';

const CLOCK = Symbol('ATTENDANCE_CLOCK');
/** Failed-ingest audit rows kept per device per minute (the rest are logged only). */
const AUDIT_EVENTS_PER_DEVICE_PER_MINUTE = 10;
/** Unauthenticated requests allowed per claimed key id per minute, before any database work. */
const PRE_AUTH_REQUESTS_PER_MINUTE = 600;

/**
 * Device attendance, slice 1 (ADR-0010, L-053): the device registry with two-person activation,
 * and the signed ingest endpoint. Nonce and rate-limit state is per API process (a replay is also
 * stopped by the signature window and by dedupe on (device, seq)); a shared store comes with the
 * Valkey-backed platform limiter.
 */
@Module({
  controllers: [AttendanceDeviceController, AttendanceIngestController],
  providers: [
    { provide: CLOCK, useValue: systemClock },
    {
      provide: SECRET_SEALER,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig): SecretSealer =>
        config.attendance.sealingKey === null
          ? new UnconfiguredSecretSealer()
          : new AesGcmSecretSealer(
              new Map([
                [
                  config.attendance.sealingKey.id,
                  Buffer.from(config.attendance.sealingKey.material, 'base64'),
                ],
              ]),
              config.attendance.sealingKey.id,
            ),
    },
    {
      provide: AttendanceDeviceRepository,
      useFactory: () => new DrizzleAttendanceDeviceRepository(),
    },
    {
      provide: AttendanceDeviceService,
      inject: [Database, AttendanceDeviceRepository, AuditWriter, SECRET_SEALER, CLOCK, PinoLogger],
      useFactory: (
        database: Database,
        repository: AttendanceDeviceRepository,
        audit: AuditWriter,
        sealer: SecretSealer,
        clock: Clock,
        logger: PinoLogger,
      ): AttendanceDeviceService => {
        logger.setContext(AttendanceDeviceService.name);
        return new AttendanceDeviceService(database, repository, audit, sealer, clock, logger);
      },
    },
    {
      provide: AttendanceIngestService,
      inject: [
        Database,
        AttendanceDeviceRepository,
        AuditWriter,
        SECRET_SEALER,
        CLOCK,
        APP_CONFIG,
        PinoLogger,
      ],
      useFactory: (
        database: Database,
        repository: AttendanceDeviceRepository,
        audit: AuditWriter,
        sealer: SecretSealer,
        clock: Clock,
        config: AppConfig,
        logger: PinoLogger,
      ): AttendanceIngestService => {
        logger.setContext(AttendanceIngestService.name);
        const { attendance } = config;
        return new AttendanceIngestService(
          database,
          repository,
          audit,
          sealer,
          clock,
          attendance,
          {
            beforeAuth: new FixedWindowRateLimiter(clock, PRE_AUTH_REQUESTS_PER_MINUTE),
            perDevice: new FixedWindowRateLimiter(clock, attendance.ratePerMinute),
            auditThrottle: new FixedWindowRateLimiter(clock, AUDIT_EVENTS_PER_DEVICE_PER_MINUTE),
            // Twice the signature window: a nonce outlives every timestamp that could replay it.
            nonces: new NonceCache(clock, attendance.signatureWindowSeconds * 2 * 1_000),
          },
          logger,
        );
      },
    },
  ],
})
export class AttendanceDevicesModule implements OnModuleInit, OnModuleDestroy {
  constructor(
    @Inject(AttendanceDeviceService) private readonly devices: AttendanceDeviceService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(PinoLogger) private readonly logger: PinoLogger,
  ) {}

  onModuleInit(): void {
    setDeviceLoader((tenantId, projectId, deviceId) =>
      this.devices.get({ tenantId, userId: '', orgId: '' }, projectId, deviceId),
    );
    if (this.config.attendance.sealingKey === null) {
      this.logger.warn(
        'ATTENDANCE_DEVICE_SECRET_SEALING_KEY is not set: device enrolment answers 503 and device ingest cannot authenticate.',
      );
    }
  }

  onModuleDestroy(): void {
    setDeviceLoader(undefined);
  }
}
