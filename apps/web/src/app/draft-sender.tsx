import { useEffect } from 'react';
import { useApiClient } from '../api/api-client-context';

/**
 * Sends the drafts written without a signal while any page of a project is open. The code comes
 * after the first download; without a signal that can fail, so it is asked for again when one is
 * back (a lazy component would stay failed).
 */
export function DraftSender() {
  const client = useApiClient();
  useEffect(() => {
    let stop: (() => void) | undefined;
    let isGone = false;
    const start = () => {
      import('../features/blockers/sender').then(
        ({ startSending }) => {
          if (isGone || stop) return;
          window.removeEventListener('online', start);
          stop = startSending(client);
        },
        () => undefined,
      );
    };
    window.addEventListener('online', start);
    start();
    return () => {
      isGone = true;
      window.removeEventListener('online', start);
      stop?.();
    };
  }, [client]);
  return null;
}
