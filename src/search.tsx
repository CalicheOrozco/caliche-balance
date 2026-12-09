import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FiActivity, FiBookOpen, FiCalendar, FiChevronRight, FiDroplet, FiFileText, FiSearch, FiSettings } from "react-icons/fi";
import { useLocation, useNavigate } from "react-router";
import { mondayOf } from "../shared/diet.ts";
import { HEALTH_METRICS } from "../shared/health.ts";
import { labTest } from "../shared/labs.ts";
import { api } from "./api.ts";
import { localIso } from "./foodData.ts";
import { DumbbellIcon, ScaleIcon } from "./icons.tsx";
import { bothLanguages, type MessageKey, useI18n } from "./i18n.tsx";
import { type SearchEntry, type SearchKind, searchEntries } from "./searchIndex.ts";

type Static = Omit<SearchEntry, "label" | "terms"> & { names: [string, string] | MessageKey; words?: string };

/** Pages, settings and the sections inside them. Names in Spanish and English, then other words. */
const PAGES: Static[] = [
  { id: "home", kind: "page", names: "nav.home", to: "/", words: "inicio hoy home today resumen" },
  { id: "body", kind: "page", names: "nav.body", to: "/cuerpo", words: "composicion bascula scale" },
  { id: "trends", kind: "page", names: ["Tendencias", "Trends"], to: "/cuerpo/tendencias", words: "graficas charts progreso progress" },
  { id: "weighins", kind: "page", names: ["Pesadas", "Weigh-ins"], to: "/cuerpo/pesadas", words: "peso weight mediciones registros bascula" },
  { id: "measures", kind: "page", names: ["Medidas", "Measures"], to: "/cuerpo/medidas", words: "cinta tape plicometro caliper pliegue skinfold circunferencias" },
  { id: "add-measures", kind: "page", names: ["Agregar medidas", "Add measures"], to: "/agregar?tipo=medidas", words: "medir measure cinta tape plicometro caliper" },
  { id: "labs", kind: "page", names: ["Estudios de laboratorio", "Lab studies"], to: "/cuerpo/estudios", words: "analisis sangre orina blood urine ecg electrocardiograma laboratorio labs" },
  { id: "labs-new", kind: "page", names: ["Subir un estudio", "Add a lab study"], to: "/estudios/nuevo", words: "pdf nuevo analisis" },
  { id: "history", kind: "page", names: "historyTitle", to: "/historial", words: "dias days" },
  { id: "activity", kind: "page", names: "nav.activity", to: "/actividad", words: "apple salud health movimiento" },
  { id: "steps-history", kind: "page", names: ["Historial de pasos", "Steps history"], to: "/actividad/pasos", words: "steps step pasos caminar walk meses años months years" },
  { id: "food", kind: "page", names: ["Comida: lo que comes", "Food log"], to: "/comida", words: "calorias kcal comer comi registro eat ate food" },
  { id: "diet", kind: "page", names: ["Dieta", "Diet"], to: "/comida/dieta", words: "plan semana week menu recetas recipes nutriologa" },
  { id: "portions", kind: "page", names: ["Porciones", "Portions"], to: "/comida/porciones", words: "plato cantidades" },
  { id: "grocery", kind: "page", names: ["Súper", "Grocery list"], to: "/comida/super", words: "lista compras supermercado shopping ingredientes" },
  { id: "recipe-new", kind: "page", names: ["Nueva receta", "New recipe"], to: "/comida/receta/nueva", words: "agregar receta add recipe" },
  { id: "plan-new", kind: "page", names: ["Nuevo plan de dieta", "New diet plan"], to: "/comida/plan/nuevo", words: "agregar plan" },
  { id: "gym", kind: "page", names: "nav.exercise", to: "/ejercicio", words: "gym gimnasio rutinas routines entrenamiento workout pesas" },
  { id: "gym-bank", kind: "page", names: "gym.bank", to: "/ejercicio/banco", words: "ejercicios exercises guardados" },
  { id: "exercise-new", kind: "page", names: ["Nuevo ejercicio", "New exercise"], to: "/ejercicio/nuevo", words: "agregar add" },
  { id: "routine-new", kind: "page", names: ["Nueva rutina", "New routine"], to: "/ejercicio/rutina/nueva", words: "agregar add" },
  { id: "advice", kind: "page", names: "advice.title", to: "/consejos", words: "claude tips recomendaciones recommendations" },
  { id: "badges", kind: "page", names: "achievementsTitle", to: "/logros", words: "achievements logros retos challenges medallas racha streak" },
  { id: "me", kind: "page", names: "nav.profile", to: "/yo", words: "edad metabolica metabolic age perfil" },
  { id: "add", kind: "page", names: "nav.addMeasurement", to: "/agregar", words: "pesarme pesar weigh peso cintura waist nota" },
  { id: "settings", kind: "setting", names: "nav.settings", to: "/ajustes", words: "configuracion settings opciones" },
  { id: "set-profile", kind: "setting", names: "profileTitle", to: "/ajustes#perfil", words: "nombre name estatura height sexo fecha nacimiento birth" },
  { id: "set-goals", kind: "setting", names: "goalsTitle", to: "/ajustes#metas", words: "goals metas objetivo peso grasa" },
  { id: "set-zepp", kind: "setting", names: "zeppTitle", to: "/ajustes#zepp", words: "xiaomi mi scale bascula zepp" },
  { id: "set-health", kind: "setting", names: "ahTitle", to: "/ajustes#salud", words: "apple health salud atajo shortcut llave key auto export" },
  { id: "set-household", kind: "setting", names: "household", to: "/ajustes#casa", words: "familia family casa" },
  { id: "set-password", kind: "setting", names: "set.passwordTitle", to: "/ajustes#contrasena", words: "password contrasena" },
  { id: "set-notifications", kind: "setting", names: "notificationsTitle", to: "/ajustes", scrollTo: "set-notifications", words: "notificaciones notifications avisos push recordatorio" },
  { id: "set-preferences", kind: "setting", names: ["Preferencias", "Preferences"], to: "/ajustes", scrollTo: "set-preferences", words: "idioma language unidades units kg lb libras" },
  { id: "set-appearance", kind: "setting", names: ["Apariencia", "Appearance"], to: "/ajustes", scrollTo: "set-appearance", words: "tema theme oscuro dark claro light color" },
  { id: "set-account", kind: "setting", names: ["Cuenta", "Account"], to: "/ajustes", scrollTo: "set-account", words: "cerrar sesion logout salir borrar cuenta delete" },
];

