/**
 * Reads the two sides of a replacement for `mayTakeThePlaceOf`: the entry of the register and the
 * sample that is to take its place. Used when the details are saved, when they are sent and when
 * they are approved, so the three cannot disagree.
 */
import type { MaterialSampleFields } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { SampleLine } from '../domain/sample-rules.js';
import type { EntryRow, RegisterRepository } from './register.repository.js';

export type ReplacementReader = Pick<RegisterRepository, 'findBySubmittal' | 'areas' | 'pathsOf'>;

/** Whether a further approval of the entry's own sample enters the register. */
export const takesANewVersion = (entry: Pick<EntryRow, 'status' | 'endedByRevisionId'>): boolean =>
  entry.status === 'current' || entry.endedByRevisionId !== null;

/**
 * Whether the sample named has already given way to this one, which an earlier revision did: it is
 * then not asked to stand, nor to match, a second time.
 */
export async function hasTaken(
  register: Pick<RegisterRepository, 'findBySubmittal'>,
  tx: TenantTransaction,
  own: Pick<EntryRow, 'id'> | null,
  { replacesSubmittalId }: Pick<MaterialSampleFields, 'replacesSubmittalId'>,
): Promise<boolean> {
  if (own === null || replacesSubmittalId === null) return false;
  const replaced = await register.findBySubmittal(tx, replacesSubmittalId);
  return replaced?.supersededBySampleId === own.id;
}

export async function lineOfEntry(
  register: ReplacementReader,
  tx: TenantTransaction,
  entry: EntryRow,
): Promise<SampleLine> {
  const areas = (await register.areas(tx, [entry.id])).get(entry.id) ?? [];
  const { submittedByOrgId, disciplineCode, categoryCode, appliesProjectWide } = entry;
  return {
    submittedByOrgId,
    disciplineCode,
    categoryCode,
    appliesProjectWide,
    locationPaths: areas.map((area) => area.path),
  };
}

export async function lineOfDraft(
  register: ReplacementReader,
  tx: TenantTransaction,
  draft: { readonly ownerOrgId: string; readonly disciplineCode: string | null },
  sample: Pick<
    MaterialSampleFields,
    'categoryCode' | 'appliesProjectWide' | 'usageLocationNodeIds'
  >,
): Promise<SampleLine> {
  return {
    submittedByOrgId: draft.ownerOrgId,
    disciplineCode: draft.disciplineCode,
    categoryCode: sample.categoryCode,
    appliesProjectWide: sample.appliesProjectWide,
    locationPaths: await register.pathsOf(tx, sample.usageLocationNodeIds),
  };
}
