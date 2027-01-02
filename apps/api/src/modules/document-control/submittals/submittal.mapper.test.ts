import { submittalDetailSchema } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { toAuditSnapshot, toRevisionDetail, toSubmittalDetail } from './submittal.mapper.js';
import type { Submittal } from './submittal.model.js';

const OWNER = '11111111-1111-4111-8111-111111111111';
const READER = '22222222-2222-4222-8222-222222222222';
const ID = '33333333-3333-4333-8333-333333333333';
const AT = new Date('2026-12-22T10:00:00.000Z');

const submittal = (change: Partial<Submittal> = {}): Submittal => ({
  id: ID,
  projectId: ID,
  ref: null,
  kind: 'mas',
  reviewDueOn: null,
  resubmissionDueOn: null,
  state: 'draft',
  revisionId: ID,
  revisionNo: 1,
  titleEn: 'Stone',
  titleAr: null,
  specSection: null,
  countryOfOrigin: null,
  drawingRef: null,
  disciplineCode: null,
  wbsNodeId: null,
  locationNodeId: null,
  locationPath: null,
  subcontractorOrgId: null,
  ownerOrgId: OWNER,
  ownerOrgName: 'Builder LLC',
  revisions: [
    {
      id: ID,
      revisionNo: 1,
      state: 'draft',
      submittedAt: null,
      reviewDueOn: null,
      resubmissionDueOn: null,
    },
  ],
  files: [],
  workPackage: null,
  sharedOutside: false,
  handlerUserId: ID,
  createdBy: ID,
  contributorIds: [],
  reviewSheets: [],
  cadReaderOrgIds: [],
  reviewSteps: [],
  rowVersion: 1,
  createdAt: AT,
  updatedAt: AT,
  ...change,
});

const viewer = (orgId: string, mayEdit: boolean, maySubmit = false) => ({
  caller: { orgId, userId: ID },
  access: {
    mayEdit: () => mayEdit,
    maySubmit: () => maySubmit,
    mayClose: () => false,
    mayCreate: () => false,
    mayDecide: () => false,
  },
});

describe('toSubmittalDetail', () => {
  it('matches the published contract', () => {
    const detail = toSubmittalDetail(submittal(), viewer(OWNER, true));

    expect(submittalDetailSchema.strict().parse(detail)).toEqual(detail);
  });

  it('names the handler to the owning company only', () => {
    expect(toSubmittalDetail(submittal(), viewer(OWNER, true)).handlerUserId).toBe(ID);
    expect(toSubmittalDetail(submittal(), viewer(READER, false)).handlerUserId).toBeNull();
  });

  it('offers the CAD file to the company that holds the revision, whoever uploaded it', () => {
    const uploadedByAnother = {
      uploadedOrgId: '44444444-4444-4444-8444-444444444444',
      copyFailureCode: null,
      drawing: { status: 'ready', failureCode: null, confirmedAt: null },
    } as unknown as Submittal['files'][number];
    const offered = (orgId: string) =>
      toSubmittalDetail(submittal({ files: [uploadedByAnother] }), viewer(orgId, false)).files[0]
        ?.drawing?.mayDownloadSource;

    expect([offered(OWNER), offered(READER)]).toEqual([true, false]);
  });

  it('offers submit on a draft of any revision to a caller who may submit', () => {
    expect(toSubmittalDetail(submittal(), viewer(OWNER, true, true)).actions).toEqual([
      'edit',
      'submit',
    ]);
    expect(
      toSubmittalDetail(submittal({ revisionNo: 2 }), viewer(OWNER, false, true)).actions,
    ).toEqual(['submit']);
  });

  it('offers edit on a draft to a caller who may edit, and nothing otherwise', () => {
    expect(toSubmittalDetail(submittal(), viewer(OWNER, true)).actions).toEqual(['edit']);
    expect(toSubmittalDetail(submittal(), viewer(OWNER, false)).actions).toEqual([]);
    expect(
      toSubmittalDetail(submittal({ state: 'in_review' }), viewer(OWNER, true)).actions,
    ).toEqual([]);
  });

  it('says work may proceed only after an approval, with its review code', () => {
    const of = (state: Submittal['state']) => {
      const { workMayProceed, outcomeCode } = toSubmittalDetail(
        submittal({ state }),
        viewer(READER, false),
      );
      return [workMayProceed, outcomeCode];
    };

    expect(of('in_review')).toEqual([false, null]);
    expect(of('returned')).toEqual([false, 'C']);
    expect(of('rejected')).toEqual([false, 'D']);
    expect(of('approved')).toEqual([true, 'A']);
    expect(of('approved_with_comments')).toEqual([true, 'B']);
  });
});

describe('the files of a submittal in a response', () => {
  const file = {
    attachmentId: ID,
    role: 'datasheet' as const,
    copyState: 'refused' as const,
    copyFailureCode: 'SOURCE_ENCRYPTED',
    uploadedOrgId: OWNER,
  };
  it.each([
    ['the record', toSubmittalDetail],
    ['one of its revisions', toRevisionDetail],
  ])(
    'by %s gives the reason of a refusal to the company that uploaded the file alone',
    (_, map) => {
      const shown = (orgId: string) =>
        map(submittal({ files: [file] }), viewer(orgId, false)).files;

      expect(shown(OWNER)).toEqual([
        {
          attachmentId: ID,
          role: 'datasheet',
          copyState: 'refused',
          copyFailureCode: 'SOURCE_ENCRYPTED',
        },
      ]);
      expect(shown(READER)).toEqual([
        { attachmentId: ID, role: 'datasheet', copyState: 'refused', copyFailureCode: null },
      ]);
    },
  );

  it('keeps neither the copy state nor the package name in the audit chain', () => {
    const kept = toAuditSnapshot(submittal({ files: [file] }));

    expect(kept.files).toEqual([{ attachmentId: ID, role: 'datasheet' }]);
    expect(kept).not.toHaveProperty('workPackage');
  });
});
