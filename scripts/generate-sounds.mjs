import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SAMPLE_RATE = 22050;
const AMPLITUDE = 0.35;
const OUT_DIR = path.join(
  path.dirname(path.dirname(fileURLToPath(import.meta.url))),
  'assets',
  'sounds',
);

function noteSamples(freq, durationMs, type = 'sine') {
  const count = Math.round((durationMs / 1000) * SAMPLE_RATE);
  const attack = Math.round(0.005 * SAMPLE_RATE);
  const decay = Math.round(0.01 * SAMPLE_RATE);
  const samples = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    const t = i / SAMPLE_RATE;
    const phase = 2 * Math.PI * freq * t;
    let value = type === 'square' ? (Math.sin(phase) >= 0 ? 1 : -1) : Math.sin(phase);
    value *= AMPLITUDE;

    if (i < attack) value *= i / attack;
    else if (i > count - decay) value *= Math.max(0, (count - i) / decay);

    samples[i] = value;
  }
  return samples;
}

function render(notes) {
  const parts = notes.map((n) => noteSamples(n.freq, n.duration, n.type));
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Float32Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function encodeWav(samples) {
  const dataSize = samples.length * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  const byteRate = SAMPLE_RATE * 1 * 2;
  const blockAlign = 1 * 2;

  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(byteRate, 28);
  buffer.writeUInt16LE(blockAlign, 32);
  buffer.writeUInt16LE(16, 34); // bits per sample
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    buffer.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }
  return buffer;
}

const SOUNDS = {
  'correct.wav': [
    { freq: 880, duration: 90, type: 'sine' },
    { freq: 1320, duration: 90, type: 'sine' },
  ],
  'wrong.wav': [
    { freq: 220, duration: 120, type: 'square' },
    { freq: 160, duration: 120, type: 'square' },
  ],
  'tick.wav': [{ freq: 660, duration: 60, type: 'sine' }],
  'go.wav': [{ freq: 990, duration: 120, type: 'sine' }],
  'win.wav': [
    { freq: 523.25, duration: 90, type: 'sine' }, // C5
    { freq: 659.25, duration: 90, type: 'sine' }, // E5
    { freq: 783.99, duration: 90, type: 'sine' }, // G5
    { freq: 1046.5, duration: 90, type: 'sine' }, // C6
  ],
  'lose.wav': [
    { freq: 400, duration: 110, type: 'sine' },
    { freq: 300, duration: 110, type: 'sine' },
    { freq: 200, duration: 110, type: 'sine' },
  ],
  'emote.wav': [{ freq: 700, duration: 80, type: 'sine' }],
  'matched.wav': [
    { freq: 600, duration: 100, type: 'sine' },
    { freq: 900, duration: 100, type: 'sine' },
  ],
};

fs.mkdirSync(OUT_DIR, { recursive: true });

for (const [name, notes] of Object.entries(SOUNDS)) {
  const wav = encodeWav(render(notes));
  fs.writeFileSync(path.join(OUT_DIR, name), wav);
  console.log(`${name}: ${wav.length} bytes`);
}
