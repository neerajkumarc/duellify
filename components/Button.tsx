import React from 'react';
import { TouchableOpacity, Text, StyleSheet, View } from 'react-native';
import { colors, layout, spacing } from '../constants/theme';
import Animated, { useAnimatedStyle, withSpring } from 'react-native-reanimated';

interface AnswerButtonProps {
  label: string;
  state?: 'default' | 'selected' | 'correct' | 'wrong' | 'disabled';
  onPress: () => void;
  disabled?: boolean;
}

export function AnswerButton({ label, state = 'default', onPress, disabled }: AnswerButtonProps) {
  const getBackgroundColor = () => {
    switch (state) {
      case 'selected': return colors.purple;
      case 'correct': return colors.green;
      case 'wrong': return colors.wrong;
      case 'disabled': return colors.offwhite;
      default: return colors.white;
    }
  };

  const getTextColor = () => {
    if (state === 'wrong') return colors.white;
    return colors.black;
  };

  return (
    <TouchableOpacity 
      activeOpacity={0.7} 
      onPress={onPress} 
      disabled={disabled || state === 'disabled'}
      style={[
        styles.answerContainer,
        { backgroundColor: getBackgroundColor() }
      ]}
    >
      <Text style={[styles.answerText, { color: getTextColor() }]}>{label}</Text>
    </TouchableOpacity>
  );
}

interface CTAButtonProps {
  label: string;
  variant?: 'filled' | 'outline';
  color?: keyof typeof colors;
  onPress: () => void;
  disabled?: boolean;
}

export function CTAButton({ label, variant = 'filled', color = 'green', onPress, disabled }: CTAButtonProps) {
  const containerStyle = variant === 'filled' 
    ? [styles.ctaFilled, { backgroundColor: colors[color] }]
    : [styles.ctaOutline, { borderColor: colors[color] }];
    
  return (
    <TouchableOpacity 
      activeOpacity={0.7} 
      onPress={onPress} 
      disabled={disabled}
      style={[
        containerStyle,
        disabled && { opacity: 0.5 }
      ]}
    >
      <Text style={[styles.ctaText, variant === 'outline' && { color: colors[color] }]}>{label}</Text>
    </TouchableOpacity>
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
  },
  ctaText: {
    fontFamily: 'Anton_400Regular',
    fontSize: 20,
    textTransform: 'uppercase',
    color: colors.black,
  }
});
