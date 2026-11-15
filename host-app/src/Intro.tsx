import { useEffect, useRef, useState } from 'react';
import type { ComponentRef, ReactNode } from 'react';
import { AccessibilityInfo, Animated, Easing, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';
import { PressableScale } from './PressableScale';
import { font, makeStyles, settleSpring, type, useTheme } from './theme';
import { Button } from './ui';

export type Mode = 'host' | 'guest';

type PreviewProps = { active: boolean };
type Slide = { key: string; title: [string, string, string]; body: string; Preview: (props: PreviewProps) => ReactNode };

/** Page indicator: one short segment per page that fills as you reach it. */
const SEGMENT = 30;
const SEGMENT_GAP = 6;
/** The iOS sheet curve: quick to start, long gentle settle. */
const PAGE_EASING = Easing.bezier(0.32, 0.72, 0, 1);
const PAGE_MS = 460;
const PARALLAX = 0.1;
const PREVIEW_HEIGHT = 280;

/** Respects the system's reduce-motion setting for the looping demos. */
function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduced);
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => subscription.remove();
  }, []);
  return reduced;
}

/* ---------- Small building blocks for the previews ---------- */

function Phone({ host, glow }: { host?: boolean; glow?: Animated.AnimatedInterpolation<number> | Animated.Value }) {
  const styles = useStyles();
  return (
    <View style={[styles.phone, host && styles.phoneHost]}>
      {glow && <Animated.View style={[styles.phoneGlow, { opacity: glow }]} />}
      <View style={[styles.phoneNotch, host && styles.phoneNotchHost]} />
    </View>
  );
}

/** A stylised QR code: three finder squares and a fixed scatter of modules. */
const QR_DOTS = [[3, 0], [5, 1], [4, 3], [6, 3], [3, 4], [0, 4], [1, 6], [4, 5], [6, 6], [5, 4], [3, 6], [2, 4]];
function QrMock({ size }: { size: number }) {
  const styles = useStyles();
  const cell = size / 7;
  const finder = (left: number, top: number) => (
    <View key={`${left}-${top}`} style={[styles.finder, { left: left * cell, top: top * cell, width: cell * 2.4, height: cell * 2.4, borderWidth: cell * 0.45 }]} />
  );
  return (
    <View style={[styles.qr, { width: size, height: size }]}>
      {finder(0, 0)}
      {finder(4.6, 0)}
      {finder(0, 4.6)}
      {QR_DOTS.map(([x, y]) => (
        <View key={`${x}${y}`} style={[styles.qrDot, { left: x * cell, top: y * cell, width: cell * 0.9, height: cell * 0.9 }]} />
      ))}
    </View>
  );
}

function TapHint({ label }: { label: string }) {
  const styles = useStyles();
  return (
    <View style={styles.hint}>
      <View style={styles.hintDot} />
      <Text style={styles.hintLabel}>{label}</Text>
    </View>
  );
}

/* ---------- 1. One sound reaches every phone at once ---------- */

function SyncPreview({ active }: PreviewProps) {
  const styles = useStyles();
  const reduced = useReducedMotion();
  const pulse = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!active || reduced) return;
    pulse.setValue(0);
    const loop = Animated.loop(Animated.timing(pulse, { toValue: 1, duration: 1800, easing: Easing.out(Easing.quad), useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [active, reduced, pulse]);

  // The side phones light up at the same instant, when the ring reaches them.
  const arrive = pulse.interpolate({ inputRange: [0, 0.42, 0.5, 0.85, 1], outputRange: [0, 0, 1, 0.15, 0] });
  return (
    <View style={styles.previewCenter}>
      <View style={styles.phonesRow}>
        <View pointerEvents="none" style={styles.ringLayer}>
        {[0, 1].map((ring) => (
          <Animated.View
            key={ring}
            style={[styles.ring, {
              opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [ring ? 0.25 : 0.45, 0] }),
              transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.3, ring ? 2.6 : 2] }) }],
            }]}
          />
        ))}
        </View>
        <Phone glow={reduced ? undefined : arrive} />
        <Phone host />
        <Phone glow={reduced ? undefined : arrive} />
      </View>
      <View style={styles.legend}>
        <Text style={styles.legendText}>Friend</Text>
        <Text style={[styles.legendText, styles.legendStrong]}>You</Text>
        <Text style={styles.legendText}>Friend</Text>
      </View>
    </View>
  );
}

