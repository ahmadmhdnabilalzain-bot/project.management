import { useRouter, useRouterState } from '@tanstack/react-router';
import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog } from '../../components/ui';
import { stepUpUrl, useAuthPlatform } from './platform';
import { sanitizeReturnTo } from './return-to';

/** The mark the server adds to the page a failed step-up goes back to. */
const FAILED = { name: 'step_up', value: 'failed' };

/** What a held-back action and a failed step-up say, over the page the person is on. */
export function StepUpPrompt() {
  return (
    <>
      <StepUpRequired />
      <StepUpFailed />
    </>
  );
}

/**
 * Says why an action was held back and takes the person to sign in again. The server never
 * replays the refused request, so they repeat it once they are back.
 */
function StepUpRequired() {
  const { t } = useTranslation('auth');
  const { apiBasePath, assign, stepUp } = useAuthPlatform();
  const level = useSyncExternalStore(stepUp.subscribe, stepUp.current);
  const location = useRouterState({ select: (state) => state.location.href });

  const goOn = () => {
    if (level === null) return;
    assign(stepUpUrl(apiBasePath, level, sanitizeReturnTo(location)));
  };

  return (
    <Dialog
      isOpen={level !== null}
      onClose={stepUp.dismiss}
      title={t('stepUp.title')}
      description={t('stepUp.body')}
      footer={
        <>
          <Button variant="ghost" onClick={stepUp.dismiss}>
            {t('stepUp.later')}
          </Button>
          <Button onClick={goOn}>{t('stepUp.continue')}</Button>
        </>
      }
    />
  );
}

function StepUpFailed() {
  const { t } = useTranslation('auth');
  const router = useRouter();
  const { pathname, searchStr, hash } = useRouterState({ select: (state) => state.location });
  const search = new URLSearchParams(searchStr);
  const hasFailed = search.get(FAILED.name) === FAILED.value;

  // Takes the mark off the address, so that a reload does not say it again.
  const close = () => {
    search.delete(FAILED.name);
    const rest = search.size === 0 ? '' : `?${search.toString()}`;
    router.history.replace(`${pathname}${rest}${hash === '' ? '' : `#${hash}`}`);
  };

  return (
    <Dialog
      isOpen={hasFailed}
      onClose={close}
      title={t('stepUp.failedTitle')}
      description={t('stepUp.failedBody')}
      footer={<Button onClick={close}>{t('stepUp.ok')}</Button>}
    />
  );
}
