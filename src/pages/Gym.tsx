import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { FiCheck, FiChevronDown, FiChevronRight, FiExternalLink, FiInfo, FiTrash2, FiX } from "react-icons/fi";
import { Link, useNavigate, useParams } from "react-router";
import {
  dayTotals,
  type ExerciseDto,
  type GymDto,
  itemKcal,
  itemMinutes,
  type Muscle,
  MUSCLES,
  type RoutineDay,
  type RoutineDto,
  type RoutineItem,
  type WorkoutDto,
  zoneOf,
  ZONES,
} from "../../shared/gym.ts";
import { api } from "../api.ts";
import { localIso } from "../foodData.ts";
import { type MessageKey, useI18n } from "../i18n.tsx";
import { Avatar, BackLink, Button, Callout, Card, Modal, PageHeader, Segmented, TabPills, useFormat } from "../ui.tsx";

/** A number as typed, with a comma or a dot; null when empty or not a number. */
function parseNum(s: string): number | null {
  const n = Number(s.trim().replace(",", "."));
  return s.trim() && Number.isFinite(n) ? n : null;
}

// ---- Data ---------------------------------------------------------------------------------------

export function useGym() {
  return useQuery({ queryKey: ["gym"], queryFn: api.gym });
}

function useRefreshGym() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ["gym"] });
}

/** "Actividad" with its sections: today's summary and the gym. */
export function ActivityTabs() {
  const { t } = useI18n();
  return (
    <TabPills
      label={t("gym.tabs")}
      tabs={[
        { to: "/actividad", label: t("gym.tabSummary") },
        { to: "/actividad/gym", label: t("gym.tabGym") },
      ]}
    />
  );
}

const muscleKey = (m: Muscle) => `gym.muscle.${m}` as MessageKey;

/** "Lunes" for a training day with a fixed weekday (1 Monday ... 7 Sunday). */
function useWeekday() {
  const { locale } = useI18n();
  return (n: number) => new Date(2024, 0, n).toLocaleDateString(locale, { weekday: "long" });
}

/** "3 × 8-12 · 40 kg · descanso 90 s", or "20 min" for timed work. */
function usePrescription() {
  const { tf } = useI18n();
  const f = useFormat();
  return (i: Pick<RoutineItem, "sets" | "reps" | "weightKg" | "minutes" | "restSec">) =>
    [
      i.sets != null || i.reps ? [i.sets, i.reps].filter((x) => x != null && x !== "").join(" × ") : null,
      i.weightKg != null ? `${f.number(i.weightKg, i.weightKg % 1 ? 1 : 0)} kg` : null,
      i.minutes != null ? tf("gym.minutes", { min: f.number(i.minutes, 0) }) : null,
      i.restSec != null ? tf("gym.rest", { s: i.restSec }) : null,
    ]
      .filter(Boolean)
      .join(" · ");
}

function ExerciseThumb({ exercise, size = 44 }: { exercise?: Pick<ExerciseDto, "emoji">; size?: number }) {
  return (
    <span style={{ width: size, height: size, fontSize: size * 0.5 }} className="flex shrink-0 items-center justify-center rounded-2xl bg-brand-soft" aria-hidden>
      {exercise?.emoji || "🏋️"}
    </span>
  );
}

// ---- Gym ----------------------------------------------------------------------------------------

type View = "day" | "muscle" | "zone";

