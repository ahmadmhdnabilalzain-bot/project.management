/** A count that every instance of the API shares and that forgets itself at `expireAtMs`. */
export interface WindowCounter {
  incrementWindow(key: string, expireAtMs: number): Promise<number>;
}

/** Provided by the module that owns the shared store. */
export const WINDOW_COUNTER = Symbol('WINDOW_COUNTER');
