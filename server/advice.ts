import express, { type RequestHandler } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { type AdviceDto, type AdviceInput, adviceInputSchema } from "../shared/advice.ts";
import type { AdviceDoc, Collections } from "./db.ts";
import { asyncRoute } from "./http.ts";
import { messages, notifyUser, type PushSender } from "./push.ts";

/*
 * Advice from Claude, shared by the app's API (adviceRoutes below) and the connector, which writes
 * it. The app only reads it, marks it read, pins it and deletes it.
 */

export function toAdviceDto(d: AdviceDoc): AdviceDto {
  return {
    id: d._id.toHexString(),
    title: d.title,
    body: d.body,
    topic: d.topic,
    links: d.links,
    pinned: d.pinned,
    readAt: d.readAt?.toISOString() ?? null,
    createdAt: d.createdAt.toISOString(),
  };
}

/** Saves a piece of advice and tells the person's devices, if they allow it. */
export async function addAdvice(c: Collections, push: PushSender | undefined, userId: ObjectId, raw: AdviceInput): Promise<AdviceDoc> {
  const a = adviceInputSchema.parse(raw);
  const doc: AdviceDoc = {
    _id: new ObjectId(),
    userId,
    title: a.title,
    body: a.body,
    topic: a.topic,
    links: (a.links ?? []).map((l) => ({ url: l.url, label: l.label || null })),
    pinned: false,
    readAt: null,
    createdAt: new Date(),
  };
  await c.advice.insertOne(doc);
  await notifyUser(c, push, userId, "advice", (lang) => messages.advice(lang, doc.title));
  return doc;
}

/** Pinned first, then newest first. */
export async function adviceOf(c: Collections, userId: ObjectId, limit = 100): Promise<AdviceDoc[]> {
  return c.advice.find({ userId }).sort({ pinned: -1, createdAt: -1 }).limit(limit).toArray();
}

export async function deleteAdvice(c: Collections, userId: ObjectId, id: ObjectId): Promise<boolean> {
  return (await c.advice.deleteOne({ _id: id, userId })).deletedCount > 0;
}

// ---- HTTP -------------------------------------------------------------------------------------

const objectId = z.string().regex(/^[0-9a-f]{24}$/).transform((x) => new ObjectId(x));

export function adviceRoutes({ collections, withUser }: { collections: () => Collections; withUser: () => RequestHandler }) {
  const router = express.Router();
  const status = (res: express.Response, ok: boolean) => res.status(ok ? 204 : 404).end();

  router.get(
    "/advice",
    withUser(),
    asyncRoute(async (req, res) => {
      res.json((await adviceOf(collections(), req.user!._id)).map(toAdviceDto));
    }),
  );
  // Everything not read yet, read now: the list was opened.
  router.post(
    "/advice/read",
    withUser(),
    asyncRoute(async (req, res) => {
      await collections().advice.updateMany({ userId: req.user!._id, readAt: null }, { $set: { readAt: new Date() } });
      res.status(204).end();
    }),
  );
  router.put(
    "/advice/:id/pin",
    withUser(),
    asyncRoute(async (req, res) => {
      const pinned = z.boolean().parse(req.body?.pinned);
      const found = await collections().advice.updateOne({ _id: objectId.parse(req.params.id), userId: req.user!._id }, { $set: { pinned } });
      status(res, found.matchedCount > 0);
    }),
  );
  router.delete(
    "/advice/:id",
    withUser(),
    asyncRoute(async (req, res) => {
      status(res, await deleteAdvice(collections(), req.user!._id, objectId.parse(req.params.id)));
    }),
  );
  return router;
}
