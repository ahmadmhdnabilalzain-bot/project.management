import { notificationListSchema } from '@pm/contracts';
import { Stack } from 'expo-router';
import { useSignedIn } from '../src/state/app';
import { useWords } from '../src/state/language';
import { useList } from '../src/state/use-read';
import { Button, Row, Screen, Words } from '../src/ui/kit';
import { Freshness, time } from '../src/ui/stale';

export default function Bell() {
  const signedIn = useSignedIn();
  const { t, language } = useWords();
  const list = useList(
    `/v1/me/notifications?limit=50&language=${language}`,
    notificationListSchema,
  );

  const read = async (id: string) => {
    try {
      await signedIn?.services.api.call(`/v1/me/notifications/${id}/read`, null, {
        method: 'POST',
      });
      list.reload();
    } catch {
      // Marking as read waits for a signal; the list says how old it is.
    }
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('bell') }} />
      <Freshness loaded={list} />
      {list.state === 'ready' && list.value.data.length === 0 && list.more === undefined ? (
        <Words tone="textMuted">{t('noNotifications')}</Words>
      ) : null}
      {list.state === 'ready'
        ? list.value.data.map((one) => (
            <Row
              key={one.id}
              title={one.title}
              note={`${one.record.reference} — ${one.record.projectName}`}
              mark={one.readAt === null ? 'now' : undefined}
              trailing={time(Date.parse(one.createdAt), language)}
              onPress={one.readAt === null ? () => void read(one.id) : undefined}
            />
          ))
        : null}
      {list.more === undefined ? null : <Button quiet label={t('more')} onPress={list.more} />}
    </Screen>
  );
}
