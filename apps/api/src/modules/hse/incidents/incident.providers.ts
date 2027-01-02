import type { Provider } from '@nestjs/common';
import { AUTHORITY_CANDIDATE_PACKS, createRuleRegistry, type RuleRegistry } from '@pm/rules';
import { type AppConfig, APP_CONFIG } from '../../../config/index.js';
import { CalendarService } from '../../../platform/calendar/index.js';
import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { ColumnEncryption } from '../../../platform/crypto/column-encryption.js';
import { systemClock } from '../../../platform/events/clock.js';
import { IdempotencyService } from '../../../platform/idempotency/index.js';
import { MoneyGuard } from '../../../platform/money-guard/index.js';
import { NumberingService } from '../../../platform/numbering/index.js';
import { IdempotentCommands } from '../hse.commands.js';
import { IncidentActionController } from './incident.action.controller.js';
import { IncidentActionService } from './incident.action.service.js';
import { IncidentCostController } from './costs/incident.cost.controller.js';
import { IncidentCostRepository } from './costs/incident.cost.repository.js';
import { IncidentCostService } from './costs/incident.cost.service.js';
import { IncidentCloseService } from './incident.close.service.js';
import { IncidentFollowupRepository } from './incident.followup.repository.js';
import { IncidentInvestigationController } from './incident.investigation.controller.js';
import { IncidentInvestigationService } from './incident.investigation.service.js';
import { IncidentClassificationController } from './incident.classification.controller.js';
import { IncidentClassifyService } from './incident.classify.service.js';
import { IncidentNoticeRepository } from './incident.notice.repository.js';
import { IncidentNoticeService } from './incident.notice.service.js';
import { INCIDENT_COMMANDS, IncidentController } from './incident.controller.js';
import { IncidentPrivateController } from './incident.private.controller.js';
import { IncidentPrivateRepository } from './incident.private.repository.js';
import { IncidentPrivateService } from './incident.private.service.js';
import { IncidentReads } from './incident.read.js';
import { IncidentReportService } from './incident.report.service.js';
import { IncidentRepository } from './incident.repository.js';

/** Incidents and near misses (design `docs/design/04-hse-incidents.md`): part of `HseModule`. */
export const incidentControllers = [
  IncidentController,
  IncidentPrivateController,
  IncidentClassificationController,
  IncidentInvestigationController,
  IncidentActionController,
  IncidentCostController,
];

const FOLLOWUP = [IncidentReads, IncidentRepository, IncidentFollowupRepository] as const;

/** The authority time limits. */
export const INCIDENT_RULES = Symbol('INCIDENT_RULES');

