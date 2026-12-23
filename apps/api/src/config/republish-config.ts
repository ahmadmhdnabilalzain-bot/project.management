/**
 * Configuration of the republish command (ADR-0013 Amendment 3). It runs once, by an operator, with
 * what the relay holds (login, signing key, Valkey) and the application's login for the audit log.
 * No long-running process holds both logins.
 */
import { z } from 'zod';
import { registerSensitiveEnvironment } from '../platform/redaction/registered-values.js';
import { ConfigValidationError } from './load-config.js';
import { checkProductionConnection, checkUrlPassword } from './app-config.js';
import { loadRelayConfig, type RelayConfig } from './process-config.js';
import { checkDatabaseTransport } from './transport-security.js';

type Environment = Readonly<Record<string, string | undefined>>;

const auditLogin = z.url({ protocol: /^postgres(ql)?$/ });

/** The same rules the worker holds this login to. */
function auditLoginSchema(config: RelayConfig, allowPlaintext: string | undefined) {
  return auditLogin.superRefine((url, context) => {
    // Also runs when the field failed its own check, and `new URL` puts the value in what it throws.
    if (!URL.canParse(url)) return;
    if (config.isProduction || config.deploymentProfile !== 'local') {
      checkProductionConnection('DATABASE_URL', new URL(url), context);
    }
    if (config.deploymentProfile === 'production') {
      checkUrlPassword('DATABASE_URL', url, context);
      checkDatabaseTransport({ variable: 'DATABASE_URL', url, allowPlaintext }, context);
    }
  });
}

export interface RepublishConfig extends RelayConfig {
  /** The `pm_app` login, to write the audit events. */
  readonly auditDatabaseUrl: string;
}

export function loadRepublishConfig(environment: Environment): RepublishConfig {
  // The relay's loader refuses the application's login, which it must not have.
  const relay = loadRelayConfig({ ...environment, DATABASE_URL: undefined });
  // The relay's loader has already checked the opt-out's value.
  const url = auditLoginSchema(relay, environment['DATABASE_ALLOW_PLAINTEXT']).safeParse(
    environment['DATABASE_URL'],
  );
  if (!url.success) {
    throw new ConfigValidationError(
      url.error.issues.map((issue) => ({
        variable: 'DATABASE_URL',
        problem:
          environment['DATABASE_URL'] === undefined
            ? 'is required: the pm_app login, for the audit log'
            : issue.message,
      })),
    );
  }
  return { ...relay, auditDatabaseUrl: url.data };
}

export function loadRepublishConfigFromProcess(): RepublishConfig {
  registerSensitiveEnvironment(process.env);
  return loadRepublishConfig(process.env);
}
