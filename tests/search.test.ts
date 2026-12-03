import { describe, expect, it } from "vitest";
import { normalize, type SearchEntry, searchEntries } from "../src/searchIndex.ts";

const entry = (id: string, label: string, terms: string[], kind: SearchEntry["kind"] = "health"): SearchEntry => ({ id, kind, label, terms, to: "/" });

const entries = [
  entry("steps", "Pasos", ["Pasos", "Steps", "step pasos caminar walk"]),
  entry("steps-history", "Historial de pasos", ["Historial de pasos", "Steps history", "meses años"], "page"),
  entry("sleep", "Tu sueño", ["Tu sueño", "Your sleep", "dormir fases rem"]),
  entry("cholesterol", "Colesterol total", ["Colesterol total", "Total cholesterol", "estudio analisis"], "lab"),
  entry("stairs", "Velocidad subiendo escaleras", ["Velocidad subiendo escaleras", "Stair speed up"]),
];

describe("search", () => {
  it("finds by either language, without accents, from the first letters", () => {
    expect(searchEntries(entries, "step").map((e) => e.id)).toEqual(["steps", "steps-history"]);
    expect(searchEntries(entries, "pas").map((e) => e.id)).toEqual(["steps", "steps-history"]);
    expect(searchEntries(entries, "sueno")[0]!.id).toBe("sleep");
    expect(searchEntries(entries, "DORMIR")[0]!.id).toBe("sleep");
    expect(searchEntries(entries, "coles")[0]!.id).toBe("cholesterol");
  });

  it("needs every word and ranks the name above other words", () => {
    expect(searchEntries(entries, "historial pasos").map((e) => e.id)).toEqual(["steps-history"]);
    expect(searchEntries(entries, "escaleras sub").map((e) => e.id)).toEqual(["stairs"]);
    expect(searchEntries(entries, "xyz")).toEqual([]);
    expect(searchEntries(entries, "   ")).toEqual([]);
  });

  it("normalizes text", () => {
    expect(normalize("  Sueño  Profundo ")).toBe("sueno profundo");
  });
});
