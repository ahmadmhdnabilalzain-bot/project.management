/**
 * Who sees and changes a snag. The tables are class WSH, so the database shows every row to the
 * whole project and this module narrows it: `snag:view` for the trade and place. Subcontractors
 * have no sign-in (L-061), so there is no view of one company's snags alone.
 */
import { disciplineKey, distinctDisciplines, type Permission, type Principal } from '@pm/policy';
import { may } from '../inspections/inspection.access.js';

export interface SnagAttributes {
  readonly ownerOrgId: string;
  readonly disciplineCode: string;
  readonly locationPath: string | null;
}

export const mayOnSnag = (
  principal: Principal,
  projectId: string,
  permission: Permission,
  snag: Pick<SnagAttributes, 'ownerOrgId' | 'disciplineCode' | 'locationPath'>,
): boolean =>
  may(principal, projectId, permission, {
    ownerOrgId: snag.ownerOrgId,
    disciplineCode: snag.disciplineCode,
    locationPath: snag.locationPath,
  });

export const seesSnag = (principal: Principal, projectId: string, snag: SnagAttributes): boolean =>
  mayOnSnag(principal, projectId, 'snag:view', snag);

/** A code no role can hold: it stands for "a trade the caller has no limit to". */
const ANOTHER_DISCIPLINE = 'another discipline';

/** The trades the caller's limits name, spelt as a record stores them. */
const namedDisciplines = (principal: Principal): ReadonlySet<string> =>
  new Set(
    principal.assignments.flatMap((a) =>
      a.disciplines === 'all' ? [] : (a.disciplines ?? []).map(disciplineKey),
    ),
  );

/** Whether the caller may log a snag of some trade at this place: what a list of it asks. */
export const mayLogAt = (principal: Principal, projectId: string, locationPath: string): boolean =>
  [...namedDisciplines(principal), ANOTHER_DISCIPLINE].some((disciplineCode) =>
    mayOnSnag(principal, projectId, 'snag:create', {
      ownerOrgId: principal.orgId,
      disciplineCode,
      locationPath,
    }),
  );

/** The trades offered to whoever logs, and those each place takes where not every one. */
export function loggableAt(
  principal: Principal,
  projectId: string,
  projectCodes: readonly string[],
) {
  const named = namedDisciplines(principal);
  const codes = distinctDisciplines([...projectCodes, ...named].map(disciplineKey)).sort();
  const logs = (disciplineCode: string, locationPath: string) =>
    mayOnSnag(principal, projectId, 'snag:create', {
      ownerOrgId: principal.orgId,
      disciplineCode,
      locationPath,
    });
  /** `undefined`: any trade at this place. */
  const only = (path: string): string[] | undefined =>
    logs(ANOTHER_DISCIPLINE, path) ? undefined : codes.filter((code) => logs(code, path));
  const anyDiscipline = principal.assignments.some((a) => a.disciplines === 'all');
  const own = distinctDisciplines([...named].map(disciplineKey)).sort();
  return { anyDiscipline, disciplines: anyDiscipline ? codes : own, only };
}

/** `seesSnag` in the terms a query can filter on. */
export interface SnagReach {
  /** Per trade the caller's roles name, the places they reach. */
  readonly own: ReadonlyMap<string, readonly string[]>;
  /** The places they reach for every other trade. */
  readonly other: readonly string[];
}

export function snagReachOf(
  principal: Principal,
  projectId: string,
  places: readonly { readonly id: string; readonly path: string }[],
): SnagReach {
  const at = (disciplineCode: string): readonly string[] =>
    places
      .filter(({ path }) =>
        mayOnSnag(principal, projectId, 'snag:view', {
          ownerOrgId: principal.orgId,
          disciplineCode,
          locationPath: path,
        }),
      )
      .map((place) => place.id);
  const codes = namedDisciplines(principal);
  return {
    own: new Map([...codes].map((code) => [code, at(code)])),
    other: at(ANOTHER_DISCIPLINE),
  };
}
