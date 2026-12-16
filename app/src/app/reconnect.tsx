import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { Redirect, router } from 'expo-router';
import { useRef, useState } from 'react';
import { ActivityIndicator, Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { isValidHost, parsePairUri } from '../api/pairing';
import { useDevice } from '../state/device';
import { BackIcon } from '../ui/Icons';
import { Button, IconButton, Notice } from '../ui/kit';
import { fonts, makeStyles, radius, useColors, useType } from '../ui/theme';

/** Takes only the address from the Bevel's QR code. The phone stays paired and the code isn't used. */
export default function Reconnect() {
  const colors = useColors();
  const styles = useStyles();
  const type = useType();
  const { ready, saved, changeAddress } = useDevice();
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const scanning = useRef(true);

  if (!ready) return <View style={styles.fill} />;
  if (!saved) return <Redirect href="/pair" />;
  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  const onScan = async ({ data }: BarcodeScanningResult) => {
    if (!scanning.current) return;
    scanning.current = false;
    const t = parsePairUri(data);
    if (!t || !isValidHost(t.host)) setError('That QR code isn’t from a Bevel.');
    else if (t.id && t.id !== saved.id) setError(`That’s a different Bevel${t.name ? ` (${t.name})` : ''}. Scan the code shown by ${saved.name}.`);
    else {
      setError(null);
      setBusy(`Connecting to ${t.host}…`);
      try {
        await changeAddress(t.host, t.port);
        router.replace('/');
        return;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'That didn’t connect.');
      } finally {
        setBusy(null);
      }
    }
    // A moment to read the message before the camera tries again.
    setTimeout(() => (scanning.current = true), 2500);
  };

  return (
    <View style={styles.fill}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <IconButton label="Back" onPress={back}>
          <BackIcon />
        </IconButton>
        <Text style={styles.title} accessibilityRole="header">
          Scan to reconnect
        </Text>
        <View style={{ width: 44 }} />
      </View>
      <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 24 }]}>
        <Text style={type.body}>Scan the QR code shown by {saved.name}. On a test computer, press P in the Bevel Core window. You stay paired; this only updates the address.</Text>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {!permission ? null : permission.granted ? (
          <View style={styles.camera}>
            <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={(r) => void onScan(r)} />
          </View>
        ) : permission.canAskAgain ? (
          <Button label="Allow camera" onPress={requestPermission} />
        ) : (
          <Button label="Open settings" onPress={() => void Linking.openSettings()} />
        )}
        {busy ? (
          <View style={styles.busy} accessibilityLiveRegion="polite">
            <ActivityIndicator color={colors.accentText} />
            <Text style={type.small}>{busy}</Text>
          </View>
        ) : null}
        <Button label="Type the address instead" variant="ghost" onPress={() => router.replace({ pathname: '/device', params: { edit: '1' } })} />
      </ScrollView>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  fill: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: colors.border },
  title: { flex: 1, fontFamily: fonts.semibold, fontSize: 16, color: colors.text, textAlign: 'center' },
  scroll: { padding: 20, gap: 16 },
  camera: { aspectRatio: 1, borderRadius: radius.xl, overflow: 'hidden', backgroundColor: colors.surface },
  busy: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
}));
