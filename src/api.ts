import { useQuery } from "@tanstack/react-query";
import type { DietDto, DietPrefs, PlanDto, PlanInput, RecipeDto, RecipeInput } from "../shared/diet.ts";
import type { AdviceDto } from "../shared/advice.ts";
import type { FoodEntryDto, FoodEntryInput } from "../shared/food.ts";
import type { ExerciseDto, ExerciseInput, GymDto, GymPrefs, RoutineDto, RoutineInput, WorkoutDto, WorkoutInput } from "../shared/gym.ts";
import type { LabStudyDto, LabStudyInput } from "../shared/labs.ts";
import type { BodyMeasureDto, BodyMeasureInput } from "../shared/bodyMeasures.ts";
import type { Achievements } from "../shared/achievements.ts";
import type { AppleHealthStatus, HealthDayDto, HealthPart } from "../shared/health.ts";
import type { RewardKind } from "../shared/schemas.ts";
import type { GoalsInput, MeasurementDto, NotificationPrefs, MeasurementInput, ProfileInput, UserDto, ZeppStatusDto } from "../shared/schemas.ts";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly fields: { path: string; code: string }[] = [],
    /** Extra facts the server sends with an error, like attempts left. */
    readonly details: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: "same-origin",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? "generic", data.fields, data);
  return data as T;
}

