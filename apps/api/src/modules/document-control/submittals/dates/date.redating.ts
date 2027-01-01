/**
 * Who may move the date of a review, and what is kept when it moves (design §3.2): the design lead or the
 * supervising engineer of the consultant's company whose step is open. The engine moves the step; this keeps the history.
 */
import { submittalDateChangedV1 } from '@pm/contracts';
import { dubaiDateOf } from '../../../../platform/calendar/civil-date.js';
import type { Outbox } from '../../../../platform/events/outbox.js';
import type { StepRedating } from '../../../platform/workflow/index.js';
import type { SubmittalDays } from '../submittal-days.js';
import { notAllowed, notFound } from '../submittal.errors.js';
import { submittalAccess } from '../submittal.access.js';
import type { SubmittalRepository } from '../submittal.repository.js';
import { assertDayAllowed } from './date-rules.js';
import type { SubmittalDateRepository } from './date.repository.js';
import { REVIEWER_STEP_KEY } from './reviewer-company.js';

/** The consultant's design lead, and the engineer who supervises: each for their own company's step. */
const REDATING_ROLES: ReadonlySet<string> = new Set([
  'lead_consultant_design_manager',
  'resident_engineer',
]);

export function submittalRedating(dependencies: {
  readonly submittals: Pick<SubmittalRepository, 'find'>;
  readonly dates: SubmittalDateRepository;
  readonly days: SubmittalDays;
  readonly outbox: Pick<Outbox, 'emit'>;
}): StepRedating {
  const { submittals, dates, days, outbox } = dependencies;
  return {
    async assertMayRedate(tx, record, step, principal) {
      if (step.key !== REVIEWER_STEP_KEY || step.organisationId !== principal.orgId) {
        throw notAllowed();
      }
      const found = await submittals.find(tx, step.projectId, record.id);
      if (found === null) throw notFound();
      // The reach of those roles alone: another seat of theirs lends them nothing.
      const seats = principal.assignments.filter((seat) => REDATING_ROLES.has(seat.roleId));
      const access = submittalAccess({ ...principal, assignments: seats }, step.projectId);
      if (!access.mayDecide(found, 'submittal:review')) throw notAllowed();
      return 'submittal:review';
    },

    async recordRedate(tx, { record, actor, dueOn, reason }) {
      assertDayAllowed('dueOn', dueOn, { calendar: await days.calendar(tx), now: days.now() });
      const sent = await dates.latestSent(tx, record.id);
      if (sent === null) throw notFound();
      const events = await dates.eventsOf(tx, [sent.id]);
      const eventId = await dates.add(tx, {
        tenantId: sent.tenantId,
        projectId: sent.projectId,
        revisionId: sent.id,
        seq: Math.max(0, ...events.map((event) => event.seq)) + 1,
        kind: 'review_due_set',
        dateBefore: sent.reviewCurrent ?? dubaiDateOf(days.now()),
        dateAfter: dueOn,
        reason,
        byUserId: actor.userId,
        byOrgId: actor.organisationId,
        ownerOrgId: sent.ownerOrgId,
        at: days.now(),
      });
      await outbox.emit(tx, submittalDateChangedV1, {
        aggregateId: eventId,
        aggregateVersion: 1,
        projectId: sent.projectId,
        actor: { type: 'user', id: actor.userId },
        payload: {
          submittal_id: record.id,
          kind: 'review_due_set',
          date_after: dueOn,
          acting_org_id: actor.organisationId,
        },
      });
    },
  };
}
