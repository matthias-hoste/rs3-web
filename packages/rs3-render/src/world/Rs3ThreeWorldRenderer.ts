import * as THREE from "three";
import { createTerrainMaterial, terrainGeometry } from "../terrainMaterial.ts";
import { WaterView } from "../waterView.ts";
import { createModelMaterial, type Variant } from "../modelMaterial.ts";
import { compileAhead, type ToCompile } from "../compileAhead.ts";
import { decodeWaterType } from "../mapWater.ts";
import { createActorMaterials } from "../actorMesh.ts";
import { packedMesh, release } from "../batchMesh.ts";
import { BlendOrder } from "../blendOrder.ts";
import { ALPHA_CLASSES, AlphaClass } from "../modelBatch.ts";
import { GpuMaterials } from "../gpuMaterials.ts";
import { PoseTexture } from "../poses.ts";
import { createLocPickMaterial, createTerrainPickMaterial } from "../pickMaterial.ts";
import { TILE_UNITS } from "../../../rs3-formats/src/units.ts";
import { cameraStand, type CameraState, type TileHit, type SquareLoadStats } from "../WorldRenderer.ts";
import type { FromWorker, ToWorker, EntityInfo, PlacedLocs } from "./protocol.ts";
import { ActorLayer, type ActorState } from "./actorLayer.ts";
import type { RegionCollision } from "../../../rs3-collision/src/regionCollision.ts";
import { ParticleLayer } from "./particleLayer.ts";
import { NO_VARS, shownId, type GameVars } from "../../../rs3-formats/src/morph.ts";
import type { LocChange, MovingLoc, PlacedSound, ShownLocs } from "../locScene.ts";
import { createEnvUniforms, envState, type EnvUniforms, EnvChange, applyEnv, type EnvState } from "../lighting.ts";
import { locHomes } from "../locHome.ts";
import { PointLights, type PlacedLight } from "../pointLights.ts";
import { PostProcess } from "../postProcess.ts";
import { Uploads } from "../uploads.ts";
import { createCasterMaterial } from "../sunShadow.ts";
import { RoofMask } from "../roofMask.ts";
import { LightProbe, type ProbeLook } from "../lightProbe.ts";
import { createSkyMaterial } from "../skyMaterial.ts";
import { Arrival } from "./arrival.ts";
import { keeping } from "./keeping.ts";
import { Picker, type PixelPick } from "./picker.ts";
import { floorOnRay, tilesWithGround, trianglesByTile, type TriangleTiles } from "./floorRay.ts";
import { Shadows } from "./shadows.ts";
import { Skies } from "./sky.ts";
import { locPickMaterials, mapWall } from "../locScene.ts";
import { cameraOver, pictureOfScene } from "./squarePicture.ts";

/**
 * Draws the world (ADR-0004) with three.js on its own canvas, from what the world worker makes of the cache. The client
 * (packages/rs3-client) sets the camera and the actors, and asks what is under the mouse. It knows nothing of the server.
 *
 * World axes: 1 unit = 1 tile, x = east, y = up, z = -north.
 */
export type { ActorState } from "./actorLayer.ts";
export interface Rs3WorldOptions { cacheBase: string; workerUrl: string | URL; radius?: number; maxVisualLevel?: number; /** the most device pixels drawn per CSS pixel (default 1.5) */ maxPixelRatio?: number }

/** Locs as drawn: `slot` is their number in picked pixels. */
/** The tiles of a layer where items lie on something, and how high. Found once, since a layer is replaced and never changed. */
const tops = new WeakMap<Int32Array, Map<string, number>>();
function topsOf({ table, info }: Pick<LocLayer, "table" | "info">) {
  const known = tops.get(table), found = known ?? new Map<string, number>();
  if (!known) for (let i = 0; i < table.length; i += 6) {
    const loc = info[table[i]], turned = table[i + 5] & 1;
    if (!loc?.top) continue;
    const { top, size: [east, north] } = loc;
    for (let dx = 0; dx < (turned ? north : east); dx++) for (let dy = 0; dy < (turned ? east : north); dy++) found.set(`${table[i + 1] + dx},${table[i + 2] + dy},${table[i + 3]}`, top);
  }
  tops.set(table, found);
  return found;
}
interface LocLayer { slot: number; meshes: THREE.Mesh[]; moving: MovingLoc[]; table: Int32Array; /** the level each is seen on */ levels: Uint8Array; info: Record<number, EntityInfo> }
/** What has ground in a square, from its meshes by the level they are seen on; each is looked through once, when something asks. */
function groundOfFloors(floors: readonly (THREE.Mesh | null)[], bridges: Uint8Array): HasGround {
  const known = new Map<number, Uint8Array>();
  return (x, y, plane) => {
    if (!plane || x > 63 || y > 63) return true;
    const tile = x * 64 + y, level = plane - bridges[tile], shape = floors.find((mesh) => mesh?.userData.level === level)?.geometry;
    if (!known.has(level)) known.set(level, tilesWithGround(shape?.attributes.position.array ?? [], shape?.index?.array ?? []));
    return known.get(level)![tile] === 1;
  };
}
/** Whether a tile of a square has ground of its own to draw on a floor; always so on the lowest, below which there is nothing. */
type HasGround = (x: number, y: number, plane: number) => boolean;
interface Square { key: string; sx: number; sy: number; far: boolean; /** what it replaces, shown until this one is on the card */ before?: Square; locs: LocLayer; usable: LocLayer; group: THREE.Group; lights: PlacedLight[]; terrain: THREE.Mesh | null; upper: THREE.Mesh[]; heights: Float32Array | null; bridges: Uint8Array; /** the tiles with ground to draw, once somebody asked */ ground?: Uint8Array; /** the same for a tile of any floor */ hasGround: HasGround; stats?: SquareLoadStats; /** what its changing locs were last asked to show */ morphsAsked?: string }

const NO_SOUNDS: readonly PlacedSound[] = [];

/** What is under a screen pixel. Loc coordinates are world tiles. */
/** How far down the side of a bridge goes at least, in tiles. Its stones can be placed beside the bridge, so they do not tell. */
const BRIDGE_EDGE = 1.2;
export type PickResult =
  | { kind: "loc"; id: number; x: number; y: number; plane: number; type: number; rotation: number }
  | { kind: "terrain" }
  | null;

/** How much the camera sees from top to bottom, in degrees. */
export const FOV = 45;
/** Of a frame, for putting what is blended in order. */
const SORT_MS = 3;
/** As many as a busy city takes. */
const POSE_ROWS = 2048;
/** So far over the highest thing of a square the light around it is looked at, in tiles; and the light everything has in that picture. */
const ABOVE_SQUARE = 5000 / TILE_UNITS;
const EVEN_LIGHT = [1, 1, 1, 0, 0, 0, 0].map((w) => new THREE.Vector4(0, 0, 0, w));
/** How wide the minimap's lines for walls are, in tiles. */
const MAP_WALL = 3 / 8;

