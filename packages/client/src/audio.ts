import { RECIPES } from "./synth.js";

/**
 * All the game's sound: short clips (`sounds/<name>.mp3`), loops for things
 * that go on (`<name>.mp3`, see LOOPS), and quiet music.
 *
 * World sounds are panned, fade with distance from the camera and lose their
 * highs on the way. Each name is rate-limited and varies a little in pitch,
 * so a 200-drone fight is neither noise nor a machine repeating itself. A
 * name with no clip falls back to a synthesized recipe (synth.ts), or to
 * silence.
 *
 * The AudioContext can only start after a user gesture, so `unlock()` is
 * called from the join button; before that every call is a no-op.
 */

export type SfxName =
  | "laser"
  | "gun"
  | "cannon"
  | "saw"
  | "hit"
  | "shield"
  | "bubbleBurst"
  | "explode"
  | "bigExplode"
  | "rockBreak"
  | "crash"
  | "mineral"
  | "spawn"
  | "launch"
  | "dock"
  | "place"
  | "build"
  | "recycle"
  | "deny"
  | "hurt"
  | "alarm"
  | "emote"
  | "respawn"
  | "charge"
  | "jump"
  | "jumpReady"
  | "derelict"
  | "core"
  | "claim"
  | "horn"
  | "beamCharge"
  | "beamFire"
  | "bomb"
  | "partLost"
  | "hunted"
  | "levelUp"
  | "kill";

/** The two that are set apart from each other. */
export type Channel = "fx" | "music";
export interface ChannelLevel {
  /** Where its slider stands, 0 to 1. */
  volume: number;
  off: boolean;
}

export type LoopName = "engine" | "mine" | "repair" | "sawing" | "scrape";

interface PlayOpts {
  /** World position; omit for UI sounds (centered, no falloff). */
  x?: number;
  y?: number;
  /** Extra gain multiplier (0..1+). */
  volume?: number;
  /** How fast it plays, and so how high: 1 is as recorded. */
  rate?: number;
}

/** Beyond this distance from the camera, world sounds are silent. */
const HEARING_RANGE = 1300;
const LEVELS_KEY = "openspace.sound";
/** From when one switch muted everything. */
const OLD_MUTE_KEY = "openspace.muted";
const OLD_MUSIC_KEY = "openspace.music-off";
const VOLUME = 0.8;
/** Where the sliders start; there is some room above it. */
const DEFAULT_VOLUME = 0.7;
/** Sounds at once; past it, new ones are dropped. */
const MAX_VOICES = 40;