export function GymPage() {
  const { t, tf } = useI18n();
  const f = useFormat();
  const refresh = useRefreshGym();
  const gym = useGym().data;
  const [view, setView] = useState<View>("day");
  const [logging, setLogging] = useState<{ routine: RoutineDto; day: RoutineDay } | null>(null);
  const routineAction = useMutation({
    mutationFn: ({ id, action }: { id: string; action: "activate" | "archive" | "delete" }) =>
      action === "activate" ? api.activateRoutine(id) : action === "archive" ? api.archiveRoutine(id) : api.deleteRoutine(id),
    onSuccess: refresh,
  });
  const header = (
    <>
      <PageHeader title={t("nav.activity")}>
        <Avatar to="/yo" />
      </PageHeader>
      <ActivityTabs />
    </>
  );
  if (!gym) {
    return (
      <div className="flex flex-col gap-3.5">
        {header}
        <p className="py-10 text-center text-muted">…</p>
      </div>
    );
  }
  const byId = new Map(gym.exercises.map((e) => [e.id, e]));
  const routine = gym.routines.find((r) => r.active);
  const archived = gym.routines.filter((r) => !r.active);

  return (
    <div className="flex flex-col gap-3.5">
      {header}

      {routine ? (
        <>
          <Card className="flex flex-col gap-1">
            <span className="text-xs font-bold text-brand-text">{t("gym.activeRoutine")}</span>
            <span className="text-xl leading-6 font-extrabold">{routine.name}</span>
            <span className="text-xs font-semibold text-muted">{[t(`gym.author.${routine.author}`), routine.source].filter(Boolean).join(" · ")}</span>
            {routine.note && <p className="mt-1 text-sm font-medium text-ink-2">{routine.note}</p>}
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                onClick={() => routineAction.mutate({ id: routine.id, action: "archive" })}
                className="min-h-10 rounded-full bg-surface-2 px-3.5 text-sm font-bold text-ink-2"
              >
                {t("gym.archive")}
              </button>
            </div>
          </Card>

          <Segmented
            label={t("gym.view")}
            value={view}
            onChange={setView}
            options={(["day", "muscle", "zone"] as const).map((v) => ({ value: v, label: t(`gym.view.${v}`) }))}
          />

          {view === "day" ? (
            <DayView routine={routine} gym={gym} byId={byId} onLog={(day) => setLogging({ routine, day })} />
          ) : (
            <GroupedView routine={routine} gym={gym} byId={byId} by={view} />
          )}

          <p className="px-1 text-xs font-semibold text-muted">{gym.bodyKg === null ? t("gym.noWeight") : tf("gym.kcalNote", { kg: f.number(gym.bodyKg) })}</p>
        </>
      ) : (
        <>
          <Card className="flex flex-col gap-2">
            <h2 className="text-lg font-extrabold">{t("gym.noRoutine")}</h2>
            <p className="text-[15px] font-medium text-ink-2">{t("gym.noRoutineBody")}</p>
          </Card>
        </>
      )}

      <Sessions workouts={gym.workouts} />

      {gym.exercises.length > 0 && (
        <details className="group overflow-hidden rounded-3xl border border-line bg-surface shadow-card">
          <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 [&::-webkit-details-marker]:hidden">
            <span className="flex flex-col">
              <span className="text-[15px] font-extrabold">{t("gym.allExercises")}</span>
              <span className="text-xs font-semibold text-muted">{tf("gym.exercisesCount", { n: gym.exercises.length })}</span>
            </span>
            <FiChevronDown className="text-muted transition group-open:rotate-180" aria-hidden />
          </summary>
          {gym.exercises.map((e) => (
            <Link key={e.id} to={`/actividad/ejercicio/${e.id}`} className="flex items-center gap-3 border-t border-line px-4 py-2.5">
              <ExerciseThumb exercise={e} size={36} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm font-bold">{e.name}</span>
                <span className="truncate text-xs font-semibold text-muted">{e.muscles.map((m) => t(muscleKey(m))).join(", ")}</span>
              </span>
              <FiChevronRight size={16} className="text-muted" aria-hidden />
            </Link>
          ))}
        </details>
      )}

      {archived.length > 0 && (
        <details className="group overflow-hidden rounded-3xl border border-line bg-surface shadow-card">
          <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 [&::-webkit-details-marker]:hidden">
            <span className="text-[15px] font-extrabold">{t("gym.archived")}</span>
            <FiChevronDown className="text-muted transition group-open:rotate-180" aria-hidden />
          </summary>
          {archived.map((r) => (
            <div key={r.id} className="flex flex-col gap-2 border-t border-line px-4 py-3">
              <span className="flex flex-col">
                <span className="text-[15px] font-bold">{r.name}</span>
                <span className="text-xs font-semibold text-muted">{[t(`gym.author.${r.author}`), r.source].filter(Boolean).join(" · ")}</span>
              </span>
              <div className="flex gap-2">
                <button type="button" onClick={() => routineAction.mutate({ id: r.id, action: "activate" })} className="min-h-10 rounded-full bg-brand-soft px-3.5 text-sm font-extrabold text-brand-text">
                  {t("gym.activate")}
                </button>
                <button
                  type="button"
                  onClick={() => confirm(t("gym.deleteRoutineConfirm")) && routineAction.mutate({ id: r.id, action: "delete" })}
                  className="min-h-10 rounded-full px-3 text-sm font-bold text-bad-text"
                >
                  {t("gym.deleteRoutine")}
                </button>
              </div>
            </div>
          ))}
        </details>
      )}

      {logging && <LogModal routine={logging.routine} day={logging.day} byId={byId} bodyKg={gym.bodyKg} onClose={() => setLogging(null)} />}
    </div>
  );
}

