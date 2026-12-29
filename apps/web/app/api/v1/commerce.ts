import "server-only";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { pageQuery, plansResponse } from "@matka/contracts/v1";
import type { Prisma } from "@matka/database";
import { apiError } from "./errors";
import { viewerAccount } from "./viewer";

const quoteInput = z.strictObject({ offerId: z.uuid() });
const declarationInput = z.strictObject({ copyVersion: z.literal("age-v1"), declared: z.literal(true) });
const orderInput = z.strictObject({
  offerId: z.uuid(), quoteId: z.uuid(), ageDeclarationId: z.uuid(),
  requestKey: z.string().trim().min(8).max(200),
});
const paymentInput = z.strictObject({
  orderId: z.uuid(), attemptId: z.uuid(), eventId: z.string().trim().min(1).max(200),
  amountMinor: z.int().nonnegative(), currency: z.literal("INR"), success: z.boolean(),
});

type Tx = Prisma.TransactionClient;
const orderDetails = {
  accessGrant: true, paymentAttempts: { orderBy: { attemptNumber: "desc" }, take: 1 },
} as const;
type Order = Prisma.OrderGetPayload<{ include: typeof orderDetails }>;
const invalid = () => apiError({ code: "INVALID_REQUEST" });
const denied = () => apiError({ code: "FORBIDDEN" });
const unavailable = () => apiError({ code: "UNAVAILABLE", retryAfterSeconds: 30 });
const database = async () => (await import("@matka/database")).db;

function json(request: Request) {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get("content-type") ?? "")) return null;
  return request.json().catch(() => null);
}

