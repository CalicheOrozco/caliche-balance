import express, { type Request, type RequestHandler, type Response } from "express";
import { z } from "zod";
import { localDay } from "../shared/achievements.ts";
import {
  type AppleHealthStatus,
  HEALTH_METRICS,
  type HealthAttempt,
  type HealthDayDto,
  type HealthMetric,
  healthPartsSchema,
  partsLine,
  readHealthSend,
  shortcutVersionOf,
  withoutParts,
} from "../shared/health.ts";
import { autoExportWorkouts, fromAutoExport, isAutoExport } from "../shared/healthAutoExport.ts";
import { importHealthWorkouts, toWorkoutDto } from "./gym.ts";
import { checkBodySignals } from "./bodySignals.ts";
import { DEFAULT_TIME_ZONE } from "./achievementCheck.ts";
import type { PushSender } from "./push.ts";
import { hashSecret, newSecret } from "./auth.ts";
import type { Collections, HealthDayDoc, UserDoc } from "./db.ts";
import { asyncRoute, clientIp, hitRateLimit, peekRateLimit, sendRateLimited } from "./http.ts";
import { saveHealthDays } from "./services.ts";

interface Context {
  collections: () => Collections;
  withUser: () => RequestHandler;
  push?: PushSender;
}

/** Keys start with a recognizable prefix so a pasted key is easy to tell from other secrets. */
const KEY_PREFIX = "cbh_";
/** Wrong keys allowed per address before it has to wait (a key is 32 random bytes; this stops noise, not guessing). */
const BAD_KEY_LIMIT = 20;
const BAD_KEY_WINDOW_MS = 60 * 60 * 1000;
const MAX_DAYS = 3_700;
/** Characters of the last send kept for Settings; one run of the Shortcut is about 3,000. */
const RECEIVED_MAX = 20_000;

export function toHealthDayDto(d: HealthDayDoc): HealthDayDto {
  const metrics = Object.fromEntries(HEALTH_METRICS.map((m) => [m, d[m] ?? null])) as Record<HealthMetric, number | null>;
  return { date: d.date, ...metrics, sleep: d.sleep ?? null, symptoms: d.symptoms ?? {} };
}

export function toAppleHealthStatus(a: NonNullable<UserDoc["appleHealth"]>): AppleHealthStatus {
  return {
    since: a.since.toISOString(),
    lastSyncAt: a.lastSyncAt?.toISOString() ?? null,
    lastAttempt: a.lastAttempt ? { ...a.lastAttempt, at: a.lastAttempt.at.toISOString() } : null,
  };
}

/** The key from "Authorization: Bearer cbh_…", or the key pasted alone (apps like Health Auto Export make that easy to do). */
function bearer(req: Request): string | null {
  const match = /^(?:Bearer\s+)?(\S+)$/i.exec((req.get("authorization") ?? "").trim());
  return match ? match[1]! : null;
}

