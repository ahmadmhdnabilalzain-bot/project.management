import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import type { Entry } from '../core/outbox';
import { warn } from '../platform/log';
import { useSignedIn } from './app';

const EVERY_MS = 30_000;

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
      warn('Sync failed', error);
    };
    const send = () => {
      services.outbox.send(services.api, writer).catch(report);
    };
    const all = () => {
      send();
      services.outbox.purgeOthers(writer).catch(report);
      services.drawings.refresh(services.api).catch(report);
    };
    all();
    const timer = setInterval(send, EVERY_MS);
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
export function useUnsent(): { entries: Entry[]; reload: () => void } {
  const signedIn = useSignedIn();
  const [entries, setEntries] = useState<Entry[]>([]);
  const outbox = signedIn?.services.outbox;
  const writer = signedIn?.writer;

  const reload = useCallback(() => {
    if (outbox === undefined || writer == null) return;
    void outbox.list(writer).then(setEntries);
  }, [outbox, writer]);

  useEffect(() => {
    reload();
    const timer = setInterval(reload, 2_000);
    return () => {
      clearInterval(timer);
    };
  }, [reload]);

  return { entries, reload };
}
