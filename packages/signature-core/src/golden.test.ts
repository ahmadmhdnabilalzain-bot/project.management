import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { canonicalize } from './canonical.js';
import { buildEnvelope, evidenceDigest, hashEnvelope } from './envelope.js';
import { fromBase64Url, toHex } from './hash.js';
import { checkSeal, sealMessage } from './seal.js';
import { buildStatement, hashStatement, type StatementInput } from './statement.js';
import type { EnvelopeInput } from './envelope.js';

interface Vector {
  name: string;
  statementInput: StatementInput;
  statement: unknown;
  canonicalStatement: string;
  statementSha256: string;
  envelopeInput: EnvelopeInput;
  envelope: unknown;
  canonicalEnvelope: string;
  evidenceSha256: string;
  sealMessageHex: string;
  sealSignature: string;
}

const golden = JSON.parse(
  readFileSync(new URL('../fixtures/golden-vectors.json', import.meta.url), 'utf8'),
) as {
  publicKey: unknown;
  vectors: Vector[];
};

/**
 * These bytes are committed. Any change to canonicalisation, field names, field
 * order, intent text or the seal message changes them and fails here, which is
 * the point: existing signatures must keep verifying (design section 12.2).
 */
describe.each(golden.vectors.map((vector) => [vector.name, vector] as const))(
  'golden vector %s',
  (_name, vector) => {
    it('rebuilds_the_committed_statement_bytes', () => {
      const statement = buildStatement(vector.statementInput);
      expect(statement).toEqual(vector.statement);
      expect(canonicalize(statement)).toBe(vector.canonicalStatement);
      expect(hashStatement(statement)).toBe(vector.statementSha256);
    });

    it('rebuilds_the_committed_envelope_bytes', () => {
      const envelope = buildEnvelope(vector.envelopeInput);
      expect(envelope).toEqual(vector.envelope);
      expect(canonicalize(envelope)).toBe(vector.canonicalEnvelope);
      expect(hashEnvelope(envelope)).toBe(vector.evidenceSha256);
      expect(toHex(sealMessage(evidenceDigest(envelope)))).toBe(vector.sealMessageHex);
    });

    it('verifies_the_committed_seal_with_the_committed_public_key', () => {
      const signature = fromBase64Url(vector.sealSignature);
      expect(signature).not.toBeNull();
      expect(
        checkSeal(
          golden.publicKey,
          evidenceDigest(buildEnvelope(vector.envelopeInput)),
          signature ?? new Uint8Array(),
        ),
      ).toEqual({ ok: true });
    });
  },
);

describe('golden canonical text', () => {
  it('pins_the_exact_english_approval_statement_text', () => {
    const [vector] = golden.vectors;
    expect(
      vector?.canonicalStatement.startsWith(
        '{"context":{"cycle":1,"outcome":"approved_with_comments","stepId":',
      ),
    ).toBe(true);
    expect(vector?.canonicalStatement.endsWith('"v":1}')).toBe(true);
  });

  it('carries_the_arabic_intent_text_as_utf8_not_escapes', () => {
    const arabic = golden.vectors.find((vector) => vector.name === 'contractCertificationArabic');
    expect(arabic?.canonicalStatement).toContain('"localeShown":"ar"');
    expect(arabic?.canonicalStatement).toContain('أشهد، نيابةً عن جهتي');
    expect(arabic?.canonicalStatement).not.toContain('\\u06');
  });
});
