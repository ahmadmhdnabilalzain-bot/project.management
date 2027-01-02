import { Alexandria_400Regular, Alexandria_500Medium } from '@expo-google-fonts/alexandria';
import { Inter_400Regular, Inter_500Medium } from '@expo-google-fonts/inter';
import { useFonts } from 'expo-font';
import { Redirect, Stack, usePathname } from 'expo-router';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppProvider, useApp } from '../src/state/app';
import { LanguageProvider } from '../src/state/language';
import { useSync } from '../src/state/use-sync';
import { finishSignInWindow } from '../src/platform/sign-in';
import { LockGate } from '../src/ui/lock-gate';
import { usePalette } from '../src/ui/theme';
import { useWords } from '../src/state/language';

finishSignInWindow();

/** Each phase has one place to be; a screen never has to ask whether it may be shown. */
const HOME_OF = { connect: '/connect', 'sign-in': '/sign-in' } as const;
const OUTSIDE = new Set<string>(['/', '/connect', '/sign-in', '/callback']);

function Screens() {
  const { phase } = useApp();
  const path = usePathname();
  const palette = usePalette();
  const { language } = useWords();
  useSync();

  // `/callback` too: Android opens it as a screen, and nothing else would leave it.
  if ((phase === 'connect' || phase === 'sign-in') && path !== HOME_OF[phase]) {
    return <Redirect href={HOME_OF[phase]} />;
  }
  if (phase === 'ready' && OUTSIDE.has(path)) return <Redirect href="/home" />;
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: palette.canvas },
        headerTintColor: palette.text,
        headerTitleStyle: {
          fontFamily: language === 'ar' ? 'Alexandria_500Medium' : 'Inter_500Medium',
        },
        headerShadowVisible: false,
        headerBackButtonDisplayMode: 'minimal',
        contentStyle: { backgroundColor: palette.canvas },
        title: '',
      }}
    />
  );
}

export default function Layout() {
  const [fontsLoaded] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Alexandria_400Regular,
    Alexandria_500Medium,
  });
  if (!fontsLoaded) return null;
  return (
    <SafeAreaProvider>
      <LanguageProvider>
        <AppProvider>
          <Screens />
          <LockGate />
        </AppProvider>
      </LanguageProvider>
    </SafeAreaProvider>
  );
}
