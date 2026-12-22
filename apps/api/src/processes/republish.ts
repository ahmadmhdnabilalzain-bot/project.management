/** `node dist/processes/republish.js`: the command of ADR-0013 Amendment 2 (see the runbook). */
import { registeredConsumers } from '../platform/events/registered-consumers.js';
import { runRepublish } from './republish-process.js';

process.exitCode = await runRepublish(registeredConsumers, process.argv.slice(2));
