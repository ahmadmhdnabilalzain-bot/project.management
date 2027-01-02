import { createInspectionRequestSchema, type InspectionChoices } from '@pm/contracts';
import {
  decide,
  disciplineKey,
  distinctDisciplines,
  type Permission,
  type Principal,
  type ResourceContext,
} from '@pm/policy';
import { inspectionVisibilityWithin, type InspectionVisibility } from '../inspection-visibility.js';

export type InspectionKind = 'work' | 'material';

/** A material inspection asks the `mir:*` twin of each `wir:*` right. */
export const permissionOf = (permission: Permission, kind: InspectionKind = 'work'): Permission =>
  kind === 'material' ? (permission.replace(/^wir:/, 'mir:') as Permission) : permission;

/** The workflow, audit and numbering name of a request. */
export const recordTypeOf = (kind: InspectionKind = 'work'): 'wir' | 'mir' =>
  kind === 'material' ? 'mir' : 'wir';

/** What the policy and the visibility rule read of one request. */
export interface InspectionAttributes {
  readonly kind?: InspectionKind;
  readonly ownerOrgId: string;
  readonly counterpartOrgId: string | null;
  readonly disciplineCode: string;
  readonly locationPath: string | null;
  readonly status?: string;
  /** Who created it: `wir:inspect` is maker-checker (R-54) and fails closed without makers. */
  readonly createdBy?: string;
}

type Judged = Pick<
  InspectionAttributes,
  'kind' | 'ownerOrgId' | 'disciplineCode' | 'locationPath' | 'createdBy'
>;

export function inspectionResource(
  principal: Principal,
  projectId: string,
  record: Judged,
): ResourceContext {
  return {
    tenantId: principal.tenantId,
    projectId,
    ownerOrgId: record.ownerOrgId,
    // Which companies reach a request is settled by the visibility rule; the policy narrows by
    // trade and location.
    assignedOrgId: principal.orgId,
    discipline: record.disciplineCode,
    makerUserIds: record.createdBy === undefined ? [] : [record.createdBy],
    ...(record.locationPath === null ? {} : { locationPath: record.locationPath }),
  };
}

export const may = (
  principal: Principal,
  projectId: string,
  permission: Permission,
  record: Judged,
): boolean => {
  // R-54: nobody inspects what they created. The policy catalogue lists `wir:inspect` among the
  // separated duties and not `mir:inspect`, so the material twin is refused here.
  const ownWork = permission === 'wir:inspect' && record.createdBy === principal.userId;
  if (ownWork) return false;
  return (
    decide({
      principal,
      permission: permissionOf(permission, record.kind),
      resource: inspectionResource(principal, projectId, record),
    }).effect === 'allow'
  );
};

/** The consultants that read every sent request of the project (RULINGS §32). */
const MAIN_CONSULTANTS: ReadonlySet<string> = new Set([
  'lead_consultant',
  'supervision_consultant',
]);

const callerOf = (principal: Principal) => ({
  organisationId: principal.orgId,
  clientSide: principal.partyType === 'developer',
  mainConsultant: MAIN_CONSULTANTS.has(principal.partyTypeId ?? ''),
});

export function visibilityOf(
  principal: Principal,
  projectId: string,
  record: InspectionAttributes,
): InspectionVisibility {
  const canView = may(principal, projectId, 'wir:view', record);
  return inspectionVisibilityWithin({ canView, inScope: canView }, callerOf(principal), {
    ownerOrgId: record.ownerOrgId,
    counterpartOrgId: record.counterpartOrgId,
    packageOrgId: null,
    unsent: record.counterpartOrgId === null,
    redraft: record.counterpartOrgId !== null && record.status === 'draft',
  });
}

/** For a route that names no record: may the caller do this anywhere in the project. */
export function anywhereResource(
  principal: Principal,
  projectId: string,
  permission: Permission,
): ResourceContext {
  const base = {
    tenantId: principal.tenantId,
    projectId,
    ownerOrgId: principal.orgId,
    assignedOrgId: principal.orgId,
    // No record yet, so nobody has made it.
    makerUserIds: [],
  };
  const paths = [undefined, ...principal.assignments.flatMap((a) => a.locationPrefixes ?? [])];
  const disciplines = [undefined, ...principal.assignments.flatMap((a) => a.disciplines ?? [])];
  const readings: ResourceContext[] = paths.flatMap((locationPath) =>
    disciplines.map((discipline) => ({
      ...base,
      ...(locationPath === undefined ? {} : { locationPath }),
      ...(discipline === undefined ? {} : { discipline }),
    })),
  );
  const allowed = readings.find(
    (resource) => decide({ principal, permission, resource }).effect === 'allow',
  );
  return allowed ?? base;
}

/** A code no role can hold: it stands for "a trade the caller has no limit to". */
const ANOTHER_DISCIPLINE = 'another discipline';

/** The places at which requests of each trade are inside the caller's scope. */
export interface InspectionReach {
  readonly organisationId: string;
  readonly clientSide: boolean;
  readonly mainConsultant: boolean;
  /** Per trade the caller's roles name, the places they reach. */
  readonly own: ReadonlyMap<string, readonly string[]>;
  /** The places they reach for every other trade. */
  readonly other: readonly string[];
}

