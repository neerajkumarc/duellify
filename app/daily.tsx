import { useCallback, useEffect, useRef, useState } from "react";
import { View, Text, ScrollView, ActivityIndicator, StyleSheet, TouchableOpacity } from "react-native";
import { useRouter } from "expo-router";
import {
  getDailyChallenge,
  getDailyLeaderboard,
  getStoredSession,
  submitDailyResult,
  type DailyConfigResponse,
  type DailyLeaderboardEntry,
  type DailyResult,
} from "@/lib/api";
import { generateQuestion } from "../shared/math";
import { generateFlagQuestions } from "../shared/flags";
import { matchesOption } from "../shared/scoring";
import { colors, layout, spacing } from "../constants/theme";
import { AnswerButton, CTAButton } from "../components/ui/Button";
import { Avatar } from "../components/ui/Avatar";
import { BackButton } from "../components/ui/BackButton";
import { playSound } from "../lib/sounds";

interface QuestionView {
  expression: string;
  options: (number | string)[];
  answer: number | string;
}

interface AnswerEntry {
  index: number;
  selected: number | string;
}

function formatDuration(durationMs: number): string {
  const totalSeconds = Math.round(durationMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

type Phase = "loading" | "playing" | "result" | "error";

export default function DailyScreen() {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("loading");
  const [config, setConfig] = useState<DailyConfigResponse | null>(null);
  const [questions, setQuestions] = useState<QuestionView[]>([]);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [selected, setSelected] = useState<number | string | null>(null);
  const [correctOption, setCorrectOption] = useState<number | string | null>(null);
  const [timeLeft, setTimeLeft] = useState(0);
  const [result, setResult] = useState<DailyResult | null>(null);
  const [board, setBoard] = useState<DailyLeaderboardEntry[]>([]);
  const [ownProfileId, setOwnProfileId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const configRef = useRef<DailyConfigResponse | null>(null);
  const answersRef = useRef<AnswerEntry[]>([]);
  const startedAtRef = useRef(0);
  const finishedRef = useRef(false);
  const advanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const finish = useCallback(async () => {
    const current = configRef.current;
    if (finishedRef.current || !current) return;
    finishedRef.current = true;
    setPhase("result");
    try {
      const res = await submitDailyResult({
        date: current.date,
        answers: answersRef.current,
        durationMs: Date.now() - startedAtRef.current,
      });
      setResult(res.result);
      const boardRes = await getDailyLeaderboard(current.date);
      setBoard(boardRes.entries);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit your run.");
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    getStoredSession()
      .then((session) => {
        if (!cancelled) setOwnProfileId(session.profileId);
      })
      .catch(() => {});
    getDailyChallenge()
      .then((data) => {
        if (cancelled) return;
        configRef.current = data;
        setConfig(data);
        setTimeLeft(Math.ceil(data.durationMs / 1000));
        if (data.myResult) {
          finishedRef.current = true;
          setResult(data.myResult);
          setPhase("result");
          getDailyLeaderboard(data.date)
            .then((res) => {
              if (!cancelled) setBoard(res.entries);
            })
            .catch(() => {});
          return;
        }

        const views: QuestionView[] =
          data.gameType === "flags"
            ? generateFlagQuestions(data.questionCount, data.seed)
            : Array.from({ length: data.questionCount }, (_, index) => {
                const q = generateQuestion(index, data.seed);
                return { expression: q.expression, options: q.options, answer: q.answer };
              });
        setQuestions(views);
        startedAtRef.current = Date.now();
        setPhase("playing");
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Could not load today's challenge.");
        setPhase("error");
      });
    return () => {
      cancelled = true;
      if (advanceTimerRef.current) clearTimeout(advanceTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (phase !== "playing" || !config) return;
    const tick = () => {
      const remainingMs = config.durationMs - (Date.now() - startedAtRef.current);
      setTimeLeft(Math.max(0, Math.ceil(remainingMs / 1000)));
      if (remainingMs <= 0) void finish();
    };
    tick();
    const interval = setInterval(tick, 250);
    return () => clearInterval(interval);
  }, [phase, config, finish]);

  const handleAnswer = (option: number | string) => {
    if (phase !== "playing" || selected !== null) return;
    const question = questions[questionIndex];
    if (!question) return;

    setSelected(option);
    setCorrectOption(question.answer);
    playSound(matchesOption(option, question.answer) ? "correct" : "wrong");

    answersRef.current = [
      ...answersRef.current,
      { index: questionIndex, selected: option },
    ];

    advanceTimerRef.current = setTimeout(() => {
      advanceTimerRef.current = null;
      setSelected(null);
      setCorrectOption(null);
      if (questionIndex + 1 >= questions.length) {
        void finish();
      } else {
        setQuestionIndex((index) => index + 1);
      }
    }, 350);
  };

  const current = questions[questionIndex];
  const modeLabel = config?.gameType === "flags" ? "FLAG GUESSING" : "MATH SPRINT";
  const isFlagQuestion = config?.gameType === "flags";

  if (phase === "loading") {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.yellow} />
        <Text style={styles.loadingText}>LOADING DAILY CHALLENGE... ⏳</Text>
      </View>
    );
  }

  if (phase === "error") {
    return (
      <View style={styles.center}>
        <Text style={styles.errorText}>{error ?? "Something went wrong."}</Text>
        <CTAButton label="← BACK HOME" color="white" onPress={() => router.replace("/")} />
      </View>
    );
  }

  if (phase === "result") {
    return (
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.bgBlack }}
        contentContainerStyle={{ paddingHorizontal: layout.screenPaddingH, paddingTop: spacing.xl, paddingBottom: spacing.xxl }}
        showsVerticalScrollIndicator={false}
      >
        <BackButton onPress={() => router.replace("/")} style={{ marginBottom: spacing.md }} />
        <Text style={[styles.title, { color: colors.yellow, fontSize: 40, lineHeight: 40 }]}>
          DAILY CHALLENGE
        </Text>
        <Text style={[styles.subtitle, { marginBottom: spacing.lg }]}>
          {config?.date} · {modeLabel}
        </Text>

        {result ? (
          <View style={[styles.card, { backgroundColor: colors.white }]}>
            <Text style={styles.cardTag}>{"TODAY'S RUN"}</Text>
            <View style={{ flexDirection: "row", alignItems: "baseline", gap: spacing.sm }}>
              <Text style={styles.bigScore}>{result.score}</Text>
              <Text style={styles.cardMeta}>POINTS</Text>
            </View>
            <Text style={styles.cardLine}>
              {result.correct}/{result.total} CORRECT · RANK #{result.rank} · ⏱{" "}
              {formatDuration(result.duration_ms)}
            </Text>
            <Text style={styles.cardHint}>COME BACK TOMORROW FOR A NEW CHALLENGE 🗓️</Text>
          </View>
        ) : error ? (
          <View style={[styles.card, { backgroundColor: colors.white }]}>
            <Text style={styles.cardLine}>{error}</Text>
          </View>
        ) : (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={colors.yellow} />
            <Text style={styles.loadingText}>SUBMITTING YOUR RUN... ⏳</Text>
          </View>
        )}

        {board.length > 0 && (
          <View style={{ marginTop: spacing.xl }}>
            <Text style={[styles.subtitle, { marginBottom: spacing.sm }]}>{"TODAY'S TOP RUNS 🏆"}</Text>
            {board.map((entry, index) => {
              const isMe = entry.profile_id === ownProfileId;
              return (
                <TouchableOpacity
                  key={entry.profile_id}
                  activeOpacity={0.8}
                  onPress={() =>
                    router.push({
                      pathname: "/profile/[id]",
                      params: { id: entry.profile_id },
                    })
                  }
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    backgroundColor: colors.white,
                    borderRadius: layout.borderRadius.md,
                    paddingHorizontal: spacing.md,
                    paddingVertical: spacing.sm,
                    marginBottom: spacing.xs,
                    borderWidth: isMe ? 4 : 2,
                    borderColor: isMe ? colors.green : colors.black,
                    shadowColor: isMe ? colors.green : colors.black,
                    shadowOffset: { width: 3, height: 3 },
                    shadowOpacity: 1,
                    shadowRadius: 0,
                    elevation: 3,
                  }}
                >
                  <Text style={styles.boardRank}>#{index + 1}</Text>
                  <Avatar
                    name={entry.name}
                    colorKey={entry.avatar_color}
                    size={36}
                    fallbackColor="purple"
                  />
                  <Text style={styles.boardName} numberOfLines={1}>
                    {entry.name}
                    {isMe ? " (YOU)" : ""}
                  </Text>
                  <Text style={styles.boardScore} numberOfLines={1}>
                    {entry.score} · {entry.correct}/{entry.total} · ⏱{" "}
                    {formatDuration(entry.duration_ms)}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        )}
      </ScrollView>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.bgWhite }}>
      <View style={{ flex: 1, width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: layout.screenPaddingH, paddingTop: spacing.xl }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: spacing.md }}>
          <BackButton onPress={() => router.replace("/")} />
          <View style={{ alignItems: "flex-end" }}>
            <Text style={[styles.subtitle, { color: colors.black }]}>
              {modeLabel}
            </Text>
            <Text style={[styles.subtitle, { color: timeLeft <= 10 ? colors.wrong : colors.black }]}>
              {timeLeft}s LEFT
            </Text>
          </View>
        </View>

        <Text style={[styles.subtitle, { color: colors.black + "80", marginBottom: spacing.xs }]}>
          QUESTION {Math.min(questionIndex + 1, questions.length)} / {questions.length}
        </Text>

        <View style={styles.questionCard}>
          <Text
            style={{
              fontFamily: "Anton_400Regular",
              fontSize: isFlagQuestion ? 72 : 44,
              lineHeight: isFlagQuestion ? 84 : 52,
              color: colors.black,
              textAlign: "center",
            }}
          >
            {current?.expression ?? ""}
          </Text>
        </View>

        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, justifyContent: "space-between" }}>
          {current?.options.map((option) => {
            const state =
              correctOption !== null
                ? matchesOption(option, correctOption)
                  ? "correct"
                  : matchesOption(option, selected)
                    ? "wrong"
                    : "disabled"
                : "default";
            return (
              <View key={String(option)} style={{ width: "48%" }}>
                <AnswerButton
                  label={String(option)}
                  state={state}
                  onPress={() => handleAnswer(option)}
                  disabled={selected !== null}
                />
              </View>
            );
          })}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    backgroundColor: colors.bgBlack,
    justifyContent: "center",
    alignItems: "center",
    padding: spacing.xl,
    gap: spacing.md,
  },
  loadingText: {
    fontFamily: "Anton_400Regular",
    color: colors.white,
    fontSize: 16,
    letterSpacing: 1,
  },
  errorText: {
    fontFamily: "Anton_400Regular",
    color: colors.wrong,
    fontSize: 18,
    textAlign: "center",
  },
  title: {
    fontFamily: "Anton_400Regular",
    textTransform: "uppercase",
  },
  subtitle: {
    fontFamily: "Anton_400Regular",
    fontSize: 14,
    color: colors.white + "90",
    letterSpacing: 1,
  },
  card: {
    borderRadius: layout.borderRadius.xl,
    padding: spacing.xl,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    gap: spacing.xs,
  },
  cardTag: {
    fontFamily: "Anton_400Regular",
    fontSize: 12,
    color: colors.black + "70",
  },
  bigScore: {
    fontFamily: "Anton_400Regular",
    fontSize: 64,
    lineHeight: 64,
    color: colors.black,
  },
  cardMeta: {
    fontFamily: "Anton_400Regular",
    fontSize: 14,
    color: colors.black + "70",
  },
  cardLine: {
    fontFamily: "Anton_400Regular",
    fontSize: 16,
    color: colors.black,
  },
  cardHint: {
    fontFamily: "Anton_400Regular",
    fontSize: 12,
    color: colors.black + "60",
    marginTop: spacing.sm,
  },
  boardRank: {
    fontFamily: "Anton_400Regular",
    fontSize: 14,
    color: colors.black,
    width: 38,
  },
  boardName: {
    fontFamily: "Anton_400Regular",
    fontSize: 16,
    color: colors.black,
    flex: 1,
    marginLeft: spacing.sm,
  },
  boardScore: {
    fontFamily: "Anton_400Regular",
    fontSize: 13,
    color: colors.black + "80",
  },
  questionCard: {
    backgroundColor: colors.white,
    borderRadius: layout.borderRadius.xl,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    paddingVertical: spacing.xxl,
    paddingHorizontal: spacing.lg,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: spacing.lg,
    minHeight: 160,
  },
});
