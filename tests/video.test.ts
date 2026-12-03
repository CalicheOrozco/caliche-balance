import { MongoMemoryServer } from "mongodb-memory-server";
import { MongoClient } from "mongodb";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../server/app.ts";
import { collections, ensureIndexes } from "../server/db.ts";
import { byteRange, videoSource } from "../server/videoRoutes.ts";
import { playableVideo } from "../src/links.tsx";

let mongo: MongoMemoryServer;
let client: MongoClient;
let app: ReturnType<typeof createApp>;
const fetched: string[] = [];
const VIDEO = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 256));
const URL_OK = "https://musclewiki.com/api-next/videos/male-Dumbbells-dumbbell-curl-front.mp4";

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  client = await new MongoClient(mongo.getUri()).connect();
  const c = collections(client.db("test"));
  await ensureIndexes(c);
  app = createApp({
    getCollections: async () => c,
    secureCookies: false,
    // Like MuscleWiki: always the whole file with 200, whatever range was asked for.
    fetchVideo: async (url) => {
      fetched.push(url);
      if (url.includes("missing")) return new Response("no", { status: 404 });
      return new Response(VIDEO, { headers: { "content-type": "video/mp4", "content-length": String(VIDEO.length) } });
    },
  });
});

afterAll(async () => {
  await client?.close();
  await mongo?.stop();
});

describe("exercise videos", () => {
  it("answers Safari's pieces with 206, fetching the file once", async () => {
    const agent = request.agent(app);
    await agent.post("/api/auth/register").send({ username: "videos", password: "contraseña-videos" });
    const path = `/api/video?url=${encodeURIComponent(URL_OK)}`;

    const probe = await agent.get(path).set("Range", "bytes=0-1").buffer(true);
    expect(probe.status).toBe(206);
    expect(probe.headers).toMatchObject({ "content-range": "bytes 0-1/1000", "content-length": "2", "content-type": "video/mp4", "accept-ranges": "bytes" });
    expect([...probe.body]).toEqual([0, 1]);

    const rest = await agent.get(path).set("Range", "bytes=998-").buffer(true);
    expect(rest.headers["content-range"]).toBe("bytes 998-999/1000");
    expect([...rest.body]).toEqual([998 % 256, 999 % 256]);

    const whole = await agent.get(path).buffer(true);
    expect(whole.status).toBe(200);
    expect(whole.body.length).toBe(1000);
    expect(fetched.filter((u) => u === URL_OK)).toHaveLength(1);

    expect((await agent.get(path).set("Range", "bytes=5000-")).status).toBe(416);
    expect((await agent.get(`/api/video?url=${encodeURIComponent(URL_OK.replace("curl", "missing"))}`)).status).toBe(502);
  });

  it("is not an open proxy", async () => {
    // Not signed in.
    expect((await request(app).get(`/api/video?url=${encodeURIComponent(URL_OK)}`)).status).toBe(401);
    const agent = request.agent(app);
    await agent.post("/api/auth/register").send({ username: "videos2", password: "contraseña-videos2" });
    for (const url of ["https://evil.example/a.mp4", "http://musclewiki.com/a.mp4", "https://musclewiki.com/exercise/dumbbell-curl", "https://musclewiki.com.evil.example/a.mp4"]) {
      expect((await agent.get(`/api/video?url=${encodeURIComponent(url)}`)).status).toBe(400);
    }
    expect(videoSource(URL_OK)?.hostname).toBe("musclewiki.com");
  });

  it("reads ranges and picks the videos that go through the server", () => {
    expect(byteRange(undefined, 100)).toBe("whole");
    expect(byteRange("bytes=0-1", 100)).toEqual([0, 1]);
    expect(byteRange("bytes=-10", 100)).toEqual([90, 99]);
    expect(byteRange("bytes=50-500", 100)).toEqual([50, 99]);
    expect(byteRange("bytes=200-", 100)).toBeNull();
    expect(playableVideo(URL_OK)).toBe(`/api/video?url=${encodeURIComponent(URL_OK)}`);
    expect(playableVideo("https://example.com/clip.mp4")).toBe("https://example.com/clip.mp4");
  });
});
