import { z } from 'zod';
import { EffectFailure } from '../../../../platform/events/consumers/effect-failure.js';
import type { MailDirectory } from './mail-directory.js';

export interface KeycloakDirectoryConfig {
  /** The identity server as this process reaches it, without a trailing slash. */
  readonly url: string;
  readonly realm: string;
  /** A confidential client with a service account that may view users, and nothing else. */
  readonly clientId: string;
  readonly clientSecret: string;
}

const tokenSchema = z.object({ access_token: z.string().min(1) });
const userSchema = z.object({
  email: z.email().optional(),
  emailVerified: z.boolean().optional(),
  enabled: z.boolean().optional(),
});

/** Certainly nothing was sent, so the delivery is tried again. The cause never names a person. */
const unavailable = (cause: unknown) =>
  new EffectFailure('MAIL_DIRECTORY_UNAVAILABLE', { retryable: true, cause });

/** Tried again too: an operator can mend it while the delivery waits. */
const refused = (status: number) =>
  new EffectFailure('MAIL_DIRECTORY_REFUSED', { retryable: true, cause: status });

/** An answer in a form we do not know. It is not the same as a person without an address. */
const unreadable = () => new EffectFailure('MAIL_DIRECTORY_UNREADABLE', { retryable: true });

/** The answer as this schema. The parser's own error is dropped: it may quote the address. */
async function read<T>(response: Response, schema: z.ZodType<T>): Promise<T> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw unreadable();
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw unreadable();
  return parsed.data;
}

export function keycloakMailDirectory(
  config: KeycloakDirectoryConfig,
  call: typeof fetch = fetch,
): MailDirectory {
  const realm = encodeURIComponent(config.realm);

  const request = async (url: string, init: RequestInit): Promise<Response> => {
    try {
      return await call(url, { ...init, redirect: 'error' });
    } catch (error) {
      throw unavailable(error);
    }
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
    if (response.status === 400 || response.status === 401) throw refused(response.status);
    if (!response.ok) throw unavailable(new Error(`token ${String(response.status)}`));
    return (await read(response, tokenSchema)).access_token;
  };

  return {
    async addressOf(subject, signal) {
      const response = await request(
        `${config.url}/admin/realms/${realm}/users/${encodeURIComponent(subject)}`,
        { signal, headers: { authorization: `Bearer ${await token(signal)}` } },
      );
      if (response.status === 404) return null;
      // The client may not ask: its set-up is wrong, and the code says so where an operator looks.
      if (response.status === 401 || response.status === 403) throw refused(response.status);
      if (!response.ok) throw unavailable(new Error(`user ${String(response.status)}`));
      const { email, emailVerified, enabled } = await read(response, userSchema);
      return emailVerified === true && enabled !== false ? (email ?? null) : null;
    },
  };
}
