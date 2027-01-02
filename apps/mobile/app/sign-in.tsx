import { useState } from 'react';
import { useApp } from '../src/state/app';
import { useWords } from '../src/state/language';
import { Button, Notice, Screen, Words } from '../src/ui/kit';

export default function SignIn() {
  const { services, signIn, signOut } = useApp();
  const { t } = useWords();
  const [failed, setFailed] = useState(false);

  const start = async () => {
    setFailed(false);
    try {
      setFailed(!(await signIn()));
    } catch {
      setFailed(true);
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
      {failed ? <Notice tone="critical">{t('signInFailed')}</Notice> : null}
      <Button label={t('signIn')} onPress={() => void start()} />
      <Button quiet label={t('back')} onPress={() => void signOut()} />
    </Screen>
  );
}
