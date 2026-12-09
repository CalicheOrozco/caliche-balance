import { z } from "zod";

/**
 * Daily data from Apple Health, sent by an iOS Shortcut. Apple Health has no web API: only an app
 * on the iPhone can read it, so the Shortcut reads the day's values and posts them here with the
 * person's own key. This table owns every metric: the API validates against it, the screens label
 * from it, and scripts/build-health-shortcut.ts builds the Shortcut's actions from it.
 */

export interface HealthMetricSpec {
  /** Health type exactly as the Shortcuts "Find Health Samples" menu names it. */
  type: string;
  /** Unit the value is kept in. Health sends the person's preferred unit, converted with UNIT_CONVERSIONS. */
  unit: HealthUnit;
  /** "sum": a day's total; "mean": readings averaged per day. */
  kind: "sum" | "mean";
  /**
   * Ask Health for one value per day ("Group By: Day", with "Fill Missing"), as the owner's own
   * queries on iOS 26 do for every type here. It is turned off only for sound levels, whose
   * grouped value is a sum of decibels rather than an average.
   */
  groupByDay?: boolean;
  /**
   * Written by more than one source (Watch, iPhone, apps like Zepp Life that copy the iPhone's
   * steps). The Health app counts every moment once, but a Shortcut's "Group By: Day" adds every
   * source up. So these come one sample at a time with
   * their source, and the server picks the sources itself (dedupeSources).
   */
  sources?: boolean;
  // Those come one sample at a time, hundreds a day (energy almost every minute): a week of them
  // made the Shortcut run out of memory, so they look back 2 days, enough for a nightly run.
  /** Days back the Shortcut looks; fewer for types with hundreds of readings a day. Defaults to 7. */
  days?: number;
  min: number;
  max: number;
  group: "activity" | "energy" | "heart" | "body";
}

/**
 * The type is the name Shortcuts stores in the file, which is not always the one its menu shows.
 * From queries built on an iPhone with iOS 26 and shared: the menu's "Active Energy", "Resting
 * Energy" and "Exercise Minutes" are stored as "Active Calories", "Resting Calories" and "Exercise
 * Time", and "Stand Minutes" and "Walking Step Length" as "Stand Time" and "Step Length". Where
 * the menu name came back empty but a HealthKit name worked ("Oxygen Saturation", the audio
 * exposures), that one is used.
 *
 * "sum" metrics are a day's total; "mean" metrics are readings averaged per day.
 */
export const HEALTH_METRIC_SPECS = {
  steps: { type: "Steps", unit: "count", kind: "sum", sources: true, days: 2, min: 0, max: 200_000, group: "activity" },
  distanceKm: { type: "Walking + Running Distance", unit: "km", kind: "sum", sources: true, days: 2, min: 0, max: 500, group: "activity" },
  flightsClimbed: { type: "Flights Climbed", unit: "count", kind: "sum", sources: true, days: 2, min: 0, max: 2_000, group: "activity" },
  exerciseMin: { type: "Exercise Time", unit: "min", kind: "sum", min: 0, max: 1_440, group: "activity" },
  standMin: { type: "Stand Time", unit: "min", kind: "sum", min: 0, max: 1_440, group: "activity" },
  walkingSpeedKmh: { type: "Walking Speed", unit: "km/h", kind: "mean", min: 0.5, max: 15, group: "activity" },
  stepLengthCm: { type: "Step Length", unit: "cm", kind: "mean", min: 20, max: 200, group: "activity" },
  walkingAsymmetryPct: { type: "Walking Asymmetry", unit: "%", kind: "mean", min: 0, max: 100, group: "activity" },
  stairSpeedUpMs: { type: "Stair Speed: Up", unit: "m/s", kind: "mean", min: 0.05, max: 3, group: "activity" },
  stairSpeedDownMs: { type: "Stair Speed: Down", unit: "m/s", kind: "mean", min: 0.05, max: 3, group: "activity" },
  activeKcal: { type: "Active Calories", unit: "kcal", kind: "sum", sources: true, days: 2, min: 0, max: 20_000, group: "energy" },
  restingKcal: { type: "Resting Calories", unit: "kcal", kind: "sum", min: 0, max: 10_000, group: "energy" },
  restingHr: { type: "Resting Heart Rate", unit: "count/min", kind: "mean", min: 20, max: 250, group: "heart" },
  hrvMs: { type: "Heart Rate Variability", unit: "ms", kind: "mean", min: 1, max: 500, group: "heart" },
  walkingHr: { type: "Walking Heart Rate Average", unit: "count/min", kind: "mean", min: 30, max: 250, group: "heart" },
  respiratoryRate: { type: "Respiratory Rate", unit: "count/min", kind: "mean", min: 4, max: 60, group: "heart" },
  bloodOxygenPct: { type: "Oxygen Saturation", unit: "%", kind: "mean", min: 50, max: 100, group: "heart" },
  bodyFatPct: { type: "Body Fat Percentage", unit: "%", kind: "mean", min: 2, max: 75, group: "body" },
  bmi: { type: "Body Mass Index", unit: "count", kind: "mean", min: 10, max: 80, group: "body" },
  // The Watch's nightly wrist temperature (Series 8 and later), absolute; what matters is the
  // change against the person's own nights. The Shortcuts name is not confirmed on an iPhone yet:
  // it comes from Health Auto Export (apple_sleeping_wrist_temperature).
  wristTempC: { type: "Sleeping Wrist Temperature", unit: "degC", kind: "mean", min: 30, max: 42, group: "heart" },
  // The Watch's VO2max estimate (Health's "Cardio Fitness"), in mL/kg/min, from outdoor walks, runs
  // and hikes; only some days have one. Comes from Health Auto Export (vo2_max); the Shortcuts name
  // ("VO2 Max", HealthKit's) is not confirmed on an iPhone yet.
  vo2Max: { type: "VO2 Max", unit: "count", kind: "mean", min: 10, max: 90, group: "heart" },
  environmentalSoundDb: { type: "Environmental Audio Exposure", unit: "dBASPL", kind: "mean", groupByDay: false, days: 2, min: 0, max: 140, group: "body" },
  headphoneAudioDb: { type: "Headphone Audio Exposure", unit: "dBASPL", kind: "mean", groupByDay: false, days: 2, min: 0, max: 140, group: "body" },
} as const satisfies Record<string, HealthMetricSpec>;

