import type { InstallationIdentity } from '../../config/installation-config.js';

/**
 * The fields on every log line of every process: the role, and which installation it is (L-059).
 * Picks the fields by name, so a whole configuration object can be passed in.
 */
export function logBase(
  service: 'api' | 'relay' | 'worker',
  { client, version, commit }: InstallationIdentity,
) {
  return { service, client, version, commit };
}
