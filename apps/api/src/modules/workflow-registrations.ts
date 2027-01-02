/**
 * The record modules as the worker's timer job knows them, next to `notification-sources.ts`. The
 * API's modules register themselves in `onModuleInit`; the worker has no Nest container, so each
 * one also adds its registration here. A declared record type that is missing stops the worker,
 * and `workflow-registrations.test.ts` fails on it first.
 */
import { type ModuleSwitches, WORKFLOW_ENGINE_RECORD_TYPES } from '@pm/contracts';
import { AuditWriter } from '../platform/audit/audit-writer.js';
import type { Database } from '../platform/database/database.js';
import type { EventLogger } from '../platform/events/observability/ports.js';
import { MoneyGuard } from '../platform/money-guard/index.js';
import {
  authorityWaiverRegistration,
  buildAuthorityWaiverWorkflow,
} from './authority-approvals/register/authority-waiver.registration.js';
import {
  buildSubmittalWorkflow,
  submittalRegistration,
} from './document-control/submittals/submittal.registration.js';
import {
  buildInspectionWorkflow,
  inspectionRegistration,
} from './quality/inspections/inspection.registration.js';
import { buildNcrWorkflow, ncrRegistration } from './quality/ncr/ncr.registration.js';
import {
  buildDeviationWorkflow,
  deviationRegistration,
} from './variations/deviation/deviation.registration.js';
import { buildEotWorkflow, eotRegistration } from './variations/eot/eot.registration.js';
import {
  buildSubcontractVariationWorkflow,
  subcontractVariationRegistration,
} from './variations/subcontract/subcontract.registration.js';
import {
  buildVariationWorkflow,
  variationRegistration,
} from './variations/approval/variation.registration.js';
import {
  type WorkflowRegistration,
  WorkflowRegistry,
} from './platform/workflow/workflow-registry.js';

export type BuildWorkflowRegistry = (
  switches: ModuleSwitches,
  database: Database,
  logger: EventLogger,
) => WorkflowRegistry;

/** The worker's logger names its fields first, as the guard does. */
const moneyGuardOf = (logger: EventLogger): MoneyGuard =>
  new MoneyGuard({
    warn: (fields: unknown, message?: string) => {
      logger.warn(fields as Readonly<Record<string, unknown>>, message ?? '');
    },
  });

/** Add here what the module passes to `WorkflowRegistry.register` in the API. */
const registrations = (
  _database: Database,
  logger: EventLogger,
): readonly WorkflowRegistration[] => [
  submittalRegistration(buildSubmittalWorkflow(new AuditWriter())),
  inspectionRegistration(buildInspectionWorkflow()),
  ncrRegistration(buildNcrWorkflow()),
  variationRegistration(buildVariationWorkflow(new AuditWriter())),
  authorityWaiverRegistration(buildAuthorityWaiverWorkflow()),
  deviationRegistration(buildDeviationWorkflow(new AuditWriter())),
  eotRegistration(buildEotWorkflow(new AuditWriter(), moneyGuardOf(logger))),
  subcontractVariationRegistration(buildSubcontractVariationWorkflow(new AuditWriter())),
];

export const workflowRegistry: BuildWorkflowRegistry = (switches, database, logger) => {
  const registry = new WorkflowRegistry(WORKFLOW_ENGINE_RECORD_TYPES, (type) =>
    switches.isRecordTypeEnabled(type),
  );
  for (const registration of registrations(database, logger)) {
    // The API does not load a switched-off module either, so nothing of it is decided.
    if (switches.isRecordTypeEnabled(registration.recordType)) registry.register(registration);
  }
  registry.assertComplete();
  return registry;
};
