import { useRef } from "react";
import { View, Text, StyleSheet } from "react-native";
import Animated, { useAnimatedStyle, type SharedValue } from "react-native-reanimated";
import {
  COURT_W,
  COURT_H,
  PADDLE_W,
  PADDLE_H,
  BALL_R,
  WIN_SCORE,
  type PongSide,
} from "../../shared/pong";
import { colors, layout, spacing } from "../../constants/theme";

const PADDLE_W_PCT = (PADDLE_W / COURT_W) * 100;
const PADDLE_H_PCT = (PADDLE_H / COURT_H) * 100;
const BALL_W_PCT = ((BALL_R * 2) / COURT_W) * 100;

interface PongCourtProps {
  mySide: PongSide;
  ballX: SharedValue<number>;
  ballY: SharedValue<number>;
  topPaddleX: SharedValue<number>;
  bottomPaddleX: SharedValue<number>;
  myScore: number;
  oppScore: number;
  oppName: string;
  onPaddleMove: (canonicalX: number) => void;
}

export function PongCourt({
  mySide,
  ballX,
  ballY,
  topPaddleX,
  bottomPaddleX,
  myScore,
  oppScore,
  oppName,
  onPaddleMove,
}: PongCourtProps) {
  const courtWidthRef = useRef(0);

  const ballStyle = useAnimatedStyle(() => ({
    left: `${(ballX.value / COURT_W) * 100}%`,
    top: `${(ballY.value / COURT_H) * 100}%`,
  }));

  const topPaddleStyle = useAnimatedStyle(() => ({
    left: `${(topPaddleX.value / COURT_W) * 100}%`,
  }));

  const bottomPaddleStyle = useAnimatedStyle(() => ({
    left: `${(bottomPaddleX.value / COURT_W) * 100}%`,
  }));

  const handlePointerX = (locationX: number) => {
    const width = courtWidthRef.current;
    if (!width || !Number.isFinite(locationX)) return;
    onPaddleMove((locationX / width) * COURT_W);
  };

  const extractX = (event: { nativeEvent: { locationX?: number; offsetX?: number } }) => {
    const ne = event.nativeEvent;
    if (typeof ne.locationX === "number") return ne.locationX;
    if (typeof ne.offsetX === "number") return ne.offsetX;
    return Number.NaN;
  };

  const myLabel = mySide === "top" ? "YOU ⬆" : "YOU ⬇";
  const oppLabel = mySide === "top" ? `${oppName} ⬇` : `${oppName} ⬆`;

  return (
    <View style={{ width: "100%", alignItems: "center" }}>
      {/* Live score banner */}
      <View style={styles.banner}>
        <Text style={styles.bannerText} numberOfLines={1}>
          YOU {myScore} — {oppScore} {oppName.toUpperCase()}
        </Text>
        <Text style={styles.bannerSub}>🏓 FIRST TO {WIN_SCORE} WINS</Text>
      </View>

      <View
        style={styles.court}
        onLayout={(e) => {
          courtWidthRef.current = e.nativeEvent.layout.width;
        }}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderGrant={(e) => handlePointerX(extractX(e))}
        onResponderMove={(e) => handlePointerX(extractX(e))}
        onPointerMove={(e) => handlePointerX(extractX(e))}
      >
        {/* Center line + circle */}
        <View style={styles.centerLine} pointerEvents="none" />
        <View style={styles.centerCircle} pointerEvents="none" />

        {/* Edge labels */}
        <Text
          style={[styles.edgeLabel, mySide === "top" ? styles.edgeLabelTop : styles.edgeLabelBottom, { color: colors.green }]}
          pointerEvents="none"
        >
          {myLabel}
        </Text>
        <Text
          style={[styles.edgeLabel, mySide === "top" ? styles.edgeLabelBottom : styles.edgeLabelTop, { color: colors.purple }]}
          pointerEvents="none"
        >
          {oppLabel}
        </Text>

        {/* Top paddle */}
        <Animated.View
          pointerEvents="none"
          style={[
            styles.paddle,
            topPaddleStyle,
            {
              top: `${PADDLE_H_PCT / 2}%`,
              backgroundColor: mySide === "top" ? colors.green : colors.purple,
            },
          ]}
        />
        {/* Bottom paddle */}
        <Animated.View
          pointerEvents="none"
          style={[
            styles.paddle,
            bottomPaddleStyle,
            {
              bottom: `${PADDLE_H_PCT / 2}%`,
              backgroundColor: mySide === "bottom" ? colors.green : colors.purple,
            },
          ]}
        />

        {/* Ball */}
        <Animated.View
          pointerEvents="none"
          style={[styles.ball, ballStyle]}
        />
      </View>

      <Text style={styles.hint}>DRAG ANYWHERE TO MOVE YOUR PADDLE 👆</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    width: "100%",
    maxWidth: 400,
    backgroundColor: colors.white,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.lg,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    alignItems: "center",
    marginBottom: spacing.md,
    shadowColor: colors.black,
    shadowOffset: { width: 4, height: 4 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 3,
  },
  bannerText: {
    fontFamily: "Anton_400Regular",
    fontSize: 20,
    color: colors.black,
  },
  bannerSub: {
    fontFamily: "Anton_400Regular",
    fontSize: 11,
    color: colors.black + "70",
    letterSpacing: 1,
    marginTop: 2,
  },
  court: {
    width: "100%",
    maxWidth: 400,
    aspectRatio: COURT_W / COURT_H,
    backgroundColor: colors.white,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.xl,
    position: "relative",
    overflow: "hidden",
    shadowColor: colors.black,
    shadowOffset: { width: 5, height: 5 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 4,
  },
  centerLine: {
    position: "absolute",
    left: 0,
    right: 0,
    top: "50%",
    height: 3,
    backgroundColor: colors.black + "25",
  },
  centerCircle: {
    position: "absolute",
    width: "28%",
    aspectRatio: 1,
    borderRadius: 999,
    borderWidth: 3,
    borderColor: colors.black + "25",
    left: "36%",
    top: "50%",
    marginLeft: "-14%",
    marginTop: "-9.33%",
  },
  edgeLabel: {
    position: "absolute",
    left: spacing.sm,
    fontFamily: "Anton_400Regular",
    fontSize: 12,
    letterSpacing: 1,
    zIndex: 2,
  },
  edgeLabelTop: {
    top: spacing.sm,
  },
  edgeLabelBottom: {
    bottom: spacing.sm,
  },
  paddle: {
    position: "absolute",
    width: `${PADDLE_W_PCT}%`,
    height: `${PADDLE_H_PCT}%`,
    marginLeft: `-${PADDLE_W_PCT / 2}%`,
    backgroundColor: colors.purple,
    borderWidth: 2,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.pill,
    zIndex: 3,
  },
  ball: {
    position: "absolute",
    width: `${BALL_W_PCT}%`,
    aspectRatio: 1,
    marginLeft: `-${BALL_W_PCT / 2}%`,
    marginTop: `-${(BALL_R / COURT_W) * 100}%`,
    borderRadius: 999,
    backgroundColor: colors.orange,
    borderWidth: 2,
    borderColor: colors.black,
    zIndex: 4,
  },
  hint: {
    fontFamily: "Anton_400Regular",
    fontSize: 12,
    color: colors.black + "70",
    letterSpacing: 1,
    marginTop: spacing.sm,
    textAlign: "center",
  },
});
