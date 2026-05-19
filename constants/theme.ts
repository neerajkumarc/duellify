export const colors = {
  // Base
  black:    '#0A0A0A',
  white:    '#FFFFFF',
  offwhite: '#F5F3EE',

  // Brand Primaries
  green:    '#3BF0A0',   // Mint green
  purple:   '#C8B4F8',   // Soft purple
  orange:   '#FF6B2B',   // Hot orange
  blue:     '#4DAAFF',   // Electric blue
  yellow:   '#FFE135',   // Loud yellow

  // Semantic
  correct:  '#3BF0A0',
  wrong:    '#FF3B3B',
  neutral:  '#F5F3EE',
  timer:    '#FF6B2B',

  // Backgrounds
  bgBlack:  '#0A0A0A',
  bgWhite:  '#FFFFFF',
  bgGreen:  '#3BF0A0',
  bgPurple: '#C8B4F8',
  bgOrange: '#FF6B2B',
  bgBlue:   '#4DAAFF',
};

export const spacing = {
  xs:  4,
  sm:  8,
  md:  16,
  lg:  24,
  xl:  32,
  xxl: 48,
  xxxl: 64,
};

export const layout = {
  screenPaddingH: 20,
  screenPaddingV: 24,
  cardBorderWidth: 3,
  borderRadius: {
    sm: 8,
    md: 16,
    lg: 24,
    xl: 32,
    pill: 100,
  },
};

export const animations = {
  screenTransition: { duration: 250, easing: 'ease-out' },
  answerPop: { scale: [1, 1.08, 1], duration: 150 },
  scoreCount: { duration: 800 },
  timerShake: { translateX: [-4, 4], duration: 100, loop: true },
  correctFlash: { opacity: [0.6, 0], duration: 200 },
  stickerFloat: { translateY: [-8, 8], duration: 2000, loop: true },
};