/** Other words for the Apple Health numbers. */
const HEALTH_WORDS: Partial<Record<string, string>> = {
  steps: "step steps pasos caminar walk",
  distanceKm: "km kilometros caminar correr walk run",
  activeKcal: "calorias calories quemadas burned energia",
  restingKcal: "calorias calories basal metabolismo",
  exerciseMin: "ejercicio exercise minutos",
  restingHr: "pulso pulse corazon heart latidos bpm",
  hrvMs: "hrv variabilidad corazon heart recuperacion",
  bloodOxygenPct: "oxigeno spo2 saturacion",
  respiratoryRate: "respiracion breathing",
  wristTempC: "temperatura temperature fiebre fever muñeca wrist",
  vo2Max: "vo2 vo2max condicion fisica cardio fitness edad oxigeno oxygen",
};

function staticEntries(lang: "es" | "en"): SearchEntry[] {
  const make = (s: Static): SearchEntry => {
    const [es, en] = typeof s.names === "string" ? bothLanguages(s.names) : s.names;
    const { names: _names, words, ...rest } = s;
    return { ...rest, label: lang === "es" ? es : en, terms: [es, en, ...(words ? [words] : [])] };
  };
  const health: Static[] = [
    { id: "sleep", kind: "health", names: "sleepTitle", to: "/actividad", scrollTo: "sleep", words: "sleep sueno dormir dormi fases rem profundo deep noche night" },
    { id: "body-signals", kind: "health", names: "signals.name", to: "/actividad", scrollTo: "body-signals", words: "alerta alert enfermo enfermedad sick illness gripa resfriado cold fiebre fever infeccion senales signals" },
    { id: "total-kcal", kind: "health", names: "ahTotalKcal", to: "/actividad", scrollTo: "metric-totalKcal", words: "calorias calories gasto quemadas burned" },
    ...HEALTH_METRICS.map((m): Static => ({ id: `metric-${m}`, kind: "health", names: `ahMetric.${m}` as MessageKey, to: "/actividad", scrollTo: `metric-${m}`, words: HEALTH_WORDS[m] })),
  ];
  const body: Static[] = [
    { id: "measure-bodyFat", kind: "body", names: "reportItem.bodyFat", to: "/cuerpo", scrollTo: "measure-bodyFat", words: "grasa fat porcentaje" },
    { id: "measure-bmi", kind: "body", names: "reportItem.bmi", to: "/cuerpo", scrollTo: "measure-bmi", words: "imc bmi masa corporal" },
    { id: "measure-muscleIndex", kind: "body", names: "skeletalMuscle", to: "/cuerpo", scrollTo: "measure-muscleIndex", words: "musculo muscle esqueletico indice" },
    { id: "measure-waist", kind: "body", names: "reportItem.waist", to: "/cuerpo", scrollTo: "measure-waist", words: "cintura waist" },
    { id: "measure-water", kind: "body", names: "bodyWater", to: "/cuerpo", scrollTo: "measure-water", words: "agua water hidratacion" },
    { id: "measure-ffm", kind: "body", names: "fatFreeMass", to: "/cuerpo", scrollTo: "measure-ffm", words: "masa magra lean" },
    { id: "measure-bmr", kind: "body", names: "bmr", to: "/cuerpo", scrollTo: "measure-bmr", words: "metabolismo basal bmr calorias" },
    { id: "measure-protein", kind: "body", names: "body.protein", to: "/cuerpo", scrollTo: "measure-protein", words: "proteina protein" },
    { id: "tape-neck", kind: "body", names: "measure.neck", to: "/cuerpo/medidas", words: "cuello neck cinta" },
    { id: "tape-chest", kind: "body", names: "measure.chest", to: "/cuerpo/medidas", words: "pecho chest torax cinta" },
    { id: "tape-arm", kind: "body", names: "measure.arm", to: "/cuerpo/medidas", words: "brazo arm biceps cinta" },
    { id: "tape-thigh", kind: "body", names: "measure.thigh", to: "/cuerpo/medidas", words: "muslo thigh pierna leg cinta" },
    { id: "tape-suprailiac", kind: "body", names: "measure.suprailiac", to: "/cuerpo/medidas", words: "suprailiaco plicometro caliper pliegue skinfold" },
    { id: "fat-navy", kind: "body", names: "measures.fatTitle", to: "/cuerpo", scrollTo: "measures-fat", words: "marina navy grasa fat plicometro caliper" },
  ];
  return [...PAGES, ...health, ...body].map(make);
}

