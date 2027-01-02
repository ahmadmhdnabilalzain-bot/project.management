import { Link } from '@tanstack/react-router';
import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useCan } from '../../shell/permissions';
import { onDraftsChanged, seenSent, sentDrafts } from './offline/session';
import { RECORD_PATH } from './paths';
import { BLOCKER_PERMISSIONS } from './permissions';

/**
 * Says which drafts have gone. One that waited for a signal is sent behind the person's back and
 * leaves the waiting list; without this it only seems to have vanished.
 */
export function SentList({ projectId }: { readonly projectId: string }) {
  const { t } = useTranslation('blockers');
  const can = useCan();
  const sent = useSyncExternalStore(onDraftsChanged, sentDrafts).filter(
    (one) => one.projectId === projectId,
  );
  return (
    // Present while empty, so that a screen reader announces what is added to it.
    <div role="status" className="flex flex-col gap-1 empty:hidden">
      {sent.map(({ blockerId, title }) => (
        <p key={blockerId}>
          {t('offline.sent')} <bdi className="font-medium">{title}</bdi>
          {/* A role may raise and read no register: it is not led to a page it cannot open. */}
          {can(BLOCKER_PERMISSIONS.view) && (
            <>
              {' '}
              <Link
                to={RECORD_PATH}
                params={{ projectId, blockerId }}
                onClick={() => {
                  seenSent(blockerId);
                }}
                className="underline"
              >
                {t('offline.openSent')}
              </Link>
            </>
          )}
        </p>
      ))}
    </div>
  );
}
