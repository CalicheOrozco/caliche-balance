import express, { type RequestHandler } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import {
  dayId,
  type ExerciseDto,
  type ExerciseInput,
  exerciseInputSchema,
  type GymDto,
  type GymPrefs,
  gymPrefsSchema,
  type RoutineDto,
  type RoutineInput,
  routineInputSchema,
  type WorkoutDto,
  type WorkoutExercise,
  type WorkoutInput,
  workoutInputSchema,
} from "../shared/gym.ts";
import { type HealthWorkout, isGymWorkout } from "../shared/healthAutoExport.ts";
import type { Collections, ExerciseDoc, RoutineDoc, WorkoutDoc } from "./db.ts";
import { asyncRoute } from "./http.ts";

/*
 * The gym, shared by the app's API (gymRoutes below) and the Claude connector (server/mcp): the
 * same checks and the same rules whoever saves it.
 */

/** A problem the person can fix, said in words; the API answers 400 and the connector shows it. */
export class GymProblem extends Error {}

export function toExerciseDto(d: ExerciseDoc): ExerciseDto {
  return {
    id: d._id.toHexString(),
    name: d.name,
    emoji: d.emoji,
    imageUrl: d.imageUrl ?? null,
    kind: d.kind,
    muscles: d.muscles,
    equipment: d.equipment,
    met: d.met,
    steps: d.steps,
    links: d.links,
    note: d.note,
    updatedAt: d.updatedAt.toISOString(),
  };
}

export function toRoutineDto(d: RoutineDoc): RoutineDto {
  return { id: d._id.toHexString(), name: d.name, author: d.author, source: d.source, note: d.note, active: d.active, days: d.days, createdAt: d.createdAt.toISOString() };
}

export function toWorkoutDto(d: WorkoutDoc): WorkoutDto {
  return {
    id: d._id.toHexString(),
    date: d.date,
    time: d.time,
    name: d.name,
    routineId: d.routineId?.toHexString() ?? null,
    dayId: d.dayId,
    minutes: d.minutes,
    kcal: d.kcal,
    exercises: d.exercises,
    note: d.note,
    source: d.source,
    healthName: d.healthName ?? null,
  };
}

const one = (n: number | null | undefined) => (n == null ? null : Math.round(n * 10) / 10);

function exerciseFields(raw: ExerciseInput) {
  const e = exerciseInputSchema.parse(raw);
  return {
    name: e.name,
    emoji: e.emoji || null,
    imageUrl: e.imageUrl || null,
    kind: e.kind,
    muscles: [...new Set(e.muscles)],
    equipment: e.equipment || null,
    met: one(e.met),
    steps: e.steps ?? [],
    links: (e.links ?? []).map((l) => ({ url: l.url, label: l.label || null })),
    note: e.note || null,
  };
}

/** Saves a new exercise, or replaces one of the person's (null when it is not theirs). */
export async function saveExercise(c: Collections, userId: ObjectId, raw: ExerciseInput, id?: ObjectId): Promise<ExerciseDoc | null> {
  const fields = exerciseFields(raw);
  const now = new Date();
  if (id) return c.exercises.findOneAndUpdate({ _id: id, userId }, { $set: { ...fields, updatedAt: now } }, { returnDocument: "after" });
  const doc: ExerciseDoc = { _id: new ObjectId(), userId, ...fields, createdAt: now, updatedAt: now };
  await c.exercises.insertOne(doc);
  return doc;
}

/** Deletes an exercise and takes it out of every routine; logged sessions keep its name. */
export async function deleteExercise(c: Collections, userId: ObjectId, id: ObjectId): Promise<boolean> {
  const result = await c.exercises.deleteOne({ _id: id, userId });
  if (!result.deletedCount) return false;
  await c.routines.updateMany({ userId, "days.items.exerciseId": id.toHexString() }, { $pull: { "days.$[].items": { exerciseId: id.toHexString() } } });
  return true;
}

