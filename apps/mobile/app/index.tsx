import { ActivityIndicator, View } from 'react-native';
import { useApp } from '../src/state/app';
import { useWords } from '../src/state/language';
import { Button, Notice, Screen } from '../src/ui/kit';
import { usePalette } from '../src/ui/theme';

/** Shown while the app reads what it keeps; the layout then sends the person on. */
export default function Start() {
  const { phase, retry } = useApp();
  const { t } = useWords();
  const palette = usePalette();
  if (phase === 'failed') {
    return (
      <Screen>
        <Notice tone="critical">{t('startFailed')}</Notice>
        <Button label={t('retry')} onPress={retry} />
      </Screen>
    );
  }
  return (
    <View style={{ flex: 1, justifyContent: 'center', backgroundColor: palette.canvas }}>
      <ActivityIndicator color={palette.text} />
    </View>
  );
}
