import { describe, expect, it } from 'vitest';

import { canonicalize } from './canonical.js';
import { SignatureCoreError } from './errors.js';
import { latestIntentText } from './intents.js';
import {
  buildStatement,
  canonicalStatementBytes,
  hashStatement,
  parseStatement,
  recordSubjectIssues,
  safeParseStatement,
  type StampStatementInput,
} from './statement.js';
import { IDS, sampleStatementInput } from './test-support.js';

const HEX_A = 'a'.repeat(64);

function stampInput(): StampStatementInput {
  const base = sampleStatementInput();
  return {
    kind: 'stamp_application',
    tenantId: base.tenantId,
    projectId: base.projectId,
    context: base.context,
    signer: base.signer,
    intent: { code: 'apply_stamp', localeShown: 'ar' },
    mark: { kind: 'none', sha256: null },
    signedAt: base.signedAt,
    subject: {
      documentVersionId: IDS.document,
      sourceSha256: HEX_A,
      revision: 2,
      reviewStep: 'submission',
    },
    stamp: {
      stampId: IDS.record,
      stampVersionId: IDS.record,
      imageSha256: HEX_A,
      reviewStep: 'submission',
      documentVersionId: IDS.document,
      sourceSha256: HEX_A,
    },
  };
}

describe('buildStatement', () => {
  it('fills_the_intent_text_from_the_registry_in_both_languages', () => {
    const statement = buildStatement(sampleStatementInput());
    const registry = latestIntentText('approve_record');
    expect(statement.intent).toEqual({
      code: 'approve_record',
      version: registry.version,
      textEn: registry.textEn,
      textAr: registry.textAr,
      localeShown: 'en',
    });
  });

  it('is_the_inverse_of_parseStatement_through_canonical_json', () => {
    const statement = buildStatement(sampleStatementInput());
    const text = new TextDecoder().decode(canonicalStatementBytes(statement));
    expect(parseStatement(JSON.parse(text))).toEqual(statement);
    expect(canonicalize(parseStatement(JSON.parse(text)))).toBe(text);
  });

  it('sorts_the_attachment_manifest_into_its_defined_order', () => {
    const input = sampleStatementInput();
    const low = {
      documentVersionId: '00000000-0000-4000-8000-000000000001',
      sha256: HEX_A,
      role: 'b_role',
    };
    const lowSameDoc = { ...low, role: 'a_role' };
    const shuffled = {
      ...input,
      subject: { ...input.subject, attachments: [...input.subject.attachments, low, lowSameDoc] },
    };
    const reversed = {
      ...input,
      subject: { ...input.subject, attachments: [lowSameDoc, ...input.subject.attachments, low] },
    };
    const built = buildStatement(shuffled);
    expect(
      built.kind === 'stamp_application' ? [] : built.subject.attachments.map((a) => a.role),
    ).toEqual(['a_role', 'b_role', 'submittal_file']);
    expect(hashStatement(built)).toBe(hashStatement(buildStatement(reversed)));
  });

  it('rejects_duplicate_attachments', () => {
    const input = sampleStatementInput();
    const attachments = [...input.subject.attachments, ...input.subject.attachments];
    const duplicated = { ...input, subject: { ...input.subject, attachments } };
    expect(() => buildStatement(duplicated)).toThrow(/sorted/);
  });

  it('carries_the_contract_id_only_when_given', () => {
    expect('contractId' in buildStatement(sampleStatementInput())).toBe(false);
    const withContract = buildStatement({ ...sampleStatementInput(), contractId: IDS.record });
    expect(withContract.contractId).toBe(IDS.record);
  });

  it('builds_a_stamp_application_with_a_document_subject', () => {
    const statement = buildStatement(stampInput());
    expect(statement.kind).toBe('stamp_application');
    expect(statement.intent.localeShown).toBe('ar');
  });

  it('rejects_a_stamp_block_that_disagrees_with_the_subject', () => {
    const input = stampInput();
    const wrong = { ...input, stamp: { ...input.stamp, sourceSha256: 'b'.repeat(64) } };
    expect(() => buildStatement(wrong)).toThrow(/sourceSha256/);
  });

  it('rejects_an_intent_that_belongs_to_another_kind', () => {
    expect(() =>
      buildStatement({
        ...sampleStatementInput(),
        intent: { code: 'apply_stamp', localeShown: 'en' },
      }),
    ).toThrow(/belongs to kind/);
    expect(() =>
      buildStatement({ ...stampInput(), intent: { code: 'approve_record', localeShown: 'en' } }),
    ).toThrow(/belongs to kind/);
  });

  it('rejects_an_unknown_intent_version', () => {
    expect(() =>
      buildStatement({
        ...sampleStatementInput(),
        intent: { code: 'approve_record', localeShown: 'en', version: 9 },
      }),
    ).toThrow(SignatureCoreError);
  });

  it.each([
    ['an uppercase uuid', { tenantId: IDS.tenant.toUpperCase() }],
    ['a short hash', { projectId: 'nope' }],
    ['an instant without milliseconds', { signedAt: '2026-12-07T14:03:11Z' }],
    ['an instant with an offset', { signedAt: '2026-12-07T14:03:11.482+04:00' }],
    ['an impossible date', { signedAt: '2026-02-30T14:03:11.482Z' }],
    ['a non-nfc idp subject', { signer: { ...sampleStatementInput().signer, idpSub: 'é' } }],
    ['a mark with a hash but kind none', { mark: { kind: 'none' as const, sha256: HEX_A } }],
    ['a drawn mark without a hash', { mark: { kind: 'drawn' as const, sha256: null } }],
    [
      'a float row version',
      {
        subject: {
          ...sampleStatementInput().subject,
          version: { scheme: 'rowVersion' as const, value: 1.5 },
        },
      },
    ],
    ['an unknown extra field', { extra: 1 }],
  ])('rejects_%s', (_name, override) => {
    expect(() => buildStatement({ ...sampleStatementInput(), ...override })).toThrow(
      SignatureCoreError,
    );
  });
});

