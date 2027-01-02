/**
 * The administrators of the installation are told when a check of the AI hints switched itself
 * off (design ai-review-hints 9.3). The notice names no company, person or verdict.
 */
import { aiHintCheckSuppressedV1 } from '@pm/contracts';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import {
  memberships,
  organisationMemberRoles,
  users,
} from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { defineNotificationType } from '../../platform/notifications/domain/notification-type.js';
import type { DescribeRecords, RecordPresentation } from '../../platform/notifications/ports.js';

export const HINT_CHECK_RECORD_TYPE = 'ai_hint_check';

const TITLES = {
  en: { type: 'AI hints', title: 'A check of the AI hints is switched off' },
  ar: { type: 'تلميحات الذكاء الاصطناعي', title: 'أُوقف أحد فحوص التلميحات' },
} as const;

/** The signed-in host administrators, or whether one person is among them. */
const administrators = (tx: TenantTransaction, userId?: string) =>
  tx
    .select({ userId: users.id, organisationId: memberships.organisationId })
    .from(memberships)
    .innerJoin(users, and(eq(users.id, memberships.userId), isNull(users.deletedAt)))
    .innerJoin(organisationMemberRoles, eq(organisationMemberRoles.membershipId, memberships.id))
    .where(
      and(
        eq(memberships.status, 'active'),
        isNull(memberships.deletedAt),
        eq(organisationMemberRoles.roleKey, 'tenant_admin'),
        isNotNull(users.identityId),
        userId === undefined ? undefined : eq(users.id, userId),
      ),
    );

export const hintCheckSuppressedNotification = defineNotificationType({
  typeKey: 'hints.check_suppressed',
  class: 'outcome',
  urgency: 'normal',
  eventName: aiHintCheckSuppressedV1.type,
  params: {},
  messages: {
    en: { title: 'A check of the AI hints switched itself off' },
    ar: { title: 'أوقف أحد فحوص تلميحات الذكاء الاصطناعي نفسه' },
  },
  reason: 'company_administrator',
  recipients: ({ tx }) => administrators(tx),
  content: (event) => ({
    record: { type: HINT_CHECK_RECORD_TYPE, id: event.envelope.tenantId },
    params: {},
  }),
});

/** Shown to a host administrator only. */
export function describeHintChecks(database: ScopedDatabase): DescribeRecords {
  return async ({ tenantId, userId, organisationId, locale }, refs) =>
    database.withTenant(tenantId, async (tx) => {
      const shown = new Map<string, RecordPresentation>();
      if (!refs.some((ref) => ref.id === tenantId)) return shown;
      const held = await administrators(tx, userId);
      if (!held.some((seat) => seat.organisationId === organisationId)) return shown;
      shown.set(tenantId, {
        typeLabel: TITLES[locale].type,
        // A check has no number: the title stands for it, as a company's name does.
        reference: TITLES[locale].title,
        projectName: '',
        title: TITLES[locale].title,
        status: 'suppressed',
        dueDate: null,
        deepLink: '/ai-hints',
      });
      return shown;
    });
}
