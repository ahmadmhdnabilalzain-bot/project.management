import { recordSubjectIssues, sha256Hex } from '@pm/signature-core';
import type { SignableRecord } from '../ports.js';
import { MAX_SNAPSHOT_BYTES } from '../signature-limits.js';

/** The record module gave a record that no statement or evidence row can hold: its defect. */
export class SignableRecordInvalidError extends Error {
  constructor(record: SignableRecord, problems: readonly string[]) {
    super(`${record.recordType} ${record.recordId} cannot be signed: ${problems.join('; ')}`);
    this.name = new.target.name;
  }
}

/**
 * Checked when the challenge is made, so that nothing about a record can fail for the first time
 * after its signer has authenticated again.
 */
export function assertCanBeSigned(record: SignableRecord): void {
  const size = record.snapshot.length;
  const problems = [
    ...(size === 0 || size > MAX_SNAPSHOT_BYTES
      ? [`snapshot must be 1 to ${String(MAX_SNAPSHOT_BYTES)} bytes, not ${String(size)}`]
      : []),
    ...recordSubjectIssues(
      {
        recordType: record.recordType,
        recordId: record.recordId,
        ref: record.ref,
        version: { scheme: 'rowVersion', value: record.rowVersion },
        snapshotSchemaVersion: record.snapshotSchemaVersion,
        snapshotSha256: sha256Hex(record.snapshot),
        attachments: [...record.attachments],
      },
      record.context,
    ),
  ];
  if (problems.length > 0) throw new SignableRecordInvalidError(record, problems);
}
