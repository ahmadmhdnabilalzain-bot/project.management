/** What every write after the report does first, and what every free text of it passes. */
import { containsPersonalIdentifier } from '@pm/contracts';
import type { Permission } from '@pm/policy';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import type { Caller } from '../hse.commands.js';
import { assertHandles } from './incident.access.js';
import { identifierInText, stageNotAllowed } from './incident.errors.js';
import type { IncidentReads } from './incident.read.js';
import type { IncidentRepository, FoundIncident } from './incident.repository.js';

export interface HandledDependencies {
  readonly reads: IncidentReads;
  readonly incidents: Pick<IncidentRepository, 'lock'>;
}

/** The incident, locked, for a caller who may work on it. A closed or void one takes nothing. */
export async function handled(
  tx: TenantTransaction,
  deps: HandledDependencies,
  caller: Caller,
  incidentId: string,
  permission: Permission,
): Promise<FoundIncident> {
  await deps.incidents.lock(tx, incidentId);
  const incident = await deps.reads.visible(tx, caller, incidentId);
  assertHandles(caller.principal, incident, permission);
  if (incident.status === 'closed' || incident.status === 'void') {
    throw stageNotAllowed('The incident is closed.');
  }
  return incident;
}

export function guardTexts(
  moneyGuard: Pick<MoneyGuard, 'checkAll'>,
  texts: Record<string, string | undefined>,
): void {
  for (const [field, text] of Object.entries(texts)) {
    if (text !== undefined && containsPersonalIdentifier(text)) throw identifierInText(field);
  }
  moneyGuard.checkAll(texts);
}
