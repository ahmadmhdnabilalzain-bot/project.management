import { processModuleSwitches } from '../config/client-folder-config.js';
import { ConfigValidationError } from '../config/config-error.js';

/** Why the API would refuse to start with this client folder; undefined when it would start. */
export function clientFolderProblem(dir: string): string | undefined {
  try {
    processModuleSwitches({ CLIENT_DIR: dir }, '');
    return undefined;
  } catch (error) {
    if (!(error instanceof ConfigValidationError)) throw error;
    return error.message;
  }
}
