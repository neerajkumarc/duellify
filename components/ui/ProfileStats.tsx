import { useEffect, useState } from "react";
import { View, Text, StyleSheet, useWindowDimensions } from "react-native";
import { colors, layout, spacing } from "../../constants/theme";
import type { ProfileDetail, RecentMatch } from "../../lib/api";
import { GAME_TYPES, type GameType } from "../../shared/protocol";
import { CTAButton } from "./Button";

const MODE_LABELS: Record<GameType, string> = {
  math: "MATH",
  tug: "TUG",
  quiz: "QUIZ",
  flags: "FLAGS",
  ttt: "TIC TAC",
  sudoku: "SUDOKU",
  unblock: "UNBLOCK",
};

// Same emoji assets as the home tiles / challenge picker.
const MODE_EMOJIS: Record<GameType, string> = {
  math: "🧮",
  tug: "🪢",
  quiz: "🧠",
  flags: "🌍",
  ttt: "❌⭕",
  sudoku: "🔢",
  unblock: "🧱",
};

function modeEmoji(gameType: string): string {
  return MODE_EMOJIS[gameType as GameType] ?? "🎮";
}

function formatMatchDate(finishedAt: number): string {
  const diffMs = Date.now() - finishedAt;
  if (diffMs < 60_000) return "JUST NOW";
  if (diffMs < 3_600_000) return `${Math.floor(diffMs / 60_000)}M AGO`;
  if (diffMs < 86_400_000) return `${Math.floor(diffMs / 3_600_000)}H AGO`;
  if (diffMs < 7 * 86_400_000) return `${Math.floor(diffMs / 86_400_000)}D AGO`;
  return new Date(finishedAt)
    .toLocaleDateString(undefined, { month: "short", day: "numeric" })
    .toUpperCase();
}

interface ProfileStatsProps {
  detail: ProfileDetail | null;
  loading: boolean;
  viewedUserId: string;
  fallbackWins?: number;
  fallbackLosses?: number;
  // Optional: when provided, older match pages load on demand (10 at a
  // time) instead of fetching the full history up front.
  onLoadMoreMatches?: (
    offset: number,
  ) => Promise<{ matches: RecentMatch[]; hasMore: boolean }>;
  // Compact = the classic modal view: W/L cards + summary line only, no
  // streak card, ranked grid, or match history.
  compact?: boolean;
}

