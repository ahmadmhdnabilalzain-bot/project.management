import type {
  Company,
  AssignableRoles,
  ListedSeat,
  Member,
  OpenInvitation,
  Participation,
  Project,
  RouteContract,
  StructurePreview,
  SessionResponse,
  StageView,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions } from '../api/client';
import { TEST_ORGANISATION_ID, testUser } from './fake-api';

export const GUEST_ID = '0190c7a1-0000-7000-8000-0000000000c2';

export type SessionUser = Extract<SessionResponse, { authenticated: true }>['user'];

/** The permissions the host's administrator holds in the company (policy catalogue). */
export const HOST_ADMINISTRATOR: SessionUser = testUser({
  companyPermissions: [
    'organisation:view',
    'organisation:create',
    'user:view',
    'user:invite',
    'user:suspend',
    'invitation:view',
    'invitation:revoke',
    'project:create',
    'project:edit',
    'participant:view',
    'participant:invite',
    'participant:edit',
    'role:view',
    'role:assign',
  ],
});

export const company = (changes: Partial<Company> = {}): Company => ({
  id: TEST_ORGANISATION_ID,
  legalNameEn: 'Host Developments',
  legalNameAr: 'تطوير المضيف',
  tradeLicenceNo: null,
  licenceExpiry: null,
  emirate: null,
  trn: null,
  partyTypes: ['developer'],
  isHost: true,
  canSignIn: true,
  ...changes,
});

export const GUEST = company({
  id: GUEST_ID,
  legalNameEn: 'Gulf Build',
  legalNameAr: null,
  partyTypes: ['main_contractor'],
  isHost: false,
});

export const member = (changes: Partial<Member> = {}): Member => ({
  membershipId: '0190c7a1-0000-7000-8000-0000000000b1',
  userId: '0190c7a1-0000-7000-8000-0000000000b2',
  displayName: 'Amal Haddad',
  jobTitle: null,
  status: 'active',
  rowVersion: 1,
  companyRoles: ['organisation_admin'],
  signedIn: true,
  ...changes,
});

export const invitation = (changes: Partial<OpenInvitation> = {}): OpenInvitation => ({
  invitationId: '0190c7a1-0000-7000-8000-0000000000d1',
  membershipId: '0190c7a1-0000-7000-8000-0000000000d2',
  userId: '0190c7a1-0000-7000-8000-0000000000d3',
  displayName: 'Sara Nasser',
  companyRoles: [],
  createdAt: '2026-12-20T08:00:00.000Z',
  expiresAt: '2026-12-27T08:00:00.000Z',
  expired: false,
  ...changes,
});

export const PROJECT_RECORD: Project = {
  id: '0190c7a1-0000-7000-8000-0000000000e1',
  name: 'Creek Tower',
  code: 'CT01',
  stage: 'design',
};

export const participation = (changes: Partial<Participation> = {}): Participation => ({
  participantId: '0190c7a1-0000-7000-8000-0000000000e2',
  organisationId: GUEST_ID,
  organisationName: 'Gulf Build',
  organisationNameAr: 'الخليج للبناء',
  partyType: 'main_contractor',
  status: 'invited',
  isHost: false,
  shortCode: 'GB',
  waitingFor: 'activation',
  ...changes,
});

export const CLEAN_PREVIEW: StructurePreview = {
  added: 4,
  renamed: 1,
  companiesSet: 2,
  leavesWithoutCompany: 0,
  notInFile: 3,
  faults: [],
  faultCount: 0,
  exampleRows: 0,
  entries: [
    { row: 2, kind: 'location', code: 'B1', nameEn: 'Tower A', change: 'added' },
    { row: 3, kind: 'wbs', code: 'STR', nameEn: 'Structure', change: 'renamed' },
    { row: 4, kind: 'wbs', code: 'STR/001', nameEn: 'Raft', change: null },
  ],
};

export const seat = (changes: Partial<ListedSeat> = {}): ListedSeat => ({
  projectMemberId: '0190c7a1-0000-7000-8000-0000000000f7',
  userId: member().userId,
  displayName: 'Amal Haddad',
  roles: ['site_engineer'],
  mayGiveRole: true,
  removableRoles: ['site_engineer'],
  mayUnseat: true,
  ...changes,
});

