/**
 * The client at the identity provider that can take away a lost second factor. The worker takes
 * all four settings or none. The API reads the client id alone, to say whether this installation
 * resets factors, so the secret never has to reach the internet-facing process.
 */
import { z } from 'zod';

const blankUnset = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema);

const url = () => blankUnset(z.url({ protocol: /^https?$/ }).optional());
const text = () => blankUnset(z.string().trim().min(1).optional());

export const identityAdminEnvShape = {
  /** The issuer exactly as tokens name it; its last path segment after `realms/` is the realm. */
  IDENTITY_ADMIN_ISSUER: url(),
  /** The identity server as the worker reaches it. */
  IDENTITY_ADMIN_URL: url(),
  IDENTITY_ADMIN_CLIENT_ID: text(),
  IDENTITY_ADMIN_CLIENT_SECRET: text(),
};

export interface IdentityAdminConfig {
  readonly issuer: string;
  readonly url: string;
  readonly realm: string;
  readonly clientId: string;
  readonly clientSecret: string;
}

type Env = z.output<z.ZodObject<typeof identityAdminEnvShape>>;

const REALM = /\/realms\/([^/]+)\/?$/;
const NAMES = Object.keys(identityAdminEnvShape) as (keyof Env)[];

/** Half-set settings stop the worker: a reset that silently cannot happen helps nobody. */
export function checkIdentityAdminEnv(
  env: Env,
  isProduction: boolean,
  context: z.core.$RefinementCtx,
): void {
  const unset = NAMES.filter((name) => env[name] === undefined);
  if (unset.length === NAMES.length) return;
  for (const name of unset) {
    context.addIssue({ code: 'custom', path: [name], message: 'is needed with the others' });
  }
  if (env.IDENTITY_ADMIN_ISSUER !== undefined && !REALM.test(env.IDENTITY_ADMIN_ISSUER)) {
    context.addIssue({
      code: 'custom',
      path: ['IDENTITY_ADMIN_ISSUER'],
      message: 'must be the issuer, ending in /realms/<name>',
    });
  }
  // The client secret travels on this address.
  if (isProduction && env.IDENTITY_ADMIN_URL?.startsWith('https:') === false) {
    context.addIssue({
      code: 'custom',
      path: ['IDENTITY_ADMIN_URL'],
      message: 'must use https in the production profile',
    });
  }
}

/** After {@link checkIdentityAdminEnv}; `null`: this installation does not reset factors. */
export function toIdentityAdmin(env: Env): IdentityAdminConfig | null {
  const {
    IDENTITY_ADMIN_ISSUER: issuer,
    IDENTITY_ADMIN_URL: address,
    IDENTITY_ADMIN_CLIENT_ID: clientId,
    IDENTITY_ADMIN_CLIENT_SECRET: clientSecret,
  } = env;
  const realm = issuer === undefined ? undefined : REALM.exec(issuer)?.[1];
  if (!issuer || !address || !clientId || !clientSecret || !realm) return null;
  return { issuer, url: address.replace(/\/+$/, ''), realm, clientId, clientSecret };
}
