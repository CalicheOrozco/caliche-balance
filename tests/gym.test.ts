import { MongoMemoryServer } from "mongodb-memory-server";
import { MongoClient } from "mongodb";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../server/app.ts";
import { collections, ensureIndexes } from "../server/db.ts";
import { dayToShow, dayTotals, itemKcal, itemMinutes, zoneOf } from "../shared/gym.ts";

let mongo: MongoMemoryServer;
let client: MongoClient;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  client = await new MongoClient(mongo.getUri()).connect();
  const c = collections(client.db("test"));
  await ensureIndexes(c);
  app = createApp({ getCollections: async () => c, secureCookies: false });
});

beforeEach(async () => {
  await client.db("test").collection("rateLimits").deleteMany({});
});

afterAll(async () => {
  await client?.close();
  await mongo?.stop();
});

const profile = { sex: "male", birthDate: "1997-12-14", heightCm: 185, language: "es", unit: "kg" };

async function signedIn(username: string) {
  const agent = request.agent(app);
  await agent.post("/api/auth/register").send({ username, password: `contraseña-${username}` });
  await agent.put("/api/me/profile").send(profile);
  return agent;
}

const press = {
  name: "Press de pecho en máquina",
  emoji: "🏋️",
  kind: "strength",
  muscles: ["chest", "triceps", "shoulders"],
  equipment: "Máquina de press de pecho",
  met: 5,
  steps: ["Ajusta el asiento.", "Empuja sin bloquear los codos."],
  links: [{ url: "https://musclewiki.com/machine/male/chest/machine-chest-press", label: "MuscleWiki" }],
};
const bike = { name: "Bicicleta fija", kind: "cardio", muscles: ["cardio", "quads"], met: 7 };

describe("gym helpers", () => {
  it("estimates minutes and calories from sets, rest and MET", () => {
    // 3 sets of 45 s with 2 rests of 90 s: 315 s.
    expect(itemMinutes({ sets: 3, minutes: null, restSec: 90 })).toBe(5.25);
    expect(itemMinutes({ sets: null, minutes: 20, restSec: null })).toBe(20);
    // MET 5 × 100 kg × 5.25 / 60 h = 43.75 kcal.
    expect(itemKcal({ sets: 3, minutes: null, restSec: 90, kcal: null }, { kind: "strength", met: 5 }, 100)).toBe(44);
    // MET 7 × 100 kg × 1/3 h.
    expect(itemKcal({ sets: null, minutes: 20, restSec: null, kcal: null }, { kind: "cardio", met: null }, 100)).toBe(233);
    expect(itemKcal({ sets: 3, minutes: null, restSec: 90, kcal: 55 }, undefined, null)).toBe(55);
    expect(itemKcal({ sets: 3, minutes: null, restSec: 90, kcal: null }, { kind: "strength", met: 5 }, null)).toBeNull();
    const exercises = new Map([["a", { kind: "strength" as const, met: 5 }]]);
    expect(dayTotals({ items: [{ exerciseId: "a", sets: 3, reps: "10", weightKg: 40, minutes: null, restSec: 90, kcal: null, note: null }] }, exercises, 100)).toEqual({ minutes: 5, kcal: 44 });
    expect([zoneOf("chest"), zoneOf("abs"), zoneOf("calves"), zoneOf("cardio")]).toEqual(["upper", "core", "lower", "full"]);
  });
});

