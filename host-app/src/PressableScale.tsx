import { useRef } from 'react';
import type { ReactNode } from 'react';
import { Animated, Pressable } from 'react-native';
import type { PressableProps, StyleProp, ViewStyle } from 'react-native';
import { pressSpring } from './theme';

type Props = Omit<PressableProps, 'style'> & { style?: StyleProp<ViewStyle>; children: ReactNode };

/** Shrinks slightly the moment a finger lands, then springs back on release. */
export function PressableScale({ style, children, ...props }: Props) {
  const scale = useRef(new Animated.Value(1)).current;
  const pressTo = (toValue: number) => Animated.spring(scale, { toValue, ...pressSpring }).start();

  return (
    <Pressable {...props} onPressIn={() => pressTo(0.97)} onPressOut={() => pressTo(1)}>
      <Animated.View style={[style, { transform: [{ scale }] }]}>{children}</Animated.View>
    </Pressable>
  );
}
