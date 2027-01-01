/** The tracker's content port for notifications: a claim is shown to whoever could open it now. */
import { decide, type Principal } from '@pm/policy';
import { inArray, eq } from 'drizzle-orm';
import type { ScopedDatabase } from '../../platform/database/deferred-database.js';
import { projects } from '../../platform/database/schema/projects.js';
import type { EventLogger } from '../../platform/events/observability/ports.js';
import type { DescribeRecords } from '../platform/notifications/ports.js';
import { seatReader } from '../platform/notifications/seat-reader.js';
import * as repository from './payment-claim.repository.js';
import { paymentClaim } from './persistence/schema.js';

export const mayView = (principal: Principal, projectId: string): boolean =>
  decide({
    principal,
    permission: 'ipc:view',
    resource: { tenantId: principal.tenantId, projectId, ownerOrgId: principal.orgId },
  }).effect === 'allow';

const LABEL = { en: 'Payment claim', ar: 'مطالبة دفع' } as const;

export function describePaymentClaims(
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
): DescribeRecords {
  const seatOf = seatReader(logger);

  return async ({ tenantId, userId, organisationId, locale }, refs) => {
    const shown = new Map<
      string,
      Awaited<ReturnType<DescribeRecords>> extends ReadonlyMap<string, infer V> ? V : never
    >();
    const asked = new Map<string, string[]>();
    for (const { id, projectId } of refs) {
      if (projectId) asked.set(projectId, [...(asked.get(projectId) ?? []), id]);
    }
    for (const [projectId, ids] of asked) {
      const seat = await database.withTenant(tenantId, (tx) =>
        seatOf(tx, { tenantId, userId, projectId }),
      );
      if (seat?.principal.orgId !== organisationId || !mayView(seat.principal, projectId)) continue;
      await database.withScope(seat.scope, async (tx) => {
        const claims = await tx.select().from(paymentClaim).where(inArray(paymentClaim.id, ids));
        if (claims.length === 0) return;
        const contracts = await repository.contractsOf(
          tx,
          claims.map((claim) => claim.contractId),
        );
        const [project] = await tx
          .select({ name: projects.name })
          .from(projects)
          .where(eq(projects.id, projectId));
        for (const claim of claims) {
          const reference = `${contracts.get(claim.contractId)?.reference ?? ''} / ${String(claim.claimNo)}`;
          shown.set(claim.id, {
            typeLabel: LABEL[locale],
            reference,
            projectName: project?.name ?? '',
            title: `${LABEL[locale]} ${String(claim.claimNo)}`,
            status: claim.stage,
            dueDate: claim.dueOn,
            deepLink: `/projects/${projectId}/payment-claims/${claim.id}`,
          });
        }
      });
    }
    return shown;
  };
}
