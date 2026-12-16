import '../state/random';
import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { SpaceGrotesk_500Medium } from '@expo-google-fonts/space-grotesk/500Medium';
import { SpaceGrotesk_600SemiBold } from '@expo-google-fonts/space-grotesk/600SemiBold';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { DeviceProvider } from '../state/device';
import { colors } from '../ui/theme';

export default function RootLayout() {
  const [loaded, error] = useFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold, SpaceGrotesk_500Medium, SpaceGrotesk_600SemiBold });
  if (!loaded && !error) return <View style={{ flex: 1, backgroundColor: colors.bg }} />;
  return (
    <SafeAreaProvider>
      <DeviceProvider>
        <StatusBar style="light" />
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg }, animation: 'slide_from_right' }}>
          <Stack.Screen name="index" />
          <Stack.Screen name="pair" options={{ animation: 'fade' }} />
          <Stack.Screen name="chat/[id]" />
          <Stack.Screen name="device" />
          <Stack.Screen name="history" />
          <Stack.Screen name="library/index" />
          <Stack.Screen name="library/[id]" />
          <Stack.Screen name="vault" />
          <Stack.Screen name="research" />
          <Stack.Screen name="reconnect" />
          <Stack.Screen name="services" />
        </Stack>
      </DeviceProvider>
    </SafeAreaProvider>
  );
}
