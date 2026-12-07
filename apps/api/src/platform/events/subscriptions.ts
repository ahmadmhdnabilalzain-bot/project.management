/** The BullMQ queue of one consumer (ADR-0013 D4). One queue per consumer: its own retries, DLQ and metrics. */
export function queueNameFor(consumer: string): string {
  return `events.${consumer}`;
}

/** What the relay needs to know about consumers: who subscribes to an event type. */
export interface SubscriptionLookup {
  /** Names of the consumers subscribed to exactly `eventType` (no wildcards). Empty when none. */
  consumersFor(eventType: string): readonly string[];
  /** Every consumer name, for queue-depth checks. */
  allConsumers(): readonly string[];
}

/** A lookup built from a list of `{ name, subscribes }` declarations. */
export function createSubscriptionLookup(
  declarations: readonly { readonly name: string; readonly subscribes: readonly string[] }[],
): SubscriptionLookup {
  const byType = new Map<string, string[]>();
  for (const declaration of declarations) {
    for (const eventType of declaration.subscribes) {
      byType.set(eventType, [...(byType.get(eventType) ?? []), declaration.name]);
    }
  }
  const names = declarations.map((declaration) => declaration.name);
  return {
    consumersFor: (eventType) => byType.get(eventType) ?? [],
    allConsumers: () => names,
  };
}
