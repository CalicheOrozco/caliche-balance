import { BASELINE_DAYS, bodyAlert, type BodyAlert } from "../shared/bodySignals.ts";
import { toHealthDayDto } from "./appleHealthRoutes.ts";
import type { Collections, UserDoc } from "./db.ts";
import { messages, notifyUser, type PushSender } from "./push.ts";

/** The latest nights against the person's baseline (shared/bodySignals.ts). */
export async function bodyAlertFor(c: Collections, user: Pick<UserDoc, "_id">, today: string): Promise<BodyAlert | null> {
  const docs = await c.healthDays
    .find({ userId: user._id })
    .sort({ date: -1 })
    .limit(BASELINE_DAYS + 10)
    .toArray();
  return bodyAlert(docs.map(toHealthDayDto), today);
}

/**
 * After new Apple Health days: notifies once per episode when the nights look like the body
 * fighting something (level "alert"). The episode is its first night, so the hourly sends that
 * follow do not notify again. Never throws: a failed check must not fail the send.
 */
export async function checkBodySignals(c: Collections, push: PushSender | undefined, user: UserDoc, today: string): Promise<void> {
  try {
    const alert = await bodyAlertFor(c, user, today);
    if (alert?.level !== "alert") return;
    const since = alert.signals[0]!.date;
    if (user.bodyAlertSince === since) return;
    await c.users.updateOne({ _id: user._id }, { $set: { bodyAlertSince: since } });
    await notifyUser(c, push, user._id, "bodySignals", (lang) => messages.bodySignals(lang, alert.nights));
  } catch (error) {
    console.error("body signals check failed", (error as Error).message);
  }
}
