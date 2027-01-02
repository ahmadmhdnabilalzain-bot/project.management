import { type ReactNode, useEffect, useSyncExternalStore } from 'react';
import { AppState, BackHandler, Platform, StyleSheet, View } from 'react-native';
import { useApp } from '../state/app';
import { useWords } from '../state/language';
import { useScreenLock } from '../state/use-screen-lock';
import { Button, Words } from './kit';
import { SignOut } from './sign-out';
import { space, usePalette } from './theme';

const followAppState = (changed: () => void) => {
  const subscription = AppState.addEventListener('change', changed);
  return () => {
    subscription.remove();
  };
};
const isInFront = () => AppState.currentState === 'active';

/**
 * Covers the signed-in app until the phone accepts the person, and whenever it is not in front, so
 * that the app switcher shows nothing. The screens are hidden, not removed: what was being written
 * is still there afterwards. Nothing is presented over them, so nothing else on screen can keep the
 * cover from appearing.
 */
export function LockGate({ children }: { readonly children: ReactNode }) {
  const { phase, services } = useApp();
  const { t } = useWords();
  const palette = usePalette();
  const lock = services?.lock;
  const state = useScreenLock(lock);
  const inFront = useSyncExternalStore(followAppState, isInFront);
  const isCovered = phase === 'ready' && (state !== 'open' || !inFront);

  // Asked once as it locks; after that the person presses the button.
  useEffect(() => {
    if (phase === 'ready' && state === 'locked') void lock?.unlock(t('unlockPrompt'));
  }, [phase, state, lock, t]);

  // The back button must not move through screens nobody can see.
  useEffect(() => {
    if (!isCovered || Platform.OS !== 'android') return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => {
      subscription.remove();
    };
  }, [isCovered]);

  return (
    <>
      <View style={isCovered ? styles.hidden : styles.app}>{children}</View>
      {isCovered ? (
        <View style={[styles.cover, { backgroundColor: palette.canvas }]}>
          {state === 'locked' ? (
            <Ask title={t('lockedTitle')} hint={t('lockedHint')}>
              <Button label={t('unlock')} onPress={() => void lock?.unlock(t('unlockPrompt'))} />
            </Ask>
          ) : null}
          {state === 'no-lock' ? (
            <Ask title={t('noLockTitle')} hint={t('noLockHint')}>
              <Button label={t('retry')} onPress={() => void lock?.comeBack()} />
              <SignOut />
            </Ask>
          ) : null}
        </View>
      ) : null}
    </>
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
  app: { flex: 1 },
  hidden: { display: 'none' },
  cover: { flex: 1, justifyContent: 'center', paddingHorizontal: space.l },
  ask: { gap: space.m, width: '100%', maxWidth: 400, alignSelf: 'center' },
});
