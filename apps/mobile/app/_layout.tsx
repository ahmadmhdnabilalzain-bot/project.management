import { Alexandria_400Regular, Alexandria_500Medium } from '@expo-google-fonts/alexandria';
import { Inter_400Regular, Inter_500Medium } from '@expo-google-fonts/inter';
import { useFonts } from 'expo-font';
import { Redirect, Stack, usePathname } from 'expo-router';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SIGNED_IN_SCREENS } from '../src/core/routes';
import { AppProvider, useApp } from '../src/state/app';
import { LanguageProvider } from '../src/state/language';
import { useSync } from '../src/state/use-sync';
import { finishSignInWindow } from '../src/platform/sign-in';
import { LockGate } from '../src/ui/lock-gate';
import { usePalette } from '../src/ui/theme';
import { useWords } from '../src/state/language';

finishSignInWindow();

/** Each phase has one place to be; a screen never has to ask whether it may be shown. */
const HOME_OF = { failed: '/', connect: '/connect', 'sign-in': '/sign-in' } as const;
const OUTSIDE = new Set<string>(['/', '/connect', '/sign-in', '/callback']);

function Screens() {
  const { phase } = useApp();
  const path = usePathname();
  const palette = usePalette();
  const { language } = useWords();
  useSync();

  // `/callback` too: Android opens it as a screen, and nothing else would leave it.
  const signedOut = phase === 'starting' || phase === 'ready' ? null : HOME_OF[phase];
  const away =
    signedOut !== null && path !== signedOut
      ? signedOut
      : phase === 'ready' && OUTSIDE.has(path)
        ? '/home'
        : null;
  // The redirect stands beside the navigator, never in its place: without its navigator the router
  // rebuilds the layout, and with it the services, whose second sign-in can end the first one.
  return (
    <>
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
      >
        <Stack.Protected guard={phase === 'ready'}>
          {SIGNED_IN_SCREENS.map((name) => (
            <Stack.Screen key={name} name={name} />
          ))}
        </Stack.Protected>
      </Stack>
      {away === null ? null : <Redirect href={away} />}
    </>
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
          <LockGate>
            <Screens />
          </LockGate>
        </AppProvider>
      </LanguageProvider>
    </SafeAreaProvider>
  );
}
