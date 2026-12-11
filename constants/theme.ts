// Design system — the single theming source for the whole app.
// To re-theme instantly, change values here (or swap the `theme` export);
// components must read from here instead of hard-coding hex/rgba literals.
// `colors`/`spacing`/`layout` are kept as the canonical names existing
// screens import; `theme` bundles everything for new code.

import type { ViewStyle } from "react-native";

export const palette = {
  // Base
  black: "#0A0A0A",
  white: "#FFFFFF",
  offwhite: "#F5F3EE",

  // Brand primaries
  green: "#3BF0A0", // Mint green
  purple: "#C8B4F8", // Soft purple
  orange: "#FF6B2B", // Hot orange
  darkOrange: "#D95D1E", // Unblock blocks
  blue: "#4DAAFF", // Electric blue
  yellow: "#FFE135", // Loud yellow

  wrong: "#FF3B3B",
  rope: "#B58D53", // Tug-of-war rope / scarf
} as const;

export const colors = {
  ...palette,
  // Legacy aliases (same values) — prefer black/white in new code.
  bgBlack: palette.black,
  bgWhite: palette.white,
};

export type ColorKey = keyof typeof colors;

/** Semantic roles. Text on bright fills must be black (passes AA on every
 *  brand color; white fails on green/orange/purple/red). */
export const semantic = {
  background: colors.black,
  surface: colors.white,
  textOnDark: colors.white,
  textOnBright: colors.black,
  danger: colors.wrong,
} as const;

/** Modal/scrim overlays: overlay(0.85) instead of rgba(10,10,10,0.85) literals. */
export function overlay(alpha: number): string {
  return `rgba(10, 10, 10, ${alpha})`;
}

/** Resolve a stored avatar color name ("green", …) to a hex fill. */
export function avatarColorHex(key: string | null | undefined): string {
  return (colors[key as ColorKey] as string | undefined) ?? colors.green;
}

export const spacing = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
  xxl: 48,
  xxxl: 64,
} as const;

export const fonts = {
  display: "Anton_400Regular",
} as const;

export const shadows = {
  /** Neo-brutalist hard offset shadow used by cards/buttons. */
  card: {
    shadowColor: colors.black,
    shadowOffset: { width: 4, height: 4 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 3,
  } satisfies ViewStyle,
} as const;

export const layout = {
  screenPaddingH: 20,
  cardBorderWidth: 3,
  borderRadius: {
    md: 16,
    lg: 24,
    xl: 32,
    pill: 100,
  },
} as const;

/** Bundled theme — swap this one object to re-skin the app. */
export const theme = {
  colors,
  semantic,
  spacing,
  fonts,
  shadows,
  layout,
} as const;
