import {
  correctFormRoute,
  createFormSignatureChallengeRoute,
  createFormSubmissionRoute,
  downloadAttachmentRoute,
  getFormSubmissionRoute,
  listAttachmentsRoute,
  listFormChoicesRoute,
  listFormSubmissionsRoute,
  saveFormValuesRoute,
  submitFormRoute,
  type AttachmentResponse,
  type FormSignatureChallengeResponse,
  type FormSubmissionDetail,
  type RouteContract,
} from '@pm/contracts';
import { vi } from 'vitest';
import type { ApiClient, CallOptions } from '../api/client';
import { TEST_ORGANISATION_ID } from './fake-ids';

export const SUBMISSION_ID = '0190c7a1-0000-7000-8000-0000000000a1';
export const VERSION_ID = '0190c7a1-0000-7000-8000-0000000000a2';
export const PLACE_ID = '0190c7a1-0000-7000-8000-0000000000a3';

const text = (en: string, ar: string) => ({ en, ar });

/** A small checklist with a place, one item and a signature. */
export const DOCUMENT = {
  schema: 1,
  key: 'hse.housekeeping_weekly',
  title: text('Weekly housekeeping', 'النظافة الأسبوعية'),
  kind: 'checklist',
  bind: { mode: 'standalone' },
  audience: { parties: ['contractor'] },
  sections: [
    {
      key: 'checks',
      title: text('Checks', 'بنود الفحص'),
      fields: [
        { key: 'area', type: 'location', label: text('Area', 'المنطقة'), required: true },
        {
          key: 'walkways',
          type: 'check',
          label: text('Walkways are clear', 'الممرات خالية'),
          required: true,
          allowNa: true,
          note: 'required_on_fail',
        },
        {
          key: 'signature',
          type: 'signature',
          label: text('Inspector', 'المفتش'),
          methods: ['typed'],
          signerPermission: 'form_submission:submit',
          required: true,
        },
      ],
    },
  ],
};

export function submission(changes: Partial<FormSubmissionDetail> = {}): FormSubmissionDetail {
  return {
    id: SUBMISSION_ID,
    ref: 'FRM-TWR-0001',
    status: 'draft',
    definitionId: '0190c7a1-0000-7000-8000-0000000000a4',
    versionId: VERSION_ID,
    versionNumber: 1,
    formKey: DOCUMENT.key,
    formKind: DOCUMENT.kind,
    title: DOCUMENT.title,
    revisionNo: 0,
    ownerOrgId: TEST_ORGANISATION_ID,
    locationNodeId: null,
    createdAt: '2026-12-20T08:00:00.000Z',
    submittedAt: null,
    rowVersion: 1,
    document: DOCUMENT,
    values: {},
    places: [{ id: PLACE_ID, code: 'B1', nameEn: 'Block 1', nameAr: 'المبنى ١' }],
    morePlaces: false,
    revisions: [],
    isMine: true,
    ...changes,
  };
}

export interface FakeForms {
  /** The one filled-in form the server holds. Commands change it. */
  record?: FormSubmissionDetail;
  /** Answers a call itself, to hold it back or to fail it; `undefined` leaves it to the fake. */
  intercept?: (
    route: RouteContract,
    options: CallOptions | undefined,
    change: (changes: Partial<FormSubmissionDetail>) => Promise<unknown>,
  ) => Promise<unknown> | undefined;
  files?: readonly AttachmentResponse[];
}

export const challenge = (
  changes: Partial<FormSignatureChallengeResponse> = {},
): FormSignatureChallengeResponse => ({
  challengeId: '0190c7a1-0000-7000-8000-0000000000a5',
  ref: 'FRM-TWR-0001',
  title: DOCUMENT.title,
  subjectSha256: 'a'.repeat(64),
  intent: {
    code: 'certify',
    version: 1,
    textEn: 'I certify this record.',
    textAr: 'أقر بصحة هذا السجل.',
  },
  revisionNo: 1,
  files: [],
  signer: { nameEn: 'Dev User', nameAr: null, roleKey: 'project_manager' },
  expiresAt: '2026-12-20T09:00:00.000Z',
  ...changes,
});

/** A stand-in for the form routes at the client's edge. */
export function fakeForms(server: FakeForms = {}) {
  let held = server.record ?? submission();
  const ok = <T>(data: T, status = 200) => Promise.resolve({ status, data });
  const change = (changes: Partial<FormSubmissionDetail>) => {
    held = { ...held, ...changes, rowVersion: held.rowVersion + 1 };
    return ok(held);
  };
  const call = vi.fn((route: RouteContract, options?: CallOptions) => {
    const body = options?.body as { values?: Record<string, unknown>; reason?: string };
    const own = server.intercept?.(route, options, change);
    if (own) return own;
    switch (route.operationId) {
      case listFormSubmissionsRoute.operationId:
        return ok({ items: [held], nextCursor: null });
      case listFormChoicesRoute.operationId:
        return ok({
          items: [
            {
              versionId: VERSION_ID,
              definitionId: held.definitionId,
              key: held.formKey,
              kind: held.formKind,
              number: 1,
              title: held.title,
              needsSignature: true,
            },
          ],
        });
      case createFormSubmissionRoute.operationId:
        return ok(held, 201);
      case getFormSubmissionRoute.operationId:
        return ok(held);
      case listAttachmentsRoute.operationId:
        return ok({ items: server.files ?? [], nextCursor: null });
      case downloadAttachmentRoute.operationId:
        return ok({
          filename: 'walkway.png',
          download: { url: 'https://storage.example.test/walkway', headers: {} },
        });
      case saveFormValuesRoute.operationId:
        return change({ values: body.values ?? {} });
      case createFormSignatureChallengeRoute.operationId:
        return ok(challenge({ ref: held.ref }), 201);
      case submitFormRoute.operationId:
        return change({ status: 'submitted', revisionNo: 1 });
      case correctFormRoute.operationId:
        return change({ status: 'draft' });
      default:
        return Promise.reject(new Error(`No answer for ${route.operationId}.`));
    }
  });
  const client = { call, file: () => Promise.reject(new Error('No files.')) };
  return { client: client as unknown as ApiClient, call };
}
