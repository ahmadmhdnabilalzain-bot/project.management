import {
  acknowledgeBlockerRoute,
  blockerChoicesRoute,
  draftKeyRoute,
  cancelBlockerRoute,
  completeAttachmentRoute,
  confirmBlockerRoute,
  createAttachmentRoute,
  downloadAttachmentRoute,
  editBlockerRoute,
  escalateBlockerRoute,
  getBlockerDirectoryRoute,
  getBlockerRoute,
  listAttachmentsRoute,
  listBlockersRoute,
  raiseBlockerRoute,
  reassignBlockerRoute,
  redateBlockerRoute,
  reopenBlockerRoute,
  resolveBlockerRoute,
  type AttachmentResponse,
  type BlockerDetail,
  type BlockerDirectory,
  type RouteContract,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions } from '../api/client';
import { refusal } from './fake-api';
import { OTHER_ORGANISATION_ID, TEST_ORGANISATION_ID, TEST_PROJECT } from './fake-ids';

const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;
export const CONSULTANT_ID = id('0c003');
export const TOWER_ID = id('0c101');
export const LEVEL_ID = id('0c102');
export const ACTIVITY_ID = id('0c201');

export function directory(changes: Partial<BlockerDirectory> = {}): BlockerDirectory {
  return {
    me: {
      organisationId: TEST_ORGANISATION_ID,
      placeRequired: false,
      oversees: true,
      canRaise: true,
    },
    companies: [
      {
        organisationId: TEST_ORGANISATION_ID,
        nameEn: 'Gulf Build',
        nameAr: 'الخليج للبناء',
        canBeNamed: true,
      },
      {
        organisationId: OTHER_ORGANISATION_ID,
        nameEn: 'Cool Air MEP',
        nameAr: 'التكييف البارد',
        canBeNamed: true,
      },
      { organisationId: CONSULTANT_ID, nameEn: 'Gulf Design', nameAr: null, canBeNamed: true },
    ],
    locations: [
      {
        id: TOWER_ID,
        parentId: null,
        code: 'TA',
        nameEn: 'Tower A',
        nameAr: 'البرج أ',
        canRaise: true,
      },
      {
        id: LEVEL_ID,
        parentId: TOWER_ID,
        code: 'L06',
        nameEn: 'Level 6',
        nameAr: 'الطابق السادس',
        canRaise: true,
      },
    ],
    activities: [
      { id: ACTIVITY_ID, code: 'AR10', nameEn: 'Gypsum ceilings', nameAr: 'أسقف الجبس' },
    ],
    disciplines: ['MEP'],
    truncated: false,
    ...changes,
  };
}

/** A blocker the caller's company has to clear: the MEP contractor holds it up. */
export function blocker(changes: Partial<BlockerDetail> = {}): BlockerDetail {
  return {
    id: id('0b001'),
    projectId: TEST_PROJECT.projectId,
    ref: 'MT1-BLK-0001',
    ownerOrgId: OTHER_ORGANISATION_ID,
    blockedOrgId: OTHER_ORGANISATION_ID,
    blockingOrgId: TEST_ORGANISATION_ID,
    proxyOrgId: null,
    reasonCategory: 'preceding_work',
    causeClass: 'main_contractor',
    causeAuthorityKind: null,
    titleEn: 'Ceiling void not ready',
    titleAr: 'فراغ السقف غير جاهز',
    description: 'Ducts are not fixed.',
    lang: 'en',
    locationId: LEVEL_ID,
    wbsNodeId: ACTIVITY_ID,
    discipline: 'MEP',
    impactLevel: 'high',
    crewIdleCount: 6,
    estimatedDelayDays: 2.5,
    neededBy: '2026-01-05',
    expectedClearDate: null,
    status: 'open',
    acknowledgedAt: null,
    resolvedAt: null,
    closedAt: null,
    escalationLevel: 0,
    hasCost: false,
    sourceKind: 'manual',
    sourceRefType: null,
    sourceRefId: null,
    createdAt: '2026-01-01T06:00:00.000Z',
    updatedAt: '2026-01-01T06:00:00.000Z',
    rowVersion: 1,
    history: [
      {
        kind: 'raised',
        at: '2026-01-01T06:00:00.000Z',
        byOrgId: OTHER_ORGANISATION_ID,
        note: null,
        lang: null,
        clearDateBefore: null,
        clearDateAfter: null,
        blockingOrgBefore: null,
        blockingOrgAfter: null,
      },
    ],
    actions: ['acknowledge', 'resolve', 'redate'],
    files: [],
    companies: [],
    ...changes,
  };
}

