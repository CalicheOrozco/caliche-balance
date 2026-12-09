import { HEALTH_METRIC_SPECS, HEALTH_SYMPTOMS, type HealthMetric, type HealthProblem, type HealthSymptom, symptomField } from "./health.ts";

/*
 * Health Auto Export (an iPhone app) posts Apple Health to a REST API on its own, every hour or
 * day, as { data: { metrics: [{ name, units, data: [{ qty, date, source }] }], symptoms: [...] } }
 * with dates like "2026-11-26 14:30:00 -0400". It reads Health natively, so it does not run out of
 * memory the way the Shortcut did. Its send is turned into the Shortcut's own fields here and read
 * by readHealthSend, so both are checked, deduplicated and filed on their days the same way.
 */

/** Its metric names: the Health name in snake_case ("Walking + Running Distance" → walking_running_distance). */
export const AUTO_EXPORT_METRICS: Record<string, HealthMetric> = {
  step_count: "steps",
  walking_running_distance: "distanceKm",
  flights_climbed: "flightsClimbed",
  apple_exercise_time: "exerciseMin",
  apple_stand_time: "standMin",
  walking_speed: "walkingSpeedKmh",
  walking_step_length: "stepLengthCm",
  walking_asymmetry_percentage: "walkingAsymmetryPct",
  stair_speed_up: "stairSpeedUpMs",
  stair_speed_down: "stairSpeedDownMs",
  active_energy: "activeKcal",
  basal_energy_burned: "restingKcal",
  resting_heart_rate: "restingHr",
  heart_rate_variability: "hrvMs",
  walking_heart_rate_average: "walkingHr",
  respiratory_rate: "respiratoryRate",
  blood_oxygen_saturation: "bloodOxygenPct",
  body_fat_percentage: "bodyFatPct",
  body_mass_index: "bmi",
  environmental_audio_exposure: "environmentalSoundDb",
  headphone_audio_exposure: "headphoneAudioDb",
  apple_sleeping_wrist_temperature: "wristTempC",
  vo2_max: "vo2Max",
};

/** Percentages that can come as a fraction (0.97) instead of 97; below 1 % they are never real. */
const FRACTION_PCT = new Set<HealthMetric>(["bloodOxygenPct", "bodyFatPct"]);

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);

/** A send from Health Auto Export: everything comes inside "data". */
export function isAutoExport(body: unknown): body is { data: Obj } {
  return isObj(body) && isObj(body.data) && ["metrics", "symptoms", "workouts"].some((k) => Array.isArray((body.data as Obj)[k]));
}

/** "2026-11-26 14:30:00 -0400" as ISO with its offset, so the date part stays the person's own day. */
export function autoExportDate(value: unknown): string {
  if (typeof value !== "string") return "";
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.\d+)?\s*(?:([+-]\d{2}):?(\d{2})|Z)?$/.exec(value.trim());
  if (!m) return value.trim();
  return `${m[1]}T${m[2]}${m[3] ? `${m[3]}:${m[4]}` : "Z"}`;
}

/** Lines are split on "|" and new lines, so neither may appear inside a value. */
const clean = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : "").replace(/[|\r\n]+/g, "/").trim();

/**
 * The Shortcut's fields from a Health Auto Export send. Totals go one sample per line with their
 * source ("start|end|value|unit|source"), so the Watch and the iPhone are never added together;
 * averages go as "day|value|unit"; sleep segments as "start|end|stage"; symptoms as "when|severity".
 * Sleep summarized per day carries no stages or times to file the night by, so it is reported.
 */
