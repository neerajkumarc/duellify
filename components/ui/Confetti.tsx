import { useEffect, useMemo } from "react";
import { StyleSheet, useWindowDimensions } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import { colors } from "../../constants/theme";

const CONFETTI_COLORS = [
  colors.green,
  colors.orange,
  colors.purple,
  colors.yellow,
  colors.blue,
  colors.wrong,
] as const;

interface PieceSpec {
  leftFraction: number; // 0–1 across the screen width
  size: number; // 6–12px
  heightRatio: number; // rectangle height / size, 0.5–1
  color: string;
  isCircle: boolean;
  duration: number; // ms, 2200–4000
  delay: number; // ms, 0–400
  rotateTo: number; // degrees spun over the fall
  swayAmplitude: number; // px
  swayCycles: number;
  swayPhase: number;
}

function randomBetween(min: number, max: number) {
  return min + Math.random() * (max - min);
}

function makePieces(count: number): PieceSpec[] {
  return Array.from({ length: count }, () => {
    const size = randomBetween(6, 12);
    return {
      leftFraction: Math.random(),
      size,
      heightRatio: randomBetween(0.5, 1),
      color: CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)],
      isCircle: Math.random() < 0.3,
      duration: randomBetween(2200, 4000),
      delay: randomBetween(0, 400),
      rotateTo: randomBetween(360, 720) * (Math.random() < 0.5 ? -1 : 1),
      swayAmplitude: randomBetween(8, 28),
      swayCycles: randomBetween(1.5, 3.5),
      swayPhase: randomBetween(0, Math.PI * 2),
    };
  });
}

function ConfettiPiece({
  spec,
  screenWidth,
  screenHeight,
}: {
  spec: PieceSpec;
  screenWidth: number;
  screenHeight: number;
}) {
  const progress = useSharedValue(0);

  useEffect(() => {
    progress.value = withDelay(
      spec.delay,
      withTiming(1, { duration: spec.duration, easing: Easing.linear }),
    );
    return () => cancelAnimation(progress);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const animatedStyle = useAnimatedStyle(() => {
    const p = progress.value;
    return {
      opacity: interpolate(p, [0, 0.08, 0.75, 1], [0, 1, 1, 0]),
      transform: [
        {
          translateY: interpolate(p, [0, 1], [-spec.size - 4, screenHeight + spec.size + 4]),
        },
        {
          translateX: Math.sin(p * Math.PI * 2 * spec.swayCycles + spec.swayPhase) * spec.swayAmplitude,
        },
        { rotate: `${spec.rotateTo * p}deg` },
      ],
    };
  });

  return (
    <Animated.View
      style={[
        styles.piece,
        {
          left: spec.leftFraction * screenWidth - spec.size / 2,
          width: spec.size,
          height: spec.isCircle ? spec.size : spec.size * spec.heightRatio,
          borderRadius: spec.isCircle ? spec.size / 2 : 2,
          backgroundColor: spec.color,
        },
        animatedStyle,
      ]}
    />
  );
}

interface ConfettiProps {
  count?: number;
}

export function Confetti({ count = 50 }: ConfettiProps) {
  const { width, height } = useWindowDimensions();
  const pieces = useMemo(() => makePieces(count), [count]);

  return (
    <Animated.View pointerEvents="none" style={styles.overlay}>
      {pieces.map((spec, i) => (
        <ConfettiPiece key={i} spec={spec} screenWidth={width} screenHeight={height} />
      ))}
    </Animated.View>
  );
}

export default Confetti;

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    overflow: "hidden",
    zIndex: 999,
  },
  piece: {
    position: "absolute",
    top: 0,
  },
});
