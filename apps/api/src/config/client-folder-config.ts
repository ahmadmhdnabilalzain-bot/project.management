/**
 * What the API, the relay and the worker share when they read the client folder, and the one
 * place that decides which modules are off.
 */
import { fileURLToPath } from 'node:url';
import { ClientConfigError, loadClientSettings } from '@pm/client-config';
import {
  createModuleSwitches,
  findSwitchProblems,
  type ModuleSwitches,
  parseModuleList,
} from '@pm/contracts';
import { ConfigValidationError } from './config-error.js';
import { type InstallationIdentity, toInstallation } from './installation-config.js';
import { environmentModuleSource, MODULES_DISABLED_VARIABLE } from './module-switch-config.js';

export type Environment = Readonly<Record<string, string | undefined>>;

const CLIENT_MODULE_LIST = 'CLIENT_DIR/modules.json';

/** The repository's folders, from `src/config` and `dist/config` alike. The image sets both. */
export const fromRepository = (path: string): string =>
  fileURLToPath(new URL(`../../../../${path}`, import.meta.url));

/** Blank means unset, as for every other optional variable. */
export const setOr = (value: string | undefined, fallback: string): string => {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? fallback : trimmed;
};

/** Runs `read` on the client folder and reports its mistakes as configuration mistakes. */
export function readingClientFolder<T>(environment: Environment, read: (dir: string) => T): T {
  try {
    return read(setOr(environment['CLIENT_DIR'], fromRepository('client')));
  } catch (error) {
    if (!(error instanceof ClientConfigError)) throw error;
    throw new ConfigValidationError(
      error.issues.map(({ file, key, problem }) => ({
        variable: `CLIENT_DIR/${file}${key === undefined ? '' : ` (${key})`}`,
        problem,
      })),
    );
  }
}

/**
 * The switches of this installation, from one list: `modules.json` of the client folder, or
 * `MODULES_DISABLED`. Naming modules in both is refused, so neither is silently ignored.
 */
export function moduleSwitchesFor(
  environmentValue: string,
  clientList: readonly string[],
  enabledValue = '',
): ModuleSwitches {
  if (clientList.length > 0 && parseModuleList(environmentValue).length > 0) {
    throw new ConfigValidationError([
      {
        variable: MODULES_DISABLED_VARIABLE,
        problem: `and ${CLIENT_MODULE_LIST} both name modules to switch off; keep one of them`,
      },
    ]);
  }
  const source =
    clientList.length > 0
      ? {
          name: CLIENT_MODULE_LIST,
          disabledModules: () => clientList,
          enabledModules: () => parseModuleList(enabledValue),
        }
      : environmentModuleSource(environmentValue, enabledValue);
  const problems = findSwitchProblems(source.disabledModules());
  if (problems.length > 0) {
    throw new ConfigValidationError(
      problems.map((problem) => ({ variable: source.name, problem })),
    );
  }
  return createModuleSwitches(source);
}

/** The relay and the worker need only the module list of the client folder. */
export function processModuleSwitches(
  environment: Environment,
  environmentValue: string,
  enabledValue = '',
): ModuleSwitches {
  const { disabledModules } = readingClientFolder(environment, loadClientSettings);
  return moduleSwitchesFor(environmentValue, disabledModules, enabledValue);
}

/**
 * The stamp of an accepted configuration. One client's image deployed under another's name would
 * stamp every line with the wrong repository, so that is refused outside `local`.
 */
export function installationFor(
  env: Parameters<typeof toInstallation>[0],
  profile: 'local' | 'demo' | 'production',
  folderSlug: string | undefined,
): InstallationIdentity {
  const named = env.CLIENT_NAME;
  if (profile !== 'local' && named !== undefined && folderSlug !== undefined) {
    if (named !== folderSlug) {
      throw new ConfigValidationError([
        {
          variable: 'CLIENT_NAME',
          problem: 'does not match client.slug in the client folder built into this copy',
        },
      ]);
    }
  }
  return toInstallation(env, folderSlug);
}

/**
 * For the lines logged before, or instead of, an accepted configuration. It never throws: the
 * loader that follows refuses the same mistake and names it.
 */
export function readInstallation(environment: Environment): InstallationIdentity {
  let slug: string | undefined;
  try {
    slug = readingClientFolder(environment, loadClientSettings).client?.slug;
  } catch {
    slug = undefined;
  }
  return toInstallation(environment, slug);
}

export const readInstallationFromProcess = (): InstallationIdentity =>
  readInstallation(process.env);
