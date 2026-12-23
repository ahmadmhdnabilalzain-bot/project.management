/** `node dist/processes/dead-letters.js`: failed events, for an operator (see the runbook). */
import { registeredConsumers } from '../platform/events/registered-consumers.js';
import { runDeadLetters } from './dead-letters-process.js';

process.exitCode = await runDeadLetters(registeredConsumers, process.argv.slice(2));
