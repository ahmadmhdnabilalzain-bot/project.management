/** What a sample adds to the steps of its submittal: the submit rules, the register, the next revision. */
import { type MaterialSamples, noMaterialSamples } from '../document-control/index.js';
import { mayAnswerFor, mayTakeThePlaceOf, missingForSample } from './domain/sample-rules.js';
import { approvedSampleNotCurrent } from './register/register.errors.js';
import type { RegisterRepository } from './register/register.repository.js';
import { badSampleReference, submitterNotResponsible } from './sample.errors.js';
import type { SamplePublication } from './register/publication.js';
import type { SampleRepository } from './sample.repository.js';
import type { Clock } from '../../platform/events/clock.js';

export function sampleHooks(
  samples: SampleRepository,
  publication: Pick<SamplePublication, 'publish'>,
  register: Pick<RegisterRepository, 'findBySubmittal'>,
  clock: Clock,
): MaterialSamples {
  return {
    ...noMaterialSamples,
    async missingForSubmit(tx, draft) {
      const sample = await samples.find(tx, draft.revisionId);
      if (sample === null) return ['sample'];
      const organisationId = sample.responsibleOrganisationId;
      const recordOnly = await samples.isRecordOnly(tx, draft.projectId, organisationId);
      if (!mayAnswerFor(draft.ownerOrgId, { organisationId, recordOnly })) {
        throw submitterNotResponsible();
      }
      if (sample.replacesSubmittalId !== null) {
        const replaced = await register.findBySubmittal(tx, sample.replacesSubmittalId);
        const line = {
          submittedByOrgId: draft.ownerOrgId,
          disciplineCode: draft.disciplineCode,
          categoryCode: sample.categoryCode,
        };
        if (replaced?.status !== 'current') throw approvedSampleNotCurrent();
        if (!mayTakeThePlaceOf(replaced, line)) {
          throw badSampleReference('replacesSubmittalId', 'approved sample');
        }
      }
      return missingForSample({
        ...sample,
        usageLocationCount: sample.usageLocationNodeIds.length,
        fileRoles: draft.fileRoles,
      });
    },
    publishApproved: (tx, { submittalId }) => publication.publish(tx, submittalId),
    async revisionStarted(tx, started) {
      const previous = await samples.find(tx, started.previousRevisionId);
      if (previous === null) return;
      const key = {
        tenantId: started.tenantId,
        projectId: started.projectId,
        submittalRevisionId: started.revisionId,
        createdBy: started.userId,
      };
      // The photos are new ones, so they are confirmed again.
      await samples.save(tx, key, { ...previous, photosPriceFreeConfirmed: false }, clock.now());
    },
  };
}
