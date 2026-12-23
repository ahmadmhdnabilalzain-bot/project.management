import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../domain/ids.js';
import { storeKeys } from '../domain/keys.js';
import { buildFlowHarness, type FlowHarness } from '../testing/flow-harness.js';

const caller = { ipHash: 'iphash-1', requestId: 'req-1' };
const TENANT = '11111111-1111-4111-8111-111111111111';
const OTHER_TENANT = '22222222-2222-4222-8222-222222222222';
const TOKEN = `${TENANT}.the-secret-part`;
const ADDRESS = 'person@example.test';

async function begin(h: FlowHarness, invited: boolean) {
  const invitation = invited ? h.invitations.invitationRef(TOKEN) : undefined;
  const start = await h.flow.start(
    { returnTo: '/', transactionCookieCount: 0, ...(invitation ? { invitation } : {}) },
    caller,
  );
  const url = new URL(start.redirectUrl);
  return {
    url,
    state: url.searchParams.get('state') ?? '',
    nonce: url.searchParams.get('nonce') ?? '',
    challenge: url.searchParams.get('code_challenge') ?? '',
    cookies: new Map([[start.txCookie.name, start.txCookie.value]]),
    txId: start.txCookie.value,
  };
}

async function accept(
  h: FlowHarness,
  claims: Record<string, unknown>,
  invited = true,
  authTime?: number,
) {
  const begun = await begin(h, invited);
  const code = h.idp.issueCode({
    sub: 'new-person',
    nonce: begun.nonce,
    challenge: begun.challenge,
    claims,
    ...(authTime === undefined ? {} : { authTime }),
  });
  return h.flow.callback(
    {
      query: { code, state: begun.state },
      cookies: begun.cookies,
      oldSessionId: undefined,
      userAgentLabel: 'Chrome on Linux',
    },
    caller,
  );
}

describe('sign-in that accepts an invitation', () => {
  it('asks for the address only when there is an invitation', async () => {
    const h = buildFlowHarness();

    expect((await begin(h, true)).url.searchParams.get('scope')).toBe('openid email');
    expect((await begin(h, false)).url.searchParams.get('scope')).toBe('openid');
  });

  it('asks the provider to authenticate again, whatever the browser is remembered as', async () => {
    const h = buildFlowHarness();

    const invited = (await begin(h, true)).url.searchParams;
    const ordinary = (await begin(h, false)).url.searchParams;

    expect([invited.get('prompt'), invited.get('max_age')]).toEqual(['login', '0']);
    expect([ordinary.get('prompt'), ordinary.get('max_age')]).toEqual([null, null]);
  });

  it('accepts nothing with an authentication from before this sign-in started', async () => {
    const h = buildFlowHarness();
    const anHourAgo = Math.floor(h.clock.nowMs / 1000) - 3600;

    const result = await accept(h, { email: ADDRESS, email_verified: true }, true, anHourAgo);

    expect(result).toMatchObject({ ok: false, code: 'INVITATION_INVALID' });
    expect(h.invitations.refusedSignIns).toEqual(['authentication_not_new']);
    expect(h.invitations.accepted).toEqual([]);
    expect(h.idp.endedRefreshTokens).toHaveLength(1);
  });

  it('signs a linked person in although the address claim is over 254 characters', async () => {
    const h = buildFlowHarness();
    h.identities.link('new-person', [TENANT]);
    const long = `${'a'.repeat(250)}@example.test`;

    const result = await accept(h, { email: long, email_verified: true }, false);

    expect(result).toMatchObject({ ok: true });
  });

  it('reads an address over 254 characters as no address', async () => {
    const h = buildFlowHarness();

    await accept(h, { email: `${'a'.repeat(250)}@example.test`, email_verified: true });

    expect(h.invitations.accepted[0]?.signIn.verifiedAddress).toBeNull();
  });

  it('keeps the tenant and the hash of the token in the login transaction, not the token', async () => {
    const h = buildFlowHarness();
    const begun = await begin(h, true);

    const stored = (await h.store.get(storeKeys.loginTransaction(sha256Hex(begun.txId)))) ?? '';

    expect(JSON.parse(stored)).toMatchObject({
      invitation: { tenantId: TENANT, tokenHash: sha256Hex('the-secret-part') },
    });
    expect(stored).not.toContain('the-secret-part');
  });

  it('accepts with the verified subject and address, then signs the person in to that tenant', async () => {
    const h = buildFlowHarness();

    const result = await accept(h, { email: ADDRESS, email_verified: true });

    expect(result).toMatchObject({ ok: true });
    expect(h.invitations.accepted).toEqual([
      {
        signIn: {
          issuer: 'https://idp.example.test/realms/pm',
          subject: 'new-person',
          verifiedAddress: ADDRESS,
        },
        invitation: { tenantId: TENANT, tokenHash: sha256Hex('the-secret-part') },
      },
    ]);
    expect(h.events.find((e) => e.name === 'auth.login.success')).toMatchObject({
      tenantId: TENANT,
    });
  });

  it('opens the invited tenant for a person who belongs to another one too', async () => {
    const h = buildFlowHarness();
    h.invitations.alsoBelongsTo = [OTHER_TENANT];

    await accept(h, { email: ADDRESS, email_verified: true });

    expect(h.events.find((e) => e.name === 'auth.login.success')).toMatchObject({
      tenantId: TENANT,
    });
  });

  it.each([
    ['no address', {}],
    ['an address the provider has not verified', { email: ADDRESS, email_verified: false }],
    ['an address with no word on verification', { email: ADDRESS }],
  ])('passes on no address for %s', async (_case, claims) => {
    const h = buildFlowHarness();

    await accept(h, claims);

    expect(h.invitations.accepted[0]?.signIn.verifiedAddress).toBeNull();
  });

  it('ends a refused sign-in: one code, the reason audited, the provider session closed, no session', async () => {
    const h = buildFlowHarness();
    h.invitations.refusal = 'address_mismatch';

    const result = await accept(h, { email: ADDRESS, email_verified: true });

    expect(result).toMatchObject({ ok: false, code: 'INVITATION_INVALID' });
    expect(h.events.find((e) => e.name === 'auth.login.failure')).toMatchObject({
      detail: { code: 'INVITATION_INVALID', reason: 'address_mismatch' },
    });
    expect(h.idp.endedRefreshTokens).toHaveLength(1);
    expect(h.events.map((e) => e.name)).not.toContain('auth.login.success');
    expect(JSON.stringify([h.events, h.logs])).not.toContain(ADDRESS);
  });

  it('accepts nothing on an ordinary sign-in, whatever the token says', async () => {
    const h = buildFlowHarness();

    const result = await accept(h, { email: ADDRESS, email_verified: true }, false);

    expect(result).toMatchObject({ ok: false, code: 'IDENTITY_NOT_LINKED' });
    expect(h.invitations.accepted).toEqual([]);
  });
});
