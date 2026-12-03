import { MongoMemoryServer } from "mongodb-memory-server";
import { MongoClient } from "mongodb";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_TIME_ZONE } from "../server/achievementCheck.ts";
import { createApp } from "../server/app.ts";
import { collections, ensureIndexes } from "../server/db.ts";
import type { PushSender } from "../server/push.ts";

let mongo: MongoMemoryServer;
let client: MongoClient;
let app: ReturnType<typeof createApp>;
const sent: { title: string; url: string }[] = [];
const push: PushSender = {
  publicKey: "clave-de-prueba",
  send: async (_target, payload) => {
    sent.push(JSON.parse(payload));
    return "sent";
  },
};

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  client = await new MongoClient(mongo.getUri()).connect();
  const c = collections(client.db("test"));
  await ensureIndexes(c);
  app = createApp({ getCollections: async () => c, secureCookies: false, push });
});

afterAll(async () => {
  await client?.close();
  await mongo?.stop();
});

/** The day `n` days before today where the server counts days. */
const dayAgo = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: DEFAULT_TIME_ZONE }).format(new Date(Date.now() - n * 86_400_000));

describe("body signals from Apple Health", () => {
  it("notifies once when two nights look like the body fighting something", async () => {
    const agent = request.agent(app);
    await agent.post("/api/auth/register").send({ username: "senales", password: "contraseña-senales" });
    await agent.put("/api/me/profile").send({ sex: "male", birthDate: "1997-12-14", heightCm: 185, language: "es", unit: "kg" });
    await agent.post("/api/push/subscribe").send({ endpoint: "https://push.example/senales", keys: { p256dh: "p256dh-de-prueba-123", auth: "auth-de-prueba-1" } });
    const { key } = (await agent.post("/api/me/apple-health/key")).body;
    const send = (days: object[]) => request(app).post("/api/apple-health/ingest").set("Authorization", `Bearer ${key}`).send({ days });

    // 28 ordinary nights, then yesterday and today with the pulse up and the HRV down.
    const normal = Array.from({ length: 28 }, (_, i) => ({ date: dayAgo(29 - i), restingHr: 64 + (i % 5), hrvMs: 44 + (i % 7) }));
    expect((await send(normal)).status).toBe(200);
    expect(sent).toEqual([]);
    await send([{ date: dayAgo(1), restingHr: 75, hrvMs: 36 }]);
    expect(sent).toEqual([]); // one night is not enough
    await send([{ date: dayAgo(0), restingHr: 77, hrvMs: 31 }]);
    expect(sent).toEqual([expect.objectContaining({ title: "Tu cuerpo podría estar peleando contra algo", url: "/actividad" })]);
    // The next hourly send of the same episode does not notify again.
    await send([{ date: dayAgo(0), restingHr: 78, hrvMs: 30 }]);
    expect(sent).toHaveLength(1);
  });
});
