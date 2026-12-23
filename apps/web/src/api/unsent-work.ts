/**
 * Work that one person has begun on this computer and the server does not have yet. A feature that
 * holds some keeps it under `UNSENT_PREFIX` in the tab's storage and says how to send and end it,
 * so that signing out can see to it without knowing the feature: on a shared computer nothing of
 * one person may stay behind, or be sent under the next person's session.
 */
export const UNSENT_PREFIX = 'pm.markup';

export interface UnsentWork {
  /** Sends what it can. */
  readonly send: () => Promise<unknown>;
  /** Ends it: nothing more is sent. */
  readonly drop: () => void;
}

const held = new Set<UnsentWork>();

export function holdUnsent(work: UnsentWork): void {
  held.add(work);
}

const keptKeys = (storage: Storage): string[] =>
  Array.from({ length: storage.length }, (_, i) => storage.key(i) ?? '').filter((key) =>
    key.startsWith(UNSENT_PREFIX),
  );

/** Sends everything. False when something is left that only this computer has. */
export async function sendUnsent(): Promise<boolean> {
  await Promise.all([...held].map((work) => work.send()));
  return keptKeys(window.sessionStorage).length === 0;
}

/** Stops every store and timer of the person whose data is being dropped. */
export function dropUnsent(): void {
  held.forEach((work) => {
    work.drop();
  });
}

/** After signing out: the copies kept for a lost session go too. */
export function forgetUnsent(): void {
  dropUnsent();
  keptKeys(window.sessionStorage).forEach((key) => {
    window.sessionStorage.removeItem(key);
  });
}
