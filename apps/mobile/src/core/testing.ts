import type { Installation } from './installation';
import type { Fetch } from './ports';

/** For tests only. */
export const INSTALLATION: Installation = {
  origin: 'https://site.example.test',
  issuer: 'https://site.example.test/id/realms/pm',
  clientId: 'pm-mobile',
  minimumAppVersion: '0.1.0',
};

const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** A token shaped like the issuer's; its signature is not looked at by the app. */
export const accessTokenFor = (
  id: string,
  audience: string | string[] = ['pm-api', INSTALLATION.origin],
): string => `${part({ alg: 'RS256' })}.${part({ jti: id, aud: audience })}.signature`;

export const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status });

export interface Call {
  readonly method: string;
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: string;
  readonly redirect: string | undefined;
}

/** A fetch that answers from a function and records what was asked. `null` is no signal. */
export function fakeFetch(answer: (call: Call) => Response | null): {
  fetch: Fetch;
  calls: Call[];
} {
  const calls: Call[] = [];
  const fetch: Fetch = (url, init) => {
    const call = {
      method: init?.method ?? 'GET',
      url,
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: typeof init?.body === 'string' ? init.body : '',
      redirect: init?.redirect,
    };
    calls.push(call);
    const response = answer(call);
    return response === null ? Promise.reject(new TypeError('offline')) : Promise.resolve(response);
  };
  return { fetch, calls };
}
