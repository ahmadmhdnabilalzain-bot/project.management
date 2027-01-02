/**
 * What a person has written in a conversation and the server does not have yet: the draft in the
 * box, and messages on their way or refused. Kept per conversation while the app is open, so that
 * looking elsewhere loses nothing, and dropped at sign-out. It is never written to the device.
 */
import { useSyncExternalStore } from 'react';
import { holdUnsent } from '../../api/unsent-work';
import type { Outgoing } from './thread-queries';

export type Pending = Outgoing & {
  /** Why it did not get there; absent while it is on its way. */
  readonly failure?: { readonly error: unknown };
};

export interface Kept {
  readonly draft: string;
  readonly pending: readonly Pending[];
}

const NOTHING: Kept = { draft: '', pending: [] };
const kept = new Map<string, Kept>();
const listeners = new Set<() => void>();

const changed = () => {
  listeners.forEach((listener) => {
    listener();
  });
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

// Nothing is sent on its own at sign-out: a message leaves only when its writer sends it.
holdUnsent({
  send: () => Promise.resolve(),
  drop: () => {
    kept.clear();
    changed();
  },
});

export function useKept(
  userId: string | null,
  conversationId: string,
): [Kept, (change: (held: Kept) => Kept) => void] {
  const key = `${userId ?? ''}:${conversationId}`;
  const value = useSyncExternalStore(subscribe, () => kept.get(key) ?? NOTHING);
  const update = (change: (held: Kept) => Kept) => {
    kept.set(key, change(kept.get(key) ?? NOTHING));
    changed();
  };
  return [value, update];
}
