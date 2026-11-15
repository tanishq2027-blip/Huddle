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
import { font, makeStyles, palettes, settleSpring, ThemeContext, type, useTheme } from './src/theme';
import type { Theme, ThemeChoice } from './src/theme';

const BASE_URL = 'http://127.0.0.1:8080';
const INTRO_KEY = 'huddle-intro-seen';
const THEME_KEY = 'huddle-theme';
/** Older versions saved the chosen mode, which also means the intro was seen. */
const LEGACY_MODE_KEY = 'huddle-mode';
const MIN_BOTTOM_GAP = 8;
const HOST_TABS = ['Music', 'Party', 'Lights'] as const;
const GUEST_TABS = ['Party', 'Listen'] as const;
/** Pages slide on the iOS drawer curve: quick to start, gentle to settle. */
const SLIDE_MS = 340;
const SLIDE_EASE = Easing.bezier(0.32, 0.72, 0, 1);
const THEME_FADE_MS = 260;
const PILL_INSET = 10;
type Tab = (typeof HOST_TABS)[number] | (typeof GUEST_TABS)[number];
type WebPage = { injectJavaScript: (script: string) => void } | null;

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
    // Timing starts from the current value, so a tap mid-slide simply re-aims it.
    Animated.timing(progress, { toValue: index, duration: SLIDE_MS, easing: SLIDE_EASE, useNativeDriver: true }).start();
  }, [index, progress]);

  const positions = tabs.map((_, position) => position);
  const pages = (
    <View style={styles.pages}>
      {tabs.map((name, position) => (
        <Animated.View
          key={name}
          pointerEvents={name === tab ? 'auto' : 'none'}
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
  const tabWidth = width / tabs.length;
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
  const [tab, setTab] = useState<Tab>('Music');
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

  // Every page follows the app's appearance.
  useEffect(() => {
    for (const page of Object.values(webPages.current)) {
      page?.injectJavaScript(`window.__huddleSystem = ${JSON.stringify(themeState.system)}; window.huddleSetTheme && window.huddleSetTheme(${JSON.stringify(choice)}); true;`);
    }
  }, [choice, themeState.system]);

  const choose = (next: Mode) => {
    setMode(next);
    setShowIntro(false);
    setTab(next === 'guest' ? 'Listen' : 'Music');
    if (next === 'host') setPartyUrl(null);
    AsyncStorage.setItem(INTRO_KEY, '1').catch(() => {});
  };

  const onThemeMessage = (message: string) => {
    const next = message.slice('theme:'.length);
    if (next === 'light' || next === 'dark' || next === 'system') themeState.setChoice(next, true);
  };

  const onVibeMessage = (event: WebViewMessageEvent) => {
    const message = event.nativeEvent.data;
    if (message === 'torch-on') HuddleServer.setTorch(true);
    if (message === 'torch-off') HuddleServer.setTorch(false);
    if (message === 'bright-on') HuddleServer.setFullBrightness(true);
    if (message === 'bright-off') HuddleServer.setFullBrightness(false);
    if (message.startsWith('theme:')) onThemeMessage(message);
  };

  const onPageMessage = (event: WebViewMessageEvent) => {
    const message = event.nativeEvent.data;
    if (message === 'start-sharing') HuddleServer.startSharing();
    if (message === 'stop-sharing') HuddleServer.stopSharing();
    if (message === 'show-intro') setShowIntro(true);
    if (message.startsWith('theme:')) onThemeMessage(message);
    if (message === 'end-party') {
      HuddleServer.stopSharing();
      setMode(null);
    }
  };

  const hosting = mode === 'host';
  const tabs = hosting ? HOST_TABS : GUEST_TABS;
  const web = (name: Tab, uri: string, onMessage: (event: WebViewMessageEvent) => void) => (
    <WebView
      ref={(page) => { webPages.current[name] = page; }}
      style={[styles.web, { backgroundColor: c.bg }]}
      containerStyle={{ backgroundColor: c.bg }}
      source={{ uri }}
      injectedJavaScriptBeforeContentLoaded={themeScript}
      mediaCapturePermissionGrantType="grant"
      mediaPlaybackRequiresUserAction={false}
      onMessage={onMessage}
    />
  );
  const listen = partyUrl ? (
    <View style={styles.fill}>
      {web('Listen', partyUrl, onVibeMessage)}
      <PressableScale accessibilityRole="button" accessibilityLabel="Leave party" onPress={() => setPartyUrl(null)} style={styles.leave}>
        <Text style={styles.leaveLabel}>Leave</Text>
      </PressableScale>
    </View>
  ) : (
    <Scanner onJoin={setPartyUrl} />
  );
  const { pages, pill } = useTabPages(tabs, tab, hosting ? {
    Music: web('Music', `${BASE_URL}/host?view=music`, onPageMessage),
    Party: web('Party', `${BASE_URL}/host?view=control`, onPageMessage),
    // On the host's phone this page is the Lights tab, and it also plays the music.
    Lights: web('Lights', `${BASE_URL}/?autojoin=1`, onVibeMessage),
  } : {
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
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <StatusBar barStyle={dark ? 'light-content' : 'dark-content'} />
      {mode && (
        <>
          {pages}
          <View style={[styles.tabs, { paddingBottom: Math.max(insets.bottom, MIN_BOTTOM_GAP) }]}>
            <Animated.View style={[styles.pill, pill]} />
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
  page: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: c.bg },
  web: { flex: 1 },
  // The active tab page is raised, so the intro must sit above every page, web views included.
  intro: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 10, elevation: 10, backgroundColor: c.bg },
  themeFade: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 30, elevation: 30 },
  tabs: { flexDirection: 'row', paddingTop: 6, backgroundColor: c.bg, borderTopWidth: 1, borderTopColor: c.line },
  pill: { position: 'absolute', top: 6, left: 0, height: 44, borderRadius: 999, backgroundColor: c.accentSoft },
  tab: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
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
