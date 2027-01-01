import { useRouter, useRouterState } from '@tanstack/react-router';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog } from '../../components/ui';
import { useAuthPlatform } from './platform';
import {
  closeWait,
  forgetWait,
  markOf,
  rememberedLevel,
  type StepUpMark,
  withoutMark,
} from './step-up-address';
import { useStepUpSignIn } from './use-step-up-sign-in';
import { useStepUpWait } from './use-wait-is-over';

/**
 * What a held-back action and a failed step-up say, over the page the person is on: one dialog at
 * a time. The server never replays the refused request, so they repeat it once they are back.
 */
export function StepUpPrompt() {
  const { t } = useTranslation('auth');
  const { stepUp, storage } = useAuthPlatform();
  const level = useSyncExternalStore(stepUp.subscribe, stepUp.current);
  const isWorkKept = useSyncExternalStore(stepUp.subscribe, stepUp.keepsInput);
  const router = useRouter();
  const location = useRouterState({ select: (state) => state.location.href });
  const { signIn, cancel, phase, problem } = useStepUpSignIn();
  const isLeaving = phase === 'leaving';
  const page = withoutMark(location);
  // Going on takes the mark off the address, so that a reload starts no second wait; the dialog
  // keeps saying what it said while the sign-in page opens, or does not.
  const [sent, setSent] = useState<{ page: string; mark: StepUpMark } | null>(null);
  const addressMark = markOf(location);
  const mark = addressMark ?? (sent?.page === page ? sent.mark : null);
  const isMarked = addressMark !== null;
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
    cancel();
    closeWait(storage);
    setSent(null);
    if (isRequired) stepUp.dismiss();
    else clearMark();
  };
  // Back or a link within the app puts the prompt off as "Not now" does: it was about that page.
  const shownOn = useRef(page);
  useEffect(() => {
    if (shownOn.current === page) return;
    shownOn.current = page;
    cancel();
    stepUp.dismiss();
  }, [page, cancel, stepUp]);

  const progress = isLeaving ? t('stepUp.opening') : phase === 'stuck' ? t('stepUp.stuck') : null;
  const onwardLabel =
    phase === 'stuck' ? 'stepUp.retry' : isRequired ? 'stepUp.continue' : 'stepUp.again';

  const onward = () => {
    forgetWait(storage);
    if (addressMark !== null) {
      setSent({ page, mark: addressMark });
      clearMark();
    }
    void signIn(level ?? rememberedLevel(storage), page);
  };
  const asked = !isRequired && mark?.kind === 'wait' ? mark.minutes : null;
  const wait = useStepUpWait(storage, asked, isRequired);
  // Until the time has passed, another try is only one more attempt against the limit.
  const { isWaiting } = wait;
  const state = isRequired ? (isWaiting ? 'wait' : 'required') : (mark?.kind ?? null);
  const isWaitOver = state === 'wait' && wait.isOver;
  const words = {
    required: {
      title: t('stepUp.title'),
      body: t(isWorkKept ? 'stepUp.bodyKept' : 'stepUp.body'),
    },
    failed: { title: t('stepUp.failedTitle'), body: t('stepUp.failedBody') },
    wait: {
      title: t(isWaitOver ? 'stepUp.waitOverTitle' : 'stepUp.waitTitle'),
      body: isWaitOver ? t('stepUp.waitOverBody') : t('stepUp.waitBody', { count: wait.minutes }),
    },
  }[state ?? 'required'];

  return (
    <Dialog
      // A new dialog for each state, so that each gives the focus to its own button.
      key={state ?? 'closed'}
      isOpen={state !== null}
      onClose={close}
      title={words.title}
      {...(progress === null ? { description: words.body } : {})}
      isDismissible={!isLeaving}
      footer={
        <>
          {!isLeaving && (
            // The same button before and after a wait, so that it keeps the focus.
            <Button
              key="close"
              variant={isWaiting ? 'primary' : 'ghost'}
              data-autofocus={isWaiting ? true : undefined}
              onClick={close}
            >
              {t(isRequired && !isWaiting ? 'stepUp.later' : 'stepUp.close')}
            </Button>
          )}
          {!isWaiting && (
            <Button
              key="onward"
              data-autofocus
              isLoading={phase === 'asking' || isLeaving}
              onClick={onward}
            >
              {t(onwardLabel)}
            </Button>
          )}
        </>
      }
    >
      {/* Always there, so that what appears in it is announced. */}
      <p role="status" className={progress === null ? 'sr-only' : 'text-text-muted'}>
        {progress ?? (isWaitOver ? words.title : null)}
      </p>
      {problem && (
        <p role="alert" className="text-critical">
          {t(`stepUp.${problem}`)}
        </p>
      )}
    </Dialog>
  );
}
