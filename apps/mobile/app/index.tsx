import { ActivityIndicator, View } from 'react-native';
import { usePalette } from '../src/ui/theme';

/** Shown while the app reads what it keeps; the layout then sends the person on. */
export default function Start() {
  const palette = usePalette();
  return (
    <View style={{ flex: 1, justifyContent: 'center', backgroundColor: palette.canvas }}>
      <ActivityIndicator color={palette.text} />
    </View>
  );
}
