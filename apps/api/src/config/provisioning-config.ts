/**
 * What the operator's first-administrator command needs beside the API's own configuration: the
 * schema owner's login, which no running process holds, and where the invitation link lands.
 */
import { z } from 'zod';
import { ConfigValidationError } from './load-config.js';
import { checkDatabaseTransport, databaseTransportEnvShape } from './transport-security.js';

type Environment = Readonly<Record<string, string | undefined>>;

const shape = z
  .object({
    DATABASE_MIGRATION_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    PUBLIC_ORIGIN: z.url({ protocol: /^https?$/ }),
    NODE_ENV: z.string().optional(),
    DEPLOYMENT_PROFILE: z.string().optional(),
    ...databaseTransportEnvShape,
  })
  .superRefine((env, context) => {
    // The owner's login gets the API's rule, under the profile the API will find.
    const profile = env.DEPLOYMENT_PROFILE?.trim();
    const isTestRun = (profile ?? '') === '' && env.NODE_ENV === 'test';
    if (profile === 'local' || profile === 'demo' || isTestRun) return;
    checkDatabaseTransport(
      {
        variable: 'DATABASE_MIGRATION_URL',
        url: env.DATABASE_MIGRATION_URL,
        allowPlaintext: env.DATABASE_ALLOW_PLAINTEXT,
      },
      context,
    );
  });

export interface ProvisioningConfig {
  readonly ownerDatabaseUrl: string;
  readonly webOrigin: string;
  /** The environment for the API's own configuration, without the owner's login. */
  readonly apiEnvironment: Environment;
}

export function loadProvisioningConfig(environment: Environment): ProvisioningConfig {
  const parsed = shape.safeParse(environment);
  if (!parsed.success) {
    throw new ConfigValidationError(
      parsed.error.issues.map((issue) => ({
        variable: issue.path.join('.'),
        problem: environment[issue.path.join('.')] === undefined ? 'is required' : issue.message,
      })),
    );
  }
  const apiEnvironment = Object.fromEntries(
    Object.entries(environment).filter(([name]) => name !== 'DATABASE_MIGRATION_URL'),
  );
  return {
    ownerDatabaseUrl: parsed.data.DATABASE_MIGRATION_URL,
    webOrigin: new URL(parsed.data.PUBLIC_ORIGIN).origin,
    apiEnvironment,
  };
}
