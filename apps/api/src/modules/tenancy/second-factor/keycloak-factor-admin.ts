import { z } from 'zod';
import { EffectFailure } from '../../../platform/events/consumers/effect-failure.js';
import type { FactorAdmin } from './factor-admin.js';

export interface KeycloakFactorAdminConfig {
  /** The issuer exactly as tokens name it. */
  readonly issuer: string;
  /** The identity server as the worker reaches it, without a trailing slash. */
  readonly url: string;
  readonly realm: string;
  /** A confidential client whose service account has `manage-users`, and nothing else. */
  readonly clientId: string;
  readonly clientSecret: string;
}

/** The kinds of credential that are a second factor. A password is never touched. */
export const SECOND_FACTOR_TYPES: readonly string[] = ['otp', 'recovery-authn-codes'];

const tokenSchema = z.object({ access_token: z.string().min(1) });
const credentialsSchema = z.array(z.object({ id: z.string().min(1), type: z.string() }));

const unavailable = (cause: unknown) =>
  new EffectFailure('RESET_PROVIDER_UNAVAILABLE', { retryable: true, cause });

/** Tried again too: an operator can mend the client while the reset waits. */
const refused = (status: number) =>
  new EffectFailure('RESET_PROVIDER_REFUSED', { retryable: true, cause: status });

async function read<T>(response: Response, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await response.json().catch(() => undefined));
  if (!parsed.success) throw unavailable(new Error('an answer in a form we do not know'));
  return parsed.data;
}

export function keycloakFactorAdmin(
  config: KeycloakFactorAdminConfig,
  call: typeof fetch = fetch,
): FactorAdmin {
  const realm = encodeURIComponent(config.realm);

  const request = async (url: string, init: RequestInit): Promise<Response> => {
    try {
      return await call(url, { ...init, redirect: 'error' });
    } catch (error) {
      throw unavailable(error);
    }
  };

  const check = (response: Response): Response => {
    if (response.status === 401 || response.status === 403) throw refused(response.status);
    if (!response.ok) throw unavailable(new Error(`answered ${String(response.status)}`));
    return response;
  };

  const token = async (signal: AbortSignal): Promise<string> => {
    const response = await request(`${config.url}/realms/${realm}/protocol/openid-connect/token`, {
      method: 'POST',
      signal,
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: config.clientId,
        client_secret: config.clientSecret,
      }),
    });
    if (response.status === 400) throw refused(response.status);
    return (await read(check(response), tokenSchema)).access_token;
  };

  return {
    issuer: config.issuer,
    async resetSecondFactor(subject, signal, chooseRemoval) {
      const headers = { authorization: `Bearer ${await token(signal)}` };
      const user = `${config.url}/admin/realms/${realm}/users/${encodeURIComponent(subject)}`;
      const listed = await request(`${user}/credentials`, { signal, headers });
      if (listed.status === 404) {
        throw new EffectFailure('RESET_PERSON_UNKNOWN', { retryable: false });
      }
      const factors = (await read(check(listed), credentialsSchema)).filter((credential) =>
        SECOND_FACTOR_TYPES.includes(credential.type),
      );
      // Asked even when there is none: an empty choice is kept too, and stays empty.
      const chosen = await chooseRemoval(factors.map((factor) => factor.id));
      for (const id of chosen) {
        const removed = await request(`${user}/credentials/${encodeURIComponent(id)}`, {
          method: 'DELETE',
          signal,
          headers,
        });
        // Gone already: an earlier run got this far.
        if (removed.status !== 404) check(removed);
      }
      // Whoever was signed in with the old factor signs in again.
      check(await request(`${user}/logout`, { method: 'POST', signal, headers }));
    },
  };
}
