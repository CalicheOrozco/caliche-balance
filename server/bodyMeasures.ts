import express, { type RequestHandler } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { type BodyMeasureDto, bodyMeasureInputSchema, toBodyMeasureValues } from "../shared/bodyMeasures.ts";
import type { BodyMeasureDoc, Collections } from "./db.ts";
import { asyncRoute } from "./http.ts";

/** Records of tape and caliper measures, from the app or from Claude. */

export const MAX_BODY_MEASURES = 1000;

export function toBodyMeasureDto(doc: BodyMeasureDoc): BodyMeasureDto {
  return {
    id: doc._id.toHexString(),
    measuredAt: doc.measuredAt.toISOString(),
    waistCm: doc.waistCm ?? null,
    neckCm: doc.neckCm ?? null,
    chestCm: doc.chestCm ?? null,
    armCm: doc.armCm ?? null,
    thighCm: doc.thighCm ?? null,
    hipCm: doc.hipCm ?? null,
    suprailiacMm: doc.suprailiacMm ?? null,
    note: doc.note ?? null,
    source: doc.source,
  };
}

export async function listBodyMeasures(c: Collections, userId: ObjectId, limit = MAX_BODY_MEASURES): Promise<BodyMeasureDoc[]> {
  return c.bodyMeasures.find({ userId }).sort({ measuredAt: -1 }).limit(limit).toArray();
}

/** Adds a record, or replaces the one with `id` (null when it is not this person's). */
export async function saveBodyMeasure(
  c: Collections,
  userId: ObjectId,
  raw: unknown,
  source: BodyMeasureDoc["source"],
  id?: ObjectId,
): Promise<BodyMeasureDoc | null> {
  const input = bodyMeasureInputSchema.parse(raw);
  const fields = { ...toBodyMeasureValues(input), measuredAt: new Date(input.measuredAt), note: input.note || null };
  if (id) return c.bodyMeasures.findOneAndUpdate({ _id: id, userId }, { $set: fields }, { returnDocument: "after" });
  const doc: BodyMeasureDoc = { _id: new ObjectId(), userId, ...fields, source, createdAt: new Date() };
  await c.bodyMeasures.insertOne(doc);
  return doc;
}

const objectId = z.string().regex(/^[0-9a-f]{24}$/);

export function bodyMeasureRoutes({ withUser, collections }: { withUser: () => RequestHandler; collections: () => Collections }) {
  const router = express.Router();
  router.get(
    "/body-measures",
    withUser(),
    asyncRoute(async (req, res) => {
      res.json((await listBodyMeasures(collections(), req.user!._id)).map(toBodyMeasureDto));
    }),
  );
  router.post(
    "/body-measures",
    withUser(),
    asyncRoute(async (req, res) => {
      const saved = await saveBodyMeasure(collections(), req.user!._id, req.body, "manual");
      res.status(201).json(toBodyMeasureDto(saved!));
    }),
  );
  router.put(
    "/body-measures/:id",
    withUser(),
    asyncRoute(async (req, res) => {
      const saved = await saveBodyMeasure(collections(), req.user!._id, req.body, "manual", new ObjectId(objectId.parse(req.params.id)));
      if (!saved) return res.status(404).json({ error: "not-found" });
      res.json(toBodyMeasureDto(saved));
    }),
  );
  router.delete(
    "/body-measures/:id",
    withUser(),
    asyncRoute(async (req, res) => {
      const result = await collections().bodyMeasures.deleteOne({ _id: new ObjectId(objectId.parse(req.params.id)), userId: req.user!._id });
      res.status(result.deletedCount ? 204 : 404).end();
    }),
  );
  return router;
}
