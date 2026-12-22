import { useRouterState } from '@tanstack/react-router';
import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog } from '../../components/ui';
import { stepUpUrl, useAuthPlatform } from './platform';
import { sanitizeReturnTo } from './return-to';
import { rememberStepUpPage } from './step-up-return';

/**
 * Says why an action was held back and takes the person to sign in again. The server never
 * replays the refused request, so they repeat it once they are back.
 */
export function StepUpPrompt() {
  const { t } = useTranslation('auth');
  const { apiBasePath, assign, storage, stepUp } = useAuthPlatform();
  const level = useSyncExternalStore(stepUp.subscribe, stepUp.current);
  const location = useRouterState({ select: (state) => state.location.href });

  const goOn = () => {
    if (level === null) return;
    const returnTo = sanitizeReturnTo(location);
    rememberStepUpPage(storage, returnTo);
    assign(stepUpUrl(apiBasePath, level, returnTo));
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