export const api = {
  me: () => call<UserDto>("GET", "/me"),
  register: (username: string, password: string) =>
    call<{ user: UserDto; recoveryCode: string }>("POST", "/auth/register", { username, password }),
  login: (username: string, password: string) => call<{ user: UserDto }>("POST", "/auth/login", { username, password }),
  recover: (username: string, recoveryCode: string, newPassword: string) =>
    call<{ user: UserDto; recoveryCode: string }>("POST", "/auth/recover", { username, recoveryCode, newPassword }),
  logout: () => call<void>("POST", "/auth/logout"),
  saveProfile: (profile: ProfileInput) => call<UserDto>("PUT", "/me/profile", profile),
  saveGoals: (goals: GoalsInput) => call<UserDto>("PUT", "/me/goals", goals),
  saveNotifications: (prefs: NotificationPrefs) => call<UserDto>("PUT", "/me/notifications", prefs),
  pushKey: () => call<{ publicKey: string }>("GET", "/push/key"),
  pushSubscribe: (subscription: PushSubscriptionJSON) => call<void>("POST", "/push/subscribe", subscription),
  pushUnsubscribe: (endpoint: string) => call<void>("DELETE", "/push/subscribe", { endpoint }),
  pushTest: () => call<{ sent: number }>("POST", "/push/test"),
  changePassword: (currentPassword: string, newPassword: string) => call<UserDto>("PUT", "/me/password", { currentPassword, newPassword }),
  deleteAccount: () => call<void>("DELETE", "/me"),
  measurements: () => call<MeasurementDto[]>("GET", "/measurements?limit=1000"),
  createHealthKey: () => call<{ key: string; status: AppleHealthStatus }>("POST", "/me/apple-health/key"),
  removeHealthKey: () => call<void>("DELETE", "/me/apple-health/key"),
  saveHealthParts: (exclude: HealthPart[]) => call<void>("PUT", "/me/apple-health/parts", { exclude }),
  healthDays: (days = 90) => call<HealthDayDto[]>("GET", `/me/apple-health/days?days=${days}`),
  saveStreakReward: (reward: { text: string; kind: RewardKind; amount: string; unit: "kg" | "lb" }) => call<UserDto>("PUT", "/me/streak-reward", reward),
  removeStreakReward: () => call<UserDto>("DELETE", "/me/streak-reward"),
  achievements: (timeZone: string) => call<Achievements>("GET", `/me/achievements?tz=${encodeURIComponent(timeZone)}`),
  addMeasurement: (input: MeasurementInput) => call<MeasurementDto>("POST", "/measurements", input),
  deleteMeasurement: (id: string) => call<void>("DELETE", `/measurements/${id}`),
  setWaist: (id: string, waist: string | null, waistUnit: "cm" | "in") =>
    call<MeasurementDto>("PATCH", `/measurements/${id}/waist`, { waist, waistUnit }),
  setNote: (id: string, note: string | null) => call<MeasurementDto>("PATCH", `/measurements/${id}/note`, { note }),
  labs: () => call<LabStudyDto[]>("GET", "/labs"),
  bodyMeasures: () => call<BodyMeasureDto[]>("GET", "/body-measures"),
  addBodyMeasure: (input: BodyMeasureInput) => call<BodyMeasureDto>("POST", "/body-measures", input),
  updateBodyMeasure: (id: string, input: BodyMeasureInput) => call<BodyMeasureDto>("PUT", `/body-measures/${id}`, input),
  deleteBodyMeasure: (id: string) => call<void>("DELETE", `/body-measures/${id}`),
  food: (from: string, to: string) => call<FoodEntryDto[]>("GET", `/food?from=${from}&to=${to}`),
  addFood: (entries: FoodEntryInput[]) => call<FoodEntryDto[]>("POST", "/food", entries),
  updateFood: (id: string, entry: FoodEntryInput) => call<FoodEntryDto>("PUT", `/food/${id}`, entry),
  deleteFood: (id: string) => call<void>("DELETE", `/food/${id}`),
  diet: (week: string) => call<DietDto>("GET", `/diet?week=${week}`),
  saveDietPrefs: (prefs: DietPrefs) => call<DietPrefs>("PUT", "/diet/prefs", prefs),
  addRecipe: (recipe: RecipeInput) => call<RecipeDto>("POST", "/diet/recipes", recipe),
  updateRecipe: (id: string, recipe: RecipeInput) => call<RecipeDto>("PUT", `/diet/recipes/${id}`, recipe),
  setFavorite: (id: string, favorite: boolean) => call<RecipeDto>("PUT", `/diet/recipes/${id}/favorite`, { favorite }),
  deleteRecipe: (id: string) => call<void>("DELETE", `/diet/recipes/${id}`),
  addPlan: (plan: PlanInput & { activate?: boolean }) => call<PlanDto>("POST", "/diet/plans", plan),
  updatePlan: (id: string, plan: PlanInput) => call<PlanDto>("PUT", `/diet/plans/${id}`, plan),
  activatePlan: (id: string) => call<void>("POST", `/diet/plans/${id}/activate`),
  archivePlan: (id: string) => call<void>("POST", `/diet/plans/${id}/archive`),
  deletePlan: (id: string) => call<void>("DELETE", `/diet/plans/${id}`),
  chooseWeek: (week: string, planId: string, choices: Record<string, string>) => call<void>("PUT", `/diet/weeks/${week}`, { planId, choices }),
  advice: () => call<AdviceDto[]>("GET", "/advice"),
  readAdvice: () => call<void>("POST", "/advice/read"),
  pinAdvice: (id: string, pinned: boolean) => call<void>("PUT", `/advice/${id}/pin`, { pinned }),
  deleteAdvice: (id: string) => call<void>("DELETE", `/advice/${id}`),
  gym: () => call<GymDto>("GET", "/gym"),
  saveGymPrefs: (prefs: GymPrefs) => call<GymPrefs>("PUT", "/gym/prefs", prefs),
  addExercise: (exercise: ExerciseInput) => call<ExerciseDto>("POST", "/gym/exercises", exercise),
  updateExercise: (id: string, exercise: ExerciseInput) => call<ExerciseDto>("PUT", `/gym/exercises/${id}`, exercise),
  deleteExercise: (id: string) => call<void>("DELETE", `/gym/exercises/${id}`),
  addRoutine: (routine: RoutineInput & { activate?: boolean }) => call<RoutineDto>("POST", "/gym/routines", routine),
  updateRoutine: (id: string, routine: RoutineInput) => call<RoutineDto>("PUT", `/gym/routines/${id}`, routine),
  activateRoutine: (id: string) => call<void>("POST", `/gym/routines/${id}/activate`),
  archiveRoutine: (id: string) => call<void>("POST", `/gym/routines/${id}/archive`),
  deleteRoutine: (id: string) => call<void>("DELETE", `/gym/routines/${id}`),
  addWorkout: (workout: WorkoutInput) => call<WorkoutDto>("POST", "/gym/workouts", workout),
  updateWorkout: (id: string, workout: WorkoutInput) => call<WorkoutDto>("PUT", `/gym/workouts/${id}`, workout),
  deleteWorkout: (id: string) => call<void>("DELETE", `/gym/workouts/${id}`),
  saveShopping: (week: string, shopping: { days: number; servings: number; checked: string[] }) => call<void>("PUT", `/diet/weeks/${week}/shopping`, shopping),
  saveLab: (study: LabStudyInput & { merge?: boolean }) => call<LabStudyDto>("POST", "/labs", study),
  deleteLab: (id: string) => call<void>("DELETE", `/labs/${id}`),
  zeppStatus: () => call<ZeppStatusDto>("GET", "/zepp"),
  zeppConnect: (appToken: string, zeppUserId: string) =>
    call<ZeppStatusDto & { imported: number }>("POST", "/zepp/connect", { appToken, zeppUserId }),
  zeppSync: () => call<{ imported: number; status: string; skipped?: boolean }>("POST", "/zepp/sync"),
  zeppDisconnect: () => call<void>("DELETE", "/zepp"),
  zeppInvite: (memberId: string) => call<{ code: string; expiresInDays: number }>("POST", `/zepp/members/${encodeURIComponent(memberId)}/invite`),
  zeppUnlink: (memberId: string) => call<void>("DELETE", `/zepp/members/${encodeURIComponent(memberId)}/link`),
  zeppJoin: (code: string) => call<ZeppStatusDto>("POST", "/zepp/join", { code }),
  zeppLeave: () => call<ZeppStatusDto>("POST", "/zepp/leave"),
  zeppUnassigned: () => call<(MeasurementDto & { memberId: string })[]>("GET", "/zepp/unassigned"),
  zeppAssign: (id: string, memberId: string) => call<void>("POST", `/zepp/unassigned/${id}/assign`, { memberId }),
  notMine: (id: string) => call<void>("POST", `/measurements/${id}/not-mine`),
};