// Review codes are a project's own: 1 to 3 capitals or digits (design 02 section 2.4.5).
describe('the outcome code of a review stamp', () => {
  const withCode = (outcomeCode: string) => {
    const input = stampInput();
    return () => buildStatement({ ...input, stamp: { ...input.stamp, outcomeCode } });
  };

  it.each(['A', 'AB', '1', 'B2', 'C3X'])('accepts %s', (code) => {
    expect(withCode(code)()).toMatchObject({ stamp: { outcomeCode: code } });
  });

  it.each(['a', 'Ab', '', 'ABCD', 'A B', 'A-1'])('refuses "%s"', (code) => {
    expect(withCode(code)).toThrow(/outcomeCode/);
  });
});

describe('parseStatement', () => {
  it('throws_STATEMENT_INVALID_with_the_failing_paths', () => {
    try {
      parseStatement({ v: 1 });
      expect.unreachable();
    } catch (error) {
      expect((error as SignatureCoreError).code).toBe('STATEMENT_INVALID');
    }
  });

  it('reports_issues_without_throwing_from_safeParseStatement', () => {
    const result = safeParseStatement(null);
    expect(result.ok).toBe(false);
  });

  it('hashes_the_jcs_bytes_of_the_statement', () => {
    const statement = buildStatement(sampleStatementInput());
    expect(hashStatement(statement)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashStatement(statement)).toBe(
      hashStatement(parseStatement(JSON.parse(JSON.stringify(statement)))),
    );
  });
});

describe('asking early whether a record can go into a statement', () => {
  const { subject, context } = sampleStatementInput();

  it('finds nothing wrong with a record that a statement accepts, files in any order', () => {
    expect(recordSubjectIssues(subject, context)).toEqual([]);
  });

  it('names what a statement would refuse, a file listed twice included', () => {
    const twice = { ...subject, attachments: [...subject.attachments, ...subject.attachments] };
    expect(recordSubjectIssues(twice, context).join()).toMatch(/unique/);
    expect(recordSubjectIssues({ ...subject, ref: '' }, context).join()).toMatch(/ref/);
    expect(recordSubjectIssues(subject, { ...context, cycle: 0 }).join()).toMatch(/cycle/);
  });
});
