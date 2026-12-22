import { useCallback, useEffect, useRef, useState } from 'react';
import { describeError, logger } from '../../observability/logger';
import type { SheetProblem } from './sheet-dropped';
import { openSheet, type Sheet } from './sheet-renderer';
import { SheetChangedError, SheetRefusedError } from './sheet-source';

/**
 * Why the sheet cannot be drawn further. `interrupted` can pass by itself, so a retry is offered;
 * a refusal is how the reader's rights are.
 */
export type SheetFailure = 'refused' | 'interrupted';

/** The name only: the library's messages quote the address, and a signed one opens the file. */
const safeFields = (error: unknown) => ({ errorName: describeError(error)['errorName'] });

const failureOf = (error: unknown): SheetFailure =>
  error instanceof SheetRefusedError ? 'refused' : 'interrupted';

/**
 * Keeps one file open. A renewed link does not reopen it, so the page and zoom stay; only a retry,
 * or a link that turns out to give another file, opens it again.
 */
export function useSheet(url: string, renewUrl: () => Promise<string>) {
  const [source, setSource] = useState({ url, attempt: 0 });
  const [sheet, setSheet] = useState<Sheet>();
  const [failure, setFailure] = useState<SheetFailure>();
  // Stays for the whole file: a page drawn from the library's memory does not warn again.
  const [problem, setProblem] = useState<SheetProblem>();
  const renew = useRef(renewUrl);
  useEffect(() => {
    renew.current = renewUrl;
  });
  // One reopening by itself: a storage that names each read differently must not loop.
  const hasReopened = useRef(false);

  const fail = useCallback((error: unknown) => {
    logger.warn('The sheet could not be shown.', safeFields(error));
    setFailure(failureOf(error));
  }, []);

  const reopen = useCallback(() => {
    renew.current().then((next) => {
      setSheet(undefined);
      setFailure(undefined);
      setProblem(undefined);
      setSource(({ attempt }) => ({ url: next, attempt: attempt + 1 }));
    }, fail);
  }, [fail]);

  const report = useCallback(
    (error: unknown) => {
      if (error instanceof SheetChangedError && !hasReopened.current) {
        hasReopened.current = true;
        reopen();
      } else {
        fail(error);
      }
    },
    [fail, reopen],
  );

  useEffect(() => {
    let opened: Sheet | undefined;
    const gone = new AbortController();
    openSheet(source.url, {
      signal: gone.signal,
      onProblem: (next) => {
        if (gone.signal.aborted) return;
        // One that can be mended stays offered, whatever else follows from it.
        setProblem((now) => (now === 'decoder-not-loaded' ? now : next));
      },
      renewUrl: () => renew.current(),
      onFailure: (error) => {
        if (!gone.signal.aborted) report(error);
      },
    }).then(
      (next) => {
        if (gone.signal.aborted) {
          next.destroy();
          return;
        }
        opened = next;
        setSheet(next);
      },
      (error: unknown) => {
        if (!gone.signal.aborted) report(error);
      },
    );
    return () => {
      gone.abort();
      opened?.destroy();
    };
  }, [source, report]);

  return { sheet, failure, problem, report, reopen };
}
