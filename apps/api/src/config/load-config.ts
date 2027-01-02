import { loadClientBranding, readMasterBranding, type ClientSettings } from '@pm/client-config';
import { registerSensitiveEnvironment } from '../platform/redaction/registered-values.js';
import { type AppConfig, envSchema, toAppConfig } from './app-config.js';
import {
  type Environment,
  installationFor,
  moduleSwitchesFor,
  readingClientFolder,
  setOr,
} from './client-folder-config.js';
import { fromRepository } from './repository-paths.js';
import { type ConfigIssue, ConfigValidationError } from './config-error.js';

export { type ConfigIssue, ConfigValidationError };

/**
 * Parses and validates an environment. Pure: pass any record (tests do).
 * Throws {@link ConfigValidationError} naming every missing or invalid variable.
 */
export function loadConfig(environment: Environment): AppConfig {
  const result = envSchema.safeParse(environment);
  if (result.success) {
    const clientFolder = readClientFolder(environment);
    const config = toAppConfig(result.data);
    return {
      ...config,
      ...installationFor(result.data, config.deploymentProfile, clientFolder.client?.slug),
      clientFolder,
      moduleSwitches: moduleSwitchesFor(
        result.data.MODULES_DISABLED,
        clientFolder.disabledModules,
        result.data.MODULES_ENABLED,
      ),
    };
  }
  const issues = result.error.issues.map((issue): ConfigIssue => {
    const variable = issue.path.map(String).join('.') || '(environment)';
    // A custom rule keeps its own message even when the variable is unset: it says why the
    // variable is required (for example "must be set explicitly when NODE_ENV=production").
    const isMissing = environment[variable] === undefined && issue.code !== 'custom';
    return { variable, problem: isMissing ? 'is required but not set' : issue.message };
  });
  throw new ConfigValidationError(issues);
}

/**
 * The client folder (L-059), read once at startup with the same full check as the web build,
 * so a bad label, colour or logo stops here too. A mistake stops the process.
 */
export function readClientFolder(environment: Environment): ClientSettings {
  return readingClientFolder(environment, (dir) => {
    const master = readMasterBranding(
      setOr(environment['CLIENT_MASTER_DIR'], fromRepository('apps/web/src')),
    );
    const { client, product, disabledModules } = loadClientBranding(dir, master);
    return { client, product, disabledModules };
  });
}

/** The only place in the application that reads `process.env` (Standards §3). */
export function loadConfigFromProcess(): AppConfig {
  registerSensitiveEnvironment(process.env);
  return loadConfig(process.env);
}
