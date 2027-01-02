import { Stack } from 'expo-router';
import { useSignedIn } from '../src/state/app';
import { useWords } from '../src/state/language';
import { useUnsent } from '../src/state/use-sync';
import { Button, Row, Screen, Words } from '../src/ui/kit';
import { time } from '../src/ui/stale';

export default function Unsent() {
  const signedIn = useSignedIn();
  const { t, language } = useWords();
  const { entries, reload } = useUnsent();
  const title = ({ titleEn, titleAr }: Record<string, unknown>) =>
    [titleEn, titleAr].find((one) => typeof one === 'string') ?? '';

  const sendNow = () => {
    if (signedIn?.writer == null) return;
    void signedIn.services.outbox.send(signedIn.services.api, signedIn.writer).then(reload);
  };
  const discard = (id: string) => {
    if (signedIn?.writer == null) return;
    void signedIn.services.outbox.discard(signedIn.writer, id).then(reload);
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('unsent') }} />
      {entries.length === 0 ? <Words tone="textMuted">{t('unsentNone')}</Words> : null}
      {entries.map((entry) => (
        <Row
          key={entry.id}
          title={title(entry.request)}
          note={
            entry.refused === null
              ? `${t('waitingToSend')} · ${time(entry.writtenAt, language)}`
              : `${t('refused')}: ${entry.refused} · ${t('discard')}`
          }
          mark={entry.refused === null ? 'now' : 'critical'}
          onPress={
            entry.refused === null
              ? undefined
              : () => {
                  discard(entry.id);
                }
          }
        />
      ))}
      {entries.some((entry) => entry.refused === null) ? (
        <Button label={t('sendNow')} onPress={sendNow} />
      ) : null}
    </Screen>
  );
}
