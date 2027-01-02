import { PROBLEM_CODES } from '@pm/contracts';
import { decide, type Principal, type ResourceContext } from '@pm/policy';
import { z } from 'zod';
import {
  getRequestPrincipal,
  type PrincipalRequest,
  type ResourceResolver,
} from '../../platform/authz/index.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';

/** What the policy needs to know about one leaf. Attributes only, never values. */
export interface LeafScope {
  readonly id: string;
  readonly responsibleOrgId: string | null;
  readonly discipline: string | null;
  readonly locationPath: string | null;
  /** The caller's organisation is the main contractor of a record-only responsible party. */
  readonly actsForRecordOnly: boolean;
}

export interface LoadedScope {
  /** False: the caller takes no part in the project (RULINGS §15), so it answers "not found". */
  readonly participates: boolean;
  readonly leaf: LeafScope | null;
}

export type ScopeLoader = (
  principal: Principal,
  projectId: string,
  target: { readonly wbsNodeId: string } | { readonly entryId: string },
) => Promise<LoadedScope>;

export type LeavesLoader = (
  principal: Principal,
  projectId: string,
) => Promise<{ readonly participates: boolean; readonly leaves: readonly LeafScope[] }>;

let loadScope: ScopeLoader | undefined;
let loadLeaves: LeavesLoader | undefined;

/**
 * `@RequirePermission` resolvers are plain functions, so the module hands the loader over once at
 * start-up. Until then every route resolves to "not found" (fail closed).
 */
export function setScopeLoaders(
  loaders: { readonly scope: ScopeLoader; readonly leaves: LeavesLoader } | undefined,
): void {
  loadScope = loaders?.scope;
  loadLeaves = loaders?.leaves;
}

const uuid = z.uuid();

export function leafResource(
  principal: Principal,
  projectId: string,
  leaf: LeafScope,
): ResourceContext {
  return {
    tenantId: principal.tenantId,
    projectId,
    id: leaf.id,
    ...(leaf.responsibleOrgId === null ? {} : { ownerOrgId: leaf.responsibleOrgId }),
    // A subcontractor has no login, so its main contractor acts for it (RULINGS §14).
    ...(leaf.actsForRecordOnly ? { assignedOrgId: principal.orgId } : {}),
    ...(leaf.discipline === null ? {} : { discipline: leaf.discipline }),
    ...(leaf.locationPath === null ? {} : { locationPath: leaf.locationPath }),
  };
}

/** `POST …/progress/entries`: the leaf named in the body. Unknown or hidden is `REFERENCE_INVALID`. */
export const entryBodyResource: ResourceResolver = async (request) => {
  const target = targetOf(request);
  if (target === undefined) return undefined;
  const { wbsNodeId } = (request.body ?? {}) as { readonly wbsNodeId?: unknown };
  const parsed = uuid.safeParse(wbsNodeId);
  const scope = await target.load({ wbsNodeId: parsed.success ? parsed.data : NO_NODE });
  if (!scope.participates) return undefined;
  if (!parsed.success) {
    throw new RequestValidationError([{ path: 'wbsNodeId', message: 'A uuid is required.' }]);
  }
  const resource =
    scope.leaf === null ? undefined : leafResource(target.principal, target.projectId, scope.leaf);
  // A body id the caller may not see is the same as one that does not exist (ruling R4).
  if (
    resource === undefined ||
    decide({ principal: target.principal, permission: 'progress:edit', resource }).visibility ===
      'hidden'
  ) {
    throw new DomainError(PROBLEM_CODES.referenceInvalid, 422, 'The WBS node was not found.');
  }
  return resource;
};

/** `…/progress/entries/{entryId}/verifications`: the leaf of the path's entry. Hidden is 404. */
export const entryPathResource: ResourceResolver = async (request) => {
  const target = targetOf(request);
  const { entryId } = request.params as { readonly entryId?: string };
  const parsed = uuid.safeParse(entryId);
  if (target === undefined || !parsed.success) return undefined;
  const scope = await target.load({ entryId: parsed.data });
  if (!scope.participates || scope.leaf === null) return undefined;
  return leafResource(target.principal, target.projectId, scope.leaf);
};

