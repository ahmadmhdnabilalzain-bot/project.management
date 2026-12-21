import { describe, expect, it } from 'vitest';
import { PARTY_TYPES } from '../database/schema/tenancy-enums.js';
import { LOGIN_PARTY_TYPES, RECORD_ONLY_PARTY_TYPES } from './grant-roles.js';

describe('party types and record grants', () => {
  it('classifies every party type as login or record-only, never both', () => {
    // A new party type fails here until somebody decides whether its organisations can log in.
    expect([...LOGIN_PARTY_TYPES, ...RECORD_ONLY_PARTY_TYPES].sort()).toEqual(
      [...PARTY_TYPES].sort(),
    );
  });
});
