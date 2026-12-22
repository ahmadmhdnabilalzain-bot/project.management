import type { Attachment, IntentCode } from '@pm/signature-core';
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
    readonly outcome: string | null;
  };
  /** The acts this record accepts a signature for, now. */
  readonly intents: readonly IntentCode[];
}

/**
 * Registered per record type by the module that owns the record.
 *
 * The owner guarantees that the snapshot covers everything the signature stands for. For a review
 * that is the submitted fields and also the outcome code, the reviewer's comment text and the hash
 * of the markup and stamp set, so that none of them can change between the challenge and the
 * commit. `expectReviewSnapshotCovers` in the test support checks a port for it.
 */
export interface SignableRecordPort {
  readonly recordType: string;
  /**
   * The record as the caller's company sees it, or undefined when it is hidden from it. With
   * `forUpdate` the row is held until the transaction ends, so that two signatures of one record
   * cannot both extend the same chain.
   */
  load(
    tx: TenantTransaction,
    request: {
      readonly recordId: string;
      readonly stepId: string | null;
      readonly forUpdate: boolean;
    },
  ): Promise<SignableRecord | undefined>;
}

/** The last login or step-up of a session. The sign-in module implements it. */
export interface Authentication {
  readonly authTime: Date;
  /** The platform ACR, such as `pm-password`. */
  readonly acr: string;
  readonly amr: readonly string[];
  /** The audit event of the step-up, when there was one. */
  readonly stepupRef: string | null;
}

export interface StepUpPort {
  /** Null when the session cannot show when and how its person authenticated. */
  authenticationOf(sessionId: string): Promise<Authentication | null>;
}

/**
 * What stands until the sign-in module provides the real one: nobody has authenticated recently,
 * so every signature is refused. No profile has a stand-in that says yes.
 */
export const UNWIRED_STEP_UP: StepUpPort = { authenticationOf: () => Promise.resolve(null) };
