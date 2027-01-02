import { useState } from 'react';
import { WrongAddressError } from '../src/core/session';
import { useApp } from '../src/state/app';
import { useWords } from '../src/state/language';
import { Button, Notice, Screen, Words } from '../src/ui/kit';

export default function SignIn() {
  const { services, signIn, signOut } = useApp();
  const { t } = useWords();
  const [failed, setFailed] = useState<'signInFailed' | 'signInWrongAddress' | null>(null);

  const start = async () => {
    setFailed(null);
    try {
      if (!(await signIn())) setFailed('signInFailed');
    } catch (error) {
      setFailed(error instanceof WrongAddressError ? 'signInWrongAddress' : 'signInFailed');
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
      {failed === null ? null : <Notice tone="critical">{t(failed)}</Notice>}
      <Button label={t('signIn')} onPress={() => void start()} />
      <Button quiet label={t('back')} onPress={() => void signOut()} />
    </Screen>
  );
}
