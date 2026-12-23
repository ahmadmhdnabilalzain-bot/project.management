import { MAX_SESSION_PROJECTS } from '@pm/contracts';
import { and, asc, eq, inArray, isNull, type SQL } from 'drizzle-orm';
import { notOnlyOnRecord } from '../../../platform/authz/index.js';
import {
  findLocationPaths,
  findLocationPathsByProject,
} from '../../../platform/database/location-paths.js';
import {
  memberships,
  organisationMemberRoles,
  organisations,
  participants,
  projectMemberRoles,
  projectMembers,
  projects,
  users,
} from '../../../platform/database/schema/index.js';
import { RECORD_ONLY_TYPES } from '../../../platform/database/schema/tenancy-enums.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Participation } from '../domain/participation.js';
import { locationIdsOf } from '../domain/role-conditions.js';

/** The columns that decide whether a seat gives access, joined once for every reader. */
function seatQuery(tx: TenantTransaction, userId: string, only?: SQL) {
  return (
    tx
      .select({
        memberId: projectMembers.id,
        projectId: projects.id,
        projectName: projects.name,
        projectCode: projects.code,
        participantId: participants.id,
        organisationId: participants.organisationId,
        tenantOwned: organisations.tenantOwned,
        partyType: participants.partyType,
        accessMode: participants.accessMode,
        participantStatus: participants.status,
        membershipStatus: memberships.status,
      })
      .from(projectMembers)
      .innerJoin(projects, eq(projects.id, projectMembers.projectId))
      .innerJoin(
        participants,
        and(eq(participants.id, projectMembers.participantId), isNull(participants.deletedAt)),
      )
      // A deleted company gives no access, on any route.
      .innerJoin(
        organisations,
        and(eq(organisations.id, participants.organisationId), isNull(organisations.deletedAt)),
      )
      .leftJoin(
        memberships,
        and(
          eq(memberships.userId, projectMembers.userId),
          eq(memberships.organisationId, participants.organisationId),
          isNull(memberships.deletedAt),
        ),
      )
      .where(and(eq(projectMembers.userId, userId), isNull(projectMembers.deletedAt), only))
      .orderBy(asc(projects.name), asc(projects.id))
  );
}

export interface StoredProfile {
  readonly displayName: string;
  readonly locale: string;
  readonly organisations: readonly { readonly organisationId: string; readonly name: string }[];
}

export interface StoredCompanyGrant {
  readonly tenantOwned: boolean;
  /** The company's own party types that can sign in. */
  readonly partyTypes: readonly string[];
  /** Empty for a guest company that has no appointment in force (RULINGS 29). */
  readonly roleKeys: readonly string[];
  /** A guest company whose every appointment in force is suspended: it reads and changes nothing. */
  readonly suspended: boolean;
  /** A guest company with no appointment in force: its roles do not count yet (RULINGS 29). */
  readonly awaitingAppointment?: true;
}

/** Reads the caller's seat under row-level security. Run inside `withTenant`. */
export class ParticipationRepository {
  findLocationPaths(
    tx: TenantTransaction,
    projectId: string,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    return findLocationPaths(tx, projectId, ids);
  }

  /** The live seat of the user on the project, or `null`. A user has at most one. */
  async findSeat(
    tx: TenantTransaction,
    tenantId: string,
    userId: string,
    projectId: string,
  ): Promise<Omit<Participation, 'locationPaths'> | null> {
    const [seat] = await seatQuery(tx, userId, eq(projectMembers.projectId, projectId)).limit(1);
    if (seat === undefined) {
      return null;
    }
    const roles = await this.findRoles(tx, seat.memberId);
    const {
      memberId: _memberId,
      projectName: _projectName,
      projectCode: _projectCode,
      ...fields
    } = seat;
    return { tenantId, userId, ...fields, roles };
  }

  /** The seat with the current paths of the locations its roles name, ready for the factory. */
  async loadParticipation(
    tx: TenantTransaction,
    tenantId: string,
    userId: string,
    projectId: string,
  ): Promise<Participation | null> {
    const seat = await this.findSeat(tx, tenantId, userId, projectId);
    if (seat === null) return null;
    const ids = locationIdsOf(seat.roles);
    return { ...seat, locationPaths: await this.findLocationPaths(tx, projectId, ids) };
  }

  /** The live seats of the user for one company, without roles: whether each gives access is the factory's call. */
  listSeats(tx: TenantTransaction, userId: string, organisationId: string) {
    // One more than the bound, so that the caller can tell a full list from a cut one.
    return seatQuery(tx, userId, eq(participants.organisationId, organisationId)).limit(
      MAX_SESSION_PROJECTS + 1,
    );
  }