/** One exercise of a routine: what to do and its calorie estimate; opens the exercise. */
function ItemRow({ item, exercise, bodyKg, aside }: { item: RoutineItem; exercise?: ExerciseDto; bodyKg: number | null; aside?: string }) {
  const { tf } = useI18n();
  const prescription = usePrescription();
  const kcal = itemKcal(item, exercise, bodyKg);
  return (
    <Link to={`/actividad/ejercicio/${item.exerciseId}`} className="flex min-h-15 items-center gap-3 border-t border-line px-4 py-2.5 first:border-t-0">
      <ExerciseThumb exercise={exercise} size={40} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-[15px] leading-5 font-bold">{exercise?.name ?? "?"}</span>
        <span className="text-xs font-semibold text-muted">{[aside, prescription(item)].filter(Boolean).join(" · ")}</span>
        {item.note && <span className="text-xs font-semibold text-ink-2 italic">{item.note}</span>}
      </span>
      {kcal !== null && <span className="shrink-0 text-xs font-extrabold text-ink-2">{tf("gym.kcal", { kcal })}</span>}
      <FiChevronRight size={16} className="shrink-0 text-muted" aria-hidden />
    </Link>
  );
}

function DayView({ routine, gym, byId, onLog }: { routine: RoutineDto; gym: GymDto; byId: Map<string, ExerciseDto>; onLog: (day: RoutineDay) => void }) {
  const { t, tf } = useI18n();
  const f = useFormat();
  const weekday = useWeekday();
  return routine.days.map((day) => {
    const totals = dayTotals(day, byId, gym.bodyKg);
    return (
      <div key={day.id} className="flex flex-col gap-2">
        <div className="flex items-end justify-between gap-3 px-1">
          <span className="flex min-w-0 flex-col">
            {day.weekday && <span className="text-xs font-bold text-brand-text first-letter:uppercase">{weekday(day.weekday)}</span>}
            <span className="text-[17px] leading-5 font-extrabold">{day.name}</span>
            <span className="text-xs font-semibold text-muted">
              {totals.kcal === null
                ? tf("gym.dayTotalsNoKcal", { n: day.items.length, min: totals.minutes })
                : tf("gym.dayTotals", { n: day.items.length, min: totals.minutes, kcal: f.number(totals.kcal, 0) })}
            </span>
          </span>
          {day.items.length > 0 && (
            <button type="button" onClick={() => onLog(day)} className="flex min-h-10 shrink-0 items-center gap-1 rounded-full bg-brand-soft px-3.5 text-sm font-extrabold text-brand-text">
              <FiCheck size={14} strokeWidth={3} aria-hidden /> {t("gym.did")}
            </button>
          )}
        </div>
        <Card padded={false}>
          {day.items.map((item, i) => (
            <ItemRow key={i} item={item} exercise={byId.get(item.exerciseId)} bodyKg={gym.bodyKg} />
          ))}
        </Card>
      </div>
    );
  });
}

/** Every exercise of the routine grouped by its main muscle or by its part of the body. */
function GroupedView({ routine, gym, byId, by }: { routine: RoutineDto; gym: GymDto; byId: Map<string, ExerciseDto>; by: "muscle" | "zone" }) {
  const { t } = useI18n();
  const entries = routine.days.flatMap((day) => day.items.map((item) => ({ day, item, exercise: byId.get(item.exerciseId) })));
  const groups: { key: string; label: string; rows: typeof entries }[] =
    by === "muscle"
      ? MUSCLES.map((m) => ({ key: m, label: t(muscleKey(m)), rows: entries.filter((e) => e.exercise?.muscles[0] === m) }))
      : ZONES.map((z) => ({ key: z, label: t(`gym.zone.${z}`), rows: entries.filter((e) => e.exercise && zoneOf(e.exercise.muscles[0]!) === z) }));
  return groups
    .filter((g) => g.rows.length > 0)
    .map((g) => (
      <div key={g.key} className="flex flex-col gap-2">
        <h2 className="px-1 text-[17px] font-extrabold">{g.label}</h2>
        <Card padded={false}>
          {g.rows.map(({ day, item, exercise }, i) => (
            <ItemRow
              key={i}
              item={item}
              exercise={exercise}
              bodyKg={gym.bodyKg}
              aside={
                by === "zone" && exercise
                  ? `${day.name} · ${exercise.muscles.map((m) => t(muscleKey(m))).join(", ")}`
                  : day.name
              }
            />
          ))}
        </Card>
      </div>
    ));
}

