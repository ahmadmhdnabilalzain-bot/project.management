import { Global, Module } from '@nestjs/common';
import { type ModuleSwitches, WORKFLOW_ENGINE_RECORD_TYPES } from '@pm/contracts';
import { PinoLogger } from 'nestjs-pino';
import type { DeferredDatabase, ScopedDatabase } from '../platform/database/deferred-database.js';
import { Database } from '../platform/database/database.js';
import type { ConsumerDefinition } from '../platform/events/consumers/define-consumer.js';
import type { EventLogger } from '../platform/events/observability/ports.js';
import { MODULE_SWITCHES } from '../platform/modules/module-switches.token.js';
import { authorityRemovedFromGateNotification } from './authority-approvals/register/authority.notifications.js';
import { describeAuthorityRequirements } from './authority-approvals/register/authority.describe.js';
import { describeBlockers } from './blockers/blocker.describe.js';
import {
  blockerChangeNotifications,
  blockerRaisedNotification,
} from './blockers/blocker.notifications.js';
import {
  companyAdministratorInvitedNotification,
  projectSeatRemovedByHostNotification,
  companyInvitationRenewedNotification,
  describeCompanies,
} from './tenancy/tenancy.notifications.js';
import {
  describeSecondFactorResets,
  SECOND_FACTOR_RESET_RECORD,
  secondFactorRemovedNotification,
} from './tenancy/second-factor/second-factor-reset.notifications.js';
import { describeRfis } from './document-control/rfis/rfi.describe.js';
import { rfiNotifications } from './document-control/rfis/rfi.notifications.js';
import { rfiWork } from './document-control/rfis/rfi.work.js';
import { describeChats } from './chat/chat.describe.js';
import { chatNotifications } from './chat/chat.notifications.js';
import { describePaymentClaims } from './payment-claims/payment-claim.describe-record.js';
import { paymentClaimNotifications } from './payment-claims/payment-claim.notifications.js';
import { returnedSubmittals } from './document-control/submittals/returned-work.js';
import { describeSubmittals } from './document-control/submittals/submittal.describe.js';
import { SubmittalReviewRepository } from './document-control/submittals/submittal-review.repository.js';
import { submittalSignatureReading } from './document-control/submittals/submittal-signature.reading.js';
import { SubmittalRepository } from './document-control/submittals/submittal.repository.js';
import { engineRecordSigning } from './signatures/services/engine-record-signing.js';
import {
  signatureRevokedNotification,
  type SignatureReadings,
} from './signatures/signature-revocation.notifications.js';
import { variationSigningSource } from './variations/variation.signing.js';
import { VariationPriceStore } from './variations/variation-price.store.js';
import { describeInspections } from './quality/inspections/inspection.describe.js';
import { describeNcrs } from './quality/ncr/ncr.describe.js';
import { describeDeviations } from './variations/deviation/deviation.describe.js';
import { describeVariations } from './variations/variation.describe.js';
import { describeMeetings, describeMeetingSeries } from './site/meetings/meeting.describe.js';
import { meetingNotifications } from './site/meetings/meeting.notifications.js';
import { createNotificationTypeRegistry } from './platform/notifications/domain/notification-type.js';
import { describeProgressAlerts } from './progress/alerts/alert.describe-record.js';
import { progressAlertNotifications } from './progress/alerts/alert.notifications.js';
import { createRecordDescribers } from './platform/notifications/domain/record-describers.js';
import { notificationPlanner } from './platform/notifications/planner/notification-planner.js';
import {
  NOTIFICATION_SOURCES,
  type NotificationSources,
} from './platform/notifications/registration.js';
import {
  workflowRecordClosed,
  workflowRecordWithdrawn,
  workflowRecordReturned,
} from './platform/notifications/types/workflow-record-answered.js';
import { workflowStepAssigned } from './platform/notifications/types/workflow-step-assigned.js';

