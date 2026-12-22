import { describe, expect, it } from 'vitest';

import { sha256Hex } from './hash.js';
import { KEY_ID, codes, makeFixture } from './test-support.js';
import { verifySignature } from './verify.js';

describe('verifySignature: authentication level', () => {
  it('LEVEL_BELOW_REQUIRED_when_the_sealed_acr_is_weaker_than_the_template_minimum', async () => {
    const { input } = await makeFixture(null, { acr: 'pm-password' });
    expect(codes({ ...input, requirement: { levelMin: 'basic', acrMin: 'pm-mfa' } })).toEqual([
      'LEVEL_BELOW_REQUIRED',
    ]);
  });

  it('stays_valid_when_the_sealed_acr_equals_the_template_minimum', async () => {
    const { input } = await makeFixture(null, { acr: 'pm-mfa' });
    expect(
      verifySignature({ ...input, requirement: { levelMin: 'basic', acrMin: 'pm-mfa' } }).verdict,
    ).toBe('valid');
    const basicAcrFixture = await makeFixture(null, { acr: 'pm-password' });
    expect(
      verifySignature({
        ...basicAcrFixture.input,
        requirement: { levelMin: 'basic', acrMin: 'pm-password' },
      }).verdict,
    ).toBe('valid');
  });

  it('stays_valid_when_the_sealed_acr_is_stronger_than_the_template_minimum', async () => {
    const { input } = await makeFixture(null, { acr: 'pm-mfa' });
    expect(
      verifySignature({ ...input, requirement: { levelMin: 'basic', acrMin: 'pm-password' } })
        .verdict,
    ).toBe('valid');
  });
});

describe('verifySignature: optional geolocation column', () => {
  it('COLUMN_HMAC_MISMATCH_when_the_geo_column_was_sealed_but_is_stored_as_null', async () => {
    const { input } = await makeFixture(null, { geoBytes: new TextEncoder().encode('geo-enc') });
    if (input.columns.status !== 'ok') throw new Error('fixture');
    const { hmacKey, storedBytes } = input.columns.value;
    expect(verifySignature(input).verdict).toBe('valid');
    const stripped = { ...storedBytes, geoEnc: null };
    const result = verifySignature({
      ...input,
      columns: { status: 'ok', value: { hmacKey, storedBytes: stripped } },
    });
    expect(result.findings).toEqual([
      expect.objectContaining({
        code: 'COLUMN_HMAC_MISMATCH',
        detail: expect.stringContaining('geoEnc') as string,
      }),
    ]);
  });

  it('COLUMN_HMAC_MISMATCH_when_geo_bytes_appear_that_the_seal_says_were_absent', async () => {
    const { input } = await makeFixture();
    if (input.columns.status !== 'ok') throw new Error('fixture');
    const { hmacKey, storedBytes } = input.columns.value;
    const added = { ...storedBytes, geoEnc: new Uint8Array([1]) };
    expect(
      codes({ ...input, columns: { status: 'ok', value: { hmacKey, storedBytes: added } } }),
    ).toEqual(['COLUMN_HMAC_MISMATCH']);
  });

  it('passes_when_the_geo_column_is_null_both_sealed_and_stored', async () => {
    const { input, envelope } = await makeFixture();
    expect(envelope.columnsHmac.geoEnc).toBeNull();
    expect(verifySignature(input).verdict).toBe('valid');
  });
});

