import { useEffect, useRef, useState } from 'react';
import type { ComponentRef } from 'react';
import { Animated, Easing, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';
import { PressableScale } from './PressableScale';
import { colors } from './theme';

export type Mode = 'host' | 'guest';

type Slide = { title: string; body: string; steps?: string[] };

const SLIDES: Slide[] = [
  {
    title: 'Every phone becomes one speaker',
    body: 'Huddle plays the same music on all your friends\' phones at exactly the same moment. No speaker needed.',
  },
  {
    title: 'Get everyone on one network',
    body: 'Huddle works without internet, but every phone must be on the same network.',
    steps: [
      'Same Wi-Fi: everyone joins the Wi-Fi you are on.',
      'No Wi-Fi? Turn on your hotspot and have friends join it. Mobile data isn\'t used.',
      'If a phone says "no internet", choose to stay connected.',
    ],
  },
  {
    title: 'Friends scan, no app needed',
    steps: [
      'Host: open the Listen tab to show your big QR code.',
      'Friends scan it with their camera, enter a name and tap Join.',
      'Friends with Huddle can scan from their own Listen tab.',
    ],
    body: 'Guests join in their browser in seconds.',
  },
  {
    title: 'Calibrate, then play',
    steps: [
      'Ask everyone to turn their volume all the way up.',
      'Tap Calibrate all and place phones in a half circle around yours.',
      'Press play. Everyone is in sync.',
    ],
    body: 'Calibration measures each phone\'s delay so the sound lines up.',
  },
];
const DOT = 8;
const DOT_ACTIVE = 24;
const DOT_GAP = 14;
const DOT_STEP = DOT + DOT_GAP;
/** The iOS sheet curve: quick to start, long gentle settle. */
const PAGE_EASING = Easing.bezier(0.32, 0.72, 0, 1);
const PAGE_MS = 520;
const PARALLAX = 0.12;
const DIM = 0.2;
const BUTTON_HEIGHT = 56;
const BUTTON_GAP = 10;

function Rings() {
  return (
    <View style={styles.rings} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={[styles.ring, { width: 176, height: 176, opacity: 0.35 }]} />
      <View style={[styles.ring, { width: 112, height: 112, opacity: 0.7 }]} />
      <View style={styles.dot} />
    </View>
  );
}

export function Intro({ onChoose }: { onChoose: (mode: Mode) => void }) {
  const { width } = useWindowDimensions();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const scrollX = useRef(new Animated.Value(0)).current;
  const [page, setPage] = useState(0);
  const last = SLIDES.length - 1;

  const offset = useRef(0);
  const glide = useRef(new Animated.Value(0)).current;

  // The page follows the live scroll position, so buttons always know where you are.
  useEffect(() => {
    const id = scrollX.addListener(({ value }) => {
      offset.current = value;
      setPage(Math.max(0, Math.min(last, Math.round(value / width))));
    });
    return () => scrollX.removeListener(id);
  }, [scrollX, width, last]);

  useEffect(() => {
    const id = glide.addListener(({ value }) => scroll.current?.scrollTo({ x: value, animated: false }));
    return () => glide.removeListener(id);
  }, [glide]);

  /** Glides from wherever the page is now; a finger on the screen interrupts it. */
  const goTo = (index: number) => {
    glide.stopAnimation();
    glide.setValue(offset.current);
    Animated.timing(glide, {
      toValue: index * width,
      duration: PAGE_MS,
      easing: PAGE_EASING,
      useNativeDriver: false,
    }).start();
  };
  const onSettle = (event: NativeSyntheticEvent<NativeScrollEvent>) =>
    setPage(Math.round(event.nativeEvent.contentOffset.x / width));

  const onPage = (from: number, to: number, values: [number, number]) => scrollX.interpolate({
    inputRange: [from * width, to * width],
    outputRange: values,
    extrapolate: 'clamp',
  });
  const backIn = onPage(0, 1, [0, 1]);
  const lastIn = onPage(last - 1, last, [0, 1]);

  return (
    <View style={styles.screen}>
      <View style={styles.top}>
        <View style={styles.topLeft}>
          {/* The logo hands over to Back as you leave the first page. */}
          <Animated.Text style={[styles.brand, { opacity: onPage(0, 1, [1, 0]) }]}>Huddle</Animated.Text>
          <Animated.View
            pointerEvents={page > 0 ? 'auto' : 'none'}
            style={[styles.backWrap, { opacity: backIn, transform: [{ translateX: onPage(0, 1, [-12, 0]) }] }]}
          >
            <PressableScale accessibilityRole="button" accessibilityLabel="Previous page" onPress={() => goTo(page - 1)} style={styles.back}>
              <Text style={styles.backLabel}>‹ Back</Text>
            </PressableScale>
          </Animated.View>
        </View>
        <Animated.View pointerEvents={page < last ? 'auto' : 'none'} style={{ opacity: onPage(last - 1, last, [1, 0]) }}>
          <PressableScale accessibilityRole="button" onPress={() => goTo(last)} style={styles.skip}>
            <Text style={styles.skipLabel}>Skip</Text>
          </PressableScale>
        </Animated.View>
      </View>

      <Animated.ScrollView
        ref={scroll}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={onSettle}
        onScrollBeginDrag={() => glide.stopAnimation()}
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { x: scrollX } } }], { useNativeDriver: true })}
        scrollEventThrottle={16}
      >
        {SLIDES.map((slide, index) => {
          const range = [(index - 1) * width, index * width, (index + 1) * width];
          // Text drifts a little slower than the page, which gives the swipe depth.
          const shift = scrollX.interpolate({ inputRange: range, outputRange: [width * PARALLAX, 0, -width * PARALLAX] });
          const fade = scrollX.interpolate({ inputRange: range, outputRange: [DIM, 1, DIM] });
          return (
            <View key={slide.title} style={[styles.slide, { width }]}>
              {index === 0 && <Rings />}
              <Animated.View style={{ opacity: fade, transform: [{ translateX: shift }] }}>
                <Text style={styles.step}>{String(index + 1).padStart(2, '0')}</Text>
                <Text style={styles.title} accessibilityRole="header">{slide.title}</Text>
                <Text style={styles.body}>{slide.body}</Text>
                {slide.steps?.map((step) => (
                  <View key={step} style={styles.stepRow}>
                    <View style={styles.bullet} />
                    <Text style={styles.stepText}>{step}</Text>
                  </View>
                ))}
              </Animated.View>
            </View>
          );
        })}
      </Animated.ScrollView>

      <View style={styles.bottom}>
        <View style={styles.dots} accessibilityLabel={`Page ${page + 1} of ${SLIDES.length}`}>
          {SLIDES.map((slide) => <View key={slide.title} style={styles.pageDot} />)}
          {/* One pill glides between the dots, tracking the swipe exactly. */}
          <Animated.View
            style={[styles.activeDot, {
              transform: [{
                translateX: scrollX.interpolate({
                  inputRange: [0, last * width],
                  outputRange: [(DOT - DOT_ACTIVE) / 2, last * DOT_STEP + (DOT - DOT_ACTIVE) / 2],
                  extrapolate: 'clamp',
                }),
              }],
            }]}
          />
        </View>

        {/* Both sets stay mounted in one fixed slot and trade places as you reach the end. */}
        <View style={styles.actions}>
          <Animated.View
            pointerEvents={page < last ? 'auto' : 'none'}
            style={[styles.nextLayer, {
              opacity: onPage(last - 1, last, [1, 0]),
              transform: [{ translateY: onPage(last - 1, last, [0, 16]) }],
            }]}
          >
            <PressableScale accessibilityRole="button" onPress={() => goTo(page + 1)} style={styles.primary}>
              <Text style={styles.primaryLabel}>Next</Text>
            </PressableScale>
          </Animated.View>
          <Animated.View
            pointerEvents={page === last ? 'auto' : 'none'}
            style={[styles.choices, {
              opacity: lastIn,
              transform: [{ translateY: onPage(last - 1, last, [24, 0]) }, { scale: onPage(last - 1, last, [0.97, 1]) }],
            }]}
          >
            <PressableScale accessibilityRole="button" onPress={() => onChoose('host')} style={styles.primary}>
              <Text style={styles.primaryLabel}>Host a party</Text>
            </PressableScale>
            <PressableScale accessibilityRole="button" onPress={() => onChoose('guest')} style={styles.secondary}>
              <Text style={styles.secondaryLabel}>Join a party</Text>
            </PressableScale>
          </Animated.View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 24, paddingTop: 16 },
  brand: { position: 'absolute', color: colors.lime, fontSize: 22, fontWeight: '800', letterSpacing: -0.5 },
  topLeft: { minHeight: 44, minWidth: 96, justifyContent: 'center' },
  backWrap: { position: 'absolute', left: -12 },
  back: { minHeight: 44, paddingHorizontal: 12, justifyContent: 'center' },
  backLabel: { color: colors.text, fontSize: 17, fontWeight: '700' },
  skip: { minHeight: 44, minWidth: 64, alignItems: 'center', justifyContent: 'center' },
  skipLabel: { color: colors.muted, fontSize: 16, fontWeight: '600' },
  slide: { flex: 1, justifyContent: 'center', paddingHorizontal: 28 },
  rings: { alignSelf: 'center', width: 176, height: 176, alignItems: 'center', justifyContent: 'center', marginBottom: 40 },
  ring: { position: 'absolute', borderRadius: 999, borderWidth: 10, borderColor: colors.lime },
  dot: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.lime },
  step: { color: colors.lime, fontSize: 16, fontWeight: '800', letterSpacing: 2, marginBottom: 12 },
  title: { color: colors.text, fontSize: 40, lineHeight: 44, fontWeight: '800', letterSpacing: -1.2, marginBottom: 16 },
  body: { color: colors.muted, fontSize: 17, lineHeight: 25, marginBottom: 16 },
  stepRow: { flexDirection: 'row', gap: 12, marginTop: 10 },
  bullet: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.lime, marginTop: 8 },
  stepText: { flex: 1, color: colors.text, fontSize: 16, lineHeight: 23 },
  bottom: { paddingHorizontal: 24, paddingBottom: 40, gap: 20 },
  dots: { flexDirection: 'row', alignSelf: 'center', gap: DOT_GAP },
  pageDot: { width: DOT, height: DOT, borderRadius: DOT / 2, backgroundColor: colors.lime, opacity: 0.3 },
  activeDot: {
    position: 'absolute',
    left: 0,
    width: DOT_ACTIVE,
    height: DOT,
    borderRadius: DOT / 2,
    backgroundColor: colors.lime,
  },
  actions: { height: BUTTON_HEIGHT * 2 + BUTTON_GAP },
  nextLayer: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  choices: { position: 'absolute', left: 0, right: 0, bottom: 0, gap: BUTTON_GAP },
  primary: { minHeight: BUTTON_HEIGHT, borderRadius: 16, backgroundColor: colors.lime, alignItems: 'center', justifyContent: 'center' },
  primaryLabel: { color: colors.bg, fontSize: 18, fontWeight: '800' },
  secondary: { minHeight: BUTTON_HEIGHT, borderRadius: 16, backgroundColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  secondaryLabel: { color: colors.text, fontSize: 18, fontWeight: '700' },
});
