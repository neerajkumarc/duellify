import React, { useEffect } from 'react';
import { View, StyleSheet } from 'react-native';
import Animated, { 
  useAnimatedStyle, 
  useSharedValue, 
  withTiming, 
  Easing,
  interpolateColor,
  withRepeat,
  withSequence
} from 'react-native-reanimated';
import { colors } from '../constants/theme';

interface TimerBarProps {
  duration: number; // in seconds
  startTime: number; // timestamp in ms when game started
  phase: string;
}

export function TimerBar({ duration, startTime, phase }: TimerBarProps) {
  const progress = useSharedValue(1);
  const shakeOffset = useSharedValue(0);

  useEffect(() => {
    if (phase !== 'playing') {
      progress.value = 1;
      shakeOffset.value = 0;
      return;
    }

    const totalMs = duration * 1000;
    const elapsed = Date.now() - startTime;
    const remaining = Math.max(0, totalMs - elapsed);
    const initialProgress = remaining / totalMs;

    progress.value = initialProgress;
    progress.value = withTiming(0, {
      duration: remaining,
      easing: Easing.linear,
    });

    // Shake effect in the last 5 seconds
    const checkInterval = setInterval(() => {
      const currentElapsed = Date.now() - startTime;
      const currentRemaining = Math.max(0, totalMs - currentElapsed);
      if (currentRemaining <= 5000 && currentRemaining > 0) {
        shakeOffset.value = withRepeat(
          withSequence(
            withTiming(-4, { duration: 50 }),
            withTiming(4, { duration: 50 })
          ),
          -1,
          true
        );
        clearInterval(checkInterval);
      }
    }, 100);

    return () => clearInterval(checkInterval);
  }, [phase, startTime, duration]);

  const animatedStyle = useAnimatedStyle(() => {
    const widthPct = `${progress.value * 100}%`;
    const backgroundColor = interpolateColor(
      progress.value,
      [0, 0.25, 0.5, 1],
      [colors.wrong, colors.wrong, colors.orange, colors.green]
    );

    return {
      width: widthPct as any,
      backgroundColor,
      transform: [{ translateX: shakeOffset.value }]
    };
  });

  return (
    <View style={styles.track}>
      <Animated.View style={[styles.fill, animatedStyle]} />
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    height: 12,
    width: '100%',
    backgroundColor: colors.offwhite,
    borderBottomWidth: 3,
    borderColor: colors.black,
    borderRadius: 0,
  },
  fill: {
    height: '100%',
  },
});