/** What the person saved: recipes, plans, exercises, routines and the tests of their latest study. */
function useSavedEntries(open: boolean, lang: "es" | "en"): SearchEntry[] {
  const week = mondayOf(localIso(Date.now()));
  const diet = useQuery({ queryKey: ["diet", week], queryFn: () => api.diet(week), enabled: open });
  const gym = useQuery({ queryKey: ["gym"], queryFn: api.gym, enabled: open });
  const labs = useQuery({ queryKey: ["labs"], queryFn: api.labs, enabled: open });
  return useMemo(() => {
    const out: SearchEntry[] = [];
    for (const r of diet.data?.recipes ?? []) {
      out.push({ id: `recipe-${r.id}`, kind: "recipe", label: r.title, terms: [r.title, ...r.tags, "receta recipe"], to: `/comida/receta/${r.id}`, emoji: r.emoji });
    }
    for (const p of diet.data?.plans ?? []) {
      out.push({ id: `plan-${p.id}`, kind: "plan", label: p.name, terms: [p.name, p.source ?? "", "plan dieta diet"], to: "/comida/dieta" });
    }
    for (const e of gym.data?.exercises ?? []) {
      out.push({ id: `exercise-${e.id}`, kind: "exercise", label: e.name, terms: [e.name, ...e.muscles, "ejercicio exercise"], to: `/ejercicio/${e.id}`, emoji: e.emoji });
    }
    for (const r of gym.data?.routines ?? []) {
      out.push({ id: `routine-${r.id}`, kind: "routine", label: r.name, terms: [r.name, "rutina routine"], to: "/ejercicio" });
    }
    const latest = [...(labs.data ?? [])].sort((a, b) => b.takenAt.localeCompare(a.takenAt))[0];
    for (const result of latest?.results ?? []) {
      const known = labTest(result.key);
      out.push({
        id: `lab-${result.key}`,
        kind: "lab",
        label: known?.[lang] ?? result.name,
        terms: [known?.es ?? "", known?.en ?? "", result.name, result.group === "ecg" ? "electrocardiograma ecg" : "estudio analisis lab"],
        to: `/estudios/${latest!.id}`,
        scrollTo: `lab-${result.key}`,
      });
    }
    return out;
  }, [diet.data, gym.data, labs.data, lang]);
}

const ICON: Record<SearchKind, ReactNode> = {
  page: <FiFileText aria-hidden />,
  setting: <FiSettings aria-hidden />,
  health: <FiActivity aria-hidden />,
  body: <ScaleIcon size={18} />,
  lab: <FiDroplet aria-hidden />,
  recipe: <FiBookOpen aria-hidden />,
  plan: <FiCalendar aria-hidden />,
  exercise: <DumbbellIcon size={18} />,
  routine: <DumbbellIcon size={18} />,
};

/** Shown before anything is typed. */
const SUGGESTED = ["metric-steps", "sleep", "weighins", "diet", "gym", "labs", "set-health"];

