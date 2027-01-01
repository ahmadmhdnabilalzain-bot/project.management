import { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { AuthorityOutputs } from '../../../platform/authority-outputs/authority-outputs.js';
import { type Clock, systemClock } from '../../../platform/events/clock.js';
import { ParticipationRepository } from '../../auth-session/index.js';
import type { WorkflowRegistration } from '../../platform/workflow/workflow-registry.js';
import { TOC_RECORD_TYPE } from '../persistence/toc-schema.js';
import { CloseoutDeciders } from '../review/closeout-deciders.js';
import { TocWorkflow } from './toc.workflow.js';

/** What the engine needs to run a taking over. The API and the worker both use it. */
export function tocRegistration(
  authority: Pick<AuthorityOutputs, 'read'> = new AuthorityOutputs(),
  audit: Pick<AuditWriter, 'record'> = new AuditWriter(),
  clock: Clock = systemClock,
): WorkflowRegistration {
  const deciders = new CloseoutDeciders(new ParticipationRepository());
  const workflow = new TocWorkflow({ deciders, audit, authority, clock });
  return { recordType: TOC_RECORD_TYPE, module: workflow, resolver: workflow };
}