export class Rs3ThreeWorldRenderer {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(FOV, 1, 460 / TILE_UNITS, 400);
  /** squares and actors */
  private readonly root = new THREE.Group();
  private renderer!: THREE.WebGLRenderer;
  private worker: Worker;
  private ready: Promise<void>;
  private materials = new GpuMaterials();
  /** world lighting shared by all world materials (lighting.ts, docs/formats/lighting.md §5) */
  private lights = new PointLights();
  readonly env = createEnvUniforms(this.lights);
  private envs = new Map<string, EnvState>();
  private readonly envChange = new EnvChange();
  private get envNow() { return this.envChange.now; }
  private roofs = new RoofMask();
  private water = new WaterView(this.materials, this.env);
  /** materials by floor */
  private floors = [0, 1, 2, 3].map((level) => {
    const floor = this.roofs.of(level), models = ALPHA_CLASSES.map((alpha) => createModelMaterial(this.materials, alpha, this.env, floor, this.water.scene));
    const terrain = createTerrainMaterial(this.materials, this.env, floor);
    terrain.userData.caster = this.castShadow(models);
    return { of: floor, terrain, models, terrainPick: createTerrainPickMaterial(floor) };
  });
  private poses = new PoseTexture(POSE_ROWS);
  private actorMaterials = createActorMaterials(this.materials, this.env, this.poses, this.water.scene);
  /** Gives models what they are drawn with into the shadow maps, and returns that for solid things; see-through models and water cast no shadow. */
  private castShadow(models: THREE.Material[], variant?: Variant) {
    models[AlphaClass.Cutout].userData.caster = createCasterMaterial(this.materials, true, variant);
    return (models[AlphaClass.Opaque].userData.caster = createCasterMaterial(this.materials, false, variant));
  }
  private squares = new Map<string, Square>();
  private uploads = new Uploads();
  private pending = new Map<string, { resolve: (s: SquareLoadStats | null) => void; reject: (e: Error) => void; t0: number }>();
  private readonly particles = new ParticleLayer(this.camera, this.materials, this.env);
  readonly actors = new ActorLayer({
    particles: this.particles,
    root: this.root, camera: this.camera, materials: this.actorMaterials, poses: this.poses, groundHeight: (x, y, plane) => this.groundHeight(x, y, plane), bridgeAt: (x, y) => this.bridgeAt(Math.floor(x), Math.floor(y)),
    ask: (message) => { this.ready.then(() => this.post(message)); }, onError: (message) => this.onError(message),
  });
  private slots = new Map<number, { sx: number; sy: number; table: Int32Array; sounds: readonly PlacedSound[] }>();
  private readonly picker = new Picker();
  private raycaster = new THREE.Raycaster();
  private cam: CameraState = { focusX: 3222, focusY: 3218, plane: 0, yaw: 0, pitch: 256, zoom: 18 };
  readonly radius: number;
  readonly maxVisualLevel: number;
  readonly maxPixelRatio: number;
  /** counts changes to what casts shadows far around: squares shown or dropped, locs changed */
  private sceneVersion = 0;
  /** counts changes of the camera, for whoever keeps what is under the mouse */
  viewVersion = 0;
  readonly log: SquareLoadStats[] = [];
  /** bytes the worker has read of the cache, for telling someone who waits */
  fetched = 0;
  private failedAt = new Map<string, number>();
  /** squares that the map does not have */
  private readonly absent = new Set<string>();
  private readonly arrival = new Arrival();
  /** runtime loc changes per square (ordered), applied whenever the square is built */
  private locChanges = new Map<string, LocChange[]>();
  /** counts the changes of a square, to tell whether what the worker built is still current */
  private locRevision = new Map<string, number>();

  /**
   * Apply runtime loc changes from the server (world tiles), e.g. a door opening: the usable locs
   * of every affected square are rebuilt with all its changes; the old meshes stay until the new ones arrive.
   */
  changeLocs(changes: ({ op: "del"; id?: number; x: number; y: number; plane: number; type: number } | { op: "add"; id: number; x: number; y: number; plane: number; type: number; rotation: number })[], replace = false) {
    const touched = new Set<string>();
    if (replace) { for (const key of this.locChanges.keys()) touched.add(key); this.locChanges.clear(); } // a full state replaces all changes
    for (const c of changes) {
      const sx = Math.floor(c.x / 64), sy = Math.floor(c.y / 64), key = `${sx},${sy}`;
      const local = { x: c.x - sx * 64, z: c.y - sy * 64, plane: c.plane, type: c.type };
      const next: LocChange = c.op === "del" ? { op: "del", id: c.id, ...local } : { op: "add", id: c.id, rotation: c.rotation, ...local };
      const same = (o: LocChange) => (next.id ?? o.id) === o.id && o.x === local.x && o.z === local.z && o.plane === local.plane && o.type === local.type;
      // what was done to the same loc before no longer matters, except that adding one does not undo a removal
      const list = (this.locChanges.get(key) ?? []).filter((o) => !same(o) || (c.op === "add" && o.op === "del"));
      this.locChanges.set(key, [...list, next]);
      touched.add(key);
    }
    for (const key of touched) {
      this.locRevision.set(key, (this.locRevision.get(key) ?? 0) + 1);
      const sq = this.squares.get(key);
      if (sq) this.rebuildUsable(sq); // a square that is still loading catches up when it arrives
    }
  }

  /** The player's variables, which pick what some locs look like; `varsChanged` is for after each change. */
  vars: GameVars = NO_VARS;
  private readonly shownLocs: ShownLocs = {};
  varsChanged() { for (const sq of this.squares.values()) this.showMorphs(sq); }
  /** Has the usable locs of a square built again when one of them shows something else now. */
  private showMorphs(sq: Square) {
    const morphs = Object.entries(sq.usable.info).flatMap(([id, { morph }]) => (morph ? [{ id: Number(id), built: morph.shown, now: shownId(morph, this.vars) }] : []));
    const now = morphs.map((m) => m.now).join();
    if (now === sq.morphsAsked || morphs.every((m) => m.built === m.now)) return;
    sq.morphsAsked = now;
    for (const { id, now } of morphs) this.shownLocs[id] = now;
    this.locRevision.set(sq.key, (this.locRevision.get(sq.key) ?? 0) + 1);
    this.rebuildUsable(sq);
  }

  private rebuildUsable({ key, sx, sy, far }: Square) {
    this.post({ type: "usable", sx, sy, far, level: this.maxVisualLevel, changes: this.locChanges.get(key), shown: this.shownLocs, revision: this.locRevision.get(key) ?? 0 });
  }

  private onUsable(m: Extract<FromWorker, { type: "usable" }>) {
    const key = `${m.sx},${m.sy}`, sq = this.squares.get(key);
    if (!sq && !this.pending.has(key)) this.post({ type: "release", user: key }); // unloaded meanwhile
    if (!sq || m.revision !== (this.locRevision.get(sq.key) ?? 0)) return; // a newer build is on its way
    this.dropLocs(sq.usable);
    for (const mesh of sq.usable.meshes) sq.group.remove(mesh);
    sq.usable = this.layLocs(m.locs, m.sx, m.sy, sq.hasGround);
    for (const mesh of sq.usable.meshes) sq.group.add(mesh);
    sq.morphsAsked = undefined;
    this.sceneVersion++;
    this.onLocsChanged(sq.sx, sq.sy);
    this.showMorphs(sq);
  }

