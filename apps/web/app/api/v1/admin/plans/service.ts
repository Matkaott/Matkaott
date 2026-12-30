import "server-only";
import { continuousFrom } from "./availability";
import { apiError } from "../../errors";
import { z } from "zod";
import type { Prisma } from "@matka/database";

export class PlanError extends Error {}
export class StalePlanError extends PlanError {}

// Only a PlanError is about what staff entered. Anything else is ours, so they can retry it.
export function planFailure(error: unknown) {
  if (!(error instanceof PlanError)) return apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
  const stale = error instanceof StalePlanError;
  return Response.json(
    { error: { code: stale ? "STALE_VERSION" : "INVALID_REQUEST", message: error.message } },
    { status: stale ? 409 : 400, headers: { "Cache-Control": "no-store" } },
  );
}
type Db = Prisma.TransactionClient;
type Database = typeof import("@matka/database")["db"];

const integer = z.int32();
const nonNegativeInteger = integer.refine((value) => value >= 0, "Expected a non-negative integer");
const date = z.union([z.date(), z.iso.datetime()]).transform((value) => new Date(value));

export const planInput = z.object({
  planId: z.uuid().optional(),
  id: z.uuid().optional(),
  // The revision shown by the admin list. Updates must name the revision they
  // were based on so a second editor cannot silently overwrite a newer draft.
  version: nonNegativeInteger.optional(),
  code: z.string().trim().min(1).max(80).optional(),
  name: z.string().trim().min(1).max(120),
  originalMinor: integer.optional(),
  original: z.number().positive().optional(),
  amountMinor: integer.optional(),
  priceMinor: integer.optional(),
  discountBps: integer.optional(),
  discountPercent: z.number().min(0).max(99.99).optional(),
  durationDays: integer,
  billingMethods: z
    .array(z.enum(["PREPAID", "RECURRING"]))
    .min(1)
    .max(2)
    .refine((values) => new Set(values).size === values.length),
  hot: z.boolean().default(false),
  displayOrder: nonNegativeInteger.optional(),
  publishedAt: date.optional(),
  retiredAt: date.nullable().optional(),
});

export type PlanInput = z.infer<typeof planInput>;

/** Integer paise calculation. Half paise rounds up, with no floating output. */
export function calculatePrice(originalMinor: number, discountBps: number) {
  if (!Number.isSafeInteger(originalMinor) || originalMinor <= 0 || originalMinor > 2147483647)
    throw new PlanError("Invalid list price");
  if (!Number.isSafeInteger(discountBps) || discountBps < 0 || discountBps > 9999)
    throw new PlanError("Invalid discount");
  const amountMinor = Math.floor((originalMinor * (10000 - discountBps) + 5000) / 10000);
  if (amountMinor <= 0 || amountMinor > originalMinor) throw new PlanError("Invalid selling price");
  return amountMinor;
}

function pricing(input: PlanInput) {
  const originalMinor =
    input.originalMinor ??
    (input.original === undefined ? undefined : Math.round(Number(input.original) * 100));
  if (!originalMinor || !Number.isSafeInteger(originalMinor) || originalMinor <= 0 || originalMinor > 2147483647)
    throw new PlanError("List price must be a positive integer in minor units");
  let discountBps =
    input.discountBps ??
    (input.discountPercent === undefined ? undefined : Math.round(input.discountPercent * 100));
  const requestedAmount = input.amountMinor ?? input.priceMinor;
  if (discountBps === undefined && requestedAmount !== undefined) {
    if (!Number.isSafeInteger(requestedAmount) || requestedAmount <= 0 || requestedAmount > originalMinor)
      throw new PlanError("Selling price must be positive and no greater than list price");
    // The database keeps discounts below 100%, which a very low price would round up to.
    discountBps = Math.min(9999, Math.round(((originalMinor - requestedAmount) * 10000) / originalMinor));
    return { originalMinor, discountBps, amountMinor: requestedAmount };
  }
  discountBps ??= 0;
  const amountMinor = calculatePrice(originalMinor, discountBps);
  return { originalMinor, discountBps, amountMinor };
}

function slug(name: string) {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 60) || "plan"
  );
}

