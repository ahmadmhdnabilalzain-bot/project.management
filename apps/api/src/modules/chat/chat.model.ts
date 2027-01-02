import type { Principal } from '@pm/policy';
import type { RequestScope } from '../../platform/database/scope-transaction.js';

/** The signed-in person on one project, acting for one company. */
export interface ChatViewer {
  readonly principal: Principal;
  readonly tenantId: string;
  readonly projectId: string;
  readonly userId: string;
  readonly participantId: string;
  /** What every transaction of this person is bound to. */
  readonly scope: RequestScope;
}
