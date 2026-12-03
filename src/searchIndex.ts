/*
 * The search in the tabs' headers: every page, section and piece of data the app shows, with its
 * name in both languages and a few other words people use for it, so "step", "pasos" or "caminar"
 * all find the steps. Pure, so the matching can be tested without a browser.
 */

export type SearchKind = "page" | "setting" | "health" | "body" | "lab" | "recipe" | "plan" | "exercise" | "routine";

export interface SearchEntry {
  id: string;
  kind: SearchKind;
  /** The name shown, in the person's language. */
  label: string;
  /** Everything it can be found by: names in both languages and other words. */
  terms: string[];
  to: string;
  /** Element id on that page to scroll to and highlight. */
  scrollTo?: string;
  emoji?: string | null;
}

/** Lower case, without accents, so "Sueño" and "sueno" are the same. */
export const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/**
 * How well an entry matches: every word typed must start a word of one of its terms (or, weaker,
 * appear inside one). The name itself beats other words, the start of a term beats a later word,
 * and a short term beats a long one ("step" finds Steps before Steps history). 0 means no match.
 */
function score(entry: SearchEntry, words: string[]): number {
  const label = normalize(entry.label);
  const terms = entry.terms.map(normalize);
  let total = 0;
  for (const w of words) {
    let best = 0;
    for (const [i, term] of [label, ...terms].entries()) {
      const name = i === 0 ? 2 : 1;
      if (term.startsWith(w)) best = Math.max(best, 6 * name + w.length / term.length);
      else if (term.split(/[^a-z0-9]+/).some((part) => part.startsWith(w))) best = Math.max(best, 4 * name);
      else if (w.length >= 3 && term.includes(w)) best = Math.max(best, 1 * name);
    }
    if (best === 0) return 0;
    total += best;
  }
  // Pages and settings first when the rest is about equal: they are where most searches go.
  return total + (entry.kind === "page" || entry.kind === "setting" ? 0.2 : 0);
}

/** The best matches for what was typed, at most `limit`. */
export function searchEntries(entries: SearchEntry[], query: string, limit = 12): SearchEntry[] {
  const words = normalize(query).split(" ").filter(Boolean);
  if (words.length === 0) return [];
  return entries
    .map((entry, i) => ({ entry, i, s: score(entry, words) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.entry);
}
