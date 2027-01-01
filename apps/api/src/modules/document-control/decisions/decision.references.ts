import { type DecisionLinkKind, DECISION_LINK_KINDS, type DecisionSourceKind } from '@pm/contracts';
import { and, eq } from 'drizzle-orm';
import { heldPermissions, type Principal } from '@pm/policy';
import { drawingRevisions, rfis, submittals } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { badReference, linkKindInvalid, sourceKindInvalid } from './decision.errors.js';
import type { DecisionCaller } from './decision.model.js';
import type { DecisionRepository } from './decision.repository.js';
import { CONTRACTING_PARTIES, type Draft } from './decision.rules.js';

const SOURCE_KINDS: readonly string[] = ['rfi', 'submittal', 'meeting_item', 'manual'];

/** The tables a linked record is read from. Row security hides what the caller does not hold. */
const SOURCES = {
  rfi: { table: rfis, permission: 'rfi:view' },
  submittal: { table: submittals, permission: 'submittal:view' },
  drawing_revision: { table: drawingRevisions, permission: 'drawing:view' },
} as const;

const readableOf = (kind: string) =>
  Object.hasOwn(SOURCES, kind) ? SOURCES[kind as keyof typeof SOURCES] : undefined;

/**
 * Whether a record of that kind exists for this caller. Kinds whose module is not built yet
 * (minutes items, variations, deviations) have no readable record, so any id of theirs answers as
 * a missing one does (R4).
 */
export async function assertReadable(
  tx: TenantTransaction,
  principal: Principal,
  projectId: string,
  kind: string,
  id: string,
): Promise<void> {
  const source = readableOf(kind);
  if (source === undefined || !heldPermissions(principal, projectId).includes(source.permission))
    throw badReference('record');
  const { table } = source;
  const [row] = await tx
    .select({ id: table.id })
    .from(table)
    .where(and(eq(table.projectId, projectId), eq(table.id, id)));
  if (row === undefined) throw badReference('record');
}

export function sourceKindOf(value: string): DecisionSourceKind {
  if (!SOURCE_KINDS.includes(value)) throw sourceKindInvalid();
  return value as DecisionSourceKind;
}

export function linkKindOf(value: string): DecisionLinkKind {
  if (!(DECISION_LINK_KINDS as readonly string[]).includes(value)) throw linkKindInvalid();
  return value as DecisionLinkKind;
}

interface CompanyScope {
  readonly caller: DecisionCaller;
  readonly projectId: string;
}

/**
 * Both companies take part in the project. A contracting company speaks for itself and the
 * subcontractors it appointed; a consultant may name any of the project's companies.
 */
export async function assertCompanies(
  repository: DecisionRepository,
  tx: TenantTransaction,
  { caller, projectId }: CompanyScope,
  draft: Pick<Draft, 'affectedOrgId' | 'addressedOrgId'>,
): Promise<void> {
  const affected = await repository.partiesOf(tx, projectId, draft.affectedOrgId);
  if (affected.length === 0) throw badReference('affected company');
  const addressed = await repository.partiesOf(tx, projectId, draft.addressedOrgId);
  if (addressed.length === 0) throw badReference('company asked');
  const own = await repository.partiesOf(tx, projectId, caller.orgId);
  if (own.every((party) => CONTRACTING_PARTIES.has(party.partyType))) {
    if (draft.affectedOrgId === caller.orgId) return;
    const appointed = await repository.appointedSubcontractors(tx, projectId, caller.orgId);
    if (!appointed.has(draft.affectedOrgId)) throw badReference('affected company');
  }
}

/** The work package and the place, when named, are the project's. Returns the place's path. */
export async function assertPlaces(
  repository: DecisionRepository,
  tx: TenantTransaction,
  projectId: string,
  input: {
    readonly wbsNodeId?: string | null | undefined;
    readonly locationNodeId?: string | null | undefined;
  },
): Promise<string | null> {
  if (input.wbsNodeId && !(await repository.wbsExists(tx, projectId, input.wbsNodeId))) {
    throw badReference('work package');
  }
  if (!input.locationNodeId) return null;
  const path = await repository.locationPath(tx, projectId, input.locationNodeId);
  if (path === null) throw badReference('location');
  return path;
}
