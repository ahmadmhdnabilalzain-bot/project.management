/** Loader for `node --import ./dist/platform/telemetry/register-relay.js dist/relay.js`. */
import { loadRelayConfigFromProcess } from '../../config/process-config.js';
import { registerTelemetry } from './register-process.js';

registerTelemetry('relay', loadRelayConfigFromProcess);