export type HealthMetric = keyof typeof HEALTH_METRIC_SPECS;
export const HEALTH_METRICS = Object.keys(HEALTH_METRIC_SPECS) as HealthMetric[];

/** Symptoms logged by hand in the Health app; the Shortcut sends the latest one. */
export const HEALTH_SYMPTOMS = { fatigue: "Fatigue", fever: "Fever", nausea: "Nausea", soreThroat: "Sore Throat", lowerBackPain: "Lower Back Pain" } as const;
export type HealthSymptom = keyof typeof HEALTH_SYMPTOMS;
export const HEALTH_SYMPTOM_KEYS = Object.keys(HEALTH_SYMPTOMS) as HealthSymptom[];
/** The JSON field a symptom arrives in, kept apart from the numeric metrics. */
export const symptomField = (s: HealthSymptom) => `symptom_${s}` as const;
/** The JSON field with the day a value belongs to, so the latest day with data can be sent any time. */
export const dateField = (field: string) => `${field}_date` as const;

/**
 * Reads a number as a Shortcut may send it: a JSON number, or text in the iPhone's region format
 * ("8,452", "8.452", "8 452", "1,935 kcal"). Units and spaces are dropped. With both "," and ".",
 * the last one is the decimal mark; one repeated mark separates thousands. A single mark followed
 * by exactly three digits could be either ("1,935" is 1935 in English and 1.935 in Spanish):
 * Shortcuts writes thousands with it, so that reading wins unless it falls outside the metric's
 * range, as "15.234" breaths a minute would, or starts with 0 ("0.045" seconds).
 */
export function parseHealthNumber(value: unknown, range: { min: number; max: number }): unknown {
  if (typeof value !== "string") return value;
  // Tiny readings can come in scientific notation ("4.30102e-06" km).
  if (/^\s*-?\d+(?:\.\d+)?e[+-]?\d+\s*$/i.test(value)) return Number(value);
  const text = value.replace(/[\s  ]/g, "").replace(/[^\d.,-]/g, "");
  if (!/\d/.test(text)) return value;
  const commas = text.split(",").length - 1;
  const dots = text.split(".").length - 1;
  let normalized = text;
  if (commas > 0 && dots > 0) {
    const decimal = text.lastIndexOf(",") > text.lastIndexOf(".") ? "," : ".";
    const grouping = decimal === "," ? "." : ",";
    normalized = text.split(grouping).join("").replace(decimal, ".");
  } else if (commas + dots > 1) {
    normalized = text.replace(/[.,]/g, "");
  } else if (commas + dots === 1) {
    const mark = commas ? "," : ".";
    const after = text.length - text.indexOf(mark) - 1;
    const thousands = Number(text.replace(mark, ""));
    const whole = text.slice(0, text.indexOf(mark)).replace("-", "");
    normalized = after === 3 && /^[1-9]/.test(whole) && thousands >= range.min && thousands <= range.max ? text.replace(mark, "") : text.replace(mark, ".");
  }
  const n = Number(normalized);
  return Number.isFinite(n) ? n : value;
}

export const KM_PER_MI = 1.609344;

export type HealthUnit = "count" | "km" | "min" | "kcal" | "count/min" | "ms" | "%" | "km/h" | "cm" | "m/s" | "dBASPL" | "degC";

/**
 * How to bring each unit Health may report into the metric's own unit. Shortcuts gives values in the
 * person's preferred units (the Health app's choice per type), so the Shortcut sends "<value> <unit>"
 * and the conversion happens here, once. Keys are lowercase without spaces or dots.
 */
