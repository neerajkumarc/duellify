import { useEffect, useRef } from 'react';
import { TouchableOpacity, Text, StyleSheet, View, useWindowDimensions } from 'react-native';
import { colors, fonts, layout, shadows, spacing } from '../../constants/theme';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';

const AnimatedTouchableOpacity = Animated.createAnimatedComponent(TouchableOpacity);

interface AnswerButtonProps {
  label: string;
  state?: 'default' | 'selected' | 'correct' | 'wrong' | 'disabled';
  onPress: () => void;
  disabled?: boolean;
}

export function AnswerButton({ label, state = 'default', onPress, disabled }: AnswerButtonProps) {
  const scale = useSharedValue(1);
  const { width } = useWindowDimensions();
  // Fire exactly once per enabled cycle. The tap fires on touch-down
  // (onPressIn) instead of waiting for release (onPress), so the answer is
  // broadcast the instant the finger lands; onPress is kept only as a
  // keyboard/AT fallback and is deduped by this ref.
  const firedRef = useRef(false);
  const isDisabled = !!disabled || state === 'disabled';

  useEffect(() => {
    if (!isDisabled) firedRef.current = false;
  }, [isDisabled, label]);

  const fire = () => {
    if (isDisabled || firedRef.current) return;
    firedRef.current = true;
    onPress();
  };

  const animatedStyle = useAnimatedStyle(() => {
    return {
      transform: [{ scale: scale.value }],
    };
  });

  const getBackgroundColor = () => {
    switch (state) {
      case 'selected': return colors.yellow;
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
      accessibilityState={{ disabled: isDisabled }}
      activeOpacity={0.7}
      hitSlop={6}
      onPress={fire}
      onPressIn={() => {
        scale.value = withTiming(0.95, { duration: 60 });
        fire();
      }}
      onPressOut={() => { scale.value = withTiming(1, { duration: 80 }); }}
      disabled={isDisabled}
      style={[
        styles.answerContainer,
        { backgroundColor: getBackgroundColor() },
        animatedStyle
      ]}
    >
      <Text
        style={[
          styles.answerText,
          { color: getTextColor(), fontSize: width < 340 ? 16 : width < 400 ? 18 : 20 },
        ]}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.6}
      >
        {label}
      </Text>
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
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    ...shadows.card,
  },
  answerText: {
    fontFamily: fonts.display,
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
    ...shadows.card,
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
    ...shadows.card,
  },
  ctaText: {
    fontFamily: fonts.display,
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
