import { Text, View } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';
import { PressableScale } from './PressableScale';
import { makeStyles, type, useTheme } from './theme';

type ButtonProps = {
  label: string;
  onPress: () => void;
  kind?: 'primary' | 'secondary' | 'plain';
  hint?: string;
  style?: StyleProp<ViewStyle>;
};

/** Primary is the yellow action; secondary is a quiet neutral; plain is text only. */
export function Button({ label, onPress, kind = 'primary', hint, style }: ButtonProps) {
  const styles = useStyles();
  return (
    <PressableScale accessibilityRole="button" accessibilityHint={hint} onPress={onPress} style={[styles.button, styles[kind], style]}>
      <Text style={[styles.label, kind === 'primary' ? styles.primaryLabel : kind === 'plain' ? styles.plainLabel : null]}>{label}</Text>
    </PressableScale>
  );
}

/** A sun or a moon, drawn from plain shapes so no icon font is needed. */
export function ThemeToggle() {
  const { c, dark, setChoice } = useTheme();
  const styles = useStyles();
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={dark ? 'Switch to light' : 'Switch to dark'}
      onPress={() => setChoice(dark ? 'light' : 'dark')}
      style={styles.toggle}
    >
      {dark ? (
        <View style={styles.icon}>
          {[0, 45, 90, 135, 180, 225, 270, 315].map((angle) => (
            <View key={angle} style={[styles.ray, { backgroundColor: c.text, transform: [{ rotate: `${angle}deg` }, { translateY: -9 }] }]} />
          ))}
          <View style={[styles.sunCore, { borderColor: c.text }]} />
        </View>
      ) : (
        <View style={styles.icon}>
          <View style={[styles.moon, { borderColor: c.text }]} />
        </View>
      )}
    </PressableScale>
  );
}

const useStyles = makeStyles((c) => ({
  button: { minHeight: 54, paddingHorizontal: 22, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  primary: { backgroundColor: c.accent },
  secondary: { backgroundColor: c.surface2 },
  plain: { minHeight: 44 },
  label: { ...type.headline, color: c.text },
  primaryLabel: { color: c.onAccent },
  plainLabel: { ...type.subhead, fontSize: 15, color: c.text2 },
  toggle: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  icon: { width: 22, height: 22, alignItems: 'center', justifyContent: 'center' },
  ray: { position: 'absolute', width: 2, height: 4, borderRadius: 1 },
  sunCore: { width: 10, height: 10, borderRadius: 5, borderWidth: 2 },
  // A crescent: one thick edge of a ring, turned toward the corner.
  moon: { width: 18, height: 18, borderRadius: 9, borderLeftWidth: 5, borderTopWidth: 1, borderBottomWidth: 1, borderRightWidth: 0, transform: [{ rotate: '30deg' }] },
}));