// Overall W/L + streak, per-mode ranked rows, and recent matches. Shared by
// the profile modal (online stories) and the full profile page
// (leaderboard/friends rows) so both always show identical stats.
export function ProfileStats({
  detail,
  loading,
  viewedUserId,
  fallbackWins,
  fallbackLosses,
  onLoadMoreMatches,
  compact = false,
}: ProfileStatsProps) {
  const { width: windowWidth } = useWindowDimensions();
  const columns = windowWidth >= 640 ? 3 : 2;
  const [matches, setMatches] = useState<RecentMatch[]>(
    detail?.recentMatches ?? [],
  );
  const [hasMoreMatches, setHasMoreMatches] = useState(
    detail?.hasMoreMatches ?? false,
  );
  const [loadingMore, setLoadingMore] = useState(false);

  // Reset the paged list whenever a different profile/detail arrives.
  useEffect(() => {
    setMatches(detail?.recentMatches ?? []);
    setHasMoreMatches(detail?.hasMoreMatches ?? false);
  }, [detail, viewedUserId]);

  const handleLoadMore = async () => {
    if (!onLoadMoreMatches || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await onLoadMoreMatches(matches.length);
      setMatches((prev) => [
        ...prev,
        ...page.matches.filter(
          (next) => !prev.some((existing) => existing.id === next.id),
        ),
      ]);
      setHasMoreMatches(page.hasMore);
    } catch {
      // Keep the button available so the user can retry.
    } finally {
      setLoadingMore(false);
    }
  };
  const profile = detail?.profile;
  const wins = profile?.wins ?? fallbackWins;
  const losses = profile?.losses ?? fallbackLosses;
  const streakCount = profile?.streakCount ?? 0;
  const ratingsByMode = new Map(
    (detail?.ratings ?? []).map((r) => [r.gameType, r]),
  );
  const recentMatches = matches;
  const totalGames = (wins ?? 0) + (losses ?? 0);
  const winRate =
    totalGames > 0 && wins !== undefined
      ? Math.round((wins / totalGames) * 100)
      : null;

  const formatStat = (value: number | undefined) =>
    value !== undefined ? String(value) : loading ? "…" : "—";

  return (
    <View style={styles.root}>
      {/* Stats: two mini-cards */}
      <View style={styles.statsRow}>
        <View style={[styles.statCard, { backgroundColor: colors.green }]}>
          <Text style={styles.statLabel}>WINS 🏆</Text>
          <Text style={styles.statValue}>{formatStat(wins)}</Text>
        </View>
        <View style={[styles.statCard, { backgroundColor: colors.offwhite }]}>
          <Text style={[styles.statLabel, { color: colors.black + "80" }]}>
            LOSSES 💀
          </Text>
          <Text style={styles.statValue}>{formatStat(losses)}</Text>
        </View>
        {!compact && (
          <View style={[styles.statCard, { backgroundColor: colors.orange }]}>
            <Text style={styles.statLabel}>STREAK 🔥</Text>
            <Text style={styles.statValue}>{streakCount}</Text>
          </View>
        )}
      </View>

      {totalGames > 0 && winRate !== null && (
        <Text style={styles.statsSummary}>
          {totalGames} {totalGames === 1 ? "GAME" : "GAMES"} · {winRate}% WIN
          RATE
          {compact && streakCount > 0 ? ` · 🔥 ${streakCount}-DAY STREAK` : ""}
        </Text>
      )}

      {compact ? null : loading ? (
        <Text style={styles.sectionEmpty}>LOADING PROFILE…</Text>
      ) : detail ? (
        <>
          {/* Ranked by mode: emoji cards, 2 per row on small screens and
              3 per row on wider ones (modal stays compact). */}
          <Text style={styles.sectionTitle}>RANKED BY MODE</Text>
          <View style={styles.modeGrid}>
            {GAME_TYPES.map((gameType) => {
              const rating = ratingsByMode.get(gameType);
              return (
                <View
                  key={gameType}
                  style={[
                    styles.modeCard,
                    { width: columns === 3 ? "31.8%" : "48.8%" },
                    rating
                      ? { backgroundColor: colors.offwhite }
                      : {
                          backgroundColor: "transparent",
                          borderColor: colors.black + "30",
                        },
                  ]}
                >
                  <Text
                    style={[
                      styles.modeEmoji,
                      gameType === "ttt" && { fontSize: 22 },
                    ]}
                  >
                    {MODE_EMOJIS[gameType]}
                  </Text>
                  <Text
                    style={[
                      styles.modeCardLabel,
                      !rating && { color: colors.black + "50" },
                    ]}
                    numberOfLines={1}
                  >
                    {MODE_LABELS[gameType]}
                  </Text>
                  {rating ? (
                    <>
                      <Text style={styles.modeCardValue}>
                        ⚡ {rating.rating}
                      </Text>
                      <Text style={styles.modeCardSub}>
                        {rating.wins}W-{rating.losses}L
                      </Text>
                    </>
                  ) : (
                    <Text style={styles.modeValueMuted}>— UNRANKED</Text>
                  )}
                </View>
              );
            })}
          </View>

          {/* Recent matches */}
          <Text style={styles.sectionTitle}>RECENT MATCHES</Text>
          {recentMatches.length === 0 ? (
            <Text style={styles.sectionEmpty}>NO MATCHES PLAYED YET</Text>
          ) : (
            <View style={styles.modeList}>
              {recentMatches.map((match) => {
                const result =
                  match.winnerId === null
                    ? "—"
                    : match.winnerId === viewedUserId
                      ? "W"
                      : "L";
                const scoreColor =
                  result === "W"
                    ? colors.green
                    : result === "L"
                      ? colors.wrong
                      : colors.black;
                return (
                  <View key={match.id} style={styles.matchRow}>
                    <View
                      style={[
                        styles.matchBadge,
                        { backgroundColor: colors.offwhite },
                      ]}
                    >
                      <Text style={styles.matchEmoji}>
                        {modeEmoji(match.gameType)}
                      </Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.matchOpponent} numberOfLines={1}>
                        vs {match.opponentName ?? "Unknown player"}
                      </Text>
                    </View>
                    <View style={styles.matchScoreWrap}>
                      <Text
                        style={[styles.matchScore, { color: scoreColor }]}
                      >
                        {match.myScore} - {match.opponentScore}
                      </Text>
                      <Text style={styles.matchDate}>
                        {formatMatchDate(match.finishedAt)}
                      </Text>
                    </View>
                  </View>
                );
              })}
            </View>
          )}

          {hasMoreMatches && onLoadMoreMatches && recentMatches.length > 0 && (
            <View style={{ marginTop: spacing.md }}>
              <CTAButton
                label={loadingMore ? "LOADING…" : "LOAD MORE MATCHES"}
                color="green"
                disabled={loadingMore}
                onPress={handleLoadMore}
              />
            </View>
          )}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    width: "100%",
  },
  statsRow: {
    flexDirection: "row",
    gap: spacing.sm,
    width: "100%",
  },
  statCard: {
    flex: 1,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.lg,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    shadowColor: colors.black,
    shadowOffset: { width: 3, height: 3 },
    shadowOpacity: 1,
    shadowRadius: 0,
    elevation: 3,
  },
  statLabel: {
    fontFamily: "Anton_400Regular",
    fontSize: 14,
    color: colors.black,
    letterSpacing: 0.5,
  },
  statValue: {
    fontFamily: "Anton_400Regular",
    fontSize: 28,
    color: colors.black,
  },
  statsSummary: {
    fontFamily: "Anton_400Regular",
    fontSize: 12,
    letterSpacing: 1,
    color: colors.black + "70",
    textAlign: "center",
    marginTop: spacing.sm,
  },
  sectionTitle: {
    fontFamily: "Anton_400Regular",
    fontSize: 14,
    letterSpacing: 1.5,
    color: colors.black,
    alignSelf: "flex-start",
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  sectionEmpty: {
    fontFamily: "Anton_400Regular",
    fontSize: 12,
    letterSpacing: 1,
    color: colors.black + "60",
    textAlign: "center",
    marginTop: spacing.md,
  },
  modeList: {
    width: "100%",
    gap: spacing.xs,
  },
  modeGrid: {
    width: "100%",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.xs,
  },
  modeCard: {
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.lg,
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.md,
    minHeight: 112,
    gap: 2,
  },
  modeEmoji: {
    fontSize: 28,
  },
  modeCardLabel: {
    fontFamily: "Anton_400Regular",
    fontSize: 12,
    letterSpacing: 1,
    color: colors.black,
  },
  modeCardValue: {
    fontFamily: "Anton_400Regular",
    fontSize: 16,
    color: colors.black,
  },
  modeCardSub: {
    fontFamily: "Anton_400Regular",
    fontSize: 11,
    letterSpacing: 0.5,
    color: colors.black + "70",
  },
  modeValueMuted: {
    fontFamily: "Anton_400Regular",
    fontSize: 12,
    letterSpacing: 1,
    color: colors.black + "50",
  },
  matchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    borderWidth: 2,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.md,
    backgroundColor: colors.offwhite,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  matchBadge: {
    width: 36,
    height: 36,
    borderRadius: layout.borderRadius.pill,
    borderWidth: 2,
    borderColor: colors.black,
    justifyContent: "center",
    alignItems: "center",
  },
  matchEmoji: {
    fontSize: 15,
  },
  matchOpponent: {
    fontFamily: "Anton_400Regular",
    fontSize: 13,
    letterSpacing: 0.5,
    color: colors.black + "80",
  },
  matchScoreWrap: {
    alignItems: "flex-end",
  },
  matchScore: {
    fontFamily: "Anton_400Regular",
    fontSize: 14,
    color: colors.black,
  },
  matchDate: {
    fontFamily: "Anton_400Regular",
    fontSize: 10,
    letterSpacing: 0.5,
    color: colors.black + "60",
  },
});
