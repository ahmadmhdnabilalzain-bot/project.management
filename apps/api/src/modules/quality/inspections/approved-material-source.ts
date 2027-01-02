/** What other records may name of the approved material submittals: one rule, quality's own. */
import type {
  ApprovedMaterialSource,
  NamedMaterial,
} from '../../../platform/materials/approved-materials.js';
import { mayViewSubmittal, offeredMaterials } from './inspection.access.js';
import type { InspectionRepository } from './inspection.repository.js';

export function approvedMaterialSource(
  repository: Pick<InspectionRepository, 'approvedMaterials' | 'namedSubmittal'>,
): ApprovedMaterialSource {
  return {
    async pickable(tx, principal, projectId) {
      const approved = await repository.approvedMaterials(tx, projectId);
      return offeredMaterials(principal, projectId, approved) ?? [];
    },
    // Whoever may view it reads it, and so does whoever may pick it: a storekeeper who named it
    // holds no right to view submittals.
    async named(tx, principal, projectId, id): Promise<NamedMaterial | null> {
      const submittal = await repository.namedSubmittal(tx, projectId, id);
      if (submittal === null) return null;
      const approved = await repository.approvedMaterials(tx, projectId, { id });
      const mayName =
        mayViewSubmittal(principal, projectId, submittal) ||
        (offeredMaterials(principal, projectId, approved) ?? []).length > 0;
      if (!mayName) return null;
      const [current] = approved;
      return {
        id,
        ref: submittal.ref,
        titleEn: current?.titleEn ?? null,
        titleAr: current?.titleAr ?? null,
      };
    },
  };
}