/** `…/progress/overview`: a project-wide figure, so roles limited to a discipline or area fail. */
export const overviewResource: ResourceResolver = async (request) => {
  const target = targetOf(request);
  if (target === undefined) return undefined;
  const scope = await target.load({ wbsNodeId: NO_NODE });
  if (!scope.participates) return undefined;
  return { tenantId: target.principal.tenantId, projectId: target.projectId };
};

/**
 * `…/progress/s-curve`: the curve of the whole project is decided like the overview; the curve of
 * a package like the node list, and the service then wants every leaf under it to be visible.
 */
export const seriesResource: ResourceResolver = async (request) => {
  const { scope } = request.query as { readonly scope?: unknown };
  return scope === undefined || scope === PROJECT_SCOPE
    ? overviewResource(request)
    : nodeListResource(request);
};

export const PROJECT_SCOPE = 'project';

/**
 * `…/progress/nodes`: open to anyone who may see at least one leaf. The service then filters the
 * page leaf by leaf, so the guard only needs one leaf the caller can see.
 */
const mayViewLeaf = (principal: Principal, projectId: string, leaf: LeafScope): boolean =>
  decide({
    principal,
    permission: 'progress:view',
    resource: leafResource(principal, projectId, leaf),
  }).effect === 'allow';

/** Which leaves of a project a person may see the progress of, given its configured leaves. */
export function visibleLeavesOf(
  principal: Principal,
  projectId: string,
  leaves: readonly LeafScope[],
): LeafVisibility {
  const configured = new Set(leaves.map((leaf) => leaf.id));
  const seen = new Set(
    leaves.filter((leaf) => mayViewLeaf(principal, projectId, leaf)).map((leaf) => leaf.id),
  );
  // Every leaf without configuration carries the same (empty) attributes: one decision for all.
  const unconfigured = mayViewLeaf(principal, projectId, { ...NO_ATTRIBUTES, id: NO_NODE });
  return (id) => (configured.has(id) ? seen.has(id) : unconfigured);
}

export const nodeListResource: ResourceResolver = async (request) => {
  const target = targetOf(request);
  if (target === undefined) return undefined;
  const scope = await target.loadLeaves();
  if (!scope.participates) return undefined;
  visibility.set(request, visibleLeavesOf(target.principal, target.projectId, scope.leaves));
  return anyLeafResource(target.principal, target.projectId, scope.leaves);
};

/** A read of many leaves is allowed to who may see one of them; with none, the project is asked. */
export function anyLeafResource(
  principal: Principal,
  projectId: string,
  leaves: readonly LeafScope[],
): ResourceContext {
  const first = leaves.find((leaf) => mayViewLeaf(principal, projectId, leaf));
  return first === undefined
    ? { tenantId: principal.tenantId, projectId }
    : leafResource(principal, projectId, first);
}

const NO_ATTRIBUTES = {
  responsibleOrgId: null,
  discipline: null,
  locationPath: null,
  actsForRecordOnly: false,
};

export type LeafVisibility = (wbsNodeId: string) => boolean;

const visibility = new WeakMap<object, LeafVisibility>();

/**
 * The per-leaf decisions `nodeListResource` took for this request, so the handler filters with
 * them instead of reading and deciding again. Without them nothing is visible.
 */
export function leafVisibilityOf(request: object): LeafVisibility {
  return visibility.get(request) ?? (() => false);
}

/** The nil uuid: used to check participation when the body names no usable node. */
const NO_NODE = '00000000-0000-0000-0000-000000000000';

function targetOf(request: PrincipalRequest) {
  const principal = getRequestPrincipal(request);
  const { projectId } = request.params as { readonly projectId?: string };
  const parsed = uuid.safeParse(projectId);
  if (principal === undefined || !parsed.success) return undefined;
  if (loadScope === undefined || loadLeaves === undefined) return undefined;
  const loader = loadScope;
  const leavesLoader = loadLeaves;
  return {
    principal,
    projectId: parsed.data,
    load: (target: Parameters<ScopeLoader>[2]) => loader(principal, parsed.data, target),
    loadLeaves: () => leavesLoader(principal, parsed.data),
  };
}
