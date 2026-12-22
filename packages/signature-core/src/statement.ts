import { z } from 'zod';

import { canonicalBytes } from './canonical.js';
import { SignatureCoreError } from './errors.js';
import {
  lowercaseUuid,
  keyToken,
  nfcText,
  nonNegativeInt,
  sha256HexString,
  utcInstant,
} from './formats.js';
import { sha256Hex } from './hash.js';
import {
  INTENT_CODES,
  findIntentText,
  latestIntentText,
  type IntentCode,
  type StatementKind,
} from './intents.js';

/**
 * The statement: what a signer sealed (design section 4.1). JCS bytes of this
 * object are hashed into `statementSha256`. Field names are camelCase (RULINGS R1).
 * Integers and strings only, so no float ever reaches the canonical form.
 */

export const STATEMENT_VERSION = 1;
const MAX_ATTACHMENTS = 1000;

const attachmentSchema = z.strictObject({
  documentVersionId: lowercaseUuid,
  sha256: sha256HexString,
  role: keyToken,
});

const recordSubjectSchema = z.strictObject({
  recordType: keyToken,
  recordId: lowercaseUuid,
  ref: nfcText(128),
  version: z.strictObject({ scheme: z.literal('rowVersion'), value: nonNegativeInt }),
  snapshotSchemaVersion: z.number().int().min(1).max(1_000_000),
  snapshotSha256: sha256HexString,
  attachments: z.array(attachmentSchema).max(MAX_ATTACHMENTS),
});

/** A stamp application signs the file, not a record (section 9.4 step 1). */
const documentSubjectSchema = z.strictObject({
  documentVersionId: lowercaseUuid,
  sourceSha256: sha256HexString,
  revision: nonNegativeInt,
  reviewStep: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, 'review step key'),
});

const contextSchema = z.strictObject({
  workflowInstanceId: lowercaseUuid.nullable(),
  stepId: lowercaseUuid.nullable(),
  cycle: z.number().int().min(1).max(1_000_000).nullable(),
  outcome: keyToken.nullable(),
});

const signerSchema = z.strictObject({
  userId: lowercaseUuid,
  idpIssuer: z.url().max(512),
  idpSub: nfcText(255),
  organisationId: lowercaseUuid,
  roleKey: keyToken,
  actingForUserId: lowercaseUuid.nullable(),
  snapshotHmac: sha256HexString,
});

const intentSchema = z.strictObject({
  code: z.enum(INTENT_CODES),
  version: z.number().int().min(1).max(1_000_000),
  textEn: nfcText(1000),
  textAr: nfcText(1000),
  localeShown: z.enum(['en', 'ar']),
});

const markSchema = z
  .strictObject({
    kind: z.enum(['drawn', 'typed', 'none']),
    sha256: sha256HexString.nullable(),
  })
  .refine(
    (mark) => (mark.kind === 'none') === (mark.sha256 === null),
    'a mark has an image hash unless its kind is none',
  );

const stampSchema = z.strictObject({
  stampId: lowercaseUuid,
  stampVersionId: lowercaseUuid,
  imageSha256: sha256HexString,
  reviewStep: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, 'review step key'),
  documentVersionId: lowercaseUuid,
  sourceSha256: sha256HexString,
  outcomeSemantic: keyToken.exactOptional(),
  outcomeCode: z
    .string()
    .regex(/^[A-Z0-9]{1,3}$/, '1 to 3 capitals or digits')
    .exactOptional(),
});

const commonShape = {
  v: z.literal(STATEMENT_VERSION),
  level: z.literal('basic'),
  tenantId: lowercaseUuid,
  projectId: lowercaseUuid,
  contractId: lowercaseUuid.exactOptional(),
  context: contextSchema,
  signer: signerSchema,
  intent: intentSchema,
  mark: markSchema,
  signedAt: utcInstant,
};

const recordStatementSchema = z.strictObject({
  ...commonShape,
  kind: z.enum(['signature', 'acknowledgement']),
  subject: recordSubjectSchema,
});

const stampStatementSchema = z.strictObject({
  ...commonShape,
  kind: z.literal('stamp_application'),
  subject: documentSubjectSchema,
  stamp: stampSchema,
});

function isSortedAttachments(attachments: readonly Attachment[]): boolean {
  return attachments.every((attachment, index) => {
    const previous = attachments[index - 1];
    return previous === undefined || compareAttachments(previous, attachment) < 0;
  });
}

function compareAttachments(a: Attachment, b: Attachment): number {
  if (a.documentVersionId !== b.documentVersionId) {
    return a.documentVersionId < b.documentVersionId ? -1 : 1;
  }
  if (a.role === b.role) return 0;
  return a.role < b.role ? -1 : 1;
}

function isConsistent(statement: Statement): string | undefined {
  if (statement.kind === 'stamp_application') {
    if (statement.stamp.documentVersionId !== statement.subject.documentVersionId) {
      return 'stamp.documentVersionId must equal subject.documentVersionId';
    }
    if (statement.stamp.sourceSha256 !== statement.subject.sourceSha256) {
      return 'stamp.sourceSha256 must equal subject.sourceSha256';
    }
    if (statement.stamp.reviewStep !== statement.subject.reviewStep) {
      return 'stamp.reviewStep must equal subject.reviewStep';
    }
    return undefined;
  }
  if (!isSortedAttachments(statement.subject.attachments)) {
    return 'subject.attachments must be unique and sorted by documentVersionId then role';
  }
  return undefined;
}

