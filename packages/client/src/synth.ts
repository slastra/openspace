import type { SfxName } from "./audio.js";

/** Sounds made on the spot, from oscillators and filtered noise. They play
 *  for any event without a clip in `sounds/`, and until its clip has loaded. */

export type Recipe = (ctx: AudioContext, out: AudioNode, noise: AudioBuffer, t: number) => void;

/** Oscillator with an exponential pitch sweep and a fast-attack decay. */
function tone(
  ctx: AudioContext,
  out: AudioNode,
  t: number,
  type: OscillatorType,
  from: number,
  to: number,
  dur: number,
  level = 1,
) {
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(from, t);
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur);
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, t);
  env.gain.exponentialRampToValueAtTime(level, t + 0.005);
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(env).connect(out);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

/** Filtered noise burst with a sweeping cutoff. */
function burst(
  ctx: AudioContext,
  out: AudioNode,
  noise: AudioBuffer,
  t: number,
  type: BiquadFilterType,
  fromHz: number,
  toHz: number,
  dur: number,
  level = 1,
) {
  const src = ctx.createBufferSource();
  src.buffer = noise;
  const filter = ctx.createBiquadFilter();
  filter.type = type;
  filter.frequency.setValueAtTime(fromHz, t);
  filter.frequency.exponentialRampToValueAtTime(Math.max(20, toHz), t + dur);
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, t);
  env.gain.exponentialRampToValueAtTime(level, t + 0.004);
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(filter).connect(env).connect(out);
  src.start(t, Math.random() * 0.5);
  src.stop(t + dur + 0.02);
}

