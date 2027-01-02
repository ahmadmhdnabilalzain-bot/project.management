import { Stack } from 'expo-router';
import { useState } from 'react';
import { useApp } from '../src/state/app';
import { useWords } from '../src/state/language';
import { useUnsent } from '../src/state/use-sync';
import { Button, Notice, Row, Screen, Section } from '../src/ui/kit';

export default function Settings() {
  const { services, signOut } = useApp();
  const { t, toggle } = useWords();
  const { entries } = useUnsent();
  const [warned, setWarned] = useState(false);

  const leave = () => {
    if (entries.length > 0 && !warned) {
      setWarned(true);
      return;
    }
    void signOut();
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('settings') }} />
      <Section title={t('installation')}>
        <Row title={services === null ? '' : new URL(services.installation.origin).host} />
      </Section>
      <Button quiet label={t('language')} onPress={() => void toggle()} />
      {warned ? <Notice tone="critical">{t('signOutUnsent')}</Notice> : null}
      <Button quiet label={t(warned ? 'signOutAnyway' : 'signOut')} onPress={leave} />
    </Screen>
  );
}
