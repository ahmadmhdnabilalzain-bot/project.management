import {
  chooseOrganisationRoute,
  getProjectRoute,
  listProjectsRoute,
  logoutRoute,
  sessionRoute,
  type RouteContract,
  type SessionProject,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions } from '../api/client';
import { ApiError } from '../api/errors';
import type { SignedInUser } from '../features/auth/session';
import { OTHER_ORGANISATION_ID, TEST_ORGANISATION_ID, TEST_PROJECT } from './fake-ids';
import { answerUpdates, fakeUpdates, type FakeUpdates } from './fake-updates';
import { answerWork, fakeWork, type FakeWork } from './fake-work';

export { OTHER_ORGANISATION_ID, TEST_ORGANISATION_ID, TEST_PROJECT };

export function testUser(changes: Partial<SignedInUser> = {}): SignedInUser {
  return {
    identityId: '0190c7a1-0000-7000-8000-000000000001',
    activeTenantId: '0190c7a1-0000-7000-8000-000000000002',
    userId: '0190c7a1-0000-7000-8000-000000000003',
    displayName: 'Dev User',
    locale: 'en',
    organisations: [{ organisationId: TEST_ORGANISATION_ID, name: 'Gulf Build' }],
    organisationId: TEST_ORGANISATION_ID,
    companyPermissions: [],
    ...changes,
  };
}

export function refusal(
  status: number,
  code: string,
  operation: string,
  errors?: NonNullable<ApiError['problem']>['errors'],
): ApiError {
  return new ApiError({
    ...(errors && {
      problem: { type: 'about:blank', title: code, status, code, requestId: 'req-test', errors },
    }),
    code,
    status,
    operation,
    requestId: 'req-test',
    message: `Refused with ${status}.`,
  });
}

/** A second company's own project, so that a mix-up of companies shows. */
export const OTHER_PROJECT: FakeProject = {
  code: 'HQ2',
  projectId: '0190c7a1-0000-7000-8000-0000000000f2',
  name: 'Harbour Quay',
  partyType: 'main_contractor',
  suspended: false,
  organisationId: OTHER_ORGANISATION_ID,
};

/** Without an `organisationId` the project is the first company's. */
export type FakeProject = SessionProject & { readonly organisationId?: string };

export interface FakeServer {
  /** `null`: no session. `'revoked'`: the server ended it. An error: the call fails. */
  user?: SignedInUser | null | 'revoked' | Error;
  projects?: readonly FakeProject[];
  /** The project list fails with this until `state.listFailure` is taken away. */
  listFailure?: Error;
  /** `never`: the project route does not answer. */
  projectFailure?: 'never';
  /** What signing out says about the identity provider's session. */
  idpLogout?: 'ended' | 'failed';
  /** What the server grants on any listed project. */
  permissions?: readonly string[];
  /** The notification feed. Without it, the person has no updates. */
  updates?: FakeUpdates;
  /** What waits for the person. Without it, nothing does. */
  work?: FakeWork;
}

const ok = <T>(data: T) => Promise.resolve({ status: 200, data });

/**
 * A stand-in for the sign-in and project routes, at the client's edge. Every other route goes to
 * `rest`. Its answers follow the contracts of `@pm/contracts`.
 */
export function createFakeApi(server: FakeServer, rest: ApiClient) {
  const state = {
    user: server.user === undefined ? testUser() : server.user,
    projects: server.projects ?? [TEST_PROJECT],
    /** Set during a test to make the project route refuse or fail from now on. */
    projectFailure: undefined as Error | undefined,
    listFailure: server.listFailure,
    /** Set during a test: the project list is asked for and does not answer. */
    listPending: false,
  };
  const updates = server.updates ?? fakeUpdates();
  const work = server.work ?? fakeWork();
  const companyOf = (project: FakeProject) => project.organisationId ?? TEST_ORGANISATION_ID;
  const call = vi.fn((route: RouteContract, options: CallOptions = {}): Promise<unknown> => {
    const { operationId } = route;
    const { user } = state;
    switch (operationId) {
      case sessionRoute.operationId:
        if (user instanceof Error) return Promise.reject(user);
        if (user === 'revoked') {
          return Promise.reject(refusal(401, 'SESSION_REVOKED', operationId));
        }
        return ok(user ? { authenticated: true, user } : { authenticated: false });
      case logoutRoute.operationId:
        return ok({ idpLogout: server.idpLogout ?? 'ended' });
      case chooseOrganisationRoute.operationId: {
        const { organisationId } = options.body as { organisationId: string };
        if (typeof user === 'object' && user && 'organisations' in user) {
          state.user = { ...user, organisationId };
        }
        return ok({ organisationId });
      }
      case listProjectsRoute.operationId:
        if (state.listPending) return new Promise(() => undefined);
        if (state.listFailure) return Promise.reject(state.listFailure);
        return ok({
          projects: state.projects
            .filter(
              (project) =>
                typeof user === 'object' &&
                user !== null &&
                'organisationId' in user &&
                companyOf(project) === user.organisationId,
            )
            .map((project) => ({ ...project, organisationId: undefined })),
        });
      case getProjectRoute.operationId: {
        if (server.projectFailure === 'never') return new Promise(() => undefined);
        if (state.projectFailure) return Promise.reject(state.projectFailure);
        const project = state.projects.find(
          (own) => own.projectId === options.params?.['projectId'],
        );
        return project
          ? ok({
              ...project,
              organisationId: companyOf(project),
              permissions: server.permissions ?? [],
            })
          : Promise.reject(refusal(404, 'NOT_FOUND', operationId));
      }
      default:
        return (
          answerUpdates(updates, route, options) ??
          answerWork(work, route, options) ??
          rest.call(route, options)
        );
    }
  });
  const file: ApiClient['file'] = (route, options) => rest.file(route, options);
  return { client: { call, file } as unknown as ApiClient, call, state };
}