const UNIT_CONVERSIONS: Record<HealthUnit, Record<string, (n: number) => number>> = {
  count: {},
  km: { km: (n) => n, mi: (n) => n * KM_PER_MI, m: (n) => n / 1000 },
  min: { min: (n) => n, h: (n) => n * 60, hr: (n) => n * 60, s: (n) => n / 60 },
  kcal: { kcal: (n) => n, cal: (n) => n, kj: (n) => n / 4.184 },
  "count/min": { "count/min": (n) => n, bpm: (n) => n, "count/s": (n) => n * 60 },
  ms: { ms: (n) => n, s: (n) => n * 1000 },
  "%": { "%": (n) => n },
  "km/h": { "km/hr": (n) => n, "km/h": (n) => n, "mi/hr": (n) => n * KM_PER_MI, "mi/h": (n) => n * KM_PER_MI, "m/s": (n) => n * 3.6 },
  cm: { cm: (n) => n, m: (n) => n * 100, in: (n) => n * 2.54 },
  "m/s": { "m/s": (n) => n, "km/hr": (n) => n / 3.6, "km/h": (n) => n / 3.6, "ft/s": (n) => n * 0.3048 },
  dBASPL: { dbaspl: (n) => n, db: (n) => n },
  degC: { degc: (n) => n, "°c": (n) => n, c: (n) => n, degf: (n) => ((n - 32) * 5) / 9, "°f": (n) => ((n - 32) * 5) / 9, f: (n) => ((n - 32) * 5) / 9 },
};

/**
 * Reads "<number> <unit>" in the metric's unit. A unit that is missing, or not one this metric can
 * come in (like "count" for steps), leaves the number as is; the range check still applies.
 */
export function parseHealthValue(value: unknown, spec: Pick<HealthMetricSpec, "unit" | "min" | "max">): unknown {
  if (typeof value !== "string") return value;
  const match = /^\s*(-?[\d.,\s\u00a0\u202f]*\d(?:e[+-]?\d+)?)\s*(.*)$/i.exec(value);
  if (!match) return value;
  const n = parseHealthNumber(match[1] ?? "", spec);
  if (typeof n !== "number") return value;
  const unit = (match[2] ?? "").toLowerCase().replace(/[\s.]/g, "");
  const convert = UNIT_CONVERSIONS[spec.unit][unit];
  return convert ? convert(n) : n;
}

/** A metric the Shortcut found no samples for arrives as empty text: that is "no data", not an error. */
const metric = (spec: HealthMetricSpec) =>
  z
    .preprocess(
      (v) => (typeof v === "string" && v.trim() === "" ? null : parseHealthValue(v, spec)),
      z.number().min(spec.min).max(spec.max).nullable(),
    )
    .optional();

// ---- Sleep ----------------------------------------------------------------------------------

export type SleepStage = "inBed" | "awake" | "core" | "deep" | "rem" | "asleep";

export interface SleepSummary {
  /** Time asleep in any stage, overlaps between devices counted once. */
  asleepMin: number;
  inBedMin: number | null;
  deepMin: number | null;
  coreMin: number | null;
  remMin: number | null;
  awakeMin: number | null;
  /** Times awake between falling asleep and waking up. */
  awakenings: number;
  /** Fell asleep / woke up (ISO), from the asleep stages or, without them, time in bed. */
  start: string;
  end: string;
  /**
   * The night stage by stage, in time order, without overlaps: what the sleep chart draws. Missing
   * on nights saved before it existed.
   */
  segments?: SleepSegment[];
  /**
   * Each sleep of the day when there was more than one (a short night and a nap), as the Health app
   * adds them up; missing when there was only one.
   */
  sessions?: { start: string; end: string; asleepMin: number }[];
}

export interface SleepSegment {
  stage: "awake" | "rem" | "core" | "deep" | "asleep";
  start: string;
  end: string;
}

/** Awake time just before falling asleep or after waking up still shows on the chart. */
const SEGMENT_MARGIN_MS = 30 * 60 * 1000;

/**
 * One stage at a time from falling asleep to waking up: the Watch's stages (or, without them, the
 * iPhone's "Asleep") and the awake moments, each a union of intervals, then clipped so no two
 * overlap (the earlier one keeps the time).
 */
function segmentsOf(byStage: (s: SleepStage) => Interval[], hasStages: boolean, start: number, end: number): SleepSegment[] {
  const kinds: SleepSegment["stage"][] = hasStages ? ["deep", "core", "rem", "awake"] : ["asleep", "awake"];
  const all = kinds
    .flatMap((stage) => merge(byStage(stage)).map(([s, e]) => ({ stage, s, e })))
    .filter((x) => x.e > start - SEGMENT_MARGIN_MS && x.s < end + SEGMENT_MARGIN_MS)
    .sort((a, b) => a.s - b.s);
  const out: { stage: SleepSegment["stage"]; s: number; e: number }[] = [];
  for (const x of all) {
    const from = Math.max(x.s, out.at(-1)?.e ?? -Infinity);
    if (x.e > from) out.push({ stage: x.stage, s: from, e: x.e });
  }
  return out.map((x) => ({ stage: x.stage, start: new Date(x.s).toISOString(), end: new Date(x.e).toISOString() }));
}