describe('verifySignature: findings', () => {
  it('EVIDENCE_HASH_MISMATCH_when_the_stored_evidence_hash_is_wrong', async () => {
    const { input } = await makeFixture();
    expect(codes({ ...input, evidenceSha256: '0'.repeat(64) })).toEqual(['EVIDENCE_HASH_MISMATCH']);
  });

  it('SEAL_INVALID_when_the_signature_bytes_change', async () => {
    const { input } = await makeFixture();
    const flipped = new Uint8Array(input.sealSignature);
    flipped[10] = (flipped[10] ?? 0) ^ 1;
    expect(codes({ ...input, sealSignature: flipped })).toEqual(['SEAL_INVALID']);
  });

  it('COLUMN_HMAC_MISMATCH_names_every_changed_column', async () => {
    const { input } = await makeFixture();
    if (input.columns.status !== 'ok') throw new Error('fixture');
    const { storedBytes, hmacKey } = input.columns.value;
    const names = Object.keys(storedBytes);
    for (const name of names) {
      const changed = {
        ...storedBytes,
        [name]: new Uint8Array([...(storedBytes[name] ?? []), 1]),
      };
      const result = verifySignature({
        ...input,
        columns: { status: 'ok', value: { hmacKey, storedBytes: changed } },
      });
      expect(result.findings, name).toEqual([
        expect.objectContaining({
          code: 'COLUMN_HMAC_MISMATCH',
          detail: expect.stringContaining(name) as string,
        }),
      ]);
    }
  });

  it('COLUMN_HMAC_MISMATCH_when_a_stored_column_is_missing', async () => {
    const { input } = await makeFixture();
    if (input.columns.status !== 'ok') throw new Error('fixture');
    const { ipEnc: _dropped, ...rest } = input.columns.value.storedBytes;
    expect(
      codes({
        ...input,
        columns: {
          status: 'ok',
          value: { hmacKey: input.columns.value.hmacKey, storedBytes: rest },
        },
      }),
    ).toEqual(['COLUMN_HMAC_MISMATCH']);
  });

  it('COLUMN_HMAC_MISMATCH_when_the_tenant_key_is_wrong', async () => {
    const { input } = await makeFixture();
    if (input.columns.status !== 'ok') throw new Error('fixture');
    expect(
      codes({
        ...input,
        columns: { status: 'ok', value: { ...input.columns.value, hmacKey: new Uint8Array(32) } },
      }),
    ).toEqual(['COLUMN_HMAC_MISMATCH']);
  });

  it('KEY_UNKNOWN_when_no_key_is_stored', async () => {
    const { input } = await makeFixture();
    expect(codes({ ...input, key: { status: 'ok', value: null } })).toEqual(['KEY_UNKNOWN']);
  });

  it('SEAL_INVALID_when_the_key_is_another_key', async () => {
    const { input } = await makeFixture();
    const other = await makeFixture();
    if (
      input.key.status !== 'ok' ||
      other.input.key.status !== 'ok' ||
      other.input.key.value === null
    )
      throw new Error('fixture');
    expect(codes({ ...input, key: { status: 'ok', value: other.input.key.value } })).toEqual([
      'SEAL_INVALID',
    ]);
  });

  it('SEAL_INVALID_when_the_stored_key_material_is_malformed', async () => {
    const { input } = await makeFixture();
    expect(
      codes({
        ...input,
        key: {
          status: 'ok',
          value: {
            kid: KEY_ID,
            publicKey: 'junk',
            status: 'active',
            retiredAt: null,
            compromisedAt: null,
          },
        },
      }),
    ).toEqual(['SEAL_INVALID']);
  });

  it('SEAL_INVALID_when_the_key_id_differs_from_the_envelope', async () => {
    const { input } = await makeFixture();
    if (input.key.status !== 'ok' || input.key.value === null) throw new Error('fixture');
    expect(
      codes({ ...input, key: { status: 'ok', value: { ...input.key.value, kid: 'other' } } }),
    ).toContain('SEAL_INVALID');
  });

  it('SUBJECT_SNAPSHOT_MISMATCH_when_the_snapshot_bytes_change', async () => {
    const { input } = await makeFixture();
    expect(
      codes({
        ...input,
        subjectSnapshot: { status: 'ok', value: new TextEncoder().encode('tampered') },
      }),
    ).toEqual(['SUBJECT_SNAPSHOT_MISMATCH']);
  });

  describe('attachments', () => {
    it('ATTACHMENT_HASH_MISMATCH_for_a_changed_or_missing_blob', async () => {
      const { input, statement } = await makeFixture();
      const id =
        statement.kind === 'stamp_application'
          ? ''
          : (statement.subject.attachments[0]?.documentVersionId ?? '');
      for (const blob of [sha256Hex(new Uint8Array([1])), null]) {
        const result = verifySignature({
          ...input,
          attachments: {
            status: 'ok',
            value: { blobSha256: { [id]: blob }, currentDocumentVersionIds: [id] },
          },
        });
        expect(result.findings.map((f) => f.code)).toEqual(['ATTACHMENT_HASH_MISMATCH']);
      }
    });

    it('ATTACHMENTS_ADDED_AFTER_is_informational_and_keeps_the_signature_valid', async () => {
      const { input } = await makeFixture();
      if (input.attachments.status !== 'ok') throw new Error('fixture');
      const result = verifySignature({
        ...input,
        attachments: {
          status: 'ok',
          value: {
            ...input.attachments.value,
            currentDocumentVersionIds: [
              ...input.attachments.value.currentDocumentVersionIds,
              '00000000-0000-4000-8000-0000000000aa',
            ],
          },
        },
      });
      expect(result.verdict).toBe('valid');
      expect(result.findings).toEqual([
        expect.objectContaining({ code: 'ATTACHMENTS_ADDED_AFTER', severity: 'informational' }),
      ]);
    });
  });

  it.each([
    ['missing', 'ANCHOR_MISSING'],
    ['mismatch', 'ANCHOR_MISMATCH'],
  ] as const)('%s_anchor_gives_%s', async (verdict, code) => {
    const { input } = await makeFixture();
    expect(codes({ ...input, anchor: { status: 'ok', value: verdict } })).toEqual([code]);
  });

  describe('level', () => {
    it('LEVEL_BELOW_REQUIRED_when_the_template_needs_a_stronger_acr', async () => {
      const { input } = await makeFixture();
      expect(
        codes({ ...input, requirement: { levelMin: 'basic', acrMin: 'pm-uaepass-sop3' } }),
      ).toEqual(['LEVEL_BELOW_REQUIRED']);
    });

    it('LEVEL_BELOW_REQUIRED_when_the_template_needs_a_higher_signature_level', async () => {
      const { input } = await makeFixture();
      expect(
        codes({ ...input, requirement: { levelMin: 'advanced', acrMin: 'pm-password' } }),
      ).toEqual(['LEVEL_BELOW_REQUIRED']);
    });
  });

  describe('rendition', () => {
    const rendition = (overrides: {
      blobSha256?: string | null;
      anchor?: 'match' | 'mismatch' | 'missing';
    }) => ({
      status: 'ok' as const,
      value: {
        storedSha256: 'a'.repeat(64),
        blobSha256: 'a'.repeat(64),
        anchor: 'match' as const,
        ...overrides,
      },
    });

    it('accepts_a_matching_rendition', async () => {
      const { input } = await makeFixture();
      expect(verifySignature({ ...input, rendition: rendition({}) }).verdict).toBe('valid');
    });

    it('RENDITION_MISMATCH_when_the_blob_changed_or_is_gone', async () => {
      const { input } = await makeFixture();
      for (const blobSha256 of ['b'.repeat(64), null]) {
        expect(codes({ ...input, rendition: rendition({ blobSha256 }) })).toEqual([
          'RENDITION_MISMATCH',
        ]);
      }
    });

    it('RENDITION_ANCHOR_MISSING_when_the_audit_event_is_absent', async () => {
      const { input } = await makeFixture();
      expect(codes({ ...input, rendition: rendition({ anchor: 'missing' }) })).toEqual([
        'RENDITION_ANCHOR_MISSING',
      ]);
    });
  });
});
