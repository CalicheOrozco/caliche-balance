import { FiExternalLink, FiPlus, FiX } from "react-icons/fi";
import type { RecipeLink } from "../shared/diet.ts";
import { useI18n } from "./i18n.tsx";

/*
 * Links of a recipe or an exercise: a direct video file (MuscleWiki's .mp4) plays in place, any
 * other page opens in a new tab. Shared by the diet and the gym.
 */

export const MAX_LINKS = 5;

/** "musclewiki.com" from a link, to name it when it has no name. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** A link straight to a video file, which a <video> can play. */
export const isVideo = (url: string) => /\.(mp4|webm|mov|m4v)(?:[?#]|$)/i.test(url);

/** Hosts whose videos the server passes on (server/videoRoutes.ts). */
const PASSED_ON = ["musclewiki.com", "www.musclewiki.com", "media.musclewiki.com"];

/**
 * Where a <video> loads a video link from. MuscleWiki answers Safari's request for a piece of the
 * file with the whole file, which Safari refuses to play, so its videos come through the app's
 * server, which answers each piece properly. Other videos load straight from their site.
 */
export function playableVideo(url: string): string {
  try {
    const u = new URL(url);
    if (u.protocol === "https:" && PASSED_ON.includes(u.hostname) && /\.mp4$/i.test(u.pathname)) return `/api/video?url=${encodeURIComponent(u.toString())}`;
  } catch {
    // Not a valid address: left as it is.
  }
  return url;
}

export function LinkList({ links }: { links: RecipeLink[] }) {
  if (links.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      {links.map((link, i) =>
        isVideo(link.url) ? (
          <figure key={i} className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
            <video src={playableVideo(link.url)} controls muted loop playsInline preload="metadata" className="block aspect-video w-full bg-black object-contain" />
            <figcaption className="flex items-center justify-between gap-2 px-4 py-2 text-xs font-semibold text-muted">
              <span className="truncate font-bold text-ink-2">{link.label || hostOf(link.url)}</span>
              <a href={link.url} target="_blank" rel="noopener noreferrer" className="shrink-0" aria-label={link.label || hostOf(link.url)}>
                <FiExternalLink size={14} aria-hidden />
              </a>
            </figcaption>
          </figure>
        ) : (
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
        ),
      )}
    </div>
  );
}

export type LinkRow = { label: string; url: string };
export const toLinkRows = (links: RecipeLink[]): LinkRow[] => links.map((l) => ({ label: l.label ?? "", url: l.url }));
export const fromLinkRows = (rows: LinkRow[]): RecipeLink[] => rows.filter((l) => l.url.trim()).map((l) => ({ url: l.url.trim(), label: l.label.trim() || null }));

/** Editing links: a name and an https address per row, up to MAX_LINKS. */
export function LinksEditor({ rows, onChange, title, hint, labelPlaceholder }: { rows: LinkRow[]; onChange: (rows: LinkRow[]) => void; title: string; hint: string; labelPlaceholder: string }) {
  const { t } = useI18n();
  const input = "h-12 rounded-2xl border border-line bg-surface px-3 font-semibold text-ink outline-none focus:border-2 focus:border-brand";
  const set = (i: number, patch: Partial<LinkRow>) => onChange(rows.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <div className="flex flex-col gap-2">
      <span className="text-[13px] font-bold text-ink-2">{title}</span>
      <span className="text-xs text-muted">{hint}</span>
      {rows.map((link, i) => (
        <div key={i} className="flex items-center gap-2">
          <input aria-label={t("diet.form.linkLabel")} placeholder={labelPlaceholder} value={link.label} maxLength={60} onChange={(e) => set(i, { label: e.target.value })} className={`${input} w-28 flex-none`} />
          <input
            aria-label={t("diet.form.linkUrl")}
            type="url"
            inputMode="url"
            placeholder="https://"
            value={link.url}
            onChange={(e) => set(i, { url: e.target.value })}
            className={`${input} w-full min-w-0`}
          />
          <button type="button" aria-label={t("diet.form.remove")} onClick={() => onChange(rows.filter((_, j) => j !== i))} className="flex h-10 w-10 shrink-0 items-center justify-center text-muted">
            <FiX aria-hidden />
          </button>
        </div>
      ))}
      {rows.length < MAX_LINKS && (
        <button type="button" onClick={() => onChange([...rows, { label: "", url: "" }])} className="flex min-h-10 items-center gap-1.5 self-start text-sm font-bold text-brand-text">
          <FiPlus aria-hidden /> {t("diet.form.addLink")}
        </button>
      )}
    </div>
  );
}
