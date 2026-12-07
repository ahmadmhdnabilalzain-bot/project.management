import * as contracts from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import * as schema from './tenancy-enums.js';

describe('tenancy enum lists', () => {
  it.each([
    ['PARTY_TYPES', schema.PARTY_TYPES, contracts.PARTY_TYPES],
    ['PARTICIPANT_STATUSES', schema.PARTICIPANT_STATUSES, contracts.PARTICIPANT_STATUSES],
    ['MEMBERSHIP_STATUSES', schema.MEMBERSHIP_STATUSES, contracts.MEMBERSHIP_STATUSES],
    ['MFA_STATUSES', schema.MFA_STATUSES, contracts.MFA_STATUSES],
    ['LOCALES', schema.LOCALES, contracts.LOCALES],
    ['EMIRATES', schema.EMIRATES, contracts.EMIRATES],
  ])('%s: database CHECK values equal the contract values', (_name, inSchema, inContracts) => {
    expect([...inSchema]).toEqual([...inContracts]);
  });
});
