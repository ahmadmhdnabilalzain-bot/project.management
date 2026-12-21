import { REGISTERED_CONSUMERS } from './platform/events/registered-consumers.js';
import { runWorker } from './processes/run-process.js';

runWorker(REGISTERED_CONSUMERS, process.argv.slice(2));