export function appleHealthRoutes({ collections, withUser, push }: Context) {
  const router = express.Router();

  // A new key replaces the old one; it is shown once and only its hash is kept.
  router.post(
    "/me/apple-health/key",
    withUser(),
    asyncRoute(async (req, res) => {
      const key = `${KEY_PREFIX}${newSecret()}`;
      const appleHealth = { keyHash: hashSecret(key), since: new Date(), lastSyncAt: null };
      await collections().users.updateOne({ _id: req.user!._id }, { $set: { appleHealth } });
      res.json({ key, status: toAppleHealthStatus(appleHealth) });
    }),
  );

  // Disconnecting forgets the key; the days already received stay.
  router.delete(
    "/me/apple-health/key",
    withUser(),
    asyncRoute(async (req, res) => {
      await collections().users.updateOne({ _id: req.user!._id }, { $unset: { appleHealth: "" } });
      res.status(204).end();
    }),
  );

  router.get(
    "/me/apple-health/days",
    withUser(),
    asyncRoute(async (req, res) => {
      // More than the server keeps gets all it keeps, not the default.
      const days = Math.min(z.coerce.number().int().min(1).catch(90).parse(req.query.days), MAX_DAYS);
      const docs = await collections().healthDays.find({ userId: req.user!._id }).sort({ date: -1 }).limit(days).toArray();
      res.json(docs.reverse().map(toHealthDayDto));
    }),
  );

  // Which parts of Apple Health the Shortcut leaves out; it asks before every run.
  router.put(
    "/me/apple-health/parts",
    withUser(),
    asyncRoute(async (req, res) => {
      const { exclude } = healthPartsSchema.parse(req.body);
      await collections().users.updateOne({ _id: req.user!._id }, { $set: { healthExclude: [...new Set(exclude)] } });
      res.status(204).end();
    }),
  );

  /** The owner of the key the Shortcut sends, or null after answering 401 (or 429 after too many wrong keys). */
  async function keyOwner(req: Request, res: Response): Promise<UserDoc | null> {
    const c = collections();
    const limitKey = `apple-health:${clientIp(req)}`;
    const limited = await peekRateLimit(c, limitKey, BAD_KEY_LIMIT);
    if (limited?.limited) {
      sendRateLimited(res, limited);
      return null;
    }
    const key = bearer(req);
    const user = key?.startsWith(KEY_PREFIX) ? await c.users.findOne({ "appleHealth.keyHash": hashSecret(key) }) : null;
    if (!user) {
      await hitRateLimit(c, limitKey, BAD_KEY_LIMIT, BAD_KEY_WINDOW_MS);
      res.status(401).json({ error: "invalid-health-key" });
    }
    return user;
  }

  // What the Shortcut reads first: the parts that are on, as ",steps,sleep,".
  router.get(
    "/apple-health/parts",
    asyncRoute(async (req, res) => {
      const user = await keyOwner(req, res);
      if (!user) return;
      res.type("text/plain").send(partsLine(user.healthExclude ?? []));
    }),
  );

  // What the Shortcut calls: the person's key as a bearer token, and one day (or several) of totals.
  router.post(
    "/apple-health/ingest",
    asyncRoute(async (req, res) => {
      const c = collections();
      const user = await keyOwner(req, res);
      if (!user) return;
      // Every run is recorded, failed ones too, so Settings can show which Shortcut ran and why it failed.
      const now = new Date();
      // Health Auto Export posts its own format; it becomes the Shortcut's fields and is read the same way.
      const autoExport = isAutoExport(req.body) ? fromAutoExport(req.body) : null;
      const body: unknown = autoExport ? autoExport.fields : req.body;
      const source = autoExport ? ("autoExport" as const) : ("shortcut" as const);
      const version = autoExport ? null : shortcutVersionOf(req.body);
      // What arrived, as sent, so a run can be checked value by value; the key travels in a header, not here.
      const received = JSON.stringify(req.body ?? null, null, 1).slice(0, RECEIVED_MAX);
      const record = (attempt: Omit<HealthAttempt, "at" | "version" | "received" | "source">) =>
        c.users.updateOne(
          { _id: user._id },
          { $set: { "appleHealth.lastAttempt": { ...attempt, at: now, version, source, received }, ...(attempt.ok ? { "appleHealth.lastSyncAt": now } : {}) } },
        );
      // Parts that are off are dropped even when an older copy of the Shortcut still sends them.
      // Workouts from Health Auto Export: the gym ones become sessions of the routine.
      const sessions = isAutoExport(req.body) ? (await importHealthWorkouts(c, user._id, autoExportWorkouts(req.body))).map(toWorkoutDto) : [];
      // Its workouts automation sends nothing else.
      const onlyWorkouts = isAutoExport(req.body) && Array.isArray(req.body.data.workouts) && !req.body.data.metrics && !req.body.data.symptoms;
      const read = onlyWorkouts ? { days: [], problems: [] } : readHealthSend(withoutParts(body, user.healthExclude ?? []));
      const days = read.days;
      const problems = [...(autoExport?.problems ?? []), ...read.problems];
      if (onlyWorkouts) {
        await record({ ok: true, saved: [], problems, workouts: sessions.length });
        return res.json({ ok: true, saved: [], problems, workouts: sessions });
      }
      if (days.length === 0) {
        await record({ ok: false, saved: [], problems });
        return res.status(400).json({ error: "invalid", fields: problems });
      }
      const today = new Date(localDay(Date.now(), user.timeZone ?? DEFAULT_TIME_ZONE) * 86_400_000).toISOString().slice(0, 10);
      // Values without a date go to today.
      const { docs, counts } = await saveHealthDays(c, push, user._id, days.map((d) => ({ ...d, date: d.date ?? today })));
      await checkBodySignals(c, push, user, today);
      const saved: HealthDayDto[] = docs.map(toHealthDayDto);
      await record({ ok: true, saved: counts, problems, ...(sessions.length ? { workouts: sessions.length } : {}) });
      res.json({ ok: true, saved, problems, workouts: sessions });
    }),
  );

  return router;
}
