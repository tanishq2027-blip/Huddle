import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  Animated,
  AppState,
  Easing,
  PermissionsAndroid,
  Pressable,
  StatusBar,
  Text,
  useColorScheme,
  useWindowDimensions,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as ScreenOrientation from 'expo-screen-orientation';
import { useKeepAwake } from 'expo-keep-awake';
import { WebView } from 'react-native-webview';
import type { WebViewMessageEvent } from 'react-native-webview';
import HuddleServer from './modules/huddle-server';
import { GuestHome } from './src/GuestHome';
import { Intro } from './src/Intro';
import { ModePicker } from './src/ModePicker';
import type { Mode } from './src/Intro';
import { PressableScale } from './src/PressableScale';
import { Backdrop } from './src/Backdrop';
import { Scanner } from './src/Scanner';
import { font, makeStyles, palettes, settleSpring, ThemeContext, type, useTheme } from './src/theme';
import type { Theme, ThemeChoice } from './src/theme';

const BASE_URL = 'http://127.0.0.1:8080';
const INTRO_KEY = 'huddle-intro-seen';
const THEME_KEY = 'huddle-theme';
/** Older versions saved the chosen mode, which also means the intro was seen. */
const LEGACY_MODE_KEY = 'huddle-mode';
const MIN_BOTTOM_GAP = 8;
const HOST_TABS = ['Party', 'Music', 'Lights'] as const;
const GUEST_TABS = ['Party', 'Listen'] as const;
/** Pages slide on the iOS drawer curve: quick to start, gentle to settle. */
const SLIDE_MS = 300;
const SLIDE_EASE = Easing.bezier(0.32, 0.72, 0, 1);
const THEME_FADE_MS = 260;
const PILL_INSET = 7;
/** The tab bar floats as an island above the bottom edge. */
/** Same width, height and corners as the floating player, so the two read as a pair. */
const ISLAND_HEIGHT = 64;
const ISLAND_SIDE = 16;
const ISLAND_RADIUS = 28;
const ISLAND_LIFT = 6;
type Tab = (typeof HOST_TABS)[number] | (typeof GUEST_TABS)[number];
type WebPage = { injectJavaScript: (script: string) => void } | null;
/** Web pages are see-through, so the one moving backdrop shows behind every tab. */
const WEB_STYLE = { flex: 1, backgroundColor: 'transparent' } as const;

function TabButton({ name, active, onPress }: { name: Tab; active: boolean; onPress: () => void }) {
  const styles = useStyles();
  return (
    <Pressable accessibilityRole="tab" accessibilityState={{ selected: active }} onPress={onPress} style={styles.tab}>
      <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>{name}</Text>
    </Pressable>
  );
}

/**
 * The pages sit side by side like one strip and slide to the tab you picked, on the same
 * curve as the tab pill, so content and indicator always move as one.
 */
function useTabPages(tabs: readonly Tab[], tab: Tab, content: Partial<Record<Tab, ReactNode>>) {
  const styles = useStyles();
  const { width } = useWindowDimensions();
  const index = Math.max(0, tabs.indexOf(tab));
  const progress = useRef(new Animated.Value(index)).current;

  useEffect(() => {
    // Pages are cached layers, so sliding only moves textures. Timing starts from the
    // current value, so a tap mid-slide simply re-aims it.
    Animated.timing(progress, { toValue: index, duration: SLIDE_MS, easing: SLIDE_EASE, useNativeDriver: true }).start();
  }, [index, progress]);

  const positions = tabs.map((_, position) => position);
  const pages = (
    <View style={styles.pages}>
      {tabs.map((name, position) => (
        <Animated.View
          key={name}
          pointerEvents={name === tab ? 'auto' : 'none'}
          // Each page is kept as one cached layer, so the moving backdrop underneath never forces
          // a web view to redraw; only real changes on the page do.
          renderToHardwareTextureAndroid
          style={[styles.page, {
            zIndex: name === tab ? 1 : 0,
            transform: [{
              translateX: progress.interpolate({ inputRange: positions, outputRange: positions.map((other) => (position - other) * width) }),
            }],
          }]}
        >
          {content[name]}
        </Animated.View>
      ))}
    </View>
  );
  const tabWidth = (width - ISLAND_SIDE * 2) / tabs.length;
  const pill = {
    width: tabWidth - PILL_INSET * 2,
    transform: [{
      translateX: progress.interpolate({
        inputRange: tabs.length > 1 ? positions : [0, 1],
        outputRange: (tabs.length > 1 ? positions : [0, 1]).map((position) => position * tabWidth + PILL_INSET),
      }),
    }],
  };
  return { pages, pill };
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
    HuddleServer.preferHighRefreshRate();
    const subscription = AppState.addEventListener('change', (status) => {
      if (status !== 'active') return;
      read();
      HuddleServer.preferHighRefreshRate();
    });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, []);
  return insets;
}

