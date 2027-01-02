import { findContractViolations, type EventContract } from '@pm/contracts';
import { EVENT_ERROR_CODES, EventError } from '../errors.js';

/**
 * Table classes of ADR-0005 that an event can be about. CON (commercial, contract
 * scoped) is the one that restricts who may consume: its records are visible only to
 * the parties of one contract (ADR-0005 Amendment 4, rule R9).
 */
export type EventScopeClass = 'TEN' | 'WSH' | 'GRT' | 'PRV' | 'CON' | 'MBR';

/**
 * What a consumer declares about contract-scoped (CON) events.
 * - `project`: the consumer may not subscribe to CON events.
 * - `contract_party`: the consumer may subscribe to CON events.
 *
 * **Today this is only a start-up subscription guard.** No party binding and no
 * `runAs` party exist yet, so declaring `contract_party` does not make a handler read
 * through `contract_party` membership. Follow-up, in the slice that adds the first CON
 * consumer: a consumer of CON-class events binds a party and runs as it before reading
 * (ADR-0005 R9).
 */
export type ConsumerScope = 'project' | 'contract_party';

/**
 * The class of the record each event type is about. Every registered event type must
 * be listed: `event-scope.test.ts` fails when a contract is added without an entry,
 * and a consumer that subscribes to an unlisted type is refused at start-up, so a new
 * event can never reach a consumer by accident (fail closed).
 *
 * Events about CON records carry ids and status only (R9), so the payload leaks no
 * amount, but the existence and timing of the event still tells a reader that a
 * contract record changed. Only `contract_party` consumers may subscribe to them.
 */
export const EVENT_SCOPE_CLASSES: Readonly<Record<string, EventScopeClass>> = {
  'contract.created.v1': 'WSH',
  'contract_date.adjusted.v1': 'WSH',
  'contract.party_changed.v1': 'WSH',
  'contract_commercial.changed.v1': 'CON',
  // A company's own document: no project, and read in that company's scope.
  'compliance.expiry_alert_due.v1': 'PRV',
  'compliance.papers_unkept.v1': 'PRV',
  'compliance.pro_case_changed.v1': 'PRV',
  // Tenant-wide reference data: ids of a matrix row, no project.
  'compliance.requirement_changed.v1': 'TEN',
  'baseline_programme.locked.v1': 'WSH',
  'progress_alert.cleared.v1': 'WSH',
  'progress_alert.raised.v1': 'WSH',
  'progress_alert_run.recorded.v1': 'WSH',
  'progress.entry_recorded.v1': 'WSH',
  'progress.node_certified.v1': 'WSH',
  'progress.weight_set_activated.v1': 'WSH',
  'authority_requirement.removed_from_gate.v1': 'WSH',
  'blocker.raised.v1': 'WSH',
  'ncr.issued.v1': 'WSH',
  'ncr.closed.v1': 'WSH',
  'blocker.status_changed.v1': 'WSH',
  'weather.observed.v1': 'WSH',
  // A conversation's rows are read by its members only: ids only.
  'chat.message_posted.v1': 'MBR',
  // A variation of the register moved: an id and a status, never an amount.
  'variation.changed.v1': 'WSH',
  // Meetings are reached by record grants.
  'meeting.changed.v1': 'GRT',
  'meeting_series.ended.v1': 'GRT',
  'meeting_series.invited.v1': 'GRT',
  // Requests for information are reached by record grants.
  'rfi.changed.v1': 'GRT',
  'form_version.published.v1': 'TEN',
  'document.canonical_copy_requested.v1': 'GRT',
  'document.text_requested.v1': 'GRT',
  'document.ocr_requested.v1': 'GRT',
  // The register of companies and who may sign in: tenant-wide, no project.
  'company.administrator_invited.v1': 'TEN',
  'project_member.removed_by_host.v1': 'TEN',
  'company.invitation_renewed.v1': 'TEN',
  'drawing.revision_shared.v1': 'GRT',
  'document.drawing_conversion_requested.v1': 'GRT',
  'document.generated.v1': 'GRT',
  'document.render_again_requested.v1': 'GRT',
  'document.render_requested.v1': 'GRT',
  // Private to the company of the person who asked: the job acts as it.
  'document.export_requested.v1': 'PRV',
  // Private to the company that sends: the job acts as it.
  'document_send.requested.v1': 'PRV',
  // A company's place on a project: ids only.
  'participant.activated.v1': 'WSH',
  // Payment claims are reached by record grants. Neither carries an amount.
  'payment_claim.reminder_due.v1': 'GRT',
  'payment_claim.stepped.v1': 'GRT',
  'workflow.closed.v1': 'WSH',
  // Workflow events are emitted for WSH and GRT instances only. The engine emits nothing for a CON
  // instance in slice 1 (R9), so no workflow event type is CON until slice 2 adds `.con` types.
  'workflow.returned.v1': 'WSH',
  'workflow.step_opened.v1': 'WSH',
  'workflow.step_decided.v1': 'WSH',
  'workflow.step_deemed_withheld.v1': 'WSH',
  'workflow.sla_breached.v1': 'WSH',
  'workflow.step_reminder_due.v1': 'WSH',
};

/**
 * Events about a company's own records, which belong to no project. With the `TEN` events they
 * are the ones a consumer must not expect a project of.
 */
const COMPANY_EVENT_TYPES: readonly string[] = [
  'compliance.expiry_alert_due.v1',
  'compliance.papers_unkept.v1',
  'compliance.pro_case_changed.v1',
];

export function namesNoProject(eventType: string): boolean {
  return EVENT_SCOPE_CLASSES[eventType] === 'TEN' || COMPANY_EVENT_TYPES.includes(eventType);
}

/**
 * Refuses to publish a CON-class event whose contract can carry money. R9: events
 * about CON records carry ids and status only. The contract rules already ban money
 * on every contract; this checks it again by class, so a CON event is refused even if
 * that rule is ever relaxed. Throws `EVENT_CONTRACT_INVALID` before any database work.
 */
export function assertConEventCarriesNoMoney(
  contract: EventContract,
  scopes: Readonly<Record<string, EventScopeClass>> = EVENT_SCOPE_CLASSES,
): void {
  if (scopes[contract.type] !== 'CON') {
    return;
  }
  const money = findContractViolations(contract).filter(
    (violation) => violation.rule === 'money-field',
  );
  if (money.length > 0) {
    throw new EventError(EVENT_ERROR_CODES.eventContractInvalid, {
      cause: new Error(
        `CON event "${contract.type}" carries a money field: ${money.map((violation) => violation.path).join(', ')}`,
      ),
    });
  }
}

/**
 * Refuses a consumer that subscribes to a CON event without declaring itself
 * `contract_party`, or to an event type with no declared class. A programming error,
 * so it throws at start-up (ADR-0013 D4).
 */
export function assertScopeAllowsSubscriptions(
  consumerName: string,
  scope: ConsumerScope,
  subscribes: readonly string[],
  scopes: Readonly<Record<string, EventScopeClass>> = EVENT_SCOPE_CLASSES,
): void {
  for (const eventType of subscribes) {
    const eventClass = scopes[eventType];
    if (eventClass === undefined) {
      throw new Error(
        `Consumer "${consumerName}" subscribes to "${eventType}", which has no declared scope class. ` +
          'Add it to EVENT_SCOPE_CLASSES.',
      );
    }
    if (eventClass === 'CON' && scope !== 'contract_party') {
      throw new Error(
        `Consumer "${consumerName}" subscribes to "${eventType}", an event about contract-scoped (CON) ` +
          'records, but is not declared scope "contract_party" (ADR-0005 R9).',
      );
    }
  }
}
