import { describe, expect, it } from "vitest";
import { fitnessAge, latestVo2max, typicalVo2maxAt } from "../shared/fitnessAge.ts";

describe("fitness age (FRIEND registry, Kaminsky 2015)", () => {
  it("gives the age whose median VO2max matches yours", () => {
    // The medians themselves, at the middle of their decade.
    expect(fitnessAge(48.0, "male")).toEqual({ kind: "age", age: 25 });
    expect(fitnessAge(37.8, "male")).toEqual({ kind: "age", age: 45 });
    expect(fitnessAge(30.2, "female")).toEqual({ kind: "age", age: 35 });
    // Between 42.4 (35) and 37.8 (45): 40 is about 40 years.
    expect(fitnessAge(40, "male")).toEqual({ kind: "age", age: 40 });
  });

  it("carries the first and last decade on, within 20 and 80", () => {
    // Above the 20s median: 50 is 2 points past 48 at 5.6 points a decade.
    expect(fitnessAge(50, "male")).toEqual({ kind: "age", age: 21 });
    expect(fitnessAge(60, "male")).toEqual({ kind: "under", age: 20 });
    expect(fitnessAge(20, "male")).toEqual({ kind: "over", age: 80 });
  });

  it("knows what is typical at an age and finds the latest reading", () => {
    expect(typicalVo2maxAt(28, "male")).toBeCloseTo(48 - 0.3 * 5.6, 6);
    expect(typicalVo2maxAt(90, "female")).toBe(18.3);
    expect(latestVo2max([{ date: "2026-12-01", vo2Max: 38 }, { date: "2026-12-02", vo2Max: null }, { date: "2026-12-03" }])).toEqual({ value: 38, date: "2026-12-01" });
    expect(latestVo2max([])).toBeNull();
  });
});
