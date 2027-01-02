import { useRef, useState } from 'react';
import { WrongAddressError } from '../src/core/session';
import { useApp } from '../src/state/app';
import { useWords } from '../src/state/language';
import { useLeave } from '../src/state/use-leave';
import { Button, Notice, Screen, Words } from '../src/ui/kit';

export default function SignIn() {
  const { services, signIn, unended } = useApp();
  // Unsent work can be waiting here for the person whose sign-in ran out.
  const { warned, leave } = useLeave();
  const { t } = useWords();
  const [failed, setFailed] = useState<'signInFailed' | 'signInWrongAddress' | null>(null);

  // The ref refuses a second tap before the button is drawn again.
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);

  const start = async () => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setFailed(null);
    try {
      if (!(await signIn())) setFailed('signInFailed');
    } catch (error) {
      setFailed(error instanceof WrongAddressError ? 'signInWrongAddress' : 'signInFailed');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Words kind="title">{t('signInTitle')}</Words>
      {services === null ? null : (
        <Words kind="strong" tone="textMuted">
          {new URL(services.installation.origin).host}
        </Words>
      )}
      <Words tone="textMuted">{t('signInHint')}</Words>
      {unended > 0 ? <Notice tone="critical">{t('signOutWaiting')}</Notice> : null}
      {failed === null ? null : <Notice tone="critical">{t(failed)}</Notice>}
      <Button label={t('signIn')} onPress={() => void start()} disabled={busy} />
      {warned ? <Notice tone="critical">{t('signOutUnsent')}</Notice> : null}
      <Button quiet label={t(warned ? 'signOutAnyway' : 'back')} onPress={leave} />
    </Screen>
  );
}
