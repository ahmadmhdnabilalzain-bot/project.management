import type { FormDefinitionResponse, FormDraftResponse } from './form-definition.contract.js';
import type {
  DefinitionRow,
  DraftRow,
  ResolvedRow,
  VersionRow,
  VersionSummaryRow,
} from './form-template.repository.js';
import type { FormVersionResponse, FormVersionSummaryResponse } from './form-version.contract.js';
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
