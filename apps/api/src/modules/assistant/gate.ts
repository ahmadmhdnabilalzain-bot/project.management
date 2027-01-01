/**
 * Whether the assistant may run (design §7.1, gates 2 to 5). Pure: the permission is checked by
 * the route before it, the rate limit and the budget by the turn after it.
 */
import { ASSISTANT_STATEMENT_VERSION } from '@pm/contracts';

/** What kind of client this installation serves. AI is off for government clients. */
export type ClientSector = 'commercial' | 'government';

export type GateResult = 'ok' | 'government_locked' | 'not_enabled' | 'statement_pending';

export interface GateInput {
  readonly sector: ClientSector;
  readonly tenant:
    | { readonly enabled: boolean; readonly statementVersion: string | null }
    | undefined;
  /** No row means nobody switched the project off. */
  readonly project: { readonly enabled: boolean } | undefined;
}

export function evaluateGate({ sector, tenant, project }: GateInput): GateResult {
  if (sector !== 'commercial') return 'government_locked';
  if (tenant?.enabled !== true || project?.enabled === false) return 'not_enabled';
  return tenant.statementVersion === ASSISTANT_STATEMENT_VERSION ? 'ok' : 'statement_pending';
}
