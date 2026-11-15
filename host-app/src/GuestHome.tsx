import { Text, View } from 'react-native';
import { makeStyles, type } from './theme';
import { Button, ThemeToggle } from './ui';

type Props = {
  joined: boolean;
  onHost: () => void;
  onLeave: () => void;
  onIntro: () => void;
};

/** The Party tab for a guest: the music itself is run from the host's phone. */
export function GuestHome({ joined, onHost, onLeave, onIntro }: Props) {
  const styles = useStyles();
  return (
    <View style={styles.screen}>
      <View style={styles.top}>
        <Text style={styles.heading} accessibilityRole="header">Party</Text>
        <ThemeToggle />
      </View>
      <View style={styles.middle}>
        <View style={[styles.chip, joined && styles.chipOn]}>
          <View style={[styles.dot, joined && styles.dotOn]} />
          <Text style={styles.chipLabel}>{joined ? 'You\'re in' : 'Not in a party yet'}</Text>
        </View>
        <Text style={styles.title}>{joined ? 'The host has the controls' : 'Scan to join a party'}</Text>
        <Text style={styles.body}>
          {joined
            ? 'Songs, volume and syncing are run from the host\'s phone. Your sound plays on the Listen tab.'
            : 'Open Listen and scan the code on your friend\'s phone.'}
        </Text>
      </View>
      <View style={styles.actions}>
        {joined && <Button kind="secondary" label="Leave party" onPress={onLeave} />}
        <Button label="Host my own party" onPress={onHost} />
        <Button kind="plain" label="How Huddle works" onPress={onIntro} />
      </View>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  screen: { flex: 1, backgroundColor: 'transparent', paddingHorizontal: 20, paddingBottom: 16 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 16, marginRight: -8 },
  heading: { ...type.largeTitle, color: c.text },
  middle: { flex: 1, justifyContent: 'center', gap: 12 },
  chip: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: c.surface2 },
  chipOn: { backgroundColor: c.accentSoft },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: c.text3 },
  dotOn: { backgroundColor: c.success },
  chipLabel: { ...type.subhead, color: c.text },
  title: { ...type.title, color: c.text },
  body: { ...type.body, color: c.text2 },
  actions: { gap: 10 },
}));
