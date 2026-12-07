/**
 * Members a test implements. Keys must exist on `T` and parameter lists are
 * checked against it; return values are left open because a stub answers only
 * what the test needs (a transaction stub, for example, never returns a real
 * query builder).
 */
export type Stubbed<T> = {
  [K in keyof T]?: T[K] extends (...args: infer Args) => unknown
    ? (...args: Args) => unknown
    : T[K];
};

/**
 * Builds a typed test double that implements only part of `T`.
 *
 * Touching a member the test did not stub throws immediately and names it, so
 * an accidental dependency on unstubbed behaviour fails loudly instead of
 * returning `undefined`. This is the only place that needs a type assertion:
 * tests themselves stay free of `as unknown as` casts.
 */
export function createStub<T extends object>(implemented: Stubbed<T>): T {
  const guarded = new Proxy(implemented, {
    get(target, property, receiver) {
      if (property in target) {
        return Reflect.get(target, property, receiver);
      }
      // Symbols and `then` are probed by the runtime (await, inspection), not by code under test.
      if (typeof property === 'symbol' || property === 'then') {
        return undefined;
      }
      throw new Error(`Test stub: "${property}" was used but not stubbed.`);
    },
  });
  // The one allowed cast in the test suite. A stub implements only part of `T`, so
  // TypeScript cannot prove the result is a `T`; the Proxy above makes up for it at
  // runtime by throwing on any member the test did not stub. Keeping the cast here,
  // in one reviewed place, is what lets every test stay free of `as unknown as`.
  return guarded as unknown as T;
}
