import { TouchableOpacity, Text, StyleSheet, View } from 'react-native';
import { colors, layout, spacing } from '../constants/theme';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

const AnimatedTouchableOpacity = Animated.createAnimatedComponent(TouchableOpacity);

interface AnswerButtonProps {
  label: string;
  state?: 'default' | 'correct' | 'wrong' | 'disabled';
  onPress: () => void;
  disabled?: boolean;
}

export function AnswerButton({ label, state = 'default', onPress, disabled }: AnswerButtonProps) {
  const scale = useSharedValue(1);

  const animatedStyle = useAnimatedStyle(() => {
    return {
      transform: [{ scale: scale.value }],
    };
  });

  const getBackgroundColor = () => {
    switch (state) {
      case 'correct': return colors.green;
      case 'wrong': return colors.wrong;
      case 'disabled': return colors.offwhite;
      default: return colors.white;
    }
  };

  // Black text passes contrast on every answer fill (green/red/white);
  // white on wrong-red fails WCAG AA.
  const getTextColor = () => colors.black;

  return (
    <AnimatedTouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled || state === 'disabled' }}
      activeOpacity={0.7}
      onPress={onPress}
      onPressIn={() => { scale.value = withSpring(0.95, { damping: 10, stiffness: 200 }); }}
      onPressOut={() => { scale.value = withSpring(1, { damping: 10, stiffness: 200 }); }}
      disabled={disabled || state === 'disabled'}
      style={[
        styles.answerContainer,
        { backgroundColor: getBackgroundColor() },
        animatedStyle
      ]}
    >
      <Text style={[styles.answerText, { color: getTextColor() }]}>{label}</Text>
    </AnimatedTouchableOpacity>
  );
}

interface CTAButtonProps {
  label: string;
  variant?: 'filled' | 'outline';
  color?: keyof typeof colors;
  onPress: () => void;
  disabled?: boolean;
}

const splitEmoji = (label: string) => {
  const match = label.match(/^([^\w\s\d,.:;?!'"]+)\s+(.*)$/);
  if (match) {
    return { emoji: match[1], text: match[2] };
  }
  return { emoji: null, text: label };
};

export function CTAButton({ label, variant = 'filled', color = 'green', onPress, disabled }: CTAButtonProps) {
  const scale = useSharedValue(1);

  const animatedStyle = useAnimatedStyle(() => {
    return {
      transform: [{ scale: scale.value }],
    };
  });

  const containerStyle = variant === 'filled' 
    ? [styles.ctaFilled, { backgroundColor: colors[color] }]
    : [styles.ctaOutline, { borderColor: colors[color] }];
    
  const { emoji, text } = splitEmoji(label);
  // Black text passes AA on all bright fills (green/orange/wrong/purple);
  // white on orange/green/red fails. Only a black fill needs white text.
  const textColor = variant === 'outline'
    ? colors[color]
    : (color === 'black' ? colors.white : colors.black);

  return (
    <AnimatedTouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      activeOpacity={0.7}
      onPress={onPress}
      onPressIn={() => { scale.value = withSpring(0.96, { damping: 10, stiffness: 200 }); }}
      onPressOut={() => { scale.value = withSpring(1, { damping: 10, stiffness: 200 }); }}
      disabled={disabled}
      style={[
        containerStyle,
        disabled && { opacity: 0.5 },
        animatedStyle
      ]}
    >
      <View style={styles.ctaContent}>
        {emoji && (
          <Text style={[styles.ctaEmojiText, { color: textColor }]}>
            {emoji}
          </Text>
        )}
        <Text style={[styles.ctaText, { color: textColor }]}>
          {text}
        </Text>
      </View>
    </AnimatedTouchableOpacity>
  );
}

const styles = StyleSheet.create({
  answerContainer: {
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.lg,
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    shadowColor: colors.black,
    shadowOffset: { width: 4, height: 4 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 3,
  },
  answerText: {
    fontFamily: 'Anton_400Regular',
    fontSize: 20,
    textTransform: 'uppercase',
    textAlign: 'center',
  },
  ctaFilled: {
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.pill,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xl,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    shadowColor: colors.black,
    shadowOffset: { width: 4, height: 4 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 3,
  },
  ctaOutline: {
    backgroundColor: 'transparent',
    borderWidth: layout.cardBorderWidth,
    borderRadius: layout.borderRadius.pill,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xl,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    shadowColor: colors.black,
    shadowOffset: { width: 4, height: 4 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 3,
  },
  ctaText: {
    fontFamily: 'Anton_400Regular',
    fontSize: 20,
    textTransform: 'uppercase',
    color: colors.black,
  },
  ctaContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  ctaEmojiText: {
    fontSize: 20,
  }
});
