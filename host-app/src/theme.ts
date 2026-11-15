import { createContext, useContext, useMemo } from 'react';
import { StyleSheet } from 'react-native';
import type { ImageStyle, TextStyle, ViewStyle } from 'react-native';

type AnyStyles = { readonly [key: string]: ViewStyle | TextStyle | ImageStyle };

/** The palette: periwinkle, hyper magenta, ultrasonic blue, velvet purple and black. */
export const brand = {
  periwinkle: '#E3D9FC',
  magenta: '#BF40FA',
  ultrasonic: '#4928C2',
  velvet: '#5B2A62',
  ink: '#040607',
};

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
  /** The floating tab bar: see-through, so the backdrop flows under it. */
  island: string;
  /** Moving backdrop: how strongly the blobs show, and the veil over them that keeps text readable. */
  blob: number;
  veil: string;
  tints: Array<{ bg: string; ink: string }>;
};

export const palettes: Record<'light' | 'dark', Palette> = {
  light: {
    bg: '#F5F2FD',
    surface: 'rgba(255, 255, 255, 0.72)',
    surface2: 'rgba(73, 40, 194, 0.07)',
    line: 'rgba(73, 40, 194, 0.14)',
    text: '#0E0A18',
    text2: '#554B6E',
    text3: '#8C83A6',
    accent: brand.magenta,
    accentPress: '#A92FE3',
    onAccent: brand.ink,
    accentInk: brand.ultrasonic,
    accentSoft: 'rgba(191, 64, 250, 0.14)',
    success: '#12936A',
    danger: '#E0245E',
    scrim: 'rgba(14, 10, 24, 0.36)',
    island: 'rgba(255, 255, 255, 0.58)',
    blob: 1,
    veil: 'rgba(245, 242, 253, 0.62)',
    tints: [
      { bg: '#E3D9FC', ink: '#4928C2' },
      { bg: '#F1D3FE', ink: '#8A1FB8' },
      { bg: '#D8D0F6', ink: '#33198F' },
      { bg: '#ECD6F0', ink: '#5B2A62' },
    ],
  },
  dark: {
    bg: '#000000',
    surface: 'rgba(14, 10, 22, 0.62)',
    surface2: 'rgba(227, 217, 252, 0.08)',
    line: 'rgba(227, 217, 252, 0.12)',
    text: '#F4F0FF',
    text2: '#B3A8CC',
    text3: '#776D8C',
    accent: brand.magenta,
    accentPress: '#D06BFF',
    onAccent: brand.ink,
    accentInk: '#CF7BFF',
    accentSoft: 'rgba(191, 64, 250, 0.2)',
    success: '#3DDC97',
    danger: '#FF4D8D',
    scrim: 'rgba(0, 0, 0, 0.6)',
    island: 'rgba(22, 14, 34, 0.58)',
    blob: 1,
    veil: 'rgba(0, 0, 0, 0.38)',
    tints: [
      { bg: '#231A3D', ink: '#C9B8FF' },
      { bg: '#341447', ink: '#E4A3FF' },
      { bg: '#1C1640', ink: '#A99BFF' },
      { bg: '#2C1530', ink: '#E2B6EA' },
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