/* ---------- 2. Start a party (tap to try) ---------- */

function HostPreview({ active }: PreviewProps) {
  const styles = useStyles();
  const [live, setLive] = useState(false);
  const appear = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (active) return;
    setLive(false);
    appear.setValue(0);
  }, [active, appear]);

  const start = () => {
    setLive(true);
    Animated.spring(appear, { toValue: 1, ...settleSpring }).start();
  };

  return (
    <View style={styles.previewCenter}>
      <View style={styles.miniScreen}>
        <Text style={styles.miniTitle}>Party</Text>
        <View style={styles.miniStatus}>
          <View style={[styles.statusDot, live && styles.statusDotOn]} />
          <Text style={styles.miniCaption}>{live ? 'Live · waiting for friends' : 'Not started'}</Text>
        </View>
        <View style={styles.miniBody}>
          {live ? (
            <Animated.View style={{ opacity: appear, transform: [{ scale: appear.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] }) }] }}>
              <QrMock size={112} />
            </Animated.View>
          ) : (
            <PressableScale accessibilityRole="button" accessibilityLabel="Try starting a party" onPress={start} style={styles.miniButton}>
              <Text style={styles.miniButtonLabel}>Host a party</Text>
            </PressableScale>
          )}
        </View>
      </View>
      {!live && <TapHint label="Tap to try" />}
    </View>
  );
}

/* ---------- 3. Friends scan and join ---------- */

const FRIENDS = ['Maya', 'Arjun', 'Zoe'];

