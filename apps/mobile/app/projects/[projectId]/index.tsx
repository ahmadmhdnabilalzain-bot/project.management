import { blockerDirectorySchema, drawingPageSchema } from '@pm/contracts';
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import type { KeptDrawing } from '../../../src/core/drawings';
import { useSignedIn } from '../../../src/state/app';
import { useWords } from '../../../src/state/language';
import { useRead } from '../../../src/state/use-read';
import { Button, Row, Screen, Section, Words } from '../../../src/ui/kit';
import { Freshness } from '../../../src/ui/stale';

export default function Project() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  const signedIn = useSignedIn();
  const { t, language } = useWords();
  const register = useRead(`/v1/projects/${projectId}/drawings?limit=100`, drawingPageSchema);
  // Read now so that a blocker can be written later without a signal.
  useRead(`/v1/projects/${projectId}/blocker-choices`, blockerDirectorySchema);
  const [kept, setKept] = useState<KeptDrawing[]>([]);
  const drawings = signedIn?.services.drawings;

  useFocusEffect(
    useCallback(() => {
      void drawings?.list().then((all) => {
        setKept(all.filter((one) => one.projectId === projectId));
      });
    }, [drawings, projectId]),
  );

  const project = signedIn?.me.projects.find((one) => one.projectId === projectId);
  const open = (drawingId: string) => {
    router.push({ pathname: '/drawings/[drawingId]', params: { drawingId, projectId } });
  };
  return (
    <Screen>
      <Stack.Screen options={{ title: project?.code ?? '' }} />
      <Words kind="title">{project?.name ?? ''}</Words>
      <Button
        label={t('newBlocker')}
        onPress={() => {
          router.push({ pathname: '/projects/[projectId]/blocker', params: { projectId } });
        }}
      />
      {kept.length === 0 ? null : (
        <Section title={t('kept')}>
          {kept.map((one) => (
            <Row
              key={one.drawingId}
              title={`${one.ref} · ${one.code}`}
              note={one.superseded ? t('superseded') : one.title}
              mark={one.superseded ? 'critical' : undefined}
              onPress={() => {
                open(one.drawingId);
              }}
            />
          ))}
        </Section>
      )}
      <Section title={t('drawings')}>
        <Freshness loaded={register} />
        {register.state === 'ready' && register.value.data.length === 0 ? (
          <Words tone="textMuted">{t('noDrawings')}</Words>
        ) : null}
        {register.state === 'ready'
          ? register.value.data.map((one) => (
              <Row
                key={one.id}
                title={`${one.ref} · ${one.currentRevision?.code ?? '—'}`}
                note={
                  (language === 'ar' ? one.titleAr : one.titleEn) ??
                  one.titleEn ??
                  one.titleAr ??
                  ''
                }
                onPress={() => {
                  open(one.id);
                }}
              />
            ))
          : null}
      </Section>
    </Screen>
  );
}
