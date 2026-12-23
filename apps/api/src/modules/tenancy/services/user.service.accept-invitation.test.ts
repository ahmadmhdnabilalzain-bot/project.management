import { describe, expect, it, vi } from 'vitest';
import {
  context,
  ID_2,
  uniqueViolation,
  userFixture,
} from '../../../../test/support/tenancy-fakes.js';
import { createVerifiedSignIn } from '../../../platform/auth/verified-sign-in.js';
import { InvitationTokens } from './invitation-tokens.js';
import {
  setup,
  IDENTITY,
  HTTP_UNPROCESSABLE,
} from '../../../../test/support/user-service-setup.js';

describe('UserService.acceptInvitation', () => {
  const signIn = createVerifiedSignIn({
    issuer: 'https://idp.example.test/realms/pm',
    subject: 'subject-1',
    verifiedAddress: 'person@example.test',
  });
  const issued = new InvitationTokens().issue(context.tenantId);

  it('locks the user, redeems the token, links and registers the identity, in that order', async () => {
    const calls: string[] = [];
    const { service, tenants } = setup(
      {
        lockUserById: (_tx: unknown, userId: string) => {
          calls.push(`lock:${userId}`);
          return Promise.resolve(userFixture());
        },
        linkIdentity: (_tx: unknown, userId: string, identity: string) => {
          calls.push(`link:${userId}:${identity}`);
          return Promise.resolve(userFixture({ identityId: identity }));
        },
        registerIdentity: (_tx: unknown, identity: string) => {
          calls.push(`register:${identity}`);
          return Promise.resolve();
        },
      },
      {},
      {
        redeem: (_tx: unknown, fields: { tokenHash: string }) => {
          calls.push(`redeem:${fields.tokenHash === issued.tokenHash ? 'ok' : 'wrong-hash'}`);
          return Promise.resolve({ identityId: IDENTITY, userId: ID_2 });
        },
      },
    );

    await service.acceptInvitation(signIn, issued.token);

    expect(calls).toEqual([
      `lock:${ID_2}`,
      'redeem:ok',
      `link:${ID_2}:${IDENTITY}`,
      `register:${IDENTITY}`,
    ]);
    // Two transactions read the invitation and its key; a third one does all the writing.
    expect(tenants).toEqual([context.tenantId, context.tenantId, context.tenantId]);
  });

  it('takes the identity from the database function, for the verified subject only', async () => {
    const registerIdentity = vi.fn().mockResolvedValue(undefined);
    const linkIdentity = vi.fn().mockResolvedValue(userFixture({ identityId: IDENTITY }));
    const redeem = vi.fn().mockResolvedValue({ identityId: IDENTITY, userId: ID_2 });
    const { service } = setup({ linkIdentity, registerIdentity }, {}, { redeem });

    await service.acceptInvitation(signIn, issued.token);

    expect(redeem).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      issuer: signIn.issuer,
      subject: signIn.subject,
      tokenHash: issued.tokenHash,
      // A keyed hash of the verified address, never the address.
      emailHash: expect.not.stringContaining('@') as string,
    });
    expect(linkIdentity).toHaveBeenCalledExactlyOnceWith(expect.anything(), ID_2, IDENTITY);
    expect(registerIdentity).toHaveBeenCalledExactlyOnceWith(expect.anything(), IDENTITY);
  });

  it('refuses a token that was used while this sign-in ran with one uniform 422 and links nothing', async () => {
    const registerIdentity = vi.fn();
    const linkIdentity = vi.fn();
    const { service } = setup(
      { registerIdentity, linkIdentity },
      {},
      { redeem: () => Promise.resolve({ refusal: 'no_live_invitation' }) },
    );

    await expect(service.acceptInvitation(signIn, issued.token)).rejects.toMatchObject({
      rule: 'INVITATION_INVALID',
      status: HTTP_UNPROCESSABLE,
    });
    expect(linkIdentity).not.toHaveBeenCalled();
    expect(registerIdentity).not.toHaveBeenCalled();
  });

  it.each(['', 'nope', `${context.tenantId}.short`])(
    'refuses a malformed token %j the same way, without touching the database',
    async (token) => {
      const find = vi.fn();
      const { service, tenants } = setup({}, {}, { find });

      await expect(service.acceptInvitation(signIn, token)).rejects.toMatchObject({
        rule: 'INVITATION_INVALID',
      });
      expect(find).not.toHaveBeenCalled();
      expect(tenants).toEqual([]);
    },
  );

  it("opens the transaction for the tenant named in the token, so another tenant's row stays invisible", async () => {
    const other = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const foreign = new InvitationTokens().issue(other);
    const { service, tenants } = setup({}, {}, { find: () => Promise.resolve(undefined) });

    await service.acceptInvitation(signIn, foreign.token).catch(() => undefined);

    expect(tenants).toEqual([other]);
  });

  it.each([
    ['an unknown token', { find: () => Promise.resolve(undefined) }],
    ['a refusal of the database', { redeem: () => Promise.resolve({ refusal: 'why' }) }],
    ['a user that is linked already', {}],
  ])('gives the one refusal for %s and registers nothing', async (_case, invitations) => {
    const registerIdentity = vi.fn();
    const { service, warn } = setup(
      { linkIdentity: () => Promise.resolve(undefined), registerIdentity },
      {},
      invitations,
    );

    await expect(service.acceptInvitation(signIn, issued.token)).rejects.toMatchObject({
      rule: 'INVITATION_INVALID',
      status: HTTP_UNPROCESSABLE,
    });
    expect(registerIdentity).not.toHaveBeenCalled();
    // The log says why, without the token or the address.
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain('reason');
    expect(logged).not.toContain('person@example.test');
    expect(logged).not.toContain(issued.tokenHash);
  });

  it('gives the same refusal for an identity another user of the tenant has', async () => {
    const { service } = setup({
      linkIdentity: () => Promise.reject(uniqueViolation('users_tenant_id_identity_id_unique')),
    });

    await expect(service.acceptInvitation(signIn, issued.token)).rejects.toMatchObject({
      rule: 'INVITATION_INVALID',
    });
  });
});
