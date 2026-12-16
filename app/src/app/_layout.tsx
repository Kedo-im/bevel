import '../state/random';
import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { SpaceGrotesk_500Medium } from '@expo-google-fonts/space-grotesk/500Medium';
import { SpaceGrotesk_600SemiBold } from '@expo-google-fonts/space-grotesk/600SemiBold';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect } from 'react';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { DeviceProvider } from '../state/device';
import { MainColumn, Sidebar, useWide } from '../ui/Sidebar';
import { useColors } from '../ui/theme';

export default function RootLayout() {
  const colors = useColors();
  const wide = useWide();
  // The window behind the screens, seen during transitions and behind the keyboard.
  useEffect(() => {
    SystemUI.setBackgroundColorAsync(colors.bg).catch(() => {});
  }, [colors.bg]);
  const [loaded, error] = useFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold, SpaceGrotesk_500Medium, SpaceGrotesk_600SemiBold });
  if (!loaded && !error) return <View style={{ flex: 1, backgroundColor: colors.bg }} />;
  return (
    <SafeAreaProvider>
      <DeviceProvider>
        <StatusBar style={colors.scheme === 'light' ? 'dark' : 'light'} />
        {/* One tree for every width, so resizing across the breakpoint keeps the navigation. */}
        <View style={{ flex: 1, flexDirection: 'row', backgroundColor: colors.bg }}>
          {wide ? <Sidebar /> : null}
          <View style={{ flex: 1 }}>
            <MainColumn>
              <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg }, animation: wide ? 'none' : 'slide_from_right' }}>
                <Stack.Screen name="index" />
                <Stack.Screen name="pair" options={{ animation: 'fade' }} />
                <Stack.Screen name="chat/[id]" />
                <Stack.Screen name="device" />
                <Stack.Screen name="history" />
                <Stack.Screen name="library/index" />
                <Stack.Screen name="library/[id]" />
                <Stack.Screen name="library/category/[category]" />
                <Stack.Screen name="library/sort" />
                <Stack.Screen name="vault" />
                <Stack.Screen name="research" />
                <Stack.Screen name="reconnect" />
                <Stack.Screen name="services" />
              </Stack>
            </MainColumn>
          </View>
        </View>
      </DeviceProvider>
    </SafeAreaProvider>
  );
}