/** Checks that every exercise is one of the person's and gives each training day an id. */
async function routineFields(c: Collections, userId: ObjectId, raw: RoutineInput, previous?: RoutineDoc) {
  const r = routineInputSchema.parse(raw);
  const ids = [...new Set(r.days.flatMap((d) => d.items.map((i) => i.exerciseId)))];
  const owned = await c.exercises.countDocuments({ userId, _id: { $in: ids.map((x) => new ObjectId(x)) } });
  if (owned !== ids.length) throw new GymProblem("unknown-exercise");
  const known = new Set(previous?.days.map((d) => d.id) ?? []);
  return {
    name: r.name,
    author: r.author,
    source: r.source || null,
    note: r.note || null,
    days: r.days.map((d) => ({
      id: d.id && known.has(d.id) ? d.id : dayId(),
      name: d.name,
      weekday: d.weekday ?? null,
      items: d.items.map((i) => ({
        exerciseId: i.exerciseId,
        sets: i.sets ?? null,
        reps: i.reps || null,
        weightKg: one(i.weightKg),
        minutes: one(i.minutes),
        restSec: i.restSec ?? null,
        kcal: i.kcal == null ? null : Math.round(i.kcal),
        note: i.note || null,
      })),
    })),
  };
}

/** Saves a new routine (active when asked or when it is the first one), or replaces one of the person's. */
export async function saveRoutine(c: Collections, userId: ObjectId, raw: RoutineInput, options: { id?: ObjectId; activate?: boolean } = {}): Promise<RoutineDoc | null> {
  if (options.id) {
    const previous = await c.routines.findOne({ _id: options.id, userId });
    if (!previous) return null;
    const saved = await c.routines.findOneAndUpdate({ _id: options.id, userId }, { $set: await routineFields(c, userId, raw, previous) }, { returnDocument: "after" });
    if (saved && options.activate) {
      await activateRoutine(c, userId, saved._id);
      return { ...saved, active: true };
    }
    return saved;
  }
  const fields = await routineFields(c, userId, raw);
  const first = (await c.routines.countDocuments({ userId, active: true })) === 0;
  const doc: RoutineDoc = { _id: new ObjectId(), userId, ...fields, active: false, createdAt: new Date() };
  await c.routines.insertOne(doc);
  if (options.activate || first) {
    await activateRoutine(c, userId, doc._id);
    doc.active = true;
  }
  return doc;
}

/** Makes one routine the active one; the others are archived (kept, never deleted). */
export async function activateRoutine(c: Collections, userId: ObjectId, id: ObjectId): Promise<boolean> {
  const found = await c.routines.updateOne({ _id: id, userId }, { $set: { active: true } });
  if (!found.matchedCount) return false;
  await c.routines.updateMany({ userId, _id: { $ne: id } }, { $set: { active: false } });
  return true;
}

export async function archiveRoutine(c: Collections, userId: ObjectId, id: ObjectId): Promise<boolean> {
  return (await c.routines.updateOne({ _id: id, userId }, { $set: { active: false } })).matchedCount > 0;
}

/** Deletes a routine; its exercises and the sessions logged from it stay. */
export async function deleteRoutine(c: Collections, userId: ObjectId, id: ObjectId): Promise<boolean> {
  return (await c.routines.deleteOne({ _id: id, userId })).deletedCount > 0;
}

function workoutFields(raw: WorkoutInput) {
  const w = workoutInputSchema.parse(raw);
  return {
    date: w.date,
    time: w.time ?? null,
    name: w.name,
    routineId: w.routineId ? new ObjectId(w.routineId) : null,
    dayId: w.dayId ?? null,
    minutes: w.minutes == null ? null : Math.round(w.minutes),
    kcal: w.kcal == null ? null : Math.round(w.kcal),
    exercises: w.exercises.map((e) => ({
      exerciseId: e.exerciseId ?? null,
      name: e.name,
      sets: e.sets ?? null,
      reps: e.reps || null,
      weightKg: one(e.weightKg),
      minutes: one(e.minutes),
    })),
    note: w.note || null,
  };
}

