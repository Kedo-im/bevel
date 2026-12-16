import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import * as Device from 'expo-device';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Linking, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { dismissOnScroll, keyboardBehavior } from '../ui/keyboard';
import { isValidHost, pairWithDevice, parsePairUri, type PairTarget } from '../api/pairing';
import { DEFAULT_PORT } from '../api/protocol';
import { useDevice } from '../state/device';
import { installId } from '../state/storage';
import { DeviceArt, Lockup } from '../ui/Brand';
import { ScanIcon } from '../ui/Icons';
import { Button, Notice } from '../ui/kit';
import { fonts, makeStyles, radius, useColors, useType } from '../ui/theme';

type Mode = 'choose' | 'scan' | 'manual';

/** Pair this phone with a Bevel: scan the QR code, or type the address and 6-digit code. */
export default function Pair() {
  const colors = useColors();
  const styles = useStyles();
  const type = useType();
  const params = useLocalSearchParams<{ h?: string; p?: string; c?: string; n?: string; id?: string }>();
  const { setPaired, forgotten } = useDevice();
  const insets = useSafeAreaInsets();
  // A computer has no camera to hold up to a code, so it goes straight to typing it.
  const computer = Platform.OS === 'web';
  const [mode, setMode] = useState<Mode>(computer ? 'manual' : 'choose');
  const [host, setHost] = useState('');
  const [port, setPort] = useState(String(DEFAULT_PORT));
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [permission, requestPermission] = useCameraPermissions();
  const scanned = useRef(false);

  const pair = async (t: PairTarget) => {
    setError(null);
    setBusy(`Pairing with ${t.name || 'your Bevel'}…`);
    try {
      const phoneName = Device.deviceName ?? Device.modelName ?? (computer ? 'Computer' : 'Phone');
      const { saved, response } = await pairWithDevice(t, phoneName, await installId());
      await setPaired(saved, response.device);
      router.replace('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Pairing didn’t work. Try again.');
      scanned.current = false;
      setMode((m) => (m === 'scan' ? 'choose' : m));
    } finally {
      setBusy(null);
    }
  };

  // Opened from a bevel://pair?… link (scanning the code with the phone's own camera in a release build).
  useEffect(() => {
    if (params.h && params.c && /^\d{6}$/.test(params.c)) {
      void pair({ host: params.h, port: Number(params.p ?? DEFAULT_PORT), code: params.c, name: params.n, id: params.id });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onScan = ({ data }: BarcodeScanningResult) => {
    if (scanned.current) return;
    const t = parsePairUri(data);
    if (!t) {
      setError('That QR code isn’t a Bevel pairing code.');
      return;
    }
    scanned.current = true;
    void pair(t);
  };

  const cleanCode = code.replace(/\D/g, '');
  const portNumber = Number(port);
  const manualReady = isValidHost(host) && /^\d{6}$/.test(cleanCode) && Number.isInteger(portNumber) && portNumber > 0 && portNumber < 65536;

  return (
    <KeyboardAvoidingView style={styles.fill} behavior={keyboardBehavior}>
      <ScrollView contentContainerStyle={[styles.scroll, { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 24 }]} keyboardShouldPersistTaps="handled" keyboardDismissMode={dismissOnScroll}>
        <View style={styles.header}>
          <Lockup />
        </View>

        <View style={styles.hero}>
          <DeviceArt width={72} thinking={!!busy} />
          <Text style={type.title} accessibilityRole="header">
            Pair your Bevel
          </Text>
          <Text style={[type.small, styles.centerText]}>
            Hold the button on the side of your Bevel until the light pulses. On a test computer, press P in the Bevel Core window.
          </Text>
        </View>

        {forgotten ? <Notice>Your Bevel no longer recognizes this {computer ? 'computer' : 'phone'}. Pair it again.</Notice> : null}
        {error ? <Notice tone="error">{error}</Notice> : null}

        {busy ? (
          <View style={styles.busy}>
            <ActivityIndicator color={colors.accentText} />
            <Text style={type.small}>{busy}</Text>
          </View>
        ) : mode === 'choose' ? (
          <View style={styles.actions}>
            <Button label="Scan pairing code" icon={<ScanIcon />} onPress={() => setMode('scan')} />
            <Button label="Enter code instead" variant="secondary" onPress={() => setMode('manual')} />
          </View>
        ) : mode === 'scan' ? (
          <View style={styles.actions}>
            {!permission ? null : permission.granted ? (
              <View style={styles.camera}>
                <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={onScan} />
                <View style={styles.frame} pointerEvents="none" />
              </View>
            ) : (
              <View style={{ gap: 10 }}>
                <Text style={type.small}>Bevel needs the camera to scan the pairing code.</Text>
                {permission.canAskAgain ? (
                  <Button label="Allow camera" onPress={requestPermission} />
                ) : (
                  <Button label="Open settings" onPress={() => void Linking.openSettings()} />
                )}
              </View>
            )}
            <Text style={[type.small, styles.centerText]}>Point at the QR code in the Bevel Core window, or at localhost:7337 on the test computer.</Text>
            <Button label="Cancel" variant="ghost" onPress={() => setMode('choose')} />
          </View>
        ) : (
          <View style={styles.actions}>
            <Field label="Address" value={host} onChange={setHost} placeholder="192.168.1.20" keyboardType={Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'url'} />
            <Field label="Port" value={port} onChange={setPort} placeholder={String(DEFAULT_PORT)} keyboardType="number-pad" />
            <Field label="Pairing code" value={code} onChange={setCode} placeholder="123 456" keyboardType="number-pad" maxLength={7} returnKeyType="done" onSubmit={() => manualReady && void pair({ host: host.trim(), port: portNumber, code: cleanCode })} />
            <Button label="Pair" disabled={!manualReady} onPress={() => void pair({ host: host.trim(), port: portNumber, code: cleanCode })} />
            {computer ? (
              <Text style={[type.small, styles.centerText]}>Press P in the Bevel Core window to see the address and code. If Bevel Core runs on this computer, the address is 127.0.0.1.</Text>
            ) : (
              <Button label="Back" variant="ghost" onPress={() => setMode('choose')} />
            )}
          </View>
        )}

        <Text style={[type.small, styles.centerText, { color: colors.textMuted }]}>
          {computer
            ? 'Keep this computer on the same Wi-Fi as your Bevel. Pairing by USB-C cable arrives with the Bevel device.'
            : 'Keep your phone on the same Wi-Fi as the test computer. USB-C and Bluetooth arrive with the Bevel device.'}
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  keyboardType,
  maxLength,
  returnKeyType,
  onSubmit,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  keyboardType: 'url' | 'number-pad' | 'numbers-and-punctuation';
  maxLength?: number;
  returnKeyType?: 'done' | 'next';
  onSubmit?: () => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={colors.textMuted}
        keyboardType={keyboardType}
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={maxLength}
        returnKeyType={returnKeyType}
        onSubmitEditing={onSubmit}
        accessibilityLabel={label}
        style={styles.input}
      />
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  fill: { flex: 1, backgroundColor: colors.bg },
  scroll: { paddingHorizontal: 20, gap: 20, flexGrow: 1 },
  header: { height: 44, justifyContent: 'center' },
  hero: { alignItems: 'center', gap: 14, paddingVertical: 8 },
  centerText: { textAlign: 'center' },
  actions: { gap: 12 },
  busy: { alignItems: 'center', gap: 12, paddingVertical: 24 },
  camera: { aspectRatio: 1, borderRadius: radius.xl, overflow: 'hidden', backgroundColor: colors.surface },
  frame: { position: 'absolute', top: '18%', left: '18%', right: '18%', bottom: '18%', borderWidth: 2, borderColor: colors.accent, borderRadius: radius.lg },
  label: { fontFamily: fonts.medium, fontSize: 14, color: colors.textSecondary },
  input: {
    minHeight: 52,
    paddingHorizontal: 16,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    color: colors.text,
    fontFamily: fonts.regular,
    fontSize: 17,
  },
}));
