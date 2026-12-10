import { Text, StyleSheet, type StyleProp, type TextStyle } from "react-native";
import { colors, fonts, layout, spacing, type ColorKey } from "../../constants/theme";

interface TagProps {
  label: string;
  color: ColorKey;
  fontSize?: number;
  style?: StyleProp<TextStyle>;
}

/** Small colored label chip (game tiles, badges). Black text passes AA on
 *  every brand fill — see `semantic.textOnBright` in constants/theme.ts. */
export function Tag({ label, color, fontSize = 9, style }: TagProps) {
  return (
    <Text
      style={[
        styles.tag,
        { backgroundColor: colors[color], color: colors.black, fontSize },
        style,
      ]}
    >
      {label}
    </Text>
  );
}

const styles = StyleSheet.create({
  tag: {
    fontFamily: fonts.display,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: layout.borderRadius.pill,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    marginBottom: spacing.sm,
    alignSelf: "flex-start",
    textTransform: "uppercase",
  },
});