async function uniqueCode(db: Db, requested: string | undefined, name: string, id?: string) {
  const base = slug(requested || name);
  let code = base;
  for (let suffix = 2; ; suffix += 1) {
    const found = await db.plan.findUnique({ where: { code } });
    if (!found || found.id === id) return code;
    code = `${base}-${suffix}`;
  }
}

async function currentVersion(db: Db, planId: string) {
  return db.planVersion.findFirst({
    where: { planId },
    orderBy: { version: "desc" },
  });
}

// Makes room for a version that starts at the given time. A version still waiting to start is
// dropped, and one on sale carries on until then, unless its own end comes first.
async function handOver(tx: Db, planId: string, startsAt: Date) {
  const now = new Date();
  const offers = await tx.offer.findMany({
    where: { planId, OR: [{ retiredAt: null }, { retiredAt: { gt: now } }] },
    include: { planVersion: { select: { terms: true } } },
  });
  for (const { id, publishedAt, retiredAt, planVersion } of offers) {
    if (!publishedAt) continue;
    // An earlier schedule may have cut the offer short. Its version keeps the end staff chose.
    const { retiredAt: chosen = retiredAt } = planVersion.terms as { retiredAt?: string | null };
    const end = chosen && new Date(chosen) < startsAt ? new Date(chosen) : startsAt;
    await tx.offer.update({ where: { id }, data: { retiredAt: publishedAt > now ? publishedAt : end } });
  }
}

async function checkCoverage(tx: Db) {
  const now = new Date();
  const windows = await tx.offer.findMany({
    where: {
      market: "IN",
      currency: "INR",
      plan: { archivedAt: null },
      publishedAt: { not: null },
      OR: [{ retiredAt: null }, { retiredAt: { gt: now } }],
    },
    select: { publishedAt: true, retiredAt: true },
  });
  if (!continuousFrom(windows, now))
    throw new PlanError("Keep at least one offer available now and after every scheduled change.");
}

function offerBody(
  input: PlanInput,
  values: ReturnType<typeof pricing>,
  planId: string,
  versionId: string,
  method: "PREPAID" | "RECURRING",
  publishedAt: Date,
) {
  return {
    planId,
    planVersionId: versionId,
    market: "IN",
    currency: "INR",
    amountMinor: values.amountMinor,
    originalMinor: values.originalMinor,
    discountBps: values.discountBps,
    durationDays: input.durationDays,
    billingMethod: method,
    terms: {
      billingMethod: method,
      amountMinor: values.amountMinor,
      originalMinor: values.originalMinor,
      discountBps: values.discountBps,
    },
    publishedAt,
    retiredAt: input.retiredAt ?? null,
  };
}

export async function adminPlans(db: Db | Database) {
  const plans = await db.plan.findMany({
    include: {
      versions: {
        orderBy: { version: "desc" },
        take: 1,
        include: {
          offers: {
            where: { market: "IN", currency: "INR" },
            orderBy: { billingMethod: "asc" },
          },
        },
      },
    },
    orderBy: [{ displayOrder: "asc" }, { createdAt: "asc" }],
  });
  return {
    items: plans.map((plan) => {
      const version = plan.versions[0];
      return {
        planId: plan.id,
        code: plan.code,
        name: version?.name ?? plan.code,
        version: version?.version ?? 0,
        displayOrder: plan.displayOrder,
        hot: plan.hot,
        archived: Boolean(plan.archivedAt),
        offers: (version?.offers ?? []).map((offer) => ({
          offerVersion: offer.id,
          billingMethod: offer.billingMethod,
          amountMinor: offer.amountMinor,
          originalMinor: offer.originalMinor || offer.amountMinor,
          discountBps: offer.discountBps,
          durationDays: offer.durationDays,
          publishedAt: offer.publishedAt,
          retiredAt: offer.retiredAt,
        })),
      };
    }),
  };
}

async function audit(tx: Db, staffId: string, action: string, resourceId: string | null, reason: string) {
  await tx.staffAuditRecord.create({
    data: {
      actorStaffId: staffId,
      action,
      resourceType: "plan",
      resourceId,
      outcome: "SUCCESS",
      reason,
    },
  });
}

