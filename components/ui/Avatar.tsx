import { View, Text, StyleSheet, type StyleProp, type ViewStyle } from "react-native";
import { avatarColorHex, colors, fonts, type ColorKey } from "../../constants/theme";

interface AvatarProps {
  name: string;
  /** Stored avatar color name (e.g. "green"); falls back to green. */
  colorKey?: string | null;
  size?: number;
  fallbackColor?: ColorKey;
  style?: StyleProp<ViewStyle>;
}

/** Colored initial circle used for every player avatar. */
export function Avatar({ name, colorKey, size = 48, fallbackColor = "green", style }: AvatarProps) {
  const initial = name?.trim() ? name.charAt(0).toUpperCase() : "?";
  const fill =
    colorKey && colorKey in colors ? avatarColorHex(colorKey) : colors[fallbackColor];
  return (
    <View
      accessibilityLabel={name ? `${name} avatar` : undefined}
      style={[
        styles.base,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: fill,
        },
        style,
      ]}
    >
      <Text style={[styles.initial, { fontSize: Math.round(size * 0.44) }]}>{initial}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  base: {
    borderWidth: 2,
    borderColor: colors.black,
    justifyContent: "center",
    alignItems: "center",
  },
  initial: {
    fontFamily: fonts.display,
    color: colors.black,
  },
});