describe("gym", () => {
  it("keeps exercises, a routine with days, logged sessions, and checks ownership", async () => {
    const agent = await signedIn("gym");
    const p = (await agent.post("/api/gym/exercises").send(press)).body;
    const b = (await agent.post("/api/gym/exercises").send(bike)).body;
    expect(p).toMatchObject({ name: press.name, muscles: ["chest", "triceps", "shoulders"], links: [{ url: press.links[0]!.url, label: "MuscleWiki" }] });
    expect((await agent.post("/api/gym/exercises").send({ ...press, links: [{ url: "http://musclewiki.com/x" }] })).status).toBe(400);
    expect((await agent.post("/api/gym/exercises").send({ ...press, muscles: ["nose"] })).status).toBe(400);
    expect(p.imageUrl).toBeNull();
    expect((await agent.put(`/api/gym/exercises/${p.id}`).send({ ...press, imageUrl: "https://example.com/press.jpg" })).body.imageUrl).toBe("https://example.com/press.jpg");
    expect((await agent.put(`/api/gym/exercises/${p.id}`).send({ ...press, imageUrl: "http://example.com/press.jpg" })).status).toBe(400);

    // The first routine becomes the active one.
    const routine = (
      await agent.post("/api/gym/routines").send({
        name: "Torso / Pierna",
        author: "claude",
        days: [
          { name: "Día 1 · Pecho", weekday: 1, items: [{ exerciseId: p.id, sets: 3, reps: "8-12", weightKg: 40, restSec: 90 }] },
          { name: "Día 2 · Cardio", items: [{ exerciseId: b.id, minutes: 20 }] },
        ],
      })
    ).body;
    expect(routine).toMatchObject({ active: true, days: [{ name: "Día 1 · Pecho", weekday: 1 }, { name: "Día 2 · Cardio", weekday: null }] });
    expect(routine.days[0].items[0]).toMatchObject({ sets: 3, reps: "8-12", weightKg: 40, restSec: 90, kcal: null });

    // Editing keeps the days' ids; a second routine can be made active.
    const day1 = routine.days[0].id as string;
    const edited = (await agent.put(`/api/gym/routines/${routine.id}`).send({ name: "Torso / Pierna", author: "claude", days: [{ id: day1, name: "Día 1 · Pecho", items: [] }] })).body;
    expect(edited.days[0].id).toBe(day1);
    const other = (await agent.post("/api/gym/routines").send({ name: "Otra", author: "me", days: [{ name: "Día", items: [] }], activate: true })).body;
    expect(other.active).toBe(true);
    let gym = (await agent.get("/api/gym")).body;
    expect(gym.routines.map((r: { name: string; active: boolean }) => [r.name, r.active])).toEqual([
      ["Otra", true],
      ["Torso / Pierna", false],
    ]);
    expect((await agent.post(`/api/gym/routines/${routine.id}/activate`)).status).toBe(204);

    // A session logged from a day.
    const done = await agent.post("/api/gym/workouts").send({
      date: "2026-11-26",
      time: "07:30",
      name: "Día 1 · Pecho",
      routineId: routine.id,
      dayId: day1,
      minutes: 50,
      kcal: 180,
      exercises: [{ exerciseId: p.id, name: press.name, sets: 3, reps: "10", weightKg: 42.5 }],
    });
    expect(done.status).toBe(201);
    expect(done.body).toMatchObject({ source: "manual", kcal: 180, exercises: [{ weightKg: 42.5, reps: "10", minutes: null }] });

    // Deleting an exercise takes it out of routines; the session keeps its name.
    await agent.put(`/api/gym/routines/${routine.id}`).send({ name: "Torso / Pierna", author: "claude", days: [{ id: day1, name: "Día 1", items: [{ exerciseId: p.id, sets: 3 }, { exerciseId: b.id }] }] });
    expect((await agent.delete(`/api/gym/exercises/${p.id}`)).status).toBe(204);
    gym = (await agent.get("/api/gym")).body;
    const active = gym.routines.find((r: { active: boolean }) => r.active);
    expect(active.days[0].items.map((i: { exerciseId: string }) => i.exerciseId)).toEqual([b.id]);
    expect(gym.workouts[0].exercises[0].name).toBe(press.name);
    expect(gym.bodyKg).toBeNull();
    expect(gym.prefs).toEqual({});
    expect((await agent.put("/api/gym/prefs").send({ goal: "Bajar grasa", injuries: "Rodilla izquierda", likes: "" })).body).toEqual({ goal: "Bajar grasa", injuries: "Rodilla izquierda", likes: "" });
    expect((await agent.get("/api/gym")).body.prefs.injuries).toBe("Rodilla izquierda");

    // A routine with someone else's exercise, and someone else's data, are refused.
    const stranger = await signedIn("otro-gym");
    expect((await stranger.post("/api/gym/routines").send({ name: "X", author: "me", days: [{ name: "D", items: [{ exerciseId: b.id }] }] })).status).toBe(400);
    expect((await stranger.get("/api/gym")).body).toMatchObject({ exercises: [], routines: [], workouts: [] });
    expect((await stranger.delete(`/api/gym/workouts/${done.body.id}`)).status).toBe(404);
    expect((await stranger.delete(`/api/gym/routines/${routine.id}`)).status).toBe(404);
    expect((await agent.delete(`/api/gym/workouts/${done.body.id}`)).status).toBe(204);
  });
});

