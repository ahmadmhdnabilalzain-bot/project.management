/**
 * Who is told of a delay alert (design §4.3, L-039). It names the people by company and role only;
 * whether a named person may see the alert is decided by `alertVisibility` on top of this.
 */
import type { PARTY_TYPES } from '@pm/contracts';
import type { RoleId } from '@pm/policy';
import type { SubjectType } from './alert.repository.js';

export type PartyTypeKey = (typeof PARTY_TYPES)[number];

export interface Seat {
  readonly organisationId: string;
  /** The company's party type on the project, not its class. */
  readonly partyType: PartyTypeKey;
  readonly roles: readonly RoleId[];
}

export interface AlertedSubject {
  readonly subjectType: SubjectType;
  readonly responsibleOrgId: string | null;
  /** The responsible party is a subcontractor: then the client's side hears of it too (L-039). */
  readonly bySubcontractor: boolean;
}

const SUPERVISORS: ReadonlySet<RoleId> = new Set([
  'resident_engineer',
  'lead_consultant_design_manager',
]);
const SITE_LEADS: ReadonlySet<RoleId> = new Set(['project_manager', 'site_engineer', 'foreman']);
const PLANNERS: ReadonlySet<RoleId> = new Set(['project_manager', 'planner']);
const MANAGERS: ReadonlySet<RoleId> = new Set(['project_manager']);
const CLIENT: ReadonlySet<RoleId> = new Set(['developer_representative']);

const holds = (seat: Seat, roles: ReadonlySet<RoleId>): boolean =>
  seat.roles.some((role) => roles.has(role));

const clientSide = (seat: Seat): boolean => seat.partyType === 'pmc' || holds(seat, CLIENT);

export function isTold(seat: Seat, subject: AlertedSubject): boolean {
  const mainContractor = seat.partyType === 'main_contractor';
  if (subject.subjectType === 'leaf') {
    return (
      (seat.organisationId === subject.responsibleOrgId && holds(seat, SITE_LEADS)) ||
      (mainContractor && holds(seat, PLANNERS)) ||
      (subject.bySubcontractor && (clientSide(seat) || holds(seat, SUPERVISORS)))
    );
  }
  if (clientSide(seat) || holds(seat, SUPERVISORS)) return true;
  return mainContractor && holds(seat, MANAGERS);
}
