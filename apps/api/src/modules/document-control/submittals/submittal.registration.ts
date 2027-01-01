import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import { type Clock, systemClock } from '../../../platform/events/clock.js';
import { Outbox } from '../../../platform/events/outbox.js';
import { NumberingService } from '../../../platform/numbering/numbering.service.js';
import { RecordGrantService } from '../../../platform/grants/record-grant.service.js';
import { ParticipationRepository } from '../../auth-session/index.js';
import type { WorkflowRegistration } from '../../platform/workflow/workflow-registry.js';
import { SubmittalReviewRepository } from './submittal-review.repository.js';
import { SubmittalReviewSheets } from './submittal-review-sheet.js';
import { SubmittalReviewersRepository } from './submittal-reviewers.repository.js';
import { SubmittalTransmittals } from './submittal-transmittals.js';
import { TransmittalIssuer } from '../transmittals/transmittal.issuer.js';
import { SUBMITTAL_RECORD_TYPE } from './submittal.schema.js';
import { SubmittalWorkflow } from './submittal.workflow.js';

/** What the engine needs to run a submittal. The API and the worker's timer job both use it. */
export function submittalRegistration(workflow: SubmittalWorkflow): WorkflowRegistration {
  return { recordType: SUBMITTAL_RECORD_TYPE, module: workflow, resolver: workflow };
}

export function buildSubmittalTransmittals(
  numbering: NumberingService,
  audit: AuditWriter,
  clock: Clock,
): SubmittalTransmittals {
  return new SubmittalTransmittals(
    new TransmittalIssuer({ numbering, grants: new RecordGrantService(audit), audit, clock }),
  );
}

/** The same record module without a Nest container, for the worker. */
export function buildSubmittalWorkflow(audit: AuditWriter): SubmittalWorkflow {
  const reviews = new SubmittalReviewRepository();
  return new SubmittalWorkflow(
    new RecordGrantService(audit),
    new SubmittalReviewersRepository(new ParticipationRepository()),
    reviews,
    new SubmittalReviewSheets(new Outbox(), reviews),
    buildSubmittalTransmittals(
      new NumberingService({ debug: () => undefined }),
      audit,
      systemClock,
    ),
  );
}
