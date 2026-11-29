import { lazy, type ReactNode, Suspense, useEffect } from "react";
import { FiActivity, FiPlus, FiSun } from "react-icons/fi";
import { Link, NavLink, Navigate, Route, Routes, useLocation } from "react-router";
import type { UserDto } from "../shared/schemas.ts";
import { useMe, useMeasurements } from "./api.ts";
import { useRememberPage } from "./backTo.ts";
import { useScrollToSearchHit } from "./search.tsx";
import { Controls } from "./Controls.tsx";
import { DumbbellIcon, ForkKnifeIcon, ScaleIcon } from "./icons.tsx";
import { useOnline } from "./offline.ts";
import { type MessageKey, useI18n } from "./i18n.tsx";
import { AddPage } from "./pages/Add.tsx";
import { AuthPage } from "./pages/Auth.tsx";
import { BodyPage } from "./pages/Body.tsx";
import { HomePage } from "./pages/Home.tsx";
import { MePage } from "./pages/Me.tsx";
import { ReadingPage } from "./pages/Reading.tsx";
import { AchievementsPage } from "./pages/Achievements.tsx";
import { ProfileForm, SettingsPage } from "./pages/Settings.tsx";
import { useAutoSync } from "./pages/Zepp.tsx";
import { Card, Logo } from "./ui.tsx";

// The chart library is large, so the pages with charts load only when they are opened.
const TrendsPage = lazy(() => import("./pages/History.tsx").then((m) => ({ default: m.TrendsPage })));
const WeighInsPage = lazy(() => import("./pages/History.tsx").then((m) => ({ default: m.WeighInsPage })));
const LabsPage = lazy(() => import("./pages/Labs.tsx").then((m) => ({ default: m.LabsPage })));
const LabStudyPage = lazy(() => import("./pages/Labs.tsx").then((m) => ({ default: m.LabStudyPage })));
const AddLabPage = lazy(() => import("./pages/Labs.tsx").then((m) => ({ default: m.AddLabPage })));
const HistoryPage = lazy(() => import("./pages/History.tsx").then((m) => ({ default: m.HistoryPage })));
const ActivityPage = lazy(() => import("./pages/Activity.tsx").then((m) => ({ default: m.ActivityPage })));
const FoodPage = lazy(() => import("./pages/Food.tsx").then((m) => ({ default: m.FoodPage })));
const DietPage = lazy(() => import("./pages/Diet.tsx").then((m) => ({ default: m.DietPage })));
const ShoppingPage = lazy(() => import("./pages/Diet.tsx").then((m) => ({ default: m.ShoppingPage })));
const AdvicePage = lazy(() => import("./pages/Advice.tsx").then((m) => ({ default: m.AdvicePage })));
const GymPage = lazy(() => import("./pages/Gym.tsx").then((m) => ({ default: m.GymPage })));
const ExercisePage = lazy(() => import("./pages/Gym.tsx").then((m) => ({ default: m.ExercisePage })));
const ExerciseBankPage = lazy(() => import("./pages/Gym.tsx").then((m) => ({ default: m.ExerciseBankPage })));
const ExerciseFormPage = lazy(() => import("./pages/Gym.tsx").then((m) => ({ default: m.ExerciseFormPage })));
const RoutineFormPage = lazy(() => import("./pages/Gym.tsx").then((m) => ({ default: m.RoutineFormPage })));
const PortionsPage = lazy(() => import("./pages/Diet.tsx").then((m) => ({ default: m.PortionsPage })));
const RecipePage = lazy(() => import("./pages/Diet.tsx").then((m) => ({ default: m.RecipePage })));
const RecipeFormPage = lazy(() => import("./pages/Diet.tsx").then((m) => ({ default: m.RecipeFormPage })));
const PlanFormPage = lazy(() => import("./pages/Diet.tsx").then((m) => ({ default: m.PlanFormPage })));
const StepsHistoryPage = lazy(() => import("./pages/Activity.tsx").then((m) => ({ default: m.StepsHistoryPage })));

type Tab = { to: string; key: MessageKey; Icon: (props: { size?: number; strokeWidth?: number }) => ReactNode };

// Five tabs, with Add floating above the bar; the profile is the avatar in each header and Settings is
// reached from Today and the profile.
const TABS: Tab[] = [
  { to: "/", key: "nav.home", Icon: FiSun },
  { to: "/cuerpo", key: "nav.body", Icon: ScaleIcon },
  { to: "/comida", key: "nav.food", Icon: ForkKnifeIcon },
  { to: "/ejercicio", key: "nav.exercise", Icon: DumbbellIcon },
  { to: "/actividad", key: "nav.activity", Icon: FiActivity },
];

