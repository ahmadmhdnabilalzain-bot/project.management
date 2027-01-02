/** The statements of the tracker. Row security decides what each company is given. */
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { contract, contractParty } from '../contracts/persistence/schema.js';
import { organisations } from '../../platform/database/schema/organisations.js';
import { participants } from '../../platform/database/schema/participants.js';
import { projectMembers } from '../../platform/database/schema/project-members.js';
import { users } from '../../platform/database/schema/users.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { paymentClaim, paymentClaimStep } from './persistence/schema.js';

export type StoredClaim = typeof paymentClaim.$inferSelect;

const COMPANY = {
  organisationId: organisations.id,
  organisationName: organisations.legalNameEn,
  organisationNameAr: organisations.legalNameAr,
};

export interface Company {
  readonly organisationId: string;
  readonly organisationName: string;
  readonly organisationNameAr: string | null;
}

export async function findClaim(
  tx: TenantTransaction,
  claimId: string,
  { lock = false } = {},
): Promise<StoredClaim | undefined> {
  const query = tx.select().from(paymentClaim).where(eq(paymentClaim.id, claimId));
  const [found] = lock ? await query.for('update') : await query;
  return found;
}

/** Unpaid first, so that none drops off the end unseen; then the newest period first. */
export function listClaims(tx: TenantTransaction, limit: number): Promise<StoredClaim[]> {
  return tx
    .select()
    .from(paymentClaim)
    .orderBy(
      sql`(${paymentClaim.stage} = 'paid')`,
      desc(paymentClaim.periodTo),
      asc(paymentClaim.contractId),
      desc(paymentClaim.claimNo),
    )
    .limit(limit);
}

export interface ContractOfClaim {
  readonly reference: string;
  readonly kind: string;
  readonly contractor: (Company & { participantId: string }) | undefined;
  readonly employer: (Company & { participantId: string }) | undefined;
  /** By name; the first is the one the holder is named by. */
  readonly engineers: readonly (Company & { participantId: string })[];
}

/** The companies on each contract that have a part in a claim. */
export async function contractsOf(
  tx: TenantTransaction,
  contractIds: readonly string[],
): Promise<ReadonlyMap<string, ContractOfClaim>> {
  if (contractIds.length === 0) return new Map();
  const rows = await tx
    .select({
      contractId: contract.id,
      reference: contract.reference,
      kind: contract.kind,
      role: contractParty.role,
      participantId: participants.id,
      ...COMPANY,
    })
    .from(contract)
    .innerJoin(contractParty, eq(contractParty.contractId, contract.id))
    .innerJoin(participants, eq(participants.id, contractParty.participantId))
    .innerJoin(organisations, eq(organisations.id, participants.organisationId))
    .where(
      and(
        inArray(contract.id, [...contractIds]),
        inArray(contractParty.role, ['contractor', 'employer', 'engineer']),
      ),
    )
    .orderBy(asc(organisations.legalNameEn), asc(participants.id));
  const found = new Map<string, ContractOfClaim>();
  for (const { contractId, reference, kind, role, ...party } of rows) {
    const known = found.get(contractId) ?? {
      reference,
      kind,
      contractor: undefined,
      employer: undefined,
      engineers: [],
    };
    found.set(
      contractId,
      role === 'engineer'
        ? { ...known, engineers: [...known.engineers, party] }
        : { ...known, [role]: party },
    );
  }
  return found;
}

export async function companiesNamed(
  tx: TenantTransaction,
  ids: readonly string[],
): Promise<ReadonlyMap<string, Company>> {
  if (ids.length === 0) return new Map();
  const rows = await tx
    .select(COMPANY)
    .from(organisations)
    .where(inArray(organisations.id, [...new Set(ids)]));
  return new Map(rows.map((row) => [row.organisationId, row]));
}

export function stepsOf(tx: TenantTransaction, claimId: string) {
  return tx
    .select({
      seq: paymentClaimStep.seq,
      kind: paymentClaimStep.kind,
      stageFrom: paymentClaimStep.stageFrom,
      stageTo: paymentClaimStep.stageTo,
      actorOrgId: paymentClaimStep.actorOrgId,
      userName: users.displayName,
      note: paymentClaimStep.note,
      dueOn: paymentClaimStep.dueOn,
      correctsSeq: paymentClaimStep.correctsSeq,
      at: paymentClaimStep.at,
    })
    .from(paymentClaimStep)
    .innerJoin(users, eq(users.id, paymentClaimStep.actorUserId))
    .where(eq(paymentClaimStep.claimId, claimId))
    .orderBy(asc(paymentClaimStep.seq));
}

/** Serialises the numbering of one contract's claims until the transaction ends. */
export async function lockNumbering(tx: TenantTransaction, contractId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`claim:${contractId}`}, 0))`,
  );
}

export async function claimNumbers(
  tx: TenantTransaction,
  contractId: string,
): Promise<readonly number[]> {
  const rows = await tx
    .select({ claimNo: paymentClaim.claimNo })
    .from(paymentClaim)
    .where(eq(paymentClaim.contractId, contractId));
  return rows.map((row) => row.claimNo);
}

/** The client side and the consultants of a project, with a login: who else reads a claim. */
export async function readersOfProject(tx: TenantTransaction, projectId: string) {
  return tx
    .select({ organisationId: participants.organisationId, partyClass: participants.partyClass })
    .from(participants)
    .where(
      and(
        eq(participants.projectId, projectId),
        inArray(participants.partyClass, ['developer', 'consultant']),
        eq(participants.status, 'active'),
        eq(participants.accessMode, 'user'),
        sql`${participants.deletedAt} is null`,
      ),
    );
}

export async function activeCompanies(
  tx: TenantTransaction,
  projectId: string,
): Promise<readonly string[]> {
  const rows = await tx
    .select({ organisationId: participants.organisationId })
    .from(participants)
    .where(and(eq(participants.projectId, projectId), eq(participants.status, 'active')));
  return rows.map((row) => row.organisationId);
}

/** The people seated on the project for one company. */
export async function seatedUsers(
  tx: TenantTransaction,
  projectId: string,
  organisationId: string,
): Promise<readonly string[]> {
  const rows = await tx
    .select({ userId: projectMembers.userId })
    .from(projectMembers)
    .innerJoin(participants, eq(participants.id, projectMembers.participantId))
    .where(
      and(
        eq(projectMembers.projectId, projectId),
        eq(participants.organisationId, organisationId),
        sql`${projectMembers.deletedAt} is null`,
      ),
    );
  return rows.map((row) => row.userId);
}

/**
 * The unpaid claims, the one due longest ago first and so the latest one first; a claim nobody has
 * to act on by a day yet, last.
 */
export function unpaidByDueDate(tx: TenantTransaction, limit: number): Promise<StoredClaim[]> {
  return tx
    .select()
    .from(paymentClaim)
    .where(ne(paymentClaim.stage, 'paid'))
    .orderBy(
      sql`case when ${paymentClaim.stage} <> 'draft' then ${paymentClaim.dueOn} end asc nulls last`,
      desc(paymentClaim.periodTo),
      asc(paymentClaim.id),
    )
    .limit(limit);
}
