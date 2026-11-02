import { StyleSheet, Text, View } from 'react-native';
import { PressableScale } from './PressableScale';
import { colors } from './theme';

type Props = {
  joined: boolean;
  onHost: () => void;
  onLeave: () => void;
  onIntro: () => void;
};

/** The Control tab for a guest: the party is controlled from the host's phone. */
export function GuestHome({ joined, onHost, onLeave, onIntro }: Props) {
  return (
    <View style={styles.screen}>
      <Text style={styles.eyebrow}>{joined ? 'You are a guest' : 'Not in a party'}</Text>
      <Text style={styles.title} accessibilityRole="header">
        {joined ? 'The host is in control' : 'Scan to join a party'}
      </Text>
      <Text style={styles.body}>
        {joined
          ? 'Music, volume and calibration are run from the host\'s phone. Your sound plays on the Listen tab.'
          : 'Open the Listen tab and scan the QR code on the host\'s phone.'}
      </Text>
      <View style={styles.actions}>
        {joined && (
          <PressableScale accessibilityRole="button" onPress={onLeave} style={styles.secondary}>
            <Text style={styles.secondaryLabel}>Leave party</Text>
          </PressableScale>
        )}
        <PressableScale accessibilityRole="button" onPress={onHost} style={styles.primary}>
          <Text style={styles.primaryLabel}>Host my own party</Text>
        </PressableScale>
        <PressableScale accessibilityRole="button" onPress={onIntro} style={styles.link}>
          <Text style={styles.linkLabel}>How Huddle works</Text>
        </PressableScale>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg, paddingHorizontal: 24, justifyContent: 'center', gap: 14 },
  eyebrow: { color: colors.lime, fontSize: 13, fontWeight: '800', letterSpacing: 1.2, textTransform: 'uppercase' },
  title: { color: colors.text, fontSize: 38, lineHeight: 42, fontWeight: '800', letterSpacing: -1.1 },
  body: { color: colors.muted, fontSize: 17, lineHeight: 25 },
  actions: { gap: 10, marginTop: 16 },
  primary: { minHeight: 56, borderRadius: 16, backgroundColor: colors.lime, alignItems: 'center', justifyContent: 'center' },
  primaryLabel: { color: colors.bg, fontSize: 17, fontWeight: '800' },
  secondary: { minHeight: 56, borderRadius: 16, backgroundColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  secondaryLabel: { color: colors.text, fontSize: 17, fontWeight: '700' },
  link: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  linkLabel: { color: colors.muted, fontSize: 16, fontWeight: '600', textDecorationLine: 'underline' },
});
