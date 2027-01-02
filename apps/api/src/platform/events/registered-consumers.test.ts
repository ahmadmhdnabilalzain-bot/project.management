import {
  authorityRequirementRemovedFromGateV1,
  blockerRaisedV1,
  blockerStatusChangedV1,
  companyAdministratorInvitedV1,
  projectSeatRemovedByHostV1,
  secondFactorRemovedV1,
  companyInvitationRenewedV1,
  participantActivatedV1,
  workflowClosedV1,
  workflowReturnedV1,
  workflowStepOpenedV1,
  meetingChangedV1,
  rfiChangedV1,
  chatMessagePostedV1,
  paymentClaimReminderDueV1,
  clientDecisionReminderDueV1,
  progressAlertRunRecordedV1,
  paymentClaimSteppedV1,
  meetingSeriesEndedV1,
  meetingSeriesInvitedV1,
} from '@pm/contracts';
import { describe, expect, it, vi } from 'vitest';
import { switchesWithOff } from '../../../test/support/module-switches.js';
import { deferredDocumentJobs } from '../documents/jobs/deferred-document-jobs.js';
import { deferredDatabase } from '../database/deferred-database.js';
import { assertPoolFits } from './consumers/pool-fit.js';
import { registeredConsumers } from './registered-consumers.js';

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

describe('registeredConsumers', () => {
  it('runs the notification planner, for the events of the notification types', () => {
    const planner = registeredConsumers(
      logger,
      switchesWithOff(),
      deferredDatabase(),
      deferredDocumentJobs(),
    ).find(({ name }) => name === 'notifications.planner');

    expect(planner?.subscribes).toEqual([
      workflowStepOpenedV1.type,
      workflowReturnedV1.type,
      workflowClosedV1.type,
      authorityRequirementRemovedFromGateV1.type,
      blockerRaisedV1.type,
      blockerStatusChangedV1.type,
      meetingSeriesInvitedV1.type,
      meetingSeriesEndedV1.type,
      meetingChangedV1.type,
      companyAdministratorInvitedV1.type,
      projectSeatRemovedByHostV1.type,
      companyInvitationRenewedV1.type,
      secondFactorRemovedV1.type,
      rfiChangedV1.type,
      paymentClaimSteppedV1.type,
      paymentClaimReminderDueV1.type,
      clientDecisionReminderDueV1.type,
      chatMessagePostedV1.type,
      progressAlertRunRecordedV1.type,
    ]);
  });

  it('makes canonical copies, unless document control is off', () => {
    const names = (...off: Parameters<typeof switchesWithOff>) =>
      registeredConsumers(
        logger,
        switchesWithOff(...off),
        deferredDatabase(),
        deferredDocumentJobs(),
      ).map(({ name }) => name);

    expect(names()).toContain('documents.canonical-copy');
    expect(names('quality', 'client-decisions', 'tendering', 'document-control')).not.toContain(
      'documents.canonical-copy',
    );
  });

  it('issues drawings to a company that joins, unless document control is off', () => {
    const issuer = (...off: Parameters<typeof switchesWithOff>) =>
      registeredConsumers(
        logger,
        switchesWithOff(...off),
        deferredDatabase(),
        deferredDocumentJobs(),
      ).find(({ name }) => name === 'document-control.issue-on-activation');

    expect(issuer()?.subscribes).toEqual([participantActivatedV1.type]);
    expect(issuer('quality', 'client-decisions', 'tendering', 'document-control')).toBeUndefined();
  });

  it('shares submittals with a company that joins, unless document control is off', () => {
    const sharer = (...off: Parameters<typeof switchesWithOff>) =>
      registeredConsumers(
        logger,
        switchesWithOff(...off),
        deferredDatabase(),
        deferredDocumentJobs(),
      ).find(({ name }) => name === 'document-control.share-submittals-on-activation');

    expect(sharer()?.subscribes).toEqual([participantActivatedV1.type]);
    expect(sharer('quality', 'client-decisions', 'tendering', 'document-control')).toBeUndefined();
  });

  it('shares requests with a company that joins, unless document control is off', () => {
    const sharer = (...off: Parameters<typeof switchesWithOff>) =>
      registeredConsumers(
        logger,
        switchesWithOff(...off),
        deferredDatabase(),
        deferredDocumentJobs(),
      ).find(({ name }) => name === 'document-control.share-rfis-on-activation');

    expect(sharer()?.subscribes).toEqual([participantActivatedV1.type]);
    expect(sharer('quality', 'client-decisions', 'tendering', 'document-control')).toBeUndefined();
  });

  it('shares decisions with a company that joins, unless the module is off', () => {
    const sharer = (...off: Parameters<typeof switchesWithOff>) =>
      registeredConsumers(
        logger,
        switchesWithOff(...off),
        deferredDatabase(),
        deferredDocumentJobs(),
      ).find(({ name }) => name === 'client-decisions.share-decisions-on-activation');

    expect(sharer()?.subscribes).toEqual([participantActivatedV1.type]);
    expect(sharer('client-decisions')).toBeUndefined();
  });

  it('shares submitted forms with a company that joins, unless the forms are off', () => {
    const sharer = (...off: Parameters<typeof switchesWithOff>) =>
      registeredConsumers(
        logger,
        switchesWithOff(...off),
        deferredDatabase(),
        deferredDocumentJobs(),
      ).find(({ name }) => name === 'forms.share-on-activation');

    expect(sharer()?.subscribes).toEqual([participantActivatedV1.type]);
    expect(sharer('quality', 'forms')).toBeUndefined();
  });

  it('fits the smallest pool a deployment uses', () => {
    expect(() => {
      assertPoolFits(
        registeredConsumers(logger, switchesWithOff(), deferredDatabase(), deferredDocumentJobs()),
        5,
      );
    }).not.toThrow();
  });
});