export async function addWorkout(c: Collections, userId: ObjectId, raw: WorkoutInput, source: WorkoutDoc["source"]): Promise<WorkoutDoc> {
  const doc: WorkoutDoc = { _id: new ObjectId(), userId, ...workoutFields(raw), source, createdAt: new Date() };
  await c.workouts.insertOne(doc);
  return doc;
}

export async function updateWorkout(c: Collections, userId: ObjectId, id: ObjectId, raw: WorkoutInput): Promise<WorkoutDoc | null> {
  return c.workouts.findOneAndUpdate({ _id: id, userId }, { $set: workoutFields(raw) }, { returnDocument: "after" });
}

export async function deleteWorkout(c: Collections, userId: ObjectId, id: ObjectId): Promise<boolean> {
  const doc = await c.workouts.findOneAndDelete({ _id: id, userId });
  // A session from Apple Health stays deleted: the next send would bring it back otherwise.
  if (doc?.healthIds?.length) await c.users.updateOne({ _id: userId }, { $push: { gymDismissedHealth: { $each: doc.healthIds, $slice: -200 } } });
  return doc !== null;
}

// ---- Sessions from Apple Health ---------------------------------------------------------------

type Day = RoutineDoc["days"][number];
type Kinds = Map<string, ExerciseDoc["kind"]>;

/** Cardio within an hour of the weights (the warm-up, the treadmill after) joins their session. */
const JOIN_MS = 60 * 60 * 1000;
const DAY_MS = 86_400_000;

/** Minutes since an arbitrary start, for comparing times of one person's day; null without a time. */
const at = (date: string, time: string | null) => (time ? Date.parse(`${date}T${time}:00Z`) : null);

/** Whether a workout falls within an hour of a session (a session without a time: any time that day). */
function near(session: Pick<WorkoutDoc, "date" | "time" | "minutes">, w: HealthWorkout): boolean {
  if (session.date !== w.date) return false;
  const s = at(session.date, session.time);
  if (s === null) return true;
  const e = s + (session.minutes ?? 0) * 60_000;
  const ws = at(w.date, w.time)!;
  const we = ws + w.minutes * 60_000;
  return ws <= e + JOIN_MS && we >= s - JOIN_MS;
}

/** A day whose exercises are mostly cardio (more than half). */
const mostlyCardio = (day: Day, kinds: Kinds) => day.items.filter((i) => kinds.get(i.exerciseId) === "cardio").length * 2 > day.items.length;

/** Monday and Sunday of a day's week, YYYY-MM-DD. */
function weekOf(date: string): [string, string] {
  const t = Date.parse(`${date}T12:00:00Z`);
  const monday = t - ((new Date(t).getUTCDay() + 6) % 7) * DAY_MS;
  return [new Date(monday).toISOString().slice(0, 10), new Date(monday + 6 * DAY_MS).toISOString().slice(0, 10)];
}

/**
 * The routine's days not done yet in that week, the most overdue first: by weekday when they have
 * one, otherwise in the routine's order.
 */
async function pendingDays(c: Collections, userId: ObjectId, routine: RoutineDoc, date: string): Promise<Day[]> {
  const [from, to] = weekOf(date);
  const done = new Set((await c.workouts.find({ userId, routineId: routine._id, date: { $gte: from, $lte: to } }).toArray()).map((w) => w.dayId));
  return routine.days
    .map((day, i) => ({ day, order: day.weekday ?? 8 + i }))
    .sort((a, b) => a.order - b.order)
    .map((x) => x.day)
    .filter((d) => !done.has(d.id));
}

/** A day's exercises for a session: cardio ones done when the Watch recorded cardio, the rest planned. */
function exercisesOf(day: Day | null, names: Map<string, string>, kinds: Kinds, cardioDone: boolean): WorkoutExercise[] {
  return (day?.items ?? []).flatMap((i) => {
    const name = names.get(i.exerciseId);
    if (!name) return [];
    const done = cardioDone && kinds.get(i.exerciseId) === "cardio";
    return [{ exerciseId: i.exerciseId, name, sets: i.sets, reps: i.reps, weightKg: i.weightKg, minutes: i.minutes, ...(done ? {} : { planned: true }) }];
  });
}

