import { CameraView, useCameraPermissions } from 'expo-camera';
import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { useWords } from '../state/language';
import { Notice, Words } from '../ui/kit';
import { radius } from '../ui/theme';

export const canScan = true as boolean;

/** The camera, looking for one code. Nothing is photographed or kept. */
export function Scanner({ onRead }: { readonly onRead: (data: string) => void }) {
  const [permission, request] = useCameraPermissions();
  const { t } = useWords();
  // The camera reports a code many times a second; the first one counts.
  const read = useRef(false);

  useEffect(() => {
    if (permission !== null && !permission.granted && permission.canAskAgain) void request();
  }, [permission, request]);

  if (permission === null) return null;
  if (!permission.granted) {
    return permission.canAskAgain ? null : <Notice tone="critical">{t('scanNoCamera')}</Notice>;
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