export interface FakeSetup {
  readonly seats?: readonly ListedSeat[];
  readonly preview?: StructurePreview;
  /** What later checks of a file answer, once the first has answered `preview`. */
  readonly laterPreview?: StructurePreview;
  /** What an import fails with. */
  readonly importFails?: Error;
  readonly assignable?: AssignableRoles['data'];
  readonly participations?: readonly Participation[];
  readonly companies?: readonly Company[];
  readonly members?: readonly Member[];
  readonly invitations?: readonly OpenInvitation[];
  readonly stage?: StageView;
  /** What the read of the stage fails with. */
  readonly stageFailure?: Error;
  /** An operation that is never answered. */
  readonly holds?: string;
  /** What a change fails with. */
  readonly refusal?: Error;
  /** What every read of the set-up fails with. */
  readonly readRefusal?: Error;
}

const page = <T>(data: readonly T[]) => ({ data, page: { limit: 100, nextCursor: null } });

export function fakeSetup(server: FakeSetup = {}) {
  let checks = 0;
  const call = vi.fn((route: RouteContract, options: CallOptions = {}): Promise<unknown> => {
    const ok = (data: unknown) => Promise.resolve({ status: 200, data });
    if (route.operationId === server.holds) return new Promise(() => undefined);
    if (server.readRefusal && route.method === 'get') return Promise.reject(server.readRefusal);
    switch (route.operationId) {
      case 'getProjectStage':
        if (server.stageFailure) return Promise.reject(server.stageFailure);
        return ok(
          server.stage ?? {
            stage: 'design',
            earlyWorks: false,
            mayOpen: false,
            mayMarkEarlyWorks: false,
          },
        );
      case 'listCompanies':
        return ok(page(server.companies ?? [company(), GUEST]));
      case 'listMembersOfCompany':
        return ok(page(server.members ?? []));
      case 'listCompanyInvitations':
        return ok(page(server.invitations ?? []));
      case 'listRegisteredProjects':
        return ok(page([PROJECT_RECORD]));
      case 'listProjectSeats':
        return ok(page(server.seats ?? []));
      case 'previewStructureImport':
        checks += 1;
        return ok(
          (checks > 1 ? server.laterPreview : undefined) ?? server.preview ?? CLEAN_PREVIEW,
        );
      case 'listRegisterLocations':
        return ok(
          page([
            {
              id: '0190c7a1-0000-7000-8000-000000000a01',
              code: 'B1',
              nameEn: 'Building one',
              nameAr: 'المبنى الأول',
              parentId: null,
              level: 1,
            },
          ]),
        );
      case 'listAssignableRoles':
        return ok({ data: server.assignable ?? [] });
      case 'listProjectParticipants':
        return ok(page(server.participations ?? []));
    }
    if (server.refusal) return Promise.reject(server.refusal);
    switch (route.operationId) {
      case 'createCompany':
        return ok(company({ ...(options.body as object), isHost: false }));
      case 'inviteCompanyMember':
      case 'renewCompanyInvitation':
        return ok({
          invitationId: invitation().invitationId,
          membershipId: invitation().membershipId,
          expiresAt: invitation().expiresAt,
          link: 'https://example.test/invitation#one-time',
        });
      case 'importStructure':
        if (server.importFails) return Promise.reject(server.importFails);
        return ok({
          added: 4,
          renamed: 1,
          companiesSet: 2,
          leavesWithoutCompany: 0,
          notInFile: 3,
        });
      case 'createProject':
        return ok(PROJECT_RECORD);
      case 'openProjectStage':
        return ok({ stage: (options.body as { stage: string }).stage, earlyWorks: false });
      case 'appointCompany':
      case 'activateParticipant':
        return ok(participation({ status: 'active', waitingFor: null }));
      case 'seatPerson':
      case 'assignProjectRole':
      case 'removeProjectRole':
      case 'removeProjectSeat':
        return ok(seat());
      case 'withdrawCompanyInvitation':
      case 'removeCompanyMember':
        return ok({});
      default:
        return Promise.reject(new Error(`No fake for ${route.operationId}.`));
    }
  });
  const sent = (operationId: string) =>
    call.mock.calls
      .filter(([route]) => route.operationId === operationId)
      .map(([, options]) => options ?? {});
  return { client: { call } as unknown as ApiClient, sent };
}
