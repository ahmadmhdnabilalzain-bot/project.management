import type { Principal } from '@pm/policy';

/** Who is asking: a signed-in participant of the project the route names. */
export interface ContractCaller {
  readonly principal: Principal;
  readonly projectId: string;
  readonly participantId: string;
}
