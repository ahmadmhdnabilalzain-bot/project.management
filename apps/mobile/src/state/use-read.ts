import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { type Read, readThrough } from '../core/cache';
import { OfflineError } from '../core/session';
import { useSignedIn } from './app';

export type Loaded<T> =
  | { readonly state: 'loading' }
  | { readonly state: 'failed'; readonly offline: boolean }
  | ({ readonly state: 'ready' } & Read<T>);

interface Parser<T> {
  parse(value: unknown): T;
}

/** A list of the server, or its kept copy without a signal. Asked again each time it is shown. */
export function useRead<T>(path: string, schema: Parser<T>): Loaded<T> & { reload: () => void } {
  const signedIn = useSignedIn();
  const [loaded, setLoaded] = useState<Loaded<T>>({ state: 'loading' });
  const parser = useRef(schema);
  const services = signedIn?.services;
  const writer = signedIn?.writer;

  const reload = useCallback(() => {
    if (services === undefined) return;
    void readThrough(
      { store: services.store, now: Date.now },
      // Another company reads other things.
      `${writer ?? 'none'}:${path}`,
      parser.current,
      () => services.api.call(path, parser.current),
    ).then(
      (read) => {
        setLoaded({ state: 'ready', ...read });
      },
      (error: unknown) => {
        setLoaded({ state: 'failed', offline: error instanceof OfflineError });
      },
    );
  }, [services, writer, path]);

  useFocusEffect(reload);
  return { ...loaded, reload };
}
