import {
  addSampleLogEntryRoute,
  askForSubmittalDocumentsAgainRoute,
  getMaterialSampleChoicesRoute,
  getMaterialSampleRoute,
  saveMaterialSampleRoute,
  type MaterialSample,
  type MaterialSampleChoices,
  completeAttachmentRoute,
  confirmSubmittalDrawingRoute,
  createSignatureChallengeRoute,
  createAttachmentRoute,
  createSubmittalRoute,
  decideWorkflowStepRoute,
  downloadAttachmentRoute,
  getSubmittalRoute,
  listAttachmentsRoute,
  deletePointAnswerRoute,
  deletePointVerdictRoute,
  listMarkupLayersRoute,
  listPointsRoute,
  putPointAnswerRoute,
  putPointAnswersRoute,
  putPointVerdictRoute,
  type PointsResponse,
  listReviewCommentsRoute,
  listSubmittalSignaturesRoute,
  listSubmittalsRoute,
  listSubmittalWorkPackagesRoute,
  getStageRoute,
  type StageView,
  removeSubmittalFileRoute,
  setSubmittalFileRoute,
  submitSubmittalRoute,
  updateSubmittalRoute,
  type AttachmentResponse,
  type RouteContract,
  type ReviewCommentsResponse,
  type SignatureChallengeResponse,
  type SubmittalSignature,
  type SubmittalDetail,
  type SubmittalWorkPackage,
  type MarkupAnnotation,
  type MarkupLayer,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions } from '../api/client';
import { refusal } from './fake-api';

/** Synthetic submittals only. */
const id = (tail: string) => `0190c7a1-0000-7000-8000-0000000${tail}`;

type DetailStep = SubmittalDetail['reviewSteps'][number];

export function reviewStep(changes: Partial<DetailStep> = {}): DetailStep {
  return {
    stepId: id('0e001'),
    stepKey: 'consultantReview',
    stageIndex: 1,
    status: 'open',
    organisationId: id('0000b'),
    organisationName: 'Gulf Design',
    outcome: null,
    outcomeCode: null,
    comment: null,
    openedAt: '2026-12-12T06:00:00.000Z',
    dueAt: '2026-12-30T06:00:00.000Z',
    decidedAt: null,
    rowVersion: 3,
    signatureRequired: false,
    choices: [],
    ...changes,
  };
}

export function submittal(changes: Partial<SubmittalDetail> = {}): SubmittalDetail {
  return {
    id: id('0f001'),
    ref: 'MT-MAS-AR-014',
    kind: 'mas',
    state: 'in_review',
    workMayProceed: false,
    outcome: null,
    outcomeCode: null,
    revisionId: id('0f101'),
    revisionNo: 0,
    titleEn: 'Porcelain floor tile',
    titleAr: 'بلاط أرضيات بورسلين',
    specSection: '09 30 13',
    countryOfOrigin: 'ES',
    sampleDescription: null,
    activityNodeId: null,
    drawingRef: null,
    disciplineCode: 'AR',
    wbsNodeId: null,
    workPackage: null,
    locationNodeId: null,
    subcontractorOrganisationId: null,
    ownerOrganisationId: id('0000a'),
    ownerOrganisationName: 'Gulf Build',
    handlerUserId: null,
    reviewDueOn: null,
    resubmissionDueOn: null,
    proposedResubmissionOn: null,
    reviewSteps: [reviewStep()],
    actions: [],
    rowVersion: 4,
    createdAt: '2026-12-10T06:00:00.000Z',
    updatedAt: '2026-12-12T06:00:00.000Z',
    files: [],
    reviewSheets: [],
    stampedFiles: [],
    revisions: [
      {
        id: id('0f101'),
        revisionNo: 0,
        state: 'in_review',
        outcome: null,
        outcomeCode: null,
        submittedAt: '2026-12-12T06:00:00.000Z',
        reviewDueOn: null,
        resubmissionDueOn: null,
      },
    ],
    ...changes,
  };
}

export function attachment(changes: Partial<AttachmentResponse> = {}): AttachmentResponse {
  return {
    id: id('0a001'),
    projectId: id('000f1'),
    recordType: 'submittal_revision',
    recordId: id('0f101'),
    filename: 'tile-data-sheet.pdf',
    contentType: 'application/pdf',
    sizeBytes: 1200,
    status: 'clean',
    refusalReason: null,
    createdAt: '2026-12-11T06:00:00.000Z',
    ...changes,
  };
}

