import { formDefinitionSchema, type FormDefinition } from '@pm/forms';
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { formDefinition, formVersion } from './persistence/schema/form-templates.schema.js';
import { GENERAL_WIR_KEY, INSPECTION_CHECKLISTS } from './seed/inspection-checklists.js';

/** One line an inspection asks, as its own rows hold it. */
export interface InspectionItem {
  readonly itemKey: string;
  readonly textEn: string;
  readonly textAr: string;
  readonly mandatory: boolean;
}

/** The key of a host's own list for one discipline. */
export const disciplineChecklistKey = (disciplineCode: string): string =>
  `quality.wir.${disciplineCode.toLowerCase().replaceAll('-', '_')}`;

/** The check items of a document, in the order it shows them. */
export function inspectionItems(definition: FormDefinition): InspectionItem[] {
  return definition.sections
    .flatMap((section) => section.fields)
    .filter((field) => field.type === 'check')
    .map((field) => ({
      itemKey: field.key,
      textEn: field.label.en,
      textAr: field.label.ar,
      mandatory: field.required === true,
    }));
}

const isForInspections = (definition: FormDefinition): boolean =>
  definition.bind.mode === 'embedded' && definition.bind.host === 'wir';

/**
 * The checklist a work inspection without a plan point starts from (R-52). In this order: the
 * host's list for the discipline, the host's general list, the list the product ships. Only the
 * host's templates count, so a company never chooses what its own work is checked against.
 */
export class InspectionFormChecklists {
  async genericFor(
    tx: TenantTransaction,
    projectId: string,
    disciplineCode: string,
  ): Promise<readonly InspectionItem[]> {
    const keys = [disciplineChecklistKey(disciplineCode), GENERAL_WIR_KEY];
    // One row per key: the project's newest override, otherwise the newest version.
    const published = await tx
      .selectDistinctOn([formDefinition.key], {
        key: formDefinition.key,
        document: formVersion.document,
      })
      .from(formDefinition)
      .innerJoin(formVersion, eq(formVersion.definitionId, formDefinition.id))
      .where(
        and(
          eq(formDefinition.ownerIsHost, true),
          inArray(formDefinition.key, keys),
          eq(formVersion.status, 'published'),
          or(isNull(formVersion.projectId), eq(formVersion.projectId, projectId)),
        ),
      )
      .orderBy(formDefinition.key, sql`${formVersion.projectId} is null`, desc(formVersion.number));
    for (const key of keys) {
      const row = published.find((candidate) => candidate.key === key);
      if (row === undefined) continue;
      const definition = formDefinitionSchema.parse(row.document, { jitless: true });
      const items = inspectionItems(definition);
      if (isForInspections(definition) && items.length > 0) return items;
    }
    return inspectionItems(
      formDefinitionSchema.parse(INSPECTION_CHECKLISTS[0].document, { jitless: true }),
    );
  }
}
