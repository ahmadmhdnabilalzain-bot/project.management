import { registeredConsumers } from './platform/events/registered-consumers.js';
import { runWorker } from './processes/run-process.js';

runWorker(registeredConsumers, process.argv.slice(2));