/** What the server answers to a request to sign; every word differs from what a screen holds. */
export function challenge(
  changes: Partial<SignatureChallengeResponse> = {},
): SignatureChallengeResponse {
  return {
    challengeId: id('0c001'),
    ref: 'MT-MAS-AR-014',
    revisionNo: 1,
    title: { en: 'Porcelain floor tile', ar: null },
    subjectSha256: 'a'.repeat(64),
    intent: {
      code: 'approve_record',
      version: 1,
      textEn: 'I approve this record on behalf of my organisation.',
      textAr: 'أوافق على هذا السجل نيابةً عن جهتي.',
    },
    outcome: 'approved',
    comment: null,
    resubmissionDueOn: null,
    files: [
      {
        documentVersionId: id('0a001'),
        role: 'datasheet',
        sha256: 'b'.repeat(64),
        fileName: 'tile-data-sheet.pdf',
      },
    ],
    signer: { nameEn: 'Layla Haddad', nameAr: null, roleKey: 'resident_engineer' },
    expiresAt: '2026-12-22T12:05:00.000Z',
    ...changes,
  };
}

export const sealedLayer = (
  fileId: string,
  annotations: readonly MarkupAnnotation[],
): NonNullable<FakeSubmittals['sealed']>[number] => ({
  fileId,
  layer: {
    layerId: '0190c7a1-0000-7000-8000-00000000c001',
    stepId: '0190c7a1-0000-7000-8000-00000000e001',
    stepKey: 'consultant',
    state: 'sealed',
    mine: false,
    organisationId: '0190c7a1-0000-7000-8000-00000000000b',
    organisationName: 'Gulf Design',
    colour: 'markup-2',
    rowVersion: null,
    savedAt: '2026-12-20T06:00:00.000Z',
    document: { schema: 1, annotations: [...annotations] },
  },
});

export interface FakeSubmittals {
  /** What the sample routes answer; without it the draft has no sample details. */
  readonly sample?: MaterialSample;
  readonly sampleChoices?: MaterialSampleChoices;
  readonly points?: PointsResponse;
  signing?: SignatureChallengeResponse;
  signatures?: readonly SubmittalSignature[];
  /** The company's unfinished markup on the open step; none unless given. */
  stepDrafts?: ReviewCommentsResponse['stepDrafts'];
  files?: readonly AttachmentResponse[];
  /** Sealed markup, each entry on the file it names. */
  sealed?: readonly { readonly fileId: string; readonly layer: MarkupLayer }[];
  records?: readonly SubmittalDetail[];
  /** Where the project is; in construction unless given. */
  stage?: StageView;
  /** Makes every change fail; reading still works. */
  refuseChanges?: Error;
  /** Splits the register into pages of this many, with a cursor between them. */
  pageSize?: number;
  /** Errors answered once each, in order, by the named operation; after them it works. */
  failOnce?: Record<string, Error[]>;
  /** The work packages a submittal may name, by project id. */
  packages?: Record<string, readonly SubmittalWorkPackage[]>;
  /** How many packages one page holds; the next page is asked for with the cursor. */
  packagePageSize?: number;
  /** The list of work packages never arrives. */
  arePackagesSlow?: boolean;
  /** How many documents "ask again" says it asked for; 1 unless said otherwise. */
  asked?: number;
}

type NamedFile = SubmittalDetail['files'][number];

/** A named file of a submittal; its copy for review is made unless said otherwise. */
export const namedFile = (
  attachmentId: string,
  role: NamedFile['role'],
  copy: Partial<Pick<NamedFile, 'copyState' | 'copyFailureCode'>> = {},
): NamedFile => ({ attachmentId, role, copyState: 'ready', copyFailureCode: null, ...copy });

