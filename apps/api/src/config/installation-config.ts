/**
 * Which installation this is (L-059, RULINGS §13): the client's copy, its release and its commit,
 * stamped on every log line so a support call leads to one repository and one version. All three
 * come from the deployment and the build, never from the database.
 */
import { z } from 'zod';
import { blankToUndefined } from './env-values.js';

/** What an unset client name or commit reads as: visible in a log, never mistaken for a value. */
const UNSET = 'unset';
/** A value the loader refuses, as the startup-failure log line reports it. */
const INVALID = 'invalid';

/** The repository-name form of a client, so it cannot carry free text or a person's details. */
const CLIENT_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
/** Same alphabet and length as the audit event's `appVersion`. */
const RELEASE = /^[A-Za-z0-9._+-]{1,64}$/;
const COMMIT = /^[0-9a-f]{7,40}$/;

const variable = (pattern: RegExp, message: string, unset: string) =>
  z.preprocess(blankToUndefined, z.string().regex(pattern, message).default(unset));

export const installationEnvShape = {
  CLIENT_NAME: variable(CLIENT_NAME, 'must be lower-case letters, digits and hyphens', UNSET),
  APP_VERSION: variable(RELEASE, 'must be a release tag or version', '0.0.0-dev'),
  APP_COMMIT: variable(COMMIT, 'must be a 7 to 40 character lower-case commit hash', UNSET),
};

export interface InstallationIdentity {
  readonly client: string;
  readonly version: string;
  readonly commit: string;
}

export function toInstallation(
  env: z.infer<z.ZodObject<typeof installationEnvShape>>,
): InstallationIdentity {
  return { client: env.CLIENT_NAME, version: env.APP_VERSION, commit: env.APP_COMMIT };
}

const lenientSchema = z.object({
  CLIENT_NAME: installationEnvShape.CLIENT_NAME.catch(INVALID),
  APP_VERSION: installationEnvShape.APP_VERSION.catch(INVALID),
  APP_COMMIT: installationEnvShape.APP_COMMIT.catch(INVALID),
});

/**
 * For the lines logged before, or instead of, an accepted configuration. It never throws: the
 * loader that follows refuses the same value and names the variable.
 */
export function readInstallation(
  environment: Readonly<Record<string, string | undefined>>,
): InstallationIdentity {
  return toInstallation(lenientSchema.parse(environment));
}

export const readInstallationFromProcess = (): InstallationIdentity =>
  readInstallation(process.env);
