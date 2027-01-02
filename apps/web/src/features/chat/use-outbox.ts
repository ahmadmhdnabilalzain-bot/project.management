/** What the writer of one thread has not yet got to the server, and the sending of it. */
import { useKept } from './kept';
import type { Outgoing } from './thread-queries';

export function useOutbox(
  userId: string | null,
  /** A conversation, or one thread of a record. */
  threadKey: string,
  post: (message: Outgoing) => Promise<unknown>,
) {
  const [{ draft, pending }, keep] = useKept(userId, threadKey);

  const discard = (clientMsgId: string) => {
    keep((held) => ({
      ...held,
      pending: held.pending.filter((one) => one.clientMsgId !== clientMsgId),
    }));
  };
  const send = (message: Outgoing) => {
    const { body, clientMsgId } = message;
    keep((held) => ({
      ...held,
      pending: [
        ...held.pending.filter((one) => one.clientMsgId !== clientMsgId),
        { body, clientMsgId },
      ],
    }));
    // The failure is shown on the message itself, with the reason under the thread.
    post(message).then(
      () => {
        discard(clientMsgId);
      },
      (error: unknown) => {
        // Only what is still kept: sign-out may have dropped it meanwhile.
        keep((held) => ({
          ...held,
          pending: held.pending.map((one) =>
            one.clientMsgId === clientMsgId ? { ...one, failure: { error } } : one,
          ),
        }));
      },
    );
  };

  return {
    draft,
    keepDraft: (text: string) => {
      keep((held) => ({ ...held, draft: text }));
    },
    pending,
    send,
    discard,
    /** The latest refusal, to say why. */
    failure: pending.findLast((one) => one.failure !== undefined)?.failure,
  };
}
