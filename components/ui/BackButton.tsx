import { TouchableOpacity, Text, StyleSheet, type StyleProp, type ViewStyle } from "react-native";
import { colors, fonts, layout, spacing } from "../../constants/theme";

interface BackButtonProps {
  onPress: () => void;
  label?: string;
  style?: StyleProp<ViewStyle>;
}

/** Standard white-pill back button (44px minimum touch target). */
export function BackButton({ onPress, label = "← BACK", style }: BackButtonProps) {
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      activeOpacity={0.7}
      hitSlop={spacing.sm}
      style={[styles.button, style]}
    >
      <Text style={styles.text}>{label}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  button: {
    alignSelf: "flex-start",
    justifyContent: "center",
    minHeight: 44,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.sm,
    backgroundColor: colors.white,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.pill,
  },
  text: {
    fontFamily: fonts.display,
    fontSize: 16,
    color: colors.black,
  },
});
