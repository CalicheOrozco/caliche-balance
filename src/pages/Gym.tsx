import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, type ReactNode, useEffect, useMemo, useState } from "react";
import { FiCheck, FiChevronDown, FiChevronRight, FiEdit2, FiInfo, FiPlus, FiTrash2, FiX } from "react-icons/fi";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import {
  dayToShow,
  dayTotals,
  DEFAULT_MET,
  EXERCISE_KINDS,
  type ExerciseDto,
  type ExerciseInput,
  type ExerciseKind,
  type GymDto,
  GYM_PREF_KEYS,
  type GymPrefs,
  itemKcal,
  itemMinutes,
  type Muscle,
  MUSCLES,
  ROUTINE_AUTHORS,
  type RoutineAuthor,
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
import { fromLinkRows, isVideo, LinkList, type LinkRow, LinksEditor, playableVideo, toLinkRows } from "../links.tsx";
import { Avatar, BackLink, Button, Callout, Card, Field, Loading, Modal, PageHeader, Segmented, useFormat } from "../ui.tsx";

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

/**
 * The exercise's picture; without one (or when it fails) the first frame of its first video link,
 * then its emoji.
 */
function ExerciseThumb({ exercise, size = 44, className = "" }: { exercise?: Partial<Pick<ExerciseDto, "emoji" | "imageUrl" | "links">>; size?: number; className?: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  const box = { width: size, height: size };
  const image = exercise?.imageUrl && broken !== exercise.imageUrl ? exercise.imageUrl : null;
  const video = exercise?.links?.find((l) => isVideo(l.url))?.url;
  const shell = `shrink-0 rounded-2xl ${className}`;
  if (image) {
    return <img src={image} alt="" style={box} loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(image)} className={`${shell} object-cover`} />;
  }
  if (video && broken !== video) {
    // "#t=0.1" makes Safari draw that frame without playing; nothing more than its metadata loads.
    return <video src={`${playableVideo(video)}#t=0.1`} muted playsInline preload="metadata" style={box} onError={() => setBroken(video)} className={`${shell} bg-black object-cover`} aria-hidden />;
  }
  return (
    <span style={{ ...box, fontSize: size * 0.5 }} className={`${shell} flex items-center justify-center bg-brand-soft`} aria-hidden>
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
  const [editingPrefs, setEditingPrefs] = useState(false);
  const [logging, setLogging] = useState<{ routine: RoutineDto | null; day: RoutineDay | null; session?: WorkoutDto } | null>(null);
  const routineAction = useMutation({
    mutationFn: ({ id, action }: { id: string; action: "activate" | "archive" | "delete" }) =>
      action === "activate" ? api.activateRoutine(id) : action === "archive" ? api.archiveRoutine(id) : api.deleteRoutine(id),
    onSuccess: refresh,
  });
  const header = (
    <PageHeader title={t("nav.exercise")}>
      <Avatar to="/yo" />
    </PageHeader>
  );
  if (!gym) {
    return (
      <div className="flex flex-col gap-3.5">
        {header}
        <Loading />
      </div>
    );
  }
  const byId = new Map(gym.exercises.map((e) => [e.id, e]));
  const routine = gym.routines.find((r) => r.active);
  const archived = gym.routines.filter((r) => !r.active);

  return (
    <div className="flex flex-col gap-3.5">
      {header}

      <button type="button" onClick={() => setEditingPrefs(true)} className="flex items-center gap-3 rounded-3xl border border-line bg-surface p-4 text-left shadow-card">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-[15px] font-extrabold">{t("gym.prefs")}</span>
          <span className="line-clamp-2 text-xs font-semibold text-muted">
            {GYM_PREF_KEYS.some((k) => gym.prefs[k]?.trim()) ? GYM_PREF_KEYS.flatMap((k) => (gym.prefs[k]?.trim() ? [gym.prefs[k]] : [])).join(" · ") : t("gym.prefsEmpty")}
          </span>
        </span>
        <FiEdit2 size={16} className="shrink-0 text-muted" aria-label={t("gym.prefsEdit")} />
      </button>

      {routine ? (
        <>
          <Card className="flex flex-col gap-1">
            <span className="text-xs font-bold text-brand-text">{t("gym.activeRoutine")}</span>
            <span className="text-xl leading-6 font-extrabold">{routine.name}</span>
            <span className="text-xs font-semibold text-muted">{[t(`gym.author.${routine.author}`), routine.source].filter(Boolean).join(" · ")}</span>
            {routine.note && <p className="mt-1 text-sm font-medium text-ink-2">{routine.note}</p>}
            <div className="mt-2 flex gap-2">
              <Link to={`/ejercicio/rutina/${routine.id}/editar`} className="flex min-h-10 items-center gap-1.5 rounded-full bg-surface-2 px-3.5 text-sm font-bold">
                <FiEdit2 size={14} aria-hidden /> {t("gym.editRoutine")}
              </Link>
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

      <div className="grid grid-cols-2 gap-3">
        <Link to="/ejercicio/rutina/nueva" className="flex min-h-12 items-center justify-center gap-1.5 rounded-2xl bg-brand px-3 text-[15px] font-extrabold text-brand-ink">
          <FiPlus size={17} strokeWidth={2.6} aria-hidden /> {t("gym.newRoutine")}
        </Link>
        <Link to="/ejercicio/nuevo" className="flex min-h-12 items-center justify-center gap-1.5 rounded-2xl bg-surface-2 px-3 text-[15px] font-bold text-ink">
          <FiPlus size={17} strokeWidth={2.6} aria-hidden /> {t("gym.newExercise")}
        </Link>
      </div>

      <Sessions
        workouts={gym.workouts}
        onEdit={(session) => {
          const routine = gym.routines.find((r) => r.id === session.routineId) ?? null;
          setLogging({ routine, day: routine?.days.find((d) => d.id === session.dayId) ?? null, session });
        }}
      />

      <Link to="/ejercicio/banco" className="flex items-center gap-3 rounded-3xl border border-line bg-surface p-4 shadow-card">
        <span className="flex -space-x-2" aria-hidden>
          {gym.exercises.slice(0, 3).map((e) => (
            <ExerciseThumb key={e.id} exercise={e} size={36} className="ring-2 ring-surface" />
          ))}
          {gym.exercises.length === 0 && <ExerciseThumb size={36} />}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-[15px] font-extrabold">{t("gym.bank")}</span>
          <span className="text-xs font-semibold text-muted">{tf("gym.exercisesCount", { n: gym.exercises.length })}</span>
        </span>
        <FiChevronRight size={18} strokeWidth={2.4} className="shrink-0 text-muted" aria-hidden />
      </Link>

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

      {editingPrefs && <PrefsModal prefs={gym.prefs} onClose={() => setEditingPrefs(false)} />}
      {logging && <LogModal {...logging} byId={byId} bodyKg={gym.bodyKg} onClose={() => setLogging(null)} />}
    </div>
  );
}

/** One exercise of a routine: what to do and its calorie estimate; opens the exercise. */
function ItemRow({ item, exercise, bodyKg, aside }: { item: RoutineItem; exercise?: ExerciseDto; bodyKg: number | null; aside?: string }) {
  const { tf } = useI18n();
  const prescription = usePrescription();
  const kcal = itemKcal(item, exercise, bodyKg);
  return (
    <Link to={`/ejercicio/${item.exerciseId}`} className="flex min-h-15 items-center gap-3 border-t border-line px-4 py-2.5 first:border-t-0">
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

/** Monday of this week, YYYY-MM-DD. */
function weekStart(now = new Date()): string {
  const monday = new Date(now);
  monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  return localIso(monday.getTime());
}

function DayView({ routine, gym, byId, onLog }: { routine: RoutineDto; gym: GymDto; byId: Map<string, ExerciseDto>; onLog: (day: RoutineDay) => void }) {
  const { t, tf, locale } = useI18n();
  const f = useFormat();
  const weekday = useWeekday();
  const since = weekStart();
  const location = useLocation();
  const target = dayToShow(routine.days, ((new Date().getDay() + 6) % 7) + 1);
  // Opening the Gym goes straight to today's training (unless the search is taking you elsewhere).
  useEffect(() => {
    if (!target || (location.state as { scrollTo?: string } | null)?.scrollTo) return;
    document.getElementById(`gym-day-${target.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    // Only when the page opens, not each time the routine refreshes.
  }, []);
  return routine.days.map((day) => {
    const totals = dayTotals(day, byId, gym.bodyKg);
    // Done this week: logged by hand, by Claude, or recorded by the Apple Watch.
    const done = gym.workouts.find((w) => w.routineId === routine.id && w.dayId === day.id && w.date >= since);
    const marked = target?.id === day.id;
    return (
      <div key={day.id} id={`gym-day-${day.id}`} className="flex scroll-mt-4 flex-col gap-2">
        <div className="flex items-end justify-between gap-3 px-1">
          <span className="flex min-w-0 flex-col">
            {(day.weekday || marked) && (
              <span className="flex items-center gap-1.5">
                {day.weekday && <span className="text-xs font-bold text-brand-text first-letter:uppercase">{weekday(day.weekday)}</span>}
                {marked && (
                  <span className="rounded-full bg-brand px-2 py-px text-[11px] font-extrabold text-brand-ink">{t(target.isToday ? "gym.today" : "gym.next")}</span>
                )}
              </span>
            )}
            <span className="text-[17px] leading-5 font-extrabold">{day.name}</span>
            <span className="text-xs font-semibold text-muted">
              {totals.kcal === null
                ? tf("gym.dayTotalsNoKcal", { n: day.items.length, min: totals.minutes })
                : tf("gym.dayTotals", { n: day.items.length, min: totals.minutes, kcal: f.number(totals.kcal, 0) })}
            </span>
          </span>
          {done ? (
            <span className="flex min-h-10 shrink-0 flex-col items-end justify-center text-right">
              <span className="flex items-center gap-1 text-sm font-extrabold text-good-text">
                <FiCheck size={14} strokeWidth={3} aria-hidden />{" "}
                {tf("gym.doneOn", { day: new Date(`${done.date}T12:00:00`).toLocaleDateString(locale, { weekday: "long" }) })}
              </span>
              {done.source === "health" && <span className="text-[11px] font-bold text-muted">{t("gym.byWatch")}</span>}
            </span>
          ) : (
            day.items.length > 0 && (
              <button type="button" onClick={() => onLog(day)} className="flex min-h-10 shrink-0 items-center gap-1 rounded-full bg-brand-soft px-3.5 text-sm font-extrabold text-brand-text">
                <FiCheck size={14} strokeWidth={3} aria-hidden /> {t("gym.did")}
              </button>
            )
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

function Sessions({ workouts, onEdit }: { workouts: WorkoutDto[]; onEdit: (session: WorkoutDto) => void }) {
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
                        w.healthName,
                        tf("gym.exercisesCount", { n: w.exercises.length }),
                        w.minutes != null ? tf("gym.minutes", { min: w.minutes }) : null,
                        w.kcal != null ? tf("gym.kcal", { kcal: f.number(w.kcal, 0) }) : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                  {w.source === "claude" && <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-bold text-ink-2">{t("gym.byClaude")}</span>}
                  {w.healthName && <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-bold text-ink-2">{t("gym.byWatch")}</span>}
                  <FiChevronDown className="shrink-0 text-muted transition group-open:rotate-180" aria-hidden />
                </summary>
                <div className="flex flex-col gap-1.5 px-4 pb-3">
                  {w.exercises.map((e, i) => (
                    <div key={i} className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="min-w-0 font-semibold">
                        {e.name}
                        {e.planned && <span className="ml-1.5 rounded-full bg-surface-2 px-1.5 py-0.5 text-[10px] font-bold text-muted">{t("gym.planned")}</span>}
                      </span>
                      <span className={`shrink-0 text-xs font-bold ${e.planned ? "text-muted" : "text-ink-2"}`}>{prescription({ ...e, restSec: null })}</span>
                    </div>
                  ))}
                  {w.note && <p className="text-xs font-semibold text-muted italic">{w.note}</p>}
                  <div className="flex gap-5">
                    <button type="button" onClick={() => onEdit(w)} className="flex min-h-10 items-center gap-1.5 text-sm font-bold text-brand">
                      <FiEdit2 size={14} aria-hidden /> {t("gym.editSession")}
                    </button>
                    <button
                      type="button"
                      disabled={remove.isPending}
                      onClick={() => confirm(t("gym.deleteSessionConfirm")) && remove.mutate(w.id)}
                      className="flex min-h-10 items-center gap-1.5 text-sm font-bold text-bad-text"
                    >
                      <FiTrash2 size={14} aria-hidden /> {t("gym.deleteSession")}
                    </button>
                  </div>
                </div>
              </details>
            );
          })}
        </Card>
      )}
    </div>
  );
}

type LogRow = { exerciseId: string | null; name: string; sets: string; reps: string; weight: string; minutes: string; item: RoutineItem | null; skip: boolean };

/**
 * "Lo hice": the training day as planned, to adjust to what was done and save as a session. With
 * a session, edits it instead: what the Watch session copied as planned becomes what was done.
 */
function LogModal({
  routine,
  day,
  session,
  byId,
  bodyKg,
  onClose,
}: {
  routine: RoutineDto | null;
  day: RoutineDay | null;
  session?: WorkoutDto;
  byId: Map<string, ExerciseDto>;
  bodyKg: number | null;
  onClose: () => void;
}) {
  const { t, tf, te } = useI18n();
  const f = useFormat();
  const refresh = useRefreshGym();
  const text = (n: number | null) => (n == null ? "" : String(n));
  const [rows, setRows] = useState<LogRow[]>(
    session
      ? session.exercises.map((e) => ({
          exerciseId: e.exerciseId,
          name: e.name,
          sets: text(e.sets),
          reps: e.reps ?? "",
          weight: text(e.weightKg),
          minutes: text(e.minutes),
          item: day?.items.find((i) => i.exerciseId === e.exerciseId) ?? null,
          skip: false,
        }))
      : (day?.items ?? []).map((item) => ({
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
  const asItem = (r: LogRow): RoutineItem => {
    const base = r.item ?? { exerciseId: r.exerciseId ?? "", sets: null, reps: null, weightKg: null, minutes: null, restSec: null, kcal: null, note: null };
    return { ...base, sets: parseNum(r.sets) ?? base.sets, minutes: parseNum(r.minutes) ?? base.minutes, kcal: null };
  };
  const kcals = done.map((r) =>
    r.item?.kcal != null && r.sets === text(r.item.sets) && r.minutes === text(r.item.minutes)
      ? r.item.kcal
      : itemKcal(asItem(r), r.exerciseId ? byId.get(r.exerciseId) : undefined, bodyKg),
  );
  const estimate = kcals.some((k) => k === null) ? null : kcals.reduce<number>((a, k) => a + k!, 0);
  // What the Watch measured beats an estimate.
  const kcal = session?.healthName && session.kcal != null ? session.kcal : (estimate ?? session?.kcal ?? null);
  const [minutes, setMinutes] = useState(session ? text(session.minutes) : String(Math.round((day?.items ?? []).reduce((s, i) => s + itemMinutes(i), 0))));
  const set = (i: number, patch: Partial<LogRow>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const name = session?.name ?? day?.name ?? "";
  const save = useMutation({
    mutationFn: () => {
      const exercises = done.map((r) => ({
        exerciseId: r.exerciseId,
        name: r.name,
        sets: parseNum(r.sets) === null ? null : Math.round(parseNum(r.sets)!),
        reps: r.reps.trim() || null,
        weightKg: parseNum(r.weight),
        minutes: parseNum(r.minutes),
      }));
      if (session) {
        const { date, time, routineId, dayId, note } = session;
        return api.updateWorkout(session.id, { date, time, name, routineId, dayId, minutes: parseNum(minutes), kcal, exercises, note });
      }
      const now = new Date();
      return api.addWorkout({
        date: localIso(now.getTime()),
        time: `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`,
        name,
        routineId: routine?.id ?? null,
        dayId: day?.id ?? null,
        minutes: parseNum(minutes),
        kcal,
        exercises,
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
    <Modal title={tf(session ? "gym.editTitle" : "gym.logTitle", { name })} onClose={onClose}>
      <div className="mt-4 flex flex-col gap-4">
        <p className="text-sm text-muted">{t(session?.exercises.some((e) => e.planned) ? "gym.editHint" : "gym.logHint")}</p>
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
      navigate("/ejercicio", { replace: true });
    },
  });
  const back = <BackLink to="/ejercicio" label={t("nav.exercise")} />;
  if (!gym || !exercise) {
    return (
      <div className="flex flex-col gap-3.5">
        {back}
        {!query.isPending && <Card className="text-center font-semibold text-ink-2">{t("gym.notFound")}</Card>}
      </div>
    );
  }
  // Every routine that uses it, the active one first (routines come active first).
  const uses = gym.routines.flatMap((routine) =>
    routine.days.flatMap((day) => day.items.filter((i) => i.exerciseId === exercise.id).map((item) => ({ routine, day, item }))),
  );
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

      <LinkList links={exercise.links} />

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
            {uses.map(({ routine, day, item }, i) => (
              <div key={i} className="flex min-h-12 items-center justify-between gap-3 border-t border-line px-4 py-2 first:border-t-0">
                <span className="flex min-w-0 flex-col">
                  <span className="text-sm font-bold">{day.name}</span>
                  <span className="text-xs font-semibold text-muted">
                    {routine.name}
                    {routine.active && <span className="font-bold text-brand-text"> · {t("gym.activeTag")}</span>}
                  </span>
                </span>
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

      <div className="flex flex-wrap justify-center gap-2">
        <Link to={`/ejercicio/${exercise.id}/editar`} className="flex min-h-11 items-center gap-1.5 rounded-full bg-surface-2 px-4 text-sm font-bold">
          <FiEdit2 size={14} aria-hidden /> {t("gym.edit")}
        </Link>
        <button
          type="button"
          disabled={remove.isPending}
          onClick={() => confirm(t("gym.deleteExerciseConfirm")) && remove.mutate()}
          className="flex min-h-11 items-center gap-1.5 rounded-full px-4 text-sm font-bold text-bad-text"
        >
          <FiTrash2 size={14} aria-hidden /> {t("gym.deleteExercise")}
        </button>
      </div>
    </div>
  );
}

/** Goals, likes and limits, which Claude reads before making a routine. */
function PrefsModal({ prefs, onClose }: { prefs: GymPrefs; onClose: () => void }) {
  const { t, te } = useI18n();
  const refresh = useRefreshGym();
  const [values, setValues] = useState<GymPrefs>(prefs);
  const [problem, setProblem] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api.saveGymPrefs(Object.fromEntries(GYM_PREF_KEYS.map((k) => [k, (values[k] ?? "").trim()]).filter(([, v]) => v))),
    onSuccess: async () => {
      await refresh();
      onClose();
    },
    onError: (e) => setProblem(te(e)),
  });
  return (
    <Modal title={t("gym.prefs")} onClose={onClose}>
      <div className="mt-4 flex flex-col gap-4">
        <p className="text-sm text-muted">{t("gym.prefsHint")}</p>
        {GYM_PREF_KEYS.map((k) => (
          <TextArea key={k} label={t(`gym.prefs.${k}`)} rows={k === "schedule" ? 1 : k === "equipment" ? 5 : 2} value={values[k] ?? ""} onChange={(v) => setValues({ ...values, [k]: v })} />
        ))}
        {problem && <p className="text-sm font-semibold text-bad-text">{problem}</p>}
        <Button onClick={() => save.mutate()} disabled={save.isPending}>
          {t("gym.prefsSave")}
        </Button>
      </div>
    </Modal>
  );
}

// ---- Exercise bank ------------------------------------------------------------------------------

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

/** Every saved exercise, to find one and reuse it in any routine; search and filter by muscle. */
export function ExerciseBankPage() {
  const { t, tf } = useI18n();
  const query = useGym();
  const gym = query.data;
  const [search, setSearch] = useState("");
  const [muscle, setMuscle] = useState<Muscle | "all">("all");
  const exercises = gym?.exercises ?? [];
  const routinesOf = (id: string) => (gym?.routines ?? []).filter((r) => r.days.some((d) => d.items.some((i) => i.exerciseId === id))).length;
  const muscles = MUSCLES.filter((m) => exercises.some((e) => e.muscles.includes(m)));
  const words = fold(search).split(/\s+/).filter(Boolean);
  const shown = exercises.filter((e) => {
    if (muscle !== "all" && !e.muscles.includes(muscle)) return false;
    const haystack = fold([e.name, e.equipment ?? "", ...e.muscles.map((m) => t(muscleKey(m)))].join(" "));
    return words.every((w) => haystack.includes(w));
  });
  return (
    <div className="flex flex-col gap-3.5">
      <BackLink to="/ejercicio" label={t("nav.exercise")} />
      <div className="flex items-end justify-between gap-3 px-1">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="text-[28px] leading-8.5 font-extrabold tracking-[-0.02em]">{t("gym.bank")}</h1>
          <p className="text-[13px] font-semibold text-muted">{t("gym.bankHint")}</p>
        </div>
        <Link to="/ejercicio/nuevo" aria-label={t("gym.newExercise")} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand text-brand-ink">
          <FiPlus size={20} strokeWidth={2.6} aria-hidden />
        </Link>
      </div>
      {!gym ? (
        <Loading />
      ) : exercises.length === 0 ? (
        <Card className="flex flex-col gap-3">
          <p className="text-[15px] font-medium text-ink-2">{t("gym.bankEmpty")}</p>
          <Link to="/ejercicio/nuevo" className="flex min-h-12 items-center justify-center gap-1.5 rounded-2xl bg-brand px-3 text-[15px] font-extrabold text-brand-ink">
            <FiPlus size={17} strokeWidth={2.6} aria-hidden /> {t("gym.newExercise")}
          </Link>
        </Card>
      ) : (
        <>
          <input
            type="search"
            aria-label={t("gym.bankSearch")}
            placeholder={t("gym.bankSearch")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className={`${input} h-12.5 px-4`}
          />
          {muscles.length > 1 && (
            <div role="group" aria-label={t("gym.form.muscles")} className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 scrollbar-none">
              {(["all", ...muscles] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={muscle === m}
                  onClick={() => setMuscle(m)}
                  className={`min-h-9 shrink-0 rounded-full px-3.5 text-sm font-bold ${muscle === m ? "bg-brand text-brand-ink" : "bg-surface-2 text-ink-2"}`}
                >
                  {m === "all" ? t("gym.bankAll") : t(muscleKey(m))}
                </button>
              ))}
            </div>
          )}
          {shown.length === 0 ? (
            <Card className="text-center text-sm font-semibold text-ink-2">{t("gym.bankNoMatch")}</Card>
          ) : (
            <Card padded={false}>
              {shown.map((e) => {
                const n = routinesOf(e.id);
                return (
                  <Link key={e.id} to={`/ejercicio/${e.id}`} className="flex min-h-16 items-center gap-3 border-t border-line px-4 py-2.5 first:border-t-0">
                    <ExerciseThumb exercise={e} size={48} />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="text-[15px] leading-5 font-bold">{e.name}</span>
                      <span className="truncate text-xs font-semibold text-muted">
                        {[e.muscles.map((m) => t(muscleKey(m))).join(", "), e.equipment].filter(Boolean).join(" · ")}
                      </span>
                      {n > 0 && <span className="text-xs font-bold text-brand-text">{n === 1 ? t("gym.inRoutinesOne") : tf("gym.inRoutines", { n })}</span>}
                    </span>
                    <FiChevronRight size={16} className="shrink-0 text-muted" aria-hidden />
                  </Link>
                );
              })}
            </Card>
          )}
        </>
      )}
    </div>
  );
}

// ---- Forms --------------------------------------------------------------------------------------

const input = "h-12 w-full min-w-0 rounded-2xl border border-line bg-surface px-3 font-semibold text-ink outline-none focus:border-2 focus:border-brand";

function TextArea({ label, value, onChange, rows = 2 }: { label: string; value: string; onChange: (v: string) => void; rows?: number }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[13px] font-bold text-ink-2">{label}</span>
      <textarea
        value={value}
        rows={rows}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-2xl border border-line bg-surface px-4 py-3 font-semibold text-ink outline-none focus:border-2 focus:border-brand"
      />
    </label>
  );
}

export function ExerciseFormPage() {
  const { id } = useParams();
  const gym = useGym().data;
  if (id && !gym) return <Loading />;
  const exercise = id ? gym?.exercises.find((e) => e.id === id) : undefined;
  return <ExerciseForm key={id ?? "new"} exercise={exercise} />;
}

function ExerciseForm({ exercise }: { exercise?: ExerciseDto }) {
  const { t, tf, te } = useI18n();
  const f = useFormat();
  const navigate = useNavigate();
  const refresh = useRefreshGym();
  const [name, setName] = useState(exercise?.name ?? "");
  const [emoji, setEmoji] = useState(exercise?.emoji ?? "");
  const [imageUrl, setImageUrl] = useState(exercise?.imageUrl ?? "");
  const [kind, setKind] = useState<ExerciseKind>(exercise?.kind ?? "strength");
  const [muscles, setMuscles] = useState<Muscle[]>(exercise?.muscles ?? []);
  const [equipment, setEquipment] = useState(exercise?.equipment ?? "");
  const [met, setMet] = useState(exercise?.met == null ? "" : String(exercise.met));
  const [steps, setSteps] = useState<string[]>(exercise?.steps.length ? exercise.steps : [""]);
  const [links, setLinks] = useState<LinkRow[]>(toLinkRows(exercise?.links ?? []));
  const [note, setNote] = useState(exercise?.note ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (input: ExerciseInput) => (exercise ? api.updateExercise(exercise.id, input) : api.addExercise(input)),
    onSuccess: async (saved) => {
      await refresh();
      navigate(`/ejercicio/${saved.id}`, { replace: true });
    },
    onError: (e) => setProblem(te(e)),
  });
  const toggle = (m: Muscle) => setMuscles(muscles.includes(m) ? muscles.filter((x) => x !== m) : muscles.length < 6 ? [...muscles, m] : muscles);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setProblem(null);
    if (muscles.length === 0) return setProblem(t("gym.form.musclesNeeded"));
    save.mutate({
      name: name.trim(),
      emoji: emoji.trim() || null,
      imageUrl: imageUrl.trim() || null,
      kind,
      muscles,
      equipment: equipment.trim() || null,
      met: parseNum(met),
      steps: steps.map((s) => s.trim()).filter(Boolean),
      links: fromLinkRows(links),
      note: note.trim() || null,
    });
  };
  return (
    <div className="flex flex-col gap-3.5">
      <BackLink to={exercise ? `/ejercicio/${exercise.id}` : "/ejercicio"} label={t("nav.exercise")} />
      <h1 className="px-1 text-[28px] leading-8.5 font-extrabold tracking-[-0.02em]">{t(exercise ? "gym.form.editExerciseTitle" : "gym.form.newExerciseTitle")}</h1>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <div className="flex items-end gap-3">
          <ExerciseThumb exercise={{ emoji, imageUrl: /^https:\/\//.test(imageUrl.trim()) ? imageUrl.trim() : null, links: fromLinkRows(links) }} size={54} />
          <div className="w-20">
            <Field label={t("gym.form.emoji")} value={emoji} onChange={(e) => setEmoji(e.target.value)} maxLength={16} />
          </div>
          <div className="min-w-0 flex-1">
            <Field label={t("gym.form.name")} value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] font-bold text-ink-2">{t("gym.form.kind")}</span>
          <Segmented label={t("gym.form.kind")} value={kind} onChange={setKind} options={EXERCISE_KINDS.map((k) => ({ value: k, label: t(`gym.kind.${k}`) }))} />
        </div>
        <div className="flex flex-col gap-2">
          <span className="text-[13px] font-bold text-ink-2">{t("gym.form.muscles")}</span>
          <span className="text-xs text-muted">{t("gym.form.musclesHint")}</span>
          <div className="flex flex-wrap gap-2">
            {MUSCLES.map((m) => {
              const at = muscles.indexOf(m);
              return (
                <button
                  key={m}
                  type="button"
                  aria-pressed={at >= 0}
                  onClick={() => toggle(m)}
                  className={`min-h-9 rounded-full px-3 text-sm font-bold ${at >= 0 ? "bg-brand text-brand-ink" : "bg-surface-2 text-ink-2"}`}
                >
                  {t(muscleKey(m))}
                  {at === 0 && <span className="ml-1 text-[11px] font-extrabold opacity-80">· {t("gym.form.main")}</span>}
                </button>
              );
            })}
          </div>
        </div>
        <Field label={t("gym.form.equipment")} placeholder={t("gym.form.equipmentPlaceholder")} value={equipment} onChange={(e) => setEquipment(e.target.value)} maxLength={80} />
        <Field
          label={t("gym.form.met")}
          inputMode="decimal"
          value={met}
          onChange={(e) => setMet(e.target.value)}
          help={tf("gym.form.metHint", { strength: f.number(DEFAULT_MET.strength), cardio: f.number(DEFAULT_MET.cardio), mobility: f.number(DEFAULT_MET.mobility) })}
        />
        <Field label={t("gym.form.imageUrl")} type="url" inputMode="url" placeholder="https://" help={t("gym.form.imageHint")} value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} />
        <LinksEditor rows={links} onChange={setLinks} title={t("gym.form.links")} hint={t("gym.form.linksHint")} labelPlaceholder="MuscleWiki" />
        <div className="flex flex-col gap-2">
          <span className="text-[13px] font-bold text-ink-2">{t("gym.form.steps")}</span>
          {steps.map((step, i) => (
            <div key={i} className="flex items-start gap-2">
              <span className="mt-3 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-soft text-sm font-extrabold text-brand-text">{i + 1}</span>
              <textarea
                aria-label={tf("gym.form.step", { n: i + 1 })}
                rows={2}
                value={step}
                onChange={(e) => setSteps(steps.map((s, j) => (j === i ? e.target.value : s)))}
                className="min-w-0 flex-1 rounded-2xl border border-line bg-surface px-3 py-2.5 font-medium text-ink outline-none focus:border-2 focus:border-brand"
              />
              <button type="button" aria-label={t("gym.form.remove")} onClick={() => setSteps(steps.filter((_, j) => j !== i))} className="mt-2 flex h-10 w-10 shrink-0 items-center justify-center text-muted">
                <FiX aria-hidden />
              </button>
            </div>
          ))}
          <button type="button" onClick={() => setSteps([...steps, ""])} className="flex min-h-10 items-center gap-1.5 self-start text-sm font-bold text-brand-text">
            <FiPlus aria-hidden /> {t("gym.form.addStep")}
          </button>
        </div>
        <TextArea label={t("gym.form.note")} value={note} onChange={setNote} />
        {problem && <p className="text-sm font-semibold text-bad-text">{problem}</p>}
        <Button type="submit" disabled={save.isPending}>
          {t("gym.form.saveExercise")}
        </Button>
      </form>
    </div>
  );
}

type ItemRow = { exerciseId: string; sets: string; reps: string; weight: string; minutes: string; rest: string; note: string };
type DayRow = { id?: string; name: string; weekday: string; items: ItemRow[] };

const toItemRow = (i: RoutineItem): ItemRow => {
  const text = (n: number | null) => (n == null ? "" : String(n));
  return { exerciseId: i.exerciseId, sets: text(i.sets), reps: i.reps ?? "", weight: text(i.weightKg), minutes: text(i.minutes), rest: text(i.restSec), note: i.note ?? "" };
};

export function RoutineFormPage() {
  const { id } = useParams();
  const gym = useGym().data;
  if (!gym) return <Loading />;
  const routine = id ? gym.routines.find((r) => r.id === id) : undefined;
  return <RoutineForm key={id ?? "new"} gym={gym} routine={routine} />;
}

function RoutineForm({ gym, routine }: { gym: GymDto; routine?: RoutineDto }) {
  const { t, tf, te } = useI18n();
  const navigate = useNavigate();
  const refresh = useRefreshGym();
  const weekday = useWeekday();
  const [name, setName] = useState(routine?.name ?? "");
  const [author, setAuthor] = useState<RoutineAuthor>(routine?.author ?? "me");
  const [source, setSource] = useState(routine?.source ?? "");
  const [note, setNote] = useState(routine?.note ?? "");
  const [activate, setActivate] = useState(!routine);
  const [days, setDays] = useState<DayRow[]>(
    routine
      ? routine.days.map((d) => ({ id: d.id, name: d.name, weekday: d.weekday ? String(d.weekday) : "", items: d.items.map(toItemRow) }))
      : [{ name: tf("gym.form.dayNumber", { n: 1 }), weekday: "", items: [] }],
  );
  const [problem, setProblem] = useState<string | null>(null);
  const byId = useMemo(() => new Map(gym.exercises.map((e) => [e.id, e])), [gym.exercises]);
  const save = useMutation({
    mutationFn: () => {
      const int = (s: string) => (parseNum(s) === null ? null : Math.round(parseNum(s)!));
      const input = {
        name: name.trim(),
        author,
        source: source.trim() || null,
        note: note.trim() || null,
        days: days
          .filter((d) => d.name.trim())
          .map((d) => ({
            id: d.id,
            name: d.name.trim(),
            weekday: d.weekday ? Number(d.weekday) : null,
            items: d.items.map((i) => ({
              exerciseId: i.exerciseId,
              sets: int(i.sets),
              reps: i.reps.trim() || null,
              weightKg: parseNum(i.weight),
              minutes: parseNum(i.minutes),
              restSec: int(i.rest),
              note: i.note.trim() || null,
            })),
          })),
      };
      return routine ? api.updateRoutine(routine.id, input) : api.addRoutine({ ...input, activate });
    },
    onSuccess: async () => {
      await refresh();
      navigate("/ejercicio", { replace: true });
    },
    onError: (e) => setProblem(te(e)),
  });
  const setDay = (i: number, patch: Partial<DayRow>) => setDays(days.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  const setItem = (di: number, ii: number, patch: Partial<ItemRow>) =>
    setDay(di, { items: days[di]!.items.map((it, j) => (j === ii ? { ...it, ...patch } : it)) });
  const small = "h-11 w-full min-w-0 rounded-xl border border-line bg-surface px-2 text-center font-semibold text-ink outline-none focus:border-2 focus:border-brand";

  return (
    <div className="flex flex-col gap-3.5">
      <BackLink to="/ejercicio" label={t("nav.exercise")} />
      <h1 className="px-1 text-[28px] leading-8.5 font-extrabold tracking-[-0.02em]">{t(routine ? "gym.form.editRoutineTitle" : "gym.form.newRoutineTitle")}</h1>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setProblem(null);
          save.mutate();
        }}
        className="flex flex-col gap-4"
      >
        <Field label={t("gym.form.routineName")} value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} />
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] font-bold text-ink-2">{t("gym.form.author")}</span>
          <Segmented label={t("gym.form.author")} value={author} onChange={setAuthor} options={ROUTINE_AUTHORS.map((a) => ({ value: a, label: t(`gym.author.${a}`) }))} />
        </div>
        <Field label={t("gym.form.source")} value={source} onChange={(e) => setSource(e.target.value)} maxLength={80} />
        <TextArea label={t("gym.form.note")} value={note} onChange={setNote} />

        <span className="text-[13px] font-bold text-ink-2">{t("gym.form.days")}</span>
        {gym.exercises.length === 0 && (
          <Callout icon={FiInfo} tone="brand">
            {t("gym.form.needExercises")}{" "}
            <Link to="/ejercicio/nuevo" className="font-extrabold underline">
              {t("gym.newExercise")}
            </Link>
          </Callout>
        )}
        {days.map((day, di) => (
          <Card key={di} className="flex flex-col gap-3">
            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <Field label={t("gym.form.dayName")} placeholder={t("gym.form.dayNamePlaceholder")} value={day.name} onChange={(e) => setDay(di, { name: e.target.value })} maxLength={60} />
              </div>
              <button type="button" aria-label={t("gym.form.removeDay")} onClick={() => setDays(days.filter((_, j) => j !== di))} className="flex h-13 w-10 shrink-0 items-center justify-center text-muted">
                <FiTrash2 aria-hidden />
              </button>
            </div>
            <label className="flex flex-col gap-1.5">
              <span className="text-[13px] font-bold text-ink-2">{t("gym.form.weekday")}</span>
              <select value={day.weekday} onChange={(e) => setDay(di, { weekday: e.target.value })} className={input}>
                <option value="">{t("gym.form.anyDay")}</option>
                {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                  <option key={n} value={n} className="first-letter:uppercase">
                    {weekday(n)}
                  </option>
                ))}
              </select>
            </label>
            {day.items.map((item, ii) => {
              const exercise = byId.get(item.exerciseId);
              return (
                <div key={ii} className="flex flex-col gap-2 rounded-2xl bg-surface-2 p-3">
                  <div className="flex items-center gap-2">
                    <ExerciseThumb exercise={exercise} size={32} />
                    <span className="min-w-0 flex-1 truncate text-sm font-bold">{exercise?.name ?? "?"}</span>
                    <button
                      type="button"
                      aria-label={t("gym.form.remove")}
                      onClick={() => setDay(di, { items: day.items.filter((_, j) => j !== ii) })}
                      className="flex h-9 w-9 items-center justify-center text-muted"
                    >
                      <FiX aria-hidden />
                    </button>
                  </div>
                  <div className="grid grid-cols-5 gap-1.5">
                    {(
                      [
                        ["sets", "gym.form.sets", "numeric"],
                        ["reps", "gym.form.reps", "text"],
                        ["weight", "gym.form.weight", "decimal"],
                        ["minutes", "gym.form.minutes", "decimal"],
                        ["rest", "gym.form.rest", "numeric"],
                      ] as const
                    ).map(([key, label, mode]) => (
                      <label key={key} className="flex flex-col gap-0.5">
                        <span className="truncate text-[11px] font-bold text-muted">{t(label)}</span>
                        <input inputMode={mode} value={item[key]} onChange={(e) => setItem(di, ii, { [key]: e.target.value })} className={small} />
                      </label>
                    ))}
                  </div>
                  <input aria-label={t("gym.form.itemNote")} placeholder={t("gym.form.itemNote")} value={item.note} maxLength={200} onChange={(e) => setItem(di, ii, { note: e.target.value })} className={input} />
                </div>
              );
            })}
            {gym.exercises.length > 0 && day.items.length < 20 && (
              <select
                aria-label={t("gym.form.addExercise")}
                value=""
                onChange={(e) => e.target.value && setDay(di, { items: [...day.items, toItemRow({ exerciseId: e.target.value, sets: null, reps: null, weightKg: null, minutes: null, restSec: null, kcal: null, note: null })] })}
                className={input}
              >
                <option value="">{t("gym.form.addExercise")}…</option>
                {/* The bank grouped by main muscle, so a long list is easy to scan. */}
                {MUSCLES.filter((m) => gym.exercises.some((e) => e.muscles[0] === m)).map((m) => (
                  <optgroup key={m} label={t(muscleKey(m))}>
                    {gym.exercises
                      .filter((e) => e.muscles[0] === m)
                      .map((e) => (
                        <option key={e.id} value={e.id}>
                          {e.name}
                          {e.equipment ? ` · ${e.equipment}` : ""}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
            )}
          </Card>
        ))}
        {days.length < 7 && (
          <button
            type="button"
            onClick={() => setDays([...days, { name: tf("gym.form.dayNumber", { n: days.length + 1 }), weekday: "", items: [] }])}
            className="flex min-h-10 items-center gap-1.5 self-start text-sm font-bold text-brand-text"
          >
            <FiPlus aria-hidden /> {t("gym.form.addDay")}
          </button>
        )}
        {!routine && (
          <label className="flex min-h-11 items-center gap-3 text-[15px] font-semibold">
            <input type="checkbox" checked={activate} onChange={(e) => setActivate(e.target.checked)} className="h-5 w-5 accent-brand" />
            {t("gym.form.activate")}
          </label>
        )}
        {problem && <p className="text-sm font-semibold text-bad-text">{problem}</p>}
        <Button type="submit" disabled={save.isPending}>
          {t("gym.form.saveRoutine")}
        </Button>
      </form>
    </div>
  );
}
