import { z } from "zod";
import { ageAt, bodyFatBands } from "./reference.ts";
import { CM_PER_IN, parseDecimal } from "./schemas.ts";

/*
 * Body measures taken by hand: circumferences with a tape and the suprailiac skinfold with a
 * caliper. Each time the person measures is one record with its own date, separate from the
 * weigh-ins. They give two estimates of body fat to compare with the scale's: the US Navy formula
 * (waist, neck and height; women also hip) and the one-site caliper chart.
 */

/** Measured with a tape, in cm or in. */
export const TAPE_KEYS = ["waist", "neck", "chest", "arm", "thigh", "hip"] as const;
export type TapeKey = (typeof TAPE_KEYS)[number];
export type MeasureKey = TapeKey | "suprailiac";
export const MEASURE_KEYS: readonly MeasureKey[] = [...TAPE_KEYS, "suprailiac"];

/** Plausible range of each circumference in cm, for an adult. */
export const TAPE_RANGE_CM: Record<TapeKey, [number, number]> = {
  waist: [40, 250],
  neck: [20, 80],
  chest: [50, 220],
  arm: [15, 90],
  thigh: [25, 160],
  hip: [50, 220],
};
export const SUPRAILIAC_RANGE_MM: [number, number] = [1, 80];
export const BODY_MEASURE_NOTE_MAX = 280;

const value = z.preprocess(parseDecimal, z.number().positive().max(1000)).nullable().optional();

export const bodyMeasureInputSchema = z
  .object({
    measuredAt: z.iso.datetime({ offset: true }),
    unit: z.enum(["cm", "in"]).default("cm"),
    waist: value,
    neck: value,
    chest: value,
    arm: value,
    thigh: value,
    hip: value,
    suprailiacMm: value,
    note: z.string().trim().max(BODY_MEASURE_NOTE_MAX).nullable().optional(),
  })
  .superRefine((input, ctx) => {
    let any = false;
    for (const key of TAPE_KEYS) {
      const v = input[key];
      if (v == null) continue;
      any = true;
      const cm = input.unit === "in" ? v * CM_PER_IN : v;
      const [min, max] = TAPE_RANGE_CM[key];
      if (cm < min || cm > max) ctx.addIssue({ code: "custom", path: [key], message: "measure-range" });
    }
    const mm = input.suprailiacMm;
    if (mm != null) {
      any = true;
      if (mm < SUPRAILIAC_RANGE_MM[0] || mm > SUPRAILIAC_RANGE_MM[1]) ctx.addIssue({ code: "custom", path: ["suprailiacMm"], message: "measure-range" });
    }
    if (!any) ctx.addIssue({ code: "custom", path: [], message: "measure-empty" });
  });

export type BodyMeasureInput = z.input<typeof bodyMeasureInputSchema>;

/** What is stored: circumferences in cm (one decimal), the skinfold in whole mm as the caliper reads. */
export interface BodyMeasureValues {
  waistCm: number | null;
  neckCm: number | null;
  chestCm: number | null;
  armCm: number | null;
  thighCm: number | null;
  hipCm: number | null;
  suprailiacMm: number | null;
}

export interface BodyMeasureDto extends BodyMeasureValues {
  id: string;
  measuredAt: string;
  note: string | null;
  source: "manual" | "claude";
}

const FIELD: Record<MeasureKey, keyof BodyMeasureValues> = {
  waist: "waistCm",
  neck: "neckCm",
  chest: "chestCm",
  arm: "armCm",
  thigh: "thighCm",
  hip: "hipCm",
  suprailiac: "suprailiacMm",
};

export function fieldOf(key: MeasureKey): keyof BodyMeasureValues {
  return FIELD[key];
}

/** The parsed input as it is stored. */
export function toBodyMeasureValues(input: z.output<typeof bodyMeasureInputSchema>): BodyMeasureValues {
  const cm = (v: number | null | undefined) => (v == null ? null : Math.round((input.unit === "in" ? v * CM_PER_IN : v) * 10) / 10);
  return {
    waistCm: cm(input.waist),
    neckCm: cm(input.neck),
    chestCm: cm(input.chest),
    armCm: cm(input.arm),
    thighCm: cm(input.thigh),
    hipCm: cm(input.hip),
    suprailiacMm: input.suprailiacMm == null ? null : Math.round(input.suprailiacMm),
  };
}

type Sex = "male" | "female";

/**
 * US Navy body fat (Hodgdon and Beckett, 1984), in cm: men from waist minus neck, women from
 * waist plus hip minus neck, both with height. Null when the numbers cannot give a result.
 */
export function navyBodyFat(sex: Sex, heightCm: number, waistCm: number, neckCm: number, hipCm: number | null): number | null {
  const pct =
    sex === "male"
      ? waistCm - neckCm > 0
        ? 495 / (1.0324 - 0.19077 * Math.log10(waistCm - neckCm) + 0.15456 * Math.log10(heightCm)) - 450
        : null
      : hipCm !== null && waistCm + hipCm - neckCm > 0
        ? 495 / (1.29579 - 0.35004 * Math.log10(waistCm + hipCm - neckCm) + 0.221 * Math.log10(heightCm)) - 450
        : null;
  return pct === null || !Number.isFinite(pct) || pct < 2 || pct > 75 ? null : Math.round(pct * 10) / 10;
}

