import { useEffect } from 'react';
import { useApiClient } from '../../api/api-client-context';
import { describeError, logger } from '../../observability/logger';
import { draftBackend, sendDrafts } from './offline/session';

const EVERY_MS = 30_000;

/** Sends what waits while any page of a project is open: at once, on a signal, and on a timer. */
export function DraftSender() {
  const client = useApiClient();
  useEffect(() => {
    const send = () => {
      void (async () => {
        const waiting = (await draftBackend().all()).some((draft) => draft.state === 'waiting');
        if (waiting && navigator.onLine) await sendDrafts(client);
      })().catch((error: unknown) => {
        logger.warn('Drafts were not sent.', describeError(error));
      });
    };
    send();
    window.addEventListener('online', send);
    const timer = window.setInterval(send, EVERY_MS);
    return () => {
      window.removeEventListener('online', send);
      window.clearInterval(timer);
    };
  }, [client]);
  return null;
}
