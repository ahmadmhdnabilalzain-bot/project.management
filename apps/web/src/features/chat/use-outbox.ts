/** Messages on their way: each stays on the screen until the server has it or its writer drops it. */
import { useState } from 'react';
import type { Outgoing } from './thread-queries';

export type Pending = Outgoing & { readonly hasFailed: boolean };

export function useOutbox(post: (message: Outgoing) => Promise<unknown>) {
  const [pending, setPending] = useState<readonly Pending[]>([]);
  const drop = (clientMsgId: string) => {
    setPending((held) => held.filter((one) => one.clientMsgId !== clientMsgId));
  };
  const send = (message: Outgoing) => {
    setPending((held) => [
      ...held.filter((one) => one.clientMsgId !== message.clientMsgId),
      { ...message, hasFailed: false },
    ]);
    // The failure is shown on the message itself, and its reason under the thread.
    post(message).then(
      () => {
        drop(message.clientMsgId);
      },
      () => {
        setPending((held) =>
          held.map((one) =>
            one.clientMsgId === message.clientMsgId ? { ...one, hasFailed: true } : one,
          ),
        );
      },
    );
  };
  return { pending, send, drop };
}
