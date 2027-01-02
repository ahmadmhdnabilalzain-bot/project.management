import { CameraView, useCameraPermissions } from 'expo-camera';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { cameraStep, oneAsk } from '../core/camera';
import { useWords } from '../state/language';
import { Button, Notice, Words } from '../ui/kit';
import { radius } from '../ui/theme';

export const canScan = true as boolean;

/** The camera, looking for one code. Nothing is photographed or kept. */
export function Scanner({ onRead }: { readonly onRead: (data: string) => void }) {
  const [permission, request] = useCameraPermissions();
  const { t } = useWords();
  // The camera reports a code many times a second; the first one counts.
  const read = useRef(false);

  const [answered, setAnswered] = useState(false);
  const [ask] = useState(() =>
    oneAsk(() => {
      setAnswered(true);
    }),
  );
  const step = cameraStep(permission, answered);

  useEffect(() => {
    if (step === 'ask') ask(request);
  }, [step, ask, request]);

  if (step === 'wait' || step === 'ask') return null;
  if (step !== 'scan') {
    return (
      <>
        <Notice tone="critical">{t('scanNoCamera')}</Notice>
        {step === 'refused' && (
          <Button label={t('scanAskAgain')} quiet onPress={() => void request()} />
        )}
      </>
    );
  }
  return (
    <>
      <Words tone="textMuted">{t('scanHint')}</Words>
      <View style={styles.frame}>
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={({ data }) => {
            if (read.current) return;
            read.current = true;
            onRead(data);
          }}
        />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  frame: { aspectRatio: 1, borderRadius: radius.sheet, overflow: 'hidden' },
});