/** Light, dark or follow the phone; remembered, and shared with every web page. */
function useThemeChoice() {
  const system: 'light' | 'dark' = useColorScheme() === 'dark' ? 'dark' : 'light';
  const [choice, setChoiceState] = useState<ThemeChoice>('system');
  const fade = useRef(new Animated.Value(0)).current;
  const [fadeColor, setFadeColor] = useState<string | null>(null);

  useEffect(() => {
    AsyncStorage.getItem(THEME_KEY).then((saved) => {
      if (saved === 'light' || saved === 'dark' || saved === 'system') setChoiceState(saved);
    }).catch(() => {});
  }, []);

  const resolved = choice === 'system' ? system : choice;
  /** Native changes fade the whole screen across; web pages run their own reveal. */
  const setChoice = (next: ThemeChoice, fromWeb = false) => {
    if (!fromWeb) {
      setFadeColor(palettes[resolved].bg);
      fade.setValue(1);
      Animated.timing(fade, { toValue: 0, duration: THEME_FADE_MS, easing: Easing.out(Easing.quad), useNativeDriver: true })
        .start(() => setFadeColor(null));
    }
    setChoiceState(next);
    AsyncStorage.setItem(THEME_KEY, next).catch(() => {});
  };
  return { choice, resolved, system, setChoice, fade, fadeColor };
}

type ThemeState = ReturnType<typeof useThemeChoice>;

export default function App() {
  const insets = useSystemInsets();
  useKeepAwake();
  const themeState = useThemeChoice();
  const theme: Theme = useMemo(() => ({
    c: palettes[themeState.resolved],
    dark: themeState.resolved === 'dark',
    choice: themeState.choice,
    setChoice: (next) => themeState.setChoice(next),
  }), [themeState]);

  return (
    <ThemeContext.Provider value={theme}>
      <Shell insets={insets} themeState={themeState} />
    </ThemeContext.Provider>
  );
}