  private layLocs(locs: PlacedLocs, sx: number, sy: number, hasGround?: HasGround): LocLayer {
    let slot = 1;
    while (this.slots.has(slot) && slot < 255) slot++;
    this.slots.set(slot, { sx, sy, table: locs.table, sounds: locs.sounds ?? NO_SOUNDS });
    const meshes = locs.batches.map((b) => {
      const { level } = b, floor = this.floors[level], materials = locPickMaterials(b.materials, locs.table, locs.info, hasGround), mesh = packedMesh({ ...b, materials }, floor.models[b.alpha]);
      mesh.userData.pickMaterial = createLocPickMaterial(this.materials, b.alpha, slot, floor.of);
      if (!materials.some((id, i) => i & 1 && id > 0)) mesh.userData.picksNothing = true; // all of it is seen through by the picker (grass and the like)
      mesh.geometry.setAttribute("aHome", locHomes(b, locs.table, sx, sy).onUpload(release));
      if (b.alpha === AlphaClass.Blend) { mesh.renderOrder = 2; mesh.userData.order = new BlendOrder(mesh); }
      mesh.userData.level = level; mesh.userData.offMap = b.offMap;
      return mesh;
    });
    return { slot, meshes, moving: locs.moving, table: locs.table, levels: locs.levels, info: locs.info };
  }

  private dropLocs(layer: LocLayer) {
    for (const mesh of layer.meshes) { mesh.geometry.dispose(); (mesh.userData.pickMaterial as THREE.Material).dispose(); }
    this.slots.delete(layer.slot);
  }
  private iconsPending = new Map<string, (m: Extract<FromWorker, { type: "mapIcons" }>) => void>();
  private worldMapPending = new Map<number, ((m: Extract<FromWorker, { type: "worldMapPlaces" }>) => void)[]>();

  /** What can have an icon on the minimap in a square. */
  async mapIcons(sx: number, sy: number) {
    await this.ready;
    return new Promise<Extract<FromWorker, { type: "mapIcons" }>>((resolve) => {
      this.iconsPending.set(`${sx},${sy}`, resolve);
      this.post({ type: "mapIcons", sx, sy });
    });
  }

  async worldMapPlaces(id: number) {
    await this.ready;
    return new Promise<Extract<FromWorker, { type: "worldMapPlaces" }>>((resolve) => {
      const already = this.worldMapPending.get(id);
      if (already) { already.push(resolve); return; }
      this.worldMapPending.set(id, [resolve]);
      this.post({ type: "worldMapPlaces", id });
    });
  }
  private collisionPending = new Map<number, (d: RegionCollision | null) => void>();
  /** The locs of a square look different from now on: pictures of it are out of date. */
  onLocsChanged: (sx: number, sy: number) => void = () => {};
  onError: (message: string) => void = (m) => console.error("[rs3-world]", m);

  constructor(opts: Rs3WorldOptions) {
    this.radius = opts.radius ?? 1;
    this.maxVisualLevel = opts.maxVisualLevel ?? 0;
    this.maxPixelRatio = opts.maxPixelRatio ?? 1.5;
    this.scene.background = new THREE.Color(0x87a8c8);
    this.castShadow(this.actorMaterials.models, this.poses.variant);
    this.scene.add(this.root, this.particles.mesh);
    this.scene.matrixWorldAutoUpdate = false; // a frame draws the scene several times: `render` does it once
    this.worker = new Worker(opts.workerUrl, { type: "module" });
    this.ready = new Promise((resolve, reject) => {
      this.worker.onmessage = (ev: MessageEvent<FromWorker>) => {
        const m = ev.data;
        if (m.type === "ready") { resolve(); return; }
        if (m.type === "fetched") { this.fetched = m.bytes; return; }
        if (m.type === "actorModel") { this.materials.add(m.materials, () => this.actors.onModel(m)); return; }
        if (m.type === "actorAnim") { this.actors.onAnim(m); return; }
        if (m.type === "skybox") { this.materials.add(m.materials, () => this.sky.receive(m)); if (m.error) this.onError(`skybox ${m.id}: ${m.error}`); return; }
        if (m.type === "mapIcons") { const k = `${m.sx},${m.sy}`; this.iconsPending.get(k)?.(m); this.iconsPending.delete(k); return; }
        if (m.type === "worldMapPlaces") {
          const pending = this.worldMapPending.get(m.id);
          this.worldMapPending.delete(m.id);
          pending?.forEach((resolve) => resolve(m));
          return;
        }
        if (m.type === "collision") {
          const k = (m.rx << 9) | m.ry, p = this.collisionPending.get(k);
          this.collisionPending.delete(k);
          if (m.error) this.onError(`collision ${m.rx},${m.ry}: ${m.error}`);
          p?.(m.data);
          return;
        }
        if (m.type === "error") {
          if (m.square) { // one square failed: reject it, which says so, and retry it later
            const key = `${m.square[0]},${m.square[1]}`;
            this.pending.get(key)?.reject(new Error(m.message));
            this.failedAt.set(key, performance.now());
            this.pending.delete(key);
            return;
          }
          this.onError(m.message);
          reject(new Error(m.message)); for (const p of this.pending.values()) p.reject(new Error(m.message)); this.pending.clear(); return;
        }
        if (m.type === "noSquare") { const key = `${m.sx},${m.sy}`; this.absent.add(key); this.pending.get(key)?.resolve(null); this.pending.delete(key); return; }
        if (m.type === "usable") { this.materials.add(m.materials, () => this.onUsable(m)); return; }
        if (m.type === "colourTable") { this.output.setTable(m.sprite, m.image); return; }
        if (m.type === "reflection") { this.onReflection(m); return; }
        this.materials.add(m.materials, () => this.onSquare(m));
      };
    });
    this.post({ type: "init", cacheBase: opts.cacheBase });
  }

  /**
   * Lighting follows the environment of the square under the camera focus (lighting.md §4.13); the background shows the
   * fog colour until a skybox is drawn.
   */
  private updateEnv(focusX: number, focusY: number) {
    this.envChange.look(focusX, focusY, this.envs.get(`${Math.floor(focusX / 64)},${Math.floor(focusY / 64)}`), performance.now());
    if (!this.envNow) return;
    applyEnv(this.env, this.envNow);
    const bg = new THREE.Color().setRGB(this.envNow.fog.x, this.envNow.fog.y, this.envNow.fog.z, THREE.LinearSRGBColorSpace);
    (this.scene.background as THREE.Color | null)?.copy?.(bg);
    this.sky.select(this.envNow.skybox);
    this.selectReflection(this.envNow.reflection, this.envNow.reflectionStrength);
    // nothing is drawn past where the fog hides all of it; the sky is drawn at the far plane whatever it is (skyMaterial.ts)
    const { fogAmount, fogEnd } = this.envNow, wantFar = fogAmount >= 0.999 ? Math.max(64, Math.min(400, fogEnd + 16)) : 400;
    if (Math.abs(this.camera.far - wantFar) > 2) { this.camera.far = wantFar; this.camera.updateProjectionMatrix(); }
  }