export function fromAutoExport(body: { data: Obj }): { fields: Record<string, string>; problems: HealthProblem[] } {
  const lines = new Map<string, string[]>();
  const add = (field: string, line: string) => lines.set(field, [...(lines.get(field) ?? []), line]);
  const problems: HealthProblem[] = [];

  for (const m of list(body.data.metrics)) {
    const name = String(m.name ?? "").toLowerCase();
    const units = clean(m.units);
    if (name === "sleep_analysis") {
      for (const p of list(m.data)) {
        const start = autoExportDate(p.startDate ?? p.start);
        const end = autoExportDate(p.endDate ?? p.end);
        if (start && end && typeof p.value === "string") add("sleep", `${start}|${end}|${clean(p.value)}`);
        else if (p.totalSleep !== undefined || p.asleep !== undefined) {
          if (!problems.some((x) => x.path === "sleep")) problems.push({ path: "sleep", code: "sleep-summarized" });
        }
      }
      continue;
    }
    const metric = AUTO_EXPORT_METRICS[name];
    if (!metric) continue;
    const spec = HEALTH_METRIC_SPECS[metric];
    for (const p of list(m.data)) {
      let qty = typeof p.qty === "number" ? p.qty : typeof p.qty === "string" ? Number(p.qty) : Number.NaN;
      const date = autoExportDate(p.date ?? p.start ?? p.startDate);
      if (!Number.isFinite(qty) || !date) continue;
      if (FRACTION_PCT.has(metric) && qty > 0 && qty <= 1) qty *= 100;
      if (spec.kind === "sum") {
        const end = autoExportDate(p.end ?? p.endDate) || date;
        add(metric, `${date}|${end}|${qty}|${units}|${clean(p.source) || "Health"}`);
      } else {
        add(metric, `${date}|${qty}|${units}`);
      }
    }
  }

  const symptomOf = new Map(Object.entries(HEALTH_SYMPTOMS).map(([key, name]) => [name.toLowerCase(), key as HealthSymptom]));
  for (const s of list(body.data.symptoms)) {
    const key = symptomOf.get(String(s.name ?? "").toLowerCase());
    const when = autoExportDate(s.start ?? s.date);
    if (key && when) add(symptomField(key), `${when}|${clean(s.severity)}`);
  }

  return { fields: Object.fromEntries([...lines].map(([k, v]) => [k, v.join("\n")])), problems };
}

// ---- Workouts ---------------------------------------------------------------------------------

/** A workout recorded in Apple Health (by the Watch or an app), as Health Auto Export sends it. */
export interface HealthWorkout {
  /** Health's own id, or the name and start when the export has none (its version 1). */
  id: string;
  /** As Health names the type: "Traditional Strength Training", "Walking". */
  name: string;
  /** The local day it started, YYYY-MM-DD. */
  date: string;
  /** The local time it started, HH:MM. */
  time: string;
  minutes: number;
  /** Active calories, when the export has them. */
  kcal: number | null;
}

/** Workout types that are a gym session: weights, functional, HIIT, core, circuits. */
export function isGymWorkout(name: string): boolean {
  return /strength|fuerza|functional|funcional|high intensity|hiit|intervalos|core|cross ?training|mixed cardio|cardio mixto|kickboxing|boxing/i.test(name);
}

/** The amount in kcal of a { qty, units } the export gives, or null. */
function kcalOf(v: unknown): number | null {
  if (!isObj(v)) return null;
  const qty = typeof v.qty === "number" ? v.qty : Number(v.qty);
  if (!Number.isFinite(qty) || qty < 0) return null;
  return String(v.units ?? "kcal").toLowerCase() === "kj" ? qty / 4.184 : qty;
}

/** The workouts of a send, both export versions; ones that cannot be read are skipped. */
export function autoExportWorkouts(body: { data: Obj }): HealthWorkout[] {
  return list(body.data.workouts).flatMap((w) => {
    const name = clean(w.name);
    const start = autoExportDate(w.start);
    const end = autoExportDate(w.end);
    const day = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(start);
    if (!name || !day) return [];
    const seconds = typeof w.duration === "number" ? w.duration : (Date.parse(end) - Date.parse(start)) / 1000;
    if (!Number.isFinite(seconds) || seconds <= 0) return [];
    const kcal = kcalOf(w.activeEnergyBurned) ?? kcalOf(w.activeEnergy);
    return [
      {
        id: typeof w.id === "string" && w.id ? w.id : `${name}|${start}`,
        name,
        date: day[1]!,
        time: day[2]!,
        minutes: Math.round(seconds / 60),
        kcal: kcal === null ? null : Math.round(kcal),
      },
    ];
  });
}