/*
 * The one-site chart printed with the Accu-Measure caliper (AccuFitness, Fitness 3000
 * instructions): body fat by age and suprailiac skinfold. Columns are 2-3, 4-5 ... 32-33 and
 * 34-36 mm; above 36 mm add 0.25 % per mm. Values as printed, including 24.7 for men 41-45 at
 * 20-21 mm.
 */
const CALIPER_AGES = [20, 25, 30, 35, 40, 45, 50, 55, Infinity];
const CALIPER: Record<Sex, number[][]> = {
  male: [
    [2.0, 3.9, 6.2, 8.5, 10.5, 12.5, 14.3, 16.0, 17.5, 18.9, 20.2, 21.3, 22.3, 23.1, 23.8, 24.3, 24.9],
    [2.5, 4.9, 7.3, 9.5, 11.6, 13.6, 15.4, 17.0, 18.6, 20.0, 21.2, 22.3, 23.3, 24.2, 24.9, 25.4, 25.8],
    [3.5, 6.0, 8.4, 10.6, 12.7, 14.6, 16.4, 18.1, 19.6, 21.0, 22.3, 23.4, 24.4, 25.2, 25.9, 26.5, 26.9],
    [4.5, 7.1, 9.4, 11.7, 13.7, 15.7, 17.5, 19.2, 20.7, 22.1, 23.4, 24.5, 25.5, 26.3, 27.0, 27.5, 28.0],
    [5.6, 8.1, 10.5, 12.7, 14.8, 16.8, 18.6, 20.2, 21.8, 23.2, 24.4, 25.6, 26.5, 27.4, 28.1, 28.6, 29.0],
    [6.7, 9.2, 11.5, 13.8, 15.9, 17.8, 19.6, 21.3, 22.8, 24.7, 25.5, 26.6, 27.6, 28.4, 29.1, 29.7, 30.1],
    [7.7, 10.2, 12.6, 14.8, 16.9, 18.9, 20.7, 22.4, 23.9, 25.3, 26.6, 27.7, 28.7, 29.5, 30.2, 30.7, 31.2],
    [8.8, 11.3, 13.7, 15.9, 18.0, 20.0, 21.8, 23.4, 25.0, 26.4, 27.6, 28.7, 29.7, 30.6, 31.2, 31.8, 32.2],
    [9.9, 12.4, 14.7, 17.0, 19.1, 21.0, 22.8, 24.5, 26.0, 27.4, 28.7, 29.8, 30.8, 31.6, 32.3, 32.9, 33.3],
  ],
  female: [
    [11.3, 13.5, 15.7, 17.7, 19.7, 21.5, 23.2, 24.8, 26.3, 27.7, 29.0, 30.2, 31.3, 32.3, 33.1, 33.9, 34.6],
    [11.9, 14.2, 16.3, 18.4, 20.3, 22.1, 23.8, 25.5, 27.0, 28.4, 29.6, 30.8, 31.9, 32.9, 33.8, 34.5, 35.2],
    [12.5, 14.8, 16.9, 19.0, 20.9, 22.7, 24.5, 26.1, 27.6, 29.0, 30.3, 31.5, 32.5, 33.5, 34.4, 35.2, 35.8],
    [13.2, 15.4, 17.6, 19.6, 21.5, 23.4, 25.1, 26.7, 28.2, 29.6, 30.9, 32.1, 33.2, 34.1, 35.0, 35.8, 36.4],
    [13.8, 16.0, 18.2, 20.2, 22.2, 24.0, 25.7, 27.3, 28.8, 30.2, 31.5, 32.7, 33.8, 34.8, 35.6, 36.4, 37.0],
    [14.4, 16.7, 18.8, 20.8, 22.8, 24.6, 26.3, 27.9, 29.4, 30.8, 32.1, 33.3, 34.4, 35.4, 36.3, 37.0, 37.7],
    [15.0, 17.3, 19.4, 21.5, 23.4, 25.2, 26.9, 28.6, 30.1, 31.5, 32.8, 34.0, 35.0, 36.0, 36.9, 37.6, 38.3],
    [15.6, 17.9, 20.0, 22.1, 24.0, 25.9, 27.6, 29.2, 30.7, 32.1, 33.4, 34.6, 35.6, 36.6, 37.5, 38.3, 38.9],
    [16.3, 18.5, 20.7, 22.7, 24.6, 26.5, 28.2, 29.8, 31.3, 32.7, 34.0, 35.2, 36.3, 37.2, 38.1, 38.9, 39.5],
  ],
};

/** Body fat from the suprailiac skinfold; null under 18, which the chart does not cover. */
export function caliperBodyFat(sex: Sex, age: number, mm: number): number | null {
  if (age < 18 || !(mm > 0)) return null;
  const row = CALIPER[sex][CALIPER_AGES.findIndex((max) => age <= max)]!;
  const reading = Math.round(mm);
  if (reading > 36) return Math.round((row[16]! + 0.25 * (reading - 36)) * 10) / 10;
  return row[Math.min(Math.max(Math.floor((reading - 2) / 2), 0), 16)]!;
}

