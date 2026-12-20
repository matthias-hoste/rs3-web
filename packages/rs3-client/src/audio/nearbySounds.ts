import { Index } from "../../../rs3-formats/src/archive.ts";
import type { CacheClient } from "../../../rs3-formats/src/client.ts";
import { decodeLocType, type LocType } from "../../../rs3-formats/src/locType.ts";
import { locSounds, type LocSounds, type SoundCue } from "../../../rs3-formats/src/sound.ts";
import type { PlacedSound } from "../../../rs3-render/src/locScene.ts";
import type { Rs3ThreeWorldRenderer } from "../../../rs3-render/src/world/Rs3ThreeWorldRenderer.ts";
import { CYCLE_SECONDS, ENDLESS, type Effects, type Playing } from "./effects.ts";
import { loudness, type Listener, type Place } from "./place.ts";
import { pick, pickBetween } from "./random.ts";

/** One sound of one loc; with a pause it plays now and then instead of always. */
interface Emitter { place: Place; cue: SoundCue; pause?: { min: number; max: number }; dueAt: number; playing?: Playing }

/** How soon a sound that could not play is tried again. */
const RETRY_SECONDS = 1;
const FIELDS = 6; // of a placed loc: id, x and y in the square, plane, type, rotation

/** What the locs around the player sound like: water, fires, birds. */
export class NearbySounds {
  private readonly world: Rs3ThreeWorldRenderer;
  private readonly cache: CacheClient;
  private readonly effects: Effects;
  private readonly types = new Map<number, Promise<LocType | undefined>>();
  private emitters = new Map<string, Emitter>();
  private tables: Int32Array[] = [];
  /** what `placedSounds` gave last */
  private lists: (readonly PlacedSound[])[] = [];

  constructor(world: Rs3ThreeWorldRenderer, cache: CacheClient, effects: Effects) {
    this.world = world;
    this.cache = cache;
    this.effects = effects;
  }

  update(listener: Listener) {
    if (this.world.placedSounds) { // the world worker found them already
      const lists = this.world.placedSounds();
      if (lists.length !== this.lists.length || lists.some((list, i) => list !== this.lists[i])) {
        this.lists = lists;
        const found = new Map<string, Emitter>();
        for (const list of lists) for (const { id, x, y, plane, middle, sounds } of list) this.add(found, `${id},${x},${y},${plane}`, { ...middle, plane }, sounds);
        this.replace(found);
      }
    } else this.look();
    const now = performance.now() / 1000;
    for (const emitter of this.emitters.values()) this.sound(emitter, listener, now);
  }

  private look() {
    const placed = this.world.placedLocs();
    if (placed.length !== this.tables.length || placed.some(({ table }, i) => table !== this.tables[i])) {
      const tables = this.tables = placed.map(({ table }) => table);
      this.find(placed).then((found) => { if (this.tables === tables) this.replace(found); });
    }
  }

  private sound(emitter: Emitter, listener: Listener, now: number) {
    const { place, cue, pause, playing } = emitter;
    if (!loudness(listener, place)) {
      if (!pause) playing?.stop(); // the others end by themselves
      return;
    }
    if (playing && !playing.ended) { if (pause) emitter.dueAt = now + pickBetween(pause.min, pause.max) * CYCLE_SECONDS; return; }
    if (now < emitter.dueAt) return;
    emitter.dueAt = now + RETRY_SECONDS;
    emitter.playing = this.effects.play({
      id: pick(cue.sounds), volume: cue.volume, rate: pickBetween(...cue.rate), loops: pause ? cue.loops : ENDLESS, at: [place], kind: "ambient",
    });
  }

  private replace(found: Map<string, Emitter>) {
    for (const [key, emitter] of this.emitters) {
      if (found.has(key)) found.set(key, emitter); // it plays on
      else emitter.playing?.stop();
    }
    this.emitters = found;
  }

  private async find(placed: ReturnType<Rs3ThreeWorldRenderer["placedLocs"]>) {
    const found = new Map<string, Emitter>();
    for (const { sx, sy, table } of placed) {
      for (let i = 0; i < table.length; i += FIELDS) {
        const [id, localX, localY, plane, , rotation] = table.subarray(i, i + FIELDS);
        const type = await this.type(id), sounds = type && locSounds(type);
        if (!sounds) continue;
        const turned = rotation % 2 === 1, { width = 1, length = 1 } = type;
        const x = sx * 64 + localX, y = sy * 64 + localY;
        this.add(found, `${id},${x},${y},${plane}`, { x: x + (turned ? length : width) / 2, y: y + (turned ? width : length) / 2, plane }, sounds);
      }
    }
    return found;
  }

  private add(found: Map<string, Emitter>, key: string, point: Place["point"], { endless, random, fullRange }: LocSounds) {
    if (endless) found.set(key, { place: { point, range: endless.range, fullRange }, cue: endless, dueAt: 0 });
    if (random) {
      const pause = { min: random.minDelay, max: random.maxDelay };
      found.set(`${key},random`, { place: { point, range: random.range, fullRange }, cue: random, pause, dueAt: performance.now() / 1000 + pickBetween(pause.min, pause.max) * CYCLE_SECONDS });
    }
  }

  private type(id: number) {
    let type = this.types.get(id);
    if (!type) {
      type = this.cache.fileById(Index.Locs, id).then((data) => data && decodeLocType(data, this.cache.build)).catch((e) => { console.warn(`loc ${id}: ${e.message}`); return undefined; });
      this.types.set(id, type);
    }
    return type;
  }
}
