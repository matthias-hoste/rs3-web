import fs from "node:fs/promises";
import type http from "node:http";
import path from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import zlib from "node:zlib";
import { decompressContainer } from "./container.ts";
import { PINNED_CACHE } from "./pin.ts";
import { NeedsFilesError } from "./snapshot.ts";
import { CacheNotFoundError, IntegrityError, type GroupStore } from "./store.ts";

/**
 * Indexes of many tiny groups that the interface's scripts read one after another: panels, scripts, enums, structs,
 * achievements, fonts and styles. Fetching them together avoids blocking the interface on individual requests.
 */
export const WHOLE_INDEXES = [3, 12, 17, 22, 57, 58, 60];
/** Most groups asked for at once, as many as our client does (rs3-formats client.ts). */
const AT_ONCE = 200;
/** So much is read before the receiver has taken in what came before: 200 pictures are up to 300 MB, which a slow computer fetches for minutes. */
const READ_AHEAD_BYTES = 1 << 20;
/** More groups than this being packed for the next time are waited for. */
const MOST_PACKING = 32;

const isLoopback = (address = "") => /^(::ffff:)?127\.|^::1$/.test(address);
const gzip = promisify(zlib.gzip), gunzip = promisify(zlib.gunzip);

/** Groups as one block: for each its id, its length (u32) and its bytes. */
export function packGroups(groups: Iterable<[id: number, data: Uint8Array]>): Buffer {
  return Buffer.concat([...groups].flatMap(([id, data]) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(id); head.writeUInt32BE(data.length, 4);
    return [head, data];
  }));
}

/**
 * Answers the cache's read-only addresses, for the game server and for the stand-alone service:
 *   GET /js5/meta                      -> pin + store stats (JSON)
 *   GET /js5/{major}/{minor}           -> raw container bytes (application/octet-stream)
 *   GET /js5/{major}/{minor}?decoded=1 -> decompressed group payload (gzip transfer encoding)
 *   GET /js5/{major}/{minor},{minor}.. -> several decompressed groups at once (packGroups)
 *   GET /js5/{major}/all               -> every decompressed group of a small index (packGroups)
 * Returns whether the address was one of them.
 *
 * Decoded payloads are kept gzipped next to the mirror (`<root>/<pin>/decoded/<major>/<minor>.gz`): decompressing is
 * slow for LZMA (about 2 ms per model group) and a group never changes within a pin. Written atomically; a file
 * without the gzip magic is rebuilt from the CRC-checked container. Answers are read as fast as the receiver takes them
 * in, and no faster: the promise ends when the whole answer is out.
 */