function response(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function active(now: Date) {
  return { market: "IN", currency: "INR", publishedAt: { lte: now },
    OR: [{ retiredAt: null }, { retiredAt: { gt: now } }],
    plan: { archivedAt: null } };
}
export async function paidThrough(
  tx: Prisma.TransactionClient,
  accountId: string,
  now: Date,
): Promise<Date | null> {
  const grants = await tx.accessGrant.findMany({
    where: { accountId, endsAt: { gt: now } },
    orderBy: [{ startsAt: "asc" }, { endsAt: "desc" }],
    select: { startsAt: true, endsAt: true },
  });
  let cursor = now;
  let found = false;
  for (const grant of grants) {
    if (grant.startsAt > cursor) break;
    if (grant.endsAt > cursor) {
      cursor = grant.endsAt;
      found = true;
    }
  }
  return found ? cursor : null;
}

// Playback needs paid access and a current age declaration. Returns when access ends, or null.
export async function watchableUntil(tx: Prisma.TransactionClient, accountId: string, now: Date) {
  const until = await paidThrough(tx, accountId, now);
  const declared = until && await tx.ageDeclaration.findFirst({
    where: { accountId, copyVersion: "age-v1", declared: true, declaredAt: { lte: now } },
    select: { id: true },
  });
  return declared ? until : null;
}

const day = 86400000;

function offerPreview(offer: {
  amountMinor: number; originalMinor: number; discountBps: number; durationDays: number; billingMethod: string;
}, startsAt: Date) {
  const end = new Date(startsAt.getTime() + offer.durationDays * day).toISOString();
  const originalMinor = Math.max(offer.originalMinor || offer.amountMinor, offer.amountMinor);
  return {
    estimatedPaidThrough: end,
    nextChargeAt: offer.billingMethod === "RECURRING" ? end : null,
    originalMinor,
    savingsMinor: originalMinor - offer.amountMinor,
    discountPercent: offer.discountBps / 100,
  };
}

async function purchaseState(tx: Tx, accountId: string, now: Date) {
  const cap = Number(process.env.MATKA_MAX_PREPAID_DAYS ?? 395);
  const through = await paidThrough(tx, accountId, now);
  const remaining = through ? Math.ceil((through.getTime() - now.getTime()) / day) : 0;
  const renewing = await tx.subscription.findFirst({ where: { accountId, status: "ACTIVE" } });
  const pending = await tx.order.findFirst({ where: { accountId, status: "PENDING" } });
  // How many days may still be left when this offer is bought. Auto-renew waits for none.
  const room = (offer: { durationDays: number; billingMethod: string }) =>
    offer.billingMethod === "RECURRING" ? 0 : Number.isSafeInteger(cap) ? cap - offer.durationDays : -1;
  const eligible = (offer: Parameters<typeof room>[0]) =>
    !renewing && !pending && room(offer) >= 0 && remaining <= room(offer);
  // When an offer refused only for the time left can be bought. Null when waiting alone will not help.
  const eligibleFrom = (offer: Parameters<typeof room>[0]) => {
    const spare = room(offer);
    return !renewing && !pending && through && spare >= 0 && remaining > spare
      ? new Date(through.getTime() - spare * day).toISOString()
      : null;
  };
  return { eligible, eligibleFrom, startsAt: through ?? now };
}

export async function listPlans(request: Request) {
  const query = new URL(request.url).searchParams;
  const params = Object.fromEntries(query);
  const parsed = pageQuery.safeParse(params);
  if (!parsed.success || query.size !== Object.keys(params).length) return invalid();
  const { limit, offset } = parsed.data;
  try {
    const accountId = await viewerAccount(request);
    if (!accountId) return response({ items: [], page: { limit, offset, nextOffset: null } });
    const db = await database();
    const now = new Date();
    const { eligible, eligibleFrom, startsAt } = await purchaseState(db, accountId, now);
    // Select across all pages so the two billing methods cannot both carry the badge.
    const badge = await db.offer.findFirst({
      where: { ...active(now), plan: { archivedAt: null, hot: true } },
      orderBy: [{ billingMethod: "asc" }, { publishedAt: "desc" }, { id: "asc" }], select: { id: true },
    });
    const offers = await db.offer.findMany({
      where: active(now),
      include: { planVersion: true },
      // The same order staff see, including plans that share a position.
      orderBy: [{ plan: { displayOrder: "asc" } }, { plan: { createdAt: "asc" } }, { planId: "asc" }, { billingMethod: "asc" }, { createdAt: "desc" }, { id: "asc" }],
      skip: offset, take: limit + 1,
    });
    const items = offers.slice(0, limit).map(offer => ({
      offerVersion: offer.id,
      planId: offer.planId,
      name: offer.planVersion.name,
      durationDays: offer.durationDays,
      amountMinor: offer.amountMinor,
      ...offerPreview(offer, startsAt),
      currency: offer.currency,
      billingMethod: offer.billingMethod,
      hot: offer.id === badge?.id,
      eligible: eligible(offer),
      eligibleFrom: eligibleFrom(offer),
    }));
    return response(plansResponse.parse({
      items, page: { limit, offset, nextOffset: offers.length > limit ? offset + limit : null },
    }));
  } catch { return unavailable(); }
}

export async function createQuote(request: Request) {
  try {
    const accountId = await viewerAccount(request);
    if (!accountId) return denied();
    const input = quoteInput.safeParse(await json(request));
    if (!input.success) return invalid();
    const db = await database();
    const now = new Date();
    const offer = await db.offer.findFirst({ where: { id: input.data.offerId, ...active(now) } });
    if (!offer) return invalid();
    const { eligible, startsAt } = await purchaseState(db, accountId, now);
    if (!eligible(offer)) return invalid();
    const expiresAt = new Date(now.getTime() + 600000);
    const { amountMinor, currency } = offer;
    const quote = await db.priceQuote.create({ data: { accountId, offerId: offer.id, amountMinor, currency, expiresAt } });
    return response({
      quoteId: quote.id, offerVersion: offer.id, amountMinor, currency, expiresAt,
      ...offerPreview(offer, startsAt),
    }, 201);
  } catch { return unavailable(); }
}

export async function createAgeDeclaration(request: Request) {
  try {
    const accountId = await viewerAccount(request);
    if (!accountId) return denied();
    const input = declarationInput.safeParse(await json(request));
    if (!input.success) return invalid();
    const db = await database();
    const declaration = await db.ageDeclaration.create({ data: { accountId, ...input.data } });
    return response({
      declarationId: declaration.id, copyVersion: declaration.copyVersion, declaredAt: declaration.declaredAt,
    }, 201);
  } catch { return unavailable(); }
}

function orderBody(order: Order) {
  const paid = order.accessGrant?.endsAt ?? null;
  return {
    orderId: order.id, status: order.status, amountMinor: order.amountMinor, currency: order.currency,
    offerVersion: order.offerVersion, createdAt: order.createdAt, paidAt: order.paidAt,
    paidThrough: paid, nextChargeAt: paid && order.billingMethod === "RECURRING" ? paid : null,
    attemptId: order.paymentAttempts[0]?.id,
  };
}

async function lockPurchases(tx: Tx, accountId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${accountId}, 2))`;
}

export async function createOrder(request: Request) {
  if (process.env.MATKA_ENV !== "development") return denied();
  try {
    const accountId = await viewerAccount(request);
    if (!accountId) return denied();
    const input = orderInput.safeParse(await json(request));
    if (!input.success) return invalid();
    const { requestKey, offerId, quoteId, ageDeclarationId } = input.data;
    const db = await database();
    return await db.$transaction(async tx => {
      await lockPurchases(tx, accountId);
      const now = new Date();
      const existing = await tx.order.findUnique({
        where: { accountId_requestKey: { accountId, requestKey } }, include: orderDetails,
      });
      if (existing) {
        if (existing.offerId !== offerId || existing.quoteId !== quoteId ||
            existing.ageDeclarationId !== ageDeclarationId) return invalid();
        return response(orderBody(existing));
      }
      const quote = await tx.priceQuote.findFirst({
        where: { id: quoteId, accountId, offerId, expiresAt: { gt: now }, orders: { none: {} }, offer: active(now) },
        include: { offer: { include: { planVersion: true } } },
      });
      if (!quote) return invalid();
      const { offer } = quote;
      if (offer.amountMinor !== quote.amountMinor || offer.currency !== quote.currency ||
          offer.planId !== offer.planVersion.planId || !(await purchaseState(tx, accountId, now)).eligible(offer)) return invalid();
      const declaration = await tx.ageDeclaration.findFirst({
        where: { id: ageDeclarationId, accountId, declared: true, copyVersion: "age-v1" },
      });
      if (!declaration) return invalid();
      const { amountMinor, currency, durationDays, billingMethod, planId } = offer;
      const order = await tx.order.create({ data: {
        ...input.data, accountId, planId, amountMinor, currency, durationDays, billingMethod, offerVersion: offer.id,
        acceptedTerms: { plan: offer.planVersion.terms, offer: offer.terms, version: offer.planVersion.version,
          name: offer.planVersion.name, market: offer.market },
        paymentAttempts: { create: { attemptNumber: 1, provider: "simulated", amountMinor, currency, status: "PENDING" } },
      }, include: orderDetails });
      return response(orderBody(order), 201);
    });
  } catch { return unavailable(); }
}

export async function getOrder(request: Request, orderId: string) {
  try {
    const accountId = await viewerAccount(request);
    if (!accountId || !z.uuid().safeParse(orderId).success) return denied();
    const db = await database();
    const order = await db.order.findFirst({ where: { id: orderId, accountId }, include: orderDetails });
    return order ? response(orderBody(order)) : denied();
  } catch { return unavailable(); }
}

export async function simulatedPaymentNotification(request: Request) {
  const expected = Buffer.from(process.env.MATKA_TEST_PAYMENT_SECRET ?? "");
  const supplied = Buffer.from(request.headers.get("X-Test-Payment-Secret") ?? "");
  if (process.env.MATKA_ENV !== "development" || !expected.length ||
      expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) return denied();
  const parsed = paymentInput.safeParse(await json(request));
  if (!parsed.success) return invalid();
  const event = parsed.data;
  const { orderId, attemptId, amountMinor, currency, success, eventId } = event;
  const provider = "simulated";
  try {
    const { db, enqueue } = await import("@matka/database");
    const owner = await db.order.findUnique({ where: { id: orderId }, select: { accountId: true } });
    if (!owner) return invalid();
    const { accountId } = owner;
    return await db.$transaction(async tx => {
      await lockPurchases(tx, accountId);
      const now = new Date();
      const order = await tx.order.findUnique({
        where: { id: orderId, accountId, amountMinor, currency }, include: { ...orderDetails, offer: true },
      });
      const attempt = order?.paymentAttempts[0];
      if (!order || !attempt || attempt.id !== attemptId || attempt.provider !== provider ||
          attempt.amountMinor !== amountMinor || attempt.currency !== currency) return invalid();

      const target = success ? "PAID" : "FAILED";
      // Messages can arrive out of order. Money that was taken outranks an earlier failure, but a
      // failure never undoes a payment.
      const overtaken = order.status === "FAILED" && success;
      if (order.status !== "PENDING" && order.status !== target && !overtaken) return invalid();
      const saved = await tx.providerEvent.createMany({
        data: [{ provider, eventId, orderId, paymentAttemptId: attemptId, payload: event, processedAt: now }],
        skipDuplicates: true,
      });
      if (!saved.count) {
        const previous = await tx.providerEvent.findUnique({ where: { provider_eventId: { provider, eventId } } });
        if (previous?.orderId !== orderId || previous.paymentAttemptId !== attemptId) return invalid();
      }
      if (order.status === target) return response({ ...orderBody(order), duplicate: true });
      if (!saved.count) return invalid();

      await tx.paymentAttempt.update({ where: { id: attemptId }, data: {
        status: success ? "SUCCEEDED" : "FAILED", providerReference: eventId, completedAt: now,
      } });
      if (success) {
        const startsAt = await paidThrough(tx, accountId, now) ?? now;
        const endsAt = new Date(startsAt.getTime() + order.durationDays * day);
        await tx.accessGrant.create({ data: {
          accountId, orderId, startsAt, endsAt, reason: "PURCHASE", sourceKey: `order:${orderId}`,
        } });
        // A viewer who tried again after a failure may have paid twice. Both periods count, but
        // only one of them renews.
        const renewing = await tx.subscription.findFirst({ where: { accountId, status: "ACTIVE" }, select: { id: true } });
        if (order.billingMethod === "RECURRING" && !renewing) {
          await tx.subscription.create({ data: {
            accountId, orderId, planVersionId: order.offer.planVersionId,
            acceptedTerms: order.acceptedTerms as Prisma.InputJsonObject,
            status: "ACTIVE", startsAt, currentPeriodEndsAt: endsAt,
          } });
        }
        await enqueue(tx, "receipt", `order:${orderId}`, { orderId, accountId, amountMinor, currency });
      }
      const updated = await tx.order.update({
        where: { id: orderId }, data: { status: target, paidAt: success ? now : null }, include: orderDetails,
      });
      return response({ ...orderBody(updated), duplicate: false });
    });
  } catch { return unavailable(); }
}
