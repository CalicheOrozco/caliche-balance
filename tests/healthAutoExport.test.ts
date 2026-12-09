import { describe, expect, it } from "vitest";
import { readHealthSend } from "../shared/health.ts";
import { autoExportDate, autoExportWorkouts, fromAutoExport, isAutoExport, isGymWorkout } from "../shared/healthAutoExport.ts";

const NOW = Date.parse("2026-11-27T12:00:00-04:00");
const read = (data: Record<string, unknown>) => {
  const { fields, problems } = fromAutoExport({ data });
  const sent = readHealthSend(fields, NOW);
  return { ...sent, problems: [...problems, ...sent.problems], fields };
};

describe("Health Auto Export", () => {
  it("is told apart from the Shortcut's sends", () => {
    expect(isAutoExport({ data: { metrics: [] } })).toBe(true);
    expect(isAutoExport({ data: { symptoms: [] } })).toBe(true);
    expect(isAutoExport({ steps: 100 })).toBe(false);
    expect(isAutoExport({ data: "x" })).toBe(false);
  });

  it("reads its dates as ISO in the person's own offset", () => {
    expect(autoExportDate("2026-11-26 14:30:00 -0400")).toBe("2026-11-26T14:30:00-04:00");
    expect(autoExportDate("2026-11-26 00:00:00 +0530")).toBe("2026-11-26T00:00:00+05:30");
    expect(autoExportDate(42)).toBe("");
  });

  it("counts each hour once when the Watch and the iPhone both count steps", () => {
    const { days, problems } = read({
      metrics: [
        {
          name: "step_count",
          units: "count",
          data: [
            { qty: 1000, date: "2026-11-26 09:10:00 -0400", source: "Caliche’s Apple Watch" },
            { qty: 900, date: "2026-11-26 09:12:00 -0400", source: "Caliche’s iPhone" },
            // A walk without the Watch still counts.
            { qty: 500, date: "2026-11-26 18:00:00 -0400", source: "Caliche’s iPhone" },
            { qty: 300, date: "2026-11-27 08:00:00 -0400", source: "Caliche’s Apple Watch|Caliche’s iPhone" },
          ],
        },
        { name: "active_energy", units: "kJ", data: [{ qty: 418.4, date: "2026-11-26 10:00:00 -0400", source: "Watch" }] },
        { name: "resting_heart_rate", units: "count/min", data: [{ qty: 56, date: "2026-11-26 07:00:00 -0400" }, { qty: 60, date: "2026-11-26 20:00:00 -0400" }] },
        { name: "blood_oxygen_saturation", units: "%", data: [{ qty: 0.97, date: "2026-11-26 03:00:00 -0400" }] },
        { name: "heart_rate", units: "count/min", data: [{ Min: 60, Avg: 70, Max: 80, date: "2026-11-26 03:00:00 -0400" }] },
      ],
    });
    expect(problems).toEqual([]);
    expect(days.map((d) => ({ date: d.date, ...d.values }))).toEqual([
      { date: "2026-11-26", steps: 1500, activeKcal: 100, restingHr: 58, bloodOxygenPct: 97 },
      { date: "2026-11-27", steps: 300 },
    ]);
  });

  it("reads the Watch's VO2max (Cardio Fitness)", () => {
    const { days, problems } = read({ metrics: [{ name: "vo2_max", units: "ml/(kg·min)", data: [{ qty: 38.6, date: "2026-11-26 18:30:00 -0400" }] }] });
    expect(problems).toEqual([]);
    expect(days.map((d) => ({ date: d.date, ...d.values }))).toEqual([{ date: "2026-11-26", vo2Max: 38.6 }]);
  });

  it("files the night by its stages on the day you woke up", () => {
    const seg = (s: string, e: string, value: string) => ({ startDate: s, endDate: e, qty: 1, value, source: "Watch" });
    const { days } = read({
      metrics: [
        {
          name: "sleep_analysis",
          units: "hr",
          data: [
            seg("2026-11-25 23:00:00 -0400", "2026-11-26 06:00:00 -0400", "In Bed"),
            seg("2026-11-26 23:30:00 -0400", "2026-11-27 02:00:00 -0400", "Core"),
            seg("2026-11-27 02:00:00 -0400", "2026-11-27 03:00:00 -0400", "Deep"),
            seg("2026-11-27 03:00:00 -0400", "2026-11-27 04:00:00 -0400", "REM"),
            seg("2026-11-27 04:00:00 -0400", "2026-11-27 04:10:00 -0400", "Awake"),
            seg("2026-11-27 04:10:00 -0400", "2026-11-27 06:30:00 -0400", "Core"),
          ],
        },
      ],
    });
    // The oldest night is cut by the date range, so it is dropped.
    expect(days).toHaveLength(1);
    expect(days[0]).toMatchObject({ date: "2026-11-27", sleep: { asleepMin: 410, deepMin: 60, remMin: 60, coreMin: 290, awakeMin: 10 } });
  });

  it("reports sleep summarized per day, which has no stages to file it by", () => {
    const { problems } = read({ metrics: [{ name: "sleep_analysis", units: "hr", data: [{ date: "2026-11-27 00:00:00 -0400", totalSleep: 7.5, asleep: 0, core: 4, deep: 1.5, rem: 2, awake: 0.2 }] }] });
    expect(problems[0]).toEqual({ path: "sleep", code: "sleep-summarized" });
  });

  it("keeps the symptoms the app follows, with their severity", () => {
    const { days } = read({
      symptoms: [
        { start: "2026-11-26 10:00:00 -0400", end: "2026-11-26 12:00:00 -0400", name: "Fatigue", severity: "Moderate", source: "Health" },
        { start: "2026-11-26 10:00:00 -0400", end: "2026-11-26 10:00:00 -0400", name: "Headache", severity: "Mild", source: "Health" },
      ],
    });
    expect(days).toEqual([expect.objectContaining({ date: "2026-11-26", symptoms: { fatigue: "Moderate" } })]);
  });
});

describe("Health Auto Export workouts", () => {
  it("reads both versions of its workouts, in the person's own day", () => {
    const body = {
      data: {
        workouts: [
          { id: "a", name: "Functional Strength Training", start: "2026-11-30 23:40:00 -0400", end: "2026-12-01 00:20:00 -0400", duration: 2400, activeEnergyBurned: { qty: 1046, units: "kJ" } },
          // Version 1: no id or duration, and its energy is "activeEnergy".
          { name: "Outdoor Walk", start: "2026-12-01 18:00:00 -0400", end: "2026-12-01 18:30:00 -0400", activeEnergy: { qty: 120, units: "kcal" } },
          { name: "", start: "x" },
        ],
      },
    };
    expect(isAutoExport(body)).toBe(true);
    expect(autoExportWorkouts(body)).toEqual([
      { id: "a", name: "Functional Strength Training", date: "2026-11-30", time: "23:40", minutes: 40, kcal: 250 },
      { id: "Outdoor Walk|2026-12-01T18:00:00-04:00", name: "Outdoor Walk", date: "2026-12-01", time: "18:00", minutes: 30, kcal: 120 },
    ]);
    expect(["Traditional Strength Training", "Functional Strength Training", "High Intensity Interval Training", "Core Training", "Outdoor Walk", "Running"].map(isGymWorkout)).toEqual([true, true, true, true, false, false]);
  });
});
