/**
 * The version of a decision that last went out. While the decision is returned, the company that
 * raised it changes the record; every other company goes on reading this version until it is sent
 * again, and a decision withdrawn meanwhile never shows those changes. Who may read it is decided
 * on that same version, or an unsent change of trade or place would show and hide the record.
 */
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Decision } from './decision.model.js';
import type { DecisionRepository } from './decision.repository.js';

/** The states in which the record may differ from what was sent. */
export const UNSENT_CHANGE_STATES = ['returned', 'withdrawn'] as const;

/**
 * What a company may change on a returned decision, as it stood when it was sent. Of the location
 * the node is kept, not its path: the path is looked up when somebody reads, so that a tree
 * arranged anew never changes who may read.
 */
const SENT_FIELDS = [
  'titleEn',
  'titleAr',
  'category',
  'responseKind',
  'description',
  'lang',
  'sourceKind',
  'sourceRefId',
  'wbsNodeId',
  'locationNodeId',
  'disciplineCode',
  'leadTimeWorkingDays',
  'dueOn',
  'dueBasis',
  'baselineId',
  'activityPlannedStart',
  'dueReasonCode',
  'effectAreas',
  'criticalToHandover',
  'slipDaysPerDayLate',
  'hasCostIfLate',
  'lateEffectText',
  'lateEffectLang',
] as const satisfies readonly (keyof Decision)[];

export interface SentOption {
  readonly id: string;
  readonly optionNo: number;
  readonly labelEn: string | null;
  readonly labelAr: string | null;
  readonly description: string | null;
  readonly lang: string;
  readonly recommended: boolean;
}

export interface SentLink {
  readonly id: string;
  readonly linkedKind: string;
  readonly linkedId: string;
  readonly relation: string;
}

export interface SentFile {
  readonly id: string;
  readonly attachmentId: string;
  readonly role: string;
  readonly optionId: string | null;
}

export interface SentContent {
  readonly fields: Pick<Decision, (typeof SENT_FIELDS)[number]>;
  readonly options: readonly SentOption[];
  readonly links: readonly SentLink[];
  readonly files: readonly SentFile[];
}

const pick = <T, K extends keyof T>(from: T, keys: readonly K[]) =>
  Object.fromEntries(keys.map((key) => [key, from[key]])) as Pick<T, K>;

/** Only what a reader is shown: no author, no time of writing. */
function sentContentOf(
  decision: Decision,
  parts: {
    readonly options: readonly SentOption[];
    readonly links: readonly SentLink[];
    readonly files: readonly SentFile[];
  },
): SentContent {
  return {
    fields: pick(decision, SENT_FIELDS),
    options: parts.options.map((option) =>
      pick(option, ['id', 'optionNo', 'labelEn', 'labelAr', 'description', 'lang', 'recommended']),
    ),
    links: parts.links.map((link) => pick(link, ['id', 'linkedKind', 'linkedId', 'relation'])),
    files: parts.files.map((file) => pick(file, ['id', 'attachmentId', 'role', 'optionId'])),
  };
}

/** The record and its parts as they go out now. */
export async function sentNow(
  tx: TenantTransaction,
  repository: DecisionRepository,
  decision: Decision,
): Promise<SentContent> {
  // In turn: a transaction has one connection.
  const options = await repository.options(tx, decision.id);
  const links = await repository.links(tx, decision.id);
  const files = await repository.files(tx, decision.id);
  return sentContentOf(decision, { options, links, files });
}

/**
 * The record as this company reads it. Call it before the right to read is decided, so that the
 * decision is made on what the company is shown.
 */
export function asSentTo<
  T extends Pick<Decision, 'ownerOrgId' | 'status' | 'sentContent' | 'sentLocationPath'>,
>(record: T, organisationId: string): T & { readonly readsSentVersion?: boolean } {
  const { sentContent, status, ownerOrgId } = record;
  const isBehind =
    ownerOrgId !== organisationId && (UNSENT_CHANGE_STATES as readonly string[]).includes(status);
  if (!isBehind || sentContent === null) return record;
  return {
    ...record,
    ...sentContent.fields,
    locationPath: record.sentLocationPath,
    readsSentVersion: true,
  };
}