/** Pages opened from somewhere else: they have a way back instead of the tab bar. */
const PUSHED = ["/agregar", "/medicion/", "/yo", "/ajustes", "/actividad/pasos", "/ejercicio/", "/consejos", "/historial", "/estudios/", "/comida/receta", "/comida/plan"];

function TabLink({ tab }: { tab: Tab }) {
  const { t } = useI18n();
  return (
    <NavLink
      to={tab.to}
      end={tab.to === "/"}
      className={({ isActive }) =>
        `flex h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.75 text-[11px] font-extrabold whitespace-nowrap transition active:scale-95 ${isActive ? "text-brand" : "text-muted"}`
      }
    >
      <tab.Icon size={22} strokeWidth={2.2} />
      {t(tab.key)}
    </NavLink>
  );
}

function TabBar() {
  const { t } = useI18n();
  // Five equal tabs; the add button floats above the bar's right end, so the bar stays even.
  return (
    <div className="pointer-events-none fixed inset-x-4 bottom-[max(env(safe-area-inset-bottom),12px)] z-30 mx-auto max-w-99.5">
      <Link
        to="/agregar"
        aria-label={t("nav.addMeasurement")}
        className="pointer-events-auto absolute right-1 bottom-full mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-brand text-brand-ink shadow-(--fab-shadow) transition active:scale-95"
      >
        <FiPlus size={26} strokeWidth={2.6} aria-hidden />
      </Link>
      <nav
        aria-label={t("nav.main")}
        className="pointer-events-auto flex h-18 items-center justify-between rounded-[36px] border border-line bg-(--tab-bg) px-1.5 shadow-(--tab-shadow) backdrop-blur-xl"
      >
        {TABS.map((tab) => (
          <TabLink key={tab.to} tab={tab} />
        ))}
      </nav>
    </div>
  );
}

