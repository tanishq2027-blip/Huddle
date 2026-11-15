import { useEffect, useRef } from 'react';
import { Animated, Text, View } from 'react-native';
import type { Mode } from './Intro';
import { PressableScale } from './PressableScale';
import { font, makeStyles, settleSpring, type } from './theme';
import { Button, ThemeToggle } from './ui';

const STAGGER_MS = 60;
const RISE = 16;

type Choice = { mode: Mode; title: string; detail: string };

const CHOICES: Choice[] = [
  { mode: 'host', title: 'Host a party', detail: 'Play music from this phone. Friends scan your code.' },
  { mode: 'guest', title: 'Join a party', detail: 'Scan a friend\'s code and play along.' },
];

/** Shown every time the app opens, so each session starts with a clear choice. */
export function ModePicker({ onChoose, onIntro }: { onChoose: (mode: Mode) => void; onIntro: () => void }) {
  const styles = useStyles();
  const entrances = useRef([0, 1, 2].map(() => new Animated.Value(0))).current;

  useEffect(() => {
    Animated.stagger(STAGGER_MS, entrances.map((value) => Animated.spring(value, { toValue: 1, ...settleSpring }))).start();
  }, [entrances]);

  const rise = (value: Animated.Value) => ({
    opacity: value,
    transform: [{ translateY: value.interpolate({ inputRange: [0, 1], outputRange: [RISE, 0] }) }],
  });

  return (
    <View style={styles.screen}>
      <View style={styles.top}>
        <View style={styles.mark}>
          <View style={styles.markDot} />
          <View style={styles.markRing} />
        </View>
        <ThemeToggle />
      </View>

      <View style={styles.middle}>
        <Animated.View style={rise(entrances[0])}>
          <Text style={styles.title} accessibilityRole="header">
            What&apos;s the <Text style={styles.accentWord}>plan</Text>?
          </Text>
          <Text style={styles.lead}>Huddle turns everyone&apos;s phones into one big speaker.</Text>
        </Animated.View>

        <View style={styles.choices}>
          {CHOICES.map((choice, index) => {
            const host = choice.mode === 'host';
            return (
              <Animated.View key={choice.mode} style={rise(entrances[index + 1])}>
                <PressableScale
                  accessibilityRole="button"
                  accessibilityHint={choice.detail}
                  onPress={() => onChoose(choice.mode)}
                  style={[styles.card, host && styles.hostCard]}
                >
                  <View style={[styles.badge, host && styles.hostBadge]}>
                    {host ? <View style={styles.badgeHost} /> : <View style={styles.badgeJoin} />}
                  </View>
                  <View style={styles.cardText}>
                    <Text style={[styles.cardTitle, host && styles.hostText]}>{choice.title}</Text>
                    <Text style={[styles.cardDetail, host && styles.hostDetail]}>{choice.detail}</Text>
                  </View>
                  <Text style={[styles.chevron, host && styles.hostText]}>›</Text>
                </PressableScale>
              </Animated.View>
            );
          })}
        </View>
      </View>

      <Button kind="plain" label="How Huddle works" onPress={onIntro} />
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  screen: { flex: 1, backgroundColor: 'transparent', paddingHorizontal: 20, paddingBottom: 24 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 12, marginRight: -8 },
  mark: { width: 40, height: 40, borderRadius: 12, backgroundColor: c.accent, alignItems: 'center', justifyContent: 'center', flexDirection: 'row' },
  markDot: { width: 12, height: 12, borderRadius: 6, backgroundColor: c.onAccent, marginRight: -2 },
  markRing: { width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: c.onAccent, marginLeft: -2 },
  middle: { flex: 1, justifyContent: 'center', gap: 28 },
  // The serif accent word is taller than the sans; a roomier line keeps its tails from being cut.
  title: { ...type.largeTitle, lineHeight: 42, paddingBottom: 2, color: c.text },
  accentWord: { ...font.accent, fontSize: 34, lineHeight: 42 },
  lead: { ...type.body, color: c.text2, marginTop: 8 },
  choices: { gap: 12 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 18, borderRadius: 22, backgroundColor: c.surface },
  hostCard: { backgroundColor: c.accent },
  badge: { width: 44, height: 44, borderRadius: 14, backgroundColor: c.surface2, alignItems: 'center', justifyContent: 'center' },
  hostBadge: { backgroundColor: 'rgba(4, 6, 7, 0.12)' },
  badgeHost: { width: 16, height: 16, borderRadius: 8, backgroundColor: c.onAccent },
  badgeJoin: { width: 16, height: 16, borderRadius: 8, borderWidth: 2, borderColor: c.text },
  cardText: { flex: 1, gap: 2 },
  cardTitle: { ...type.headline, color: c.text },
  hostText: { color: c.onAccent },
  cardDetail: { ...type.subhead, color: c.text2 },
  hostDetail: { color: 'rgba(4, 6, 7, 0.72)' },
  chevron: { ...font.regular, fontSize: 28, color: c.text3, marginTop: -4 },
}));
