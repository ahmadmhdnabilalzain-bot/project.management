import {
  getCloseoutItemRoute,
  getHandoverMeterRoute,
  getTocRoute,
  listCloseoutItemsRoute,
  listTocsRoute,
  type AttachmentResponse,
  type CloseoutItemDetail,
  type HandoverAttestation,
  type HandoverMeter,
  type TocDetail,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions } from '../api/client';

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const contractor = { organisationId: ID(1), name: 'Gulf Build', nameAr: 'بناء الخليج' };
const consultant = { organisationId: ID(2), name: 'Design House', nameAr: 'دار التصميم' };

export const handoverItem = (over: Partial<CloseoutItemDetail> = {}): CloseoutItemDetail => ({
  id: ID(10),
  ref: 'COP-0001',
  category: 'om_manual',
  titleEn: 'Pump manual',
  titleAr: 'دليل المضخة',
  systemLabel: null,
  disciplineCode: null,
  provider: contractor,
  namedCompany: null,
  reviewer: consultant,
  required: true,
  status: 'returned',
  dueOn: '2027-03-01',
  overdue: false,
  currentRoundNo: 1,
  notApplicableReason: null,
  rowVersion: 3,
  actions: [],
  rounds: [
    {
      roundNo: 1,
      submittedBy: contractor,
      submittedAt: '2027-01-02T08:00:00.000Z',
      note: null,
      outcome: 'returned',
      decidedAt: '2027-01-05T08:00:00.000Z',
      comment: 'Pages are missing.',
      manifestSha256: 'a'.repeat(64),
      files: [{ attachmentId: ID(11), drawingRevisionId: null, name: 'manual.pdf' }],
    },
  ],
  dueChanges: [],
  review: null,
  waivers: [],
  waiverDecision: null,
  reopenings: [],
  dueRequests: [],
  dueDateDecision: null,
  ...over,
});

export const handoverMeter = (over: Partial<HandoverMeter> = {}): HandoverMeter => ({
  readinessBp: 4250,
  blockingCount: 2,
  waivedUnits: 0,
  state: 'in_progress',
  components: {
    authority: { applicable: true, met: 0, total: 1 },
    package: { applicable: true, met: 1, total: 2 },
    quality: { applicable: false, met: 0, total: 0 },
  },
  warnings: ['authority_outputs_unverified'],
  blocking: [
    {
      component: 'package',
      kind: 'closeout_item',
      recordId: ID(10),
      attestation: null,
      ref: 'COP-0001',
      titleEn: 'Pump manual',
      titleAr: 'دليل المضخة',
      state: 'returned',
      heldByRole: 'provider',
      heldBy: contractor,
      dueOn: '2027-03-01',
    },
    {
      component: 'authority',
      kind: 'attestation',
      recordId: null,
      attestation: 'authority_outputs',
      ref: null,
      titleEn: null,
      titleAr: null,
      state: 'unmet',
      heldByRole: 'employer',
      heldBy: null,
      dueOn: null,
    },
  ],
  truncated: false,
  ...over,
});

export const certificate = (over: Partial<TocDetail> = {}): TocDetail => ({
  id: ID(20),
  ref: 'TOC-0001',
  status: 'draft',
  issuerKind: null,
  issuer: null,
  roundNo: 0,
  requestedBy: contractor,
  requestedAt: null,
  completionDate: null,
  completionCorrectedAt: null,
  conditions: null,
  certifiedAt: null,
  certifiedBy: null,
  rowVersion: 1,
  actions: [],
  outstanding: [{ recordId: ID(10), ref: 'COP-0001', status: 'returned', owner: contractor }],
  step: null,
  ...over,
});

export interface FakeHandover {
  readonly meter?: HandoverMeter | Error;
  readonly items?: readonly CloseoutItemDetail[] | Error;
  readonly item?: CloseoutItemDetail | Error;
  readonly certificates?: readonly TocDetail[];
  /** Whether the server offers a new certificate. */
  readonly mayDraft?: boolean;
  readonly certificate?: TocDetail | Error;
  readonly mayAttest?: boolean;
  readonly attestations?: readonly HandoverAttestation[];
  readonly attestationsFailure?: Error;
  /** The files of the item. */
  readonly files?: readonly Partial<AttachmentResponse>[] | Error;
  readonly drawings?: Error;
  /** The cursor of a further page of the items, the files and the drawings. */
  readonly nextCursor?: string;
  readonly mayGenerate?: boolean;
  /** What every change answers; an error refuses it. */
  readonly command?: Error;
  /** Operations whose first answer waits for this. */
  readonly hold?: Readonly<Record<string, Promise<void>>>;
}

export function fakeHandover(server: FakeHandover = {}) {
  const answers: Record<string, () => unknown> = {
    createSignatureChallenge: () =>
      server.command ?? {
        challengeId: ID(40),
        ref: 'TOC-0001',
        intent: {
          code: 'approve_record',
          version: 1,
          textEn: 'I recommend it.',
          textAr: 'أوصي بها.',
        },
        outcome: 'approved',
        comment: null,
        signer: { nameEn: 'R. Engineer', nameAr: null, roleKey: 'resident_engineer' },
      },
    listHandoverAttestations: () =>
      server.attestationsFailure ?? {
        items: server.attestations ?? [],
        mayAttest: server.mayAttest ?? false,
      },
    listAttachments: () => {
      const items = server.files ?? [{ id: ID(11), filename: 'manual.pdf', status: 'clean' }];
      return items instanceof Error
        ? items
        : { items: [...items], nextCursor: server.nextCursor ?? null };
    },
    listDrawings: () =>
      server.drawings ?? { data: [], page: { limit: 200, nextCursor: server.nextCursor ?? null } },
    [getHandoverMeterRoute.operationId]: () => server.meter ?? handoverMeter(),
    [listCloseoutItemsRoute.operationId]: () => {
      const items = server.items ?? [handoverItem()];
      return items instanceof Error
        ? items
        : {
            data: items,
            page: { limit: 50, nextCursor: server.nextCursor ?? null },
            mayCreate: false,
            mayGenerate: server.mayGenerate ?? false,
            worksTakenOver: false,
          };
    },
    [getCloseoutItemRoute.operationId]: () => server.item ?? handoverItem(),
    [listTocsRoute.operationId]: () => ({
      data: server.certificates ?? [certificate()],
      mayCreate: server.mayDraft ?? false,
    }),
    [getTocRoute.operationId]: () => server.certificate ?? certificate(),
  };
  const held = new Set<string>();
  const call = vi.fn((route: { operationId: string }, _options: CallOptions = {}) => {
    // A change answers with an empty success unless the test says otherwise.
    const answer = answers[route.operationId]?.() ?? server.command ?? {};
    const reply = () =>
      answer instanceof Error
        ? Promise.reject(answer)
        : Promise.resolve({ status: 200, data: answer });
    const hold = held.has(route.operationId) ? undefined : server.hold?.[route.operationId];
    held.add(route.operationId);
    return hold ? hold.then(reply) : reply();
  });
  return { call, client: { call } as unknown as ApiClient };
}