describe("gym sessions from Apple Health", () => {
  it("counts the Watch's workouts as the routine's overdue days, joins the cardio around them, once", async () => {
    const agent = await signedIn("gym-watch");
    const p = (await agent.post("/api/gym/exercises").send(press)).body;
    const b = (await agent.post("/api/gym/exercises").send(bike)).body;
    // Monday is chest, Thursday is cardio (the week of Monday 2026-11-30).
    const routine = (
      await agent.post("/api/gym/routines").send({
        name: "Semana",
        author: "claude",
        days: [{ name: "Lunes · Pecho", weekday: 1, items: [{ exerciseId: p.id, sets: 3, reps: "10", weightKg: 40 }] }, { name: "Jueves · Cardio", weekday: 4, items: [{ exerciseId: b.id, minutes: 20 }] }],
      })
    ).body;
    const [chest, cardio] = routine.days as { id: string }[];
    const { key } = (await agent.post("/api/me/apple-health/key")).body;
    const send = (workouts: object[]) => request(app).post("/api/apple-health/ingest").set("Authorization", `Bearer ${key}`).send({ data: { workouts } });
    const warmUp = { id: "w-0", name: "Indoor Cycle", start: "2026-11-30 06:45:00 -0400", end: "2026-11-30 06:58:00 -0400", duration: 780, activeEnergyBurned: { qty: 80, units: "kcal" } };
    const strength = { id: "w-1", name: "Traditional Strength Training", start: "2026-11-30 07:05:00 -0400", end: "2026-11-30 07:57:00 -0400", duration: 3120, activeEnergyBurned: { qty: 310, units: "kcal" } };
    const walk = { id: "w-2", name: "Outdoor Walk", start: "2026-11-30 18:00:00 -0400", end: "2026-11-30 18:30:00 -0400", duration: 1800 };

    // The warm-up arrives alone first (the hourly send ran while the weights went on): it takes
    // the pending cardio day.
    expect((await send([warmUp])).body.workouts).toEqual([expect.objectContaining({ name: "Jueves · Cardio", dayId: cardio!.id, minutes: 13 })]);
    // The weights take the warm-up into Monday's session, as planned, and free the cardio day,
    // which the evening walk then takes: the bike counts as done, not planned.
    const first = await send([warmUp, strength, walk]);
    expect(first.status).toBe(200);
    expect(first.body.workouts).toEqual([
      expect.objectContaining({
        date: "2026-11-30",
        time: "06:45",
        name: "Lunes · Pecho",
        routineId: routine.id,
        dayId: chest!.id,
        minutes: 65,
        kcal: 390,
        source: "health",
        healthName: "Traditional Strength Training + Indoor Cycle",
        exercises: [{ exerciseId: p.id, name: press.name, sets: 3, reps: "10", weightKg: 40, minutes: null, planned: true }],
      }),
      expect.objectContaining({ name: "Jueves · Cardio", dayId: cardio!.id, minutes: 30, kcal: null, healthName: "Outdoor Walk", exercises: [{ exerciseId: b.id, name: bike.name, sets: null, reps: null, weightKg: null, minutes: 20 }] }),
    ]);
    // Sent again (it sends yesterday and today every hour): nothing new.
    expect((await send([warmUp, strength, walk])).body.workouts).toEqual([]);
    expect((await agent.get("/api/me")).body.appleHealth.lastAttempt).toMatchObject({ ok: true, workouts: 0 });
    expect((await agent.get("/api/gym")).body.workouts).toHaveLength(2);

    // Every day of the week done: more weights are an extra session.
    const tuesday = await send([{ ...strength, id: "w-3", start: "2026-12-01 07:05:00 -0400", end: "2026-12-01 07:57:00 -0400" }]);
    expect(tuesday.body.workouts).toEqual([expect.objectContaining({ name: "Traditional Strength Training", routineId: null, dayId: null, exercises: [] })]);

    // Logged by hand first: the Watch fills in its minutes and calories, and cardio within the
    // hour adds up.
    await agent.post("/api/gym/workouts").send({ date: "2026-12-02", name: "Pecho extra", exercises: [] });
    const filled = await send([{ ...strength, id: "w-4", start: "2026-12-02 07:00:00 -0400", end: "2026-12-02 07:25:00 -0400", duration: 1500 }]);
    expect(filled.body.workouts).toEqual([expect.objectContaining({ name: "Pecho extra", source: "manual", time: "07:00", minutes: 25, kcal: 310, healthName: "Traditional Strength Training" })]);
    const run = await send([{ id: "w-5", name: "Indoor Run", start: "2026-12-02 07:40:00 -0400", end: "2026-12-02 08:00:00 -0400", duration: 1200, activeEnergyBurned: { qty: 200, units: "kcal" } }]);
    expect(run.body.workouts).toEqual([expect.objectContaining({ name: "Pecho extra", minutes: 45, kcal: 510, healthName: "Traditional Strength Training + Indoor Run" })]);

    // Editing a Watch session makes its exercises real.
    const monday = (await agent.get("/api/gym")).body.workouts.find((w: { dayId: string | null }) => w.dayId === chest!.id);
    const edited = await agent.put(`/api/gym/workouts/${monday.id}`).send({ ...monday, exercises: [{ ...monday.exercises[0], weightKg: 45 }] });
    expect(edited.body.exercises).toEqual([{ exerciseId: p.id, name: press.name, sets: 3, reps: "10", weightKg: 45, minutes: null }]);
    expect(edited.body).toMatchObject({ source: "health", healthName: "Traditional Strength Training + Indoor Cycle" });

    // Deleted, it stays deleted, warm-up included.
    expect((await agent.delete(`/api/gym/workouts/${monday.id}`)).status).toBe(204);
    expect((await send([warmUp, strength])).body.workouts).toEqual([]);
    expect((await agent.get("/api/gym")).body.workouts).toHaveLength(3);
  });
});

describe("the Gym opens at today's training", () => {
  const days = [
    { id: "lun", weekday: 1 },
    { id: "mie", weekday: 3 },
    { id: "vie", weekday: 5 },
    { id: "extra", weekday: null },
  ];
  it("picks today's day, or the next one on a rest day", () => {
    expect(dayToShow(days, 3)).toEqual({ id: "mie", isToday: true });
    expect(dayToShow(days, 4)).toEqual({ id: "vie", isToday: false });
    // Saturday: the week starts again on Monday.
    expect(dayToShow(days, 6)).toEqual({ id: "lun", isToday: false });
    expect(dayToShow([{ id: "a", weekday: null }], 3)).toBeNull();
  });
});
