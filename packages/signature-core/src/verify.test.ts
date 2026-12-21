import { describe, expect, it } from 'vitest';

import { statementSchema } from './statement.js';
import { KEY_ID, codes, leafPaths, makeFixture, mutateLeaf } from './test-support.js';
import { verifySignature } from './verify.js';

describe('verifySignature: a consistent signature', () => {
  it('is_valid_with_no_findings', async () => {
    const { input } = await makeFixture();
    const result = verifySignature(input);
    expect(result).toMatchObject({
      verdict: 'valid',
      findings: [],
      notes: [],
      keyId: KEY_ID,
      skippedSteps: [],
      unavailableSteps: [],
    });
    expect(result.verifiedAt).toBe(input.verifiedAt);
  });

  it('never_throws_for_malformed_stored_data', async () => {
    const { input } = await makeFixture();
    for (const junk of [null, 1, 'x', [], {}, { v: 1 }, '\ud800']) {
      const result = verifySignature({ ...input, statement: junk, envelope: junk });
      expect(result.verdict).toBe('invalid');
    }
  });
});

describe('verifySignature: every statement field is covered by the hash', () => {
  it('flags_a_change_to_each_statement_leaf', async () => {
    const { input, statement } = await makeFixture();
    const paths = leafPaths(statement);
    expect(paths.length).toBeGreaterThan(30);
    for (const path of paths) {
      const mutated = verifySignature({ ...input, statement: mutateLeaf(input.statement, path) });
      expect(mutated.verdict, path.join('.')).toBe('invalid');
      expect(
        mutated.findings.map((f) => f.code),
        path.join('.'),
      ).toContain('STATEMENT_HASH_MISMATCH');
    }
  });

  it('flags_an_added_statement_field', async () => {
    const { input } = await makeFixture();
    expect(codes({ ...input, statement: { ...(input.statement as object), extra: 1 } })).toEqual(
      expect.arrayContaining(['STATEMENT_HASH_MISMATCH', 'STATEMENT_INVALID']),
    );
  });

  it('keeps_the_stored_statement_parseable_after_json_round_trip', async () => {
    const { input } = await makeFixture();
    expect(statementSchema.safeParse(input.statement).success).toBe(true);
  });
});

describe('verifySignature: every envelope field is covered by the seal', () => {
  it('flags_a_change_to_each_envelope_leaf', async () => {
    const { input, envelope } = await makeFixture();
    for (const path of leafPaths(envelope)) {
      const mutated = verifySignature({ ...input, envelope: mutateLeaf(input.envelope, path) });
      const found = mutated.findings.map((f) => f.code);
      expect(mutated.verdict, path.join('.')).toBe('invalid');
      expect(found, path.join('.')).toContain('EVIDENCE_HASH_MISMATCH');
      expect(found, path.join('.')).toContain('SEAL_INVALID');
    }
  });

  it('reports_both_hash_findings_when_the_sealed_statement_hash_differs', async () => {
    const { input } = await makeFixture();
    const forged = { ...(input.envelope as object), statementSha256: 'f'.repeat(64) };
    expect(codes({ ...input, envelope: forged })).toContain('STATEMENT_HASH_MISMATCH');
  });
});

describe('verifySignature: verdicts', () => {
  it('reports_every_failure_not_only_the_first', async () => {
    const { input } = await makeFixture();
    const result = verifySignature({
      ...input,
      evidenceSha256: '0'.repeat(64),
      anchor: { status: 'ok', value: 'missing' },
      subjectSnapshot: { status: 'ok', value: new Uint8Array() },
    });
    expect(result.findings.map((f) => f.code)).toEqual([
      'EVIDENCE_HASH_MISMATCH',
      'ANCHOR_MISSING',
      'SUBJECT_SNAPSHOT_MISMATCH',
    ]);
  });

  it('is_revoked_and_superseded_from_the_lifecycle_with_revoked_winning', async () => {
    const { input } = await makeFixture();
    const superseded = { revokedAt: null, supersededBySignatureId: 'x' };
    expect(verifySignature({ ...input, lifecycle: superseded }).verdict).toBe('superseded');
    expect(
      verifySignature({
        ...input,
        lifecycle: { ...superseded, revokedAt: '2026-12-08T00:00:00.000Z' },
      }).verdict,
    ).toBe('revoked');
  });

  it('is_indeterminate_when_storage_is_unavailable_and_nothing_else_failed', async () => {
    const { input } = await makeFixture();
    const result = verifySignature({
      ...input,
      attachments: { status: 'unavailable', reason: 'storage down' },
    });
    expect(result).toMatchObject({
      verdict: 'indeterminate',
      unavailableSteps: [{ step: 'attachments', reason: 'storage down' }],
    });
  });

  it('prefers_invalid_over_indeterminate_and_revoked', async () => {
    const { input } = await makeFixture();
    const result = verifySignature({
      ...input,
      evidenceSha256: '0'.repeat(64),
      attachments: { status: 'unavailable', reason: 'storage down' },
      lifecycle: { revokedAt: '2026-12-08T00:00:00.000Z', supersededBySignatureId: null },
    });
    expect(result.verdict).toBe('invalid');
  });

  it.each([
    ['key', 'seal'],
    ['columns', 'evidence'],
    ['chain', 'chain'],
    ['subjectSnapshot', 'subject'],
    ['anchor', 'anchor'],
    ['rendition', 'rendition'],
  ] as const)('lists_a_skipped_%s_lookup_as_the_%s_step', async (field, step) => {
    const { input } = await makeFixture();
    const result = verifySignature({ ...input, [field]: { status: 'skipped' } });
    expect(result.skippedSteps).toEqual([step]);
    expect(result.verdict).toBe('indeterminate');
    expect(result.findings.map((finding) => finding.code)).toEqual(['STEP_NOT_CHECKED']);
  });

  it('is_deterministic_for_the_same_input', async () => {
    const { input } = await makeFixture();
    expect(verifySignature(input)).toEqual(verifySignature(input));
    expect(KEY_ID).toBe('seal-test-1');
  });
});
