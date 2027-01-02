/** "Assign now": the chair's action line joins the draft and its action is live at once. */
import { randomUUID } from 'node:crypto';
import {
  type AssignActionNowRequest,
  MAX_MINUTE_ITEMS,
  minuteItemInputSchema,
} from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { MinutesIncompleteError } from '../site.errors.js';
import { siteDate } from '../weather/weather-days.js';
import type { MeetingRow, SeriesRow } from '../meetings/meeting.repository.js';
import { itemAudience } from './domain/audience.js';
import { checkForIssue } from './domain/issue-rules.js';
import { issueFacts } from './issue-facts.js';
import { type AskedItem, LiveActions } from './live-actions.js';
import type { MinutesDependencies } from './minutes.service.js';

export async function assignNow(
  deps: MinutesDependencies,
  tx: TenantTransaction,
  principal: Principal,
  { meeting, series }: { meeting: MeetingRow; series: SeriesRow },
  line: AssignActionNowRequest,
): Promise<void> {
  const draft = await deps.minutes.draft(tx, meeting.id, { lock: true });
  if (draft === undefined) throw new Error('Assign now needs the draft it has just started.');
  if (draft.items.length >= MAX_MINUTE_ITEMS) {
    throw new MinutesIncompleteError(`The minutes hold at most ${MAX_MINUTE_ITEMS} items.`);
  }
  const item = minuteItemInputSchema.parse({ ...line, itemKey: randomUUID(), kind: 'action' });
  const { timeZone } = await deps.settings.find(tx, meeting.projectId);
  const { facts } = await issueFacts(
    deps,
    tx,
    principal,
    meeting,
    siteDate(meeting.heldAt ?? deps.now(), timeZone),
  );
  const [checked] = checkForIssue([item], facts);
  const asked = checked as AskedItem;

  const live = new LiveActions(deps);
  const writing = { principal, meeting, series };
  const [ref] = await live.numbers(tx, writing, 1);
  if (ref === undefined) throw new Error('An action has no number.');
  const id = await live.insert(tx, writing, asked, ref);
  // The two companies that act on it; the readers of the minutes get it when they are issued.
  const parties = itemAudience(
    {
      visibility: 'restricted',
      tagged: [],
      action: { assignee: asked.action.assignee, checker: asked.action.checker },
    },
    { issuer: principal.orgId, invited: [], readers: [] },
  );
  const actor = { userId: principal.userId };
  const record = { recordType: 'meeting_action' as const, recordId: id };
  // The originator first: until it exists the company cannot read what it just wrote.
  await deps.grants.grant(tx, actor, {
    ...record,
    orgId: principal.orgId,
    grantRole: 'originator',
  });
  for (const [orgId, grantRole] of parties) {
    await deps.grants.grant(tx, actor, { ...record, orgId, grantRole });
  }
  await deps.minutes.saveDraft(tx, draft.id, [...draft.items, item], principal.userId);
  await deps.audit.record(tx, {
    actorType: 'user',
    actorId: principal.userId,
    action: 'minutes.action_assigned',
    recordType: 'meeting',
    recordId: meeting.id,
    after: { actionId: id, item },
  });
}