  /** Every seat of the user for one company, each with its roles, ready for the factory. */
  async listParticipations(
    tx: TenantTransaction,
    tenantId: string,
    userId: string,
    organisationId: string,
  ): Promise<Participation[]> {
    const seats = await this.listSeats(tx, userId, organisationId);
    if (seats.length === 0) return [];
    const rows = await tx
      .select({
        memberId: projectMemberRoles.projectMemberId,
        roleKey: projectMemberRoles.roleKey,
        abacConditions: projectMemberRoles.abacConditions,
      })
      .from(projectMemberRoles)
      .where(
        inArray(
          projectMemberRoles.projectMemberId,
          seats.map((seat) => seat.memberId),
        ),
      );
    const roles = Map.groupBy(rows, (row) => row.memberId);
    const paths = await findLocationPathsByProject(
      tx,
      seats.map((seat) => seat.projectId),
      locationIdsOf(rows),
    );
    return seats.map(({ memberId, projectName: _name, projectCode: _code, ...seat }) => ({
      tenantId,
      userId,
      ...seat,
      roles: (roles.get(memberId) ?? []).map(({ memberId: _memberId, ...role }) => role),
      locationPaths: paths.get(seat.projectId) ?? new Map<string, string>(),
    }));
  }

  private findRoles(tx: TenantTransaction, memberId: string) {
    return tx
      .select({
        roleKey: projectMemberRoles.roleKey,
        abacConditions: projectMemberRoles.abacConditions,
      })
      .from(projectMemberRoles)
      .where(eq(projectMemberRoles.projectMemberId, memberId));
  }

  /** What a header names a project by. */
  async findProjectLabel(
    tx: TenantTransaction,
    projectId: string,
  ): Promise<{ readonly name: string; readonly code: string | null } | null> {
    const [row] = await tx
      .select({ name: projects.name, code: projects.code })
      .from(projects)
      .where(eq(projects.id, projectId));
    return row ?? null;
  }

  /** What a member holds in one company: its mark, its party types with a login, the roles. */
  async findCompanyGrant(
    tx: TenantTransaction,
    userId: string,
    organisationId: string,
  ): Promise<StoredCompanyGrant | null> {
    const rows = await tx
      .select({
        tenantOwned: organisations.tenantOwned,
        partyTypes: organisations.partyTypes,
        roleKey: organisationMemberRoles.roleKey,
      })
      .from(memberships)
      .innerJoin(
        organisations,
        and(eq(organisations.id, memberships.organisationId), isNull(organisations.deletedAt)),
      )
      .leftJoin(organisationMemberRoles, eq(organisationMemberRoles.membershipId, memberships.id))
      .where(
        and(
          eq(memberships.userId, userId),
          eq(memberships.organisationId, organisationId),
          eq(memberships.status, 'active'),
          isNull(memberships.deletedAt),
          notOnlyOnRecord,
        ),
      );
    const [first] = rows;
    if (first === undefined) return null;
    const recordOnly: readonly string[] = RECORD_ONLY_TYPES;
    // The host company needs no appointment to run its own installation.
    const appointments = first.tenantOwned
      ? []
      : await this.appointmentStatuses(tx, organisationId);
    const counts = first.tenantOwned || appointments.length > 0;
    return {
      tenantOwned: first.tenantOwned,
      partyTypes: first.partyTypes.filter((type) => !recordOnly.includes(type)),
      roleKeys: counts ? rows.flatMap((row) => (row.roleKey === null ? [] : [row.roleKey])) : [],
      suspended: appointments.length > 0 && appointments.every((status) => status === 'suspended'),
      // Only somebody who holds a role has one that is waiting; anybody else is answered as before.
      ...(counts || rows.every((row) => row.roleKey === null) ? {} : { awaitingAppointment: true }),
    };
  }

  /** The company's appointments in force on any project: active or suspended, with a login. */
  private async appointmentStatuses(
    tx: TenantTransaction,
    organisationId: string,
  ): Promise<string[]> {
    const rows = await tx
      .select({ status: participants.status })
      .from(participants)
      .where(
        and(
          eq(participants.organisationId, organisationId),
          inArray(participants.status, ['active', 'suspended']),
          eq(participants.accessMode, 'user'),
          isNull(participants.deletedAt),
        ),
      );
    return rows.map((row) => row.status);
  }

  /** The user's own name, language and active company memberships, or `null` once removed. */
  async findProfile(tx: TenantTransaction, userId: string): Promise<StoredProfile | null> {
    const [user] = await tx
      .select({ displayName: users.displayName, locale: users.locale })
      .from(users)
      .where(and(eq(users.id, userId), isNull(users.deletedAt)));
    if (user === undefined) return null;
    const rows = await tx
      .select({ organisationId: organisations.id, name: organisations.legalNameEn })
      .from(memberships)
      .innerJoin(
        organisations,
        and(eq(organisations.id, memberships.organisationId), isNull(organisations.deletedAt)),
      )
      .where(
        and(
          eq(memberships.userId, userId),
          eq(memberships.status, 'active'),
          isNull(memberships.deletedAt),
          // A company on record only has no login (L-061), so it is never acted for.
          notOnlyOnRecord,
        ),
      )
      .orderBy(asc(organisations.legalNameEn), asc(organisations.id));
    return { ...user, organisations: rows };
  }
}
