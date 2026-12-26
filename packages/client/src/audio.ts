import { RECIPES } from "./synth.js";

/**
 * All the game's sound: short clips (`sounds/<name>.mp3`), loops for things
 * that go on (`<name>.mp3`, see LOOPS), and music that follows the action.
 *
 * World sounds are panned, fade with distance from the camera and lose their
 * highs on the way. Each name is rate-limited and varies a little in pitch,
 * so a 200-drone fight is neither noise nor a machine repeating itself.
 *
 * The AudioContext can only start after a user gesture, so `unlock()` is
 * called from the join button; before that every call is a no-op.
 */

export type SfxName =
  | "laser"
  | "gun"
  | "cannon"
  | "hit"
  | "shield"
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
  | "claim";

export type LoopName = "engine" | "mine" | "repair";
export type Mood = "calm" | "fight";

interface PlayOpts {
  /** World position; omit for UI sounds (centered, no falloff). */
  x?: number;
  y?: number;
  /** Extra gain multiplier (0..1+). */
  volume?: number;
}

/** Beyond this distance from the camera, world sounds are silent. */
const HEARING_RANGE = 1300;
const MUTE_KEY = "openspace.muted";
const MUSIC_KEY = "openspace.music-off";
const VOLUME = 0.8;
/** Sounds at once; past it, new ones are dropped. */
const MAX_VOICES = 40;

/** Min ms between plays, gain, and how far the pitch strays each time. */
const RULES: Record<SfxName, { gap: number; gain: number; stray?: number }> = {
  laser: { gap: 45, gain: 0.24, stray: 0.07 },
  gun: { gap: 40, gain: 0.17, stray: 0.09 },
  cannon: { gap: 80, gain: 0.42, stray: 0.05 },
  hit: { gap: 35, gain: 0.2, stray: 0.12 },
  shield: { gap: 70, gain: 0.24, stray: 0.08 },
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
};
const LOOPS: Record<LoopName, number> = { engine: 0.1, mine: 0.1, repair: 0.07 };
const MUSIC: Record<Mood, number> = { calm: 0.24, fight: 0.26 };
/** Seconds the music takes to change over, by where it is going. */
const MOOD_FADE: Record<Mood, number> = { calm: 3, fight: 0.7 };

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

function stored(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false; // Storage blocked: default to sound on.
  }
}

function store(key: string, on: boolean) {
  try {
    localStorage.setItem(key, on ? "1" : "0");
  } catch {
    // Ignore: it just won't persist.
  }
}

class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private readonly clips = new Map<string, AudioBuffer>();
  private readonly lastAt = new Map<SfxName, number>();
  private readonly loops = new Map<LoopName | Mood, Loop>();
  private charging: { source: AudioBufferSourceNode; gain: GainNode } | null = null;
  private voices = 0;
  private mood: Mood = "calm";
  private listenerX = 0;
  private listenerY = 0;
  private halfWidth = 800;
  muted = stored(MUTE_KEY);
  musicOff = stored(MUSIC_KEY);

  /** Create/resume the context. Must run inside a user gesture. */
  unlock() {
    if (!this.ctx) {
      const ctx = new AudioContext();
      this.ctx = ctx;
      this.master = ctx.createGain();
      this.master.gain.value = this.muted ? 0 : VOLUME;
      // Gentle limiter so a pile-up of explosions can't clip.
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 6;
      this.master.connect(comp).connect(ctx.destination);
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
    await fetchClip("fight");
    this.playMusic();
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : VOLUME, this.ctx.currentTime, 0.02);
    store(MUTE_KEY, this.muted);
    return this.muted;
  }

  toggleMusic(): boolean {
    this.musicOff = !this.musicOff;
    store(MUSIC_KEY, this.musicOff);
    this.playMusic();
    return this.musicOff;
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
    if (!ctx || !this.master || this.muted || ctx.state !== "running" || this.voices >= MAX_VOICES) return;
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
    pan.connect(this.master);
    this.voices++;
    const done = () => {
      this.voices--;
      pan.disconnect();
    };
    if (clip) {
      const source = ctx.createBufferSource();
      source.buffer = clip;
      source.playbackRate.value = 1 + (Math.random() * 2 - 1) * (rule.stray ?? 0);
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
    } else if (!this.charging && ctx && this.master) {
      const source = ctx.createBufferSource();
      source.buffer = clip;
      const gain = ctx.createGain();
      gain.gain.value = RULES.charge.gain;
      source.connect(gain).connect(this.master);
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

  setMood(mood: Mood) {
    if (mood === this.mood) return;
    this.mood = mood;
    this.playMusic();
  }

  private playMusic() {
    for (const mood of Object.keys(MUSIC) as Mood[]) {
      const on = !this.musicOff && (mood === this.mood || (mood === "calm" && !this.clips.has("fight")));
      this.setLoop(mood, on ? MUSIC[mood] : 0, MOOD_FADE[this.mood] / 3);
    }
  }

  /** Bring a loop to `level`, starting it if it is needed and isn't running. */
  private setLoop(name: LoopName | Mood, level: number, ease: number): Loop | undefined {
    const { ctx } = this;
    let loop = this.loops.get(name);
    const clip = this.clips.get(name);
    if (!ctx || !this.master || (!loop && (level === 0 || !clip))) return undefined;
    if (!loop) {
      const source = ctx.createBufferSource();
      source.buffer = clip!;
      source.loop = true;
      source.loopStart = LOOP_MARGIN;
      source.loopEnd = clip!.duration - LOOP_MARGIN;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const pan = ctx.createStereoPanner();
      source.connect(gain).connect(pan).connect(this.master);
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
