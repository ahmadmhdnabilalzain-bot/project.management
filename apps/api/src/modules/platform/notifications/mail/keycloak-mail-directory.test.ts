import { describe, expect, it, vi } from 'vitest';
import { keycloakMailDirectory } from './keycloak-mail-directory.js';

const CONFIG = { url: 'http://id:8080', realm: 'pm', clientId: 'mail', clientSecret: 'x' };
const signal = new AbortController().signal;

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status });

/** Answers the token first, then the user. */
const server = (user: Response) =>
  vi.fn<typeof fetch>((url) =>
    Promise.resolve((url as string).endsWith('/token') ? json({ access_token: 'token-1' }) : user),
  );

const addressFrom = (user: Response, call = server(user)) =>
  keycloakMailDirectory(CONFIG, call).addressOf('a b/c', signal);

const verified = { email: 'person@example.com', emailVerified: true, enabled: true };

describe('the address of a person, from the identity provider', () => {
  it('is_the_verified_address_of_the_subject', async () => {
    const call = server(json(verified));
    await expect(addressFrom(json(verified), call)).resolves.toBe('person@example.com');
    const [url, init] = call.mock.calls[1] ?? [];
    expect(url).toBe('http://id:8080/admin/realms/pm/users/a%20b%2Fc');
    expect(init?.headers).toEqual({ authorization: 'Bearer token-1' });
    expect(init?.redirect).toBe('error');
  });

  it.each([
    ['not verified', json({ ...verified, emailVerified: false })],
    ['switched off', json({ ...verified, enabled: false })],
    ['without an address', json({ emailVerified: true })],
    ['unknown', json({}, 404)],
  ])('is_nobody_for_an_account_that_is_%s', async (_label, user) => {
    await expect(addressFrom(user)).resolves.toBeNull();
  });

  it('is_tried_again_when_the_server_cannot_answer', async () => {
    const refused = { code: 'MAIL_DIRECTORY_UNAVAILABLE', retryable: true };
    await expect(addressFrom(json({}, 503))).rejects.toMatchObject(refused);
    await expect(
      addressFrom(json({}), vi.fn<typeof fetch>().mockRejectedValue(new Error('down'))),
    ).rejects.toMatchObject(refused);
  });

  it.each([
    ['not_JSON', new Response('<html>')],
    ['of_another_shape', json({ email: 7 })],
  ])('says_that_it_cannot_read_an_answer_that_is_%s', async (_label, user) => {
    await expect(addressFrom(user)).rejects.toMatchObject({
      code: 'MAIL_DIRECTORY_UNREADABLE',
      retryable: true,
    });
  });

  it.each([401, 403])('says_that_it_was_refused_when_answered_%i', async (status) => {
    await expect(addressFrom(json({}, status))).rejects.toMatchObject({
      code: 'MAIL_DIRECTORY_REFUSED',
    });
  });
});
