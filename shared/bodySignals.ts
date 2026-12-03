import type { HealthDayDto } from "./health.ts";

/*
 * An early warning that the body may be fighting something, from the Watch's nightly numbers. It
 * follows what studies with wearables found:
 * - Mishra et al., Nature Biomedical Engineering 2020, and Alavi et al., Nature Medicine 2022
 *   (Stanford): resting heart rate above the person's own baseline flagged COVID-19 before or at
 *   symptom onset in most cases, and also rose with vaccines and other stressors.
 * - Hirten et al., JMIR 2021 (Mount Sinai, Apple Watch): HRV dropped up to 7 days before a
 *   positive test.
 * - Mason et al., Scientific Reports 2022 (TemPredict): skin temperature rose with infection.
 * One number off is common (alcohol, a short night, a late dinner, a hard workout, stress), so it
 * asks for several signals together: resting heart rate high two nights in a row and HRV, breathing
 * or wrist temperature off too. It does not diagnose anything.
 */

export const SIGNAL_METRICS = ["restingHr", "hrvMs", "respiratoryRate", "wristTempC"] as const;
export type SignalMetric = (typeof SIGNAL_METRICS)[number];

/** Days of baseline before the nights being checked. */
export const BASELINE_DAYS = 28;
/** Fewer days than this with a value is no baseline yet. */
export const MIN_BASELINE = 14;
/**
 * The smallest spread allowed, so a very steady baseline does not turn noise into an alarm: 2 bpm,
 * 4 ms, 0.4 breaths a minute, 0.15 °C.
 */
const MIN_SPREAD: Record<SignalMetric, number> = { restingHr: 2, hrvMs: 4, respiratoryRate: 0.4, wristTempC: 0.15 };
/** How far from normal, in spreads, counts: up for pulse, breathing and temperature, down for HRV. */
const THRESHOLD: Record<SignalMetric, number> = { restingHr: 2, hrvMs: -1.5, respiratoryRate: 1.5, wristTempC: 2 };

export interface Baseline {
  median: number;
  /** Median absolute deviation × 1.4826 (a standard deviation that one odd night does not move). */
  spread: number;
  count: number;
}

export interface Signal {
  metric: SignalMetric;
  date: string;
  value: number;
  baseline: number;
  /** Spreads away from the baseline. */
  z: number;
}

export interface BodyAlert {
  /** "alert": pulse high two nights or more with another signal; "watch": one night with two signals. */
  level: "alert" | "watch";
  /** The latest night checked. */
  date: string;
  /** Nights in a row with the resting heart rate high. */
  nights: number;
  /** Every signal off on those nights. */
  signals: Signal[];
}

const median = (values: number[]) => {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};

const DAY_MS = 86_400_000;
const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY_MS;

/** The person's normal for a metric over the 28 days before `date` (not counting it). */
export function baselineOf(days: HealthDayDto[], metric: SignalMetric, date: string): Baseline | null {
  const end = dayNumber(date);
  const values = days.flatMap((d) => {
    const n = dayNumber(d.date);
    const v = d[metric];
    return n < end && n >= end - BASELINE_DAYS && typeof v === "number" ? [v] : [];
  });
  if (values.length < MIN_BASELINE) return null;
  const m = median(values);
  const mad = median(values.map((v) => Math.abs(v - m))) * 1.4826;
  return { median: m, spread: Math.max(mad, MIN_SPREAD[metric]), count: values.length };
}

/**
 * Whether the check can run: nights with a resting heart rate in the 28 days before today (it
 * needs MIN_BASELINE), and whether the latest one is recent enough (two days) to be checked.
 */
export function signalsReadiness(days: HealthDayDto[], today: string): { nights: number; recent: boolean } {
  const end = dayNumber(today);
  const withPulse = days.filter((d) => typeof d.restingHr === "number").map((d) => dayNumber(d.date));
  return {
    nights: withPulse.filter((n) => n < end && n >= end - BASELINE_DAYS).length,
    recent: withPulse.some((n) => n <= end && end - n <= 2),
  };
}

/** The signals that are off on one night, against the normal before the run of nights being checked. */
function signalsOn(days: HealthDayDto[], day: HealthDayDto, baselineDate: string): Signal[] {
  return SIGNAL_METRICS.flatMap((metric) => {
    const value = day[metric];
    const base = typeof value === "number" ? baselineOf(days, metric, baselineDate) : null;
    if (typeof value !== "number" || !base) return [];
    const z = (value - base.median) / base.spread;
    const off = THRESHOLD[metric] < 0 ? z <= THRESHOLD[metric] : z >= THRESHOLD[metric];
    return off ? [{ metric, date: day.date, value, baseline: Math.round(base.median * 100) / 100, z: Math.round(z * 10) / 10 }] : [];
  });
}

/**
 * Whether the latest nights look like the body fighting something. Only nights up to two days
 * before `today` count, so an old episode does not keep showing. The baseline is the 28 days before
 * the run of nights checked, so the nights themselves do not move it.
 */
export function bodyAlert(days: HealthDayDto[], today: string): BodyAlert | null {
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  const withPulse = sorted.filter((d) => typeof d.restingHr === "number");
  const latest = withPulse[withPulse.length - 1];
  if (!latest || dayNumber(today) - dayNumber(latest.date) > 2) return null;

  // Nights in a row (no gaps) ending at the latest, checked against the normal before the first.
  const run: HealthDayDto[] = [latest];
  for (let i = withPulse.length - 2; i >= 0 && run.length < 7; i--) {
    if (dayNumber(run[0]!.date) - dayNumber(withPulse[i]!.date) !== 1) break;
    run.unshift(withPulse[i]!);
  }
  // Walk back from the latest while the pulse stays high, against the baseline before that streak.
  let start = run.length - 1;
  const highOn = (i: number) => signalsOn(sorted, run[i]!, run[i]!.date).some((s) => s.metric === "restingHr");
  if (!highOn(start)) {
    const one = signalsOn(sorted, latest, latest.date);
    return one.length >= 2 ? { level: "watch", date: latest.date, nights: 0, signals: one } : null;
  }
  while (start > 0 && highOn(start - 1)) start--;
  const streak = run.slice(start);
  const baseDate = streak[0]!.date;
  const signals = streak.flatMap((d) => signalsOn(sorted, d, baseDate));
  const others = signals.some((s) => s.metric !== "restingHr");
  if (streak.length >= 2 && others) return { level: "alert", date: latest.date, nights: streak.length, signals };
  if (others || streak.length >= 2) return { level: "watch", date: latest.date, nights: streak.length, signals };
  return null;
}
