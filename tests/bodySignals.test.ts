import { describe, expect, it } from "vitest";
import { baselineOf, bodyAlert, signalsReadiness } from "../shared/bodySignals.ts";
import { HEALTH_METRICS, type HealthDayDto } from "../shared/health.ts";

const empty = Object.fromEntries(HEALTH_METRICS.map((m) => [m, null]));
const day = (date: string, v: Partial<HealthDayDto>): HealthDayDto => ({ ...(empty as unknown as HealthDayDto), date, sleep: null, symptoms: {}, ...v });
const iso = (n: number) => new Date(Date.UTC(2026, 10, 1) + n * 86_400_000).toISOString().slice(0, 10);

/** 28 ordinary nights (Nov 1 to 28): pulse 64-68, HRV 44-50, breathing ~12.7, wrist 35.6 °C. */
const normal = Array.from({ length: 28 }, (_, i) =>
  day(iso(i), { restingHr: 64 + (i % 5), hrvMs: 44 + (i % 7), respiratoryRate: 12.5 + (i % 3) * 0.2, wristTempC: 35.55 + (i % 3) * 0.05 }),
);

describe("body signals", () => {
  it("uses the median and a robust spread of the 28 days before", () => {
    const base = baselineOf(normal, "restingHr", iso(28))!;
    expect(base.median).toBe(66);
    expect(base.count).toBe(28);
    // The spread never falls under 2 bpm, so steady nights do not make noise an alarm.
    expect(base.spread).toBeGreaterThanOrEqual(2);
    expect(baselineOf(normal.slice(0, 10), "restingHr", iso(28))).toBeNull();
  });

  it("raises an alert when the pulse is high two nights and HRV drops", () => {
    const sick = [...normal, day(iso(28), { restingHr: 74, hrvMs: 38 }), day(iso(29), { restingHr: 76, hrvMs: 31, wristTempC: 36.3 })];
    const alert = bodyAlert(sick, iso(29))!;
    expect(alert).toMatchObject({ level: "alert", date: iso(29), nights: 2 });
    expect(alert.signals.map((s) => `${s.date} ${s.metric}`)).toEqual([
      `${iso(28)} restingHr`,
      `${iso(28)} hrvMs`,
      `${iso(29)} restingHr`,
      `${iso(29)} hrvMs`,
      `${iso(29)} wristTempC`,
    ]);
  });

  it("does not alarm for one night alone, a high pulse alone, or an old episode", () => {
    // One high night with nothing else: the late dinner or the drink.
    expect(bodyAlert([...normal, day(iso(28), { restingHr: 79 })], iso(28))).toBeNull();
    // One high night with a low HRV: worth watching, not an alert.
    expect(bodyAlert([...normal, day(iso(28), { restingHr: 79, hrvMs: 31 })], iso(28))).toMatchObject({ level: "watch", nights: 1 });
    // Two high nights with everything else normal: watch.
    expect(bodyAlert([...normal, day(iso(28), { restingHr: 74, hrvMs: 47 }), day(iso(29), { restingHr: 75, hrvMs: 46 })], iso(29))).toMatchObject({ level: "watch", nights: 2 });
    // The same nights a week later are history.
    const sick = [...normal, day(iso(28), { restingHr: 74, hrvMs: 38 }), day(iso(29), { restingHr: 76, hrvMs: 31 })];
    expect(bodyAlert(sick, iso(36))).toBeNull();
    // Ordinary nights.
    expect(bodyAlert(normal, iso(27))).toBeNull();
  });
});

describe("body signals readiness", () => {
  it("counts the nights of baseline and whether the latest is recent", () => {
    const nights = Array.from({ length: 10 }, (_, i) => day(iso(i), { restingHr: 65 }));
    expect(signalsReadiness(nights, iso(10))).toEqual({ nights: 10, recent: true });
    expect(signalsReadiness(nights, iso(15))).toEqual({ nights: 10, recent: false });
    expect(signalsReadiness([day(iso(0), { hrvMs: 40 })], iso(1))).toEqual({ nights: 0, recent: false });
  });
});
