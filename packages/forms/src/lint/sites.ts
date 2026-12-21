import type { FormDefinition } from '../dsl/definition.js';
import type { FieldSite } from './types.js';

/** Every field in document order, with its path. */
export function collectSites(definition: FormDefinition): FieldSite[] {
  return definition.sections.flatMap((section, sectionIndex) =>
    section.fields.map((field, fieldIndex) => ({
      section,
      sectionIndex,
      field,
      fieldIndex,
      path: ['sections', sectionIndex, 'fields', fieldIndex] as const,
    })),
  );
}