/** The signed-in user, or null when signed out. */
export function useMe() {
  return useQuery({
    queryKey: ["me"],
    queryFn: () =>
      api.me().catch((error) => {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }),
    // Re-checked every time the app opens: a session can expire or start elsewhere.
    // Offline, the saved copy stays on screen.
    refetchOnMount: "always",
  });
}

/** Records of tape and caliper measures, newest first. */
export function useBodyMeasures() {
  return useQuery({ queryKey: ["bodyMeasures"], queryFn: api.bodyMeasures });
}

export function useMeasurements() {
  return useQuery({ queryKey: ["measurements"], queryFn: api.measurements });
}

/**
 * Badges and challenges, computed by the server over the whole history. The key sits under
 * "measurements" so every place that refreshes weigh-ins (adding, deleting, a Zepp sync) also
 * refreshes these.
 */
export function useAchievementsQuery() {
  return useQuery({
    queryKey: ["measurements", "achievements"],
    queryFn: () => api.achievements(Intl.DateTimeFormat().resolvedOptions().timeZone),
  });
}

export interface ErrorDescription {
  key: string;
  vars: Record<string, string | number>;
}

/** Turns any failure into a message key plus the values the message mentions. */
export function describeError(error: unknown): ErrorDescription {
  // fetch rejects with a TypeError when there is no network at all.
  if (error instanceof TypeError || !navigator.onLine) return { key: "error.offline", vars: {} };
  if (!(error instanceof ApiError)) return { key: "error.generic", vars: {} };
  if (error.status >= 500) return { key: "error.server", vars: {} };
  if (error.code === "invalid" && error.fields[0]) return { key: `error.${error.fields[0].code}`, vars: {} };
  const d = error.details;
  const vars: Record<string, string | number> = {};
  if (typeof d.attemptsLeft === "number") vars.n = d.attemptsLeft;
  if (typeof d.username === "string") vars.username = d.username;
  if (typeof d.retryAfterSeconds === "number") vars.minutes = Math.ceil(d.retryAfterSeconds / 60);
  return { key: `error.${error.code}`, vars };
}