/** Min ms between plays, gain, and how far the pitch strays each time. */
const RULES: Record<SfxName, { gap: number; gain: number; stray?: number }> = {
  laser: { gap: 45, gain: 0.24, stray: 0.07 },
  gun: { gap: 40, gain: 0.17, stray: 0.09 },
  cannon: { gap: 80, gain: 0.42, stray: 0.05 },
  // Several a second while a blade is in something, and sharp: kept well down.
  saw: { gap: 240, gain: 0.13, stray: 0.1 },
  hit: { gap: 35, gain: 0.2, stray: 0.12 },
  shield: { gap: 70, gain: 0.24, stray: 0.08 },
  bubbleBurst: { gap: 120, gain: 0.4, stray: 0.06 },
  explode: { gap: 60, gain: 0.38, stray: 0.1 },
  bigExplode: { gap: 200, gain: 0.75, stray: 0.04 },
  rockBreak: { gap: 200, gain: 0.35, stray: 0.08 },
  crash: { gap: 90, gain: 0.5, stray: 0.07 },
  mineral: { gap: 110, gain: 0.16, stray: 0.04 },
  spawn: { gap: 70, gain: 0.16, stray: 0.05 },
  launch: { gap: 60, gain: 0.14, stray: 0.09 },
  dock: { gap: 60, gain: 0.14, stray: 0.09 },
  place: { gap: 60, gain: 0.32, stray: 0.05 },
  build: { gap: 100, gain: 0.26 },
  recycle: { gap: 80, gain: 0.3, stray: 0.05 },
  deny: { gap: 150, gain: 0.24 },
  hurt: { gap: 120, gain: 0.4, stray: 0.06 },
  alarm: { gap: 1500, gain: 0.28 },
  emote: { gap: 100, gain: 0.22, stray: 0.1 },
  respawn: { gap: 500, gain: 0.32 },
  charge: { gap: 110, gain: 0.26 },
  jump: { gap: 120, gain: 0.5, stray: 0.03 },
  jumpReady: { gap: 300, gain: 0.22 },
  derelict: { gap: 1000, gain: 0.4 },
  core: { gap: 400, gain: 0.34 },
  claim: { gap: 400, gain: 0.3 },
  horn: { gap: 3000, gain: 0.45 },
  beamCharge: { gap: 400, gain: 0.45 },
  beamFire: { gap: 200, gain: 0.8, stray: 0.03 },
  bomb: { gap: 90, gain: 0.5, stray: 0.08 },
  partLost: { gap: 600, gain: 0.42, stray: 0.05 },
  hunted: { gap: 1500, gain: 0.36 },
  levelUp: { gap: 250, gain: 0.4, stray: 0.03 },
  kill: { gap: 1500, gain: 0.42 },
};
const LOOPS: Record<LoopName, number> = { engine: 0.1, mine: 0.1, repair: 0.07, sawing: 0.13, scrape: 0.16 };
const MUSIC_GAIN = 0.26;
/** Seconds, about, for the music to come and go. */
const MUSIC_FADE = 1;

/** Loops are cut so that this much runs past each end, which hides the
 *  silence MP3 adds there. */
const LOOP_MARGIN = 0.05;

const CLIPS = import.meta.glob<string>("./sounds/*.mp3", { eager: true, query: "?url", import: "default" });
const urlOf = (name: string): string | undefined => CLIPS[`./sounds/${name}.mp3`];

interface Loop {
  gain: GainNode;
  pan: StereoPannerNode;
  source: AudioBufferSourceNode;
  level: number;
}

function loadLevels(): Record<Channel, ChannelLevel> {
  const levels = { fx: { volume: DEFAULT_VOLUME, off: false }, music: { volume: DEFAULT_VOLUME, off: false } };
  try {
    const muted = localStorage.getItem(OLD_MUTE_KEY) === "1";
    levels.fx.off = muted;
    levels.music.off = muted || localStorage.getItem(OLD_MUSIC_KEY) === "1";
    const saved: Partial<Record<Channel, Partial<ChannelLevel>>> | null = JSON.parse(localStorage.getItem(LEVELS_KEY) ?? "null");
    for (const channel of ["fx", "music"] as const) {
      const { volume, off } = saved?.[channel] ?? {};
      if (typeof volume === "number" && volume >= 0 && volume <= 1) levels[channel].volume = volume;
      if (typeof off === "boolean") levels[channel].off = off;
    }
  } catch {
    // Storage blocked or garbled: the defaults do.
  }
  return levels;
}

class Sfx {
  private ctx: AudioContext | null = null;
  /** Everything but the music, through a limiter; and the music, past it, so
   *  that explosions don't push it down. */
  private readonly buses: Partial<Record<Channel, GainNode>> = {};
  private noise: AudioBuffer | null = null;
  private readonly clips = new Map<string, AudioBuffer>();
  private readonly lastAt = new Map<SfxName, number>();
  private readonly loops = new Map<LoopName | "calm", Loop>();
  private charging: { source: AudioBufferSourceNode; gain: GainNode } | null = null;
  private voices = 0;
  private listenerX = 0;
  private listenerY = 0;
  private halfWidth = 800;
  private readonly levels = loadLevels();

