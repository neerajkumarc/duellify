const adjectives = [
  "Apex", "Turbo", "Cyber", "Quantum", "Mega", "Hyper", "Swift", "Cosmic",
  "Neon", "Alpha", "Volt", "Frost", "Blaze", "Shadow", "Vector", "Sonic",
  "Pixel", "Omega", "Giga", "Zenith", "Nexus", "Titan", "Matrix", "Aura"
];

const nouns = [
  "Solver", "Brain", "Wizard", "Ninja", "Dueller", "Slayer", "Master",
  "Whiz", "Chimp", "Rival", "Storm", "Rebel", "Hunter", "Raptor", "Vortex",
  "Knight", "Oracle", "Phantom", "Ranger", "Titan", "Specter", "Glitch"
];

export function generateRandomUsername(): string {
  const adj = adjectives[Math.floor(Math.random() * adjectives.length)];
  const noun = nouns[Math.floor(Math.random() * nouns.length)];
  const num = Math.floor(10 + Math.random() * 90); // 2-digit number (10-99)
  return `${adj}${noun}${num}`;
}