export function serveGroups(store: GroupStore, whole = WHOLE_INDEXES) {
  const decodedRoot = path.join(store.root, String(store.cacheId), "decoded");
  const packing = new Map<string, Promise<Buffer>>();
  const group = async (major: number, minor: number) => decompressContainer(await store.getGroup(major, minor));
  async function index(major: number) {
    const ids = [...(await store.refTable(major)).groups.keys()];
    const groups: [number, Uint8Array][][] = new Array(ids.length);
    let next = 0;
    // Bounded: a whole index can hold thousands of groups, and opening them all at once
    // runs into the operating system's open-file limit (EMFILE on Windows).
    await Promise.all(Array.from({ length: Math.min(16, ids.length) }, async () => {
      while (next < ids.length) {
        const at = next++, id = ids[at];
        try { groups[at] = [[id, await group(major, id)]]; }
        catch (e) { if (e instanceof CacheNotFoundError) groups[at] = []; else throw e; }
      }
    }));
    return packGroups(groups.flat());
  }
  /** `minor` null is the whole index. */
  const fileOf = (major: number, minor: number | null) => path.join(decodedRoot, String(major), `${minor ?? "all"}.gz`);
  async function kept(major: number, minor: number | null) {
    const hit = await fs.readFile(fileOf(major, minor)).catch(() => null);
    return hit && hit.length >= 18 && hit[0] === 0x1f && hit[1] === 0x8b ? hit : null;
  }
  const pack = (major: number, minor: number | null) => keep(major, minor, () => (minor === null ? index(major) : group(major, minor)));
  /** The packed payload: a single group is small, a whole index is read from its file as it goes out. */
  async function packed(major: number, minor: number | null): Promise<Readable | [Buffer]> {
    if (minor !== null) return [await kept(major, minor) ?? await pack(major, minor)];
    const file = await fs.open(fileOf(major, null)).catch(() => null);
    return file ? file.createReadStream() : [await pack(major, null)];
  }
  /** Packs a payload and keeps it for the next time. */
  function keep(major: number, minor: number | null, payload: () => Promise<Uint8Array>): Promise<Buffer> {
    const file = fileOf(major, minor);
    let p = packing.get(file);
    if (!p) {
      p = (async () => {
        const gz = await gzip(await payload(), { level: 4 });
        await fs.mkdir(path.dirname(file), { recursive: true });
        const tmp = `${file}.${process.pid}.tmp`;
        await fs.writeFile(tmp, gz);
        await fs.rename(tmp, file).catch(() => fs.rm(tmp, { force: true }));
        return gz;
      })().finally(() => packing.delete(file));
      packing.set(file, p);
    }
    return p;
  }
  /** Does not wait for packing what is asked for the first time, unless that falls behind. */
  async function payload(major: number, minor: number): Promise<Uint8Array> {
    const hit = await kept(major, minor);
    if (hit) return gunzip(hit);
    const data = await group(major, minor);
    const packed = keep(major, minor, async () => data).catch((e) => console.error(`[cache] ${major}/${minor}: ${(e as Error).message}`));
    if (packing.size > MOST_PACKING) await packed;
    return data;
  }
  /** Several groups as packGroups has them, in parts; the next part is read while one goes out. */
  async function several(major: number, minors: number[]) {
    const sizes = major === 255 ? null : (await store.refTable(major)).groups, parts: number[][] = [];
    let left = 0;
    for (const minor of minors) {
      if (sizes && !sizes.has(minor)) throw new CacheNotFoundError(`group ${major}.${minor} not in reference table`);
      const size = sizes?.get(minor)?.size ?? 0;
      if (!parts.length || size > left) { parts.push([]); left = READ_AHEAD_BYTES; }
      parts.at(-1)!.push(minor); left -= size;
    }
    const read = (i: number) => {
      const groups = parts[i] && Promise.all(parts[i].map(async (minor): Promise<[number, Uint8Array]> => [minor, await payload(major, minor)])).then(packGroups);
      groups?.catch(() => {}); // told when it is its turn, unless the receiver has gone
      return groups;
    };
    const first = await read(0)!; // what is missing is mostly found here, while the answer can still say so
    return (async function* () {
      let next = read(1);
      yield first;
      for (let i = 2; next; i++) { const part = await next; next = read(i); yield part; }
    })();
  }

  const serve = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<boolean> => {
    const url = new URL(req.url ?? "/", "http://x");
    if (url.pathname === "/js5/meta") {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ pin: PINNED_CACHE, stats: store.stats }));
      return true;
    }
    const m = /^\/js5\/(\d+)\/([\d,]+|all)$/.exec(url.pathname);
    if (!m || (m[2] === "all" && !whole.includes(+m[1]))) return false;
    const major = +m[1], minors = m[2].split(",").map(Number), minor = m[2] === "all" ? null : minors[0];
    if (minors.length > AT_ONCE) { res.statusCode = 400; res.end("too many groups"); return true; }
    try {
      const decoded = minor === null || minors.length > 1 || url.searchParams.get("decoded") === "1";
      const body = minors.length > 1 ? await several(major, minors) : decoded ? await packed(major, minor) : [await store.getGroup(major, minor!)];
      res.setHeader("content-type", "application/octet-stream");
      // groups are immutable within one pin; only URLs that name the pin may be cached for good (the pin moves, ADR-0007)
      res.setHeader("cache-control", url.searchParams.get("pin") === String(store.cacheId) ? "public, max-age=31536000, immutable" : "no-cache");
      const packs = decoded && /\bgzip\b/.test(String(req.headers["accept-encoding"] ?? ""));
      if (minors.length > 1) { // within one machine packing takes longer than sending; most of it is pictures, which barely shrink
        if (!packs || isLoopback(req.socket.remoteAddress)) await pipeline(body, res); else { res.setHeader("content-encoding", "gzip"); await pipeline(body, zlib.createGzip({ level: 1 }), res); }
      } else if (decoded && !packs) await pipeline(body, zlib.createGunzip(), res);
      else { if (packs) res.setHeader("content-encoding", "gzip"); await pipeline(body, res); }
    } catch (e) {
      if (res.headersSent || res.destroyed) { // who asked has gone, or sees by this that the rest is missing
        res.destroy();
        if ((e as NodeJS.ErrnoException).code === "ERR_STREAM_PREMATURE_CLOSE") return true;
      } else {
        res.statusCode = e instanceof CacheNotFoundError ? 404 : e instanceof IntegrityError ? 502 : e instanceof NeedsFilesError ? 503 : 500;
        res.end(res.statusCode === 404 ? "no such group" : "cache error"); // what went wrong may name our files
      }
      if (!(e instanceof CacheNotFoundError || e instanceof NeedsFilesError)) console.error(`[cache] ${req.url}: ${(e as Error).message}`);
    }
    return true;
  };
  /** Packs the whole indexes that are not kept yet, so that the first page does not wait for them: some seconds, once per cache. */
  const prepare = async () => { for (const major of whole) if (!await kept(major, null)) await pack(major, null); };
  return Object.assign(serve, { prepare });
}