export const incidentProviders: Provider[] = [
  {
    provide: INCIDENT_RULES,
    inject: [APP_CONFIG],
    // No professional has confirmed these packs, and production refuses an unconfirmed pack
    // (ADR-0006): it computes no deadline. Other profiles show each one with its mark.
    useFactory: (config: AppConfig): RuleRegistry =>
      config.deploymentProfile === 'production'
        ? createRuleRegistry({ packs: [], context: 'production' })
        : createRuleRegistry({
            packs: [...AUTHORITY_CANDIDATE_PACKS],
            context: 'non_production',
          }),
  },
  { provide: IncidentNoticeRepository, useFactory: () => new IncidentNoticeRepository() },
  {
    provide: IncidentClassifyService,
    inject: [
      IncidentReads,
      IncidentRepository,
      IncidentNoticeRepository,
      IncidentFollowupRepository,
      INCIDENT_RULES,
      CalendarService,
      MoneyGuard,
      AuditWriter,
    ],
    useFactory: (
      reads: IncidentReads,
      incidents: IncidentRepository,
      notices: IncidentNoticeRepository,
      followup: IncidentFollowupRepository,
      registry: RuleRegistry,
      calendars: CalendarService,
      moneyGuard: MoneyGuard,
      audit: AuditWriter,
    ) =>
      new IncidentClassifyService({
        reads,
        incidents,
        notices,
        followup,
        registry,
        calendars,
        moneyGuard,
        audit,
        clock: systemClock,
      }),
  },
  {
    provide: IncidentNoticeService,
    inject: [
      IncidentReads,
      IncidentRepository,
      IncidentNoticeRepository,
      INCIDENT_RULES,
      MoneyGuard,
      AuditWriter,
    ],
    useFactory: (
      reads: IncidentReads,
      incidents: IncidentRepository,
      notices: IncidentNoticeRepository,
      registry: RuleRegistry,
      moneyGuard: MoneyGuard,
      audit: AuditWriter,
    ) =>
      new IncidentNoticeService({
        reads,
        incidents,
        notices,
        registry,
        moneyGuard,
        audit,
        clock: systemClock,
      }),
  },
  { provide: IncidentFollowupRepository, useFactory: () => new IncidentFollowupRepository() },
  {
    provide: IncidentInvestigationService,
    inject: [...FOLLOWUP, MoneyGuard, AuditWriter],
    useFactory: (
      reads: IncidentReads,
      incidents: IncidentRepository,
      followup: IncidentFollowupRepository,
      moneyGuard: MoneyGuard,
      audit: AuditWriter,
    ) =>
      new IncidentInvestigationService({
        reads,
        incidents,
        followup,
        moneyGuard,
        audit,
        clock: systemClock,
      }),
  },
  {
    provide: IncidentActionService,
    inject: [...FOLLOWUP, MoneyGuard, AuditWriter],
    useFactory: (
      reads: IncidentReads,
      incidents: IncidentRepository,
      followup: IncidentFollowupRepository,
      moneyGuard: MoneyGuard,
      audit: AuditWriter,
    ) =>
      new IncidentActionService({
        reads,
        incidents,
        followup,
        moneyGuard,
        audit,
        clock: systemClock,
      }),
  },
  {
    provide: IncidentCloseService,
    inject: [...FOLLOWUP, IncidentNoticeRepository, MoneyGuard, AuditWriter],
    useFactory: (
      reads: IncidentReads,
      incidents: IncidentRepository,
      followup: IncidentFollowupRepository,
      notices: IncidentNoticeRepository,
      moneyGuard: MoneyGuard,
      audit: AuditWriter,
    ) =>
      new IncidentCloseService({
        reads,
        incidents,
        followup,
        notices,
        moneyGuard,
        audit,
        clock: systemClock,
      }),
  },
  { provide: IncidentCostRepository, useFactory: () => new IncidentCostRepository() },
  {
    provide: IncidentCostService,
    inject: [IncidentCostRepository, AuditWriter],
    useFactory: (repository: IncidentCostRepository, audit: AuditWriter) =>
      new IncidentCostService({ repository, audit, clock: systemClock }),
  },
  { provide: IncidentPrivateRepository, useFactory: () => new IncidentPrivateRepository() },
  {
    provide: IncidentPrivateService,
    inject: [IncidentPrivateRepository, IncidentReads, ColumnEncryption, AuditWriter],
    useFactory: (
      repository: IncidentPrivateRepository,
      reads: IncidentReads,
      encryption: ColumnEncryption,
      audit: AuditWriter,
    ) => new IncidentPrivateService({ repository, reads, encryption, audit }),
  },
  { provide: IncidentRepository, useFactory: () => new IncidentRepository() },
  {
    provide: IncidentReads,
    inject: [IncidentRepository],
    useFactory: (repository: IncidentRepository) => new IncidentReads(repository),
  },
  {
    provide: IncidentReportService,
    inject: [IncidentRepository, NumberingService, MoneyGuard, AuditWriter],
    useFactory: (
      repository: IncidentRepository,
      numbering: NumberingService,
      moneyGuard: MoneyGuard,
      audit: AuditWriter,
    ) =>
      new IncidentReportService({
        repository,
        numbering,
        moneyGuard,
        audit,
        clock: systemClock,
      }),
  },
  {
    provide: INCIDENT_COMMANDS,
    inject: [IncidentReads, IdempotencyService],
    useFactory: (reads: IncidentReads, idempotency: IdempotencyService) =>
      new IdempotentCommands((tx, caller, id) => reads.written(tx, caller, id), idempotency),
  },
];