function Shell({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const online = useOnline();
  const { pathname } = useLocation();
  useRememberPage();
  useScrollToSearchHit();
  const pushed = PUSHED.some((p) => pathname.startsWith(p));
  return (
    <div className="mx-auto min-h-dvh max-w-md">
      {/*
        iOS 26 blurs whatever sits right under the status bar in a home-screen app. A solid strip there
        gives the blur a plain color, and the page starts below it so it never looks cut off.
      */}
      <div className="pointer-events-none fixed inset-x-0 top-0 z-40 h-[env(safe-area-inset-top)] bg-bg" aria-hidden />
      <main
        className={`px-4 ${pushed ? "pt-[calc(env(safe-area-inset-top)+1.25rem)] pb-[calc(env(safe-area-inset-bottom)+3rem)]" : "pt-[calc(env(safe-area-inset-top)+1.75rem)] pb-[calc(env(safe-area-inset-bottom)+11rem)]"}`}
      >
        {!online && <p className="mb-4 rounded-2xl bg-warn-soft px-4 py-3 text-sm font-semibold text-warn-text">{t("offlineBanner")}</p>}
        {children}
      </main>
      {!pushed && <TabBar />}
    </div>
  );
}

function SignedIn({ user }: { user: UserDto }) {
  const { t } = useI18n();
  const measurements = useMeasurements();
  const profile = user.profile;
  useAutoSync();

  if (!profile) {
    return (
      <main className="mx-auto max-w-md px-4 pt-[calc(env(safe-area-inset-top)+0.75rem)] pb-10">
        <div className="mb-6 flex justify-end">
          <Controls />
        </div>
        <div className="mb-6 flex items-center gap-3">
          <Logo size={44} />
          <div>
            <h1 className="text-2xl font-bold">{t("profileTitle")}</h1>
            <p className="text-ink-2">{t("profileIntro")}</p>
          </div>
        </div>
        <Card>
          <ProfileForm user={user} />
        </Card>
      </main>
    );
  }

  const list = measurements.data ?? [];
  return (
    <Shell>
      {measurements.isPending ? (
        <p className="py-10 text-center text-muted">…</p>
      ) : (
        <Routes>
          <Route
            path="/"
            element={
              // streakReward is missing on an account cached offline by an older version of the app.
              <HomePage profile={profile} measurements={list} username={user.username} goals={user.goals} streakReward={user.streakReward ?? null}
                // Missing on an account cached offline by an older version of the app.
                appleHealthConnected={user.appleHealth != null}
              />
            }
          />
          <Route
            path="/logros"
            element={<AchievementsPage user={user} profile={profile} />}
          />
          <Route path="/cuerpo" element={<BodyPage profile={profile} measurements={list} />} />
          <Route
            path="/cuerpo/tendencias"
            element={
              <Suspense fallback={<p className="py-10 text-center text-muted">…</p>}>
                <TrendsPage profile={profile} measurements={list} goals={user.goals} />
              </Suspense>
            }
          />
          <Route
            path="/cuerpo/pesadas"
            element={
              <Suspense fallback={<p className="py-10 text-center text-muted">…</p>}>
                <WeighInsPage profile={profile} measurements={list} goals={user.goals} />
              </Suspense>
            }
          />
          <Route
            path="/cuerpo/estudios"
            element={
              <Suspense fallback={<p className="py-10 text-center text-muted">…</p>}>
                <LabsPage profile={profile} measurements={list} />
              </Suspense>
            }
          />
          <Route
            path="/estudios/nuevo"
            element={
              <Suspense fallback={<p className="py-10 text-center text-muted">…</p>}>
                <AddLabPage profile={profile} />
              </Suspense>
            }
          />
          <Route
            path="/estudios/:id"
            element={
              <Suspense fallback={<p className="py-10 text-center text-muted">…</p>}>
                <LabStudyPage profile={profile} measurements={list} />
              </Suspense>
            }
          />
          <Route
            path="/historial"
            element={
              <Suspense fallback={<p className="py-10 text-center text-muted">…</p>}>
                <HistoryPage profile={profile} measurements={list} goals={user.goals} />
              </Suspense>
            }
          />
          <Route
            path="/actividad"
            element={
              <Suspense fallback={<p className="py-10 text-center text-muted">…</p>}>
                <ActivityPage user={user} />
              </Suspense>
            }
          />
          <Route
            path="/comida"
            element={
              <Suspense fallback={<p className="py-10 text-center text-muted">…</p>}>
                <FoodPage user={user} profile={profile} measurements={list} />
              </Suspense>
            }
          />
          {(
            [
              ["/comida/dieta", <DietPage />],
              ["/comida/porciones", <PortionsPage />],
              ["/comida/super", <ShoppingPage />],
              ["/comida/receta/nueva", <RecipeFormPage />],
              ["/comida/receta/:id", <RecipePage />],
              ["/comida/receta/:id/editar", <RecipeFormPage />],
              ["/comida/plan/nuevo", <PlanFormPage />],
              ["/comida/plan/:id/editar", <PlanFormPage />],
              ["/consejos", <AdvicePage />],
              ["/ejercicio", <GymPage />],
              ["/ejercicio/:id", <ExercisePage />],
              ["/ejercicio/banco", <ExerciseBankPage />],
              ["/ejercicio/nuevo", <ExerciseFormPage />],
              ["/ejercicio/:id/editar", <ExerciseFormPage />],
              ["/ejercicio/rutina/nueva", <RoutineFormPage />],
              ["/ejercicio/rutina/:id/editar", <RoutineFormPage />],
              ["/actividad/gym", <Navigate to="/ejercicio" replace />],
            ] as const
          ).map(([path, page]) => (
            <Route key={path} path={path} element={<Suspense fallback={<p className="py-10 text-center text-muted">…</p>}>{page}</Suspense>} />
          ))}
          <Route
            path="/actividad/pasos"
            element={
              <Suspense fallback={<p className="py-10 text-center text-muted">…</p>}>
                <StepsHistoryPage user={user} />
              </Suspense>
            }
          />
          <Route path="/yo" element={<MePage profile={profile} measurements={list} goals={user.goals} />} />
          <Route path="/medicion/:id" element={<ReadingPage profile={profile} measurements={list} />} />
          <Route path="/agregar" element={<AddPage profile={profile} />} />
          <Route path="/ajustes" element={<SettingsPage user={user} />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      )}
    </Shell>
  );
}

export function App() {
  const me = useMe();
  const { t, lang, setLang } = useI18n();
  const online = useOnline();
  const profileLang = me.data?.profile?.language;

  // The saved profile language wins over the device language once signed in.
  useEffect(() => {
    if (profileLang && profileLang !== lang) setLang(profileLang);
  }, [profileLang]);

  if (me.isPending) {
    // Offline with nothing saved yet: say so instead of showing a blank screen.
    return online ? null : (
      <main className="mx-auto flex min-h-dvh max-w-md items-center px-6 text-center text-ink-2">
        <p>{t("offlineNoData")}</p>
      </main>
    );
  }
  if (!me.data) return <AuthPage />;
  return <SignedIn user={me.data} />;
}
