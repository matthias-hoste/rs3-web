/** A place, or a direction, with its height; all in tiles. */
interface Point { x: number; y: number; height: number }

/** A floor without ground to draw: locs make it, and only its heights are in the map. */
export interface LocFloor {
  /** its height at the south-west, south-east, north-west and north-east corner */
  corners: readonly [number, number, number, number];
  /** there is something below it as well, like the arch of a bridge: whoever points at that means the floor */
  solid: boolean;
  /** whether there really is a floor, when its height alone does not tell */
  isFloor?: () => boolean;
  /** for what is solid: whether its side is what one sees, for a ray that comes in so far below the floor */
  isSide: (below: number) => boolean;
}

/** The first tile with such a floor that a ray meets within `reach`. Goes from tile to tile below the ray. */
export function floorOnRay(from: Point, towards: Point, reach: number, floorAt: (x: number, y: number) => LocFloor | null): { x: number; y: number } | null {
  let x = Math.floor(from.x), y = Math.floor(from.y), enter = 0;
  const stepX = Math.sign(towards.x), stepY = Math.sign(towards.y);
  const edge = (at: number, start: number, step: number, along: number) => (step ? (at + (step > 0 ? 1 : 0) - start) / along : Infinity);
  while (enter < reach) {
    const nextX = edge(x, from.x, stepX, towards.x), nextY = edge(y, from.y, stepY, towards.y), leave = Math.min(nextX, nextY, reach);
    const floor = floorAt(x, y);
    if (floor) {
      const [sw, se, nw, ne] = floor.corners;
      const above = (t: number) => {
        const fx = from.x + towards.x * t - x, fy = from.y + towards.y * t - y;
        return from.height + towards.height * t - (sw * (1 - fx) * (1 - fy) + se * fx * (1 - fy) + nw * (1 - fx) * fy + ne * fx * fy);
      };
      const below = -above(enter), isBelow = below > 0;
      if (!isBelow && above(leave) < 0 && (!floor.isFloor || floor.isFloor())) return { x, y };
      if (isBelow && floor.solid && floor.isSide(below)) return { x, y };
    }
    if (leave === reach) return null;
    if (nextX < nextY) x += stepX; else y += stepY;
    enter = leave;
  }
  return null;
}

/** Which tiles of a square have ground to draw, from its triangles: x east, z south, in tiles of the world. The others are bare, as under the buildings of Fort Forinthry, whose floors are locs. */
export function tilesWithGround(positions: ArrayLike<number>, indices: ArrayLike<number>): Uint8Array {
  const ground = new Uint8Array(64 * 64);
  for (let i = 0; i < indices.length; i += 3) {
    const middle = (axis: number) => Math.floor((positions[indices[i] * 3 + axis] + positions[indices[i + 1] * 3 + axis] + positions[indices[i + 2] * 3 + axis]) / 3 * (axis ? -1 : 1));
    ground[(middle(0) & 63) * 64 + (middle(2) & 63)] = 1;
  }
  return ground;
}

/** The triangles of a square's floor by tile, as `tilesWithGround` finds their tile: those of tile `t` are `triangles[start[t]..start[t + 1]]`, each the place of its first index. */
export interface TriangleTiles { start: Uint32Array; triangles: Uint32Array }
export function trianglesByTile(positions: ArrayLike<number>, indices: ArrayLike<number>): TriangleTiles {
  const count = indices.length / 3, tileOf = new Uint16Array(count), start = new Uint32Array(64 * 64 + 1);
  for (let k = 0, i = 0; k < count; k++, i += 3) {
    const middle = (axis: number) => Math.floor((positions[indices[i] * 3 + axis] + positions[indices[i + 1] * 3 + axis] + positions[indices[i + 2] * 3 + axis]) / 3 * (axis ? -1 : 1));
    const tile = (middle(0) & 63) * 64 + (middle(2) & 63);
    tileOf[k] = tile;
    start[tile + 1]++;
  }
  for (let t = 0; t < 64 * 64; t++) start[t + 1] += start[t];
  const triangles = new Uint32Array(count), next = start.slice(0, 64 * 64);
  for (let k = 0; k < count; k++) triangles[next[tileOf[k]]++] = k * 3;
  return { start, triangles };
}
