import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProjectListQuery } from '../../api/projects';
import { Button } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useAuthPlatform } from '../auth/platform';
import { useSignedInUser } from '../auth/session-context';
import { portalOf, type Portal } from './portal';
import { forgetPortalChoice, portalChoice } from './portal-choice';

interface Mismatch {
  readonly picked: Portal;
  readonly own: readonly Portal[];
}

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
    <Notice
      mismatch={{ picked, own }}
      onDismiss={() => {
        setDismissed(true);
      }}
    />
  );
}

function Notice({
  mismatch,
  onDismiss,
}: {
  readonly mismatch: Mismatch;
  readonly onDismiss: () => void;
}) {
  const { t } = useTranslation('auth');
  const { locale } = useFormatters();
  const names = mismatch.own.map((portal) => t(`portal.${portal}`));
  return (
    <div
      role="status"
      className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-card border border-attention-line bg-attention-tint p-4 text-attention"
    >
      <p>
        {t('portal.wrong', {
          picked: t(`portal.${mismatch.picked}`),
          own: new Intl.ListFormat(locale).format(names),
        })}
      </p>
      <Button variant="ghost" onClick={onDismiss}>
        {t('portal.dismiss')}
      </Button>
    </div>
  );
}
