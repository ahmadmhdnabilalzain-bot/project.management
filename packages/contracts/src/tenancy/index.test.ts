import { describe, expect, it } from 'vitest';
import {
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

describe('assignRoleSchema conditions', () => {
  const withConditions = (abacConditions: unknown) =>
    assignRoleSchema.safeParse({ projectMemberId: ID, roleKey: 'site_engineer', abacConditions });
  const ids = (count: number) =>
    Array.from({ length: count }, (_, i) => `${ID.slice(0, -4)}${String(1000 + i)}`);
  const codes = (count: number) => Array.from({ length: count }, (_, i) => `D${String(i)}`);

  it.each([
    ['nothing', {}],
    ['the whole project', { disciplines: 'all', locations: 'all' }],
    ['lists', { disciplines: ['MEP'], locations: ids(1) }],
    ['the longest lists', { disciplines: codes(64), locations: ids(64) }],
  ])('accepts %s', (_label, conditions) => {
    expect(withConditions(conditions).success).toBe(true);
  });

  it.each([
    ['an unknown key', { A3: 'MEP' }],
    ['a value that is neither "all" nor a list', { disciplines: 'MEP' }],
    ['an empty list, which would read as no restriction', { locations: [] }],
    ['a location that is not a node id', { locations: ['/SITE/B1'] }],
    ['a blank discipline', { disciplines: [''] }],
    ['a list that is too long', { disciplines: codes(65) }],
    ['not an object', []],
  ])('refuses %s', (_label, conditions) => {
    expect(withConditions(conditions).success).toBe(false);
  });
});

describe('PARTICIPANT_TRANSITIONS', () => {
  it('follows spec 01 section 5.5', () => {
    expect(PARTICIPANT_TRANSITIONS.accept).toEqual({ from: ['invited'], to: 'active' });
    expect(PARTICIPANT_TRANSITIONS.suspend).toEqual({ from: ['active'], to: 'suspended' });
    expect(PARTICIPANT_TRANSITIONS.reinstate).toEqual({ from: ['suspended'], to: 'active' });
    expect(PARTICIPANT_TRANSITIONS.remove.to).toBe('removed');
    expect(PARTICIPANT_TRANSITIONS.remove.from).not.toContain('removed');
  });
});
