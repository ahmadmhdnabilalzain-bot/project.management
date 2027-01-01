import { describe, expect, it } from 'vitest';
import { PROBLEM_CODES, problemDetailsSchema, problemTypeUri } from './problem.js';

describe('PROBLEM_CODES', () => {
  const codes = Object.values(PROBLEM_CODES);

  it('has unique, SCREAMING_SNAKE_CASE codes', () => {
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) {
      expect(code).toMatch(/^[A-Z]+(?:_[A-Z]+)*$/);
    }
  });

  it.each([
    ['unauthorized', 'UNAUTHORIZED'],
    ['forbidden', 'FORBIDDEN'],
    ['conflict', 'CONFLICT'],
    ['staleVersion', 'STALE_VERSION'],
    ['idempotencyKeyRequired', 'IDEMPOTENCY_KEY_REQUIRED'],
    ['idempotencyKeyInvalid', 'IDEMPOTENCY_KEY_INVALID'],
    ['idempotencyInProgress', 'IDEMPOTENCY_IN_PROGRESS'],
    ['idempotencyKeyReused', 'IDEMPOTENCY_KEY_REUSED'],
    ['preconditionRequired', 'PRECONDITION_REQUIRED'],
    ['projectCodeMissing', 'PROJECT_CODE_MISSING'],
    ['numberingPatternInvalid', 'NUMBERING_PATTERN_INVALID'],
    ['numberingPatternCollision', 'NUMBERING_PATTERN_COLLISION'],
    ['numberingSchemeFrozen', 'NUMBERING_SCHEME_FROZEN'],
    ['numberingNumberTaken', 'NUMBERING_NUMBER_TAKEN'],
    ['numberingValueMissing', 'NUMBERING_VALUE_MISSING'],
    ['recordOnlyParticipant', 'RECORD_ONLY_PARTICIPANT'],
    ['recordsToHandOver', 'RECORDS_TO_HAND_OVER'],
    ['grantRoleConflict', 'GRANT_ROLE_CONFLICT'],
    ['lastOriginator', 'LAST_ORIGINATOR'],
    ['segregationOfDuties', 'SEGREGATION_OF_DUTIES'],
    ['clientIdReused', 'CLIENT_ID_REUSED'],
    ['deviceStateInvalid', 'DEVICE_STATE_INVALID'],
    ['importMappingInvalid', 'IMPORT_MAPPING_INVALID'],
    ['importDuplicateFile', 'IMPORT_DUPLICATE_FILE'],
    ['importFileRefused', 'IMPORT_FILE_REFUSED'],
    ['deviceRevoked', 'DEVICE_REVOKED'],
    ['rateLimited', 'RATE_LIMITED'],
    ['payloadTooLarge', 'PAYLOAD_TOO_LARGE'],
    ['uriTooLong', 'URI_TOO_LONG'],
    ['unsupportedMediaType', 'UNSUPPORTED_MEDIA_TYPE'],
  ] as const)('defines a dedicated %s code', (key, value) => {
    expect(PROBLEM_CODES[key]).toBe(value);
  });

  it('does not claim POLICY_DENIED, which belongs to the policy service', () => {
    expect(codes).not.toContain('POLICY_DENIED');
  });
});

describe('problemTypeUri', () => {
  it('derives a stable kebab-case URN from a code', () => {
    expect(problemTypeUri('STALE_VERSION')).toBe('urn:problem:stale-version');
    expect(problemTypeUri('PAYLOAD_TOO_LARGE')).toBe('urn:problem:payload-too-large');
    expect(problemTypeUri('UNSUPPORTED_MEDIA_TYPE')).toBe('urn:problem:unsupported-media-type');
  });
});

describe('problemDetailsSchema', () => {
  it('accepts a problem for every catalogued code', () => {
    for (const code of Object.values(PROBLEM_CODES)) {
      const parsed = problemDetailsSchema.safeParse({
        type: problemTypeUri(code),
        title: 'Title',
        status: 400,
        code,
        requestId: 'req-1',
      });
      expect(parsed.success, code).toBe(true);
    }
  });
});
