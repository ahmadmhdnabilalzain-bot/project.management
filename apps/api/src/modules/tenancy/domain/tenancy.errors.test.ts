import { describe, expect, it } from 'vitest';
import {
  HTTP_CONFLICT,
  referenceInvalid,
  TENANCY_RULES,
  TenancyNotFoundError,
  TenancyRuleError,
} from './tenancy.errors.js';

const HTTP_UNPROCESSABLE = 422;
const HTTP_NOT_FOUND = 404;

describe('TenancyRuleError', () => {
  it.each([
    [TENANCY_RULES.staleVersion, 'STALE_VERSION', HTTP_CONFLICT],
    [TENANCY_RULES.duplicate, 'CONFLICT', HTTP_CONFLICT],
    [TENANCY_RULES.illegalTransition, 'CONFLICT', HTTP_CONFLICT],
    [TENANCY_RULES.participantNotActive, 'CONFLICT', HTTP_CONFLICT],
    [TENANCY_RULES.referenceInvalid, 'VALIDATION_FAILED', HTTP_UNPROCESSABLE],
    [TENANCY_RULES.parentCycle, 'VALIDATION_FAILED', HTTP_UNPROCESSABLE],
    [TENANCY_RULES.notInOrganisation, 'VALIDATION_FAILED', HTTP_UNPROCESSABLE],
    [TENANCY_RULES.partyTypeNotAllowed, 'VALIDATION_FAILED', HTTP_UNPROCESSABLE],
    [TENANCY_RULES.invitationInvalid, 'VALIDATION_FAILED', HTTP_UNPROCESSABLE],
  ])('%s maps to %s with status %i and keeps its rule', (rule, code, status) => {
    const error = new TenancyRuleError(rule, 'refused');

    expect(error).toMatchObject({ rule, code, status });
  });

  it('keeps the cause for the logs', () => {
    const cause = new Error('23505');

    expect(new TenancyRuleError(TENANCY_RULES.duplicate, 'dup', { cause }).cause).toBe(cause);
  });
});

describe('referenceInvalid', () => {
  it('is a 422 REFERENCE_INVALID naming the entity, never a 404', () => {
    expect(referenceInvalid('project')).toMatchObject({
      rule: TENANCY_RULES.referenceInvalid,
      code: 'VALIDATION_FAILED',
      status: HTTP_UNPROCESSABLE,
      message: 'The referenced project does not exist.',
    });
  });

  it('keeps the cause for the logs', () => {
    const cause = new Error('23503');

    expect(referenceInvalid('user', { cause }).cause).toBe(cause);
  });
});

describe('TenancyNotFoundError', () => {
  it('is a 404 NOT_FOUND', () => {
    expect(new TenancyNotFoundError('Organisation')).toMatchObject({
      code: 'NOT_FOUND',
      status: HTTP_NOT_FOUND,
    });
  });
});
