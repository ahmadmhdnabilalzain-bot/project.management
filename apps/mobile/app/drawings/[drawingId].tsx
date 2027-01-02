import { Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { ApiError } from '../../src/core/api';
import { OfflineError } from '../../src/core/session';
import type { KeptDrawing } from '../../src/core/drawings';
import { useSignedIn } from '../../src/state/app';
import { useWords } from '../../src/state/language';
import { Button, Notice, Screen, Words } from '../../src/ui/kit';
import Sheet from '../../src/ui/sheet';
import { time } from '../../src/ui/stale';

type Problem = 'mayNotKeep' | 'noSignal' | 'notKept' | null;

function problemOf(error: unknown): Problem {
  if (error instanceof OfflineError) return 'noSignal';
  return error instanceof ApiError && error.status === 403 ? 'mayNotKeep' : 'notKept';
}

export default function Drawing() {
  const { drawingId, projectId } = useLocalSearchParams<{
    drawingId: string;
    projectId: string;
  }>();
  const services = useSignedIn()?.services;
  const { t, language } = useWords();
  const [sheet, setSheet] = useState<{ kept: KeptDrawing; base64: string } | null>(null);
  const [problem, setProblem] = useState<Problem>(null);
  const [busy, setBusy] = useState(false);

  const show = useCallback(
    () =>
      (services?.drawings.open(drawingId) ?? Promise.resolve(null)).then((found) => {
        setSheet(found);
      }),
    [services, drawingId],
  );
  useEffect(() => {
    void show();
  }, [show]);

  const keep = async () => {
    if (services === undefined) return;
    setBusy(true);
    setProblem(null);
    try {
      await services.drawings.keep(services.api, projectId, drawingId);
      await show();
    } catch (error) {
      setProblem(problemOf(error));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    await services?.drawings.remove(drawingId);
    setSheet(null);
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: sheet?.kept.ref ?? '' }} />
      {problem === null ? null : <Notice tone="critical">{t(problem)}</Notice>}
      {sheet === null ? (
        <Button label={t('keep')} disabled={busy} onPress={() => void keep()} />
      ) : (
        <>
          {sheet.kept.superseded ? <Notice tone="critical">{t('superseded')}</Notice> : null}
          <View>
            <Words kind="strong">{sheet.kept.title}</Words>
            <Words kind="note" tone="textMuted">
              {`${t('revision')} ${sheet.kept.code} · ${t('checked')} ${time(sheet.kept.checkedAt, language)}`}
            </Words>
          </View>
          <Sheet
            base64={sheet.base64}
            contentType={sheet.kept.contentType}
            dom={{ style: { height: 520 }, scrollEnabled: true }}
          />
          <Button quiet label={t('removeKept')} onPress={() => void remove()} />
        </>
      )}
    </Screen>
  );
}
