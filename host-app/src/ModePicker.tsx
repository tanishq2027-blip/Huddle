import { useEffect, useRef } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import type { Mode } from './Intro';
import { PressableScale } from './PressableScale';
import { colors, settleSpring } from './theme';

const STAGGER_MS = 70;
const RISE = 24;

type Choice = { mode: Mode; title: string; detail: string };

const CHOICES: Choice[] = [
  { mode: 'host', title: 'Host a party', detail: 'Play music from this phone. Friends scan your QR code.' },
  { mode: 'guest', title: 'Join a party', detail: 'Scan the host\'s QR code and play along.' },
];

/** Shown every time the app opens, so each session starts with a clear choice. */
export function ModePicker({ onChoose, onIntro }: { onChoose: (mode: Mode) => void; onIntro: () => void }) {
  const entrances = useRef(CHOICES.map(() => new Animated.Value(0))).current;

  useEffect(() => {
    Animated.stagger(
      STAGGER_MS,
      entrances.map((value) => Animated.spring(value, { toValue: 1, ...settleSpring })),
    ).start();
  }, [entrances]);

  return (
    <View style={styles.screen}>
      <Text style={styles.brand}>Huddle</Text>
      <Text style={styles.title} accessibilityRole="header">What are we doing?</Text>
      <View style={styles.choices}>
        {CHOICES.map((choice, index) => (
          <Animated.View
            key={choice.mode}
            style={{
              opacity: entrances[index],
              transform: [{ translateY: entrances[index].interpolate({ inputRange: [0, 1], outputRange: [RISE, 0] }) }],
            }}
          >
            <PressableScale
              accessibilityRole="button"
              accessibilityHint={choice.detail}
              onPress={() => onChoose(choice.mode)}
              style={[styles.card, choice.mode === 'host' && styles.hostCard]}
            >
              <Text style={[styles.cardTitle, choice.mode === 'host' && styles.hostText]}>{choice.title}</Text>
              <Text style={[styles.cardDetail, choice.mode === 'host' && styles.hostDetail]}>{choice.detail}</Text>
            </PressableScale>
          </Animated.View>
        ))}
      </View>
      <PressableScale accessibilityRole="button" onPress={onIntro} style={styles.link}>
        <Text style={styles.linkLabel}>How Huddle works</Text>
      </PressableScale>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg, paddingHorizontal: 24, justifyContent: 'center', gap: 16 },
  brand: { color: colors.lime, fontSize: 22, fontWeight: '800', letterSpacing: -0.5 },
  title: { color: colors.text, fontSize: 44, lineHeight: 48, fontWeight: '800', letterSpacing: -1.4, marginBottom: 8 },
  choices: { gap: 12 },
  card: { padding: 24, borderRadius: 24, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.panel, gap: 6 },
  hostCard: { backgroundColor: colors.lime, borderColor: colors.lime },
  cardTitle: { color: colors.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.6 },
  hostText: { color: colors.bg },
  cardDetail: { color: colors.muted, fontSize: 16, lineHeight: 22 },
  hostDetail: { color: 'rgba(11, 11, 15, 0.72)' },
  link: { minHeight: 48, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  linkLabel: { color: colors.muted, fontSize: 16, fontWeight: '600', textDecorationLine: 'underline' },
});
