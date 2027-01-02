import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { type Read, readThrough } from '../core/cache';
import { latest } from '../core/latest';
import { followPages, type Page } from '../core/pages';
import { OfflineError } from '../core/session';
import { useSignedIn } from './app';

export type Loaded<T> =
  | { readonly state: 'loading' }
  | { readonly state: 'failed'; readonly offline: boolean }
  | ({ readonly state: 'ready' } & Read<T>);

interface Parser<T> {
  parse(value: unknown): T;
}

/**
 * An answer of the server, or its kept copy without a signal. Asked again each time it is shown.
 * `ask` decides how the path is fetched; by default it is one request.
 */
export function useRead<T>(
  path: string,
  schema: Parser<T>,
  ask?: (call: (path: string) => Promise<T>) => Promise<T>,
): Loaded<T> & { reload: () => void } {
  const signedIn = useSignedIn();
  const [loaded, setLoaded] = useState<Loaded<T>>({ state: 'loading' });
  const parser = useRef(schema);
  const asks = useRef(latest()).current;
  const services = signedIn?.services;
  const writer = signedIn?.writer;

  const reload = useCallback(() => {
    if (services === undefined) return;
    const wanted = asks.begin();
    const call = (next: string) => services.api.call(next, parser.current);
    void readThrough(
      { store: services.store, now: Date.now },
      // Another company reads other things.
      `${writer ?? 'none'}:${path}`,
      parser.current,
      () => (ask === undefined ? call(path) : ask(call)),
    ).then(
      (read) => {
        if (wanted()) setLoaded({ state: 'ready', ...read });
      },
      (error: unknown) => {
        if (wanted()) setLoaded({ state: 'failed', offline: error instanceof OfflineError });
      },
    );
  }, [services, writer, path, ask, asks]);

  useFocusEffect(
    useCallback(() => {
      reload();
      return () => {
        asks.cancel();
      };
    }, [reload, asks]),
  );
  return { ...loaded, reload };
}

/** A list of the server in pages: `more` is absent once the server says there is nothing further. */
export function useList<T extends Page>(path: string, schema: Parser<T>) {
  const [pages, setPages] = useState(1);
  const ask = useCallback(
    (call: (next: string) => Promise<T>) => followPages(call, path, pages),
    [path, pages],
  );
  const list = useRead(path, schema, ask);
  const more =
    list.state === 'ready' && list.value.page.nextCursor !== null
      ? () => {
          setPages((count) => count + 1);
        }
      : undefined;
  return { ...list, more };
}
