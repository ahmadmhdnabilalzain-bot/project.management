/**
 * W12, the NOC and permit tracker: what the register still waits for, the worst first. The items
 * and their states are those the register answers the caller with; nothing is judged here.
 */
import {
  type AuthorityRequirement,
  type AuthorityRequirementState,
  type NocWidget,
  OVERSIGHT_WIDGET_ROWS,
} from '@pm/contracts';
import type { ScopedDatabase } from '../../../platform/database/deferred-database.js';
import type { Clock } from '../../../platform/events/clock.js';
import { scopedWidget } from '../../dashboards/scoped-widget.js';
import type { WidgetProvider } from '../../dashboards/widget-provider.js';
import { AuthorityRegisterReads } from './authority-register.read.js';
import { AuthorityRegisterRepository } from './authority-register.repository.js';

/** What still needs somebody, in the order it needs them. A state not named needs nobody. */
const WAITING: readonly NocWidget['items'][number]['state'][] = [
  'failed',
  'expired',
  'reapproval_needed',
  'open_actions',
  'missing',
  'awaiting_acceptance',
  'in_progress',
  'unanswered',
];

const urgency = (state: AuthorityRequirementState): number =>
  (WAITING as readonly AuthorityRequirementState[]).indexOf(state);

/** The catalogue's `noc:view` is the register's whole rule: its items name no trade and no place. */
export function nocWidget(database: ScopedDatabase, clock: Clock): WidgetProvider {
  // The list takes no step of a workflow, so none is looked up.
  const reads = new AuthorityRegisterReads(
    new AuthorityRegisterRepository(),
    () => Promise.resolve(null),
    clock,
  );
  return scopedWidget('W12', database, async (tx, { principal, projectId }) => {
    const all: AuthorityRequirement[] = await reads.list(tx, { principal, projectId }, {});
    const waiting = all
      .filter((one) => urgency(one.state) >= 0)
      .sort((a, b) => urgency(a.state) - urgency(b.state));
    return {
      outstanding: waiting.length,
      met: all.filter((one) => one.state === 'met' || one.state === 'waived').length,
      items: waiting.slice(0, OVERSIGHT_WIDGET_ROWS).map((one) => ({
        requirementId: one.id,
        reference: one.ref,
        titleEn: one.title.en,
        titleAr: one.title.ar,
        state: one.state as NocWidget['items'][number]['state'],
        link: `/projects/${projectId}/authority-requirements/${one.id}`,
      })),
      hasMore: waiting.length > OVERSIGHT_WIDGET_ROWS,
    } satisfies NocWidget;
  });
}
