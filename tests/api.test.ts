import { MongoMemoryServer } from "mongodb-memory-server";
import { MongoClient } from "mongodb";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../server/app.ts";
import { collections, ensureIndexes } from "../server/db.ts";
import { HEALTH_PARTS, HEALTH_SHORTCUT_VERSION, type HealthDayDto } from "../shared/health.ts";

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

// Every test registers from the same IP; start each one with fresh attempt counters.
beforeEach(async () => {
  await client.db("test").collection("rateLimits").deleteMany({});
});

afterAll(async () => {
  await client?.close();
  await mongo?.stop();
});

const profile = { sex: "male", birthDate: "1996-01-01", heightCm: 175, language: "es", unit: "kg" };

describe("Caliche Balance API", () => {
  it("runs the whole flow: register, profile, manual readings, history, logout, recovery", async () => {
    const agent = request.agent(app);

    const register = await agent.post("/api/auth/register").send({ username: " Caliche ", password: "contraseña-segura" });
    expect(register.status).toBe(201);
    expect(register.body.user).toEqual({
      username: "caliche",
      profile: null,
      goals: { weight: null, bodyFat: null, maintain: null },
      goalHistory: [],
      streakReward: null,
      appleHealth: null,
      healthExclude: [],
      notifications: { newWeighIn: true, zepp: true, goals: true, streak: true, advice: true, bodySignals: true },
    });
    expect(register.body.recoveryCode).toMatch(/^[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/);
    expect(register.headers["set-cookie"]?.[0]).toMatch(/cb_session=.*HttpOnly/);

    expect((await agent.post("/api/auth/register").send({ username: "caliche", password: "otra-contraseña" })).status).toBe(409);

    const saved = await agent.put("/api/me/profile").send(profile);
    expect(saved.status).toBe(200);
    expect(saved.body.profile).toMatchObject({ sex: "male", heightCm: 175, displayName: null });

    // What a person may type on an iPhone in Spanish: decimal commas and pounds.
    const add = () =>
      agent.post("/api/measurements").send({ weight: "163,1", weightUnit: "lb", bodyFatPct: "19,2", measuredAt: "2026-10-18T07:30:00-03:00" });
    const first = await add();
    expect(first.status).toBe(201);
    expect(first.body.weightKg).toBeCloseTo(73.98, 2);
    expect(first.body.bodyFatPct).toBeCloseTo(19.2);
    expect(first.body.source).toBe("manual");

    // Saving the same instant again updates it instead of duplicating it.
    expect((await add()).status).toBe(201);
    const later = await agent.post("/api/measurements").send({ weight: 74.5, bodyFatPct: 19.4, muscleKg: 55.2 });

    const history = await agent.get("/api/measurements");
    expect(history.body).toHaveLength(2);
    expect(history.body[0].id).toBe(later.body.id);

    // Without a session nothing can be added or read.
    expect((await request(app).post("/api/measurements").send({ weight: 70 })).status).toBe(401);
    expect((await request(app).get("/api/measurements")).status).toBe(401);

    expect((await agent.post("/api/auth/logout")).status).toBe(204);
    expect((await agent.get("/api/me")).status).toBe(401);

    expect((await agent.post("/api/auth/login").send({ username: "caliche", password: "equivocada-123" })).body.error).toBe("wrong-password");

    const recovered = await agent.post("/api/auth/recover").send({
      username: "caliche",
      recoveryCode: register.body.recoveryCode.toLowerCase().replaceAll("-", " "),
      newPassword: "nueva-contraseña",
    });
    expect(recovered.status).toBe(200);
    expect(recovered.body.recoveryCode).not.toBe(register.body.recoveryCode);

    // The old recovery code is spent; the new password works.
    expect(
      (
        await request(app)
          .post("/api/auth/recover")
          .send({ username: "caliche", recoveryCode: register.body.recoveryCode, newPassword: "otra-mas-123" })
      ).status,
    ).toBe(401);
    expect((await request(app).post("/api/auth/login").send({ username: "caliche", password: "nueva-contraseña" })).status).toBe(200);
  });

  it("receives Apple Health days from the Shortcut with the person's own key", async () => {
    const agent = request.agent(app);
    await agent.post("/api/auth/register").send({ username: "salud", password: "contraseña-salud" });
    await agent.put("/api/me/profile").send(profile);
    await agent.get("/api/me/achievements?tz=America/Toronto");
    const made = await agent.post("/api/me/apple-health/key");
    expect(made.body.key).toMatch(/^cbh_[\w-]{43}$/);
    expect((await agent.get("/api/me")).body.appleHealth).toEqual({ since: made.body.status.since, lastSyncAt: null, lastAttempt: null });
    const shortcut = (key: string, body: object) => request(app).post("/api/apple-health/ingest").set("Authorization", `Bearer ${key}`).send(body);

    // Without a date it is today in the person's time zone; numbers may come as text.
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto" }).format(new Date());
    const first = await shortcut(made.body.key, { steps: "8,452", activeKcal: "512,4 kcal", restingHr: 58 });
    expect(first.status).toBe(200);
    expect(first.body.saved).toMatchObject([{ date: today, steps: 8452, activeKcal: 512.4, exerciseMin: null, distanceKm: null, restingHr: 58, sleep: null, symptoms: {} }]);
    // A later send for the same day only changes what it brings.
    await shortcut(made.body.key, { steps: 9100, exerciseMin: 34 });
    // The night's sleep samples and a logged symptom come in the same send.
    const night = ["00:00|07:00|In Bed", "00:10|03:00|Core", "03:00|04:00|Deep", "04:00|05:00|REM", "05:00|06:50|Core"]
      .map((l) => l.split("|"))
      .map(([s, e, v]) => `${today}T${s}:00-04:00|${today}T${e}:00-04:00|${v}`)
      .join("\n");
    const slept = await shortcut(made.body.key, { sleep: night, symptom_fatigue: "Mild", hrvMs: "42,5" });
    expect(slept.body.saved[0]).toMatchObject({ steps: 9100, hrvMs: 42.5, symptoms: { fatigue: "Mild" }, sleep: { asleepMin: 400, deepMin: 60, remMin: 60, coreMin: 280 } });
        // Several days at once, to fill in missed ones.
    await shortcut(made.body.key, { days: [{ date: "2026-10-01", steps: 6000 }, { date: "2026-10-02", distanceKm: "4,2" }] });

    const days = (await agent.get("/api/me/apple-health/days")).body;
    expect(days.map((d: { date: string }) => d.date)).toEqual(["2026-10-01", "2026-10-02", today]);
    expect(days[2]).toMatchObject({ steps: 9100, activeKcal: 512.4, exerciseMin: 34, restingHr: 58 });
    expect(days[1]).toMatchObject({ distanceKm: 4.2, steps: null });
    expect((await agent.get("/api/me")).body.appleHealth.lastSyncAt).toEqual(expect.any(String));

    // Health Auto Export posts its own format to the same address with the same key.
    const hae = await shortcut(made.body.key, {
      data: { metrics: [{ name: "step_count", units: "count", data: [{ qty: 4321, date: "2026-10-03 09:00:00 -0400", source: "Apple Watch" }] }], workouts: [] },
    });
    expect(hae.status).toBe(200);
    expect(hae.body.saved).toMatchObject([{ date: "2026-10-03", steps: 4321 }]);
    expect((await agent.get("/api/me")).body.appleHealth.lastAttempt).toMatchObject({ ok: true, source: "autoExport", version: null });

    // A week of readings is well over the 32 KB other requests may send.
    const week = Array.from({ length: 2000 }, (_, i) => `2026-10-0${1 + (i % 7)}T0${i % 10}:00:00-04:00|${40 + (i % 20)}|ms`).join("\n");
    expect(week.length).toBeGreaterThan(32 * 1024);
    expect((await shortcut(made.body.key, { hrvMs: week })).status).toBe(200);

    // The one-time year Shortcut: 366 days of steps and 300 nights of sleep stages in one send.
    const yearDay = (i: number) => new Date(Date.parse("2025-10-01T12:00:00Z") + i * 86_400_000).toISOString().slice(0, 10);
    const steps = Array.from({ length: 366 }, (_, i) => `${yearDay(i)}T00:05:00-04:00|${8_000 + i}|count`).join("\n");
    const nights = Array.from({ length: 300 }, (_, i) =>
      [
        `${yearDay(i)}T23:30:00-04:00|${yearDay(i + 1)}T02:00:00-04:00|Core`,
        `${yearDay(i + 1)}T02:00:00-04:00|${yearDay(i + 1)}T03:00:00-04:00|Deep`,
        `${yearDay(i + 1)}T03:00:00-04:00|${yearDay(i + 1)}T05:00:00-04:00|REM`,
        `${yearDay(i + 1)}T05:00:00-04:00|${yearDay(i + 1)}T07:00:00-04:00|Core`,
      ].join("\n"),
    ).join("\n");
    const started = Date.now();
    const year = await shortcut(made.body.key, { steps, sleep: nights, shortcutVersion: "14" });
    expect(year.status).toBe(200);
    expect(Date.now() - started).toBeLessThan(10_000);
    // The oldest night is dropped (the window cuts it): 299 nights, each 7.5 hours.
    const withSleep = year.body.saved.filter((d: HealthDayDto) => d.sleep);
    expect(withSleep).toHaveLength(299);
    expect(withSleep[0].sleep.asleepMin).toBe(450);
    expect(year.body.saved.filter((d: HealthDayDto) => d.steps !== null).length).toBeGreaterThanOrEqual(366);

    // Wrong or missing keys, empty days and other people's data are refused.
    expect((await shortcut("cbh_inventada", { steps: 1 })).status).toBe(401);
    // The key pasted without "Bearer " (easy to do in Health Auto Export) works too.
    expect((await request(app).post("/api/apple-health/ingest").set("Authorization", made.body.key).send({ steps: 1, date: "2026-10-07" })).status).toBe(200);
    expect((await request(app).post("/api/apple-health/ingest").set("Authorization", "cbh_inventada").send({ steps: 1 })).status).toBe(401);
    expect((await request(app).post("/api/apple-health/ingest").send({ steps: 1 })).status).toBe(401);
    expect((await shortcut(made.body.key, { date: "2026-10-03" })).body.fields).toEqual([{ path: "days.0", code: "health-empty" }]);

    // Settings shows which copy of the Shortcut ran last and what came of it, failures included.
    const lastRun = async () => (await agent.get("/api/me")).body.appleHealth.lastAttempt;
    expect(await lastRun()).toMatchObject({ version: null, ok: false, saved: [], problems: [{ path: "days.0", code: "health-empty" }] });
    // A value out of range is left out and reported; the rest of the send is still saved.
    const partial = await shortcut(made.body.key, { restingHr: "0.97 count/s", restingHr_date: `${today}T00:00:00-04:00`, hrvMs: "0", shortcutVersion: "3" });
    expect(partial.body).toMatchObject({ ok: true, problems: [{ path: "days.1.hrvMs", received: 0 }] });
    expect(await lastRun()).toMatchObject({ version: 3, ok: true, saved: [{ date: today, count: 1 }], problems: [{ path: "days.1.hrvMs", received: 0 }] });
    expect(JSON.parse((await lastRun()).received)).toMatchObject({ restingHr: "0.97 count/s", shortcutVersion: "3" });
    await shortcut(made.body.key, { steps: "9,300 count", steps_date: "2026-10-04T00:00:00-04:00", restingHr: "57 count/min", shortcutVersion: String(HEALTH_SHORTCUT_VERSION) });
    expect(await lastRun()).toMatchObject({ version: HEALTH_SHORTCUT_VERSION, ok: true, saved: [{ date: "2026-10-04", count: 1 }, { date: today, count: 1 }], problems: [] });
    const other = request.agent(app);
    await other.post("/api/auth/register").send({ username: "otra", password: "contraseña-otra" });
    expect((await other.get("/api/me/apple-health/days")).body).toEqual([]);

    // A new key replaces the old one; disconnecting forgets the key but keeps the days.
    const again = await agent.post("/api/me/apple-health/key");
    expect((await shortcut(made.body.key, { steps: 1 })).status).toBe(401);
    expect((await shortcut(again.body.key, { steps: 9500 })).status).toBe(200);
    expect((await agent.delete("/api/me/apple-health/key")).status).toBe(204);
    expect((await shortcut(again.body.key, { steps: 1 })).status).toBe(401);
    expect((await agent.get("/api/me/apple-health/days?days=400")).body.length).toBeGreaterThan(366);
  });

  it("lets the person choose what the Shortcut reads and drops the rest", async () => {
    const agent = request.agent(app);
    await agent.post("/api/auth/register").send({ username: "partes", password: "contraseña-partes" });
    const { key } = (await agent.post("/api/me/apple-health/key")).body;
    const parts = () => request(app).get("/api/apple-health/parts").set("Authorization", `Bearer ${key}`);
    const shortcut = (body: object) => request(app).post("/api/apple-health/ingest").set("Authorization", `Bearer ${key}`).send(body);

    // Everything is on until the person turns something off.
    expect((await parts()).text).toBe(`,${HEALTH_PARTS.join(",")},`);
    expect((await agent.get("/api/me")).body.healthExclude).toEqual([]);

    expect((await agent.put("/api/me/apple-health/parts").send({ exclude: ["steps", "sleep", "symptoms"] })).status).toBe(204);
    expect((await agent.put("/api/me/apple-health/parts").send({ exclude: ["inventado"] })).status).toBe(400);
    expect((await agent.get("/api/me")).body.healthExclude).toEqual(["steps", "sleep", "symptoms"]);
    const line = (await parts()).text;
    expect(line).not.toContain(",steps,");
    expect(line).not.toContain(",sleep,");
    expect(line).toContain(",distanceKm,");
    expect((await request(app).get("/api/apple-health/parts").set("Authorization", "Bearer cbh_inventada")).status).toBe(401);

    // An older copy that still sends them: what is off is not saved, and the rest is.
    const sent = await shortcut({ date: "2026-10-05", steps: 9000, steps_date: "2026-10-05", activeKcal: 400, symptom_fever: "Present", sleep: "" });
    expect(sent.status).toBe(200);
    expect(sent.body.saved).toMatchObject([{ date: "2026-10-05", steps: null, activeKcal: 400, symptoms: {} }]);
    // A send with only parts that are off saves nothing.
    expect((await shortcut({ date: "2026-10-06", steps: 9000 })).status).toBe(400);

    // A new key keeps the choice.
    await agent.post("/api/me/apple-health/key");
    expect((await agent.get("/api/me")).body.healthExclude).toEqual(["steps", "sleep", "symptoms"]);
  });

  it("saves goals with the starting point from the latest reading", async () => {
    const agent = request.agent(app);
    await agent.post("/api/auth/register").send({ username: "gaby", password: "contraseña-gaby" });
    await agent.post("/api/measurements").send({ weight: 99.5, bodyFatPct: 30.2, measuredAt: "2026-10-01T08:00:00Z" });
    await agent.post("/api/measurements").send({ weight: 98, measuredAt: "2026-10-10T08:00:00Z" });

    const set = await agent.put("/api/me/goals").send({ weight: { value: "198,4", unit: "lb" }, bodyFatPct: 22 });
    expect(set.status).toBe(200);
    expect(set.body.goals.weight).toMatchObject({ targetKg: 89.99, startKg: 98 });
    // Body fat starts from the newest reading that has it.
    expect(set.body.goals.bodyFat).toMatchObject({ targetPct: 22, startPct: 30.2 });

    // Re-saving the same target keeps its start; removing one leaves the other.
    await agent.post("/api/measurements").send({ weight: 96 });
    const again = await agent.put("/api/me/goals").send({ weight: { value: 89.99, unit: "kg" }, bodyFatPct: null });
    expect(again.body.goals.weight.startKg).toBe(98);
    expect(again.body.goals.bodyFat).toBeNull();
    expect((await agent.get("/api/me")).body.goals.weight.targetKg).toBe(89.99);

    expect((await agent.put("/api/me/goals").send({ weight: { value: 10, unit: "kg" }, bodyFatPct: null })).status).toBe(400);
  });

  it("stores a waist when adding a reading or later on an existing one", async () => {
    const agent = request.agent(app);
    await agent.post("/api/auth/register").send({ username: "hugo", password: "contraseña-hugo" });
    const withWaist = await agent.post("/api/measurements").send({ weight: 90, waist: "37,5", waistUnit: "in" });
    expect(withWaist.body.waistCm).toBeCloseTo(95.3, 1);

    const plain = await agent.post("/api/measurements").send({ weight: 89, measuredAt: "2026-10-01T08:00:00Z" });
    expect(plain.body.waistCm).toBeNull();
    const patched = await agent.patch(`/api/measurements/${plain.body.id}/waist`).send({ waist: 96, waistUnit: "cm" });
    expect(patched.body.waistCm).toBe(96);
    expect((await agent.patch(`/api/measurements/${plain.body.id}/waist`).send({ waist: null })).body.waistCm).toBeNull();

    // Nobody else can touch it.
    const other = request.agent(app);
    await other.post("/api/auth/register").send({ username: "ines", password: "contraseña-ines" });
    expect((await other.patch(`/api/measurements/${plain.body.id}/waist`).send({ waist: 80 })).status).toBe(404);
  });

  it("changes the password with the current one and signs out other devices", async () => {
    const phone = request.agent(app);
    const laptop = request.agent(app);
    await phone.post("/api/auth/register").send({ username: "pablo", password: "contraseña-vieja" });
    await laptop.post("/api/auth/login").send({ username: "pablo", password: "contraseña-vieja" });

    const wrong = await phone.put("/api/me/password").send({ currentPassword: "no-es-esta", newPassword: "contraseña-nueva" });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error).toBe("wrong-password");
    expect((await phone.put("/api/me/password").send({ currentPassword: "contraseña-vieja", newPassword: "corta" })).status).toBe(400);

    const changed = await phone.put("/api/me/password").send({ currentPassword: "contraseña-vieja", newPassword: "contraseña-nueva" });
    expect(changed.status).toBe(200);
    // This device stays signed in; the other one is signed out.
    expect((await phone.get("/api/me")).status).toBe(200);
    expect((await laptop.get("/api/me")).status).toBe(401);

    expect((await request(app).post("/api/auth/login").send({ username: "pablo", password: "contraseña-vieja" })).status).toBe(401);
    expect((await request(app).post("/api/auth/login").send({ username: "pablo", password: "contraseña-nueva" })).status).toBe(200);
    expect((await request(app).put("/api/me/password").send({ currentPassword: "x", newPassword: "contraseña-otra" })).status).toBe(401);
  });

  it("saves, lists, replaces and deletes lab studies, only for their owner", async () => {
    const agent = request.agent(app);
    await agent.post("/api/auth/register").send({ username: "lucia", password: "contraseña-lucia" });
    const study = {
      takenAt: "2026-03-15",
      lab: "Salud Digna",
      results: [{ key: "glucose", name: "Glucosa", group: "blood", value: 95, text: null, unit: "mg/dL", ref: "74.0 - 106.0", flagged: false }],
    };
    const saved = await agent.post("/api/labs").send(study);
    expect(saved.status).toBe(201);
    // Reading the same PDF again replaces the study instead of adding a copy.
    const again = await agent.post("/api/labs").send({ ...study, results: [{ ...study.results[0], value: 96 }] });
    expect(again.body.id).toBe(saved.body.id);
    const list = await agent.get("/api/labs");
    expect(list.body).toHaveLength(1);
    expect(list.body[0].results[0].value).toBe(96);

    expect((await agent.post("/api/labs").send({ ...study, results: [] })).status).toBe(400);

    const other = request.agent(app);
    await other.post("/api/auth/register").send({ username: "mateo", password: "contraseña-mateo" });
    expect((await other.get("/api/labs")).body).toHaveLength(0);
    expect((await other.delete(`/api/labs/${saved.body.id}`)).status).toBe(404);
    expect((await agent.delete(`/api/labs/${saved.body.id}`)).status).toBe(204);
    expect((await agent.get("/api/labs")).body).toHaveLength(0);
  });

  it("logs, lists, corrects and deletes food, only for its owner", async () => {
    const agent = request.agent(app);
    await agent.post("/api/auth/register").send({ username: "comida", password: "contraseña-comida" });
    await agent.put("/api/me/profile").send(profile);

    const added = await agent.post("/api/food").send([
      { date: "2026-11-07", time: "14:30", meal: "lunch", name: "Tacos al pastor", amount: "3 tacos", kcal: 450, proteinG: 24, carbsG: 45, fatG: 18 },
      { date: "2026-11-07", meal: "lunch", name: "Agua de jamaica", kcal: 90.4 },
    ]);
    expect(added.status).toBe(201);
    expect(added.body).toHaveLength(2);
    expect(added.body[0]).toMatchObject({ name: "Tacos al pastor", source: "manual", time: "14:30", proteinG: 24 });
    expect(added.body[1]).toMatchObject({ kcal: 90, proteinG: null, time: null });

    // Days outside the window are not returned.
    await agent.post("/api/food").send({ date: "2026-10-01", meal: "dinner", name: "Pozole", kcal: 600 });
    const listed = await agent.get("/api/food").query({ from: "2026-11-01", to: "2026-11-08" });
    expect(listed.body.map((e: { name: string }) => e.name)).toEqual(["Tacos al pastor", "Agua de jamaica"]);

    const id = added.body[0].id as string;
    const fixed = await agent.put(`/api/food/${id}`).send({ date: "2026-11-07", time: "14:30", meal: "lunch", name: "Tacos al pastor", amount: "4 tacos", kcal: 600 });
    expect(fixed.body).toMatchObject({ amount: "4 tacos", kcal: 600, proteinG: null });
    expect(added.body[0].portions).toEqual([]);

    const plate = await agent.post("/api/food").send({
      date: "2026-11-07",
      meal: "dinner",
      name: "Salmón con arroz y verdura",
      kcal: 520,
      portions: [{ qty: 150, unit: "g", item: "Salmón" }, { qty: 1, unit: "taza", item: "Arroz" }, { qty: 1, unit: "taza", item: "Verdura" }],
    });
    expect(plate.body[0].portions).toEqual([
      { qty: 150, unit: "g", item: "Salmón" },
      { qty: 1, unit: "taza", item: "Arroz" },
      { qty: 1, unit: "taza", item: "Verdura" },
    ]);
    await agent.delete(`/api/food/${plate.body[0].id}`);

    expect((await agent.post("/api/food").send({ date: "2026-11-07", meal: "lunch", name: "", kcal: -1 })).status).toBe(400);

    const other = request.agent(app);
    await other.post("/api/auth/register").send({ username: "otro-comida", password: "contraseña-otro" });
    expect((await other.get("/api/food").query({ from: "2026-11-01", to: "2026-11-08" })).body).toEqual([]);
    expect((await other.delete(`/api/food/${id}`)).status).toBe(404);

    expect((await agent.delete(`/api/food/${id}`)).status).toBe(204);
    expect((await agent.get("/api/food").query({ from: "2026-11-01", to: "2026-11-08" })).body).toHaveLength(1);
  });

  it("stores, trims and removes a note on a reading", async () => {
    const agent = request.agent(app);
    await agent.post("/api/auth/register").send({ username: "nora", password: "contraseña-nora" });
    const reading = await agent.post("/api/measurements").send({ weight: 80 });
    expect(reading.body.note).toBeNull();

    const noted = await agent.patch(`/api/measurements/${reading.body.id}/note`).send({ note: "  Cena tarde y salada  " });
    expect(noted.body.note).toBe("Cena tarde y salada");
    expect((await agent.get("/api/measurements")).body[0].note).toBe("Cena tarde y salada");
    expect((await agent.patch(`/api/measurements/${reading.body.id}/note`).send({ note: "" })).body.note).toBeNull();
    expect((await agent.patch(`/api/measurements/${reading.body.id}/note`).send({ note: "x".repeat(281) })).status).toBe(400);

    // Nobody else can touch it.
    const other = request.agent(app);
    await other.post("/api/auth/register").send({ username: "otto", password: "contraseña-otto" });
    expect((await other.patch(`/api/measurements/${reading.body.id}/note`).send({ note: "mía" })).status).toBe(404);
  });

  it("keeps each person's data private", async () => {
    const ana = request.agent(app);
    const beto = request.agent(app);
    await ana.post("/api/auth/register").send({ username: "ana", password: "contraseña-ana" });
    await beto.post("/api/auth/register").send({ username: "beto", password: "contraseña-beto" });

    const reading = await ana.post("/api/measurements").send({ weight: 60 });
    expect((await beto.get("/api/measurements")).body).toEqual([]);
    expect((await beto.delete(`/api/measurements/${reading.body.id}`)).status).toBe(404);
    expect((await ana.get("/api/measurements")).body).toHaveLength(1);
  });

  it("rejects invalid input with field details", async () => {
    const agent = request.agent(app);
    const bad = await agent.post("/api/auth/register").send({ username: "a", password: "corta" });
    expect(bad.status).toBe(400);
    expect(bad.body.fields.map((f: { path: string }) => f.path).sort()).toEqual(["password", "username"]);

    await agent.post("/api/auth/register").send({ username: "carla", password: "contraseña-carla" });
    expect((await agent.post("/api/measurements").send({ weight: 70, bodyFatPct: 90 })).status).toBe(400);
    expect((await agent.post("/api/measurements").send({ weight: 70, measuredAt: "ayer" })).status).toBe(400);
  });

  it("explains why a login failed and locks after repeated wrong passwords", async () => {
    await request(app).post("/api/auth/register").send({ username: "dani", password: "contraseña-dani" });

    const missing = await request(app).post("/api/auth/login").send({ username: "Dany", password: "lo-que-sea" });
    expect(missing.status).toBe(404);
    expect(missing.body).toMatchObject({ error: "user-not-found", username: "dany" });

    // Any length is accepted at login; the 8-character rule only applies to new passwords.
    const short = await request(app).post("/api/auth/login").send({ username: "dani", password: "abc" });
    expect(short.status).toBe(401);
    expect(short.body).toEqual({ error: "wrong-password", attemptsLeft: 9 });

    const statuses = [];
    for (let i = 0; i < 9; i++) {
      statuses.push((await request(app).post("/api/auth/login").send({ username: "dani", password: "incorrecta-1" })).body);
    }
    expect(statuses.at(-2)).toEqual({ error: "wrong-password", attemptsLeft: 1 });
    expect(statuses.at(-1)).toEqual({ error: "wrong-password", attemptsLeft: 0 });

    // Locked: even the right password waits, and the answer says for how long.
    const locked = await request(app).post("/api/auth/login").send({ username: "dani", password: "contraseña-dani" });
    expect(locked.status).toBe(429);
    expect(locked.headers["retry-after"]).toBeDefined();
    expect(locked.body.retryAfterSeconds).toBeGreaterThan(800);
  });

  it("does not count successful logins toward the lock", async () => {
    await request(app).post("/api/auth/register").send({ username: "fer", password: "contraseña-fer" });
    for (let i = 0; i < 12; i++) {
      expect((await request(app).post("/api/auth/login").send({ username: "fer", password: "contraseña-fer" })).status).toBe(200);
    }
  });

  it("deletes an account with all of its data", async () => {
    const agent = request.agent(app);
    await agent.post("/api/auth/register").send({ username: "eli", password: "contraseña-eli" });
    await agent.post("/api/measurements").send({ weight: 58 });
    expect((await agent.delete("/api/me")).status).toBe(204);
    const db = client.db("test");
    expect(await db.collection("users").countDocuments({ username: "eli" })).toBe(0);
    expect((await request(app).post("/api/auth/login").send({ username: "eli", password: "contraseña-eli" })).body.error).toBe("user-not-found");
  });
});