export const statementSchema = z
  .discriminatedUnion('kind', [
    recordStatementSchema.extend({ kind: z.literal('signature') }),
    recordStatementSchema.extend({ kind: z.literal('acknowledgement') }),
    stampStatementSchema,
  ])
  .superRefine((statement, context) => {
    const problem = isConsistent(statement);
    if (problem !== undefined) context.addIssue({ code: 'custom', message: problem });
  });

export type Statement = z.infer<typeof statementSchema>;
export type Attachment = z.infer<typeof attachmentSchema>;
export type RecordSubject = z.infer<typeof recordSubjectSchema>;

export type StatementParseResult =
  | { readonly ok: true; readonly statement: Statement }
  | { readonly ok: false; readonly issues: readonly string[] };

/** Strict parse of a stored statement. Never throws; the verifier turns a failure into a finding. */
export function safeParseStatement(value: unknown): StatementParseResult {
  const parsed = statementSchema.safeParse(value);
  if (parsed.success) return { ok: true, statement: parsed.data };
  return { ok: false, issues: parsed.error.issues.map(formatIssue) };
}

/** Strict parse for callers that hold a trusted statement. Throws `STATEMENT_INVALID`. */
export function parseStatement(value: unknown): Statement {
  const result = safeParseStatement(value);
  if (!result.ok) {
    throw new SignatureCoreError(
      'STATEMENT_INVALID',
      `statement is invalid: ${result.issues.join('; ')}`,
    );
  }
  return result.statement;
}

function formatIssue(issue: z.core.$ZodIssue): string {
  return `${issue.path.join('.') || '$'}: ${issue.message}`;
}

/** What the server supplies. The intent texts come from the registry, never from the caller. */
interface StatementInputBase {
  readonly tenantId: string;
  readonly projectId: string;
  /** Present only for a subject derived from a contract (CON) record. */
  readonly contractId?: string;
  readonly context: z.input<typeof contextSchema>;
  readonly signer: z.input<typeof signerSchema>;
  readonly intent: {
    readonly code: IntentCode;
    readonly localeShown: 'en' | 'ar';
    readonly version?: number;
  };
  readonly mark: z.input<typeof markSchema>;
  /** Server clock. Time is an input: this package has no clock. */
  readonly signedAt: string;
}

export type SignatureStatementInput = StatementInputBase & {
  readonly kind: 'signature' | 'acknowledgement';
  readonly subject: z.input<typeof recordSubjectSchema>;
};

export type StampStatementInput = StatementInputBase & {
  readonly kind: 'stamp_application';
  readonly subject: z.input<typeof documentSubjectSchema>;
  readonly stamp: z.input<typeof stampSchema>;
};

export type StatementInput = SignatureStatementInput | StampStatementInput;

function resolveIntent(input: StatementInput): {
  code: IntentCode;
  version: number;
  textEn: string;
  textAr: string;
  localeShown: 'en' | 'ar';
} {
  const requested = input.intent;
  const entry =
    requested.version === undefined
      ? latestIntentText(requested.code)
      : findIntentText(requested.code, requested.version);
  if (entry === undefined) {
    throw new SignatureCoreError(
      'INTENT_UNKNOWN',
      `no intent text for ${requested.code} version ${String(requested.version)}`,
    );
  }
  const expectedKind: StatementKind = entry.kind;
  if (expectedKind !== input.kind) {
    throw new SignatureCoreError(
      'STATEMENT_INVALID',
      `intent ${entry.code} belongs to kind ${expectedKind}, not ${input.kind}`,
    );
  }
  return {
    code: entry.code,
    version: entry.version,
    textEn: entry.textEn,
    textAr: entry.textAr,
    localeShown: requested.localeShown,
  };
}

function sortAttachments(attachments: readonly Attachment[]): Attachment[] {
  return [...attachments].sort(compareAttachments);
}

/**
 * Builds the statement a signer will seal. Fills the intent texts from the
 * registry, sorts the attachment manifest into its defined order, then parses
 * the result strictly, so `buildStatement` output always passes `parseStatement`.
 */
export function buildStatement(input: StatementInput): Statement {
  const { intent: _requested, ...rest } = input;
  const base = { v: STATEMENT_VERSION, level: 'basic', intent: resolveIntent(input) };
  if (input.kind === 'stamp_application') {
    return parseStatement({ ...rest, ...base });
  }
  const subject = { ...input.subject, attachments: sortAttachments(input.subject.attachments) };
  return parseStatement({ ...rest, ...base, subject });
}

/**
 * What `buildStatement` would refuse about a record and its place in a workflow, so that a caller
 * can stop before anyone is asked to sign. Empty when there is nothing wrong.
 */
export function recordSubjectIssues(
  subject: z.input<typeof recordSubjectSchema>,
  context: z.input<typeof contextSchema>,
): readonly string[] {
  const issues = [
    ...(recordSubjectSchema.safeParse(subject).error?.issues ?? []),
    ...(contextSchema.safeParse(context).error?.issues ?? []),
  ].map((issue) => `${issue.path.join('.') || '$'}: ${issue.message}`);
  if (issues.length === 0 && !isSortedAttachments(sortAttachments(subject.attachments))) {
    issues.push('attachments must be unique by documentVersionId and role');
  }
  return issues;
}

/** The exact bytes that are hashed: RFC 8785 JCS of the statement. */
export function canonicalStatementBytes(statement: Statement): Uint8Array {
  return canonicalBytes(statement);
}

/** `statementSha256`: SHA-256 over the JCS bytes, lowercase hex. */
export function hashStatement(statement: Statement): string {
  return sha256Hex(canonicalStatementBytes(statement));
}
