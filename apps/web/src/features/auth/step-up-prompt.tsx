import { useRouter, useRouterState } from '@tanstack/react-router';
import { useEffect, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog } from '../../components/ui';
import { useAuthPlatform } from './platform';
import { hasFailedMark, rememberedLevel, withoutMark } from './step-up-address';
import { useStepUpSignIn } from './use-step-up-sign-in';

/**
 * What a held-back action and a failed step-up say, over the page the person is on: one dialog at
 * a time. The server never replays the refused request, so they repeat it once they are back.
 */
export function StepUpPrompt() {
  const { t } = useTranslation('auth');
  const { stepUp, storage } = useAuthPlatform();
  const level = useSyncExternalStore(stepUp.subscribe, stepUp.current);
  const router = useRouter();
  const location = useRouterState({ select: (state) => state.location.href });
  const { signIn, isLeaving, problem, reset } = useStepUpSignIn();
  const isMarked = hasFailedMark(location);
  const isRequired = level !== null;

  // Takes the mark off the address, so that neither a reload nor a later prompt says it again.
  const clearMark = () => {
    router.history.replace(withoutMark(location));
  };
  useEffect(() => {
    if (isRequired && isMarked) clearMark();
    // Only when a prompt becomes due.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRequired]);

  const close = () => {
    reset();
    if (isRequired) stepUp.dismiss();
    else clearMark();
  };
  const onward = () => {
    void signIn(level ?? rememberedLevel(storage), withoutMark(location));
  };
  const state = isRequired ? 'required' : isMarked ? 'failed' : null;

  return (
    <Dialog
      // A new dialog for each state, so that each gives the focus to its own button.
      key={state ?? 'closed'}
      isOpen={state !== null}
      onClose={close}
      title={t(state === 'failed' ? 'stepUp.failedTitle' : 'stepUp.title')}
      description={t(state === 'failed' ? 'stepUp.failedBody' : 'stepUp.body')}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            {t(state === 'failed' ? 'stepUp.close' : 'stepUp.later')}
          </Button>
          <Button data-autofocus isLoading={isLeaving} onClick={onward}>
            {t(state === 'failed' ? 'stepUp.again' : 'stepUp.continue')}
          </Button>
        </>
      }
    >
      {problem && (
        <p role="alert" className="text-danger">
          {t(`stepUp.${problem}`)}
        </p>
      )}
    </Dialog>
  );
}
