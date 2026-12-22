import { formDefinitionSchema, type FormDefinition } from '@pm/forms';
import type { VersionRow } from './form-template.repository.js';

/**
 * The stored documents of the earlier versions, for the lineage rule (design §2.4.1). Each
 * passed the schema when it was published; a row that no longer does is a fault of ours.
 */
export function earlierDefinitions(
  versions: readonly Pick<VersionRow, 'document'>[],
): FormDefinition[] {
  return versions.map((version) => formDefinitionSchema.parse(version.document, { jitless: true }));
}
