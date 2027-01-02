import { useState } from 'react';
import {
  ConnectError,
  type ConnectProblem,
  discover,
  type Installation,
} from '../src/core/installation';
import { useApp } from '../src/state/app';
import { useWords } from '../src/state/language';
import { appFetch, appVersion } from '../src/state/services';
import { Button, Field, Notice, Screen, Words } from '../src/ui/kit';

export default function Connect() {
  const { confirm } = useApp();
  const { t, toggle } = useWords();
  const [address, setAddress] = useState('');
  const [found, setFound] = useState<Installation | null>(null);
  const [problem, setProblem] = useState<ConnectProblem | null>(null);
  const [busy, setBusy] = useState(false);

  const connect = async () => {
    setBusy(true);
    setProblem(null);
    try {
      setFound(await discover(appFetch, address, appVersion()));
    } catch (error) {
      setProblem(error instanceof ConnectError ? error.problem : 'unreachable');
    } finally {
      setBusy(false);
    }
  };

  if (found !== null) {
    return (
      <Screen>
        <Words kind="title">{t('confirmTitle')}</Words>
        <Words kind="display">{new URL(found.origin).host}</Words>
        <Words
          kind="note"
          tone="textMuted"
        >{`${t('signInAt')} ${new URL(found.issuer).host}`}</Words>
        <Button
          label={t('confirm')}
          disabled={busy}
          onPress={() => {
            setBusy(true);
            void confirm(found).finally(() => {
              setBusy(false);
            });
          }}
        />
        <Button
          quiet
          label={t('back')}
          onPress={() => {
            setFound(null);
          }}
        />
      </Screen>
    );
  }
  return (
    <Screen>
      <Words kind="title">{t('connectTitle')}</Words>
      <Words tone="textMuted">{t('connectHint')}</Words>
      <Field
        label={t('address')}
        value={address}
        onChangeText={setAddress}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        onSubmitEditing={() => void connect()}
      />
      {problem === null ? null : <Notice tone="critical">{t(`connect_${problem}`)}</Notice>}
      <Button
        label={t('connect')}
        disabled={busy || address.trim() === ''}
        onPress={() => void connect()}
      />
      <Button quiet label={t('language')} onPress={() => void toggle()} />
    </Screen>
  );
}