export async function savePlan(db: Database, staffId: string, input: PlanInput) {
  const planId = input.planId ?? input.id;
  const values = pricing(input);
  if (!Number.isSafeInteger(input.durationDays) || input.durationDays < 1 || input.durationDays > 36500)
    throw new PlanError("Invalid duration");
  const publishedAt = input.publishedAt ?? new Date();
  if (input.retiredAt && input.retiredAt <= publishedAt)
    throw new PlanError("Retirement must follow publication");
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('plans', 3))`;
    let plan = planId ? await tx.plan.findUnique({ where: { id: planId } }) : null;
    if (planId && !plan) throw new PlanError("Plan not found");
    const names = await tx.planVersion.findMany({
      where: planId ? { planId: { not: planId } } : undefined,
      select: { name: true },
    });
    if (names.some((row) => row.name.trim().toLowerCase() === input.name.trim().toLowerCase()))
      throw new PlanError("Plan name must be unique");
    if (!plan) {
      const count = await tx.plan.count();
      plan = await tx.plan.create({
        data: {
          code: await uniqueCode(tx, input.code, input.name),
          displayOrder: input.displayOrder ?? count,
          hot: input.hot,
        },
      });
    }
    const previous = await currentVersion(tx, plan.id);
    if (planId && input.version !== (previous?.version ?? 0))
      throw new StalePlanError("This plan changed. Reload before editing.");
    const version = (previous?.version ?? 0) + 1;
    const versionRow = await tx.planVersion.create({
      data: {
        planId: plan.id,
        version,
        name: input.name,
        terms: {
          name: input.name,
          durationDays: input.durationDays,
          originalMinor: values.originalMinor,
          discountBps: values.discountBps,
          billingMethods: input.billingMethods,
          retiredAt: input.retiredAt?.toISOString() ?? null,
        },
      },
    });
    await handOver(tx, plan.id, publishedAt);
    for (const method of input.billingMethods)
      await tx.offer.create({
        data: offerBody(input, values, plan.id, versionRow.id, method, publishedAt),
      });
    if (plan.hot !== input.hot || input.displayOrder !== undefined) {
      await tx.plan.update({
        where: { id: plan.id },
        data: {
          ...(input.displayOrder === undefined ? {} : { displayOrder: input.displayOrder }),
          hot: input.hot,
        },
      });
    }
    if (input.hot)
      await tx.plan.updateMany({
        where: { id: { not: plan.id }, archivedAt: null, hot: true },
        data: { hot: false },
      });
    if (!plan.archivedAt) await checkCoverage(tx);
    await audit(tx, staffId, planId ? "plans.update" : "plans.create", plan.id, "Plan version published");
    return { planId: plan.id, version: versionRow.version };
  });
}

export async function setPlanState(
  db: Database,
  staffId: string,
  planId: string,
  archived: boolean,
  version?: number,
) {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('plans', 3))`;
    const plan = await tx.plan.findUnique({ where: { id: planId } });
    if (!plan) throw new PlanError("Plan not found");
    if (version !== undefined) {
      const latest = await currentVersion(tx, planId);
      if ((latest?.version ?? 0) !== version)
        throw new StalePlanError("Plan changed since it was loaded; refresh and try again");
    }
    const archivedAt = archived ? new Date() : null;
    await tx.plan.update({
      where: { id: planId },
      data: { archivedAt, ...(archived ? { hot: false } : {}) },
    });
    await checkCoverage(tx);
    await audit(
      tx,
      staffId,
      archived ? "plans.archive" : "plans.restore",
      planId,
      archived ? "Plan archived" : "Plan restored",
    );
    return { planId, archived: Boolean(archivedAt) };
  });
}

export async function reorderPlans(db: Database, staffId: string, order: string[]) {
  if (!order.length || new Set(order).size !== order.length) throw new PlanError("Invalid plan order");
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('plans', 3))`;
    const rows = await tx.plan.findMany({
      where: { id: { in: order }, archivedAt: null },
      select: { id: true },
    });
    if (rows.length !== order.length) throw new PlanError("Invalid plan order");
    for (const [displayOrder, id] of order.entries())
      await tx.plan.update({ where: { id }, data: { displayOrder } });
    await audit(tx, staffId, "plans.reorder", null, "Plan display order updated");
    return { order };
  });
}
