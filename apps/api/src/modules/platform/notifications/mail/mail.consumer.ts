import { notificationMailRequestedV1 } from '@pm/contracts';
import {
  DeliveryDeferred,
  EffectFailure,
} from '../../../../platform/events/consumers/effect-failure.js';
import { createTableJobStore } from '../../../../platform/events/consumers/leased-job-store.js';
import {
  defineOutsideEffectConsumer,
  type OutsideEffectConsumerDefinition,
} from '../../../../platform/events/consumers/outside-effect.js';
import { MAX_DELIVERY_ATTEMPTS } from '../../../../platform/events/consumers/retry-policy.js';
import type { NotificationClass, NotificationLocale } from '../domain/notification-class.js';
import { activeUserLocales } from '../persistence/planner.repository.js';
import type { RecordDescribers } from '../ports.js';
import {
  type Delivery,
  deliveryById,
  type MailSuppression,
  recordDelivery,
  signInSubject,
} from './mail-delivery.repository.js';
import { notificationDeliveries } from './mail-delivery.schema.js';
import { linkOf, notificationMail } from './mail-message.js';
import { mailWanted } from './mail-planning.js';
import type { DeferredNotificationMail, NotificationMailSettings } from './mail-settings.js';

export const NOTIFICATION_MAIL_CONSUMER = 'notifications.mail';
const TIMEOUT_MS = 60_000;
const LEASE_MS = 90_000;

/** News older than this is no longer worth a mail: it is in the application. */
export const MAX_MAIL_AGE_MS = 24 * 3_600_000;

/** How long a mail waits before it asks again whether mail is switched on. */
const MAIL_OFF_RETRY_MS = 15 * 60_000;

export interface MailConsumerDependencies {
  readonly mail: Pick<DeferredNotificationMail, 'current'>;
  readonly describers: RecordDescribers;
  readonly now?: () => Date;
}

interface Outgoing {
  readonly delivery: Delivery;
  readonly locale: NotificationLocale;
  readonly subject: string;
  readonly mail: NotificationMailSettings;
}

type Input = { readonly stop: MailSuppression } | { readonly outgoing: Outgoing };

type Result = { readonly sent: true } | { readonly sent: false; readonly reason: MailSuppression };

const suppressed = (reason: MailSuppression): Result => ({ sent: false, reason });

/** Sends one notification by mail, after asking again whether its person may see the record. */
async function send(
  deps: MailConsumerDependencies,
  { delivery, locale, subject, mail }: Outgoing,
  effectId: string,
  signal: AbortSignal,
): Promise<Result> {
  const describe = deps.describers.get(delivery.recordType);
  const viewer = {
    userId: delivery.recipientUserId,
    organisationId: delivery.ownerOrgId,
    tenantId: delivery.tenantId,
    locale,
  };
  const record = {
    type: delivery.recordType,
    id: delivery.recordId,
    projectId: delivery.projectId,
  };
  const facts = (await describe?.(viewer, [record]))?.get(delivery.recordId);
  if (!facts) return suppressed('not_visible');
  const link = linkOf(mail.appUrl, facts.deepLink);
  if (link === null) return suppressed('bad_link');
  const to = await mail.directory.addressOf(subject, signal);
  if (to === null) return suppressed('no_address');
  const outcome = await mail.transport.send(
    {
      to,
      ...notificationMail({ locale, class: delivery.class as NotificationClass, facts, link }),
      messageId: effectId.replaceAll(':', '.'),
      attachments: [],
    },
    signal,
  );
  if (outcome === 'accepted') return { sent: true };
  // A second copy is better than none (D7), so a cut connection is tried again.
  const retryable = outcome === 'unavailable' || outcome === 'unknown';
  throw new EffectFailure(`MAIL_${outcome.toUpperCase()}`, { retryable });
}

export function notificationMailConsumer(
  deps: MailConsumerDependencies,
): OutsideEffectConsumerDefinition {
  const now = deps.now ?? (() => new Date());
  return defineOutsideEffectConsumer<Input, Result>({
    name: NOTIFICATION_MAIL_CONSUMER,
    module: 'notifications',
    subscribes: [notificationMailRequestedV1.type],
    projectBound: [],
    ordering: 'none',
    maxAttempts: MAX_DELIVERY_ATTEMPTS,
    runAs: { systemCapability: NOTIFICATION_MAIL_CONSUMER },
    concurrency: 2,
    jobs: createTableJobStore(notificationDeliveries),
    timeoutMs: TIMEOUT_MS,
    leaseMs: LEASE_MS,
    jobId: (event) => notificationMailRequestedV1.payload.parse(event.payload).delivery_id,
    prepare: async ({ tx, jobId }) => {
      const delivery = await deliveryById(tx, jobId);
      if (delivery === null) return { stop: 'no_address' };
      if (now().getTime() - delivery.createdAt.getTime() > MAX_MAIL_AGE_MS) {
        return { stop: 'too_old' };
      }
      // Off or half set: the mail waits until the settings are back or the news is too old.
      const mail = deps.mail.current();
      if (mail === null) throw new DeliveryDeferred(MAIL_OFF_RETRY_MS, 'MAIL_NOT_CONFIGURED');
      const notificationClass = delivery.class as NotificationClass;
      if (!(await mailWanted(tx, notificationClass, delivery.recipientUserId))) {
        return { stop: 'muted' };
      }
      const locales = await activeUserLocales(tx, [delivery.recipientUserId]);
      const locale = locales.get(delivery.recipientUserId);
      const subject = await signInSubject(tx, delivery.recipientUserId, mail.issuer);
      if (locale === undefined || subject === null) return { stop: 'no_address' };
      return { outgoing: { delivery, locale, subject, mail } };
    },
    effect: ({ input, effectId, signal }) =>
      'stop' in input
        ? Promise.resolve(suppressed(input.stop))
        : send(deps, input.outgoing, effectId, signal),
    record: ({ tx, jobId, result }) => recordDelivery(tx, jobId, result),
  });
}
