import type {
  FormDefinitionListItem,
  FormDefinitionResponse,
  FormDraftResponse,
  FormVersionResponse,
  FormVersionSummaryResponse,
} from '@pm/contracts';
import type {
  DefinitionRow,
  DraftRow,
  ResolvedRow,
  VersionRow,
  VersionSummaryRow,
} from './form-template.repository.js';
import type { LibraryRow } from './form-library.query.js';
import type { ProjectFormResponse } from './project-form.contract.js';

const HASH_PREFIX = 'sha256:';

export const storedHash = (contentHash: string): string => contentHash.slice(HASH_PREFIX.length);

export const toDefinition = (row: DefinitionRow): FormDefinitionResponse => ({
  id: row.id,
  key: row.key,
  kind: row.kind,
  origin: row.origin,
  ownerOrgId: row.ownerOrgId,
  ownerIsHost: row.ownerIsHost,
  createdAt: row.createdAt.toISOString(),
});

/** A draft is stored unfinished, so its title may be missing or not yet two texts. */
const titleOf = (value: unknown): FormDefinitionListItem['title'] => {
  const { en, ar } = (value ?? {}) as Partial<Record<'en' | 'ar', unknown>>;
  return { en: typeof en === 'string' ? en : '', ar: typeof ar === 'string' ? ar : '' };
};

export const toListItem = (row: LibraryRow): FormDefinitionListItem => ({
  ...toDefinition(row),
  title: titleOf(row.title),
  latestVersion:
    row.latestNumber === null || row.latestStatus === null
      ? null
      : { number: row.latestNumber, status: row.latestStatus },
});

export const toDraft = (row: DraftRow): FormDraftResponse => ({
  definitionId: row.definitionId,
  document: row.document as Record<string, unknown>,
  derivedFromVersionId: row.derivedFromVersionId,
  rowVersion: row.rowVersion,
  updatedAt: row.updatedAt.toISOString(),
});

export const toVersionSummary = (row: VersionSummaryRow): FormVersionSummaryResponse => ({
  id: row.id,
  definitionId: row.definitionId,
  number: row.number,
  status: row.status,
  documentSha256: `${HASH_PREFIX}${row.documentSha256}`,
  publishedAt: row.publishedAt.toISOString(),
});

export const toVersion = (row: VersionRow): FormVersionResponse => ({
  ...toVersionSummary(row),
  document: row.document as Record<string, unknown>,
  dslSchema: row.dslSchema,
  statusReason: row.statusReason,
  retiredAt: row.retiredAt?.toISOString() ?? null,
  revokedAt: row.revokedAt?.toISOString() ?? null,
});

export const toProjectForm = ({
  projectId,
  documentSha256,
  ...row
}: ResolvedRow): ProjectFormResponse => ({
  ...row,
  scope: projectId === null ? 'tenant' : 'project',
  documentSha256: `${HASH_PREFIX}${documentSha256}`,
});
