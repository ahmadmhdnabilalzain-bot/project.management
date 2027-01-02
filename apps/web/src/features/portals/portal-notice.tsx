import { Suspense, useEffect, useState, type ComponentProps } from 'react';
import { useProjectListQuery } from '../../api/projects';
import { lazyPart } from '../../shell/lazy-part';
import { useAuthPlatform } from '../auth/platform';
import { useSignedInUser } from '../auth/session-context';
import { portalOf } from './portal';
import { forgetPortalChoice, portalChoice } from './portal-choice';

import type { PortalMismatchNotice as Box } from './portal-mismatch-notice';

// If it does not arrive, nothing is said: the person is in their own portal either way.
const Notice = lazyPart<ComponentProps<typeof Box>>(
  async () => (await import('./portal-mismatch-notice')).PortalMismatchNotice,
  () => null,
);

/**
 * Says once, after sign-in, that the party picked is not the account's own. The person is already
 * in their own portal: home, menu and rights follow the account, never the pick.
 */
export function PortalNotice() {
  const { storage } = useAuthPlatform();
  const user = useSignedInUser();
  const { data: projects } = useProjectListQuery(user);
  // Read once: the tab keeps it no longer than it takes to compare it with the account.
  const [picked] = useState(() => portalChoice(storage));
  const [isDismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (projects) forgetPortalChoice(storage);
  }, [projects, storage]);

  const own = [...new Set(projects?.flatMap(({ partyType }) => portalOf(partyType) ?? []))];
  if (!picked || isDismissed || own.length === 0 || own.includes(picked)) return null;
  return (
    <Suspense fallback={null}>
      <Notice
        mismatch={{ picked, own }}
        onDismiss={() => {
          setDismissed(true);
        }}
      />
    </Suspense>
  );
}
