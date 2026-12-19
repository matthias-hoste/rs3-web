import { CYCLE_MS } from "../../../rs3-formats/src/units.ts";
import { loudness, panning, type Listener, type Place } from "./place.ts";
import type { SoundFiles } from "./soundFiles.ts";

/** Client cycles, in which the game counts delays. */
export const CYCLE_SECONDS = CYCLE_MS / 1000;
export const NORMAL_RATE = 256;
export const ENDLESS = -1;
const MAX_VOLUME = 255;
/** As many as the game plays at once; the surroundings may take half. */
const MOST_AT_ONCE = 64, MOST_AMBIENT = 32;
const FADE_OUT_SECONDS = 0.1;
/** Volume and direction follow the player this smoothly, without clicks. */
const FOLLOW_SECONDS = 0.03;

export type SoundKind = "effects" | "ambient";
export interface Sound {
  id: number;
  /** 0 to 255, which is also the default */
  volume?: number;
  /** how often it plays; ENDLESS until it is stopped */
  loops?: number;
  /** in cycles of 20 ms */
  delay?: number;
  /** speed and pitch, 256 is normal */
  rate?: number;
  /** where it comes from, the loudest of these counting; the points may move meanwhile. Without any it is heard everywhere. */
  at?: Place[];
  kind?: SoundKind;
  /** it waits until its group is started, and ends when that is stopped */
  group?: number;
}
export interface Playing { readonly ended: boolean; stop(): void }

/** Plays sounds that last a moment, or as long as whoever started them wants. */
export class Effects {
  private readonly context: AudioContext;
  private readonly files: SoundFiles;
  private readonly outputs: Record<SoundKind, AudioNode>;
  private readonly playing = new Set<PlayingSound>();
  private waiting: Sound[] = [];
  private listener: Listener = { x: 0, y: 0, plane: 0, heading: 0 };

  constructor(context: AudioContext, files: SoundFiles, outputs: Record<SoundKind, AudioNode>) {
    this.context = context;
    this.files = files;
    this.outputs = outputs;
  }

  get count() { return this.playing.size; }

  /** Nothing plays if it is out of reach now, if there are too many already, or while the browser allows no sound yet. */
  play(sound: Sound): Playing | undefined {
    if (sound.group !== undefined) { if (this.waiting.length < MOST_AT_ONCE) this.waiting.push(sound); return undefined; }
    return this.begin(sound);
  }
  startGroup(group: number) {
    const due = this.waiting.filter((s) => s.group === group);
    this.waiting = this.waiting.filter((s) => s.group !== group);
    for (const sound of due) this.begin(sound);
  }
  stopGroup(group: number) {
    this.waiting = this.waiting.filter((s) => s.group !== group);
    for (const p of this.playing) if (p.sound.group === group) p.stop();
  }

  private begin(sound: Sound): Playing | undefined {
    const kind = sound.kind ?? "effects";
    if (this.context.state !== "running" || this.playing.size >= MOST_AT_ONCE) return undefined;
    if (kind === "ambient" && [...this.playing].filter((p) => p.sound.kind === "ambient").length >= MOST_AMBIENT) return undefined;
    if (sound.at && !loudest(this.listener, sound.at)) return undefined;
    const playing = new PlayingSound(this.context, sound, this.outputs[kind], () => this.playing.delete(playing));
    this.playing.add(playing);
    playing.follow(this.listener);
    this.files.effect(sound.id).then((buffer) => playing.start(buffer));
    return playing;
  }

  update(listener: Listener) {
    this.listener = { ...listener };
    for (const sound of this.playing) sound.follow(listener);
  }
}

function loudest(listener: Listener, places: Place[]): { place: Place; loudness: number } | undefined {
  let best: { place: Place; loudness: number } | undefined;
  for (const place of places) { const heard = loudness(listener, place); if (heard > (best?.loudness ?? 0)) best = { place, loudness: heard }; }
  return best;
}

class PlayingSound implements Playing {
  ended = false;
  readonly sound: Sound;
  private readonly context: AudioContext;
  private readonly gain: GainNode;
  private readonly panner: StereoPannerNode | undefined;
  private readonly onEnd: () => void;
  private readonly due: number;
  private source: AudioBufferSourceNode | undefined;
  private level = 1;
  private stopping = false;
  /** what `follow` last asked of the gain and the panning: the same again is left alone */
  private lastGain = NaN;
  private lastPan = NaN;

  constructor(context: AudioContext, sound: Sound, output: AudioNode, onEnd: () => void) {
    this.context = context;
    this.sound = sound;
    this.onEnd = onEnd;
    this.due = context.currentTime + (sound.delay ?? 0) * CYCLE_SECONDS;
    this.gain = new GainNode(context, { gain: this.volume });
    if (sound.at) this.panner = new StereoPannerNode(context);
    (this.panner ? this.gain.connect(this.panner) : this.gain).connect(output);
  }

  private get volume() { return (this.sound.volume ?? MAX_VOLUME) / MAX_VOLUME; }

  start(buffer: AudioBuffer | null) {
    if (this.ended) return;
    if (!buffer) { this.end(); return; }
    const { loops = 1, rate = NORMAL_RATE } = this.sound, playbackRate = (rate > 0 ? rate : NORMAL_RATE) / NORMAL_RATE;
    if (this.panner && buffer.numberOfChannels === 1) this.level = Math.SQRT2; // the panner takes this much off one channel in the middle
    this.gain.gain.value *= this.level;
    this.lastGain = NaN;
    const source = this.source = new AudioBufferSourceNode(this.context, { buffer, playbackRate, loop: loops === ENDLESS || loops > 1 });
    source.connect(this.gain);
    source.onended = () => this.end();
    const at = Math.max(this.context.currentTime, this.due);
    source.start(at);
    if (loops > 1) source.stop(at + (loops * buffer.duration) / playbackRate);
  }

  follow(listener: Listener) {
    if (!this.sound.at || !this.panner || this.stopping) return;
    const heard = loudest(listener, this.sound.at), gain = this.volume * this.level * (heard?.loudness ?? 0);
    if (!(Math.abs(gain - this.lastGain) < 1e-4)) { this.glide(this.gain.gain, gain); this.lastGain = gain; }
    const pan = heard ? panning(listener, heard.place.point) : NaN;
    if (heard && !(Math.abs(pan - this.lastPan) < 1e-4)) { this.glide(this.panner.pan, pan); this.lastPan = pan; }
  }

  stop() {
    if (this.ended || this.stopping) return;
    if (!this.source) { this.end(); return; }
    this.stopping = true;
    this.gain.gain.setTargetAtTime(0, this.context.currentTime, FADE_OUT_SECONDS / 4);
    this.source.stop(this.context.currentTime + FADE_OUT_SECONDS);
  }

  private glide(param: AudioParam, value: number) {
    if (this.source) {
      const now = this.context.currentTime;
      param.cancelScheduledValues(now); // the glides before do not pile up
      param.setTargetAtTime(value, now, FOLLOW_SECONDS);
    }
    else param.value = value;
  }

  private end() {
    this.ended = true;
    this.gain.disconnect();
    this.panner?.disconnect();
    this.onEnd();
  }
}
