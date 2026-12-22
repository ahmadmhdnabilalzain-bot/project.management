import type { ConsumerDefinition } from './define-consumer.js';

/**
 * Refuses a connection pool that could deadlock. A delivery that needs a second connection holds
 * its first while it waits, so if such deliveries can occupy the whole pool none of them ever
 * gets the second. With one connection more than they can hold, one of them always proceeds.
 */
export function assertPoolFits(consumers: readonly ConsumerDefinition[], poolMax: number): void {
  const nesting = consumers.filter((consumer) => consumer.needsSecondConnection);
  const held = nesting.reduce((sum, consumer) => sum + consumer.concurrency, 0);
  if (held >= poolMax) {
    const names = nesting.map((consumer) => consumer.name).join(', ');
    throw new Error(
      `DATABASE_POOL_MAX is ${String(poolMax)} and must be at least ${String(held + 1)} for the consumers that use two connections: ${names}.`,
    );
  }
}
