/**
 * What the services of a company's people share: who acts, how a company is found, how access is
 * taken away, and one page of a list.
 */
import { PROBLEM_CODES } from '@pm/contracts';
import type { CompanyRoleId } from '@pm/policy';
import { sql } from 'drizzle-orm';
import type { PinoLogger } from 'nestjs-pino';
import { z } from 'zod';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError, type DomainProblemCode } from '../../../platform/errors/domain-error.js';
import type { CursorList, CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import type { ListQuery } from '@pm/contracts';
import { TenancyNotFoundError } from '../domain/tenancy.errors.js';
import type {
  CompanyPeopleRepository,
  CompanyRow,
} from '../repositories/company-people.repository.js';
import type { UserRepository } from '../repositories/user.repository.js';
import type { StaffRoleRemoval } from './staff-role-removal.js';

/** Who is acting: always the session's, never the request's. */
export interface PeopleActor {
  readonly tenantId: string;
  readonly userId: string;
  readonly orgId: string;
  /** The host company's `tenant_admin`. */
  readonly isHostAdmin: boolean;
  /** Acts for the company that owns the installation, whatever the role. */
  readonly isHostCompany: boolean;
}

export const cursorList = (name: string, sort: string): CursorList<string> => ({
  name,
  sort,
  position: z.uuid(),
});

export const refused = (
  message: string,
  code: DomainProblemCode = PROBLEM_CODES.forbidden,
): DomainError => new DomainError(code, 403, message);

/** Roles that only the host administrator may invite into, renew or take away. */
const HOST_ADMIN_MANAGED: readonly CompanyRoleId[] = ['tenant_admin', 'read_only_auditor'];

export async function requireCompany(
  people: CompanyPeopleRepository,
  tx: TenantTransaction,
  companyId: string,
): Promise<CompanyRow> {
  const row = await people.company(tx, companyId);
  if (row === undefined) throw new TenancyNotFoundError('Company');
  return row;
}

/** Two changes to who administers a company take turns, so that one is always left. */
export async function lockMembers(tx: TenantTransaction, companyId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`pm.company.members:${companyId}`}, 0))`,
  );
}

/** The member's company roles, once the actor may take the person out. */
export async function requireMayRemove(
  people: CompanyPeopleRepository,
  tx: TenantTransaction,
  actor: PeopleActor,
  membershipId: string,
  refusal = "Only the host's administrator removes this person.",
): Promise<CompanyRoleId[]> {
  const roles = await people.roles(tx, membershipId);
  if (!actor.isHostAdmin && roles.some((role) => HOST_ADMIN_MANAGED.includes(role))) {
    throw refused(refusal);
  }
  return roles;
}

export interface AccessWriters {
  readonly people: CompanyPeopleRepository;
  readonly users: UserRepository;
  readonly staffRoles: StaffRoleRemoval;
  readonly audit: AuditWriter;
  readonly logger: Pick<PinoLogger, 'info'>;
}

export async function recordAccessChange(
  { audit, logger }: Pick<AccessWriters, 'audit' | 'logger'>,
  tx: TenantTransaction,
  actor: PeopleActor,
  change: {
    readonly action: 'invitation.withdrawn' | 'membership.removed' | 'project_member.ended';
    readonly recordType: 'user_invitation' | 'membership' | 'project_member';
    readonly recordId: string;
    /** Ids and role keys: who, in which company, and what they held. */
    readonly after: Readonly<Record<string, unknown>>;
  },
): Promise<void> {
  const { action, recordType, recordId, after } = change;
  await audit.record(tx, {
    actorType: 'user',
    actorId: actor.userId,
    action,
    recordType,
    recordId,
    after,
  });
  logger.info(
    { tenantId: actor.tenantId, actorUserId: actor.userId, recordId, action },
    'Access to a company changed',
  );
}

/**
 * Ends a membership, with the person's seats through the company and their roles in it.
 * With no company left the person leaves the installation, login included.
 */
export async function endMember(
  writers: AccessWriters,
  tx: TenantTransaction,
  actor: PeopleActor,
  member: {
    readonly companyId: string;
    readonly membershipId: string;
    readonly userId: string;
  },
): Promise<void> {
  const { people, users, staffRoles } = writers;
  const { companyId, membershipId, userId } = member;
  const companyRoles = await people.roles(tx, membershipId);
  for (const seat of await people.seatsOf(tx, userId, companyId)) {
    await people.endSeat(tx, seat.projectMemberId, actor.userId);
    await recordAccessChange(writers, tx, actor, {
      action: 'project_member.ended',
      recordType: 'project_member',
      recordId: seat.projectMemberId,
      after: { userId, organisationId: companyId, projectId: seat.projectId },
    });
  }
  const context = { tenantId: actor.tenantId, actorUserId: actor.userId };
  await staffRoles.removeAllOfMembership(tx, context, membershipId, userId);
  await people.endMembership(tx, membershipId, actor.userId);
  if (!(await people.isMemberElsewhere(tx, userId, companyId))) {
    const current = await users.findUserById(tx, userId);
    await users.softDelete(tx, userId);
    if (current?.identityId != null) await users.unregisterIdentity(tx, current.identityId);
  }
  await recordAccessChange(writers, tx, actor, {
    action: 'membership.removed',
    recordType: 'membership',
    recordId: membershipId,
    after: { userId, organisationId: companyId, companyRoles },
  });
}

/** One page of a list and its signed cursor. */
export async function readPage<T>(
  { database, cursors }: { database: Database; cursors: CursorSigner },
  list: {
    readonly cursor: CursorList<string>;
    readonly tenantId: string;
    readonly filters: Readonly<Record<string, string | undefined>>;
    readonly query: ListQuery;
    readonly positionOf: (item: T) => string;
  },
  read: (tx: TenantTransaction, page: { after: string | undefined; limit: number }) => Promise<T[]>,
) {
  const { cursor, tenantId, filters, query, positionOf } = list;
  const scope = { tenantId, filters };
  const after =
    query.cursor === undefined ? undefined : cursors.decode(cursor, scope, query.cursor);
  const found = await database.withTenant(tenantId, (tx) =>
    read(tx, { after, limit: query.limit + 1 }),
  );
  const data = found.slice(0, query.limit);
  const last = data.at(-1);
  const nextCursor =
    found.length > query.limit && last !== undefined
      ? cursors.encode(cursor, scope, positionOf(last))
      : null;
  return { data, page: { limit: query.limit, nextCursor } };
}

export function requireHostAdmin(actor: PeopleActor): void {
  if (!actor.isHostAdmin) {
    throw new DomainError(
      PROBLEM_CODES.forbidden,
      403,
      "Only the host's administrator sets a project up.",
    );
  }
}
