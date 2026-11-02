export const colors = {
  bg: '#0B0B0F',
  panel: '#17171F',
  line: '#2A2A35',
  text: '#F5F5F7',
  muted: '#9A9AA8',
  lime: '#C6FF3D',
  amber: '#FFB020',
};

/** Critically damped, so motion settles without wobbling. */
export const settleSpring = { stiffness: 260, damping: 32, mass: 1, useNativeDriver: true };
export const pressSpring = { stiffness: 500, damping: 30, mass: 1, useNativeDriver: true };