export const file = (changes: Partial<AttachmentResponse> = {}): AttachmentResponse => ({
  id: id('0a001'),
  projectId: TEST_PROJECT.projectId,
  recordType: 'blocker',
  recordId: blocker().id,
  filename: 'void.jpg',
  contentType: 'image/jpeg',
  sizeBytes: 2048,
  status: 'clean',
  refusalReason: null,
  createdAt: '2026-01-01T06:00:00.000Z',
  ...changes,
});

export interface FakeBlockers {
  records?: BlockerDetail[];
  directory?: BlockerDirectory;
  files?: AttachmentResponse[];
  /** The next calls of an operation fail with these, in order. */
  failOnce?: Partial<Record<string, Error[]>>;
  /** Run when a change is refused, to say what another person did meanwhile. */
  onRefusal?: () => void;
}

const getDraftKeyRoute = draftKeyRoute.operationId;

const STEPS = [
  acknowledgeBlockerRoute,
  resolveBlockerRoute,
  confirmBlockerRoute,
  reopenBlockerRoute,
  escalateBlockerRoute,
  redateBlockerRoute,
  cancelBlockerRoute,
  reassignBlockerRoute,
].map((route) => route.operationId);

/** The blocker routes at the client's edge, following the contracts of `@pm/contracts`. */
export function fakeBlockers(server: FakeBlockers = {}) {
  const records = () => server.records ?? [blocker()];
  const call = vi.fn((route: RouteContract, options: CallOptions = {}): Promise<unknown> => {
    const ok = (data: unknown) => Promise.resolve({ status: 200, data });
    const found = () => records().find((one) => one.id === options.params?.['blockerId']);
    const failure = server.failOnce?.[route.operationId]?.shift();
    if (failure) {
      server.onRefusal?.();
      return Promise.reject(failure);
    }
    const { operationId } = route;
    if (operationId === listBlockersRoute.operationId) {
      return ok({ items: records(), nextCursor: null });
    }
    if (operationId === getDraftKeyRoute) {
      return ok({ owner: `writer:${TEST_ORGANISATION_ID}`, key: btoa('k'.repeat(32)) });
    }
    if (
      operationId === getBlockerDirectoryRoute.operationId ||
      operationId === blockerChoicesRoute.operationId
    ) {
      return ok(server.directory ?? directory());
    }
    if (operationId === getBlockerRoute.operationId) {
      const one = found();
      return one ? ok(one) : Promise.reject(refusal(404, 'NOT_FOUND', operationId));
    }
    if (operationId === raiseBlockerRoute.operationId) {
      return Promise.resolve({
        status: 201,
        data: { blockerId: blocker().id, ref: blocker().ref, created: true },
      });
    }
    if (operationId === editBlockerRoute.operationId || STEPS.includes(operationId)) {
      return ok(found() ?? records()[0]);
    }
    if (operationId === listAttachmentsRoute.operationId) {
      return ok({ items: server.files ?? [], nextCursor: null });
    }
    if (operationId === downloadAttachmentRoute.operationId) {
      return ok({
        filename: 'void.jpg',
        download: {
          url: 'https://storage.example.test/file',
          expiresAt: '2026-12-22T12:00:00.000Z',
        },
      });
    }
    if (operationId === createAttachmentRoute.operationId) {
      return Promise.resolve({
        status: 201,
        data: {
          attachment: file({ id: id('0a009'), status: 'pending_upload' }),
          upload: {
            url: 'https://storage.example.test/slot',
            method: 'PUT',
            headers: {},
            expiresAt: '2026-12-22T12:00:00.000Z',
          },
        },
      });
    }
    if (operationId === completeAttachmentRoute.operationId) {
      return ok(file({ id: id('0a009'), status: 'quarantined' }));
    }
    return Promise.reject(new Error(`Not faked: ${operationId}`));
  });
  return { client: { call } as unknown as ApiClient, call };
}