  /** Create/resume the context. Must run inside a user gesture. */
  unlock() {
    if (!this.ctx) {
      const ctx = new AudioContext();
      this.ctx = ctx;
      const fx = (this.buses.fx = ctx.createGain());
      const music = (this.buses.music = ctx.createGain());
      fx.gain.value = this.gainOf("fx");
      music.gain.value = this.gainOf("music");
      // Gentle limiter so a pile-up of explosions can't clip.
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 6;
      fx.connect(comp).connect(ctx.destination);
      music.connect(ctx.destination);
      const len = ctx.sampleRate;
      this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      void this.load(ctx);
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
  }

  /** The effects first, all at once; the music, which is bigger, after them. */
  private async load(ctx: AudioContext) {
    const fetchClip = async (name: string) => {
      const url = urlOf(name);
      if (!url) return;
      try {
        const answer = await fetch(url);
        if (answer.ok) this.clips.set(name, await ctx.decodeAudioData(await answer.arrayBuffer()));
      } catch {
        // Offline or not decodable: that one stays synthesized, or silent.
      }
    };
    await Promise.all([...Object.keys(RULES), ...Object.keys(LOOPS)].map(fetchClip));
    await fetchClip("calm");
    this.playMusic();
  }

  level(channel: Channel): ChannelLevel {
    return { ...this.levels[channel] };
  }

  /** Moving a slider also switches its channel on. */
  setVolume(channel: Channel, volume: number) {
    this.setLevel(channel, { volume: Math.min(1, Math.max(0, volume)), off: false });
  }

  toggle(channel: Channel) {
    this.setLevel(channel, { ...this.levels[channel], off: !this.levels[channel].off });
  }

  private setLevel(channel: Channel, level: ChannelLevel) {
    this.levels[channel] = level;
    if (this.ctx) this.buses[channel]?.gain.setTargetAtTime(this.gainOf(channel), this.ctx.currentTime, 0.03);
    try {
      localStorage.setItem(LEVELS_KEY, JSON.stringify(this.levels));
    } catch {
      // Ignore: it just won't persist.
    }
  }

  /** Squared, since loudness is heard that way. */
  private gainOf(channel: Channel): number {
    const { volume, off } = this.levels[channel];
    return off ? 0 : VOLUME * (volume / DEFAULT_VOLUME) ** 2;
  }

  /** Camera position + screen half-width, for falloff and stereo pan. */
  setListener(x: number, y: number, screenWidth: number) {
    this.listenerX = x;
    this.listenerY = y;
    this.halfWidth = Math.max(200, screenWidth / 2);
  }

  /** How loud, how far to the side and how near (0 to 1) something at (x, y) is. */
  private hear(x: number | undefined, y: number | undefined): { gain: number; pan: number; near: number } {
    if (x === undefined || y === undefined) return { gain: 1, pan: 0, near: 1 };
    const dx = x - this.listenerX;
    const near = Math.max(0, 1 - Math.hypot(dx, y - this.listenerY) / HEARING_RANGE);
    return { gain: near ** 1.6, pan: Math.max(-0.8, Math.min(0.8, dx / this.halfWidth)), near };
  }

  play(name: SfxName, opts: PlayOpts = {}) {
    const { ctx } = this;
    const bus = this.buses.fx;
    if (!ctx || !bus || this.levels.fx.off || ctx.state !== "running" || this.voices >= MAX_VOICES) return;
    const rule = RULES[name];
    const nowMs = performance.now();
    if (nowMs - (this.lastAt.get(name) ?? -1e9) < rule.gap) return;
    const heard = this.hear(opts.x, opts.y);
    const gain = rule.gain * (opts.volume ?? 1) * heard.gain;
    if (gain < 0.004) return;
    const clip = this.clips.get(name);
    const recipe = RECIPES[name];
    if (!clip && !recipe) return;
    this.lastAt.set(name, nowMs);

    const out = ctx.createGain();
    out.gain.value = gain;
    const pan = ctx.createStereoPanner();
    pan.pan.value = heard.pan;
    if (heard.near < 0.75) {
      // Far off, only the lows get through.
      const muffle = ctx.createBiquadFilter();
      muffle.type = "lowpass";
      muffle.frequency.value = 700 + 15000 * heard.near ** 2;
      out.connect(muffle).connect(pan);
    } else {
      out.connect(pan);
    }
    pan.connect(bus);
    this.voices++;
    const done = () => {
      this.voices--;
      pan.disconnect();
    };
    if (clip) {
      const source = ctx.createBufferSource();
      source.buffer = clip;
      source.playbackRate.value = (opts.rate ?? 1) * (1 + (Math.random() * 2 - 1) * (rule.stray ?? 0));
      source.connect(out);
      source.onended = done;
      source.start();
    } else if (recipe) {
      recipe(ctx, out, this.noise!, ctx.currentTime);
      // After the longest recipe has finished.
      window.setTimeout(done, 1600);
    }
  }

  /**
   * The jump charging, called every frame: `charge` from 0 to 1, or null when
   * it isn't. The clip runs as long as a full charge takes, and is cut off
   * when the pilot lets go.
   */
  charge(charge: number | null) {
    const { ctx } = this;
    const clip = this.clips.get("charge");
    if (!clip) {
      if (charge !== null) this.play("charge", { volume: 0.4 + 0.6 * charge });
      return;
    }
    if (charge === null) {
      if (!this.charging || !ctx) return;
      const { source, gain } = this.charging;
      gain.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
      source.stop(ctx.currentTime + 0.3);
      this.charging = null;
    } else if (!this.charging && ctx && this.buses.fx) {
      const source = ctx.createBufferSource();
      source.buffer = clip;
      const gain = ctx.createGain();
      gain.gain.value = RULES.charge.gain;
      source.connect(gain).connect(this.buses.fx);
      source.start();
      this.charging = { source, gain };
    }
  }

  /** Something that goes on, called every frame: how strong it is (0 stops
   *  it) and where. */
  loop(name: LoopName, strength: number, x?: number, y?: number) {
    const heard = this.hear(x, y);
    const level = Math.min(1, strength) * LOOPS[name] * heard.gain;
    const loop = this.setLoop(name, level < 0.002 ? 0 : level, 0.12);
    if (!loop || !this.ctx) return;
    loop.pan.pan.setTargetAtTime(heard.pan, this.ctx.currentTime, 0.1);
    // An engine revs as it pushes.
    if (name === "engine") loop.source.playbackRate.setTargetAtTime(0.85 + 0.35 * Math.min(1, strength), this.ctx.currentTime, 0.15);
  }

  private playMusic() {
    this.setLoop("calm", MUSIC_GAIN, MUSIC_FADE);
  }

  /** Bring a loop to `level`, starting it if it is needed and isn't running. */
  private setLoop(name: LoopName | "calm", level: number, ease: number): Loop | undefined {
    const { ctx } = this;
    const bus = this.buses[name === "calm" ? "music" : "fx"];
    let loop = this.loops.get(name);
    const clip = this.clips.get(name);
    if (!ctx || !bus || (!loop && (level === 0 || !clip))) return undefined;
    if (!loop) {
      const source = ctx.createBufferSource();
      source.buffer = clip!;
      source.loop = true;
      source.loopStart = LOOP_MARGIN;
      source.loopEnd = clip!.duration - LOOP_MARGIN;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const pan = ctx.createStereoPanner();
      source.connect(gain).connect(pan).connect(bus);
      source.start(0, LOOP_MARGIN);
      loop = { gain, pan, source, level: 0 };
      this.loops.set(name, loop);
    }
    if (Math.abs(level - loop.level) > 0.001 || (level === 0 && loop.level !== 0)) {
      loop.level = level;
      loop.gain.gain.setTargetAtTime(level, ctx.currentTime, ease);
    }
    return loop;
  }
}

export const sfx = new Sfx();
