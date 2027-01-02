import type { PartyProposal } from '@pm/contracts';
import type { NamedWorkPackage, SubmittalFile } from '@pm/contracts';
import type { ReviewSheetRecord, ReviewStepRecord } from './domain/review-view.js';
import type { SubmittalKind } from './domain/submittal-requirements.js';
import type { SubmittalState } from './domain/submittal-state.js';

export interface SubmittalCaller {
  readonly tenantId: string;
  readonly userId: string;
  /** The organisation the caller acts for on the project. */
  readonly orgId: string;
}

export interface SubmittalRevisionRecord {
  readonly id: string;
  readonly revisionNo: number;
  readonly state: SubmittalState;
  readonly submittedAt: Date | null;
  /** A date in the UAE, `YYYY-MM-DD`. */
  readonly reviewDueOn: string | null;
  readonly resubmissionDueOn: string | null;
}

/** A named file, with how far its copy for review is. */
export interface SubmittalFileRecord extends Omit<SubmittalFile, 'drawing'> {
  readonly uploadedOrgId: string;
  /** What the reader may do with it depends on who reads. */
  readonly drawing?: Omit<
    NonNullable<SubmittalFile['drawing']>,
    'mayConfirm' | 'mayDownloadSource'
  >;
}

/** A submittal with the latest revision the caller may read. */
export interface Submittal {
  readonly id: string;
  readonly projectId: string;
  readonly ref: string | null;
  readonly kind: SubmittalKind;
  /** The date offered today for sending it again; only on a single record under review. */
  readonly proposedResubmissionOn?: string | null;
  /** The date one of the reviews of this round has already fixed, while it can still be met. */
  readonly keptResubmissionOn?: string;
  readonly reviewDueOn: string | null;
  readonly resubmissionDueOn: string | null;
  readonly state: SubmittalState;
  readonly revisionId: string;
  readonly revisionNo: number;
  readonly titleEn: string | null;
  readonly titleAr: string | null;
  readonly specSection: string | null;
  /** The row of the specification index the section text names, if it names one. */
  readonly specSectionId: string | null;
  readonly countryOfOrigin: string | null;
  readonly sampleDescription: string | null;
  readonly proposedAs: PartyProposal | null;
  readonly companyName: string | null;
  readonly tradeLicenceNo: string | null;
  readonly companyClassification: string | null;
  readonly approvedActivities: string | null;
  readonly companyReferences: string | null;
  readonly municipalityNote: string | null;
  /** The activity a method statement or RAMS is written for. */
  readonly activityNodeId: string | null;
  readonly drawingRef: string | null;
  readonly disciplineCode: string | null;
  readonly wbsNodeId: string | null;
  readonly locationNodeId: string | null;
  /** The path of the location node, which the policy's location condition reads. */
  readonly locationPath: string | null;
  readonly subcontractorOrgId: string | null;
  readonly ownerOrgId: string;
  readonly ownerOrgName: string;
  /** The revisions row security lets this company read, newest first. */
  readonly revisions: readonly SubmittalRevisionRecord[];
  /** The files of the revision shown that are named and not deleted. */
  readonly files: readonly SubmittalFileRecord[];
  readonly workPackage: NamedWorkPackage | null;
  /** Whether another company was given the revision shown, which ends the right to recall it. */
  readonly sharedOutside: boolean;
  readonly handlerUserId: string;
  /** Who prepared the revision shown: they never decide on it. */
  readonly contributorIds: readonly string[];
  /** The companies besides the uploader's that read the CAD file of the revision's drawing. */
  readonly cadReaderOrgIds: readonly string[];
  /** The opened steps of the revision shown. */
  readonly reviewSteps: readonly ReviewStepRecord[];
  /** The review sheets of every revision the caller may read. Who is told of each is decided later. */
  readonly reviewSheets: readonly ReviewSheetRecord[];
  readonly createdBy: string | null;
  readonly rowVersion: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** What the policy service decides a record on. */
export type SubmittalAttributes = Pick<
  Submittal,
  'ownerOrgId' | 'disciplineCode' | 'locationPath'
> & { readonly id?: string; readonly createdBy?: string | null };

/** The caller's own rights, asked for each record. Built from the principal by `submittal.access`. */
export interface SubmittalAccess {
  mayView(record: SubmittalAttributes): boolean;
  mayCreate(record: SubmittalAttributes): boolean;
  mayEdit(record: SubmittalAttributes): boolean;
  maySubmit(record: SubmittalAttributes): boolean;
  /** Withdraw the record for good. */
  mayClose(record: SubmittalAttributes): boolean;
  /** Whether the caller holds the permission one outcome of a step needs. */
  mayDecide(record: SubmittalAttributes, permission: string): boolean;
}
