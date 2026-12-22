import { REGISTERED_CONSUMERS } from './platform/events/registered-consumers.js';
import { runRelay } from './processes/run-process.js';

runRelay(REGISTERED_CONSUMERS);
