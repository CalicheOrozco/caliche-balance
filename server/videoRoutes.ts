import express, { type RequestHandler } from "express";
import { asyncRoute } from "./http.ts";

/*
 * Exercise videos, served from here. Safari plays a video only when the server answers its
 * "Range: bytes=0-1" request with that piece (206 Partial Content); MuscleWiki says it accepts
 * ranges but always sends the whole file with 200, so Chrome plays its videos and Safari shows
 * nothing. The file is fetched once (they are a few hundred KB) and every piece Safari asks for is
 * cut from it. Only MuscleWiki's .mp4 files, only for someone signed in, so this is not an open proxy.
 */

/** Hosts whose videos come through here. */
export const VIDEO_HOSTS = ["musclewiki.com", "www.musclewiki.com", "media.musclewiki.com"];
/** Vercel answers with at most 4.5 MB; a demonstration clip is well under. */
const MAX_BYTES = 4 * 1024 * 1024;
/** Files kept in memory while this server instance lives, so each piece does not refetch it. */
const CACHE_FILES = 30;
const cache = new Map<string, { type: string; body: Buffer }>();

export function videoSource(raw: unknown): URL | null {
  if (typeof raw !== "string" || raw.length > 500) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && VIDEO_HOSTS.includes(url.hostname) && /\.mp4$/i.test(url.pathname) ? url : null;
  } catch {
    return null;
  }
}

type Fetch = (url: string) => Promise<Response>;

async function load(url: URL, fetchFile: Fetch): Promise<{ type: string; body: Buffer } | null> {
  const key = url.toString();
  const hit = cache.get(key);
  if (hit) {
    // Most recently used last, so the oldest goes first.
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const res = await fetchFile(key);
  if (!res.ok) return null;
  const length = Number(res.headers.get("content-length"));
  if (length > MAX_BYTES) return null;
  const body = Buffer.from(await res.arrayBuffer());
  if (body.length > MAX_BYTES) return null;
  const file = { type: res.headers.get("content-type")?.startsWith("video/") ? res.headers.get("content-type")! : "video/mp4", body };
  cache.set(key, file);
  if (cache.size > CACHE_FILES) cache.delete(cache.keys().next().value!);
  return file;
}

/** "bytes=0-1", "bytes=100-" or "bytes=-500" as [first, last], or null when it cannot be served. */
export function byteRange(header: string | undefined, size: number): [number, number] | null | "whole" {
  if (!header) return "whole";
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === "" && m[2] === "")) return "whole";
  let first: number;
  let last: number;
  if (m[1] === "") {
    first = Math.max(0, size - Number(m[2]));
    last = size - 1;
  } else {
    first = Number(m[1]);
    last = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  return first <= last && first < size ? [first, last] : null;
}

export function videoRoutes({ withUser, fetchFile = (url) => fetch(url) }: { withUser: () => RequestHandler; fetchFile?: Fetch }) {
  const router = express.Router();
  router.get(
    "/video",
    withUser(),
    asyncRoute(async (req, res) => {
      const url = videoSource(req.query.url);
      if (!url) return res.status(400).json({ error: "invalid" });
      const file = await load(url, fetchFile);
      if (!file) return res.status(502).json({ error: "video-unavailable" });
      const size = file.body.length;
      res.set({ "Content-Type": file.type, "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=86400" });
      const range = byteRange(req.get("range"), size);
      if (range === null) return res.status(416).set("Content-Range", `bytes */${size}`).end();
      if (range === "whole") return res.set("Content-Length", String(size)).send(file.body);
      const [first, last] = range;
      res.status(206).set({ "Content-Range": `bytes ${first}-${last}/${size}`, "Content-Length": String(last - first + 1) });
      res.end(file.body.subarray(first, last + 1));
    }),
  );
  return router;
}
