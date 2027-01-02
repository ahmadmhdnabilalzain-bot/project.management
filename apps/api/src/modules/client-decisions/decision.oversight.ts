/** Who oversees a decision on the project as it stands now (design §2.9). */
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Decision } from './decision.model.js';
import { type DecisionOversight, OVERSIGHT_PARTY_TYPES } from './decision.readers.js';
import type { DecisionRepository } from './decision.repository.js';

export async function oversightOf(
  tx: TenantTransaction,
  repository: DecisionRepository,
  projectId: string,
  { affectedOrgId }: Pick<Decision, 'affectedOrgId'>,
): Promise<DecisionOversight> {
  const overseers = await repository.companiesOfType(tx, projectId, OVERSIGHT_PARTY_TYPES);
  const employers: string[] = [];
  const mains = await repository.companiesOfType(tx, projectId, ['main_contractor']);
  // In turn: a transaction has one connection.
  for (const main of mains) {
    const appointed = await repository.appointedSubcontractors(tx, projectId, main);
    if (appointed.has(affectedOrgId)) employers.push(main);
  }
  const withoutLogin = await repository.companiesWithoutLogin(tx, projectId);
  return { overseers, employers, withoutLogin };
}
