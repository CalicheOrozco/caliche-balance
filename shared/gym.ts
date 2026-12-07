import { z } from "zod";
import { type RecipeLink, recipeLinkSchema } from "./diet.ts";

/*
 * The gym: exercises (how each one is done, the muscles it works and links to MuscleWiki), routines
 * made of training days that list exercises with their sets, reps and weight, and the sessions the
 * person logs as done. Claude usually writes the routine through the connector, from a photo of
 * the gym's equipment; the app shows it by day, muscle or part of the body and logs what was done.
 * Calories are estimates from each exercise's MET (Compendium of Physical Activities).
 */

const text = (max: number) => z.string().trim().max(max);

export const MUSCLES = [
  "chest",
  "back",
  "traps",
  "shoulders",
  "biceps",
  "triceps",
  "forearms",
  "abs",
  "obliques",
  "lowerBack",
  "glutes",
  "quads",
  "hamstrings",
  "adductors",
  "calves",
  "fullBody",
  "cardio",
] as const;
export type Muscle = (typeof MUSCLES)[number];

export const ZONES = ["upper", "core", "lower", "full"] as const;
export type Zone = (typeof ZONES)[number];

/** The part of the body a muscle belongs to. */
export function zoneOf(muscle: Muscle): Zone {
  if (["chest", "back", "traps", "shoulders", "biceps", "triceps", "forearms"].includes(muscle)) return "upper";
  if (["abs", "obliques", "lowerBack"].includes(muscle)) return "core";
  if (["glutes", "quads", "hamstrings", "adductors", "calves"].includes(muscle)) return "lower";
  return "full";
}

export const EXERCISE_KINDS = ["strength", "cardio", "mobility"] as const;
export type ExerciseKind = (typeof EXERCISE_KINDS)[number];

/**
 * METs when an exercise has none: resistance training, moderate to vigorous (3.5 to 6), a moderate
 * cardio machine, and stretching (Compendium of Physical Activities, 2024).
 */
export const DEFAULT_MET: Record<ExerciseKind, number> = { strength: 5, cardio: 7, mobility: 2.5 };

