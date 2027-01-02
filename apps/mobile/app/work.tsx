import { workItemListSchema } from '@pm/contracts';
import { Stack } from 'expo-router';
import { useWords } from '../src/state/language';
import { useList } from '../src/state/use-read';
import { Button, Screen, Words } from '../src/ui/kit';
import { Freshness } from '../src/ui/stale';
import { WorkRow } from '../src/ui/work-row';

export default function MyWork() {
  const { t, language } = useWords();
  const work = useList(`/v1/me/work-items?limit=50&language=${language}`, workItemListSchema);
  return (
    <Screen>
      <Stack.Screen options={{ title: t('myWork') }} />
      <Freshness loaded={work} />
      {work.state === 'ready' && work.value.data.length === 0 && work.more === undefined ? (
        <Words tone="textMuted">{t('nothingWaits')}</Words>
      ) : null}
      {work.state === 'ready'
        ? work.value.data.map((item) => <WorkRow key={item.id} item={item} />)
        : null}
      {work.more === undefined ? null : <Button quiet label={t('more')} onPress={work.more} />}
    </Screen>
  );
}
