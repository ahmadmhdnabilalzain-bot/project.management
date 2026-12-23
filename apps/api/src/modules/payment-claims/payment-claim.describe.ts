/** How a claim and its steps are told to a company that holds it. No amount is read here. */
import type {
  PaymentClaim,
  PaymentClaimStage,
  PaymentClaimStep,
  PaymentClaimStepKind,
} from '@pm/contracts';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { HOLDER_OF } from './domain/claim-steps.js';
import { daysLate } from './domain/due-dates.js';
import * as repository from './payment-claim.repository.js';
import type { Company, ContractOfClaim, StoredClaim } from './payment-claim.repository.js';

const named = (company: Company) => ({
  organisationId: company.organisationId,
  organisationName: company.organisationName,
  organisationNameAr: company.organisationNameAr,
});

function holderOf(
  stage: PaymentClaimStage,
  contractor: Company,
  onContract: ContractOfClaim | undefined,
): PaymentClaim['holder'] {
  const role = HOLDER_OF[stage];
  if (role === null) return null;
  const company = {
    contractor,
    employer: onContract?.employer,
    engineer: onContract?.engineers[0],
  }[role];
  return company === undefined ? null : { ...named(company), role };
}

export async function describeClaims(
  tx: TenantTransaction,
  claims: readonly StoredClaim[],
  now: Date,
): Promise<PaymentClaim[]> {
  const contracts = await repository.contractsOf(tx, [
    ...new Set(claims.map((claim) => claim.contractId)),
  ]);
  const companies = await repository.companiesNamed(
    tx,
    claims.map((claim) => claim.ownerOrgId),
  );
  return claims.map((claim) => {
    const onContract = contracts.get(claim.contractId);
    const contractor = companies.get(claim.ownerOrgId);
    if (contractor === undefined) throw new Error(`Claim ${claim.id} has no contractor.`);
    const stage = claim.stage as PaymentClaimStage;
    return {
      id: claim.id,
      contractId: claim.contractId,
      contractReference: onContract?.reference ?? '',
      claimNo: claim.claimNo,
      contractor: named(contractor),
      periodFrom: claim.periodFrom,
      periodTo: claim.periodTo,
      stage,
      holder: holderOf(stage, contractor, onContract),
      dueOn: claim.dueOn,
      daysLate: daysLate(claim.dueOn, stage, now),
      paidOn: claim.paidOn,
      rowVersion: claim.rowVersion,
    };
  });
}

type Steps = Awaited<ReturnType<typeof repository.stepsOf>>;

export async function describeClaimWithSteps(
  tx: TenantTransaction,
  claim: StoredClaim,
  steps: Steps,
  now: Date,
  viewerOrgId: string,
): Promise<PaymentClaim & { steps: PaymentClaimStep[] }> {
  const [described] = await describeClaims(tx, [claim], now);
  if (described === undefined) throw new Error(`Claim ${claim.id} cannot be described.`);
  const companies = await repository.companiesNamed(
    tx,
    steps.map((step) => step.actorOrgId),
  );
  return {
    ...described,
    steps: steps.map(({ actorOrgId, at, kind, stageFrom, stageTo, ...step }) => {
      const company = companies.get(actorOrgId);
      if (company === undefined) throw new Error(`Step ${String(step.seq)} has no company.`);
      return {
        ...step,
        userName: actorOrgId === viewerOrgId ? step.userName : null,
        ...named(company),
        kind: kind as PaymentClaimStepKind,
        stageFrom: stageFrom as PaymentClaimStage | null,
        stageTo: stageTo as PaymentClaimStage,
        at: at.toISOString(),
      };
    }),
  };
}
