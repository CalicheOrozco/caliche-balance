import { MongoMemoryServer } from "mongodb-memory-server";
import { MongoClient } from "mongodb";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../server/app.ts";
import { collections, ensureIndexes } from "../server/db.ts";
import { achievements } from "../shared/achievements.ts";
import {
  type BodyMeasureDto,
  bodyMeasureInputSchema,
  caliperBodyFat,
  estimatesOf,
  latestMeasures,
  measureReference,
  navyBodyFat,
  tapeWaists,
  toBodyMeasureValues,
} from "../shared/bodyMeasures.ts";
import { waistFor } from "../shared/report.ts";
import type { MeasurementDto } from "../shared/schemas.ts";

const man = { sex: "male" as const, heightCm: 178, birthDate: "1995-06-01" };

const record = (measuredAt: string, values: Partial<BodyMeasureDto>): BodyMeasureDto => ({
  id: measuredAt,
  measuredAt,
  waistCm: null,
  neckCm: null,
  chestCm: null,
  armCm: null,
  thighCm: null,
  hipCm: null,
  suprailiacMm: null,
  note: null,
  source: "manual",
  ...values,
});

const weighIn = (measuredAt: string, waistCm: number | null = null): MeasurementDto => ({
  id: measuredAt,
  measuredAt,
  weightKg: 90,
  bodyFatPct: null,
  muscleKg: null,
  waterPct: null,
  boneKg: null,
  visceralFat: null,
  proteinPct: null,
  bmrKcal: null,
  bodyAge: null,
  bodyScore: null,
  impedance: null,
  idealWeightKg: null,
  waistCm,
  source: "manual",
});

describe("body fat from tape and caliper", () => {
  it("uses the US Navy formula, with hip for women", () => {
    expect(navyBodyFat("male", 178, 90, 38, null)).toBe(20.1);
    expect(navyBodyFat("female", 165, 75, 33, 100)).toBe(29.4);
    // Women need the hip; a neck as wide as the waist gives nothing.
    expect(navyBodyFat("female", 165, 75, 33, null)).toBeNull();
    expect(navyBodyFat("male", 178, 38, 38, null)).toBeNull();
  });

  it("reads the caliper chart by age and millimeters", () => {
    expect(caliperBodyFat("male", 30, 14)).toBe(16.4);
    expect(caliperBodyFat("male", 31, 3)).toBe(4.5);
    expect(caliperBodyFat("male", 31, 36)).toBe(28.0);
    // Above 36 mm, 0.25 % per millimeter.
    expect(caliperBodyFat("male", 19, 40)).toBe(25.9);
    expect(caliperBodyFat("female", 60, 34)).toBe(39.5);
    expect(caliperBodyFat("female", 21, 1)).toBe(11.9);
    expect(caliperBodyFat("male", 17, 10)).toBeNull();
  });

  it("gives each record's estimates at the age it was taken", () => {
    // 30 on 2025-06-01, 31 the day after his birthday a year later.
    expect(estimatesOf(man, record("2026-05-31T12:00:00Z", { waistCm: 90, neckCm: 38, suprailiacMm: 14 }))).toEqual({ navy: 20.1, caliper: 16.4 });
    expect(estimatesOf(man, record("2026-06-02T12:00:00Z", { suprailiacMm: 14 }))).toEqual({ navy: null, caliper: 17.5 });
  });
});

describe("what is recommended for each measure", () => {
  it("uses the neck, thigh and caliper references, and none for chest or arm", () => {
    const at = "2026-12-06T12:00:00Z";
    expect(measureReference(man, "neck", 39, at)).toEqual({ kind: "neck", max: 37, apnea: 40, good: false });
    expect(measureReference(man, "thigh", 58, at)).toEqual({ kind: "thigh", min: 60, good: false });
    expect(measureReference(man, "suprailiac", 14, at)).toMatchObject({ kind: "suprailiac", pct: 17.5, good: true });
    expect(measureReference(man, "arm", 36, at)).toEqual({ kind: "none" });
    expect(measureReference(man, "waist", 90, at)).toBeNull();
  });
});

