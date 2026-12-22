import { registeredConsumers } from './platform/events/registered-consumers.js';
import { runRelay } from './processes/run-process.js';

runRelay(registeredConsumers);
