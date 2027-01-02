import { formDefinitionSchema, type FormDefinition } from '@pm/forms';
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { formDefinition, formVersion } from './persistence/schema/form-templates.schema.js';
import {
  DEFAULT_WIR_KEY,
  GENERAL_WIR_KEY,
  INSPECTION_CHECKLISTS,
} from './seed/inspection-checklists.js';

/** One line an inspection asks, as its own rows hold it. */
export interface InspectionItem {
  readonly itemKey: string;
  readonly textEn: string;
  readonly textAr: string;
  readonly mandatory: boolean;
}

/** What the inspection module's port asks for; quality.module checks that the two still fit. */
export interface InspectionChecklist {
  readonly versionId: string | null;
  readonly items: readonly InspectionItem[];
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

/** The items of a published list an inspection can honour, otherwise nothing. */
function usableItems(document: unknown): readonly InspectionItem[] {
  const definition = formDefinitionSchema.parse(document, { jitless: true });
  return isForInspections(definition) ? inspectionItems(definition) : [];
}

/**
 * The checklist a work inspection without a plan point starts from (R-52). In this order: the
 * host's list for the discipline, the host's general list, the list the product ships. Only the
 * host's templates count, so a company never chooses what its own work is checked against.
 *
 * A key's project override comes before its installation-wide list. In each, only the newest
 * version counts: retiring it moves on to the next list, never back to an older version.
 */
export class InspectionFormChecklists {
  async genericFor(
    tx: TenantTransaction,
    projectId: string,
    disciplineCode: string,
  ): Promise<InspectionChecklist> {
    // A discipline may be coded like the shipped list's key; that list is still the last one.
    const own = disciplineChecklistKey(disciplineCode);
    const keys = [
      ...new Set([...(own === DEFAULT_WIR_KEY ? [] : [own]), GENERAL_WIR_KEY, DEFAULT_WIR_KEY]),
    ];
    const isInstallationWide = sql<boolean>`${formVersion.projectId} is null`;
    const newest = await tx
      .selectDistinctOn([formDefinition.key, isInstallationWide], {
        key: formDefinition.key,
        versionId: formVersion.id,
        status: formVersion.status,
        document: formVersion.document,
      })
      .from(formDefinition)
      .innerJoin(formVersion, eq(formVersion.definitionId, formDefinition.id))
      .where(
        and(
          eq(formDefinition.ownerIsHost, true),
          inArray(formDefinition.key, keys),
          or(isNull(formVersion.projectId), eq(formVersion.projectId, projectId)),
        ),
      )
      .orderBy(formDefinition.key, isInstallationWide, desc(formVersion.number));
    const inOrder = keys.flatMap((key) => newest.filter((row) => row.key === key));
    for (const { versionId, status, document } of inOrder) {
      if (status !== 'published') continue;
      const items = usableItems(document);
      if (items.length > 0) return { versionId, items };
    }
    return { versionId: null, items: usableItems(INSPECTION_CHECKLISTS[0].document) };
  }
}
