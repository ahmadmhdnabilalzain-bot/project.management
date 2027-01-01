import { type DecisionLinkKind, DECISION_LINK_KINDS, type DecisionSourceKind } from '@pm/contracts';
import { and, eq } from 'drizzle-orm';
import { decide, type Principal } from '@pm/policy';
import { drawingRevisions } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { rfiAccess } from '../rfis/rfi.access.js';
import { RfiRepository } from '../rfis/rfi.repository.js';
import { submittalAccess } from '../submittals/submittal.access.js';
import { SubmittalRepository } from '../submittals/submittal.repository.js';
import { badReference, linkKindInvalid, sourceKindInvalid } from './decision.errors.js';
import type { DecisionCaller } from './decision.model.js';
import type { DecisionRepository } from './decision.repository.js';
import { CONTRACTING_PARTIES, type Draft } from './decision.rules.js';

const SOURCE_KINDS: readonly string[] = ['rfi', 'submittal', 'meeting_item', 'manual'];

type Readable = (
  tx: TenantTransaction,
  principal: Principal,
  projectId: string,
  id: string,
) => Promise<boolean>;

/**
 * Whether the person may view the record, by the rule of the module that owns it: row security
 * says which company holds it, the policy says whether this person reaches it (trade, place).
 */
const READABLE: Readonly<Record<string, Readable>> = {
  rfi: async (tx, principal, projectId, id) => {
    const record = await new RfiRepository().find(tx, projectId, id);
    return record !== null && rfiAccess(principal, projectId).mayView(record);
  },
  submittal: async (tx, principal, projectId, id) => {
    const record = await new SubmittalRepository().find(tx, projectId, id);
    return record !== null && submittalAccess(principal, projectId).mayView(record);
  },
  // The register is read without a trade or a place (design 02 §2.3); row security does the rest.
  drawing_revision: async (tx, principal, projectId, id) => {
    const { tenantId, orgId: ownerOrgId } = principal;
    const resource = { tenantId, projectId, ownerOrgId, dimensions: 'none' as const };
    const { effect } = decide({
      principal,
      permission: 'drawing:view',
      resource: { ...resource, resourceType: 'drawing_register' },
    });
    if (effect !== 'allow') return false;
    const [row] = await tx
      .select({ id: drawingRevisions.id })
      .from(drawingRevisions)
      .where(and(eq(drawingRevisions.projectId, projectId), eq(drawingRevisions.id, id)));
    return row !== undefined;
  },
};

/**
 * Refuses a record the person cannot view as a missing one (R4). Kinds whose module is not built
 * yet (minutes items, variations, deviations) have no readable record.
 */
export async function assertReadable(
  tx: TenantTransaction,
  principal: Principal,
  projectId: string,
  kind: string,
  id: string,
): Promise<void> {
  const readable = Object.hasOwn(READABLE, kind) ? READABLE[kind] : undefined;
  if (!(await readable?.(tx, principal, projectId, id))) throw badReference('record');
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