  private reflections = new Map<number, THREE.CompressedCubeTexture | null>();
  private selectReflection(material: number, strength: number) {
    if (material < 0) return;
    const known = this.reflections.get(material);
    if (known === undefined) { this.reflections.set(material, null); this.post({ type: "reflection", material }); }
    if (!known) return; // the one before stays until it is there
    this.env.uReflection.value = known;
    this.env.uReflectionParams.value.x = (known.image as unknown as { mipmaps: unknown[] }[])[0].mipmaps.length - 1;
    this.env.uReflectionParams.value.y = strength;
  }
  private onReflection({ material, image }: Extract<FromWorker, { type: "reflection" }>) {
    if (!image?.faces || image.format !== "BC1") { this.onError(`reflection ${material}: no cube map`); return; }
    const { width, height } = image, format = THREE.RGB_S3TC_DXT1_Format;
    const map = new THREE.CompressedCubeTexture(image.faces.map((mipmaps) => ({ mipmaps, width, height, format })) as never, format, THREE.UnsignedByteType);
    map.colorSpace = THREE.SRGBColorSpace;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.magFilter = THREE.LinearFilter;
    map.needsUpdate = true;
    this.reflections.set(material, map);
  }

  private readonly sky = new Skies(this.materials, this.env, (message) => { this.ready.then(() => this.post(message)); });
  private readonly shadows = new Shadows(this.env);
  private drawShadows() {
    const there = !!this.envNow && this.envNow.sunDir.y > 0.02 && this.envNow.shadowStrength > 0, { focusX, focusY, plane } = this.cam;
    this.env.uShadow.value.z = 0;
    if (!there) return;
    this.shadows.draw(this.renderer, this.scene, this.root, this.camera, this.groundHeight(focusX, focusY, plane), this.envNow!.sunDir, this.sceneVersion);
    this.env.uShadow.value.z = 1;
  }

  private probe = new LightProbe();
  /** the light found around each square, and whether all its surroundings were there then */
  private probes = new Map<string, { light: THREE.Vector4[]; whole: boolean }>();

  /** The sky's light where the player is (lighting.md §4.5): found when a square is first needed, again once its neighbours are there. */
  private updateProbe() {
    const square = this.squares.get(`${Math.floor(this.cam.focusX / 64)},${Math.floor(this.cam.focusY / 64)}`), { to } = this.envChange;
    if (!square?.group.visible || !to || !this.sky.isShown(to.skybox)) return;
    const whole = !this.pending.size && [...this.squares.values()].every((s) => s.group.visible), known = this.probes.get(square.key);
    if (!this.looking && (!known || (whole && !known.whole))) {
      const tops = square.group.children.map((o) => new THREE.Box3().setFromObject(o).max.y);
      this.looking = this.probe.look(new THREE.Vector3(square.sx * 64 + 32, Math.max(...tops) + ABOVE_SQUARE, -(square.sy * 64 + 32)), (light) => {
        if (light && this.squares.get(square.key) === square) this.probes.set(square.key, { light, whole });
        this.looking = null;
      });
    }
    // one way a frame, as each draws all that is there; all at once when there is no light yet
    if (this.looking) do this.lookAround(this.looking, to); while (!this.probes.size && !this.looking.done);
    if (known) this.probe.show(this.env.uSH, known.light);
  }
  private looking: ProbeLook | null = null;

  private lookAround(look: ProbeLook, env: EnvState) {
    if (look.done) return;
    this.aside((r, u) => {
      applyEnv(u, env);
      u.uSH.value = EVEN_LIGHT;
      this.water.visible = false;
      look.next(r, (camera) => {
        r.setClearColor(new THREE.Color().setRGB(env.fog.x, env.fog.y, env.fog.z, THREE.LinearSRGBColorSpace), 1); // only here, as three.js turns it into the colours of the current target
        r.clear();
        this.sky.drawForProbe(r, camera, env.probeSkyGain);
        r.render(this.scene, camera);
      });
    });
  }

  /** Draws something that is not the picture on the screen: without actors, particles, shadows and what water throws. What it changes of the light does not last. */
  private aside<T>(draw: (renderer: THREE.WebGLRenderer, env: EnvUniforms) => T): T {
    const { env, particles: { mesh }, water } = this, { visible } = mesh, shadow = env.uShadow.value.z, thrown = env.uWaterLightPlace.value.w, showActors = this.actors.hide();
    const changed: { value: unknown }[] = [env.uFogAmount, env.uScatterAmount, env.uExposure, env.uSH], before = changed.map(({ value }) => value);
    mesh.visible = false; env.uShadow.value.z = env.uWaterLightPlace.value.w = 0;
    try { return keeping(this.renderer, this.scene, () => draw(this.renderer, env)); } finally {
      if (this.envNow) applyEnv(env, this.envNow);
      changed.forEach((uniform, i) => { uniform.value = before[i]; });
      env.uShadow.value.z = shadow; env.uWaterLightPlace.value.w = thrown; mesh.visible = visible; water.visible = true;
      showActors();
    }
  }
  private post(m: ToWorker) { this.worker.postMessage(m); }

  attach(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // three.js warns by the units of fragment shaders alone; the one picture that only vertex shaders read (poses.ts) is on top of those
    this.renderer.capabilities.maxTextures = this.renderer.getContext().getParameter(WebGL2RenderingContext.MAX_COMBINED_TEXTURE_IMAGE_UNITS);
    this.materials.attach(this.renderer);
    void compileAhead(this.renderer, this.kinds());
  }
  /** One of each kind that is drawn with. */
  private kinds(): ToCompile[] {
    const floors = this.floors.slice(0, 2), terrains = floors.map((f) => f.terrain), models = [...floors.flatMap((f) => f.models), ...this.actorMaterials.models]; // the upper floors are alike
    const casters = (materials: THREE.Material[]) => materials.flatMap((m): THREE.Material[] => m.userData.caster ?? []);
    const picks = floors.flatMap(({ of, terrainPick }) => [terrainPick, ...[AlphaClass.Opaque, AlphaClass.Cutout].map((alpha) => createLocPickMaterial(this.materials, alpha, 0, of))]);
    return [
      { world: true, normal: true, color: 3, materials: terrains },
      { world: true, normal: true, color: 4, materials: [...models, createSkyMaterial(this.materials, this.env)] },
      { world: true, materials: [this.water.material(decodeWaterType(Uint8Array.of(0))), this.particles.mesh.material] },
      { materials: [this.water.material(decodeWaterType(Uint8Array.of(0)), true), this.water.light.material] },
      { normal: true, color: 3, materials: casters(terrains) },
      { normal: true, color: 4, materials: [...casters(models), this.actorMaterials.depth, ...picks, this.uploads.material, ...this.output.materials] },
    ];
  }
  resize(width: number, height: number, pixelRatio: number) {
    this.renderer.setPixelRatio(Math.min(pixelRatio, this.maxPixelRatio));
    this.viewVersion++;
    this.renderer.setSize(width, height, false);
    this.output.resize(this.renderer.domElement.width, this.renderer.domElement.height);
    this.water.resize(this.renderer.domElement.width, this.renderer.domElement.height);
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
  }

  setCamera(s: CameraState) {
    const was = this.cam;
    if (s.focusX !== was.focusX || s.focusY !== was.focusY || s.plane !== was.plane || s.yaw !== was.yaw || s.pitch !== was.pitch || s.zoom !== was.zoom || this.camera.fov !== FOV) this.viewVersion++;
    this.cam = s;
    this.setFov(FOV);
    const yaw = (s.yaw / 2048) * Math.PI * 2, pitch = (s.pitch / 2048) * Math.PI * 2, { behind, height } = cameraStand(s.pitch, s.zoom);
    this.camera.position.set(s.focusX - Math.sin(yaw) * behind, this.groundHeight(s.focusX, s.focusY, s.plane) + height, -s.focusY + Math.cos(yaw) * behind);
    this.camera.rotation.set(-pitch, -yaw, 0, "YXZ");
    this.camera.updateMatrixWorld(); // shadows and sky read it before the frame is drawn
    this.updateEnv(s.focusX, s.focusY);
    this.streamAround(s.focusX, s.focusY);
  }

