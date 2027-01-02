/**
 * Who reaches an observation. Two questions, both must pass: is the caller's company within reach
 * of the row (the client side, the consultants and the main contractor see the project's; any other
 * company sees what it raised or was assigned), and does the person's role allow the action where
 * the observation sits.
 */
import { BLOCKER_OVERSIGHT_PARTY_TYPES, type PartyType } from '@pm/contracts';
import {
  decide,
  disciplineKey,
  type Permission,
  type Principal,
  type ResourceContext,
} from '@pm/policy';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { locationNodes } from '../../platform/database/schema/project-structure.js';
import { participants } from '../../platform/database/schema/participants.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

/**
 * The readings the policy decides on. Company reach is settled first, so the caller's company is
 * given as the assigned one. An observation has no discipline, so it concerns everyone at its
 * place: a discipline-limited role reads it once per discipline of its own.
 */
export function observationResources(
  principal: Principal,
  projectId: string,
  locationPath?: string,
): readonly ResourceContext[] {
  const base: ResourceContext = {
    tenantId: principal.tenantId,
    projectId,
    ownerOrgId: principal.orgId,
    assignedOrgId: principal.orgId,
    ...(locationPath === undefined ? {} : { locationPath }),
  };
  const disciplines = principal.assignments.flatMap((a) => a.disciplines ?? []).map(disciplineKey);
  return [base, ...[...new Set(disciplines)].map((discipline) => ({ ...base, discipline }))];
}

export function may(
  principal: Principal,
  projectId: string,
  permission: Permission,
  locationPath: string,
): boolean {
  return observationResources(principal, projectId, locationPath).some(
    (resource) => decide({ principal, permission, resource }).effect === 'allow',
  );
}

/** The first reading the role allows at these places, else the first, which the caller refuses. */
export function reading(
  principal: Principal,
  projectId: string,
  permission: Permission,
  ...places: readonly (string | undefined)[]
): ResourceContext | undefined {
  const readings = places.flatMap((path) => observationResources(principal, projectId, path));
  return (
    readings.find((resource) => decide({ principal, permission, resource }).effect === 'allow') ??
    readings[0]
  );
}

/** For the guard, which has no single place: the first reading allowed anywhere in the project. */
export function anywhere(
  principal: Principal,
  projectId: string,
  permission: Permission,
): ResourceContext | undefined {
  const places = principal.assignments.flatMap((a) => a.locationPrefixes ?? []);
  return reading(principal, projectId, permission, undefined, ...places);
}

/** Whether the company sees every observation of the project. */
export async function oversees(
  tx: TenantTransaction,
  projectId: string,
  orgId: string,
): Promise<boolean> {
  const rows = await tx
    .select({ partyType: participants.partyType, status: participants.status })
    .from(participants)
    .where(
      and(
        eq(participants.projectId, projectId),
        eq(participants.organisationId, orgId),
        inArray(participants.status, ['active', 'suspended']),
        isNull(participants.deletedAt),
      ),
    );
  // A suspended appointment never adds reach to a company that is active in another one.
  const active = rows.filter((row) => row.status === 'active');
  const counted = active.length > 0 ? active : rows;
  return counted.some((row) => BLOCKER_OVERSIGHT_PARTY_TYPES.includes(row.partyType as PartyType));
}

export async function placePath(
  tx: TenantTransaction,
  projectId: string,
  locationNodeId: string,
): Promise<string | undefined> {
  const [node] = await tx
    .select({ path: locationNodes.path })
    .from(locationNodes)
    .where(and(eq(locationNodes.projectId, projectId), eq(locationNodes.id, locationNodeId)));
  return node?.path;
}
