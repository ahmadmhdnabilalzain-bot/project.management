import { Stack } from 'expo-router';
import { useApp } from '../src/state/app';
import { useWords } from '../src/state/language';
import { Button, Row, Screen, Section } from '../src/ui/kit';
import { SignOut } from '../src/ui/sign-out';

export default function Settings() {
  const { services } = useApp();
  const { t, toggle } = useWords();

  return (
    <Screen>
      <Stack.Screen options={{ title: t('settings') }} />
      <Section title={t('installation')}>
        <Row title={services === null ? '' : new URL(services.installation.origin).host} />
      </Section>
      <Button quiet label={t('language')} onPress={() => void toggle()} />
      <SignOut />
    </Screen>
  );
}
