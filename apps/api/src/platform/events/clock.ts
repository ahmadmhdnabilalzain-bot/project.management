/** Time source injected into event code so tests control it (Standards §6: no real timers or sleeps). */
export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };
