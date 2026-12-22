/**
 * Which event column says what which sealed field says. The database CHECKs
 * (`signature-evidence.schema.ts`) and the verifier (`verify-stored.ts`) are both built from this
 * list, so a readable column cannot contradict the seal in one of them and not the other.
 */

export interface SealedColumn {
  readonly column: string;
  readonly document: 'statement' | 'envelope';
  readonly path: readonly string[];
  /** An `instant` is written in the sealed document as `2026-01-01T00:00:00.000Z`. */
  readonly form: 'value' | 'instant';
}

const statement = (column: string, ...path: string[]): SealedColumn => ({
  column,
  document: 'statement',
  path,
  form: 'value',
});
const envelope = (column: string, ...path: string[]): SealedColumn => ({
  column,
  document: 'envelope',
  path,
  form: 'value',
});

export const SEALED_COLUMNS = [
  statement('tenantId', 'tenantId'),
  statement('projectId', 'projectId'),
  statement('recordType', 'subject', 'recordType'),
  statement('recordId', 'subject', 'recordId'),
  statement('kind', 'kind'),
  statement('level', 'level'),
  statement('signerUserId', 'signer', 'userId'),
  statement('signerOrganisationId', 'signer', 'organisationId'),
  statement('roleKey', 'signer', 'roleKey'),
  statement('actingForUserId', 'signer', 'actingForUserId'),
  statement('intentCode', 'intent', 'code'),
  statement('intentVersion', 'intent', 'version'),
  { ...statement('signedAt', 'signedAt'), form: 'instant' },
  statement('markKind', 'mark', 'kind'),
  statement('markSha256', 'mark', 'sha256'),
  { ...envelope('authTime', 'auth', 'authTime'), form: 'instant' },
  envelope('acr', 'auth', 'acr'),
  envelope('stepUpEventId', 'auth', 'stepupRef'),
  envelope('statementSha256', 'statementSha256'),
  envelope('previousEvidenceSha256', 'prevEvidenceSha256'),
  envelope('sealKid', 'seal', 'kid'),
] as const satisfies readonly SealedColumn[];

/**
 * Columns no sealed field says. The row ids and the challenge id are the platform's own: the
 * statement is built without them (design 5.1), and no reader is shown the challenge. The rest are
 * the sealed bytes, their hashes and the seal, which check themselves.
 */
export const UNSEALED_COLUMNS = [
  'id',
  'subjectId',
  'challengeId',
  'statement',
  'envelope',
  'evidenceSha256',
  'sealSignature',
] as const;
