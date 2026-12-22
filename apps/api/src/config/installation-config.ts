/**
 * Which installation this is (L-059, RULINGS §13): the client's copy, its release and its commit,
 * stamped on every log line so a support call leads to one repository and one version. Version and
 * commit are baked into the image. The client is the deployment's `CLIENT_NAME`, which has to agree
 * with the client folder's slug when the folder names a client. Nothing comes from the database.
 */
import { z } from 'zod';
import { blankToUndefined } from './env-values.js';

type Profile = 'local' | 'demo' | 'production';

/** What an unset client name or commit reads as: visible in a log, never mistaken for a value. */
const UNSET = 'unset';
const UNSET_VERSION = '0.0.0-dev';
/** A malformed value, as `local` runs with it and as a startup-failure line reports it. */
const INVALID = 'invalid';

const RULES = {
  /** The repository-name form of a client, so it cannot carry free text or a person's details. */
  CLIENT_NAME: {
    pattern: /^[a-z0-9][a-z0-9-]{0,62}$/,
    problem: 'must be lower-case letters, digits and hyphens',
  },
  /** Same alphabet and length as the audit event's `appVersion`. */
  APP_VERSION: { pattern: /^[A-Za-z0-9._+-]{1,64}$/, problem: 'must be a release tag or version' },
  APP_COMMIT: {
    pattern: /^[0-9a-f]{7,40}$/,
    problem: 'must be a 7 to 40 character lower-case commit hash',
  },
} as const;

const KEYS = Object.keys(RULES) as (keyof typeof RULES)[];

const variable = z.preprocess(blankToUndefined, z.string().optional());

export const installationEnvShape = {
  CLIENT_NAME: variable,
  APP_VERSION: variable,
  APP_COMMIT: variable,
};

type InstallationEnv = z.infer<z.ZodObject<typeof installationEnvShape>>;

/**
 * The production profile must know all three: a production log line that cannot name its client and
 * version is no use to support. A malformed value is refused there and in the demo. `local` never
 * stops over one of these.
 */
export function checkInstallationEnv(
  env: InstallationEnv,
  profile: Profile,
  context: z.core.$RefinementCtx,
): void {
  if (profile === 'local') {
    return;
  }
  for (const key of KEYS) {
    const value = env[key];
    if (value === undefined && profile === 'production') {
      context.addIssue({
        code: 'custom',
        path: [key],
        message: 'is required in the production profile; there is no default',
      });
    } else if (value !== undefined && !RULES[key].pattern.test(value)) {
      context.addIssue({ code: 'custom', path: [key], message: RULES[key].problem });
    }
  }
}

export interface InstallationIdentity {
  readonly client: string;
  readonly version: string;
  readonly commit: string;
}

/** Never throws, and never passes a malformed value on to a log line. */
export function toInstallation(env: InstallationEnv, folderSlug?: string): InstallationIdentity {
  const read = (key: keyof typeof RULES, unset: string): string => {
    const value = env[key]?.trim() ?? '';
    if (value === '') {
      return unset;
    }
    return RULES[key].pattern.test(value) ? value : INVALID;
  };
  return {
    client: read('CLIENT_NAME', folderSlug ?? UNSET),
    version: read('APP_VERSION', UNSET_VERSION),
    commit: read('APP_COMMIT', UNSET),
  };
}
