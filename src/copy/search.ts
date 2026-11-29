/* Text for the search in the tabs' headers. Every key needs both languages. */
const es = {
  "search.open": "Buscar",
  "search.placeholder": "Pasos, sueño, colesterol, recetas…",
  "search.cancel": "Cancelar",
  "search.none": "Nada coincide con «{q}».",
  "search.suggested": "Sugerencias",
  "search.results": "Resultados",
  "search.kind.page": "Página",
  "search.kind.setting": "Ajustes",
  "search.kind.health": "Actividad · Apple Salud",
  "search.kind.body": "Cuerpo",
  "search.kind.lab": "Último estudio",
  "search.kind.recipe": "Receta",
  "search.kind.plan": "Plan de dieta",
  "search.kind.exercise": "Ejercicio",
  "search.kind.routine": "Rutina",
};

export const searchCopy = {
  es,
  en: {
    "search.open": "Search",
    "search.placeholder": "Steps, sleep, cholesterol, recipes…",
    "search.cancel": "Cancel",
    "search.none": "Nothing matches “{q}”.",
    "search.suggested": "Suggestions",
    "search.results": "Results",
    "search.kind.page": "Page",
    "search.kind.setting": "Settings",
    "search.kind.health": "Activity · Apple Health",
    "search.kind.body": "Body",
    "search.kind.lab": "Latest lab study",
    "search.kind.recipe": "Recipe",
    "search.kind.plan": "Diet plan",
    "search.kind.exercise": "Exercise",
    "search.kind.routine": "Routine",
  } satisfies Record<keyof typeof es, string>,
};
