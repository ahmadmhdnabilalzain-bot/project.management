import { useEffect } from 'react';
import { useApiClient } from '../api/api-client-context';

/**
 * Sends the drafts written without a signal while any page of a project is open. The code comes
 * after the first download and may fail to arrive without a signal: the page is not harmed, and
 * the drafts go from the blocker page, which carries the sender itself, or after a reload.
 */
export function DraftSender() {
  const client = useApiClient();
  useEffect(() => {
    let stop: (() => void) | undefined;
    let isGone = false;
    const start = () => {
      import('../features/blockers/sender').then(
        ({ startSending }) => {
          if (!isGone) stop = startSending(client);
        },
        () => undefined,
      );
    };
    start();
    return () => {
      isGone = true;
      stop?.();
    };
  }, [client]);
  return null;
}