/** The submittal routes at the client's edge, following the contracts of `@pm/contracts`. */
export function fakeSubmittals(server: FakeSubmittals = {}) {
  const call = vi.fn((route: RouteContract, options: CallOptions = {}): Promise<unknown> => {
    const ok = (data: unknown) => Promise.resolve({ status: 200, data });
    const records = server.records ?? [submittal()];
    const record = () => records.find((entry) => entry.id === options.params?.['submittalId']);
    const failure = server.failOnce?.[route.operationId]?.shift();
    if (failure) return Promise.reject(failure);
    switch (route.operationId) {
      case getStageRoute.operationId:
        return ok(
          server.stage ?? {
            stage: 'construction',
            earlyWorks: false,
            mayOpen: false,
            mayMarkEarlyWorks: false,
            submissionsOpen: true,
          },
        );
      case listSubmittalWorkPackagesRoute.operationId: {
        // Never settles: there is nothing to resolve it with.
        if (server.arePackagesSlow) return new Promise(() => undefined);
        const all = server.packages?.[options.params?.['projectId'] ?? ''] ?? [];
        const size = server.packagePageSize ?? 200;
        const from = Number(options.query?.['cursor'] ?? 0);
        const nextCursor = from + size < all.length ? String(from + size) : null;
        return ok({ data: all.slice(from, from + size), page: { limit: size, nextCursor } });
      }
      case getMaterialSampleRoute.operationId:
        return server.sample
          ? ok(server.sample)
          : Promise.reject(refusal(404, 'NOT_FOUND', route.operationId));
      case getMaterialSampleChoicesRoute.operationId:
        return ok(server.sampleChoices);
      case saveMaterialSampleRoute.operationId:
      case addSampleLogEntryRoute.operationId:
        return ok(server.sample);
      case downloadAttachmentRoute.operationId:
        return ok({
          filename: 'tile-data-sheet.pdf',
          download: {
            url: 'https://storage.example.test/file',
            expiresAt: '2026-12-22T12:00:00.000Z',
          },
        });
      case listSubmittalsRoute.operationId: {
        const all =
          options.query?.['filter[waitingOn]'] === 'me'
            ? records.filter((entry) => entry.reviewSteps.some((step) => step.choices.length > 0))
            : options.query?.['filter[review]'] === 'late'
              ? records.filter((entry) => (entry.reviewDueOn ?? '9999') < '2026-01-01')
              : records;
        const from = Number(options.query?.['cursor'] ?? 0);
        const to = from + (server.pageSize ?? all.length);
        const nextCursor = to < all.length ? String(to) : null;
        return ok({ data: all.slice(from, to), page: { limit: 50, nextCursor } });
      }
      case getSubmittalRoute.operationId: {
        const found = record();
        return found ? ok(found) : Promise.reject(refusal(404, 'NOT_FOUND', route.operationId));
      }
      case askForSubmittalDocumentsAgainRoute.operationId:
        return Promise.resolve({ status: 202, data: { asked: server.asked ?? 1 } });
      case createSignatureChallengeRoute.operationId:
        return Promise.resolve({ status: 201, data: server.signing ?? challenge() });
      case listSubmittalSignaturesRoute.operationId:
        return ok({ data: server.signatures ?? [] });
      case listPointsRoute.operationId:
        return ok(
          server.points ?? {
            canAnswer: false,
            canJudge: false,
            unanswered: 0,
            stepDrafts: null,
            data: [],
          },
        );
      case putPointAnswerRoute.operationId:
      case putPointAnswersRoute.operationId:
      case deletePointAnswerRoute.operationId:
      case putPointVerdictRoute.operationId:
      case deletePointVerdictRoute.operationId:
        return server.refuseChanges ? Promise.reject(server.refuseChanges) : ok(server.points);
      case listMarkupLayersRoute.operationId: {
        if (!server.sealed) return Promise.reject(new Error(`Not faked: ${route.operationId}`));
        const fileId = options.params?.['fileId'] ?? '';
        return ok({
          fileId,
          canvasFileId: fileId,
          editable: false,
          myDraftLayerId: null,
          stepDrafts: null,
          data: server.sealed.flatMap((entry) => (entry.fileId === fileId ? [entry.layer] : [])),
        });
      }
      case listReviewCommentsRoute.operationId:
        if (server.sealed && !server.stepDrafts) {
          return ok({ editable: false, stepDrafts: null, data: [] });
        }
        return server.stepDrafts
          ? ok({ editable: true, stepDrafts: server.stepDrafts, data: [] })
          : Promise.reject(new Error(`Not faked: ${route.operationId}`));
      case listAttachmentsRoute.operationId:
        return ok({ items: server.files ?? [], nextCursor: null });
      case createAttachmentRoute.operationId:
        return server.refuseChanges
          ? Promise.reject(server.refuseChanges)
          : Promise.resolve({
              status: 201,
              data: {
                attachment: attachment({ id: id('0a009'), status: 'pending_upload' }),
                upload: {
                  url: 'https://storage.example.test/slot',
                  method: 'PUT',
                  headers: { 'content-type': 'application/pdf' },
                  expiresAt: '2026-12-22T12:00:00.000Z',
                },
              },
            });
      case completeAttachmentRoute.operationId:
        return ok(attachment({ id: id('0a009'), status: 'quarantined' }));
      case confirmSubmittalDrawingRoute.operationId:
      case setSubmittalFileRoute.operationId:
      case removeSubmittalFileRoute.operationId:
      case createSubmittalRoute.operationId:
      case updateSubmittalRoute.operationId:
      case submitSubmittalRoute.operationId:
      case decideWorkflowStepRoute.operationId:
        return server.refuseChanges
          ? Promise.reject(server.refuseChanges)
          : ok(record() ?? records[0]);
      default:
        return Promise.reject(new Error(`Not faked: ${route.operationId}`));
    }
  });
  return { client: { call } as unknown as ApiClient, call };
}