function SearchPanel({ onClose }: { onClose: () => void }) {
  const { t, tf, lang } = useI18n();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const saved = useSavedEntries(true, lang);
  const all = useMemo(() => [...staticEntries(lang), ...saved], [lang, saved]);
  const results = query.trim() ? searchEntries(all, query) : SUGGESTED.map((id) => all.find((e) => e.id === id)).filter((e): e is SearchEntry => !!e);

  useEffect(() => {
    input.current?.focus();
    // The page under it does not scroll while it is open.
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
    };
  }, []);
  useEffect(() => setActive(0), [query]);

  const go = (entry: SearchEntry) => {
    onClose();
    navigate(entry.to, { state: entry.scrollTo ? { scrollTo: entry.scrollTo } : undefined });
  };

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={t("search.open")} className="fixed inset-0 z-50 overflow-y-auto bg-bg">
      <div className="mx-auto max-w-md px-4 pt-[calc(env(safe-area-inset-top)+0.75rem)] pb-[calc(env(safe-area-inset-bottom)+2rem)]">
        <div className="flex items-center gap-2">
          <label className="flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-2xl border border-line bg-surface px-3.5 focus-within:border-brand">
            <FiSearch size={18} className="shrink-0 text-muted" aria-hidden />
            <input
              ref={input}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") onClose();
                else if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setActive((i) => Math.min(i + 1, results.length - 1));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setActive((i) => Math.max(i - 1, 0));
                } else if (e.key === "Enter" && results[active]) go(results[active]);
              }}
              placeholder={t("search.placeholder")}
              aria-label={t("search.open")}
              aria-controls="search-results"
              aria-activedescendant={results[active] ? `search-${results[active].id}` : undefined}
              autoComplete="off"
              enterKeyHint="go"
              className="min-w-0 flex-1 bg-transparent text-base font-semibold text-ink outline-none placeholder:font-medium placeholder:text-muted [&::-webkit-search-cancel-button]:appearance-none"
            />
          </label>
          <button type="button" onClick={onClose} className="min-h-11 shrink-0 px-1 text-base font-bold text-brand-text">
            {t("search.cancel")}
          </button>
        </div>

        <p className="mx-1 mt-5 mb-2 text-[13px] font-extrabold tracking-[0.06em] text-muted uppercase">{query.trim() ? t("search.results") : t("search.suggested")}</p>
        {results.length === 0 ? (
          <p className="mx-1 text-sm font-semibold text-ink-2">{tf("search.none", { q: query.trim() })}</p>
        ) : (
          <ul id="search-results" role="listbox" className="overflow-hidden rounded-[22px] border border-line bg-surface">
            {results.map((entry, i) => (
              <li key={entry.id} id={`search-${entry.id}`} role="option" aria-selected={i === active} className="border-t border-line first:border-t-0">
                <button
                  type="button"
                  onClick={() => go(entry)}
                  onMouseEnter={() => setActive(i)}
                  className={`flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left ${i === active ? "bg-surface-2" : ""}`}
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-lg text-brand-text">{entry.emoji || ICON[entry.kind]}</span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-[15px] font-bold text-ink">{entry.label}</span>
                    <span className="text-xs font-semibold text-muted">{t(`search.kind.${entry.kind}` as MessageKey)}</span>
                  </span>
                  <FiChevronRight size={18} className="shrink-0 text-muted" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** The magnifier in each tab's header; it opens the search over the whole screen. */
export function SearchButton() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label={t("search.open")}
        title={t("search.open")}
        onClick={() => setOpen(true)}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-ink-2 transition hover:text-ink active:scale-95"
      >
        <FiSearch size={19} strokeWidth={2.3} aria-hidden />
      </button>
      {open && <SearchPanel onClose={() => setOpen(false)} />}
    </>
  );
}

/**
 * After a search opens a page at one of its sections, scrolls there once it has loaded (pages
 * load their data after they open) and highlights it for a moment.
 */
export function useScrollToSearchHit() {
  const location = useLocation();
  const target = (location.state as { scrollTo?: string } | null)?.scrollTo;
  useEffect(() => {
    if (!target) return;
    let tries = 0;
    const timer = window.setInterval(() => {
      const el = document.getElementById(target);
      if (!el && ++tries < 40) return;
      window.clearInterval(timer);
      if (!el) return;
      // A folded row (a lab result) opens so what was searched for shows.
      if (el instanceof HTMLDetailsElement) el.open = true;
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.remove("search-hit");
      void el.offsetWidth;
      el.classList.add("search-hit");
      window.setTimeout(() => el.classList.remove("search-hit"), 2_200);
    }, 100);
    return () => window.clearInterval(timer);
  }, [location.key, target]);
}