describe("records of measures", () => {
  it("stores centimeters and millimeters, and checks every value", () => {
    const parsed = bodyMeasureInputSchema.parse({ measuredAt: "2026-12-06T08:00:00-04:00", unit: "in", waist: "35,5", arm: 15, suprailiacMm: "12.4" });
    expect(toBodyMeasureValues(parsed)).toMatchObject({ waistCm: 90.2, armCm: 38.1, neckCm: null, suprailiacMm: 12 });
    const wrongUnit = bodyMeasureInputSchema.safeParse({ measuredAt: "2026-12-06T08:00:00-04:00", unit: "cm", arm: 3 });
    expect(wrongUnit.error?.issues.map((i) => [i.path.join("."), i.message])).toEqual([["arm", "measure-range"]]);
    const empty = bodyMeasureInputSchema.safeParse({ measuredAt: "2026-12-06T08:00:00-04:00", unit: "cm", waist: null });
    expect(empty.error?.issues[0]?.message).toBe("measure-empty");
  });

  it("finds the newest of each measure and the one before", () => {
    const list = [
      record("2026-12-01T08:00:00Z", { waistCm: 92, neckCm: 39 }),
      record("2026-12-05T08:00:00Z", { waistCm: 90.5, suprailiacMm: 15 }),
    ];
    expect(latestMeasures(list)).toEqual([
      { key: "waist", value: 90.5, measuredAt: "2026-12-05T08:00:00Z", previous: { value: 92, measuredAt: "2026-12-01T08:00:00Z" } },
      { key: "neck", value: 39, measuredAt: "2026-12-01T08:00:00Z", previous: null },
      { key: "suprailiac", value: 15, measuredAt: "2026-12-05T08:00:00Z", previous: null },
    ]);
  });

  it("counts a record's waist like a weigh-in's", () => {
    const tape = tapeWaists([record("2026-12-01T08:00:00Z", { waistCm: 92 }), record("2026-12-02T08:00:00Z", { neckCm: 39 })]);
    expect(tape).toEqual([{ measuredAt: "2026-12-01T08:00:00Z", waistCm: 92 }]);
    const reading = weighIn("2026-12-03T08:00:00Z");
    expect(waistFor(reading, [reading], tape)).toEqual({ cm: 92, measuredAt: "2026-12-01T08:00:00Z" });
    // The weigh-in's own waist still wins.
    expect(waistFor(weighIn("2026-12-03T08:00:00Z", 95), [], tape)?.cm).toBe(95);

    const result = achievements({
      profile: man,
      measurements: [weighIn("2026-12-03T08:00:00Z")],
      goalHistory: [],
      tapeWaists: [{ measuredAt: "2026-12-04T08:00:00Z", waistCm: 85 }],
      timeZone: "America/Toronto",
      now: Date.parse("2026-12-06T12:00:00Z"),
    });
    expect(result.challenges.find((c) => c.id === "month-waist")?.done).toBe(true);
    expect(result.badges.find((b) => b.id === "waist-month")?.count).toBe(1);
    expect(result.badges.find((b) => b.id === "waist-healthy")?.count).toBe(1);
  });
});

describe("measures API", () => {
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

  afterAll(async () => {
    await client?.close();
    await mongo?.stop();
  });

  it("adds, changes and deletes only the person's own records", async () => {
    const agent = request.agent(app);
    await agent.post("/api/auth/register").send({ username: "cinta", password: "contraseña-cinta" });
    await agent.put("/api/me/profile").send({ sex: "male", birthDate: "1995-06-01", heightCm: 178, language: "es", unit: "kg" });

    expect((await agent.post("/api/body-measures").send({ measuredAt: "2026-12-06T08:00:00-04:00", unit: "cm" })).body.fields[0].code).toBe("measure-empty");
    const added = await agent.post("/api/body-measures").send({ measuredAt: "2026-12-06T08:00:00-04:00", unit: "cm", waist: "90", neck: 38, suprailiacMm: 14, note: "En ayunas" });
    expect(added.status).toBe(201);
    expect(added.body).toMatchObject({ waistCm: 90, neckCm: 38, suprailiacMm: 14, chestCm: null, note: "En ayunas", source: "manual" });

    const other = request.agent(app);
    await other.post("/api/auth/register").send({ username: "otra-cinta", password: "contraseña-otra" });
    expect((await other.put(`/api/body-measures/${added.body.id}`).send({ measuredAt: "2026-12-06T08:00:00-04:00", neck: 40 })).status).toBe(404);
    expect((await other.delete(`/api/body-measures/${added.body.id}`)).status).toBe(404);
    expect((await other.get("/api/body-measures")).body).toEqual([]);

    // Moved to now, its waist counts for this month's waist challenge.
    const now = new Date().toISOString();
    const changed = await agent.put(`/api/body-measures/${added.body.id}`).send({ measuredAt: now, unit: "cm", waist: 89, neck: 38 });
    expect(changed.body).toMatchObject({ measuredAt: now, waistCm: 89, suprailiacMm: null, note: null });
    const a = await agent.get("/api/me/achievements?tz=America/Toronto");
    expect(a.body.challenges.find((c: { id: string }) => c.id === "month-waist").value).toBe(1);

    expect((await agent.delete(`/api/body-measures/${added.body.id}`)).status).toBe(204);
    expect((await agent.get("/api/body-measures")).body).toEqual([]);
  });
});
