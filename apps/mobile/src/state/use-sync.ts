import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { latest } from '../core/latest';
import type { Entry } from '../core/outbox';
import { SignedOutError } from '../core/session';
import { warn } from '../platform/log';
import { useSignedIn } from './app';

const EVERY_MS = 30_000;
/** Kept drawings are checked again this long after a complete check, so a lost signal is caught up. */
const RECHECK_MS = 5 * 60_000;

/**
 * Sends what waits: at start, when the app comes back, and every 30 seconds while it is open.
 * Kept drawings are checked at the same moments. Nothing is promised while the app is closed.
 */
export function useSync(): void {
  const signedIn = useSignedIn();
  const services = signedIn?.services;
  const writer = signedIn?.writer;

  useEffect(() => {
    if (services === undefined || writer == null) return undefined;
    const report = (error: unknown) => {
      // Signing out seals the store under a sync on its way: that is the intent, not a failure.
      if (!(error instanceof SignedOutError)) warn('Sync failed', error);
    };
    const send = () => {
      services.outbox.send(services.api, writer).catch(report);
    };
    let checked = 0;
    const check = () => {
      services.drawings.refresh(services.api).then((complete) => {
        // A check cut short is taken up again at the next tick.
        checked = complete ? Date.now() : 0;
      }, report);
    };
    const all = () => {
      send();
      check();
    };
    all();
    const timer = setInterval(() => {
      send();
      if (Date.now() - checked >= RECHECK_MS) check();
    }, EVERY_MS);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') all();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [services, writer]);
}

/** The writer's unsent work, kept current. */
export function useUnsent(): { entries: Entry[]; unreadable: string[]; reload: () => void } {
  const signedIn = useSignedIn();
  const [kept, setKept] = useState<{ entries: Entry[]; unreadable: string[] }>({
    entries: [],
    unreadable: [],
  });
  const outbox = signedIn?.services.outbox;
  const writer = signedIn?.writer;
  const reads = useRef(latest()).current;

  const reload = useCallback(() => {
    if (outbox === undefined || writer == null) return;
    const wanted = reads.begin();
    void Promise.all([outbox.list(writer), outbox.unreadable(writer)]).then(
      ([entries, unreadable]) => {
        // An older, slower read would show an entry that has gone since.
        if (wanted()) setKept({ entries, unreadable });
      },
    );
  }, [outbox, writer, reads]);

  useEffect(() => {
    reload();
    const timer = setInterval(reload, 2_000);
    return () => {
      clearInterval(timer);
    };
  }, [reload]);

  return { ...kept, reload };
}
