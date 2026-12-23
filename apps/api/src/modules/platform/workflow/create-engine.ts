/** The engine as every process builds it: the API's module and the worker's timer job. */
import type { CalendarService } from '../../../platform/calendar/calendar.service.js';
import { Outbox } from '../../../platform/events/outbox.js';
import type { WorkflowEngineOptions } from './commands.js';
import { InstanceRepository } from './persistence/instance-repository.js';
import { TemplateRepository } from './persistence/template-repository.js';
import { WorkItemGateway } from './persistence/work-item-gateway.js';
import { tenantCalendarSource } from './tenant-business-calendar.js';
import { WorkflowEngineService } from './workflow-engine.service.js';

/** What differs between the processes; the rest of the engine is the same everywhere. */
export type WorkflowEngineDependencies = Pick<
  WorkflowEngineOptions,
  'modules' | 'resolver' | 'audit' | 'signatures' | 'logger' | 'moneyGuard' | 'deemedWithheldBefore'
> & { readonly calendars: CalendarService };

export function createWorkflowEngine({
  calendars,
  ...dependencies
}: WorkflowEngineDependencies): WorkflowEngineService {
  return new WorkflowEngineService({
    ...dependencies,
    instances: new InstanceRepository(),
    templates: new TemplateRepository(),
    workItems: new WorkItemGateway(),
    calendars: tenantCalendarSource(calendars),
    outbox: new Outbox(),
  });
}