export const exerciseInputSchema = z.object({
  name: text(120).min(1),
  emoji: text(16).nullable().optional(),
  /** A picture on the internet; without it the first frame of a video link, then the emoji. */
  imageUrl: z
    .string()
    .trim()
    .max(1_000)
    .regex(/^https:\/\//, "https-only")
    .nullable()
    .optional(),
  kind: z.enum(EXERCISE_KINDS),
  /** The first one is the main muscle. */
  muscles: z.array(z.enum(MUSCLES)).min(1).max(6),
  /** The machine or weights it needs: "Prensa de piernas", "Mancuernas". */
  equipment: text(80).nullable().optional(),
  /** Metabolic equivalent, to estimate calories; DEFAULT_MET by kind when missing. */
  met: z.number().finite().min(1).max(20).nullable().optional(),
  steps: z.array(text(1_000).min(1)).max(20).optional(),
  /** MuscleWiki or other pages that show how it is done. */
  links: z.array(recipeLinkSchema).max(5).optional(),
  note: text(1_000).nullable().optional(),
});
export type ExerciseInput = z.input<typeof exerciseInputSchema>;

export interface ExerciseDto {
  id: string;
  name: string;
  emoji: string | null;
  imageUrl: string | null;
  kind: ExerciseKind;
  muscles: Muscle[];
  equipment: string | null;
  met: number | null;
  steps: string[];
  links: RecipeLink[];
  note: string | null;
  updatedAt: string;
}

/** One exercise in a training day, with what to do. */
export const routineItemSchema = z.object({
  exerciseId: z.string().regex(/^[0-9a-f]{24}$/),
  sets: z.number().int().min(1).max(20).nullable().optional(),
  /** As written: "10", "8-12", "al fallo", "30 s". */
  reps: text(20).nullable().optional(),
  weightKg: z.number().finite().min(0).max(1_000).nullable().optional(),
  /** For cardio, or a timed exercise. */
  minutes: z.number().finite().min(0).max(300).nullable().optional(),
  restSec: z.number().int().min(0).max(600).nullable().optional(),
  /** A calorie estimate given with the routine; worked out from the MET when missing. */
  kcal: z.number().finite().min(0).max(5_000).nullable().optional(),
  note: text(200).nullable().optional(),
});
export type RoutineItem = {
  exerciseId: string;
  sets: number | null;
  reps: string | null;
  weightKg: number | null;
  minutes: number | null;
  restSec: number | null;
  kcal: number | null;
  note: string | null;
};

export const routineDaySchema = z.object({
  /** Kept when the routine is edited. */
  id: z.string().regex(/^[a-z0-9]{6,24}$/).optional(),
  name: text(60).min(1),
  /** 1 Monday ... 7 Sunday, when the day has a fixed weekday. */
  weekday: z.number().int().min(1).max(7).nullable().optional(),
  items: z.array(routineItemSchema).max(20),
});
export type RoutineDay = { id: string; name: string; weekday: number | null; items: RoutineItem[] };

export const ROUTINE_AUTHORS = ["claude", "coach", "me"] as const;
export type RoutineAuthor = (typeof ROUTINE_AUTHORS)[number];

export const routineInputSchema = z.object({
  name: text(80).min(1),
  author: z.enum(ROUTINE_AUTHORS),
  /** The gym, the coach or where it came from. */
  source: text(80).nullable().optional(),
  note: text(1_000).nullable().optional(),
  days: z.array(routineDaySchema).min(1).max(7),
});
export type RoutineInput = z.input<typeof routineInputSchema>;

export interface RoutineDto {
  id: string;
  name: string;
  author: RoutineAuthor;
  source: string | null;
  note: string | null;
  active: boolean;
  days: RoutineDay[];
  createdAt: string;
}

/** What was done of one exercise in a session. */
export const workoutExerciseSchema = z.object({
  exerciseId: z.string().regex(/^[0-9a-f]{24}$/).nullable().optional(),
  name: text(120).min(1),
  sets: z.number().int().min(0).max(30).nullable().optional(),
  reps: text(20).nullable().optional(),
  weightKg: z.number().finite().min(0).max(1_000).nullable().optional(),
  minutes: z.number().finite().min(0).max(300).nullable().optional(),
});
export type WorkoutExercise = {
  exerciseId: string | null;
  name: string;
  sets: number | null;
  reps: string | null;
  weightKg: number | null;
  minutes: number | null;
  /**
   * Copied from the routine for a session the Apple Watch recorded: what was due, not what was
   * done. Editing the session makes it real (the API never stores it from a request).
   */
  planned?: boolean;
};

export const workoutInputSchema = z.object({
  date: z.iso.date(),
  time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .nullable()
    .optional(),
  /** The training day's name, or what it was: "Día 1 · Pecho y tríceps". */
  name: text(80).min(1),
  routineId: z.string().regex(/^[0-9a-f]{24}$/).nullable().optional(),
  dayId: z.string().regex(/^[a-z0-9]{6,24}$/).nullable().optional(),
  minutes: z.number().finite().min(0).max(600).nullable().optional(),
  kcal: z.number().finite().min(0).max(5_000).nullable().optional(),
  exercises: z.array(workoutExerciseSchema).max(30),
  note: text(500).nullable().optional(),
});
export type WorkoutInput = z.input<typeof workoutInputSchema>;

export interface WorkoutDto {
  id: string;
  date: string;
  time: string | null;
  name: string;
  routineId: string | null;
  dayId: string | null;
  minutes: number | null;
  kcal: number | null;
  exercises: WorkoutExercise[];
  note: string | null;
  /** "health": recorded by the Apple Watch (or an app) and matched to the routine on its own. */
  source: "manual" | "claude" | "health";
  /** The Apple Health workout type, when it came from or was matched with one. */
  healthName: string | null;
}

/** What Claude reads before making a routine; every field is free text. */
export const gymPrefsSchema = z.object({
  goal: text(500).optional(),
  /** Machines, free weights (with their range) and anything else the gym or home has. */
  equipment: text(3_000).optional(),
  likes: text(1_000).optional(),
  dislikes: text(1_000).optional(),
  injuries: text(1_000).optional(),
  schedule: text(300).optional(),
  notes: text(1_000).optional(),
});
export type GymPrefs = z.output<typeof gymPrefsSchema>;
export const GYM_PREF_KEYS = ["goal", "equipment", "schedule", "likes", "dislikes", "injuries", "notes"] as const;

export interface GymDto {
  prefs: GymPrefs;
  exercises: ExerciseDto[];
  routines: RoutineDto[];
  /** The latest sessions, newest first. */
  workouts: WorkoutDto[];
  /** The latest weigh-in, for the calorie estimates; null without one. */
  bodyKg: number | null;
}

// ---- Calories ---------------------------------------------------------------------------------

/** Seconds of work in one set of a strength exercise. */
const SET_SEC = 45;
const DEFAULT_SETS = 3;
const DEFAULT_REST_SEC = 90;

/** How long an exercise takes: its minutes, or its sets of ~45 s with the rests between them. */
export function itemMinutes(item: Pick<RoutineItem, "sets" | "minutes" | "restSec">): number {
  if (item.minutes != null) return item.minutes;
  const sets = item.sets ?? DEFAULT_SETS;
  return (sets * SET_SEC + Math.max(sets - 1, 0) * (item.restSec ?? DEFAULT_REST_SEC)) / 60;
}

/**
 * Calories an exercise burns as written in the routine: the estimate it came with, or
 * MET × body weight (kg) × hours (Compendium of Physical Activities). Null without a body weight.
 */
export function itemKcal(item: Pick<RoutineItem, "sets" | "minutes" | "restSec" | "kcal">, exercise: Pick<ExerciseDto, "kind" | "met"> | undefined, bodyKg: number | null): number | null {
  if (item.kcal != null) return Math.round(item.kcal);
  if (bodyKg == null) return null;
  const met = exercise?.met ?? DEFAULT_MET[exercise?.kind ?? "strength"];
  return Math.round((met * bodyKg * itemMinutes(item)) / 60);
}

/** A training day's minutes and calories, added up from its exercises. */
export function dayTotals(day: Pick<RoutineDay, "items">, exercises: Map<string, Pick<ExerciseDto, "kind" | "met">>, bodyKg: number | null): { minutes: number; kcal: number | null } {
  const minutes = Math.round(day.items.reduce((sum, i) => sum + itemMinutes(i), 0));
  const each = day.items.map((i) => itemKcal(i, exercises.get(i.exerciseId), bodyKg));
  return { minutes, kcal: each.some((k) => k === null) ? null : each.reduce<number>((sum, k) => sum + k!, 0) };
}

/** A short random id for a training day. */
export function dayId(): string {
  return Math.random().toString(36).slice(2, 10).padEnd(8, "0");
}

/**
 * The training day to open the Gym at: today's (1 Monday ... 7 Sunday), or on a rest day the next
 * one in the week. Null when no day has a weekday.
 */
export function dayToShow(days: { id: string; weekday: number | null }[], today: number): { id: string; isToday: boolean } | null {
  const fixed = days.filter((d) => d.weekday !== null);
  if (fixed.length === 0) return null;
  const ahead = (d: { weekday: number | null }) => (d.weekday! - today + 7) % 7;
  const next = [...fixed].sort((a, b) => ahead(a) - ahead(b))[0]!;
  return { id: next.id, isToday: next.weekday === today };
}