export const RECIPES: Partial<Record<SfxName, Recipe>> = {
  laser: (c, o, _n, t) => tone(c, o, t, "sawtooth", 1500, 260, 0.09, 0.6),
  gun: (c, o, n, t) => {
    tone(c, o, t, "square", 520, 160, 0.05, 0.5);
    burst(c, o, n, t, "highpass", 3000, 1500, 0.03, 0.4);
  },
  cannon: (c, o, n, t) => {
    tone(c, o, t, "sine", 190, 45, 0.22, 1);
    burst(c, o, n, t, "lowpass", 1800, 200, 0.16, 0.7);
  },
  // A blade biting into metal: a shriek over a buzz.
  saw: (c, o, n, t) => {
    burst(c, o, n, t, "bandpass", 5200, 2600, 0.14, 0.7);
    tone(c, o, t, "sawtooth", 420, 330, 0.14, 0.35);
  },
  hit: (c, o, n, t) => burst(c, o, n, t, "bandpass", 2400, 900, 0.05),
  explode: (c, o, n, t) => {
    burst(c, o, n, t, "lowpass", 2200, 180, 0.35);
    tone(c, o, t, "sine", 140, 40, 0.3, 0.8);
  },
  bigExplode: (c, o, n, t) => {
    burst(c, o, n, t, "lowpass", 3000, 90, 1.1);
    tone(c, o, t, "sine", 110, 28, 0.9, 1);
    burst(c, o, n, t + 0.08, "bandpass", 900, 200, 0.6, 0.5);
  },
  // Two hulls: a thud, then metal giving way.
  crash: (c, o, n, t) => {
    tone(c, o, t, "sine", 130, 34, 0.3, 1);
    burst(c, o, n, t, "lowpass", 1600, 140, 0.22, 0.9);
    burst(c, o, n, t + 0.04, "bandpass", 1500, 520, 0.38, 0.5);
    tone(c, o, t + 0.03, "sawtooth", 310, 96, 0.26, 0.22);
  },
  mineral: (c, o, _n, t) => {
    tone(c, o, t, "sine", 1320, 1320, 0.1, 0.6);
    tone(c, o, t + 0.05, "sine", 1980, 1980, 0.14, 0.45);
  },
  spawn: (c, o, _n, t) => tone(c, o, t, "triangle", 330, 760, 0.08, 0.7),
  build: (c, o, n, t) => {
    tone(c, o, t, "sine", 200, 55, 0.22, 1);
    burst(c, o, n, t, "lowpass", 1400, 300, 0.08, 0.6);
    tone(c, o, t + 0.06, "triangle", 660, 660, 0.12, 0.25);
  },
  deny: (c, o, _n, t) => {
    tone(c, o, t, "square", 150, 140, 0.07, 0.6);
    tone(c, o, t + 0.09, "square", 120, 110, 0.09, 0.6);
  },
  hurt: (c, o, n, t) => {
    burst(c, o, n, t, "lowpass", 900, 120, 0.22);
    tone(c, o, t, "sine", 90, 45, 0.2, 0.9);
  },
  alarm: (c, o, _n, t) => {
    for (let i = 0; i < 2; i++) {
      tone(c, o, t + i * 0.3, "square", 880, 880, 0.13, 0.5);
      tone(c, o, t + i * 0.3 + 0.15, "square", 587, 587, 0.13, 0.5);
    }
  },
  emote: (c, o, _n, t) => tone(c, o, t, "sine", 600, 1100, 0.09, 0.7),
  respawn: (c, o, _n, t) => {
    [523, 659, 784, 1047].forEach((f, i) => tone(c, o, t + i * 0.06, "triangle", f, f, 0.16, 0.6));
  },
  charge: (c, o, _n, t) => tone(c, o, t, "sawtooth", 90, 150, 0.13, 0.7),
  jump: (c, o, n, t) => {
    burst(c, o, n, t, "bandpass", 400, 5000, 0.12, 0.8);
    tone(c, o, t, "sawtooth", 900, 60, 0.28, 0.5);
    tone(c, o, t + 0.08, "sine", 120, 32, 0.45, 1);
    burst(c, o, n, t + 0.08, "lowpass", 2400, 120, 0.4, 0.6);
  },
  jumpReady: (c, o, _n, t) => {
    tone(c, o, t, "triangle", 440, 440, 0.09, 0.6);
    tone(c, o, t + 0.07, "triangle", 880, 880, 0.14, 0.5);
  },
  // The derelict turning up: a slow rise, so it isn't taken for an alarm.
  derelict: (c, o, _n, t) => {
    [392, 523, 784].forEach((f, i) => tone(c, o, t + i * 0.13, "triangle", f, f, 0.42, 0.6));
    tone(c, o, t + 0.26, "sine", 1568, 1568, 0.5, 0.2);
  },
  claim: (c, o, _n, t) => {
    tone(c, o, t, "triangle", 523, 523, 0.12, 0.6);
    tone(c, o, t + 0.09, "triangle", 784, 784, 0.22, 0.6);
  },
  shield: (c, o, _n, t) => {
    tone(c, o, t, "sine", 880, 1320, 0.16, 0.5);
    tone(c, o, t, "triangle", 440, 330, 0.22, 0.4);
  },
  // A bubble giving out: glass, then the charge running down.
  bubbleBurst: (c, o, n, t) => {
    burst(c, o, n, t, "highpass", 6000, 2500, 0.22, 0.6);
    tone(c, o, t, "sine", 1500, 240, 0.4, 0.5);
    tone(c, o, t + 0.03, "triangle", 900, 140, 0.35, 0.3);
  },
  rockBreak: (c, o, n, t) => {
    burst(c, o, n, t, "lowpass", 1500, 200, 0.4);
    tone(c, o, t + 0.05, "sine", 1760, 1760, 0.2, 0.2);
    tone(c, o, t + 0.12, "sine", 2349, 2349, 0.25, 0.15);
  },
  launch: (c, o, n, t) => burst(c, o, n, t, "bandpass", 700, 2600, 0.12, 0.7),
  dock: (c, o, _n, t) => tone(c, o, t, "square", 700, 420, 0.03, 0.4),
  place: (c, o, n, t) => {
    tone(c, o, t, "sine", 200, 55, 0.2, 1);
    burst(c, o, n, t, "lowpass", 1400, 300, 0.08, 0.6);
  },
  recycle: (c, o, _n, t) => tone(c, o, t, "triangle", 520, 180, 0.16, 0.7),
  core: (c, o, _n, t) => {
    [523, 784, 1175].forEach((f, i) => tone(c, o, t + i * 0.1, "triangle", f, f, 0.4, 0.5));
  },
};
