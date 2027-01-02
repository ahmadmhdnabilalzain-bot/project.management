/**
 * A person is told that their second factor was reset (P-MFA). Somebody else asked for it, so they
 * must not learn of it only when a sign-in asks them to set a new one up.
 */
import { secondFactorRemovedV1 } from '@pm/contracts';
import { and, eq, inArray } from 'drizzle-orm';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import { defineNotificationType } from '../../platform/notifications/domain/notification-type.js';
import type { DescribeRecords, RecordPresentation } from '../../platform/notifications/ports.js';
import { SecondFactorResetRepository } from './second-factor-reset.repository.js';
import { secondFactorResets } from './second-factor-reset.schema.js';

export const SECOND_FACTOR_RESET_RECORD = 'second_factor_reset';
/** A mail shows the label and the reference only (ADR-0015 D6), so together they say what happened. */
const WORDS = {
  en: { typeLabel: 'Your account', reference: 'second factor reset', title: 'Second factor' },
  ar: { typeLabel: 'حسابك', reference: 'إعادة ضبط العامل الثاني', title: 'العامل الثاني' },
} as const;

const repository = new SecondFactorResetRepository();

export const secondFactorRemovedNotification = defineNotificationType({
  typeKey: 'tenancy.second_factor_removed',
  // The class whose channels nobody can switch off: not the person, and nobody signed in as them.
  class: 'safety_critical',
  urgency: 'urgent',
  eventName: secondFactorRemovedV1.type,
  params: {},
  messages: {
    en: {
      title:
        'An administrator started a reset of your second factor. If you did not ask for this, tell your administrator now',
    },
    ar: {
      title: 'بدأ أحد المديرين إعادة ضبط العامل الثاني لحسابك. إن لم تطلب ذلك فأبلغ مدير جهتك الآن',
    },
  },
  reason: 'subject',
  recipients: async ({ tx, event }) => {
    const { reset_id: resetId } = secondFactorRemovedV1.payload.parse(event.payload);
    const subject = await repository.subjectOf(tx, resetId);
    return subject === undefined ? [] : [subject];
  },
  content: (event) => ({
    record: {
      type: SECOND_FACTOR_RESET_RECORD,
      id: secondFactorRemovedV1.payload.parse(event.payload).reset_id,
    },
    params: {},
  }),
});

/** A reset is shown to the person it was about, and to nobody else. */
export function describeSecondFactorResets(database: ScopedDatabase): DescribeRecords {
  return ({ tenantId, userId, locale }, refs) =>
    database.withTenant(tenantId, async (tx) => {
      const own = await tx
        .select({ id: secondFactorResets.id })
        .from(secondFactorResets)
        .where(
          and(
            eq(secondFactorResets.userId, userId),
            inArray(
              secondFactorResets.id,
              refs.map((ref) => ref.id),
            ),
          ),
        );
      const { typeLabel, reference, title } = WORDS[locale];
      return new Map<string, RecordPresentation>(
        own.map(({ id }) => [
          id,
          {
            typeLabel,
            reference,
            projectName: '',
            title,
            status: 'active',
            dueDate: null,
            deepLink: '/',
          },
        ]),
      );
    });
}