function Sessions({ workouts }: { workouts: WorkoutDto[] }) {
  const { t, tf, locale } = useI18n();
  const f = useFormat();
  const refresh = useRefreshGym();
  const prescription = usePrescription();
  const remove = useMutation({ mutationFn: (id: string) => api.deleteWorkout(id), onSuccess: refresh });
  return (
    <div className="flex flex-col gap-2">
      <h2 className="px-1 text-lg font-extrabold">{t("gym.sessions")}</h2>
      {workouts.length === 0 ? (
        <Card className="text-sm font-semibold text-ink-2">{t("gym.sessionsEmpty")}</Card>
      ) : (
        <Card padded={false}>
          {workouts.map((w) => {
            const d = new Date(`${w.date}T12:00:00`);
            return (
              <details key={w.id} className="group border-t border-line first:border-t-0">
                <summary className="flex min-h-15 cursor-pointer list-none items-center gap-3 px-4 py-2.5 [&::-webkit-details-marker]:hidden">
                  <span className="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-[14px] bg-surface-2">
                    <span className="text-[10px] font-extrabold text-muted uppercase">{d.toLocaleDateString(locale, { weekday: "short" }).replace(".", "")}</span>
                    <span className="text-base leading-4.5 font-extrabold">{d.getDate()}</span>
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-[15px] font-bold">{w.name}</span>
                    <span className="text-xs font-semibold text-muted">
                      {[
                        tf("gym.exercisesCount", { n: w.exercises.length }),
                        w.minutes != null ? tf("gym.minutes", { min: w.minutes }) : null,
                        w.kcal != null ? tf("gym.kcal", { kcal: f.number(w.kcal, 0) }) : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                  {w.source === "claude" && <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-bold text-ink-2">{t("gym.byClaude")}</span>}
                  <FiChevronDown className="shrink-0 text-muted transition group-open:rotate-180" aria-hidden />
                </summary>
                <div className="flex flex-col gap-1.5 px-4 pb-3">
                  {w.exercises.map((e, i) => (
                    <div key={i} className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="min-w-0 font-semibold">{e.name}</span>
                      <span className="shrink-0 text-xs font-bold text-ink-2">{prescription({ ...e, restSec: null })}</span>
                    </div>
                  ))}
                  {w.note && <p className="text-xs font-semibold text-muted italic">{w.note}</p>}
                  <button
                    type="button"
                    disabled={remove.isPending}
                    onClick={() => confirm(t("gym.deleteSessionConfirm")) && remove.mutate(w.id)}
                    className="flex min-h-10 items-center gap-1.5 self-start text-sm font-bold text-bad-text"
                  >
                    <FiTrash2 size={14} aria-hidden /> {t("gym.deleteSession")}
                  </button>
                </div>
              </details>
            );
          })}
        </Card>
      )}
    </div>
  );
}

type LogRow = { exerciseId: string; name: string; sets: string; reps: string; weight: string; minutes: string; item: RoutineItem; skip: boolean };

/** "Lo hice": the training day as planned, to adjust to what was done and save as a session. */
function LogModal({ routine, day, byId, bodyKg, onClose }: { routine: RoutineDto; day: RoutineDay; byId: Map<string, ExerciseDto>; bodyKg: number | null; onClose: () => void }) {
  const { t, tf, te } = useI18n();
  const f = useFormat();
  const refresh = useRefreshGym();
  const text = (n: number | null) => (n == null ? "" : String(n));
  const [rows, setRows] = useState<LogRow[]>(
    day.items.map((item) => ({
      exerciseId: item.exerciseId,
      name: byId.get(item.exerciseId)?.name ?? "?",
      sets: text(item.sets),
      reps: item.reps ?? "",
      weight: text(item.weightKg),
      minutes: text(item.minutes),
      item,
      skip: false,
    })),
  );
  const [problem, setProblem] = useState<string | null>(null);
  const done = rows.filter((r) => !r.skip);
  // The estimate follows what was done: the sets or minutes typed, the same intensity.
  const asItem = (r: LogRow): RoutineItem => ({ ...r.item, sets: parseNum(r.sets) ?? r.item.sets, minutes: parseNum(r.minutes) ?? r.item.minutes, kcal: null });
  const kcals = done.map((r) => (r.item.kcal != null && r.sets === text(r.item.sets) && r.minutes === text(r.item.minutes) ? r.item.kcal : itemKcal(asItem(r), byId.get(r.exerciseId), bodyKg)));
  const kcal = kcals.some((k) => k === null) ? null : kcals.reduce<number>((a, k) => a + k!, 0);
  const [minutes, setMinutes] = useState(String(Math.round(day.items.reduce((s, i) => s + itemMinutes(i), 0))));
  const set = (i: number, patch: Partial<LogRow>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const save = useMutation({
    mutationFn: () => {
      const now = new Date();
      return api.addWorkout({
        date: localIso(now.getTime()),
        time: `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`,
        name: day.name,
        routineId: routine.id,
        dayId: day.id,
        minutes: parseNum(minutes),
        kcal,
        exercises: done.map((r) => ({
          exerciseId: r.exerciseId,
          name: r.name,
          sets: parseNum(r.sets) === null ? null : Math.round(parseNum(r.sets)!),
          reps: r.reps.trim() || null,
          weightKg: parseNum(r.weight),
          minutes: parseNum(r.minutes),
        })),
      });
    },
    onSuccess: async () => {
      await refresh();
      onClose();
    },
    onError: (e) => setProblem(te(e)),
  });
  const small = "h-11 w-full min-w-0 rounded-xl border border-line bg-surface px-2 text-center font-semibold text-ink outline-none focus:border-2 focus:border-brand";
  return (
    <Modal title={tf("gym.logTitle", { name: day.name })} onClose={onClose}>
      <div className="mt-4 flex flex-col gap-4">
        <p className="text-sm text-muted">{t("gym.logHint")}</p>
        {rows.map((r, i) => (
          <div key={i} className={`flex flex-col gap-1.5 ${r.skip ? "opacity-45" : ""}`}>
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0 text-[15px] font-bold">{r.name}</span>
              <button
                type="button"
                aria-pressed={r.skip}
                aria-label={r.skip ? r.name : t("gym.logSkip")}
                onClick={() => set(i, { skip: !r.skip })}
                className="flex h-9 shrink-0 items-center gap-1 rounded-full bg-surface-2 px-3 text-xs font-bold text-ink-2"
              >
                {r.skip ? <FiCheck size={13} aria-hidden /> : <FiX size={13} aria-hidden />}
                {r.skip ? t("gym.did") : t("gym.logSkip")}
              </button>
            </div>
            {!r.skip && (
              <div className="grid grid-cols-4 gap-2">
                {(
                  [
                    ["sets", "gym.logSets", "numeric"],
                    ["reps", "gym.logReps", "text"],
                    ["weight", "gym.logWeight", "decimal"],
                    ["minutes", "gym.logMin", "decimal"],
                  ] as const
                ).map(([key, label, mode]) => (
                  <label key={key} className="flex flex-col gap-0.5">
                    <span className="truncate text-[11px] font-bold text-muted">{t(label)}</span>
                    <input inputMode={mode} value={r[key]} onChange={(e) => set(i, { [key]: e.target.value })} className={small} />
                  </label>
                ))}
              </div>
            )}
          </div>
        ))}
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1">
            <span className="text-[13px] font-bold text-ink-2">{t("gym.logMinutes")}</span>
            <input inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} className={small} />
          </label>
          <div className="flex flex-col gap-1">
            <span className="text-[13px] font-bold text-ink-2">{t("gym.logKcal")}</span>
            <span className="flex h-11 items-center text-lg font-extrabold">{kcal === null ? "-" : tf("gym.kcal", { kcal: f.number(kcal, 0) })}</span>
          </div>
        </div>
        {problem && <p className="text-sm font-semibold text-bad-text">{problem}</p>}
        <Button
          disabled={save.isPending}
          onClick={() => {
            setProblem(null);
            if (done.length === 0) return setProblem(t("gym.logNothing"));
            save.mutate();
          }}
        >
          {t("gym.logSave")}
        </Button>
      </div>
    </Modal>
  );
}

// ---- Exercise -----------------------------------------------------------------------------------

/** "musclewiki.com" from a link, to name it when it has no name. */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <h2 className="px-1 text-lg font-extrabold">{title}</h2>
      {children}
    </div>
  );
}

export function ExercisePage() {
  const { id } = useParams();
  const { t, tf } = useI18n();
  const f = useFormat();
  const navigate = useNavigate();
  const refresh = useRefreshGym();
  const prescription = usePrescription();
  const query = useGym();
  const gym = query.data;
  const exercise = gym?.exercises.find((e) => e.id === id);
  const remove = useMutation({
    mutationFn: () => api.deleteExercise(id!),
    onSuccess: async () => {
      await refresh();
      navigate("/actividad/gym", { replace: true });
    },
  });
  const back = <BackLink to="/actividad/gym" label={t("gym.back")} />;
  if (!gym || !exercise) {
    return (
      <div className="flex flex-col gap-3.5">
        {back}
        {!query.isPending && <Card className="text-center font-semibold text-ink-2">{t("gym.notFound")}</Card>}
      </div>
    );
  }
  const uses = gym.routines
    .filter((r) => r.active)
    .flatMap((r) => r.days.flatMap((day) => day.items.filter((i) => i.exerciseId === exercise.id).map((item) => ({ day, item }))));
  return (
    <div className="flex flex-col gap-3.5">
      {back}
      <div className="flex items-center gap-4 px-1">
        <ExerciseThumb exercise={exercise} size={80} />
        <div className="flex min-w-0 flex-col gap-1.5">
          <h1 className="text-[24px] leading-7 font-extrabold tracking-[-0.02em]">{exercise.name}</h1>
          <div className="flex flex-wrap gap-1.5">
            <span className="rounded-full bg-brand-soft px-2.5 py-0.5 text-xs font-extrabold text-brand-text">{t(`gym.kind.${exercise.kind}`)}</span>
            {exercise.muscles.map((m) => (
              <span key={m} className="rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-bold text-ink-2">
                {t(muscleKey(m))}
              </span>
            ))}
          </div>
        </div>
      </div>

      {exercise.links.length > 0 && (
        <div className="flex flex-col gap-2">
          {exercise.links.map((link, i) => (
            <a
              key={i}
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex min-h-13 items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-2 shadow-card"
            >
              <FiExternalLink size={18} className="shrink-0 text-brand-text" aria-hidden />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[15px] font-bold">{link.label || hostOf(link.url)}</span>
                {link.label && <span className="truncate text-xs font-semibold text-muted">{hostOf(link.url)}</span>}
              </span>
            </a>
          ))}
        </div>
      )}

      {(exercise.equipment || exercise.met != null) && (
        <Card className="flex flex-col gap-1">
          {exercise.equipment && (
            <p className="text-[15px]">
              <span className="font-bold text-ink-2">{t("gym.equipment")}: </span>
              <span className="font-extrabold">{exercise.equipment}</span>
            </p>
          )}
          {exercise.met != null && <p className="text-xs font-semibold text-muted">{tf("gym.met", { met: f.number(exercise.met) })}</p>}
        </Card>
      )}

      {uses.length > 0 && (
        <Section title={t("gym.inRoutine")}>
          <Card padded={false}>
            {uses.map(({ day, item }, i) => (
              <div key={i} className="flex min-h-12 items-center justify-between gap-3 border-t border-line px-4 py-2 first:border-t-0">
                <span className="min-w-0 text-sm font-bold">{day.name}</span>
                <span className="shrink-0 text-xs font-bold text-ink-2">{prescription(item)}</span>
              </div>
            ))}
          </Card>
        </Section>
      )}

      {exercise.steps.length > 0 && (
        <Section title={t("gym.how")}>
          <Card>
            <ol className="flex flex-col gap-3">
              {exercise.steps.map((step, i) => (
                <li key={i} className="flex gap-3 text-[15px]">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-soft text-sm font-extrabold text-brand-text">{i + 1}</span>
                  <span className="pt-0.5 font-medium">{step}</span>
                </li>
              ))}
            </ol>
          </Card>
        </Section>
      )}

      {exercise.note && (
        <Callout icon={FiInfo} tone="neutral">
          {exercise.note}
        </Callout>
      )}

      <button
        type="button"
        disabled={remove.isPending}
        onClick={() => confirm(t("gym.deleteExerciseConfirm")) && remove.mutate()}
        className="flex min-h-11 items-center gap-1.5 self-center rounded-full px-4 text-sm font-bold text-bad-text"
      >
        <FiTrash2 size={14} aria-hidden /> {t("gym.deleteExercise")}
      </button>
    </div>
  );
}
