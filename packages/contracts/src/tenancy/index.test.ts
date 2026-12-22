import { describe, expect, it } from 'vitest';
import {
  ABAC_CONDITIONS_MAX_BYTES,
  ABAC_CONDITIONS_MAX_KEYS,
  addProjectMemberSchema,
  assignRoleSchema,
  createOrganisationSchema,
  createUserSchema,
  inviteParticipantSchema,
  invitationTokenSchema,
  PARTICIPANT_TRANSITIONS,
  updateOrganisationSchema,
} from './index.js';

const ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

describe('createOrganisationSchema', () => {
  it('applies null defaults for optional fields', () => {
    const parsed = createOrganisationSchema.parse({
      legalNameEn: ' Acme ',
      partyTypes: ['main_contractor'],
    });

    expect(parsed).toMatchObject({
      legalNameEn: 'Acme',
      legalNameAr: null,
      emirate: null,
      parentOrgId: null,
    });
  });

  it.each([
    ['no party type', { legalNameEn: 'A', partyTypes: [] }],
    ['unknown party type', { legalNameEn: 'A', partyTypes: ['owner'] }],
    ['blank name', { legalNameEn: '  ', partyTypes: ['developer'] }],
    ['unknown emirate', { legalNameEn: 'A', partyTypes: ['developer'], emirate: 'doha' }],
    ['unknown field', { legalNameEn: 'A', partyTypes: ['developer'], tenantId: ID }],
  ])('rejects %s', (_label, input) => {
    expect(createOrganisationSchema.safeParse(input).success).toBe(false);
  });
});

describe('updateOrganisationSchema', () => {
  it('requires the expected version', () => {
    const input = { legalNameEn: 'A', partyTypes: ['developer'] };

    expect(updateOrganisationSchema.safeParse(input).success).toBe(false);
    expect(updateOrganisationSchema.safeParse({ ...input, expectedVersion: 1 }).success).toBe(true);
  });

  it('PATCH: leaves omitted fields out of the result instead of defaulting them', () => {
    const parsed = updateOrganisationSchema.parse({ legalNameEn: 'A', expectedVersion: 2 });

    expect(parsed).toEqual({ legalNameEn: 'A', expectedVersion: 2 });
    expect(Object.keys(parsed)).not.toContain('legalNameAr');
    expect(Object.keys(parsed)).not.toContain('parentOrgId');
  });

  it('PATCH: keeps an explicit null so a nullable field can be cleared', () => {
    const parsed = updateOrganisationSchema.parse({
      legalNameAr: null,
      parentOrgId: null,
      emirate: null,
      expectedVersion: 2,
    });

    expect(parsed).toEqual({
      legalNameAr: null,
      parentOrgId: null,
      emirate: null,
      expectedVersion: 2,
    });
  });

  it.each([
    ['a null legal name', { legalNameEn: null }],
    ['a null party type list', { partyTypes: null }],
    ['an empty party type list', { partyTypes: [] }],
    ['an unknown field', { tenantId: ID }],
  ])('rejects %s', (_label, patch) => {
    expect(updateOrganisationSchema.safeParse({ ...patch, expectedVersion: 1 }).success).toBe(
      false,
    );
  });
});

describe('createUserSchema', () => {
  it('defaults the locale to English and refuses an unknown one', () => {
    expect(createUserSchema.parse({ displayName: 'Sara' }).locale).toBe('en');
    expect(createUserSchema.safeParse({ displayName: 'Sara', locale: 'fr' }).success).toBe(false);
  });

  it('refuses a caller-chosen identity: only the identity holder links it, via an invitation', () => {
    expect(createUserSchema.safeParse({ displayName: 'Sara', identityId: ID }).success).toBe(false);
    expect(createUserSchema.safeParse({ displayName: 'Sara', identityId: null }).success).toBe(
      false,
    );
  });
});

describe('invitationTokenSchema', () => {
  const secret = 'A'.repeat(43);

  it('accepts a tenant id, a dot and 43 base64url characters', () => {
    expect(invitationTokenSchema.safeParse(`${ID}.${secret}`).success).toBe(true);
  });

  it.each(['', secret, `${ID}.short`, `${ID}.${secret}=`, `${ID} .${secret}`])(
    'rejects %j',
    (token) => {
      expect(invitationTokenSchema.safeParse(token).success).toBe(false);
    },
  );
});

describe('inviteParticipantSchema and addProjectMemberSchema', () => {
  it('require UUID references', () => {
    expect(
      inviteParticipantSchema.safeParse({
        projectId: 'x',
        organisationId: ID,
        partyType: 'lead_consultant',
      }).success,
    ).toBe(false);
    expect(addProjectMemberSchema.safeParse({ participantId: ID, userId: 'nope' }).success).toBe(
      false,
    );
  });
});

describe('assignRoleSchema', () => {
  it('defaults ABAC conditions to an empty object and checks the role key shape', () => {
    expect(
      assignRoleSchema.parse({ projectMemberId: ID, roleKey: 'site_engineer' }).abacConditions,
    ).toEqual({});
    expect(
      assignRoleSchema.safeParse({ projectMemberId: ID, roleKey: 'Site-Engineer' }).success,
    ).toBe(false);
  });
});

describe('assignRoleSchema ABAC bounds', () => {
  const withConditions = (abacConditions: Record<string, unknown>) =>
    assignRoleSchema.safeParse({ projectMemberId: ID, roleKey: 'site_engineer', abacConditions });
  const keys = (count: number) =>
    Object.fromEntries(Array.from({ length: count }, (_, index) => [`k${String(index)}`, 1]));

  it('accepts exactly the maximum number of keys and refuses one more', () => {
    expect(withConditions(keys(ABAC_CONDITIONS_MAX_KEYS)).success).toBe(true);
    expect(withConditions(keys(ABAC_CONDITIONS_MAX_KEYS + 1)).success).toBe(false);
  });

  it('refuses conditions that serialise to more than the byte limit', () => {
    const overhead = JSON.stringify({ a: '' }).length;
    const atLimit = { a: 'x'.repeat(ABAC_CONDITIONS_MAX_BYTES - overhead) };

    expect(withConditions(atLimit).success).toBe(true);
    expect(withConditions({ a: `${atLimit.a}x` }).success).toBe(false);
  });

  it('counts bytes, not characters', () => {
    const multiByte = { a: 'é'.repeat(ABAC_CONDITIONS_MAX_BYTES / 2) };

    expect(withConditions(multiByte).success).toBe(false);
  });
});

describe('PARTICIPANT_TRANSITIONS', () => {
  it('follows spec 01 section 5.5', () => {
    expect(PARTICIPANT_TRANSITIONS.accept).toEqual({ from: ['invited'], to: 'active' });
    expect(PARTICIPANT_TRANSITIONS.suspend).toEqual({ from: ['active'], to: 'suspended' });
    expect(PARTICIPANT_TRANSITIONS.remove.to).toBe('removed');
    expect(PARTICIPANT_TRANSITIONS.remove.from).not.toContain('removed');
  });
});