/** Sleep values as Health reports them, in English or Spanish. */
export function sleepStage(value: string): SleepStage | null {
  const v = value.trim().toLowerCase();
  if (/in bed|en cama/.test(v)) return "inBed";
  if (/awake|despiert/.test(v)) return "awake";
  if (/deep|profund/.test(v)) return "deep";
  if (/\brem\b/.test(v)) return "rem";
  if (/core|n[uú]cleo|b[aá]sico|ligero|light/.test(v)) return "core";
  if (/asleep|dormid|unspecified/.test(v)) return "asleep";
  return null;
}

type Interval = [number, number];

function merge(intervals: Interval[]): Interval[] {
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  const out: Interval[] = [];
  for (const [s, e] of sorted) {
    const last = out[out.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

const minutes = (intervals: Interval[]) => merge(intervals).reduce((sum, [s, e]) => sum + (e - s), 0) / 60_000;

type SleepSample = { stage: SleepStage; start: number; end: number };

/**
 * Adds up the day's sleep from the samples, one per line as "start|end|value" with ISO dates. An
 * iPhone and an Apple Watch can record the same minutes, so every stage is a union of intervals,
 * never a plain sum. Samples more than 2 hours apart are separate sleeps (a short night and a nap):
 * each is read on its own (a nap the iPhone recorded has no stages, the night the Watch recorded
 * does) and then they are added up, as the Health app does. Lines that cannot be read are skipped.
 */
export function summarizeSleep(text: string): SleepSummary | null {
  const samples: SleepSample[] = [];
  for (const line of text.split(/\r?\n/)) {
    const [startText, endText, ...rest] = line.split("|");
    const stage = sleepStage(rest.join("|"));
    const start = Date.parse(startText?.trim() ?? "");
    const end = Date.parse(endText?.trim() ?? "");
    if (!stage || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    samples.push({ stage, start, end });
  }
  samples.sort((a, b) => a.start - b.start);
  const groups: SleepSample[][] = [];
  let lastEnd = -Infinity;
  for (const s of samples) {
    if (s.start - lastEnd > SLEEP_GAP_MS) groups.push([]);
    groups[groups.length - 1]!.push(s);
    lastEnd = Math.max(lastEnd, s.end);
  }
  const sleeps = groups.map(summarizeOneSleep).filter((s): s is SleepSummary => s !== null);
  if (sleeps.length <= 1) return sleeps[0] ?? null;
  const sum = (pick: (s: SleepSummary) => number | null) => {
    const values = sleeps.map(pick).filter((v): v is number => v !== null);
    return values.length ? values.reduce((a, b) => a + b, 0) : null;
  };
  return {
    asleepMin: sum((s) => s.asleepMin) ?? 0,
    inBedMin: sum((s) => s.inBedMin),
    deepMin: sum((s) => s.deepMin),
    coreMin: sum((s) => s.coreMin),
    remMin: sum((s) => s.remMin),
    awakeMin: sum((s) => s.awakeMin),
    awakenings: sum((s) => s.awakenings) ?? 0,
    start: sleeps[0]!.start,
    end: sleeps.at(-1)!.end,
    segments: sleeps.flatMap((s) => s.segments ?? []),
    sessions: sleeps.map((s) => ({ start: s.start, end: s.end, asleepMin: s.asleepMin })),
  };
}

/** One sleep: its stages, awakenings, and when it started and ended. */
function summarizeOneSleep(samples: SleepSample[]): SleepSummary | null {
  const byStage = new Map<SleepStage, Interval[]>();
  for (const { stage, start, end } of samples) byStage.set(stage, [...(byStage.get(stage) ?? []), [start, end]]);
  const get = (s: SleepStage) => byStage.get(s) ?? [];
  // The Watch's stages are the measurement; the iPhone's plain "Asleep" estimate would paper over
  // the awakenings the Watch recorded, so it only counts on nights without stages.
  const hasStages = get("core").length + get("deep").length + get("rem").length > 0;
  const asleep = hasStages ? [...get("core"), ...get("deep"), ...get("rem")] : get("asleep");
  const span = asleep.length ? asleep : get("inBed");
  if (span.length === 0) return null;
  const start = Math.min(...span.map((i) => i[0]));
  const end = Math.max(...span.map((i) => i[1]));
  const stageMin = (s: SleepStage) => (hasStages ? Math.round(minutes(get(s))) : null);
  const awakenings = merge(get("awake")).filter(([s, e]) => s > start && e < end).length;
  return {
    asleepMin: Math.round(minutes(asleep)),
    inBedMin: get("inBed").length ? Math.round(minutes(get("inBed"))) : null,
    deepMin: stageMin("deep"),
    coreMin: stageMin("core"),
    remMin: stageMin("rem"),
    awakeMin: get("awake").length ? Math.round(minutes(get("awake"))) : hasStages ? 0 : null,
    awakenings,
    start: new Date(start).toISOString(),
    end: new Date(end).toISOString(),
    segments: segmentsOf(get, hasStages, start, end),
  };
}

/** Readings more than this apart belong to different sleeps (a night and a nap, or two nights). */
const SLEEP_GAP_MS = 2 * 60 * 60 * 1000;

/**
 * Splits the sleep lines into sleeps and files each on the day it ended (the wake-up date in the
 * iPhone's time zone). Every sleep that ended the same day goes together, as the Health app counts
 * them: a short night and an afternoon nap make that day's sleep. The oldest day is dropped when
 * there are several, because the search window usually starts in the middle of that night.
 */
export function sleepNights(text: string): Map<string, string> {
  const rows = text
    .split(/\r?\n/)
    .map((line) => {
      const [startText = "", endText = ""] = line.split("|");
      return { line, start: Date.parse(startText.trim()), end: Date.parse(endText.trim()), day: shortcutDay(endText) };
    })
    .filter((r) => Number.isFinite(r.start) && Number.isFinite(r.end) && r.end > r.start && r.day)
    .sort((a, b) => a.start - b.start);
  const sleeps: (typeof rows)[] = [];
  let lastEnd = -Infinity;
  for (const r of rows) {
    if (r.start - lastEnd > SLEEP_GAP_MS) sleeps.push([]);
    sleeps[sleeps.length - 1]!.push(r);
    lastEnd = Math.max(lastEnd, r.end);
  }
  const byDay = new Map<string, string[]>();
  for (const sleep of sleeps) {
    const day = sleep.reduce((a, b) => (b.end > a.end ? b : a)).day!;
    byDay.set(day, [...(byDay.get(day) ?? []), ...sleep.map((r) => r.line)]);
  }
  const days = [...byDay.keys()].sort();
  if (days.length > 1) byDay.delete(days[0]!);
  return new Map([...byDay].map(([day, lines]) => [day, lines.join("\n")]));
}

// ---- Input --------------------------------------------------------------------------------

const metricShape = Object.fromEntries(HEALTH_METRICS.map((m) => [m, metric(HEALTH_METRIC_SPECS[m])])) as {
  [K in HealthMetric]: ReturnType<typeof metric>;
};
const symptomShape = Object.fromEntries(
  HEALTH_SYMPTOM_KEYS.map((s) => [symptomField(s), z.string().max(40).nullable().optional()]),
) as { [K in HealthSymptom as `symptom_${K}`]: z.ZodOptional<z.ZodNullable<z.ZodString>> };

/** Symptom values that mean it was not there. */
const NOT_PRESENT = /^(|not present|no presente|ausente)$/i;

/**
 * One day. The date is the person's local day; left out, it is today in their time zone. Values may
 * carry their unit ("3.1 mi"), which is converted to the metric's own.
 */
export const healthDaySchema = z
  .object({
    date: z.iso.date().optional(),
    ...metricShape,
    /** Sleep samples as "start|end|value" lines. */
    sleep: z.string().max(200_000).nullable().optional(),
    ...symptomShape,
  })
  .transform(({ sleep, ...rest }) => {
    const values = Object.fromEntries(HEALTH_METRICS.filter((m) => rest[m] !== undefined).map((m) => [m, rest[m]])) as Partial<Record<HealthMetric, number | null>>;
    const symptoms = Object.fromEntries(
      HEALTH_SYMPTOM_KEYS.flatMap((s) => {
        const v = rest[symptomField(s)]?.trim() ?? "";
        return NOT_PRESENT.test(v) ? [] : [[s, v]];
      }),
    ) as Partial<Record<HealthSymptom, string>>;
    return {
      date: rest.date,
      values,
      sleep: typeof sleep === "string" && sleep.trim() ? summarizeSleep(sleep) : undefined,
      symptoms,
    };
  })
  .refine(
    (d) => Object.values(d.values).some((v) => v !== null && v !== undefined) || d.sleep || Object.keys(d.symptoms).length > 0,
    { message: "health-empty" },
  );

/** "2026-10-19T00:00:00-06:00" from the Shortcut is already in the iPhone's time zone: its date part is the day. */
const shortcutDay = (value: unknown) => (typeof value === "string" ? /^\d{4}-\d{2}-\d{2}/.exec(value.trim())?.[0] : undefined);
const isEmpty = (value: unknown) => value === null || (typeof value === "string" && value.trim() === "");

/**
 * The Shortcut sends each field as lines, one per item it found: "day|value|unit" for a metric
 * (one line per day, added up by Health), "when|value" for a symptom, and "start|end|stage" for
 * sleep. Values are filed on the day in their own date, so today without data yet, or days missed
 * by earlier runs, are no problem. A night goes on the day you woke up. A plain value (from a
 * hand-built Shortcut) goes on "<field>_date", "date" or today. Values with no data, and fields that
 * are not data (like "shortcutVersion"), are skipped.
 */
const DATA_FIELDS = new Set<string>([...HEALTH_METRICS, ...HEALTH_SYMPTOM_KEYS.map(symptomField), "sleep"]);

const HOUR_MS = 60 * 60 * 1000;

/** The Apple Watch and the iPhone measure; other apps (Zepp Life) mostly copy what the iPhone measured. */
const isAppleDevice = (source: string) => /watch|iphone/i.test(source);

/**
 * A day's total from samples of several sources, counting every hour once, close to what the Health
 * app shows: each hour takes the Watch or the iPhone, whichever recorded more, and sources are never
 * added together. So the Watch counts while it is worn and the iPhone still counts a walk made
 * without it. Other apps count only in hours with nothing from either: Zepp Life copies the
 * iPhone's steps, sometimes an hour off. A sample that runs over several hours is split by time.
 */
export function dedupeSources(samples: { start: number; end: number; value: number; source: string }[]): number {
  const byHour = new Map<number, Map<string, number>>();
  const add = (hour: number, source: string, value: number) => {
    const sources = byHour.get(hour) ?? new Map<string, number>();
    sources.set(source, (sources.get(source) ?? 0) + value);
    byHour.set(hour, sources);
  };
  for (const s of samples) {
    if (s.end <= s.start) {
      add(Math.floor(s.start / HOUR_MS), s.source, s.value);
      continue;
    }
    for (let h = Math.floor(s.start / HOUR_MS); h * HOUR_MS < s.end; h++) {
      const inHour = Math.min(s.end, (h + 1) * HOUR_MS) - Math.max(s.start, h * HOUR_MS);
      add(h, s.source, (s.value * inHour) / (s.end - s.start));
    }
  }
  return [...byHour.values()].reduce((sum, sources) => {
    const apple = [...sources].filter(([source]) => isAppleDevice(source)).map(([, value]) => value);
    return sum + Math.max(...(apple.length ? apple : sources.values()));
  }, 0);
}

/**
 * One value per day from a metric's "day|value|unit" lines: the day's total for "sum" metrics, the
 * average of its readings for "mean" ones. A line that cannot be read is passed on as text so the
 * day reports it. Skipped: groups for a day that has not started ("tomorrow|0"), the 0 that "Fill
 * Missing" puts on days without data (its group starts exactly at midnight, a real one at the day's
 * first sample), and any 0 where 0 cannot be a real value (a pulse).
 */
function metricByDay(spec: HealthMetricSpec, rows: string[][], now: number): Map<string, number | string> {
  // One sample per line with its source: "start|end|value|unit|source".
  if (rows.some((r) => r.length >= 5)) return sourcedByDay(spec, rows, now);
  const byDay = new Map<string, number[]>();
  const out = new Map<string, number | string>();
  for (const [when = "", amount = "", unit = ""] of rows) {
    const day = shortcutDay(when);
    if (!day || isEmpty(amount) || Date.parse(when) > now) continue;
    const value = parseHealthValue(`${amount} ${unit}`.trim(), spec);
    if (typeof value !== "number") {
      out.set(day, `${amount} ${unit}`.trim());
      continue;
    }
    // "Fill Missing" groups start exactly at midnight; a real day's group starts at its first sample.
    const filled = value === 0 && /T00:00:00(?:\.0+)?(?:Z|[+-]\d\d:?\d\d)?$/.test(when.trim());
    if (filled || (value === 0 && spec.min > 0)) continue;
    byDay.set(day, [...(byDay.get(day) ?? []), value]);
  }
  for (const [day, values] of byDay) {
    if (out.has(day)) continue;
    const total = values.reduce((a, b) => a + b, 0);
    out.set(day, spec.kind === "sum" ? total : Math.round((total / values.length) * 100) / 100);
  }
  return out;
}

/**
 * A day's total from single samples with their source ("start|end|value|unit|source"), each filed
 * on the day it started, every hour counted once (dedupeSources).
 */
function sourcedByDay(spec: HealthMetricSpec, rows: string[][], now: number): Map<string, number | string> {
  const byDay = new Map<string, Parameters<typeof dedupeSources>[0]>();
  const out = new Map<string, number | string>();
  // One sample is minutes long: "1,234" kcal or km in it is 1.234, never a thousand; counts (steps)
  // are whole numbers, so there it is a thousand.
  const sample = spec.unit === "count" ? spec : { ...spec, max: spec.max / 20 };
  for (const [startText = "", endText = "", amount = "", unit = "", source = ""] of rows) {
    const day = shortcutDay(startText);
    const start = Date.parse(startText);
    const end = Date.parse(endText);
    if (!day || isEmpty(amount) || !Number.isFinite(start) || start > now) continue;
    const value = parseHealthValue(`${amount} ${unit}`.trim(), sample);
    if (typeof value !== "number") {
      out.set(day, `${amount} ${unit}`.trim());
      continue;
    }
    byDay.set(day, [...(byDay.get(day) ?? []), { start, end: Number.isFinite(end) ? end : start, value, source }]);
  }
  for (const [day, samples] of byDay) if (!out.has(day)) out.set(day, Math.round(dedupeSources(samples) * 100) / 100);
  return out;
}

/** The columns each kind of field can come in, in the order their lines put them. */
const COLUMNS = {
  metric: ["start", "value", "unit"],
  sourced: ["start", "end", "value", "unit", "source"],
  symptom: ["start", "value"],
  sleep: ["start", "end", "value"],
} as const;

/**
 * Fields with hundreds of samples (the ones with sources) come as columns, one text per property
 * ("steps__start", "steps__end", "steps__value", "steps__unit", "steps__source"), each with one item
 * per line in the same order; old copies of the year Shortcuts sent "start", "value" and "unit".
 * They are zipped back into lines here, so everything after reads one format.
 */
function zipColumns(body: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) if (!key.includes("__")) out[key] = value;
  const symptomKeys = new Set<string>(HEALTH_SYMPTOM_KEYS.map(symptomField));
  for (const key of DATA_FIELDS) {
    const cols = COLUMNS[key === "sleep" ? "sleep" : symptomKeys.has(key) ? "symptom" : typeof body[`${key}__source`] === "string" ? "sourced" : "metric"];
    const lists = cols.map((c) => body[`${key}__${c}`]);
    if (!lists.some((l) => typeof l === "string")) continue;
    const rows = lists.map((l) => (typeof l === "string" ? l.split(/\r?\n/) : []));
    const count = Math.max(...rows.map((r) => r.length));
    out[key] = Array.from({ length: count }, (_, i) => rows.map((r) => (r[i] ?? "").trim()).join("|")).join("\n");
  }
  return out;
}

function splitByDate(body: Record<string, unknown>, now: number): Record<string, unknown>[] {
  const days = new Map<string, Record<string, unknown>>();
  const put = (date: unknown, key: string, value: unknown) => {
    const id = typeof date === "string" ? date : "";
    const day = days.get(id) ?? (date === undefined ? {} : { date });
    day[key] = value;
    days.set(id, day);
  };
  const symptomKeys = new Set<string>(HEALTH_SYMPTOM_KEYS.map(symptomField));
  for (const [key, value] of Object.entries(body)) {
    if (!DATA_FIELDS.has(key) || isEmpty(value)) continue;
    const rows = typeof value === "string" && value.includes("|") ? value.split(/\r?\n/).map((l) => l.split("|").map((p) => p.trim())) : null;
    if (!rows) {
      put(shortcutDay(body[dateField(key)]) ?? body.date, key, value);
    } else if (key === "sleep") {
      // Each night on the day you woke up; several nights fill in missed days.
      for (const [day, night] of sleepNights(value as string)) put(day, key, night);
    } else if (symptomKeys.has(key)) {
      // The latest one logged each day.
      for (const [when = "", ...rest] of [...rows].sort((a, b) => (a[0] ?? "").localeCompare(b[0] ?? ""))) {
        if (shortcutDay(when) && !isEmpty(rest.join("|"))) put(shortcutDay(when), key, rest.join("|"));
      }
    } else {
      for (const [day, value] of metricByDay(HEALTH_METRIC_SPECS[key as HealthMetric], rows, now)) put(day, key, value);
    }
  }
  return days.size ? [...days.values()] : [body.date === undefined ? {} : { date: body.date }];
}

const MAX_DAYS_PER_SEND = 31;

/**
 * Reads a send from the Shortcut: one flat set of values (split by their dates), or several days as
 * { days: [...] } to fill in missed ones. Whatever is valid is kept: a value out of range is
 * reported and left out, and a day left with nothing is skipped, so one bad value or an empty night
 * never throws away the rest. "health-empty" is reported only when nothing at all could be read.
 */
export function readHealthSend(body: unknown, now = Date.now()): { days: HealthDayInput[]; problems: HealthProblem[] } {
  const isObject = body !== null && typeof body === "object" && !Array.isArray(body);
  const listed = isObject && "days" in body ? (body as { days: unknown }).days : undefined;
  if (!isObject || (listed !== undefined && (!Array.isArray(listed) || listed.length < 1 || listed.length > MAX_DAYS_PER_SEND))) {
    return { days: [], problems: [{ path: listed === undefined ? "" : "days", code: "invalid" }] };
  }
  const raw = (listed as unknown[] | undefined) ?? splitByDate(zipColumns(body as Record<string, unknown>), now);
  const days: HealthDayInput[] = [];
  const problems: HealthProblem[] = [];
  const empty: HealthProblem[] = [];
  raw.forEach((rawDay, i) => {
    const first = healthDaySchema.safeParse(rawDay, { reportInput: true });
    if (first.success) return void days.push(first.data);
    // Leave out the values that were rejected and read the day again.
    const rejected = first.error.issues.filter((issue) => typeof issue.path[0] === "string");
    for (const issue of rejected) problems.push(problemOf(issue, i));
    const kept =
      rejected.length && rawDay !== null && typeof rawDay === "object"
        ? healthDaySchema.safeParse(Object.fromEntries(Object.entries(rawDay).filter(([key]) => !rejected.some((issue) => issue.path[0] === key))))
        : first;
    if (kept.success) return void days.push(kept.data);
    for (const issue of kept.error.issues.filter((issue) => !rejected.includes(issue))) {
      (issue.message === "health-empty" ? empty : problems).push(problemOf(issue, i));
    }
  });
  return { days, problems: days.length ? problems : [...problems, ...empty] };
}

function problemOf(issue: z.core.$ZodIssue, day: number): HealthProblem {
  const received = issue.input;
  return {
    path: ["days", day, ...issue.path].join("."),
    code: issue.message,
    ...(typeof received === "string" ? { received: received.slice(0, 200) } : typeof received === "number" ? { received } : {}),
  };
}

export type HealthDayInput = z.output<typeof healthDaySchema>;

/** The Shortcut's version, sent as text; anything else reads as an old copy. */
export function shortcutVersionOf(body: unknown): number | null {
  const raw = body !== null && typeof body === "object" ? (body as Record<string, unknown>).shortcutVersion : undefined;
  const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw.trim()) : Number.NaN;
  return Number.isInteger(n) && n > 0 ? n : null;
}

// ---- Output -------------------------------------------------------------------------------

export type HealthDayDto = { date: string; sleep: SleepSummary | null; symptoms: Partial<Record<HealthSymptom, string>> } & Record<
  HealthMetric,
  number | null
>;

/**
 * Version of the Shortcut in public/shortcuts, sent with every run so Settings can tell an old copy
 * from the current one. Bump it whenever scripts/build-health-shortcut.ts changes what it sends.
 * Copies from before versions existed send none.
 */
export const HEALTH_SHORTCUT_VERSION = 17;

// ---- What the Shortcut sends ---------------------------------------------------------------

/** What the person can turn on or off in Settings: every metric, symptoms (all together) and sleep. */
export type HealthPart = HealthMetric | "symptoms" | "sleep";
export const HEALTH_PARTS: HealthPart[] = [...HEALTH_METRICS, "symptoms", "sleep"];

export const healthPartsSchema = z.object({
  exclude: z.array(z.enum(HEALTH_PARTS as [HealthPart, ...HealthPart[]])).max(HEALTH_PARTS.length),
});

/**
 * What the Shortcut reads before it starts, from /api/apple-health/parts: the parts that are on,
 * between commas (",steps,sleep,"), so each "If text contains ,steps," matches only its own name.
 */
export const partsLine = (exclude: readonly string[]) => `,${HEALTH_PARTS.filter((p) => !exclude.includes(p)).join(",")},`;

/** The part a field of a send belongs to: "steps__value" and "steps_date" to steps, every symptom to symptoms. */
function partOfField(key: string): HealthPart | null {
  const name = key.split("__")[0]!.replace(/_date$/, "");
  if (name.startsWith("symptom_")) return "symptoms";
  return (HEALTH_PARTS as string[]).includes(name) ? (name as HealthPart) : null;
}

/** A send without the parts that are off, so an older copy of the Shortcut cannot save them either. */
export function withoutParts(body: unknown, exclude: readonly string[]): unknown {
  if (!exclude.length || body === null || typeof body !== "object" || Array.isArray(body)) return body;
  const keep = (o: object) => Object.fromEntries(Object.entries(o).filter(([key]) => !exclude.includes(partOfField(key) ?? "")));
  const days = (body as { days?: unknown }).days;
  return Array.isArray(days)
    ? { ...body, days: days.map((d: unknown) => (d !== null && typeof d === "object" && !Array.isArray(d) ? keep(d) : d)) }
    : keep(body);
}

/** A problem with one field of a run, with what the Shortcut sent for it. */
export interface HealthProblem {
  path: string;
  code: string;
  received?: string | number;
}

/** What the last run of the Shortcut (or Health Auto Export) sent and what came of it. */
export interface HealthAttempt {
  at: string;
  /** null for copies of the Shortcut from before versions existed, and for Health Auto Export. */
  version: number | null;
  /** What sent it; runs saved before Health Auto Export was supported have none (the Shortcut). */
  source?: "shortcut" | "autoExport";
  ok: boolean;
  /** Days saved and how many values each one got. */
  saved: { date: string; count: number }[];
  /** Values left out (or, when nothing was saved, why). */
  problems: HealthProblem[];
  /** Gym sessions made from Apple Health workouts (Health Auto Export). */
  workouts?: number;
  /** The send as it arrived (JSON, cut at 20,000 characters). */
  received: string;
}

/** The person's key, shown once when made; only when it was made and what arrived last are kept. */
export interface AppleHealthStatus {
  since: string;
  lastSyncAt: string | null;
  lastAttempt: HealthAttempt | null;
}

/** Averages over the given days, skipping days without that metric. */
export function healthAverages(days: HealthDayDto[]): Record<HealthMetric | "sleepMin", number | null> {
  const avg = (values: (number | null | undefined)[]) => {
    const present = values.filter((v): v is number => typeof v === "number");
    return present.length ? present.reduce((a, b) => a + b, 0) / present.length : null;
  };
  return {
    ...(Object.fromEntries(HEALTH_METRICS.map((m) => [m, avg(days.map((d) => d[m]))])) as Record<HealthMetric, number | null>),
    sleepMin: avg(days.map((d) => d.sleep?.asleepMin)),
  };
}
