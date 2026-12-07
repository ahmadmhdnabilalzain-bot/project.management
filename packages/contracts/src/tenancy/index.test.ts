import { describe, expect, it } from 'vitest';
import {
  addProjectMemberSchema,
  assignRoleSchema,
  createOrganisationSchema,
  createUserSchema,
  inviteParticipantSchema,
  PARTICIPANT_TRANSITIONS,
  updateOrganisationSchema,
} from './index.js';

const ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

describe('createOrganisationSchema', () => {
  it('applies null defaults for optional fields', () => {
    const parsed = createOrganisationSchema.parse({
      legalNameEn: ' Acme ',
      partyTypes: ['contractor'],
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
});

describe('createUserSchema', () => {
  it('defaults the locale to English and refuses an unknown one', () => {
    expect(createUserSchema.parse({ displayName: 'Sara' }).locale).toBe('en');
    expect(createUserSchema.safeParse({ displayName: 'Sara', locale: 'fr' }).success).toBe(false);
  });
});

describe('inviteParticipantSchema and addProjectMemberSchema', () => {
  it('require UUID references', () => {
    expect(
      inviteParticipantSchema.safeParse({
        projectId: 'x',
        organisationId: ID,
        partyType: 'consultant',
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

describe('PARTICIPANT_TRANSITIONS', () => {
  it('follows spec 01 section 5.5', () => {
    expect(PARTICIPANT_TRANSITIONS.accept).toEqual({ from: ['invited'], to: 'active' });
    expect(PARTICIPANT_TRANSITIONS.suspend).toEqual({ from: ['active'], to: 'suspended' });
    expect(PARTICIPANT_TRANSITIONS.remove.to).toBe('removed');
    expect(PARTICIPANT_TRANSITIONS.remove.from).not.toContain('removed');
  });
});
