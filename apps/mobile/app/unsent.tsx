import { Stack } from 'expo-router';
import { Fragment, useState } from 'react';
import { PHOTO_REFUSED } from '../src/core/outbox';
import { useSignedIn } from '../src/state/app';
import { useWords } from '../src/state/language';
import { useUnsent } from '../src/state/use-sync';
import { Button, Row, Screen, Words } from '../src/ui/kit';
import { time } from '../src/ui/stale';

export default function Unsent() {
  const signedIn = useSignedIn();
  const { t, language } = useWords();
  const { entries, unreadable, reload } = useUnsent();
  /** Discarding loses work, so it takes a second press. */
  const [chosen, setChosen] = useState<string | null>(null);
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

  const discardUnreadable = (id: string) => {
    if (signedIn?.writer == null) return;
    void signedIn.services.outbox.discardUnreadable(signedIn.writer, id).then(reload);
  };
  /** One more press on the same row takes the choice back. */
  const choose = (id: string) => {
    setChosen((current) => (current === id ? null : id));
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('unsent') }} />
      {entries.length + unreadable.length === 0 ? (
        <Words tone="textMuted">{t('unsentNone')}</Words>
      ) : null}
      {unreadable.map((id) => (
        <Fragment key={id}>
          <Row
            title={t('unreadable')}
            note={t('unreadableNote')}
            mark="critical"
            onPress={() => {
              choose(id);
            }}
          />
          {chosen === id ? (
            <Button
              quiet
              label={t('discard')}
              onPress={() => {
                discardUnreadable(id);
              }}
            />
          ) : null}
        </Fragment>
      ))}
      {entries.map((entry) => (
        <Fragment key={entry.id}>
          <Row
            title={title(entry.request)}
            note={
              entry.refused === null
                ? `${t('waitingToSend')} · ${time(entry.writtenAt, language)}`
                : `${t('refused')}: ${entry.refused === PHOTO_REFUSED ? t('photoRefused') : entry.refused}`
            }
            mark={entry.refused === null ? 'now' : 'critical'}
            onPress={() => {
              choose(entry.id);
            }}
          />
          {chosen === entry.id ? (
            <Button
              quiet
              label={t('discard')}
              onPress={() => {
                discard(entry.id);
              }}
            />
          ) : null}
        </Fragment>
      ))}
      {entries.some((entry) => entry.refused === null) ? (
        <Button label={t('sendNow')} onPress={sendNow} />
      ) : null}
    </Screen>
  );
}
