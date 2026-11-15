import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Image, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTheme } from './theme';

const CHROME = require('../assets/backdrop.png');
const NOISE = require('../assets/noise.png');

/** One slow back-and-forth drift, run on the native thread. */
function useDrift(ms: number, reduced: boolean) {
  const value = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) return;
    const ease = Easing.inOut(Easing.sin);
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(value, { toValue: 1, duration: ms, easing: ease, useNativeDriver: true }),
      Animated.timing(value, { toValue: 0, duration: ms, easing: ease, useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [ms, reduced, value]);
  return value;
}

/**
 * Liquid chrome behind the whole app. The picture is pre-rendered (scripts/make-backdrop.mjs),
 * so each frame only moves it: one copy drifts and breathes, a second turned copy is screened
 * over it and drifts the other way, which makes the folds appear to flow. A veil and fine
 * grain on top keep text readable and give the frosted texture.
 */
export function Backdrop() {
  const { c } = useTheme();
  const { width, height } = useWindowDimensions();
  const [reduced, setReduced] = useState(false);
  const first = useDrift(7000, reduced);
  const second = useDrift(9000, reduced);

  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduced);
  }, []);

  // Larger than the screen, so the drift never shows an edge.
  const layer = { width: width * 1.5, height: height * 1.35, left: -width * 0.25, top: -height * 0.175 };
  const drift = (value: Animated.Value, x: number, y: number, scale: number) => [
    { translateX: value.interpolate({ inputRange: [0, 1], outputRange: [-x * width, x * width] }) },
    { translateY: value.interpolate({ inputRange: [0, 1], outputRange: [-y * height, y * height] }) },
    { scale: value.interpolate({ inputRange: [0, 1], outputRange: [1, scale] }) },
  ];

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: c.bg }]}>
      <Animated.Image
        source={CHROME}
        resizeMode="stretch"
        style={[styles.layer, layer, { opacity: c.blob, transform: drift(first, 0.12, 0.08, 1.12) }]}
      />
      <Animated.Image
        source={CHROME}
        resizeMode="stretch"
        style={[styles.layer, layer, styles.screen, {
          opacity: c.blob * 0.4,
          transform: [...drift(second, -0.1, 0.1, 1.08), { rotate: '180deg' }],
        }]}
      />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: c.veil }]} />
      {/* Fine grain turns the soft folds into frosted glass. */}
      <Image source={NOISE} resizeMode="repeat" style={[StyleSheet.absoluteFill, styles.grain]} />
    </View>
  );
}

const styles = StyleSheet.create({
  layer: { position: 'absolute' },
  screen: { mixBlendMode: 'screen' },
  grain: { width: undefined, height: undefined, opacity: 0.34 },
});
