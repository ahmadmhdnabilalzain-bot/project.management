import { expect } from 'vitest';
import type { Bidders } from './tender-bidders.js';
import type { CastKey } from './tender-world.js';

/** Follows the step-up redirect through the fake provider, as the browser would. */
export async function stepUp(world: Bidders, who: CastKey): Promise<void> {
  const { browser, subject } = world.members[who];
  const begun = await browser.request('GET', '/api/auth/step-up?acr=pm-mfa&return_to=/');
  expect(begun.statusCode, begun.body).toBe(302);
  const target = new URL(String(begun.headers.location));
  const code = world.app.idp.issueCode({
    sub: subject,
    nonce: target.searchParams.get('nonce') ?? '',
    challenge: target.searchParams.get('code_challenge') ?? '',
    acr: 'pm-mfa',
  });
  const back = await browser.request(
    'GET',
    `/api/auth/callback?code=${code}&state=${target.searchParams.get('state') ?? ''}`,
  );
  expect(back.statusCode, back.body).toBe(302);
}
