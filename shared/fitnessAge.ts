import type { BodyFatAge } from "./bodyAge.ts";
import type { Sex } from "./reference.ts";

/**
 * Fitness age: the age at which the typical adult of your sex has your VO2max. Medians (50th
 * percentile) of treadmill VO2max measured with cardiopulmonary exercise tests in healthy US adults,
 * from Kaminsky LA, Arena R, Myers J. Reference standards for cardiorespiratory fitness measured with
 * cardiopulmonary exercise testing: data from the Fitness Registry and the Importance of Exercise
 * National Database (FRIEND). Mayo Clin Proc 2015;90:1515-23, Table 3 (checked against the PMC copy).
 *
 * Each decade's median is placed at its middle (20-29 at 25). VO2max falls about 10 % a decade, so
 * between those points the age comes from a straight line; past the first and last decade the line
 * is carried on and shown as "20 or younger" or "80 or older".
 *
 * The Apple Watch estimates VO2max ("Cardio Fitness") from outdoor walks, runs and hikes; Apple
 * validated it against lab tests, but it is an estimate, so a few points of difference are normal.
 */

const AGES = [25, 35, 45, 55, 65, 75] as const;

const MEDIAN_VO2MAX: Record<Sex, readonly number[]> = {
  male: [48.0, 42.4, 37.8, 32.6, 28.2, 24.4],
  female: [37.6, 30.2, 26.7, 23.4, 20.0, 18.3],
};

export const FITNESS_AGE_MIN = 20;
export const FITNESS_AGE_MAX = 80;

/** The median VO2max at a given age (between the decade middles), for "typical at your age". */
export function typicalVo2maxAt(age: number, sex: Sex): number {
  const m = MEDIAN_VO2MAX[sex];
  const a = Math.min(Math.max(age, AGES[0]), AGES[AGES.length - 1]!);
  for (let i = 1; i < AGES.length; i++) {
    if (a <= AGES[i]!) return m[i - 1]! + ((a - AGES[i - 1]!) / (AGES[i]! - AGES[i - 1]!)) * (m[i]! - m[i - 1]!);
  }
  return m[m.length - 1]!;
}

export function fitnessAge(vo2max: number, sex: Sex): BodyFatAge {
  const m = MEDIAN_VO2MAX[sex];
  // The decade whose line holds this VO2max; outside the table, the first or last line goes on.
  let i = m.findIndex((v, k) => k > 0 && vo2max >= v);
  if (i === -1) i = m.length - 1;
  const years = AGES[i - 1]! + ((m[i - 1]! - vo2max) / (m[i - 1]! - m[i]!)) * (AGES[i]! - AGES[i - 1]!);
  if (years <= FITNESS_AGE_MIN) return { kind: "under", age: FITNESS_AGE_MIN };
  if (years >= FITNESS_AGE_MAX) return { kind: "over", age: FITNESS_AGE_MAX };
  return { kind: "age", age: Math.round(years) };
}

/** The newest VO2max in the days given (newest last), with its date; Apple only estimates it some days. */
export function latestVo2max(days: { date: string; vo2Max?: number | null }[]): { value: number; date: string } | null {
  for (let i = days.length - 1; i >= 0; i--) {
    const v = days[i]!.vo2Max;
    if (typeof v === "number") return { value: v, date: days[i]!.date };
  }
  return null;
}
