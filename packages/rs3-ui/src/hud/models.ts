import * as THREE from "three";
import { canvasOf } from "../canvas.ts";
import { decodeItemType, itemShownFor, type ItemType, type ItemView } from "../../../rs3-formats/src/itemType.ts";
import type { PlayerLook } from "../../../rs3-formats/src/playerLook.ts";
import type { ModelSettings } from "../../../rs3-formats/src/interfaceComponent.ts";
import { Index } from "../../../rs3-formats/src/archive.ts";
import { createActorMaterials, dressPart, fadingLabels, isFaded, partShape, PartMesh, type ActorMaterials } from "../../../rs3-render/src/actorMesh.ts";
import type { PictureSubject } from "../../../rs3-render/src/actorModel.ts";
import type { BakedAnim } from "../../../rs3-render/src/animBake.ts";
import { compileAhead } from "../../../rs3-render/src/compileAhead.ts";
import type { AlphaClass } from "../../../rs3-render/src/modelBatch.ts";
import { GpuMaterials } from "../../../rs3-render/src/gpuMaterials.ts";
import { createEnvUniforms } from "../../../rs3-render/src/lighting.ts";
import { poseAt, PoseTexture, type Pose } from "../../../rs3-render/src/poses.ts";
import { PICTURE, type FromWorker, type ToWorker } from "../../../rs3-render/src/world/protocol.ts";
import type { Rect } from "../layout.ts";
import { modelMatrix, pictureArea, projection, type ModelView } from "./modelsView.ts";
import type { Placed } from "./hud.ts";

type ModelContent = Extract<Placed["definition"]["content"], { kind: "model" }>;
export interface IconOptions {
  /** black edge of so many pixels; from 2 on the outer one is white, as for an item chosen to be used */
  outline: number;
  /** colour of the shadow to the lower right, 0 for none */
  shadow: number;
}

interface Model {
  /** in tiles */
  height: number;
  parts: { mesh: PartMesh; alpha: AlphaClass; fading: number[] }[];
  group: THREE.Group;
  animations: Map<number, BakedAnim | "loading" | null>;
}

export const ICON_WIDTH = 36, ICON_HEIGHT = 32;
/** Item pictures are made for a square this wide, the first pixels of the icon. */
const ICON_VIEW = 32;
/** A noted item is drawn this much further away on its paper [from older clients]. */
const NOTE_ZOOM = 1.5;
const KEPT_PICTURES = 200;
/** Of the texture memory the world takes: enough for what the interface shows. */
const TEXTURE_SHARE = 1 / 4;
/**
 * What models are lit with. The sun and where it stands (x right, y up, z to the viewer) are the 952 client's [C]; the
 * ambient light, the same from all sides, was measured on the icons of a live backpack [I] (docs/formats/interfaces.md).
 */
const LIGHT = { ambient: 0.25, sun: 1.4, direction: new THREE.Vector3(-50, 10, 50).normalize() };

/**
 * Draws what model components (type 6) show, and item icons. One worker builds the models; one WebGL canvas out of
 * sight draws them, and the pictures are copied into the interface. Everything loads when first asked for; `redraw`
 * says when there is more to draw.
 */
export class ModelPictures {
  private shownLook: PlayerLook | null = null;
  private readonly cache: { base: string; fileById(major: number, id: number): Promise<Uint8Array | undefined> };
  redraw: () => void = () => {};
  private readonly worker = new Worker("/world-worker.js", { type: "module" });
  private readonly ready: Promise<void>;
  private readonly renderer = new THREE.WebGLRenderer({ canvas: document.createElement("canvas"), alpha: true, antialias: true });
  private readonly cacheMaterials = new GpuMaterials(TEXTURE_SHARE);
  private readonly poses = new PoseTexture(64);
  private readonly materials: ActorMaterials;
  private readonly models = new Map<string, Model | "loading" | null>();
  private readonly items = new Map<number, ItemType | null>();
  /** finished pictures of things that stand still, the last used ones at the end */
  private readonly pictures = new Map<string, { image: HTMLCanvasElement; area: Rect }>();
  /** which animation a component plays, and since when in seconds */
  private readonly playing = new Map<number, { animation: number; since: number }>();