function JoinPreview({ active }: PreviewProps) {
  const styles = useStyles();
  const { c } = useTheme();
  const reduced = useReducedMotion();
  const sweep = useRef(new Animated.Value(0)).current;
  const joined = useRef(FRIENDS.map(() => new Animated.Value(reduced ? 1 : 0))).current;
  const [found, setFound] = useState(false);

  useEffect(() => {
    if (!active) return;
    if (reduced) {
      setFound(true);
      joined.forEach((value) => value.setValue(1));
      return;
    }
    let cancelled = false;
    const run = () => {
      if (cancelled) return;
      setFound(false);
      sweep.setValue(0);
      joined.forEach((value) => value.setValue(0));
      Animated.sequence([
        Animated.timing(sweep, { toValue: 1, duration: 1100, easing: Easing.inOut(Easing.cubic), useNativeDriver: true }),
      ]).start(() => {
        if (cancelled) return;
        setFound(true);
        Animated.stagger(180, joined.map((value) => Animated.spring(value, { toValue: 1, ...settleSpring }))).start();
      });
    };
    run();
    const timer = setInterval(run, 4200);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [active, reduced, sweep, joined]);

  return (
    <View style={styles.previewCenter}>
      <View style={styles.viewfinder}>
        <QrMock size={92} />
        {!found && <Animated.View style={[styles.scanLine, { transform: [{ translateY: sweep.interpolate({ inputRange: [0, 1], outputRange: [-52, 52] }) }] }]} />}
        {found && (
          <View style={styles.found}>
            <Text style={styles.foundLabel}>✓ Joined</Text>
          </View>
        )}
        {(['tl', 'tr', 'bl', 'br'] as const).map((corner) => <View key={corner} style={[styles.corner, styles[corner]]} />)}
      </View>
      <View style={styles.friendRow}>
        {FRIENDS.map((name, index) => (
          <Animated.View
            key={name}
            style={[styles.friend, {
              opacity: joined[index],
              transform: [{ translateY: joined[index].interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }],
            }]}
          >
            <View style={[styles.avatar, { backgroundColor: c.tints[index].bg }]}>
              <Text style={[styles.avatarLetter, { color: c.tints[index].ink }]}>{name[0]}</Text>
            </View>
            <Text style={styles.friendName}>{name}</Text>
          </Animated.View>
        ))}
      </View>
    </View>
  );
}

/* ---------- 4. Line up the timing (tap to sync) ---------- */

const BARS = [10, 22, 34, 18, 40, 26, 14, 30, 44, 20, 12, 28, 38, 16, 24, 32];
const OUT_OF_STEP = 18;

function Wave({ offset, color }: { offset?: Animated.Value; color: string }) {
  const styles = useStyles();
  return (
    <Animated.View style={[styles.wave, offset && { transform: [{ translateX: offset }] }]}>
      {BARS.map((height, index) => (
        <View key={index} style={[styles.bar, { height, backgroundColor: color }]} />
      ))}
    </Animated.View>
  );
}

function TimingPreview({ active }: PreviewProps) {
  const styles = useStyles();
  const { c } = useTheme();
  const offset = useRef(new Animated.Value(OUT_OF_STEP)).current;
  const [synced, setSynced] = useState(false);

  useEffect(() => {
    if (active) return;
    setSynced(false);
    offset.setValue(OUT_OF_STEP);
  }, [active, offset]);

  const sync = () => {
    setSynced(true);
    Animated.spring(offset, { toValue: 0, stiffness: 120, damping: 18, mass: 1, useNativeDriver: true }).start();
  };

  return (
    <View style={styles.previewCenter}>
      <View style={styles.timingCard}>
        <View style={styles.waveRow}>
          <Text style={styles.waveLabel}>You</Text>
          <View style={styles.waveClip}><Wave color={c.accent} /></View>
        </View>
        <View style={styles.waveRow}>
          <Text style={styles.waveLabel}>Maya</Text>
          <View style={styles.waveClip}><Wave color={c.tints[0].ink} offset={offset} /></View>
        </View>
        <View style={styles.timingFooter}>
          <View style={[styles.chip, synced && styles.chipOk]}>
            <Text style={[styles.chipLabel, synced && styles.chipOkLabel]}>{synced ? 'In sync' : '42 ms late'}</Text>
          </View>
          <PressableScale accessibilityRole="button" accessibilityLabel="Try syncing" onPress={sync} style={[styles.miniButton, styles.smallButton]}>
            <Text style={styles.miniButtonLabel}>{synced ? 'Synced' : 'Sync'}</Text>
          </PressableScale>
        </View>
      </View>
      {!synced && <TapHint label="Tap Sync" />}
    </View>
  );
}

/* ---------- 5. Play anything ---------- */

function PlayPreview(_props: PreviewProps) {
  const styles = useStyles();
  const [share, setShare] = useState(false);
  const thumb = useRef(new Animated.Value(0)).current;
  const [trackWidth, setTrackWidth] = useState(0);

  const choose = (next: boolean) => {
    setShare(next);
    Animated.timing(thumb, { toValue: next ? 1 : 0, duration: 320, easing: PAGE_EASING, useNativeDriver: true }).start();
  };

  return (
    <View style={styles.previewCenter}>
      <View style={styles.segmented} onLayout={(event) => setTrackWidth(event.nativeEvent.layout.width)}>
        <Animated.View
          style={[styles.segmentThumb, {
            width: (trackWidth - 8) / 2,
            transform: [{ translateX: thumb.interpolate({ inputRange: [0, 1], outputRange: [0, (trackWidth - 8) / 2] }) }],
          }]}
        />
        {[['Library', false], ['Phone audio', true]].map(([label, value]) => (
          <View key={String(label)} style={styles.segmentSlot}>
            <PressableScale accessibilityRole="button" onPress={() => choose(Boolean(value))} style={styles.segment}>
              <Text style={[styles.segmentLabel, share === value && styles.segmentLabelOn]}>{String(label)}</Text>
            </PressableScale>
          </View>
        ))}
      </View>
      <View style={styles.deck}>
        <View style={styles.deckTile}><Text style={styles.deckLetter}>{share ? '◉' : 'A'}</Text></View>
        <View style={styles.deckText}>
          <Text style={styles.deckTitle}>{share ? 'Phone audio' : 'addiction'}</Text>
          <Text style={styles.deckSub}>{share ? 'Live from this phone' : 'MP3 · 320 kbps'}</Text>
        </View>
        <View style={styles.deckPlay}><View style={styles.deckTriangle} /></View>
      </View>
      <View style={styles.pills}>
        <Text style={styles.pill}>Full quality</Text>
        <Text style={styles.pill}>No internet needed</Text>
      </View>
    </View>
  );
}

const SLIDES: Slide[] = [
  {
    key: 'sync',
    title: ['Every phone, ', 'one', ' sound'],
    body: 'Huddle plays music on all your friends\' phones at exactly the same moment. No speaker needed.',
    Preview: SyncPreview,
  },
  {
    key: 'host',
    title: ['Start a ', 'party', ''],
    body: 'Your phone plays the music and shows a code for friends to scan.',
    Preview: HostPreview,
  },
  {
    key: 'join',
    title: ['Friends ', 'scan', ' and join'],
    body: 'Any phone camera works, no app needed. Everyone just joins the same Wi-Fi or your hotspot.',
    Preview: JoinPreview,
  },
  {
    key: 'timing',
    title: ['Line up the ', 'timing', ''],
    body: 'Tap Sync everyone. Huddle listens to each phone for about 10 seconds and lines them all up.',
    Preview: TimingPreview,
  },
  {
    key: 'play',
    title: ['Play ', 'anything', ''],
    body: 'Songs from your library at full quality, or live sound from any app on this phone.',
    Preview: PlayPreview,
  },
];

export function Intro({ onChoose }: { onChoose: (mode: Mode) => void }) {
  const styles = useStyles();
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
    Animated.timing(glide, { toValue: index * width, duration: PAGE_MS, easing: PAGE_EASING, useNativeDriver: false }).start();
  };
  const onSettle = (event: NativeSyntheticEvent<NativeScrollEvent>) =>
    setPage(Math.round(event.nativeEvent.contentOffset.x / width));

  const onPage = (from: number, to: number, values: [number, number]) => scrollX.interpolate({
    inputRange: [from * width, to * width],
    outputRange: values,
    extrapolate: 'clamp',
  });

  return (
    <View style={styles.screen}>
      <View style={styles.top}>
        <Animated.View pointerEvents={page > 0 ? 'auto' : 'none'} style={{ opacity: onPage(0, 1, [0, 1]) }}>
          <PressableScale accessibilityRole="button" accessibilityLabel="Previous page" onPress={() => goTo(page - 1)} style={styles.topButton}>
            <Text style={styles.topLabel}>Back</Text>
          </PressableScale>
        </Animated.View>
        <Animated.View pointerEvents={page < last ? 'auto' : 'none'} style={{ opacity: onPage(last - 1, last, [1, 0]) }}>
          <PressableScale accessibilityRole="button" onPress={() => goTo(last)} style={styles.topButton}>
            <Text style={[styles.topLabel, styles.skipLabel]}>Skip</Text>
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
          const fade = scrollX.interpolate({ inputRange: range, outputRange: [0, 1, 0] });
          const Preview = slide.Preview;
          return (
            <View key={slide.key} style={[styles.slide, { width }]}>
              <Animated.View style={[styles.preview, { opacity: fade }]}>
                <Preview active={page === index} />
              </Animated.View>
              <Animated.View style={[styles.copy, { opacity: fade, transform: [{ translateX: shift }] }]}>
                <Text style={styles.title} accessibilityRole="header">
                  {slide.title[0]}<Text style={styles.accentWord}>{slide.title[1]}</Text>{slide.title[2]}
                </Text>
                <Text style={styles.body}>{slide.body}</Text>
              </Animated.View>
            </View>
          );
        })}
      </Animated.ScrollView>

      <View style={styles.bottom}>
        <View style={styles.segments} accessibilityLabel={`Page ${page + 1} of ${SLIDES.length}`}>
          {SLIDES.map((slide, index) => (
            <View key={slide.key} style={styles.pageSegment}>
              {/* Fills from the left as the swipe reaches this page, tracking the finger exactly. */}
              <Animated.View
                style={[styles.pageSegmentFill, {
                  transform: [{
                    scaleX: scrollX.interpolate({
                      inputRange: [(index - 1) * width, index * width],
                      outputRange: [0, 1],
                      extrapolate: 'clamp',
                    }),
                  }],
                }]}
              />
            </View>
          ))}
        </View>

        {/* Both sets stay mounted in one slot and trade places as you reach the end. */}
        <View style={styles.actions}>
          <Animated.View
            pointerEvents={page < last ? 'auto' : 'none'}
            style={[styles.layer, { opacity: onPage(last - 1, last, [1, 0]) }]}
          >
            <Button label="Next" onPress={() => goTo(page + 1)} />
          </Animated.View>
          <Animated.View
            pointerEvents={page === last ? 'auto' : 'none'}
            style={[styles.layer, styles.choices, {
              opacity: onPage(last - 1, last, [0, 1]),
              transform: [{ translateY: onPage(last - 1, last, [12, 0]) }],
            }]}
          >
            <Button label="Host a party" onPress={() => onChoose('host')} />
            <Button kind="secondary" label="Join a party" onPress={() => onChoose('guest')} />
          </Animated.View>
        </View>
      </View>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  screen: { flex: 1, backgroundColor: 'transparent' },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingTop: 8, minHeight: 52 },
  topButton: { minHeight: 44, paddingHorizontal: 12, justifyContent: 'center' },
  topLabel: { ...type.headline, color: c.text },
  skipLabel: { ...type.subhead, fontSize: 15, color: c.text2 },
  slide: { flex: 1, justifyContent: 'center', paddingHorizontal: 24, gap: 28 },
  preview: { height: PREVIEW_HEIGHT, justifyContent: 'center' },
  copy: { gap: 10 },
  // The serif accent word is taller than the sans; a roomier line keeps its tails from being cut.
  title: { ...type.largeTitle, lineHeight: 42, paddingBottom: 2, color: c.text },
  accentWord: { ...font.accent, fontSize: 34, lineHeight: 42, color: c.text },
  body: { ...type.body, color: c.text2 },
  bottom: { paddingHorizontal: 20, paddingBottom: 28, gap: 22 },
  segments: { flexDirection: 'row', alignSelf: 'center', gap: SEGMENT_GAP },
  pageSegment: { width: SEGMENT, height: 4, borderRadius: 2, overflow: 'hidden', backgroundColor: c.line },
  pageSegmentFill: { flex: 1, borderRadius: 2, backgroundColor: c.accent, transformOrigin: 'left' },
  actions: { height: 54 * 2 + 10 },
  layer: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  choices: { gap: 10 },

  previewCenter: { alignItems: 'center', justifyContent: 'center', gap: 16 },
  // Sync
  phonesRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 28, height: 170 },
  ringLayer: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  ring: { position: 'absolute', width: 140, height: 140, borderRadius: 70, borderWidth: 2, borderColor: c.accent },
  phone: { width: 58, height: 100, borderRadius: 16, borderWidth: 2, borderColor: c.line, backgroundColor: c.surface, overflow: 'hidden', alignItems: 'center' },
  phoneHost: { width: 66, height: 116, backgroundColor: c.accent, borderColor: c.accent },
  phoneGlow: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: c.accent },
  phoneNotch: { width: 16, height: 4, borderRadius: 2, backgroundColor: c.line, marginTop: 7 },
  phoneNotchHost: { backgroundColor: 'rgba(4, 6, 7, 0.25)' },
  legend: { flexDirection: 'row', gap: 46 },
  legendText: { ...type.caption, color: c.text3 },
  legendStrong: { color: c.text },
  // Host
  miniScreen: { width: 220, padding: 18, gap: 6, borderRadius: 28, backgroundColor: c.surface },
  miniTitle: { ...type.headline, color: c.text },
  miniStatus: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  statusDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: c.text3 },
  statusDotOn: { backgroundColor: c.success },
  miniCaption: { ...type.caption, color: c.text2 },
  miniBody: { height: 140, alignItems: 'center', justifyContent: 'center' },
  miniButton: { minHeight: 44, paddingHorizontal: 20, borderRadius: 999, backgroundColor: c.accent, alignItems: 'center', justifyContent: 'center' },
  miniButtonLabel: { ...type.subhead, ...font.semibold, color: c.onAccent },
  smallButton: { minHeight: 36, paddingHorizontal: 16 },
  qr: { backgroundColor: '#FFFFFF', borderRadius: 10 },
  finder: { position: 'absolute', borderColor: '#040607', borderRadius: 3 },
  qrDot: { position: 'absolute', backgroundColor: '#040607', borderRadius: 2 },
  hint: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: c.accentSoft },
  hintDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: c.accentInk },
  hintLabel: { ...type.caption, color: c.accentInk },
  // Join
  viewfinder: { width: 150, height: 150, borderRadius: 30, backgroundColor: c.surface2, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  scanLine: { position: 'absolute', left: 18, right: 18, height: 2, borderRadius: 1, backgroundColor: c.accent },
  found: { position: 'absolute', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: c.success },
  foundLabel: { ...type.caption, color: '#FFFFFF' },
  corner: { position: 'absolute', width: 26, height: 26, borderColor: c.accent },
  tl: { top: 0, left: 0, borderTopWidth: 3, borderLeftWidth: 3, borderTopLeftRadius: 30 },
  tr: { top: 0, right: 0, borderTopWidth: 3, borderRightWidth: 3, borderTopRightRadius: 30 },
  bl: { bottom: 0, left: 0, borderBottomWidth: 3, borderLeftWidth: 3, borderBottomLeftRadius: 30 },
  br: { bottom: 0, right: 0, borderBottomWidth: 3, borderRightWidth: 3, borderBottomRightRadius: 30 },
  friendRow: { flexDirection: 'row', gap: 18 },
  friend: { alignItems: 'center', gap: 6 },
  avatar: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  avatarLetter: { ...type.headline },
  friendName: { ...type.caption, color: c.text2 },
  // Timing
  timingCard: { width: 280, padding: 18, gap: 14, borderRadius: 24, backgroundColor: c.surface },
  waveRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  waveLabel: { ...type.caption, width: 36, color: c.text2 },
  waveClip: { flex: 1, height: 48, overflow: 'hidden', justifyContent: 'center' },
  wave: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  bar: { width: 6, borderRadius: 3 },
  timingFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 },
  chip: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: c.surface2 },
  chipOk: { backgroundColor: c.accentSoft },
  chipLabel: { ...type.caption, color: c.text2 },
  chipOkLabel: { color: c.success },
  // Play
  segmented: { flexDirection: 'row', width: 280, padding: 4, borderRadius: 14, backgroundColor: c.surface2 },
  segmentThumb: { position: 'absolute', top: 4, bottom: 4, left: 4, borderRadius: 10, backgroundColor: c.surface },
  segmentSlot: { flex: 1 },
  segment: { minHeight: 38, alignItems: 'center', justifyContent: 'center' },
  segmentLabel: { ...type.subhead, color: c.text2 },
  segmentLabelOn: { ...font.semibold, color: c.text },
  deck: { flexDirection: 'row', alignItems: 'center', gap: 12, width: 280, padding: 10, borderRadius: 22, backgroundColor: c.surface, borderWidth: 1, borderColor: c.line },
  deckTile: { width: 44, height: 44, borderRadius: 12, backgroundColor: c.accent, alignItems: 'center', justifyContent: 'center' },
  deckLetter: { ...type.headline, color: c.onAccent },
  deckText: { flex: 1 },
  deckTitle: { ...type.headline, fontSize: 15, color: c.text },
  deckSub: { ...type.caption, color: c.text2 },
  deckPlay: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  deckTriangle: {
    width: 0,
    height: 0,
    marginLeft: 4,
    borderTopWidth: 9,
    borderBottomWidth: 9,
    borderLeftWidth: 14,
    borderTopColor: 'transparent',
    borderBottomColor: 'transparent',
    borderLeftColor: c.text,
  },
  pills: { flexDirection: 'row', gap: 8 },
  pill: { ...type.caption, color: c.text2, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: c.surface2, overflow: 'hidden' },
}));