/** The single-record check (`wir:view`), applied to every place and trade a row can have. */
export function reachOf(
  principal: Principal,
  projectId: string,
  places: readonly { readonly id: string; readonly path: string }[],
  kind: InspectionKind = 'work',
): InspectionReach {
  const at = (disciplineCode: string): readonly string[] =>
    places
      .filter(({ path }) =>
        may(principal, projectId, 'wir:view', {
          kind,
          ownerOrgId: principal.orgId,
          disciplineCode,
          locationPath: path,
        }),
      )
      .map((place) => place.id);
  const codes = new Set(
    principal.assignments.flatMap((a) =>
      a.disciplines === 'all' ? [] : (a.disciplines ?? []).map(disciplineKey),
    ),
  );
  return {
    ...callerOf(principal),
    own: new Map([...codes].map((code) => [code, at(code)])),
    other: at(ANOTHER_DISCIPLINE),
  };
}

/** A code the create request accepts: a limit may be typed as one that no save can name. */
const isSendable = (code: string): boolean =>
  createInspectionRequestSchema.shape.disciplineCode.safeParse(code).success;

/**
 * Which of the offered trades may be raised at one place, judged as the save judges it; `undefined`
 * where the caller has no limit there. Two roles may each allow another trade at another place.
 */
export function disciplinesAt(
  principal: Principal,
  projectId: string,
  locationPath: string,
  offered: readonly string[],
  kind: InspectionKind = 'work',
): string[] | undefined {
  const raises = (disciplineCode: string): boolean =>
    may(principal, projectId, 'wir:create', {
      kind,
      ownerOrgId: principal.orgId,
      disciplineCode,
      locationPath,
    });
  return raises(ANOTHER_DISCIPLINE) ? undefined : offered.filter(raises);
}

/**
 * What to offer someone who raises a request, each code as it will be stored. A limited caller gets
 * their own codes. Anyone else may raise any discipline: they get the codes the project's
 * appointments use as well.
 */
export function raisableDisciplines(
  principal: Principal,
  projectId: string,
  projectCodes: readonly string[],
  kind: InspectionKind = 'work',
): { disciplines: string[]; anyDiscipline: boolean } {
  const raises = (discipline: string): boolean =>
    [undefined, ...principal.assignments.flatMap((a) => a.locationPrefixes ?? [])].some(
      (locationPath) =>
        decide({
          principal,
          permission: permissionOf('wir:create', kind),
          resource: {
            ...anywhereResource(principal, projectId, permissionOf('wir:create', kind)),
            discipline,
            ...(locationPath === undefined ? {} : { locationPath }),
          },
        }).effect === 'allow',
    );
  const listed = principal.assignments.flatMap((a) =>
    a.disciplines === 'all' ? [] : (a.disciplines ?? []),
  );
  const anyDiscipline = raises(ANOTHER_DISCIPLINE);
  // A limit may name a trade the appointments do not, beside another that takes any: it stays.
  const own = listed.filter(raises);
  const codes = anyDiscipline ? [...projectCodes, ...own] : own;
  return {
    disciplines: distinctDisciplines(codes.map(disciplineKey).filter(isSendable)).sort(),
    anyDiscipline,
  };
}

/** A material submittal, with what a right over it is decided on. */
export interface NamedSubmittal {
  readonly id: string;
  readonly ref: string | null;
  readonly ownerOrgId: string;
  readonly createdBy: string;
  readonly disciplineCode: string | null;
  readonly locationPath: string | null;
}

export interface ApprovedMaterial extends NamedSubmittal {
  readonly titleEn: string | null;
  readonly titleAr: string | null;
  readonly revisionNo: number;
}

/**
 * The submittal as a right over it is asked. A company reads it through a grant, which row security
 * has already asked about, so for reading the caller's organisation is an assigned one.
 */
function submittalResource(
  principal: Principal,
  projectId: string,
  one: NamedSubmittal,
): ResourceContext {
  return {
    tenantId: principal.tenantId,
    projectId,
    id: one.id,
    ownerOrgId: one.ownerOrgId,
    assignedOrgId: principal.orgId,
    createdBy: one.createdBy,
    ...(one.disciplineCode === null ? {} : { discipline: one.disciplineCode }),
    ...(one.locationPath === null ? {} : { locationPath: one.locationPath }),
  };
}

/** Whether the submittal's own page opens for this person. */
export function mayViewSubmittal(
  principal: Principal,
  projectId: string,
  one: NamedSubmittal,
): boolean {
  const resource = submittalResource(principal, projectId, one);
  return decide({ principal, permission: 'submittal:view', resource }).effect === 'allow';
}

/**
 * The approved materials a person may pick, in the list and by id alike. Whoever may view the
 * submittal may, and whoever holds the narrow right to pick one of their own company's. A person
 * with neither right gets `undefined`; limits of discipline and place narrow both.
 */
export function offeredMaterials(
  principal: Principal,
  projectId: string,
  materials: readonly ApprovedMaterial[],
): InspectionChoices['materialSubmittals'] {
  const allows = (permission: Permission, resource: ResourceContext): boolean =>
    decide({ principal, permission, resource }).effect === 'allow';
  const mayPick = (resource: ResourceContext): boolean =>
    allows('submittal:view', resource) ||
    (resource.ownerOrgId === principal.orgId && allows('submittal:pick_approved', resource));
  const anywhere = (['submittal:view', 'submittal:pick_approved'] as const).some((permission) =>
    allows(permission, anywhereResource(principal, projectId, permission)),
  );
  if (!anywhere) return undefined;
  return materials
    .filter((one) => mayPick(submittalResource(principal, projectId, one)))
    .map(({ id, ref, titleEn, titleAr, revisionNo }) => ({
      id,
      ref,
      titleEn,
      titleAr,
      revisionNo,
    }));
}