export interface MeasureFacts {
  sex: Sex;
  heightCm: number;
  /** "yyyy-MM-dd" */
  birthDate: string;
}

export interface BodyFatEstimates {
  navy: number | null;
  caliper: number | null;
}

/** The two body fat estimates a record gives, each null when a measure it needs is missing. */
export function estimatesOf(profile: MeasureFacts, m: BodyMeasureValues & { measuredAt: string }): BodyFatEstimates {
  const age = ageAt(new Date(`${profile.birthDate}T00:00:00Z`), new Date(m.measuredAt));
  return {
    navy: m.waistCm !== null && m.neckCm !== null ? navyBodyFat(profile.sex, profile.heightCm, m.waistCm, m.neckCm, m.hipCm) : null,
    caliper: m.suprailiacMm !== null ? caliperBodyFat(profile.sex, age, m.suprailiacMm) : null,
  };
}

/**
 * Neck circumference that flags overweight and higher cardiometabolic risk (Ben-Noun et al.,
 * Obesity Research 2001), and the one STOP-Bang uses for a higher risk of sleep apnea (Chung et al.,
 * Anesthesiology 2008).
 */
export const NECK_CUTOFF_CM: Record<Sex, number> = { male: 37, female: 34 };
export const NECK_APNEA_CM = 40;
/**
 * Below about 60 cm of thigh, the risk of heart disease and early death goes up; above it there is
 * no extra benefit (Heitmann and Frederiksen, BMJ 2009, measured just below the buttock).
 */
export const THIGH_MIN_CM = 60;

/** What a published reference says about one measure, or nothing when there is none (chest, arm, hip). */
export type MeasureReference =
  | { kind: "neck"; max: number; apnea: number; good: boolean }
  | { kind: "thigh"; min: number; good: boolean }
  | { kind: "suprailiac"; pct: number; min: number; max: number; good: boolean }
  | { kind: "none" };

export function measureReference(profile: MeasureFacts, key: MeasureKey, value: number, measuredAt: string): MeasureReference | null {
  if (key === "waist") return null; // The waist has its own: under half your height.
  if (key === "neck") return { kind: "neck", max: NECK_CUTOFF_CM[profile.sex], apnea: NECK_APNEA_CM, good: value < NECK_CUTOFF_CM[profile.sex] };
  if (key === "thigh") return { kind: "thigh", min: THIGH_MIN_CM, good: value >= THIGH_MIN_CM };
  if (key === "suprailiac") {
    const age = ageAt(new Date(`${profile.birthDate}T00:00:00Z`), new Date(measuredAt));
    const pct = caliperBodyFat(profile.sex, age, value);
    if (pct === null) return { kind: "none" };
    const healthy = bodyFatBands(profile.sex, age).find((b) => b.key === "healthy")!;
    return { kind: "suprailiac", pct, min: healthy.min!, max: healthy.max!, good: pct >= healthy.min! && pct <= healthy.max! };
  }
  return { kind: "none" };
}

export interface LatestMeasure {
  key: MeasureKey;
  value: number;
  measuredAt: string;
  /** The same measure in the record before, to show the change. */
  previous: { value: number; measuredAt: string } | null;
}

/** The newest value of each measure and the one before it, in the order of MEASURE_KEYS. */
export function latestMeasures(list: BodyMeasureDto[]): LatestMeasure[] {
  const newestFirst = [...list].sort((a, b) => Date.parse(b.measuredAt) - Date.parse(a.measuredAt));
  return MEASURE_KEYS.flatMap((key) => {
    const has = newestFirst.filter((m) => m[FIELD[key]] !== null);
    const [last, before] = has;
    if (!last) return [];
    return [
      {
        key,
        value: last[FIELD[key]]!,
        measuredAt: last.measuredAt,
        previous: before ? { value: before[FIELD[key]]!, measuredAt: before.measuredAt } : null,
      },
    ];
  });
}

/** A waist with its date, from a weigh-in or from a record of measures. */
export interface WaistReading {
  measuredAt: string;
  waistCm: number | null;
}

/** Waists from records of measures, newest first, to count next to the weigh-ins' own. */
export function tapeWaists(list: BodyMeasureDto[]): { measuredAt: string; waistCm: number }[] {
  return list
    .filter((m) => m.waistCm !== null)
    .map((m) => ({ measuredAt: m.measuredAt, waistCm: m.waistCm! }))
    .sort((a, b) => Date.parse(b.measuredAt) - Date.parse(a.measuredAt));
}

/** Every waist (weigh-ins and records of measures), newest first. */
export function allWaists(measurements: WaistReading[], list: BodyMeasureDto[]): { measuredAt: string; waistCm: number }[] {
  return [...measurements.filter((m) => m.waistCm !== null).map((m) => ({ measuredAt: m.measuredAt, waistCm: m.waistCm! })), ...tapeWaists(list)].sort(
    (a, b) => Date.parse(b.measuredAt) - Date.parse(a.measuredAt),
  );
}
