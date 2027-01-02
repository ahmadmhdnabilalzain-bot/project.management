/**
 * Signing a decision on a record of the approval engine. A module says what the record is (its
 * signed fields, who reads it); the step, the cycle, the outcome, the comment and the acts it
 * accepts are the same for every record and are filled in here.
 */
import type { Principal, ResourceContext } from '@pm/policy';
import { canonicalBytes } from '@pm/signature-core';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { signingStepsOf } from '../../platform/workflow/signing-steps.js';
import type { RecordClass } from '../evidence-tables.js';
import type { SignableRecordPort, SignatureReadingPort } from '../ports.js';
import { DEFAULT_SIGNING_ACR } from './decision-signing.js';
import { INTENTS_FOR } from './step-signature-verifier.js';

/** A record as the caller's company holds it now. */
export interface EngineRecord {
  readonly ref: string;
  readonly projectId: string;
  readonly rowVersion: number;
  readonly title: { readonly en: string | null; readonly ar: string | null };
  /** Everything the signature stands for besides the decision. Plain JSON: no bigint, no Date. */
  readonly fields: Readonly<Record<string, unknown>>;
  /** False when a signed field is hidden from the caller. */
  readonly fullyVisible: boolean;
}

export interface EngineRecordSource {
  readonly recordType: string;
  readonly recordClass: RecordClass;
  readonly revocationApprovals: 1 | 2;
  /** Raised whenever the shape of `fields` changes. */
  readonly snapshotSchemaVersion: number;
  /** Undefined when hidden. With `forUpdate`, hold the record's row until the transaction ends. */
  load(
    tx: TenantTransaction,
    request: { readonly recordId: string; readonly forUpdate: boolean },
  ): Promise<EngineRecord | undefined>;
  /** Who reads the record's approval and its signatures: the module's own rule. */
  read(
    tx: TenantTransaction,
    request: {
      readonly principal: Principal;
      readonly projectId: string;
      readonly recordId: string;
    },
  ): Promise<{ readonly reference: string; readonly resource: ResourceContext } | undefined>;
}

function reading(source: EngineRecordSource): SignatureReadingPort {
  return {
    async read(tx, request) {
      const readable = await source.read(tx, request);
      if (readable === undefined) return undefined;
      const steps = await signingStepsOf(tx, { type: source.recordType, id: request.recordId });
      return {
        ...readable,
        steps: new Map(
          [...steps].map(([stepId, step]) => [stepId, step.minimumAcr ?? DEFAULT_SIGNING_ACR]),
        ),
      };
    },
    // Such a record signs its fields and no file, so no file leads to one of its signatures.
    filesWithHash: () => Promise.resolve([]),
  };
}

export function engineRecordSigning(source: EngineRecordSource): SignableRecordPort {
  const { recordType, recordClass, revocationApprovals, snapshotSchemaVersion } = source;
  return {
    recordType,
    recordClass,
    revocationApprovals,
    async load(tx, { recordId, stepId, forUpdate, outcome, commentSha256, resubmissionDueOn }) {
      if (stepId === null) return undefined;
      const record = await source.load(tx, { recordId, forUpdate });
      if (record === undefined) return undefined;
      // A step of another record is not a step of this one.
      const step = (await signingStepsOf(tx, { type: recordType, id: recordId })).get(stepId);
      if (step === undefined) return undefined;
      const signed = {
        ...record.fields,
        outcome,
        commentSha256,
        ...(resubmissionDueOn === undefined ? {} : { resubmissionDueOn }),
      };
      return {
        recordType,
        recordId,
        ref: record.ref,
        projectId: record.projectId,
        rowVersion: record.rowVersion,
        snapshot: canonicalBytes(signed),
        snapshotSchemaVersion,
        attachments: [],
        fullyVisible: record.fullyVisible,
        context: { workflowInstanceId: step.instanceId, stepId, cycle: step.cycle, outcome },
        intents: outcome === null ? [] : INTENTS_FOR[outcome],
        shown: { revisionNo: null, title: record.title, fileNames: new Map() },
      };
    },
    // No file is signed, so there is none that could have changed: the check runs and passes.
    storedFiles: () => Promise.resolve({ blobSha256: {}, currentDocumentVersionIds: [] }),
    reading: reading(source),
  };
}
