import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';

/** `relay_id` is unique per process, never a fixed name, so one relay cannot mistake another's lease for its own. */
export function newRelayId(): string {
  return `${hostname()}-${String(process.pid)}-${randomUUID()}`;
}
