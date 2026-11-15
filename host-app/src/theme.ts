import { createContext, useContext, useMemo } from 'react';
import { StyleSheet } from 'react-native';
import type { ImageStyle, TextStyle, ViewStyle } from 'react-native';

type AnyStyles = { readonly [key: string]: ViewStyle | TextStyle | ImageStyle };

/** The same tokens as public/style.css, so native screens and web pages always match. */
export type Palette = {
  bg: string;
  surface: string;
  surface2: string;
  line: string;
  text: string;
  text2: string;
  text3: string;
  accent: string;
  accentPress: string;
  onAccent: string;
  accentInk: string;
  accentSoft: string;
  success: string;
  danger: string;
  scrim: string;
  tints: Array<{ bg: string; ink: string }>;
};

export const palettes: Record<'light' | 'dark', Palette> = {
  light: {
    bg: '#FAF8F4',
    surface: '#FFFFFF',
    surface2: '#F2EFE8',
    line: '#E7E2D8',
    text: '#1C1A16',
    text2: '#6B665C',
    text3: '#9C968A',
    accent: '#F5C33B',
    accentPress: '#E3AE1F',
    onAccent: '#1C1A16',
    accentInk: '#8A6100',
    accentSoft: '#FDF1CF',
    success: '#2F9E6E',
    danger: '#D9534F',
    scrim: 'rgba(28, 26, 22, 0.32)',
    tints: [
      { bg: '#E6DDF6', ink: '#5B4A86' },
      { bg: '#DAF0E5', ink: '#2F6F52' },
      { bg: '#FBE2D6', ink: '#8C4A2C' },
      { bg: '#DCEAF7', ink: '#2F5B84' },
    ],
  },
  dark: {
    bg: '#141311',
    surface: '#1D1C19',
    surface2: '#262420',
    line: '#34312B',
    text: '#F5F2EA',
    text2: '#A8A296',
    text3: '#75706A',
    accent: '#F5C33B',
    accentPress: '#FFD25E',
    onAccent: '#1C1A16',
    accentInk: '#F7CD55',
    accentSoft: 'rgba(245, 195, 59, 0.14)',
    success: '#4CC38A',
    danger: '#F07167',
    scrim: 'rgba(0, 0, 0, 0.5)',
    tints: [
      { bg: '#3A3348', ink: '#CBBCF0' },
      { bg: '#2A3D34', ink: '#A6E0C2' },
      { bg: '#43322A', ink: '#F2BFA6' },
      { bg: '#2A3644', ink: '#AECDF0' },
    ],
  },
};

export type ThemeChoice = 'system' | 'light' | 'dark';
export type Theme = { c: Palette; dark: boolean; choice: ThemeChoice; setChoice: (choice: ThemeChoice) => void };

export const ThemeContext = createContext<Theme>({ c: palettes.light, dark: false, choice: 'system', setChoice: () => {} });
export const useTheme = () => useContext(ThemeContext);

/** Builds a screen's styles once per palette instead of on every render. */
export function makeStyles<T extends AnyStyles>(build: (c: Palette) => T & AnyStyles) {
  const cache = new Map<Palette, T>();
  return function useStyles(): T {
    const { c } = useTheme();
    return useMemo(() => {
      if (!cache.has(c)) cache.set(c, StyleSheet.create(build(c)));
      return cache.get(c)!;
    }, [c]);
  };
}

/** Friendly, readable type. The serif italic is only for a single accent word. */
export const font = {
  regular: { fontFamily: 'Plus Jakarta Sans', fontWeight: '400' as const },
  medium: { fontFamily: 'Plus Jakarta Sans', fontWeight: '500' as const },
  semibold: { fontFamily: 'Plus Jakarta Sans', fontWeight: '600' as const },
  accent: { fontFamily: 'Instrument Serif', fontStyle: 'italic' as const, fontWeight: '400' as const },
};

export const type = {
  largeTitle: { ...font.semibold, fontSize: 28, lineHeight: 34, letterSpacing: -0.3 },
  title: { ...font.semibold, fontSize: 22, lineHeight: 28, letterSpacing: -0.2 },
  headline: { ...font.semibold, fontSize: 17, lineHeight: 22 },
  body: { ...font.regular, fontSize: 16, lineHeight: 24 },
  subhead: { ...font.medium, fontSize: 14, lineHeight: 20 },
  caption: { ...font.medium, fontSize: 12, lineHeight: 16 },
};

/** Critically damped: settles without wobbling. */
export const settleSpring = { stiffness: 260, damping: 32, mass: 1, useNativeDriver: true };
export const pressSpring = { stiffness: 600, damping: 36, mass: 1, useNativeDriver: true };
