import { describe, expect, it } from 'vitest';
import { AttendanceDeviceError, DEVICE_ERROR_REASONS } from './attendance-device.errors.js';
import {
  type ProjectParty,
  assertCanApprove,
  assertCanRevoke,
  assertCanSuspend,
  canPost,
  enrolFingerprint,
  parseIfMatch,
  overseenOrgIds,
} from './device-rules.js';

const ENROLLER = 'e0e0e0e0-e0e0-4e0e-8e0e-e0e0e0e0e0e0';
const APPROVER = 'a0a0a0a0-a0a0-4a0a-8a0a-a0a0a0a0a0a0';

const reasonOf = (action: () => void): string | undefined => {
  try {
    action();
  } catch (error) {
    return error instanceof AttendanceDeviceError ? error.reason : 'OTHER';
  }
  return undefined;
};

describe('two-person activation', () => {
  it('lets a different user approve a pending device', () => {
    expect(
      reasonOf(() => {
        assertCanApprove({ status: 'pending', enrolledBy: ENROLLER }, APPROVER);
      }),
    ).toBe(undefined);
  });

  it('refuses the enroller as approver with its own reason', () => {
    expect(
      reasonOf(() => {
        assertCanApprove({ status: 'pending', enrolledBy: ENROLLER }, ENROLLER);
      }),
    ).toBe(DEVICE_ERROR_REASONS.separationOfDuties);
  });

  it.each(['active', 'suspended', 'revoked'] as const)(
    'refuses approving a %s device, and says so before the duty rule',
    (status) => {
      expect(
        reasonOf(() => {
          assertCanApprove({ status, enrolledBy: ENROLLER }, ENROLLER);
        }),
      ).toBe(DEVICE_ERROR_REASONS.stateInvalid);
    },
  );
});

describe('suspend and revoke', () => {
  it.each([
    ['pending', 'DEVICE_STATE_INVALID'],
    ['active', undefined],
    ['suspended', 'DEVICE_STATE_INVALID'],
    ['revoked', 'DEVICE_STATE_INVALID'],
  ] as const)('suspending a %s device gives %s', (status, reason) => {
    expect(
      reasonOf(() => {
        assertCanSuspend({ status, enrolledBy: ENROLLER });
      }),
    ).toBe(reason);
  });

  it.each([
    ['pending', undefined],
    ['active', undefined],
    ['suspended', undefined],
    ['revoked', 'DEVICE_STATE_INVALID'],
  ] as const)('revoking a %s device gives %s', (status, reason) => {
    expect(
      reasonOf(() => {
        assertCanRevoke({ status, enrolledBy: ENROLLER });
      }),
    ).toBe(reason);
  });

  it('lets only an active device post', () => {
    expect(
      (['pending', 'active', 'suspended', 'revoked'] as const).map((status) => canPost(status)),
    ).toEqual([false, true, false, false]);
  });
});

describe('enrolFingerprint', () => {
  const base = {
    projectId: 'p',
    name: 'Gate 2',
    kind: 'turnstile',
    locationId: 'l',
    mode: 'unattended',
    credentialClass: 'vendor_hmac',
    ownerOrgId: 'o',
  } as const;

  it('is stable and sensitive to every field', () => {
    expect(enrolFingerprint(base)).toBe(enrolFingerprint({ ...base }));
    for (const change of [
      { name: 'Gate 3' },
      { kind: 'kiosk' as const },
      { locationId: 'l2' },
      { projectId: 'p2' },
      { mode: 'attended' as const },
      { credentialClass: 'managed' as const },
      { ownerOrgId: 'o2' },
    ]) {
      expect(enrolFingerprint({ ...base, ...change })).not.toBe(enrolFingerprint(base));
    }
  });
});

describe('parseIfMatch', () => {
  it.each([
    ['"3"', 3],
    ['3', 3],
    ['W/"12"', 12],
    [' "7" ', 7],
  ])('reads %s as %i', (header, expected) => {
    expect(parseIfMatch(header)).toBe(expected);
  });

  it('answers a missing header with 428 and a bad one with 400', () => {
    expect(reasonOf(() => parseIfMatch(undefined))).toBe(DEVICE_ERROR_REASONS.preconditionRequired);
    for (const bad of ['', '*', '"abc"', '"1.5"', '"-1"', '"1","2"', '1234567890123456']) {
      expect(reasonOf(() => parseIfMatch(bad))).toBe(DEVICE_ERROR_REASONS.ifMatchInvalid);
    }
    expect(reasonOf(() => parseIfMatch(['"1"', '"2"']))).toBe(DEVICE_ERROR_REASONS.ifMatchInvalid);
  });
});

describe('oversight of subcontractor devices', () => {
  const parties: ProjectParty[] = [
    { organisationId: 'main', partyType: 'main_contractor', accessMode: 'user', active: true },
    {
      organisationId: 'sub',
      partyType: 'domestic_subcontractor',
      accessMode: 'record_only',
      active: true,
    },
    {
      organisationId: 'both',
      partyType: 'domestic_subcontractor',
      accessMode: 'record_only',
      active: true,
    },
    { organisationId: 'both', partyType: 'main_contractor', accessMode: 'user', active: true },
    { organisationId: 'developer', partyType: 'developer', accessMode: 'user', active: true },
  ];

  it("gives the project's contractor its subcontractors, and no other organisation", () => {
    expect([...overseenOrgIds(parties, 'main')]).toEqual(['sub']);
  });

  it('covers a record-only party of any tier, and none that logs in', () => {
    const more: ProjectParty[] = [
      ...parties,
      {
        organisationId: 'hire',
        partyType: 'manpower_agency',
        accessMode: 'record_only',
        active: true,
      },
      { organisationId: 'pmc', partyType: 'pmc', accessMode: 'user', active: true },
    ];

    expect([...overseenOrgIds(more, 'main')]).toEqual(['sub', 'hire']);
  });

  it('gives an enabling contractor nothing to oversee', () => {
    const withEnabling: ProjectParty[] = [
      ...parties,
      {
        organisationId: 'enabling',
        partyType: 'enabling_contractor',
        accessMode: 'user',
        active: true,
      },
    ];

    expect([...overseenOrgIds(withEnabling, 'enabling')]).toEqual([]);
  });

  it.each(['sub', 'developer', 'stranger'])('gives %s nothing to oversee', (orgId) => {
    expect([...overseenOrgIds(parties, orgId)]).toEqual([]);
  });
});
