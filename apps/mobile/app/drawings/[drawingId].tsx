import { Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { ApiError } from '../../src/core/api';
import { OfflineError } from '../../src/core/session';
import type { HeldSheet, Sheet } from '../../src/core/drawings';
import { latest } from '../../src/core/latest';
import { useSignedIn } from '../../src/state/app';
import { useWords } from '../../src/state/language';
import type { Services } from '../../src/state/services';
import { Button, Notice, Screen, Words } from '../../src/ui/kit';
import SheetView from '../../src/ui/sheet';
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
  const [kept, setKept] = useState<HeldSheet | null>(null);
  /** Looked at with a signal, and not kept. */
  const [viewed, setViewed] = useState<Sheet | null>(null);
  const [problem, setProblem] = useState<Problem>(null);
  const [busy, setBusy] = useState(false);
  const reads = useRef(latest()).current;

  const show = useCallback(async () => {
    const wanted = reads.begin();
    const found = (await services?.drawings.open(drawingId)) ?? null;
    if (wanted()) setKept(found);
  }, [services, drawingId, reads]);
  useEffect(() => {
    void show();
    // A refresh may replace or remove the sheet while it is on screen.
    return services?.drawings.subscribe(() => void show());
  }, [services, show]);

  const attempt = async (work: (current: Services) => Promise<void>) => {
    if (services === undefined) return;
    setBusy(true);
    setProblem(null);
    try {
      await work(services);
    } catch (error) {
      setProblem(problemOf(error));
    } finally {
      setBusy(false);
    }
  };
  const keep = () =>
    attempt(async ({ api, drawings }) => {
      await drawings.keep(api, projectId, drawingId);
      // The kept copy is what shows now; if it is later removed, no earlier look comes back.
      setViewed(null);
      await show();
    });
  const view = () =>
    attempt(async ({ api, drawings }) => {
      setViewed(await drawings.view(api, projectId, drawingId));
    });

  const remove = async () => {
    await services?.drawings.remove(drawingId);
    setViewed(null);
  };
  const sheet = kept ?? viewed;

  return (
    <Screen>
      <Stack.Screen options={{ title: sheet?.kept.ref ?? '' }} />
      {problem === null ? null : <Notice tone="critical">{t(problem)}</Notice>}
      {kept === null ? (
        <>
          <Button label={t('keep')} disabled={busy} onPress={() => void keep()} />
          <Button quiet label={t('view')} disabled={busy} onPress={() => void view()} />
        </>
      ) : null}
      {sheet === null ? null : (
        <>
          {sheet.kept.superseded ? <Notice tone="critical">{t('superseded')}</Notice> : null}
          <View>
            <Words kind="strong">{sheet.kept.title}</Words>
            <Words kind="note" tone="textMuted">
              {`${t('revision')} ${sheet.kept.code} · ${t('checked')} ${time(sheet.kept.checkedAt, language)}`}
            </Words>
          </View>
          {sheet.base64 === null ? (
            <Notice tone="critical">{t('sheetLocked')}</Notice>
          ) : (
            <SheetView
              base64={sheet.base64}
              contentType={sheet.kept.contentType}
              dom={{ style: { height: 520 }, scrollEnabled: true }}
            />
          )}
          {kept === null ? null : (
            <Button quiet label={t('removeKept')} onPress={() => void remove()} />
          )}
        </>
      )}
    </Screen>
  );
}