  constructor(cache: ModelPictures["cache"]) {
    this.cache = cache;
    const light = createEnvUniforms();
    light.uAmbient.value.setScalar(LIGHT.ambient);
    light.uSH.value.forEach((v, i) => v.set(0, 0, 0, i < 3 ? 1 : 0));
    light.uMatteHighlight.value = 0;
    light.uSunColour.value.setScalar(LIGHT.sun);
    light.uSunDir.value.copy(LIGHT.direction);
    this.materials = createActorMaterials(this.cacheMaterials, light, this.poses);
    this.renderer.setPixelRatio(1);
    this.cacheMaterials.attach(this.renderer);
    void compileAhead(this.renderer, [{ normal: true, color: 4, materials: [...this.materials.models, this.materials.depth] }]);
    this.ready = new Promise((resolve) => {
      this.worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
        if (data.type === "ready") resolve();
        else if (data.type === "error") console.error("models:", data.message);
        else if (data.type === "actorModel") this.cacheMaterials.add(data.materials, () => this.onModel(data));
        else if (data.type === "actorAnim") this.onAnimation(data);
      };
    });
    this.ask({ type: "init", cacheBase: cache.base, share: TEXTURE_SHARE });
  }

  /** How the player looks, for components that show the player. */
  get look() { return this.shownLook; }
  set look(look: PlayerLook | null) { this.shownLook = look; this.redraw(); }

  /** Whether a component changes by itself and has to be drawn again all the time. */
  animated({ definition: { content } }: Placed) {
    return content.kind === "model" && content.animation >= 0 && shown(content);
  }

  /**
   * Draw a model component; false while there is nothing to see yet. Models may stick out of their component, so only
   * the layer around it should clip them. `seconds` is the time now.
   */
  draw(g: CanvasRenderingContext2D, { uid, box, definition: { content } }: Placed, seconds: number): boolean {
    if (content.kind !== "model" || !shown(content)) return false;
    const subject = this.subjectOf(content);
    if (!subject) return false;
    const key = PICTURE + JSON.stringify(subject), model = this.model(key);
    if (!model) return false;
    const view = this.viewOf(content, box, model);
    if (content.animation < 0) { this.playing.delete(uid); return this.drawStill(g, key, model, view, box); }
    const animation = this.animation(key, model, content.animation);
    if (animation === undefined) return false;
    if (this.playing.get(uid)?.animation !== content.animation) this.playing.set(uid, { animation: content.animation, since: seconds });
    if (animation) this.pose(model, animation, (seconds - this.playing.get(uid)!.since) * 1000);
    const scale = g.getTransform().a, area = this.render(model, view, scale, visible(g, pictureArea(model.group, view), box));
    if (area) g.drawImage(this.renderer.domElement, 0, 0, area.width * scale, area.height * scale, box.x + area.x, box.y + area.y, area.width, area.height);
    return true;
  }

  private pose({ parts }: Model, animation: BakedAnim, ms: number) {
    const { times, loopKey } = animation, end = times[times.length - 1], again = times[loopKey] ?? 0;
    const pose = poseAt(animation, ms < end ? ms : again + ((ms - end) % Math.max(1, end - again)));
    for (const { mesh, alpha, fading } of parts) { putInPose(mesh, pose); dressPart(mesh, alpha, isFaded(fading, pose), this.materials); }
  }

  private drawStill(g: CanvasRenderingContext2D, key: string, model: Model, view: ModelView, box: Rect) {
    const scale = g.getTransform().a, name = `${key}${JSON.stringify(view)}${scale}`;
    let picture = this.pictures.get(name);
    if (!picture) {
      const area = this.render(model, view, scale, pictureArea(model.group, view));
      if (!area) return true;
      const { canvas, g: copy } = canvasOf(Math.ceil(area.width * scale), Math.ceil(area.height * scale));
      copy.drawImage(this.renderer.domElement, 0, 0);
      picture = { image: canvas, area };
    }
    this.keep(name, picture);
    const { image, area } = picture;
    g.drawImage(image, box.x + area.x, box.y + area.y, image.width / scale, image.height / scale);
    return true;
  }

  private keep(name: string, picture: { image: HTMLCanvasElement; area: Rect }) {
    this.pictures.delete(name);
    this.pictures.set(name, picture);
    if (this.pictures.size > KEPT_PICTURES) this.pictures.delete(this.pictures.keys().next().value!);
  }

  /** A 36x32 picture of an item as a slot shows it, without the amount; null until it has loaded. */
  itemIcon(id: number, amount: number, { outline, shadow }: IconOptions): HTMLCanvasElement | null {
    // the amount only picks which item of a pile is shown: kept once for all amounts that show the same one
    const plain = this.item(id), shownId = plain && itemShownFor(plain, id, amount);
    if (shownId == null) return null;
    const name = `icon ${shownId} ${outline} ${shadow}`, known = this.pictures.get(name);
    if (known) { this.keep(name, known); return known.image; }
    const pixels = this.iconPixels(id, amount, 1);
    if (!pixels) return null;
    const { canvas, g } = canvasOf(ICON_WIDTH, ICON_HEIGHT);
    for (let i = 1; i <= outline; i++) edge(pixels, i === 1 ? 0x000000 : 0xffffff);
    if (shadow) castShadow(pixels, shadow);
    g.putImageData(pixels, 0, 0);
    this.keep(name, { image: canvas, area: { x: 0, y: 0, width: ICON_WIDTH, height: ICON_HEIGHT } });
    return canvas;
  }

  /** An item without edge or shadow, with the paper under a noted one or the mark over a lent or bound one. */
  private iconPixels(id: number, amount: number, distance: number): ImageData | null {
    const plain = this.item(id), shownId = plain && itemShownFor(plain, id, amount), item = shownId != null ? this.item(shownId) : null;
    if (!item || shownId == null) return null;
    if (item.certTemplate !== undefined) return this.stacked([item.certTemplate, 1], [item.certLink, NOTE_ZOOM]);
    for (const kind of ["lent", "bind", "shard"] as const) {
      const template = item[`${kind}Template`];
      if (template !== undefined) return this.stacked([item[`${kind}Link`], 1], [template, 1]);
    }
    const model = this.model(PICTURE + JSON.stringify({ shows: "item", id: shownId } satisfies PictureSubject));
    if (!model) return null;
    const view = itemModelView(item.view, model.height, ICON_VIEW, { x: ICON_VIEW / 2, y: ICON_VIEW / 2 });
    this.render(model, { ...view, zoom: view.zoom * distance }, 1, { x: 0, y: 0, width: ICON_WIDTH, height: ICON_HEIGHT });
    const { g } = canvasOf(ICON_WIDTH, ICON_HEIGHT, true);
    g.drawImage(this.renderer.domElement, 0, 0);
    const pixels = g.getImageData(0, 0, ICON_WIDTH, ICON_HEIGHT);
    // an edge is drawn around whole pixels, so there are no half ones
    for (let i = 3; i < pixels.data.length; i += 4) pixels.data[i] = pixels.data[i] < 128 ? 0 : 255;
    return pixels;
  }

  private stacked(...layers: [id: number | undefined, distance: number][]): ImageData | null {
    const images = layers.map(([id, distance]) => (id === undefined ? null : this.iconPixels(id, 1, distance)));
    const [below, above] = images;
    if (!below || !above) return null;
    for (let i = 0; i < above.data.length; i += 4) if (above.data[i + 3]) below.data.set(above.data.subarray(i, i + 4), i);
    return below;
  }

  private subjectOf({ shows, id, amount, recolours, retextures }: ModelContent): PictureSubject | null {
    if (shows === "player" || shows === "playerHead") return this.shownLook && { shows, id: -1, look: this.shownLook };
    if (shows !== "item") return { shows, id, recolours, retextures };
    const item = this.item(id);
    return item && { shows, id: itemShownFor(item, id, amount), recolours, retextures };
  }

  private viewOf({ shows, offset, origin, angle, zoom, orthographic, aspectWidth, aspectHeight }: ModelContent, { width, height }: Rect, model: Model): ModelView {
    const focal = { x: aspectWidth ? (width * 512) / aspectWidth : 512, y: aspectHeight ? (height * 512) / aspectHeight : 512 };
    return {
      offset, angle, zoom, orthographic, focal,
      centre: { x: width / 2 + (origin.x * focal.x) / 512, y: height / 2 + (origin.y * focal.y) / 512 },
      lift: shows === "item" ? middle(model.height) : 0,
    };
  }

  /** Draw a model into the corner of the hidden canvas. `area`, in pixels of the component, says which part of the picture. */
  private render(model: Model, view: ModelView, scale: number, area: Rect | null): Rect | null {
    if (!area) return null;
    const width = Math.ceil(area.width * scale), height = Math.ceil(area.height * scale), { domElement: canvas } = this.renderer;
    if (canvas.width < width || canvas.height < height) this.renderer.setSize(Math.max(canvas.width, width), Math.max(canvas.height, height), false);
    const scene = new THREE.Scene(), camera = new THREE.Camera();
    model.group.matrix.copy(modelMatrix(view));
    model.group.matrixWorldNeedsUpdate = true;
    scene.add(model.group);
    camera.projectionMatrix.copy(projection(view, { ...area, width: width / scale, height: height / scale }));
    this.renderer.setViewport(0, canvas.height - height, width, height); // the top left corner
    this.renderer.clear();
    this.renderer.render(scene, camera);
    return area;
  }

  private model(key: string): Model | null {
    const known = this.models.get(key);
    if (known === undefined) { this.models.set(key, "loading"); this.ask({ type: "actorModel", key }); }
    return known && known !== "loading" ? known : null;
  }
  private onModel({ key, model, error }: Extract<FromWorker, { type: "actorModel" }>) {
    if (error) console.error(`${key}: ${error}`);
    if (!model?.parts.length) { this.models.set(key, null); return; }
    const group = new THREE.Group(), parts = model.parts.map((part) => {
      const mesh = new PartMesh(partShape(part), this.materials.models[part.alpha], this.poses);
      putInPose(mesh, null);
      mesh.renderOrder = part.alpha;
      return { mesh, alpha: part.alpha, fading: fadingLabels(part) };
    });
    group.add(...parts.map(({ mesh }) => mesh));
    group.matrixAutoUpdate = false;
    this.models.set(key, { height: model.height, parts, group, animations: new Map() });
    this.redraw();
  }

  /** Undefined while it loads, null when a model cannot play it. */
  private animation(key: string, model: Model, id: number): BakedAnim | null | undefined {
    const known = model.animations.get(id);
    if (known === undefined) { model.animations.set(id, "loading"); this.ask({ type: "actorAnim", key, seq: id }); }
    return known === "loading" ? undefined : known;
  }
  private onAnimation({ key, seq, anim, error }: Extract<FromWorker, { type: "actorAnim" }>) {
    const model = this.models.get(key);
    if (!model || model === "loading") return;
    if (error) console.error(`animation ${seq} of ${key}: ${error}`);
    if (anim) this.poses.add(anim);
    model.animations.set(seq, anim);
    this.redraw();
  }

  /** An item's settings, null until they have loaded. */
  private item(id: number): ItemType | null {
    const known = this.items.get(id);
    if (known === undefined) {
      this.items.set(id, null);
      this.cache.fileById(Index.Objs, id).then((data) => { if (data) { this.items.set(id, decodeItemType(data)); this.redraw(); } })
        .catch((e) => console.error(`item ${id}:`, e));
    }
    return known ?? null;
  }

  private ask(message: ToWorker) {
    if (message.type === "init") this.worker.postMessage(message); else this.ready.then(() => this.worker.postMessage(message));
  }
}

