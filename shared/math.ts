type MathQuestion = {
  expression: string;
  answer: number;
  options: number[];
};

// Simple seeded random for deterministic question generation (shared with flags.ts)
export function seededRandom(seed: number): () => number {
  let s = Math.abs(seed) || 1;
  return () => {
    s = (s * 16807 + 12345) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export function shuffleWithRng<T>(arr: T[], rng: () => number): T[] {
  const shuffled = [...arr];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

const OPS = ["+", "-", "×"] as const;

export function generateQuestion(index: number, seed: number): MathQuestion {
  const rng = seededRandom(seed * 997 + index * 31 + 7);
  // Warm up the RNG a few rounds for better distribution
  rng();
  rng();

  // Force a mix: cycle through operations based on index, then add randomness
  // This guarantees all 3 ops appear regularly
  const baseOp = index % 3; // 0, 1, 2, 0, 1, 2 ...
  // Occasionally swap for variety (roughly 30% of the time)
  const swap = rng() < 0.3;
  const opIndex = swap ? Math.floor(rng() * 3) : baseOp;
  const op = OPS[opIndex];

  let a: number;
  let b: number;
  let answer: number;

  switch (op) {
    case "+":
      a = Math.floor(rng() * 15) + 2; // 2–16
      b = Math.floor(rng() * 15) + 2; // 2–16
      answer = a + b;
      break;
    case "-":
      a = Math.floor(rng() * 15) + 6; // 6–20
      b = Math.floor(rng() * a) + 1; // 1–a (always positive)
      answer = a - b;
      break;
    case "×":
      a = Math.floor(rng() * 8) + 2; // 2–9
      b = Math.floor(rng() * 8) + 2; // 2–9
      answer = a * b;
      break;
    default:
      a = 1;
      b = 1;
      answer = 2;
  }

  // Generate wrong options that are plausible
  const wrongSet = new Set<number>();
  let attempts = 0;
  while (wrongSet.size < 3 && attempts < 50) {
    attempts++;
    const offset = Math.floor(rng() * 10) - 5;
    const wrong = answer + (offset === 0 ? (rng() > 0.5 ? 1 : -1) : offset);
    if (wrong !== answer && wrong >= 0) {
      wrongSet.add(wrong);
    }
  }
  // Fallback if we couldn't generate enough
  while (wrongSet.size < 3) {
    wrongSet.add(answer + wrongSet.size + 1);
  }

  const options = shuffleWithRng([answer, ...Array.from(wrongSet)], rng);

  return {
    expression: `${a} ${op} ${b}`,
    answer,
    options,
  };
}

// Generate a seed from room ID — deterministic so both players get same sequence
export function roomIdToSeed(roomId: string): number {
  let hash = 0;
  for (let i = 0; i < roomId.length; i++) {
    const char = roomId.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash |= 0;
  }
  return Math.abs(hash);
}
