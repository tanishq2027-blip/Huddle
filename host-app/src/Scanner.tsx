import { useEffect, useRef, useState } from 'react';
import type { ComponentRef } from 'react';
import { Animated, Easing, Keyboard, StyleSheet, Text, TextInput, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import type { BarcodeScanningResult } from 'expo-camera';
import { PressableScale } from './PressableScale';
import { colors, settleSpring } from './theme';

const FRAME = 248;
/** Space kept between the address field and the top of the keyboard. */
const KEYBOARD_GAP = 24;
const PARTY_URL = /^http:\/\/\d{1,3}(\.\d{1,3}){3}:\d{2,5}\/?$/;

/** Accepts only a Huddle party address, never an arbitrary website. */
export function partyUrl(text: string): string | null {
  const trimmed = text.trim();
  const withScheme = /^https?:\/\//.test(trimmed) ? trimmed : `http://${trimmed}`;
  if (!PARTY_URL.test(withScheme)) return null;
  return withScheme.endsWith('/') ? withScheme : `${withScheme}/`;
}

export function Scanner({ onJoin }: { onJoin: (url: string) => void }) {
  const [permission, requestPermission] = useCameraPermissions();
  const [address, setAddress] = useState('');
  const [error, setError] = useState('');
  const scanned = useRef(false);
  const sweep = useRef(new Animated.Value(0)).current;
  const lift = useRef(new Animated.Value(0)).current;
  const manualRow = useRef<ComponentRef<typeof View>>(null);
  const liftNow = useRef(0);

  useEffect(() => {
    const id = lift.addListener(({ value }) => (liftNow.current = value));
    return () => lift.removeListener(id);
  }, [lift]);

  // Lifts the screen just enough to keep the address field above the keyboard.
  useEffect(() => {
    const settle = (toValue: number) => Animated.spring(lift, { toValue, ...settleSpring }).start();
    const shown = Keyboard.addListener('keyboardDidShow', (event) => {
      manualRow.current?.measureInWindow((_x: number, y: number, _width: number, height: number) => {
        const overlap = y - liftNow.current + height + KEYBOARD_GAP - event.endCoordinates.screenY;
        settle(-Math.max(0, overlap));
      });
    });
    const hidden = Keyboard.addListener('keyboardDidHide', () => settle(0));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, [lift]);

  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(sweep, { toValue: 1, duration: 1800, easing: Easing.inOut(Easing.cubic), useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [sweep]);

  const join = (text: string) => {
    const url = partyUrl(text);
    if (!url) {
      setError('That isn\'t a Huddle party code. Scan the QR code on the host\'s Listen tab.');
      return false;
    }
    onJoin(url);
    return true;
  };

  const onScanned = ({ data }: BarcodeScanningResult) => {
    if (scanned.current) return;
    scanned.current = true;
    if (!join(data)) setTimeout(() => (scanned.current = false), 1500);
  };

  const sweepY = sweep.interpolate({ inputRange: [0, 1], outputRange: [0, FRAME - 4] });

  return (
    <Animated.View style={[styles.screen, { transform: [{ translateY: lift }] }]}>
      <Text style={styles.title} accessibilityRole="header">Join a party</Text>
      <Text style={styles.body}>Scan the QR code on the host&apos;s Listen tab. Be on the same Wi-Fi or hotspot first.</Text>

      <View style={styles.frame}>
        {permission?.granted ? (
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={onScanned}
          />
        ) : (
          <View style={styles.permission}>
            <Text style={styles.body}>Huddle needs the camera to scan.</Text>
            <PressableScale accessibilityRole="button" onPress={requestPermission} style={styles.primary}>
              <Text style={styles.primaryLabel}>Allow camera</Text>
            </PressableScale>
          </View>
        )}
        {permission?.granted && (
          <Animated.View pointerEvents="none" style={[styles.sweep, { transform: [{ translateY: sweepY }] }]} />
        )}
        {(['topLeft', 'topRight', 'bottomLeft', 'bottomRight'] as const).map((corner) => (
          <View key={corner} pointerEvents="none" style={styles[corner]} />
        ))}
      </View>

      {error ? <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text> : null}

      <Text style={styles.label}>Or type the address</Text>
      <View ref={manualRow} style={styles.manual}>
        <TextInput
          value={address}
          onChangeText={(text) => {
            setAddress(text);
            setError('');
          }}
          onSubmitEditing={() => join(address)}
          placeholder="192.168.43.1:8080"
          placeholderTextColor={colors.muted}
          keyboardType="url"
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel="Party address"
          style={styles.input}
        />
        <PressableScale accessibilityRole="button" onPress={() => join(address)} style={styles.joinButton}>
          <Text style={styles.primaryLabel}>Join</Text>
        </PressableScale>
      </View>
    </Animated.View>
  );
}

const corner = { position: 'absolute' as const, width: 36, height: 36, borderColor: colors.lime };
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg, paddingHorizontal: 24, justifyContent: 'center', gap: 14 },
  title: { color: colors.text, fontSize: 34, fontWeight: '800', letterSpacing: -1 },
  body: { color: colors.muted, fontSize: 16, lineHeight: 23 },
  frame: {
    alignSelf: 'center',
    width: FRAME,
    height: FRAME,
    marginVertical: 12,
    borderRadius: 28,
    overflow: 'hidden',
    backgroundColor: colors.panel,
  },
  permission: { flex: 1, padding: 20, gap: 14, alignItems: 'center', justifyContent: 'center' },
  sweep: { position: 'absolute', left: 16, right: 16, height: 3, borderRadius: 2, backgroundColor: colors.lime, opacity: 0.8 },
  topLeft: { ...corner, top: 0, left: 0, borderTopWidth: 4, borderLeftWidth: 4, borderTopLeftRadius: 28 },
  topRight: { ...corner, top: 0, right: 0, borderTopWidth: 4, borderRightWidth: 4, borderTopRightRadius: 28 },
  bottomLeft: { ...corner, bottom: 0, left: 0, borderBottomWidth: 4, borderLeftWidth: 4, borderBottomLeftRadius: 28 },
  bottomRight: { ...corner, bottom: 0, right: 0, borderBottomWidth: 4, borderRightWidth: 4, borderBottomRightRadius: 28 },
  error: { color: colors.amber, fontSize: 15, lineHeight: 21 },
  label: { color: colors.text, fontSize: 15, fontWeight: '700' },
  manual: { flexDirection: 'row', gap: 8 },
  input: {
    flex: 1,
    minHeight: 52,
    paddingHorizontal: 16,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.panel,
    color: colors.text,
    fontSize: 16,
  },
  primary: { minHeight: 48, paddingHorizontal: 24, borderRadius: 14, backgroundColor: colors.lime, alignItems: 'center', justifyContent: 'center' },
  joinButton: { minHeight: 52, paddingHorizontal: 22, borderRadius: 14, backgroundColor: colors.lime, alignItems: 'center', justifyContent: 'center' },
  primaryLabel: { color: colors.bg, fontSize: 16, fontWeight: '800' },
});
