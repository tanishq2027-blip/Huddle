import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  Animated,
  AppState,
  PermissionsAndroid,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useKeepAwake } from 'expo-keep-awake';
import { WebView } from 'react-native-webview';
import type { WebViewMessageEvent } from 'react-native-webview';
import HuddleServer from './modules/huddle-server';
import { GuestHome } from './src/GuestHome';
import { Intro } from './src/Intro';
import { ModePicker } from './src/ModePicker';
import type { Mode } from './src/Intro';
import { PressableScale } from './src/PressableScale';
import { Scanner } from './src/Scanner';
import { colors, pressSpring, settleSpring } from './src/theme';

const BASE_URL = 'http://127.0.0.1:8080';
const INTRO_KEY = 'huddle-intro-seen';
/** Older versions saved the chosen mode, which also means the intro was seen. */
const LEGACY_MODE_KEY = 'huddle-mode';
const MIN_BOTTOM_GAP = 8;
const PAGE_SHIFT = 24;
const INDICATOR_WIDTH = 48;
const HOST_TABS = ['Control', 'Music', 'Listen'] as const;
const GUEST_TABS = ['Control', 'Listen'] as const;
type Tab = (typeof HOST_TABS)[number];

function TabButton({ name, active, onPress }: { name: Tab; active: boolean; onPress: () => void }) {
  const scale = useRef(new Animated.Value(1)).current;
  const pressTo = (toValue: number) => Animated.spring(scale, { toValue, ...pressSpring }).start();

  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      onPressIn={() => pressTo(0.94)}
      onPressOut={() => pressTo(1)}
      style={styles.tab}
    >
      <Animated.Text style={[styles.tabLabel, active && styles.tabLabelActive, { transform: [{ scale }] }]}>
        {name}
      </Animated.Text>
    </Pressable>
  );
}

/**
 * Pages crossfade and drift sideways toward the tab you picked, all following one spring,
 * so the indicator and the content always move together.
 */
function useTabPages(tabs: readonly Tab[], tab: Tab, content: Partial<Record<Tab, ReactNode>>) {
  const { width } = useWindowDimensions();
  const index = Math.max(0, tabs.indexOf(tab));
  const progress = useRef(new Animated.Value(index)).current;

  useEffect(() => {
    Animated.spring(progress, { toValue: index, ...settleSpring }).start();
  }, [index, progress]);

  const positions = tabs.map((_, position) => position);
  const pages = (
    <View style={styles.pages}>
      {tabs.map((name, position) => {
        const distance = positions.map((other) => other - position);
        return (
          <Animated.View
            key={name}
            pointerEvents={name === tab ? 'auto' : 'none'}
            style={[styles.page, {
              zIndex: name === tab ? 1 : 0,
              opacity: progress.interpolate({
                inputRange: positions,
                outputRange: distance.map((gap) => (gap === 0 ? 1 : 0)),
              }),
              transform: [{
                translateX: progress.interpolate({
                  inputRange: positions,
                  outputRange: distance.map((gap) => -gap * PAGE_SHIFT),
                }),
              }],
            }]}
          >
            {content[name]}
          </Animated.View>
        );
      })}
    </View>
  );
  const tabWidth = width / tabs.length;
  const indicator = {
    transform: [{
      translateX: progress.interpolate({
        inputRange: tabs.length > 1 ? positions : [0, 1],
        outputRange: (tabs.length > 1 ? positions : [0, 1]).map(
          (position) => position * tabWidth + (tabWidth - INDICATOR_WIDTH) / 2,
        ),
      }),
    }],
  };
  return { pages, indicator };
}

const INSET_RETRY_MS = 100;
const INSET_TRIES = 20;

/**
 * Reads the system bar heights from the live window. StatusBar.currentHeight is fixed at
 * startup and is sometimes 0, which put the app under the clock.
 */
