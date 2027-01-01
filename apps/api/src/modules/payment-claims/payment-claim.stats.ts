/**
 * W14, where the unpaid payment claims stand. The claims are those the register lists to the
 * caller's company, told without any amount (L-062).
 */
import {
  type ClaimStatusWidget,
  OVERSIGHT_WIDGET_ROWS,
  PAYMENT_CLAIM_LIST_MAX,
  type PaymentClaim,
} from '@pm/contracts';
import type { DecideOptions } from '@pm/policy';
import type { ScopedDatabase } from '../../platform/database/deferred-database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import { scopedWidget } from '../dashboards/scoped-widget.js';
import type { WidgetProvider, WidgetRequest } from '../dashboards/widget-provider.js';
import { claimPermitted } from './payment-claim.decisions.js';
import { describeClaims } from './payment-claim.describe.js';
import * as repository from './payment-claim.repository.js';

/** The latest first, then the soonest due; a claim with no due date last. */
const mostPressing = (a: PaymentClaim, b: PaymentClaim): number =>
  b.daysLate - a.daysLate || (a.dueOn ?? '9999-12-31').localeCompare(b.dueOn ?? '9999-12-31');

const rowOf = (projectId: string, claim: PaymentClaim): ClaimStatusWidget['items'][number] => ({
  claimId: claim.id,
  claimNo: claim.claimNo,
  contractReference: claim.contractReference,
  contractorName: claim.contractor.organisationName,
  contractorNameAr: claim.contractor.organisationNameAr,
  periodTo: claim.periodTo,
  stage: claim.stage,
  holderName: claim.holder?.organisationName ?? null,
  holderNameAr: claim.holder?.organisationNameAr ?? null,
  dueOn: claim.dueOn,
  daysLate: claim.daysLate,
  link: `/projects/${projectId}/payment-claims/${claim.id}`,
});

export function claimStatusWidget(
  database: ScopedDatabase,
  clock: Clock,
  policy: DecideOptions = {},
): WidgetProvider {
  // The register's own decision: a seat limited to a trade or a place does not get this list.
  const admits: WidgetProvider['admits'] = (principal, projectId) =>
    claimPermitted(principal, projectId, 'ipc:view', principal.orgId, policy);
  const read = async (tx: TenantTransaction, { projectId }: WidgetRequest) => {
    const claims = await repository.listClaims(tx, PAYMENT_CLAIM_LIST_MAX);
    const described = await describeClaims(tx, claims, clock.now());
    const unpaid = described.filter((claim) => claim.stage !== 'paid').sort(mostPressing);
    return {
      items: unpaid.slice(0, OVERSIGHT_WIDGET_ROWS).map((claim) => rowOf(projectId, claim)),
      hasMore: unpaid.length > OVERSIGHT_WIDGET_ROWS,
    } satisfies ClaimStatusWidget;
  };
  return scopedWidget('W14', database, read, { admits });
}
