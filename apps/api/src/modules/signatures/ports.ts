import type { SignatureFileRelation, WorkflowDecisionOutcome } from '@pm/contracts';
import type { Permission, Principal, ResourceContext } from '@pm/policy';
import type { Attachment, IntentCode } from '@pm/signature-core';
import {
  type AcrLevel,
  type SessionAuthentication,
  type StepUpCheck,
  StepUpRequiredError,
} from '../../platform/authz/step-up.js';
import type { RecordClass } from './evidence-tables.js';
import type { DomainError } from '../../platform/errors/domain-error.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

/** What the signatures module asks of other modules (design section 3). It writes none of theirs. */

/** A record as it can be signed now. */
export interface SignableRecord {
  readonly recordType: string;
  readonly recordId: string;
  /** The human reference printed on the record, such as `SUB-0012`. */
  readonly ref: string;
  readonly projectId: string;
  readonly rowVersion: number;
  /** The canonical bytes of the signed fields. */
  readonly snapshot: Uint8Array;
  readonly snapshotSchemaVersion: number;
  readonly attachments: readonly Attachment[];
  /** False when any signed field is masked for the person asking. */
  readonly fullyVisible: boolean;
  /** Where in a workflow the signature is made; all null outside one. */
  readonly context: {
    readonly workflowInstanceId: string | null;
    readonly stepId: string | null;
    readonly cycle: number | null;
    /** For a step decision: the engine's `WorkflowDecisionOutcome`, or no decision can use it. */
    readonly outcome: string | null;
  };
  /** The acts this record accepts a signature for, now. */
  readonly intents: readonly IntentCode[];
  /**
   * Why the record cannot be signed yet, when it is a matter of its files. Thrown to the signer as
   * it is, so that they learn what to wait for or put right.
   */
  readonly unready?: DomainError;
  /** What the signer is shown besides the hashes. Not part of what is signed. */
  readonly shown?: {
    readonly revisionNo: number | null;
    /** The record's title, as it is in what is signed. */
    readonly title: { readonly en: string | null; readonly ar: string | null } | null;
    /** By `documentVersionId`: the name each file was uploaded under. */
    readonly fileNames: ReadonlyMap<string, string>;
  };
}

/** The files a signed step reviewed, as the record holds them today. */
export interface StoredFiles {
  /** By `documentVersionId`: the hash of what a signature of it covers. */
  readonly blobSha256: Readonly<Record<string, string>>;
  readonly currentDocumentVersionIds: readonly string[];
}

/** What one caller may read of a record's signatures. */
export interface SignatureReading {
  /** The human reference printed on the record. */
  readonly reference: string;
  /** What `signature:verify` is decided on. */
  readonly resource: ResourceContext;
  /**
   * The steps whose result this caller may read, each with the sign-in level its template asks.
   * A signature of any other step is not there for them: it would give the result away.
   */
  readonly steps: ReadonlyMap<string, AcrLevel>;
}

/** A file of a signed step that is not among the bytes that were signed. */
export interface FileOfStep {
  readonly recordId: string;
  readonly stepId: string;
  readonly relation: Exclude<SignatureFileRelation, 'signed'>;
  /**
   * For a file that reached the signer as a copy: the entry the sealed statement must list, so that
   * a file that was on the record but not among what was signed is tied to no signature.
   */
  readonly signedAs?: { readonly documentVersionId: string; readonly sha256: string };
}

/** How a record's signatures are read after they were made. */
export interface SignatureReadingPort {
  /** Undefined when the record is hidden from the caller. */
  read(
    tx: TenantTransaction,
    request: {
      readonly principal: Principal;
      readonly projectId: string;
      readonly recordId: string;
    },
  ): Promise<SignatureReading | undefined>;
  /** The steps of this project that hold a file of these bytes which was not itself signed. */
  filesWithHash(
    tx: TenantTransaction,
    request: { readonly projectId: string; readonly sha256: string },
  ): Promise<readonly FileOfStep[]>;
}

/** What the signer is about to decide on a step, which is part of what they sign. */
export interface DecisionToSign {
  /** Null for a signature outside a step decision. */
  readonly outcome: WorkflowDecisionOutcome | null;
  /** SHA-256 of the comment in the one form that is stored (`decisionComment`), or null. */
  readonly commentSha256: string | null;
  /** A UAE date the decision fixes for sending the record again, where the record keeps one. */
  readonly resubmissionDueOn?: string | undefined;
}

/**
 * Registered per record type by the module that owns the record.
 *
 * The owner guarantees that the snapshot covers everything the signature stands for. For a review
 * that is the submitted fields and also the outcome code, the reviewer's comment text and the hash
 * of the markup and stamp set, so that none of them can change between the challenge and the
 * commit. `expectReviewSnapshotCovers` in the test support checks a port for it. The port puts
 * the `outcome` and `commentSha256` it is asked with into the snapshot, and the outcome into
 * `context.outcome`.
 */
export interface SignableRecordPort {
  readonly recordType: string;
  /** How many people revoke a signature of this record: two on a financial or contract one. */
  readonly revocationApprovals: 1 | 2;
  /** The class of the record's own table: its evidence is kept in tables of the same class. */
  readonly recordClass: RecordClass;
  /**
   * The record as the caller's company sees it, or undefined when it is hidden from it. With
   * `forUpdate` the row is held until the transaction ends, so that two signatures of one record
   * cannot both extend the same chain.
   */
  load(
    tx: TenantTransaction,
    request: DecisionToSign & {
      readonly recordId: string;
      readonly stepId: string | null;
      readonly forUpdate: boolean;
    },
  ): Promise<SignableRecord | undefined>;
  /**
   * The files behind an earlier signature of a step, for checking it. Undefined when the caller's
   * company cannot see them. A record without this has its attachment check reported as not run.
   */
  storedFiles?(
    tx: TenantTransaction,
    request: { readonly recordId: string; readonly stepId: string },
  ): Promise<StoredFiles | undefined>;
  /** Without it, no signature of this record type can be checked through the routes. */
  readonly reading?: SignatureReadingPort;
}

/** The sign-in behind a signature, as `StepUpCheck` gives it. Its `eventId` is the evidence. */
export type Authentication = SessionAuthentication;

/**
 * Exactly the platform's `StepUpCheck`, so that wiring the real one changes nothing here: it
 * returns the facts or throws `401 STEP_UP_REQUIRED`.
 */
export type StepUpPort = StepUpCheck;

/**
 * What stands until the sign-in module's check is wired: nobody has authenticated recently, so
 * every signature is refused. No profile has a stand-in that says yes.
 */
export const UNWIRED_STEP_UP: StepUpPort = {
  require: (_request, level) => Promise.reject(new StepUpRequiredError(level)),
};

/** Who the signer is, as the statement names them and as their sealed snapshot keeps them. */
export interface SignerDescription {
  readonly idpIssuer: string;
  readonly idpSub: string;
  /** The role the signer holds on the project now. */
  readonly roleKey: string;
  /** Personal values: stored only sealed under the signer's key. */
  readonly name: {
    readonly nameEn: string;
    readonly nameAr: string | null;
    readonly jobTitle: string | null;
  };
}

/** Answered by the modules that own people and seats. */
export interface SignerDirectory {
  describe(
    tx: TenantTransaction,
    signer: {
      readonly tenantId: string;
      readonly userId: string;
      readonly organisationId: string;
      readonly projectId: string;
      /** The sign-in behind the signature: who the identity provider says this is. */
      readonly identity: Authentication['identity'];
      /** The permission the signer acts with, which picks the role they sign as. */
      readonly permission: Permission;
    },
  ): Promise<SignerDescription>;
}
