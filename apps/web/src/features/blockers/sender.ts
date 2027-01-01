import type { ApiClient } from '../../api/client';
import { describeError, logger } from '../../observability/logger';
import { draftBackend, sendDrafts } from './offline/session';

const EVERY_MS = 30_000;

/** Sends what waits: at once, when a signal comes back, and on a timer. Returns how to stop. */
export function startSending(client: ApiClient): () => void {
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
}
