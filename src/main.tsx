import { QueryClient } from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { registerSW } from "virtual:pwa-register";
import { App } from "./App.tsx";
import { I18nProvider } from "./i18n.tsx";
import { OFFLINE_MAX_AGE_MS, OFFLINE_VERSION, PERSISTED_QUERIES, offlinePersister } from "./offline.ts";
import "./index.css";

// Installs the service worker. With autoUpdate a new version takes over and the page reloads as
// soon as it is found, but iOS keeps an installed app asleep in the background and only checks on
// a cold start, so it also checks whenever the app comes back to the screen and every minute.
const UPDATE_CHECK_MS = 60_000;
registerSW({
  immediate: true,
  onRegisteredSW(_url, registration) {
    if (!registration) return;
    const check = () => {
      if (navigator.onLine) void registration.update().catch(() => {});
    };
    setInterval(check, UPDATE_CHECK_MS);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") check();
    });
  },
});

// A screen is a separate file named after its contents, so a deploy replaces it. A page still
// running the previous version then asks for a file that is gone and would stay blank: reload it
// once to get the new version, but never more than once a minute, so a real outage cannot loop.
const RELOADED_AT = "chunk-reload-at";
window.addEventListener("vite:preloadError", (event) => {
  try {
    const last = Number(sessionStorage.getItem(RELOADED_AT) ?? 0);
    if (Date.now() - last < 60_000) return;
    sessionStorage.setItem(RELOADED_AT, String(Date.now()));
  } catch {
    // Without storage, still reload: a blank screen is worse.
  }
  event.preventDefault();
  window.location.reload();
});

const queryClient = new QueryClient({
  defaultOptions: {
    // Restored data must not be garbage-collected before the screens use it. Infinity (no cleanup)
    // rather than 90 days: browser timers overflow past ~24.8 days and would fire immediately.
    // Expiry of saved data is handled by maxAge below.
    queries: { retry: 1, refetchOnWindowFocus: true, gcTime: Infinity },
  },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={{
        persister: offlinePersister,
        maxAge: OFFLINE_MAX_AGE_MS,
        buster: OFFLINE_VERSION,
        dehydrateOptions: {
          // Keep whatever data a query has even if its last refresh failed (offline, server down);
          // saving only successful queries would overwrite the stored copy with nothing.
          // "Signed out" (null) is never saved, so a stale copy cannot hide a valid session.
          shouldDehydrateQuery: (query) => query.state.data != null && PERSISTED_QUERIES.has(String(query.queryKey[0])),
        },
      }}
    >
      <I18nProvider>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </I18nProvider>
    </PersistQueryClientProvider>
  </StrictMode>,
);
