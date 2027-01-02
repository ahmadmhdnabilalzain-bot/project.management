/**
 * W12, the NOC and permit tracker, and W34, what the handover gate still waits for, both the worst
 * first. The states are those the register computes; nothing is judged here.
 */
import {
  type AuthorityRequirement,
  type AuthorityRequirementState,
  type HandoverPrerequisitesWidget,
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

/** Those that still need somebody, the worst first; equal ones keep the register's order. */
const waitingOf = <T extends { readonly state: AuthorityRequirementState }>(
  all: readonly T[],
): (T & { state: NocWidget['items'][number]['state'] })[] =>
  all
    .filter(
      (one): one is T & { state: NocWidget['items'][number]['state'] } => urgency(one.state) >= 0,
    )
    .sort((a, b) => urgency(a.state) - urgency(b.state));

const inPlace = (one: { readonly state: AuthorityRequirementState }): boolean =>
  one.state === 'met' || one.state === 'waived';

/** The list takes no step of a workflow, so none is looked up. */
const registerReads = (clock: Clock): AuthorityRegisterReads =>
  new AuthorityRegisterReads(new AuthorityRegisterRepository(), () => Promise.resolve(null), clock);

/** The catalogue's `noc:view` is the register's whole rule: its items name no trade and no place. */
export function nocWidget(database: ScopedDatabase, clock: Clock): WidgetProvider {
  const reads = registerReads(clock);
  return scopedWidget('W12', database, async (tx, { principal, projectId }) => {
    const all: AuthorityRequirement[] = await reads.list(tx, { principal, projectId }, {});
    const waiting = waitingOf(all);
    return {
      outstanding: waiting.length,
      met: all.filter(inPlace).length,
      items: waiting.slice(0, OVERSIGHT_WIDGET_ROWS).map((one) => ({
        requirementId: one.id,
        reference: one.ref,
        titleEn: one.title.en,
        titleAr: one.title.ar,
        state: one.state,
        link: `/projects/${projectId}/authority-requirements/${one.id}`,
      })),
      hasMore: waiting.length > OVERSIGHT_WIDGET_ROWS,
    } satisfies NocWidget;
  });
}

/** W34. An informational item is shown on the gate itself and never counted, so not here. */
export function handoverPrerequisitesWidget(
  database: ScopedDatabase,
  clock: Clock,
): WidgetProvider {
  const reads = registerReads(clock);
  return scopedWidget('W34', database, async (tx, { projectId }) => {
    const gate = await reads.gate(tx, projectId, 'handover');
    const counted = gate.items.filter((one) => !one.informational);
    const waiting = waitingOf(counted);
    return {
      coverage: gate.coverage,
      outstanding: waiting.length,
      met: counted.filter(inPlace).length,
      items: waiting.slice(0, OVERSIGHT_WIDGET_ROWS).map((one) => ({
        requirementId: one.requirementId,
        titleEn: one.title.en,
        titleAr: one.title.ar,
        state: one.state,
        link: `/projects/${projectId}/authority-requirements/${one.requirementId}`,
      })),
      hasMore: waiting.length > OVERSIGHT_WIDGET_ROWS,
    } satisfies HandoverPrerequisitesWidget;
  });
}
