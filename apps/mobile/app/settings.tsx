import { Stack } from 'expo-router';
import { useApp } from '../src/state/app';
import { useWords } from '../src/state/language';
import { useLeave } from '../src/state/use-leave';
import { Button, Notice, Row, Screen, Section } from '../src/ui/kit';

export default function Settings() {
  const { services } = useApp();
  const { t, toggle } = useWords();
  const { warned, leave } = useLeave();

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