  /** The tile below the camera. */
  get cameraTile() { const { x, z } = this.camera.position; return { x, y: -z }; }

  /** Camera at one point looking at another, for cutscenes: tiles, heights above the sea; `fov` in degrees. */
  setFreeCamera(from: { x: number; y: number; height: number }, at: { x: number; y: number; height: number }, plane: number, fov: number) {
    this.cam = { ...this.cam, focusX: at.x, focusY: at.y, plane };
    this.setFov(fov);
    this.camera.position.set(from.x, from.height, -from.y);
    this.camera.lookAt(at.x, at.height, -at.y);
    this.camera.updateMatrixWorld();
    this.viewVersion++;
    this.updateEnv(at.x, at.y);
    this.streamAround(at.x, at.y);
  }
  private setFov(degrees: number) {
    if (this.camera.fov === degrees) return;
    this.camera.fov = degrees;
    this.camera.updateProjectionMatrix();
  }

  /** Whether a square can be seen, or there is none to see. */
  private isThere(key: string) { const square = this.squares.get(key); return this.absent.has(key) || (!!square && (square.group.visible || !!square.before)); }

  /** Whether the world around a tile can be shown, see `Arrival`; puts more of what came in on the card while it cannot. */
  hasArrived(x: number, y: number) {
    const ask = () => this.arrival.ask(x, y, performance.now(), (key) => this.isThere(key), (key) => this.failedAt.has(key));
    if (ask()) return true;
    this.uploads.run(this.renderer);
    this.roofs.update(Infinity); // they open while one looks, not before
    return ask();
  }

  /** Keep squares within `radius` of the focus loaded; drop those further than radius + 1. */
  private streamAround(tx: number, ty: number) {
    const sx = Math.floor(tx / 64), sy = Math.floor(ty / 64);
    // Nearest first, few at a time: the worker is one thread, so squares requested together finish together. The
    // focus square alone gates login (ground heights), so it goes first and alone; afterwards two run at once.
    const want: [number, number][] = [], isFar = (x: number, y: number) => Math.max(Math.abs(x - sx), Math.abs(y - sy)) > 1;
    for (let y = sy - this.radius; y <= sy + this.radius; y++) for (let x = sx - this.radius; x <= sx + this.radius; x++) {
      const key = `${x},${y}`, there = this.squares.get(key);
      if (!this.absent.has(key) && (!there || (there.far && !isFar(x, y))) && !this.pending.has(key) && !(performance.now() - (this.failedAt.get(key) ?? -1e9) < 5000)) want.push([x, y]);
    }
    const away = ([x, y]: [number, number]) => Math.max(Math.abs(x * 64 + 32 - tx), Math.abs(y * 64 + 32 - ty));
    want.sort((a, b) => away(a) - away(b));
    const limit = this.squares.has(`${sx},${sy}`) ? 2 : 1;
    for (const [x, y] of want) {
      if (this.pending.size >= limit) break;
      this.loadSquare(x, y, isFar(x, y)).catch((e) => this.onError(String(e)));
    }
    for (const sq of this.squares.values()) {
      if (Math.abs(sq.sx - sx) > this.radius + 1 || Math.abs(sq.sy - sy) > this.radius + 1) this.unload(sq);
    }
  }

  /** `far`: without its small locs; it is loaded again when the player comes near. */
  private async loadSquare(x: number, y: number, far: boolean): Promise<SquareLoadStats | null> {
    const key = `${x},${y}`;
    // registered as pending before waiting for the worker, so per-frame streaming cannot request it twice
    const p = new Promise<SquareLoadStats | null>((resolve, reject) => this.pending.set(key, { resolve, reject, t0: performance.now() }));
    await this.ready;
    this.post({ type: "square", sx: x, sy: y, far, level: this.maxVisualLevel, changes: this.locChanges.get(key), shown: this.shownLocs, revision: this.locRevision.get(key) ?? 0 });
    return p;
  }

  private unload(sq: Square) {
    this.removeSquare(sq);
    this.post({ type: "release", user: sq.key });
  }

