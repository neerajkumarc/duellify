import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { colors, layout, spacing } from '../constants/theme';

interface QuestionCardProps {
  category: string;
  question: string;
  questionNumber: number;
  totalQuestions: number;
}

const CATEGORY_COLORS: Record<string, string> = {
  SCIENCE: colors.green,
  HISTORY: colors.orange,
  'POP CULTURE': colors.purple,
  SPORTS: colors.blue,
  ART: colors.yellow,
  GEOGRAPHY: colors.green,
  MATH: colors.blue,
};

export function QuestionCard({ category, question, questionNumber, totalQuestions }: QuestionCardProps) {
  const normalizedCategory = category.toUpperCase();
  const badgeColor = CATEGORY_COLORS[normalizedCategory] || colors.green;

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View style={[styles.categoryBadge, { backgroundColor: badgeColor }]}>
          <Text style={styles.categoryText}>{category}</Text>
        </View>
        <Text style={styles.counter}>{questionNumber} / {totalQuestions}</Text>
      </View>
      <Text style={styles.question}>{question}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: colors.white,
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.xl,
    padding: spacing.xl,
    width: '100%',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  categoryBadge: {
    borderWidth: layout.cardBorderWidth,
    borderColor: colors.black,
    borderRadius: layout.borderRadius.pill,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xs,
  },
  categoryText: {
    fontFamily: 'Anton_400Regular',
    fontSize: 12,
    textTransform: 'uppercase',
    color: colors.black,
  },
  question: {
    fontFamily: 'Anton_400Regular',
    fontSize: 28,
    textTransform: 'uppercase',
    color: colors.black,
    marginTop: spacing.md,
  },
  counter: {
    fontFamily: 'Anton_400Regular',
    fontSize: 14,
    textTransform: 'uppercase',
    color: 'rgba(0, 0, 0, 0.4)',
  },
});
