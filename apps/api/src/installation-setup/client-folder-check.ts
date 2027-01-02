import { moduleSwitchesFor } from '../config/client-folder-config.js';
import { ConfigValidationError } from '../config/config-error.js';
import { readClientFolder } from '../config/load-config.js';

/** Why the API would refuse to start with this client folder; undefined when it would start. */
export function clientFolderProblem(dir: string): string | undefined {
  try {
    // Read as the API reads it: settings, modules, labels, theme and logo.
    moduleSwitchesFor('', readClientFolder({ CLIENT_DIR: dir }).disabledModules);
    return undefined;
  } catch (error) {
    if (!(error instanceof ConfigValidationError)) throw error;
    return error.message;
  }
}
