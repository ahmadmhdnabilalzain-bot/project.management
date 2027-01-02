import type { Principal } from '@pm/policy';
import { describe, expect, it } from 'vitest';
import { may, mayAt, maySign } from './submission.access.js';

const PROJECT = '00000000-0000-4000-8000-0000000000aa';
const limited = {
  tenantId: '00000000-0000-4000-8000-000000000001',
  userId: '00000000-0000-4000-8000-000000000002',
  orgId: '00000000-0000-4000-8000-000000000003',
  partyType: 'contractor',
  partyTypeId: 'main_contractor',
  assignments: [
    {
      roleId: 'site_engineer',
      scope: { level: 'project', projectId: PROJECT },
      disciplines: ['civil'],
      locationPrefixes: ['/B1'],
    },
  ],
} as unknown as Principal;

const own = { ownerOrgId: limited.orgId, createdBy: limited.userId, id: 'x' };
const submit = (locationPath: string | null, placeDue?: boolean) =>
  may(limited, 'form_submission:submit', PROJECT, {
    ...own,
    locationPath,
    ...(placeDue === undefined ? {} : { placeDue }),
  });

describe('a person limited to a trade and to a place', () => {
  it('submits_a_form_that_asks_for_no_place', () => {
    expect(submit(null, false)).toBe(true);
  });

  it('names_no_place_outside_their_limit_in_any_answer', () => {
    const save = (paths: readonly string[]) =>
      mayAt(limited, 'form_submission:edit', PROJECT, { ...own, locationPath: null }, paths);
    expect(save([])).toBe(true);
    expect(save(['/B1/L1'])).toBe(true);
    expect(save(['/B1', '/B2'])).toBe(false);
  });

  it('needs_one_of_their_places_where_the_form_asks_for_one', () => {
    expect(submit(null, true)).toBe(false);
    expect(submit('/B2', true)).toBe(false);
    expect(submit('/B1/L1', true)).toBe(true);
  });
});

describe('a signature field that names the kind of company', () => {
  const sign = (party: string | undefined) =>
    maySign(limited, 'form_submission:submit', PROJECT, { ...own, locationPath: '/B1' }, party);

  it('is_signed_only_by_that_kind', () => {
    expect(sign(undefined)).toBe(true);
    expect(sign('contractor')).toBe(true);
    expect(sign('consultant')).toBe(false);
  });
});

describe('a form of another company', () => {
  const theirs = {
    id: 'x',
    ownerOrgId: '00000000-0000-4000-8000-000000000009',
    locationPath: '/B1',
  };

  it('is_read_by_the_company_given_a_copy_and_changed_by_nobody_but_its_own', () => {
    expect(may(limited, 'form_submission:view', PROJECT, theirs)).toBe(true);
    for (const permission of ['form_submission:edit', 'form_submission:submit'] as const) {
      expect(may(limited, permission, PROJECT, { ...theirs, ownerOrgId: limited.orgId })).toBe(
        true,
      );
      expect(may(limited, permission, PROJECT, theirs)).toBe(false);
    }
  });
});
