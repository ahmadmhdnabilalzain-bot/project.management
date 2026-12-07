/**
 * Table classes of ADR-0005 that an event can be about. CON (commercial, contract
 * scoped) is the one that restricts who may consume: its records are visible only to
 * the parties of one contract (ADR-0005 Amendment 4, rule R9).
 */
export type EventScopeClass = 'TEN' | 'WSH' | 'GRT' | 'PRV' | 'CON';

/**
 * Who a consumer acts for.
 * - `project`: the consumer serves every party that may see the project's shared records.
 * - `contract_party`: the consumer reads only through `contract_party` membership, so
 *   it can be handed events about contract-scoped (CON) records.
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
 * contract record changed. Only `contract_party` consumers may receive them.
 */
export const EVENT_SCOPE_CLASSES: Readonly<Record<string, EventScopeClass>> = {
  'workflow.closed.v1': 'WSH',
};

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
