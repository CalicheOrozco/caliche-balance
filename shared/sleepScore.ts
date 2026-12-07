import type { SleepSummary } from "./health.ts";

/**
 * Caliche Balance's 0 to 100 sleep score, with every part visible, from the night Apple Health sent.
 * It follows the parts and weights of Apple's Sleep Score (watchOS 26), which Apple publishes without
 * its exact formula:
 *
 * - Duration (50 %): 7 to 9 hours for adults (American Academy of Sleep Medicine; National Sleep
 *   Foundation).
 * - Bedtime (30 %): falling asleep near your usual time over the last two weeks (Windred et al.,
 *   Sleep 2024).
 * - Interruptions (20 %): how long and how often you were awake after falling asleep. The National
 *   Sleep Foundation calls 20 minutes awake or less good (Ohayon et al., Sleep Health 2017); the Apple
 *   Watch also counts the short awakenings nobody remembers, so a few are not penalized.
 *
 * Sleep stages are not scored, as in Apple's: they are shown next to the score as information.
 * The slopes between the references are this app's choice, not a clinical standard. Without nights
 * before for a usual time, the bedtime part is left out and the rest re-weighted.
 */

export type SleepPart = "duration" | "regularity" | "interruptions";

export interface SleepPartScore {
  part: SleepPart;
  score: number;
  weight: number;
}

export interface SleepScore {
  score: number;
  parts: SleepPartScore[];
  /** What each part read, for showing next to it. */
  facts: {
    asleepMin: number;
    deepPct: number | null;
    remPct: number | null;
    awakeMin: number | null;
    awakenings: number;
    efficiencyPct: number | null;
    /** Minutes away from the usual bedtime; null with fewer than 3 nights before. */
    bedtimeOffMin: number | null;
    /** Signed: negative is earlier than usual. */
    bedtimeDiffMin: number | null;
    /** The usual bedtime, in minutes after midnight (local). */
    usualBedtimeMin: number | null;
  };
}

const WEIGHTS: Record<SleepPart, number> = { duration: 0.5, regularity: 0.3, interruptions: 0.2 };
/** Nights before this one needed to know the usual bedtime. */
const USUAL_NIGHTS = 3;
/** Nights before this one that make the usual bedtime: with tonight, the last two weeks. */
const BEDTIME_WINDOW = 13;

/** Straight line from (x0, y0) to (x1, y1), clamped to 0..100. */
function ramp(x: number, x0: number, y0: number, x1: number, y1: number): number {
  const y = y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
  return Math.min(Math.max(y, 0), 100);
}

/** 100 from 7 to 9 hours; 0 at 4 hours; down to 60 at 11 hours. */
function durationPart(min: number): number {
  const h = min / 60;
  if (h < 7) return ramp(h, 4, 0, 7, 100);
  if (h <= 9) return 100;
  return ramp(h, 9, 100, 11, 60);
}

/** 100 up to 20 minutes awake and up to 3 awakenings; 0 at 90 minutes or 12 awakenings. */
function interruptionsPart(awakeMin: number | null, awakenings: number): number {
  const often = ramp(awakenings, 3, 100, 12, 0);
  if (awakeMin === null) return often;
  return (ramp(awakeMin, 20, 100, 90, 0) + often) / 2;
}

/**
 * When a night started, in minutes from local noon, so bedtimes on both sides of midnight (23:30
 * and 00:20) come out close together.
 */
export function bedtimeMinutes(iso: string, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(new Date(iso));
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return (hour * 60 + minute + 12 * 60) % (24 * 60);
}

const median = (values: number[]) => {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/** The score of one night, with up to 13 nights before it for the usual bedtime. */
export function sleepScoreOf(night: SleepSummary, before: SleepSummary[], timeZone: string): SleepScore | null {
  if (night.asleepMin <= 0) return null;
  const pct = (min: number | null) => (min === null ? null : (min / night.asleepMin) * 100);
  const deepPct = pct(night.deepMin);
  const remPct = pct(night.remMin);
  const efficiencyPct = night.inBedMin ? Math.min((night.asleepMin / night.inBedMin) * 100, 100) : null;
  const usual = before.slice(-BEDTIME_WINDOW).map((n) => bedtimeMinutes(n.start, timeZone));
  const usualAt = usual.length >= USUAL_NIGHTS ? median(usual) : null;
  const bedtimeDiffMin = usualAt === null ? null : bedtimeMinutes(night.start, timeZone) - usualAt;
  const bedtimeOffMin = bedtimeDiffMin === null ? null : Math.abs(bedtimeDiffMin);
  const usualBedtimeMin = usualAt === null ? null : Math.round(usualAt + 12 * 60) % (24 * 60);

  const scores: Partial<Record<SleepPart, number>> = { duration: durationPart(night.asleepMin) };
  // Within half an hour of the usual time is full marks; three hours off is none.
  if (bedtimeOffMin !== null) scores.regularity = ramp(bedtimeOffMin, 30, 100, 180, 0);
  scores.interruptions = interruptionsPart(night.awakeMin, night.awakenings);

  const used = (Object.keys(scores) as SleepPart[]).filter((p) => scores[p] !== undefined);
  const total = used.reduce((sum, p) => sum + WEIGHTS[p], 0);
  const parts = used.map((part) => ({ part, score: scores[part]!, weight: WEIGHTS[part] / total }));
  return {
    score: Math.round(parts.reduce((sum, p) => sum + p.score * p.weight, 0)),
    parts,
    facts: { asleepMin: night.asleepMin, deepPct, remPct, awakeMin: night.awakeMin, awakenings: night.awakenings, efficiencyPct, bedtimeOffMin, bedtimeDiffMin, usualBedtimeMin },
  };
}