/** The cardio exercises of a session marked done: the Watch saw them. */
const cardioMarked = (exercises: WorkoutExercise[], kinds: Kinds) =>
  exercises.map(({ planned, ...e }) => (planned && !(e.exerciseId && kinds.get(e.exerciseId) === "cardio") ? { ...e, planned } : e));

const joinNames = (a: string | undefined, b: string) => (a && a !== b ? `${a} + ${b}` : b);

/**
 * Sessions from the workouts Apple Health recorded, so the gym counts without pressing "Lo hice".
 *
 * - Weights (strength, functional, HIIT, core): the routine's most overdue day of that week (one
 *   that is not mostly cardio first), with its exercises as planned and the Watch's minutes and
 *   calories; with every day of the week done, an extra session. A session already logged that day
 *   by hand or by Claude takes the Watch's numbers where it had none, instead of a second session.
 * - Cardio of any kind: within an hour of a session it joins it (its minutes and calories add up,
 *   and the day's cardio exercises count as done); alone, it is the overdue day that is mostly
 *   cardio; otherwise an extra session with the Watch's name.
 *
 * Every workout counts once (healthIds), and one whose session was deleted does not come back.
 * Returns the sessions made or changed.
 */
export async function importHealthWorkouts(c: Collections, userId: ObjectId, workouts: HealthWorkout[]): Promise<WorkoutDoc[]> {
  if (workouts.length === 0) return [];
  const user = await c.users.findOne({ _id: userId }, { projection: { gymDismissedHealth: 1 } });
  const dismissed = new Set(user?.gymDismissedHealth ?? []);
  const routine = await c.routines.findOne({ userId, active: true });
  const exercises = await c.exercises.find({ userId }).toArray();
  const names = new Map(exercises.map((e) => [e._id.toHexString(), e.name]));
  const kinds: Kinds = new Map(exercises.map((e) => [e._id.toHexString(), e.kind]));
  const changed = new Map<string, WorkoutDoc>();

  for (const w of [...workouts].sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`))) {
    if (dismissed.has(w.id) || (await c.workouts.findOne({ userId, healthIds: w.id }))) continue;
    const weights = isGymWorkout(w.name);
    const sameDay = await c.workouts.find({ userId, date: w.date }).toArray();
    const fromWatch = (s: WorkoutDoc) => (s.healthIds?.length ?? 0) > 0;

    // Joins an existing session: weights fill what a logged session lacks; cardio adds up.
    const join = async (target: WorkoutDoc, fill: boolean) => {
      const set: Partial<WorkoutDoc> = {
        healthIds: [...(target.healthIds ?? []), w.id],
        healthName: joinNames(target.healthName, w.name),
        minutes: fill ? (target.minutes ?? w.minutes) : (target.minutes ?? 0) + w.minutes,
        kcal: fill ? (target.kcal ?? w.kcal) : target.kcal === null && w.kcal === null ? null : (target.kcal ?? 0) + (w.kcal ?? 0),
        time: target.time ?? w.time,
        ...(weights ? {} : { exercises: cardioMarked(target.exercises, kinds) }),
      };
      const done = await c.workouts.findOneAndUpdate({ _id: target._id }, { $set: set }, { returnDocument: "after" });
      if (done) changed.set(done._id.toHexString(), done);
    };

    if (weights) {
      const logged = sameDay.find((s) => !fromWatch(s));
      if (logged) {
        await join(logged, true);
        continue;
      }
      // Cardio the Watch saved on its own within the hour (the warm-up, sent before the weights
      // ended) moves into this session, and frees the cardio day it may have taken.
      const loose = sameDay.filter((s) => s.source === "health" && near(s, w) && !isGymWorkout(s.healthName ?? ""));
      for (const s of loose) {
        await c.workouts.deleteOne({ _id: s._id });
        changed.delete(s._id.toHexString());
      }
      const pending = routine ? await pendingDays(c, userId, routine, w.date) : [];
      const day = pending.find((d) => !mostlyCardio(d, kinds)) ?? pending[0] ?? null;
      let doc: WorkoutDoc = {
        _id: new ObjectId(),
        userId,
        date: w.date,
        time: w.time,
        name: day?.name ?? w.name,
        routineId: day && routine ? routine._id : null,
        dayId: day?.id ?? null,
        minutes: w.minutes,
        kcal: w.kcal,
        exercises: exercisesOf(day, names, kinds, false),
        note: null,
        source: "health",
        healthIds: [w.id],
        healthName: w.name,
        createdAt: new Date(),
      };
      for (const s of loose) {
        doc = {
          ...doc,
          time: s.time && s.time < doc.time! ? s.time : doc.time,
          minutes: (doc.minutes ?? 0) + (s.minutes ?? 0),
          kcal: doc.kcal === null && s.kcal === null ? null : (doc.kcal ?? 0) + (s.kcal ?? 0),
          healthIds: [...doc.healthIds!, ...(s.healthIds ?? [])],
          healthName: joinNames(doc.healthName, s.healthName ?? ""),
          exercises: cardioMarked(doc.exercises, kinds),
        };
      }
      await c.workouts.insertOne(doc);
      changed.set(doc._id.toHexString(), doc);
      continue;
    }

    // Cardio: next to a session, it joins it.
    const session = sameDay.find((s) => (s.dayId !== null || !fromWatch(s) || isGymWorkout(s.healthName ?? "")) && near(s, w));
    if (session) {
      await join(session, false);
      continue;
    }
    const pending = routine ? await pendingDays(c, userId, routine, w.date) : [];
    const day = pending.find((d) => mostlyCardio(d, kinds)) ?? null;
    const doc: WorkoutDoc = {
      _id: new ObjectId(),
      userId,
      date: w.date,
      time: w.time,
      name: day?.name ?? w.name,
      routineId: day && routine ? routine._id : null,
      dayId: day?.id ?? null,
      minutes: w.minutes,
      kcal: w.kcal,
      exercises: exercisesOf(day, names, kinds, true),
      note: null,
      source: "health",
      healthIds: [w.id],
      healthName: w.name,
      createdAt: new Date(),
    };
    await c.workouts.insertOne(doc);
    changed.set(doc._id.toHexString(), doc);
  }
  return [...changed.values()];
}

/** Sessions between two days, inclusive, newest first. */
export async function workoutsBetween(c: Collections, userId: ObjectId, from: string, to: string): Promise<WorkoutDoc[]> {
  return c.workouts.find({ userId, date: { $gte: from, $lte: to } }).sort({ date: -1, time: -1, createdAt: -1 }).toArray();
}

/** The latest weigh-in's weight, for calorie estimates. */
export async function bodyKgOf(c: Collections, userId: ObjectId): Promise<number | null> {
  return (await c.measurements.findOne({ userId }, { sort: { measuredAt: -1 } }))?.weightKg ?? null;
}

export async function setGymPrefs(c: Collections, userId: ObjectId, raw: unknown): Promise<GymPrefs> {
  const prefs = gymPrefsSchema.parse(raw);
  await c.users.updateOne({ _id: userId }, { $set: { gymPrefs: prefs } });
  return prefs;
}

const RECENT_WORKOUTS = 30;

/** Everything the gym screens need: exercises, routines (active first), the latest sessions and the body weight. */
export async function gymOf(c: Collections, userId: ObjectId): Promise<GymDto> {
  const [user, exercises, routines, workouts, bodyKg] = await Promise.all([
    c.users.findOne({ _id: userId }, { projection: { gymPrefs: 1 } }),
    c.exercises.find({ userId }).sort({ name: 1 }).toArray(),
    c.routines.find({ userId }).sort({ active: -1, createdAt: -1 }).toArray(),
    c.workouts.find({ userId }).sort({ date: -1, time: -1, createdAt: -1 }).limit(RECENT_WORKOUTS).toArray(),
    bodyKgOf(c, userId),
  ]);
  return { prefs: user?.gymPrefs ?? {}, exercises: exercises.map(toExerciseDto), routines: routines.map(toRoutineDto), workouts: workouts.map(toWorkoutDto), bodyKg };
}

// ---- HTTP -------------------------------------------------------------------------------------

const objectId = z.string().regex(/^[0-9a-f]{24}$/).transform((x) => new ObjectId(x));

export function gymRoutes({ collections, withUser }: { collections: () => Collections; withUser: () => RequestHandler }) {
  const router = express.Router();
  const route = (handler: Parameters<typeof asyncRoute>[0]) => [
    withUser(),
    asyncRoute(async (req, res) => {
      try {
        await handler(req, res);
      } catch (error) {
        if (error instanceof GymProblem) return void res.status(400).json({ error: error.message });
        throw error;
      }
    }),
  ];
  const notFound = (res: express.Response) => res.status(404).json({ error: "not-found" });
  const status = (res: express.Response, ok: boolean) => res.status(ok ? 204 : 404).end();

  router.get("/gym", ...route(async (req, res) => {
    res.json(await gymOf(collections(), req.user!._id));
  }));

  router.put("/gym/prefs", ...route(async (req, res) => {
    res.json(await setGymPrefs(collections(), req.user!._id, req.body));
  }));

  router.post("/gym/exercises", ...route(async (req, res) => {
    res.status(201).json(toExerciseDto((await saveExercise(collections(), req.user!._id, req.body))!));
  }));
  router.put("/gym/exercises/:id", ...route(async (req, res) => {
    const saved = await saveExercise(collections(), req.user!._id, req.body, objectId.parse(req.params.id));
    return saved ? void res.json(toExerciseDto(saved)) : void notFound(res);
  }));
  router.delete("/gym/exercises/:id", ...route(async (req, res) => {
    status(res, await deleteExercise(collections(), req.user!._id, objectId.parse(req.params.id)));
  }));

  router.post("/gym/routines", ...route(async (req, res) => {
    const saved = await saveRoutine(collections(), req.user!._id, req.body, { activate: req.body?.activate === true });
    res.status(201).json(toRoutineDto(saved!));
  }));
  router.put("/gym/routines/:id", ...route(async (req, res) => {
    const saved = await saveRoutine(collections(), req.user!._id, req.body, { id: objectId.parse(req.params.id) });
    return saved ? void res.json(toRoutineDto(saved)) : void notFound(res);
  }));
  router.post("/gym/routines/:id/activate", ...route(async (req, res) => {
    status(res, await activateRoutine(collections(), req.user!._id, objectId.parse(req.params.id)));
  }));
  router.post("/gym/routines/:id/archive", ...route(async (req, res) => {
    status(res, await archiveRoutine(collections(), req.user!._id, objectId.parse(req.params.id)));
  }));
  router.delete("/gym/routines/:id", ...route(async (req, res) => {
    status(res, await deleteRoutine(collections(), req.user!._id, objectId.parse(req.params.id)));
  }));

  router.post("/gym/workouts", ...route(async (req, res) => {
    res.status(201).json(toWorkoutDto(await addWorkout(collections(), req.user!._id, req.body, "manual")));
  }));
  router.put("/gym/workouts/:id", ...route(async (req, res) => {
    const saved = await updateWorkout(collections(), req.user!._id, objectId.parse(req.params.id), req.body);
    return saved ? void res.json(toWorkoutDto(saved)) : void notFound(res);
  }));
  router.delete("/gym/workouts/:id", ...route(async (req, res) => {
    status(res, await deleteWorkout(collections(), req.user!._id, objectId.parse(req.params.id)));
  }));

  return router;
}
