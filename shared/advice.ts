import { z } from "zod";
import { type RecipeLink, recipeLinkSchema } from "./diet.ts";

/*
 * Advice Claude writes for the person through the connector, after reading their data: what to
 * change in their food, gym, body, sleep or movement. The app lists it newest first, marks what
 * is new and lets the person pin what they want to keep in view.
 */

export const ADVICE_TOPICS = ["food", "gym", "body", "sleep", "activity", "general"] as const;
export type AdviceTopic = (typeof ADVICE_TOPICS)[number];

const text = (max: number) => z.string().trim().max(max);

export const adviceInputSchema = z.object({
  title: text(120).min(1),
  /** Plain text; line breaks are kept. */
  body: text(3_000).min(1),
  topic: z.enum(ADVICE_TOPICS),
  /** Pages that back it up or show how: a MuscleWiki exercise, a recipe, a guideline. */
  links: z.array(recipeLinkSchema).max(3).optional(),
});
export type AdviceInput = z.input<typeof adviceInputSchema>;

export interface AdviceDto {
  id: string;
  title: string;
  body: string;
  topic: AdviceTopic;
  links: RecipeLink[];
  pinned: boolean;
  /** Null while it has not been seen in the app. */
  readAt: string | null;
  createdAt: string;
}
