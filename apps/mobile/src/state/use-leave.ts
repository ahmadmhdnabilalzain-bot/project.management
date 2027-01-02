import { useState } from 'react';
import { warn } from '../platform/log';
import { useApp } from './app';

/** Signing out removes everything, so unsent work is spoken of first. */
export function useLeave(): { warned: boolean; leave: () => void } {
  const { services, signOut } = useApp();
  const [warned, setWarned] = useState(false);

  const run = async () => {
    if (!warned && services !== null && (await services.outbox.waiting()) > 0) {
      setWarned(true);
      return;
    }
    await signOut();
  };
  return {
    warned,
    leave: () => {
      run().catch((error: unknown) => {
        warn('Signing out failed', error);
        // What is unsent could not be read: the person is warned, and may sign out anyway.
        setWarned(true);
      });
    },
  };
}
