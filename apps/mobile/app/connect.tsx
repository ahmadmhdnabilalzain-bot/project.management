import { useState } from 'react';
import {
  addressFromScan,
  ConnectError,
  type ConnectProblem,
  discover,
  type Installation,
} from '../src/core/installation';
import { warn } from '../src/platform/log';
import { canScan, Scanner } from '../src/platform/scanner';
import { useApp } from '../src/state/app';
import { useWords } from '../src/state/language';
import { appFetch, appVersion } from '../src/state/services';
import { Button, Field, Notice, Screen, Words } from '../src/ui/kit';

export default function Connect() {
  const { confirm, unended } = useApp();
  const { t, toggle } = useWords();
  const [address, setAddress] = useState('');
  const [found, setFound] = useState<Installation | null>(null);
  const [problem, setProblem] = useState<ConnectProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const [notSaved, setNotSaved] = useState(false);
  const [scanning, setScanning] = useState(false);

  const connect = async (toAddress: () => string) => {
    setBusy(true);
    setProblem(null);
    try {
      setFound(await discover(appFetch, toAddress(), appVersion()));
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
        {notSaved ? <Notice tone="critical">{t('connectNotSaved')}</Notice> : null}
        <Button
          label={t('confirm')}
          disabled={busy}
          onPress={() => {
            setBusy(true);
            setNotSaved(false);
            void confirm(found)
              .catch((error: unknown) => {
                warn('The installation could not be kept', error);
                setNotSaved(true);
              })
              .finally(() => {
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
  if (scanning) {
    return (
      <Screen>
        <Words kind="title">{t('scan')}</Words>
        <Scanner
          onRead={(data) => {
            setScanning(false);
            void connect(() => addressFromScan(data));
          }}
        />
        <Button
          quiet
          label={t('scanStop')}
          onPress={() => {
            setScanning(false);
          }}
        />
      </Screen>
    );
  }
  return (
    <Screen>
      <Words kind="title">{t('connectTitle')}</Words>
      <Words tone="textMuted">{t('connectHint')}</Words>
      {unended > 0 ? <Notice tone="critical">{t('signOutWaiting')}</Notice> : null}
      <Field
        label={t('address')}
        value={address}
        onChangeText={setAddress}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        onSubmitEditing={() => void connect(() => address)}
      />
      {problem === null ? null : <Notice tone="critical">{t(`connect_${problem}`)}</Notice>}
      <Button
        label={t('connect')}
        disabled={busy || address.trim() === ''}
        onPress={() => void connect(() => address)}
      />
      {canScan ? (
        <Button
          quiet
          label={t('scan')}
          disabled={busy}
          onPress={() => {
            setProblem(null);
            setScanning(true);
          }}
        />
      ) : null}
      <Button quiet label={t('language')} onPress={() => void toggle()} />
    </Screen>
  );
}