  private removeSquare(sq: Square) {
    if (sq.before) this.removeSquare(sq.before);
    sq.group.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose(); });
    this.root.remove(sq.group);
    this.uploads.drop(sq.group);
    this.dropLocs(sq.locs);
    this.dropLocs(sq.usable);
    if (this.squares.get(sq.key) === sq) { this.squares.delete(sq.key); this.probes.delete(sq.key); }
    this.sceneVersion++;
    this.relight();
  }

  /** The next frame finds out which lights there are. */
  private relight() { this.lit = false; }
  private lit = true;

  private onSquare(m: Extract<FromWorker, { type: "square" }>) {
    const key = `${m.sx},${m.sy}`;
    if (m.env) this.envs.set(key, envState(m.env, this.radius * 64 + 2));
    const old = this.squares.get(key);
    const p = this.pending.get(key);
    this.pending.delete(key);
    const u0 = performance.now();
    const group = new THREE.Group();
    group.userData.far = m.far;
    const ground = m.floors.map(({ level, terrain, water }) => {
      for (const { buffers, type } of water) {
        const mesh = this.water.add(buffers, type);
        mesh.userData.level = level;
        group.add(mesh);
      }
      if (!terrain.positions.length) return null;
      const mesh = new THREE.Mesh(terrainGeometry(terrain), this.floors[level].terrain); // positions kept on the CPU: used for picking
      mesh.userData.pickMaterial = this.floors[level].terrainPick;
      mesh.userData.level = level;
      mesh.userData.tiles = trianglesByTile(terrain.positions, terrain.indices) satisfies TriangleTiles; // for pickTile
      group.add(mesh);
      return mesh;
    });
    const terrain = ground[0], upper = ground.slice(1).filter((x) => x !== null);
    const locTris = [...m.locs.batches, ...m.usable.batches].reduce((n, b) => n + b.indices.length / 3, 0);
    const hasGround = groundOfFloors(ground, m.bridges);
    const locs = this.layLocs(m.locs, m.sx, m.sy, hasGround), usable = this.layLocs(m.usable, m.sx, m.sy, hasGround);
    for (const mesh of [...locs.meshes, ...usable.meshes]) group.add(mesh);
    this.root.add(group);
    const stats: SquareLoadStats = {
      square: [m.sx, m.sy], fetchMs: m.stats.fetchMs + m.stats.locsMs, decodeMs: m.stats.meshMs + m.stats.texturesMs + m.stats.batchMs,
      uploadMs: Math.round(performance.now() - u0), groups: m.stats.groups, bytes: m.stats.bytes, byIndex: m.stats.byIndex,
      triangles: m.floors[0].terrain.indices.length / 3 + locTris, drawCalls: group.children.length, notes: m.notes,
    };
    const sq: Square = { key, sx: m.sx, sy: m.sy, far: m.far, before: old, locs, usable, group, lights: m.lights, terrain, upper, heights: m.heights, bridges: m.bridges, hasGround, stats };
    this.squares.set(key, sq);
    this.uploads.add(group, () => { if (old) this.removeSquare(old); sq.before = undefined; this.sceneVersion++; this.onLocsChanged(sq.sx, sq.sy); });
    this.relight();
    this.log.push(stats);
    p?.resolve(stats);
    if (m.revision !== (this.locRevision.get(key) ?? 0)) this.rebuildUsable(sq); // something changed while it was being built
    this.showMorphs(sq);
  }

  /** Nothing above floor `plane` is drawn on these tiles: the roofs that are in the way (docs/formats/locs.md §8). */
  openRoofs(tiles: { x: number; y: number }[], plane: number) {
    if (tiles === this.opened.tiles && plane === this.opened.plane) return;
    this.opened = { tiles, plane };
    this.roofs.set(tiles, plane);
  }
  private opened = { tiles: [] as { x: number; y: number }[], plane: 0 };

  private showLevels(highest: number, map = false) {
    for (const { group } of this.squares.values()) for (const o of group.children) o.visible = o.userData.level <= highest && !(map && o.userData.offMap);
  }

  /** Collision input of a 64x64 region (TSPS region x/y), for client-side route prediction; null if RS3 has none. */
  async regionCollision(rx: number, ry: number): Promise<RegionCollision | null> {
    await this.ready;
    const k = (rx << 9) | ry;
    return new Promise((resolve) => {
      const prev = this.collisionPending.get(k);
      this.collisionPending.set(k, (d) => { prev?.(d); resolve(d); });
      if (!prev) this.post({ type: "collision", rx, ry });
    });
  }

  /** Bilinear ground height in tiles at fractional world tile coords (0 when the square is not loaded). */
  groundHeight(tx: number, ty: number, plane: number): number {
    const sx = Math.floor(tx / 64), sy = Math.floor(ty / 64);
    const sq = this.squares.get(`${sx},${sy}`), h = sq?.heights;
    if (!h) return 0;
    const lx = tx - sx * 64, lz = ty - sy * 64;
    const x0 = Math.floor(lx), z0 = Math.floor(lz), fx = lx - x0, fz = lz - z0;
    const level = Math.min(3, Math.max(0, plane) + sq.bridges[x0 * 64 + z0]);
    const at = (x: number, z: number) => h[level * 4356 + (Math.min(64, x) + 1) * 66 + (Math.min(64, z) + 1)];
    const y = at(x0, z0) * (1 - fx) * (1 - fz) + at(x0 + 1, z0) * fx * (1 - fz) + at(x0, z0 + 1) * (1 - fx) * fz + at(x0 + 1, z0 + 1) * fx * fz;
    return y / TILE_UNITS;
  }

  /** Actors this frame, after the camera is set: RS3 models; one that is still loading is not drawn yet, nor one whose ground is not there, which would float. */
  setActors(list: ActorState[]) { this.actors.set(list.filter(({ x, y, plane }) => this.hasGround(x, y) && !this.roofs.hides(x, y, plane))); }
  private hasGround(x: number, y: number) { return this.isThere(`${Math.floor(x / 64)},${Math.floor(y / 64)}`); }

  /** The animated locs of the loaded squares, which are to be drawn as actors. */
  movingLocs(): MovingLoc[] { return [...this.squares.values()].flatMap(({ locs, usable }) => [...locs.moving, ...usable.moving]); }

  /** Where a point above the ground is on the screen, in CSS pixels of the canvas; null behind the camera. */
  screenOf(x: number, y: number, plane: number, height: number): { x: number; y: number } | null {
    const at = new THREE.Vector3(x, this.groundHeight(x, y, plane) + height, -y).applyMatrix4(this.camera.matrixWorldInverse);
    if (at.z > -this.camera.near) return null;
    at.applyMatrix4(this.camera.projectionMatrix);
    const el = this.renderer.domElement;
    return { x: ((at.x + 1) / 2) * el.clientWidth, y: ((1 - at.y) / 2) * el.clientHeight };
  }

  /** The tile to walk to under a screen point (CSS pixels relative to the canvas): of the ground, or of a floor made of locs, such as a bridge's deck. */
  pickTile(screenX: number, screenY: number): TileHit | null {
    this.aimRay(screenX, screenY);
    const { plane } = this.cam, hit = this.groundOnRay(this.raycaster.ray, this.camera.far);
    const { origin, direction } = this.raycaster.ray, { width, height, clientWidth } = this.renderer.domElement, ratio = clientWidth ? width / clientWidth : 1; // canvas pixels per CSS pixel, as the pixel ratio was capped
    /** the loc that is drawn there; asking the card takes a while, and it is seldom needed */
    let drawn: PickResult | undefined;
    const loc = () => { drawn ??= this.pickAt(Math.floor(screenX * ratio), Math.floor(screenY * ratio), width, height); return drawn?.kind === "loc" ? drawn : null; };
    const floor = floorOnRay({ x: origin.x, y: -origin.z, height: origin.y }, { x: direction.x, y: -direction.z, height: direction.y }, hit?.distance ?? this.camera.far, (x, y) => {
      const bridge = this.bridgeAt(x, y);
      const isBare = !bridge && !plane;
      if (isBare && this.groundAt(x, y)) return null;
      const on = bridge ? 0 : plane, corner = (dx: number, dy: number) => this.cornerHeight(x, y, dx, dy, on + bridge);
      return { corners: [corner(0, 0), corner(1, 0), corner(0, 1), corner(1, 1)], solid: bridge > 0, isFloor: bridge ? undefined : isBare ? () => this.isBuiltOn(x, y) : () => loc()?.plane === plane && !this.roofs.hides(x, y, plane), isSide: (below) => { const side = loc(); return side !== null && (below < BRIDGE_EDGE || this.bridgeAt(side.x, side.y) > 0); } };
    });
    if (floor) return { ...floor, plane };
    return hit ? { x: Math.floor(hit.point.x), y: Math.floor(-hit.point.z), plane } : null;
  }

  /**
   * The nearest floor triangle a ray meets that no open roof hides, as three.js's raycaster would find it, but going
   * along the ray tile by tile and trying only the triangles of each (trianglesByTile).
   */
  private groundOnRay(ray: THREE.Ray, reach: number): { point: THREE.Vector3; distance: number } | null {
    const { origin: o, direction: d } = ray, fromX = o.x, fromY = -o.z, alongX = d.x, alongY = -d.z;
    const stepX = Math.sign(alongX), stepY = Math.sign(alongY);
    const edge = (at: number, start: number, step: number, along: number) => (step ? (at + (step > 0 ? 1 : 0) - start) / along : Infinity);
    const a = this.pickA, b = this.pickB, c = this.pickC, point = this.pickPoint, best = new THREE.Vector3();
    let x = Math.floor(fromX), y = Math.floor(fromY), enter = 0, sq: Square | undefined, sqX = NaN, sqY = NaN;
    while (enter < reach) {
      const nextX = edge(x, fromX, stepX, alongX), nextY = edge(y, fromY, stepY, alongY), leave = Math.min(nextX, nextY, reach);
      if (x >> 6 !== sqX || y >> 6 !== sqY) { sqX = x >> 6; sqY = y >> 6; sq = this.squares.get(`${sqX},${sqY}`); }
      let distance = Infinity;
      if (sq) for (const mesh of sq.terrain ? [sq.terrain, ...sq.upper] : sq.upper) {
        const tiles = mesh.userData.tiles as TriangleTiles | undefined, shape = mesh.geometry, level = mesh.userData.level as number;
        if (!tiles || !shape.index) continue;
        const positions = shape.attributes.position.array, indices = shape.index.array, tile = (x & 63) * 64 + (y & 63);
        for (let k = tiles.start[tile]; k < tiles.start[tile + 1]; k++) {
          const i = tiles.triangles[k];
          a.fromArray(positions, indices[i] * 3); b.fromArray(positions, indices[i + 1] * 3); c.fromArray(positions, indices[i + 2] * 3);
          if (!ray.intersectTriangle(a, b, c, true, point)) continue; // the terrain is drawn from the front only
          const t = o.distanceTo(point);
          if (t < distance && !this.roofs.hides(point.x, -point.z, level)) { distance = t; best.copy(point); }
        }
      }
      if (distance < Infinity) return { point: best, distance };
      if (leave === reach) return null;
      if (nextX < nextY) x += stepX; else y += stepY;
      enter = leave;
    }
    return null;
  }
  private readonly pickA = new THREE.Vector3();
  private readonly pickB = new THREE.Vector3();
  private readonly pickC = new THREE.Vector3();
  private readonly pickPoint = new THREE.Vector3();

  /** 1 on a tile whose ground floor is a bridge's deck, which the map has one level higher. */
  private bridgeAt(x: number, y: number) { return this.squares.get(`${x >> 6},${y >> 6}`)?.bridges[(x & 63) * 64 + (y & 63)] ?? 0; }
  /** Whether the ground floor of a tile has ground to draw; what is not loaded counts as if it had. */
  private groundAt(x: number, y: number) {
    const sq = this.squares.get(`${x >> 6},${y >> 6}`), shape = sq?.terrain?.geometry;
    if (!sq?.heights) return true;
    return (sq.ground ??= tilesWithGround(shape?.attributes.position.array ?? [], shape?.index?.array ?? []))[(x & 63) * 64 + (y & 63)] === 1;
  }
  /** Whether a loc of the ground floor covers a tile: without ground to draw that is a floor, such as a house's, and else only the dark. It can begin on the map square before. */
  private isBuiltOn(x: number, y: number) {
    for (const sx of [x >> 6, (x >> 6) - 1]) for (const sy of [y >> 6, (y >> 6) - 1]) {
      const sq = this.squares.get(`${sx},${sy}`);
      for (const { table, info } of sq ? [sq.usable, sq.locs] : []) for (let i = 0; i < table.length; i += 6) {
        const [id, atX, atY, plane, , rotation] = table.subarray(i, i + 6), east = x - sx * 64 - atX, north = y - sy * 64 - atY;
        if (plane || east < 0 || north < 0 || !info[id]) continue;
        const { size } = info[id], turned = rotation & 1;
        if (east < size[turned] && north < size[1 - turned]) return true;
      }
    }
    return false;
  }
  /** Height in tiles at a corner of a tile, on a level of the map. */
  private cornerHeight(x: number, y: number, dx: number, dy: number, level: number) {
    return (this.squares.get(`${x >> 6},${y >> 6}`)?.heights?.[level * 4356 + ((x & 63) + dx + 1) * 66 + (y & 63) + dy + 1] ?? 0) / TILE_UNITS;
  }

  /** What is drawn at pixel (x, y) of the canvas, which is `width` x `height` of them. */
  pickAt(x: number, y: number, width: number, height: number): PickResult {
    if (!this.renderer) return null;
    return this.locOfPick(this.aside((renderer) => this.picker.pick(renderer, this.scene, this.camera, x, y, width, height)));
  }

  /** As `pickAt` without waiting for the GPU to draw it; null at once while one is still on its way. */
  pickAtAsync(x: number, y: number, width: number, height: number): Promise<PickResult> | null {
    if (!this.renderer) return null;
    // the slots as they are when the picture is drawn: a slot dropped and given to another square before the answer comes back must not be read
    const slots = new Map(this.slots);
    return this.aside((renderer) => this.picker.pickAsync(renderer, this.scene, this.camera, x, y, width, height))?.then((hit) => this.locOfPick(hit, slots)) ?? null;
  }

  private locOfPick(hit: PixelPick, slots: ReadonlyMap<number, { sx: number; sy: number; table: ArrayLike<number> }> = this.slots): PickResult {
    if (hit?.kind !== "loc") return hit;
    const square = slots.get(hit.slot);
    if (!square || hit.id <= 0 || (hit.id - 1) * 6 + 5 >= square.table.length) return null;
    const { sx, sy, table } = square, i = (hit.id - 1) * 6;
    return { kind: "loc", id: table[i], x: sx * 64 + table[i + 1], y: sy * 64 + table[i + 2], plane: table[i + 3], type: table[i + 4], rotation: table[i + 5] };
  }

  /** Whether a square is there with all its locs. */
  isWhole(sx: number, sy: number) { const sq = this.squares.get(`${sx},${sy}`); return !!sq && !sq.far && sq.group.visible; }

  /** One map square for the minimap: its ground and locs up to a floor, in a picture of `size` pixels square. Only for a square that is all there (`isWhole`). */
  renderMinimap(sx: number, sy: number, size: number, level: number): Promise<HTMLCanvasElement> {
    return this.aside((renderer, env) => {
      env.uFogAmount.value = env.uScatterAmount.value = 0; env.uExposure.value = 1; env.uMapLight.value = 1;
      renderer.setClearColor(0x000000, 1);
      this.scene.updateMatrixWorld(); // a door that just opened may not have been drawn yet
      this.showLevels(level, true);
      this.water.scene.uFlat.value = 1;
      try { return pictureOfScene(renderer, this.scene, cameraOver(sx, sy), size).then((canvas) => { this.drawWalls(canvas, sx, sy, level); return canvas; }); } finally { env.uMapLight.value = 0; this.water.scene.uFlat.value = 0; this.showLevels(3); }
    });
  }

  private drawWalls(canvas: HTMLCanvasElement, sx: number, sy: number, level: number) {
    const square = this.squares.get(`${sx},${sy}`), g = canvas.getContext("2d")!, tile = canvas.width / 64;
    g.lineWidth = MAP_WALL * tile; g.lineCap = "butt";
    g.translate(0.5, 0.5); // three whole pixels wide
    for (const { table, levels, info } of square ? [square.locs, square.usable] : []) for (let i = 0; i * 6 < table.length; i++) {
      const [id, x, y, plane, shape, rotation] = table.subarray(i * 6, i * 6 + 6), line = info[id]?.line;
      const floor = plane - square!.bridges[x * 64 + y]; // what stands on a higher floor than it is seen on gets no line
      const ends = line && levels[i] === level && floor === level && mapWall(shape, rotation, line.length);
      if (!ends) continue;
      const [x0, y0, x1, y1] = ends, over = MAP_WALL / 2 / Math.hypot(x1 - x0, y1 - y0); // so that corners close
      g.strokeStyle = line.opens ? "#f00" : "#fff";
      g.beginPath();
      g.moveTo((x + x0 - (x1 - x0) * over) * tile, (64 - y - y0 + (y1 - y0) * over) * tile);
      g.lineTo((x + x1 + (x1 - x0) * over) * tile, (64 - y - y1 - (y1 - y0) * over) * tile);
      g.stroke();
    }
  }

  /** Every loc of the loaded squares, changes included: six numbers each (LocSceneResult.table). A table is replaced, never changed. */
  placedLocs(): { sx: number; sy: number; table: Int32Array }[] { return [...this.slots.values()]; }

  /** The locs of the loaded squares that make sounds, as the worker found them with their tables: a list for each table, replaced with it, never changed. */
  placedSounds(): (readonly PlacedSound[])[] { return [...this.slots.values()].map(({ sounds }) => sounds); }

  /** Actors under a screen point (CSS pixels relative to the canvas), nearest first. */
  actorsAt(screenX: number, screenY: number): { key: string; distance: number }[] {
    this.aimRay(screenX, screenY);
    return this.actors.under(this.raycaster);
  }
  private aimRay(screenX: number, screenY: number) {
    const { clientWidth, clientHeight } = this.renderer.domElement;
    this.raycaster.setFromCamera(new THREE.Vector2((screenX / clientWidth) * 2 - 1, 1 - (screenY / clientHeight) * 2), this.camera);
  }

  /** Name and options of a picked loc (morph-resolved config of its square). */
  locInfo(pick: { id: number; x: number; y: number }): EntityInfo | null {
    const sq = this.squares.get(`${Math.floor(pick.x / 64)},${Math.floor(pick.y / 64)}`);
    return sq?.usable.info[pick.id] ?? sq?.locs.info[pick.id] ?? null;
  }

  /** A loc of the loaded squares: its middle, and how large what is drawn there is before it is turned; null when it is not there. */
  locAt({ id, x, y }: { id: number; x: number; y: number }): { x: number; y: number; spread: { width: number; depth: number } } | null {
    const sq = this.squares.get(`${x >> 6},${y >> 6}`);
    for (const { table, info } of sq ? [sq.usable, sq.locs] : []) for (let i = 0; i < table.length; i += 6) {
      if (table[i] !== id || table[i + 1] !== (x & 63) || table[i + 2] !== (y & 63)) continue;
      const { size: [east, north], spread: [width, depth] } = info[id], turned = table[i + 5] & 1;
      return { x: x + (turned ? north : east) / 2, y: y + (turned ? east : north) / 2, spread: { width, depth } };
    }
    return null;
  }

  /** How high above the ground items lie on a tile, in tiles: on top of a table. */
  itemHeight(x: number, y: number, plane: number): number {
    const sq = this.squares.get(`${x >> 6},${y >> 6}`);
    return Math.max(0, ...(sq ? [sq.usable, sq.locs] : []).map((layer) => topsOf(layer).get(`${x & 63},${y & 63},${plane}`) ?? 0));
  }

  /**
   * The world is drawn in linear light; postProcess.ts makes the picture on the canvas from that.
   */
  private output = new PostProcess((sprite) => this.post({ type: "colourTable", sprite }));
  render(dtMs: number) {
    this.materials.uniforms.uTime.value = (performance.now() / 1000) % 3600;
    this.uploads.run(this.renderer);
    if (!this.lit) { this.lit = true; this.lights.set([...this.squares.values()].flatMap((sq) => sq.lights)); }
    this.lights.update(performance.now());
    this.roofs.update(dtMs);
    this.particles.update(dtMs, { x: this.cam.focusX, y: this.cam.focusY });
    const until = performance.now() + SORT_MS; // the others next time
    for (const { locs, usable } of this.squares.values()) for (const { userData } of [...locs.meshes, ...usable.meshes]) if (performance.now() < until) (userData.order as BlendOrder | undefined)?.update(this.camera.position);
    this.scene.updateMatrixWorld();
    this.updateProbe();
    this.drawShadows();
    const { renderer: r, scene } = this, behind = scene.background as THREE.Color;
    keeping(r, scene, () => {
      this.water.look(this.camera, new THREE.Vector3(this.cam.focusX, 0, -this.cam.focusY));
      this.water.throwLight(r, this.camera, dtMs);
      r.setClearColor(behind, 1); // the colour of the fog, where there is no sky
      this.water.reflect(r, this.camera, (below) => { r.clear(); this.sky.draw(r, below); this.renderReflected(below); });
      r.setRenderTarget(this.output.scene);
      r.clear();
      this.sky.draw(r, this.camera);
      this.renderWorld();
    });
    this.output.render(this.renderer, this.camera, this.envNow);
  }

  /**
   * What water mirrors: the solid world near by, sky and actors; without shadows, what water throws, particles, ground
   * clutter, far squares and what is blended.
   */
  private renderReflected(camera: THREE.Camera) {
    const { env, particles: { mesh: particles } } = this, shadow = env.uShadow.value.z, thrown = env.uWaterLightPlace.value.w, particlesShown = particles.visible;
    const hidden: { visible: boolean }[] = []; // objects and materials
    for (const { group, far } of this.squares.values()) {
      if (!group.visible) continue;
      if (far) { hidden.push(group); continue; }
      for (const o of group.children) if (o.visible && o.userData.offMap) hidden.push(o);
    }
    for (const { models } of [...this.floors, this.actorMaterials]) for (const m of [models[AlphaClass.Blend], models[AlphaClass.Refract]]) if (m.visible) hidden.push(m);
    if (this.actorMaterials.depth.visible) hidden.push(this.actorMaterials.depth);
    env.uShadow.value.z = env.uWaterLightPlace.value.w = 0;
    particles.visible = false;
    for (const o of hidden) o.visible = false;
    try { this.renderer.render(this.scene, camera); } finally {
      for (const o of hidden) o.visible = true;
      particles.visible = particlesShown;
      env.uShadow.value.z = shadow; env.uWaterLightPlace.value.w = thrown;
    }
  }

  /** First everything solid, which water and glass show; then those and what is blended over it. */
  private renderWorld() {
    const particles = this.particles.mesh.visible, show = (solid: boolean, rest: boolean) => {
      for (const { terrain } of this.floors) terrain.visible = solid;
      for (const { models } of [...this.floors, this.actorMaterials]) {
        models[AlphaClass.Opaque].visible = models[AlphaClass.Cutout].visible = solid;
        models[AlphaClass.Blend].visible = models[AlphaClass.Refract].visible = rest;
      }
      this.actorMaterials.depth.visible = rest;
      this.water.visible = rest;
      this.particles.mesh.visible = rest && particles;
    };
    show(true, false);
    this.renderer.render(this.scene, this.camera);
    this.water.over(this.output.scene, this.camera);
    show(false, true);
    this.renderer.render(this.scene, this.camera);
    this.water.over(null, this.camera);
    show(true, true);
  }

  dispose() {
    this.worker.terminate();
    this.actors.dispose();
    this.poses.dispose();
    this.particles.dispose();
    this.shadows.dispose();
    this.sky.dispose();
    this.picker.dispose();
    this.uploads.dispose();
    for (const sq of this.squares.values()) this.unload(sq);
    this.materials.dispose();
    this.output.dispose();
    this.water.dispose();
    this.lights.dispose();
    this.roofs.dispose();
    this.probe.dispose();
    for (const map of this.reflections.values()) map?.dispose();
    this.renderer.dispose();
  }
}