function Shell({ insets, themeState }: { insets: { top: number; bottom: number }; themeState: ThemeState }) {
  const styles = useStyles();
  const { c, dark, choice } = useTheme();
  const [loaded, setLoaded] = useState(false);
  const [mode, setMode] = useState<Mode | null>(null);
  const [showIntro, setShowIntro] = useState(false);
  const [tab, setTab] = useState<Tab>('Party');
  const [partyUrl, setPartyUrl] = useState<string | null>(null);
  const webPages = useRef<Partial<Record<Tab, WebPage>>>({});
  const themeScript = `window.__huddleTheme = ${JSON.stringify(choice)}; window.__huddleSystem = ${JSON.stringify(themeState.system)}; true;`;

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

  // Only the Lights tab may turn sideways (a phone held up as a light); everything else
  // stays upright.
  const canRotate = mode === 'host' && tab === 'Lights' && !showIntro;
  useEffect(() => {
    const change = canRotate
      ? ScreenOrientation.unlockAsync()
      : ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP);
    change.catch(() => {});
  }, [canRotate]);

  // Every page follows the app's appearance.
  useEffect(() => {
    for (const page of Object.values(webPages.current)) {
      page?.injectJavaScript(`window.__huddleSystem = ${JSON.stringify(themeState.system)}; window.huddleSetTheme && window.huddleSetTheme(${JSON.stringify(choice)}); true;`);
    }
  }, [choice, themeState.system]);

  const choose = (next: Mode) => {
    setMode(next);
    setShowIntro(false);
    // Hosts land on Party, where the code to share is.
    setTab(next === 'guest' ? 'Listen' : 'Party');
    if (next === 'host') setPartyUrl(null);
    AsyncStorage.setItem(INTRO_KEY, '1').catch(() => {});
  };

  const onThemeMessage = (message: string) => {
    const next = message.slice('theme:'.length);
    if (next === 'light' || next === 'dark' || next === 'system') themeState.setChoice(next, true);
  };

  // A sheet in a web page dims that page; the app dims its status bar and tab island to match.
  const dim = useRef(new Animated.Value(0)).current;
  const [dimmed, setDimmed] = useState(false);
  const onDimMessage = (message: string) => {
    if (message !== 'dim:on' && message !== 'dim:off') return;
    const on = message === 'dim:on';
    setDimmed(on);
    Animated.timing(dim, { toValue: on ? 1 : 0, duration: on ? 300 : 240, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
  };
  const closeSheets = () => {
    for (const page of Object.values(webPages.current)) page?.injectJavaScript('window.huddleCloseSheet && window.huddleCloseSheet(); true;');
  };

  const onVibeMessage = (event: WebViewMessageEvent) => {
    const message = event.nativeEvent.data;
    onDimMessage(message);
    if (message === 'torch-on') HuddleServer.setTorch(true);
    if (message === 'torch-off') HuddleServer.setTorch(false);
    if (message === 'bright-on') HuddleServer.setFullBrightness(true);
    if (message === 'bright-off') HuddleServer.setFullBrightness(false);
    if (message.startsWith('theme:')) onThemeMessage(message);
  };

  const onPageMessage = (event: WebViewMessageEvent) => {
    const message = event.nativeEvent.data;
    onDimMessage(message);
    if (message === 'start-sharing') HuddleServer.startSharing();
    if (message === 'stop-sharing') HuddleServer.stopSharing();
    if (message === 'show-intro') setShowIntro(true);
    if (message === 'bright-on') HuddleServer.setFullBrightness(true);
    if (message === 'bright-off') HuddleServer.setFullBrightness(false);
    if (message.startsWith('theme:')) onThemeMessage(message);
    if (message === 'end-party') {
      HuddleServer.stopSharing();
      setMode(null);
    }
  };

  const hosting = mode === 'host';
  const tabs = hosting ? HOST_TABS : GUEST_TABS;
  // The latest handlers, reached through stable functions, so web views never re-render.
  const handlers = useRef({ onPageMessage, onVibeMessage });
  handlers.current = { onPageMessage, onVibeMessage };
  const stablePage = useRef((event: WebViewMessageEvent) => handlers.current.onPageMessage(event)).current;
  const stableVibe = useRef((event: WebViewMessageEvent) => handlers.current.onVibeMessage(event)).current;
  /** Only read before a page loads; later theme changes are pushed in by script. */
  const firstThemeScript = useRef(themeScript);
  firstThemeScript.current = themeScript;
  const choiceRef = useRef(choice);
  choiceRef.current = choice;
  const systemRef = useRef(themeState.system);
  systemRef.current = themeState.system;
  const web = (name: Tab, address: string, onMessage: (event: WebViewMessageEvent) => void) => {
    // The page learns it is inside the app, and its starting theme, from its address.
    const uri = `${address}${address.includes('?') ? '&' : '?'}app=1&theme=${choiceRef.current}&system=${systemRef.current}`;
    return (
    <WebView
      ref={(page) => { webPages.current[name] = page; }}
      style={WEB_STYLE}
      containerStyle={WEB_STYLE}
      source={{ uri }}
      injectedJavaScriptBeforeContentLoaded={firstThemeScript.current}
      mediaCapturePermissionGrantType="grant"
      mediaPlaybackRequiresUserAction={false}
      showsVerticalScrollIndicator={false}
      showsHorizontalScrollIndicator={false}
      overScrollMode="never"
      onLoadEnd={() => webPages.current[name]?.injectJavaScript(`window.__huddleSystem = ${JSON.stringify(systemRef.current)}; window.huddleSetTheme && window.huddleSetTheme(${JSON.stringify(choiceRef.current)}); true;`)}
      onMessage={onMessage}
    />
    );
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const hostPages = useMemo(() => hosting ? {
    Music: web('Music', `${BASE_URL}/host?view=music`, stablePage),
    Party: web('Party', `${BASE_URL}/host?view=control`, stablePage),
    // On the host's phone this page is the Lights tab, and it also plays the music.
    Lights: web('Lights', `${BASE_URL}/?autojoin=1`, stableVibe),
  } : null, [hosting]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const listenPage = useMemo(() => (partyUrl ? web('Listen', partyUrl, stableVibe) : null), [partyUrl]);
  const listen = partyUrl ? (
    <View style={styles.fill}>
      {listenPage}
      <PressableScale accessibilityRole="button" accessibilityLabel="Leave party" onPress={() => setPartyUrl(null)} style={styles.leave}>
        <Text style={styles.leaveLabel}>Leave</Text>
      </PressableScale>
    </View>
  ) : (
    <Scanner onJoin={setPartyUrl} />
  );
  const { pages, pill } = useTabPages(tabs, tab, hostPages ?? {
    Party: (
      <GuestHome
        joined={partyUrl !== null}
        onHost={() => choose('host')}
        onLeave={() => setPartyUrl(null)}
        onIntro={() => setShowIntro(true)}
      />
    ),
    Listen: listen,
  });
  const introIn = useRef(new Animated.Value(0)).current;
  const introRise = introIn.interpolate({ inputRange: [0, 1], outputRange: [24, 0] });

  useEffect(() => {
    if (showIntro || !mode) Animated.spring(introIn, { toValue: 1, ...settleSpring }).start();
    else introIn.setValue(0);
  }, [showIntro, mode, introIn]);

  if (!loaded) return <View style={styles.screen} />;

  return (
    <View style={styles.screen}>
      <StatusBar barStyle={dark ? 'light-content' : 'dark-content'} />
      {/* Edge to edge, under the status and navigation bars too. */}
      <Backdrop />
      <View style={[styles.fill, { paddingTop: insets.top }]}>
      {mode && (
        <>
          {/* Pages stop just above the island, so the floating player sits right on top of it. */}
          <View style={[styles.fill, { marginBottom: ISLAND_HEIGHT + Math.max(insets.bottom, MIN_BOTTOM_GAP) + ISLAND_LIFT }]}>
            {pages}
          </View>
          <View style={[styles.island, { bottom: Math.max(insets.bottom, MIN_BOTTOM_GAP) + ISLAND_LIFT }]}>
            <Animated.View style={[styles.pill, pill]} />
            {tabs.map((name) => (
              <TabButton key={name} name={name} active={tab === name} onPress={() => setTab(name)} />
            ))}
          </View>
        </>
      )}
      </View>
      {mode && (
        // Covers only what the web page can't: the status bar above it and the island below.
        <>
          <Animated.View pointerEvents={dimmed ? 'auto' : 'none'} style={[styles.dimTop, { height: insets.top, opacity: dim }]}>
            <Pressable accessibilityLabel="Close" style={styles.fill} onPress={closeSheets} />
          </Animated.View>
          <Animated.View
            pointerEvents={dimmed ? 'auto' : 'none'}
            style={[styles.dimBottom, { height: ISLAND_HEIGHT + Math.max(insets.bottom, MIN_BOTTOM_GAP) + ISLAND_LIFT, opacity: dim }]}
          >
            <Pressable accessibilityLabel="Close" style={styles.fill} onPress={closeSheets} />
          </Animated.View>
        </>
      )}
      {/* The intro covers the app instead of replacing it, so a host's music keeps playing. */}
      {(showIntro || !mode) && (
        <Animated.View style={[styles.intro, { opacity: introIn }]}>
          <Backdrop />
          <Animated.View style={[styles.introBody, { paddingTop: insets.top, paddingBottom: insets.bottom, transform: [{ translateY: introRise }] }]}>
          {showIntro ? (
            <Intro onChoose={choose} />
          ) : (
            <ModePicker onChoose={choose} onIntro={() => setShowIntro(true)} />
          )}
          </Animated.View>
        </Animated.View>
      )}
      {themeState.fadeColor && (
        <Animated.View pointerEvents="none" style={[styles.themeFade, { backgroundColor: themeState.fadeColor, opacity: themeState.fade }]} />
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  screen: { flex: 1, backgroundColor: c.bg },
  fill: { flex: 1 },
  pages: { flex: 1 },
  page: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  // Pages are see-through, so the one moving backdrop shows behind every tab.
  web: { flex: 1, backgroundColor: 'transparent' },
  // The active tab page is raised, so the intro must sit above every page, web views included.
  intro: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 10, elevation: 10 },
  introBody: { flex: 1 },
  dimTop: { position: 'absolute', top: 0, left: 0, right: 0, backgroundColor: c.scrim, zIndex: 5, elevation: 5 },
  dimBottom: { position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: c.scrim, zIndex: 5, elevation: 5 },
  themeFade: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 30, elevation: 30 },
  island: {
    position: 'absolute',
    left: ISLAND_SIDE,
    right: ISLAND_SIDE,
    height: ISLAND_HEIGHT,
    flexDirection: 'row',
    borderRadius: ISLAND_RADIUS,
    backgroundColor: c.island,
    borderWidth: 1,
    borderColor: c.line,
  },
  pill: { position: 'absolute', top: 7, left: 0, height: ISLAND_HEIGHT - 16, borderRadius: ISLAND_RADIUS - 6, backgroundColor: c.accentSoft },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  tabLabel: { ...type.subhead, fontSize: 15, color: c.text2 },
  tabLabelActive: { ...font.semibold, color: c.text },
  leave: {
    position: 'absolute',
    top: 14,
    right: 64,
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: c.surface2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  leaveLabel: { ...type.subhead, ...font.semibold, color: c.text },
}));
