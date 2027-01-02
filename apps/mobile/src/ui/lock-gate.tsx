import { type ReactNode, useEffect } from 'react';
import { Modal, StyleSheet, View } from 'react-native';
import { useApp } from '../state/app';
import { useWords } from '../state/language';
import { useScreenLock } from '../state/use-screen-lock';
import { Button, Words } from './kit';
import { space, usePalette } from './theme';

/**
 * Covers the signed-in app until the phone accepts the person. The screens stay mounted under it,
 * so what was being written is still there afterwards.
 */
export function LockGate() {
  const { phase, services } = useApp();
  const { t } = useWords();
  const palette = usePalette();
  const lock = services?.lock;
  const state = useScreenLock(lock);
  const isCovered = phase === 'ready' && state !== 'open';

  // Asked once as it locks; after that the person presses the button.
  useEffect(() => {
    if (phase === 'ready' && state === 'locked') void lock?.unlock(t('unlockPrompt'));
  }, [phase, state, lock, t]);

  return (
    // The back button does not close it.
    <Modal visible={isCovered} animationType="none" onRequestClose={() => undefined}>
      <View style={[styles.cover, { backgroundColor: palette.canvas }]}>
        {state === 'locked' ? (
          <Ask title={t('lockedTitle')} hint={t('lockedHint')}>
            <Button label={t('unlock')} onPress={() => void lock?.unlock(t('unlockPrompt'))} />
          </Ask>
        ) : null}
        {state === 'no-lock' ? (
          <Ask title={t('noLockTitle')} hint={t('noLockHint')}>
            <Button label={t('retry')} onPress={() => void lock?.comeBack()} />
          </Ask>
        ) : null}
      </View>
    </Modal>
  );
}

function Ask({
  title,
  hint,
  children,
}: {
  readonly title: string;
  readonly hint: string;
  readonly children: ReactNode;
}) {
  return (
    <View style={styles.ask}>
      <Words kind="title">{title}</Words>
      <Words tone="textMuted">{hint}</Words>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  cover: { flex: 1, justifyContent: 'center', paddingHorizontal: space.l },
  ask: { gap: space.m, width: '100%', maxWidth: 400, alignSelf: 'center' },
});