/** The only one of its kind. */
function putInPose(mesh: PartMesh, pose: Pose | null) { mesh.empty(); mesh.put(pose); }
const shown = ({ shows, id }: ModelSettings) => id >= 0 || shows === "player" || shows === "playerHead";
/** Half of a model's height in 1/128 tile; items turn around their middle. */
const middle = (tiles: number) => (tiles * 128) / 2;
/** The view that shows an item `width` pixels wide. */
function itemModelView({ zoom, angle, offset }: ItemView, height: number, width: number, centre: ModelView["centre"]): ModelView {
  return { offset, angle, zoom: (zoom * 32) / width, orthographic: false, focal: { x: 512, y: 512 }, centre, lift: middle(height) };
}

/** The part of a picture that can be on the canvas at all. */
function visible(g: CanvasRenderingContext2D, area: Rect | null, box: Rect): Rect | null {
  if (!area) return null;
  const { a: scale, e, f } = g.getTransform(), left = Math.max(area.x, Math.floor(-e / scale - box.x)), top = Math.max(area.y, Math.floor(-f / scale - box.y));
  const right = Math.min(area.x + area.width, (g.canvas.width - e) / scale - box.x), bottom = Math.min(area.y + area.height, (g.canvas.height - f) / scale - box.y);
  return right > left && bottom > top ? { x: left, y: top, width: right - left, height: bottom - top } : null;
}

function castShadow(image: ImageData, colour: number) { paintBeside(image, colour, [[-1, -1]]); }
function edge(image: ImageData, colour: number) { paintBeside(image, colour, [[-1, 0], [0, -1], [1, 0], [0, 1]]); }
/** Colour the empty pixels that have something at one of these places next to them. */
export function paintBeside({ data, width, height }: Pick<ImageData, "data" | "width" | "height">, colour: number, places: [number, number][]) {
  const filled = Array.from({ length: width * height }, (_, i) => data[i * 4 + 3] > 0);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (filled[y * width + x]) continue;
    if (places.some(([dx, dy]) => x + dx >= 0 && x + dx < width && y + dy >= 0 && y + dy < height && filled[(y + dy) * width + x + dx])) {
      data.set([colour >> 16, (colour >> 8) & 255, colour & 255, 255], (y * width + x) * 4);
    }
  }
}
