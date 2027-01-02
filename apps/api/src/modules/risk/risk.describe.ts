/** From stored rows to what the routes answer. Nothing here can hold a cost: none is read. */
import { type Risk, riskScore, type RiskCategory, type RiskStatus } from '@pm/contracts';
import type { Company, StoredRisk } from './risk.repository.js';

export function describeRisk(
  stored: StoredRisk,
  companies: ReadonlyMap<string, Company>,
  callerOrgId: string,
): Risk {
  const owner = companies.get(stored.ownerOrgId);
  if (owner === undefined) throw new Error(`Risk ${stored.id} names a company that is not there.`);
  return {
    id: stored.id,
    riskNo: stored.riskNo,
    owner,
    own: stored.ownerOrgId === callerOrgId,
    title: stored.title,
    category: stored.category as RiskCategory,
    probability: stored.probability,
    impact: stored.impact,
    score: riskScore(stored.probability, stored.impact),
    status: stored.status as RiskStatus,
    reviewOn: stored.reviewOn,
    closedOn: stored.closedOn,
    rowVersion: stored.rowVersion,
  };
}
