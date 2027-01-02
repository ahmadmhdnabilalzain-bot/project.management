import { useEffect } from 'react';
import { Modal } from 'react-native';
import { useApp } from '../state/app';
import { useWords } from '../state/language';
import { useScreenLock } from '../state/use-screen-lock';
import { Button, Screen, Section, Words } from './kit';

/**
 * Covers the signed-in app until the phone accepts the person. The screens stay mounted under it,
 * so what was being written is still there afterwards.
 */
export function LockGate() {
  const { phase, services } = useApp();
  const { t } = useWords();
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
      <Screen>
        {state === 'locked' ? (
          <Section title={t('lockedTitle')}>
            <Words>{t('lockedHint')}</Words>
            <Button label={t('unlock')} onPress={() => void lock?.unlock(t('unlockPrompt'))} />
          </Section>
        ) : null}
        {state === 'no-lock' ? (
          <Section title={t('noLockTitle')}>
            <Words>{t('noLockHint')}</Words>
            <Button label={t('retry')} onPress={() => void lock?.comeBack()} />
          </Section>
        ) : null}
      </Screen>
    </Modal>
  );
}