/** Who reads the signatures of each record type that is signed, as the type's module registers it. */
export function signatureReadings(): SignatureReadings {
  const variation = engineRecordSigning(variationSigningSource(new VariationPriceStore()));
  if (variation.reading === undefined) throw new Error('An engine record says who reads it.');
  return new Map([
    [
      'submittal',
      submittalSignatureReading(new SubmittalRepository(), new SubmittalReviewRepository()),
    ],
    ['variation', variation.reading],
  ]);
}

/**
 * Wiring, like `registry.ts`: the one place that names every module's notification types and
 * content ports. A module adds its record type and its port here. A type named here without a port
 * stops start-up, and so does a switched-on record type of the approval engine: its events name it,
 * and without a port nobody would be told (RULINGS §16). What a switched-off module contributes is
 * skipped by the planner and the feed.
 */
export function notificationSources(
  switches: ModuleSwitches,
  database: ScopedDatabase,
  logger: Pick<EventLogger, 'warn'>,
  engineRecordTypes: readonly string[] = WORKFLOW_ENGINE_RECORD_TYPES,
): NotificationSources {
  const onEngine = engineRecordTypes.filter((type) => switches.isRecordTypeEnabled(type));
  return {
    switches,
    workSources: [returnedSubmittals, rfiWork],
    types: createNotificationTypeRegistry([
      workflowStepAssigned,
      workflowRecordReturned,
      workflowRecordClosed,
      workflowRecordWithdrawn,
      authorityRemovedFromGateNotification(logger),
      blockerRaisedNotification(logger),
      ...blockerChangeNotifications(logger),
      ...meetingNotifications(database, logger),
      companyAdministratorInvitedNotification,
      projectSeatRemovedByHostNotification,
      companyInvitationRenewedNotification,
      secondFactorRemovedNotification,
      signatureRevokedNotification(database, logger, signatureReadings()),
      ...rfiNotifications(database),
      ...paymentClaimNotifications(database, logger),
      ...chatNotifications(database),
      ...progressAlertNotifications(database, logger),
    ]),
    describers: createRecordDescribers(
      [
        ...new Set([
          'blocker',
          'chat_conversation',
          'meeting',
          'meeting_series',
          'organisation',
          'payment_claim',
          'progress_alert',
          'rfi',
          ...onEngine,
        ]),
      ],
      [
        ['authority_requirement', describeAuthorityRequirements(database, logger)],
        ['blocker', describeBlockers(database, logger)],
        ['organisation', describeCompanies(database)],
        [SECOND_FACTOR_RESET_RECORD, describeSecondFactorResets(database)],
        ['submittal', describeSubmittals(database, logger)],
        ['wir', describeInspections(database, logger)],
        ['ncr', describeNcrs(database, logger)],
        ['deviation', describeDeviations(database, logger)],
        ['variation', describeVariations(database, logger)],
        ['payment_claim', describePaymentClaims(database, logger)],
        ['progress_alert', describeProgressAlerts(database, logger)],
        ['meeting', describeMeetings(database, logger)],
        ['meeting_series', describeMeetingSeries(database, logger)],
        ['rfi', describeRfis(database, logger)],
        ['chat_conversation', describeChats(database, logger)],
      ],
    ),
  };
}

export function notificationConsumers(
  logger: EventLogger,
  switches: ModuleSwitches,
  database: DeferredDatabase,
): readonly ConsumerDefinition[] {
  const planner = notificationPlanner({
    ...notificationSources(switches, database, logger),
    logger,
  });
  return [{ ...planner, lateBound: database } as ConsumerDefinition];
}

/** Gives the API's feed the same sources the worker's planner has. */
@Global()
@Module({
  providers: [
    {
      provide: NOTIFICATION_SOURCES,
      inject: [MODULE_SWITCHES, Database, PinoLogger],
      useFactory: (
        switches: ModuleSwitches,
        database: Database,
        logger: PinoLogger,
      ): NotificationSources => {
        logger.setContext(NotificationSourcesModule.name);
        return notificationSources(switches, database, logger);
      },
    },
  ],
  exports: [NOTIFICATION_SOURCES],
})
export class NotificationSourcesModule {}
