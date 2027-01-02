/**
 * Who sees and changes a non-conformance report. The tables are class WSH, so the database shows
 * every row to the whole project and this module narrows it (design 04 §2.2, RULINGS §32):
 *
 * - a **draft** stays with the company that wrote it and the consultant that will issue it;
 * - once issued it is read by those two, the company that answers, the company that is
 *   responsible, the other main consultants and the client side;
 * - every reading is ANDed with `ncr:view` for the report's trade and place.
 */
import type { Permission, Principal } from '@pm/policy';
import { may } from '../inspections/inspection.access.js';

export interface NcrAttributes {
  readonly status: string;
  readonly issuerOrgId: string;
  readonly reviewerOrgId: string;
  readonly respondingOrgId: string | null;
  readonly responsibleOrgId: string;
  readonly disciplineCode: string;
  readonly locationPath: string | null;
  readonly raisedBy: string;
}

const MAIN_CONSULTANTS: ReadonlySet<string> = new Set([
  'lead_consultant',
  'supervision_consultant',
]);

const readsEveryIssued = (principal: Principal): boolean =>
  principal.partyType === 'developer' || MAIN_CONSULTANTS.has(principal.partyTypeId ?? '');

/** `ncr:close` is maker-checker (R-54): the raiser is its maker. */
export const mayOnNcr = (
  principal: Principal,
  projectId: string,
  permission: Permission,
  ncr: Pick<NcrAttributes, 'issuerOrgId' | 'disciplineCode' | 'locationPath' | 'raisedBy'>,
): boolean =>
  may(principal, projectId, permission, {
    ownerOrgId: ncr.issuerOrgId,
    disciplineCode: ncr.disciplineCode,
    locationPath: ncr.locationPath,
    createdBy: ncr.raisedBy,
  });

export function seesNcr(principal: Principal, projectId: string, ncr: NcrAttributes): boolean {
  if (!mayOnNcr(principal, projectId, 'ncr:view', ncr)) return false;
  const own = principal.orgId;
  if (own === ncr.issuerOrgId || own === ncr.reviewerOrgId) return true;
  if (ncr.status === 'draft') return false;
  return own === ncr.respondingOrgId || own === ncr.responsibleOrgId || readsEveryIssued(principal);
}

/** A code no role can hold: it stands for "a trade the caller has no limit to". */
const ANOTHER_DISCIPLINE = 'another discipline';

/** `seesNcr` in the terms a query can filter on. */
export interface NcrReach {
  readonly organisationId: string;
  readonly readsEveryIssued: boolean;
  /** Per trade the caller's roles name, the places they reach. */
  readonly own: ReadonlyMap<string, readonly string[]>;
  /** The places they reach for every other trade. */
  readonly other: readonly string[];
}

export function ncrReachOf(
  principal: Principal,
  projectId: string,
  places: readonly { readonly id: string; readonly path: string }[],
): NcrReach {
  const at = (disciplineCode: string): readonly string[] =>
    places
      .filter(({ path }) =>
        mayOnNcr(principal, projectId, 'ncr:view', {
          issuerOrgId: principal.orgId,
          disciplineCode,
          locationPath: path,
          raisedBy: principal.userId,
        }),
      )
      .map((place) => place.id);
  const codes = new Set(
    principal.assignments.flatMap((a) => (a.disciplines === 'all' ? [] : (a.disciplines ?? []))),
  );
  return {
    organisationId: principal.orgId,
    readsEveryIssued: readsEveryIssued(principal),
    own: new Map([...codes].map((code) => [code, at(code)])),
    other: at(ANOTHER_DISCIPLINE),
  };
}
