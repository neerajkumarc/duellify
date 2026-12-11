import { useEffect, useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { colors, layout } from "../constants/theme";
import {
  UNBLOCK_EXIT_ROW,
  UNBLOCK_SIZE,
  legalSlideRange,
  type UnblockBlock,
} from "../shared/unblock";

const FRAME_PAD = 10;

interface UnblockBoardProps {
  blocks: UnblockBlock[];
  cellSize: number;
  disabled?: boolean;
  hintBlockId?: number | null;
  hintArrow?: string | null;
  solvedFlash?: boolean;
  onMove: (blockId: number, toX: number, toY: number) => void;
}

interface BlockTileProps {
  block: UnblockBlock;
  cellSize: number;
  disabled: boolean;
  hinted: boolean;
  hintArrow: string | null;
  onMove: (blockId: number, toX: number, toY: number) => void;
}

// The tile needs the slide range against the *whole* board, so ranges are
// computed by the board and passed in as props.
interface TileProps extends BlockTileProps {
  slideMin: number;
  slideMax: number;
}

function Tile({
  block,
  cellSize,
  disabled,
  hinted,
  hintArrow,
  onMove,
  slideMin,
  slideMax,
}: TileProps) {
  const sx = useSharedValue(block.x * cellSize);
  const sy = useSharedValue(block.y * cellSize);
  const dragging = useSharedValue(false);

  // External changes (undo, restart, server echo, next puzzle) move the
  // tile to its new base position; while dragging, the gesture owns sx/sy.
  useEffect(() => {
    if (!dragging.value) {
      sx.value = block.x * cellSize;
      sy.value = block.y * cellSize;
    }
  }, [block.x, block.y, cellSize, dragging, sx, sy]);

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!disabled)
        .onBegin(() => {
          dragging.value = true;
          cancelAnimation(sx);
          cancelAnimation(sy);
        })
        .onUpdate((e) => {
          if (block.horizontal) {
            const next = Math.min(
              Math.max(block.x * cellSize + e.translationX, slideMin * cellSize),
              slideMax * cellSize,
            );
            sx.value = next;
          } else {
            const next = Math.min(
              Math.max(block.y * cellSize + e.translationY, slideMin * cellSize),
              slideMax * cellSize,
            );
            sy.value = next;
          }
        })
        .onEnd(() => {
          dragging.value = false;
          const origin = block.horizontal ? block.x : block.y;
          const current = block.horizontal ? sx.value : sy.value;
          const target = Math.min(
            Math.max(Math.round(current / cellSize), slideMin),
            slideMax,
          );
          if (target !== origin) {
            // Snap to the destination now; the parent's optimistic update
            // lands on the same cell, and the effect above re-asserts it.
            if (block.horizontal) sx.value = target * cellSize;
            else sy.value = target * cellSize;
            const toX = block.horizontal ? target : block.x;
            const toY = block.horizontal ? block.y : target;
            scheduleOnRN(onMove, block.id, toX, toY);
          } else {
            sx.value = withSpring(block.x * cellSize, { damping: 18 });
            sy.value = withSpring(block.y * cellSize, { damping: 18 });
          }
        }),
    // Gesture callbacks close over the current block/range; recompute when
    // they change (they don't change mid-drag: props only move on release).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [block, cellSize, slideMin, slideMax, disabled],
  );

  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: sx.value }, { translateY: sy.value }],
  }));

  const width = (block.horizontal ? block.len : 1) * cellSize;
  const height = (block.horizontal ? 1 : block.len) * cellSize;
  const isTarget = block.id === 0;
  const fill = isTarget ? colors.wrong : colors.darkOrange;

  return (
    <GestureDetector gesture={pan}>
      <Animated.View
        style={[
          styles.tile,
          { width, height },
          style,
        ]}
      >
        <View
          style={[
            styles.tileInner,
            {
              backgroundColor: fill,
              borderColor: hinted ? colors.white : colors.black,
              borderWidth: hinted ? 3 : 2,
              borderStyle: hinted ? "dashed" : "solid",
            },
          ]}
        >
          {hinted && hintArrow ? (
            <Text
              style={{
                fontFamily: "Anton_400Regular",
                fontSize: cellSize * 0.55,
                color: colors.black,
              }}
            >
              {hintArrow}
            </Text>
          ) : null}
        </View>
      </Animated.View>
    </GestureDetector>
  );
}

export function UnblockBoard({
  blocks,
  cellSize,
  disabled = false,
  hintBlockId = null,
  hintArrow = null,
  solvedFlash = false,
  onMove,
}: UnblockBoardProps) {
  const boardPx = cellSize * UNBLOCK_SIZE;
  const slotHeight = cellSize * 0.86;
  return (
    <View
      style={[
        styles.frame,
        {
          width: boardPx + FRAME_PAD * 2,
          height: boardPx + FRAME_PAD * 2,
          borderColor: solvedFlash ? colors.green : colors.black,
        },
      ]}
    >
      <View style={[styles.board, { width: boardPx, height: boardPx }]}>
        {blocks.map((block) => {
        const range = legalSlideRange(blocks, block.id);
        const origin = block.horizontal ? block.x : block.y;
        return (
          <Tile
            key={block.id}
            block={block}
            cellSize={cellSize}
            disabled={disabled}
            hinted={hintBlockId === block.id}
            hintArrow={hintArrow}
            onMove={onMove}
            slideMin={range?.min ?? origin}
            slideMax={range?.max ?? origin}
          />
        );
        })}
      </View>
      {/* Exit cut: a black slot punched through the right frame at the exit
          row, with chevrons pointing out. */}
      <View
        style={[
          styles.exitSlot,
          {
            height: slotHeight,
            top:
              FRAME_PAD +
              layout.cardBorderWidth +
              UNBLOCK_EXIT_ROW * cellSize +
              (cellSize - slotHeight) / 2,
          },
        ]}
      >
        <Text
          style={{
            fontFamily: "Anton_400Regular",
            fontSize: cellSize * 0.44,
            color: colors.green,
          }}
        >
          ››
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    backgroundColor: colors.offwhite,
    borderWidth: layout.cardBorderWidth,
    borderRadius: 28,
    padding: FRAME_PAD,
  },
  board: {
    backgroundColor: colors.black,
    borderRadius: layout.borderRadius.lg,
    borderWidth: 2,
    borderColor: colors.black,
    overflow: "hidden",
    position: "relative",
  },
  exitSlot: {
    position: "absolute",
    right: -2,
    width: 20,
    backgroundColor: colors.black,
    justifyContent: "center",
    alignItems: "center",
    zIndex: 10,
  },
  tile: {
    position: "absolute",
    left: 0,
    top: 0,
    padding: 2,
  },
  tileInner: {
    flex: 1,
    borderRadius: 8,
    justifyContent: "center",
    alignItems: "center",
  },
});