function useSystemInsets() {
  const [insets, setInsets] = useState({ top: StatusBar.currentHeight ?? 0, bottom: 0 });

  useEffect(() => {
    let tries = 0;
    let timer: ReturnType<typeof setTimeout>;
    const read = () => {
      const measured = HuddleServer.systemInsets();
      if (measured.top > 0) setInsets(measured);
      else if (++tries < INSET_TRIES) timer = setTimeout(read, INSET_RETRY_MS);
    };
    read();
    const subscription = AppState.addEventListener('change', (status) => {
      if (status === 'active') read();
    });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, []);
  return insets;
}

export default function App() {
  const insets = useSystemInsets();
  useKeepAwake();
  const [loaded, setLoaded] = useState(false);
  const [mode, setMode] = useState<Mode | null>(null);
  const [showIntro, setShowIntro] = useState(false);
  const [tab, setTab] = useState<Tab>('Control');
  const [partyUrl, setPartyUrl] = useState<string | null>(null);

  useEffect(() => {
    PermissionsAndroid.requestMultiple([
      PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
      PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
    ]);
    AsyncStorage.multiGet([INTRO_KEY, LEGACY_MODE_KEY])
      .catch(() => [])
      .then((entries) => {
        if (!entries.some(([, value]) => value)) setShowIntro(true);
        setLoaded(true);
      });
  }, []);

  useEffect(() => {
    if (mode === 'host') HuddleServer.start();
    if (mode !== 'host') HuddleServer.stop();
  }, [mode]);

  const choose = (next: Mode) => {
    setMode(next);
    setShowIntro(false);
    setTab(next === 'guest' ? 'Listen' : 'Music');
    if (next === 'host') setPartyUrl(null);
    AsyncStorage.setItem(INTRO_KEY, '1').catch(() => {});
  };

  const onPageMessage = (event: WebViewMessageEvent) => {
    const message = event.nativeEvent.data;
    if (message === 'start-sharing') HuddleServer.startSharing();
    if (message === 'stop-sharing') HuddleServer.stopSharing();
    if (message === 'show-intro') setShowIntro(true);
    if (message === 'show-listen') setTab('Listen');
    if (message === 'end-party') {
      HuddleServer.stopSharing();
      setMode(null);
    }
  };

  const hosting = mode === 'host';
  const tabs = hosting ? HOST_TABS : GUEST_TABS;
  const hostPage = (view: 'control' | 'music') => (
    <WebView
      style={styles.web}
      source={{ uri: `${BASE_URL}/host?view=${view}` }}
      mediaCapturePermissionGrantType="grant"
      mediaPlaybackRequiresUserAction={false}
      onMessage={onPageMessage}
    />
  );
  const control = hosting ? hostPage('control') : (
    <GuestHome
      joined={partyUrl !== null}
      onHost={() => choose('host')}
      onLeave={() => setPartyUrl(null)}
      onIntro={() => setShowIntro(true)}
    />
  );
  // On the host's phone this page shows the QR code and also plays the music.
  const listen = hosting ? (
    <WebView style={styles.web} source={{ uri: `${BASE_URL}/?autojoin=1` }} mediaPlaybackRequiresUserAction={false} />
  ) : partyUrl ? (
    <View style={styles.web}>
      <WebView style={styles.web} source={{ uri: partyUrl }} mediaPlaybackRequiresUserAction={false} />
      <PressableScale accessibilityRole="button" accessibilityLabel="Leave party" onPress={() => setPartyUrl(null)} style={styles.leave}>
        <Text style={styles.leaveLabel}>Leave</Text>
      </PressableScale>
    </View>
  ) : (
    <Scanner onJoin={setPartyUrl} />
  );
  const { pages, indicator } = useTabPages(tabs, tab, {
    Control: control,
    Music: hosting ? hostPage('music') : undefined,
    Listen: listen,
  });
  const introIn = useRef(new Animated.Value(0)).current;
  const introRise = introIn.interpolate({ inputRange: [0, 1], outputRange: [32, 0] });

  useEffect(() => {
    if (showIntro || !mode) Animated.spring(introIn, { toValue: 1, ...settleSpring }).start();
    else introIn.setValue(0);
  }, [showIntro, mode, introIn]);

  if (!loaded) return <View style={styles.screen} />;

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <StatusBar barStyle="light-content" />
      {mode && (
        <>
          {pages}
          <View style={[styles.tabs, { paddingBottom: Math.max(insets.bottom, MIN_BOTTOM_GAP) }]}>
            <Animated.View style={[styles.indicator, indicator]} />
            {tabs.map((name) => (
              <TabButton key={name} name={name} active={tab === name} onPress={() => setTab(name)} />
            ))}
          </View>
        </>
      )}
      {/* The intro covers the app instead of replacing it, so a host's music keeps playing. */}
      {(showIntro || !mode) && (
        <Animated.View style={[styles.intro, { top: insets.top, opacity: introIn, transform: [{ translateY: introRise }] }]}>
          {showIntro ? (
            <Intro onChoose={choose} />
          ) : (
            <ModePicker onChoose={choose} onIntro={() => setShowIntro(true)} />
          )}
        </Animated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  pages: { flex: 1 },
  page: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: colors.bg },
  web: { flex: 1, backgroundColor: colors.bg },
  // The active tab page is raised, so the intro must sit above every page, web views included.
  intro: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 10,
    elevation: 10,
    backgroundColor: colors.bg,
  },
  tabs: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  indicator: {
    position: 'absolute',
    top: -1,
    left: 0,
    width: INDICATOR_WIDTH,
    height: 3,
    borderRadius: 2,
    backgroundColor: colors.lime,
  },
  tab: { flex: 1, minHeight: 56, alignItems: 'center', justifyContent: 'center' },
  tabLabel: { color: colors.muted, fontSize: 16, fontWeight: '700' },
  tabLabelActive: { color: colors.lime },
  leave: {
    position: 'absolute',
    top: 12,
    right: 12,
    minHeight: 40,
    paddingHorizontal: 16,
    borderRadius: 20,
    backgroundColor: 'rgba(23, 23, 31, 0.9)',
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  leaveLabel: { color: colors.text, fontSize: 15, fontWeight: '700' },
});
