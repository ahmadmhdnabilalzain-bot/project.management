import { PRE_AUTH_REQUESTS_PER_ADDRESS_PER_MINUTE } from './ingest-limits.js';
import { Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Inject } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { type AppConfig, APP_CONFIG } from '../../config/index.js';
import { AttendanceEventController } from '../attendance-events/attendance-event.controller.js';
import { AttendanceEntryService } from '../attendance-events/attendance-entry.service.js';
import { setEventDatabase } from '../attendance-events/attendance-event.resource.js';
import { AttendanceImportController } from '../attendance-imports/import.controller.js';
import { setImportDatabase } from '../attendance-imports/import.resource.js';
import { DeviceMappings } from '../attendance-imports/device-mappings.js';
import { AttendanceImportService } from '../attendance-imports/import.service.js';
import { AttachmentsModule } from '../attachments/attachments.module.js';
import { UploadScreen } from '../attachments/upload-screen.js';
import { HeadcountController } from '../attendance-headcount/headcount.controller.js';
import { PresenceController, PresenceReads } from '../attendance-presence/index.js';
import { AuditWriter } from '../../platform/audit/audit-writer.js';
import { SECRET_SEALER, type SecretSealer } from '../../platform/crypto/secret-sealer.js';
import { Database } from '../../platform/database/database.js';
import { ProjectStructureModule } from '../project-structure/project-structure.module.js';
import { CursorSigner } from '../../platform/http/cursor/signed-cursor.js';
import { IdempotencyModule } from '../../platform/idempotency/index.js';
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
import { attendanceSecretSealer } from './attendance-secret-sealer.js';
import { FixedWindowRateLimiter } from './replay-guards.js';

const CLOCK = Symbol('ATTENDANCE_CLOCK');
/** Refused-ingest audit rows per device and reason per minute (the rest are counted and logged). */
const AUDIT_EVENTS_PER_DEVICE_PER_MINUTE = 10;
/** How often the counts of suppressed audits are written out. */
const SUPPRESSED_AUDIT_REPORT_MS = 30_000;
/** Unauthenticated requests allowed per (address, claimed device) and per address a minute, before any database work. */
const PRE_AUTH_REQUESTS_PER_MINUTE = 600;

/**
 * Device attendance, slice 1 (ADR-0010, L-053): the device registry with two-person activation,
 * and the signed ingest endpoint. Replay and rate-limit state is per API process (dedupe on
 * (device, seq) with a stored payload hash holds across processes); a shared store comes with the
 * Valkey-backed platform limiter.
 */
@Module({
  imports: [AttachmentsModule, IdempotencyModule, ProjectStructureModule],
  // Headcount and events live in their own directories: neither is the devices' data.
  controllers: [
    AttendanceDeviceController,
    AttendanceIngestController,
    AttendanceEventController,
    AttendanceImportController,
    HeadcountController,
    PresenceController,
  ],
  providers: [
    {
      provide: AttendanceEntryService,
      inject: [Database, AuditWriter],
      useFactory: (database: Database, audit: AuditWriter): AttendanceEntryService => {
        // The co-signing route's resolver reads the event it targets.
        setEventDatabase(database);
        return new AttendanceEntryService(database, audit);
      },
    },
    { provide: CLOCK, useValue: systemClock },
    {
      provide: DeviceMappings,
      inject: [AuditWriter],
      useFactory: (audit: AuditWriter): DeviceMappings => new DeviceMappings(audit),
    },
    {
      provide: AttendanceImportService,
      inject: [Database, AuditWriter, UploadScreen, CLOCK, DeviceMappings],
      useFactory: (
        database: Database,
        audit: AuditWriter,
        screen: UploadScreen,
        clock: Clock,
        mappings: DeviceMappings,
      ): AttendanceImportService => {
        // The decision routes' resolver reads the import it targets.
        setImportDatabase(database);
        return new AttendanceImportService(audit, screen, clock, mappings);
      },
    },
    {
      provide: PresenceReads,
      inject: [Database, CursorSigner, CLOCK, PinoLogger],
      useFactory: (
        database: Database,
        cursors: CursorSigner,
        clock: Clock,
        logger: PinoLogger,
      ): PresenceReads => {
        logger.setContext(PresenceReads.name);
        return new PresenceReads({
          database,
          cursors,
          clock,
          onTruncated: (projectId, orgId) => {
            logger.warn({ projectId, orgId }, 'attendance presence cut at the swipe limit');
          },
        });
      },
    },
    attendanceSecretSealer,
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
            perAddress: new FixedWindowRateLimiter(clock, PRE_AUTH_REQUESTS_PER_ADDRESS_PER_MINUTE),
            beforeAuth: new FixedWindowRateLimiter(clock, PRE_AUTH_REQUESTS_PER_MINUTE),
            perDevice: new FixedWindowRateLimiter(clock, attendance.ratePerMinute),
            auditThrottle: new FixedWindowRateLimiter(clock, AUDIT_EVENTS_PER_DEVICE_PER_MINUTE),
          },
          logger,
        );
      },
    },
  ],
})
export class AttendanceDevicesModule implements OnModuleInit, OnModuleDestroy {
  private reportTimer: NodeJS.Timeout | undefined;

  constructor(
    @Inject(AttendanceIngestService) private readonly ingest: AttendanceIngestService,
    @Inject(AttendanceDeviceService) private readonly devices: AttendanceDeviceService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(PinoLogger) private readonly logger: PinoLogger,
  ) {}

  onModuleInit(): void {
    // The report logs its own write failures and keeps the counts; a rejection here would be a bug.
    this.reportTimer = setInterval(() => {
      this.ingest.reportSuppressedAudits().catch((error: unknown) => {
        this.logger.error({ err: error }, 'suppressed ingest audit report failed');
      });
    }, SUPPRESSED_AUDIT_REPORT_MS);
    this.reportTimer.unref();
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
    clearInterval(this.reportTimer);
    setDeviceLoader(undefined);
  }
}
