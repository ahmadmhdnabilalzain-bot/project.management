import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { contextA, invitationScenarios, ISSUER, UNIFORM_REFUSAL } from './support/invitations.js';
import {
  A,
  startTenancyDatabase,
  type TenancyDatabase,
  TENANT_A,
} from './support/tenancy-database.js';
import { createFakeLogger } from './support/tenancy-fakes.js';
import { testPersonKeys } from './support/user-linking.js';

const SECRET_LENGTH = 43;

let fixture: TenancyDatabase;

beforeAll(async () => {
  fixture = await startTenancyDatabase();
});

afterAll(async () => {
  await fixture.stop();
});

const { service, invite, rows } = invitationScenarios(() => fixture, 'dead');
type Invited = Awaited<ReturnType<typeof invite>>;

const destroyKey = (userId: string) =>
  fixture.database.withScope({ tenantId: TENANT_A, partyOrgId: A.organisation }, (tx) =>
    testPersonKeys(createFakeLogger().logger).destroy(tx, userId),
  );

/** Every way an invitation dies, with the reason that is kept for it. */
const DEATHS: readonly [string, string, (person: Invited) => Promise<unknown>][] = [
  ['a removed user', 'revoked', (p) => service().removeUser(contextA, p.user.id)],
  [
    'a user removed before removal revoked',
    'user_unavailable',
    (p) => rows('update users set deleted_at = now() where id = $1', [p.user.id]),
  ],
  ['a destroyed data key', 'data_key_unavailable', (p) => destroyKey(p.user.id)],
  ['a used token', 'used', (p) => service().acceptInvitation(p.signIn, p.token)],
  ['a replaced token', 'revoked', (p) => p.issue()],
  [
    'an expired token',
    'expired',
    (p) =>
      rows(
        `update user_invitations set created_at = now() - interval '9 days',
                expires_at = now() - interval '1 day' where user_id = $1`,
        [p.user.id],
      ),
  ],
];

const auditOf = (userId: string) =>
  rows(
    `select e.action, e.actor_type, e.actor_id, e.record_type, e.record_id, e.seq
       from audit_event e join user_invitations i on i.id = e.record_id
      where i.user_id = $1 order by e.seq`,
    [userId],
  );

describe('a dead invitation', () => {
  it.each(DEATHS)(
    'answers alike for %s, to preview and to acceptance',
    async (_case, reason, die) => {
      const person = await invite();
      await die(person);

      const expected = { ...UNIFORM_REFUSAL, refusalReason: reason };
      await expect(service().previewInvitation(person.token)).rejects.toMatchObject(expected);
      await expect(service().acceptInvitation(person.signIn, person.token)).rejects.toMatchObject(
        expected,
      );
      expect((await auditOf(person.user.id)).map((e) => e['action'])).toContain(
        `invitation.refused.${reason}`,
      );
    },
  );

  it('is revoked when its user is removed', async () => {
    const person = await invite();

    await service().removeUser(contextA, person.user.id);

    const [row] = await rows('select revoked_at from user_invitations where user_id = $1', [
      person.user.id,
    ]);
    expect(row?.['revoked_at']).not.toBeNull();
  });
});

describe('the audit trail of invitations', () => {
  it('records the issue and the acceptance, naming the invitation and the identity', async () => {
    const person = await invite();

    const linked = await service().acceptInvitation(person.signIn, person.token);

    const [invitation] = await rows('select id from user_invitations where user_id = $1', [
      person.user.id,
    ]);
    const entries = await auditOf(person.user.id);
    expect(entries).toMatchObject([
      { action: 'invitation.issued', actor_type: 'user', actor_id: contextA.actorUserId },
      { action: 'invitation.accepted', actor_id: linked.id, record_id: invitation?.['id'] },
    ]);
    expect(
      await rows(
        `select actor_id from audit_event
          where action = 'identity.linked' and record_type = 'identity' and record_id = $1`,
        [linked.identityId],
      ),
    ).toEqual([{ actor_id: linked.id }]);
    const all = JSON.stringify(await rows('select * from audit_event'));
    expect(all).not.toContain(person.address);
    expect(all).not.toContain(person.token.slice(person.token.indexOf('.') + 1));
  });

  it('records a refusal of a known invitation, and nothing for an unknown token', async () => {
    const person = await invite();
    await expect(
      service().acceptInvitation(
        { ...person.signIn, verifiedAddress: 'other@x.test' },
        person.token,
      ),
    ).rejects.toMatchObject({ refusalReason: 'address_mismatch' });
    await expect(
      service().acceptInvitation({ ...person.signIn, verifiedAddress: null }, person.token),
    ).rejects.toMatchObject({ refusalReason: 'no_verified_address' });
    await service().refuseSignIn(service().invitationRef(person.token), 'authentication_not_new');

    expect((await auditOf(person.user.id)).map((e) => e['action'])).toEqual([
      'invitation.issued',
      'invitation.refused.address_mismatch',
      'invitation.refused.no_verified_address',
      'invitation.refused.authentication_not_new',
    ]);
    const before = await rows('select count(*) from audit_event');
    const unknown = `${TENANT_A}.${'A'.repeat(SECRET_LENGTH)}`;
    await expect(service().previewInvitation(unknown)).rejects.toMatchObject(UNIFORM_REFUSAL);
    await expect(service().previewInvitation('garbage')).rejects.toMatchObject(UNIFORM_REFUSAL);
    expect(await rows('select count(*) from audit_event')).toEqual(before);
  });
});

describe('identity_for_invitation', () => {
  it('uses the invitation up itself: a second call with the token creates nothing', async () => {
    const person = await invite();
    const { tokenHash } = service().invitationRef(person.token);
    const [row] = await rows('select email_hash from user_invitations where user_id = $1', [
      person.user.id,
    ]);
    const redeem = async (subject: string) => {
      const result = await fixture.database.withTenant(TENANT_A, (tx) =>
        tx.execute(
          sql`select v_identity, v_refusal from identity_for_invitation(${ISSUER}, ${subject},
                ${tokenHash}, ${String(row?.['email_hash'])})`,
        ),
      );
      return result.rows[0];
    };

    expect(await redeem(person.subject)).toMatchObject({ v_refusal: null });
    expect(await redeem(`${person.subject}-again`)).toEqual({
      v_identity: null,
      v_refusal: 'no_live_invitation',
    });
    expect(
      await rows('select subject from identity where subject like $1', [`${person.subject}%`]),
    ).toEqual([{ subject: person.subject }]);
  });
});
